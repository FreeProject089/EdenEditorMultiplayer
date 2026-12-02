# Architecture

EEM has four parts: the Arma addon, the native extension, the Node server and the EEM app. The server
is the single authority. Each editor runs its own Eden and its own copy of the addon.

```text
Eden A  <->  addon (SQF)  <->  extension (DLL)  <->  server (Node)  <->  extension  <->  addon  <->  Eden B
                                                        |
                                              EEM app (launcher), web console
```

## Parts

| Part | Folder | Role |
|---|---|---|
| Addon | `addon/` | captures Eden edits, applies remote ops, draws presence, the Eden panel and menu |
| Extension | `extension/` | `EEM_x64.dll`: WebSocket/HTTP transport and the mission-folder file sync |
| Server | `server/` | sessions, revisions, branches, snapshots, permissions, persistence, admin API |
| EEM app | `launcher/`, `app/` | starts the server and Arma, installs the mod, shares the server, web console |

The extension is the only native code. It never reads game memory and never hooks the engine. Its only
disk writes are mission-folder files other than `mission.sqm`. Arma 3 exposes the 3DEN scripting API,
so everything else is SQF.

## Addon

The addon is a `CfgFunctions` library with the `EEM` tag (`addon/functions/fn_*.sqf`, about 400
files). `addon/scripts/init3DEN.sqf` is the Eden entry point: it resets session state, installs the
Eden event handlers and the frame pump, connects, and applies the launch intent.

| Group | Functions | Role |
|---|---|---|
| Capture | `fn_captureOnHistory`, `fn_captureTick`, `fn_captureDiff`, `fn_snapshotLocal` | mark dirty on `OnHistoryChange`, re-snapshot, diff, emit ops |
| Apply | `fn_applyRemoteOp`, `fn_apply*`, `fn_applyBusy` | apply one remote op inside `collect3DENHistory` |
| Identity | `fn_identityAttach`, `fn_resolveAny` | entity UUID to Eden id maps |
| Transport | `fn_netConnect`, `fn_ext*`, `fn_sendOp`, `fn_drainInbox`, `fn_dispatchMsg` | `callExtension` calls, inbox, message dispatch |
| Heal and resync | `fn_heal*`, `fn_resync*`, `fn_stateDigest` | digest comparison and per-entity repair |
| Presence | `fn_presence*`, `fn_live*`, `fn_ping*`, `fn_draw*` | cameras, selections, live drags, pings |
| Undo | `fn_undoMyLast` | collaborative undo (inverse ops) |
| Missing content | `fn_missing*` | park entities whose class or mod is not loaded |
| Mission files | `fn_mfile*`, `fn_localCopy*` | extension binding, status line, local copy of the mission |
| Preview | `fn_preview*` | survive an Eden preview (Play) |
| Terrain | `fn_world*` | wrong terrain: switch, stay detached, follow |
| Launch intent | `fn_intent*` | read the intent file written by the EEM app |
| Eden UI | `fn_dock*`, `fn_menu*`, `fn_act*`, `fn_main*` | panel, menu bar, main-menu screen |
| Frame pump | `fn_pump` | per-frame work that must not depend on scheduled threads |
| Autotest | `fn_at*`, `fn_autotest` | engine tests, only in the `@EEM-TEST` build |

### Echo guard

A scripted change creates an Eden history entry and fires `OnHistoryChange`, like a local edit. Without
a guard every remote op would be captured and sent back.

- `EEM_applyDepth` (a counter, so nested applies nest) is raised around every scripted apply, and `EEM_captureSuspendUntil` adds a short time window. Capture drops diffs while either is active.
- Capture also drops a diff identical to a just-applied remote op.
- The server drops duplicate `operationId`s, and a client does not re-apply its own echo.

### Operation flow

```text
local:  edit -> OnHistoryChange -> debounce -> diff -> op (revision 0) -> send
        -> server stamps revision N -> op.ack to the author, op.broadcast to the branch
remote: frame -> dispatch -> applyDepth++ -> collect3DENHistory apply -> update maps -> applyDepth--
```

Each remote op is one local undo step with a recognisable label. Collaborative undo is an inverse op,
never a forwarded Ctrl+Z ([CONFLICTS.md](CONFLICTS.md)).

### Eden API facts the design relies on

- Eden has no per-entity change event. `OnHistoryChange` is a dirty flag; capture is poll and diff.
- Only committed history entries are observable. Intermediate drag positions are read from the live entity by the frame pump for the `live.update` stream.
- `OnUndo` / `OnRedo` say that a gesture happened, not what it changed; EEM re-diffs after it.
- Groups are connections (`Group`), not attributes. Waypoints are `[group, index]`; Eden has no insert-at-index call, so placing a waypoint means deleting and recreating the ones after it (`fn_wpEnsureRank`).
- Triggers and markers have interdependent attributes: they are applied as one `collect3DENHistory`.
- A paste has no atomic API; it replays as several `entity.create` ops sharing one `batch`.
- SQF has no socket API. `callExtension` is the only bridge, hence the extension.

### Web panel bridge

The Eden web panel (`addon/ui-src`, generated into `addon/ui/panel.html` by `tools/gen_panel.cjs`) runs
in a `CT_WEBBROWSER` control. The only way out of the page is `A3API.SendAlert(text)`, answered by the
control's `JSDialog` event handler (`fn_panelRecv`); the only way in is
`ctrlWebBrowserAction ["ExecJS", ...]`. `addon/ui-src/bridge.js` is built around three engine facts,
taken from the arma-webui project:

- page → SQF text is truncated at 10240 characters without warning, so a larger message is split into `CHUNK` frames;
- the JSON is forced to ASCII (`\uXXXX`) so characters and bytes are the same count;
- SQF → page payloads are base64, because they are spliced into JavaScript source by `format`.

Every call name is checked again on the SQF side (`fn_panelCall`): the page is not a trust boundary.
`tools/panel_bridge.test.mjs` runs the bridge in a Node VM against a fake `A3API`; delivery and
rendering inside Eden need the engine.

The engine pitfalls hit while building EEM are listed in `AGENTS.md` section 4.

## Extension

`callExtension "EEM"` with the array form. Functions: `connect`, `poll`, `send`, `resume`,
`disconnect`, and `mfile.*` for mission files. `poll` always returns a well-formed JSON array that fits
the engine's output buffer; a frame too large for one call is delivered as `ext.chunk` parts. The
contract is `extension/EEM_EXTENSION_SPEC.md`.

## Server

Zero runtime dependencies. Strict TypeScript run directly by Node 22.18+ with type stripping
(`node server/src/index.ts`).

| Module | Role |
|---|---|
| `index.ts` | command line, startup, shutdown |
| `config.ts`, `envfile.ts` | settings from the config file, flags, environment and `.env` |
| `server.ts` | HTTP, WebSocket upgrade, routing, message dispatch |
| `protocol.ts` | envelope and op validation, versions, permissions table |
| `session.ts` | session records, members, codes |
| `lobby.ts` | roles, permissions, join checks (pure logic) |
| `operations.ts` | dedupe, revision stamping, op log |
| `snapshots.ts` | fold, snapshots, restore, convergence digest |
| `gitops.ts` | diff, revert, branches, three-way merge (pure logic) |
| `presence.ts` | presence fan-out and deltas |
| `mfiles.ts` | mission-file tables, blobs, merges |
| `archive.ts`, `export.ts` | history archive export and import, mission export |
| `activity.ts` | activity feed and per-author grouping |
| `store.ts` | persistence: memory plus one JSONL log per session |
| `admin.ts`, `admin_page.ts` | admin API and web console |
| `limits.ts` | token comparison, resume tokens, rate limiting, local-request test |
| `lan.ts` | argument parsing, per-user data folder, shareable LAN addresses |
| `discover.ts` | public session list and version report |
| `armamods.ts` | the list of official DLC |
| `logging.ts` | rotating server log |
| `types.ts` | shared types (no runtime code) |

Rules:

- Only the server assigns `revision`: monotonic per session, shared by all branches.
- Clients send ops with `revision: 0`.
- History is never rewritten. Undo, revert, restore and merge append new ops.
- Presence, locks, live edits and pings are ephemeral. Ops and snapshots are durable.
- On restart the server replays each session's JSONL log.

## Data model

- **Entity id**: `ent_<hex>`, created by the originating client, mapped to the local Eden id on each machine. Never reused.
- **Op**: the envelope in [PROTOCOL.md](PROTOCOL.md).
- **Snapshot**: the folded state at a revision (entities, connections, mission attributes, file table). A join gets the latest snapshot and the ops after it.
- **Presence**: name, colour, camera, selection, edited entity, branch. Never written to the op log.

## Reaching the server

One TCP port (8090 by default) carries WebSocket and HTTP.

- **LAN or port forward**: `ws://<ip>:8090`. EEM adds no firewall rule; Windows may show its own dialog the first time the server program listens for other PCs.
- **cloudflared tunnel**: the EEM app downloads a pinned cloudflared after a click, checks its SHA-256 before every start and runs a tunnel to the local server (`launcher/src/tunnel.ts`). Clients use the `wss://` address it prints. The app refuses to tunnel to a server without an admin token.
- **TLS reverse proxy** (Caddy, nginx): terminates TLS and forwards the WebSocket upgrade to a server bound to loopback ([HOSTING.md](HOSTING.md)).

A request is local only when the socket and the `Host` header are loopback and no proxy header is
present (`limits.reallyLocal`). With no admin token configured, admin rights go to local requests
only. Rate limits use the forwarded client address behind a local tunnel.

## Failure handling

| Event | Handling |
|---|---|
| Duplicate frame | dropped by `operationId` (server) and the seen-cache (client) |
| Out-of-order frame | parked until `prev` is reached, or `sync.request` after a gap |
| History compacted | `resync.required`, the client fetches a snapshot |
| Desync | digest mismatch, per-entity heal ([SYNC.md](SYNC.md)) |
| Socket lost | the extension reconnects and replays `session.join` with the resume token |
| Eden preview | state survives in `uiNamespace`; the join is resent on return |
| Server restart | JSONL replay; clients reconnect with `since` |
