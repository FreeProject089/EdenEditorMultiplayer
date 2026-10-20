# Install on Windows

Four ways, same result (the mod in `<Arma 3>\@EEM`, the app and server on disk).

| Way | Admin rights | Use when |
|---|---|---|
| `windows\EEM-<version>-installer.exe` | no (per user) | **recommended**: windowed setup (BetterInstaller), terms page, components, Start menu, Apps & features |
| `windows\install.bat` | no (per user) | no window, reads like what it does, writes a log |
| `windows\EEM-<version>-setup.exe` | yes | classic machine-wide installer (NSIS); can add the firewall rule and write into Arma 3 in one run |
| `windows\EEM-<version>.msi` | yes | deployment tools (`msiexec /i ... /qn`) |

All of them are **unsigned** (Windows SmartScreen: "More info", then "Run anyway") and all of them show or
require the **Terms of Use and Privacy Policy** (`docs\legal\TERMS.md`, `PRIVACY.md`; French `*_FR.md`) and the
`LICENSE`. Those texts are templates written by the developers, not legal advice.

## What the setups check, and what they offer

| Thing | Needed? | What the setup does |
|---|---|---|
| Arma 3 (`arma3_x64.exe`) | for the mod | looks for it (Bohemia registry key, Steam, every Steam library). Not found: you browse to the folder. Still none: the mod is skipped and the app can install it later (Install / update) |
| Microsoft Edge (or Chrome) | for the app window | present on Windows 10/11. EEM opens its window with `msedge --app`; without Edge/Chrome it opens your default browser instead. **EEM does not use the WebView2 runtime**, so none is installed |
| Visual C++ runtime | no | `EEM_x64.dll`, `EEM.exe` and `eem-server.exe` import no VC++ runtime DLL, so no redistributable is installed |
| Windows Firewall rule | only to host for other PCs | optional, off by default, asks first: inbound TCP 8090, private and domain networks, for `EEM.exe` only |
| cloudflared | only for internet tunnels | optional, off by default: downloaded from Cloudflare's official GitHub release and checked against a SHA-256 pinned in the script |
| Docker Desktop | no | never installed. Only for hosting in a container: https://www.docker.com/products/docker-desktop/ and `docker\` in this folder |

## EEM-<version>-installer.exe (BetterInstaller)

Pages: Welcome (recommended or custom), Terms (two documents, each accepted separately), Location and
components, Install, Done. The Done page offers (tick what you want):

* **Launch EEM**
* **Finish setup**: finds Arma 3 (or asks you to browse), copies `@EEM` there, removes files an older per-user
  install left (`eem-launcher.exe`, `uninstall.bat`, old shortcuts), adds a Start menu entry "EEM Server".
  It is `setup\finish-setup.cmd`; run it again any time, e.g. after moving Arma.
* **Windows Firewall** (`setup\open-firewall.cmd`, Windows asks for administrator)
* **cloudflared** (`setup\get-cloudflared.cmd`)

Silent / unattended (all options documented by `EEM-<version>-installer.exe --help`):

```
EEM-0.3.0-installer.exe --mode install --quiet --accept-terms --accept-privacy --lang en --log %TEMP%\eem-install.log
EEM-0.3.0-installer.exe --mode install --quiet --accept-terms --accept-privacy --dir D:\Tools\EEM --shortcuts desktop,startmenu --components core,mod
EEM-0.3.0-installer.exe --update --quiet                 (upgrade in place)
EEM-0.3.0-installer.exe --mode repair --quiet
"%LOCALAPPDATA%\Programs\EEM\uninstall.exe" --uninstall --quiet
```

`--quiet` installs the files only. It does not run `finish-setup`: afterwards run
`"%LOCALAPPDATA%\Programs\EEM\setup\finish-setup.cmd" -Quiet -Arma "D:\Games\Arma 3"` to copy the mod.
Exit codes: 0 ok, 1 failed, 2 bad arguments, 3 nothing installed, 4 administrator rights refused,
5 package verification failed, 6 disk space, 11 terms not accepted.

Limits of this installer (so the other three exist): it never asks for administrator rights, so it cannot add
the firewall rule by itself, it installs into one folder only (the mod copy to Arma 3 is the `finish-setup`
step), its uninstaller cannot reach `<Arma 3>\@EEM` (run `setup\remove-mod.cmd` first, or delete that folder), and
its package is not signed (it says "Unsigned package").

## install.bat

```
windows\install.bat
windows\install.bat /ARMA "D:\Games\Arma 3" /DESKTOP
windows\install.bat /Q /ACCEPT /ARMA "D:\Games\Arma 3" /NOSHORTCUTS
```

Options: `/ARMA <folder>`, `/DEST <folder>` (default `%LOCALAPPDATA%\Programs\EEM`), `/NOSHORTCUTS`,
`/DESKTOP` (also a desktop shortcut), `/NOMOD` (launcher and server only), `/Q` (never ask),
`/ACCEPT` (you accept the terms; without it the script asks, and `/Q` fails with exit code 11).

What it does, in order:

1. Terms: prints where they are and asks you to type Y.
2. Finds Arma 3: the Bohemia registry key, then Steam's install path and every library listed in
   `steamapps\libraryfolders.vdf`. If nothing is found it asks for the folder (with `/Q` it fails).
3. Copies `windows\mod\@EEM` to `<Arma 3>\@EEM` (replacing a previous EEM copy, only if it holds `mod.cpp`).
4. Copies `EEM.exe`, `eem-server.exe`, `eem.ico`, `uninstall.bat` to the program folder.
5. Creates Start menu shortcuts (EEM Launcher, EEM Server, Uninstall) with the EEM icon.
6. Registers a per-user Add/Remove Programs entry.

Everything it did is logged in `%LOCALAPPDATA%\EEM\install.log`; what to undo is in `install.txt` next to it.

## setup.exe (NSIS) and the msi

```
EEM-0.3.0-setup.exe /S /ACCEPT=1 /ARMA="D:\Games\Arma 3" [/FIREWALL=1] [/CLOUDFLARED=1] [/DESKTOP=1] /D=C:\Tools\EEM
"C:\Program Files\EEM\Uninstall EEM.exe" /S
msiexec /i EEM-0.3.0.msi /qn ACCEPTTERMS=1 ARMADIR="D:\Games\Arma 3" INSTALLMOD=1 INSTALLFOLDER="C:\Tools\EEM"
```

Without `/ACCEPT=1` (setup.exe, exit code 11) or `ACCEPTTERMS=1` (msi) a silent install is refused. `/D=` must be
the last argument. The firewall rule and cloudflared are off unless you pass the flag. The setup.exe uninstaller
removes the firewall rule it added.

## Upgrading from 0.3.0

* Same kind of install: run the new setup over it. The BetterInstaller and `install.bat` use the same default
  folder (`%LOCALAPPDATA%\Programs\EEM`); `finish-setup` then removes `eem-launcher.exe`, `uninstall.bat`, the
  old shortcuts and the old Apps & features entry.
* From the machine-wide setup.exe / msi to the per-user installer: uninstall the old one from Apps & features
  first (or keep it and use only one of them), otherwise there are two copies.
* Your data (`%LOCALAPPDATA%\EEM`: `admin.token`, server data) is never touched.

## Uninstall

* BetterInstaller: run `setup\remove-mod.cmd` (removes `<Arma 3>\@EEM`), then Windows "Apps" > EEM > Uninstall
  (or `uninstall.exe --uninstall`).
* `windows\uninstall.bat` (or Start menu > EEM > Uninstall EEM): removes `@EEM`, the program files, the shortcuts
  and the registry entry.
* setup.exe / msi: Windows "Apps" list.

All of them keep your server data and `admin.token`.

## Start Arma

Without BattlEye: the mod is not signed. The launcher starts `arma3_x64.exe` for you.

## Check the downloads

`SHA256SUMS` at the root: `certutil -hashfile windows\EEM.exe SHA256`.
