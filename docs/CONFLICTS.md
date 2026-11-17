# Conflicts, Locks & Undo — EEM

## 1. Entity-level soft locks (Phase 8, step 1 — implemented in M1 as display)

- `lock.request { entityId }` → server records `{ entityId, clientId, since }`,
  broadcasts `lock.state`. Locks are **advisory**: they tint the entity marker
  / show "LOCKED BY Alice" in the Eden status (`fn_locks.sqf`); they do not
  block scripted applies (blocking would deadlock on disconnect).
- Auto-expiry (implemented, `server.ts` sweeper every 5 s): a lock is released
  30 s after its holder was last heard from (a `lock.request` refresh or any
  `presence.update`), or on `session.leave`/socket close. A request for a lock
  held by someone else gets `lock.denied { entityId, holder }`; `lock.request`
  needs the `lock` permission; max 64 locks per client.
- Selection (`OnSelectionChange` → `presence.update.selection`) implicitly
  refreshes the lock hint; explicit `editing` field marks active drag.

## 2. Conflict detection (Phase 8, step 2 — server-assisted, M1 carries fields)

Every op carries `baseRevision` (originator's `lastApplied` at capture). The
server clamps it to at most `head - 1` (a client cannot claim to have seen a
revision that does not exist, which would switch detection off).
Server tracks `entityHeadRev: key → last revision touching it`, where the key is
**per branch** (an edit on branch B is not flagged against main's history of
the same entity), and connection / mission ops are keyed by the connection
triple / `section.key` they touch (they all share one `entityId`, which used to
make every such op conflict with every other). Ops the server itself
synthesises (merge / revert replays) are never tagged `conflict`.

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

## 4. Mission files: git semantics (0.4.8)

The files of the saved mission folder (scripts, `description.ext`, `stringtable.xml`, images, sounds;
never `mission.sqm`) are not ops, so locks and op-level undo do not apply to them. They follow git
instead. Wire details: `docs/PROTOCOL.md`, "Mission files"; implementation: `server/src/mfiles.ts`.

**Content-addressed history.** Each version is a blob named by its SHA-256 on the server; each path keeps
its last 20 versions. Every upload carries `baseSha`, the version the uploader last synced (the
extension keeps it per file in its index).

| Situation on the server | Result |
|---|---|
| current == `baseSha` | fast-forward: the upload becomes the new version |
| current != `baseSha`, text or code file | three-way line merge (diff3 in plain TypeScript; base = the blob of `baseSha`). Clean: a new version holding both edits, sent to everybody, the author included. Overlap: a version with git markers `<<<<<<< <author A>` / `=======` / `>>>>>>> <author B>`, flagged `conflicted` with both authors |
| current != `baseSha`, binary (image, sound, `.sqfc`) | the current version stays; the upload is stored next to it as `<name>.conflict-<author>-<rev>.<ext>`, both flagged |
| delete vs modify (either order) | the modified version is kept, flagged |

**Resolving.** Either save the file without the markers (the next upload clears the flag), or use
EEM menu > Mission files > Conflict: keep the first version (`ours`: what the session had first),
keep the second version (`theirs`: what arrived second), keep both (`both`: text = the two edits one
after the other, no markers; binary = both files kept). The dock line says `CONFLICT` and names the
first conflicted file and its two authors.

**Never silent.** Neither side is dropped: both stay in the path's history on the server, and on disk
the extension copies a local version that differs from the last sync into `.eem-backup\<time>\` before
it replaces it (a remote delete moves the file there). A conflicted **code** file is broken SQF until it
is resolved: the extension sends a `conflict` note with `code file`, the dock shows an error toast
(`mfile.note.conflictCode`) and the RPT has `[EEM] mission file conflict: <path>`.

**Branches.** Each branch has its own file table (forked with the branch). Switching branch makes the
folder take that branch's files (local unsynced versions backed up first). `branch.merge` merges the
files with the same three-way merge, base = the fork point of the source, and lists `fileConflicts` in
`branch.merged`. A snapshot records the files of main; restore and revert bring them back when the
history still holds them (`filesSkipped` otherwise).

## 5. What is NOT attempted

- Operational transformation of 3D drags (overkill for commit-granularity sync).
- Hard write locks by default (would freeze collaborators on network partition). Locks are advisory: automatic soft locks, a warning when you edit what someone else holds, and `op.overridden` to the author who lost a conflict. The host may turn on the session setting `strictLocks` to make the server refuse such edits (`op.rejected`).
- Cross-branch merge in M1 (see `docs/SYNC.md` for the branch model target).
