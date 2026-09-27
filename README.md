# Eden Editor Multiplayer (EEM)

Real-time collaboration for Arma 3's Eden Editor. A small team can edit the same mission at the same time: objects, properties, mission attributes, undo/redo, presence, and Git-style branches. The Node server is the source of truth.

> Need to test with others? Run `node tools/release.cjs` to build `dist/EEM-<version>.zip` (addon, launcher, server, checksums), or `docker compose -f deploy/docker-compose.yml up -d` for the server. See `docs/RELEASE.md`, `docs/DEDICATED.md`, and `docs/TESTERS.md`. For a shared public server without a tunnel, see `docs/HOSTING.md`.

## Layout

```
EEM/
  addon/        SQF 3DEN adapter (identity, capture, guarded apply, presence, locks, undo, branches)
  server/       Node session server (HTTP + WebSocket, no runtime deps; runs with Node >= 22.18 type stripping)
  launcher/     Web launcher UI (sessions, host flow, install helpers)
  extension/    callExtension bridge (transport and mission-folder file sync)
  tests/        Protocol tests (real sockets) plus a manual Eden checklist
  security/     Dependency-free security gate and DAST surface notes
  docs/         Build, reference, architecture, protocol, testing, troubleshooting, and more
```

## Quick start

```powershell
# 1) Build and install the addon (copies it next to Arma 3)
python tools/pack_pbo.py --install

# 2) Start the server
node server/src/index.ts --port 8090

# 3) Run protocol tests
node tests/run.ts

# 4) Optional: launcher UI at http://127.0.0.1:8181
node launcher/src/index.ts --port 8181 --server http://127.0.0.1:8090
```

In Eden, open Tools > Eden Multiplayer. If it's your first time, start with `docs/GUIDE.md`.

| If you want to… | Read |
|---|---|
| Run it | `docs/GUIDE.md` |
| Change code without breaking things | `docs/CONTRIBUTING_GUIDE.md` |
| See what's left to do | `docs/TODO.md` |
| Fix something broken | `docs/TROUBLESHOOTING.md` |
| Build and install details | `docs/BUILD.md` |
| Syntax and API references | `docs/REFERENCE.md` |
| Security pipeline | `docs/ci-cd.md` |
| Steam Workshop publishing | `docs/WORKSHOP.md` |
| Hard-won pitfalls | `AGENTS.md` |

The launcher's Install panel can detect a local Arma 3 install, install/update `@EEM` (PBO + `mod.cpp`), and prepare server data.

### Steam Workshop

Arma 3 only accepts signed Workshop mods, and this repo doesn't ship signing keys. The rest is prepared (`$PBOPREFIX$`, `mod.cpp`, version fields, `requiredAddons[]={"3DEN"}`, `is3DENmod=1`). See `docs/WORKSHOP.md`.

Pack the addon with `python tools/pack_pbo.py` (output in `build/@EEM`), copy it next to the game as `@EEM`, launch with `-mod=@EEM`, open Eden. For the engine self-test build: `python tools/pack_pbo.py --force-autotest`. Set mission attributes `EEM_url` (default `ws://127.0.0.1:8090`) and `EEM_session` before sharing the mission file. More: `docs/BUILD.md`.

### Engine checks

PBO loading and engine behavior are tested in real Arma runs; numbers and known skips change over time. See `docs/3DEN_API_AUDIT.md` and `AGENTS.md` for current notes. The autotest is triggered by opening Eden with the `@EEM-TEST` build (there is no `EEM_test_run` command). Manual checklist: `tests/eden_manual/EDEN_MANUAL_TESTS.md`.

The `callExtension` transport has been observed working in a real session (see logs in `%TEMP%\EEM_traffic.log` when running). AT17 (pair test) is documented in `docs/PAIR_TEST.md`.

## Build from source (Windows and Linux notes)

One command builds everything (unsigned, nothing committed or published):

```bat
BUILD_RELEASE.bat [--version x.y.z] [--skip-dll] [--skip-pack] [--skip-installers] [--skip-nsis] [--skip-msi]
                  [--skip-bi] [--skip-linux] [--skip-win] [--skip-zip] [--skip-workshop] [--skip-verify]
                  [--no-wsl] [--fast] [--open] [--no-color]
```

`--version` bumps `version.json` first; `--fast` reuses existing `dist\` outputs when possible.

Prerequisites (typical):

- Node.js >= 22.18
- Python 3 (to pack the PBO)
- MSVC build tools if you rebuild the extension DLL
- Rust/cargo (toolchain 1.98.1 recommended for the installer build), NSIS 3, WiX 4+ for installers
- Internet once to cache Linux Node/postject under `~/.eem-tools` if building Linux artifacts

Details: `installer/kit/docs/INSTALL_WINDOWS.md`, `docs/INSTALLERS.md`, `installer/kit/docs/INSTALL_LINUX.md`.

## Installers and legal

Windows installers are unsigned and ask you to accept terms. See `installer/kit/docs/INSTALL_WINDOWS.md` and `docs/INSTALLERS.md`. Legal texts (templates, not legal advice): `docs/legal/TERMS.md`, `docs/legal/PRIVACY.md`, `LICENSE`.

## Security

Dependency-free gate plus DAST; decisions are code-driven, not AI-driven. Run the gate tests and then the gate against reports:

```powershell
node security/gate.test.mjs
node security/gate.mjs
```

Workflows and known gaps are documented in `docs/ci-cd.md`.

## Design notes

- Uses the public 3DEN API where possible (no DLL injection, no memory hooks).
- Identity maps use UUIDs separate from Eden IDs.
- Server is the revision authority; undo is expressed as new inverse operations.
- Branch/merge behavior follows the project rules in `docs/BRANCHES.md` and `AGENTS.md`.
