# Sync, Snapshots, Reconnect & Versioning — EEM

## 1. Revision model

- Per-session monotonic integer, starts at 1, assigned only by the server at
  `op.submit` time (`operations.js`). `revision: 0` = unassigned.
- Broadcast order = revision order. Clients apply strictly in order, buffering
  gaps (`pendingByRevision` map). Deterministic convergence:
  `state = fold(snapshot, ops[snapshot.revision+1 .. head])`.
- Entity UUIDs are SINGLE-USE: resubmitting a new op with an already-used
  UUID creates a second local entity on replay (ENGINE-OBSERVED 2026-09-27
  when a test script reused ids). Clients must mint a fresh UUID per create;
  a future server rule may reject UUID reuse outright.
- FileLog persistence (`server/data/*.jsonl`) restores head across server
  restarts; wipe the data dir for a deterministic fresh-session test.

## 2. Snapshots

- `snapshots.js`: `build(session)` folds the op log into
  `{ revision: head, entities: { uuid: { kind, class, pos, rot, attrs, deleted } }, mission: {...} }`.
- Auto-snapshot every 100 ops or 5 min; manual via `snapshot.request` with
  `kind: "snapshot.create"`.
- `snapshot validation`: entity count > 0 or explicit empty-ok flag, revision
  ≤ head, JSON round-trip stable.
- Compaction: ops ≤ snapshot revision may be trimmed (default keep 500 for
  catch-up); older history remains restorable from snapshot chain + JSONL log.
- Join flow: `session.join { since }` → server sends `session.state` =
  latest snapshot + ops after it. Joiner applies snapshot (bulk create via
  `collect3DENHistory` per batch of 50), then replays ops, then goes live.
  Never ships "every op since genesis".

## 3. Reconnection

| Client `since` vs server `head` | Server response |
|---|---|
| `since == head` | `session.state` with zero ops (live) |
| `head - since <= retained` | `session.state` with ops `(since, head]` |
| gap larger than retained / unknown session | `resync.required { head }` → client requests `snapshot.request` → full `snapshot.state` |

Clients persist `{ sessionId, lastApplied }` in `missionNamespace`
(`EEM_lastApplied`) and send it on rejoin. No silent divergence: if the client
cannot prove contiguity, it must resnapshot.

## 4. Presence channel

`presence.js`: in-memory map, 10 Hz per-client inbound cap, 2 Hz outbound
fan-out, never persisted. Fields: selection, editing, camera, locks hint.
Dropped on disconnect.

## 5. Version-control target (Phase 12, beyond M1)

```
main ──●──●──●──────────── (revisions = commits)
        ├── night-operation (branch = named revision pointer + filter)
        ├── experimental
        └── backup (snapshot tag)
```

- `revision history` = op log (already complete + attributed).
- `diff` = fold(ops[a..b]) entity-level diff (reuse capture differ).
- `restore/revert` = submit inverse ops to head (never rewrite).
- `branches` = named pointers; `merge` = replay branch ops onto main with the
  §2 conflict markers. No history rewriting, ever — Eden state is a pure fold.
