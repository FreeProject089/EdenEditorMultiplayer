# Eden Editor Multiplayer (EEM)

Real-time collaborative Eden Editor for Arma 3 (Figma/Google-Docs style).
Two (or more) Eden clients edit the same mission; an authoritative session
server orders operations, keeps revisions/snapshots, and broadcasts changes.

## Layout

```text
EEM/
├── addon/        SQF 3DEN adapter (identity, capture, echo-guarded apply, presence, locks, undo, branches)
├── server/       zero-dependency Node session server (HTTP + WebSocket, same JSON)
├── launcher/     Arma-styled desktop launcher (session browser, host flow, install panel)
├── extension/    transport-only callExtension spec (no game hooks, networking only)
├── tests/        protocol-level harness (real sockets) + Eden manual checklist
└── docs/         ARCHITECTURE, PROTOCOL, 3DEN_API_AUDIT, CONFLICTS, SYNC, TESTING,
                  LOBBY, COMPAT, LAUNCHER, BRANCHES, PAIR_TEST, WORKSHOP
```

## Quick start (Milestone 1)

```powershell
# 1. start the server (TypeScript, runs directly on Node >= 22.18)
node server/src/index.ts --port 8090

# 2. run the protocol tests (real server + real WebSockets)
node tests/run.ts

# 3. (optional) the launcher UI — http://127.0.0.1:8181
node launcher/src/index.ts --port 8181 --server http://127.0.0.1:8090
```

The launcher's **Install** panel detects a local Arma 3, installs/updates
`@EEM` (PBO + `mod.cpp`), and initialises the server data directory.

### Steam Workshop

**Blocked on signing.** Arma 3 only accepts Workshop mods that are digitally
signed, and this repo ships no keys. Everything else is in place (`$PBOPREFIX$`,
`mod.cpp`, `versionStr`, `requiredAddons[]={"3DEN"}`, `is3DENmod=1`). Steps and
the key-rotation rules: `docs/WORKSHOP.md`.

Arma side: `py tools/pack_pbo.py` packs `addon/` into `build/@EEM/addons/eem.pbo`
(+ `tools/mod.cpp`); copy `build/@EEM` next to the game as `@EEM`, launch with
`-mod=@EEM`, open Eden. `py tools/pack_pbo.py --force-autotest` builds the
`@EEM-TEST` variant that runs the engine self-test on every Eden open.
Set mission attributes `EEM_url` (default `ws://127.0.0.1:8090`) and
`EEM_session` before sharing the mission file.

### Engine verification (Arma 3 2.22.154045, 2026-09-27)

PBO loads clean (no config/compile errors). `@EEM-TEST` autotest was **run in a
real Eden session** and reports:

```text
[EEM-AT] DONE pass=23 fail=3 skip=1 failed=["AT6c.gapOrder","AT15b.redone","AT16b.missionRestore"]
```

`skip=1` is AT17 (the pair test), which correctly SKIPs when no second client is
attached. **Three engine checks are still failing** — see
`docs/3DEN_API_AUDIT.md` §11 for the current diagnosis. The extension transport
is confirmed working in-engine: `%TEMP%\EEM_traffic.log` shows live
`presence.state` / `presence.update` exchange between Eden and the server.

Engine-corrected API details are in `docs/3DEN_API_AUDIT.md` §9–11. Remaining
manual checklist: `tests/eden_manual/EDEN_MANUAL_TESTS.md`.

That autotest is single-client (it feeds remote ops in synthetically). **AT17**
is the pair test: one real Eden instance plus `node tests/eden_pair.ts` acting
as a real client, proving a genuine peer can change the engine's mission.
Procedure: `docs/PAIR_TEST.md`. The harness half is covered automatically by
`tests/pair_harness.test.ts`; the engine half needs a human to launch Arma and
is UNVERIFIED here.

## Milestone 1 scope

Client A: create → move → rotate → attribute → delete. Client B reproduces all
steps. Server: sessions, client IDs, monotonic revisions, broadcast, dedupe,
basic snapshot, reconnect catch-up. Convergence without echo loops is verified
at protocol level by `tests/`; engine-level verification is manual (T1–T7).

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
