# Architecture — Eden Editor Multiplayer (EEM)

## Big picture

```text
Arma 3 Eden Client A (SQF addon) ──┐
                                    │  WebSocket (primary)
                                    ▼  HTTP poll/send (fallback, same JSON)
                    Collaborative Session Server (Node, zero-dep)
                                    │  revision-ordered broadcast
                                    ▼
Arma 3 Eden Client B (SQF addon) ──┘
```

Design rule borrowed from the reference project (tpf2-multiplayer): keep a
single authoritative ordering point (the server), keep game-specific knowledge
at the edges (the 3DEN adapters). Unlike the reference project, EEM needs no
native hooks: Arma 3 exposes a public 3DEN scripting API (see
`docs/3DEN_API_AUDIT.md`). The only native code is a transport-only
`callExtension` bridge (no memory access, no hooks).

## Layers

```text
Eden engine ⇄ SQF adapter ⇄ Transport ⇄ Server ⇄ SQF adapter ⇄ Eden engine
                (addon/)      (ext/)     (server/)
```

### 1. SQF adapter (`addon/`)

| File | Responsibility |
|---|---|
| `config.cpp` + `CfgFunctions` | addon registration (`EEM` tag), Eden `init3DEN.sqf` hook |
| `scripts/init3DEN.sqf` | entry point: identity init → net connect → register EH → baseline snapshot |
| `functions/fn_identity.sqf` | UUID ⇄ EdenID maps in `missionNamespace`, stable across reconnect via snapshot |
| `functions/fn_snapshotLocal.sqf` | enumerate `all3DENEntities`, hash per-entity significant state |
| `functions/fn_capture.sqf` | `OnHistoryChange` → debounce → re-snapshot → diff → emit local ops |
| `functions/fn_applyRemote.sqf` | apply-guard + `collect3DENHistory` + idempotent per-op apply |
| `functions/fn_presence.sqf` | throttled selection/camera broadcast (never persisted) |
| `functions/fn_locks.sqf` | soft-lock request/display |
| `functions/fn_undo.sqf` | collaborative per-user undo (inverse ops) |
| `scripts/net.sqf` | transport shim over `callExtension "EEM"` with outbox queue + poll loop |

Echo-guard mechanism (safe Arma-compatible choice): a **counter**
`EEM_applyDepth` in `missionNamespace`, incremented before and decremented
after every scripted apply (try/finally equivalent via `isNil` checks —
SQF has no exceptions for this path, decrement is unconditional at block end),
plus a short `EEM_captureSuspendUntil` timestamp. Capture drops diffs while
`EEM_applyDepth > 0` or `diag_tickTime < suspendUntil`. A second idempotency
filter drops diffs identical to a recently applied remote `operationId`.
Counters (not booleans) are used so nested applies (composition paste) nest
safely.

### 2. Transport (`extension/` + `scripts/net.sqf`)

- Primary: WebSocket, JSON frames (see `docs/PROTOCOL.md`).
- Fallback: HTTP `POST /v1/send`, `GET /v1/poll?since=&timeoutMs=` — identical
  JSON envelope, for extensions that can do HTTP but not WS.
- Extension contract (`extension/EEM_EXTENSION_SPEC.md`): `connect`, `poll`,
  `send`, `disconnect`. Reference behavior tested by `tests/` over real
  sockets; in-engine framing UNVERIFIED — requires Arma 3 Eden runtime test.

### 3. Server (`server/`)

Zero-dependency Node.js (`node server/src/index.js`). Modules:

| Module | Responsibility |
|---|---|
| `server/src/server.js` | HTTP + RFC6455 WebSocket upgrade, routing, static file serving for dev UI |
| `server/src/session.js` | session create/join/leave/close, client records, roles |
| `server/src/operations.js` | validation, `operationId` dedupe, monotonic revision assignment, op log |
| `server/src/snapshots.js` | snapshot build (fold ops), restore, validation, compaction |
| `server/src/presence.js` | ephemeral presence fan-out (no persistence, 10 Hz cap per client) |
| `server/src/protocol.js` | message envelope validation, version negotiation (`protocolVersion: 1`) |
| `server/src/store.js` | pluggable persistence (default: in-memory + JSONL file log) |

Authoritative rules:
- Only the server assigns `revision` (monotonic per session, starts at 1).
- Clients send ops with `revision: 0` (unassigned); server stamps and broadcasts.
- Clients never rewrite history; undo = new inverse op with new revision.
- Presence and locks are ephemeral; ops and snapshots are durable.

### 4. Operation flow

```text
LOCAL:  user edit → OnHistoryChange → debounce → diff → op(rev 0)
        → send → server stamps rev N → broadcast → self-ack (no re-apply)
REMOTE: WS frame → validate → if op.clientId == self: ack only
        → else EEM_applyDepth++ → collect3DENHistory apply → update maps
        → EEM_applyDepth-- → no capture emitted
```

### 5. Data model

- **Identity:** `entityUuid` (`ent_<16 hex>`) created by originating client,
  mapped to local Eden ID on each machine (`fn_identity.sqf`). Never reused.
- **Op:** envelope in `docs/PROTOCOL.md` (`operationId`, `clientId`,
  `sessionId`, `revision`, `entityId`, `type`, `payload`, `baseRevision`,
  `timestamp`, `protocolVersion`).
- **Snapshot:** `{ sessionId, revision, createdAt, entities: [...], mission: {...} }`.
  Join = latest snapshot + ops after snapshot revision.
- **Presence:** `{ clientId, name, selection: [uuid], camera: {...}, lock: uuid? }`,
  2–4 Hz, separate channel, never written to op log.

### 6. Milestone 1 scope vs later phases

- M1 (this drop): create/transform/delete + attribute passthrough, 2-client
  convergence, echo-loop freedom, basic snapshot, reconnect catch-up.
  Connections, mission attrs, locks (soft display only), per-user undo: protocol
  fields + SQF stubs present, full semantics in `docs/CONFLICTS.md` / `SYNC.md`.
- Later: waypoint ordering, composition batches, branches/merge (see `SYNC.md`).

## Failure handling

- Duplicate frame → dropped by `operationId` set (server) and seen-cache (client).
- Out-of-order frame → client buffers until `lastApplied+1` or requests
  `sync.request (since=lastApplied)` after 2 s gap.
- History compacted → server answers `resync.required` → client fetches snapshot.
- Server restart → replays JSONL log; clients reconnect with `since`.
