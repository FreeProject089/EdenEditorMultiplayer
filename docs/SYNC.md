# Sync, Snapshots, Reconnect & Versioning — EEM

## 1. Revision model

- Per-session monotonic integer, starts at 1, assigned only by the server at
  `op.submit` time (`operations.ts`). `revision: 0` = unassigned.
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

- Snapshots are **branch-isolated**: `build(session)` folds the ops of `main`
  only, so a joiner on main never receives an unmerged branch's edits. Catch-up
  (`session.state`, `sync.request`, `test.return`, `/v1/poll`) is filtered to the
  caller's branch, and `diff.get` / `session.revert` / `sync.verify` fold the
  caller's branch (main up to its fork point + its own ops).
- `snapshot.state.revision` is the revision of the payload; the client then
  applies the `op.broadcast` tail. (`restore: true` keeps the head revision.)
- `snapshots.ts`: `build(session)` folds the op log into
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

A reconnecting client sends the `resumeToken` it was issued at first join
(`docs/PROTOCOL.md` "Identity"); closing the OLD socket afterwards does not
mark the live client disconnected (only the connection that owns the record can).
Persistence: `session-<id>.jsonl` (ops), `session-<id>.meta.json` (settings incl.
password hash, host, roles, resume-token hashes, branches; written atomically),
`snapshots-<id>.json`. On restart a session is reloaded on first touch with its
password, roles and branches; branch `head`/`seq` are rebuilt from the ops so
`seq` stays dense. A torn or unreadable JSONL line skips only that line (the
original is kept as `.bad-<ts>`, the file is rewritten clean). `session.close`
deletes the session's files. Sessions with nobody connected for 10 minutes are
unloaded from memory and reload from disk on the next join.

| Client `since` vs server `head` | Server response |
|---|---|
| `since == head` | `session.state` with zero ops (live) |
| `head - since <= retained` | `session.state` with ops `(since, head]` |
| gap larger than retained / unknown session | `resync.required { head }` → client requests `snapshot.request` → full `snapshot.state` |

Clients persist `{ sessionId, lastApplied }` in `missionNamespace`
(`EEM_lastApplied`) and send it on rejoin. No silent divergence: if the client
cannot prove contiguity, it must resnapshot.

## 4. Presence channel

`presence.ts`: in-memory map, 10 Hz per-client inbound cap, 2 Hz outbound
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

## Auto-heal of a detected desync

`sync.verify` every 25 revisions gives one digest for the whole mission. On
`sync.mismatch` the addon no longer only warns:

1. `healStart` (`sync.digests`) walks the server's per-entity digests of the
   verified revision (pages of 200).
2. `healOnDigests` compares them with `healLocal` (same line as
   `stateDigest`, restricted to name/description). Divergent or missing ids are
   fetched with `sync.entities` (chunks of 40); local ids the server does not
   have are "extra".
3. `healApplyEntity` re-applies the authoritative state through
   `EEM_fnc_applySingle` (create the missing, transform + attributes for the
   diverged). `healFinish` deletes extras. Capture is suspended by
   `applySingle`, so nothing is echoed to the server.
4. RPT: `[EEM] heal: N entities repaired`.

Safeguards: converged entities are never touched; the scenario is never wiped;
an extra entity on which this client has an op of its own is kept (it may be a
create still in flight); the heal aborts if the client moved past the verified
revision while paging (the next verify retries); one heal per 30 s on the client
and one digest walk per 5 s per client on the server.
