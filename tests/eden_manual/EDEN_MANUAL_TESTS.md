# Manual Eden Runtime Tests (requires Arma 3 + Eden)

These cannot run in CI here. On a machine with Arma 3, load the EEM addon
(`-mod=@EEM`), open Eden, open the debug console, and run each snippet.
Record PASS/FAIL with RPT excerpts in the PR. Do not claim engine behavior
without running these.

Start server first: `node server/src/index.js --port 8090`.

## T1 — create/move/rotate/delete round-trip

Machine A (Eden open, EEM connected, session `manual`):
```sqf
private _e = create3DENEntity ["Object", "B_Soldier_F", [0,0,0]];
diag_log text format ["T1 create edenId=%1", get3DENEntityID _e];
```
Machine B expectation: a soldier appears within ~1 s at the same position.
Then on A: drag the soldier 50 m, rotate 90°, delete it. B must mirror each step.
PASS = all four steps mirrored, `EEM_lastApplied` advances 1 per step on both.

## T2 — echo loop

On B, after receiving a remote op, check:
```sqf
diag_log text format ["T2 outbox=%1 applyDepth=%2", count (missionNamespace getVariable ["EEM_outbox", []]), missionNamespace getVariable ["EEM_applyDepth", 0]];
```
PASS = outbox does not grow when only remote ops arrive; `applyDepth` returns to 0.

## T3 — drag coalescing

Drag one object continuously for 3 s, release, then count ops sent:
PASS = exactly 1 `entity.transform` op for the drag (debounce window), not N.

## T4 — undo labeling

After receiving a remote op, press Ctrl+Z once. Check Eden history panel:
PASS = top entry reads `EEM remote <type>` and a single undo removes exactly that op.

## T5 — reconnect

Disconnect network 30 s while peer edits, reconnect.
PASS = client catches up (`sync.request` path) with no duplicate entities;
if server trimmed history, client takes `snapshot.state` and converges.

## T6 — connections

A: create trigger + soldier, `add3DENConnection ["Sync", ...]` / group link.
PASS = B shows identical `get3DENConnections` output.

## T7 — mission attributes

A: `set3DENMissionAttribute ["author", "EEM_TEST"]`.
PASS = B reads `get3DENMissionAttribute "author" == "EEM_TEST"`.
