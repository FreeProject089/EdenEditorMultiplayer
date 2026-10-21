# Changelog

## 0.4.0

The app, the installers and the release pipeline are the big changes since 0.3.0 (unsigned test builds, nothing published).

### App (`EEM.exe`)
- **One file.** `EEM.exe` is the launcher UI, the server dashboard and the session server (Node single executable); the UI is embedded.
- **Starts only when ready.** The window opens after the local server answers `/api/ping`; the launcher listens on `127.0.0.1` only (no firewall prompt for it).
  A second start reuses the running instance, or replaces an older one (`/api/quit`, then a guarded `taskkill` of an EEM binary).
- **Always the newest pages.** Every page and asset URL carries a build id and `Cache-Control: no-store`; the page reloads once if its build differs from the process serving it;
  the app window's browser cache is wiped when the version changes; the version is logged at start and shown in the UI.
- **LAN server and the firewall.** Starting the LAN server shows "waiting for Windows Firewall permission" and retries, instead of a raw error.
- **Several Arma 3 installs.** Settings lists every install (Steam main, drive, build), "Use this one", "Rescan", "Browse"; the choice persists and Play uses it without a restart; a one-time prompt when several are found.
- **Linux.** `eem-linux-x64` (the app), `install-app.sh` / `uninstall-app.sh`, a menu entry and a Desktop shortcut.

### Sessions and Eden
- Native Eden dock and menu; sync of every Eden attribute, with resync and a host code gate.
- Server page redesigned (Start/Stop fixed), admin token setup, command reference, mods load order.
- Eden-action sync fixes (paste quoting, attribute undo, sweep after history); wrong-map detached mode; direct-to-Eden option.
- Opens Eden on the session's terrain (canonical world names, refuses a missing map).
- Branches per member, and EEM commands from the game, a terminal or the browser.

### Installers and release
- BetterInstaller setup, NSIS setup, MSI and the `.bat` kit, all with the EEM icon and a **desktop shortcut "EEM" (optional, on by default)**.
- Terms of Use and Privacy templates (EN/FR) accepted at install; Arma 3 detection on every drive with a choice.
- Upgrades stop a running `EEM.exe`, remove old binaries and clear the app window cache.
- `BUILD_RELEASE.bat`: one command builds every installer and executable (Windows, Linux, Docker), the Workshop folders and a changelog, and verifies the result.

### Version
- addon, server and launcher are 0.4.0; protocol stays `v:1`.
