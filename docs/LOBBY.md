# Lobby — EEM

Membership, roles, permissions and the multiplayer test flow.
Wire protocol stays v1 (see `docs/PROTOCOL.md`); logic lives in
`server/src/lobby.ts` (pure) + `server/src/server.ts` (dispatch).

## Sessions & join codes

- `session.create { sessionId?, password?, maxPlayers?, settings? }` →
  `session.created { sessionId, code }` + `session.state`. The creator is
  **host**. A 6-char code (`[A-Z2-9]`, no 0/O/1/I/L) is assigned
  (`SessionStore.assignCode`).
- `session.join { sessionId | code, clientId, name, password?, role?,
  eemVersion?, armaVersion?, mods?, since? }` → `session.state` (+ history
  tail) + `lobby.state` broadcast to all members.
- Join by `code` or by `sessionId`. Unknown code → `bad-code`;
  wrong password → `wrong-password`; full room → `session-full`
  (rejoining `clientId`s don't consume a slot).
- Passwords are stored as `{ salt, sha256(salt::password) }` and never
  leave the server (`hasPassword` flag only).
- `session.leave` removes the record and broadcasts; socket close/FIN is
  treated as a departure too (`connected: false` kept for reconnect,
  record kept for `lastAck`/role). Survivors get a `lobby.state`.
- `session.close` (host only) drops all peers, deletes the session.

## Terrain and mods, and who can see a session (K1)

- `session.state` (and `lobby.state`, `session.list` rows, `session.created`)
  carry the session's `world` and `requiredMods` at the top level and in
  `settings`, so a client **can refuse itself** before doing anything: compare
  `world` with its own `worldName` and `requiredMods` with its loaded mods.
- A joiner that states `world` on `session.join` is checked by the server:
  mismatch -> `world-mismatch { detail, world, requiredMods }`. A joiner that
  **omits** `world` (older client) is still admitted, exactly as before; the
  server cannot know its terrain, so `session.state.world` is how that client
  learns it must check (an old client ignores the field).
- **Listing.** `GET /v1/sessions` and `session.list` show public sessions.
  Private sessions and sessions with nobody connected (past the 60 s grace) are
  listed only to:
  - the **admin token** (`GET /v1/sessions?all=1` with `x-eem-admin`: every
    session, private and empty included, no age limit);
  - the session's **creator**, identified by a server-issued token, not a
    claim: `session.created` and `POST /v1/session` return `creatorToken` (256
    bits, hex; only its hash is stored and persisted). Send it as the
    `x-eem-creator` header on `GET /v1/sessions`, or as `creatorToken` on
    `session.list`. It is distinct from the resume token, never appears in a
    broadcast, and a session made by an implicit `session.join` has none.
  - a private session's member over the websocket (unchanged).
  The join code is never part of any listing.
- Session changes over HTTP (branches, snapshots) are in `docs/BRANCHES.md`.

## Roles

`host` → `admin` → `editor` → `viewer`. First joiner is host.
Requested `role` on join is honored only for `editor`/`viewer`
(anything else falls back to `editor`); rejoins keep their stored role.

| Action | host | admin | editor | viewer |
|---|---|---|---|---|
| `op.submit` (edit) | ✅* | ✅* | flag-gated | ❌ |
| `lobby.settings` | ✅ | ✅ | ❌ | ❌ |
| `lobby.role` grant | anything | editor↔viewer only | ❌ | ❌ |
| `lobby.kick` | anyone but host | editor/viewer | ❌ | ❌ |
| `snapshot.create` (`save`) | ✅* | ✅* | flag-gated | ❌ |
| `snapshot.restore` (`restore`, default false) | ✅ | flag-gated | flag-gated | ❌ |
| `test.propose` (`test`) | ✅* | ✅* | flag-gated | ❌ |
| `test.start` | ✅ | ✅ | ❌ | ❌ |
| `session.close` | ✅ | ❌ | ❌ | ❌ |

\**Host/admin bypass permission flags; editors obey them; viewers are
denied op submission outright (`canDo`).*

- Host handoff: `lobby.role { clientId: X, role: 'host' }` (host only) —
  old host becomes `admin`.
- Host leaving: earliest-connected `admin` promoted, else earliest client.
- Denied role changes → `role-denied` / `bad-role` / `unknown-client`.

## Permissions

`lobby.settings { permissions: { edit?, undo?, save?, restore?, test?, lock? } }`
(host/admin). Defaults: everything `true` except `restore: false`.
Meaning: "may an **editor** do this?" — see table above.

## Presence of self-service state

- `lobby.update { ready?, name? }` → `lobby.state` broadcast.
- `lobby.state` carries `{ sessionId, hostId, settings(public), maxPlayers,
  clients[{ clientId, name, role, ready, connected, lastSeen }],
  testProposal? }`. No password material, ever.

## Versions & mods (see also `docs/COMPAT.md`)

- `eemVersion` major must match the server major (`EEM_VERSION`);
  absent = legacy client, allowed. Mismatch → `incompatible-eem`.
- `armaVersion` is informational; mixed builds set `armaMismatch: true`
  on `session.state` (warning, not denial).
- `requiredMods[]` + `enforceMods`: missing mods are reported in
  `session.state.missingMods` (warn) or reject the join with
  `missing-mods` + the missing list (enforce). Name matching is
  case-insensitive.

## Multiplayer test flow

1. `test.propose { mode: 'mp-preview', joinHint? }` → server takes a
   `test-autosave` snapshot → `test.proposal { proposalId, …, snapshotRev }`
   + `lobby.state` (carries `testProposal` with accept/decline lists).
2. `test.vote { proposalId, accept }` → `test.tally { accept[], decline[] }`
   (viewers get `op-denied`).
3. `test.start { proposalId }` (host/admin → else `test-denied`) → fresh
   `test-start` snapshot → `test.started { …, accepted[], snapshotRev }`,
   proposal cleared.
4. Back in Eden: `test.return { since }` replays `op.broadcast` tail
   (or `resync.required` past the 200-op storm cap / trimmed history).

## Error codes (lobby scope)

`bad-code`, `wrong-password`, `session-full`, `join-missing-ids`,
`session-exists`, `incompatible-eem`, `missing-mods`, `role-denied`,
`bad-role`, `unknown-client`, `lobby-denied`, `op-denied`, `test-denied`,
`unknown-proposal`, `bad-test-mode`, `unknown-session`, `world-mismatch`, `kicked` (frame,
not error).

## LAN / peer-to-peer and dedicated launch

```
node server/src/index.ts --host [--port 8090] [--admin-token T] [--data DIR]
```

- `--host` (alias `--lan`) binds 0.0.0.0, **requires** an admin token (one is
  generated and printed if `--admin-token` is absent), and prints the
  `ws://<ip>:<port>` addresses of every non-internal IPv4 interface. Open the
  firewall for the TCP port if players cannot connect (on Windows, accept the "Allow access" dialog the first time). Per-session passwords
  remain available through `lobby.create`.
- `--bind ADDR` sets the bind address explicitly (default 127.0.0.1, local
  only). Without `--host`, a non-loopback bind is reported as mode `dedicated`
  and also mints an admin token if none is given.
- The admin token only gates `/admin/api` and the admin override; it does NOT
  stop players from creating or joining sessions. To require a password on
  every new session, add `--require-password` (session.create without one is
  refused with `password-required`).
- `--data` defaults to a per-user dir (`%LOCALAPPDATA%/EEM/server`), where
  `eem-server.log` is written.
- `GET /v1/health` (and `/health`) returns `{ok, v, sessions, mode, auth, serverVersion}`;
  a launcher can probe it before pointing Arma at the address.
- Two Arma instances on one PC are fine server-side (no per-name or per-IP
  identity limit at this scale); the clientId must simply differ per instance.
