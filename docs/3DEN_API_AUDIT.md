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
are used. The only native code in scope is a **transport-only** extension
(WebSocket/HTTP client exposed via `callExtension`) because SQF has no native
socket API. That extension never touches game memory.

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
- **Waypoints:** ordered children of a group; index matters. EEM payload
  carries `waypointIndex`. Out-of-order application must re-sort — currently
  implemented as delete+recreate of affected waypoint range (UNVERIFIED tuning).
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

The extension is transport-only: it never reads/writes game memory, never
hooks the engine. If a future Arma build adds native sockets, the SQF adapter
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
