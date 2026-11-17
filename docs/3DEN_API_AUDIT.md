# 3DEN API Audit — Eden Editor Multiplayer (EEM)

> Scope: public Arma 3 3DEN scripting API as documented on
> community.bohemia.net / community.bistudio.com.
> Status conventions used in this file:
> - `VERIFIED-DOC` — behavior stated in official wiki documentation.
> - `UNVERIFIED — requires Arma 3 Eden runtime test` — behavior that depends on
>   engine runtime semantics and could not be confirmed without running Arma 3.

Reference project note: tpf2-multiplayer uses native hooks because Transport
Fever 2 exposes no editing API. Arma 3 **does** expose a 3DEN scripting API,
so EEM uses it first. No reverse engineering / DLL injection / memory hooks
are used. The only native code in scope is an extension (WebSocket client exposed
via `callExtension`) because SQF has no native socket API. That extension never
touches game memory. Since 0.4.8 it also syncs the files of the saved mission
folder (never `mission.sqm`), see `extension/EEM_EXTENSION_SPEC.md`.

## 1. Commands audited

| Command | Signature (doc) | Relevance to EEM |
|---|---|---|
| `is3DEN` | `→ Boolean` | Gate all Eden code. VERIFIED-DOC. |
| `is3DENMultiplayer` | `→ Boolean` | True when Eden was opened from an MP-hosted session. Does NOT imply collaborative editing; simultaneous editing by two Eden instances is not supported natively. UNVERIFIED — requires Arma 3 Eden runtime test for exact semantics. |
| `add3DENEventHandler` | `[type, code] → Number (id)` | Primary capture hook. VERIFIED-DOC. |
| `remove3DENEventHandler` | `[type, id] → Nothing` | Cleanup. VERIFIED-DOC. |
| `current3DENOperation` | `→ String` | Returns name of the operation currently executed (e.g. move/rotate/create as shown in status bar). Intended for use inside `OnHistoryChange` to label what changed. Exact string set UNVERIFIED — requires Arma 3 Eden runtime test. |
| `all3DENEntities` | `→ [groups, triggers, systems, waypoints, logics, markers, objects]` (array of 7 arrays) | Canonical enumeration for diffing / snapshots. VERIFIED-DOC. |
| `get3DENEntityID` | `entity → Number` | Local Eden ID. Unique per session, NOT stable across machines/saves. Must not be used as collaboration identity. VERIFIED-DOC. |
| `get3DENEntity` | `edenID → Entity` | Reverse lookup. VERIFIED-DOC. |
| `get3DENSelected` / `set3DENSelected` | `get3DENSelected filter → Array` (filter ∈ "object"/"group"/"trigger"/"waypoint"/"logic"/"marker"/"comment"; EEM concatenates all for presence) | Presence (selection). `set3DENSelected` fires `OnSelectionChange` — do not call it inside that handler. Filter form attested by multiple community sources; nular form avoided. |
| `get3DENAttribute` | `entity get3DENAttribute attr → [value]` (BINARY, wrapped in array) | Read path for capture/snapshot. ENGINE-VERIFIED 2026-09-27: unary `get3DENAttribute [entity, attr]` is a compile error ("Error ; manquant"); unwrap with `select 0`; missing attrs return nil. |
| `get3DENAttributes` | `entity get3DENAttributes category → Array` (BINARY) | Enumeration path. VERIFIED-DOC. |
| `set3DENAttribute` | `entity set3DENAttribute [attr, value] → Boolean` (BINARY) | Replay path for `entity.attribute` and `entity.transform`. ENGINE-VERIFIED: `[_ent, _k, _v] call set3DENAttribute` is a compile error. |
| `set3DENAttributes` | `[entities, attrs...] → Nothing` (batch) | Preferred replay path (fewer history entries). VERIFIED-DOC. |
| `get3DENMissionAttribute` / `set3DENMissionAttribute` (+ plural `...Attributes`) | `section get3DENMissionAttribute class`, `section set3DENMissionAttribute [class, value]` (BINARY with section ∈ Scenario/Intel/Multiplayer/GarbageCollection/Preferences); bulk `set3DENMissionAttributes [[section, class, value], ...]` (unary) | Replay path for `mission.attribute` (payload carries section). DOC-VERIFIED; engine compile check pending next run. Reading unknown attrs returns nil (no error). |
| `create3DENEntity` | `[type, class, pos, ...] → Entity` | Replay path for `entity.create`. Entity types: `Object`, `Group`, `Trigger`, `Waypoint`, `Marker`, `Logic`, `Comment`. VERIFIED-DOC. |
| `delete3DENEntities` | `[entities] → Nothing` | Replay path for `entity.delete`. VERIFIED-DOC. |
| `set3DENObjectType` / `set3DENLogicType` | `[objects] set3DENObjectType classname` (BINARY, array of objects) | Replay path for `entity.type`. ENGINE-VERIFIED: `set3DENObjectType [ent, class]` is a compile error ("Error ; manquant"). |
| `add3DENConnection` / `remove3DENConnection` / `get3DENConnections` | `["Sync"/"Group"/"TriggerOwner"/..., endpoints]` | Replay path for `connection.add/remove`. Connection kinds include Sync, Group (unit→group), TriggerOwner, Waypoint activation, RandomStart. VERIFIED-DOC (command shapes); exact per-kind endpoint shapes UNVERIFIED — requires Arma 3 Eden runtime test. |
| `collect3DENHistory { code }` | groups enclosed ops into ONE undo step | Used by EEM when applying a remote op (single undo step per op) and when capturing a local multi-call gesture. VERIFIED-DOC. |
| `ignore3DENHistory { code }` | suppress history entry | Candidate for internal bookkeeping writes that must not pollute undo; use sparingly. VERIFIED-DOC (exists); interaction with `OnHistoryChange` UNVERIFIED — requires Arma 3 Eden runtime test. |
| `do3DENAction` | perform named editor action (undo/redo/copy/...) | Must NOT be used to relay undo between clients (see `docs/CONFLICTS.md`, undo section). VERIFIED-DOC (exists). |
| `get3DENActionState` | query action state | Presence/UI (e.g. current mode). VERIFIED-DOC. |
| `get3DENCamera` / `set3DENCamera` | camera pos/dir | Presence (camera). Throttled. VERIFIED-DOC (exists); per-frame polling cost UNVERIFIED. |
| `get3DENMouseOver` | entity under cursor | Optional presence. VERIFIED-DOC (exists). |

## 2. Which operations can be detected

Eden exposes **coarse** notifications, not per-entity deltas:

1. `OnHistoryChange` — fires when the undo history changes (create/move/rotate/
   attribute/connection/mission-attribute edits that create a history entry).
   Arguments: none. Companion: `current3DENOperation` gives a human-readable op
   label. **EEM strategy: treat as a dirty flag, then diff.**
2. `OnSelectionChange` — fires on selection change. Arguments: none; read
   `get3DENSelected`. Used for presence + soft-lock hints only.
3. `OnMissionChange` — fires when mission dirty state changes. Dirty flag only.
4. `OnUndo` / `OnRedo` — fire on local undo/redo gestures. Used to translate
   the gesture into a collaborative inverse op (not to replay raw undo).
5. `OnPaste` — fires on paste. Useful because paste creates N entities at once;
   still handled by the same diff path, but the label helps batching.
6. `OnMissionNew` / `OnMissionLoad` / `OnTerrainNew` — session boundaries.
   EEM resets identity maps and re-baselines here.
7. `OnMapOpened` / `OnMapClosed`, `OnModeChange`, widget/grid toggles — not
   mission mutations; ignored except for presence/mode display.

There is **no** `OnEntityCreated(entity)` / `OnEntityMoved(entity, from, to)` /
`OnAttributeChanged(entity, attr, old, new)` event. All mutation capture is
therefore **poll + diff**:

```sqf
// conceptual capture loop (see addon/functions/fn_capture.sqf)
EEM_lastSnapshot = call EEM_fnc_snapshotLocal;   // EdenID → hash of attrs
// OnHistoryChange → schedule (debounced) re-snapshot → diff → emit ops
```

Debounce window: 150–300 ms after last `OnHistoryChange` (UNVERIFIED tuning —
requires Arma 3 Eden runtime test). Drag-moves generate many history entries;
diffing coalesces them into one `entity.transform` op per entity per window.

## 3. Which operations can be reproduced through scripting

| EEM op | Replay command | Notes |
|---|---|---|
| `entity.create` | `create3DENEntity` | Pass original type+class+pos, then re-apply stored attributes inside one `collect3DENHistory`. New local Eden ID will differ — update UUID map. |
| `entity.delete` | `delete3DENEntities` | Idempotent: deleting an already-absent UUID is a no-op (ack, no error). |
| `entity.transform` | `set3DENAttributes [entity, ["position", pos], ["rotation", rot]]` (or `set3DENAttribute` × 2) | Position is `position` (AGLS world), rotation is `rotation` (deg XYZ). Scale where applicable. One `collect3DENHistory` block. |
| `entity.attribute` | `set3DENAttribute(s)` | Arbitrary named attribute (name, description, init, skill, fuel, ammo, ...). Attribute-name strings must round-trip verbatim. |
| `entity.type` | `set3DENObjectType` / `set3DENLogicType` | Side/type swap of existing entity. Rare; keep. |
| `connection.add/remove` | `add3DENConnection` / `remove3DENConnection` | Resolve both endpoints via UUID map first; if either endpoint missing → park op in pending queue (see §5). |
| `mission.attribute` | `set3DENMissionAttribute(s)` | Scenario intel, author, weather, respawn, etc. Last-writer-wins per key with revision check. |

All of the above are VERIFIED-DOC as commands; end-to-end replay fidelity is
UNVERIFIED — requires Arma 3 Eden runtime test (especially: rotation encoding,
marker/trigger special attributes, waypoint ordering, group membership).

## 4. Difficult or impossible to intercept

1. **Continuous drag deltas.** Only the committed history entry is observable;
   intermediate mouse positions are not. Consequence: EEM synchronizes at
   commit granularity, not per-frame. Acceptable (Figma-like, not FPS-like).
2. **Camera / viewport / grid / widget state.** Observable via getters, but
   changes fire no dedicated mutation event. Handled as throttled presence,
   never as ops.
3. **Undo/redo internals.** `OnUndo`/`OnRedo` tell you a gesture happened, not
   which entities were affected. EEM re-diffs after the gesture and emits the
   resulting state as a normal op (attributed to the undoing user).
4. **External file edits** (mission.sqm edited on disk while Eden open),
   **bulk import/paste of compositions** with hundreds of entities — detectable
   only as a large diff; EEM caps a single capture window (default 200 entities;
   remainder split across ops) to avoid flooding.
5. **Layer / folder assignment UI gestures** — surfaced as attribute changes
   where the engine models them as attributes; where not, UNVERIFIED — requires
   Arma 3 Eden runtime test. EEM carries them as `entity.attribute` with the
   raw attribute name so unknown names still round-trip.
6. **`is3DENMultiplayer` hosted sessions.** Two users can join one hosted Eden
   for preview/testing, but the editor itself remains single-writer. EEM does
   not rely on it; each collaborator runs their own local Eden + EEM addon.

## 5. Special handling by entity type

- **Groups:** membership is a connection (`Group` connection unit→group), not
  an attribute. Create group first, then link members. Deleting a group must
  handle orphaned units (engine moves them to a default group — UNVERIFIED).
- **Waypoints:** ordered children of a group; index matters. Since 0.4.5 the
  `entity.create` payload carries `wpIndex` (the author's zero-based position in
  the route, read by `fn_wpRouteIndex`; reading it in the engine is UNVERIFIED,
  nothing has run in Arma). The server keeps a dense rank per group and returns
  it in `sync.full` and in snapshots, and a resync applies the waypoints in that
  order (`fn_resyncApply`). Since 0.4.6 a live peer also places it: the server
  stamps the authoritative rank on the op and `fn_wpEnsureRank` deletes and
  recreates the waypoints that must follow (Eden has no insert-at-index call).
  The waypoint entity is the array `[group, index]` (`fn_resolveAny`); the route
  rank is the position among the group's waypoints sorted by that index
  (`fn_wpOrder`). UNMEASURED: that the index is the route position, and that
  a deleted and recreated waypoint keeps its place (see `docs/PROTOCOL.md`,
  0.4.6 addendum, and `docs/SYNC.md`).
- **Triggers / Markers:** area/activation attributes are interdependent; always
  apply as one `collect3DENHistory` batch.
- **Logics / Modules / Comments:** same create path, distinct `set3DENLogicType`
  handling for `entity.type`.
- **Compositions:** no atomic paste API; a paste replays as N `entity.create`
  ops sharing one `batchId` so undo and progress UI can group them.

## 6. Do remote (scripted) changes trigger local event handlers?

Wiki-documented facts: `set3DENSelected` triggers `OnSelectionChange`.
Scripted attribute/entity commands **do create history entries** (unless wrapped
in `ignore3DENHistory`) and therefore **do fire `OnHistoryChange`**.
(History-entry ⇒ handler is VERIFIED-DOC via `collect3DENHistory` /
`ignore3DENHistory` semantics; the exact handler set fired by each scripted
command is UNVERIFIED — requires Arma 3 Eden runtime test.)

Consequence: **echo loops are the default outcome** if remote ops are applied
naively — the apply would look exactly like a local edit. EEM therefore:

1. Sets an apply-guard (`EEM_applyingRemote` counter + capture suspension,
   see `addon/functions/fn_applyRemoteOp.sqf`) around every scripted apply.
2. The capture layer (`fn_capture.sqf`) drops any diff observed while the guard
   is held, and additionally drops ops whose `operationId` / `(entityId, hash)`
   matches a just-applied remote op (idempotency filter).
3. Belt and braces: the server drops `operationId` duplicates, and clients drop
   ops they originated (`clientId` match) even if echoed back.

Loop-freedom is verified at the protocol level by `tests/echo_loop.test.ts`
(simulated Eden adapters); engine-level handler behavior remains UNVERIFIED —
requires Arma 3 Eden runtime test.

## 7. History / undo behavior for scripted changes

- Every scripted mutation is one undo step by default → EEM wraps each remote
  op apply in `collect3DENHistory ["EEM remote <type>", ...]` so one remote op
  = one local undo step with a recognizable label.
- Local capture windows are wrapped in `collect3DENHistory` on the capturing
  side so a drag = one step, matching what remote peers will see.
- `ignore3DENHistory` is reserved for EEM bookkeeping (identity attributes if
  ever stored on entities — currently identities live in missionNamespace, so
  this is unused in Milestone 1).
- Collaborative undo is NOT `do3DENAction "Undo"` forwarded to peers (that
  would undo someone else's work). See `docs/CONFLICTS.md`.

## 8. Transport limitation (justifies the extension)

SQF exposes **no socket / WebSocket / HTTP client usable for full-duplex
collaboration** from Eden. `callExtension` (blocking, ~10 KB return buffer,
array-args supported since 1.68/1.92) is the official bridge. EEM therefore
ships a minimal transport extension (`extension/` spec + reference Node
implementation in `server/`) exposing:

- `connect(url, sessionId, token)`, `poll(timeoutMs) → JSON string`,
  `send(json)`, `disconnect()`.

The extension never reads/writes game memory and never hooks the engine. Its
only disk writes (0.4.8) are mission-folder files other than `mission.sqm`. If a future Arma build adds native sockets, the SQF adapter
(`addon/functions/fn_netConnect.sqf`) can swap transports without changing the op protocol.
Extension wire behavior is covered by `tests/` against the real server;
in-engine `callExtension` framing is UNVERIFIED — requires Arma 3 Eden runtime
test.

## 9. Engine verification log (Arma 3 local, 2026-09-27)

Method: PBO-packed `@EEM` (`tools/pack_pbo.py`, unsigned) loaded via
`-mod=@EEM`; errors read from `%LOCALAPPDATA%\\Arma 3\\arma3_x64_*.rpt`;
Eden autotests in `addon/functions/fn_autotest.sqf` (`[EEM-AT]` RPT lines).
Run 1 findings (all fixed same day):
1. `CfgFunctions` maps one class → one `fn_<name>.sqf` file: combined
   `fn_presence_locks_undo.sqf` produced 3× "Script not found" → split into
   `fn_presence.sqf` / `fn_locks.sqf` / `fn_undo.sqf`.
2. `get3DENAttribute [entity, attr]` → compile error; binary form required,
   return value wrapped in array, confirmed by AT2 (`pos=[1000,1000,0]`).
3. `set3DENObjectType [ent, class]` → compile error; binary form required.
4. `requiredAddons[] = {"3DEN"}` + `is3DENmod = 1` restored per the official
   Eden Editor: Modding guide (addon loads after the 3DEN addon).
5. `get3DENSelected` always used with a kind filter (concatenated in
   `EEM_fnc_selectedAll`).
6. `if (...) then {...}; else {...};` — semicolon before `else` orphans it
   (engine "Error ; manquant", fn_undo.sqf). `else` must directly follow the
   then-block.
7. Dual definition (CfgFunctions auto-function + global `EEM_fnc_x = {...}`
   assignment in the same-named file) → "Attempt to override final function".
   EEM uses ONE preInit function that compiles multi-definition files instead.
8. Init-time snapshot is unsafe: during Eden scenario load,
   `all3DENEntities` has no stable shape (raw IDs crash `isNull`). Baseline
   is deferred until the Eden display (IDD 313) exists; `EEM_fnc_snapshotLocal`
   is additionally guarded by `is3DEN` + per-element resolution
   (`EEM_fnc_resolveEnt`: Number → `get3DENEntity`).
9. Autotest round 1 (real Eden): AT1 create (id=1), AT2 getAttr (+unwrap),
   AT3 setAttr readback (`rot=[0,0,45]`) all PASS.
10. Autotest rounds 2–4 (real Eden, `@EEM-TEST` forced hook): **16/16 PASS**
    (`DONE pass=16 fail=0`). Decisive findings:
    - `all3DENEntities` returns **8 arrays, not 7** (wiki outdated); the 8th
      holds a **SCALAR `-999` sentinel** when empty. Loops must be generic;
      resolve non-objects via `get3DENEntity`, verify result type, skip exotic.
    - `get3DENEntity` on a **deleted** ID returns **SCALAR `-1`** (not nil,
      not objNull) — `isNull` on it throws. Always route through a resolver.
    - `isNull` throws on non-Object/Group/Number/etc. (arrays, exotic) — and
      a throwing statement is SKIPPED while the script CONTINUES (engine
      continue-on-error; RPT + dialog, no abort). All snapshot/apply paths
      must be throw-proof: no bare `isNull`, no `isNil (value)` (illegal —
      `isNil` takes a variable NAME string; use HashMap `in`), no
      `isEqualTo`/`&&`/`||` on possibly-nil operands (they yield non-bool
      values that make `if` throw too — observed as values formatting as
      `bool`). Normalize via `str`/`typeName`/string-form-`isNil` first.
    - `add3DENConnection ["Sync", [_a], _b]` returns **nil even on success**
      (wiki claims Boolean) — the link itself IS created (verify with
      `get3DENConnections`, which returns `[[type, entity], ...]` mixing
      objects AND groups, e.g. `[["Sync",B Alpha 1-2:1],["Group",B Alpha 1-1]]`).
      Removing `Sync` legitimately leaves the auto `Group` link.
    - `get3DENMissionAttribute` on unknown attr → nil-ish; `set3DENMissionAttribute`
      with a bogus attr does NOT error (fires the change EH per T-reference).
    - `collect3DENHistory` icon path must NOT have a leading backslash
      (`a3\3den\...` works, `\a3\3den\...` logs "Cannot load texture").
    - Scripted edits DO fire `OnHistoryChange` (AT10: `captureTimer` set) —
      the echo guard is load-bearing, as designed.
    - `CallExtension 'EEM' could not be found` (×3: connect, join-send,
      gap `sync.request`) — expected until the transport extension ships;
      offline editing degrades gracefully.
    - Open (not blocking M1): `CfgFunctions preInit` breadcrumb never appeared
      in any RPT — init3DEN is therefore self-sufficient by design (compiles
      everything it needs). `[EEM] eachFrameFires=true` logged in-Eden, so
      mission-`EachFrame` DOES fire in Eden (pump design validated).
11. Live transport findings (extension C++ ↔ Node server ↔ real Eden):
    - RFC6455 §5.3 is enforced by the server: an UNMASKED client ping got the
      connection killed (`unmasked-client-frame` + close). Extension masks
      every client frame including ping/pong (ENGINE-VERIFIED kill + fix).
    - The kill/reconnect cycle accidentally proved reconnect+resync live:
      rejoin `since=0` → `session.state` with snapshot → continue, no errors.
    - Live SimEden→Eden: 5 `entity.create` broadcasts all RECV'd by the Eden
      extension and 5 soldiers visible in Eden. Disambiguation note: with the
      autotest's crafted `lastApplied=4`, revs 1–4 should stale-drop (only rev
      5 applies); 5 applied soldiers implies `OnMissionNew` reset the watermark
      (or manual placement) — `[EEM] apply/drop/park` diag lines + `OnMission*`
      breadcrumbs now make every live decision auditable from the RPT.

## 10. Minimal runtime test plan (for a machine with Arma 3)

`tests/eden_manual/` (checklist + copy-paste SQF snippets) covers:
T1 create/move/rotate/delete round-trip; T2 echo-loop check (apply remote op,
assert no new local op emitted); T3 drag coalescing; T4 undo labeling;
T5 reconnect catch-up; T6 connection add/remove; T7 mission attribute.
Each snippet logs PASS/FAIL to the Eden status bar and RPT.

## 11. Engine verification log — session 2 (Arma 3 2.22.154045, 2026-09-27)

Method: `tools/pack_pbo.py --force-autotest` -> installed to
`Arma 3/@EEM-TEST`, launched with
`-mod=@EEM-TEST -nosplash -skipIntro -noPause -window -name=EEMTest`, Eden
opened from the main menu ("ÉDITEUR"). Driver scripts: `tools/wincap.ps1`
(`PrintWindow` with `PW_RENDERFULLCONTENT` — a plain GDI screen capture of an
accelerated window comes back white) and `tools/winclick.ps1` (absolute click
from window-relative coordinates). Run with **no EEM server listening**: a live
server on :8090 perturbs the synthetic-op autotest, which must stay hermetic.

Result:

```text
[EEM-AT] DONE pass=23 fail=3 skip=1 failed=["AT6c.gapOrder","AT15b.redone","AT16b.missionRestore"]
```

`skip=1` is AT17 (pair test) skipping correctly with no peer attached.

### Defects found and fixed in this session

1. **`sort _array;` is not SQF.** `sort` is a command that applies *to* an
   array (`_array sort true;`); the prefix form is Command Script. It made
   `fn_stateDigest.sqf` fail to compile on all three of its occurrences, so
   `EEM_fnc_stateDigest` was **dead** — and with it `sync.verify` and the
   server/client convergence check. Symptom in the RPT:
   `verify sent rev=900 digest=<null>`.
2. **`set3DENMissionAttribute` section argument must be a string.** The
   restore path passed an *array*, throwing
   `Type Array, String expected`, which silently dropped **every** mission
   attribute on snapshot restore (AT16b).
3. **`private _x = nil` leaves `_x` UNDEFINED.** `get3DENMissionAttribute`
   returns nil for an unknown attribute, so the follow-up
   `_x isEqualType ""` threw `Variable undefined in expression`. `init3DEN`
   already guards this for `EEM_url`; the autotest reads did not.
4. **`sleep` is illegal in the autotest body.** That body must stay
   UNSCHEDULED (AT6 needs `collect3DENHistory`), and
   `Suspending not allowed in this context` was thrown 100+ times. AT17 now
   runs in a spawned *scheduled* thread, with the summary moved inside it.
5. **A `\"` escape in a config string aborts addon loading.** The Arma config
   parser reads the backslash as a string terminator, not as a C++ escape:
   `Missing ';' at the end of line` -> the whole addon fails to load. Also,
   SQF has no backslash escape at all (a quote is doubled, `""`), so a `\"` in
   an SQF string terminates it early and the tail parses as code.
6. **Identity maps: 1-argument `missionNamespace getVariable` is unreliable in
   an unscheduled context.** `registerEntity` and `edenOfUuid` obtained
   *different* HashMap objects — the RPT showed
   `edenOfUuid ...: not registered (map size 0)` immediately after a
   successful `register`. Switched to the 2-argument form, which forces the
   corollary: **a writer must write the map back**, because the 2-arg form
   hands out a throwaway default when the variable is unset. Missing that
   write-back regressed AT6a once during this session.
7. **The "own create is order-only" shortcut is wrong for a redo.** An undone
   entity no longer exists, so a re-submitted own `entity.create` must actually
   be applied. Now conditional on the entity really being present.

Defect 1, 2, 4, 5 and 7 are all invisible to the protocol suite; only a real
Eden run surfaces them.

### Still failing (not yet diagnosed to root cause)

- `AT6c.gapOrder` — `lastApplied=3` but the position is unchanged, so the
  buffered `entity.transform` ops are not being applied. `applyTransform`
  resolves the entity through `edenOfUuid`; the identity lookup is returning
  null by that point. Suspect the identity map being reset between the create
  and the transforms (a live `session.state` from a peer rebuilds it).
- `AT15b.redone` — the redo entity is still not restored.
- `AT16b.missionRestore` — the mission attribute is still null after restore,
  even with defect 2 fixed, so a second cause remains in the write path.

### Transport: now VERIFIED, not UNVERIFIED

§8 and §1 previously listed in-engine `callExtension` framing as UNVERIFIED.
`%TEMP%\EEM_traffic.log` from a real Eden session shows the extension
connected (`transport connect rc=0 res=["ok",0,0]`) and exchanging live frames
with the server in both directions:

```text
RECV {"v":1,"kind":"presence.state","clients":[{"clientId":"ent_...","name":"EEMTest","role":"editor",...}]}
SEND {"v":1,"kind":"presence.update","selection":[],"editing":"","camera":[[5212.92,4218.15,135.639],260.709]}
```

Presence arrives, is parsed, and is drawn. The framing works.

### Session 2b: the `setAttrSafe` defect (the most damaging find)

AT6c kept failing with `lastApplied=3` but an unchanged position. A new
diagnostic inside `fn_applyTransform` made it explicit:

```text
[EEM] applyTransform uuid=ent_82b5... want=[4126,4096,0] now=[4111,4096,0]
```

So the op arrived, the entity resolved, `set3DENAttribute` was called — and the
position did not move, while AT3 (`set3DENAttribute ["rotation", ...]`, called
**directly**) passed.

AT18 isolates the two paths on one entity, with no EEM wrapper on the first:

```text
PASS AT18.rawSetPosition ret=true want=[4261,4096,0] got=[4261,4096,0]
FAIL AT18b.wrapperSetPosition want=[4276,4096,0]
```

The engine is fine. The bug was in our wrapper:

```sqf
params ["_ent", "_key", "_val", "_remove"];
if (_this select 3) then { ... } else { _ent set3DENAttribute [_key, _val]; };
```

Called with **three** arguments, `_this select 3` is `nil`, and `if (nil)`
**throws** ("Type Nothing, expected Boolean"). The throw aborted the whole
statement, so `set3DENAttribute` was never reached. Every remote
`entity.transform` and `entity.attribute` had therefore been silently doing
nothing — creates and deletes worked (they never went through this wrapper),
which is why the suite looked healthy. Fixed by comparing against a boolean:

```sqf
private _doRemove = ((_this select 3) isEqualTo true);
```

**This was the project's central feature — a remote move — and it had never
worked.** It is exactly the class of bug the protocol suite cannot see: the
server was correct, the client was correct, and only the engine run revealed
that the SQF wrapper threw before doing its job.

Also fixed this round:

- **AT17 could never have passed.** AT16 leaves `EEM_lastApplied = 900`, so
  every real peer op (revision 1) was dropped as stale. AT17 now resets
  `lastApplied` / `pendingOps` / `seenOpIds` before waiting for the peer.
- **`versionStr` read incorrectly.** A config ENTRY is typeName `CONFIG` and
  stringifies to its PATH, so `configFile >> ... >> "versionStr"` returned
  `bin\config.bin/CfgPatches/EEM/versionStr` and the handshake reported
  `0.0.0`. Using `getText` on the leaf now yields the real value; the RPT shows
  `versionStr probe entry=... value=0.2.0` and
  `version handshake eem=0.2.0`. (`armaVersion` still reports 0.0.0:
  `productVersion` is not exposed in the Eden scripting context.)
- **The dialog redesign broke AT13** — a real UX regression it caught: the
  previous panel always listed *you* as row 0, the new one left a solo client
  with an empty list. The list now always starts with your own row and a live
  selection count, and the "no other collaborators" hint only replaces the
  *other* rows.

Verification of the `setAttrSafe` fix in a full autotest run is still pending:
Arma's main-menu navigation through synthetic input became unreliable (tile
layout depends on the active tab, and a click can be consumed by focus), so the
last run could not be re-driven to Eden. The isolation evidence above is from
the run immediately before the fix, on the same build otherwise.

### Tooling notes for anyone re-running this

- `tools/wincap.ps1` — capture the accelerated window (`PrintWindow` +
  `PW_RENDERFULLCONTENT`); a plain GDI screen grab returns white.
- `tools/winclick.ps1` — click by window-relative coordinates; supports
  `{RIGHT}`/`{ENTER}`/`{ESC}` named keys, because a letter like `r` is `VK_R`
  and not the arrow key.
- Both call `SetProcessDPIAware()`; a DPI-unaware process gets virtualised
  rects and mis-aims every click.
- The main menu's tile grid is layout-dependent (the active tab changes it), so
  always screenshot before clicking rather than assuming coordinates.

## 12. The in-game HTML panel (CT_WEBBROWSER) — what is verified and what is not

> **Status 0.4.1 and later.** The interface inside Eden is no longer this HTML panel: it is a native dock generated by
> `tools/gen_dock.cjs` into `addon/config.cpp` (`AGENTS.md` §4.11). This section is kept as the record of what was measured about
> `CT_WEBBROWSER`, not as a description of the current UI.

Written 2026-09-29, **before any engine run**. Nothing in this section is
ENGINE-VERIFIED for EEM. It separates three kinds of claim so nobody reads a
green check as "works in Eden".

### Design (decided)

`RscDisplayEEM` hosts one `CT_WEBBROWSER` (type 106, Arma >= 2.20, idc 200)
loading `\eem\ui\panel.html`, a single self-contained page built from
`addon/ui-src/` by `tools/gen_panel.cjs`. Native chrome (title, LED, Close)
stays; native FALLBACK controls (idc 95..98) replace the panel if the page does
not say HELLO within 3 s, with a button that opens the launcher window.

Bridge, taken from the arma-webui project (github.com/doombadroid/arma-webui,
its `functions/fn_init.sqf`, `ui/webui.js`, `docs/FINDINGS.md`):

| Direction | Mechanism | Where |
|---|---|---|
| page -> SQF | `A3API.SendAlert(json)` -> control event handler `JSDialog`, which must return a Boolean | `bridge.js`, `fn_panelInit.sqf` (one-line handler, work in a spawn) |
| SQF -> page | `ctrlWebBrowserAction ["ExecJS", "..."]`, payload as `["ToBase64", json]` | `fn_panelPush.sqf`, `fn_panelResolve.sqf` |
| whitelist | `CfgCommands >> allowedHTMLLoadURIs[] +=` | `config.cpp`: three regex-valid entries (see "Measured 2026-09-29" below; the earlier single-backslash spellings were wrong) |

### Verified by tests in this repository (no engine)

- Envelope, id matching, out-of-order answers, error answers, timeouts, the
  `ui.query` round trip, HELLO retry/give-up, no-API mode, hex validation:
  `node tools/panel_bridge.test.mjs` (bridge run in a node `vm` with a fake
  `A3API`).
- Chunking: any frame over 8000 characters is split into `CHUNK` frames of at
  most ~8100 characters, all plain ASCII (`\uXXXX`), so characters equal bytes and
  the 10240 cap cannot be exceeded; reassembly in order returns the original
  message, including quotes, backslashes, CJK and astral characters.
- `panel.html` static scan: no `fetch`, XHR, WebSocket, storage, `<script src>`,
  `<link>`, `<iframe>`, `@import`, `eval`, or `http(s)://` (the generator writes
  every slash of embedded data as an escaped slash so a scheme separator cannot
  occur even inside a document).
- Structure: `tools/check_dialog.cjs` (every button has an attached
  `ButtonClick`, fallback group hidden at open and shown by `fn_panelFallback`,
  every name the page calls has a `case` in `fn_panelCall.sqf`),
  `--selftest` proves each of those fails when broken;
  `tools/config_geometry.py` (no overlap, EN and FR text fits, read-only);
  `tools/check_idc.cjs`; `tools/config_lint.cjs`; `tools/sqf_lint.cjs`.
- The page renders and behaves in an ordinary browser through its preview mock
  (`eemMock`, active only when `A3API` is absent): all seven views, hex
  validation with live preview, confirmation dialogs.

### Taken from arma-webui's measurements, NOT re-measured here (UNVERIFIED in Eden)

- A page outside `allowedHTMLLoadURIs` gets no `A3API` and fails silently. Their
  pages are in a **mission** PBO; ours is in an **addon** PBO. Which spelling of
  the path the engine matches for an addon is unknown, hence four entries.
- The `JSDialog` handler must return a Boolean or the browser stays blocked.
- Page -> SQF messages are truncated at 10240 characters (they measured
  ASCII; whether bytes or UTF-16 units are counted is untested, so the bridge
  assumes bytes and sends ASCII).
- `ExecJS` before the page can receive it is dropped, so SQF queues until HELLO.
- `loadFile` can be a disabled command that aborts the script (their FINDINGS
  11): EEM never calls it. The retry uses `ctrlWebBrowserAction ["LoadFile", ...]`,
  which is a different command and is itself UNVERIFIED.
- Animation is clamped to ~1 fps when Arma is not launched through Steam. The
  panel has no animation, so this is cosmetic.

### UNVERIFIED — requires an Arma 3 Eden runtime run

1. That `CT_WEBBROWSER` renders inside a dialog created with `createDialog` in
   **3DEN** at all. The reference project proves mission displays only. If it
   does not, the 3 s watchdog shows the fallback; AT21 then reports SKIP with
   the measurement and AT21b checks the fallback is what is on screen.
2. That `\eem\ui\panel.html` (config `url =`) and the `LoadFile` retry resolve
   for a PBO with prefix `eem`, and which `allowedHTMLLoadURIs` spelling matches.
3. That `A3API` is injected for a page loaded from an addon PBO.
4. That keyboard input reaches an `<input>` while a 3DEN dialog has focus, and
   that Esc reaches the page (the page forwards it to SQF, which closes the
   window) or the display.
5. `get3DENIconsVisible` / `get3DENLinesVisible` return `[shownInMap, shownInScene]`
   (two booleans) and the setters take the same two. The earlier `[[type, state], ...]`
   reading was wrong: see "Measured 2026-09-29".
6. That `BIS_fnc_3DENNotification` is shown while the EEM dialog is open (it is a
   3DEN display element; the dialog is drawn over it).
7. That `fromJSON` accepts the `\uXXXX` escapes the bridge sends for non-ASCII.
8. The `ui.query` / `ui.result` (contract C1) and `frag` (C2) server side, and
   the `EEM_fnc_panelTap` call from `fn_dispatchMsg.sqf` (C3), which other
   workstreams own.
9. Ultra-wide screens: the window is laid out in fractions of the screen, so it
   stretches with the aspect ratio. `config_geometry.py` measures for 16:9.

### Bugs fixed on the native side (found by reading, listed so they are not re-found)

- `fn_openWebUi.sqf` inverted its type check and overwrote every view with
  `"git"`; it also fired into an unconnected transport and reported with
  `systemChat`, which Eden does not draw. It now refuses visibly when offline.
- `fn_menuRefresh.sqf` left through `exitWith` after the LED, so the status word
  was never set (header read OFFLINE for ever), and nothing called it on open.
- `menuOnLoad` / `menuStatus` were two racing copies of one initialisation, and
  `menuTab` clamped to a dialog that had one panel. There is one path now.
- `fn_menuCopyInfo.sqf` tested `isText` on a class path, so the version it put
  in a bug report was always the hardcoded default.
- `ui.opening` existed in no table; added with `ui.notConnected`, `ui.needLauncher`.
- Every `systemChat` in `fn_menu*.sqf` now goes through `EEM_fnc_menuSay`
  (3DEN notification + RPT + panel toast).
- `tools/config_geometry.py` no longer rewrites `config.cpp` when run.

### How to verify (next engine run)

Build with `python tools/pack_pbo.py --force-autotest`, open Eden, and read the
RPT for, in order: `panelInit: handlers attached`, `PageLoaded fired`,
`HELLO received N s after open` (healthy: well under 1 s), then `AT21 panel:` and
`DONE`. `panel FALLBACK: reason=...` with `pageLoadedAt=-1` means the page never
loaded (whitelist or control not rendering); with a value but no HELLO it means
`A3API` was not injected.

### Addon integration pass (resume token, identity, isolated AT15c)

Written from source and tests, NOT from an Arma run: none of it is engine-verified yet.

- **Resume token.** `session.created.resumeToken` / `session.state.you.resumeToken` are stored by
  `EEM_fnc_resumeStore` (bound to session + clientId, never logged, handed to the extension with
  `callExtension ["resume", [token]]`). Every join path adds it through `EEM_fnc_identityAttach`
  (`fn_netConnect`, `join.request` in `fn_dispatchMsg`, `fn_panelJoin`, `fn_panelHost`), together
  with the display name (`EEM_displayName`, else the profile name) and `EEM_myColor`. The
  extension rejoins by itself after a dropped socket and splices the token into the replayed join.
  Autotest: AT27 (scoping), AT26 (same-session `session.state` does not rebaseline).
- **AT15c is no longer a SKIP.** It now runs in the scheduled tail of `fn_autotest.sqf`, with the
  apply queue drained first, one entity, one undo, one redo, and empty identity maps for the
  duration. Its verdict (PASS or FAIL) is the first real measurement of the redo; read
  `[EEM-AT] AT15c isolated:` in the RPT, which lists every intermediate step. AT24 (duplicate
  create) and AT25 (undo -> redo -> undo of a transform) use the same harness.
- **New tests without engine dependency:** AT22 (`jsonParse` of truncated input is nil), AT23
  (`fragFeed` reassembly, mismatched `n`, index outside `n`).
- **Pending on the engine:** which `allowedHTMLLoadURIs` spelling the engine matches; whether the
  `copy` gesture flag survives the JSDialog bridge (`isTrusted` is read on the page).

### AT15c root cause (run 2026-09-29 18:27, measured)

`FAIL AT15c.redone ... redoOpKeepsUuid=true resolved=false queueLeft=0`. The log ruled out the
suspected queue/idempotency causes: undo applied (`applyDispatch pop seq=7 delete`, entity gone),
redo op kept the uuid, `apply rev=2 type=entity.create own=true skipMutation=false`, pop seq=8 with
`left=0`, and `edenOfUuid: not registered` BEFORE the create (so the guard did not skip). After
that, no `applyCreate ok`, no `register`, no SKIP/REFUSED/FAILED: the create silently produced nothing.

Cause: `EEM_kindsList` assumed `all3DENEntities` order `[groups, ..., objects]` (objects at index 6).
The same run measured the real shape: `shape all3DENEntities=[[1,["OBJECT"]],[1,["GROUP"]],...]`,
so objects are index 0. `snapshotLocal` records that index as `catIndex`; `makeCreateOp` and
`invertOp` turned it into `kind`; a soldier therefore carried `kind="Group"`, and
`create3DENEntity ["Group","B_Soldier_F",pos]` creates nothing. Every create built from a live
entity (redo, undo of a delete) was affected; creates built with an explicit kind (AT6a, AT24,
restore) were not, which is why only AT15b/AT15c showed it.

Fix: `EEM_kindsList = ["Object","Group","Trigger","Logic","Waypoint","Marker","Layer"]`
(`fn_preInit`, `fn_kindAt`), default catIndex `6` -> `0` in `fn_baselineSet` and `fn_makeDeleteOp`.
Traces added: `[EEM] applyCreate creating uuid kind class` (unconditional) and
`[EEM-AT] AT15c redo payload kind=... class=...`.
Not verified in engine. Latent: `fn_restoreSnapshot` treats index 0 as groups (`_ci == 0`), so its
two delete passes run in the opposite order to the comment (objects last); AT16 still passes.

## Measured 2026-09-29 (RPT `arma3_x64_2026-09-29_18-27-39.rpt`): the web panel in Eden

**Confirmed in an engine run.**

- `CT_WEBBROWSER` (type 106) renders and works inside a 3DEN dialog:
  `panel: HELLO received 0.31 s after open, bridge is up`; AT21 PASS (ping round trip 14 ms,
  reopen gives a fresh HELLO). `A3API` is bound for a page loaded from the addon PBO.
  Run summary: `DONE pass=40 fail=1 skip=2`, `failed=["AT15c.redone"]` (fixed since, see above).

**Whitelist entries are regexes.** Every `allowedHTMLLoadURIs` entry is compiled by the engine as a
regular expression, the glob `*` becoming `.*`. Each single-backslash spelling failed, dozens of times
per run:

```
Regex error on 'eem\ui\.*' err 'regex_error(error_escape)...'
```

A backslash is a regex escape, so a literal one must be written doubled. A config string does not
unescape, so the file must contain two backslash characters for the regex to receive an escaped
backslash. The bridge worked anyway (A3API was bound), so the old entries were noise, not the gate.
Now, in `config.cpp` (each backslash below is doubled in the file exactly as shown):

```
allowedHTMLLoadURIs[] += { "\\eem\\ui\\*", "eem\\ui\\*", "eem/ui/*" };
```

Forward slashes need no escape and are kept in case the engine compares the path in that form.
NOT measured: which of the three the engine actually matches. Since the bridge was up while none of
the old entries compiled, the whitelist may not be what gates `A3API` for addon pages; the next run
should show whether the `Regex error` lines are gone. `tools/panel_bridge.test.mjs` fails on any
lone backslash or non-compiling entry.

**Scene overlays: the first `menuScene` used the wrong shape.** `menuScene: hid 0 icon group(s) and
0 line group(s)` and the terrain location label ("Camp Rogain", white text, map pin) still drew on
top of the panel. The BIKI data (acemod/arma3-wiki, `dist` branch: `get3DENIconsVisible`,
`set3DENIconsVisible`, `set3DENLinesVisible`, since 1.56) gives:

```
get3DENIconsVisible params ["_shownInMap", "_shownInScene"];   // two Booleans
set3DENIconsVisible [showMap, showScene];                      // same for Lines
set3DENIconsVisible [false, false];                            // "Hide all icons"
```

The code looked for `[[type, state], ...]` pairs, found none, hid nothing, and logged the 0. Now
`fn_menuScene.sqf` hides the scene overlay with `[oldMap, false]` (icons and lines), restores the
array the getter returned on close (`onUnload`), and logs `before hide`, `set ... now`, `restored`.
UNVERIFIED: that the scene flag also covers the terrain location labels. The log line prints the
getter result and the state after the set; the next run settles it.

**Second lever, off by default, for the next run.** `EEM_hideActions` (missionNamespace) is a list of
`do3DENAction` ids that `menuScene` runs on open and runs again on close (a toggle is flipped back).
Nothing is toggled unless the list is set, because a toggle action flips an unknown state. Set it
from the debug console before opening the window:

```
missionNamespace setVariable ["EEM_hideActions", ["ToggleMapIDs"]];
```

Candidates, none verified for location labels: `ToggleMapIDs` (exists; toggles map object ids, so
probably not the label); the `action =` strings of the View menu items in Display3DEN's config
(`display3DEN >> Controls >> MenuStrip >> Items >> View`). The BIKI actions page could not be read from
this machine (HTTP 403), so no other action name is asserted. Fallback that needs no API: the panel is
90 % of the safe zone on a 0.92-alpha backdrop that covers the whole screen (`safeZoneXAbs`), so a
label the engine draws BEFORE the UI is hidden behind it; a label drawn AFTER the UI (as measured) is
not, and stays UNVERIFIED until the next run with the fix above.

**Layout facts.** The web path shows only the backdrop (idc 9) and the web control (idc 200); the
native header, LED, status word and Close belong to the fallback path (`fn_panelFallback`, after the
3 s watchdog). The page owns the chrome: brand, connection stamp, refresh, an X close button and Esc
(both send `CALL close`; an open confirmation dialog is cancelled first). The root font size follows
the control's pixel height (16 px per 1000 px, 15..32 px). `tools/config_geometry.py` evaluates the
`safeZone*` expressions for 16:9 and 21:9 at safe zones of 1.0 and 0.75 (a model: it assumes the safe
zone is the centred fraction of the screen; real values depend on the UI size setting).

## Read from the game configs, 2026-10-06

Source: the game's own PBOs, read-only, with `tools/arma_config_dump.py` (PBO reader plus a raP
`config.bin` to text converter, no dependency):

```
python tools/arma_config_dump.py "<Arma 3>/Addons/ui_f.pbo"  --out <dir>
python tools/arma_config_dump.py "<Arma 3>/Addons/3den.pbo"  --out <dir>
python tools/arma_config_dump.py "<Arma 3>/Addons/ui_f.pbo"  --entry scripts/GUI/RscDisplayMain.sqf --out <dir>
python tools/arma_config_dump.py "<Arma 3>/Addons/3den.pbo"  --list
```

Re-run it after a game update and diff the output to see what moved. These are config and script
FACTS; none of them is an engine-run result (see the end of this section).

**Main menu (`ui_f.pbo` config.bin).**

| Fact | Value |
|---|---|
| Display | `RscDisplayMain : RscStandardDisplay`, `idd = 0`, `scriptName "RscDisplayMain"` |
| Editor entry | `RscDisplayMain >> Controls >> GroupSingleplayer >> Controls >> Editor : Campaigns`, `idc = 142`, text `$STR_A3_RscDisplayMain_ButtonEditor`, `onbuttonclick = ""` (the action is native). The group is `GroupSingleplayer`, `idc = 1001` |
| BI itself presses it | `scripts\GUI\RscDisplayMain.sqf`: the Editor spotlight (group 3) does `ctrlactivate (_display displayctrl IDC_SP_EDITOR)`, so `(findDisplay 0) displayCtrl 142` + `ctrlActivate` is the route BI uses |
| Island screen | `RscDisplaySelectIsland : RscStandardDisplay`, no `idd` in the config. Controls: `IslandsBox : RscListBox` `idc = 101` (rows carry `lbData` = CfgWorlds class; the script reads `_ctrl lbdata _cursel`), title `idc = 24691`, `ButtonContinue : RscButtonMenuOK` `idc = 1`, `ButtonCancel` `idc = 2`, `ButtonPurchase` `idc = 107` |
| Selection reading | `scripts\GUI\RscDisplaySelectIsland.sqf` adds an `lbselchanged` handler on idc 101; the engine reads the current row when idc 1 is activated |
| Top row geometry | with `u = pixelW * pixelGrid * 2`: BI row `y = safezoneY + 2u`, `h = 2u` (Exit idc 106 at the right edge, TitleSession idc 1015 left of it); Profile/Session group idc 1005 below; `AllMissions` idc 104 at the bottom centre, `Footer` along the bottom |

**Main menu z-order.** `RscDisplayMain` draws `ControlsBackground` (MouseArea, BackgroundLeft/Right,
Picture), then `Controls` in config order (BackgroundSpotlight, Spotlight1-3, SpotlightPrev/Next,
BackgroundBar, Logo, Title*/TitleIcon*/Group*, TitleSession, GroupSession, Exit, Info*, Footer,
AllMissions, ProofsOfConcept), then what the `onLoad` script ctrlCreates (custom spotlight groups
`RscMainMenuSpotlight`, warning panels, RscVideo inside groups). A control created later with
`display ctrlCreate [...]` is appended after all of them and so draws on top; only a later ctrlCreate
(by BI or by a mod) can cover it, hence the re-create in `fn_mainButton`. The config offers no layer
concept for `RscDisplayMain`; a layer (`cutRsc`) would need a config patch, which we avoid.

**Display3DEN (`3den.pbo` config.bin).** `Display3DEN`, `idd = 313`. The menu strip is
`Controls >> MenuStrip` (`idc = 120`), its items carry `data = "<action>"` (the name for
`do3DENAction`) and sometimes an `action =` script:

| Item | `data` | `action` / note |
|---|---|---|
| `MissionNew` (File > New) | `"MissionNew"` | `opensNewWindow = 1`, shortcut Ctrl+N; opens `Display3DENNew` |
| `Exit` | `"Exit3DEN"` | |
| `Map` | `"ToggleMap"` | CheckBox, key 50 (the 2D map view) |
| `MapTextures` | `"ToggleMapTextures"` | CheckBox, Ctrl+T; map view only |
| `MapIDs` | `"MapIDs"` | `enable = 0` (disabled) |
| `ToggleLocations` | `"ToggleLocations"` | `action = "[] call bis_fnc_3DENDrawLocations;"` |
| `ToggleVegetation` | `"ToggleVegetation"` | CheckBox, Ctrl+V |
| `InterfaceToggle` | `"InterfaceToggle"` | `action = ... 'showInterface' call BIS_fnc_3DENInterface` |

The View menu list is `{"ViewRandom","ViewSelected","ViewPlayer","Map","MapTextures","VisionMode",
"ToggleFlashlight","ToggleLocations","ToggleVegetation","Search","Interface"}`.

**The location label (the "Camp Rogain" text).** `3den.pbo Functions\fn_3DENDrawLocations.sqf`:
a `draw3D` mission event handler draws, for every `nameVillage/nameCity/nameCityCapital` location within
2000 m of the Eden camera, `drawIcon3D` with `\a3\3DEN\Data\Displays\Display3DEN\PanelLeft\location_ca.paa`
(the pin) and `text _x` (white text), but only while
`uiNamespace getVariable "bis_fnc_3DENDrawLocations_show"` is true. Calling the function with no
argument flips the flag. That matches the measured symptom (white text with a pin, drawn after the UI),
so `fn_menuScene` now saves that flag, sets it to false while the panel is open and restores it on
close. `set3DENIconsVisible` / `set3DENLinesVisible` never touched it. No blind `do3DENAction` toggle is
needed, so `EEM_hideActions` stays an empty opt-in list.

**New scenario / change terrain.** `Display3DENNew : DisplaySimulated`, `idd = 316`: `IslandsBox`
`idc = 101` (`lbData` = world class; its `onLoad` pre-selects `worldName`), `ButtonContinue : ctrlButtonOK`
`idc = 1`, `ButtonCancel` `idc = 2`, `ButtonPurchase` idc 107, title idc 24691.
`UI\Displays\display3DENNew.sqf` only handles `lbselchanged` (name, author, picture, lng/lat); the
scenario creation on Continue is native ("this is now moved to the engine" in `display3DEN.sqf`). So the
scripted route is `do3DENAction "MissionNew"`, wait for display 316, `lbSetCurSel` the row whose `lbData`
is the wanted world, `ctrlActivate (display displayCtrl 1)`. `fn_edenLeave` does that and falls back to
`closeDisplay 2` plus the main-menu path when display 316 does not appear within 8 s.

**Code changes that rely on these facts:** `fn_intentEden` (idc 142 and idc 101/24691/1, text scan kept
as logged fallback), `fn_intentEdenPick` (lbData on idc 101, Continue idc 1), `fn_edenLeave` (MissionNew
route), `fn_menuScene` (location flag), `fn_mainButton` (positions from the BI row geometry).

**Still UNVERIFIED (needs an engine run).** That `ctrlActivate` on idc 142 from our script opens the
island screen; the island display's `idd` (absent from the config, detected by its controls instead);
that `do3DENAction "MissionNew"` opens display 316 without a prompt and Continue switches terrain
without leaving Eden; that the location flag is the only source of the label; the final pixel position
of the main-menu button on 16:9 and 21:9. RPT lines to look for: `intentEden: route: Editor found by idc 142`,
`route: island display found by idc 101/24691/1`, `pick: selected row N by lbData`, `pick: Continue activated`,
`edenLeave: scripted: display 316 is up`, `menuScene: location labels ... were`, `mainButton: EEM button on top`.

## First launch: the Welcome display (config facts, 2026-10-06, NOT yet an engine run)

Read with `tools/arma_config_dump.py` from `ui_f.pbo` (config.bin, `scripts\GUI\RscDisplayMain.sqf`,
`scripts\GUI\RscDisplayWelcome.sqf`) and `functions_f.pbo` (`GUI\fn_showWelcomeScreen.sqf`).

| Fact | Value |
|---|---|
| Display | `RscDisplayWelcome`, `idd = 999999`, onLoad/onUnload through `BIS_fnc_initDisplay` (script `RscDisplayWelcome.sqf`) |
| Continue | `class ButtonContinue : RscButtonMenuOK`, base `RscButtonMenuOK` has `idc = 1`, `default = 1`, shortcuts Enter (28) / Space (57) / NumEnter (156). Text `$STR_A3_RscDisplayWelcome_ButtonContinue`. No `action` in config: the native OK action closes the display |
| Other controls | Title idc 1000, group idc 2300 (text 1100, spoiler 1101, text 2 1102), Picture 998, backgrounds 1080/1081 |
| Who opens it | `RscDisplayMain.sqf` onLoad: `[_display] call bis_fnc_showWelcomeScreen`; the function does `_display createDisplay "RscDisplayWelcome"`, so it is a CHILD of display 0 (display 0 still exists, `findDisplay 0` is not null, but clicks on it are blocked while the child is up) |
| When | not in autotest, `uiNamespace bis_fnc_showWelcomeScreen_shown` false, and on Windows full game `profileNamespace BIS_welcomeScreenShown <= 0` (a NEW profile). Opening it sets `BIS_welcomeScreenShown` in profileNamespace (saved), so it appears once per profile |
| Related | no EULA / data-collection display exists in `ui_f.pbo` configs; only `RscDisplayIntro` (idd -1 intro video) and `RscDisplayWelcome`. The Welcome screen is the only first-run gate found |

Consequence for EEM: with a new profile the main menu loads, Welcome opens over it and `-editor`
is not honoured. Fix in `fn_mainButton` (intent pending and autoEden only): `ctrlActivate (display 999999 displayCtrl 1)`,
fallback `closeDisplay 1` on the 3rd try, decision in `EEM_fnc_welcomePlan` (AT43), then `fn_intentEden`.
`fn_intentEden` does not spend steps while display 999999 is up.

OPEN QUESTION: the RPT of the 16:55 run showed `preStart: mainButton spawned` and NEVER `main: hook ready`, i.e. the
spawned script did not execute even its first line within 20 s. It is not the `findDisplay 0` wait (that code is after
the first log line). Either the scheduler was not running scripts spawned from preStart in that state, or they were
dropped. Not provable without a run. RPT lines for the next fresh-profile run: `[EEM] preStart: mainButton spawned`,
`[EEM] main: hook ready (profile=...`, `[EEM] main: intent read, pending=true`, `[EEM] mainButton: waiting display0=... welcome=true`
(every 5 s), `[EEM] welcome: RscDisplayWelcome is up`, `[EEM] welcome: closing it for the launch intent, try 1`,
`[EEM] welcome: display is gone`, `[EEM] welcome: closed, starting intentEden`, then the `intentEden: step ...` lines.
If `main: hook ready` is still missing, the thread never starts: the fallback is `preInit` respawn / `init3DEN`.

## Mission environment and waypoints, 0.4.4 and 0.4.5 (read from the game configs, NOT an engine run)

Nothing below was run in Arma 3; it is what the code reads and what the release notes list as unverified.

- **Environment attributes.** `missionAttrList` walks `Cfg3DEN >> Mission` (every section except `Preferences`). The Environment names (`IntelDate`, `IntelTime`, `IntelWeatherStart`, `IntelFogStart`, ...) were read from `3den.pbo` with `tools/arma_config_dump.py`. Writing them back with `set3DENMissionAttribute` is UNVERIFIED, and §9 above already measured that a custom mission attribute does not persist in an unsaved session.
- **Waypoint type.** `applyWpType` writes `itemClass` with `set3DENAttribute`. Whether Eden keeps the waypoint handle across a type change is UNVERIFIED.
- **Waypoint route position.** `fn_wpRouteIndex` counts the waypoints of the same group that precede the new one in `all3DENEntities select 4`; if Eden lists them in creation order the result is "last", which the server reads as "append". UNVERIFIED. The server keeps a dense `wpIndex` rank per group and `sync.full` / snapshots return it, so a resync rebuilds the route in order. A live peer still appends, because Eden has no insert-at-index call.

## Waypoint route order and crew, 0.4.6 (read from the game configs, NOT an engine run)

- **Waypoint index.** `fn_wpRouteIndex` / `fn_wpOrder` / `fn_wpOrderOps` read the second element of the `[group, index]` pair and compare it relatively, so a first index of 0 or 1 does not matter. The raw shape of the first waypoint is logged once (`[EEM] wpRouteIndex: raw waypoint shape ...`). If the pair is not that shape, the old Group-link enumeration is used and logged.
- **Rebuilding a route.** `fn_wpEnsureRank` deletes the waypoints that must come after the new one and creates them again with the binary `group create3DENEntity ["Waypoint", class, pos]` form (`fn_createWaypoint`), then re-applies `x.` / `a.` attributes and re-adds every link other than Group (both directions, from `connKeys`). The order is read back; a mismatch logs `READ-BACK MISMATCH` and switches the rebuild off for the session (`EEM_wpRebuild`). UNVERIFIED: the engine behaviour of every step.
- **Crew.** `Cfg3DEN >> Connections` (read from `3den.pbo` with `tools/arma_config_dump.py`) has Group, Sync, RandomStart, TriggerOwner and WaypointActivation: no crew connection. `Cfg3DEN >> Object >> AttributeCategories` has no crew or seat attribute either; the entity menu only has `ChangeSeat` (a `do3DENAction`). The seat is therefore read with `objectParent` and `fullCrew` (`fn_crewRead`) and written with `moveInDriver`, `moveInCommander`, `moveInGunner`, `moveInTurret`, `moveInCargo`, `moveOut` (`fn_crewApply`). UNMEASURED whether these act on an editor unit; the first `fullCrew` entry is logged raw (`[EEM] crewRead: raw fullCrew entry=...`). If they do not, `do3DENAction "ChangeSeat"` is the lead (it needs a selection).
