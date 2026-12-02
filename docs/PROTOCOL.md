# Protocol v1

The wire protocol between the Eden client (addon + extension), the EEM app and the server.

Transport: WebSocket text frames, one JSON object per frame. The HTTP fallback
(`POST /v1/send`, `GET /v1/poll`) uses the same JSON envelope. Every message is
`{ "v": 1, "kind": "<kind>", ... }`.

- Unknown fields are ignored.
- An unknown `kind` is answered `error { code: "unknown-kind" }`.
- A `v` other than 1 is answered `error { code: "version-mismatch" }`.
- A message nested deeper than 32 levels is refused with `too-deep` before anything else is read.

The client kinds are listed in `CLIENT_KINDS` and the op types in `OP_TYPES`, both in
`server/src/protocol.ts`.

## Versions and compatibility

| Identifier | Source | Rule |
|---|---|---|
| `PROTOCOL_VERSION` (`v`) | `server/src/protocol.ts` | must be `1` |
| `EEM_VERSION` | `server/src/protocol.ts` | same value as the addon `versionStr` in `addon/config.cpp` |
| `eemVersion` | sent on `session.create` / `session.join` | major must equal the server major, else `incompatible-eem`; absent or empty is accepted |
| `armaVersion` | sent on join | informational; mixed builds set `armaMismatch: true` and `armaVersions` on `session.state` |
| Node | `server/package.json` `engines` | `>= 22.18` (type stripping, see `AGENTS.md` section 3) |

Minor and patch differences of `eemVersion` are informational. The server major gate fails for
everyone when the addon and server majors drift apart, so both versions move together.

### Evolution rules

- Within v1 every change is additive: new kinds, new op types, new optional fields.
- Removing or renaming a kind or a field needs `v: 2`.
- A client ignores op types it does not know for rendering but still advances `lastApplied` past them. The server folds unknown op types as no-ops (`snapshots.ts`).

## Sessions

### Create, join, leave

```json
{ "v": 1, "kind": "session.join", "sessionId": "sess_abc", "clientId": "cli_...",
  "name": "Alice", "role": "editor", "since": 152 }
```

- `session.create { sessionId?, password?, maxPlayers?, settings? }` answers `session.created { ok: true, sessionId, code, creatorToken, resumeToken }` and `session.state`. The creator is host.
- `session.join { sessionId | code, clientId, name, password?, role?, eemVersion?, armaVersion?, mods?, world?, detached?, since?, resumeToken?, caps? }` answers `session.state` (snapshot and catch-up ops) or `resync.required`, and broadcasts `lobby.state`.
- `since` is the last revision the client holds (0 = needs the full state).
- `sessionId` matches `^[A-Za-z0-9_-]{1,64}$`; `clientId` is at most 64 printable characters (`bad-session-id`, `bad-client-id`).
- A joiner may ask for `viewer`. Any other requested role is ignored: the joiner is `editor`, or `host` when it opens an empty session. A rejoin keeps its stored role.
- `session.leave` removes the member and broadcasts `lobby.state`. A closed socket keeps the record (`connected: false`) for reconnection.
- `session.close` (host only) drops every member and deletes the session.
- `caps` lists capabilities the client understands (`frag`, `presence-delta`, `mfile`). Unknown capabilities are ignored.

### Join codes and passwords

- A 6-character code is assigned on creation, from `[A-Z2-9]` without `0 O 1 I L`.
- Unknown code: `bad-code`. Wrong password: `wrong-password`. Full session: `session-full` (`detail: "max N players"`). A rejoining `clientId` does not take a slot.
- Passwords are stored as a salt and `sha256(salt::password)` and never leave the server (`hasPassword` only).
- Failed password and code guesses are limited per source (`rate-limited`).
- `--require-password` on the server refuses `session.create` without a password (`password-required`).

### Session metadata

`session.create` accepts, at the top level or in `settings` (`settings` wins): `title`,
`visibility` (`public` | `private`), `password`, `maxPlayers`, `world` (at most 64 printable
characters), `requiredMods: [{ mod, classes }]` (`name` is accepted for `mod`; at most 128),
`allowInit`, `strictLocks`. `session.state.settings`, `lobby.state` and the `session.list` rows carry
`title`, `visibility`, `world` and `requiredMods`, so a client can decide before joining.

### Mission file name

`session.state` also carries `missionFile: { name, world, fromHost }`, the folder name every member
saves its local copy under (`<name>.<world>`):

- `fromHost: true`: the mission the host or an admin announced with `mfile.mission`.
- `fromHost: false`: a slug of the session title (or id): ASCII letters, digits, `_` and `-` kept, space or `.` becomes `_`, anything else dropped, runs of `_` collapsed, `_` and `-` trimmed, at most 40 characters, never empty (`eem_mission`); a Windows reserved name gets `_mission` appended. Shared vectors: `tests/fixtures/mission_slug.json` (server `missionSlug`, addon `fn_missionSlug`).
- `world` is the announced mission's terrain, else the session's.

`session.state` also carries `serverEmbedded: boolean` (0.6.0): true when the server runs inside the
host's game (started by the extension with `EEM_EMBEDDED=1`, `ServerOpts.embedded`). Such a server
stops with the host's game.

### Host leaving (0.6.0)

`session.closed { sessionId, reason, kept? }` is sent to the members of a session:

| `reason` | when | `kept` |
|---|---|---|
| `host closed the session` | the host sent `session.close`; the session is deleted | absent |
| `host-left` | embedded server only: the host (local peer) sent `session.leave`; the others' membership ends, the session stays on disk | `true` |
| `server-stopping` | the server's `close()` (SIGINT / SIGTERM); sent about 150 ms before the sockets drop | `true` |

On a dedicated or LAN server the host's `session.leave` closes nothing. The extension's `server.stop`
sends the host's `session.leave` first when that game is joined to its own server (bounded wait about
1 s). A game that exits kills the server with no notice (Job object): members then fall back on a 20 s
watch of the socket (`fn_hostGoneWatch`, embedded sessions only).

### Terrain check and detached members

- A joiner that states `world` is checked: a mismatch is refused with `error { code: "world-mismatch", detail, world, requiredMods }`. A joiner without `world` is not checked. The server remembers the last stated `world` per member (at most 48 characters).
- `detached: true` on `session.join` ("Stay here" in the panel) skips the terrain check and mod enforcement. It is honoured only for an existing session. Password and capacity still apply.
- A detached member gets `session.state` with no snapshot and no ops, plus `detached: true` and `you.detached: true`. `clients[]` entries mark detached members.
- A detached member is refused everything that changes or describes the mission: `op.submit` gets `op.rejected { code: "detached" }`; `live.update`, `lock.*`, `sync.*`, `snapshot.*`, `branch.*`, `session.revert`, `test.*`, `ping.add` and `mfile.*` get `error { code: "detached" }`.
- It never receives `op.broadcast`, `live.state`, `branch.state`, `snapshot.state`, `resync.required`, `lock.state`, `test.started` or `mfile.*`. It keeps `presence.state`, `lobby.state`, `session.closed`, `kicked` and the activity feed.
- Only a fresh `session.join` changes the flag.

### Mods and official DLC

- Clients report `mods: [{ name, version? }]`. Names are compared case-insensitively, after trimming and removing a leading `@`.
- A session lists `requiredMods`. Missing mods are reported in `session.state.missingMods`; with `enforceMods` the join is refused with `missing-mods` and the missing list (`{ name, version, workshopId }[]`).
- Official Bohemia DLC is never required content: `a3`, `arma 3`, `arma3`, `curator`, `kart`, `heli`, `mark`, `expansion`, `jets`, `argo`, `orange`, `tacops`, `tank`, `enoch`, `contact`, `aow`, `dlcbundle`, `dlcbundle2` are dropped by `sanitizeSettings`, by the session loader and by the missing-content check. Creator DLC (`gm`, `vn`, `csla`, `ws`, `spe`, `ef`, `rf`) stays a required mod. The addon applies the same list in `fn_classMod`.

### Listing

`GET /v1/sessions` and `session.list` show public sessions. Private sessions, and sessions with nobody
connected past a 60 s grace, are listed only to:

- the admin token (`GET /v1/sessions?all=1` with `x-eem-admin`);
- the session's creator, by `creatorToken` (256 bits, only its hash is stored), sent as the `x-eem-creator` header or as `creatorToken` on `session.list`;
- a member of that private session.

The join code is never part of a listing.

### Roles and permissions

Roles: `host`, `admin`, `editor`, `viewer`. The first member of a session is host.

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
| `test.start` | yes | yes | no | no |
| `session.close` | yes | no | no | no |
| merge into `main` | yes | yes | no | no |

`lobby.settings { permissions: { edit?, undo?, save?, restore?, test?, lock? } }` sets what an editor
may do. Defaults: everything `true` except `restore`.

- Host handoff: `lobby.role { clientId, role: "host" }` (host only); the old host becomes `admin`.
- When the host leaves, the earliest connected admin is promoted, else the earliest member.
- Errors: `role-denied`, `bad-role`, `unknown-client`, `lobby-denied`, `op-denied`.
- `lobby.update { ready?, name?, color? }` broadcasts `lobby.state { sessionId, hostId, settings, maxPlayers, clients[{ clientId, name, role, ready, connected, lastSeen }], testProposal? }`. It never carries password material.

### Multiplayer test flow

1. `test.propose { mode: "mp-preview", joinHint? }`: the server saves a `test-autosave` snapshot and sends `test.proposal { proposalId, ..., snapshotRev }`.
2. `test.vote { proposalId, accept }` answers `test.tally { accept[], decline[] }`.
3. `test.start { proposalId }` (host or admin, else `test-denied`) saves a `test-start` snapshot and sends `test.started { ..., accepted[], snapshotRev }`.
4. Back in Eden, `test.return { since }` replays the `op.broadcast` tail, or `resync.required`.

Errors: `unknown-proposal`, `bad-test-mode`, `test-denied`.

## Identity and resume token

The server binds a connection to a `clientId` only through a successful `session.join` or
`session.create`. Nothing in a message body confers identity: every op is stamped with the identity
of the connection, and a session-scoped message from a connection that has not joined is answered
`error { code: "not-joined" }`.

- The first join of a `clientId` returns a random `resumeToken` (256 bits, hex) in `session.created.resumeToken` and `session.state.you.resumeToken`. Only its hash is stored. It appears in no broadcast.
- Sending `resumeToken` on `session.join` re-adopts the `clientId`. The previous connection gets `error { code: "replaced" }` and is closed.
- A valid token for a `clientId` that still has a record skips the session password. A member that left or was kicked has no record and needs the password again.
- A second `session.join` on the connection that already holds the slot is answered like a reconnect (`session.state` with the ops after `since`). The addon uses it after an Eden preview and for Rejoin.
- Without a token, a new `clientId` joins normally. An existing connected `clientId` is refused (`clientid-in-use`), a wrong token is refused (`bad-resume-token`), and a slot that holds a token or a host/admin role is refused (`resume-token-required`).
- `session.join` may carry `adminToken`. If it matches the server token, the slot is re-adopted even when a live socket holds it, and its resume token is rotated. With no admin token configured, a host/admin slot silent for 60 s may be reclaimed by a bare `clientId`.
- The token authorises `POST /v1/send` (`clientId` and `resumeToken` in the body, or the `x-eem-token` header; `401` otherwise, except for join, list, ping and `ui.query`) and `GET /v1/poll` on a session that is password-protected or not public (`clientId` and `token` query; `403` otherwise; rate limited per address, `429`).
- `client.join` (place a connected client into a session) needs the admin token, or with no server token, a caller that is host or admin of a session. It never reveals the code of a private session.

## Operations

### `op.submit`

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

- `revision` must be 0 (`op-revision-must-be-0`). The server stamps the next integer.
- `operationId`, `clientId`, `sessionId`, `type`, `entityId` and `timestamp` are required (`op-missing-*`).
- `baseRevision` is the client's `lastApplied` when the edit was captured (conflict detection).
- `batch` (optional, at most 64 characters) groups every op of one user action, for undo and redo.
- The server stores only the known fields: `operationId, clientId, sessionId, entityId, type, payload, timestamp, baseRevision, branch, batch`.

The server answers the submitter `op.ack { operationId, revision }` and sends everyone on the branch
`op.broadcast` (same envelope, `revision > 0`), which also carries:

- `by: { clientId, name, color }`;
- `prev`: the previous revision on the same branch. Revisions are shared by all branches, so a client applies an op when `prev` is at or below its watermark and parks it otherwise. Without `prev`, it falls back to `revision == lastApplied + 1`;
- `synth: true` when the server generated the op (merge, revert, restore, mission replace) under the requester's `clientId`. The requester applies it like anyone else. Conflict detection skips it.

### Op types

| `type` | `payload` | Notes |
|---|---|---|
| `entity.create` | `{ kind, class, position, rotation?, attrs?, group?, wpIndex?, mod? }` | `kind` is `Object`, `Group`, `Trigger`, `Waypoint`, `Marker`, `Logic` or `Comment`; `entityId` is a new UUID from the originator |
| `entity.delete` | `{}` or a short list (at most 16 keys or items, nesting 4) | idempotent |
| `entity.transform` | `{ position?, rotation?, scale?, wpIndex? }` | any subset |
| `entity.attribute` | `{ key, value }` | verbatim 3DEN attribute name |
| `entity.type` | `{ objectType?, logicType?, waypointType? }` | side or type swap; see below |
| `connection.add` / `connection.remove` | `{ connection, from, to }` | `connection` is `Sync`, `Group`, `TriggerOwner`, `WaypointActivation` or `RandomStart`; parked while an endpoint is unknown |
| `mission.attribute` | `{ section, key, value }` | any `Cfg3DEN >> Mission` section except `Preferences`; last writer wins per `section.key` |
| `undo.inverse` | `{ undoes, inverseOf }` | collaborative undo, see [CONFLICTS.md](CONFLICTS.md) |

- `entity.create` carries the full initial `attrs`, so a remote apply is one `collect3DENHistory` step.
- `Group`: class is the side as text, zero position and rotation. `Waypoint`: class is the waypoint type. `Marker`: class is the marker type, rotation `[0,0,direction]`. Membership is a `Group` connection (unit or waypoint to group).
- `entity.type`: `waypointType` folds into the waypoint class; a non-empty `objectType` (not on a waypoint) or `logicType` (on a Logic) also replaces the folded `class`.
- `mission.attribute` `value` is a scalar or an array of plain data, nested at most 7 deep, at most 6000 values.
- `mod` (at most 64 printable characters) is the `configSourceMod` of the class, `''` for vanilla. The server relays and stores it and trusts it for nothing else. A client that lacks the class parks the entity; later ops for that UUID apply to the parked record.

### Attribute namespaces

| Key | Content | Limits |
|---|---|---|
| `name`, `description`, `init`, ... | the core Eden attributes | |
| `x.<name>` | Eden attributes beyond the core ones (`x.groupID`, `x.text`, `x.size2`, ...) | key `^x\.[A-Za-z0-9_]{1,48}$`; boolean, finite number below 1e9, string up to 20000 (list element up to 200), or a flat list of at most 8 of those |
| `a.<name>` | any other Eden attribute, vanilla or modded (`a.unitLoadout`, `a.ammoBox`, module settings) | key `^a\.[A-Za-z0-9_]{1,64}$`; boolean, finite number below 1e12, string up to 20000, or arrays nested up to 7 deep with at most 6000 values |

- `a._layer` is the layer name.
- `x.leader` on a group is the UUID of its leader. A receiver retries for up to 60 s until the unit is a member of the group.
- `x.crew` on a unit is its vehicle seat: `[vehicleUuid, role, cargoIndex, turretPath]`, `role` one of `driver`, `commander`, `gunner`, `turret`, `cargo`; `["", "", -1, ""]` means not in a vehicle.
- Neither `x.*` nor `a.*` is in the convergence digest.

### Code gate

The session setting `allowInit` (host only, via `session.create` or `lobby.settings`) controls SQF
text. Default: on for a private session, off for a public one. While it is off the server refuses an
op that carries code (`init`, and `x.` / `a.` keys whose name contains init, condition, onActivation,
onDeactivation, statement, script, expression, code) with `op.rejected { code: "code-disabled" }`.
Clients apply the same rule. With it on, any member's SQF runs on every machine that previews the
mission.

### Waypoint route order

- `wpIndex` (integer 0..9999, else `op-bad-payload`) on `entity.create` of a `Waypoint` is the position in the route of `payload.group` the author saw. Absent or past the end means append.
- Before storing a waypoint create, or an `entity.transform` carrying `wpIndex`, the server folds the group's waypoints and replaces `wpIndex` with the rank the waypoint has at that revision (also inside `undo.inverse`). Every client, the late joiner and `sync.full` see the same rank. The scan is skipped on a log longer than 50000 ops, an unknown branch or an unknown waypoint.
- A reorder is `entity.transform { wpIndex }`. A delete closes the gap.
- Route order is not in the convergence digest.

### Undo of a delete

The inverse `entity.create` built by an undo may carry `group`, `wpIndex` and the `a.*` attributes the
entity held. Same keys and bounds as a normal create.

### Validation and limits

| Limit | Value | Error |
|---|---|---|
| WebSocket message (fragmented messages reassembled) | 1 MiB | close `1009` |
| HTTP body | 256 KiB | `413` |
| One op (JSON text, `MAX_OP_JSON`) | 96 KiB | `op-too-large` |
| Messages per connection | 200/s, burst 1500 | `rate-limited`, then close |
| Sessions per server | 1000 (`--max-sessions`, `EEM_MAX_SESSIONS`) | `server-full` |
| Branches per session | 32 | `too-many-branches` |
| Members per session | server default 128, ceiling 256; session default 16 | `session-full` |
| Snapshots per session | 10, oldest dropped | |
| `sync.request` range | 200 ops | `resync.required` |

- Positions and rotations are 3 finite numbers; ids at most 64 characters; attribute and connection names at most 128; at most 160 attrs per create; payload nesting at most 12.
- Errors: `op-bad-position`, `op-bad-rotation`, `op-bad-attrs`, `op-bad-payload`, `op-bad-inverse`, `op-bad-entityId`, `op-too-long-*`.
- `undo.inverse` wraps exactly one non-`undo.inverse` op on the same `entityId`, needs the `undo` and `edit` permissions and may only invert an op of the same caller (`op-denied`).
- `__proto__`, `constructor` and `prototype` are refused as ids and keys. Folded state lives in prototype-less maps, so `toString` or `hasOwnProperty` are ordinary ids.
- The server pings every 30 s and drops a connection silent for 75 s.
- Browser requests with a foreign `Origin` are refused (`403`, WebSocket upgrade included).

## Sync and snapshots

| Client | Server answer |
|---|---|
| `sync.request { since }` | `op.broadcast` for `(since, head]`, or `resync.required` past 200 ops |
| `snapshot.request` | `snapshot.state` |
| `snapshot.create { label? }` | `snapshot.saved { revision, label, digest, at }` to everyone |
| `snapshot.list` | `snapshot.list { head, snapshots: [{ revision, createdAt, at, label, author, digest }] }` |
| `snapshot.diff { id or revision }` | `snapshot.diffState { diff, counts, lines[], identical }`, read-only |
| `snapshot.restore { id or revision }` | see below |
| `sync.verify { revision, digest, attrs? }` | `sync.ok { revision }` or `sync.mismatch { revision, expected }` |
| `sync.digests { revision?, offset?, limit?, attrs? }` | `sync.digests.page { revision, offset, total, entries: [{ id, d }], done }` |
| `sync.entities { revision?, ids }` | `sync.entities.page { revision, entities, absent }` |
| `sync.full` | `sync.full.state { revision, branch, state: { entities, connections, mission } }` |

- `snapshot.state.revision` is the revision of the payload. Apply it, then the `op.broadcast` tail. `restore: true` (a requester-only rewind, `mode: "local"`) keeps `revision` at the head.
- `snapshot.restore` saves the head as a `pre-restore` snapshot, appends and broadcasts the ops that turn the head into the snapshot, then sends `snapshot.restored { applied, verified }` to everyone.
- `at` is `"YYYY-MM-DD HH:MM"` UTC: a game client reads numbers as 32-bit floats and cannot show `createdAt`.
- `sync.digests`: `limit` at most 500; one walk from offset 0 per client per 5 s (`heal-rate-limited`). `sync.entities`: at most 50 ids. `sync.full`: at least 2 s between requests (`resync-rate-limited`).

### Convergence digest

Both sides fold the state to the same canonical string and compare DJB2 hex digests.

| Field | Server (`snapshots.ts` `entityLine`) | Eden client (`fn_healLine`, `fn_stateDigest`) |
|---|---|---|
| order | live entities sorted by UUID, `;`-joined, then `#`, then the connections | same |
| `id`, `kind` | as folded | UUID, kind of the category index |
| `class` | effective class after `entity.type`; a waypoint's class is its `waypointType` | `itemClass` read back from Eden |
| `posMilli`, `rotMilli` | integer thousandths, `,`-joined: `Math.fround(x).toFixed(3)`, sign kept, dot removed, leading zeros stripped, `-0` written `0` | the same text from `x toFixed 3` (`fn_milliStr`) |
| attributes | `k=` + `JSON.stringify(v)`, keys sorted; `init`, `x.*`, `a.*` excluded; only the `attrs` keys when given | `name` and `description` when not `[]`, `k=` + `fn_digestJson` |
| connections | `type\|from\|to`, sorted, no revision | same (`fn_connKey`) |
| hash | DJB2-32, lowercase hex8, over UTF-16 code units | `fn_djb2hex`, over `toArray` |

- Clients write positions and rotations with exactly 3 decimals (`fn_vecToJson`, `fn_fixed3`), so both sides hold the same float32. `tests/digest_canon.test.ts` checks 20000 values up to 100 km.
- `init` is excluded because a peer with `EEM_allowInit` off refuses it. Mission attributes, route order and vehicle seats are excluded.
- A mismatch warns and suggests a heal or restore. It never wipes a live mission.

## Presence, locks, live edits, pings

### `presence.update`

```json
{ "v": 1, "kind": "presence.update", "camera": [[0,0,0],[0,1,0]],
  "selection": ["ent_8f2e91ab"], "editing": "ent_8f2e91ab",
  "color": "#a1b2c3", "name": "Alice" }
```

- At most 4 Hz, sent on change and immediately on a selection change.
- `selection` at most 64 ids. `color` is `#rrggbb`, `#rrggbbaa` or a legacy `[r,g,b]` in 0..1; anything else keeps the previous colour. `name` has control characters stripped and whitespace collapsed; a rename is fanned out at once and persisted. An absent field keeps its last value.
- The server relays `presence.state { clients: [{ clientId, name, color, camera, selection, editing, role, branch }], seq? }`, throttled, with a heartbeat every 1.5 s.
- With `caps: ["presence-delta"]` a client gets `presence.delta { seq, base, clients, gone, branch?, sessionId? }`: apply it when the table is at `base`, upsert `clients`, remove `gone`, move to `seq`. A full `presence.state` is sent when the chain may be broken and every 20th tick.

### Locks

- `lock.request` / `lock.release { entityId }` answer `lock.state` to the session when the table changes. `lock.request` needs the `lock` permission. A request for an entity held by someone else gets `lock.denied { entityId, holder }`.
- At most 64 locks per client. A lock expires 30 s after its holder was last heard from.
- The server takes a soft lock on a member's first accepted `entity.*` edit of a free entity on main, refreshes it on each edit, and releases it when idle (15 s), on `lock.release` or on disconnect. `lock.release` with an empty `entityId` releases all of the caller's locks. An explicit `lock.request` by the holder pins it (`soft: false`). Entries carry `name`, `color`, `soft`.
- Locks are advisory: an op on a locked entity is applied and its author gets `lock.warning { entityId, holder, holderName, color }`. With `strictLocks: true` (host only) the op is refused: `op.rejected { code: "entity-locked", holder, holderName }`.
- A lock held on another branch neither warns nor rejects.

### Conflict notice

`op.ack` carries `conflict: <withRevision>` when the op arrived behind a concurrent one. The author of
the overridden op gets `op.overridden { entityId, type, yourOperationId, yourRevision, by, byName,
byColor, revision, newType }`, at most once per entity per 1.5 s.

### `live.update`

While a user drags, rotates or scales, the client sends at most 10 Hz:
`live.update { sessionId, items: [{ entityId, pos, rot }], phase: "drag" | "end" }` (at most 32 items).

- Needs membership (`not-joined`) and the `edit` right (`op-denied`). Unknown phase: `live-bad-phase`; empty `drag`: `live-bad-payload`. Values are finite, at most 100000 in absolute value. `drag` frames closer than about 100 ms are dropped; `end` never is.
- Relayed to the other members of the sender's branch as `live.state { sessionId, clientId, name, color, items, phase, branch }`. Nothing is stored. The real `entity.transform` follows as an op.

### `ping.add`

`ping.add { sessionId, pos: [x,y,z], pingKind?: "attention" | "here" | "danger" | "go" | "question" }`

- Errors to the sender: `ping-bad-pos`, `ping-bad-kind`, `ping-rate-limited` (more than 1 per second), `ping-too-many` (more than 5 in 8 s).
- Relayed to every member of the sender's branch, the sender included: `ping.state { sessionId, clientId, name, color, pos, pingKind, ttl: 8000, branch }`. Nothing is stored. A client keeps at most 5 pings per member and 40 in all.

## Branches and history

Branch, diff, revert and merge frames are described in [BRANCHES.md](BRANCHES.md).

| Panel action | Frame | Answer |
|---|---|---|
| create | `branch.create { name, from? }` | `branch.list`, `branch.state` |
| switch | `branch.switch { name }` | `branch.state` |
| merge | `branch.merge { from, into?, strategy: "fail" \| "ours" \| "theirs" }` (`into` defaults to `main`) | `branch.merged { from, into, strategy, applied, conflicts[], conflictedEntities[], report[], summary, fileConflicts? }`, or `branch.mergeFailed` for `fail` with conflicts |
| delete | `branch.delete { name }` (author or host/admin; not `main`, not a branch with children) | `branch.deleted`; members on it fall back to `main` |

Errors: `unknown-branch`, `role-denied`, `bad-merge`, `already-merged`, `branch-has-children`,
`cannot-delete-main`, `no-snapshot`.

Members on different branches:

- `presence.state.clients[].branch` comes from the server record, never from `presence.update`.
- `op.broadcast`, `live.state` and `ping.state` go to members of the same branch. A member that switches away mid-drag sends an empty `live.state` `end` to its old branch.
- `/admin/api/branch`, `/admin/api/snapshot/restore` and `/admin/api/snapshot/diff` accept `clientId` to act as that member.

## Mission replace

`mission.replace { sessionId, world?, name?, requiredMods?, reqId? }` makes the mission open in the
requester's Eden the session's mission. Host or admin only, also when detached.

1. The head of the requester's branch is saved as a snapshot labelled `pre-replace: <name>`.
2. Every entity and link of that branch is deleted with synthesised ops, broadcast to the branch except the requester. Mission attributes are kept.
3. When `world` differs from the session terrain (main only), the session moves: `world`, `map` and `requiredMods` are replaced, and every member whose last stated `world` differs is detached before any op is sent.
4. The requester sends the new mission as ordinary `entity.create` ops.

Everyone, detached members included, gets `mission.replaced { sessionId, branch, head, world,
worldChanged, name, requiredMods, snapshotId, snapshotRevision, deleted, by, byName, reqId?,
detached? }`.

Errors: `op-denied`, `bad-world` (not 1-48 of `[A-Za-z0-9_-]`), `bad-branch` (terrain change off
main), `rate-limited` (one per session per 3 s), `resync-required`. `name` is cut to 120 characters.

## Mission files

The extension syncs the files of the saved mission folder. `mission.sqm`, `*.sqm`, `*.bak` and
`*.biedi` never travel: Eden rewrites `mission.sqm` on every save, and its content already travels as
ops. Files are not ops: they are not in the op log, the undo stack or the digest, and `MAX_OP_JSON`
does not apply. SQF only sees short local `mfile.note` summaries.

### Capability

- The extension adds `"mfile"` to `caps` on `session.join` / `session.create`. Only peers with the capability get `mfile.*` frames, which are never fragmented.
- A server that supports files adds `features: ["mfile"]` to `session.state` and `session.created`.

### Paths

A path is relative, POSIX, 1-200 characters, 1-8 segments. Each segment matches `[A-Za-z0-9 _.-]+`,
does not start with `.` or a space, does not end with `.` or a space, and is not a Windows reserved
name. Paths compare case-insensitively; a path cannot be both a file and a folder. Errors:
`mfile-bad-path`, `mfile-excluded`, `mfile-bad-ext`. Shared vectors: `tests/mfile_paths.json`.

| Group | Extensions | Gate |
|---|---|---|
| code | `.sqf .sqs .fsm .ext .hpp .h .cpp .inc .cfg .sqfc` | `allowInit` on (`mfile-code-off`) |
| text | `.xml .txt .csv .json .html` | always |
| media | `.paa .jpg .jpeg .png .ogg .wss .wav .rtm` | always |

Anything else is refused, `.p3d` included. Code and text files (except `.sqfc`) merge line by line;
the rest is binary.

One `.sqm` is accepted (0.6.0): `eem_reference/mission_reference.sqm`, the reference copy (a complete
member's `mission.sqm`, in a folder Eden never loads). It is a whole file: a put always fast-forwards
(the last writer wins, a stale `baseSha` included), never a conflict or a sibling; in a branch merge
the newer side wins and a deletion never does. Every other `.sqm` (the working `mission.sqm` included)
stays `mfile-excluded`; the per-file cap applies.

### Limits

Per branch: a file at most 8 MiB (`mfile-too-large`), at most 512 live files (`mfile-too-many`), at
most 64 MiB of live content (`mfile-quota`). One chunk carries at most 128 KiB of raw bytes. The last
20 versions of each path are kept. Only `host`, `admin` and an `editor` with `edit` may write
(`mfile-denied`).

### Frames

| Client | Fields | Answer |
|---|---|---|
| `mfile.mission` | `name, world` | `mfile.manifest`; host or admin; `mfile-mission-locked` when live files of another mission exist. 0.6.0: a member with `edit` (editor) may announce too, but only while nothing is announced and only `session.state.missionFile.name` on the session's terrain (case-insensitive; else `mfile-not-session-name`); re-announcing the locked name is accepted; a viewer gets `mfile-denied`; any other name once a mission is announced gets `mfile-mission-locked` |
| `mfile.put` | `path, sha256, size, baseSha, enc: "base64" \| "utf8", i, n, data` | `mfile.ack` per chunk, the last with `done, rev, sha256, merged?, conflicted?`; `mfile.changed` to the branch |
| `mfile.del` | `path, baseSha` | `mfile.ack { done, rev, deleted }`, `mfile.changed` |
| `mfile.get` | `path, sha256?, i` | `mfile.data { path, sha256, size, i, n, data }`, one chunk per request |
| `mfile.resolve` | `path, choice: "ours" \| "theirs" \| "both"` | new version, `mfile.changed` |
| `mfile.list` | | `mfile.manifest` |

- One upload in flight per connection; a new `i: 0` replaces it; 60 s without a chunk drops it. The server recomputes the SHA-256 and refuses a mismatch (`mfile-bad-sha`).
- `mfile.manifest { sessionId, branch, mission, allowCode, limits, files }` is sent on join, on `mfile.list`, on branch switch or merge, on a restore or revert that touched files, on an `allowInit` change and when the mission is set.
- An entry is `{ path, sha256, size, rev, by, byName, at, code, mergeable, deleted?, conflicted?, conflictWith?, conflictOf? }`. `rev` is a per-session file revision. The last 64 tombstones are listed.
- `mfile.refused { path, code, detail }` reports a refusal.

### Conflicts

Each `put` carries `baseSha`, the version the client last synced (`""` for a new file).

- Current equals `baseSha`: fast-forward.
- Mergeable file: three-way line merge. Clean: one version with both changes (`merged: true`). Overlapping edits: a conflicted version with git markers, `conflicted: true, conflictWith: [a, b]`. The result keeps the line endings of the server version. Texts over 1 MiB or 20000 lines are binary.
- Binary file: the current version stays; the incoming one is stored as `<name>.conflict-<author>-<rev>.<ext>` (`conflictOf`).
- Delete against modify: the modified version is kept, flagged conflicted.
- A conflicted file stays flagged until a version without markers arrives or `mfile.resolve` is sent (`ours` = server version before the conflicting write, `theirs` = the incoming one, `both` = both sides of every hunk). Both sides stay in the history; the extension keeps a local backup.

### Branches, snapshots, revert

Each branch has its own file table. `branch.create` forks it; `branch.switch` answers with that
branch's manifest; `branch.merge` merges files with the same three-way merge (base = the fork point)
and reports `fileConflicts`. A snapshot records the main table; `snapshot.restore` brings the files of
the caller's branch back; `session.revert { to }` brings each file to its latest version at or before
`to` (`filesSkipped` counts the ones no longer in history).

### Folder binding

SQF sends `missionName`, `worldName`, `profileName`, `getMissionPath ""` and the host flag. The
extension tries the `getMissionPath` folder, then
`<Documents>\Arma 3[ - Other Profiles\<profile>]\{missions,mpmissions}\<name>.<world>`. It binds a
folder only if it exists, is not a reparse point, is named `<name>.<world>` and contains
`mission.sqm`. A member writes files only when its bound folder is the session's mission. Details:
`extension/EEM_EXTENSION_SPEC.md`, "Mission files".

## Panel queries and transport details

### `reqId`

Any client message may carry `reqId` (at most 32 characters of `[A-Za-z0-9_-]`). Every direct reply
and every `error` frame produced while handling that message repeats it. Fan-out frames never carry
it. An invalid value is dropped. `ui.query` uses its own integer `reqId`.

### `ui.query`

```json
{ "v": 1, "kind": "ui.query", "reqId": 7, "view": "status",
  "params": { "sessionId": "sess_abc", "limit": 80 } }
```

Answer: `ui.result { reqId, ok: true, data }` or `ui.result { reqId, ok: false, error }`.

| view | `data` |
|---|---|
| `status` | `{ serverVersion, protocol, sessionId, revision, clients: [{ clientId, name, color, role, branch, connected }] }` |
| `sessions` | same as `GET /v1/sessions` |
| `git` | same as `GET /admin/api/git` |
| `activity` | same as `GET /admin/api/activity` (`limit` 1..500) |
| `history` | `{ sessionId, revision, branches, branch, total, window, authors, entries, entity }` |
| `clients` | `{ sessionId, clients: [{ clientId, name, role, connected, branch, sessionId }] }`, host or admin only |

- `history` takes `params.branch`, `params.limit` (default 50, 1..200) and `params.entityId`. Entries are `{ revision, seq, branch, clientId, author, color, type, kind, entityId, text, at, conflict? }`, newest first; `kind` is `create|delete|move|edit|link|mission|undo|other`. `entity` holds at most 20 changes of `entityId`. The log walk is capped at 50000 ops.
- Errors: `bad-request`, `bad-view`, `unknown-session`, `unknown-branch`, `forbidden`. A non-member may query only a public session without a password.

### `frag`

A client with `caps: ["frag"]` receives any server frame longer than 7000 characters as
`frag { fragId, i, n, part }` frames. Concatenating `part` in `i` order gives the original JSON.
Fragments of different `fragId` may interleave.

### Activity

`GET /admin/api/activity` returns `entries` and `groups`: entries coalesced per author within 2 s
("Alice moved 3 objects").

## HTTP

- Admin routes (`/v1/client/join`, `GET /v1/sessions?all=1`, `/admin/api/*`) take the token in the `x-eem-admin` header. `?token=` still works and logs `http.deprecated_query_token`. With no admin token configured these routes are open to loopback only.
- `GET /v1/health` (and `/health`) returns `{ ok, v, sessions, mode, auth, serverVersion }`.

### History archive

One file holding a session's branches, saved versions and op log with authors and times:
`{ v: 1, kind: "eem.history", format: 1, exportedAt, generator, session, authors, branches,
snapshots, ops, stats: { ops, entities, branches, snapshots, headDigest, headRevision },
statesOmitted? }`.

- Authors are keys (`a1`, `a2`, ...) with a display name. No client id, token, join code, password or address is exported.
- Bounds: 200000 ops, 24 MB (refused with `too-large`, never cut; snapshot states are dropped first), 256 authors, 32 branches, 10 versions.
- Export: `GET /v1/session/<id>/export?format=json|md|html[&states=0]` with `x-eem-admin`, or as a member with `x-eem-client` and `x-eem-token`; one per second per session. Over WebSocket: `session.export { sessionId, format?, states? }` (one per 3 s) answers `session.exported { ok, format, filename, bytes, archive | text }`, or `{ ok: false, error: "too-large-for-ws", httpPath }` above 900 KB.
- Import: `POST /admin/api/import` (admin token, up to 32 MB) answers `{ ok: true, sessionId, code, title, revision, ops, branches, snapshots, authors }` or `{ ok: false, error, message }` (`bad-json`, `bad-archive`, `bad-version`, `bad-author`, `bad-branch`, `bad-op`, `bad-snapshot`, `digest-mismatch`, `needs-base`, `too-large`, `session-exists`, `bad-session-id`, `server-full`). The new session is private with no host and no password; imported authors are reserved members (`clientid-reserved`). The op log must fold to `stats.headDigest`.
