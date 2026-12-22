# Architecture

<!-- ui-extra: EEM -->

Simple version: [Your first session](../user/first-session.md).

!!! abstract "In short"
    Four programs, one rule: the server decides. The addon turns Eden edits into ops, the extension carries them,
    the server numbers and stores them, and every other editor replays them in its own Eden.

<a id="parts"></a>

## How do the parts talk to each other?

Every editor runs its own Eden and its own copy of the addon. Nobody edits anybody else's game: they all replay the
same log from the server.

```mermaid
flowchart LR
  subgraph PC_A["Editor A's PC"]
    EA["Eden"] <--> AA["Addon (SQF)"] <--> XA["Extension (EEM_x64.dll)"]
  end
  subgraph HOST["Wherever the server runs"]
    S["EEM server (server-rs)"]
  end
  subgraph PC_B["Editor B's PC"]
    XB["Extension"] <--> AB["Addon"] <--> EB["Eden"]
  end
  XA <-- "WebSocket, protocol v1" --> S
  S <-- "WebSocket, protocol v1" --> XB
  APP["EEM app (app-native)"] -. "starts Arma and the server, HTTP" .-> S
  WEB["Web console (/admin/)"] -. "HTTP" .-> S
```

| Part | Folder | Role |
|---|---|---|
| Addon | `addon/` | captures Eden edits, applies remote ops, draws presence, the Eden dock and the EEM menu |
| Extension | `extension/` | `EEM_x64.dll`: WebSocket and HTTP transport, mission-folder file sync, starting the bundled server, the tunnel |
| Server | `server-rs/` | sessions, revisions, branches, commits, snapshots, permissions, persistence, admin API and web console |
| EEM app | `app-native/` | native desktop app: finds Arma, installs the mod, hosts or joins, starts the game in Eden ([App internals](app.md)) |

The wire format is in [Protocol](protocol.md). What each edit category does, and how conflicts, undo and branches
behave, is in [Sync, conflicts and branches](sync.md).

<a id="what-are-server-launcher-and-app"></a>

### Where did `server/`, `launcher/` and `app/` go?

They were removed in 0.7.0. `server/` was the Node server the Rust one replaced; `launcher/` and `app/` were the Node
service and Tauri window the native app replaced. Their history stays in git, and the protocol suite runs against the
Rust binary only.

### Is any native code inside the game?

Only the extension. It never reads game memory and never hooks the engine.

It writes mission-folder files other than `mission.sqm`, and the EEM state files under `%LOCALAPPDATA%\EEM`.
Everything else is SQF: Eden's scripting API (the 3DEN commands) is enough.

<a id="addon"></a>

## How is the addon organised?

As a `CfgFunctions` library with the `EEM` tag: `addon/functions/fn_*.sqf`, about 490 files, plus the autotest cases
in `addon/functions/at/`.

`addon/scripts/init3DEN.sqf` is the Eden entry point. It resets the session state, installs the Eden event handlers
and the frame pump, connects, and applies the launch intent.

??? info "Function groups"
    | Group | Functions | Role |
    |---|---|---|
    | Capture | `fn_captureOnHistory`, `fn_captureTick`, `fn_captureDiff`, `fn_snapshotLocal` | mark dirty on `OnHistoryChange`, take a new local snapshot, diff, emit ops |
    | Apply | `fn_applyRemoteOp`, `fn_apply*`, `fn_applyBusy` | apply one remote op inside `collect3DENHistory` |
    | Identity | `fn_identityAttach`, `fn_joinSend`, `fn_seatProof`, `fn_resolveAny` | entity UUID to Eden id maps |
    | Transport | `fn_netConnect`, `fn_ext*`, `fn_sendOp`, `fn_drainInbox`, `fn_dispatchMsg` | `callExtension` calls, inbox, message dispatch |
    | Heal and resync | `fn_heal*`, `fn_resync*`, `fn_stateDigest` | digest comparison and per-entity repair |
    | Presence | `fn_presence*`, `fn_live*`, `fn_ping*`, `fn_draw*` | cameras, selections, live drags, pings |
    | Undo | `fn_undoMyLast`, `fn_redoMyLast`, `fn_invertOp` | collaborative undo (inverse ops) |
    | Safety | `fn_safetyCopy`, `fn_safetyRestore`, `fn_restoreConfirm` | copy of the scene before EEM replaces it, restore confirmation |
    | Missing content | `fn_missing*` | park entities whose class or mod is not loaded |
    | Mission files | `fn_mfile*`, `fn_localCopy*`, `fn_refPublish` | extension binding, status line, copy on this PC, reference copy |
    | Preview | `fn_preview*` | survive an Eden preview (Play) |
    | Terrain | `fn_world*` | wrong terrain: switch, stay detached, follow |
    | Launch intent | `fn_intent*` | read the intent file written by the EEM app |
    | First start | `fn_setup*` | the first-start setup dialog and the code-sync defaults it sends |
    | Eden UI | `fn_dock*`, `fn_menu*`, `fn_act*`, `fn_main*`, `fn_key*` | dock, menu bar, main-menu screen, keyboard shortcuts |
    | Frame pump | `fn_pump` | per-frame work that must not depend on scheduled threads |
    | Autotest | `at/fn_at*`, `at/fn_autotest` | engine tests; shipped in both builds, started by the `EEM_autotest` mission attribute, always started in `@EEM-TEST` |

### Why does so much run from the frame pump?

Because scheduled SQF threads were seen frozen in Eden while frames kept rendering (AGENTS.md 4.27). Capture, inbox,
digest checks and presence run from `fn_pump` instead.

`tests/pump_contract.test.ts` pins its call list: a function that silently loses its caller fails a test instead of
a feature.

<a id="the-eden-dock"></a>

### The Eden dock: how is it built?

It is generated: native Eden controls written by `tools/gen_dock.cjs`, with every label from `i18n/strings.json`.
The dock, the toolbar buttons, the EEM menu and the small dialogs all come from it.

| Piece | Role |
|---|---|
| `tools/gen_dock.cjs` | writes the block between the `EEM-UI` markers of `addon/config.cpp`, the string table and the run-time tables (`fn_uiStrings`, `fn_dockGeom`) |
| `fn_dockRefresh` | decides what is visible from the `vis` table |
| `fn_dockAct` | runs the buttons |
| `tools/check_dialog.cjs` | reads the generated config and fails on a button without a `case` in `fn_dockAct` |

### What does the dock show?

A header, then one page of cards per tab, repainted twice a second by `fn_dockRefresh`.

- The header holds a coloured dot, one state word, the number of people in a session, one status sentence and a line starting with "Next:" (`dock.next.*`).
- A card is a title with one state line under it. Clicking a title opens that card and closes the page's other card (`fn_dockCardOpen`).
- Buttons that make no sense in the current state are hidden, not greyed (the `vis` table of `fn_dockGeom`).
- **Start tunnel** and **Stop tunnel** start and stop this PC's server and tunnel by hand.

<a id="eem-menu"></a>

### Which entries does the EEM menu have?

The dock's actions, sorted into menus under **EEM** in Eden's top bar (`MenuStrip` in `addon/config.cpp`).

| Menu | Entries |
|---|---|
| **Session** | Connect, Rejoin last session, Disconnect, Host a session, Host a session with a title…, Join by invite…, Sessions list, Copy invite, Copy server address, Use this mission for everyone, Leave session |
| **People** | Who is here, Go to selected person, Ping here, Show / hide other users, Show others only while they edit, Show members on map, Ping sound on / off |
| **Copies** | Work on my own copy, Merge my copy back, Copies list, New copy…, Switch to selected copy, Merge selected copy into…, Delete selected copy |
| **Saves** | Save a version now, Save a version with a name…, Versions list, Restore selected version, Preview selected version, Auto-save, Save mission to disk…, Local backup now |
| **Mission files** | Mission files status, Save mission (starts file sync), Sync mission files on / off, Get the missing mods, the three conflict choices |
| **Export** | Export history…, Open exports folder |
| **Edit** | Undo my last change, Redo my last change, Repair from the server, Check sync |
| **View** | Show / hide EEM panel, Command line, Open settings, Notifications on / off, My name…, Server…, Language |
| **Help** | How it works, Open EEM app, Admin console, Web console, Create a problem report…, About / Credits |

An entry with a keyboard shortcut shows its current keys after its text (next section).

<a id="keyboard-shortcuts"></a>

### How do the keyboard shortcuts work?

One table owns them: the defaults in `fn_keys`, with the person's changes on top. `config.cpp` carries no
`shortcuts[]` any more: the engine reads those once when the addon loads, so they could not follow a change.

| Piece | Role |
|---|---|
| `fn_keys` | the defaults, a combination's code (DIK + 512 Ctrl + 1024 Shift + 2048 Alt, Eden's own form), its text (`keyName` names the key), the checks, the profile |
| `fn_keyDown` | the KeyDown and KeyUp handlers of display 313, installed once per display by `fn_keysDock` (from `fn_pingInit` and every dock refresh, so a display rebuilt by a preview gets them back): runs the bound action once per press |
| `fn_keysDock` | **Settings** > **Keyboard shortcuts…**: the rows, and the wait for new keys after a click |
| `fn_uiMenuLabels` | writes the current keys into the text of the EEM menu entry |

- Storage: profileNamespace `EEM_keys`, only what differs from the defaults (`-1` means no key). No variable means
  every default. The resolved table is in uiNamespace `EEM_keysTable`, which survives a preview (AGENTS.md 4.26).
- A new combination needs Ctrl, Shift or Alt. Refused: Eden's essential keys (new, open, save, save as, merge,
  undo, redo, cut, copy, paste, preview with briefing or camera), Alt+F4, Shift with the camera keys W A S D Q Z,
  and keys another EEM action has. The list comes from `3den.pbo`, dumped with `tools/arma_config_dump.py`.
  Every other shortcut of Eden's menu and context menu is read from the live config, so a mod's entries count too:
  those are accepted with a warning, and EEM takes the keys first (its handler returns true).
- A key typed while display 313's focused control is an edit box goes to the edit box, never to a shortcut.
- A held key repeats KeyDown: a key EEM took (a shortcut, or one pressed while a row waits for keys) stays EEM's until KeyUp, or 1.2 s without a repeat, so a held Delete that cleared a shortcut never deletes in Eden. Any other dock action ends the wait.
- CBA's keybinding is not used: CBA keeps its own keys in the profile, a second place to change the same action.
  EEM works without CBA.
- `menuSetShortcut` is not used either: a key set that way may also be fired by the engine, which would run the
  action twice. The autotest (AT193) logs whether the command exists in the game.

### What does the main-menu EEM screen offer?

The server's sessions and the terrains (`fn_main*`). Pick a terrain, then **Join selected**, **Join by code…**,
**Rejoin last** or **Host on terrain**.

- **Open in Eden** opens Eden on that terrain without a session.
- The screen also has **Connect**, **Refresh**, **Server…**, **Command line…**, **Credits**, a language button and **Close**.

### Why do some dock functions start with `panel`?

They kept their `panel*` names because the dock calls them. The HTML panel they belonged to, an in-game web page,
is gone since 0.7.0.

- `fn_panelAct` runs a dock action.
- `fn_panelHost` and `fn_panelJoin` send the host and join requests.
- `fn_panelTap` hands every server message to `fn_dockTap`.

<a id="the-panel-command-line"></a>

### The panel command line: which commands does it take?

The last card of the panel's **Settings** takes typed commands; `help` prints the list. `fn_dockCmd` parses them.

- The first word is the command; the rest of the line is the argument, taken as is (no quotes, no escaping).
- Most words run the same `fn_dockAct` action as the matching button.
- `save`, `restore` and `host` with a title send their request directly with the argument.
- `host` without `private` hosts a public session.
- The answer shows in the card, under the text box (`fn_cmdOut`, a listbox): the line typed, then every note about it,
  wrapped to the card and coloured by type, kept until the next command (in `uiNamespace`, so a preview keeps it). Notes
  said while the command runs, and the server's reply to a request it sent, land there instead of a toast; the footer
  keeps a one-line status. Enter runs the line, Up and Down recall the last 20.
- A wrong argument to `open`, `branch`, `restore` or `codesync` answers with its usage instead of doing something else.

| Command | What it does |
|---|---|
| `connect`, `disconnect` | Connect to the server, or leave it |
| `host [title] [private]` | Host a session. `private` as the last word makes it reachable only with its code |
| `join <code or invite line>` | Join a session |
| `sessions`, `invite`, `who`, `leave` | List the sessions, copy the invite, open the People tab, leave the session |
| `mine`, `merge [from [into]]` | Your own copy, merge |
| `branch list`, `branch new <name>`, `branch switch <name>`, `branch merge <from> [into]`, `branch delete <name>` | Copies |
| `save [label]`, `versions`, `restore [version]` | Versions |
| `undo`, `redo`, `resync`, `verify` | Undo, redo, repair, check |
| `backup`, `sqm`, `export` | Local backup, save to disk, export the history |
| `codesync on`, `codesync off` | Code sync for the session (host only) |
| `name <text>`, `server <address>`, `lang auto`, `lang en`, `lang fr` | Settings |
| `width compact`, `width normal`, `width wide` | Panel width |
| `peers`, `active`, `toasts` | Display toggles |
| `local` | Start or stop the server of this PC |
| `open <page>` | Open a page: `status`, `sessions`, `people`, `git`, `activity`, `snapshots`, `you`, `docs`, `about`, `content` (`fn_menuOpen`) |
| `perf start [s]`, `perf stop`, `perf status` | Record frame times in the RPT (30 s by default), see [Diagnostics](diagnostics.md) |
| `log debug on`, `log debug off`, `log status` | Debug lines in the RPT, the same switch as **Write debug lines to the log** |
| `app`, `console`, `howto`, `about` | Open the app, the web console, the first-session steps, the credits |

The `eem` program next to the server is a different tool: it talks to a server over the admin API, not to Eden. See
[Tools and the local API](tools.md).

<a id="echo-guard"></a>

### How does EEM avoid sending a remote op back?

Three layers of echo guard. A scripted change fires `OnHistoryChange` exactly like a local edit; without them, two
editors would ping-pong the same op forever.

1. `EEM_applyDepth` is raised around every scripted apply (a counter, so nested applies nest).
   `EEM_captureSuspendUntil` adds a short time window. Capture drops diffs while either is active.
2. Capture drops a diff identical to a remote op it has just applied.
3. The server drops duplicate `operationId`s, and a client does not apply its own echo a second time.

<a id="life-of-an-operation"></a>

### Life of an operation: what happens to one edit?

It goes from Eden A to the server, gets a revision, and is applied in every other Eden.

```mermaid
sequenceDiagram
  participant EA as Eden A
  participant AA as Addon A
  participant S as Server
  participant AB as Addon B
  participant EB as Eden B
  EA->>AA: OnHistoryChange (dirty flag)
  Note over AA: frame pump: debounce,<br/>local snapshot, diff
  AA->>S: op.submit (revision 0, baseRevision)
  Note over S: validate, check rights,<br/>stamp revision N, append to log
  S-->>AA: op.ack (revision N)
  S->>AB: op.broadcast (revision N, prev)
  Note over AB: park until prev is applied
  AB->>EB: applyDepth++, collect3DENHistory apply
  Note over AB: update id maps, applyDepth--
```

Each remote op becomes one local undo step with a recognisable label. Collaborative undo sends an inverse op, never
a Ctrl+Z: the top of your local history may be somebody else's edit ([Sync](sync.md#collaborative-undo)).

<a id="what-the-design-assumes-about-eden"></a>

### What does the design assume about Eden?

These engine facts shape capture and apply. Most explain why a simple UI gesture is a small project in SQF.

| Eden fact | Consequence in EEM |
|---|---|
| No per-entity change event; `OnHistoryChange` is a dirty flag | capture polls and diffs |
| Only committed history entries are observable | the frame pump reads drag positions from the live entity for `live.update` |
| `OnUndo` and `OnRedo` say a gesture happened, not what changed | EEM diffs again after them |
| Groups are connections (`Group`); waypoints are `[group, index]`; no insert-at-index call | see `fn_wpEnsureRank` |
| Trigger and marker attributes depend on each other | applied as one `collect3DENHistory` |
| A trigger's or marker's rotation is one number | sent as `[0, 0, dir]` (`fn_hashEntity`), only the third value written back (`fn_setAttrAny`) |
| A paste has no atomic API | replayed as several `entity.create` ops sharing one `batch` |
| SQF has no socket API | `callExtension` is the only bridge, hence the extension |

The engine pitfalls met while building EEM are in AGENTS.md section 4. Read it before your first SQF change; every
entry cost somebody an evening.

<a id="extension"></a>

## How does the addon reach the network?

Through the extension, `"EEM" callExtension ["fn", args]`. `poll` always returns a well-formed JSON array that fits
the engine's output buffer; a frame too large comes out as `ext.chunk` parts.

When the game hosts, the extension starts the server as a child process tied to the game by a Job Object. Functions,
hosting and mission files: [Extension](extension.md).

<a id="server"></a>

## How is the server built?

As one Rust binary from `server-rs/`, standard library only, no third-party crate. It reads and writes the same JSON
as the Node server it replaced, byte for byte, so the switch needed no protocol change.

- `unsafe` is denied everywhere except `src/sys.rs`: operating-system randomness on Windows, and the stop signal
  handlers.
- One reader thread per connection, one dispatcher thread that takes the state lock once per batch of messages, and
  a small pool of writer threads.
- Everything one socket receives during a batch leaves in one write.
- A peer whose socket accepts nothing for 10 s is cut.

```mermaid
flowchart TB
  NET["transport.rs, ws.rs, http.rs, net.rs<br/>sockets, frames, HTTP routes"] --> DISP["handlers.rs, handlers2.rs<br/>message dispatch"]
  DISP --> RULES["protocol.rs, lobby.rs, limits.rs<br/>validation, roles, rate limits"]
  DISP --> CORE["operations.rs, snapshots.rs, gitops.rs<br/>revisions, fold, digest, diff, merge"]
  DISP --> PROJ["project.rs, projh.rs, projr.rs<br/>commits, replicas, handoff"]
  DISP --> EPH["presence.rs<br/>presence, live, pings"]
  CORE --> STORE["store.rs, mfiles.rs<br/>log, snapshots, file tables on disk"]
  PROJ --> STORE
```

Five rules hold everywhere in it:

| Rule | What it means |
|---|---|
| Only the server assigns `revision` | monotonic per session, shared by all branches |
| Clients send ops with `revision: 0` | a client proposes; the server decides |
| History is never rewritten | undo, revert, restore and merge append new ops |
| Presence, locks, live edits and pings are ephemeral | ops, commits and snapshots are durable |
| Restart reads the log back | the server carries on from each project's head |

The 0.7 projects layer (commits, checkpoints, replicas on every member, offline push, host handoff) is specified in
[PROJECTS.md](../PROJECTS.md). Flags, settings, data folder, deployment and capacity: [Server](server.md), and its
[Rust specifics](server.md#rust-server).

??? info "Modules of `server-rs/src`"
    | Module | Role |
    |---|---|
    | `main.rs`, `config.rs` | command line, settings from the config file, flags and environment, startup and shutdown |
    | `transport.rs`, `net.rs`, `ws.rs`, `http.rs` | sockets and threads, WebSocket framing and `frag`, HTTP routes |
    | `server.rs` | the whole server state behind the one lock: peers, fan-out, sessions in memory, timers |
    | `handlers.rs`, `handlers2.rs` | dispatch of every client kind |
    | `protocol.rs` | envelope and op validation, client kinds, op types, code-key rule, versions |
    | `session.rs`, `lobby.rs` | session records, members, codes, roles, permissions, join checks |
    | `operations.rs` | dedupe and revision stamping: the one place where authority is applied |
    | `snapshots.rs` | fold, snapshots, restore, convergence digest |
    | `gitops.rs` | diff, revert, branches, three-way merge and its caps |
    | `project.rs`, `projh.rs`, `projr.rs` | projects: hash chains, commits, content-addressed objects, replicas, offline push, host handoff |
    | `presence.rs`, `palette.rs` | presence fan-out and deltas, member colours |
    | `mfiles.rs`, `mfh.rs` | mission-file tables, blobs, merges |
    | `store.rs` | persistence, durable writes, damaged-file handling |
    | `archive.rs`, `export.rs` | history archive export and import, mission export |
    | `activity.rs`, `discover.rs` | activity feed, public session list and version report |
    | `admin.rs`, `console_assets.rs` | admin API and the web console (`console_assets.rs` is generated) |
    | `local.rs` | `/v1/local/*`, the developer API for tools on the same machine ([Tools](tools.md)) |
    | `metrics.rs` | server metrics: the log line, `GET /admin/api/metrics`, captures ([Diagnostics](diagnostics.md)) |
    | `cli.rs`, `bin/eem.rs` | the `eem` command line, also reachable as `eem-server <word>` |
    | `limits.rs`, `crypto.rs` | token comparison, rate limiting, local-request test, hashing |
    | `json.rs`, `omap.rs` | JSON with JavaScript's exact semantics, insertion-ordered maps |
    | `logging.rs`, `sys.rs` | server log and crash dumps, platform calls |
    | `version.rs` | generated by `tools/gen_version.cjs` from `version.json` |

<a id="data-model"></a>

## What data does EEM keep?

Entities, ops, snapshots, commits, and presence that is never stored.

| Item | What it is |
|---|---|
| Entity id | `ent_<hex>`, created by the originating client and mapped to the local Eden id on each machine; never reused |
| Op | the envelope in [Protocol](protocol.md) |
| Snapshot | the folded state at a revision (entities, connections, mission attributes, file table); a join gets the latest snapshot and the ops after it |
| Commit | a named, hash-chained point in a project's history ([PROJECTS.md](../PROJECTS.md)) |
| Presence | name, colour, camera, selection, edited entity, branch; never written to the op log |

<a id="reaching-the-server"></a>

## How do players reach the server?

On one TCP port, 8090 by default, carrying WebSocket and HTTP. One server runs per PC: the game and the app share
`%LOCALAPPDATA%\EEM\hosting.json`, and whoever starts it owns it ([Extension](extension.md#hosting)).

| Route | How |
|---|---|
| LAN, VPN or port forward | `ws://<ip>:8090`. EEM adds no firewall rule; Windows shows its own dialog the first time the server listens for other PCs |
| cloudflared tunnel | the app downloads a pinned cloudflared after a click; the app or the extension checks its SHA-256 before every start. Clients use the `wss://` address it prints |
| TLS reverse proxy (Caddy, nginx) | terminates TLS and forwards the WebSocket upgrade to a server bound to loopback ([Server](server.md#tls-with-a-reverse-proxy)) |

## Who counts as a local caller?

A request whose socket and `Host` header are loopback, with no proxy header. With no admin token configured, admin
rights go to local requests only.

- A loopback bind also listens on the other family's loopback: `ws://localhost:PORT` works whether `localhost` is
  `127.0.0.1` or `::1`.
- Behind a trusted proxy, rate limits use the forwarded client address.

<a id="failure-handling"></a>

## What happens when something breaks?

The client notices it is not where the server is, and asks for the missing part.

| Event | Handling |
|---|---|
| Duplicate frame | dropped by `operationId` (server) and the seen-cache (client) |
| Out-of-order frame | parked until `prev` is reached, or `sync.request` after a gap |
| Gap too large, or history no longer held | `resync.required`; the client fetches a snapshot |
| Desync | digest mismatch, then a per-entity heal ([Sync](sync.md#desync-repair)) |
| Socket lost | the extension reconnects and replays `session.join` with the resume token |
| Eden preview | state survives in `uiNamespace`; the join is sent again on return |
| Server restart | the log is read back; clients reconnect with `since` |
| A store file does not read | moved aside as `.bad-<ms>`, salvaged or rebuilt, reported in `storeErrors` ([server-rs README](../../server-rs/README.md)) |
| EEM replaces the scene (restore, join, branch switch, resync delete) | a safety copy is kept first in the Arma profile ([Sync](sync.md#safety-copy)) |
