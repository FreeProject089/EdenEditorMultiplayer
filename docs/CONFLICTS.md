# Conflicts, locks and undo

How EEM handles two people editing the same thing, and how undo works when several people edit one
mission. Wire details are in [PROTOCOL.md](PROTOCOL.md).

## Locks

Locks are advisory. They show who is working on what; they do not block a scripted apply, because a
hard lock would freeze collaborators when a holder disconnects.

- The server takes a soft lock on a member's first accepted edit of a free entity on `main`, refreshes it on every edit, and releases it after 15 s idle, on `lock.release` or on disconnect.
- `lock.request { entityId }` takes or pins a lock (`lock` permission, at most 64 per member). A lock held by someone else answers `lock.denied { entityId, holder }`.
- A lock expires 30 s after its holder was last heard from (`lock.request` or `presence.update`).
- Editing an entity someone else holds is applied, and the author gets `lock.warning` (drawn by `fn_lockWarn`).
- With the session setting `strictLocks` (host only) the server refuses such edits with `op.rejected { code: "entity-locked" }`.
- Locks are per branch: a lock held on another branch neither warns nor rejects.

## Concurrent edits

Every op carries `baseRevision`, the author's `lastApplied` at capture time. The server clamps it to
`head - 1` and keeps the last revision that touched each key, per branch:

- entity ops are keyed by `entityId`;
- connection ops by the connection triple;
- mission attribute ops by `section.key`.

If `baseRevision` is at or after that revision, the op is clean. Otherwise the edit is concurrent. The
server still orders and applies it, because Eden must never lose an edit, and marks it:

- `op.ack` carries `conflict: <withRevision>`;
- the author of the op that lost gets `op.overridden` (at most once per entity per 1.5 s).

Resolution, by revision order:

| Case | Result |
|---|---|
| transform vs transform | last writer wins; the other stays in history |
| delete vs modify | delete wins; the modify stays in the log and comes back if the delete is undone |
| attribute vs transform | both apply (different keys) |
| attribute vs attribute, same key | last writer wins |
| `mission.attribute` | last writer wins per `section.key` |

Ops the server synthesises (merge, revert, restore, mission replace) are never tagged as conflicts.
Every overwrite is a stamped, attributed revision that can be undone.

## Collaborative undo

Eden's own undo (`do3DENAction "Undo"`) reverts the top of the local history, which may be someone
else's remote op. EEM never forwards it.

- **Undo my last change** (`fn_undoMyLast`) takes the caller's most recent batch (every op of one user action) and submits one `undo.inverse { undoes, inverse }` per op, newest first, under a new batch id. Everyone, the author included, applies the inner effect.
- Inverses are built by `fn_invertOp` from preimages stashed at capture time (`EEM_myPreimages`, never sent):

| Op | Inverse |
|---|---|
| `entity.create` | `entity.delete` |
| `entity.delete` | `entity.create` with the full dump, extension and generic attributes, group and route index |
| `entity.transform` | the previous position and rotation |
| `entity.attribute` | the previous value (`name`, `description`, `init`, `x.*`, `a.*`) |
| `entity.type` | the previous class |
| `mission.attribute` | the previous value |
| `connection.add` / `connection.remove` | the opposite |

  An op without a preimage (an attribute that had no previous value) cannot be inverted; it is
  skipped and a chat line says so.
- **Redo** (`fn_redoMyLast`) resubmits the undone batch as fresh ops. The redo stack keeps 100 entries.
- An inverse carries a fresh `baseRevision`, so a real concurrent edit is still flagged.
- A local Ctrl+Z right after a remote apply reverts that one op (each remote op is one `collect3DENHistory` step); capture publishes the result as the user's own op.
- `undo.inverse` needs the `undo` and `edit` permissions and may only invert the caller's own ops.

## Mission files

Mission-folder files (scripts, `description.ext`, `stringtable.xml`, images, sounds; never
`mission.sqm`) are not ops. Locks and op undo do not apply to them; they follow git semantics.
Implementation: `server/src/mfiles.ts`.

- Each version is a blob named by its SHA-256. Each path keeps its last 20 versions.
- Each upload carries `baseSha`, the version the uploader last synced.

| Situation on the server | Result |
|---|---|
| current equals `baseSha` | fast-forward |
| text or code file, current differs | three-way line merge. Clean: one version with both edits, sent to everyone. Overlap: git markers `<<<<<<< A` / `=======` / `>>>>>>> B`, flagged conflicted |
| binary file (image, sound, `.sqfc`), current differs | the current version stays; the upload is stored as `<name>.conflict-<author>-<rev>.<ext>` |
| delete vs modify | the modified version is kept, flagged |

Resolving: save the file without markers, or use EEM menu > Mission files > Conflict: keep the first
version (`ours`), keep the second version (`theirs`), or keep both (`both`).

Nothing is dropped. Both sides stay in the server history, and the extension copies any local version
that differs from the last sync into `.eem-backup\<time>\` in the mission folder before replacing it.
A conflicted code file is broken SQF until resolved: the panel shows an error and the RPT logs
`[EEM] mission file conflict: <path>`.

Each branch has its own file table. Switching branch rewrites the folder (local unsynced versions are
backed up first). A merge merges files with the same three-way merge from the fork point and lists
`fileConflicts`.

## Not done

- Operational transformation of drags: sync is at commit granularity.
- Hard locks by default.
