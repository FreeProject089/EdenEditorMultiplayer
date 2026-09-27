# Conflicts, Locks & Undo — EEM

## 1. Entity-level soft locks (Phase 8, step 1 — implemented in M1 as display)

- `lock.request { entityId }` → server records `{ entityId, clientId, since }`,
  broadcasts `lock.state`. Locks are **advisory**: they tint the entity marker
  / show "LOCKED BY Alice" in the Eden status (`fn_locks.sqf`); they do not
  block scripted applies (blocking would deadlock on disconnect).
- Auto-expiry: 30 s without `presence.update` carrying `editing`, or on
  `session.leave`/socket close.
- Selection (`OnSelectionChange` → `presence.update.selection`) implicitly
  refreshes the lock hint; explicit `editing` field marks active drag.

## 2. Conflict detection (Phase 8, step 2 — server-assisted, M1 carries fields)

Every op carries `baseRevision` (originator's `lastApplied` at capture).
Server tracks `entityHeadRev: entityId → last revision touching it`.

- If `op.baseRevision >= entityHeadRev[entityId]` → clean apply.
- Else → **concurrent edit**: server still orders the op (availability over
  rejection — Eden must never lose a user's edit) but marks broadcast
  `conflict: { withRevision }`. Receiving clients:
  - `entity.transform` vs `entity.transform` → last-writer-wins by revision
    (deterministic), loser kept in history for undo.
  - `delete` vs `modify` → delete wins (entity ends absent), modify op is
    retained in log; resurrected on undo of the delete. Never silently
    resurrect.
  - `attribute` vs `transform` → different keys: merge (both apply).
  - `attribute` vs `attribute` same key → last-writer-wins per key.
  - `mission.attribute` → last-writer-wins per key always.
- Clients surface `conflict` flags in the session feed (`systemChat` + log).

This satisfies "do not silently overwrite": every overwrite is a stamped,
attributed revision, reversible via history.

## 3. Collaborative undo (Phase 10 — operation-aware, NOT forwarded Ctrl+Z)

Native `do3DENAction "Undo"` is local-only and would revert whatever the local
history top is — possibly someone else's just-applied remote op. Forbidden as
a sync mechanism.

Implemented (`addon/functions/fn_undoMyLast.sqf`, ENGINE-VERIFIED):
1. `OnUndo`/`OnRedo` fires locally → re-diff (same path as capture) to discover
   what the engine actually reverted → published as the user's own op (correct
   attribution even when native undo hits a remote op).
2. "Undo my last" pops the last own non-bookkeeping op and submits its
   mathematical inverse, computed from stashed pre-edit dumps (`_pre` attached
   by capture makers, held in `EEM_myPreimages`, never sent):
   - `create → delete`; `delete → create` (full dump: kind via category index);
   - `transform → transform` (prior pos/rot); `attribute → attribute` (prior
     value, name/description/init only); `connection.add ↔ remove`.
   - `entity.type` / `mission.attribute` / unknown: honestly refused
     ("cannot invert", op kept).
3. Inverse ships as an `undo.inverse { undoes, inverse }` wrapper; every client
   (including the author, via the uniform ordered path) applies the inner effect.
4. Redo resubmits the original effect as a fresh op (new id, current base).
5. Conflicting undos keep working: the inverse carries a fresh baseRevision, so
   the server flags real concurrency instead of silently winning.
4. Redo = undo of the inverse (same machinery).
5. Remote ops applied inside `collect3DENHistory ["EEM remote …"]` form one
   local undo step, so a local Ctrl+Z immediately after a remote apply reverts
   exactly that op — which the `OnUndo` path then publishes as the user's own
   inverse op. Consistent.

## 4. What is NOT attempted

- Operational transformation of 3D drags (overkill for commit-granularity sync).
- Hard write locks (would freeze collaborators on network partition).
- Cross-branch merge in M1 (see `docs/SYNC.md` for the branch model target).
