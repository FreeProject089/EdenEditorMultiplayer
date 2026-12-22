# Sync, conflicts and branches

The simple versions: [Saving and versions](../user/versions.md), [Branches and merges](../user/branches.md) and [Mission files](../user/mission-files.md).

!!! abstract "In short"
    One log, written by the server, replayed by every Eden. An edit becomes an op, gets the next revision, and every
    member on that branch applies ops in revision order. Same ops, same mission; the rest repairs the exceptions.

<a id="revision-model"></a>

## How does an edit reach every member?

As an op in one log. The server gives each accepted op the next revision; every member applies ops in that order.
Wire messages are in [Protocol](protocol.md); the projects specification the Rust server implements is
[PROJECTS.md](../PROJECTS.md).

- Each session has one monotonic integer revision, starting at 1. Only the server assigns it, when it accepts an `op.submit` (`server-rs/src/operations.rs`). `revision: 0` means "not assigned yet".
- Broadcast order is revision order. Clients apply strictly in order and park ops that arrive ahead of a gap.
- The state is a pure fold: `state = fold(snapshot, ops[snapshot.revision+1 .. head])`.
- Entity UUIDs are single-use. A client mints a fresh UUID for every create.
- A create resent with a used UUID makes a second local entity on replay. Never resend one.
- The data folder keeps the log across server restarts. Wipe it for a fresh, deterministic test session.

<a id="snapshots"></a>

## When does the server take a snapshot?

Every 100 accepted ops, every 5 minutes when the head moved, and on request. A snapshot is the fold written down,
so a joiner does not replay a whole afternoon of edits.

| Trigger | Rule |
|---|---|
| Every 100 accepted ops | automatic, label `auto` |
| Every 5 minutes, for a session whose head is past its last snapshot | automatic, label `auto` |
| `snapshot.create` | on request; an empty label becomes `manual` |

An automatic snapshot is skipped when:

- no entity is live;
- its digest equals the last one;
- the last automatic snapshot is less than 120 s old.

### Which snapshots are kept?

Every version a person saved; at most 10 the server made itself. Past 10, the oldest server snapshot is dropped.

- Server-made labels: `auto`, `pre-restore`, `pre-replace*`, `test-autosave`, `test-start`.
- The host's periodic save from Eden is labelled `auto-save` (`EEM_fnc_autoSaveTick`). It counts as a person's version.
- On a projects server the same history also has commits and checkpoints: a checkpoint every 100 ops, at most 20 kept.
- Named versions become commits on their branch ([PROJECTS.md](../PROJECTS.md)).

### What does a snapshot hold?

The fold of one branch: `{ revision, entities: { uuid: { kind, class, pos, rot, attrs, deleted } }, mission }`
(`server-rs/src/snapshots.rs`).

- Snapshots are branch-isolated. A snapshot folds `main` only, so a joiner on `main` never receives an unmerged branch's edits.
- Catch-up (`session.state`, `sync.request`, `test.return`, `/v1/poll`) is filtered to the caller's branch.
- `diff.get`, `session.revert` and `sync.verify` fold the caller's branch: `main` up to its fork point, then the branch's own ops.
- `snapshot.state.revision` is the revision of the payload. The client then applies the `op.broadcast` tail. `restore: true` keeps the head revision.
- Validation: an entity count above zero or an explicit empty-ok flag, a revision at or below head, a stable JSON round trip.
- A history that starts after revision 1 (an imported archive with `compactedBefore`) cannot replay what came before. A request for those revisions answers `resync-required`; the snapshot chain covers the rest.

### When is a restore refused?

When it would empty the mission or leave less than half of the live entities: the server answers `restore-shrinks`
unless the request carries `confirm: true`. Eden asks the player first (`EEM_fnc_restoreConfirm`). A restore needs
the `restore` permission, which editors have unless the host or an admin switched it off (`EEM_fnc_restoreRight` reads
and sets it).

### How do I undo a restore?

Restore the version labelled `pre-restore`: the server stores the current state under that label before every
restore (`server-rs/src/handlers2.rs`).

- `EEM_fnc_restoreSnapshot` keeps, instead of deleting, what the server never received (no uuid in the session) and entities of kinds EEM does not model.
- The kept entities are then sent as new, and the player sees `msg.restoreKeptLocal`.

<a id="join"></a>

## What does a joiner receive?

The latest snapshot plus the ops after it, in `session.state`, never every op since the start. The joiner applies the
snapshot, replays the ops, then goes live.

- `session.join { since }` asks for it.
- Each remote op is applied inside its own `collect3DENHistory` block (`EEM_fnc_applySingle`).
- While received ops wait, nothing is captured: a mission half rebuilt is not an edit (`fn_captureTick`, 120 s at most).
- After a terrain import, `EEM_fnc_reground` writes back the shared position of what stands on changed grid points, a few ms a frame. Capture and verify wait for it.
- Eden keeps no empty group. A group no unit has joined is kept as a want (`EEM_groupWants`), tried once, and counted in the digest.
- Before a snapshot replaces the scene, `EEM_fnc_restoreSnapshot` keeps a [safety copy](#safety-copy).
- An object, trigger, logic or marker with no UUID was never sent. It is kept and captured after the rebuild.
- A first join replaces the local mission.

<a id="reconnection"></a>

## What happens when a client reconnects?

It sends its `resumeToken` and the revision it last applied; the server sends what is missing, or asks for a full
rebuild. Closing the old socket afterwards does not mark the live client disconnected: only the connection that owns
the record can.

```mermaid
flowchart TD
  J["session.join { since }"] --> Q1{"since == head?"}
  Q1 -- yes --> LIVE["session.state, no ops: live"]
  Q1 -- no --> Q2{"at most 200 ops behind,<br/>and still in the log?"}
  Q2 -- yes --> TAIL["session.state with the ops (since, head]"]
  Q2 -- no --> RS["resync.required { head }"]
  RS --> SR["snapshot.request"] --> SS["snapshot.state: full rebuild"]
```

The client keeps `{ sessionId, lastApplied }` in `missionNamespace` (`EEM_lastApplied`) and sends it on rejoin. The
`resumeToken` is the one it received at its first join. A client that cannot prove contiguity takes a snapshot.
Better a rebuild than a guess.

<a id="on-disk"></a>

### Where is a session kept on disk?

In `<data>/projects/<prj_id>/`: the hash-chained `log.jsonl`, `session.json`, `snapshots.json`, the project history
and the mission-file tables. The full file table, atomic writes, damaged files and 0.6 migration are in
[The server](server.md#data-folder).

What matters for sync:

- `session.json` holds settings, password hash, host, roles, resume-token hashes and branches.
- On restart a session reloads on first touch with its password, roles and branches.
- Branch `head` and `seq` are rebuilt from the ops, so `seq` stays dense.
- A session with nobody connected for 10 minutes is unloaded from memory (`EEM_IDLE_MS`). It reloads from disk on the next join.
- Closing a session moves its project to `trash/`, purged after 7 days.

<a id="presence"></a>

## What does presence carry?

Selection, editing, camera and lock hint, held in memory only (`server-rs/src/presence.rs`). It is never persisted
and is dropped on disconnect.

| Side | Rate |
|---|---|
| Client | at most 4 Hz, only on change; a faster update is coalesced, not dropped |
| Server | fans out at 2 Hz |

<a id="desync-repair"></a>

## How is a desync found and repaired?

Each client hashes its scene now and then and compares it with the server's fold at the same revision. On a
mismatch it asks which entities differ and repairs only those.

Desyncs happen when Eden refuses a write, a script changes something behind EEM's back, or a mod attribute does not
read back what was written.

```mermaid
sequenceDiagram
  participant C as Client (Eden)
  participant S as Server
  C->>S: sync.verify { revision, digest }
  S-->>C: sync.mismatch { revision, expected }
  loop pages of 200
    C->>S: sync.digests { revision, offset }
    S-->>C: sync.digests.page { entries: [{ id, d }] }
  end
  Note over C: compare with its own lines:<br/>divergent, missing, extra
  C->>S: sync.entities { ids } (chunks of 40)
  S-->>C: sync.entities.page { entities, absent }
  Note over C: re-apply with capture suspended,<br/>local backup, delete extras
```

The server-side bounds of these messages (page size, ids per request, rate limits) are in
[Protocol](protocol.md).

### When does a client verify?

Only once it has settled: empty inbox and resync queue, no capture pending, no own op sent in the last 3 s.
`sync.verify` sends one digest for the whole mission, and only `EEM_fnc_syncWatch` (frame pump) sends it.

| When | Verify |
|---|---|
| After a join | 5 s later |
| While editing | after every 25 applied revisions, then every 60 s after a change |
| While mismatches repeat | every 15 s, doubling up to 240 s |
| After a restore, a resync or the end of an Eden preview | at once |

### What does a heal do on `sync.mismatch`?

1. `EEM_fnc_healStart` (`sync.digests`) walks the server's per-entity digests of the verified revision, in pages of 200.
2. `EEM_fnc_healOnDigests` compares them with `EEM_fnc_healLocal`, which builds the same line as `EEM_fnc_stateDigest`.
3. Divergent or missing ids are fetched with `sync.entities`, in chunks of 40. Local ids the server does not have are extras.
4. `EEM_fnc_healApplyEntity` re-applies the authoritative state through `EEM_fnc_applySingle`: it creates the missing entities and applies transform and attributes to the diverged ones.
5. Capture is suspended during the apply, so nothing echoes to the server.
6. `EEM_fnc_healFinish` writes a local backup (`EEM_fnc_backupNow` with `heal`) and deletes the extras.
7. The RPT shows `[EEM] heal: N entities repaired`. The player is told only when something was repaired.
8. Then the links: `EEM_fnc_healLinks` compares the links hash the pages carry with this PC's, and walks them when
   they differ (below).

### What keeps a heal from doing damage?

- Converged entities are never touched, and the scenario is never wiped.
- An extra entity on which this client has an op of its own is kept: it may be a create still in flight.
- The heal stops if the client moved past the verified revision while paging. The next verify retries.
- One heal per 30 s on the client; a busy heal older than 25 s is abandoned. One digest walk per 5 s per client on the server.
- `sync.digests` for a revision beyond the head answers `resync.required`, and the client requests a snapshot.

### How are links repaired?

The whole digest ends with the links (`#type|from|to;...`), and the per-entity pages carry none. Before 0.7.0 two
PCs that differed by one link failed every verify while the heal reported `divergent=0` (two-PC session, 0.7). A
server with the feature `linkDigests` now puts the hash of its links (`links`) and their count (`linksTotal`) on
every entity page.

1. `EEM_fnc_healOnDigests` keeps the page's `links`. Once the entity repairs are queued, `EEM_fnc_healFinish` calls
   `EEM_fnc_healLinks` `start`.
2. `start` hashes this Eden's links the way `EEM_fnc_stateDigest` does: the keys of `EEM_fnc_connKeys` (a `Sync`
   with its two ends sorted), sorted, joined with `;`, then `EEM_fnc_djb2hex`. Same hash: nothing more is sent.
3. Different: it asks `sync.digests { part: "links", offset, limit: 500 }` until `done`. The rows come in the
   digest's order.
4. The plan compares both sets. A link the server has and Eden lacks is added, a link Eden has and the server does
   not list is removed, both through `EEM_fnc_applySingle` (`connection.add` / `connection.remove` with capture
   suspended).
5. The RPT shows `[EEM] heal links: ...` with every count, and the player sees `msg.healLinks` only when a link was
   repaired.

The guards are the entity heal's, plus their own:

- The walk is dropped if the client moved past the verified revision, an apply runs, a capture is pending, an own op
  left in the last 3 s, or the mission-change question waits. These are checked again after the last page.
- A link this PC changed and has not sent yet is left alone. Removed here but still in `EEM_connBaseline`: not put
  back. Added here and not in it: not taken away.
- A link whose end does not exist here yet is skipped (the entity heal creates it, the next verify links it). So is a
  link Eden derives by itself (a unit's group, `EEM_fnc_connDerived`).
- At most 100 adds and 100 removes a walk, and 20000 rows read. A page at an unexpected offset stops the walk.
- On the server, one walk from offset 0 a second per member. A refusal (`heal-rate-limited`) ends the waiting walk,
  and the next verify retries.

`tests/digest_canon.test.ts` checks against the real server that the SQF hash equals the server's and that the walk
returns every row in the hash's order. Autotests AT360 to AT364 cover the plan, the hash and the page routing.

### What does the digest cover?

Class, position, rotation, name, description and links. It does not cover route order, `x.*`, `a.*`, crew seats or
mission attributes.

`Layer` and `Comment` entities are left out of the digest and the heal pages. A client older than 0.6.0 refuses
their class-less create, and still converges on the rest.

<a id="coverage-by-eden-category"></a>

## Which Eden categories sync, and through what code?

All of them go through the same two pipes; only the reader that captures and the writer that applies differ. Check
the full table below first when "X does not sync".

| Pipe | Path |
|---|---|
| Capture | `EEM_fnc_captureTick` (frame pump), then `EEM_fnc_captureDiff` against the per-entity baseline of `EEM_fnc_snapshotLocal` |
| Baseline walk | `all3DENEntities` with the kinds `Object, Group, Trigger, Logic, Waypoint, Marker` |
| Layers and comments | their own capture, `EEM_fnc_lcCapture` |
| Apply | `EEM_fnc_drainInbox`, `EEM_fnc_applyRemoteOp`, `EEM_fnc_applyOrdered`, then `EEM_fnc_applyDispatch` |

### Which reader captures which attribute?

| Reader | Keys |
|---|---|
| `EEM_fnc_extRead` | `x.*`, typed list in `EEM_fnc_extSpec` |
| `EEM_fnc_genCapture`, `EEM_fnc_genRead` | `a.*`, config walk of `Cfg3DEN` (`EEM_fnc_attrSpec`) |
| `EEM_fnc_crewRead` | `x.crew` |
| `EEM_fnc_captureConns`, `EEM_fnc_connRaw` | links |
| `EEM_fnc_missionPoll`, `EEM_fnc_captureMission` | mission attributes listed by `EEM_fnc_missionAttrList` |

Every Object, Group, Trigger, Waypoint, Logic and Marker attribute is covered: by the dump (position, rotation,
class, name, description, init), the `x.` list or the generic `a.` walk. The waypoint attribute `order` is excluded
on purpose.

Attributes per kind in the game's config (`Cfg3DEN >> <kind> >> AttributeCategories`): Object 43, Group 10,
Trigger 26, Waypoint 23, Logic 14, Marker 11, Layer 3, Comment 4.

### What is tested, and what is not?

Server-side concurrency is covered by `tests/layers_comments.test.ts`. Two editors on one entity both get an ack, and
every fold ends on the higher revision. A burst of 250 creates gets an answer for every op.

No test drives these Eden-side scenarios:

- a remote edit during a local drag;
- `mission.replace` mid-edit;
- a reconnect with pending edits.

??? info "Every Eden category: capture, apply, tests, limits"
    | Eden category | Captured by | Applied by | Tests | Limits |
    |---|---|---|---|---|
    | Objects (units, vehicles, props): create, delete, move, rotate, name, init, special states, loadout, textures | `captureDiff`, `makeCreateOp`, `makeUpdateOps`, `genCapture`, `crewRead` | `applyCreate`, `applyTransform`, `applyAttribute`, `applyType`, `genWrite` (spec-gated), `crewApply` | AT1, AT2, AT3, AT6a, AT24, AT74, AT76, AT77a/b, AT81a, AT100a/b, AT101b | `a.*` names depend on the installed config (`EEM_fnc_attrAudit`) |
    | Vehicle created by a remote op | the sender's create | `create3DENEntity` with `isEmpty` set, so Eden seats no crew of its own; any crew that still comes is deleted with its empty group before capture | AT99g | a peer's UAV gets its AI from the sender's `uavpilot` units, created and seated by `moveIn*`: unmeasured |
    | Unit in a vehicle (crew or cargo seat) | `x.crew` of the unit, `crewRead` (`objectParent`, `fullCrew`) | `crewApply` (`moveIn*`, `moveOut`), parked until the vehicle exists. A seat held by an unregistered unit is freed; a registered occupant moves to a free seat; the result is read back now and 0.5 s later | `tests/crew_sync.test.ts`, AT99d, AT99h | Eden has no crew connection, so a seat is an attribute, not a link. Not in the digest. Whether a `moveIn*` seat survives save and reload is unmeasured |
    | Copy and paste | pasted entities are unregistered, so `snapshotLocal` gives them fresh UUIDs and they are sent as creates | ordinary apply | AT81a/b, AT81c/d (SKIP when nothing is pasted under the cursor) | Ctrl+drag duplicate has no script action: same capture path, not driven by a test |
    | Groups: create, side, callsign, combat mode, behaviour, formation, speed, leader, membership | `captureDiff` (`x.*`, `x.leader`), `captureConns` (`Group` link) | `applyCreateGroup`, `groupAdopt`, `applyConnAdd`, `groupLeader` (`selectLeader`, parked until the unit is a member) | AT60a-f, AT64c, AT80a/b, AT88b, AT118 | groups per side are capped at 288 by the engine; `EEM_fnc_groupBudget` warns at 250 |
    | Triggers: create, area, activation, owner, type, timeout, condition and statements | `captureDiff` (`x.*`), `captureConns` | `applyCreate`, `applyAttribute`, `applyConnAdd` | AT63, AT63a/b/c, AT310a, AT316; `tests/trigger_sync.test.ts` | Eden gives a trigger's rotation as one number. `EEM_fnc_hashEntity` sends `[0,0,dir]` and `EEM_fnc_setAttrAny` writes the number back. Code keys travel only with code sync on |
    | Trigger-trigger, module-module and module-trigger links | `connRaw` (triggers and logics are objects for `resolveAny`) | `applyConnAdd` | AT316a-d; `tests/sync_gaps.test.ts` | if AT316 fails in the engine, the gap is real |
    | Waypoints: create, class, position, type, attributes, links | `captureDiff`, `captureConns`, `entity.type` for the waypoint type | `applyCreateWaypoint` (parked until the group exists), `applyWpType` (`itemClass` with read-back, else a waypoint of the new type is added and checked, then the old one is deleted, the UUID re-registered, attributes and links copied, and the rank restored with `wpEnsureRank`), `applyConnAdd` | AT61b/c/e, AT97a/b | code attributes only with code sync on |
    | Waypoint edit while its create waits for the group | folded into the parked create by `applyDispatch` (position, rank, attributes, type); a delete drops it | | AT318 | |
    | Waypoint route order (insert in the middle, reorder) | dense rank `wpIndex` (`EEM_fnc_wpRouteIndex`); a reorder is sent as `entity.transform { wpIndex }` (`EEM_fnc_wpOrderOps`) | `EEM_fnc_wpEnsureRank` writes Eden's own `order` attribute, reads the route back, and falls back to deleting and recreating the tail from the first wrong rank. UUID, attributes and links are kept. Runs on create, own echo, reorder, ops tail, parked replay, restore and resync | AT97a/b, AT98, AT98a-h, AT317; `tests/waypoint_order.test.ts`, `tests/waypoint_live_order.test.ts`, `tests/sync_gaps.test.ts` | the server stamps the rank. Route order is not in the digest. `a.order` from an older client is refused by `EEM_fnc_genWrite`. Whether `order` is 0- or 1-based is unmeasured |
    | Systems (modules, `Logic`): create, arguments | `captureDiff`, `genCapture` | `applyCreate`, `genWrite` | AT76; `tests/generic_attrs.test.ts` | module `Init` code only with code sync on |
    | Markers: create, text, shape, size, brush, colour, alpha, direction | `captureDiff` (`x.*` and rotation as `[0,0,dir]`) | `applyCreate`, `extWrite` | AT62, AT62a-d | |
    | Marker icon (class) | `entity.type` with the marker class | `EEM_fnc_markerSetClass`: `itemClass` with read-back, else the marker is recreated with its fields and the UUID is re-registered; a local swap is coalesced into one `entity.type` (`EEM_fnc_swapPairs`) | AT315a/b; `tests/sync_gaps.test.ts` | the recreate is the expected path |
    | Layers as entities: create, rename, delete, visibility, lock | kind `Layer` (class `""`), `lcCapture`: `name`, `x.visibility`, `x.transformation` | `EEM_fnc_lcApply`: `add3DENLayer` (a local layer of the same name is adopted), `set3DENAttribute`, `remove3DENLayer`, each read back | AT290a-g, AT291c; `tests/layers_comments.test.ts` | a layer's parent is not read, so nested layers arrive at top level. Membership still travels as `a._layer` (`EEM_fnc_layerApply`) |
    | Comments: create, edit, move, delete | kind `Comment` (class `""`): `name`, `description`, `position` | `lcApply`: `create3DENEntity ["Comment", "", pos]`, `set3DENAttribute`, `delete3DENEntities`, read back | AT291a/b; `tests/layers_comments.test.ts` | the `Comment` form of `create3DENEntity` is unmeasured. Rotation is not synced |
    | Mission attributes: Environment, Intel, Scenario (the briefing: title, author, overview, loading screen), Multiplayer (respawn, revive, summary), Garbage collection, mod sections | `missionPoll` every 2 s, `captureMission`, list from `missionAttrList` | `applyMissionAttr` (gate `attrAllowed`); a remote Environment value is previewed at once (`EEM_fnc_envPreview`) | AT7, AT16b, AT51, AT95a/b/c, AT96a, AT101d, AT350-AT354 | `Preferences` and `EEM_*` never travel. Code attributes only with code sync on; the client uses the server's word list (`EEM_fnc_isCodeKey`). `set3DENMissionAttribute` may not persist in an unsaved mission (AGENTS.md 4.9) |
    | Mission change during a session | `missionHold` stops capture and apply; `missionShare` sends `mission.replace`; the answer seeds the mission as creates | `onMissionReplaced`: same terrain, seed; other terrain, detached, `dockWorldWarn`, then `worldFollow` after 8 s. Moved by an imported file (`reason: "import"`): asked or noted, never followed on its own | AT128, AT130, AT131, AT133, AT436; `tests/mission_replace.test.ts`, `server-rs/tests/imports.rs` | an unsaved mission is saved through `do3DENAction "MissionSave"` (`EEM_fnc_missionSave`) |
    | Scene present before the first op | an empty session receives the host's (or an admin's) scene as creates (`onSessionState`, `EEM_fnc_seedAllowed`); an editor's local scene is kept, not sent, and the editor is told | ordinary apply on the joiners | AT130; `tests/mission_replace.test.ts` | |
    | First edit after a join | the baseline is adopted on join, so the first local edit is captured | | | |
    | Mission folder files (`briefing.html`, `description.ext`, `stringtable.xml`, images) | extension watcher, see [Mission files](#mission-files) | extension | `tests/mfiles.test.ts`, `tests/mfile_session.test.ts`, `extension/mfile_selftest.py` | files are not ops: no undo, not in the digest |
    | File sync without the host's save | `EEM_fnc_mfileBind` passes the session's name for a member with the edit right; the extension announces `mfile.mission` for a non-host only when nothing is announced and the open mission is saved under that name | the server locks the first announce; others bind when saved under the locked name | `tests/mission_lock.test.ts`, `extension/mfile_selftest.py` | |
    | Reference copy | after a local save, `EEM_fnc_refPublish` (decision `EEM_fnc_refPublishDecide`) copies `mission.sqm` to `eem_reference/mission_reference.sqm`; the host always, another member only when there is no reference or it is older than 10 min; at most once per 2 min per PC | an ordinary mission file, never loaded by Eden | AT138; `tests/mfiles.test.ts`, `tests/mission_lock.test.ts` | |
    | Copy on this PC | see [Copy on this PC](#local-copy) | each Eden writes its own `.sqm` | AT135, AT136; `tests/mission_file.test.ts` | parked entities whose content is missing are not in the copy |
    | Host leaving | `session.closed` (`host-left`, `server-stopping`) or 20 s without a socket on an embedded session (`EEM_fnc_hostGoneWatch`); decision `EEM_fnc_hostGoneDecide` | `EEM_fnc_hostGone`: copy on this PC saved if allowed, one message, session left on this PC only, socket closed | AT137; `tests/mission_lock.test.ts` | a dedicated or LAN server stopping keeps the session. On a projects server the host can hand the project to a successor instead ([PROJECTS.md](../PROJECTS.md), section 10) |
    | Missing mods | `EEM_fnc_requiredMods` adds `workshopId` to `requiredMods` | `EEM_fnc_missingModsOpen` opens at most 5 Workshop pages through the extension's `url.workshop`; a mod with no id is named only | AT139, AT140; `extension/mfile_selftest.py` | objects of a missing mod are parked |
    | Mod compatibility sheets and bridges ([mod-compat.md](mod-compat.md)) | `compatScan` (`CfgEEMCompat`, `CfgEEMCompatOfficial`), rules and `neverSend` in `genRead` and `missionAttrSnap`, bridge export in `compatBridge` (pump, section `EEMCompat`), selected soldiers' loadouts in `loadoutWatch` | `genWrite` and `applyMissionAttr` check `compatRule`, hold unknown attributes untouched (`EEM_genHeld`, merged into a delete's preimage), then `compatRefresh`; bridge import through `compatCall` (Deformer: the functions of its official addon, `addons/deformer`); per-PC switch `compatAddonSet` | AT201-AT215; `tests/compat_tools.test.ts`, `tests/compat_settings.test.ts` | the policy `compatCode` decides which mod functions run. Whole-state bridges are last-writer-wins |

<a id="briefing-and-settings"></a>

## Are the briefing, the settings and the tools' results all shared?

Everything a mission maker writes into the mission is; what each player set up for themselves is not. Measured
against the game's own config (`3den.pbo`, `Cfg3DEN >> Mission`, 3den Enhanced 8.8.4 and CBA 3.20.0) on 2026-12-15.

| What | Shared? | Through | Proof |
|---|---|---|---|
| Attributes > General: title, author, overview text and picture, loading screen, `OnLoadMission`, briefing and debriefing switches, HUD switches, saving, debug console | yes | `missionAttrList` walks every section of `Cfg3DEN >> Mission` except `Preferences` (27 Scenario names) | AT95a, AT350 |
| Intel: date, time, weather and forecast (23 names) | yes, previewed at once | same, `EEM_fnc_envPreview` | AT7, AT95a, AT350 |
| Multiplayer: game type, players, respawn and its templates, revive, summary (23 names) | yes | same | AT350, AT352 |
| Garbage collection and dynamic simulation (16 names) | yes | same | AT350, AT351 |
| `Scenario.Init` and every code-editor mission attribute (1 vanilla, 53 in 3den Enhanced: its event handler fields) | only with the session's code sync on and this PC having accepted its scripts (`EEM_fnc_codeConsent` sets `EEM_allowInit`) | the code gate (`attrAllowed`, `EEM_missionCodeAttrs`) | AT95c, AT353 (all pass with `EEM_allowInit`, all refused without), AT354 |
| Other mods' mission attributes | yes, tier 1, under the same gate | `missionAttrList`, `attrAllowed` | AT95b |
| CBA mission settings (Addon Options, Mission tab), both ways, live | yes, one setting at a time, text settings only with code sync on | the official CBA addon (`addons/cba`, keyed bridge every 2 s) | AT205, AT227-AT232 |
| Briefing and task modules (diary record, create task, task state) and their arguments | yes | generic `a.*` (`attrSpec` reads `CfgVehicles >> <class> >> Arguments`); a text with an `<execute` link waits for code sync | no dedicated case (AT76 covers a mod attribute, AT231 CBA's module arguments) |
| `briefing.html`, `description.ext`, `stringtable.xml`, images | yes, as mission files | the mission files channel | `tests/mfiles.test.ts` |
| Title rows (`AttributeSystemSubcategory`), `AppId`, `AssetType` | listed, sent if Eden reports a value | same | none needed |
| `Preferences` (camera speed, auto grouping, autosave, ...) | never as mission data | left out of `missionAttrList` and refused by `attrAllowed` | AT350 |
| Audio, video, controls, game options, difficulty, CBA client settings | never | nothing reads them | by design |

### What does "Share my editor preferences" carry?

A player's editor setup, offered to the others and applied only on the PC of a player who accepts it (People >
Editor preferences, [the panel](../user/panel.md)). Nothing changes on another PC by itself.

| Piece | Where |
|---|---|
| The items, with how each is read and written | `EEM_fnc_eprefItems`: grid steps for move, rotate and scale (`get3DENGrid` / `set3DENGrid`), the three grid switches, vertical mode, surface snapping (waypoint snapping is left out: measured in AT355, Eden does not let a script switch it) (`get3DENActionState`, written with `do3DENAction` only when the state differs), camera speeds, camera height mode, auto grouping, compositions in a layer (`Preferences` through `get/set3DENMissionAttribute`) |
| Left out | autosave, autoload, binarized save, recompile functions, environment, start map and position, custom mission folders: they decide how this PC saves or starts, not how one edits |
| Offer | `EEM_fnc_eprefShare` sends `prefs.offer { items: [[id, value], ...] }`, at most one per 10 s, only to a server that announces the feature `prefsOffer` |
| Receive | `prefs.state` in `EEM_fnc_dispatchMsg`, `EEM_fnc_onPrefsOffer`: one Eden notification, the offer waits in `uiNamespace` `EEM_eprefPending` with its changes (`EEM_fnc_eprefDiff`: known items of the right shape that differ here) |
| Answer | `EEM_fnc_eprefAnswer`: accept, not now (that offer is never asked again), never (no offer from that player again), mute (profile `EEM_eprefOffersOff`) |
| Way back | before an accept, the values it changes go to profile `EEM_eprefBackups` (date, who, values; 5 kept, saved at once); Put my preferences back writes the newest one and drops it |
| Write | `EEM_fnc_eprefWrite` reads every value back; a refusal is named to the player |
| Tests | AT355 measures each item (read, write another value, read back, put back), AT356 the change list, AT357a-e the whole answer flow through the dispatch |

The relay needs the server: without the feature `prefsOffer` in `features` (and `prefs.offer` in its `CLIENT_KINDS`),
the button says the server cannot pass offers on and sends nothing.

### Do the editor tools' results reach the others?

Yes, when they end in Eden's attributes, entities or connections, which every tool checked does. What differs is
what wakes the capture: a history entry, or the count watch (`EEM_fnc_countSig`, twice a second, every category
including layers and comments since 0.7.0). Read from 3den Enhanced 8.8.4 (`enh_main.pbo`) and `3den.pbo`.

| Tool | Writes through | Wakes the capture |
|---|---|---|
| 3den Enhanced: align, space equally, orientation, placement (line, circle, grid, fill), garrison, batch naming, toggle simulation / simple object / AI, move to layer, vehicle appearance, pylons, equipment storage | `set3DENAttribute`, `create3DENEntity`, `add3DENConnection`, `set3DENLayer` inside `collect3DENHistory` | history |
| 3den Enhanced: apply loadout, remove gear; vanilla Arsenal and Arsenal reset | `setUnitLoadout` / `clear3DENInventory`, then `save3DENInventory`, no history | `EEM_fnc_loadoutWatch` for the selected soldiers (8 at most); a vehicle or crate reset, or a soldier no longer selected, waits for the next capture |
| 3den Enhanced: delete crew | deletes and recreates the vehicle | history and count watch (peers see a delete and a create) |
| 3den Enhanced: delete empty layers | `remove3DENLayer` | count watch (layers) |
| 3den Enhanced: Scenario Attributes Manager | `set3DENMissionAttributes` | the mission poll (2 s) |
| 3den Enhanced: briefing editor, export, measure, switch time, toggle grass | clipboard, profile, the local view | nothing to share: the mission is not changed |
| Vanilla: paste, paste in original position | engine, no history (measured in 0.6.0) | count watch |
| Vanilla: snap to surface, level, flying height, move to formation, paste attributes, connect, layers, comments | engine actions | history (not measured one by one) |

Known side effects, not fixed: 3den Enhanced's garrison (old form) and placement "fill" tools create a helper
trigger (`ENH_Garrison_AreaHelper`, `ENH_PlacementTools_AreaTrigger`) that is sent like any trigger and deleted when
the tool closes, and the old garrison deletes every trigger of that text, a peer's included. The layer attribute
`ENH_DefaultLayer` is not shared: `EEM_fnc_lcCapture` reads only a layer's name, transformation and visibility. Both are in
[Which edits are known to stay behind or arrive late?](#which-edits-are-known-to-stay-behind-or-arrive-late).

### Which connections are shared?

All of Eden's: `Sync`, `Group`, `TriggerOwner`, `WaypointActivation`, `RandomStart`, and a mod's own kinds (3den
Enhanced's `ENH_AttachObject`, `ENH_AttachMarker`): `EEM_fnc_connRaw` reads every kind `get3DENConnections` gives,
and the server takes any kind name. AT316 covers `Sync` between triggers and modules, AT359 the three others.

<a id="changes-that-are-not-shared"></a>

## Changes that are not shared: which edits stay on this PC?

Those held back on purpose (code gate, a sheet, size bounds, role, terrain) and remote values this PC does not write.
The unsynced detector lists each one. It adds no walk of the mission: it hooks the reads and writes that already
happen.

| Source | Where it is seen | Reasons |
|---|---|---|
| a generic attribute held back by the code gate, a sheet, or the size bounds | `EEM_fnc_genRead` publishes what it held back (`EEM_genDrops`); `EEM_fnc_genCapture` hands it to `EEM_fnc_unsyncedSeen` | `code_off`, `rule`, `never_send`, `too_large` |
| an attribute past the per-class cap of `EEM_fnc_attrSpec` (300) | `attrSpec` keeps the names (`EEM_attrSpecDropped`); `unsyncedSeen` reads them for those classes only | `spec_cap` |
| `init` edited while code sync is off | `EEM_fnc_makeUpdateOps` | `code_off` |
| a mission attribute held back | `EEM_fnc_missionAttrSnap` (`EEM_missionDrops`), `EEM_fnc_captureMission` | `code_off`, `rule`, `never_send`, `too_large`, `not_allowed` |
| an own op the server refused | `op.rejected` in `EEM_fnc_dispatchMsg`, the op found in `EEM_myOps` | `locked`, `code_rejected`, `detached` |
| an edit refused for the role | `error { code: "op-denied" }` that names an op (a refused restore or save is no edit) | `viewer`, or `edits_off` for an editor |
| an edit made on another terrain | `EEM_fnc_unsyncedTick` (`EEM_detached`) | `detached` |
| a remote value not written here | `EEM_fnc_genWrite`, `EEM_fnc_applyMissionAttr` | `remote_code_off`, `remote_rule`, `remote_too_large`, `remote_mod_missing` |
| standing gaps (not changes, not in the badge) | built by `EEM_fnc_unsyncedList` from `EEM_missing` and the mod list | `missing_content`, `addon_off`, `mod_no_addon` |

The fixed list is `EEM_fnc_unsyncedReasons`. `tests/unsynced_reasons.test.ts` checks that every reason is translated
and recorded somewhere.

### How does the detector decide a row?

It compares a fingerprint of each held-back value with the value the others hold. The first read adopts silently, so
joining a mission full of held-back values records nothing.

- Shadow: per entity (and for the mission) `EEM_unsyncedShadow` keeps a fingerprint (`hashValue`) of each held-back value as the others hold it.
- A value that was sent before (code sync switched off later) takes the sent value as its reference.
- A row is recorded when the fingerprint differs from the reference.
- A row is removed when the value comes back to it, when a remote value is later written, or when the entity is gone.
- A row is also removed when the value is sent: with code sync on, `genCapture` sends a key its base lacks, and `EEM_fnc_codeSweep` sends every `init`.

### Which values are never reported?

Values that change by themselves. Such a value is demoted for the session (`EEM_unsyncedSelf`) and never reported.

- A change with no user history event since the previous read of the entity is self-made. `EEM_userEditAt` is stamped by `EEM_fnc_captureOnHistory` outside remote applies.
- A value that changes more than 6 times a minute (`EEM_unsyncedChurnMax`) is demoted too.
- The mission has no reliable history event, so only the churn rule applies to it.
- No ignore list is hardcoded: none was measured. The autotest logs what it demotes.

### Where are the rows kept, and who sees them?

In `uiNamespace` `EEM_unsynced`, which survives a preview. Only fingerprints are stored, never values, so the report
bundle can carry the summary.

Each row is keyed `scope|prop`, so a value is listed once.

| Item | Rule |
|---|---|
| Size | at most 100 rows (`EEM_unsyncedCap`), oldest dropped |
| Reset | a new session or mission empties it |
| Expiry | server refusals of an edit the heal already undid (`locked`, `viewer`) expire after 5 minutes |
| Chat notice | one line per burst: 2 s after the last new row, at most every 2 minutes |
| Notice switch | `profileNamespace` `EEM_unsyncedNotify`, set through `prefs.set { unsyncedNote }` |
| Dock | `EEM_fnc_unsyncedList` (rows), `uiNamespace` `EEM_unsyncedCount` (badge), `EEM_fnc_unsyncedClear`, `EEM_fnc_unsyncedFocus` |
| Report bundle | `["summary"] call EEM_fnc_unsyncedList`: counts per reason only |

??? info "What the detector costs"
    Only work on the reads `genCapture` already does inside its budget (`EEM_genBudgetSec`), one `hashValue` per
    held-back value, and a 2 Hz tidy-up. `AT269` measures it on 500 and 2000 entities.

    The selected entities are read on every pass outside the budget, so that read skips the detector. A sweep (after
    a history event) reads them again with it, first and inside the budget. `AT269b` checks both.

    `genRead` reads each attribute with `get3DENAttribute` in its own loop. It asks `compatRule` only when a sheet
    names the attribute (or, with the code gate off, when an array value holds an `<execute` link).

    The last measured run took 3.9 ms an entity at 181 attributes before this loop. `AT269c` checks the loop against
    the straight calls on every kind of entity, and logs what one read costs next to bare `get3DENAttribute` over
    the same list.

    Attributes that read empty are not cached: a script or a mod can set one with no history event, and only the
    rotating slice would then see it.

### What can the detector not see?

- changes that bypass Eden's attributes: `setVariable`, a mod's own files or globals, scripts run in the debug console;
- a mod attribute whose name is not an identifier (`fn_attrSpec` refuses it); no such attribute exists in the vanilla config;
- mission attributes past the 700 names of `EEM_fnc_missionAttrList`, and `Preferences` (editor settings, by design);
- a layer's parent and a comment's rotation;
- an edit between two reads that comes back before the second read;
- whether `hashValue` gives the same fingerprint for equal values across a preview: unmeasured.

### Which edits are known to stay behind or arrive late?

These are not bugs the detector will report: EEM does not see them as changes, or sees them late. Each one was looked
at for 0.7.0 and left as it is: a fix would rest on an engine or mod behaviour not measured yet.

| Edit | What the others see | Why it stays |
|---|---|---|
| Arsenal, "apply loadout" or "remove gear" on a soldier who is not selected, or on a vehicle or crate | the new inventory at the next capture of that entity (another edit to it). The digest does not cover `a.*`, so a verify does not see it either | these write with no history entry. `EEM_fnc_loadoutWatch` follows only the selected soldiers (8 at most); polling every inventory would cost a frame budget for a rare case |
| A layer inside another layer | the layer, at top level; its members still in it | `EEM_fnc_lcCapture` does not read a layer's parent, and `EEM_fnc_lcApply` creates every layer with `(-1) add3DENLayer`. Reading and sending the parent is not done; no engine read of it was measured |
| 3den Enhanced's `ENH_DefaultLayer` | nothing: the default layer stays per PC | the layer capture reads only name, transformation and visibility. It is an editor convenience of each PC, and sharing it would move where everyone's new entities land |
| 3den Enhanced's helper triggers (`ENH_Garrison_AreaHelper`, `ENH_PlacementTools_AreaTrigger`) | a trigger that appears while the tool is open and goes when it closes | they are real triggers. Read from 3den Enhanced's source, its tools find them again by their text, so the text could filter them out of the capture. That was not measured in Arma, and a filter on a text a mission maker can also type would drop a real trigger, so none was written. The old garrison deletes every trigger with that text, a peer's included |

<a id="values-a-mod-stores-without-an-eem-addon"></a>

### Which mod values sync without an EEM addon?

Everything Eden's attribute API reaches that is safe; nothing new syncs without an addon. The rule: sync without an
addon only what cannot break anything.

| What | Path | Verdict |
|---|---|---|
| `Cfg3DEN` attributes of every kind, vanilla or mod, and `CfgVehicles` `Attributes` / `Arguments` | tier 1 (`attrSpec`, `genRead`, `genWrite`); the receiver writes only a property its own `attrSpec` has, else it holds the value (`EEM_genHeld`) | already synced |
| code-like values (code control, code word, `<execute`, sheet `code` rule) | the code gate | not shared unless `allowInit`; reported |
| a sheet's `neverSend` or shape rule | the sheet | not shared; reported |
| a value over the generic bounds (`EEM_fnc_genValid`) | none | not shared; reported (a bridge can carry it) |
| attributes past the 300 cap | none | reported (`spec_cap`); raising `EEM_attrSpecCap` is a cost decision, not a safety one |
| a property name that is not an identifier | none | the server's key check refuses it: not shared |
| waypoint `order`, `position`, `rotation`, `name`, `description`, `init`, `x.*` | their own paths | already synced |
| anything outside the attribute API (namespaces, files, terrain) | none | unsafe by nature: tier 3 bridge only |

Open point, left to the owner: tier 1 applies mod attributes with `set3DENAttribute` with no small size cap, no churn
demotion, and no measurement of what an attribute's `expression` does when written.

<a id="locks"></a>

## Do locks stop someone from editing my object?

No. Locks are advisory: they show who works on what, unless the host turns on `strictLocks`. A hard lock would
freeze collaborators when a holder disconnects.

- The server takes a soft lock on a member's first accepted edit of a free entity on `main`.
- It refreshes the lock on every edit, and releases it after 15 s idle, on `lock.release` or on disconnect.
- `lock.request { entityId }` takes or pins a lock (`lock` permission, at most 64 per member). A lock held by someone else answers `lock.denied { entityId, holder }`.
- A lock expires 30 s after its holder was last heard from (`lock.request` or `presence.update`).
- Editing an entity someone else holds is applied, and the author gets `lock.warning` (drawn by `EEM_fnc_lockWarn`).
- With the session setting `strictLocks` (host only) the server refuses such edits with `op.rejected { code: "entity-locked" }`.
- Locks are per branch: a lock held on another branch neither warns nor rejects.

<a id="concurrent-edits"></a>

## What happens when two people move the same object?

Both edits stay in the log, the later revision wins, and both people are told. The loser can move it back with a
new edit: undo only reverses your own edits, never the winner's.

Every op carries `baseRevision`, the author's `lastApplied` at capture time. The server clamps it to `head - 1` and
keeps, per branch, the last revision that touched each key:

- entity ops by `entityId`;
- connection ops by the connection triple;
- mission attribute ops by `section.key`.

If `baseRevision` is at or after that revision, the op is clean. Otherwise the edit is concurrent. The server still
orders and applies it, because Eden must never lose an edit, and marks it:

- `op.ack` carries `conflict: <withRevision>`;
- the author of the op that lost gets `op.overridden`, at most once per entity per 1.5 s.

| Case | Result |
|---|---|
| transform against transform | last writer wins; the other stays in history |
| delete against modify | delete wins; the modify stays in the log and comes back if the delete is undone |
| attribute against transform | both apply (different keys) |
| attribute against attribute, same key | last writer wins |
| `mission.attribute` | last writer wins per `section.key` |

- Ops the server synthesises (merge, revert, restore, mission replace) are never tagged as conflicts.
- Every overwrite is a stamped, attributed revision that can be undone.
- Drags are not transformed operationally: sync works at commit granularity.

<a id="collaborative-undo"></a>

## How does undo work with several editors?

Each member undoes only their own last action. EEM sends the inverse ops; everyone, the author included, applies
them. Eden's own undo (`do3DENAction "Undo"`) reverts the top of the local history, which may be someone else's op,
so EEM never forwards it.

1. `EEM_fnc_undoMyLast` takes the caller's most recent batch (every op of one user action).
2. It submits one `undo.inverse { undoes, inverse }` per op, newest first, under a new batch id.
3. `EEM_fnc_invertOp` builds each inverse from preimages stashed at capture time (`EEM_myPreimages`, never sent).
4. `EEM_fnc_redoMyLast` resubmits the undone batch as fresh ops. The redo stack keeps 100 entries.

Rules:

- An op without a preimage (an attribute that had no previous value) cannot be inverted. It is skipped and a chat line says so.
- An inverse carries a fresh `baseRevision`, so a real concurrent edit is still flagged.
- A local Ctrl+Z right after a remote apply reverts that one op, because each remote op is one `collect3DENHistory` step. Capture then publishes the result as the user's own op.
- `undo.inverse` needs the `undo` and `edit` permissions and may only invert the caller's own ops.

### What happens to a create too big for one op?

Its extra attributes travel as attribute ops, and undo and redo treat them as part of the create (AGENTS.md 4.34).

- A create op carries at most 100 attribute keys (`EEM_genCreateMaxKeys`). The rest go out as attribute ops with no previous value, in the same batch or a later one: the create's "tail", marked at capture.
- A value equal to its config default is left out of the create and of its tail (`fn_attrDefaults`, only literal defaults: `true`, a number, a quoted string, `[]`; an expression default is always sent). The receiver's Eden gives the new entity the same default. With 3den Enhanced loaded this was most of the tail: about 75 attribute ops per placed unit on 2026-12-14. AT233 measures one soldier both ways; `EEM_genSkipDefaults = false` turns it off.
- They need no inverse. Undo never stops on a batch of them, and takes them with the batch of their create.
- The delete that undoes the create removes them.
- They stay in the redo entry, so a redo resubmits the entity complete.
- `AT14b`, `AT15c`, `AT15d` and `AT15e` cover it.

### What is the inverse of each op?

| Op | Inverse |
|---|---|
| `entity.create` | `entity.delete` |
| `entity.delete` | `entity.create` with the full dump, `x.*` and `a.*` attributes, group and route rank. Bounded like a create (100 attributes, 8000 JSON characters); an unsent local edit of the entity is not in the preimage |
| `entity.transform` | the previous position and rotation |
| `entity.attribute` | the previous value (`name`, `description`, `init`, `x.*`, `a.*`) |
| `entity.type` (object, marker or waypoint type) | the previous class |
| `mission.attribute` | the previous value |
| `connection.add`, `connection.remove` | the opposite |
| layer create | layer delete |
| layer rename, visibility, lock; comment move | the previous value |
| layer delete | none: kept off the undo stack |
| waypoint route reorder | none |
| seat change with no previous seat | back to the empty seat |

<a id="mission-files"></a>

## Mission files: what happens when two people edit the same script?

The server merges text line by line, like Git; binary files keep the current version and store the other beside it.

Mission-folder files are not ops: locks and op undo do not apply. Server logic: `server-rs/src/mfiles.rs`. The PC side
(binding, watching, writing) is in [The extension](extension.md#mission-files).

- Synced: scripts, `description.ext`, `stringtable.xml`, `briefing.html`, images, sounds.
- Never synced: `mission.sqm`, `*.sqm`, `*.bak`, `*.biedi`.
- Each version is a blob named by its SHA-256. Each path keeps its last 20 versions.
- Each upload carries `baseSha`, the version the uploader last synced.
- Code files travel only while `allowInit` is on.

| Situation on the server | Result |
|---|---|
| current equals `baseSha` | fast-forward |
| text over 1 MiB or 20000 lines, current differs | handled like a binary file (below) |
| text or code file, current differs | three-way line merge. Clean: one version with both edits, sent to everyone. Overlap: Git markers `<<<<<<< A`, `=======`, `>>>>>>> B`, flagged conflicted |
| binary file (image, sound, `.sqfc`), current differs | the current version stays; the upload is stored as `<name>.conflict-<author>-<rev>.<ext>` |
| delete against modify | the modified version is kept, flagged |

### How is a file conflict resolved, and is anything lost?

Save the file without markers, or send `mfile.resolve` with `ours`, `theirs` or `both`. Nothing is dropped: both
sides stay in the server history.

- The extension copies any local version that differs from the last sync into `.eem-backup\<time>\` in the mission folder before replacing it.
- A conflicted code file is broken SQF until resolved. The RPT logs `[EEM] mission file conflict: <path>`.
- Each branch has its own file table. Switching branch rewrites the folder, after backing up unsynced local versions.
- A merge merges files with the same three-way rule from the fork point and lists `fileConflicts`.

<a id="branches-and-merge"></a>

## Branches and merge: how do copies of a mission work?

Like Git: revisions, snapshots, diff, restore, revert, branches and merge. In the Eden dock a branch is called a copy.

| Part | Where |
|---|---|
| Logic (pure, no sockets) | `server-rs/src/gitops.rs` |
| Commit graph | `server-rs/src/project.rs` |
| Wiring | `server-rs/src/handlers.rs` |
| Tests | `tests/gitops.test.ts`, `tests/branch_members.test.ts`, `tests/branch_merge_journey.test.ts`, `tests/projects_merge.test.ts` |

<a id="model"></a>

### How does a branch live inside one log?

As a label on a subset of the one linear log, not a rewritten timeline. The log is append-only and the server is the
only revision authority.

```mermaid
flowchart LR
  subgraph LOG["One log, one revision counter"]
    r1["r1 main"] --> r2["r2 main"] --> r3["r3 feat"] --> r4["r4 main"] --> r5["r5 feat"] --> r6["r6 main (merge of feat)"]
  end
  r2 -. "fork point of feat" .-> r3
  r3 -. "prev" .-> r5
  r5 -. "replayed as new ops" .-> r6
```

- Every op carries `branch`. Absent means `main`.
- `revision` is global and monotonic across all branches. History order, snapshots, `since` catch-up and the 200-op resync cap work as on a single line.
- Every op also carries `seq`, a dense per-branch counter, and `prev`, the revision of the previous op on the same branch (the fork point for a branch's first op).
- The addon applies an op once `prev` is at or below its `lastApplied`, and parks it while `prev` is ahead.
- A branch's folded state is its parent's ops up to the fork point, then its own ops (`branch_state`).
- A merge replays the source's changes onto the target as fresh revisions. The source's ops stay in the log.
- Ops the server generates for a requester (merge, revert, restore) carry `synth: true` and the requester's `clientId`. The requester applies them like remote ops.

<a id="each-member-has-their-own-branch"></a>

### Each member has their own branch: who receives what?

A session has no current branch; each member does. `branch.switch` moves only the member who asks, or the member an
admin names.

| Topic | Behaviour |
|---|---|
| Storage | the member's record on the server holds `branch`; absent means `main` |
| Who receives an op | members on the op's branch, the author included |
| A member on another branch | no `op.broadcast`, no `live.state`; its `lastApplied` does not move |
| Presence | lists everyone; each row carries `branch`; a switch fans presence out at once |
| Live ghosts | `live.state` goes to the sender's branch only; a member who leaves mid-drag sends an `end` to the branch it left |
| Locks | a lock held on another branch neither warns nor rejects; `lock.state` lists every lock |
| Switching | the switcher gets `branch.state { switched: true }` with the whole folded state and rebuilds through `EEM_fnc_restoreSnapshot` |
| Merge | the replay lands on the target branch, delivered to its members only; `branch.merged` and `branch.list` go to the whole session |
| Deleting a branch | its members fall back to `main` and receive its state |

In Eden, a member on another copy is drawn with the copy name in brackets, and their selection is not shown
(`EEM_fnc_presenceBuild`).

<a id="rules"></a>

### What may a branch be called, and who may change it?

| Rule | Value |
|---|---|
| Name | `^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$`; `main` is reserved |
| Branches per session | at most 64 |
| Create | `branch.create` forks from the head of `from` (any branch) or of `main`; needs `edit` |
| Personal branch | `branch.create` with `personal: true`, at most 4 per member |
| Delete | refused for `main` and for a branch with children; only the branch's author or a host or admin |
| Mission files | `branch.create` forks the parent's file table; `branch.switch` answers with that branch's `mfile.manifest`; `branch.delete` drops the table |

Only its owner, the host and admins write to a personal branch. Anyone else gets `branch-readonly` for any op,
commit, push, merge into it, `mission.replace`, `snapshot.restore`, `session.revert` or mission-file write on it.

<a id="diff-and-revert"></a>

### How do I compare two revisions or roll back?

`diff.get { from, to }` compares; `session.revert { to }` rolls back with ordinary new ops.

`diff.get` folds both revisions and returns, per entity, `created`, `deleted` or `modified` with the exact `fields`
that differ. It adds connection and mission-attribute changes and a `counts` summary. Deleted entities count as
absent, so a delete followed by an undelete cancels out.

A diff answer carries at most 2000 entity rows (`rowsMax`). Past that the rows are cut and marked `truncated`; the
counts stay whole.

`session.revert` computes the ops that turn the current head into the state at `to`. It does not depend on op
preimages, so it works on any revision the server can still fold.

- It needs the `restore` permission. Host and admin always have it.
- The ops are attributed to `clientId` when given, so they land in that member's undo history.
- The requester receives the ops too: it never applied them locally.
- To put an attribute back to absent, the revert sends `entity.attribute { key, remove: true }`. The fold turns it into a key deletion.
- `EEM_fnc_setAttrSafe` clears the Eden field for `name`, `description` and `init`.
- The digest after a revert equals the digest of the state at the target revision.

<a id="merge"></a>

### How does a merge decide each value?

Three-way, per entity, per connection and per mission attribute, against the common ancestor of the two lines.

| Change | Result |
|---|---|
| on one side only | that side wins |
| identical on both | no conflict |
| different on both | conflict, settled by `resolve` or `strategy` |

The base is the fork point (`merge_base`). On a projects server it is the best common commit of the two branches.

When the sides share no commit (a branch started before any commit existed), the op-lineage fork is used, reported
as `base: { kind: "fork" }`.

```mermaid
flowchart TD
  P["branch.merge { dryRun: true }"] --> PV["branch.mergePreview:<br/>conflicts, counts, diff; nothing applied"]
  PV --> M["branch.merge { expect: revisions seen in the preview }"]
  M --> Q0{"either side moved?"}
  Q0 -- yes --> ST["merge-stale: preview again"]
  Q0 -- no --> Q1{"over 20000 entities,<br/>or over 3 s of work?"}
  Q1 -- yes --> BIG["merge-too-large / merge-too-slow:<br/>nothing applied"]
  Q1 -- no --> Q2{"unresolved conflict<br/>and strategy fail?"}
  Q2 -- yes --> F["branch.mergeFailed"]
  F --> R["choose sides: resolve byKind / byId"] --> M
  Q2 -- no --> OK["branch.merged + op.broadcast to the target branch"]
```

| `strategy` | Behaviour |
|---|---|
| `ours` (default) | keep the target's value and report the conflict |
| `theirs` | take the source's value and report the conflict |
| `fail` | change nothing and answer `branch.mergeFailed` |

### How do I settle many conflicts at once?

With `resolve` (`clean_resolve` in `gitops.rs`). For each conflict the server takes the first match:

1. `resolve.byId`, keyed by entity id, or `mission:<key>` for a mission attribute;
2. `resolve.byKind`, keyed by `Object`, `Group`, `Waypoint`, `Trigger`, `Logic`, `Marker`, `Layer` or `mission`;
3. `strategy`.

A conflict that falls through to `fail` still refuses the merge. Each `resolve` map keeps at most 5000 keys of at
most 128 characters, with the side `ours` or `theirs`; anything else is dropped.

The dock's conflict card lets the player pick a side for objects and for mission settings (`EEM_fnc_dockMergeKinds`),
then merges again through `EEM_fnc_mergeResolve`. It sends `strategy` alone, or `strategy` with `byKind`, never `byId`.

### Who may merge, and what are the limits?

Into `main`: host or admin only. Into another branch: the target's author (with `edit`), or a host or admin.

| Rule | Value |
|---|---|
| `into` | defaults to `main`, may be any branch; `from == into` is `bad-merge` |
| Merged twice | a branch merged into `main` is marked `merged`; merging it again answers `already-merged` |
| Size | over 20000 entities: `merge-too-large`, nothing applied |
| Time | over 3 s of work: `merge-too-slow`, nothing applied |
| Conflicts listed | resolved conflicts are always returned, at most 500; `conflictsTotal` has the real count |
| Large result | over 2000 ops applied: no frame per op; the target's members get `resync.required` with `reason: "merge"` and rebuild from a snapshot |
| Files | merged after the ops with the same three-way rule (`fileConflicts`); nothing is merged when the op merge failed |

The caps come from a measurement with every entity in conflict: about 55 µs per entity, so 20000 entities take
roughly 1.1 s, well inside the 3 s budget.

<a id="eden-side"></a>

### Where is the Eden side of branches?

| Piece | Where |
|---|---|
| tag every submitted op with `branch` | `EEM_fnc_sendOp` |
| rebuild on `branch.state`, set `EEM_branch` and `EEM_lastSeq` | `EEM_fnc_dispatchMsg`, `EEM_fnc_restoreSnapshot` |
| `branch.list`, `branch.merged`, `branch.mergeFailed`, `diff.state`, `revert.done` | `EEM_fnc_dispatchMsg` |
| work on my own copy, merge my copy back | `EEM_fnc_dockMine`, `EEM_fnc_dockMerge` |
| conflict card, bulk resolution | `EEM_fnc_dockMergeKinds`, `EEM_fnc_mergeResolve` |
| menu entries | `EEM_fnc_menuBranches`, `EEM_fnc_menuBranchSwitch`, `EEM_fnc_menuBranchMerge` |
| control frames | `EEM_fnc_sendCtrl` |

`addon/scripts/init3DEN.sqf` resets `EEM_branch` and `EEM_lastSeq` on every Eden open.

<a id="safety-copy"></a>

## What does the safety copy keep before EEM replaces my scene?

Objects (units included), triggers, logics and modules, and markers, in the Arma profile, outside every mission
folder. `EEM_fnc_safetyCopy` makes it before EEM replaces what is in this Eden.

- Made by `EEM_fnc_restoreSnapshot` (join, restore, branch switch) and by `EEM_fnc_resyncApply` when a resync deletes entities.
- Made by `EEM_fnc_worldSwitch` before Eden leaves a non-empty scene for the session's terrain.
- Groups (members, leader, attributes), waypoints in route order, vehicle seats and links are kept beside the entities since 0.7.1. Older copies still go back, without them.
- At most 10000 entities per copy (`EEM_safetyMax`), because the Arma profile is read and written whole. A copy that is cut says so in the chat (`msg.safetyCut`). Trigger code is read whatever the session's code sync, because nothing is sent.
- An empty scene makes no copy. The same scene (mission, terrain, count and a content sum) within 120 s is not kept twice.
- Copies go to `profileNamespace` under `EEM_safetyCopies`, ids `safeN`. The 5 newest are kept, 20000 entities in all. The player sees `msg.safetyCopy`.

### How do I put a safety copy back?

`EEM_fnc_safetyRestore` with an id puts a copy back as new entities. Nothing in the scene is removed.

- In a session the restored entities are then sent like anything placed by hand.
- The dock lists copies with `EEM_fnc_actSafetyList` and restores one with `EEM_fnc_actSafetyRestore`.
- `EEM_fnc_actSafetyRestore` refuses a copy made on another terrain.

<a id="local-copy"></a>

## Copy on this PC: when does Eden write my own `mission.sqm`?

On a timer (default every 5 min), on a saved version, when the session closes and when you leave. Nothing is sent:
each Eden writes its own file from the synced content. This is separate from `EEM_fnc_autoSaveTick`, which asks the
server for a version.

- `EEM_fnc_localCopyRun` runs from the 20 s loop of `EEM_fnc_autoSaveStart` (interval Off, 2, 5 or 10 min, default 5), on `snapshot.saved`, on `session.closed` and on leave.
- `EEM_fnc_localCopyDecide` is pure and decides `save`, `ask`, `wait` or `skip`.
- Success is recorded only by `OnMissionSave` (`EEM_fnc_localCopySaved`).

### Which folder does it write, and when may it overwrite one?

`EEM_fnc_localCopyTarget` picks the name, first match wins:

1. the host's own mission;
2. the mission the host announced through the extension;
3. `session.state.missionFile`;
4. a slug of the session title (`EEM_fnc_missionSlug`).

`EEM_fnc_localCopyOwned` says whether a plain save may write the loaded folder:

- yes for the host;
- yes for a folder saved through Save As during this session, or recorded in the profile by `EEM_fnc_folderOwn`;
- never for a mission the launcher opened from an intent.

### In what order does it decide?

First matching row wins, in `EEM_fnc_localCopyDecide`:

| Condition | Result |
|---|---|
| interval Off, no session, detached, other terrain, preview, dialog open, no name | `skip` |
| capture held, Eden busy | `wait` |
| not saved under the session's name, player asked | `ask`: Save As opens once, prefilled |
| not saved under the session's name, no request | `skip` with `needs-name`: Save As never opens on its own |
| folder not owned by this session | `skip` with `not-ours`: never overwritten |
| player asked | `save` |
| last request less than 60 s ago | `wait` |
| interval not reached | `wait` |
| otherwise | `save` |

`EEM_fnc_localCopySaveNow` is the player's request. When the loaded mission already has the session's name but is not
this session's, Save As opens prefilled with `<name>_eem` and the player is told.

<a id="engine-behaviour-this-relies-on"></a>

## Which engine behaviour does sync rely on?

These Eden behaviours, which the server tests cannot exercise. Checking them needs an engine run
([Testing](testing.md)).

- `objectParent`, `fullCrew` and `moveIn*` on an editor unit (crew seats).
- `create3DENEntity` with `isEmpty` creating an empty vehicle.
- `selectLeader` on an editor unit (group leader).
- `set3DENAttribute ["order", n]` on a waypoint, and deleting and recreating waypoints (route order).
- `set3DENAttribute ["itemClass", c]` on a marker, and `create3DENEntity` of a waypoint with a class other than `Move` (waypoint type; AGENTS.md 4.29).
- `add3DENConnection "Sync"` between triggers and between logics.
- `do3DENAction "CopyUnit"` and `"PasteUnitOrig"` from a script.
- `add3DENLayer`, `remove3DENLayer` and the `Comment` form of `create3DENEntity`.
- `getMissionPath`, `missionName` and the `OnMissionSave` event (mission files, local copy).
- `do3DENAction "MissionSave"` and `"MissionSaveAs"` on an unsaved mission, and the prefill of the Save As name field.
