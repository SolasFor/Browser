"""Integration tests: real entry points, no browser, no real profiles or HOME."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

SOURCE = Path(__file__).resolve().parents[1]
WINDOWS = os.name == "nt"
BASH = (os.environ.get("GIT_BASH") or
        (shutil.which("bash", path=r"C:\Program Files\Git\bin") if WINDOWS else shutil.which("bash")))
POWERSHELL = shutil.which("powershell") if WINDOWS else None
KEY = b"toolkit.legacyUserProfileCustomizations.stylesheets"
ORIGINAL = (b'\xef\xbb\xbf// \xd0\x9c\xd0\xbe\xd0\xb9 CSS\r\n'
            b'user_pref("my.pref", "untouched");\r\n'
            b'user_pref("' + KEY + b'", true);')


def snapshot(root):
    return {p.relative_to(root): p.read_bytes() if p.is_file() else None
            for p in root.rglob("*")}


class InstallerCases:
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="browser-fixture-")
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name).resolve()
        self.profile = self.home / "профиль 01"
        self.profile.mkdir()
        (self.profile / "prefs.js").write_bytes(b"// synthetic\n")
        self.chrome = self.profile / "chrome"
        self.js = self.profile / "user.js"
        self.env = dict(os.environ, HOME=str(self.home), APPDATA=str(self.home),
                        USERPROFILE=str(self.home), BASH_ENV="", CDPATH="")
        self.ini_dir = self.home / ("Mozilla/Firefox" if self.ps else ".mozilla/firefox")

    def install(self, *, ok=True, settings=True, link=False, auto=False, source=SOURCE,
                corrupt=None):
        if self.ps:
            cmd = [POWERSHELL, "-NoLogo", "-NonInteractive", "-NoProfile", "-File",
                   str(source / "install.ps1"), "-NonInteractive", "-Verbose"]
            if not auto:
                cmd += ["-ProfilePath", str(self.profile)]
            if settings:
                cmd += ["-WithUserJs"]
            if link:
                cmd += ["-Mode", "Link"]
        else:
            cmd = [BASH, "--noprofile", "--norc", (source / "install.sh").as_posix(), "--yes"]
            if not auto:
                cmd += ["--profile", self.profile.as_posix()]
            if settings:
                cmd += ["--with-user-js"]
            if link:
                cmd += ["--link"]
        environment = self.env.copy()
        if corrupt:
            # A breakpoint or mv wrapper corrupts a disposable file after its
            # final rename. No fault-injection surface in either installer.
            if self.ps:
                script = source / "install.ps1"
                lines = script.read_text(encoding="utf-8-sig").splitlines()
                number = next(i for i, line in enumerate(lines, 1)
                              if line.strip() == "$installedJs = $true")
                environment.update(INSTALLER=str(script), FIXTURE=str(self.profile),
                                   INJECT_LINE=str(number), CORRUPT=str(self.profile / corrupt))
                cmd = cmd[:4] + ["-Command", r"""
                    Set-PSBreakpoint -Script $env:INSTALLER -Line ([int]$env:INJECT_LINE) -Action {
                        [IO.File]::WriteAllBytes($env:CORRUPT, [byte[]](120, 10))
                        [IO.File]::WriteAllText((Join-Path $env:HOME 'corruption-applied'), 'yes')
                    } | Out-Null
                    & $env:INSTALLER -ProfilePath $env:FIXTURE -NonInteractive -WithUserJs
                    if (!$?) { exit 1 }
                """]
            else:
                hook = self.home / "corrupt"
                hook.write_text(r"""
                    mv() {
                        command mv "$@" || return
                        if [[ "$1" == */.solasfor-browser.install/user.js && "$2" == */user.js ]]; then
                            printf 'x\n' > "${2%/*}/$CORRUPT"
                            touch "$HOME/corruption-applied"
                        fi
                    }
                """, encoding="utf-8")
                environment.update(BASH_ENV=hook.as_posix(), CORRUPT=corrupt)
        run = subprocess.run(cmd, env=environment, cwd=self.home, stdin=subprocess.DEVNULL,
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=45)
        output = run.stdout.decode("utf-8", errors="replace")
        self.assertEqual(run.returncode == 0, ok, output)
        return output

    def seed(self):
        (self.chrome / "ASSETS").mkdir(parents=True)
        (self.chrome / "ASSETS" / ".личное").write_bytes(b"\x00\x01\x02")
        (self.chrome / "userChrome.css").write_bytes(b"/* old */")
        self.js.write_bytes(ORIGINAL)

    def assert_rejected(self, **kwargs):
        before = snapshot(self.profile)
        self.install(ok=False, **kwargs)
        self.assertEqual(snapshot(self.profile), before)

    def test_merge_backups_and_repeat(self):
        self.seed()
        original = snapshot(self.chrome)
        self.install()
        self.assertEqual(snapshot(next(self.profile.glob("chrome.backup-*"))), original)
        self.assertEqual(next(self.profile.glob("user.js.backup-*")).read_bytes(), ORIGINAL)
        self.assertEqual((self.chrome / "ASSETS" / ".личное").read_bytes(), b"\x00\x01\x02")
        self.assertEqual((self.chrome / "userChrome.css").read_bytes(),
                         (SOURCE / "chrome/userChrome.css").read_bytes())
        merged = self.js.read_bytes()
        self.assertTrue(merged.startswith(ORIGINAL + b"\r\n"))
        self.assertNotIn(b"\n", merged.replace(b"\r\n", b""))
        for key in (KEY, b"svg.context-properties.content.enabled", b"layout.css.backdrop-filter.enabled"):
            self.assertEqual(merged.count(key), 1)
        self.install()
        self.assertEqual(self.js.read_bytes(), merged)
        self.assertFalse((self.profile / ".solasfor-browser.install").exists())
        self.assertEqual(next(self.profile.glob("user.js.backup-*")).read_bytes(), ORIGINAL)

    def test_fresh_install(self):
        self.install()
        self.assertEqual(snapshot(self.chrome), snapshot(SOURCE / "chrome"))
        self.assertEqual(self.js.read_bytes(), (SOURCE / "user.js").read_bytes())
        self.assertFalse(list(self.profile.glob("*.backup-*")))

    def test_settings_are_optional(self):
        self.js.write_bytes(b"\x00\xff")
        self.install(settings=False)
        self.assertEqual(self.js.read_bytes(), b"\x00\xff")
        self.assertFalse(list(self.profile.glob("user.js.backup-*")))

    def test_bad_profile_and_busy_profile(self):
        (self.profile / "prefs.js").unlink()
        self.assert_rejected()
        (self.profile / "prefs.js").write_bytes(b"// fixture")
        (self.profile / "lock").touch()
        self.assert_rejected()
        (self.profile / "lock").unlink()
        (self.profile / ".solasfor-browser.install").mkdir()
        self.assert_rejected()

    def test_settings_conflict_or_invalid_encoding(self):
        self.seed()
        for value in [b'user_pref("' + KEY + b'", false);\n', b"prefix\0value", b"\xff\xfe"]:
            with self.subTest(value=value):
                self.js.write_bytes(value)
                self.assert_rejected()

    def test_file_directory_conflicts(self):
        self.chrome.touch()
        self.assert_rejected()
        self.chrome.unlink()
        self.js.mkdir()
        self.assert_rejected()
        self.js.rmdir()
        (self.chrome / "userChrome.css").mkdir(parents=True)
        self.assert_rejected()

    def test_profile_or_nested_directory_link(self):
        self.seed()
        outside = self.home / "other"
        outside.mkdir()
        (outside / "private").write_bytes(b"original")
        for path, target in [(self.chrome / "ASSETS/icons", outside),
                             (self.home / "alias", self.profile)]:
            if WINDOWS:
                subprocess.run([POWERSHELL, "-NoProfile", "-NonInteractive", "-Command",
                                "New-Item -ItemType Junction -Path $env:LINK -Target $env:TARGET"],
                               env=dict(self.env, LINK=str(path), TARGET=str(target)),
                               check=True, stdout=subprocess.PIPE)
            else:
                path.symlink_to(target, target_is_directory=True)
            try:
                if path.name == "alias":
                    self.profile = path
                self.assert_rejected()
                self.assertEqual(snapshot(outside), {Path("private"): b"original"})
            finally:
                path.rmdir() if WINDOWS else path.unlink()

    def test_missing_template(self):
        damaged = self.home / "incomplete"
        shutil.copytree(SOURCE / "chrome", damaged / "chrome")
        for file in ["install.ps1", "install.sh"]:
            shutil.copy2(SOURCE / file, damaged / file)
        self.seed()
        self.assert_rejected(source=damaged)

    def test_discovery_without_real_home(self):
        self.ini_dir.mkdir(parents=True)
        self.profile = self.profile.rename(self.ini_dir / "test.default-release")
        ini = self.ini_dir / "profiles.ini"
        ini.write_bytes(b"[Profile0]\r\nPath=test.default-release\r\nIsRelative=1\r\n"
                        b"Default=1\r\n[General]\r\nStartWithLastProfile=1\r\n")
        self.install(auto=True)
        self.assertTrue((self.profile / "chrome/userChrome.css").is_file())

    def test_link_refuses_existing_chrome(self):
        self.seed()
        self.assert_rejected(link=True)

    def test_existing_user_js_links_are_never_followed(self):
        outside = self.home / "private"
        outside.write_bytes(ORIGINAL)
        try:
            self.js.symlink_to(outside)
        except OSError as exc:
            if getattr(exc, "winerror", None) == 1314:
                self.skipTest("Windows file symlinks are unavailable without elevation")
            raise
        self.assert_rejected()
        self.assertEqual(outside.read_bytes(), ORIGINAL)
        outside.unlink()
        self.assert_rejected()
        self.assertTrue(self.js.is_symlink())
        self.assertFalse(outside.exists())

    def test_link_creation_and_repeat(self):
        # Never link a fixture to the working copy.
        source = self.home / "тема 01"
        shutil.copytree(SOURCE / "chrome", source / "chrome")
        for file in ("install.ps1", "install.sh", "user.js"):
            shutil.copy2(SOURCE / file, source / file)
        before = snapshot(source)
        if WINDOWS and not self.ps:
            self.assert_rejected(source=source, link=True)
            return
        self.js.write_bytes(ORIGINAL)
        self.assert_rollback(source=source, link=True)
        self.assertEqual(snapshot(source), before)
        self.install(source=source, link=True)
        try:
            self.assertTrue(self.chrome.samefile(source / "chrome"))
            self.assert_rejected(source=source, link=True)
            self.assert_rejected(source=source)
            self.assertEqual(snapshot(source), before)
        finally:
            self.chrome.rmdir() if WINDOWS else self.chrome.unlink()

    def test_ambiguous_discovery(self):
        self.ini_dir.mkdir(parents=True)
        for name in ("one", "two"):
            (self.ini_dir / name).mkdir()
            (self.ini_dir / name / "prefs.js").touch()
        (self.ini_dir / "profiles.ini").write_bytes(
            b"[Profile0]\nPath=one\nDefault=1\n[Profile1]\nPath=two\n")
        before = snapshot(self.ini_dir)
        self.install(ok=False, auto=True)
        self.assertEqual(snapshot(self.ini_dir), before)

    def test_no_duplicate_defaults_or_changed_user_js_when_current(self):
        self.js.write_bytes((SOURCE / "user.js").read_bytes())
        self.install()
        self.assertEqual(self.js.read_bytes(), (SOURCE / "user.js").read_bytes())
        self.assertFalse(list(self.profile.glob("user.js.backup-*")))

    def test_repeated_settings_append_uses_lf_and_no_extra_newline(self):
        original = b'// unrelated\nuser_pref("my.pref", true);\n'
        self.js.write_bytes(original)
        self.install()
        updated = self.js.read_bytes()
        self.assertTrue(updated.startswith(original + b'user_pref("'))
        self.assertNotIn(b"\r", updated)
        self.install()
        self.assertEqual(self.js.read_bytes(), updated)

    def test_hard_link_targets_never_change_in_place(self):
        self.chrome.mkdir()
        other = self.home / "unrelated"
        other.write_bytes(ORIGINAL)
        os.link(other, self.js)
        os.link(other, self.chrome / "userChrome.css")
        self.install()
        self.assertEqual(other.read_bytes(), ORIGINAL)
        self.assertNotEqual(self.js.read_bytes(), ORIGINAL)

    def test_corrupt_user_chrome_after_swap_rolls_back(self):
        self.assert_corruption_rollback("chrome/userChrome.css")

    def test_corrupt_user_content_after_swap_rolls_back(self):
        self.assert_corruption_rollback("chrome/userContent.css")

    def test_corrupt_user_js_after_swap_rolls_back(self):
        self.assert_corruption_rollback("user.js")

    def assert_corruption_rollback(self, file):
        self.seed()
        before = snapshot(self.profile)
        self.install(ok=False, corrupt=file)
        self.assertTrue((self.home / "corruption-applied").is_file(),
                        "post-swap mutation did not run")
        self.assertEqual(snapshot(self.profile), before)

    def test_rollback_after_chrome_swap(self):
        self.seed()
        self.assert_rollback()

    def assert_rollback(self, **kwargs):
        before = snapshot(self.profile)
        if self.ps:
            # A readable file held without FILE_SHARE_DELETE blocks its final rename.
            with self.js.open("rb"):
                output = self.install(ok=False, **kwargs)
            self.assertIn("chrome ->", output)
            self.assertIn("user.js", output)
        else:
            # Fail the final rename only. Record proof that chrome had already changed.
            hook = self.home / "fail-move"
            hook.write_text("""mv() {
                if [[ "$1" == */.solasfor-browser.install/user.js ]]; then
                    [[ -s "$2" || ! -s "${2%/*}/chrome/userContent.css" ]] || touch "$HOME/swapped"
                    return 71
                fi
                command mv "$@"
            }
            """, encoding="utf-8")
            self.env["BASH_ENV"] = hook.as_posix()
            self.install(ok=False, **kwargs)
            self.env["BASH_ENV"] = ""
            self.assertTrue((self.home / "swapped").is_file())
        self.assertEqual(snapshot(self.profile), before)


@unittest.skipUnless(POWERSHELL, "Windows PowerShell required")
class PowerShell(InstallerCases, unittest.TestCase):
    ps = True


@unittest.skipUnless(BASH, "Bash required")
class Bash(InstallerCases, unittest.TestCase):
    ps = False

    def test_refuses_any_firefox_lock_after_switching_profiles(self):
        clean = self.profile
        self.install()
        clean_before = snapshot(clean)
        self.profile = self.home / "other profile"
        self.profile.mkdir()
        (self.profile / "prefs.js").write_bytes(b"// second profile")
        # No process inspector is available in this controlled Git Bash case.
        # An existing marker alone is enough to protect the selected profile.
        env = self.home / "without-lsof"
        env.write_text('command() { if [[ $1 == -v && $2 == lsof ]]; then return 1; fi; builtin command "$@"; }\n')
        self.env["BASH_ENV"] = env.as_posix()
        for name in ("lock", "parent.lock", ".parentlock"):
            marker = self.profile / name
            with self.subTest(marker=name):
                marker.touch()
                try:
                    self.assert_rejected()
                    self.assertEqual(snapshot(clean), clean_before)
                finally:
                    marker.unlink()

    def test_rechecks_lock_before_swapping_profile_files(self):
        self.seed()
        before = snapshot(self.profile)
        hook = self.home / "mark-busy-during-staging"
        hook.write_text(r"""cp() {
            command cp "$@" || return
            if [[ "$#" -eq 3 && "$3" == */.solasfor-browser.install/chrome/ ]]; then
                touch "$FIXTURE_PROFILE/parent.lock"
            fi
        }
        """)
        self.env.update(BASH_ENV=hook.as_posix(), FIXTURE_PROFILE=self.profile.as_posix())
        self.install(ok=False)
        marker = self.profile / "parent.lock"
        self.assertTrue(marker.exists(), "the fixture did not mark the profile busy during staging")
        marker.unlink()
        self.assertEqual(snapshot(self.profile), before)


if __name__ == "__main__":
    unittest.main(verbosity=2)
