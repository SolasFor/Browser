<#
.SYNOPSIS
    Установка Firefox Customization в закрытый профиль Firefox.
.EXAMPLE
    .\install.ps1 -ProfilePath 'C:\путь\к\профилю' -WithUserJs
.EXAMPLE
    .\install.ps1 -Mode Link -NonInteractive
#>
[CmdletBinding()]
param(
    [ValidateNotNullOrEmpty()][string]$ProfilePath,
    [ValidateSet("Copy", "Link")][string]$Mode = "Copy",
    [switch]$WithUserJs,
    [switch]$NonInteractive
)

$ErrorActionPreference = "Stop"
$Utf8 = [Text.UTF8Encoding]::new($false, $true)

function Get-PlainDirectory([string]$Path) {
    $full = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path)
    $dir = [IO.DirectoryInfo]::new($full)
    if (-not $dir.Parent -or -not $dir.Exists) { throw "Неверный каталог: $Path" }
    for ($item = $dir; $item; $item = $item.Parent) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Ссылки и Junction не поддерживаются: $($item.FullName)"
        }
    }
    return $dir.FullName.TrimEnd('\')
}

# Enumerate the parent so a dangling link cannot look like a missing file.
function Get-PlainEntry($Parent, $Name, $Type, [switch]$Optional) {
    $items = [IO.DirectoryInfo]::new($Parent).GetFileSystemInfos($Name)
    if ($Optional -and !$items.Count) { return }
    if ($items.Count -ne 1 -or ($items[0].Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (($items[0] -is [IO.DirectoryInfo]) -ne ($Type -eq 'Directory'))) {
        throw "Ожидается обычный объект типа $Type без ссылок: $Parent\$Name"
    }
    return $items[0]
}

# Visit entries explicitly: never recurse through a reparse point, including
# when verifying the source for Link mode (no destination).
function Copy-PlainTree([string]$Source, [string]$Destination) {
    if ($Destination) { $null = [IO.Directory]::CreateDirectory($Destination) }
    foreach ($entry in [IO.DirectoryInfo]::new($Source).EnumerateFileSystemInfos()) {
        if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Обнаружена ссылка или Junction: $($entry.FullName)"
        }
        $next = if ($Destination) { [IO.Path]::Combine($Destination, $entry.Name) }
        if ($entry -is [IO.DirectoryInfo]) {
            Copy-PlainTree $entry.FullName $next
        } elseif ($Destination) {
            [IO.File]::Copy($entry.FullName, $next, $true)
        }
    }
}

function Assert-FileBytes($Path, [byte[]]$Expected) {
    $actual = [IO.File]::ReadAllBytes($Path)
    if (![Collections.StructuralComparisons]::StructuralEqualityComparer.Equals($actual, $Expected)) {
        throw "Проверка установленного файла не пройдена: $Path"
    }
}

function Read-Utf8($Path) {
    $text = $Utf8.GetString([IO.File]::ReadAllBytes($Path))
    if ($text.Contains([char]0)) { throw "Нужен текст UTF-8 без NUL: $Path" }
    return $text
}

function Get-MergedSettings($Template, $Original) {
    $prefs = [ordered]@{}
    foreach ($line in ($Template.TrimStart([char]0xfeff) -split '\r?\n')) {
        if ($line -match '^\s*(//|$)') { continue }
        if ($line -cnotmatch '^user_pref\("([A-Za-z0-9_.-]+)", true\);$') {
            throw "Неизвестная строка шаблона user.js: $line"
        }
        $prefs[$Matches[1]] = $line
    }
    if (!$prefs.Count) { throw 'Шаблон user.js не содержит настроек.' }
    if ($null -eq $Original) { return $Template }

    # Preserve bytes, BOM, comments and the original line endings. Never
    # override a previously chosen setting with a second user_pref.
    $found = @{}
    foreach ($line in ($Original.TrimStart([char]0xfeff) -split '\r?\n')) {
        if ($line -match '^\s*(//|#|$)') { continue }
        foreach ($key in $prefs.Keys) {
            if (!$line.Contains('"' + $key + '"') -and !$line.Contains("'" + $key + "'")) { continue }
            $normalized = ($line -replace '//.*$', '' -replace '\s', '').Replace("'", '"')
            if ($normalized -cne ($prefs[$key] -replace '\s', '')) {
                throw "Конфликт в user.js: $key. Проверьте значение вручную."
            }
            $found[$key] = $true
        }
    }
    $eol = if ($Original -match '\r\n') { "`r`n" } else { "`n" }
    foreach ($key in $prefs.Keys) {
        if (!$found[$key]) {
            if ($Original.Length -and !$Original.EndsWith("`n")) { $Original += $eol }
            $Original += $prefs[$key] + $eol
        }
    }
    return $Original
}

function Get-FirefoxProfiles {
    $ffRoot = Join-Path $env:APPDATA "Mozilla\Firefox"
    $iniPath = Join-Path $ffRoot "profiles.ini"
    if (-not (Test-Path -LiteralPath $iniPath -PathType Leaf)) {
        return @()
    }

    $null = Get-PlainDirectory $ffRoot
    $null = Get-PlainEntry $ffRoot 'profiles.ini' 'File'
    $sections = @()
    $current = $null
    foreach ($rawLine in Get-Content -LiteralPath $iniPath -Encoding UTF8) {
        $line = $rawLine.Trim()
        if (-not $line -or $line.StartsWith(";") -or $line.StartsWith("#")) { continue }
        if ($line -match '^\[(.+)\]$') {
            if ($null -ne $current) { $sections += $current }
            $current = @{ Section = $Matches[1] }
            continue
        }
        if ($null -ne $current -and $line -match '^([^=]+)=(.*)$') {
            $current[$Matches[1].Trim()] = $Matches[2].Trim()
        }
    }
    if ($null -ne $current) { $sections += $current }

    $installDefaultRel = $null
    foreach ($sec in $sections) {
        if ($sec.Section -like "Install*" -and $sec.ContainsKey("Default") -and $sec["Default"]) {
            $installDefaultRel = $sec["Default"]
            break
        }
    }

    $profiles = @()
    foreach ($sec in $sections) {
        if ($sec.Section -notmatch '^Profile\d+$' -or -not $sec["Path"]) { continue }
        $rel = $sec["Path"]
        $isRel = ($sec["IsRelative"] -ne "0")
        if ($isRel -and ([IO.Path]::IsPathRooted($rel) -or $rel -match '(^|[\\/])\.\.([\\/]|$)')) { continue }
        if (-not $isRel -and $rel -notmatch '^[a-z]:[\\/]') { continue }
        $full = if ($isRel) { Join-Path $ffRoot ($rel -replace '/', '\') } else { $rel -replace '/', '\' }
        if (-not (Test-Path -LiteralPath $full)) { continue }

        $isPreferred = ($null -ne $installDefaultRel -and $rel -eq $installDefaultRel) -or
                       ($null -eq $installDefaultRel -and $sec["Default"] -eq "1") -or
                       ($full -like "*.default-release")

        $profiles += [PSCustomObject]@{
            Name        = if ($sec.ContainsKey("Name")) { $sec["Name"] } else { Split-Path -Leaf $full }
            Relative    = $rel
            FullPath    = $full
            IsPreferred = [bool]$isPreferred
        }
    }
    return $profiles
}

$TargetProfile = $null
if ($PSBoundParameters.ContainsKey("ProfilePath")) {
    $TargetProfile = $ProfilePath
} else {
    $discovered = @(Get-FirefoxProfiles)
    if ($discovered.Count -eq 0) {
        throw "Профили Firefox не найдены в %APPDATA%\Mozilla\Firefox. Укажите путь вручную: .\install.ps1 -ProfilePath 'C:\путь\к\профилю'"
    }

    $preferred = $discovered | Where-Object { $_.IsPreferred } | Select-Object -First 1
    if (-not $preferred) { $preferred = $discovered[0] }

    if ($NonInteractive -and $discovered.Count -gt 1) {
        throw 'Найдено несколько профилей. Укажите -ProfilePath явно.'
    }
    if ($discovered.Count -eq 1) {
        $TargetProfile = $preferred.FullPath
    } else {
        Write-Host "`nНайденные профили Firefox:" -ForegroundColor Cyan
        for ($i = 0; $i -lt $discovered.Count; $i++) {
            $mark = if ($discovered[$i].FullPath -eq $preferred.FullPath) { " [рекомендуется]" } else { "" }
            Write-Host ("  [{0}] {1} — {2}{3}" -f ($i + 1), $discovered[$i].Name, $discovered[$i].FullPath, $mark)
        }
        $choice = Read-Host "`nВыберите номер профиля (Enter — по умолчанию $($preferred.Name))"
        if ([string]::IsNullOrWhiteSpace($choice)) {
            $TargetProfile = $preferred.FullPath
        } else {
            $idx = 0
            if (-not [int]::TryParse($choice, [ref]$idx) -or $idx -lt 1 -or $idx -gt $discovered.Count) {
                throw "Некорректный выбор профиля: $choice"
            }
            $TargetProfile = $discovered[$idx - 1].FullPath
        }
    }
}

$TargetProfile = Get-PlainDirectory $TargetProfile
$sourceDir = Get-PlainDirectory $PSScriptRoot
$sourceChrome = (Get-PlainEntry $sourceDir 'chrome' 'Directory').FullName
$expectedCss = @{}
foreach ($name in 'userChrome.css', 'userContent.css') {
    $path = (Get-PlainEntry $sourceChrome $name 'File').FullName
    $expectedCss[$name] = [IO.File]::ReadAllBytes($path)
}
$null = Get-PlainEntry $TargetProfile 'prefs.js' 'File'
if (("$TargetProfile\").StartsWith("$sourceDir\", [StringComparison]::OrdinalIgnoreCase) -or
    ("$sourceDir\").StartsWith("$TargetProfile\", [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Профиль и каталог установщика не должны пересекаться.'
}

if (Get-PlainEntry $TargetProfile 'lock' 'File' -Optional) { throw 'Закройте Firefox и проверьте блокировку профиля.' }
foreach ($name in 'parent.lock', '.parentlock') {
    $lock = Get-PlainEntry $TargetProfile $name 'File' -Optional
    if ($lock) {
        try { [IO.File]::Open($lock.FullName, 'Open', 'Read', 'None').Dispose() }
        catch { throw "Профиль занят. Закройте Firefox: $($lock.FullName)" }
    }
}

$destChrome = Join-Path $TargetProfile 'chrome'
$destJs = Join-Path $TargetProfile 'user.js'
$stage = Join-Path $TargetProfile '.solasfor-browser.install'
$newChrome = Join-Path $stage 'chrome'
$newJs = Join-Path $stage 'user.js'
$suffix = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$backupChrome = "$destChrome.backup-$suffix"
$backupJs = "$destJs.backup-$suffix"
$oldChrome = $oldJs = $installedChrome = $installedJs = $committed = $false

Write-Host "Профиль: $TargetProfile"
# Exclusive mkdir: a concurrent or interrupted install must not be overwritten.
$null = New-Item -ItemType Directory -Path $stage
try {
    $chrome = Get-PlainEntry $TargetProfile 'chrome' 'Directory' -Optional
    if ($Mode -eq 'Link') {
        if ($chrome) { throw "Link требует, чтобы путь $destChrome отсутствовал." }
        Copy-PlainTree $sourceChrome
        $null = New-Item -ItemType Junction -Path $newChrome -Target $sourceChrome
    } else {
        if ($chrome) { Copy-PlainTree $destChrome $newChrome }
        Copy-PlainTree $sourceChrome $newChrome
    }
    if ($WithUserJs) {
        $template = Read-Utf8 (Get-PlainEntry $sourceDir 'user.js' 'File').FullName
        $js = Get-PlainEntry $TargetProfile 'user.js' 'File' -Optional
        $original = if ($js) { Read-Utf8 $destJs }
        $merged = Get-MergedSettings $template $original
        if ($merged -cne $original) {
            $expectedJs = $Utf8.GetBytes($merged)
            [IO.File]::WriteAllBytes($newJs, $expectedJs)
        }
    }

    # Rename only within this profile. Move fails rather than overwriting a backup.
    if ($chrome) {
        [IO.Directory]::Move($destChrome, $backupChrome)
        $oldChrome = $true
    }
    [IO.Directory]::Move($newChrome, $destChrome)
    $installedChrome = $true
    Write-Verbose "chrome -> $destChrome"
    if ([IO.File]::Exists($newJs)) {
        if ($js) {
            [IO.File]::Move($destJs, $backupJs)
            $oldJs = $true
        }
        [IO.File]::Move($newJs, $destJs)
        $installedJs = $true
    }

    # Verify the installed files before marking the transaction complete.
    if ($Mode -eq 'Link') {
        $junction = Get-Item -LiteralPath $destChrome -Force
        $target = @($junction.Target)
        if ($junction.LinkType -ne 'Junction' -or $target.Count -ne 1 -or
            ![string]::Equals($target[0], $sourceChrome, [StringComparison]::OrdinalIgnoreCase)) {
            throw "Junction chrome не указывает на каталог темы: $destChrome"
        }
    } else {
        $null = Get-PlainEntry $TargetProfile 'chrome' 'Directory'
    }
    foreach ($name in $expectedCss.Keys) {
        $path = (Get-PlainEntry $destChrome $name 'File').FullName
        Assert-FileBytes $path $expectedCss[$name]
    }
    if ($installedJs) {
        $null = Get-PlainEntry $TargetProfile 'user.js' 'File'
        Assert-FileBytes $destJs $expectedJs
    }
    $committed = $true
} finally {
    if (!$committed) {
        if ($oldChrome -or $installedChrome) {
            Write-Warning "Откат изменений chrome и user.js. Резервные пути: $backupChrome; $backupJs" -WarningAction Continue
        }
        # Restore both items even if one is now locked. A failed rollback leaves
        # stage and any un-restored backup in place for manual recovery.
        try {
            if ($installedJs) { [IO.File]::Move($destJs, $newJs) }
            if ($oldJs) { [IO.File]::Move($backupJs, $destJs) }
        } finally {
            if ($installedChrome) { [IO.Directory]::Move($destChrome, $newChrome) }
            if ($oldChrome) { [IO.Directory]::Move($backupChrome, $destChrome) }
        }
    }
    # Never use recursive removal on a Junction.
    if ($Mode -eq 'Link' -and [IO.Directory]::Exists($newChrome)) { [IO.Directory]::Delete($newChrome) }
    Remove-Item -LiteralPath $stage -Recurse -Force
}
if ($oldChrome) { Write-Host "Резервная копия chrome: $backupChrome" }
if ($oldJs) { Write-Host "Резервная копия user.js: $backupJs" }
Write-Host 'Готово. Запустите Firefox для применения оформления.'
