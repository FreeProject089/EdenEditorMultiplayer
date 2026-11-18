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

## Coverage matrix: what is synced, per item (audit of 2026-11-11, version 0.4.5 work)

Method: read the capture code (`fn_captureDiff`, `fn_makeCreateOp`, `fn_makeUpdateOps`, `fn_genCapture`,
`fn_captureConns`, `fn_connRaw`, `fn_missionAttrSnap`), the apply code (`fn_applyDispatch` and its
`fn_apply*`), `fn_invertOp`, `fn_resyncApply`, and the server (`protocol.ts`, `snapshots.ts`). **Nothing here has been
run in Arma since 0.4.4**: "tested" below means a Node test with simulated clients (the server side), and "code"
means read from the SQF only. The Eden engine behaviour behind each SQF path is UNVERIFIED until the next `test_game`.

Columns: **captured** (the sender emits an op), **applied** (a receiver writes it into Eden), **server** (accepted,
folded and relayed), **late join** (a joiner reaching it by the ops tail or by `sync.full`).

| Item | Captured | Applied | Server | Late join | Evidence / gap |
|---|---|---|---|---|---|
| Object create / delete / move / rotate | code | code | tested (`sync.test.ts`, `functional_server.test.ts`) | ops tail, tested server side | AT run 2026-10-06 covered it in Arma |
| Group create (side, id, combat mode, behaviour, formation, speed) | code (`x.*`) | code | tested (`coverage_sync.test.ts`) | ops tail | |
| Group membership (unit -> group) | code, `Group` link via `captureConns`, sources are objects and waypoints only | code (`applyConnAdd`, auto-group adoption) | tested (`sync.test.ts`) | links replayed after creates | undo of a delete does not restore it, see below |
| Group leader | code (`x.leader`) | code, `selectLeader` UNVERIFIED, parked until member | tested (`crew_sync.test.ts` names `x.leader`) | ops tail | `selectLeader` unmeasured |
| Unit in a vehicle (crew / cargo slot) | code (0.4.6, `x.crew` of the unit, `fn_crewRead`: `objectParent` + `fullCrew`) | code (`fn_crewApply`: `moveIn*` / `moveOut`, parked until the vehicle exists) | tested (`crew_sync.test.ts`: bounds, fold, `sync.full`, late join, not in the digest) | ops tail and `sync.full` | **UNMEASURED in Arma**: that `objectParent` / `fullCrew` / `moveIn*` act on an editor unit. Eden has no crew connection (`Cfg3DEN >> Connections`), so it is an attribute, not a link |
| Waypoint create, class, position | code | code (`applyCreateWaypoint`, parked until the group exists) | tested | ops tail | |
| Waypoint **route order** (insert in the middle, reorder) | code: `wpIndex` dense rank (`fn_wpRouteIndex`, `[group, index]` pair), reorder detected by `fn_wpOrderOps` (`entity.transform { wpIndex }`) | code (0.4.6): `fn_wpEnsureRank` deletes and recreates the tail of the route with uuid, class, position, `x.`/`a.` attributes and links kept; on create, own echo, reorder, ops tail, parked replay, snapshot restore (waypoints last, in rank order) and resync | tested: `waypoint_order.test.ts`, `waypoint_live_order.test.ts` (the server stamps the authoritative rank, two concurrent inserts, reorder, delete, undo wrapper, compaction, late joiner) | ops tail replays the stamped ranks | **UNMEASURED in Arma**: the `[group, index]` order, delete / recreate of waypoints in Eden, a user reorder. A failed read-back switches the rebuild off. The rank is not in the digest (nothing reads it back reliably) |
| Waypoint type change | code (`entity.type waypointType`) | code (`applyWpType`) | tested (`coverage_sync.test.ts`) | folded into the class | |
| Waypoint attributes (radius, timeout, speed, behaviour, condition, onActivation, script) | code (`x.*`, `a.*`) | code | tested; code ones gated by `allowInit` | ops tail | |
| Waypoint links (activation, sync) | code, source = waypoint | code | tested (`coverage_sync.test.ts`) | links replayed | |
| Trigger create, area, activation, owner, type, timeout | code (`x.*`) | code | accepted, `TriggerOwner` link tested (`sync.test.ts`) | ops tail | |
| Trigger / module / trigger-to-trigger links with **no object or waypoint end** | **no**: `connRaw` lists objects and waypoints only | n/a | n/a | n/a | **GAP** (a link seen from a unit or waypoint is captured). Changing the source set also changes the digest, so it needs an Arma run |
| Module (Logic) create, arguments | code (`a.*` from the config walk) | code | tested (`generic_attrs.test.ts`) | ops tail | module-to-module sync links: same gap as above |
| Marker create, text, size, shape (`markerType`), brush, colour, alpha, direction | code (`x.*` + rotation) | code | tested (`crew_sync.test.ts` names `x.baseColor`, `x.brush`) | ops tail | colour/brush read from code only |
| Object special states (simulation, hidden, damage, skill, inventory, loadout, textures) | code, generic `a.*` from `Cfg3DEN >> Object >> AttributeCategories` | code (`genWrite`, spec-gated) | tested (`generic_attrs.test.ts`, `sync_multi.test.ts`) | ops tail | each name depends on the installation's config; see `fn_attrAudit` |
| Layers: object in a layer | code (`a._layer`, top level only, objects only) | code (`layerApply`, UNVERIFIED `add3DENLayer`) | tested (`generic_attrs.test.ts`) | ops tail | **GAP**: groups, waypoints, triggers, markers in layers; nested layers; empty layers; layer rename |
| Comments (Eden Comment entities) | **no** | **no** | `Comment` is a legal `kind` on the wire | n/a | **GAP** |
| Mission attributes (date, time, weather, fog, wind, scenario, multiplayer, mod sections) | code, config walk + 2 s poll (`missionPoll`) | code (`applyMissionAttr`, `attrAllowed`) | tested (`coverage_sync.test.ts`) | `mission` map of the state | `Preferences` and `EEM_*` never travel |
| Mission code attributes (Scenario Init, ...) | only while code sync is on | same | `allowInit` gate, `opCarriesCode` | same | client gate now also uses the word list of the server (this audit) |
| Delete, then undo / redo | code | code (0.4.6): the preimage keeps `a.*` (genBase), the group (connBaseline) and, for a waypoint, its group and route rank | tested for the wrapper and for the stamped rank inside it (`waypoint_live_order.test.ts`) | n/a | `AT101a/b` (pure state). **Limit**: bounded like a create (100 attributes, 8000 JSON characters); an unsent local edit of the entity is not in the preimage |
| Undo / redo of a type change, a waypoint type change, a mission attribute | code (0.4.6): `fn_invertOp` restores the class of the pre-edit dump, `captureMission` keeps the old value as the preimage | code | tested (wrapper) | n/a | `AT101c/d` (pure state). Not undoable: a route reorder, a seat change with no previous seat is undone to the empty seat |
| Undo / redo of create, transform, name / description / init, `a.*`, `x.*`, links | code | code | tested | n/a | `x.*` / `a.*` need a pre-edit value |
| Desync detection | digest of objects, groups, waypoints, markers, links | heal re-applies | tested (`sync.test.ts`) | n/a | the digest covers class, position, rotation, name, description and links; **not** route order, `x.*`, `a.*`, mission attributes |
| First edit after a join (0.4.4) | code (baseline adoption fix) | n/a | n/a | n/a | structural only |
| Mission folder files (0.4.8): scripts, `description.ext`, `stringtable.xml`, images, sounds; **never `mission.sqm`** (nor `*.sqm`, `*.bak`, `*.biedi`) | extension watcher, every 2 s (mtime + size, then SHA-256), of the bound saved-mission folder | extension: atomic write (temp + `MoveFileExW`), backup in `.eem-backup` of any unsynced local version, remote delete moved there | tested: `mfiles.test.ts` (path vectors, diff3, tables, branches, persistence), `mfile_session.test.ts` (wire, caps, roles, `allowInit`, late join, branch merge, snapshot) | `mfile.manifest` after `session.state` | out of engine: `extension/mfile_selftest.py` (real server + DLL). **UNMEASURED in Arma**: `getMissionPath` / `missionName` in Eden, the `OnMissionSave` event, two real editors. Code files only while `allowInit` is on. Files are not ops: no undo, not in the digest |

0.4.6 (same method, nothing run in Arma either): live route order and reorder, crew seat, undo of a delete with its attributes, group and route
place, undo of a type / waypoint type / mission attribute change, snapshot restore of waypoints. Not done, with the reason: Eden comments (entity shape and
category index unmeasured, `resolveAny` cannot classify them), layers beyond top-level objects (`add3DENLayer` is itself unverified), links whose ends
are neither object nor waypoint (changes the digest, so it needs a run), route order in the digest (see PROTOCOL.md 0.4.6).

What the 0.4.5 audit fixed: the waypoint route order on the server and on resync (`wpIndex`), the client mission-attribute code gate
(it missed `condition`, `statements`, `onLoad`... which the server gate covers: added to `fn_attrAllowed` through
`fn_isCodeKey`, check `AT95c.missionCodeGate`). The rest is in `docs/TODO.md` with a cost.
