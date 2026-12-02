# Sync, snapshots and reconnect

How an edit reaches every member, how a joiner catches up, and how a desync is repaired. The wire
messages are in [PROTOCOL.md](PROTOCOL.md); branches in [BRANCHES.md](BRANCHES.md); conflicts and
undo in [CONFLICTS.md](CONFLICTS.md).

## Revision model

- Each session has one monotonic integer revision, starting at 1, assigned only by the server when it accepts an `op.submit` (`operations.ts`). `revision: 0` means unassigned.
- Broadcast order is revision order. Clients apply strictly in order and park ops that arrive ahead of a gap. The state is a pure fold: `state = fold(snapshot, ops[snapshot.revision+1 .. head])`.
- Entity UUIDs are single-use. Resubmitting a new create with a UUID already used creates a second local entity on replay, so a client mints a fresh UUID for every create.
- `server/data/*.jsonl` keeps the log across server restarts. Wipe the data directory for a fresh, deterministic test session.

## Snapshots

- `snapshots.ts`: `build(session)` folds the op log into `{ revision: head, entities: { uuid: { kind, class, pos, rot, attrs, deleted } }, mission: {...} }`.
- Snapshots are branch-isolated: `build(session)` folds `main` only, so a joiner on `main` never receives an unmerged branch's edits. Catch-up (`session.state`, `sync.request`, `test.return`, `/v1/poll`) is filtered to the caller's branch; `diff.get`, `session.revert` and `sync.verify` fold the caller's branch (`main` up to its fork point, then its own ops).
- `snapshot.state.revision` is the revision of the payload; the client then applies the `op.broadcast` tail. `restore: true` keeps the head revision.
- A snapshot is taken every 100 ops (in `op.submit`), every 5 minutes for a session whose head is past its snapshot (autosave timer), and on request (`snapshot.request` with `kind: "snapshot.create"`).
- Validation: entity count above zero or an explicit empty-ok flag, revision at or below head, stable JSON round trip.
- Compaction may trim ops at or below the snapshot revision; it keeps a tail of 500 for catch-up. Older history stays restorable from the snapshot chain and the JSONL log.
- Join: `session.join { since }` → the server answers `session.state` with the latest snapshot plus the ops after it, never every op since the start. The joiner applies the snapshot, replays the ops, then goes live. Each remote op is applied inside a `collect3DENHistory` block (`fn_applySingle`).

## Reconnection

A reconnecting client sends the `resumeToken` it received at its first join (see "Identity" in
[PROTOCOL.md](PROTOCOL.md)). Closing the old socket afterwards does not mark the live client
disconnected: only the connection that owns the record can.

| Client `since` against server `head` | Server answer |
|---|---|
| `since == head` | `session.state` with no ops (live) |
| `head - since` within the retained tail | `session.state` with the ops `(since, head]` |
| gap larger than the tail, or unknown session | `resync.required { head }`; the client sends `snapshot.request` and gets a full `snapshot.state` |

The client keeps `{ sessionId, lastApplied }` in `missionNamespace` (`EEM_lastApplied`) and sends it
on rejoin. There is no silent divergence: a client that cannot prove contiguity takes a snapshot.

Persistence on the server:

| File | Content |
|---|---|
| `session-<id>.jsonl` | the ops |
| `session-<id>.meta.json` | settings, password hash, host, roles, resume-token hashes, branches; written atomically |
| `snapshots-<id>.json` | the snapshots |

On restart a session reloads on first touch with its password, roles and branches; branch `head` and
`seq` are rebuilt from the ops, so `seq` stays dense. A torn or unreadable JSONL line skips only that
line: the original file is kept as `.bad-<ts>` and the file is rewritten clean. `session.close`
deletes the session's files. A session with nobody connected for 10 minutes is unloaded from memory
and reloads from disk on the next join.

## Presence

`presence.ts`: an in-memory map, never persisted, dropped on disconnect. A client sends at most 4 Hz
and only on change; a faster update is coalesced, not dropped. The server fans out at 2 Hz. Fields:
selection, editing, camera, lock hint.

## Desync repair

`sync.verify` sends one digest for the whole mission. Only `fn_syncWatch` (frame pump) sends it, once
the client has settled (empty inbox and resync queue, no capture pending, no own op sent in the last
3 s): 5 s after a join, after every 25 applied revisions, then every 60 s after a change, or every 15 s
doubling to 240 s while mismatches repeat. A restore, a resync and the end of an Eden preview verify
directly.

On `sync.mismatch`:

1. `healStart` (`sync.digests`) walks the server's per-entity digests of the verified revision, in pages of 200.
2. `healOnDigests` compares them with `healLocal` (the same line as `stateDigest`, restricted to name and description). Divergent or missing ids are fetched with `sync.entities` (chunks of 40); local ids the server does not have are extras.
3. `healApplyEntity` re-applies the authoritative state through `EEM_fnc_applySingle`: it creates the missing and applies transform and attributes to the diverged. `healFinish` deletes the extras. `applySingle` suspends capture, so nothing is echoed to the server.
4. The RPT shows `[EEM] heal: N entities repaired`. `healFinish` writes a local backup (`backupNow "heal"`) before deleting extras and tells the player only when something was repaired.

Safeguards: converged entities are never touched; the scenario is never wiped; an extra entity on
which this client has an op of its own is kept (it may be a create still in flight); the heal aborts
if the client moved past the verified revision while paging (the next verify retries); one heal per
30 s on the client and one digest walk per 5 s per client on the server.

The digest covers class, position, rotation, name, description and links. It does not cover route
order, `x.*`, `a.*`, crew seats or mission attributes.

## Coverage by Eden category

Capture always goes through `fn_captureTick` (frame pump) → `fn_captureDiff` against the per-entity
baseline built by `fn_snapshotLocal`, which walks `all3DENEntities` with the kinds `Object, Group,
Trigger, Logic, Waypoint, Marker` (layers, comments and stale ids resolve to `""` and are skipped).
Apply always goes through `fn_drainInbox` → `fn_applyRemoteOp` → `fn_applyOrdered` →
`fn_applyDispatch`. Attribute readers: `fn_extRead` (`x.*`, typed list in `fn_extSpec`),
`fn_genCapture` / `fn_genRead` (`a.*`, config walk of `Cfg3DEN`), `fn_crewRead` (`x.crew`),
`fn_captureConns` / `fn_connRaw` (links), `fn_missionPoll` → `fn_captureMission` (mission attributes
from `fn_missionAttrList`).

| Eden category | Captured by | Applied by | Autotest ids | Gap |
|---|---|---|---|---|
| Objects (units, vehicles, props): create, delete, move, rotate, name, init, special states, loadout, textures | `captureDiff` → `makeCreateOp` / `makeUpdateOps`, `genCapture` (`a.*` from `Cfg3DEN >> Object >> AttributeCategories`), `crewRead` | `applyCreate`, `applyTransform`, `applyAttribute`, `applyType`, `genWrite` (spec-gated), `crewApply` | AT1, AT2, AT3, AT6a, AT24, AT74, AT76, AT77a/b, AT81a, AT100a/b, AT101b | `a.*` names depend on the installed config (see `fn_attrAudit`) |
| Unit in a vehicle (crew or cargo seat) | `x.crew` of the unit, `fn_crewRead` (`objectParent` + `fullCrew`) | `fn_crewApply` (`moveIn*` / `moveOut`), parked until the vehicle exists | server `crew_sync.test.ts` | Eden has no crew connection (`Cfg3DEN >> Connections`), so a seat is an attribute, not a link; not in the digest |
| Groups: create, side, callsign, combat mode, behaviour, formation, speed, leader, membership | `captureDiff` (`x.*` via `extRead`, `x.leader`), `captureConns` (`Group` link; sources are objects and waypoints) | `applyCreateGroup`, `groupAdopt`, `applyConnAdd`, `groupLeader` (`selectLeader`, parked until the unit is a member) | AT60a-f, AT64c, AT80a/b, AT88b, AT118 | |
| Triggers: create, area, activation, owner, type, timeout, condition / statements | `captureDiff` (`x.*`), `captureConns` (only when a unit or waypoint is an end) | `applyCreate`, `applyAttribute`, `applyConnAdd` | AT63, AT63a/b/c | trigger-to-trigger and trigger-to-module links are not captured (`connRaw` sources are objects and waypoints; widening it changes the digest); code keys only with code sync on |
| Waypoints: create, class, position, type, attributes, links | `captureDiff`, `captureConns` (source = waypoint), `entity.type waypointType` | `applyCreateWaypoint` (parked until the group exists), `applyWpType`, `applyConnAdd` | AT61b/c/e | code attributes only with code sync on |
| Waypoint route order (insert in the middle, reorder) | `wpIndex` dense rank (`fn_wpRouteIndex`, `[group, index]` pair); a reorder is detected by `fn_wpOrderOps` (`entity.transform { wpIndex }`) | `fn_wpEnsureRank` deletes and recreates the tail of the route, keeping uuid, class, position, `x.` / `a.` attributes and links; runs on create, own echo, reorder, ops tail, parked replay, snapshot restore (waypoints last, in rank order) and resync. A failed read-back switches the rebuild off | AT97a/b, AT98, AT98a; server `waypoint_order.test.ts`, `waypoint_live_order.test.ts` | the server stamps the authoritative rank; route order is not in the digest |
| Systems (modules, `Logic`): create, arguments | `captureDiff`, `genCapture` (module arguments from the config walk) | `applyCreate`, `genWrite` | AT76; server `generic_attrs.test.ts` | module-to-module sync links not captured (as for triggers); module `Init` code only with code sync on |
| Markers: create, text, shape (`markerType`), size, brush, colour, alpha, direction | `captureDiff` (`x.*` + rotation) | `applyCreate`, `extWrite` | AT62, AT62a-d | |
| Layers | object membership only, `a._layer` (top level) | `layerApply` (`add3DENLayer`) | none | layers are skipped by `snapshotLocal`; groups, waypoints, triggers and markers in layers, nested, empty and renamed layers do not travel |
| Comments (Eden Comment entities) | no | no | none | no documented way to read a comment's text or classify it (`resolveAny` returns `""`); `Comment` is accepted on the wire, nothing sends it |
| Mission attributes: Environment (date, time, weather, fog, wind), Intel, Scenario (title, author, loading screen), Multiplayer (type, respawn, players), mod sections | `missionPoll` every 2 s → `captureMission`, list from `missionAttrList` (config walk of `Cfg3DEN >> Mission`) | `applyMissionAttr` (gate `attrAllowed`) | AT7, AT16b (SKIP: no persistence in an unsaved mission), AT16c, AT51, AT95a/b/c, AT96a, AT101d | `Preferences` and `EEM_*` never travel; code attributes (Scenario Init...) only with code sync on, the client gate uses the server's word list (`fn_isCodeKey`, AT95c); `set3DENMissionAttribute` may not persist in an unsaved mission (AGENTS.md 4.9) |
| Mission change during a session | `missionHold` stops capture and apply; `missionShare` sends `mission.replace`; the answer seeds the mission as creates | `onMissionReplaced` (same terrain: seed; other terrain: detached, `dockWorldWarn`, `worldFollow` after 8 s) | AT128, AT130, AT131, AT133; server `mission_replace.test.ts` | saving an unsaved mission goes through `do3DENAction "MissionSave"` (`fn_missionSave`) |
| Scene present before the first op | an empty session (rev 0, no ops, no snapshot content) receives the host's (or an admin's) scene as creates (`onSessionState` → `fn_seedAllowed` → `drainInbox`); an editor's local scene is kept, not sent, and the editor is told (`msg.seedNotHost`) | ordinary apply on the joiners | AT130; server `mission_replace.test.ts` (seed, one seeder out of two simultaneous members, late joiner) | |
| First edit after a join | baseline adoption on join, so the first local edit is captured | | | |
| Mission folder files: scripts, `description.ext`, `stringtable.xml`, images, sounds; never `mission.sqm` (nor `*.sqm`, `*.bak`, `*.biedi`) | extension watcher every 2 s (mtime + size, then SHA-256) of the bound saved-mission folder | extension: atomic write (temp + `MoveFileExW`), any unsynced local version backed up in `.eem-backup`, a remote delete moved there | server `mfiles.test.ts`, `mfile_session.test.ts`; `extension/mfile_selftest.py` (real server + DLL) | relies on `getMissionPath` / `missionName` and the `OnMissionSave` event; code files only while `allowInit` is on; files are not ops: no undo, not in the digest |
| Copy on this PC: every member keeps the session's mission as its own `mission.sqm` | `fn_localCopyRun` from the 20 s loop of `fn_autoSaveStart` (interval Off / 2 / 5 / 10 min, default 5), on `snapshot.saved`, on `session.closed` and on leave; the first save goes through Eden's Save As, prefilled (`fn_localCopyAsk`, `Display3DENSave` idd 314, name idc 102); success is recorded only by `OnMissionSave` (`fn_localCopySaved`) | nothing is sent: each Eden writes its own `.sqm` from the synced content; the folder name comes from `session.state.missionFile` or the host's `mfile.mission` (`fn_localCopyTarget`), so the mission-files bind matches without the "save as" message | AT135 (slug, vectors shared with `tests/mission_file.test.ts`), AT136 (save decision) | parked entities whose content is missing are not in the copy |
| File sync without the host's save (0.6.0) | `fn_mfileBind` passes the session's name (6th `mfile.bind` argument) for a member with the edit right; the extension announces `mfile.mission` for a non-host only when nothing is announced and the open mission is saved under that name | server locks the first announce; others bind when saved under the locked name (host included) | server `mission_lock.test.ts`; `extension/mfile_selftest.py` | the dock line says "save the mission as <name> to start file sync" instead of waiting for the host |
| Reference copy (0.6.0) | after a local save (`OnMissionSave` + 1.5 s, `fn_refPublish`, decision `fn_refPublishDecide`): a member with no parked entity copies its `mission.sqm` to `eem_reference/mission_reference.sqm` (extension `mfile.reference`, only when bound and the content changed) and the watcher uploads it; the host always, another member only when there is no reference or it is older than 10 min; at most once per 2 min per PC | an ordinary mission file: written in every member's folder, never loaded by Eden | AT138; server `mfiles.test.ts`, `mission_lock.test.ts`; `mfile_selftest.py` | the Mission files line shows "reference copy from <name>, N min ago" (`mfile.refinfo`: the server's age, never more than the time this PC has seen that version) |
| Host leaving (0.6.0, no handoff) | `session.closed` (`host-left` on an embedded server, `server-stopping` on shutdown) or 20 s without a socket on an embedded session (`fn_hostGoneWatch` from `fn_syncWatch`); decision `fn_hostGoneDecide` | `fn_hostGone`: copy on this PC saved now if allowed, one message (where the mission is, Host session to continue), session left on this PC only, socket closed, no Rejoin, dock next step Host session (focused once) | AT137; server `mission_lock.test.ts` (embedded leave and shutdown) | the host never gets it; a dedicated or LAN server stopping (`server-stopping`, not embedded) keeps the session and tells nothing |
| Missing mods (0.6.0) | `fn_requiredMods` adds `workshopId` (getLoadedModsInfo item id) to `requiredMods`; EEM > Mission files > "Get the missing mods" (`fn_missingModsOpen`) | opens at most 5 Workshop pages through the extension's `url.workshop` (numeric id only, URL built in the DLL on `https://steamcommunity.com/sharedfiles/filedetails/?id=`); a mod with no id is named only | AT139, AT140; `mfile_selftest.py` (id validation, capture, rate limit) | the local-copy text says "Local copy incomplete: N objects from <mods> are not on this PC" while objects are parked |

## Undo coverage

The inverse of an op is built by `fn_invertOp` and submitted as `undo.inverse`.

| Change | Undo and redo |
|---|---|
| create, transform, name / description / init, `a.*`, `x.*`, links | yes; `x.*` and `a.*` need a pre-edit value |
| delete | yes: the preimage keeps `a.*` (`genBase`), the group (`connBaseline`) and, for a waypoint, its group and route rank (AT101a/b). Bounded like a create (100 attributes, 8000 JSON characters); an unsent local edit of the entity is not in the preimage |
| type change, waypoint type change | yes: `fn_invertOp` restores the class of the pre-edit dump (AT101c) |
| mission attribute | yes: `captureMission` keeps the old value as the preimage (AT101d) |
| route reorder | no |
| seat change with no previous seat | undone to the empty seat |

## Engine behaviour this relies on

These SQF paths depend on Eden behaviour that the server tests cannot exercise; checking them needs
an engine run (see [TESTING.md](TESTING.md)).

- `objectParent`, `fullCrew` and `moveIn*` acting on an editor unit (crew seats).
- `selectLeader` on an editor unit (group leader).
- The `[group, index]` waypoint order, and deleting and recreating waypoints in Eden (route order).
- `add3DENLayer` (layers).
- `getMissionPath`, `missionName` and the `OnMissionSave` event in Eden (mission files, copy on this PC).
- `do3DENAction "MissionSave"` / `"MissionSaveAs"` on an unsaved mission and the prefill of idc 102 (mission change, copy on this PC).

<!-- BEGIN sync-audit-0.6.0 (sync agent facts, for the docs agent to integrate) -->
## Sync audit after the first 0.6.0 Arma run (facts to integrate)

Evidence: `arma3_x64_2026-12-02_06-25-42.rpt` and the game's own files (`3den.pbo`
`Cfg3DEN`, `fn_3DENExportSQF.sqf`, `3den_language.pbo` stringtable). Nothing below has run in
Arma yet; each fix logs what the next run must show.

| Eden category / operation | Before | Now | Tests | Limit left |
|---|---|---|---|---|
| Waypoint route order (insert in the middle, reorder) | delete + recreate of the tail; failed in the run because each recreated waypoint got its old `order` written back as a generic attribute (`a.order`), which put it first again | Eden's own reorder: the waypoint attribute `order` (Attributes > Init > Order; "the waypoint will take position of the selected one, pushing all other further down"). `fn_wpEnsureRank` writes it (value taken from the waypoint at the wanted rank, then lowest + rank), reads the route back, falls back to delete + recreate from the first wrong rank. uuid, attributes and links are kept. `order` is no longer a generic attribute (`fn_attrSpec`), and `fn_genWrite` refuses `a.order` from older clients or stored state (logged once). A local Order change is sent as `wpIndex` ops (`fn_wpOrderOps`) | AT98a-h, AT160; server `sync_gaps.test.ts` (wpIndex moves, legacy `a.order` accepted and inert) | numbering of `order` (0- or 1-based) unmeasured: logged |
| Vehicle created by a remote op | `create3DENEntity` with 3 arguments: Eden seated a crew of its own (the run: an MRAP came with a driver and a group), which the receiver then announced as new units | created empty (4th argument `isEmpty`, as BI's `fn_diagPreview`); any crew that still comes with it is deleted with its empty group before any capture | AT99g (unrun) | regression risk for UAVs: a peer's UAV used to arrive with its own AI; now its AI is the sender's `uavpilot` units, created with `create3DENEntity` and seated with `moveIn*`, both unmeasured (look for `applyCreate FAILED ... B_UAV_AI` and the `crewApply` lines) |
| Crew seat (`x.crew`) | `moveIn*` into a seat that may be taken; the run's test seat was taken by that auto driver | a seat held by an unregistered unit is freed (unit deleted); a registered occupant is moved out and put back in any free seat (its own `x.crew` op follows); a unit already seated leaves its seat first; read back now and 0.5 s later | AT99d (empty vehicle now), AT99h | Eden has no script command for its crew drag (no crew type in `Cfg3DEN >> Connections`, none among the 3DEN commands of the game binary); `moveIn*` is the only route (BI's own SQF export uses it). Whether a `moveIn*` seat survives save + reload is unmeasured |
| Copy / paste | AT81 called `do3DENAction "Copy"` / `"Paste"`, which are not Eden actions | no code change (pasted entities are unregistered, so `snapshotLocal` gives them fresh uuids and they are sent as creates); the test now drives `CopyUnit` then `PasteUnitOrig` (no cursor needed), checking a fresh uuid, the class and a non-unique attribute (skill; the variable name is made unique by Eden), and `PasteUnit` / `PasteItems` (cursor) separately | AT81a/b, AT81c/d (SKIP when nothing is pasted under the cursor) | Ctrl+drag duplicate has no script action: same capture path (new unregistered entities become creates), not driven by a test |
| Marker icon (class) changed in the Attributes dialog | not sent (class changes were sent for objects, logics and triggers only) | `entity.type` with `objectType` = the marker class; `fn_applyType` writes it as `itemClass` and reads it back; a marker Eden replaces keeps its uuid | AT158a/b; server `sync_gaps.test.ts` | |
| Trigger-trigger, module-module, module-trigger links | documented as not captured | no code change: by reading, triggers and logics are objects for `resolveAny`, so `connRaw` and `applyConnAdd` already handle them; AT159 measures it in the engine | AT159a-d (unrun); server `sync_gaps.test.ts` (relay, fold, digest, late join) | if AT159 fails, the gap is real and not fixed |
| Edit of a waypoint whose create waits for its group | skipped as "entity unresolved", lost (x./a. are not in the digest, no heal) | folded into the parked create (`fn_applyDispatch`): position, rank, attributes, type; a delete drops it | AT161 | |
| Autotest isolation | `fn_atAction` was spawned and its fake session `sess_at77` overlapped AT89-AT152 | called in the autotest thread after the dock cases; saves and restores every variable it touches (copies). AT91b, AT92a and AT131 set up "no session" themselves and put it back | AT91b, AT92a, AT131 | |
| Layers (as entities): create, rename, delete, visibility, lock | not synced; only an object's `a._layer` path travelled | entity kind `Layer` (class `""`), own capture and apply (`fn_lcCapture`, `fn_lcApply`), own baseline and identity map. Fields: `name` (Eden attribute `Name`), `x.visibility`, `x.transformation` (Cfg3DEN `Layer` has exactly Name, Transformation, Visibility). Apply: `(-1) add3DENLayer name` (a local layer of the same name that the server never heard of is adopted, not duplicated, also after a rebase: its minted uuid, `EEM_lcMinted`, is dropped), `set3DENAttribute`, `remove3DENLayer`, each read back; the baseline is set from the read-back so nothing echoes. A local layer / comment that was only in a rebase is announced at its first change by an `entity.create` with its old fields (kept off the undo stack), then the change follows as ordinary ops. Snapshot restore and branch switch remove the local layers and comments first, then route the state's to `fn_lcApply` (they used to be skipped as "bad class"); resync routes them to `fn_lcApply` too and never deletes a local one the server lacks. Undo: a create undoes to a delete; rename, visibility, lock and a comment move carry a preimage; a delete is kept off the undo stack (no preimage `fn_invertOp` accepts), so Undo skips it. Membership (moving entities between layers) still travels as `a._layer` | AT171a-g, AT172c (through `fn_applyDispatch`); server `layers_comments.test.ts` (undo of a layer rename folded, foreign undo denied) | nesting: a layer's parent is not read (no measured command), so nested layers arrive at top level; `layerApply` / `layerPath` now read `Name` (the attribute's data name) instead of `name`, unmeasured; the restore and resync routes and the Eden side of undo are not driven by an autotest |
| Comments: create, edit, move, delete | not synced | entity kind `Comment` (class `""`): `name`, `description`, `position` (Cfg3DEN `Comment`: Name, Description, position, rotation). Apply: `create3DENEntity ["Comment", "", pos]`, `set3DENAttribute`, `delete3DENEntities [id]`, read back | AT172a/b; server `layers_comments.test.ts` | the `Comment` form of `create3DENEntity` is unmeasured: AT172 is a SKIP with that reason if it returns nothing; rotation is not synced |
| Digest decision for layers and comments | | both kinds are OUT of the convergence digest and of the heal pages (server `DIGEST_SKIP_KINDS`; SQF keeps them out of `EEM_baseline`), so a pre-0.6.0 client that refuses their class-less create converges on everything else | server `layers_comments.test.ts` (digest equal with and without them) | a layer / comment that diverges is not healed (no digest line); a late joiner gets them from the state |
| Heal for a revision the session never reached | answered with a page for the head; the client dropped it ("digests page for rev 0 ignored (heal is at 3)") and retried every 30 s | `sync.digests` beyond the head answers `resync.required` (existing kind: the client requests a snapshot) | server `layers_comments.test.ts` | in the third run the cause was the autotest's fake sessions talking to a live server (now dry sends, `fn_extCall`) |
| Marker class (AT158b, third run FAIL) | `set3DENAttribute ["itemClass", c]` refused by the engine on a marker | `fn_markerSetClass`: itemClass with read-back, else recreate the marker (text, size, direction, shape, brush, colour, alpha, layer, name kept), uuid re-registered to the new Eden id; a local swap of a marker coalesces into one `entity.type` (`fn_swapPairs`) | AT158a/b | the recreate is the expected path: look for `markerSetClass ... form=` |
| Paste at cursor (AT81d, third run FAIL) | race: the pasted entity was captured 1 s after the fixed 2 s wait | the case waits up to 8 s for the uuid and the create op and logs the delay | AT81c/d | |
| Concurrency, server side | | two editors on one entity: both acked, every fold ends on the higher revision; a burst of 250 creates: every op answered (ack or a rejection with a code) | server `layers_comments.test.ts` | Eden-side scenarios (remote edit during a local drag, mission.replace mid-edit, reconnect with pending edits, undo per kind) are not driven by a test in this pass |

Attributes the audit compared (`Cfg3DEN >> <kind> >> AttributeCategories`, read from the game's
config): Object 43, Group 10, Trigger 26, Waypoint 23, Logic 14, Marker 11, Layer 3, Comment 4.
Every Object, Group, Trigger, Waypoint, Logic and Marker attribute is covered by the dump
(position, rotation, class, name, description, init), the `x.` list (`fn_extSpec`) or the generic
`a.` walk (`fn_attrSpec`), with `order` now excluded on purpose.

Engine behaviour these fixes rely on, unmeasured: `set3DENAttribute ["order", n]` on a
waypoint; `create3DENEntity [..., true]` creating an empty vehicle; `moveIn*` seating an editor
unit in a free seat; `do3DENAction "CopyUnit"` / `"PasteUnitOrig"` from a script;
`set3DENAttribute ["itemClass", c]` on a marker; `add3DENConnection "Sync"` between triggers and
between logics.
<!-- END sync-audit-0.6.0 -->
