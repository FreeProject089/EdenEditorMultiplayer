# Protocol — EEM v1 (`protocolVersion: 1`)

Transport: WebSocket text frames, one JSON object per frame. HTTP fallback
(`POST /v1/send`, `GET /v1/poll`) uses the identical JSON envelope.
All messages: `{ "v": 1, "kind": "<kind>", ... }`. Unknown fields are ignored
(forward compatibility); unknown `kind` → `error { code: "unknown-kind" }`.
`protocolVersion`/`v` mismatch → `error { code: "version-mismatch" }`.

## Client → Server

### `session.create` / `session.join` / `session.leave`
```json
{ "v": 1, "kind": "session.join", "sessionId": "sess_abc", "clientId": "cli_...",
  "name": "Alice", "role": "editor", "since": 152 }
```
- `since`: last revision the client has (0 = needs full state).
- Server replies `session.state` (snapshot + catch-up ops) or `resync.required`.
- `resumeToken` (optional, additive): the secret returned by an earlier join of
  this `clientId`. See "Identity" below.
- `caps` (optional, additive): capabilities the client understands, e.g.
  `["frag"]`. May ride any message; unknown capabilities are ignored.
- `sessionId` must match `^[A-Za-z0-9_-]{1,64}$` and `clientId` is at most 64
  printable characters (`bad-session-id` / `bad-client-id`).
- A joiner may ask for a role of `viewer` (less), never for more: any other
  requested role is ignored and the joiner is an `editor` (or `host` when it
  opens an empty session).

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
- `revision` MUST be 0 from clients; server stamps the next integer.
- `baseRevision`: client's `lastApplied` when the edit was captured (conflict detection).
- `batch` (optional, additive): opaque id (at most 64 characters) shared by every op one user action produced. Clients use it to undo or redo the whole action; the server only relays it.

### `sync.request` `{ since }` → server replays `op.broadcast` for `(since, head]`
(capped: ranges > 200 ops get `resync.required` instead — storm dampening)
### `snapshot.request` → `snapshot.state`
### `snapshot.create { label? }` → `snapshot.saved { revision, label, digest }` (broadcast)
### `snapshot.list` → `snapshot.list { snapshots: [{ revision, createdAt, label, digest }] }` (ring of 10)
### `snapshot.restore { revision? }` → `snapshot.state { ..., restore: true }` (explicit wipe+rebuild, never automatic)
### `sync.verify { revision, digest, attrs? }` → `sync.ok { revision }` or `sync.mismatch { revision, expected }`

`attrs` (0.5.0, additive): the attribute keys the client digests, as in `sync.digests`. The Eden
client sends `["name", "description"]`; without it the server digests every attribute except
`init`, `x.*` and `a.*`, as before.

### `presence.update` (ephemeral, throttled ≤ 4 Hz):
```json
{ "v": 1, "kind": "presence.update", "clientId": "cli_alice",
  "selection": ["ent_8f2e91ab"], "camera": { "pos": [0,0,0], "dir": 0 },
  "editing": "ent_8f2e91ab",
  "color": "#a1b2c3", "name": "Alice" }
```
- `color` (optional): `"#rrggbb"` in any case (normalised to lower case, stored
  as an `[r,g,b]` triple snapped to 8-bit steps) or the older `[r,g,b]` array
  in 0..1. Anything else is ignored and the previous/default colour stays.
- `name` (optional, additive): a display-name change. Control characters are
  stripped, whitespace collapsed, at most 48 characters; an empty result is
  ignored. A rename is fanned out immediately (not throttled) and persisted.
### `lock.request` / `lock.release` `{ entityId }` → `lock.state` fan-out (soft locks)
- `lock.request` needs the `lock` permission (`op-denied` otherwise). A request
  for an entity held by someone else is answered with
  `lock.denied { entityId, holder }` to the requester only; `lock.state` is
  broadcast only when the table actually changed. At most 64 locks per client,
  `entityId` at most 64 chars. A lock expires 30 s after its holder was last
  heard from (`lock.request` refresh or any `presence.update`).
- Additive (desync-locks): `lock.state.locks[]` entries also carry `name`,
  `color` (`#rrggbb`) and `soft`. A **soft** lock is taken by the server itself
  on a client's first accepted `entity.*` edit of a free entity (main branch),
  refreshed by every later edit, and released when idle (`lockIdleMs`, default
  15 s), on `lock.release`, or on disconnect. `lock.release` with an empty
  `entityId` releases every lock the caller holds. An explicit `lock.request`
  by the holder pins a soft lock (`soft:false`).
- Locks are **advisory**: an `op.submit` on an entity held by someone else is
  applied and the submitter gets `lock.warning { entityId, holder, holderName,
  color }` (at most once per entity per 2 s). With the session setting
  `strictLocks: true` (additive, set by the host only via `session.create` /
  `lobby.settings`; non-hosts get `lobby-denied`) the op is refused instead:
  `op.rejected { operationId, entityId, code:"entity-locked", holder,
  holderName }`, no revision is taken.

### Conflict notice (additive)
- `op.ack` carries `conflict: <withRevision>` when the op arrived behind a
  concurrent one. The author of the **overridden** op receives
  `op.overridden { entityId, type, yourOperationId, yourRevision, by, byName,
  byColor, revision, newType }` (at most once per entity per 1.5 s).

### Desync heal (additive): `sync.digests`, `sync.entities`
- `sync.digests { revision?, offset?, limit?<=500, attrs? }` ->
  `sync.digests.page { revision, offset, total, entries:[{id,d}], done }`.
  `d` = DJB2 hex of the entity's canonical line (the substring `sync.verify`
  folds); `attrs` restricts the attribute part to those keys (the Eden client
  asks for `["name","description"]`, the only ones it baselines). A walk
  (offset 0) is limited to one per client per 5 s: `error heal-rate-limited`.
- `sync.entities { revision?, ids:[<=50] }` -> `sync.entities.page { revision,
  entities:[{entityId,kind,class,position,rotation,attrs}], absent:[ids] }`.
- The client compares per entity, fetches only the divergent ones and
  re-applies them locally without emitting ops. See `docs/SYNC.md`.

### `reqId` (optional correlation id, additive)
Any client message may carry `reqId`: a string of at most 32 characters from
`[A-Za-z0-9_-]`. Every **direct reply** and every **`error` frame** the server
produces while handling that message repeats it as `reqId` (`pong`, `op.ack`,
`session.created`, `session.state`, `branch.list`, `branch.state`,
`diff.state`, `snapshot.*`, `error`, ...). Fan-out frames (`op.broadcast`,
`presence.*`, `live.*`, `lobby.*`, `activity.*`, `kicked`) never carry it, and a
copy of a broadcast sent to other clients has none. A missing or invalid value
(wrong type, too long, other characters) is dropped silently: the frames then
have no `reqId`, exactly as before. The server attaches no meaning to the value.
`ui.query` keeps its own integer `reqId` (below). The in-game panel uses the id
to end only the action a refusal belongs to; without one (an older server) it
ends every pending action.

### `ui.query` (contract C1) → `ui.result`
Read-only views for the in-game panel.
```json
{ "v": 1, "kind": "ui.query", "reqId": 7, "view": "status",
  "params": { "sessionId": "sess_abc", "limit": 80 } }
```
`view` is one of `status`, `sessions`, `git`, `activity`, `history`, `clients`.
`params.sessionId` defaults to the caller's session; `limit` (activity) is
clamped to 1..500. Answer, always with the same `reqId`:
`{ "v": 1, "kind": "ui.result", "reqId": 7, "ok": true, "data": ... }` or
`{ "v": 1, "kind": "ui.result", "reqId": 7, "ok": false, "error": "<code>" }`.

| view | `data` |
|---|---|
| `status` | `{ serverVersion, protocol, sessionId, revision, clients: [{ clientId, name, color: [r,g,b], role }] }` |
| `sessions` | identical to `GET /v1/sessions`: `{ v, lobbies, server }` (public lobbies) |
| `git` | identical to `GET /admin/api/git`: `{ sessionId, revision, branches, snapshots, byBranch, players }` |
| `activity` | identical to `GET /admin/api/activity`: `{ sessionId, revision, total, entries, authors, presence }` |
| `history` | `{ sessionId, revision, branches, branch, total, window, authors, entries, entity }` (below) |
| `clients` | `{ sessionId, clients: [{ clientId, name, role, connected, branch, sessionId }] }` (host/admin only) |

`history` (additive) takes `params.branch` (default: the caller's branch),
`params.limit` (default 50, clamped to 1..200) and optionally `params.entityId`
(`[A-Za-z0-9_.:-]{1,64}`). It covers one branch only (an op belongs to the branch
it was stamped with). `entries` are the last `limit` ops, newest first:
`{ revision, seq, branch, clientId, author, color, type, kind, entityId, text, at, conflict? }`
where `kind` is `create|delete|move|edit|link|mission|undo|other`. `authors`
groups those same entries: `{ clientId, name, color, role, count, lastAt, kinds }`,
most active first. `total` counts every op of the branch, `window` the entries
returned. `entity` is `null` unless `entityId` is given, then
`{ entityId, total, changes }` with at most 20 changes (newest first, same row
shape). Reading never changes anything; the log walk is capped at 50000 ops.

Error codes: `bad-request` (no integer `reqId`, `reqId` is then `null`; or a
malformed `history` `entityId`), `bad-view`, `unknown-session`, `unknown-branch`
(`history` only), `forbidden`. A **member** of the session may
query it. A **non-member** may only query a session that is public and has no
password; otherwise `forbidden`. `clients` is `forbidden` unless the caller is
host or admin of that session.

## Server → Client

### `op.broadcast` — same envelope as `op.submit` but `revision: N > 0`
### `session.state`
```json
{ "v": 1, "kind": "session.state", "sessionId": "sess_abc",
  "revision": 180, "snapshot": { "revision": 170, "...": "..." },
  "ops": [ /* 171..180 stamped ops */ ],
  "clients": [ { "clientId": "...", "name": "...", "role": "..." } ] }
```
### `snapshot.state`, `presence.state`, `lock.state`, `error { code, detail }`
- `snapshot.state.revision` is the revision the **payload** is at (not the
  head): apply the snapshot, then the `op.broadcast` tail that follows it. The
  exception is `restore: true` (a client-local rewind), which keeps `revision`
  at the head.
### `op.ack { operationId, revision }` — confirms the submitter's op
### `frag` (contract C2) — fragmented frame
A client that advertised `caps: ["frag"]` receives any server frame whose JSON
text is longer than 7000 characters as `n` frames instead:
```json
{ "v": 1, "kind": "frag", "fragId": "a1b2c3d4e5f6", "i": 0, "n": 3, "part": "{\"v\":1,..." }
```
Concatenating `part` in `i` order (0..n-1) yields the original JSON text, which
is then handled as if it had arrived whole. Frames of different `fragId` may
interleave. Each `frag` frame itself stays under 7000 characters. Clients
without the capability receive the frame whole, as before.
### Other additive server frames
`lock.denied { entityId, holder }`; `error { code: "replaced" }` (sent to the
previous connection when its `clientId` is re-adopted with the resume token);
`session.created` and `session.state.you` carry `resumeToken` (see below).

## Identity (resume token)

The server binds a connection to a `clientId` **only** by a successful
`session.join`/`session.create`. Nothing in a message body (`msg.clientId`,
`op.clientId`) confers identity: every op is stamped with the identity of the
connection that sent it, and every session-scoped message from a connection
that has not joined that session is answered `error { code: "not-joined" }`.

- On the first join of a `clientId` the server issues a random `resumeToken`
  (256 bit, hex) in `session.created.resumeToken` and
  `session.state.you.resumeToken`. It is a per-client secret: it appears in no
  broadcast, and only its hash is stored.
- To re-adopt that `clientId` (reconnect, new socket) the client sends
  `resumeToken` in `session.join`. The previous connection is sent
  `error { code: "replaced" }` and closed.
- (0.4.9, server only) A join that presents the valid token of a `clientId`
  that still has a record in the session skips the session password: the
  token was issued after a join that passed it. A member that was kicked or
  left has no record any more and needs the password again. A second
  `session.join` on the connection that already holds the slot is answered
  like a reconnect (`session.state` with the ops after `since`): the addon
  uses it after an Eden preview and for "Rejoin".
- Without the token: a **new** `clientId` works exactly as before (old clients
  keep working). An existing `clientId` that is currently connected is refused
  (`clientid-in-use`); a wrong token is refused (`bad-resume-token`); a
  host/admin slot is refused (`resume-token-required`), and so is any slot
  that was already issued a token (`resume-token-required`: client ids are
  visible to every member). Only a slot with no token on record (an old
  client) may be re-taken by a bare `clientId`, which is then issued one.
- The token also authorises `POST /v1/send` (`clientId` + `resumeToken` in the
  body, or `x-eem-token` header; `401` otherwise, except for the join/list/ping/
  `ui.query` kinds) and `GET /v1/poll` of a password-protected session
  (`clientId` + `token` query, `403` otherwise).
- `client.join` (place a client into a session) requires the admin token
  (`adminToken` field; with no server token configured the caller must be
  host/admin of a session) and never reveals the join code of a private lobby
  that the asker did not already know.

## Limits

WebSocket message ≤ 1 MiB (`close 1009`), fragmented WebSocket messages are
reassembled under the same cap; HTTP body ≤ 256 KiB (`413`); one op ≤ 96 KiB
serialised (`op-too-large`). Per connection a token bucket (200 msg/s, burst 1500) drops the
excess with `error { code: "rate-limited" }` and closes a flooding peer. The
server pings every 30 s and drops a connection silent for 75 s. Failed
password/code guesses are limited per source (`rate-limited`). Browser
requests with a foreign `Origin` are refused (`403`, also for the WebSocket
upgrade); sessions ≤ 1000, branches ≤ 32 per session.

Op payloads are validated per type (`op-bad-position`, `op-bad-rotation`,
`op-bad-attrs`, `op-bad-payload`, `op-bad-inverse`, `op-too-large`,
`op-too-long-*`): positions/rotations are 3 finite numbers, ids ≤ 64 chars,
attribute/connection names ≤ 128, at most 64 attrs, JSON nesting ≤ 6, and an
`undo.inverse` wraps exactly one non-`undo.inverse` op on the same `entityId`.
An `undo.inverse` also needs the `edit` permission and may only invert an op of
the same caller (`payload.undoes`), else `op-denied`.

Hardening, 2026-11-11 (no wire change for a well-formed client): an `entity.delete` payload must be `{}` or
a short list (at most 16 keys / items, nesting <= 4), where it used to be accepted unchecked; an `entityId` that is a name
`Object.prototype` owns (`toString`, `hasOwnProperty`, ...) is `op-bad-entityId`; and the server stamps an op from its
known fields only (`operationId, clientId, sessionId, entityId, type, payload, timestamp, baseRevision, branch, batch`), so an unknown
top-level field is ignored as the v:1 rules say instead of being stored and rebroadcast verbatim. A message of any kind whose JSON
nests deeper than 32 levels is refused with `too-deep` before anything else is read (`validateEnvelope`).

## Operation types (v1)

| `type` | `payload` | Notes |
|---|---|---|
| `entity.create` | `{ kind, class, position, rotation?, attrs?, group?, wpIndex? }` `kind ∈ Object\|Group\|Trigger\|Waypoint\|Marker\|Logic\|Comment` (`wpIndex`, 0.4.5: see the route order addendum) | `entityId` = new UUID generated by originator |
| `entity.delete` | `{}` | idempotent |
| `entity.transform` | `{ position?, rotation?, scale? }` | any subset; coalesced per capture window |
| `entity.attribute` | `{ key, value }` | verbatim 3DEN attribute name; unknown keys round-trip |
| `entity.type` | `{ objectType?, logicType?, waypointType? }` (`waypointType`, 0.4.4: a waypoint class such as `SAD`, folded into the waypoint class; 0.5.0: a non-empty `objectType` (not on a waypoint) or `logicType` (on a Logic) also replaces the folded `class`, as the swap does in Eden) | side/type swap |
| `connection.add` / `connection.remove` | `{ connection, from, to }` `connection ∈ Sync\|Group\|TriggerOwner\|WaypointActivation\|RandomStart` `from/to` = entity UUIDs | park if endpoint unknown |
| `mission.attribute` | `{ section, key, value }` (`section` is any `Cfg3DEN >> Mission` section except `Preferences`, which is never synced; since 0.4.4 `value` may be a scalar or an array of plain data, nested at most 7 deep, at most 6000 values; binary engine form `section set3DENMissionAttribute [key, value]`) | per `section.key` last-writer-wins |
| `undo.inverse` | `{ undoes, inverseOf }` | collaborative undo wrapper (see CONFLICTS.md) |

`entity.create` SHOULD carry full initial `attrs` so remote apply is one
`collect3DENHistory` step with no follow-up attribute ops.

## Convergence digest (desync detection)

Both sides fold state to the same canonical string and compare DJB2 hex digests:
- entities: live only, sorted by UUID, `id|kind|class|posMilli|rotMilli|sorted-k=v`
  (`;`-joined); positions/rotations as milli-integers (no float-format hazards).

Canonical form, field by field (0.5.0; the digest kind and the message shapes are unchanged):

| Field | Server (`snapshots.ts` `entityLine`) | Eden client (`fn_healLine`, `fn_stateDigest`) |
|---|---|---|
| order | live entities sorted by UUID, `;`-joined, then `#`, then the connections | same |
| `id`, `kind` | as folded | UUID, kind of the category index |
| `class` | effective class: an `entity.type` `objectType` (any kind but a waypoint) or `logicType` (a Logic) replaces the create's class; a waypoint's class is its `waypointType` | `itemClass` read back from Eden |
| `posMilli`, `rotMilli` | integer thousandths, `,`-joined: the text of `Math.fround(x).toFixed(3)`, sign kept, dot removed, leading zeros stripped, `-0` written `0` | the same text from `x toFixed 3` of the float32 it holds (`fn_milliStr`); never `x * 1000` in float32 |
| attributes | `k=` + `JSON.stringify(v)`, keys sorted; `init`, `x.*`, `a.*` excluded; only the `attrs` keys of `sync.verify` / `sync.digests` when given | `name` / `description` when not `[]`, `k=` + `fn_digestJson` (JSON.stringify's escapes) |
| connections | type, from, to joined by `\|`, sorted, no revision | same (`fn_connKey`, Sync endpoints sorted) |
| hash | DJB2-32, lowercase hex8, over UTF-16 code units | `fn_djb2hex`, 16-bit limbs, over `toArray` (the same below U+10000) |

Why the numbers agree: every client writes a position or rotation on the wire with exactly
3 decimals (`fn_vecToJson` -> `fn_fixed3`; any other number goes through `fn_numToJson`:
integers without decimals, no exponent, non-finite as `null`). The server stores that 3-decimal
value; its float32 is the sender's own value or rounds back to the same 3-decimal text (below
8192 m float32 values are less than 0.001 apart, above it the nearest float32 is the sender's own
value), and a receiver holds exactly that float32. Rounding the float32 on the server, rather than
`Math.round(x * 1000)` of the stored double, also agrees with clients on values an older client
stored with 4 to 6 decimals.
`tests/digest_canon.test.ts` checks this over 20000 values up to 100 km with a float32 model of
the SQF code. The one engine-dependent case is a value that is exactly an odd multiple of 1/16
(an exact tie for `toFixed 3`); the autotest logs how Arma rounds it (`measure: 0.0625`). Before
0.5.0 the client wrote `str` (6 significant digits, `1.23457e+007`), so no entity past 1 km
ever matched, and the server hashed the create's class after a type change.

Old clients: their digest still mismatches and they heal as before; nothing else changes. An
archive whose `headDigest` was written before 0.5.0 (old class rule, `Math.round(x * 1000)`) is still accepted on import.

- connections: `type|from|to` sorted (no revisions — SQF doesn't track them).
- the `init` attribute is **excluded** from the entity attribute list: the addon
  refuses remote init text unless `EEM_allowInit` is on, so a peer that refused
  it could never agree with one that applied it. (Chosen over a per-session
  `allowInit` flag in `session.state`: one rule, no negotiation. SQF
  `EEM_fnc_stateDigest` must skip `["init", 5]` too.)
- mission attributes excluded (M1); groups excluded (Phase 11).
- `snapshot.digest` is computed at build; `sync.verify` compares at any revision
  the server still retains (else `resync.required`). A mismatch warns loudly
  and suggests restore — it never auto-wipes a live mission.

## HTTP admin gating

Admin-gated routes (`/v1/client/join`, `GET /v1/sessions?all=1`, `/admin/api/*`)
take the token in the `x-eem-admin` header. `?token=` (and `token` in an
`/admin/api` body) still work for one release; a call that is authorised only
through the URL logs a `http.deprecated_query_token` warning. With no admin
token configured these routes are open. `GET /v1/poll` on a private or
password-protected session needs `clientId` plus the resume token
(`x-eem-token` header, or `?token=`).

## Ids and prototype safety

Entity ids and attribute keys are client input. `__proto__`, `constructor` and
`prototype` are refused (`op-bad-entityId` / `op-bad-attrs`); every other id,
including `toString` and `hasOwnProperty`, is an ordinary id: the server keeps
folded state in prototype-less maps, so an id can never resolve to an inherited
member.

## Evolution rules

- Additive only within v1: new op types, new optional payload keys, new
  client kinds (`ui.query`), new server kinds (`ui.result`, `frag`,
  `lock.denied`), new optional fields (`resumeToken`, `caps`, `adminToken`).
- Breaking changes require `v: 2` and version negotiation; server keeps a
  per-session `minVersion`/`maxVersion`.
- Clients MUST ignore unknown op types for rendering but MUST still advance
  `lastApplied` past them (convergence over completeness).

## Recovering a host/admin slot after a lost resumeToken (additive)

`session.join` may carry `adminToken` (the operator's server token). If it matches, the
clientId's slot is re-adopted even when a live socket holds it, and the slot's resume
token is rotated (the new one comes back in `session.state.you.resumeToken`). Without an
admin token configured on the server, a host/admin slot that has been silent for 60 s may
be reclaimed by a bare clientId. Otherwise a tokenless rejoin of a host/admin slot is
refused with `resume-token-required`. The resync path now also ends with a `session.state`
frame (carrying `you.resumeToken`). `GET /v1/poll` needs clientId + token for any session
that is password-protected or not `public`, and is rate limited per address (429).

## Collaboration contracts K1-K5 (additive, `v:1`)

Everything here is an addition: an older client ignores the new fields.

### K1 - session metadata
`session.create` accepts, at the top level or inside `settings` (`settings`
wins): `title`, `visibility` (`public`|`private`), `password`, `maxPlayers`,
`world` (worldName, at most 64 printable chars), `requiredMods:
[{ mod, classes }]` (`name` is accepted as a spelling of `mod`; at most 128).
`session.state.settings`, `lobby.state` and the `session.list` rows carry
`title`, `visibility`, `world`, `requiredMods`, so a client can decide before
joining. A joiner states its own `world` on `session.join`; if the session has a
world and the two differ the join is refused with
`error { code: "world-mismatch", detail, world, requiredMods }` and the client
must tell the user which terrain (and mods) to load. An absent `world` on the
joiner (older client) is not checked.

### D1 - detached members (joining on a different terrain)
`session.join` accepts an additive boolean `detached`. It is how a client that
has another terrain loaded stays in the session instead of being refused
(`world-mismatch`): the user chose "Stay here, work locally".

- A join with `detached: true` skips the terrain check and the mod enforcement
  (nothing of the mission is applied on that client). Password and capacity
  still apply. It is honoured only for an EXISTING session: a join that creates
  the session is never detached. The flag is per join: re-joining without it
  puts the terrain check back, re-joining on the right terrain attaches.
- The `session.state` answer carries NO snapshot and NO ops, plus
  `detached: true` and `you.detached: true`; `world` still names the session's
  terrain so the client can offer "Switch to <terrain>". `clients[]` entries of
  `session.state` and `lobby.state` carry `detached: true` for those members.
- The server refuses what would change or describe the mission for a detached
  member: `op.submit` is answered `op.rejected { operationId, entityId, code:
  "detached" }`; `live.update`, `lock.*`, `sync.*`, `snapshot.request/create/restore`,
  `branch.create/switch/delete/merge`, `session.revert` and `test.*` are answered
  `error { code: "detached" }`.
- It is never sent `op.broadcast`, `live.state`, `branch.state`, `snapshot.state`,
  `resync.required`, `lock.state` or `test.started`. It keeps `presence.state`,
  `lobby.state`, `session.closed`, `kicked` and the chat/activity feed.
- The flag is server state (the client record), not the client's word on every
  frame: a client cannot un-detach itself except by a fresh `session.join`, which
  is checked like any join.

### K2 - missing content
`entity.create` payload may carry `mod` (configSourceMod of the class, `''` for
vanilla; at most 64 printable chars, else `op-bad-payload`). The server relays
and folds it, keeps it in snapshots and replays, and never trusts it for
anything else. Parking a class the client lacks is client behaviour: the op is
not dropped, later transform/attribute/delete ops for that uuid apply to the
parked record.

### K3 - presence
`presence.update { camera: [[x,y,z],[dx,dy,dz]], selection: [uuid...] (max 64),
editing: uuid|'', name, color: '#rrggbb'|'#rrggbbaa' }`, at most 4 Hz and only
on change. The server sanitises every field (colour regex, name at most 32
printable chars, bounded arrays), an absent field keeps its last value, and
relays `presence.state { clients: [{ clientId, name, color, camera, selection,
editing, role }] }` (fan-out throttled, trailing flush, heartbeat every 1.5 s).

### K7 - live edit stream (additive, ephemeral)
While the local user drags, rotates or scales with the mouse in Eden (positions read from
the live entity before Eden commits history), the client sends at most 10 Hz:
`live.update { sessionId, items: [{ entityId: uuid, pos: [x,y,z], rot: [x,y,z] }] (max 32), phase: 'drag' | 'end' }`.
The server requires membership (`not-joined`) and the `edit` right (`op-denied`; viewers are
refused), rejects an unknown phase (`live-bad-phase`) and an empty `drag` (`live-bad-payload`),
and sanitises like K3: ids match the entity-id format, `pos`/`rot` are finite and bounded
(|v| <= 100000), invalid items are dropped, at most 32 kept. Per client, `drag` frames closer
than ~100 ms are silently dropped; `end` is never dropped. It relays to every OTHER member
`live.state { sessionId, clientId, name, color, items, phase }`. Nothing is stored, no
revision is assigned, nothing is folded or snapshotted; the log never mentions it. `phase:'end'`
(mouse release / history commit) tells peers to drop the ghosts; the real `entity.transform`
op follows through the normal `op.submit` path.
Selection (K3): clients send `presence.update` with `selection` immediately on a 3DEN
SelectionChange (still capped at 4 Hz), not only on the periodic tick.

### Pings (additive, ephemeral)
A temporary "look here" mark, in the sender's colour. Client -> server:
`ping.add { sessionId, pos: [x,y,z], pingKind?: 'attention' | 'here' | 'danger' | 'go' | 'question' }`
(the envelope `kind` is `ping.add`, so the sub-kind is named `pingKind`; absent = `attention`).
The server requires membership (`not-joined`) and refuses a detached member (`detached`). It answers
with an `error` frame to the sender only: `ping-bad-pos` (not three finite numbers, |v| <= 100000),
`ping-bad-kind`, `ping-rate-limited` (more than 1 per second per member) or `ping-too-many` (more than 5
active in the last 8 s). Any other field of the frame, a claimed name, colour or client id, is ignored.
It relays, to every member of the SENDER's branch (the sender included, so it sees exactly what the others
see), `ping.state { sessionId, clientId, name, color, pos, pingKind, ttl: 8000, branch }`; `clientId`,
`name` and `color` come from the connection. Nothing is stored: no revision, no fold, no snapshot, no log
line. A client keeps a `ping.state` for `ttl` ms (8 s), at most 5 per member and 40 in all. Members of
another branch and detached members never receive it. Unknown to an older client: ignored.

### K4 - activity attribution
Every `op.broadcast` carries `by: { clientId, name, color }`. `GET
/admin/api/activity` returns `entries` and `groups`: the same entries coalesced
per author within 2 s ("Alice moved 3 objects").

### K5 - server kinds behind the panel actions
| Panel action | Frame | Answer |
|---|---|---|
| `lobby.create` / `lobby.join` / `lobby.leave` | `session.create` / `session.join` / `session.leave` | `session.state` or `error` |
| `identity.set` | `lobby.update { name?, color? }` | `lobby.state`, `presence.state` |
| `branch.create` | `branch.create { name, from? }` (`from` = any branch) | `branch.list`, `branch.state` |
| `branch.switch` | `branch.switch { name }` | `branch.state` |
| `branch.merge` | `branch.merge { from, into?, strategy: fail, ours or theirs }` (older `{name}` still means `from`; `into` defaults to `main`) | `branch.merged { from, into, strategy, applied, conflicts[], conflictedEntities[], report[], summary }`; for `fail` with conflicts `branch.mergeFailed` with the same report |
| `branch.delete` | `branch.delete { name }` (author or host/admin; not `main`; not a branch that has children) | `branch.deleted`; clients on it fall back to main |
| `snapshot.save` | `snapshot.create { label? }` | `snapshot.saved` (broadcast) |
| `snapshot.list` | `snapshot.list` | `snapshot.list { head, snapshots[] }` (label, author, time, digest) |
| `snapshot.diff` | `snapshot.diff { id or revision }` | `snapshot.diffState { diff, counts, lines[], identical }`, read-only, snapshot to head |
| `snapshot.restore` | `snapshot.restore { id or revision }` (needs `restore`) | server-side: the ops that turn the head into the snapshot are appended and broadcast as ordinary `op.broadcast`; the head is first saved as a `pre-restore` snapshot; then `snapshot.restored { applied, verified }` to everyone. `mode: "local"` keeps the old requester-only `snapshot.state { restore: true }`. |

`content.missing` and `console.open` are client-only (no server frame).
Merging into `main` is host/admin only. Errors carry a stable `code`
(`unknown-branch`, `role-denied`, `bad-merge`, `already-merged`,
`branch-has-children`, `cannot-delete-main`, `no-snapshot`, `op-denied`,
`world-mismatch`, `wrong-password`, ...).

### Addendum: `session.created.ok`

`session.created` now also carries `ok: true` (additive). The addon reads `ok`
and previously logged `ok=false` for a valid reply.


### Addendum: waypoint route order (additive, `v:1`, 0.4.5)

Eden appends a new waypoint to the end of its group's route but lets the author insert one in the middle, and an
op log replayed in creation order used to rebuild the route with that waypoint last. `entity.create` of a `Waypoint` may
carry `wpIndex`: the zero-based position in the route of `payload.group` that the author saw. An integer 0..9999, else
`op-bad-payload`. Absent, or past the end, means append (old clients, and every create that is not an insert).

The server folds a dense rank `wpIndex` 0..n-1 onto every live waypoint of a group (an insert shifts the later ones, a
delete closes the gap) and returns it in the entity records of `sync.full.state` and `snapshot.state`. A client that
rebuilds waypoints from those records (resync) creates them in rank order. Limits, stated rather than hidden: the
rank is NOT part of the convergence digest (a client cannot read the order back from Eden reliably, and the digest must be
computed identically on both sides); live peers applying the create op still append, because Eden has no insert-at-index
call; and the late-join path replays ops in revision order, so it also appends. No new op kind: Eden has no gesture that
reorders an existing waypoint other than inserting a new one, so a reorder op would have no emitter.
(Superseded in part by the 0.4.6 addendum below: live peers and the late-join replay now place the waypoint, and a reorder
is an `entity.transform`.)

### Addendum: live route order, reorder, crew seat, richer undo preimages (additive, `v:1`, 0.4.6)

Nothing is removed or renamed; an unknown field is still ignored.

1. **The server decides the rank.** Before it stores an `entity.create` of a `Waypoint` (with a `group`) or an
   `entity.transform` carrying `wpIndex`, the server folds the waypoints of that group (the op log of the sender's branch;
   the snapshot first when the log was compacted) and **replaces `payload.wpIndex` by the rank the waypoint has at that
   revision**. An absent `wpIndex` (an old client: append) is stamped with the append rank. The same holds inside an
   `undo.inverse` (the stamp is written into `payload.inverse.payload`). So every client, the author included (its own echo),
   a late joiner replaying the tail and `sync.full` all see the same rank, and two authors inserting at the same index at
   the same time are ordered by the server, not by what each of them saw. The scan is bounded: on a log longer than 50 000
   operations, on an unknown branch, or when the waypoint is unknown, the op keeps the value its author sent.
2. **Reorder = `entity.transform { wpIndex }`.** `wpIndex` is accepted on `entity.transform` (integer 0..9999, else
   `op-bad-payload`; also inside an `undo.inverse`), alone or together with `position` / `rotation`. For a `Waypoint` that has
   a `group` the fold moves it to that position in its route (past the end = last) and renumbers the group densely; for
   anything else it is ignored. A 0.4.5 client applies such an op as a transform without position (nothing happens).
3. **Delete** of a middle waypoint closes the gap on the server (unchanged); a client needs no rebuild.
4. **Crew seat.** Eden has no crew connection (`Cfg3DEN >> Connections` is Group, Sync, RandomStart, TriggerOwner,
   WaypointActivation), so the seat of a unit in a vehicle is the extension attribute `x.crew` of the UNIT:
   `[vehicleUuid, role, cargoIndex, turretPath]`, `role` one of `driver`, `commander`, `gunner`, `turret`, `cargo`,
   `cargoIndex` -1 outside a cargo seat, `turretPath` a text such as `"0,1"` (`""` for none). `["", "", -1, ""]` means "not in
   a vehicle". It is a normal `x.` value (flat list of at most 8 scalars, strings <= 200 characters, key <= 48 identifier
   characters), so it rides `entity.create` (`attrs`), `entity.attribute`, `sync.full` and snapshots, is **not** in the
   convergence digest and is not a code attribute.
5. **Undo preimage of a delete.** The inverse `entity.create` built by an undo may now carry `group` (also on a non-waypoint:
   the unit rejoins that group, the connection already exists in the fold) and, for a waypoint, `wpIndex`, plus the `a.*`
   generic attributes the entity held. Same keys as a normal create, same bounds.

The convergence digest is unchanged: neither the route order nor the seat enters it, because Eden cannot be relied upon to
read them back identically (unmeasured), and a digest line a peer can never reproduce would heal in a loop.

### Addendum: groups, waypoints, markers, extension attributes (additive, `v:1`)

No new op type. `entity.create` now also carries `kind` `Group` (class = the side as
text, zero position and rotation), `Waypoint` (class = the waypoint type, e.g. `Move`),
`Marker` (class = the marker type; rotation `[0,0,direction]`) and `Trigger`. Membership is
an ordinary `connection.add` of type `Group` (unit or waypoint -> group uuid).

Eden attributes beyond position/rotation/class/name/description/init travel as entity
attributes keyed `x.` + the Eden attribute name (`x.groupID`, `x.text`, `x.size2`,
`x.completionRadius`, ...). The key must match `^x\.[A-Za-z0-9_]{1,48}$`; the value is a
boolean, a finite number below 1e9, a string (<= 20000, a list element <= 200) or a flat
list of at most 8 of those. Anything else is refused with `op-bad-attrs`. They are folded,
snapshotted and relayed, but are NOT part of the convergence digest (like `init`): the
digest covers kind, class, position, rotation and links. Statement attributes
(`x.condition`, `x.onActivation`, ...) are applied by a client only while `EEM_allowInit`
is on.


### Addendum: members on different branches (additive, `v:1`)
Each member has its own branch (docs/BRANCHES.md, "Each member has their own branch"). New optional fields,
all ignored by clients that do not know them:

- `presence.state.clients[].branch` - the branch the member works on, from the server's client record (`'main'` when
  none). Never read from `presence.update`.
- `live.state.branch` - the sender's branch. `live.state` is delivered only to members on that branch, and a
  `phase:'end'` with empty `items` is sent to them when the sender switches away mid-drag.
- `ui.query status` rows: `{ clientId, name, color, role, branch, connected }`. `/admin/api/git`: `members[]`
  (`{ clientId, name, role, color, branch }`, connected members only); `byBranch` now lists connected members only.
- `/admin/api/branch`, `/admin/api/snapshot/restore`, `/admin/api/snapshot/diff`: `clientId` (optional) makes the
  admin token act as that member instead of the host, for every action.
- Delivery: `op.broadcast` is branch-scoped (unchanged); a merge replays onto the target branch and is delivered to
  its members only. A lock held by a member of another branch does not warn or reject.

Nothing was removed or renamed.


### Addendum: generic attributes, code gate, full resync (additive, `v:1`)
- **`a.` attributes.** Any Eden attribute, vanilla or modded (inventory `a.unitLoadout`/`a.ammoBox`, vehicle
  appearance, module settings...), travels as an entity attribute keyed `a.` + Eden name, in `entity.create.attrs`
  and `entity.attribute`. Key `^a\.[A-Za-z0-9_]{1,64}$`; value plain data only: boolean, finite number < 1e12,
  string <= 20000, or arrays of those nested <= 7 deep with <= 6000 values in all (3000 before 2026-10-21). Else `op-bad-attrs`. Not part of the
  digest. `a._layer` is the layer name. Limits raised: <= 160 attrs per create, payload depth 12.
- **Op size.** A whole op (its JSON text) may not exceed `MAX_OP_JSON` = 96 KB (98304 bytes); larger is refused with
  `op-too-large`. The 6000-value cap on `a.*` arrays is therefore a ceiling, not a promise: a big array of long strings
  hits the byte limit first.
- **`x.leader`.** Group attribute (additive): the value is the entity uuid of the unit that leads the group. Leader is
  not an Eden attribute, so it travels as `x.leader` through `entity.attribute` like any other `x.` key (string, same
  limits). A receiver parks the wish until the unit is a member of the group (the leader change can arrive before the
  Group link) and retries for up to 60 s. Not part of the digest.
- **Code gate.** Session setting `allowInit` (boolean, in `settings` of `session.created`, `session.state.session`
  and `lobby.state`), set by the host only via `lobby.settings` (others: `lobby-denied`). Default on for a private
  session, off for a public one (an explicit value wins). While off the server answers an op carrying SQF text
  (`init`, `x.`/`a.` keys whose name has the word init, condition, onActivation, onDeactivation, statement(s),
  script, expression, code...) with `op.rejected { code:"code-disabled" }`. Clients enforce the same rule.
  Tradeoff: ON means any member's SQF runs on every machine that previews the mission. Keep it for trusted groups.
- **`sync.full`** (client -> server) -> `sync.full.state { revision, branch, state:{entities,connections,mission} }`:
  the folded state at the head of the caller's branch. Min 2 s between requests (`resync-rate-limited`).

## History archive (additive, still `v:1`)

The "git" of a session as one file: branches, saved versions and the op log with authors and times.
Nothing here changes an existing message; a reader ignores fields it does not know.

**Archive** `{ v:1, kind:"eem.history", format:1, exportedAt, generator, session:{id,title,topic,world,map,visibility,createdAt,revision,compactedBefore}, authors:[{key,name,color,role,ops}], branches:[{name,parent,base,head,merged,createdAt,by,label,ops}], snapshots:[{id,revision,createdAt,at,label,digest,author,authorName,state?}], ops:[{operationId,revision,seq?,branch?,type,entityId,author,timestamp,baseRevision?,batch?,payload?}], stats:{ops,entities,branches,snapshots,headDigest,headRevision}, statesOmitted? }`

- Authors are keys (`a1`, `a2`...) with a display name; **no client id, resume token, token hash, join code, password or address** is exported.
- Bounded: 200000 ops, 24 MB (refused with `too-large`, never cut; the snapshot states are dropped first and `statesOmitted` set), 256 authors, 32 branches, 10 versions.

**Export**
- `GET /v1/session/<id>/export?format=json|md|html[&states=0]` with `x-eem-admin`, or as a member with `x-eem-client` + `x-eem-token`. 403 for anything else (an unknown session included), 429 over one per second per session.
- WS request `session.export {sessionId, reqId?, format?:"json"|"md", states?:false}` (members, one per 3 s) answers `session.exported {ok, format, filename, bytes, archive|text}`; over 900 KB it answers `{ok:false, error:"too-large-for-ws", httpPath}` and the client uses HTTP.
- Additive field `at` ("YYYY-MM-DD HH:MM", UTC) on `snapshot.saved` and on each `snapshot.list` entry: a game client reads numbers as 32-bit floats, so `createdAt` cannot be shown as a time there.

**Import** `POST /admin/api/import` (admin token only; body = the archive, or `{archive, sessionId?, title?}`, up to 32 MB) answers `{ok:true, sessionId, code, title, revision, ops, branches, snapshots, authors}` or `{ok:false, error, message}` (`bad-json`, `bad-archive`, `bad-version`, `bad-author`, `bad-branch`, `bad-op`, `bad-snapshot`, `digest-mismatch`, `needs-base`, `too-large` 413, `session-exists` 409, `bad-session-id`, `server-full` 503). The new session is private, has no host and no password; its authors become disconnected members `imp_a1`... that cannot be resumed or taken over (`clientid-reserved`). The op log must fold to `stats.headDigest`.

## Capacity: members per session, `presence-delta`, slow sockets (additive, `v:1` unchanged)

**Members per session.** The server caps the number of connected members of one session. The cap is a
server setting: `maxPlayersPerSession` in the config file, `--max-players N` or `EEM_MAX_PLAYERS`;
default **128**, hard ceiling **256** (`MAX_PLAYERS_PER_SESSION`). A session's own `maxPlayers`
setting (default 16) is clamped to it, at creation and on update. A join over the limit is refused
with the error code that already existed, `session-full` (`detail: "max N players"`): an old client
sees nothing new. Rejoining members never consume a slot.

**`presence-delta` capability.** A client that sends `caps: ["presence-delta"]` (on `session.join`,
like `frag`) gets presence as deltas; every other client keeps receiving the whole list in
`presence.state`, unchanged.
- `presence.state` gains an optional field `seq` (integer, ignored by old clients). A full
  `presence.state` replaces the client's table and sets its `seq`.
- `presence.delta { seq, base, clients: [<same entries as presence.state>], gone: [clientId], branch?, sessionId? }`:
  apply it only when your table is at `base`; upsert `clients` by `clientId`, remove `gone`, move to
  `seq`. An empty delta (nothing changed) is not sent.
- The server sends a full `presence.state` to a delta client whenever the chain may be broken (first
  frame, branch change, a presence frame skipped for a slow socket) and every 20th tick, so a client
  that ignores a delta it cannot chain simply waits for the next full state.

**Slow sockets.** When a socket's outgoing queue is past 256 KiB (`slowSocketBytes` option), the
ephemeral frames `presence.state`, `presence.delta`, `live.state` and `ping.state` are not queued for
it (presence is rebuilt as a full state afterwards). `op.broadcast` and every other frame are never
skipped; a queue past 4 MiB still closes the connection. No new frame, no new error.

## Mission files (additive, `v:1` unchanged, 0.4.8)

EEM syncs the files of the saved mission folder (`init.sqf`, `description.ext`, `scripts/*.sqf`,
`stringtable.xml`, images, sounds, ...) between the members of a session. **`mission.sqm` is never
synced**, nor any `*.sqm`, `*.bak` or `*.biedi`: Eden keeps the mission in memory and rewrites
`mission.sqm` on every save, so writing it under an open Eden would be overwritten or fight Eden, and
its content already travels live as ops. Files are NOT ops: they are not in the op log, not in
undo, not in the convergence digest, and they are not capped by `MAX_OP_JSON`.

The component that touches the disk is the extension (SQF cannot write files). It speaks these
frames itself; SQF only receives short `mfile.note` summaries through `poll` (extension-local, never
sent by the server).

### Capability and discovery

- A client that can sync files adds `"mfile"` to `caps` on `session.join` / `session.create`
  (the extension splices it into the frame SQF sent). Only peers with the cap receive `mfile.*`
  frames, and those frames are **never `frag`-fragmented** (the extension consumes them before SQF).
- A server that knows mission files adds `features: ["mfile"]` to `session.state` and
  `session.created`. An old server has neither the field nor the kinds (`unknown-kind`): the client
  then simply does not sync files. An old client never advertises the cap and never sees a frame.
- Detached members (D1) are refused every `mfile.*` kind (`detached`) and receive none.

### Paths (same rules on the server and in the extension)

A path is relative, POSIX (`/` separators, a `\` is refused), 1-200 characters, 1-8 segments.
Every segment matches `[A-Za-z0-9 _.-]+`, does not start with `.` or a space, does not end with `.` or
a space, and is not a Windows reserved name (`CON PRN AUX NUL COM1-9 LPT1-9`, with or without an
extension). So `..`, a leading `/`, a drive letter, `:`, UNC paths and `.eem-backup/...` are all
refused. Paths are compared case-insensitively (one entry per lower-cased path). A path may not be
both a file and a folder (`a` and `a/b.sqf`). Errors: `mfile-bad-path`, `mfile-excluded`
(`*.sqm`, `*.bak`, `*.biedi`), `mfile-bad-ext`. The vectors live in `tests/mfile_paths.json`, read by
both the server test and the extension self-test.

Extensions accepted:

| Group | Extensions | Gate |
|---|---|---|
| code | `.sqf .sqs .fsm .ext .hpp .h .cpp .inc .cfg .sqfc` | only while the session setting `allowInit` is on (`mfile-code-off`), like SQF attributes |
| text | `.xml .txt .csv .json .html` | always |
| media | `.paa .jpg .jpeg .png .ogg .wss .wav .rtm` | always |

Never: executables and scripts of the OS (`.dll .exe .bat .cmd .ps1 .vbs .js` ...) and anything
not in the table (`.p3d` included: an engine-parsed model, left out on purpose).
Code and text files (except `.sqfc`, compiled) are **mergeable** (line-based three-way merge); the rest is binary.

### Mission file limits

Per branch table: a file <= 8 MiB (`mfile-too-large`), <= 512 live files (`mfile-too-many`),
<= 64 MiB of live content (`mfile-quota`). One transfer chunk carries at most 128 KiB of raw bytes
(base64 in JSON: about 171 KiB, under the 256 KiB HTTP body cap and the 1 MiB frame cap). History:
the last 20 versions of each path; blobs nothing references any more (history, conflict sides,
snapshots, fork points) are deleted. Only `host`, `admin` and `editor` with the `edit` permission
may write (`mfile-denied`); a `viewer` receives files.

### Mission files: client -> server

| Kind | Fields | Answer |
|---|---|---|
| `mfile.mission` | `name, world` (the Eden mission folder `<name>.<world>`) | `mfile.manifest` to the session. Host or admin only. Refused (`mfile-mission-locked`) when the table already holds live files of another mission. |
| `mfile.put` | `path, sha256, size, baseSha, enc:"base64"\|"utf8", i, n, data` | `mfile.ack { path, i, n }` per chunk; after the last one `mfile.ack { path, i, n, done:true, rev, sha256, merged?, conflicted? }` and `mfile.changed` to the branch |
| `mfile.del` | `path, baseSha` | `mfile.ack { path, done:true, rev, deleted:true }` + `mfile.changed` |
| `mfile.get` | `path, sha256?, i` | `mfile.data { path, sha256, size, i, n, data }` (base64). One chunk per request: the client asks for `i+1` after `i`, so the server never queues megabytes on a socket. |
| `mfile.resolve` | `path, choice: "ours"\|"theirs"\|"both"` | new version, `mfile.changed` |
| `mfile.list` | - | `mfile.manifest` |

`put` chunks: `i` from 0 to `n-1`, in order, one upload in flight per connection (a new `i:0`
replaces it, 60 s without a chunk drops it). The server recomputes the SHA-256 of the whole content and
refuses a mismatch (`mfile-bad-sha`); it never trusts a client `rev`.

### Mission files: server -> client

- `mfile.manifest { sessionId, branch, mission: {name, world} | null, allowCode, limits, files: [entry] }`
  on join (after `session.state`), on `mfile.list`, on a branch switch, a branch merge, a snapshot
  restore or revert that touched files, on an `allowInit` change and when the mission is set.
- `mfile.changed { sessionId, branch, ...entry }` to every `mfile` peer of that branch, the author
  included (it compares the SHA and fetches a merged version).
- `mfile.refused { path, code, detail }`.

An `entry` is `{ path, sha256, size, rev, by, byName, at, code, mergeable, deleted?, conflicted?,
conflictWith?, conflictOf? }`. `rev` is a per-session file revision stamped by the server (independent of
op revisions). Tombstones (`deleted:true`) are listed (the last 64) so a stale local copy is not
silently resurrected.

### Conflicts: git semantics

Each `put` carries `baseSha`, the version the client last synced for that path (`""` for a new file).

- current == `baseSha`: **fast-forward**, new version.
- current != `baseSha`, mergeable file: **three-way merge** (diff3, line based; base = the blob of
  `baseSha`, or empty when unknown, which makes it an add/add). Clean -> new version holding both
  changes (`merged:true`); every member, the author included, writes it. Overlapping different edits ->
  a **conflicted** version whose text carries git markers (`<<<<<<< <author of the server version>` /
  `=======` / `>>>>>>> <author of the incoming version>`), flagged `conflicted:true,
  conflictWith:[a, b]`. Line endings: the result keeps the CRLF/LF style of the server version; a
  trailing newline follows the side that changed it. Texts over 1 MiB or 20000 lines are treated as binary.
- current != `baseSha`, binary file: the current version stays; the incoming one is stored next to it as
  `<name>.conflict-<author>-<rev>.<ext>` (`conflictOf: <path>`), both flagged conflicted.
- delete vs modify (either order): the modified version is kept, flagged conflicted.
- A conflicted file stays flagged until someone puts a version without conflict markers (line-anchored
  `<<<<<<< `, `=======`, `>>>>>>> `; only checked on a file already flagged, so a file that legitimately
  contains `=======` is never stuck) or sends `mfile.resolve`: `ours` = the server version before the
  conflicting write, `theirs` = the incoming one, `both` = union (both sides of every conflicting hunk,
  no markers; for a binary: the sibling becomes an ordinary file). Nothing is ever dropped silently: both
  sides stay in the per-path history and, on disk, the extension keeps a local backup.
- A conflicted **code** file is broken SQF while the markers are in it: the dock and the RPT warn.

### Branches, snapshots, revert

Each branch has its own file table. `branch.create` forks the parent's table and records it as the
fork point; `branch.switch` answers with that branch's `mfile.manifest` (the extension rewrites the
folder, backing up local unsynced changes first). `branch.merge` merges files with the same three-way
merge (base = the source's fork point) after the op merge, and reports `fileConflicts: [path]` in
`branch.merged` (additive; nothing is merged when the op merge failed). A snapshot records the main table
(`files: {path: sha256}`); `snapshot.restore` brings the files of the caller's branch back to it;
`session.revert { to }` brings each file back to its latest version at or before op revision `to` when
the history still holds it (`filesSkipped` counts those it does not).

### Folder binding (extension)

SQF sends the raw values (`missionName`, `worldName`, `profileName`, `getMissionPath ""`, host or not);
the extension builds the candidates: the `getMissionPath` folder, then
`<Documents>\Arma 3[ - Other Profiles\<profile>]\{missions,mpmissions}\<name>.<world>`. It binds a folder
only if it exists, is not a reparse point, its name is `<name>.<world>` and it contains `mission.sqm`;
otherwise the state is "waiting for a saved mission". When the `getMissionPath` leaf is `<x>.<world>`,
`x` is the name. The host's binding is announced with `mfile.mission`. A member is active only when its
bound folder is the session's `mission` (`<name>.<world>`); otherwise nothing is written and the files
stay staged on the server (the dock says which name to save as).

### Extension -> SQF (local, never on the wire)

`mfile.note { action, path, by, reason }` with `action` one of `bound`, `written`, `backed-up`, `deleted`,
`conflict`, `refused`, `sent`, `sent-delete`. It is pushed into the `poll` inbox by the extension only;
the server never sends it and never accepts it. Details of the extension side (watcher, index, backups,
atomic writes): `extension/EEM_EXTENSION_SPEC.md`, section "Mission files".
