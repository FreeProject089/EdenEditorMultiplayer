# Protocol v1

Simple version: [Your first session](../user/first-session.md) and [The Eden panel](../user/panel.md).

!!! abstract "In short"
    The Eden client, the EEM app, the web console and the server speak JSON frames `{ "v": 1, "kind": ... }`.
    A client proposes ops; the server stamps a revision and broadcasts them. Version 1 only grows: nothing is
    removed or renamed.

## What does a typical conversation look like?

The client joins, gets the state, then submits ops and receives everyone else's.

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Server
  participant O as Other members
  C->>S: session.join { sessionId or code, since, resumeToken? }
  S-->>C: session.state (snapshot + ops after since)
  S->>O: lobby.state
  loop editing
    C->>S: op.submit (revision 0)
    S-->>C: op.ack { revision }
    S->>O: op.broadcast { revision, prev, by }
  end
  C->>S: presence.update (at most 4 Hz)
  S->>O: presence.state or presence.delta (2 Hz)
  C->>S: sync.verify { revision, digest }
  S-->>C: sync.ok, or sync.mismatch (then a heal)
```

<a id="envelope"></a>

## What does every message look like?

One JSON object per WebSocket text frame: `{ "v": 1, "kind": "<kind>", ... }`. The HTTP fallback
(`POST /v1/send`, `GET /v1/poll`) uses the same envelope.

| Case | Answer |
|---|---|
| unknown field | ignored |
| unknown `kind` | `error { code: "unknown-kind" }`, nothing else happens |
| `v` other than 1 | `error { code: "version-mismatch" }` |
| nesting deeper than 32 levels | refused with `too-deep` before anything else is read |

<a id="versions-and-compatibility"></a>

## Which versions must match?

Only the EEM major version. Minor and patch differences are informational.

| Identifier | Source | Rule |
|---|---|---|
| `PROTOCOL_VERSION` (`v`) | `server-rs/src/protocol.rs` | must be `1` |
| `EEM_VERSION` | `server-rs/src/version.rs` (re-exported by `protocol.rs`), written by `tools/gen_version.cjs` from `version.json` | compared with the client's `eemVersion`; same value as the addon `versionStr` in `addon/config.cpp` |
| `eemVersion` | sent on `session.create` and `session.join` | major must equal the server major, else `incompatible-eem`; absent or empty is accepted |
| `armaVersion` | sent on join | informational; mixed builds set `armaMismatch: true` and `armaVersions` on `session.state` |
| `serverVersion` | `/v1/health`, `ui.query status` | the server build, for display |

When the addon and server majors drift apart, the gate fails for everyone. So the two move together.

<a id="evolution-rules"></a>

### How do I add a message kind or a field?

Add it next to what exists. Within v1 every change is additive: new kinds, new op types, new optional fields.

- Removing or renaming a kind or a field needs `v: 2`.
- An older client talking to a newer server does not use the new parts.
- A client ignores unknown op types for rendering but still advances `lastApplied` past them.
- The server folds unknown op types as no-ops (`snapshots.rs`).
- A capability is announced, never assumed: the client lists what it understands in `caps`, the server what it offers in `features`.

The client kinds are listed in `CLIENT_KINDS` and the op types in `OP_TYPES`, both in `server-rs/src/protocol.rs`.

`tools/check_protocol_kinds.cjs` checks that the kinds the addon sends are in `CLIENT_KINDS`, and that the kinds it
handles are ones the server sends (the frames the Rust sources build, unit tests left out).

<a id="sessions"></a>
<a id="create-join-leave"></a>

## How does a client create, join or leave a session?

With `session.create` or `session.join`. Both answer `session.state`: a snapshot plus the ops after `since`.

```json
{ "v": 1, "kind": "session.join", "sessionId": "sess_abc", "clientId": "cli_...",
  "name": "Alice", "role": "editor", "since": 152 }
```

| Message | Answer |
|---|---|
| `session.create { sessionId?, password?, maxPlayers?, settings? }` | `session.created { ok: true, sessionId, code, creatorToken, resumeToken }` and `session.state`. The creator is host |
| <code>session.join { sessionId &#124; code, clientId, name, password?, role?, eemVersion?, armaVersion?, mods?, world?, detached?, since?, resumeToken?, caps? }</code> | `session.state`, or `resync.required`; `lobby.state` is broadcast |
| `session.leave` | removes the member, broadcasts `lobby.state` |
| `session.close` (host only) | drops every member and closes the session; its project goes to the server's `trash/` for 7 days |

- `since` is the last revision the client holds. 0 asks for the full state.
- `sessionId` matches `^[A-Za-z0-9_-]{1,64}$` (`bad-session-id`). `clientId` is at most 64 printable characters (`bad-client-id`).
- A joiner may ask for `viewer`. Any other requested role is ignored: the joiner is `editor`, or `host` when it opens an empty session. A rejoin keeps its stored role.
- A closed socket keeps the member record (`connected: false`) for reconnection.
- `caps` lists what the client understands: `frag`, `presence-delta`, `mfile`. Unknown capabilities are ignored.

<a id="join-codes-and-passwords"></a>

### How do join codes and passwords work?

A 6-character code is assigned on creation, from `[A-Z2-9]` without `0 O 1 I L`. What each refusal means to a user
is in [Join refusals](diagnostics.md#join-refusals).

| Case | Answer |
|---|---|
| unknown code | `bad-code` |
| wrong password | `wrong-password` |
| from another machine, a `session.join` by `sessionId` of a private session without a member's `resumeToken` or the admin token (`adminToken`), or of an id that does not exist (0.7.0; this machine's own tools are exempt) | `unknown-session`, the same frame for both, so the answer does not tell which ids are real: join a private session with its code, make a new one with `session.create`. Before this, a private session answered `code-required` and an unknown id was created |
| a `session.create` or `POST /v1/session` from another machine that names a `sessionId` (0.7.0; this machine's own tools and the admin token are exempt) | the new session gets a server id (`sess_` and 16 hex digits) in its answer, whatever was asked: a weak id would be guessable, and keeping a strong one would answer `session-exists` for an existing private id |
| kicked from this session (0.7.0) | `banned`, for 24 hours or until the host, an admin or the console lifts it; the admin token gets in all the same |
| full session | `session-full` (`detail: "max N players"`); a rejoining `clientId` takes no slot |
| too many failed password or code guesses from one source | `rate-limited`. A member coming back to its own slot (its `clientId` and that slot's `resumeToken`) is never braked by others' misses, and a braked source still has 6 code checks a minute, so a right code gets in while guesses stay slow (0.7.0) |
| `session.create` without a password on a server started with `--require-password` | `password-required` |

Passwords are stored as a salted hash and never leave the server: members only see `hasPassword`.

<a id="session-metadata"></a>

### Which settings can a session carry?

`session.create` accepts them at the top level or in `settings`; `settings` wins.

| Setting | Rule |
|---|---|
| `title`, `password`, `maxPlayers` | `title` (the name in the list, at most 64 characters) can change later through `lobby.settings` from the host or an admin, or the console; it reaches `lobby.state` and the list |
| `visibility` | `public` or `private` |
| `world` | at most 64 printable characters |
| `requiredMods: [{ mod, classes }]` | `name` is accepted for `mod`; at most 128 |
| `allowInit`, `strictLocks`, `compatCode` | host only (see [code gate](#code-gate), [locks](#locks), [mod compatibility](#mod-compatibility)) |
| `locked`, `allowList` | booleans, `false` by default; the host or a session admin (see [Who may come in](#lock-and-allow-list)) |

`session.state.session.settings`, `lobby.state` and the `session.list` rows carry `title`, `visibility`, `world` and
`requiredMods`, so a client can decide before joining.

<a id="terrain"></a>

### How does a joiner learn which mod provides the terrain?

From `terrain: { world, mod, workshopId, description }` (0.7, Rust server). The frame that creates a session
(`session.create`, or a `session.join` that opens a new one) may carry it at the top level.

- Unknown keys are dropped. Each value is trimmed and cut to 128 characters.
- The server sends it back in `session.state`, the `session.list` rows and the `GET /v1/sessions` rows.
- `world` there is always the session's own terrain.
- No `terrain` from the creator: `mod` and `workshopId` come from the first `requiredMods` entry with `classes: 0` (a mod that only adds a terrain), else they are empty strings.
- `mission.replace` on `main` may send a new `terrain`. A terrain change on `main` without one clears it.

<a id="mission-file-name"></a>

### Mission file name: which folder does every member save to?

`<name>.<world>`, from `session.state.missionFile: { name, world, fromHost }`.

- `fromHost: true`: the mission the host or an admin announced with `mfile.mission`.
- `fromHost: false`: a slug of the session title (or id), built by the rules below.
- `world` is the announced mission's terrain, else the session's.

The slug keeps ASCII letters, digits, `_` and `-`. A space or `.` becomes `_`, anything else is dropped. Runs of `_`
collapse, `_` and `-` are trimmed at both ends, at most 40 characters, never empty (`eem_mission`).

A Windows reserved name gets `_mission` appended. Shared vectors: `tests/fixtures/mission_slug.json` (server
`missionSlug`, addon `fn_missionSlug`).

### Does the server stop with the host's game?

When `session.state.serverEmbedded` is `true`, yes. That server runs inside the host's game, started by the
extension with `EEM_EMBEDDED=1`.

<a id="host-leaving"></a>

### What happens when the host leaves?

On a dedicated or LAN server, nothing closes. Members get `session.closed { sessionId, reason, kept? }` only in
these cases:

| `reason` | When | `kept` |
|---|---|---|
| `host closed the session` | the host sent `session.close` | absent |
| `host-left` | embedded server only: the host (local peer) sent `session.leave`; the others' membership ends, the session stays on disk | `true` |
| `server-stopping` | the server is stopping (SIGINT, SIGTERM, console close), sent shortly before the sockets drop | `true` |

- The extension's `server.stop` first sends the host's `session.leave` when that game is joined to its own server (bounded wait, about 1 s).
- A game that exits kills its server with no notice (Job object). Members then rely on a 20 s socket watch (`fn_hostGoneWatch`, embedded sessions only).
- On a projects server with a successor, the host leaving runs a handoff instead ([Projects specification](../PROJECTS.md), section 10).

<a id="projects"></a>

### Projects: how does a client know the server has commits?

The server lists `"projects"` in `features` (`/v1/health`, `session.created`, `session.state`) and sends
`projectsVersion: 1` on `/v1/health`. Without projects a server lists `features: ["mfile"]`.

Commits, branches with merge commits, replicas on every member, offline push and host handoff are specified in
[PROJECTS.md](../PROJECTS.md), which the Rust server implements. The retired Node server's experiment
(`EEM_PROJECTS=1`, `features: ["project"]`) was not this protocol.

- While a project moves to another host, writes are refused until it lands: `op.submit`, commits, snapshots, branches, merges, `mission.replace`, `session.revert`, pushes, objects and mission-file writes.
- `branch.list` rows gain `headCommit`, `commitsAhead` and `commitsBehind` (commit-graph distance to the parent). `ahead` and `behind` stay op counts, as in 0.6.

??? info "Project kinds (fields and rules are in the specification)"
    | Client | Server | Purpose |
    |---|---|---|
    | `project.hello` | `project.welcome` | a member's replica introduces itself |
    | `commit.create` | `commit.created`, then `commit.new` to the session | name the current state of a branch |
    | `commit.list`, `commit.get`, `commit.diff` | `commit.list.state`, `commit.data`, `commit.diffState` | read the commit graph |
    | `commit.checkout` | `snapshot.state` | the state at a commit |
    | `checkpoint.list` | `checkpoint.list.state` | the automatic checkpoints |
    | `object.put`, `object.get` | `object.ack`, `object.data` | content-addressed objects |
    | `project.push` | `project.pushed` | work done offline comes back |
    | `replica.pull`, `replica.meta.get`, `replica.blob.get` | `replica.page`, `replica.wait`, `replica.reset`, `replica.meta`, `replica.tick` | keep a member's replica current |
    | `project.ready`, `project.handoff`, `project.took` | `project.moving`, `project.moved`, `project.moveFailed` | host handoff |

<a id="terrain-check-and-detached-members"></a>

### Terrain check and detached members: who is refused, who stays outside?

A joiner that states `world` is checked against the session terrain. A joiner without `world` is not checked.

- A mismatch answers `error { code: "world-mismatch", detail, world, requiredMods, terrain }`. `terrain` is the [session's](#terrain), so the refusal can name the mod.
- The server remembers each member's last stated `world` (at most 48 characters).
- `detached: true` on `session.join` ("Stay here" in the panel) skips the terrain check and mod enforcement. Password and capacity still apply.
- `detached` is honoured only for an existing session. Only a new `session.join` changes it.

A detached member gets `session.state` with no snapshot and no ops, plus `detached: true` and `you.detached: true`.
`clients[]` entries mark detached members. It is refused everything that changes or describes the mission:

| A detached member... | Kinds |
|---|---|
| gets `op.rejected { code: "detached" }` for | `op.submit` |
| gets `error { code: "detached" }` for | `live.update`, `lock.*`, `sync.*`, `snapshot.*`, `branch.*`, `session.revert`, `test.*`, `ping.add`, `mfile.*` |
| never receives | `op.broadcast`, `live.state`, `branch.state`, `snapshot.state`, `resync.required`, `lock.state`, `test.started`, `mfile.*` |
| keeps | `presence.state`, `lobby.state`, `session.closed`, `kicked`, the activity feed |

<a id="mods-and-official-dlc"></a>

### How are required mods checked?

Clients report `mods: [{ name, version? }]`. Names compare case-insensitively, trimmed, with a leading `@` removed.

- Missing mods are listed in `session.state.missingMods`.
- With `enforceMods` the join is refused with `missing-mods` and the list (`{ name, version, workshopId }[]`).
- Official Bohemia DLC is never required: the server, the session loader and the missing-content check drop it. The addon applies the same list in `fn_classMod`.
- Creator DLC (`gm`, `vn`, `csla`, `ws`, `spe`, `ef`, `rf`) stays a required mod.

??? info "Names dropped as official DLC"
    `a3`, `arma 3`, `arma3`, `curator`, `kart`, `heli`, `mark`, `expansion`, `jets`, `argo`, `orange`, `tacops`,
    `tank`, `enoch`, `contact`, `aow`, `dlcbundle`, `dlcbundle2`.

<a id="listing"></a>

### Who sees a session in the list?

Everyone sees public sessions in `GET /v1/sessions` and `session.list`. Private sessions, and sessions with nobody
connected past a 60 s grace, are listed only to:

- the admin token (`GET /v1/sessions?all=1` with `x-eem-admin`);
- the creator, by `creatorToken` (256 bits, only its hash stored), as the `x-eem-creator` header or `creatorToken` on `session.list`;
- a member of that private session.

The dock's list, `ui.query` with `view: "sessions"`, follows the same rule (0.7.0; it used to be the public list for
everyone): a member sees the session it is in, the creator sends `params.creatorToken`, the server's admin sends
`params.adminToken` and sees every session. `session.list` takes `adminToken` too. A single-player (loopback) server
lists nobody's session but the asker's own.

The join code is never part of a listing.

<a id="private-ids"></a>

### What does a stranger hear about a private session?

What an id that does not exist gets (0.7.0), on every path that takes a session id, so an answer never tells which ids
are real. "A stranger" is anyone who is neither a member nor holds the admin token, from another machine.

| Path | Answer for a private id and for an unknown one |
|---|---|
| `session.join` by `sessionId` | `error { code: "unknown-session", detail }` |
| `ui.query` views, member-scoped frames (`op.submit`, `commit.*`, `replica.*`, `mfile.*` and the rest) | `unknown-session` (a public session still answers `forbidden` or `not-joined`) |
| `GET /v1/session/members?sessionId=` | `{ error: "unknown-session" }` (a public session with a password still answers `forbidden`) |
| `POST /v1/join` by `sessionId` | `404 { error: "unknown-session", detail }` |
| `POST /v1/session/close-empty` without the creator token | `{ error: "unknown-session" }` |
| `GET /v1/poll`, `GET /v1/session/{id}/export` | `403 forbidden`, as before |

`/health`, `/v1/health`, `/v1/info` and `/v1/version` count every session for this machine and the admin token, and
the public ones for anyone else.

<a id="roles-and-permissions"></a>

### What may each role do?

Roles are `host`, `admin`, `editor` and `viewer`. The first member of a session is host. An editor's rights are the
permissions named in the table.

| Action | host | admin | editor | viewer |
|---|---|---|---|---|
| `op.submit` | yes | yes | `edit` | no |
| `undo.inverse` | yes | yes | `undo` and `edit` | no |
| `snapshot.create` | yes | yes | `save` | no |
| `snapshot.restore` | yes | yes | `restore` | no |
| `test.propose` | yes | yes | `test` | no |
| `lock.request` | yes | yes | `lock` | no |
| `lobby.settings` | yes | yes | no | no |
| `lobby.role` | any role | editor and viewer only | no | no |
| `lobby.kick` | anyone but the host | editors and viewers | no | no |
| `lobby.unban` | yes | yes | no | no |
| `test.start` | yes | yes | no | no |
| `session.close` | yes | no | no | no |
| merge into `main` | yes | yes | no | no |

- `lobby.settings { permissions: { edit?, undo?, save?, restore?, test?, lock? } }` sets them. Default: all `true` (`restore` was `false` before 0.7.1; a session that never changed any permission follows the new default when it loads). `POST /admin/api/session/settings` takes `permissions` too, and `sessions` details return them.
- `lobby.role { clientId, role: "host" }` (host only) hands the host role over. The old host becomes `admin`.
- When the host leaves, the earliest connected admin is promoted, else the earliest member.
- The panel's People tab sends `lobby.role` (editor or viewer) and `lobby.kick` (`fn_memberRole`, `fn_memberKick`).
- A kick (0.7.0), from `lobby.kick` or `POST /admin/api/kick`: the kicked sockets get `kicked` and are closed, the
  session gets a new join code (the old one answers `bad-code`, and `banned` to the kicked member), and the kicked
  member is kept out for 24 hours, by its client id, by the person it proved and, when it came from another machine,
  by its address (a loopback or unnamed tunnel address is shared by everyone behind it, so it is not banned). The
  client id is the client's own choice, so the person and the address are what really hold. The people still in learn
  the new code from the `lobby.state` that follows. A member who simply leaves changes nothing.
- A kick ends every slot of the person, and the rights are judged on all of them (0.7.1): one that would reach the
  host, a session admin (when an admin asks) or the one who asks, by another of their slots, is `lobby-denied` with the
  reason in `detail`.
- An address ban does not reach the members who share the address (0.7.1): a join with its slot's resume token, or as
  the proven person of a slot in the session, passes. When the host or a session admin is connected from the kicked
  member's address, the ban does not name the address at all. A ban earned under somebody else's client id does not
  hold that id's owner, who joins with their `idToken`.
- `lobby.unban { clientId }` (host or admin) lifts a ban; so does `POST /admin/api/unban { sessionId, clientId }`
  ([the console's rules](server.md#who-can-do-what)). It lifts every ban of that person in the session, and takes their address off anybody
  else's. The bans are saved with the session (`bans` in `session.json`).
- Errors: `role-denied`, `bad-role`, `unknown-client`, `lobby-denied`, `op-denied`.
- `op-denied` carries `permission` (0.7.1): the missing right, one of the names above. When it refuses an op it also carries that op's `operationId` and `entityId`. `detail` is for logs.

`lobby.update { ready?, name?, color? }` broadcasts `lobby.state { sessionId, hostId, settings, maxPlayers,
clients[{ clientId, name, role, ready, connected, lastSeen }], testProposal?, code, bans? }`. It never carries
password material. `code` is the session's join code (0.7.0: lobby.state goes to the session's own sockets only),
and `bans: [{ clientId, name, until }]` lists who is kept out, only when someone is, never with an address.

<a id="multiplayer-test-flow"></a>

### How does a multiplayer test start?

Propose, vote, start, return.

1. `test.propose { mode: "mp-preview", joinHint? }`: the server saves a `test-autosave` snapshot and sends `test.proposal { proposalId, mode, from, fromName, joinHint, atRevision, snapshotRev, checkpoint? }`. One proposal per member every 2 s (the commit gap); a quicker one gets `error { code: "rate-limited" }`.
2. `test.vote { proposalId, accept }` answers `test.tally { accept[], decline[] }`.
3. `test.start { proposalId }` (host or admin, else `test-denied`) saves a `test-start` snapshot and sends `test.started { proposalId, joinHint, atRevision, snapshotRev, accepted[], checkpoint? }`.
4. Back in Eden, `test.return { since }` replays the `op.broadcast` tail, or answers `resync.required`.

Errors: `unknown-proposal`, `bad-test-mode`, `test-denied`.

`checkpoint` (0.7, projects server only) is the id of the checkpoint holding the sender's branch at that moment,
labelled `test-autosave` or `test-start`. If the branch has not changed since its newest checkpoint, that one is
reused, whatever its label.

`snapshot.restore { id: <checkpoint> }` brings it back ([Projects specification](../PROJECTS.md), section 5).

<a id="identity-and-resume-token"></a>

## How does the server know who a connection is?

Only through a successful `session.join` or `session.create`. Every op is stamped with the connection's identity,
whatever its body says.

A session-scoped message from a connection that has not joined answers `error { code: "not-joined" }`. A client can
claim to be anyone in a field; it cannot make the server believe it.

### How does a client take its slot back?

With the `resumeToken` it got on its first join: 256 random bits, hex, in `session.created.resumeToken` and
`session.state.you.resumeToken`. Only its hash is stored, and it appears in no broadcast.

| The join carries | Result |
|---|---|
| a valid `resumeToken` | the `clientId` is taken back; the previous connection gets `error { code: "replaced" }` and is closed. The session password is skipped while the member still has a record |
| a second `session.join` on the connection that holds the slot | treated as a reconnect: `session.state` with the ops after `since` (used after an Eden preview and for Rejoin) |
| no token, new `clientId` | joins normally |
| no token, `clientId` connected | `clientid-in-use` |
| a wrong token | `bad-resume-token` |
| no token, for a slot that holds a token or a host or admin role | `resume-token-required` |
| `adminToken` matching the server token | the slot is taken back even from a live socket; its resume token is rotated |

- A member that left or was kicked has no record and needs the password again.
- With no admin token configured, a host or admin slot silent for 60 s may be reclaimed by a bare `clientId`.
- On a projects server, a join's `epoch` and `claimant` can supersede the server only when the join proved its record (resume token or admin token) and names an admin or editor of the session that a roster of this server, or the last roster of the server it took over from (`successors` in `project.json`), listed as a successor. Any other claim is ignored. `POST /admin/api/project/reclaim` (admin token) unfreezes a superseded server or, on a running one, lifts its claim one epoch.

<a id="seat-proof"></a>

### How does a member keep its slot at another address? (0.7.1)

The game sends a resume token only to the address that gave it: any server can list a session under a known id, and
would be handed the token otherwise. When the address changed (a new tunnel, the LAN instead of the internet), a
server with `seatProof` in `features` first shows that it knows the slot and that the address is its own. Before the
join, on the same connection:

| Message | Answer |
|---|---|
| `seat.prove { sessionId, clientId, url, nonce }`: `url` is the address dialled, `nonce` 64 hex digits, new each time | `seat.proof { sessionId, clientId, nonce, serverNonce, proof }` |

- `proof` is HMAC-SHA256, in hex. The key is `sha256("eem-seat-proof::" + resumeToken)` as 64 hex digits. The text is
  `eem-seat-proof-v1` and a line feed, then for each of `url`, `sessionId`, `clientId`, `nonce`, `serverNonce` its
  length in bytes, `:`, the field and a line feed. `tests/fixtures/seat_proof.json` holds examples.
- The game checks it with the address the game itself dialled. A relay that passes the question on, or rewrites its `url`,
  gets nothing it can use.
- `url` has one spelling: `ws(s)://host[:port][/path]`, host in lower case, no port the scheme implies, no slash at
  the end. The server compares it as it is and repairs nothing.
- An unknown session or member, a slot with no key and an address that is not the server's own all get the same
  answer, with a proof that does not check. Asking changes nothing and seats nobody. 30 questions a minute per
  address, then `rate-limited`.
- With no good proof within 3 s, or an `error`, the join leaves without the token, as before 0.7.1.

What a server takes for its own address:

- the end of the socket it answers on, for a direct `ws://` connection: never through a proxy or a tunnel, and a
  private or loopback address only for a caller of the same block (10/8, 172.16/12, 192.168/16, 100.64/10,
  169.254/16, 127/8), since two networks can use the same ones;
- what its operator named: `EEM_PUBLIC_URL`, or `POST /admin/api/address`, which the app and the game call for the
  tunnel they start ([Server](server.md)).

The `Host` header never counts: a relay writes what it likes there.

The key is stored beside the token's hash at each join, and no project copy carries it (an editor could sign for the
others). So a slot made by 0.7.0 gets one at its next join with the token, and a server that took a session over
from a copy cannot prove a slot until its member has joined there once.

The identity secret stays with the first address: at the new one the member may show as `unverified`, in its own slot.

### Which HTTP calls need the resume token?

| Call | Rule |
|---|---|
| `POST /v1/send` | `clientId` and `resumeToken` in the body, or the `x-eem-token` header; `401` otherwise, except for join, list, ping and `ui.query` |
| `GET /v1/poll` on a session with a password or not public | `clientId` and `token` query; `403` otherwise; rate limited per address (`429`). An unknown session id gets the same `403`, so the answer does not say which ids exist |
| `POST /v1/ticket` (trade a password for a one-time ticket) | none; a refused request and every ticket past the eight an address holds count as failures, and 30 a minute turn the address away (`429`) for tickets and joins alike. A ninth ticket from one address replaces that address's oldest, never another's; with 256 tickets live on the server the answer is `503 tickets-full` (try again in a minute) |
| `GET /v1/ui` (the Eden button's queue) | none; a caller from another machine gets the views with an empty `sessionId` |
| `client.join` (place a connected client into a session) | the admin token, or with no server token a caller that is host or admin of a session. It never reveals a private session's code |

<a id="identity"></a>

### How does a member keep the same identity across sessions? (0.7.0)

For servers that list `identity` in `features` (`session.state`, `session.created`, `/health`). The server keeps a
record per person ([The server](server.md#who-is-who)), and the secret it gives is the person; a `clientId` shows in
`lobby.state` and may change from one game run to the next, so it proves nothing.

- `session.join` may carry `idToken`: `""` to ask for one, or the secret it was given on this server (at most 128
  characters).
- A client that asks and is not already someone becomes a new person: the server answers
  `identity.state { sessionId, clientId, idToken }` (`eemid_` + 64 hex), once, before `session.state`. Only its SHA-256
  is stored. A secret is never handed out for a record that already exists, so a client whose `clientId` belongs to a
  protected person gets none.
- A join that presents a good secret is that person, `verified`, whatever its `clientId`.
- A join without the secret is never taken for a protected person: borrowing its `clientId` is `unverified`, joins as
  before and changes nothing in the record. A resume token proves the slot, not the person.

What the game sends and keeps: on every `session.join`, `idToken` set to the secret it holds for that server address,
or `""` when it holds none. Since 0.7.1 it asks from the first join to an address it never met (an older server ignores
the field), so a player is protected from their first visit; a server that answers without `identity` is not asked
again in that run of the game. It keeps the `idToken` of an `identity.state`, kept per server address (it is never sent again). The
`clientId` may change per run.

The host and the session's admins get, in `lobby.state`, a `people` field: `{ <clientId>: { status: new|known|verified|unverified, firstSeen?, visits?, names? } }`
(no note). Other members get `lobby.state` as before. A client that never sends `idToken` gets no `identity.state`, is
`new` then `known` at best, and is never refused for it.

<a id="console-pass"></a>

### How does a host open the console for their session? (0.7.0)

For servers that list `consolePass` in `features` (`session.state`, `session.created`, `/health`).
`console.pass { reqId?, revoke? }`, from a connection that has joined as the session's host or one of its admins. The
answer is `console.pass.state`:

| Case | Answer |
|---|---|
| a pass | `{ ok: true, reqId?, sessionId, token, path: "/admin/#pass=<token>", expiresAt, lifetimeMs }` |
| `revoke: true` | `{ ok: true, sessionId, revoked: true }`: this member's pass for the session is gone |
| not host or admin | `{ ok: false, error: "not-host" }` |
| not joined | `{ ok: false, error: "not-in-session" }` |
| twice within 5 s, or past a cap (10 live passes per address, 500 on the server) | `{ ok: false, error: "rate-limited" }` |

A client opens `<http base of the server address><path>` in the browser. The token travels after `#`, so it never
reaches a server log. A new pass ends the previous one of the same member; the pass ends by itself, for good, after
`lifetimeMs` (12 hours), when its holder's role changes (a host handoff too), when they are kicked or leave, and when the
session closes or unloads. What it opens: [The server](server.md#host-pass).

<a id="lock-and-allow-list"></a>

### Who may come in: locks, allow-lists and invites (0.7.0)

For servers that list `lock` and `allowList` in `features` (`session.state`, `session.created`, `/health`). Two
gates, each on a session and on the whole server:

- The lock: nobody new comes in.
- The allow-list: only listed people come in. A list names people, the identity records of
  [the identity section](#identity) (`per_` + 16 hex), proven at each
  join by the `idToken` secret. Never a name (anyone types any name) and never a `clientId` (every `lobby.state` shows
  them). A member who never proved an identity is on no list.

Who passes, whatever the gates say:

- a member back in its own slot: its `clientId` with that slot's `resumeToken`. A lock or a list keeps out who is
  new, it never ends a stay, and the game joins again after every Eden preview;
- the admin token (`adminToken` on the join);
- for the server gates only: the server's own machine (the owner has to be able to open the door again);
- for the session gates only: the session's maker (a `session.create`, or a later join with its `creatorToken`, so a
  session made locked through `POST /v1/session` takes the one who made it), and its host or an admin taking back
  their seat from the server's own machine. The creator token opens the gates once, for the first one in a session
  that never had a member: a maker kicked later is not carried back by it.

Members already in are never removed when a gate closes. Refusals, as an `error` frame to the join or create:

| `code` | When |
|---|---|
| `session-locked` | the session is locked and the joiner is not back in its own slot |
| `server-locked` | the server is locked: no new session and no new member, from another machine |
| `not-listed` | a list is on and the joiner is not a listed person, and brought no live invite of that list |
| `allow-full` | the invite is good but its list already holds 500 people |
| `rate-limited` | the invite is good, but this address made 20 new people this minute (try again in a minute); also after too many wrong invites, which count as wrong codes |
| `people-full` | the invite is good, but the server's record of people is at its ceiling (20000 people, listed ones included); its owner makes room in the console (People). Below that an invite join always gets a person, and never erases a kept, listed, noted or banned one |
| `banned` | a kick keeps out the client id, the address, and the person the kicked member had proven: a new client id with the same `idToken` is still out, and so is every other slot that person proved (a kick ends them all, connected or not, and their resume tokens with them). Besides `detail`, the frame and the `/v1/join` answer carry (0.7.1) `until` (epoch ms), `leftMs` (what is left, no clock to agree on) and `byRole` (`host`, `admin`, `owner`, `server-admin` or `moderator`; absent when not recorded), for a client that says it in the player's language |

```json
{"v":1,"kind":"error","code":"not-listed","detail":"this session lets in listed people only; ask its host for an invite"}
```

A join refused after the gates (`banned`, `clientid-in-use`...) makes no person and spends no invite.

The gates keep the session's content too, not only its sockets. While a session is locked or listed (or the server
is), every HTTP read of its content answers a caller from another machine with the join's own code, as
`403 {"ok":false,"error":"session-locked","detail":"..."}`: `GET /v1/poll`, `GET /v1/session/members`, and the
console's code routes (`/admin/api/session`, `export`, `git`, `activity`, `presence`, `mfiles`, `mfile`). A join code
from before the lock is no key past it. These still read: a member back in its seat (`clientId` and `token` on
`/v1/poll`, `x-eem-client` and `x-eem-token` beside the code on the others), this machine, the admin key, and an
account with the right. `POST /v1/join` then answers without the `code` unless the caller would get in: a member in its
seat (`clientId`, `resumeToken`), a listed person (`idToken`) who is not banned, or a live invite (`invite`). An
`invite` or `idToken` there that opens nothing counts as a wrong code, so a guesser meets `429 rate-limited` as at the
join.

The socket reads follow the same rule. `ui.query` (by socket, or through `POST /v1/send`, where it needs no seat) answers
a caller that is not a member of the session with `ui.result {ok:false, error}` and the join's code for the views
`status`, `git`, `activity` and `history` (`clients` was already the host's and the admins'). This machine and an
`adminToken` still read, and so does a member: on a socket by its membership, through `/v1/send` with `clientId` and
`resumeToken` beside the query. Every other kind that reads a named session already needs membership (`scoped`), and
`session.list` gives the public rows only.

#### Session settings

`locked` and `allowList` are two booleans of the session's settings: in `session.create` (`settings` or top level),
in `lobby.settings` (host or session admin), in `lobby.state.settings` and `session.state.session.settings` (always present,
`false` by default), saved with the session. A moderator account turns them on, never off.

```json
{"v":1,"kind":"lobby.settings","sessionId":"sess_x","settings":{"locked":true}}
```

#### Invites

An invite is `eeml_` + 64 hex, good for 7 days and one join, made for one list (a session's, or the server's).
The server keeps its hash only. A join that brings it with an identity is let in, and that person goes on the list:

```json
{"v":1,"kind":"session.join","sessionId":"sess_x","clientId":"cli_9","name":"Bob","idToken":"","invite":"eeml_..."}
```

- `idToken` must be present: `""` makes a new person on the spot, and the secret comes back in `identity.state`
  before `session.state` (keep it: it is the listed person from then on); a secret already held is that person. A
  join with no `idToken` at all (a game older than 0.7.0) is `not-listed` and does not spend the invite.
- The invite is spent only once the join is in. Someone else's, another list's, a spent, revoked or expired invite is
  `not-listed`.
- When the server's and the session's lists are both on, the joiner needs to be on both (one invite opens one list).

#### The session's list over the socket

The host and the session's admins (anyone else: `lobby-denied`). Each frame may carry `reqId` (echoed).

| Client | Server answer |
|---|---|
| `{ kind: "allow.get", sessionId }` | `allow.state` |
| `{ kind: "allow.add", sessionId, clientId }`: a member, by the identity it proved | `allow.state`, or `not-verified` (no proven identity: send an invite), `unknown-client`, `allow-full` |
| `{ kind: "allow.remove", sessionId, personId }` | `allow.state`, or `unknown-person` |
| `{ kind: "allow.invite", sessionId }`: one every 2 s per member, 50 live at most | `allow.invite { sessionId, invite, expiresAt }`, or `rate-limited`, `allow-full` |
| `{ kind: "allow.revoke", sessionId }`: every live invite | `allow.state` |

```json
{"v":1,"kind":"allow.state","sessionId":"sess_x","locked":false,"allowList":true,"people":[{"personId":"per_0123456789abcdef","name":"Ann","addedAt":1797000000000,"by":"Host"}],"invites":1}
```

`invites` is how many are live; an invite's text is shown once, in `allow.invite`. The game shares it as text (the
player pastes it in their join dialog). The `name` is the one the person had when added, for reading only.

#### Before the socket: `POST /v1/join`

The answer also carries `locked`, `allowList` (the session's) and `serverLocked`, `serverAllowList`, so a client can
say "ask for an invite" before it connects. `/v1/info` carries the server's `locked` and `allowList`.
Every session row carries the session's `locked` and `allowList` too (`GET /v1/sessions`, `session.list`, the
console overview), as public as `hasPassword`: a list can show the lock before anyone tries. A private session is
still not listed, and a join by its id from another machine still answers `unknown-session`, locked or not.
`POST /v1/session` and an import as a new session (`POST /v1/session/import`, `session.import` `commit` `mode: "new"`)
are refused from another machine without the admin token when the server is locked (`server-locked`) or listed
(`not-listed`: no identity travels there).

<a id="operations"></a>
<a id="opsubmit"></a>

## How does a client submit an edit?

It sends `op.submit` with `revision: 0`. The server stamps the next revision, answers `op.ack`, and broadcasts the op.

```json
{
  "v": 1, "kind": "op.submit",
  "op": {
    "operationId": "op_<uuid>",
    "clientId": "cli_alice",
    "sessionId": "sess_abc",
    "revision": 0,
    "entityId": "ent_8f2e91ab",
    "baseRevision": 151,
    "type": "entity.transform",
    "payload": { "position": [123.4, 56.7, 0.1], "rotation": [0, 0, 90] },
    "timestamp": 1710000000000
  }
}
```

| Field | Rule |
|---|---|
| `revision` | must be 0 (`op-revision-must-be-0`) |
| `operationId`, `clientId`, `sessionId`, `type`, `entityId`, `timestamp` | required (`op-missing-*`); the server replaces `timestamp` with its own clock (below) |
| `baseRevision` | the client's `lastApplied` when the edit was captured, for conflict detection |
| `batch` | optional, 1 to 64 characters, no control character (`op-bad-batch`): groups every op of one user action, for undo and redo |

The server stores only `operationId, clientId, sessionId, entityId, type, payload, timestamp, baseRevision, branch,
batch`.

`timestamp` as stored and broadcast is the server's time, in ms since 1970, when it accepted the op. The game sends
Arma's uptime there (`diag_tickTime` in ms, a float32 with no date in it), and servers before this one kept it: those
ops read as 1970, "20,000 days ago". Old stamps are not repaired, since each stored line is in the replica hash chain
and nothing records when such an op was made. Every reader treats a time before 2001-01-01 (978307200000) as unknown:
no `at` in the activity and history rows, `lastAt` 0 or null, no date in a changelog line.

### What does the broadcast add?

The submitter gets `op.ack { operationId, revision }`. Everyone on the branch gets `op.broadcast` (same envelope,
`revision > 0`) with:

- `by: { clientId, name, color }`;
- `prev`: the previous revision on the same branch. Revisions are shared by all branches, so a client applies an op when `prev` is at or below its watermark and parks it otherwise. Without `prev`, it falls back to `revision == lastApplied + 1`;
- `synth: true` when the server generated the op (merge, revert, restore, mission replace) under the requester's `clientId`. The requester applies it like anyone else; conflict detection skips it.

<a id="op-types"></a>

### Which op types exist?

Nine. So far, nine has been enough.

| `type` | `payload` | Notes |
|---|---|---|
| `entity.create` | `{ kind, class, position, rotation?, attrs?, group?, wpIndex?, mod? }` | `kind` is `Object`, `Group`, `Trigger`, `Waypoint`, `Marker`, `Logic`, `Layer` or `Comment`; `entityId` is a new UUID from the originator |
| `entity.delete` | `{}` or a short list (at most 16 keys or items, nesting 4) | idempotent |
| `entity.transform` | `{ position?, rotation?, scale?, wpIndex? }` | any subset |
| `entity.attribute` | `{ key, value }`, or `{ key, remove: true }` | verbatim 3DEN attribute name; `remove` deletes the key in the fold, so a revert is exact |
| `entity.type` | `{ objectType?, logicType?, waypointType? }` | side or type swap, see below |
| `connection.add`, `connection.remove` | `{ connection, from, to }` | `connection` is `Sync`, `Group`, `TriggerOwner`, `WaypointActivation` or `RandomStart`; parked while an endpoint is unknown |
| `mission.attribute` | `{ section, key, value }` | any `Cfg3DEN >> Mission` section except `Preferences`; last writer wins per `section.key` |
| `undo.inverse` | `{ undoes, inverseOf }` | collaborative undo, see [Sync model](sync.md#collaborative-undo) |

??? info "Per-kind rules"
    - `entity.create` carries the initial `attrs`, so a remote apply is one `collect3DENHistory` step. It carries at most 100 `a.*` attributes. The rest follow as one-key `entity.attribute` ops in the same batch or the next; undo and redo treat them as part of the create ([Sync model](sync.md#collaborative-undo), AGENTS.md 4.34).
    - `Group`: the class is the side as text, zero position and rotation. Membership is a `Group` connection (unit or waypoint to group).
    - `Waypoint`: the class is the waypoint type.
    - `Marker` and `Trigger`: rotation is `[0,0,direction]`. A client sends `[0,0,0]` when it cannot read the direction.
    - `Layer` and `Comment` have the class `""`. They are left out of the convergence digest.
    - `entity.type`: `waypointType` folds into the waypoint class. A non-empty `objectType` (not on a waypoint) or `logicType` (on a Logic) also replaces the folded `class`. A marker's icon change is an `objectType`.
    - `mission.attribute` `value` is a scalar or an array of plain data, nested at most 7 deep, at most 6000 values.
    - `mod` (at most 64 printable characters) is the class's `configSourceMod`, `''` for vanilla. The server relays and stores it and trusts it for nothing else. A client that lacks the class parks the entity; later ops for that UUID apply to the parked record.

<a id="attribute-namespaces"></a>

### Which attribute keys can an entity carry?

Core Eden names as they are, plus two prefixed namespaces.

| Key | Content | Limits |
|---|---|---|
| `name`, `description`, `init`, ... | the core Eden attributes | |
| `x.<name>` | Eden attributes beyond the core ones (`x.groupID`, `x.text`, `x.size2`, ...) | key `^x\.[A-Za-z0-9_]{1,48}$`; boolean, finite number below 1e9, string up to 20000 (list element up to 200), or a flat list of at most 8 of those |
| `a.<name>` | any other Eden attribute, vanilla or modded (`a.unitLoadout`, `a.ammoBox`, module settings) | key `^a\.[A-Za-z0-9_]{1,64}$`; boolean, finite number below 1e12, string up to 20000, or arrays nested up to 7 deep with at most 6000 values |

- `a._layer` is the entity's layer name.
- `x.leader` on a group is its leader's UUID. A receiver retries for up to 60 s until the unit is a member of the group.
- `x.crew` on a unit is its seat: `[vehicleUuid, role, cargoIndex, turretPath]`, `role` one of `driver`, `commander`, `gunner`, `turret`, `cargo`. `["", "", -1, ""]` means not in a vehicle.
- A client reads at most 300 `a.*` attributes per class (`fn_attrSpec`), engine-native ones (`unitLoadout`, `ammoBox`, pylons) first.
- The client refuses `a.order` on a waypoint (`fn_genWrite`). Route order travels as `wpIndex`.
- Neither `x.*` nor `a.*` is in the convergence digest.

<a id="code-gate"></a>

### Which attributes count as code, and when are they refused?

SQF runs on every machine that previews the mission, so the host decides with the session setting `allowInit`.
Sharing an init line and running code on someone's PC are the same thing.

| Rule | Value |
|---|---|
| who sets it | the host only, through `session.create` or `lobby.settings`. An admin gets `lobby-denied` (`allowInit is host only`), as for `strictLocks` and `compatCode` |
| server default | on for a private session, off for a public one, off for an imported one |
| host defaults | the host's first-start setup can send its own (`fn_setupHostCode`) |

A key with a non-empty value is code when its name (an `x.` or `a.` prefix taken off) holds a code word:

1. Cut the name into words: any character that is not an ASCII letter (`_`, `.`, a digit) separates, and so does a
   lower-to-upper case change (`unitInit`: `unit`, `init`; `ENHOnLoad`: `enh`, `on`, `load`). Words compare in lower
   case.
2. A code word is `init`, `condition`, `statement`, `statements`, `script`, `scripts`, `expression` or `code`, or a
   word that starts with `onplace`, `oncreate`, `onload`, `ontimer`, `oneach`, `onactivation` or `ondeactivation`
   (`onloadingscreen`, `oneachframe`).
3. The word `on` glued to the next word counts the same way: `on_load`, `on.load` and `On Load` are `onload`.

So `a.onLoad`, `a.my_onLoad2`, `x.onCreate`, `init2` and `a.ENHOnLoad` are code, and `a.online`, `a.ontology`,
`a.loadOn`, `a.onUnload` and `timeout` are not. The vanilla loading-screen texts `onLoadMission`, `onLoadName` and
`onLoadIntro` are plain text only as a mission attribute of the `Scenario` section or a `mission.sqm` line; as an
entity attribute they are code like any other `onLoad*`. `tests/fixtures/code_keys.json` lists the cases, and
`server-rs` checks every one of them (`code_keys_match_fixture`).

A few CBA module attributes that CBA compiles as SQF count too, and so do 3den Enhanced's event handler attributes
(`ENH_EventHandlers_*`, `ENH_MissionEventHandlers_*`: code editors without a code word in the name), and any value
holding a diary `<execute` link. Clients apply the same rule (`fn_isCodeKey`, with the word list the server sends).

While `allowInit` is off:

- an op that carries code is refused with `op.rejected { code: "code-disabled" }`;
- code already in the log (from before) is not delivered. Code attributes and mission values are left out of states, diffs and their text lines, and the activity feed shows `(code)` in place of a code value. This holds for every kind of member connection: the websocket, the HTTP fallback (`/v1/send`, `/v1/poll`) and a member's actions over the admin API with its own token;
- a restore, merge or revert does not write the old code back: the ops the server rebuilds go in without it;
- an attribute op that sets code reaches members as a removal with `codeWithheld: true`. Digests use that view, so everyone still converges;
- reads that would hand out stored code answer `code-withheld`: replica pages and objects holding code, `session.export` of data holding code, and the export and mission-file routes reached with a join code or a member's token (`GET /v1/session/{id}/export` answers 403 `code-withheld`).

The admin token reads stored data as it is. The log keeps the data either way; turning `allowInit` on delivers it
again, except where a restore, merge or revert run with code off replaced it (those ops were written without it).
The answer to such a restore, merge or revert (`snapshot.restored`, `branch.merged`, `revert.done`) then carries
`codeWithheld: n`, the number of rebuilt ops that went in without their code, so the person who ran it knows; the
field is absent when nothing was taken out.

<a id="mod-compatibility"></a>

### How does mod compatibility data travel?

As ordinary `mission.attribute` ops in the section `"EEMCompat"` (0.7). Snapshots, late joins, branches and merges
carry it with no new message. The sheet format and the bridges are in [Mod compatibility](mod-compat.md).

- Keys: `"<base>|h"`, the header `[1, hash, chunkCount, length, [chunkHash, ...]]`, and `"<base>|<i>"`, chunk `i`: a string of at most 18000 characters, at most 60 chunks. An emptied chunk is `""`.
- `<base>` is the target addon in lower case, `_` written `-`: the server's code-word check splits names at `_`.
- The server applies no special rule to this section. A client before 0.7 refuses it (not a `Cfg3DEN >> Mission` class) and leaves it in the session state untouched.

The session setting `compatCode` picks which mod functions a client's sheets may call:

- `"off"`, `"reviewed"` or `"all"`; default `"reviewed"`. Any other value is ignored.
- Host only: `lobby.settings` from anyone else gets `error { code: "lobby-denied" }` and the value is dropped.
- Accepted in `session.create`, persisted, sent in `session.state.session.settings` and `lobby.state.settings`. The server only stores and relays it.
- A server before 0.7 drops the field; clients then use `"reviewed"`.

<a id="waypoint-route-order"></a>

### How is waypoint order kept the same everywhere?

The server rewrites `wpIndex` to the waypoint's real rank before storing the op. Every client, a late joiner and
`sync.full` see the same rank.

- `wpIndex` (integer 0..9999, else `op-bad-payload`) on a `Waypoint` create is the position in the route of `payload.group` the author saw. Absent or past the end means append.
- The server folds the group's waypoints for a waypoint create, or an `entity.transform` carrying `wpIndex`, also inside `undo.inverse`.
- The scan is skipped on a log longer than 50000 ops, an unknown branch or an unknown waypoint.
- A reorder is `entity.transform { wpIndex }`. A delete closes the gap.
- Route order is not in the convergence digest.

<a id="undo-of-a-delete"></a>

### What does the undo of a delete carry?

The inverse `entity.create` may carry `group`, `wpIndex` and the `a.*` attributes the entity held. Same keys and
bounds as a normal create.

<a id="validation-and-limits"></a>

### What limits does the server enforce?

| Limit | Value | Error |
|---|---|---|
| WebSocket message (fragmented messages reassembled) | 1 MiB | close `1009` |
| HTTP body | 256 KiB | `413` |
| One op (JSON text, `MAX_OP_JSON`) | 96 KiB | `op-too-large` |
| Messages per connection | 200/s, burst 1500 | `rate-limited`, then close |
| Heavy requests per member (0.7.1: `diff.get`, `snapshot.diff`, `sync.verify`, `snapshot.request`, `snapshot.create`, `snapshot.restore`, `session.revert`, `branch.create`, `branch.switch`, `branch.merge`, `commit.diff`) | 2 s of server work, 4 s for `snapshot.request`, given back at 0.2 s per second; the first 8 are always answered | `error { code: "rate-limited" }`, the detail starts with the kind; ask again a few seconds later |
| Bytes per connection (0.7.0; uploads not counted) | 1 MiB/s, burst 16 MiB (`EEM_BYTES_PER_SEC_KB`, `EEM_BYTES_BURST_MB`) | an op: `op.rejected { code: "rate-limited" }`; anything else: `error { code: "rate-limited" }`; a socket that keeps sending is closed (`1008`) |
| History one session keeps (0.7.0) | 64 MiB of ops, and at most 200000 ops (`EEM_MAX_SESSION_MB`) | `storage-full` on every write (an op: `op.rejected { code: "storage-full" }`) |
| Sessions per server | 1000 (`--max-sessions`, `EEM_MAX_SESSIONS`) | `server-full` |
| Size of the data folder's projects (0.7.0) | none (`maxDataMb`, `--max-data-mb`, `EEM_MAX_DATA_MB`) | `storage-full` on a new session (`session.create`, a join that would create, `POST /v1/session` with 507, an archive import) and on every write to an existing one (an op: `op.rejected { code: "storage-full" }`; commits, versions, branches, merges, restores, reverts, mission replace, project pushes, objects and mission files: `error { code: "storage-full" }`). Reads, joins and presence keep working |
| An archive import (0.7.0) | 32 MiB, 200000 ops, at most about 8 million JSON values and 100000 keys in one object; parsed before the server's lock, once | `too-large`, `bad-json` |
| Branches per session | 64 | `too-many-branches` |
| Personal branches per member | 4 | |
| Members per session | server default 128, ceiling 256; session default 16 | `session-full` |
| Snapshots the server takes by itself | 10 per session, oldest dropped | |
| `sync.request` range | 200 ops | `resync.required` |
| Ids (`operationId`, `clientId`, `sessionId`, `type`, `entityId`) | 64 characters | `op-too-long-<field>` |
| Attribute keys (`attrs`, `entity.attribute`, `mission.attribute`) | 128 characters | `op-bad-attrs` |
| Connection names | 128 characters | `op-bad-payload` |
| Attributes per create | 160 | `op-bad-attrs` |
| Payload nesting | 12 | `op-bad-payload` |

- Positions and rotations are 3 finite numbers (`op-bad-position`, `op-bad-rotation`). A bad inverse is `op-bad-inverse`.
- `undo.inverse` wraps exactly one non-`undo.inverse` op on the same `entityId`. It needs `undo` and `edit` and may only invert the caller's own op (`op-denied`).
- `__proto__`, `constructor` and `prototype` are refused as ids and keys.
- An `entityId` naming a JavaScript object-prototype member (`toString`, `hasOwnProperty`, `valueOf`, ...) is refused with `op-bad-entityId`, so both servers refuse the same ops.

A refused op comes back in one of two frames:

- `error { code }` for a malformed op (the validation codes below) and `op-denied`;
- `op.rejected { code }` for a valid op refused by a rule: `detached`, `code-disabled`, `entity-locked`, `branch-readonly`, `storage-full`, `rate-limited` (the byte rate), or `moving` and `moved` while a project changes host.

An `operationId` the server already holds is not applied twice: the answer is `op.ack { operationId, revision, duplicate: true }`.

??? info "Validation codes of `op.submit`"
    `op-not-an-object`, `op-missing-<field>`, `op-too-long-<field>`, `op-bad-entityId`, `op-unknown-type`,
    `op-revision-must-be-0`, `op-bad-payload`, `op-bad-baseRevision` (not a non-negative integer), `op-bad-branch`, `op-bad-batch`,
    `op-bad-position`, `op-bad-rotation`, `op-bad-attrs`, `op-bad-inverse`, `op-too-large`, `op-denied`.
- The server pings every 30 s and drops a connection silent for 75 s.
- Browser requests with a foreign `Origin` are refused (`403`, WebSocket upgrade included).

<a id="sync-and-snapshots"></a>

## How does a client catch up, check, save or restore?

With the `sync.*` and `snapshot.*` kinds. Behaviour (when a client heals, what a version is) is in
[Sync model](sync.md#snapshots); the wire is here.

| Client | Server answer |
|---|---|
| `sync.request { since }` | `op.broadcast` for `(since, head]`, or `resync.required` past 200 ops |
| `snapshot.request` | `snapshot.state` |
| `snapshot.create { label? }` | `snapshot.saved { revision, label, digest, at }` to everyone |
| `snapshot.list` | `snapshot.list { head, snapshots: [{ id, revision, createdAt, at, label, digest, by, byName }] }`; on a projects server also `branch, commits, commitsMore, checkpoints` |
| `snapshot.diff { id or revision }` | `snapshot.diffState { diff, counts, lines[], identical }`, read-only |
| `snapshot.restore { id or revision, mode?, confirm? }` | see [What does a restore do?](#what-does-a-restore-do) |
| `sync.verify { revision, digest, attrs? }` | `sync.ok { revision }` or `sync.mismatch { revision, expected }` |
| `sync.digests { revision?, offset?, limit?, attrs? }` | `sync.digests.page { revision, offset, total, entries: [{ id, d }], done, links, linksTotal }` |
| `sync.digests { part: "links", revision?, offset?, limit? }` | `sync.digests.page { revision, part: "links", offset, total, links, entries: [[type, from, to]], done }` |
| `sync.entities { revision?, ids }` | `sync.entities.page { revision, entities, absent }`; from 0.7.1 an entity also carries `group`, `wpIndex`, `mod` and `scale` when it has them (a waypoint cannot be created without its `group`) |
| `sync.full` | `sync.full.state { revision, branch, state: { entities, connections, mission } }` |

- `snapshot.state.revision` is the revision of the payload. Apply it, then the `op.broadcast` tail.
- `restore: true` on a `snapshot.state` (a rewind for the requester only, `mode: "local"`) keeps `revision` at the head.
- `at` is `"YYYY-MM-DD HH:MM"` UTC: a game client reads numbers as 32-bit floats and cannot show `createdAt`.

### What does a restore do?

It saves the head as a `pre-restore` snapshot, then appends and broadcasts the ops that turn the head into the
snapshot. Everyone then gets `snapshot.restored { applied, verified }`.

- Allowed to the host, an admin, or an editor while `restore` is on (the default since 0.7.1). A refusal is `op-denied` with `permission: "restore"`.
- The ops come in Eden's order (0.7.1): deletes, the state of bridged mods (a terrain before what stands on it), groups, units and objects, links, waypoints, then the other mission values. A mission value the version does not have is a `mission.attribute` without `value`: the receiver clears it, a mod's bridged state included.
- A target with no live entity, or fewer than half the head's live entities, is refused unless the request carries `confirm: true`: `error { code: "restore-shrinks", current, target, snapshotId, revision, mode }`.
- The panel then asks the person and sends the same request with `confirm: true` (`fn_restoreConfirm`).

### When does the server save a version by itself?

Every 100 accepted ops and every 5 minutes it tries an automatic snapshot (`label: "auto"`). It skips it while the
main line has no live entity, when the digest equals the latest snapshot, or within 120 s of the previous one.

- It keeps at most 10 snapshots it took itself (`auto`, `pre-restore`, `pre-replace...`, `test-autosave`, `test-start`), oldest dropped first.
- A version somebody saved (`snapshot.create`, the admin route) is never dropped. An empty label is saved as `manual`.
- The host's timed save from the panel uses the label `auto-save`, kept like a named version.

### What does a projects server add to `snapshot.list`?

Four fields next to the old rows (0.7). A client that does not know them ignores them.

| Field | Content |
|---|---|
| `branch` | the caller's branch |
| `commits` | commits reachable from that branch's head, newest first, at most 50, rows as in `commit.list.state` |
| `commitsMore` | true when older ones exist; `commit.list` pages them |
| `checkpoints` | that branch's checkpoints, oldest first, rows as in `checkpoint.list.state` (`at` in milliseconds) |

`snapshot.restore` and `snapshot.diff` also accept a commit id or a checkpoint id.

### How often may a client run a heal?

| Kind | Limit |
|---|---|
| `sync.digests` | `limit` default 200, at most 500; one walk from offset 0 per client per 5 s (`heal-rate-limited`); a `revision` beyond the head answers `resync.required` |
| `sync.digests` with `part: "links"` | same `limit`; one walk from offset 0 per client per second (`heal-rate-limited`), separate from the entity walk |
| `sync.entities` | at most 50 ids, the rest ignored |
| `sync.full` | at least 2 s between requests (`resync-rate-limited`) |

<a id="convergence-digest"></a>

### Convergence digest: how do both sides compare state?

Both fold the state to the same canonical string and compare DJB2 hex digests. Most of the work is making an SQF
float and a server float print the same text.

- Clients write positions and rotations with exactly 3 decimals (`fn_vecToJson`, `fn_fixed3`), so both sides hold the same float32. `tests/digest_canon.test.ts` checks 20000 values up to 100 km.
- Excluded: `init` (a peer with code sync off refuses it), `x.*`, `a.*`, mission attributes, route order, vehicle seats, layers and comments.
- With code sharing off, digests use the view members actually receive (code withheld).
- A mismatch warns and starts a heal. It never wipes a live mission.

??? info "Canonical form, field by field"
    | Field | Server (`snapshots.rs`, `entity_line`) | Eden client (`fn_healLine`, `fn_stateDigest`) |
    |---|---|---|
    | order | live entities sorted by UUID, `;`-joined, then `#`, then the connections | same |
    | `id`, `kind` | as folded | UUID, kind of the category index |
    | `class` | effective class after `entity.type`; a waypoint's class is its `waypointType` | `itemClass` read back from Eden |
    | `posMilli`, `rotMilli` | integer thousandths, `,`-joined: the value as a 32-bit float printed with 3 decimals, sign kept, dot removed, leading zeros stripped, `-0` written `0` | the same text from `x toFixed 3` (`fn_milliStr`) |
    | attributes | `k=` + the JSON of the value, keys sorted; `init`, `x.*`, `a.*` excluded; only the `attrs` keys when given | `name` and `description` when not `[]`, `k=` + `fn_digestJson` |
    | connections | <code>type&#124;from&#124;to</code>, sorted, no revision; only links whose two ends are live | same (`fn_connKey`, `fn_connHeld`) |
    | hash | DJB2-32, lowercase hex8, over UTF-16 code units | `fn_djb2hex`, over `toArray` |

<a id="link-heal"></a>

### How does a heal find a link that differs?

The whole digest ends with the connections (`#type|from|to;...`); the entity pages carry none. Two editors that
differed only by a link failed `sync.verify` while the heal found 0 divergent entities. A server listing
`linkDigests` in `features` (`session.state`, `session.created`, `/health`) adds two fields to every entity page:

- `links`: DJB2 hex8 of the connection lines, sorted and `;`-joined, which is the canonical string after `#`;
- `linksTotal`: how many connections there are.

A client whose own `links` differs asks `sync.digests` with `part: "links"` at the same revision. The pages list each
connection as `[type, from, to]`, in the digest's order. The client adds the ones it lacks and removes the ones the
server does not list. The parts are the same text that builds the line: `type|from|to` with `undefined` for a
missing part.

<a id="presence-locks-live-edits-pings"></a>

## Which messages are live only?

Presence, locks, live drags and pings. None of them is stored: they say who is doing what now, and vanish when that
person leaves.

<a id="presenceupdate"></a>

### How does presence travel?

The client sends `presence.update` at most 4 Hz, on change, and at once on a selection change. An absent field keeps
its last value.

```json
{ "v": 1, "kind": "presence.update", "camera": [[0,0,0],[0,1,0]],
  "selection": ["ent_8f2e91ab"], "editing": "ent_8f2e91ab",
  "color": "#a1b2c3", "name": "Alice" }
```

| Field | Rule |
|---|---|
| `selection` | at most 64 ids |
| `color` | `#rrggbb`, `#rrggbbaa` or a legacy `[r,g,b]` in 0..1; anything else keeps the previous colour |
| `name` | control characters stripped, whitespace collapsed, at most 32 characters; a rename is fanned out at once and persisted |

- The server relays `presence.state { clients: [{ clientId, name, color, camera, selection, editing, role, branch }], seq? }`, throttled to 2 Hz, with a heartbeat every 1.5 s.
- With `caps: ["presence-delta"]` a client gets `presence.delta { seq, base, clients, gone, branch?, sessionId? }`. Apply it when the table is at `base`: upsert `clients`, remove `gone`, move to `seq`.
- A full `presence.state` is sent when the chain may be broken, and every 20th tick.

<a id="locks"></a>

### How do locks work?

They are advisory. An op on an entity locked by someone else is applied, and its author gets `lock.warning
{ entityId, holder, holderName, color }`.

- `lock.request` (needs `lock`) and `lock.release { entityId }` answer `lock.state` to the session when the table changes.
- A request for an entity held by someone else gets `lock.denied { entityId, holder }`.
- At most 64 locks per client. A lock expires 30 s after its holder was last heard from.
- With `strictLocks: true` (host only) the op is refused: `op.rejected { code: "entity-locked", holder, holderName }`.
- A lock held on another branch neither warns nor rejects.

The server also takes soft locks:

1. A member's first accepted `entity.*` edit of a free entity on main takes a soft lock.
2. Each further edit refreshes it.
3. It is released after 15 s idle, on `lock.release`, or on disconnect. `lock.release` with an empty `entityId` releases all of the caller's locks.
4. An explicit `lock.request` by the holder pins it (`soft: false`). Entries carry `name`, `color`, `soft`.

<a id="conflict-notice"></a>

### How does an author learn their edit was overridden?

`op.ack` carries `conflict: <withRevision>` when the op arrived behind a concurrent one. The author of the
overridden op gets `op.overridden { entityId, type, yourOperationId, yourRevision, by, byName, byColor, revision,
newType }`, at most once per entity per 1.5 s.

<a id="liveupdate"></a>

### How does a drag show live?

While a user drags, rotates or scales, the client sends at most 10 Hz `live.update { sessionId, items: [{ entityId,
pos, rot }], phase: "drag" | "end" }` (at most 32 items). The real `entity.transform` follows as an op.

- Relayed to the other members of the sender's branch as `live.state { sessionId, clientId, name, color, items, phase, branch }`. Nothing is stored.
- Needs membership (`not-joined`) and the `edit` right (`op-denied`).
- Unknown phase: `live-bad-phase`. Empty `drag`: `live-bad-payload`. Values are finite, at most 100000 in absolute value.
- `drag` frames closer than about 100 ms are dropped; `end` never is.

<a id="pingadd"></a>

### How does a ping travel?

`ping.add { sessionId, pos: [x,y,z], pingKind?: "attention" | "here" | "danger" | "go" | "question" }`, relayed to
every member of the sender's branch, sender included.

- Relay: `ping.state { sessionId, clientId, name, color, pos, pingKind, ttl: 8000, branch }`. Nothing is stored.
- Errors: `ping-bad-pos`, `ping-bad-kind`, `ping-rate-limited` (more than 1 per second), `ping-too-many` (more than 5 in 8 s).
- A client keeps at most 5 pings per member and 40 in all.

<a id="prefs-offer"></a>

### How does a member share its editor preferences?

For servers that list `prefsOffer` in `features`. `prefs.offer { sessionId, clientId, items: [[id, value], ...] }`
from a member of the session (a viewer too: a preference changes nobody's mission, and each receiver decides whether
to take it), relayed to every other member on every branch, the sender excluded.

- Relay: `prefs.state { sessionId, clientId, name, items }`, the items as they passed the check.
- `items`: 1 to 32 pairs; `id` matches `^[A-Za-z0-9]{1,32}$`; `value` is a finite number or a bool. Anything else
  refuses the whole offer with `prefs-bad-payload`, as does a `clientId` that is not the sender's.
- `prefs-rate-limited`: more than one offer per 10 s per member.
- A stranger to the session gets `unknown-session` (or `not-joined` for a public session), as for every scoped kind.
- Nothing is stored: no op, no version, no undo, nothing on disk, nothing sent to someone who joins later.

<a id="unshared-changes-report"></a>

### How does the host see changes a member held back?

Through `diag.unsynced`: a member's counts per reason, at most 20 reasons ([Changes that are not
shared](sync.md#changes-that-are-not-shared)). The host and admins receive `diag.unsyncedState { members }`; other
members never see the reports.

- At most one every 30 s (`diag-rate-limited`). Malformed reports get `bad-diag`.
- `GET /admin/api/unsynced?sessionId=S` returns the latest report of each member.

<a id="branches-diff-and-revert"></a>

## Which messages create, switch and merge branches?

The `branch.*` kinds, plus `diff.get` and `session.revert`. The model is in [Sync model](sync.md#branches-and-merge).

| Client | Server |
|---|---|
| `diff.get { from, to }` | `diff.state { from, to, diff }` |
| `session.revert { to, clientId? }` | `revert.done { to, applied, branch, filesSkipped? }` and `op.broadcast` |
| `branch.create { name, label?, from?, personal? }` | `branch.state { branch, state, base, revision, seq, created }`, `branch.list` |
| `branch.list {}` | `branch.list { branches[], current }` |
| `branch.switch { name }` | `branch.state { branch, state, base, revision, seq, switched }` |
| `branch.delete { name }` | `branch.deleted`, `branch.list` to the session; members on it fall back to `main` |
| `branch.merge { from, into?, strategy?, resolve?, dryRun?, expect? }` | `branch.merged { from, into, strategy, applied, conflicts[], conflictsTotal, conflictedEntities[], report[], summary, revision, fileConflicts? }` and `op.broadcast`, or `branch.mergeFailed`; with `dryRun`, `branch.mergePreview` |

- `branch.state` carries the whole folded state of the branch, not a tail. With `created: true` and no `switched`, it does not move its author.
- Older clients may send `branch.merge { name }`: `name` means `from`.
- Branch names match `^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$`. `main` is reserved.
- `branch.delete` is refused for `main` and for a branch with children. Only the branch's author, a host or an admin may delete it.
- `personal: true` makes a branch only its owner, the host and admins may write to. Any other write answers `branch-readonly`.

<a id="merge-strategy-and-bulk-resolution"></a>

### How are merge conflicts settled?

Per conflict, the side comes from `resolve.byId`, then `resolve.byKind`, then `strategy`.

| `strategy` | Behaviour |
|---|---|
| `ours` (default) | keep the target's value and report the conflict |
| `theirs` | take the source's value and report the conflict |
| `fail` | change nothing and answer `branch.mergeFailed` with the conflicts |

`resolve: { byId?: { <id>: side }, byKind?: { <kind>: side } }`, side `ours` or `theirs`, settles many conflicts in
one merge (`server-rs/src/gitops.rs`, `merge_states`).

- `byId` keys are entity UUIDs. A mission attribute's key is `mission:<section.key>`.
- `byKind` keys are `Object`, `Group`, `Waypoint`, `Trigger`, `Logic`, `Marker`, `Layer` and `mission`.
- At most 5000 keys per map, each at most 128 characters. Anything else is dropped (`clean_resolve`).
- The Eden panel sends `strategy` for "all at once" and `byKind` for its two kinds (objects and mission). It sends no `byId`.

### What does a trial merge return, and what stops a merge?

`dryRun: true` applies nothing and answers `branch.mergePreview { from, into, baseRevision, targetRevision,
strategy, conflicts, conflictsTotal, conflictsTruncated, conflictedEntities, unresolved, counts, lines, diff,
summary }`. An unresolved conflict keeps the target's value in the preview's diff and counts.

| Guard | Result |
|---|---|
| `expect` (the two revisions the preview saw) no longer matches either branch | `merge-stale`, nothing applied |
| more than 20000 distinct entities | `merge-too-large`, nothing applied |
| more than 3 s of work | `merge-too-slow`, nothing applied |
| more than 500 conflicts | only 500 listed; `conflictsTotal` has the count |
| more than 2000 ops applied, or 1 MiB of them (0.7.1) | the target branch's members get `resync.required { reason: "merge" }` instead of one frame per op. Since 0.7.1 a large restore, revert or `mission.replace` does the same, with `reason` `restore`, `revert` or `replace`; the `snapshot.state` that answers can then be the head itself, labelled `head` |

On a projects server the merge base is the best common commit. When the sides share none, the op-lineage fork is used,
reported as `base: { kind: "fork", fork: { branch, revision } }`. A projects merge may also answer `upToDate` or
`fastForward`.

### Who may merge, and which errors come back?

Into `main`: host or admin only. Into another branch: the target's author (with `edit`), a host or an admin.

- `from == into` is `bad-merge`.
- A branch merged into `main` is marked `merged`; merging it again answers `already-merged`.

??? info "Every branch error code"
    `bad-branch-name`, `branch-exists`, `unknown-branch`, `already-merged`, `cannot-delete-main`,
    `branch-has-children`, `branch-readonly`, `bad-merge`, `merge-stale`, `merge-too-large`, `merge-too-slow`,
    `op-bad-branch`, `bad-revision`, `resync-required`, `not-joined`, `role-denied`, `op-denied`,
    `too-many-branches`, `no-snapshot`.

### What changes when members are on different branches?

`op.broadcast`, `live.state` and `ping.state` go only to members of the same branch.

- `presence.state.clients[].branch` comes from the server record, never from `presence.update`.
- A member that switches away mid-drag sends an empty `live.state` `end` to its old branch.

<a id="mission-replace"></a>

## Mission replace: how does the host swap the whole mission?

With `mission.replace { sessionId, world?, name?, requiredMods?, terrain?, reqId? }`: the mission open in the
requester's Eden becomes the session's. Host or admin only, also when detached. `terrain` is read on `main` only
([terrain](#terrain)).

1. The server saves the head of the requester's branch as a snapshot labelled `pre-replace: <name>`.
2. It deletes every entity and link of that branch with synthesised ops, broadcast to the branch except the requester. Mission attributes are kept.
3. When `world` differs from the session terrain (main only), the session moves: `world`, `map` and `requiredMods` are replaced. Every member whose last stated `world` differs is detached before any op is sent.
4. The requester sends the new mission as ordinary `entity.create` ops.

Everyone, detached members included, gets `mission.replaced { sessionId, branch, head, world, worldChanged, name,
requiredMods, snapshotId, snapshotRevision, deleted, by, byName, reqId?, detached? }`.

- On a projects server a terrain change is allowed on any branch: that branch's ref takes the new terrain, and its members on another terrain are detached ([Projects specification](../PROJECTS.md), section 11).
- Errors: `op-denied`, `bad-world` (not 1-48 of `[A-Za-z0-9_-]`), `bad-branch` (terrain change off main, outside a project), `rate-limited` (one per session per 3 s), `resync-required`.
- `name` is cut to 120 characters.
- `reason: "import"` (0.7.1) is the same frame for another event: a session file [replaced the content on another terrain](#replace-world).

<a id="mission-files"></a>

## Mission files: how do scripts and images travel?

As `mfile.*` frames, handled by the extension. The rules on conflicts and backups are in [Sync
model](sync.md#mission-files); the PC side is in [Extension](extension.md#mission-files).

- `mission.sqm`, `*.sqm`, `*.bak` and `*.biedi` never travel: Eden rewrites `mission.sqm` on every save, and its content already travels as ops.
- Files are not ops: they are not in the op log, the undo stack or the digest, and `MAX_OP_JSON` does not apply.
- SQF only sees short local `mfile.note` summaries.

<a id="capability"></a>

### How does a client say it handles files?

The extension adds `"mfile"` to `caps` on `session.join` and `session.create`. Only peers with it get `mfile.*`
frames, which are never fragmented. A server that supports files adds `"mfile"` to `features` in `session.state` and
`session.created`.

<a id="paths"></a>

### Which paths and extensions are accepted?

A relative POSIX path of 1-200 characters and 1-8 segments, with an extension from the table. Shared vectors:
`tests/mfile_paths.json`.

- Each segment matches `[A-Za-z0-9 _.-]+`, does not start or end with `.` or a space, and is not a Windows device name (`CON`, `PRN`, `AUX`, `NUL`, `CONIN$`, `CONOUT$`, `CLOCK$`, `COM0`-`COM9`, `LPT0`-`LPT9`, and `COM`/`LPT` with `¹`, `²` or `³`), with or without an extension or trailing spaces.
- Paths compare case-insensitively. A path cannot be both a file and a folder.
- Errors: `mfile-bad-path`, `mfile-excluded`, `mfile-bad-ext`.

| Group | Extensions | Gate |
|---|---|---|
| code | `.sqf .sqs .fsm .ext .hpp .h .cpp .inc .cfg .sqfc` | `allowInit` on (`mfile-code-off`) |
| text | `.xml .txt .csv .json .html` | always |
| media | `.paa .jpg .jpeg .png .ogg .wss .wav .rtm` | always |

Anything else is refused, `.p3d` included. Code and text files (except `.sqfc`) merge line by line; the rest is
binary.

One `.sqm` is accepted: `eem_reference/mission_reference.sqm`, a complete member's `mission.sqm` in a folder Eden
never loads. Every other `.sqm` stays `mfile-excluded`.

- It is a whole file: a put always fast-forwards (last writer wins, a stale `baseSha` included), never a conflict or a sibling.
- In a branch merge the newer side wins, and a deletion never does.
- The per-file cap applies.
- It is a whole mission, init lines included. With `allowInit` off it counts as code when it holds any: an `init`,
  a trigger or waypoint statement, a condition other than `true`/`this`, a custom attribute whose property is code,
  or an `<execute` link. A binarized file cannot be read and counts as code too. Such a copy is refused at upload
  (`mfile.refused` `code-disabled`), not downloaded (`mfile-code-off`), skipped by a restore, merge or revert, and a
  replica push whose file table names one is refused with `code-disabled`.

<a id="limits"></a>

### How big can mission files get?

| Limit | Value | Error |
|---|---|---|
| One file | 8 MiB | `mfile-too-large` |
| Live files per branch | 512 | `mfile-too-many` |
| Live content per branch | 64 MiB | `mfile-quota` |
| One chunk | 128 KiB of raw bytes | |
| Versions kept per path | the last 20 | |
| Blob store per session, history included | 256 MiB | |

Only `host`, `admin` and an `editor` with `edit` may write (`mfile-denied`).

<a id="frames"></a>

### Which frames move a file?

| Client | Fields | Answer |
|---|---|---|
| `mfile.mission` | `name, world` | `mfile.manifest` (who may announce: below) |
| `mfile.put` | <code>path, sha256, size, baseSha, enc: "base64" &#124; "utf8", i, n, data</code> | `mfile.ack` per chunk, the last with `done, rev, sha256, merged?, conflicted?`; `mfile.changed` to the branch |
| `mfile.del` | `path, baseSha` | `mfile.ack { done, rev, deleted }`, `mfile.changed` |
| `mfile.get` | `path, sha256?, i` | `mfile.data { path, sha256, size, i, n, data }`, one chunk per request |
| `mfile.resolve` | <code>path, choice: "ours" &#124; "theirs" &#124; "both"</code> | new version, `mfile.changed` |
| `mfile.list` | | `mfile.manifest` |

`mfile.mission` announces the session's mission folder:

- Host or admin. `mfile-mission-locked` when live files of another mission exist. Announcing the locked name again is accepted.
- An editor may announce only while nothing is announced, and only `session.state.missionFile.name` on the session's terrain (case-insensitive, else `mfile-not-session-name`).
- A viewer gets `mfile-denied`.

Uploads and the manifest:

- One upload in flight per connection. A new `i: 0` replaces it; 60 s without a chunk drops it.
- The server computes the SHA-256 again and refuses a mismatch (`mfile-bad-sha`).
- `mfile.refused { path, code, detail }` reports a refusal.
- `mfile.manifest { sessionId, branch, mission, allowCode, limits, files }` is sent on join, on `mfile.list`, on branch switch or merge, on a restore or revert that touched files, on an `allowInit` change, and when the mission is set.
- An entry is `{ path, sha256, size, rev, by, byName, at, code, mergeable, deleted?, conflicted?, conflictWith?, conflictOf? }`. `rev` is a per-session file revision. The last 64 tombstones are listed.

<a id="conflicts"></a>

### What happens when two people change the same file?

It depends on `baseSha`, the version the client last synced (`""` for a new file), sent with each `put`.

| Case | Result |
|---|---|
| current equals `baseSha` | fast-forward |
| mergeable file, clean merge | three-way line merge: one version with both changes (`merged: true`); line endings of the server version kept |
| mergeable file, overlapping edits | a conflicted version with git markers, `conflicted: true, conflictWith: [a, b]` |
| binary file, or text over 1 MiB or 20000 lines | the current version stays; the incoming one is stored as `<name>.conflict-<author>-<rev>.<ext>` (`conflictOf`) |
| delete against modify | the modified version is kept, flagged conflicted |

A conflicted file stays flagged until a version without markers arrives, or `mfile.resolve` is sent:

- `ours`: the server version before the conflicting write;
- `theirs`: the incoming one;
- `both`: both sides of every hunk.

Both sides stay in the history, and the extension keeps a local backup.

<a id="branches-snapshots-revert"></a>

### What do branches, versions and revert do to files?

Each branch has its own file table.

- `branch.create` forks it. `branch.switch` answers with that branch's manifest.
- `branch.merge` merges files with the same three-way merge (base = the fork point) and reports `fileConflicts`.
- A snapshot records the main table. `snapshot.restore` brings back the files of the caller's branch.
- `session.revert { to }` brings each file to its latest version at or before `to`. `filesSkipped` counts the ones no longer in history.

<a id="folder-binding"></a>

### Which folder does a member write files to?

Only its bound folder, `<name>.<world>` with a `mission.sqm`, and only when that folder is the session's mission.
How the extension finds and binds it from `getMissionPath ""` and the profile folders is in
[Extension](extension.md#mission-files).

<a id="panel-queries-and-transport-details"></a>
<a id="reqid"></a>

## How does a client match a reply to its request?

With `reqId`: any client message may carry one, at most 32 characters of `[A-Za-z0-9_-]`. Every direct reply and
every `error` frame produced while handling that message repeats it.

- Fan-out frames never carry it.
- An invalid value is dropped.
- `ui.query` uses its own integer `reqId`.

<a id="uiquery"></a>

## How does the panel read server views?

With `ui.query`. The answer is `ui.result { reqId, ok: true, data }` or `ui.result { reqId, ok: false, error }`.

```json
{ "v": 1, "kind": "ui.query", "reqId": 7, "view": "status",
  "params": { "sessionId": "sess_abc", "limit": 80 } }
```

| view | `data` |
|---|---|
| `status` | `{ serverVersion, protocol, sessionId, revision, clients: [{ clientId, name, color, role, branch, connected }] }` |
| `sessions` | same as `GET /v1/sessions`, plus the asker's own sessions (`params.creatorToken`, `params.adminToken`: see [Who sees a session in the list?](#listing)) |
| `git` | same as `GET /admin/api/git` |
| `activity` | same as `GET /admin/api/activity` (`limit` 1..500) |
| `history` | `{ sessionId, revision, branches, branch, total, window, authors, entries, entity }` |
| `clients` | `{ sessionId, clients: [{ clientId, name, role, connected, branch, sessionId }] }`, host or admin only |

- Errors: `bad-request`, `bad-view`, `unknown-session`, `unknown-branch`, `forbidden`.
- A non-member may query only a public session without a password. A private one answers it `unknown-session`, as
  an id that does not exist (0.7.0).

<a id="activity"></a>

`GET /admin/api/activity` returns `entries` and `groups`: entries coalesced per author within 2 s ("Alice moved 3
objects").

??? info "The `history` view"
    - Parameters: `params.branch`, `params.limit` (default 50, 1..200) and `params.entityId`.
    - Entries are `{ revision, seq, branch, clientId, author, color, type, kind, entityId, text, at, conflict? }`, newest first.
    - `kind` is `create|delete|move|edit|link|mission|undo|other`.
    - `entity` holds at most 20 changes of `entityId`.
    - The log walk is capped at 50000 ops.

<a id="frag"></a>

## `frag`: how are large frames split?

A client with `caps: ["frag"]` receives any server frame longer than 7000 characters as `frag { fragId, i, n, part }`
frames. Concatenating `part` in `i` order gives the original JSON. Fragments of different `fragId` may interleave.

<a id="http"></a>

## Which HTTP routes are there?

Health and listing are open. Admin routes take the admin token; branch and version routes accept a member's own
credentials too.

- `GET /v1/health` (and `/health`) returns `{ ok, v, sessions, mode, auth, serverVersion, features, projectsVersion, bind }`. `features` is the list `session.state` carries: `mfile`, `projects`, `linkDigests`, `sessionImport`, `importWorld` (0.7.1), `prefsOffer`, `consolePass`, `identity`. `bind` is `loopback`, `local` (bound to `127.0.0.1` or `localhost`) or `network`. `sessions` counts the public sessions for a caller from another machine without the admin token (0.7.0), all of them otherwise; so do `/v1/info` and `/v1/version`.
- `GET /v1/info` adds uptime and the caps ([Server](server.md#health-and-info)).
- `/v1/local/*` is a developer API for tools on the same machine (0.7): [Tools and the local API](tools.md#the-local-developer-api).

### How do admin routes take the token?

In the `x-eem-admin` header: `/v1/client/join`, `GET /v1/sessions?all=1` and `/admin/api/*`. With no admin token
configured, these routes are open to loopback only.

- `/admin/api/*` refuses `?token=` and a `token` in the body.
- `/v1/client/join` still accepts `?token=` and logs `http.deprecated_query_token`.
- Wrong tokens or join codes back off per caller: 5 free misses through a tunnel or from the network, 30 on loopback. Then a doubling wait up to 60 s, answered `429` with `Retry-After`. Keys and codes are counted apart; a right key is checked first and never waits, and only the admin key clears the count of wrong keys.

### Which features does the console check for?

`GET /admin/api/capabilities` (admin token) lists what this server adds to the Node one: `mergeDryRun`,
`diffAgainst`, `mergeCaps`, `unsyncedDiag` and others; since 0.7 also `terrain`, `commits` and `localApi`. The
console shows a feature only when it is listed.

<a id="branch-and-snapshot-routes"></a>

### How do the console and app branch or restore over HTTP?

Through routes that build the same v1 frame and run it as a session member (`run_as` in `server-rs/src/admin.rs`).
Every role and permission check is the WebSocket one.

| Route | Body | Runs as | Success `data` |
|---|---|---|---|
| `POST /admin/api/branch` `action: create` | `name, from?` | `branch.create` | `branch, parent, base, revision, state` |
| `... action: switch` | `name, clientId?` | `branch.switch` | `branch, revision, seq, state` (also pushed to that client) |
| `... action: delete` | `name` | `branch.delete` | `branch, by, byName` |
| `... action: merge` | `from, into?, strategy, dryRun?, expect?` | `branch.merge` | `from, into, strategy, applied, conflicts, conflictedEntities, report, summary`; with `dryRun`, the preview |
| `POST /admin/api/snapshot` | `label?` | `snapshot.create` | `revision, digest` |
| `POST /admin/api/snapshot/diff` | `id` or `revision`, `against?` | `snapshot.diff` | `diff, counts, lines[], identical` |
| `POST /admin/api/snapshot/restore` | `id` or `revision` | `snapshot.restore` | `applied, verified, branch, head` |

Who is acting, checked in this order:

1. a member's own `clientId` and `resumeToken` (body, or `x-eem-token`): the call has that member's rights;
2. the admin token (`x-eem-admin`): the call acts as the session host, or as the member named by `clientId`. A session with no host record answers `no-actor`.

Answers and errors:

- `200 { ok: true, data }` or `200 { ok: false, error, message, data? }`.
- `403 { error: "admin-denied" }` when no credential is valid, also for an unknown session.
- `against` compares a version with another id, `"head"` or `{ "branch": "<name>" }`; at most 2000 entity rows, then `truncated: true`.
- A merge refused for conflicts answers `{ ok: false, error: "merge-conflict", message: summary, data: { report, conflicts, ... } }`.
- Other errors: the WebSocket codes, plus `bad-strategy`, `unknown-action`, `bad-revision`, `unknown-session`, `no-actor`.

<a id="history-archive"></a>

### History archive: how is a session exported and imported?

As one `eem.history` file: branches, saved versions and the op log with authors and times. No client id, token, join
code, password or address is exported; authors are keys (`a1`, `a2`, ...) with a display name.

| Direction | Call | Rate or size |
|---|---|---|
| export over HTTP | <code>GET /v1/session/&lt;id&gt;/export?format=json&#124;md&#124;html[&states=0]</code> with `x-eem-admin`, or as a member with `x-eem-client` and `x-eem-token` | one per second per session |
| export over WebSocket | `session.export { sessionId, format?, states? }` answers <code>session.exported { ok, format, filename, bytes, archive &#124; text }</code> | one per 3 s; above 900 KB `{ ok: false, error: "too-large-for-ws", httpPath, parts: true }` |
| export over WebSocket, in parts | `session.export { sessionId, format?, states?, part }`: `part: 0` answers `session.exported { ok, format, filename, bytes, sha256, parts, part, stats, data }`, then `part: 1..parts-1` the same with the next `data` | 128 KiB of text a part, on character boundaries; only `part: 0` counts for the 3 s; a part asked for without `part: 0` first (or 2 min later) answers `export-expired` |
| inspect over HTTP | `POST /admin/api/import/inspect` (admin token), the file or the wrapper below | nothing is imported |
| import over HTTP | `POST /admin/api/import` (admin token), the file or `{ archive, sessionId?, title?, visibility?, replace? }` | up to 32 MB |
| inspect and import over WebSocket | `session.import`, below | 24 MB, two uploads at once on the server |
| inspect and import over HTTP, no admin token | `POST /v1/session/import/inspect` and `POST /v1/session/import`, [below](#http-import) | 32 MB; one of each per 10 s per address from another machine |

The HTTP export is a `/v1` route, not an admin one: a wrong or missing key, or a member token that does not match,
answers `403 { "error": "forbidden" }` as it always has, where `/admin/api/*` says `admin-denied`. v:1 clients read that
answer, so it stays.

- Bounds: 200000 ops, 24 MB (refused with `too-large`, never cut; snapshot states are dropped first), 256 authors, 64 branches with main (the session cap, so a session always imports its own export; 32 before 0.7 and on the Node server), 10 versions.
- With code sharing off, an export of data that holds code answers `code-withheld`.
- A new imported session keeps the file's `visibility` unless the caller sends one (private when the file has none), and its `requiredMods` and `enforceMods`. It has no password and code sync is off. Imported authors are reserved members (`clientid-reserved`).
- Who hosts a new import. With `clientId` (and `name`) in the request, that client's seat is the host's already: the answer has `host: "reserved"`, `hostId` and the `resumeToken` the seat is joined with (`session.join` with that `clientId` and `resumeToken`). Without it the answer has `host: "firstJoin"` and `hostId: null`. A private import is joined with its code, so its first joiner is host, as in any new session. A public one waits for its creator: the first one to join with the answer's `creatorToken` in `session.join`, the admin token or from the server's own machine becomes host, and anyone else joins as an editor, so a public import does not go to whoever reads its code off the list first. The wait is saved (`awaitCreator` in the meta) and survives a restart. Every answer carries `creatorToken`.
- Op times come from the file. An archive of a server that kept the game's uptime (see [Ops](#what-does-the-broadcast-add)) shows those ops with no time.
- The op log must fold to `stats.headDigest`.

<a id="replace"></a>

#### Replace a session's content

`replace: true` (HTTP wrapper or `?replace=1`, or `session.import` `commit`) on a session that exists. Without it
the answer is `session-exists`, never a replace. The old content moves to `<data>/trash/<projectId>-<ms>/` the way a
closed session does: kept 7 days, and **Trash** > **Restore** in the console brings it back. The archive then comes
in under the same id. The code, members, host, bans, settings and title stay (unless the request sends `title`);
topic, terrain and mods come from the file. The members lose their place in the old content: acknowledged revision,
unsynced counts, and a branch the file does not have (they are back on main). The project id is new, since the
history is another one. Everyone in the session gets `resync.required` with the new head, which can be lower than the
old one, or a `snapshot.state` with `restore: true` (0.7.1: a game ahead of the new head ignored the first and kept the
old content). The answer has `replaced: true`, `host: "kept"`, `hostId`, and `previous: { projectId, revision, ops, trash }`,
`trash` being the entry name to restore (null only if the move to the trash failed; the folder then stays in
`projects/`). A restore is refused while a session with that id lives: close the replacement first (it goes to the
trash too), then restore the entry.

| Refusal | When |
|---|---|
| `world-mismatch` | the archive is on another terrain than the session, and the request does not say `changeWorld: true` ([below](#replace-world)) |
| `bad-world` | with `changeWorld`, the archive's terrain is not 1-48 of `[A-Za-z0-9_-]` |
| `code-disabled` | the session does not share code (`allowInit` off) and the archive holds code |
| `moved`, `moving` | the project moved to another server, or is moving |
| `no-trash` | the session still lives in 0.6 flat files, with no project folder to keep the old content in |
| `trash-failed` | the old content could not be moved to the trash (a file held open, a full disk): nothing was replaced, the session goes on as it was and its members are told to resync |

<a id="replace-world"></a>

#### Replace with a file on another terrain (0.7.1)

Servers that list `importWorld` in `features` take `changeWorld: true` beside `replace: true` (`?changeWorld=1` over
HTTP). The client asks a person first, naming the terrain. The session takes the file's `world`, `map` and
`requiredMods`; the answer adds `worldChanged: true`, `world` and `membersBehind`.

The server moves nobody. Before any other frame, it detaches every connected member who has another terrain open or
works on a branch other than `main`, so nothing of the new content reaches their scene and nothing they do reaches the
session. Each gets `mission.replaced { reason: "import", movedTo, world, worldChanged, branch, branchKept?, by: "",
byName, detached: true, ... }`:

| Member | `world` | `worldChanged` | A 0.7.1 game | A 0.7.0 game |
|---|---|---|---|---|
| on `main` | the new terrain | `true` | asks: switch or stay, never on its own | follows after 8 s, as after a `mission.replace` |
| on another branch | their own | `false` | a note; keeps working, Switch stays at hand | says the mission was replaced, stays |
| detached already | their own | `false` | a note | the same |

- `branchKept` says whether the file has the member's branch. When it does not, following puts them on `main`. Their work is in two places: the scene they still have open, and the old content in the server's trash (7 days).
- What a detached member edits is not sent. A game that follows keeps a [safety copy](sync.md#safety-copy) of its scene first.
- `by` is empty on purpose: a 0.7.0 game that reads its own id there uploads the mission it has open.

<a id="session-import"></a>

#### `session.import`: inspect and import from the game or the app

For servers that list `sessionImport` in `features`. Every frame may carry `reqId` (echoed) and `adminToken`.

| Client | Server answer |
|---|---|
| `{ action: "put", i, n, size, sha256, data }`, `data` a slice of the file's text, at most 128 KiB, in order from `i: 0` | `session.import.ack { ok, i, n }`; the last chunk answers `session.import.inspect` |
| (last chunk) | `session.import.inspect { ok, title, topic, world, map, entities, ops, revision, branches, versions: [{ revision, label, createdAt, byName }], authors, createdAt, lastAt, exportedAt, generator, bytes, requiredMods, enforceMods, visibility, holdsCode, staged: true }` |
| `{ action: "commit", mode: "new", title?, visibility?, clientId?, name? }` | `session.imported { ok, sessionId, code, creatorToken, host, hostId, resumeToken?, title, revision, ops, branches, snapshots, authors, replaced: false }` |
| `{ action: "commit", mode: "replace", replace: true, title?, changeWorld? }` | `session.imported { ok, sessionId, code, host: "kept", hostId, replaced: true, previous, ... }` |
| `{ action: "cancel" }` | `session.import.ack { ok, cancelled: true }` |

- Anyone may upload and import as a new session, as anyone may create one. The id is the server's own; only the admin token names one (`sessionId`).
- `replace` takes the host or an admin of the session the socket is in, or the admin token with `sessionId`. Anyone else gets `forbidden`.
- Limits: one upload per connection, a new `i: 0` starts over, chunks out of order answer `import-bad-chunk`. Two uploads on the whole server at once for callers with standing (this machine, the admin token, a host), one more for the others (`import-busy`). One upload start per 3 s per connection, and one per 10 s per address for a socket from another machine that hosts nothing (`import-rate-limited`). From another machine a new session counts as a create (240 a minute per address, `rate-limited`). `storage-full` and `server-full` apply, and for a new session `server-locked` and `not-listed` (see [Who may come in](#lock-and-allow-list)).
- The whole file is parsed and checked off the server's lock, at the last chunk and again at the commit (the densest 23 MB export takes about 2 s): other clients are answered meanwhile. A second `commit` on the same connection while the first is read answers `import-busy`; a `cancel` meanwhile wins (`nothing-staged`).
- An idle upload goes after 60 s, an inspected file nobody commits after 10 min. A refused commit keeps the file, so a refused `replace` can still become `new`.
- Errors of the upload: `import-bad-chunk`, `import-bad-size`, `import-bad-sha`, `too-large`, `import-busy`, `import-rate-limited`, `storage-full`, `bad-json` and those of the archive check. Of the commit: `nothing-staged`, `replace-needs-flag`, `forbidden`, `unknown-session`, `bad-client-id`, `bad-request` and those of the import.

<a id="http-import"></a>

#### Inspect and import over HTTP, without the admin token

The app speaks HTTP only. Two routes do what `session.import` does, one request each, with the same answers. The
limits are their own (below): a body is up to 32 MB, the wrapper included, and the archive in it up to 24 MB. The body is the file, or `{ archive, title?, visibility?, clientId?, name?, sessionId?, replace?, token? }`.

| Call | Answer |
|---|---|
| `POST /v1/session/import/inspect` | the inspect answer above, without `staged`; nothing is kept |
| `POST /v1/session/import` | a new session: the import answer, with `host`, `hostId`, `creatorToken` and, with `clientId`, `resumeToken` |
| `POST /v1/session/import` with `replace: true` (or `?replace=1`) and `sessionId` | a replace, by the host or an admin of that session: `clientId` and `token` (its resume token) in the body, or `x-eem-client` and `x-eem-token` as for the export; or the admin token |

- The new session's id is the server's own unless the caller is the server's machine or holds the admin token (as
  `POST /v1/session`). From another machine it counts as a create (240 a minute per address, `rate-limited`).
- A replace by a caller that does not prove it is a member answers `404 unknown-session`, the answer for an id that
  does not exist; a member that is not host or admin gets `403 forbidden`.
- Before the body is read, for a caller on another machine without the admin token: two such requests read at once on
  the whole server (`503 import-busy`, the slot comes back when the request ends), and one inspect and one import per
  10 s per address (`429 import-rate-limited`). For everyone, `507 storage-full` for an import once the data cap is
  reached.
- Status: 200, 400 (`bad-json`, archive check, `bad-client-id`, `bad-request`), 403, 404, 409 (`session-exists`,
  `world-mismatch`, `code-disabled`, `moved`, `moving`, `no-trash`), 413, 429, 500 (`trash-failed`: the old content
  could not be moved, nothing was replaced), 503 (`server-full`, `import-busy`), 507.

??? info "Archive shape and import answers"
    File: `{ v: 1, kind: "eem.history", format: 1, exportedAt, generator, session, authors, branches, snapshots,
    ops, stats: { ops, entities, branches, snapshots, headDigest, headRevision }, statesOmitted? }`.

    Since 0.7 `session` may also carry `requiredMods` (rows as in the session settings) and `enforceMods: true`, only
    when the session has them. Older readers ignore them.

    Import answers `{ ok: true, sessionId, code, title, revision, ops, branches, snapshots, authors, replaced, host, hostId, creatorToken?, resumeToken?, previous? }` or
    `{ ok: false, error, message }`, with `error` one of `bad-json`, `bad-archive`, `bad-version`, `bad-author`,
    `bad-branch`, `bad-op`, `bad-snapshot`, `digest-mismatch`, `needs-base`, `too-large`, `session-exists`,
    `bad-session-id`, `server-full`, `storage-full`, and for a replace `world-mismatch`, `code-disabled`, `moved`,
    `moving`, `no-trash`, `bad-world`, `unknown-session`. `message` names the entry at fault (operation number, branch,
    snapshot) and why.

    `dropped: { ops, branches }` (0.7.1) is there when operations were left out: they belong to branches the file does
    not list, deleted before the export. 0.6 and 0.7.0 wrote such operations, then refused their own file with `bad-op`.
    An export now leaves them out. An operation whose branch is unknown for any other reason is still refused.
