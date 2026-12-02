# Branches, diff, revert and merge

The mission history works like Git: revisions, snapshots, diff, restore, revert, branches and merge.
In the Eden panel a branch is called a "copy". Logic: `server/src/gitops.ts` (pure, no sockets).
Wiring: `server/src/server.ts`. Tests: `tests/gitops.test.ts`, `tests/branch_members.test.ts`.

## Model

The op log is append-only and the server is the only revision authority. A branch is a label on a
subset of the one linear log, not a rewritten timeline.

- Every op carries `branch` (absent means `main`).
- `revision` is global and monotonic across all branches: history order, snapshots, `since` catch-up and the 200-op resync cap work as on a single line.
- Every op also carries `seq`, a dense per-branch counter, and `prev`, the revision of the previous op on the same branch (the fork point for a branch's first op). The addon applies an op once `prev` is at or below its `lastApplied` and parks it while `prev` is ahead.
- A merge replays the source's changes onto the target as fresh revisions. The source's ops stay in the log. Nothing is deleted.
- A branch's folded state is its parent's ops up to the fork point, then its own ops (`branchState()`).
- Ops the server generates for a requester (merge, revert, restore) carry `synth: true`. They bear the requester's `clientId`, and the requester applies them like remote ops.

## Each member has their own branch

A session has no current branch; each member does. `branch.switch` moves only the member who asks, or
the member an admin names.

| Question | Answer |
|---|---|
| Where is a member's branch stored? | `session.clients[id].branch` on the server. Absent means `main`. |
| Who receives an op? | Members on the op's branch, the author included. |
| What does a member on another branch see? | No `op.broadcast`, no `live.state`; its `lastApplied` does not move. |
| Presence | Lists everyone. Each row carries `branch` from the server record. A switch fans presence out at once. |
| Live ghosts | `live.state` goes to the sender's branch only. A member who leaves mid-drag sends an `end` to the branch it left. |
| Locks | A lock held on another branch neither warns nor rejects. `lock.state` lists every lock. |
| Switching | The switcher gets `branch.state { switched: true }` with the whole folded state and rebuilds through `fn_restoreSnapshot`. |
| Merge | The replay lands on the target branch, delivered to its members only. `branch.merged` and `branch.list` go to the whole session. |
| Deleting a branch | Its members fall back to `main` and receive its state. |

In Eden, a member on another copy is drawn with the copy name in brackets and their selection is not
shown (`fn_presenceBuild`).

## Messages

| Client | Server |
|---|---|
| `diff.get { from, to }` | `diff.state { from, to, diff }` |
| `session.revert { to, clientId? }` | `revert.done { to, applied, branch }` and `op.broadcast` |
| `branch.create { name, label?, from? }` | `branch.state { branch, state, base, revision, seq, created }` |
| `branch.list {}` | `branch.list { branches[], current }` |
| `branch.switch { name }` | `branch.state { branch, state, base, revision, seq, switched }` |
| `branch.delete { name }` | `branch.deleted`, `branch.list` to the session |
| `branch.merge { from, into?, strategy? }` | `branch.merged { from, into, strategy, applied, conflicts[], conflictedEntities[], report[], summary, revision, fileConflicts? }` and `op.broadcast` |
| | `branch.mergeFailed { ... }` for `strategy: "fail"` with conflicts |

- `branch.state` carries the whole folded state of the branch, not a tail: the switcher leaves whatever it was on.
- A `branch.state` with `created: true` and no `switched` does not move its author.
- Older clients may send `branch.merge { name }`; `name` means `from`.

Errors: `bad-branch-name`, `branch-exists`, `unknown-branch`, `already-merged`, `cannot-delete-main`,
`branch-has-children`, `bad-merge`, `op-bad-branch`, `bad-revision`, `resync-required`, `not-joined`,
`role-denied`, `op-denied`, `too-many-branches`.

## diff

`diff.get { from, to }` folds both revisions and returns, per entity, `created`, `deleted` or
`modified` with the exact `fields` that differ, plus connection and mission-attribute changes and a
`counts` summary. Deleted entities count as absent, so a delete then undelete cancels out.

## revert

`session.revert { to }` computes the ops that turn the current head into the state at `to` and submits
them as ordinary ops. It does not depend on op preimages, so it works after history was compacted.

- Needs the `restore` permission (host and admin always have it).
- The ops are attributed to `clientId` when given, so they land in that member's undo history.
- The requester receives the ops too: it never applied them locally.

## Branches

```text
main --+-- night-operation
       +-- experimental
       +-- backup
```

- `branch.create` forks from the head of `from` (any branch) or of `main`. Needs `edit`.
- Branch names match `^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$`; `main` is reserved. At most 32 branches.
- `branch.delete` is refused for `main` and for a branch with children. Only the branch's author or a host/admin may delete it.
- Each branch has its own mission-file table: `branch.create` forks the parent's table (the merge base), `branch.switch` answers with that branch's `mfile.manifest` and the extension rewrites the folder (unsynced local versions go to `.eem-backup` first), `branch.delete` drops the table. See [CONFLICTS.md](CONFLICTS.md).

## merge

A three-way merge at the state level, with the common ancestor of the two lines (`mergeBase`) as base,
per entity, per connection and per mission attribute:

- changed on one side only: that side wins;
- changed identically on both: no conflict;
- changed differently on both: conflict.

| `strategy` | Behaviour |
|---|---|
| `ours` (default) | keep the target's value and report the conflict |
| `theirs` | take the source's value and report the conflict |
| `fail` | change nothing and answer `branch.mergeFailed` |

- `into` defaults to `main` and may be any branch. `from == into` is `bad-merge`.
- Merging into `main` is host/admin only. Into another branch: the target's author (with `edit`) or a host/admin.
- A branch merged into `main` is marked `merged`; merging it again answers `already-merged`.
- Resolved conflicts are always returned, so the client shows what was overwritten.
- Files are merged with the same three-way rule after the ops (`fileConflicts`); nothing is merged when the op merge failed.

## The `remove` flag on `entity.attribute`

The fold only sets keys, so reverting an attribute to "absent" needs `entity.attribute { key, remove:
true }`, which the fold turns into a key deletion. `fn_setAttrSafe` clears the Eden field for `name`,
`description` and `init`. This makes a revert exact: its digest equals the digest of the state at the
target revision.

## HTTP routes

The web console and the EEM app use HTTP routes that build the same v1 frame and run it as a session
member (`runAs` in `server.ts`), so every role and permission check is the WebSocket one. Answers are
`200 { ok: true, data }` or `200 { ok: false, error, message, data? }`; `403 { error: "admin-denied" }`
when no credential is valid, also for an unknown session.

| Route | Body | Runs as | Success `data` |
|---|---|---|---|
| `POST /admin/api/branch` `action: create` | `name, from?` | `branch.create` | `branch, parent, base, revision, state` |
| `... action: switch` | `name, clientId?` | `branch.switch` | `branch, revision, seq, state` (also pushed to that client) |
| `... action: delete` | `name` | `branch.delete` | `branch, by, byName` |
| `... action: merge` | `from, into?, strategy` | `branch.merge` | `from, into, strategy, applied, conflicts, conflictedEntities, report, summary` |
| `POST /admin/api/snapshot` | `label?` | `snapshot.create` | `revision, digest` |
| `POST /admin/api/snapshot/diff` | `id` or `revision` | `snapshot.diff` | `diff, counts, lines[], identical` |
| `POST /admin/api/snapshot/restore` | `id` or `revision` | `snapshot.restore` | `applied, verified, branch, head` |

A merge refused for conflicts answers `{ ok: false, error: "merge-conflict", message: summary, data:
{ report, conflicts, ... } }`. Other errors: the WebSocket codes, plus `bad-strategy`,
`unknown-action`, `bad-revision`, `unknown-session`, `no-actor`.

Who is acting, checked in this order:

1. a member's own `clientId` and `resumeToken` (body, or `x-eem-token`): the call has that member's rights;
2. the admin token (`x-eem-admin`): the call acts as the session host, or as the member named by `clientId` when it is one. A session with no host record answers `no-actor`.

## Eden side

| Piece | Where |
|---|---|
| tag every submitted op with `branch` | `fn_sendOp` |
| rebuild on `branch.state`, set `EEM_branch` / `EEM_lastSeq` | `fn_dispatchMsg`, `fn_restoreSnapshot` |
| `branch.list`, `branch.merged`, `branch.mergeFailed`, `diff.state`, `revert.done` | `fn_dispatchMsg` |
| "Work on my own copy", "Merge my copy back" | `fn_dockMine`, `fn_dockMerge` |
| menu entries | `fn_menuBranches`, `fn_menuBranchSwitch`, `fn_menuBranchMerge`, `addon/config.cpp` |
| control frames | `fn_sendCtrl` |

`init3DEN.sqf` resets `EEM_branch` and `EEM_lastSeq` on every Eden open.
