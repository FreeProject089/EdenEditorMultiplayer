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
`unknown-proposal`, `bad-test-mode`, `unknown-session`, `kicked` (frame,
not error).
