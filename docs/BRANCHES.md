# Branches, diff, revert, merge (Phase 12)

Goal: a Git-like mission history for missions:

```text
revision history · snapshots · diff · restore · revert · branches · merge
```

`revision history`, `snapshots` and `restore` already existed. This document
covers the four that did not: **diff**, **revert**, **branches** and **merge**.
Logic lives in `server/src/gitops.ts` (pure, no sockets); wiring in
`server/src/server.ts`; tests in `tests/gitops.test.ts`.

## The one hard constraint

The project's rule is that the op log is **append-only** and the server is the
only revision authority — clients never rewrite history. So a branch is
**not** a rewritten timeline. It is a label on a subset of the one linear log:

- Every op carries `branch` (absent = `'main'`, so v1 clients are unaffected).
- `revision` stays **globally monotonic** across all branches: history order,
  snapshots, `since` catch-up and the 200-op storm cap all keep working exactly
  as before.
- A merge **replays** the branch's changes onto `main` as *fresh* revisions. The
  branch's own ops stay in the log, untouched. Nothing is ever deleted.

A branch's folded state is therefore `main`'s ops up to the fork point, then
its own ops (`branchState()`).

## `revision` vs `seq` — why both exist

Global `revision` is **interleaved** across branches, so it cannot be a
per-branch watermark. A client that leaves `main` at revision 2 for a branch
based on revision 1 would see revision 3 arrive with a hole at 2 that never
fills — it would sit in the gap buffer forever.

So every op also carries `seq`: a **dense per-branch** counter (1, 2, 3 …, no
holes), stamped by `submitOp`, the single authority choke point. Clients
gap-buffer on `(branch, seq)` and ignore global `revision` for ordering.
`revision` remains the history/snapshot coordinate.

## Message reference

All additive; the wire stays `v: 1`.

| Client → | Server → |
|---|---|
| `diff.get { from, to }` | `diff.state { from, to, diff }` |
| `session.revert { to, clientId? }` | `revert.done { to, applied, branch }` + `op.broadcast` ×N |
| `branch.create { name, label?, from? }` | `branch.state { branch, state, base, revision, seq, created }` |
| `branch.list {}` | `branch.list { branches[], current }` |
| `branch.switch { name }` | `branch.state { branch, state, base, revision, seq, switched }` |
| `branch.delete { name }` | `branch.list` (broadcast) |
| `branch.merge { name, strategy? }` | `branch.merged { branch, applied, conflicts[], conflictedEntities[] }` + `op.broadcast` ×N |
| | `branch.mergeFailed { branch, conflicts[], conflictedEntities[] }` |

New error codes: `bad-branch-name`, `branch-exists`, `unknown-branch`,
`already-merged`, `cannot-delete-main`, `op-bad-branch`, `bad-revision`,
`resync-required`, `not-joined`.

`branch.state` carries the branch's **whole folded state** rather than a tail:
the switcher is leaving whatever it was on, so a replay from `since` would be
wrong.

## diff

`diff.get { from, to }` folds both revisions and returns a structured diff:
per-entity `created` / `deleted` / `modified` with the exact `fields` that
differ, plus connection and mission-attribute changes, and a `counts` summary
for the UI.

Deleted entities count as absent, so a delete/undelete pair cancels out instead
of reporting a phantom modification.

## revert

`session.revert { to }` is a **state-diff revert**: it computes the op sequence
that turns the current head into the state at `to`, and submits it as ordinary
ops. This is what "revert to revision N" means in Git, and unlike op inversion
it cannot fail when the pre-image of an op has been compacted away.

Requires the `restore` permission (host/admin bypass it, editors obey the
flag). Ops are attributed to `clientId` when supplied so they land in the
client's own undo history.

**The requester is not excluded from the fan-out** (unlike `op.submit`): the
server synthesised these ops, so the client never applied them locally and
needs them to converge.

## branches

```text
main ──┬── night-operation
       ├── experimental
       └── backup
```

- `branch.create` forks from `main`'s head, or from an explicit `from` revision.
- `branch.switch` moves one client. Delivery is **branch-scoped**: `op.submit`
  and `op.broadcast` only reach peers currently on the same branch, so a branch
  is genuinely isolated until it is merged. Revisions still advance globally,
  which is why clients gap-buffer on `seq` (above).
- `branch.delete` is refused for `main` and for a branch that has children;
  only the branch's author or a host/admin may delete it. Clients sitting on a deleted branch fall back to
  `main`.
- Branching requires the `edit` permission.
- **Mission files (0.4.8).** Each branch also has its own table of mission-folder files: `branch.create`
  forks the parent's table (and remembers it as the merge base), `branch.switch` answers with that
  branch's `mfile.manifest` and the extension rewrites the folder (unsynced local versions are copied to
  `.eem-backup` first), `branch.delete` drops the table and moves its members' folders back to main's
  files, and `branch.merge` merges the files three-way after the ops (`fileConflicts` in
  `branch.merged`, nothing merged when the op merge failed). See `docs/CONFLICTS.md` section 4.

## merge

A real **three-way** merge at the state level, using the fork point as the base:

- changed on one side only → that side wins;
- changed identically on both → no conflict;
- changed differently on both → **conflict**.

Per-entity, per-connection and per-mission-attribute, independently.

| `strategy` | Behaviour |
|---|---|
| `ours` (default) | keep `main`'s value, and still **report** the conflict |
| `theirs` | take the branch's value, and report |
| `fail` | pick nothing, stamp nothing, return `branch.mergeFailed` |

`fail` leaves `main` byte-identical — the test asserts the head revision did
not move. Even on success the resolved conflicts are returned, so a client can
show the user what was overwritten rather than silently dropping it.

Merging **into main** is host/admin only, and a merged branch is marked
`merged`; merging again returns `already-merged`.

### Merge into any branch (K5 `into`)

`branch.merge { from, into?, strategy }`: `into` defaults to `main` and may be
**any** branch (a feature branch, a sibling, the parent). The three-way base is
the common ancestor of the two lines (`mergeBase`), not main. Into a branch
other than main the rule is: the **author of the target branch** (with `edit`)
or a host/admin. `from == into` is `bad-merge`. The answer names both sides:
`branch.merged { from, into, strategy, applied, conflicts[], conflictedEntities[],
report[], summary, revision }`, or `branch.mergeFailed` (same report) for
`fail` with conflicts.

## HTTP routes (launcher console, web panel)

Same handlers as the websocket, no second implementation: the route builds the
same v:1 frame and runs it as a session member (`runAs` in `server.ts`), so every
role and permission check is the websocket's. Answers are `200
{ ok: true, data }` or `200 { ok: false, error, message, data? }`; `403
{ error: "admin-denied" }` when no credential is valid (an unknown session with
no credential answers 403 too, so ids cannot be probed).

| Route | Body | Runs as | Success `data` |
|---|---|---|---|
| `POST /admin/api/branch` `action: create` | `name, from?` | `branch.create` | `branch, parent, base, revision, state` |
| `... action: switch` | `name, clientId?` | `branch.switch` | `branch, revision, seq, state` (also pushed to that client's socket) |
| `... action: delete` | `name` | `branch.delete` | `branch, by, byName` |
| `... action: merge` | `from, into?, strategy` | `branch.merge` | `from, into, strategy, applied, conflicts, conflictedEntities, report, summary` |
| `POST /admin/api/snapshot` | `label?` | `snapshot.create` | `revision, digest` (+ `data`) |
| `POST /admin/api/snapshot/diff` | `id` or `revision`/`rev` | `snapshot.diff` | `diff, counts, lines[], identical` |
| `POST /admin/api/snapshot/restore` | `id` or `revision`/`rev` | `snapshot.restore` | `applied, verified, branch, head` |

A `merge` refused for conflicts (`strategy: fail`) is
`{ ok: false, error: "merge-conflict", message: summary, data: { report, conflicts, ... } }`.
Errors are the websocket codes: `role-denied`, `op-denied`, `unknown-branch`,
`branch-exists`, `bad-branch-name`, `branch-has-children`, `cannot-delete-main`,
`already-merged`, `bad-merge`, `no-snapshot`; plus `bad-strategy`,
`unknown-action`, `bad-revision`, `unknown-session`, `no-actor`.

**Who is acting.** Two credentials, checked in this order:

1. a **member's own** `clientId` + `resumeToken` (body, or the `x-eem-token`
   header): the call acts as that member and gets exactly that member's rights
   (a viewer cannot branch or save; an editor lacks `restore` by default);
2. the **admin token** (`x-eem-admin`): acts as the session **host** (the
   named `clientId` for a `switch`). It therefore sits on the host's branch: a
   restore by the admin restores the host's line. A session with no host record
   answers `no-actor`.

Like the other `/admin/api` mutations, a server started without an admin token
is open to any caller.

## The `remove` flag on `entity.attribute`

Reverting an attribute to "absent" is not expressible by setting a value — the
fold only ever sets keys, so a phantom attribute would survive and the state
could never converge back on the target. So `entity.attribute` accepts
`{ key, remove: true }`, which the fold turns into a key deletion. The SQF side
(`fn_setAttrSafe.sqf`) clears the Eden field for `name` / `description` /
`init`, which is the closest Eden exposes to a delete.

This is what makes the revert test exact: the test asserts the reverted state's
**digest equals the digest of the state at the target revision**, computed by
folding only the client's ops up to that revision.

## Verified

`tests/gitops.test.ts` (13/13 suite green) over a real server and real sockets:

- `diff.get` reports the right created/modified entities and the exact fields.
- `session.revert` returns the state to the target revision exactly (digest
  equality against an independent fold).
- Branch isolation in both directions: a branch op never reaches `main`
  clients, and the isolated client's `lastApplied` does **not** advance.
- `branch.switch` hands over the whole branch state.
- A clean merge replays onto `main` and both sides converge.
- A conflicting merge reports the contested entity; `fail` leaves `main`
  untouched (head revision unmoved); the default keeps `main`'s value.
- Branch name validation, `branch-exists`, `cannot-delete-main`,
  `unknown-branch`, viewer denied create/merge.

## Eden client plumbing (SQF)

The server/protocol side is done and tested. The addon side is wired as far as
a script can be without running it:

| Piece | Where | What it does |
|---|---|---|
| op tagging | `fn_sendOp.sqf` | stamps `branch` on every submitted op (the server still re-attributes authoritatively) |
| `branch.state` | `fn_dispatchMsg.sqf` | rebuilds the mission through the **existing** `fn_restoreSnapshot` path, then sets `EEM_branch` / `EEM_lastSeq` |
| `branch.list` | `fn_dispatchMsg.sqf` | caches rows for the menu, logs the current branch |
| `branch.merged` | `fn_dispatchMsg.sqf` | reports the op count **and** how many conflicts were resolved to main |
| `branch.mergeFailed` | `fn_dispatchMsg.sqf` | says the merge was refused and main is untouched |
| `diff.state` | `fn_dispatchMsg.sqf` | caches the diff and logs its counts |
| `revert.done` | `fn_dispatchMsg.sqf` | reports the target revision and op count |
| menu | `fn_menuBranches` / `fn_menuBranchCreate` / `fn_menuBranchSwitch` / `fn_menuBranchMerge` + 4 entries in `config.cpp` | list, fork, switch (labelled REBUILDS mission), merge with a strategy |
| wire helper | `fn_sendCtrl.sqf` | hand-built control envelope (the addon only has an op encoder, not a generic one) |

A branch switch deliberately reuses `fn_restoreSnapshot`: it is the same
"wipe and rebuild from a folded state" operation, already exercised by AT16, so
it does not add a second untested rebuild path. `init3DEN.sqf` resets
`EEM_branch`/`EEM_lastSeq` on every Eden open, so a stale local branch can never
leak into the log.

**UNVERIFIED — requires Arma 3:** the SQF itself. Both PBO variants pack and
every function is declared in `CfgFunctions` (94 files, 94 declarations, no
orphans), but the switch-rebuild path, the `remove` attribute path in
`fn_setAttrSafe.sqf`, and the four menu actions have not been executed in Eden.
`docs/3DEN_API_AUDIT.md` §9–10 already records that script-level 3DEN behaviour
needs a real Eden run, and the same applies here.


## Each member has their own branch (several branches, one session, at the same time)

This is how branches already behave, written down as one rule: **a session does not have a
current branch, each member does.** `branch.switch` moves only the member who asks (or the member
an admin names, see below), never the room.

| Question | Answer |
|---|---|
| Where is "my branch" stored? | `session.clients[id].branch` on the server. Absent means `main`, so a v1 client that never says anything is on `main`. |
| Who receives an op? | Members whose branch is the op's branch (`broadcastBranch`). The author included, nobody else. |
| What does a member on another branch see? | Nothing of it: no `op.broadcast`, no `live.state`, and its `lastApplied` does not move. |
| Presence | Still lists **everyone**. Each row of `presence.state.clients` carries `branch` (additive, taken from the client record, never from the frame the client sent). A switch fans presence out at once. |
| Live ghosts (K7) | `live.state` goes only to members on the sender's branch and carries `branch`. When a member leaves a branch mid-drag, the people left behind get a `phase:'end'` for it. |
| Locks | Advisory state for people on the same branch: a lock held by a member of **another** branch neither warns (`lock.warning`) nor, with `strictLocks`, rejects. `lock.state` still lists every lock. |
| Switching | The switcher gets `branch.state { switched: true }` with the whole folded state of that branch and rebuilds through the existing restore path (`fn_restoreSnapshot`). |
| Merge | Three-way, as above. The replay lands on the **target** branch as fresh ops, and `op.broadcast` goes to the target's members only; the source's members do not get them. `branch.merged` and `branch.list` go to the whole session. |
| Deleting a branch | Whoever was on it falls back to `main` and receives `main`'s state. |

### Acting for one member over HTTP

The admin routes (`/admin/api/branch`, `/admin/api/snapshot/restore`, `/admin/api/snapshot/diff`) act as the
session host. They now accept `clientId` for **every** action: when it names a member of the session the call runs
as that member, with that member's rights (a created branch is theirs, a restore rebuilds their branch, a switch
moves only them). An unknown `clientId` falls back to the host, as before. The launcher forwards it; the command
line (`eem.bat`, the Console view) uses it to act "for the person at this PC".

### What the panel shows

Versions: a line "On other copies" names who works elsewhere and where; the copies table and the "showing" bar list
who is on each copy; "Work on this copy" switches only you (after a confirmation); "Bring changes back" merges.
Now: a person on another copy carries an "on <copy>" tag. In Eden, a person on another copy is drawn with their
copy in brackets and does not point at objects (their selection and editing badge name objects of a copy this scene
does not hold).

### Tests

`tests/branch_members.test.ts` (four members, one session): ops stay inside a branch in both directions, presence
names the branch of every member, live ghosts and locks stay inside a branch, a ghost ends when its owner leaves,
a merge delivers to the target branch's members only (into `main` and into another branch), a client that never
switches is on `main`, and the admin routes can act for one member.

**UNVERIFIED in the engine:** `fn_presenceBuild.sqf` (the bracketed label, hiding other-branch selections) and the
rebuild on switch. Neither has run in Eden.
