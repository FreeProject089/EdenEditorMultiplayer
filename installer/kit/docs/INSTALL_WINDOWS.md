# Install on Windows

Three ways, same result (the mod in `<Arma 3>\@EEM`, the launcher and server on disk).

| Way | Admin rights | Use when |
|---|---|---|
| `windows\install.bat` | no (per user) | default; reads like what it does, writes a log |
| `windows\EEM-<version>-setup.exe` | yes | you want a classic installer, Start menu, Add/Remove Programs |
| `windows\EEM-<version>.msi` | yes | deployment tools (`msiexec /i ... /qn ARMADIR="D:\Games\Arma 3" INSTALLMOD=1`) |

## install.bat

```
windows\install.bat
windows\install.bat /ARMA "D:\Games\Arma 3" /DESKTOP
windows\install.bat /Q /ARMA "D:\Games\Arma 3" /NOSHORTCUTS
```

Options: `/ARMA <folder>`, `/DEST <folder>` (default `%LOCALAPPDATA%\Programs\EEM`), `/NOSHORTCUTS`,
`/DESKTOP` (also a desktop shortcut), `/NOMOD` (launcher and server only), `/Q` (never ask).

What it does, in order:

1. Finds Arma 3: the Bohemia registry key, then Steam's install path and every library listed in
   `steamapps\libraryfolders.vdf`. If nothing is found it asks for the folder (with `/Q` it fails).
2. Copies `windows\mod\@EEM` to `<Arma 3>\@EEM` (replacing a previous EEM copy, only if it holds `mod.cpp`).
3. Copies `eem-launcher.exe`, `eem-server.exe`, `eem.ico`, `uninstall.bat` to the program folder.
4. Creates Start menu shortcuts (EEM Launcher, EEM Server, Uninstall) with the EEM icon.
5. Registers a per-user Add/Remove Programs entry.

Everything it did is logged in `%LOCALAPPDATA%\EEM\install.log`; what to undo is in `install.txt` next to it.

## Uninstall

`windows\uninstall.bat` (or Start menu > EEM > Uninstall EEM). Removes `@EEM`, the program files, the
shortcuts and the registry entry. It keeps your server data and `admin.token`. For the setup.exe /
msi use Windows' "Apps" list.

## Start Arma

Without BattlEye: the mod is not signed. The launcher starts `arma3_x64.exe` for you. Windows
SmartScreen warns about unsigned files: "More info", then "Run anyway".

## Check the downloads

`SHA256SUMS` at the root: `certutil -hashfile windows\eem-server.exe SHA256`.
