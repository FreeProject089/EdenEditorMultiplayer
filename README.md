# Eden Editor Multiplayer (EEM)

Real-time collaborative Eden Editor for Arma 3 (Figma/Google-Docs style).
Two (or more) Eden clients edit the same mission; an authoritative session
server orders operations, keeps revisions/snapshots, and broadcasts changes.

> **Testing with real users?** `node tools/release.cjs` builds `dist/EEM-<version>.zip`
> (addon, launcher, server, checksums); `docker compose -f deploy/docker-compose.yml up -d` runs the
> server. See `docs/RELEASE.md`, `docs/DEDICATED.md` and the tester guide `docs/TESTERS.md`.
> To run one shared server for everyone (no tunnel, one `wss://` address): `docs/HOSTING.md`.

## Layout

```text
EEM/
├── addon/        SQF 3DEN adapter (identity, capture, echo-guarded apply, presence, locks, undo, branches)
├── server/       zero-dependency Node session server (HTTP + WebSocket, same JSON)
├── launcher/     Arma-styled web launcher (session browser, host flow, install panel)
├── extension/    callExtension bridge: transport + mission-folder file sync (no game hooks)
├── tests/        protocol-level harness (real sockets) + Eden manual checklist
├── security/     dependency-free security gate + DAST surface definition
└── docs/         BUILD, REFERENCE, ARCHITECTURE, PROTOCOL, 3DEN_API_AUDIT, CONFLICTS,
                  SYNC, TESTING, LOBBY, COMPAT, LAUNCHER, BRANCHES, PAIR_TEST,
                  WORKSHOP, ci-cd, GUIDE, CONTRIBUTING_GUIDE, TROUBLESHOOTING, TODO
```

## Quick start

```powershell
# 1. build AND install the addon (the --install is what copies it next to the game)
python tools/pack_pbo.py --install

# 2. start the server (TypeScript, runs directly on Node >= 22.18)
node server/src/index.ts --port 8090

# 3. run the protocol tests (real server + real WebSockets)
node tests/run.ts

# 4. (optional) the launcher UI — http://127.0.0.1:8181
node launcher/src/index.ts --port 8181 --server http://127.0.0.1:8090
```

Then open Eden, **Tools → Eden Multiplayer**, and the HOST tab to create a
session. Walking through it for the first time: **`docs/GUIDE.md`**.

| I want to… | Read |
|---|---|
| run it | **`docs/GUIDE.md`** |
| change it without breaking it | **`docs/CONTRIBUTING_GUIDE.md`** |
| work out what is left to do | **`docs/TODO.md`** |
| fix something that is broken | **`docs/TROUBLESHOOTING.md`** |
| build and install | **`docs/BUILD.md`** |
| syntax and API, with sources | **`docs/REFERENCE.md`** |
| security pipeline | **`docs/ci-cd.md`** |
| Workshop publishing | **`docs/WORKSHOP.md`** |
| the traps already paid for | **`AGENTS.md`** |

The launcher's **Install** panel detects a local Arma 3, installs/updates
`@EEM` (PBO + `mod.cpp`), and initialises the server data directory.

### Steam Workshop

**Blocked on signing.** Arma 3 only accepts Workshop mods that are digitally
signed, and this repo ships no keys. Everything else is in place (`$PBOPREFIX$`,
`mod.cpp`, `versionStr`, `requiredAddons[]={"3DEN"}`, `is3DENmod=1`). Steps and
the key-rotation rules: `docs/WORKSHOP.md`.

Arma side: `python tools/pack_pbo.py` packs `addon/` into `build/@EEM/addons/eem.pbo`
(+ `tools/mod.cpp`); copy `build/@EEM` next to the game as `@EEM`, launch with
`-mod=@EEM`, open Eden. `python tools/pack_pbo.py --force-autotest` builds the
`@EEM-TEST` variant that runs the engine self-test on every Eden open.
Set mission attributes `EEM_url` (default `ws://127.0.0.1:8090`) and
`EEM_session` before sharing the mission file. Details: `docs/BUILD.md`.

### Engine verification (Arma 3 2.22.154045, 2026-09-27)

PBO loads clean, zero SQF errors in the RPT. The `@EEM-TEST` autotest was
**run in a real Eden session** and reports:

```text
[EEM-AT] DONE pass=27 fail=1 skip=2 failed=["AT15b.redone"]
[EEM-AT] SKIP AT16b.missionRestore AT16c measured: engine does not persist set3DENMissionAttribute in an unsaved Eden session
[EEM-AT] SKIP AT17.pair no peer published EEM_pair_cmd within 25s
```

`pass=27` is up from `pass=24` at the start of this work. The critical fix was
`fn_setAttrSafe.sqf`, which was a **silent no-op**: no error, no log, nothing
written, so every remote transform and every remote attribute silently
vanished. Three earlier attempts to fix it failed with three different symptoms
before the cause was found. `AT6c` and `AT18b` now pass; `AT18c` was added to
prove a variable attribute array behaves like a literal one.

Two skips are both **measured engine limitations, not code defects**:
`set3DENMissionAttribute` does not persist a custom attribute in an unsaved
Eden session (probed both ways), and `AT17` needs a real peer. The one genuine
defect left is `AT15b.redone`. Details and the full diagnostic trail:
`docs/3DEN_API_AUDIT.md` and `AGENTS.md` §4.7.

> There is no `EEM_test_run` command. `-exec EEM_test_run` cannot work; the
> only trigger is opening Eden with the `@EEM-TEST` build.

The extension transport is confirmed working in-engine: `%TEMP%\EEM_traffic.log`
shows live `presence.state` / `presence.update` exchange between Eden and the
server.

Engine-corrected API details are in `docs/3DEN_API_AUDIT.md` §9–11. Remaining
manual checklist: `tests/eden_manual/EDEN_MANUAL_TESTS.md`.

That autotest is single-client (it feeds remote ops in synthetically). **AT17**
is the pair test: one real Eden instance plus `node tests/eden_pair.ts` acting
as a real client, proving a genuine peer can change the engine's mission.
Procedure: `docs/PAIR_TEST.md`. The harness half is covered automatically by
`tests/pair_harness.test.ts`; the engine half needs a human to launch Arma and
is UNVERIFIED here.

## Build from source / Compiler depuis les sources

**EN.** One command builds everything (unsigned, nothing committed or published):

```bat
BUILD_RELEASE.bat [--version x.y.z] [--skip-dll] [--skip-pack] [--skip-installers] [--skip-nsis] [--skip-msi]
                  [--skip-bi] [--skip-linux] [--skip-win] [--skip-zip] [--skip-workshop] [--skip-verify]
                  [--no-wsl] [--fast] [--open] [--no-color]
```

`--version` bumps `version.json` (addon, server, launcher) first; `--fast` only re-assembles and verifies what is already in `dist\`.

| Needed for | Prerequisite |
|---|---|
| everything | Node.js >= 22.18 (type stripping, single executables) |
| addon (PBO) | Python 3 (`tools/pack_pbo.py`) |
| `EEM_x64.dll` | MSVC build tools (Visual Studio Build Tools, C++ workload) |
| BetterInstaller setup (`-installer.exe`) | git + Rust/cargo (rustup). Use toolchain **1.98.1** (`rustup toolchain install 1.98.1`): rustc 1.96 crashed on `i-slint-compiler` |
| NSIS setup | NSIS 3 (`winget install NSIS.NSIS`, or unzip into `~/.eem-tools`) |
| MSI | WiX 4+ (`dotnet tool install --global wix`, then `wix extension add -g WixToolset.UI.wixext`) |
| Linux binaries | internet once: the Linux Node binary and `postject` are cached in `~/.eem-tools` |

**BetterInstaller.** `tools/build_installer.cjs` clones https://github.com/FreeProject089/BetterInstaller into `~/.eem-tools/BetterInstaller` and builds `bpkg` and `installer` once; the engine is then cached (rebuilt only when the icon changes). Settings:
`EEM_BI_TOOLCHAIN=+1.98.1` picks a toolchain (used automatically when rustup has 1.98.1). A from-scratch build needs about 4 GB of free RAM, so it runs with `CARGO_BUILD_JOBS=1`, no LTO and 16 codegen units; override each variable, or set `EEM_BI_FULL_BUILD=1` for cargo's defaults. On "out of memory", close other programs and retry. BetterInstaller supports Linux too, but it must be built on Linux (see `installer/kit/docs/INSTALL_LINUX.md`).

**Linux.** `build_all` injects the server and the app into the official Linux Node binary from Windows: `dist/eem-server-linux-x64`, `dist/eem-linux-x64` (the app) and `dist/eem-server-<v>-linux.tar.gz`. `linux/install-app.sh` (menu entry + desktop shortcut) and `linux/install.sh` (systemd server) are in the release. Verify under WSL with `node tools/verify_release.cjs --install --wsl`. `--skip-linux` skips them.

**Outputs.** `dist/` (executables and installers, `SHA256SUMS`), `dist/release/EEM-<v>/` and `dist/EEM-<v>-all.zip` (Windows + Linux + Docker), `dist/CHANGELOG-<v>.md`, `build/@EEM` (the addon), `build/@EEM-workshop` (upload this) and `build/@EEM-workshop-full`.

**FR.** Une seule commande construit tout (non signe, rien n'est commite ni publie) : `BUILD_RELEASE.bat` avec les memes options (`--version x.y.z` change d'abord `version.json` ; `--fast` ne fait qu'assembler et verifier le contenu de `dist\`).

- Prerequis : Node.js >= 22.18 ; Python 3 (PBO) ; outils MSVC (DLL) ; git + Rust/cargo avec la chaine **1.98.1** (rustc 1.96 plante sur `i-slint-compiler`) pour BetterInstaller ; NSIS 3 ; WiX 4+. Une connexion internet est utile une fois pour les binaires Linux (caches dans `~/.eem-tools`).
- BetterInstaller : clone dans `~/.eem-tools/BetterInstaller`, construit une fois puis le moteur est garde en cache (reconstruit si l'icone change). `EEM_BI_TOOLCHAIN=+1.98.1` force la chaine. Environ 4 Go de RAM libres : par defaut `CARGO_BUILD_JOBS=1`, sans LTO, 16 codegen units (`EEM_BI_FULL_BUILD=1` pour les valeurs normales de cargo). En cas de manque de memoire, fermez les autres programmes.
- Linux : serveur et application injectes dans le Node Linux officiel (`dist/eem-server-linux-x64`, `dist/eem-linux-x64`, tar.gz) ; `install-app.sh` (menu + raccourci Bureau) et `install.sh` (serveur systemd) sont dans la release ; test sous WSL : `node tools/verify_release.cjs --install --wsl`.
- Sorties : `dist/`, `dist/release/EEM-<v>/`, `dist/EEM-<v>-all.zip`, `dist/CHANGELOG-<v>.md`, `build/@EEM`, `build/@EEM-workshop` (a publier).

## Milestone 1 scope

Client A: create → move → rotate → attribute → delete. Client B reproduces all
steps. Server: sessions, client IDs, monotonic revisions, broadcast, dedupe,
basic snapshot, reconnect catch-up. Convergence without echo loops is verified
at protocol level by `tests/`; engine-level verification is manual (T1–T7).

## Install, terms, privacy

Windows installers (all unsigned, all ask you to accept the terms): `dist/EEM-<v>-installer.exe`
(BetterInstaller, per user, recommended), `EEM-<v>-setup.exe` (NSIS, admin), `EEM-<v>.msi`.
What they check and offer, silent flags, upgrading from 0.3.0: `installer/kit/docs/INSTALL_WINDOWS.md`;
how they are built and what BetterInstaller can and cannot do: `docs/INSTALLERS.md`.

Legal (templates written by the developers, not legal advice): [Terms of Use](docs/legal/TERMS.md) /
[FR](docs/legal/TERMS_FR.md), [Privacy Policy](docs/legal/PRIVACY.md) / [FR](docs/legal/PRIVACY_FR.md),
[LICENSE](LICENSE) (a placeholder: the repository had none, pick the licence you want).
In the launcher: About > Legal.

## Security

A dependency-free gate plus DAST, no AI anywhere in the decision path:

```powershell
node security/gate.test.mjs    # 23 tests — run these before trusting the gate
node security/gate.mjs         # decide against reports in security/reports/
```

Secrets, SAST (semgrep), dependencies and config (trivy fs), container image
(trivy, documented stub — the project builds no image), and DAST (nuclei +
OWASP ZAP, passive). Every scanner image is pinned by tag **and** digest, read
from the registry API rather than guessed. One job decides: HIGH and CRITICAL
block, MEDIUM is configurable, LOW and INFO never block, a missing report is a
failure rather than a pass.

`.github/workflows/security.yml` and the reusable `.github/workflows/dast.yml`
cannot actually run yet — this repository has **no Git remote**, so there is
nothing to trigger Actions. The digests were verified against the registry;
the images were never executed. Details, including the known gaps:
`docs/ci-cd.md`.

## Key design decisions

- Public 3DEN API first; no reverse engineering, no DLL injection, no memory hooks.
- Capture via `OnHistoryChange` + `current3DENOperation` + `all3DENEntities` diff
  (Eden exposes coarse notifications, not per-entity deltas).
- UUID ⇄ EdenID identity maps; local IDs never leave the machine.
- Counter-based echo guard (`EEM_applyDepth` + suspend window + seen-op filter).
- Server is the only revision authority; undo = new inverse ops, never forwarded Ctrl+Z.
- Git-like history (Phase 12): `diff`, `revert`, `branches`, three-way `merge`.
  The op log stays append-only — a branch labels a subset of it and a merge
  replays onto `main` as fresh revisions. See `docs/BRANCHES.md`.
