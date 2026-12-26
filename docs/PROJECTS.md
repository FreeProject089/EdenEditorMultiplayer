# Projects: history, branches, merge, replicas and handoff

The simple version, what members see of all this: [Saving and versions](user/versions.md) and [Branches and merges](user/branches.md).

!!! abstract "In short"
    A project is a mission's repository on disk: op log, commits, branches, files, members. It outlives servers and
    sessions. Members keep hash-checked replicas, so another member's PC can take over as server (handoff) without
    losing history. Protocol stays `v: 1`.

Specification for 0.7. The Rust server (`server-rs/`) implements it; the conformance tests are
`tests/projects_*.test.ts` (wire level, skipped until a server advertises the `projects` feature) and
`tests/projects_reference.test.ts` (pure vectors, runs today). Protocol stays `v: 1`; everything here
is additive. Where this file and [the protocol](dev/protocol.md) disagree on a `projects` server, this file
wins. The 0.7 "Projects, increment 1" experiment of the Node server (`EEM_PROJECTS=1`,
`features: ["project"]`) is superseded and is not implemented by the Rust server.

## 1. Words

| Word | Meaning |
|---|---|
| project | The mission's repository: identity, op log, commits, branches, mission files, members. Lives on disk, outlives every server process and every session. |
| session | A live room on one server where members of one project edit together. One project has exactly one session id for its whole life; a server holds at most one session per project. |
| op | One edit (`op.submit`), as today. Revisions are per project, global across branches. |
| commit | A named, authored, immutable point of a branch: the full folded state, the mission-file table, its parents. Content-addressed. Today's named "version" (snapshot) becomes a commit. |
| checkpoint | A state the server keeps by itself (automatic, before a restore, a replace or a merge, a test start). Not a commit: never a parent, pruned in a ring. Today's `auto` / `pre-*` / `test-*` snapshots become checkpoints. |
| branch | A ref: a head commit plus the ops written on the branch since that commit (the working state). |
| replica | A member's byte-exact copy of the project folder, verified by hash chains. |
| claimant | The member whose PC runs the server of the current epoch after a handoff. |

Why commits store full states and not op ranges: a merge, a checkout and a diff need the state of an
arbitrary commit after the log was compacted, on a server that may have adopted a replica. A tree is
content-addressed, so an unchanged state costs nothing and identical checkpoints collapse into one
object. Op ranges stay in the log for history and replay; the tree is authoritative.

## 2. Identity and lifetime

- `projectId` = `prj_` + 16 lowercase hex, random, minted once (by the server on `session.create`, or
  by the extension before it starts an embedded server, passed as `EEM_PROJECT_ID`).
- `sessionId` and the join code are stored in the project and kept across servers, so moving a
  project to another server is an ordinary reconnect for the addon. `session.create` with a session id
  that a project on disk already uses is refused (`session-exists`): a project is never replaced by a
  new one of the same id.
- `epoch` starts at 1 and increases by one on every adopt (planned or unplanned handoff).
- A project is deleted only by `session.close` from the host, by the server's `retentionDays` setting
  when no file of it changed for that many days and nobody has it open (both move the files to
  `<data>/trash/<projectId>-<ms>/`, kept 7 days), or by hand. Every member keeps its replica.
- A legacy session found on disk (`session-<sid>.jsonl`, `.meta.json`, `snapshots-<sid>.json`,
  `mfiles-<sid>/`) is migrated on first load: a project is minted, the log copied line for line into
  `log.jsonl`, each named snapshot becomes a commit on `main` (parents in revision order, kind
  `import`), each server-made snapshot a checkpoint; the originals are renamed `*.migrated`.

## 3. On disk

### Server

```text
<data>/projects/<projectId>/
  project.json        project meta (atomic write)
  session.json        session meta: settings, password hash, members, roles, token hashes (atomic)
  log.jsonl           op lines, append-only, hash-chained
  commits.jsonl       commit lines, append-only, hash-chained
  refs.json           branches (atomic)
  checkpoints.json    the checkpoint ring (atomic)
  objects/<aa>/<rest> content-addressed objects: trees, file tables, file blobs (sha256 hex, split 2/62)
  mfiles/index.json   live mission-file tables per branch (as today's mfiles index)
<data>/trash/
```

`project.json`: `{ v: 1, projectId, sessionId, code, createdAt, name, world, mission, epoch, claimant,
claimRank, owner, successors, moved, genesis, commitsGenesis, quotas }`. `successors` (0.7.0) is the
clientIds of the server's last roster in rank order, saved whenever it changes; a file without it loads as
an empty list.

`refs.json`: `{ v: 1, branches: [{ name, head, base, revision, parent, owner, personal, createdAt,
by, merged }] }`. `head` is a commit id, `base` the commit the branch was created from, `revision` the
log revision of the last op on the branch.

### Member

```text
%LOCALAPPDATA%\EEM\projects\<projectId>\     same files as the server folder, written only by the extension
  member.json        DPAPI-protected: clientId, resume token, last server URLs, epoch, last roster
  offline\log-<ms>.jsonl   local log lines set aside after a divergence (never deleted by EEM)
```

`%LOCALAPPDATA%\EEM` is a valid `--data` root: the loopback server (section 13) opens a replica as it
is. `session.json` in a replica has no `creatorHash`; members keep `{clientId, name, role, color,
tokenHash, tokenEpoch, joinSeq}`. A member's `seatKey` (what `seat.proof` is made with) stays on the server: no copy has it.

The Eden mission folder (`missions\<name>.<world>\`) is never inside the project folder and the project
folder is never a mission folder (section 15).

## 4. Hash chains and object ids

Canonical JSON (`cjson`): object keys sorted by UTF-16 code unit, no whitespace, strings and numbers
written exactly as ECMAScript `JSON.stringify` writes them, `undefined` members dropped. Every hash is
SHA-256 over UTF-8, written as 64 lowercase hex.

| Value | Definition |
|---|---|
| `genesis` | `sha256("eem-project-v2|" + projectId)` |
| `chain(0)` | `genesis` |
| `chain(r)` | `sha256(chain(prev) + "|" + line_r)`, `line_r` = the exact bytes of the op line in `log.jsonl` without the newline, ops of every branch in revision order |
| `commitsGenesis` | `sha256("eem-commits-v2|" + projectId)` |
| `cchain(n)` | `sha256(cchain(n-1) + "|" + commitLine_n)`, over `commits.jsonl` lines in file order |
| tree id | `sha256(cjson(tree))` |
| file table id | `sha256(cjson(table))` |
| commit id | `sha256(cjson(commit without "id"))` |
| file blob id | `sha256(bytes)` |

The server computes an op line once (`JSON.stringify` of the stored op) and feeds the same string to
the chain and to the file. A commit line is `cjson(commit with "id")`. On load a line whose bytes are
not the canonical form, or out of order, makes the server rewrite the file canonically (original kept
as `.bad-<ms>`) and rebuild the chain; a commit whose id does not hash is dropped with its descendants
(logged); a ref that points at a dropped commit falls back to the newest surviving ancestor.

Vectors: `tests/fixtures/projects_vectors.json` (genesis, chain over two lines, a tree, a file table,
a commit id, merge-base cases).

### Tree

```json
{ "v": 1, "world": "Altis",
  "entities": { "<id>": { "kind": "Object", "class": "B_Soldier_F", "position": [1,2,0], "rotation": [0,0,90],
                          "attrs": { "name": "a1" }, "group": "<id>", "mod": "", "objectType": "...",
                          "logicType": "...", "waypointType": "...", "wpIndex": 0, "scale": 1 } },
  "connections": [["Group", "<from>", "<to>"]],
  "mission": { "Intel.timeOfChanges": 1800 } }
```

Live entities only (tombstones dropped), optional members absent when unset, `rev` never stored,
connections sorted by `type|from|to`. This is today's folded state (`snapshots.ts`) without
bookkeeping.

### File table

`{ "v": 1, "files": { "<lowercased path>": { "path": "<path as stored>", "sha256": "<hex>", "size": n } } }`,
live files of the branch only, never `mission.sqm`, never `eem_reference/` (derived).

### Commit

| Field | Type | Meaning |
|---|---|---|
| `v` | 1 | |
| `project` | string | `projectId` |
| `parents` | string[] | 0 (first commit), 1, or 2 (merge: `[into head, from head]`) |
| `tree` | hex | tree id |
| `files` | hex | file table id |
| `world` | string | terrain class (CfgWorlds) of the tree |
| `mission` | string | mission name at commit time (`missionFile.name`) |
| `branch` | string | branch it was made on (informative after a merge) |
| `revision` | int | log revision the tree equals (`0` for `offline` / `import` commits) |
| `chain` | hex or `""` | `chain(revision)` on the server that made it (`""` when `revision` is 0) |
| `author`, `authorName` | string | clientId and display name; for `offline` commits forced by the receiving server to the pusher |
| `message` | string | 0-200 characters, control characters removed |
| `kind` | string | `manual`, `merge`, `replace`, `restore`, `revert`, `import`, `offline`, `recovered` |
| `time` | int | ms since epoch, server clock (pusher's clock for `offline`) |

A commit ties the DAG to the log: `chain` at `revision` proves which ops produced the tree.

## 5. Commits and checkpoints

### Commit

`commit.create` folds the requester's branch at the head, builds the tree and the file table, and:

- tree and file table equal to the branch head commit's, and the branch has no op since it: no new
  commit, answer `commit.created { unchanged: true, commit: <head> }`;
- otherwise appends the commit (parent = branch head, or none for the very first), moves the head,
  answers `commit.created`, fans `commit.new` out to every member.

Needs the `save` permission (host and admin always; otherwise `error { code: "op-denied", detail:
"save" }`). At most one `commit.create` per member per 2 s, checked first, unchanged answers included
(`rate-limited`, knob `commitMinGapMs`). At most 5000 commits per project (`commit-quota`; checkpoints
do not count).

A commit is never deleted or changed. `snapshot.restore`, `session.revert`, `mission.replace` and a
merge each end with a commit (`restore`, `revert`, `replace`, `merge`) whose parent is the branch head,
so history only grows. A restore to commit C makes a new commit whose tree is C's tree; it never moves
a ref backwards.

### Checkpoint

`{ id, branch, revision, tree, files, label, at, by }`, `label` one of `auto`, `pre-restore`,
`pre-replace`, `pre-merge`, `test-autosave`, `test-start`. The server takes one:

- `auto`: every 100 ops on a branch (knob `checkpointEveryOps`; taken after the op whose branch op
  count is a multiple of N, counted from the branch's creation) or every 5 min for a branch whose head
  moved, only when the tree
  differs from the newest checkpoint and from the head commit of that branch, the branch has a live
  entity, and at least 120 s passed since the previous `auto` of that branch (knob
  `checkpointGapMs`);
- before a restore (`pre-restore`), a replace (`pre-replace`), a merge (`pre-merge`, on the target),
  a test proposal (`test-autosave`) and a test start (`test-start`), whatever the gap, unless the tree
  and file table equal the newest checkpoint of that branch (then that one is reused, label and all).
  The test checkpoints are taken on the branch of the member who proposes or starts the test.

`test.proposal` and `test.started` carry `checkpoint`, the id of the checkpoint taken (or reused) for
them. The field is absent outside a project. `snapshot.restore { id: <checkpoint> }` brings back the
state before the test.

At most 20 checkpoints per branch, oldest dropped. Objects that no commit and no checkpoint reference
are deleted at the next sweep.

Legacy frames: `snapshot.create { label }` creates a commit (kind `manual`, message = label); a
label `auto`, `auto-save` or empty from a client is a commit too (`manual`, message `Version`), never a
checkpoint (a client cannot fill the ring). `snapshot.restore { id }` and `snapshot.diff { id }`
accept a commit id or a checkpoint id.

`snapshot.list` keeps its legacy `snapshots` rows and adds, for the caller's branch:

| Field | Content |
|---|---|
| `branch` | the caller's branch |
| `commits` | commits reachable from the branch head, newest first, at most 50, rows as in `commit.list.state` |
| `commitsMore` | `true` when older reachable commits exist (`commit.list { before }` pages them) |
| `checkpoints` | the branch's checkpoints, oldest first, rows as in `checkpoint.list.state` |

## 6. Branches

- `main` exists from the start, protected: it cannot be deleted, its head moves only by commit, merge
  or the restore/replace/revert commits above, never by a push.
- `branch.create { name, from?, at?, personal? }`: from the head of `from` (default `main`) or from
  commit `at`. The working state of `from` is committed first when it has ops since its head (kind
  `manual`, message `before branch <name>`), so `base` is always a commit.
- A personal branch (`personal: true`) belongs to its creator: ops on it are accepted from the owner,
  the host and admins (`op.rejected { code: "branch-readonly" }` for others, who may still switch to it
  and look). At most 4 personal branches per member; at most 64 branches per project
  (`too-many-branches`).
- A member works on its own branch while others continue: each member has its own current branch
  (as today, `session.clients[id].branch`), ops fan out to the branch's members only.
- `branch.delete` keeps every commit (the ref goes; its commits stay reachable from merges or are
  listed by `commit.list { all: true }`).

## 7. Merge

`branch.merge { from, into, strategy?, resolve?, dryRun?, force? }`.

1. Both branches with ops since their head are committed first (kind `manual`, message
   `before merge`). A `pre-merge` checkpoint of `into` is taken.
2. Base selection on the commit DAG (section 7.1).
3. Three-way merge of trees (7.2) and of file tables (as today's `mergeTables`, with the base
   commit's table instead of the fork table).
4. `from` head is an ancestor of `into` head: nothing to do, `branch.merged { upToDate: true }`.
   `into` head is an ancestor of `from` head (fast-forward) or the merge is clean or resolved: the
   server appends the ops that turn the working state of `into` into the result (synth, attributed to
   the requester), then a merge commit with parents `[into head, from head]`. A fast-forward also
   makes a merge commit (`kind: "merge"`, two parents), so the next base is exact either way.
5. `dryRun: true`: steps 2-3 only, nothing written, `branch.merged { dryRun: true, ... }`.

Merging across terrains (`world` of the two heads differs) is refused with `merge-world-mismatch`
unless `force: true` (positions are terrain coordinates). Two heads with no common ancestor are
refused with `unrelated-histories` unless `force: true` (base = empty tree).

Rights: into `main` host/admin; into a branch: its owner, host or admin; `from` must be readable.

### 7.1 Base selection

Let `A` = head of `into`, `B` = head of `from`. `C` = commits that are ancestors of both (a commit is
its own ancestor). The candidates are the maximal elements of `C`: commits of `C` that are not an
ancestor of another commit of `C`.

- one candidate: it is the base;
- none: unrelated histories (above);
- several (criss-cross): the virtual base is the three-way merge of the candidates, folded in order
  (higher `generation` first, then id ascending) with strategy `ours`; `generation` = 1 + the highest
  generation of the parents (0 for a root).

`branch.merged.base = { kind: "commit" | "virtual" | "none", commit?, candidates: [ids] }`.

Why this base is right: let `X` be the base and `k` a key (entity field, connection, mission key). If
`k` differs between `X` and `A`, some commit on a path `X → A` changed it. That commit is not an
ancestor of `B`: if it were, it would be in `C` and descend from `X`, so `X` would not be maximal. So
the change happened on `A`'s side only, and symmetrically for `B`. A key that differs from `X` on one
side only therefore takes that side's value, and only a key that both sides changed after `X` can
conflict.

The 0.6 rule (`gitops.mergeBase`) took the fork point of the branches. After a first merge of `B`
into `A`, that fork point is an ancestor of the merge, not maximal: every key `B` changed before the
first merge reads as "changed on both sides" in the second merge (the values on `A` came from `B`) and
conflicts whenever `B` changed it again. That is how a second merge reported dozens of conflicts on
entities nobody touched twice. With merge parents recorded, the base of the second merge is the
first merge's `B`, and those keys are unchanged on `A`.

### 7.2 Three-way merge of trees

The unit is a key, not an entity:

| Key | Values compared |
|---|---|
| `e:<id>` | existence (live or absent) |
| `e:<id>:class` | `kind`, `class`, `objectType`, `logicType`, `waypointType` together |
| `e:<id>:position`, `e:<id>:rotation`, `e:<id>:scale` | each vector / number |
| `e:<id>:group`, `e:<id>:wpIndex`, `e:<id>:mod` | each |
| `e:<id>:a:<attr>` | each attribute (`name`, `init`, `x.*`, `a.*`, ...) |
| `c:<type>|<from>|<to>` | present or absent |
| `m:<section.key>` | each mission attribute |

For each key: changed on one side only, that side wins; changed the same way on both, that value;
changed differently on both, a conflict. An entity deleted on one side and changed (any field) on the
other is one conflict on `e:<id>` (`delete-modify`). A connection whose end is absent from the result
is dropped and reported.

Resolution order for a conflict: `resolve.byKey["<key>"]`, then `resolve.byId["<entity id>"]` (mission
keys: `mission:<section.key>`), then `resolve.byKind["<entity kind>"]` (`mission` for mission keys),
then `strategy`. Sides are `ours` (into) and `theirs` (from). `strategy` defaults to `fail`: any
unresolved conflict answers `branch.mergeFailed` and writes nothing.

Conflict row: `{ key, kind: "entity" | "connection" | "mission", id, field, ekind, base, ours, theirs,
resolution: "ours" | "theirs" | "unresolved", text }`.

## 8. Offline work and push

A member can always work without its server: the extension opens its replica with the loopback server
(section 13) and the addon joins it like any server. Rules for coming back:

1. On join the member sends `project.hello` (after `session.join`) with `points`: its own
   `(revision, chain(revision))` at its head, head-1, head-2, head-4, ... down to 0 (at most 64,
   descending). The server answers `project.welcome` with the agreed point: the first point whose chain
   equals its own chain at that revision, `behind` (server head minus agreed revision), `ahead` (member
   head minus agreed revision), and `missing`: the ids among the member's `heads` and their ancestors
   (as the member lists them in `have`, at most 2000) that the server lacks.
2. Log lines the member holds beyond `r` are moved by the extension to `offline/log-<ms>.jsonl` and the
   replica pulls the server's log from `r`. Ops never travel between servers.
3. Work done offline travels as commits only. Before step 2 the extension makes sure every offline
   branch with ops since its head is committed on the loopback server (kind `manual`).
4. The member uploads the objects the server lacks (`object.put`) then `project.push { branch,
   commits }`, parents first. The server checks every commit id, that every parent and object exists
   (in the store or earlier in the same push), the tree and file-table schemas and quotas, and that the
   tree's `world` matches the commit's. It then stores them with `kind` forced to `offline`, `author`
   and `authorName` forced to the pusher (a pushed commit whose recorded author differs keeps it as
   `origAuthor`). The stored commit is re-hashed, its parents rewritten through the same mapping, and
   `project.pushed.ids` maps every pushed id to the stored one (equal when nothing changed).
   Pushing a commit that is already stored (after mapping) is a no-op for that commit.
5. Ref update: when `branch` is a branch the pusher may write and its head is an ancestor of the last
   pushed commit, the head moves (fast-forward) and members on it receive the ops that turn their
   working state into the new head (synth). Otherwise a new personal branch
   `offline-<memberName>-<branch>` (suffixed `-2`, `-3`... when taken) points at it. A push never
   moves `main`, never moves a ref backwards, never deletes anything. Merging is then an ordinary
   `branch.merge`.

## 9. Replica

Members that announce the `projects` cap may pull. The server never accepts log or commit lines from a
member: a replica can only hurt its own holder.

| Stream | Pull | Page |
|---|---|---|
| ops | `replica.pull { stream: "ops", since, chain, until? }` | `replica.page { stream, from, to, count, prevChain, chain, data, more, head }` |
| commits | `replica.pull { stream: "commits", since, chain }` (`since` = line count) | same, `from`/`to` are line counts |
| objects | `object.get { sha256, i }` | `object.data { sha256, size, i, n, data }` |
| refs, meta | `replica.meta.get { part: "project" \| "session" \| "refs" \| "checkpoints" \| "mfiles", i }` | `replica.meta { part, sha256, size, i, n, data }` |

`data` is base64 of raw `line\n` bytes, at most 128 KiB raw per page (one larger line is a page
alone); objects and meta parts in 256 KiB chunks. `replica.reset { stream, reason: "chain-mismatch" |
"unknown-rev", head }` when `since` / `chain` do not match the server. `replica.wait { retryMs }` past 8
pulls per second or a full socket. `replica.tick { head, chain, commits, cchain, refsSha }` at most
once per second to members with the cap, after the head or a ref moved.

Verified, by the member:

- every page: `prevChain` equals its own head, the chain recomputed over the page's lines equals
  `chain`; otherwise nothing is written and the copy is marked `diverged`;
- every commit line: its id hashes; every object: its sha256;
- on open (loopback, adopt): the whole `log.jsonl` and `commits.jsonl` chains, refs pointing at known
  commits, every object a commit or checkpoint references present with its sha256; a copy that fails
  is never served (the server exits with code 3).

Limits: 200 000 ops or 24 MB of log, 1 GiB of objects per project; past them the replica is
`partial` and its holder is not an eligible successor.

## 10. Host leaving

`project.roster` (server to members with the cap, at most 1 per second, `rosterSeq` moves on any
change): `{ projectId, epoch, claimant, owner, embedded, successors: [{ clientId, name, role, rank,
addrs, port, publicUrl? }], head, chain }`. Eligible: connected, not detached, role admin or editor,
`project.ready { canHost: true }`, at least one non-loopback IPv4 or a `publicUrl`, replica at most 50
revisions behind the head (from its last `replica.pull`). Rank: admins first, then first-join order,
then clientId. Clients never compute it; they keep the last one they received.

### Planned

1. `project.handoff { to? }` (host only). The server picks `to` or rank 0, freezes writes, broadcasts
   `project.moving { epoch: e+1, claimant, base: { revision, chain, commits, cchain }, deadlineMs }`.
2. The claimant pulls exactly up to `base`, starts its server on the copy with the adopt order
   (`EEM_ADOPT_EPOCH`, `EEM_ADOPT_CLAIMANT`, `EEM_ADOPT_AGREED="<revision>:<chain>"`,
   `EEM_ADOPT_RANK=0`), and on `/v1/health` ok sends `project.took { epoch, port, addrs }` to the old
   server.
3. The old server broadcasts `project.moved { epoch, claimant, addrs, port, publicUrl?, code }` and
   stays frozen (`moved`: writes `error moved`, joins `stale-epoch`).
4. No `project.took` within `deadlineMs` (30 s, knob `moveDeadlineMs`): `project.moveFailed`, writes
   resume.

### Unplanned

A member decides the host is gone after 6 s without a socket and two failed `/v1/health` probes. Then:

- the successor of rank `k` waits `k × 12 s`, probes the original address and every successor of lower
  rank; if none answers it adopts its own replica at its own head with epoch `e+1` and
  `EEM_ADOPT_RANK=k`, and announces itself to the others (they reconnect using the roster's
  addresses, lowest rank first);
- members who are not successors probe the roster's addresses in rank order every 5 s for 2 min, then
  fall back to their own loopback server (section 13).

Split-brain is not prevented (no quorum is possible between two players); it is made harmless:

- A server knows its claim `(epoch, claimant, claimRank)` (epoch 1: the creator, rank 0).
  `session.join` and `project.hello` carry the joiner's best known claim. Higher epoch is better; at
  equal epoch the lower rank is better.
- A joiner whose claim is better than the server's gets `error { code: "project-superseded", epoch,
  claimant, claimRank }` (the better claim) and the server freezes as `moved`: writes `error moved` /
  `op.rejected moved`, joins `stale-epoch`. A joiner whose claim is equal or worse is accepted;
  `session.state.project` tells it the server's claim.
- A server that handed off (planned) or was superseded answers every join `error { code:
  "stale-epoch", epoch, claimant, claimRank, moved: { addrs, port, publicUrl? } }` (`moved` when known).
- Work written on the losing server reaches the winner through section 8: a member whose
  `project.hello` names a claim other than the server's pushes into `recovered-<claimant>-<branch>`
  (kind `recovered`), never into the branch itself.

The way back: `POST /admin/api/project/reclaim { sessionId }` (admin token) unfreezes a server that moved
or was superseded. It claims epoch `e+1` past the claim that froze it, the session's host as claimant at rank 0,
saves it, and logs `project-reclaimed`. Members still holding the old claim are accepted again; whatever was
written on the other server meanwhile comes back through section 8. On a server that is still running it
lifts the server's own claim one epoch: that settles a split the claim check cannot (below), since every
server whose list names this host follows the higher claim.

Who may claim: only a member that was a successor in the last roster the others received; a client
never follows a claimant absent from its last roster. The server checks it too: a claim supersedes it
only from a member it knows (resume token), naming an admin or editor that one of its own rosters listed,
or that its predecessor's last roster listed (`successors` in `project.json`, which the copy it was adopted
from carries), at its epoch or the next. A server that took over therefore starts with its predecessor's
list, not with none. A member pulls the `project` meta part again after each roster that changes the
successors, so the copy it may adopt holds the newest list. A copy older than the last roster can refuse a
rightful claimant (one the newer roster added): the two servers then stay split until the host reclaims one
of them, as above. Resume tokens live in `session.json` as hashes,
so every member rejoins the new server with its token; the first join of a new epoch rotates the
token (`you.resumeToken`). A client keeps the token it held at the previous epoch until it has joined
the server it settles on: a losing server's rotation is unknown to the winner.

On the internet without a reachable address for any successor, there is no automatic handoff: every
member continues on loopback, and pushes when somebody hosts the project again.

## 11. Mission and terrain change inside a project

- `mission.replace` (host or admin, as today) on the requester's branch takes a `pre-replace`
  checkpoint, appends the deletes and the requester's creates, then a `replace` commit whose `world`
  and `mission` are the new ones. The previous mission stays one parent away.
- The project's terrain is the `world` of `main`'s head. A terrain change on another branch is
  allowed (unlike 0.6); members on that branch whose stated world differs are detached, as today.
- `session.state.project.terrain = { world, mod, workshopId, description }`, `world` being the
  terrain of `main`'s head: `mod`, `workshopId` and `description` come from the host's `terrain` field
  (top level of the frame that creates the session, or of a `mission.replace` on `main`), else from
  the `requiredMods` entry the host lists first with `classes: 0`. The same object is sent as
  `session.state.terrain` and in the `session.list` and `GET /v1/sessions` rows. A member without the
  terrain is refused or detached with the mod named (`world-mismatch` carries `terrain`).
- A terrain is identified by its CfgWorlds class name, compared case-insensitively. `.wrp` file names
  are not identities (a class may use a world file of another name).

## 12. Mission folder files

Files follow the branch, as today, and are versioned with commits: a commit's `files` is the branch's
file table at that moment; the blobs are objects of the project. Checkout and restore of a commit bring
its files back (the extension backs up unsynced local versions first, as today). A merge merges files
three-way against the base commit's table. `mission.sqm` and `eem_reference/` never enter a commit.

## 13. Loopback and single player

Single player is the same protocol with one member. The extension starts the bundled server with:

- `--bind 127.0.0.1 --data %LOCALAPPDATA%\EEM --port <free>`, `EEM_EMBEDDED=1`, `EEM_LOOPBACK=1`;
- a loopback server listens on `127.0.0.1` only, answers `/v1/health` with `bind: "loopback"`, never
  advertises itself (no LAN beacon, no lobby listing), and refuses `project.ready` addresses and
  `project.handoff` (`loopback-only`);
- it opens the replicas found under `projects/` on demand (`session.join` by session id or code of a
  project present on disk).

Commits, branches, merges, checkouts and pushes work offline. "Host on this PC" for others is the
same server started without `EEM_LOOPBACK`.

## 14. Quotas and limits

| Limit | Value | Error |
|---|---|---|
| commits per project (checkpoints excluded) | 5000 | `commit-quota` |
| commits per member | 1 per 2 s | `rate-limited` |
| checkpoints per branch | 20 (ring) | |
| automatic checkpoint gap per branch | 120 s (knob `checkpointGapMs`); every 100 ops (`checkpointEveryOps`) | |
| branches per project / personal per member | 64 / 4 | `too-many-branches` |
| commit message | 200 characters | cut |
| tree object | 24 MiB | `object-too-large` |
| file blob | 8 MiB (as `mfile.put`) | `object-too-large` |
| objects per project | 1 GiB | `object-quota` |
| commits per push | 200 | `push-too-large` |
| `object.put` in flight per connection | 1; 60 s idle drops it, so does leaving | |
| `object.put` bytes announced in flight | 64 MiB per project, 24 MiB per member | `upload-busy` |
| replica pulls | 8 per second | `replica.wait` |
| `commit.get` / `commit.diff` | 1 per second per member, bursts of 10 | `rate-limited` |

## 15. Saving on a member's PC

Three things are kept on a member's PC, each with one job:

| Name in the UI | What | Where | When |
|---|---|---|---|
| Save | Eden's `mission.sqm` of the session's mission | `missions\<name>.<world>\` of the Arma profile | on the player's request, and every N minutes (Off, 2, 5, 10; default 5) |
| Create version | a commit on the server (today: `snapshot.create`) | server, then every replica | on request; needs `save` |
| Safety copy | the scene before EEM replaces it | Arma profile (`profileNamespace`), last 5 | before a restore, a branch switch, a resync, a heal, a join that seeds |

Rules:

- `<name>.<world>` is `session.state.missionFile` (the host's mission name, else a slug of the title).
- EEM writes a folder only when it owns it: the host's own opened mission, or a folder EEM created by
  Save As for this session or project. Ownership is recorded in the profile (`EEM_ownedFolders`:
  `"<name>.<world>"` lowercase → `[sessionId, projectId, firstSavedAt]`, at most 64) and survives a
  restart. Any other folder with that name is never written: Save opens Eden's Save As prefilled
  with `<name>_eem`, and Eden's Save As asks before overwriting an existing folder.
- The automatic save never opens a window; it saves only into an owned folder that is the mission
  loaded in Eden.
- The launcher-opened mission of the player (intent field `mission`) is never owned by EEM.
- Clients do not ask the server for periodic versions: checkpoints are the server's job (0.6 hosts
  sent a named `auto-save` version every few minutes, kept forever).
- Mission or terrain change: only host or admin (`mission.replace`). Members on the same terrain get
  the new mission; members without the terrain are detached and told which mod provides it.

### What the addon exposes (panel and dock)

| Action or call | Returns | Notes |
|---|---|---|
| panel `save.state` / `[] call EEM_fnc_saveState` | map, also in `uiNamespace EEM_saveState` | `mission, world, folder, session, target, targetWorld, owned, saveName, lastSaveAt, lastSaveName, safetyCount, safetyLast, backups, ownedFolders, serverProjects, project{id, epoch, branch, branchHead, commits}, versions ("server" \| "client" \| "off"), terrain` |
| panel `save.mission` | `{action, state}` | Save: `fn_localCopySaveNow` in a session (`save`, `ask`, `skip`), Eden's own save outside one (`eden`) |
| panel `snapshot.save` | as today | Create version (`snapshot.create`) |
| panel `safety.list` | `{copies:[{id, at, why, world, mission, count, here}], keep}` | newest first |
| panel `safety.restore {id}` | `{id, made}`; errors `bad-args`, `no-copy`, `other-world`, `nothing-made` | adds entities, removes nothing |
| `[world] call EEM_fnc_terrainInfo` | `{world, installed, description, mod, workshopId}` | |
| `[requiredMods] call EEM_fnc_terrainProvider` | `{mod, workshopId}` or `{}` | |
| `["is" \| "mark" \| "list", name, world] call EEM_fnc_folderOwn` | bool / rows | `profileNamespace EEM_ownedFolders` |
| `[msg] call EEM_fnc_worldCheck` | adds `terrainMod`, `terrainWorkshopId` | |
| `missionNamespace EEM_serverProjects`, `EEM_project` | bool, map | from `session.state.features` / `.project` |
| `EEM_worldFollowAuto` (fn_onMissionReplaced) | adds `terrainMod`, `terrainWorkshopId` | |

## 16. Threat model

Assets: the history of every member's work, files on members' PCs, members' tokens.

| Threat | Defence |
|---|---|
| A member rewrites history | The log is append-only and only the server stamps ops; commits are content-addressed with parents; refs only move forward; `main` never moves by push; checkpoints are server-made; a replica is never uploaded. |
| A member forges a commit as someone else | `author` of a pushed commit is forced to the pusher. |
| A member floods history | Rate limits, quotas, unchanged commits collapse, checkpoints dedup and cap. |
| A malicious push fills the disk | Per-object and per-project quotas; objects are only kept when referenced. |
| Path traversal / exfiltration through files | Object names are sha256 hex only; mission-file paths follow `tests/mfile_paths.json`; the extension writes only inside the bound mission folder and the project folder named by a validated `prj_` id; no message carries a filesystem path. |
| Reading another project | Every `replica.*`, `object.*`, `commit.*` frame is scoped to the caller's session; an object of another project is `unknown-object`. |
| A malicious claimant | Clients follow only claimants from their last roster; on join they compare `chain(r)` at their agreed point and refuse a server that disagrees (`project-forked`); their local work stays on loopback. Availability, not integrity, is at risk. |
| Stolen replica | A host's, admin's or editor's copy contains token hashes and the password hash, as a server's meta does (it must be able to open as a server). A viewer's copy has neither: no password hash, no token hash but its own; the resume token itself is DPAPI-protected in `member.json`. A rotated token makes an old copy useless after the first join of a new epoch. |
| Code in pushed trees | Trees are checked with the op validators (code keys refused when `allowInit` is off on the receiving server): a push whose tree has a code value or whose file table names a code file is `code-disabled`, and so is an `object.put` of such a tree or table. A plain blob cannot be judged until a table names it; it stays withheld from every member until the collector takes it. |

## 17. Protocol

### Capability

| Where | Field |
|---|---|
| `GET /v1/health` | `features: string[]` (contains `"projects"`), `projectsVersion: 1`, `bind: "loopback" \| "local" \| "network"` |
| `session.created`, `session.state` | `features` contains `"projects"`; `project` block below |
| client `caps` | `"projects"` (the extension adds it, like `"mfile"`) |

A client never sends a kind of this section to a server without the feature. A server sends the
`replica.*`, `object.*` and `project.roster` frames only to peers with the cap; `commit.new` goes to
every member.

`session.state.project`: `{ id, epoch, claimant, claimRank, head: { revision, chain }, commits,
cchain, branch, branchHead, terrain, folder }` (`branch` / `branchHead`: the member's branch and its
head commit id; `folder`: `"<name>.<world>"`).

### Client to server

| kind | Fields | Answer |
|---|---|---|
| `commit.create` | `message?, branch?` (default: the member's) | `commit.created { commit, unchanged? }`; `commit.new { commit }` to all |
| `commit.list` | `branch?, limit? (1-200, 50), before?, all?` | `commit.list.state { branch, commits: [commit], more }` newest first |
| `commit.get` | `id, part: "tree" \| "files" \| "commit"` | `commit.data { id, part, data }` (large frames `frag`) |
| `commit.diff` | `from, to` (commit ids or `"head"`) | `commit.diffState { from, to, diff, counts, lines[] }` |
| `commit.checkout` | `id, mode: "local" \| "branch", name?` | `local`: `snapshot.state { restore: true, mode: "local" }` to the requester; `branch`: as `branch.create { at: id }` |
| `checkpoint.list` | `branch?` | `checkpoint.list.state { branch, checkpoints: [...] }` |
| `branch.create` | `name, from?, at?, personal?` | as today, plus `head` (commit id) |
| `branch.merge` | `from, into?, strategy?, resolve?: { byKey?, byId?, byKind? }, dryRun?, force?` | `branch.merged { from, into, base, commit?, fastForward, upToDate?, dryRun?, applied, conflicts[], summary, fileConflicts? }` or `branch.mergeFailed { from, into, base, conflicts[], summary }` |
| `project.hello` | `projectId, epoch, claimant?, claimRank?, points: [{ revision, chain }], heads: { branch: id }, have: [ids]` | `project.welcome { agreed: { revision, chain }, behind, ahead, missing: [ids] }`; no common point: `error project-forked` |
| `object.put` | `sha256, size, i, n, data` | `object.ack { sha256, i, done? }` |
| `object.get` | `sha256, i` | `object.data { sha256, size, i, n, data }` |
| `project.push` | `branch, commits: [commit]` | `project.pushed { branch, head, created, fastForward, ids }` |
| `replica.pull` | `stream, since, chain, until?` | `replica.page`, `replica.reset`, `replica.wait` |
| `replica.meta.get` | `part, i` | `replica.meta` |
| `replica.blob.get` | `sha256, i` | `replica.blob { sha256, size, i, n, data }` in 128 KiB chunks. Only a blob a file table of the project names (a live file, its history, a version, a commit or checkpoint); `code-withheld` for a code file when code is off; otherwise `replica.error { code: "blob-unknown" \| "bad-chunk" }` |
| `project.ready` | `canHost, addrs[], port, publicUrl?, optOut?` | none (roster changes) |
| `project.handoff` | `to?` | `project.moving` to all |
| `project.took` | `epoch, port, addrs` | `project.moved` to all |

`session.join` gains optional `projectId`, `epoch`, `claimant`, `claimRank` (section 10).

### Server to client

`commit.created`, `commit.new`, `commit.list.state`, `commit.data`, `commit.diffState`,
`checkpoint.list.state`, `project.welcome`, `object.ack`, `object.data`, `project.pushed`,
`replica.page`, `replica.reset`, `replica.wait`, `replica.meta`, `replica.tick`, `project.roster`,
`project.moving`, `project.moved`, `project.moveFailed`.

### Errors

`error { code, detail?, ... }` for control frames, `op.rejected { code }` for ops.

| code | When |
|---|---|
| `not-a-project` | a kind of this section to a session that is not a project (legacy load failed) |
| `unknown-commit` | `id`, `at`, `from`, `to` or a parent not found |
| `bad-commit` | a pushed commit whose id does not hash, or with a malformed field |
| `unknown-object` | an object not in the store (or of another project) |
| `bad-object` | sha mismatch, schema refused |
| `object-too-large`, `object-quota`, `commit-quota`, `push-too-large` | section 14 |
| `push-denied` | viewer, detached member |
| `branch-readonly` | an op or a push on someone else's personal branch |
| `merge-world-mismatch`, `unrelated-histories` | section 7 |
| `stale-epoch` | join on a server that handed off or was superseded; carries `epoch, claimant, claimRank, moved?` |
| `project-superseded` | join with a better claim; the server freezes |
| `session-exists` | `session.create` with the session id of a project already on disk |
| `project-mismatch` | `projectId` of the join is not the session's |
| `project-forked` | `project.hello` with a chain that disagrees at every common revision |
| `moving`, `moved` | writes during or after a handoff |
| `project-not-eligible`, `project-bad-addr`, `loopback-only` | section 10, 13 |
| `role-denied` | `project.handoff` from a member that is not the host (existing code) |
| `rate-limited` | section 14 |

## 18. Work list for the Rust implementation

1. Project folder layout, legacy migration, `log.jsonl` chain, `commits.jsonl` cchain, objects store
   (vectors: `tests/fixtures/projects_vectors.json`).
2. Capability in `/v1/health` and `session.state`; `project` block.
3. Commits and checkpoints; legacy `snapshot.*` mapped (`projects_commits`, `projects_retention`).
4. Commit DAG, base selection, key-level three-way merge, merge commits, fast-forward, dry run
   (`projects_merge`).
5. Loopback mode (`projects_loopback`).
6. Replica streams and verification on open (`projects_replica`).
7. `project.hello`, objects, push (`projects_offline`).
8. Saves and history never shrinking (`projects_saves`).
9. Roster, planned handoff, unplanned claim and supersession (`projects_handoff`).
