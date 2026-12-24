#!/usr/bin/env bash
# Linux/macOS, including Bash 3.2. Never run this as root.
set -euo pipefail
umask 077
unset CDPATH

die() { echo "$*" >&2; exit 1; }
usage() { echo "Использование: $0 [--profile ПУТЬ] [--link] [--with-user-js] [--yes]"; }
exists() { [[ -e "$1" || -L "$1" ]]; }
plain_file() { [[ -f "$1" && ! -L "$1" ]] || die "Нужен обычный файл без ссылок: $1"; }

plain_directory() {
    local path physical
    [[ -d "$1" && ! -L "$1" && "$1" != *$'\n'* ]] || die "Неверный каталог: $1"
    path=$(cd -L -- "$1" && pwd -L) || exit 1
    physical=$(cd -L -- "$1" && pwd -P) || exit 1
    [[ "$path" == "$physical" && "$path" != / ]] || die "Недопустимый путь или ссылка: $1"
    printf '%s\n' "$path"
}

plain_tree() {
    local bad
    [[ -d "$1" && ! -L "$1" ]] || die "Нужна обычная папка без ссылок: $1"
    bad=$(find "$1" ! -type f ! -type d -print)
    [[ -z "$bad" ]] || die "Обнаружена ссылка или специальный файл: $bad"
}

# Only an unambiguous initialized profile is eligible for unattended selection.
find_profile() {
    local root ini records relative value found=""
    for root in "$HOME/.mozilla/firefox" "$HOME/.var/app/org.mozilla.firefox/.mozilla/firefox" \
                "$HOME/snap/firefox/common/.mozilla/firefox" "$HOME/Library/Application Support/Firefox"; do
        ini="$root/profiles.ini"
        [[ -f "$ini" ]] || continue
        plain_directory "$root" >/dev/null
        plain_file "$ini"
        records=$(awk '
            function emit() { if (profile && path != "") print rel ":" path }
            { sub(/\r$/, "") }
            /^\[/ { emit(); profile = /^\[Profile[0-9]+\]$/; rel = 1; path = ""; next }
            /^IsRelative=/ { rel = substr($0, 12) }
            /^Path=/ { path = substr($0, 6) }
            END { emit() }
        ' "$ini") || exit 1
        while IFS=: read -r relative value; do
            [[ -n "$value" ]] || continue
            if [[ "$relative" == 1 && "$value" != /* && "/$value/" != */../* ]]; then
                value="$root/$value"
            elif [[ "$relative" != 0 || "$value" != /* ]]; then
                continue
            fi
            [[ -d "$value" ]] || continue
            [[ -z "$found" ]] || die "Найдено несколько профилей. Укажите --profile ПУТЬ."
            found=$value
        done <<< "$records"
    done
    [[ -n "$found" ]] || die "Профиль Firefox не найден. Укажите --profile ПУТЬ."
    printf '%s\n' "$found"
}

validate_text() {
    iconv -f UTF-8 -t UTF-8 "$1" >/dev/null || die "Ожидается UTF-8: $1"
    LC_ALL=C tr -d '\000' < "$1" | cmp -s "$1" - || die "В файле есть NUL: $1"
}

stage_settings() {
    local template="$source_dir/user.js" original=/dev/null needs_newline=0
    plain_file "$template"
    validate_text "$template"
    if exists "$dest_js"; then
        plain_file "$dest_js"
        validate_text "$dest_js"
        original=$dest_js
        cat "$original" > "$new_js"
        [[ -z "$(tail -c 1 "$original")" ]] || needs_newline=1
    fi

    # Append, never rewrite existing bytes. Parse only the active boolean
    # defaults shipped in user.js. A conflicting preference needs review.
    # BINMODE prevents Git Bash awk from stripping CR during input.
    LC_ALL=C awk -v BINMODE=3 -v sep="$needs_newline" '
        function fail(message) { print message > "/dev/stderr"; failed = 1; exit 1 }
        FNR == 1 { sub(/^\357\273\277/, "") }
        FILENAME == ARGV[1] {
            sub(/\r$/, "")
            if (/^[[:space:]]*(\/\/|$)/) next
            if (!/^user_pref\("[A-Za-z0-9_.-]+", true\);$/) fail("Invalid user.js template")
            split($0, words, "\""); key[++count] = words[2]; line[count] = $0
            next
        }
        {
            if (sub(/\r$/, "")) cr = "\r"
            if (/^[[:space:]]*(\/\/|#|$)/) next
            for (i = 1; i <= count; ++i) {
                if (!index($0, "\"" key[i] "\"") && !index($0, "\047" key[i] "\047")) continue
                text = $0
                sub(/\/\/.*$/, "", text); gsub(/[[:space:]]/, "", text); gsub(/\047/, "\"", text)
                if (text != "user_pref(\"" key[i] "\",true);") fail("Conflict in user.js: " key[i])
                found[i] = 1
            }
        }
        END {
            if (failed) exit 1
            if (!count) fail("Empty user.js template")
            for (i = 1; i <= count; ++i) if (!found[i]) {
                if (sep) printf "%s\n", cr
                printf "%s%s\n", line[i], cr
                sep = 0
            }
        }
    ' "$template" "$original" >> "$new_js"
    if [[ "$original" == /dev/null ]]; then
        cat "$template" > "$new_js"
    elif cmp -s "$original" "$new_js"; then
        rm "$new_js"
    fi
}

profile=""
link=0
settings=0
while (( $# )); do
    case "$1" in
        --profile) [[ $# -ge 2 && -n "${2:-}" ]] || die "Укажите --profile ПУТЬ."
                   profile=$2; shift 2 ;;
        --link) link=1; shift ;;
        --with-user-js) settings=1; shift ;;
        -y|--yes) shift ;;  # Compatibility: never imply --with-user-js.
        -h|--help) usage; exit 0 ;;
        *) die "Неизвестный параметр: $1" ;;
    esac
done

source_dir=$(plain_directory "$(dirname "${BASH_SOURCE[0]}")")
source_chrome="$source_dir/chrome"
plain_tree "$source_chrome"
plain_file "$source_chrome/userChrome.css"
plain_file "$source_chrome/userContent.css"
[[ -n "$profile" ]] || profile=$(find_profile)
profile=$(plain_directory "$profile")
plain_file "$profile/prefs.js"
[[ "$profile/" != "$source_dir/"* && "$source_dir/" != "$profile/"* ]] ||
    die "Профиль и каталог установщика не должны пересекаться."
# A marker can outlive Firefox, but this installer never interprets or removes
# one. Without definitive evidence, do not write to the selected profile.
assert_unlocked_profile() {
    local marker
    [[ -r "$profile" && -x "$profile" ]] || die "Нельзя проверить блокировки профиля: $profile"
    for marker in lock parent.lock .parentlock; do
        if exists "$profile/$marker"; then
            die "Найден $marker. Запись отменена; проверьте, что Firefox закрыт: $profile"
        fi
    done
}
assert_unlocked_profile

echo "Профиль: $profile"
dest_chrome="$profile/chrome"
dest_js="$profile/user.js"
stage="$profile/.solasfor-browser.install"
new_chrome="$stage/chrome"
new_js="$stage/user.js"
suffix="$(date +%Y%m%d-%H%M%S)-$$-$RANDOM"
backup_chrome="$dest_chrome.backup-$suffix"
backup_js="$dest_js.backup-$suffix"
if exists "$backup_chrome" || exists "$backup_js"; then die "Резервный путь уже занят."; fi
swapping_chrome=0
swapping_js=0
committed=0

# All three paths are on the same filesystem. A missing staged entry means
# its final rename succeeded, even if a signal arrived immediately afterwards.
swap() {
    if exists "$2"; then mv "$2" "$3"; fi
    mv "$1" "$2"
}

restore() {
    if ! exists "$1"; then mv "$2" "$1" || return 1; fi
    if exists "$3"; then
        if exists "$2"; then return 1; fi
        mv "$3" "$2" || return 1
    fi
}

finish() {
    local status=$? failed=0
    trap - EXIT
    trap '' HUP INT TERM
    if (( ! committed )); then
        if (( swapping_js )); then restore "$new_js" "$dest_js" "$backup_js" || failed=1; fi
        if (( swapping_chrome )); then restore "$new_chrome" "$dest_chrome" "$backup_chrome" || failed=1; fi
        if (( failed )); then
            echo "Откат не завершён. Проверьте: $stage; $backup_chrome; $backup_js" >&2
            exit 1
        fi
    fi
    rm -rf "$stage"
    exit "$status"
}

# An exclusive mkdir is both a staging area and a cross-installer lock.
mkdir "$stage" || die "Проверьте незавершённую установку: $stage"
trap finish EXIT
trap 'exit 130' HUP INT TERM
if (( link )); then
    if exists "$dest_chrome"; then die "Link требует, чтобы путь $dest_chrome отсутствовал."; fi
    case "$(uname -s)" in MINGW*|MSYS*) die "Для Junction в Windows используйте install.ps1 -Mode Link." ;; esac
    ln -s "$source_chrome" "$new_chrome"
else
    mkdir "$new_chrome"
    if exists "$dest_chrome"; then
        plain_tree "$dest_chrome"
        cp -Rp "$dest_chrome/." "$new_chrome/"
    fi
    cp -R "$source_chrome/." "$new_chrome/"
fi
if (( settings )); then stage_settings; fi

# Firefox may have started while the files were staged.
assert_unlocked_profile
swapping_chrome=1
swap "$new_chrome" "$dest_chrome" "$backup_chrome"
if [[ -f "$new_js" ]]; then
    cp "$new_js" "$stage/expected-user.js"
    swapping_js=1
    swap "$new_js" "$dest_js" "$backup_js"
fi

# Validate the destination before suppressing the rollback in finish().
if (( link )); then
    [[ -L "$dest_chrome" && "$(readlink "$dest_chrome")" == "$source_chrome" ]] ||
        die "Ссылка chrome не указывает на каталог темы: $dest_chrome"
else
    [[ -d "$dest_chrome" && ! -L "$dest_chrome" ]] || die "Неверный каталог chrome: $dest_chrome"
fi
for css in userChrome.css userContent.css; do
    plain_file "$dest_chrome/$css"
    cmp -s "$source_chrome/$css" "$dest_chrome/$css" ||
        die "Проверка установленной таблицы стилей не пройдена: $dest_chrome/$css"
done
if (( swapping_js )); then
    plain_file "$dest_js"
    cmp -s "$stage/expected-user.js" "$dest_js" ||
        die "Проверка установленного user.js не пройдена: $dest_js"
fi
committed=1
if exists "$backup_chrome"; then echo "Резервная копия chrome: $backup_chrome"; fi
if exists "$backup_js"; then echo "Резервная копия user.js: $backup_js"; fi
echo "Готово. Запустите Firefox для применения оформления."
