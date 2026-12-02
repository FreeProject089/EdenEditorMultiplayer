# Build

How to build every part of EEM: the Arma mod, the extension, the server, the desktop app and the
Windows installers. Coding rules and engine pitfalls are in [AGENTS.md](../AGENTS.md); running a
server for others is in [HOSTING.md](HOSTING.md); publishing is in [WORKSHOP.md](WORKSHOP.md).

## Requirements

| Tool | Version | Needed for |
|---|---|---|
| Node.js | 22.18 or newer | server, launcher, tests, every `tools/*.cjs` |
| Python | 3.10 or newer | `tools/pack_pbo.py` and the image tools |
| Arma 3 | Steam | the engine autotest only |
| `tsc` | dev dependency | typecheck |
| MSVC (Visual Studio C++ build tools) | 2022 or newer | the extension DLL |
| Rust, `cargo install tauri-cli` | | the desktop app (`app/`) |
| NSIS 3, WiX v4+ | | the `.exe` and `.msi` installers |

Node runs the TypeScript by stripping the types; 22.18 is the first version that does it without a
flag. That is why runtime values in this repository are CommonJS (`AGENTS.md` section 3).

```powershell
cd server
npm install
```

`typescript` and `@types/node` only serve `tsc --noEmit`. The server and the launcher run with no
`node_modules`.

## Layout

```text
EEM/
├── addon/       the mod source: config.cpp, functions/*.sqf, scripts/  -> one PBO
├── extension/   the C++ extension (EEM_x64.dll) and its spec
├── server/      the session server (HTTP + WebSocket)
├── launcher/    the local service and web UI of the EEM app
├── app/         the Tauri shell of the EEM app
├── installer/   NSIS, WiX and BetterInstaller definitions, installer kit
├── tests/       server and launcher tests (real sockets)
├── tools/       packers, generators, linters, build scripts
└── docs/        this documentation
```

`version.json` is the one file that holds the addon, server and launcher versions and the protocol
number. After editing it, run `node tools/gen_version.cjs`; `node tools/version.test.mjs` fails if a
generated constant drifts.

## The Arma mod

```powershell
python tools/pack_pbo.py                    # build/@EEM/addons/eem.pbo
python tools/pack_pbo.py --install          # build, then copy @EEM next to the game
python tools/pack_pbo.py --force-autotest   # build/@EEM-TEST (autotest build)
```

The packer:

1. walks `addon/`, skipping files that start with `.`;
2. writes `$PBOPREFIX$` as the first entry, from `addon/$PBOPREFIX$` when it exists, otherwise the PBO's stem (`eem`);
3. copies `build/dll/EEM_x64.dll` to the root of the mod folder, where Arma loads extensions from (`@EEM\EEM_x64.dll`), and never writes to the Arma root;
4. copies `tools/mod.cpp` and its images (`tools/mod/*.paa`) next to `addons/`;
5. for a normal build, runs `node tools/sign_pbo.cjs <mod> --after-pack` (see "Signing").

`--install` copies the built folder to the game folder (`EEM_ARMA_DIR`, default
`C:\Program Files (x86)\Steam\steamapps\common\Arma 3`), replacing the previous copy. It fails if the
DLL is missing from the installed mod, and warns about a stale `EEM_x64.dll` in the Arma root (which
can shadow the mod's copy) without deleting it. `tools\build.bat` wraps the same steps: `build.bat`
builds and installs `@EEM`, `--test` also builds `@EEM-TEST`, `--clean` removes `build\` first,
`--run` launches Arma with `@EEM-TEST`; it compares built and installed sizes.

### PBO format

`tools/pack_pbo.py` writes the format itself, with no dependency: uncompressed entries (a path, a
size, the bytes), an empty terminator entry, then the concatenated data. Order does not matter except
for the prefix entry, which is first. An unsigned PBO loads in local Eden and single player; a server
with `verifySignatures=2` needs a `.bisign`.

### Autotest build

`--force-autotest` writes `build/@EEM-TEST/addons/eem.pbo` and changes one line of
`scripts/init3DEN.sqf`:

```sqf
if (!isNil "_at" && {_at isEqualTo 1}) then {
```

becomes

```sqf
if (true) then { // FORCED by --force-autotest (test build only)
```

The autotest then runs on every Eden open instead of waiting for the `EEM_autotest` mission
attribute. The packer fails (`assert`) if the hook is not found, rather than building a test build
that tests nothing. The autotest build is not signed. Running it is described in
[TESTING.md](TESTING.md).

### Signing

A repack changes the PBO bytes, so any `.bisign` beside it is stale. After a normal build,
`tools/sign_pbo.cjs --after-pack` re-signs with the maintainer's key (`DSSignFile` from Arma 3 Tools)
and checks it (`DSCheckSignatures -deep`); with no key configured it only warns. The key is never in
the repository. It is looked up in this order:

1. `EEM_SIGN_KEY`: the full path of the `.biprivatekey`;
2. `tools/signing.local.json` (untracked): `{ "privateKey": "D:\\keys\\EEM.biprivatekey" }`;
3. `%LOCALAPPDATA%\EEM\signing.json`, same shape.

A key inside the repository is refused.

```powershell
node tools/sign_pbo.cjs           # sign build/@EEM, then check
node tools/sign_pbo.cjs --check   # check only, no key needed
```

`node tools/workshop.cjs` refuses a folder whose PBO is unsigned, whose signature is older than the
PBO, or whose signature matches no `.bikey` in `keys/`. See [WORKSHOP.md](WORKSHOP.md).

### Manual install

`--install` is the normal path. By hand: copy `build\@EEM` into the Arma 3 folder and start the game
with `-mod=@EEM`. The EEM app installs the mod itself ([LAUNCHER.md](LAUNCHER.md)).

### Server address in the mod

The client picks its server address in this order (`fn_serverUrl`): the launch intent written by the
EEM app, the address typed in the panel (profile variable `EEM_serverUrl`), the mission attribute
`EEM_url` (a shared mission can carry one), then `ws://127.0.0.1:8090`.

### `config.cpp`

- Arrays inherited from the base game are extended with `+=` (`items[] += { "EEM_Folder" };`); `=` replaces them and breaks the native menu.
- In a `ctrlMenuStrip`, `items[]` names other classes; a name with no class stops the config from loading. `ctrlMenuStrip` supports one level of submenus and has no native separator.
- The panel block between `EEM-UI-BEGIN` and `EEM-UI-END` is generated by `tools/gen_dock.cjs`.
- `node tools/config_lint.cjs` checks the whole file; `node tools/check_dialog.cjs` checks that every control the code expects exists and every button has a handler.

## The extension

`extension/eem_extension.cpp` is the DLL the SQF talks to with `"EEM" callExtension [...]`: network
transport (WebSocket and HTTP to the server) and the mission-files watcher. Its interface is in
`extension/EEM_EXTENSION_SPEC.md`.

```powershell
extension\build.bat      # build\dll\EEM_x64.dll, MSVC x64, links ws2_32 and winhttp
```

`build/dll/EEM_x64.dll` is committed, so a build without MSVC still ships a DLL. The extension writes
a traffic log to `%TEMP%\EEM_traffic.log` (`SEND`, `RECV`, `INFO` lines). Self-tests outside the game:
`extension/ext_selftest.py`, `extension/server_selftest.py`, `extension/mfile_selftest.py`.

BattlEye refuses an unsigned DLL: Eden must be started without BattlEye
([TROUBLESHOOTING.md](TROUBLESHOOTING.md)).

## JSON on the SQF side

SQF has no JSON library. `fn_jsonParse` reads the protocol's JSON; writers build strings with
`fn_jsonEscape`, `fn_valToJson`, `fn_numToJson`, `fn_vecToJson`, `fn_opToJson`, `fn_msgToJson`,
`fn_hashToJson` and `fn_digestJson`. Every user-supplied string goes through `fn_jsonEscape`; a raw
`"` makes a malformed frame that the server drops. Unknown fields are ignored on both sides (protocol
`v:1` is additive, [PROTOCOL.md](PROTOCOL.md)).

Logging: `diag_log text format ["[EEM] %1", _x];`. Without `text`, the RPT line is the quoted string
form, harder to read and grep.

## The server

```powershell
node server/src/index.ts --port 8090
```

`--data DIR` sets the data folder (default `%LOCALAPPDATA%\EEM\server` on Windows). With no admin token the admin
API answers only loopback requests. Every option, environment variable, public mode, Docker and Linux
service is in [HOSTING.md](HOSTING.md).

## The EEM app

The desktop app is a local Node service (`launcher/src`) with a web UI, inside a Tauri v2 shell
(`app/`).

```powershell
node launcher/src/index.ts --port 8181 --server http://127.0.0.1:8090   # the service alone, in a browser
node tools/build_tauri.cjs [--no-installer] [--skip-cargo] [--keep-stage]
```

`build_tauri.cjs` writes, under `dist/` (not committed):

| Output | Content |
|---|---|
| `dist/tauri/` | `EEM.exe`, `runtime/node.exe`, `eem-launcher.js`, `launcher/`, `build/@EEM`, `docs/`: the portable app folder |
| `dist/EEM-<v>-app-setup.exe` | Tauri NSIS installer (WebView2 bootstrapper) |
| `dist/EEM-<v>-app-portable.zip` | the app folder, zipped |

The sidecar is the unmodified official `node.exe` plus a plain JS bundle (`tools/lib/bundle.cjs`), so
its signature stays valid. There is no npm build: the front end is `launcher/src/ui`. The app itself
is described in [LAUNCHER.md](LAUNCHER.md).

## Every distributable

```powershell
node tools/build_all.cjs [--no-pack] [--skip nsis,msi,bi,linux,win,zip] [--out DIR] [--sea-app]
```

| Output | What it is |
|---|---|
| `dist/EEM-<v>.zip` | tester folder, needs Node (`tools/release.cjs`) |
| `dist/EEM-<v>-installer.exe` | BetterInstaller setup, the primary Windows installer (per-user) |
| `dist/EEM-<v>-setup.exe` | NSIS installer: mod, app, server |
| `dist/EEM-<v>.msi` | WiX installer, same content |
| `dist/eem-server-win-x64.exe` | standalone server (Node SEA, no Node needed) |
| `dist/eem-server-linux-x64` | standalone server for Linux x64 (Node SEA, injected from Windows) |
| `dist/eem-linux-x64` | the EEM app for Linux x64 (launcher UI and server in one file; `install-app.sh` adds the `.desktop` entry) |
| `dist/eem-server-<v>-linux.tar.gz` | plain JS bundle, `start.sh` and a systemd unit (needs Node 22.18+) |
| `dist/SHA256SUMS` | checksums |

`build_all.cjs` takes the Windows app from `dist/tauri/` (run `build_tauri.cjs` first;
`tools/build_release.cjs`, called by `BUILD_RELEASE.bat`, does both). `--sea-app` builds the app as a
Node single executable instead. A missing build tool skips its artifact, names what is missing and
exits 1, so a partial build is never mistaken for a full one. Build-time tools (postject, the official
Linux node binary, checked by SHA-256) are cached in `~/.eem-tools`. Nothing is signed, committed or
published by these scripts.

## Windows installers

| Installer | Built by | Definition |
|---|---|---|
| BetterInstaller `dist/EEM-<v>-installer.exe` | `node tools/build_installer.cjs [--stage DIR] [--out DIR] [--rebuild-engine]` | `installer/bi/installer.toml` |
| NSIS `dist/EEM-<v>-setup.exe` | `build_all.cjs` | `installer/eem.nsi` |
| WiX `dist/EEM-<v>.msi` | `build_all.cjs` | `installer/eem.wxs` |
| batch, in the release folder | copied from the kit | `installer/kit/windows/install.bat` (`windows\install.bat` in the zip) |

- None of them is signed. BetterInstaller says "Unsigned package".
- BetterInstaller is cloned and built once with cargo into `~/.eem-tools/BetterInstaller` (`BETTERINSTALLER_HOME`, or `BPKG` / `BETTERINSTALLER_EXE` to point at existing binaries). Pipeline: payload folder → `bpkg pack` → `bpkg build`.
- Steps BetterInstaller cannot do natively run from small scripts in the payload: `setup\finish-setup.cmd`, `setup\get-cloudflared.cmd` (with `setup\cloudflared.json`) and `setup\remove-mod.cmd`. No firewall rule is added and no VC runtime is needed.
- NSIS puts the mod in `<Arma 3>\@EEM` and the app and server in `Program Files\EEM`, with a Start menu entry and an uninstaller; the MSI has the same content and an "Arma 3 folder" page. Both need admin. They find Arma 3 from the Bohemia registry key, the Steam registry keys and every library in `steamapps\libraryfolders.vdf`, otherwise they ask. With no usable Arma folder a silent install skips the mod.
- Silent installs need the terms accepted explicitly: `setup.exe /S /ACCEPT=1 /ARMA="D:\Games\Arma 3" [/CLOUDFLARED=1] [/DESKTOP=0] /D=C:\Where\EEM` (`/D=` last; without `/ACCEPT=1` the exit code is 11) and `msiexec /i EEM-<v>.msi /qn ACCEPTTERMS=1 ARMADIR="D:\Games\Arma 3" INSTALLMOD=1 INSTALLFOLDER="C:\Tools\EEM"`.
- `node tools/verify_release.cjs --install` checks an installed copy.
- `node tools/verify_dist.cjs [--wsl]` runs what was built: it starts the Windows server and app executables and asks `/v1/health`, installs the NSIS setup silently into a temp folder with a fake Arma folder (never the real one), checks the files, uninstalls, and unpacks the MSI as an administrative image (`msiexec /a`). `--wsl` also runs the Linux binary and the tar.gz under WSL. A real per-machine MSI install, the wizard pages and SmartScreen are not covered.

### Build tools for the installers

- NSIS 3: found through `NSIS_HOME`, `PATH`, `Program Files (x86)\NSIS`, scoop, choco or `~/.eem-tools/nsis-*`. Without admin, unzip `nsis-3.x.zip` into `~/.eem-tools`.
- WiX v4+: `dotnet tool install --global wix`, then `wix extension add -g WixToolset.UI.wixext`. `installer/eem.wxs` is v4 syntax; WiX 3 cannot build it. WiX 6+ asks once for its EULA (`wix eula accept wix7`).
- npm and internet on the first run only (postject, the Linux node binary).

### Single executables

`tools/lib/bundle.cjs` strips the TypeScript types with `node:module` `stripTypeScriptTypes` and joins
the files into one plain JS file. `node --experimental-sea-config` makes the blob and `postject`
injects it into a copy of `node.exe`, or into the official Linux `node` (same version, checked against
`SHASUMS256.txt`), so the Linux binary is built from Windows. `dist/EEM-win-x64.exe` is a copy of the
Tauri `EEM.exe`; with `--sea-app` it is the Node single executable holding the app and the server
(`EEM.exe --eem-server` runs the server).
- The user-facing install text shipped in the kit is `installer/kit/docs/INSTALL_WINDOWS.md` (with `INSTALL_LINUX.md`).

## Checks

The commands are listed in [AGENTS.md](../AGENTS.md) section 5 and in
[CONTRIBUTING_GUIDE.md](CONTRIBUTING_GUIDE.md). Testing is in [TESTING.md](TESTING.md).

## Reference pages

The Bohemia wiki (<https://community.bistudio.com/wiki/Main_Page>) pages used most, by title: `SQF
Syntax`, `Arma 3: Commands`, `PreProcessor`, `HashMap`, `PBO File Format`, `Arma 3: mod.cpp`,
`CfgPatches`, `Config Syntax`, `ctrlMenuStrip`, `Eden Editor`, `Eden Editor: Setting Attributes`.
Node type stripping: <https://nodejs.org/api/typescript.html>.
