# Installers

Four Windows ways to install EEM, one release pipeline (`BUILD_RELEASE.bat` -> `tools/build_release.cjs` ->
`tools/build_all.cjs`). User-facing text (prerequisites, silent flags, uninstall): `installer/kit/docs/INSTALL_WINDOWS.md`.

| Artifact | Built by | Rights | Notes |
|---|---|---|---|
| `dist/EEM-<v>-installer.exe` | `tools/build_installer.cjs` (BetterInstaller) | user | recommended; native window, terms step, components, repair/update/uninstall |
| `dist/EEM-<v>-setup.exe` | `installer/eem.nsi` (NSIS) | admin | writes into Arma 3 in one elevated run |
| `dist/EEM-<v>.msi` | `installer/eem.wxs` (WiX 4+) | admin | deployment tools |
| `windows\install.bat` in the zip | `installer/kit/windows/` | user | no window |

Nothing is signed. The BetterInstaller package is unsigned on purpose (no `bpkg keygen`, no key in the repository);
Authenticode would also be needed for SmartScreen, which Ed25519 package signing does not replace.

## BetterInstaller (https://github.com/FreeProject089/BetterInstaller)

A Rust engine: one `installer.toml` + a payload folder -> `bpkg pack` -> `bpkg build` -> one self-extracting exe
(native Slint UI, no WebView). Our config is `installer/bi/installer.toml` (French strings in `installer/bi/locales/fr.toml`,
payload scripts in `installer/bi/setup/`). `tools/build_installer.cjs`:

1. finds `bpkg.exe` + `betterinstaller.exe` in `~/.eem-tools/BetterInstaller/target/release` (or `BETTERINSTALLER_HOME`, `BPKG`,
   `BETTERINSTALLER_EXE`); if absent, clones the repository (https, read only) and runs `cargo build --release -p bpkg-cli -p installer`.
   The EEM icon is compiled into the engine (`BI_ICON=installer/eem.ico`); a stamp file rebuilds it if the icon changes.
2. assembles the payload (EEM.exe, `build/@EEM`, docs, legal texts, LICENSE, `setup/`, branding from `installer/art/`),
3. packs and stamps it into `dist/EEM-<v>-installer.exe`.

Build machine needs: git, Rust (rustup.rs, MSVC toolchain, installed per user) and about 4 GB of free RAM for the first build
(Slint's compiler is heavy; on a PC with little free memory rustc crashed with `STATUS_STACK_BUFFER_OVERRUN` / "memory allocation
failed" and cargo needed `CARGO_BUILD_JOBS=1`). Later builds only stamp the package (seconds).

### What BetterInstaller does for us

Terms step (TERMS.md and PRIVACY.md each accepted, French from `*_FR.md`, consent receipts), recommended/custom install,
components, Start menu and optional desktop shortcut, Apps & features entry, uninstaller, repair, update in place, a
progress window, EN/FR, the full unattended command line (`--mode install --quiet --accept-terms --accept-privacy ...`),
exit codes, a "Launch" list on the last page, prerequisite checks.

### What it cannot do (and what we do instead)

| Need | BetterInstaller | EEM answer |
|---|---|---|
| Copy the mod into `<Arma 3>\@EEM` | installs into one folder only; no Browse for a second folder | `setup\finish-setup.cmd` (last page, default on): finds Arma 3, lets you browse, copies `@EEM`; also usable silent (`-Quiet -Arma`) |
| Find Arma 3 | a registry check only reports present/absent | same script (Bohemia key, Steam, every library) |
| Firewall rule | never elevates (`asInvoker`), no hook | **none, by design**: no setup adds a rule. Windows shows its own "Allow access" dialog the first time EEM hosts for other PCs (the program named is `runtime\node.exe`); a rule added by an older NSIS setup is still removed at uninstall (hidden `netsh` from `nsExec`) |
| Download cloudflared | a download must be a zip or an installer exe with a pinned SHA-256; cloudflared is a bare exe | `setup\get-cloudflared.cmd` (last page, default off; with no argument it runs hidden in the background and writes `%LOCALAPPDATA%\EEM\logs\get-cloudflared.log`: a launch item is only an exe path, BetterInstaller has no key to hide a window itself). The official release URL and SHA-256 are in `setup\cloudflared.json`, the same file the launcher reads for its own *Download cloudflared* button |
| WebView2 | only with a pinned hash; Microsoft's bootstrapper URL changes content | not needed: EEM opens `msedge --app` (or Chrome, else the default browser), it does not use WebView2. Edge presence is only reported |
| Remove the mod at uninstall | uninstaller only deletes the install folder | `setup\remove-mod.cmd` (run it first; documented) |
| Remove 0.3.0 leftovers | no hook | `finish-setup` removes `eem-launcher.exe`, `uninstall.bat`, old shortcuts and the old Apps & features entry |
| Visual C++ runtime | prerequisite download possible | not needed: `dumpbin /dependents` of `EEM_x64.dll` lists only WS2_32, WINHTTP, SHELL32, bcrypt, ADVAPI32, KERNEL32; `EEM.exe`/`eem-server.exe` reference no VC runtime. No `/MT` rebuild was necessary |
| Docker Desktop | optional | not installed; a link in the docs only |

### Changes that would remove those workarounds (NOT made, the repository is not ours to push to)

1. A `[[post_install]]` / `[[pre_uninstall]]` hook (run an exe/script from the install folder, with the install dir and a result in the log).
   That alone replaces `finish-setup`, `remove-mod` and lets the unattended `--quiet` install do the whole job.
2. `[[launch]] args = [...]` (a launch item with arguments, today only an exe path, and it is started with `DETACHED_PROCESS`).
3. A second, user-chosen target folder per component (`target = "{ask:arma3}"`) with a Browse step and registry/Steam detection.
4. An optional elevated step (UAC once, for a named action such as a firewall rule) instead of "never elevates".
5. `kind = "exe-file"` prerequisites: download a single file to a path inside the install dir with a pinned SHA-256.
6. A `check_registry` that tries both registry views (`WOW6432Node` is written out by hand in our config).

## NSIS and MSI

Both show the terms (license page, English or French following Windows; the MSI shows English then French), carry the
header/welcome/banner artwork generated from the logo (`python tools/gen_installer_art.py`, files in `installer/art/`),
require `/ACCEPT=1` (NSIS) or `ACCEPTTERMS=1` (MSI) when silent, and upgrade over 0.3.x. NSIS adds optional sections (cloudflared, off;
desktop shortcut, on), a "Launch EEM" finish page and removes the firewall rule an older setup added when uninstalled
(`/FIREWALL=1` no longer exists: it is ignored). The MSI has no cloudflared feature; use the app's *Download cloudflared*
button or `setup\get-cloudflared.cmd`.

## Verification

`node tools/verify_release.cjs --install` (also step 9 of `BUILD_RELEASE.bat`): layout, secrets, icons, `install.bat` into a
temp dir with a fake Arma, and the BetterInstaller setup silently into a temp dir (consent refusal, files, mod copy through
`finish-setup`, 0.3.0 leftovers removed, helper scripts dry-run, installed `EEM.exe --eem-server` answers `/v1/health`, uninstall).
Not run automatically: the NSIS setup and the msi (they need administrator rights and write HKLM / Program Files).

## The Tauri app payload

Since 0.4.2 the app in every installer is the Tauri shell (`app/`, built by `tools/build_tauri.cjs` into `dist/tauri/`): the installed
tree is `EEM.exe` + `runtime\node.exe` (unmodified, signed Node.js) + `eem-launcher.js` + `launcher\src\ui` + `build\@EEM` + `docs`.
`tools/build_all.cjs` stages it (`--sea-app` stages the old single executable instead); `tools/build_installer.cjs` (BetterInstaller),
`installer/eem.nsi` and `installer/eem.wxs` ship the same tree. Extra artifacts:

| Artifact | Notes |
|---|---|
| `dist/EEM-<v>-app-setup.exe` | the Tauri NSIS installer (per user, WebView2 downloadBootstrapper) |
| `dist/EEM-<v>-app-portable.zip` | the app folder; unzip anywhere, run `EEM.exe` |
| `dist/EEM-win-x64.exe` | the shell alone (needs `runtime\` and `eem-launcher.js` beside it) |

The Workshop "full" folder now carries `bin\eem-server.exe` (the headless server, unchanged) instead of an all-in-one `EEM.exe`.
`verify_release` runs the installed launcher through the sidecar (`runtime\node.exe eem-launcher.js --no-app`), checks that
`runtime\node.exe` still has a valid Authenticode signature, and still runs `EEM.exe --eem-server`.
