# Build

!!! abstract "In short"
    Everything EEM ships is built by scripts in `tools/`: no npm build, no CI-only step. To try an SQF change, run
    `python tools/pack_pbo.py --install`. To build every distributable of a version, run `tools\build_release.bat`.

<a id="the-two-builds-you-will-actually-run"></a>

## Which build do I run?

Two builds cover nearly everything. Build one piece alone when only that piece changed (sections below).

| You want to | Run |
|---|---|
| try an SQF change in Eden | `python tools/pack_pbo.py --install` (builds `build/@EEM` and copies it next to Arma 3) |
| run the autotest | `python tools/pack_pbo.py --force-autotest` (builds `build/@EEM-TEST`) |
| build every distributable of a version | `tools\build_release.bat` |

Which tool in `tools/` does what, with every argument: [tools/README.md](../../tools/README.md). `tools\dev.bat` lists
them by job and runs any of them (`tools\dev.bat help`).

Publishing is in [Release](release.md). Coding rules and engine traps are in [AGENTS.md](../../AGENTS.md).

<a id="requirements"></a>

## What do I need installed?

Node and Python for almost everything; the rest only for the part it builds.

| Tool | Version | Needed for |
|---|---|---|
| Node.js | 22.18 or newer | tests, every script in `tools/` |
| Python | 3.10 or newer | `tools/pack_pbo.py`, the image tools, the docs site |
| Arma 3 | Steam | the engine autotest only |
| `tsc` | dev dependency of `tests/` | typecheck |
| MSVC (Visual Studio C++ build tools) | 2022 or newer | the extension DLL |
| Rust (cargo) | stable | `server-rs/` and `app-native/`, the programs that ship; target `x86_64-unknown-linux-musl` for the Linux server |
| NSIS 3, WiX v4 or newer | | the `.exe` and `.msi` installers |

### Why is there only one npm install?

It is for the typecheck. Node runs the TypeScript by stripping the types, with no build step, so runtime code here is
CommonJS (AGENTS.md section 3).

```powershell
cd tests
npm ci
./node_modules/.bin/tsc --noEmit -p tsconfig.json
```

`typescript` and `@types/node` exist only for `tsc --noEmit`. The tests themselves run with no `node_modules` at all.

### Does any build tool reach a player?

No. "Zero runtime dependency" (AGENTS.md rule 3) is about what ships. These stay on the build machine:

- the typecheck (`typescript`, `@types/node`);
- NSIS, WiX and BetterInstaller;
- MkDocs for the docs.

The native app compiles a short list of crates into its executable (`eframe`, `miniz_oxide`, `windows-sys`). The
Rust server uses the standard library only, no third-party crate.

<a id="versions"></a>

## How do I change a version number?

Edit `version.json`, then run `node tools/gen_version.cjs`. It holds the addon, server and launcher versions and the
protocol number. `node tools/version.test.mjs` fails when a generated constant has drifted from it.

<a id="the-mod"></a>

## How do I build the mod?

Run `python tools/pack_pbo.py`. It writes `build/@EEM/addons/eem.pbo`.

```powershell
python tools/pack_pbo.py                    # build/@EEM/addons/eem.pbo
python tools/pack_pbo.py --install          # build, then copy @EEM into the game folder
python tools/pack_pbo.py --force-autotest   # build/@EEM-TEST, the autotest build
python tools/pack_pbo.py --unsigned         # build/@EEM without signing, said in the output (tests, a fresh clone)
```

`build/` is not in git. A fresh clone has none of it until this runs; every file in it comes back from the commands
on this page.

### What does the packer do?

1. Walks `addon/` and skips files that start with a dot.
2. Writes the `$PBOPREFIX$` entry first: from a `$PBOPREFIX$` file in the addon folder, else the PBO name (`eem`).
3. Packs each official compatibility addon of `addons/` into its own `eem_addon_<id>.pbo` next to `eem.pbo` ([Mod compatibility](mod-compat.md)).
4. Copies `EEM_x64.dll` to the mod folder's root, where Arma loads extensions. It never writes to the Arma root.
5. Copies `tools/mod.cpp` and its images (`assets/arma/*.paa`) next to `addons/`; for `@EEM`, also the public key `keys/EEM.bikey` into `keys/`.
6. Signs a normal build (not `--unsigned`) with `node tools/sign_pbo.cjs <mod> --after-pack` ([Release](release.md#signing)).

For the DLL it takes the newer of `build/dll/EEM_x64.dll` (your MSVC build) and `prebuilt/EEM_x64.dll` (the copy in
git), and prints which.

The packer writes the PBO format itself: uncompressed entries (path, size, bytes), an empty terminator, then the
data. An unsigned PBO loads fine in local Eden; a server with `verifySignatures=2` needs a `.bisign`.

### Why must I install the build?

Arma loads the mod from the game folder, not from `build\@EEM`. Build without installing and you test whatever was
there before: a full autotest once passed against a PBO an hour old.

- `--install` copies the built folder to `EEM_ARMA_DIR` (default `C:\Program Files (x86)\Steam\steamapps\common\Arma 3`).
- It fails when the DLL is missing from the installed mod.
- It warns about a stale `EEM_x64.dll` in the Arma root, which can shadow the mod's copy, and leaves it alone.

`tools\build.bat` builds and installs in one go, then compares the built and installed sizes.

| `build.bat` option | Effect |
|---|---|
| `--test` | also builds and installs `@EEM-TEST` |
| `--clean` | removes `build\` first |
| `--run` | starts Arma with `@EEM-TEST` after the build |

<a id="the-autotest-build"></a>

### How is the autotest build different?

It runs the autotest on every Eden open. `--force-autotest` writes `build/@EEM-TEST/addons/eem.pbo` and replaces the
autotest guard in `addon/scripts/init3DEN.sqf` with `if (true) then {`.

- Without it, the autotest waits for the `EEM_autotest` mission attribute.
- The packer stops if it cannot find the guard, so a test build never quietly tests nothing.
- The test build is not signed.

Running it is in [Testing](testing.md#engine-autotest).

<a id="generated-parts-of-the-mod"></a>

### Which mod files are generated?

Several files in `addon/`, and the build does not regenerate them. After changing a source, run its generator and
commit both.

| You changed | Run |
|---|---|
| `i18n/strings.json` or a language file | `node tools/gen_i18n.cjs`, then `node tools/gen_dock.cjs` |
| the panel layout | `node tools/gen_dock.cjs` |
| `theme/tokens.json` | `node tools/gen_theme.cjs` |
| an official addon in `addons/` | `node tools/gen_compat.cjs` |
| a brand file under `assets/` | `node tools/sync_assets.cjs` |

All but `gen_theme` take `--check`: it writes nothing and fails when a committed output is stale. For the theme,
`node tools/theme.test.mjs` does that job. The full list of generated files is in
[Contributing](contributing.md#files-you-do-not-edit-by-hand).

<a id="configcpp"></a>

### What breaks `config.cpp`?

- An inherited base-game array set with `=` instead of `+=`: it replaces the array and breaks the native menu.
- In a `ctrlMenuStrip`, an `items[]` name with no class: the config stops loading.
- A hand edit between `EEM-UI-BEGIN` and `EEM-UI-END`: that block is written by `tools/gen_dock.cjs`.

`node tools/config_lint.cjs` checks the whole file. `node tools/check_dialog.cjs` checks that every control the code
expects exists and every button has a handler. Parser traps are in AGENTS.md 4.10 and 4.19.

<a id="server-address-in-the-mod"></a>

### Which server address does the mod use?

The first one set, in this order (`EEM_fnc_serverUrl`):

1. the launch intent written by the app;
2. the address typed in the panel (profile variable `EEM_serverUrl`);
3. the mission attribute `EEM_url`;
4. `ws://127.0.0.1:8090`.

<a id="json-on-the-sqf-side"></a>

### JSON on the SQF side: how do I read and write it?

Read with `EEM_fnc_jsonParse`. Write with `EEM_fnc_jsonEscape`, `EEM_fnc_valToJson` and the other `fn_*ToJson`
functions; SQF has no JSON library.

Every user string goes through `EEM_fnc_jsonEscape`. One raw quote makes a malformed frame, and the server drops it.

Log with `diag_log text format ["[EEM] %1", _x];`. Without `text`, the RPT line comes out quoted and is harder to grep.

<a id="the-extension"></a>

## How do I build the extension DLL?

Run `extension\build.bat`. It writes `build\dll\EEM_x64.dll` (MSVC x64, links ws2_32 and winhttp).

`extension/eem_extension.cpp` is the DLL the SQF calls with `"EEM" callExtension [...]`: WebSocket and HTTP
transport, the mission-files watcher, the local server and the tunnel. Its interface is in [Extension](extension.md).

### Why refresh `prebuilt/` after a change?

`prebuilt/EEM_x64.dll` is the one DLL in git, so a machine without MSVC (and the Linux release job) still ships one.
`build/dll/` is not in git. After changing `extension/eem_extension.cpp`, refresh the copy in the same commit:

```powershell
extension\build.bat
node tools/prebuilt_dll.cjs --update   # copies build\dll\EEM_x64.dll to prebuilt\ and rewrites its stamp
```

`tools\check.bat` runs `node tools/prebuilt_dll.cjs`. It fails when the source changed after the stamp, or when the
DLL is not the one the stamp describes.

It cannot prove the DLL came from that source (MSVC output differs between builds); it catches a forgotten refresh.

### How do I test the DLL outside the game?

With four self-tests: `extension/ext_selftest.py`, `extension/server_selftest.py`, `extension/mfile_selftest.py`,
`extension/hosting_selftest.py`. They load `build\dll\EEM_x64.dll` by default; without MSVC, pass
`prebuilt\EEM_x64.dll` as the argument.

<a id="the-servers"></a>

## How do I build the server?

With cargo, in `server-rs/`. It ships, and uses the standard library only.

```powershell
cd server-rs
cargo build --release      # target\release\eem-server.exe, and eem.exe (the command line)
```

`--data DIR` sets the data folder. Every flag and environment variable is in [Server](server.md).

### How do I build the Linux server?

From Windows, with the musl target and the linker that comes with Rust (no C toolchain):

```powershell
rustup target add x86_64-unknown-linux-musl
node tools/build_rust.cjs          # also writes dist/rust/linux/eem-server and eem
```

Details and cross-checks: `server-rs/README.md` and [Server](server.md#rust-server).

### Is the Node server still built?

No. The Rust server replaced it, and it was removed from the repository in 0.7.0. The protocol suite runs against the
Rust binary only; the Node server's history stays in git.

<a id="the-eem-app"></a>

## How do I build the EEM app?

With cargo, in `app-native/`. It ships as `EEM.exe`.

```powershell
cd app-native
cargo run                  # debug build, opens the window
cargo build --release      # target\release\eem-app.exe, shipped as EEM.exe
cargo test
```

Its build script does two things:

- embeds the user guides in the order of `tools/site_docs/nav.cjs`, so a page added there shows up in the app;
- writes the Windows version resource from `version.json` (`launcher`). The game's extension picks the newest `EEM.exe` it finds by that number.

Test variables, screenshots and the layout matrix are in `app-native/README.md`. The app itself is in
[The EEM app](app.md). The 0.6 app (a Node service inside a Tauri shell) was removed in 0.7.0.

### Which program names ship?

They are decided in one place, `tools/lib/rust_bins.cjs`, which every packaging script reads. The cargo name stays
`eem-app`, so it never collides with the server's `eem` in a shared target folder.

| In every package | Built from |
|---|---|
| `EEM.exe` | `app-native` (`eem-app`) |
| `eem-server.exe` | `server-rs` (`eem-server`) |
| `cli\eem.exe` | `server-rs` (`eem`); in `cli\` because `eem.exe` and `EEM.exe` are the same name on Windows |
| `setup\cloudflared.json` | `installer/bi/setup/cloudflared.json`, the one tunnel pin; the app and the extension read it there |

`node tools/build_rust.cjs [--out DIR] [--target-dir DIR] [--skip-linux] [--skip-cargo]` builds the three programs
(release profile, `--locked`). It checks the app's version resource and lays the folder out in `dist/rust/windows`,
plus `dist/rust/linux` for the static server and command line.

<a id="the-docs-site"></a>

## How do I build the docs site?

With MkDocs, from the repository root. Pass `--strict`: any warning fails the build.

```powershell
python -m pip install -r requirements-docs.txt
python -m mkdocs build --strict      # zero warnings, or it fails
python -m mkdocs serve               # live preview on http://127.0.0.1:8000/docs/
```

- Source: Markdown in `docs/`, the Material theme and the static-i18n plugin, configured in `mkdocs.yml`.
- Output: `site/docs`.
- `tools/mkdocs/hooks.py` adds admonitions from plain quotes, local diagrams, the French legal pages and a strict content policy.
- `requirements-docs.txt` pins the versions. These tools stay on the build machine.

The page list lives in two places: the `nav` of `mkdocs.yml` for the site, and `tools/site_docs/nav.cjs` for the
app's build. `node tools/docs_check.cjs` fails when they disagree, and on much else ([Release](release.md#docs-check)).
The rest of the website, outside `site/docs`, is described in `site/README.md`.

<a id="every-distributable"></a>

## How do I build every distributable?

Build the Rust programs, then package them.

```powershell
node tools/build_rust.cjs
node tools/build_all.cjs [--no-pack] [--skip nsis,msi,bi,linux,win,zip] [--out DIR]
```

`build_all.cjs` takes the programs from `dist/rust`. A missing build tool skips its output, names what is missing
and exits 1, so a partial build never passes for a full one.

??? info "Outputs under `dist/`"
    | File | What it is |
    |---|---|
    | `EEM-<v>.zip` | portable folder: the mod with the app in `@EEM\bin` (`tools/release.cjs`), nothing to install |
    | `EEM-<v>-installer.exe` | BetterInstaller setup, the main Windows installer (per user) |
    | `EEM-<v>-setup.exe` | NSIS installer: mod, app, server |
    | `EEM-<v>.msi` | WiX installer, same content |
    | `EEM-win-x64.exe` | the EEM app |
    | `eem-server-win-x64.exe` | the server |
    | `eem-cli-win-x64.exe` | the command line |
    | `eem-server-linux-x64` | the server for Linux x64, static |
    | `eem-cli-linux-x64` | the command line for Linux x64, static |
    | `eem-server-<v>-linux.tar.gz` | the static server and command line, `start.sh`, a systemd unit; nothing to install |
    | `eem-app-<v>-linux-x64.tar.gz` | the Linux app with `eem-server` and `eem`, `install-app.sh` (`tools/linux_app.cjs`, built in Docker) |
    | `eem-server-linux-arm64`, `eem-cli-linux-arm64` | the server and command line for Linux arm64, when `build_rust.cjs` made them |
    | `EEM-<v>.zip.sha256` | the portable zip's hash, read by the app's update ([Release](release.md#which-hash-does-the-apps-update-need)) |
    | `SHA256SUMS` | checksums |

The Linux app is built only when Docker runs; without it, `build_all.cjs` reports it as not built.

`tools/build_release.cjs`, which `tools/build_release.bat` calls, runs the whole chain: extension, PBO, the Rust
programs, `build_all.cjs`, Workshop folders, changelog, release folder and verification ([Release](release.md)).

<a id="windows-installers"></a>

## Windows installers: how are they built?

Three come out of the build, plus a batch file copied from the kit. None of them is signed.

| Installer | Built by | Definition |
|---|---|---|
| BetterInstaller `EEM-<v>-installer.exe` | `node tools/build_installer.cjs [--stage DIR] [--out DIR] [--rebuild-engine]` | `installer/bi/installer.toml` |
| NSIS `EEM-<v>-setup.exe` | `build_all.cjs` | `installer/eem.nsi` |
| WiX `EEM-<v>.msi` | `build_all.cjs` | `installer/eem.wxs` |
| batch, in the release folder | copied from the kit | `installer/kit/windows/install.bat` |

### What does each installer do?

- BetterInstaller installs per user. Steps it cannot do run from scripts in the payload: `setup\finish-setup.cmd`, `setup\get-cloudflared.cmd`, `setup\remove-mod.cmd`.
- NSIS puts the mod in `<Arma 3>\@EEM`, and the app and server in `Program Files\EEM`. The MSI has the same content.
- NSIS and MSI need admin rights. They find Arma from the Bohemia registry key, the Steam keys and every Steam library.
- No installer adds a firewall rule.

### How do I install silently?

| Installer | Command |
|---|---|
| NSIS | `setup.exe /S /ACCEPT=1 /ARMA="D:\Games\Arma 3" [/CLOUDFLARED=1] [/DESKTOP=0] /D=C:\Where\EEM` |
| MSI | `msiexec /i EEM-<v>.msi /qn ACCEPTTERMS=1 ARMADIR="D:\Games\Arma 3" INSTALLMOD=1 INSTALLFOLDER="C:\Tools\EEM"` |

For NSIS, `/D=` comes last. Without `/ACCEPT=1` the exit code is 11.

### How do I check what was built?

Run `node tools/verify_dist.cjs [--wsl]`.

1. The server answers `/v1/health`.
2. The NSIS setup installs silently into a temp folder, with a fake Arma folder.
3. The installed `eem-server.exe`, `cli\eem.exe status` and `EEM.exe --eem-server` answer.
4. It uninstalls.

`--wsl` also runs the Linux binary and the tarball under WSL.

### Where do the installer tools come from?

| Tool | Where it is found |
|---|---|
| BetterInstaller | cloned and built once with cargo into `~/.eem-tools/BetterInstaller` (`BETTERINSTALLER_HOME`, or `BPKG` and `BETTERINSTALLER_EXE` for existing binaries) |
| NSIS 3 | `NSIS_HOME`, `PATH`, `Program Files (x86)\NSIS`, scoop, choco or `~/.eem-tools/nsis-*` |
| WiX | `dotnet tool install --global wix`, then `wix extension add -g WixToolset.UI.wixext`. `installer/eem.wxs` uses v4 syntax |

## Reference

- Bohemia wiki pages used most: SQF Syntax, Arma 3: Commands, PreProcessor, HashMap, PBO File Format, Arma 3: mod.cpp, CfgPatches, Config Syntax, ctrlMenuStrip, Eden Editor.
- Node type stripping: https://nodejs.org/api/typescript.html.
