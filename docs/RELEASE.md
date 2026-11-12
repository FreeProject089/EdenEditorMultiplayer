# Release checklist

A release here is an unsigned test build for real users. Nothing is signed, published or
tagged by a script: a human does that. Testers follow `docs/TESTERS.md`.

## Checklist

1. **Version.** Edit `version.json`, then `node tools/gen_version.cjs`, then `node tools/version.test.mjs`.
   The release folder and zip are named after the addon version (`EEM-<addon>`).
2. **Checks.**
   ```bash
   node tests/run.ts
   (cd server && ./node_modules/.bin/tsc --noEmit -p tsconfig.json)
   node tools/module_shape.cjs
   node tools/check_encoding.cjs
   node tools/version.test.mjs
   node security/gate.test.mjs
   ```
3. **Autotest in Eden.** `python tools/pack_pbo.py --force-autotest`, open Eden with `@EEM-TEST`
   (`tools\test_game.bat`), expect `DONE ... fail=0`. See `AGENTS.md` section 6.
4. **Duo test on two PCs.** One host, one joiner, the list in `docs/TESTERS.md` section 5. One PC
   cannot run two Arma instances reliably (`AGENTS.md` 4.24).
5. **Build the release.** `node tools/release.cjs` (runs `tools/pack_pbo.py`; `--no-pack` reuses
   `build/`). Output: `dist/EEM-<version>/`, `dist/EEM-<version>.zip` and `.zip.sha256`.
6. **Verify the zip.** `node tools/release_verify.cjs` lists the files with sizes, refuses secrets
   and data, checks `SHA256SUMS`, extracts to a temp folder, starts the server from it on a free
   port and asks `/v1/health` and `/v1/info`. It must end with `VERIFY OK`.
7. **Docker.** `tools\docker_up.bat` (or `tools/docker_up.sh`), then
   `curl http://127.0.0.1:8090/v1/health` returns `ok:true`; `docker compose -f deploy/docker-compose.yml down`.
8. **Checksums.** Publish `dist/EEM-<version>.zip.sha256` next to the zip; the `SHA256SUMS` inside
   covers every file.
9. **Hand over.** Give testers the zip, the checksum, and the server address and session password.
   Never the `admin.token`.

## What is in the zip

`@EEM/` (PBO, `EEM_x64.dll`, `mod.cpp`, logos), `launcher/src`, `server/src` (runtime files, no
tests, no `node_modules`), `build/@EEM` (the copy the launcher installs from), `docs/*.md`,
`Start EEM Launcher.bat`, `Start EEM Server.bat`, `eem-server.example.json`, `README_FIRST.txt`
(FR+EN), `SHA256SUMS`. Zero npm dependencies: Node 22.18+ is enough.

Never in it: `admin.token`, `eem-server.json`, `.env`, `data/`, logs, keys, `.bikey` / `.bisign`.
`tools/release.cjs` refuses to build if one is present.

## Installers and server binaries: `tools/build_all.cjs`

One command builds everything into `dist/` (`tools\build_all.bat` is the same thing):

```bash
node tools/build_all.cjs                    # packs the PBO, then builds all of the below
node tools/build_all.cjs --no-pack          # reuse build/@EEM
node tools/build_all.cjs --skip msi,linux   # leave some out (zip, win, linux, nsis, msi)
node tools/verify_dist.cjs [--wsl]          # run what was built (see "Verify")
```

| File | What | Needs on the target |
|---|---|---|
| `EEM-<v>.zip` | tester folder with `.bat` launchers | Node 22.18+ |
| `EEM-<v>-installer.exe` | BetterInstaller setup, the recommended Windows installer (per user, app + mod + server, repair and uninstall) | nothing |
| `EEM-<v>-app-setup.exe`, `EEM-<v>-app-portable.zip` | the Tauri desktop app (`EEM.exe` + `runtime
ode.exe` + `eem-launcher.js`) from `tools/build_tauri.cjs`: its own NSIS setup, or the folder zipped. The mod is added separately | WebView2 |
| `EEM-<v>-all.zip` | the release folder zipped (`dist/release/EEM-<v>/`) by `tools/build_release.cjs`, with `CHANGELOG-<v>.md` | nothing |
| `EEM-<v>-setup.exe` | NSIS installer: mod to `<Arma 3>\@EEM`, launcher + server to `Program Files\EEM`, Start menu, uninstaller | nothing (admin) |
| `EEM-<v>.msi` | WiX installer, same content, with an "Arma 3 folder" page | nothing (admin) |
| `eem-server-win-x64.exe` | standalone server (Node SEA) | nothing |
| `EEM-win-x64.exe` | the app: by default a copy of the Tauri `EEM.exe` from `dist/tauri/` (since 0.4.2); with `build_all.cjs --sea-app` the old Node single executable that held the launcher and the server (`--eem-server`). Needs `launcher\src\ui` and `build\@EEM` next to it, which both installers provide | nothing |
| `eem-server-linux-x64` | standalone server for Linux x64 (Node SEA) | glibc Linux |
| `eem-server-<v>-linux.tar.gz` | `eem-server.js` bundle, `start.sh`, `eem-server.service`, example config | Node 22.18+ |
| `SHA256SUMS` | hashes of the files above | |

The installers detect Arma 3 from the Bohemia registry key, the Steam registry keys and every
library in `steamapps\libraryfolders.vdf`; otherwise they ask for the folder. Silent:
`setup.exe /S /ARMA="D:\Games\Arma 3" /D=C:\Tools\EEM` (`/D=` last) and
`msiexec /i EEM-<v>.msi /qn ARMADIR="D:\Games\Arma 3" INSTALLMOD=1 INSTALLFOLDER="C:\Tools\EEM"`.
With no usable Arma folder a silent install skips the mod and installs the launcher only.

How it works: `tools/lib/bundle.cjs` strips the TypeScript types with `node:module`
`stripTypeScriptTypes` (the engine behind `node file.ts`) and joins the files into one plain JS file.
`node --experimental-sea-config` makes the blob and `postject` injects it into a copy of `node.exe`
(the running Node) or into the official Linux `node` (downloaded from nodejs.org for the same
version, SHA-256 checked against `SHASUMS256.txt`), so the Linux binary is built from Windows.
Runtime stays at zero npm packages: `postject` is installed into `~/.eem-tools` only. The launcher
and server share one executable (`EEM.exe --eem-server ...` is the server), which is why
the launcher starts the LAN server by running itself when it is a single executable (with the Tauri app it runs `runtime
ode.exe` on the bundled server instead).

Build-time tools (none is needed to run EEM):

- **NSIS 3**: `NSIS_HOME`, `PATH`, `Program Files (x86)\NSIS`, scoop, choco, `~/.eem-tools/nsis-*`.
  `winget install NSIS.NSIS` needs admin; per user, unzip `nsis-3.x.zip` (sourceforge.net) into `~/.eem-tools`.
- **WiX v4+**: `dotnet tool install --global wix`, then `wix extension add -g WixToolset.UI.wixext`.
  `installer/eem.wxs` is v4 syntax, WiX 3 `candle`/`light` cannot build it. WiX 6+ asks for the OSMF
  EULA once (`wix eula accept wix7`).
- **npm** and internet on the first run (postject, the Linux node); later runs are offline.

A missing tool skips only its artifact; the script lists what is missing and exits 1.

### Verify

`node tools/verify_dist.cjs` starts the Windows server and launcher executables and asks
`/v1/health`, installs the NSIS setup silently into a temp folder with a fake Arma folder (never the
real one), checks the files, uninstalls, and unpacks the MSI as an administrative image
(`msiexec /a`, no elevation). `--wsl` also runs the Linux binary and the tar.gz under WSL and removes
its temp files. Not covered: a real per-machine MSI install (needs admin), the MSI wizard pages
and Start menu shortcuts (need admin / a screen), SmartScreen. Every `.exe` and `.msi` is unsigned.

## CI

`.github/workflows/release.yml` builds the same zip on a `v*` tag push and uploads it as a
workflow artifact. It does not sign, create a GitHub release, or publish anything. The DLL is a
committed binary (`build/dll/EEM_x64.dll`); CI does not rebuild it.

## Not covered

Workshop publication (needs a signing key pair, which this repository does not hold: see
`docs/WORKSHOP.md`), BattlEye compatibility, and anything that needs two real Arma clients.
