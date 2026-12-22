# The server

Simple version: [Hosting and joining](../user/hosting.md).

!!! abstract "In short"
    The Rust server in `server-rs/` decides: it numbers every change, checks who may make it, stores the history
    and relays it. One TCP port, 8090 by default. It needs no mod, and players never start it by hand: the app and
    the dock do.

<a id="rust-server"></a>
<a id="build-it-and-run-it"></a>

## How do I build and run it?

Build with a stable Rust toolchain; no crate is downloaded.

```bash
cd server-rs
cargo build --release
```

The binary is `server-rs/target/release/eem-server.exe` on Windows, `server-rs/target/release/eem-server` on Linux.
Build on the target machine (x86_64 or arm64), or make a static Linux binary from anywhere:

```bash
rustup target add x86_64-unknown-linux-musl
CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld cargo build --release --target x86_64-unknown-linux-musl
```

Then start it:

```bash
eem-server                                  # this PC only, 127.0.0.1:8090
eem-server --host                           # the LAN: binds 0.0.0.0 and prints the addresses to share
eem-server --port 8090 --data /var/lib/eem --dedicated
eem-server --config /etc/eem/eem-server.json
```

One port carries both the WebSocket and the HTTP routes. On first start the server prints its data folder, its
addresses and where its admin token lives. Every build requirement is in [Build](build.md).

### Which mode does a start give me?

The flags decide the mode, and the mode decides the bind and the token rule.

| Mode | How you get it | Bind | Admin token |
|---|---|---|---|
| local | no flag | `127.0.0.1` | `admin.token`, created on first start |
| LAN | `--host` or `--lan` | `0.0.0.0` | `admin.token`, created on first start |
| dedicated | `--dedicated`, or a configuration file | `127.0.0.1` unless `bind` or `--bind` says otherwise | required on any bind that is not loopback |
| public | `--public` or `EEM_PUBLIC=1` | `0.0.0.0` unless `bind` is set | always required, never generated |

IPv4 must always work: the game's client does not fall back from IPv6.

- A loopback bind listens on `127.0.0.1` and `::1`.
- Binding `0.0.0.0` adds `::1`.
- Binding `::` adds `0.0.0.0` when the system has no dual stack.

<a id="how-it-is-put-together"></a>

## How is it put together?

One reader thread per connection, one dispatcher, and a pool of writer threads.

```mermaid
flowchart LR
  C1["Client socket"] --> R1["Reader thread"]
  C2["Client socket"] --> R2["Reader thread"]
  R1 --> D["Dispatcher, one state lock per batch"]
  R2 --> D
  D --> S[("Data folder: projects, logs, objects")]
  D --> W["Writer pool"]
  W --> C1
  W --> C2
  H["HTTP: health, info, admin console"] --> D
```

1. The dispatcher takes the state lock once per batch of messages.
2. It applies them and appends them to the log.
3. It hands the answers to the writer pool: half the CPUs, between 2 and 8 threads.
4. Each socket gets at most one write per batch.

A peer that accepts nothing for 10 seconds is cut off, so one stuck client cannot hold the others back.

`unsafe` is denied everywhere except `server-rs/src/sys.rs`, which wraps the Windows random source and the stop
signals. `SIGINT`, `SIGTERM` and closing the Windows console all stop the server cleanly.

<a id="settings"></a>

## How do I configure it?

With flags, environment variables or a JSON file. Highest first: flag, environment variable, configuration file,
default.

The port follows the same order: `--port`, then `EEM_PORT`, then `PORT`, then the file, then 8090.

<a id="command-line-flags"></a>

### Which command-line flags are there?

Sixteen: port, bind and mode, data folder, token and config file, caps, retention, the data cap, the local API's writes, help.

??? info "Every flag"
    | Flag | Meaning |
    |---|---|
    | `--port N` | listen port |
    | `--bind ADDR` | listen address |
    | `--host`, `--lan` | LAN mode, binds `0.0.0.0` |
    | `--data DIR` | data folder |
    | `--admin-token T` | admin token |
    | `--config FILE` | configuration file |
    | `--dedicated` | strict mode: refuse a network bind without an admin token |
    | `--public` | public mode |
    | `--require-password` | refuse to create a session without a password |
    | `--max-clients N` | connection cap |
    | `--max-sessions N` | session cap |
    | `--max-players N` | members per session, at most 256 |
    | `--retention-days N` | put idle sessions away (see the `retentionDays` key) |
    | `--max-data-mb N` | once the projects take N MB, refuse new sessions and every write to existing ones (ops, commits, uploads, imports) until room is made (see the `maxDataMb` key) |
    | `--local-api-write` | turn on the write routes of the [local developer API](tools.md#the-local-developer-api) |
    | `--help`, `--version` | print the options or the version and exit; nothing is read or created |

    Any other argument stops the server before it starts, with exit code 2 (`--port=9000` included: the value goes
    after a space). It used to be ignored, so a misspelt `--prot 9000` started a server on 8090.

On a shared machine, keep the token off the command line: process lists show it to every user. Use
`adminTokenFile` or `EEM_ADMIN_TOKEN`.

<a id="configuration-file"></a>

### What goes in the configuration file?

Copy `server/eem-server.example.json` (or `server-rs/packaging/eem-server.example.json`) to `eem-server.json` and
pass it with `--config` or `EEM_CONFIG`.

- Every key is optional.
- An unknown key is reported at start and ignored.
- Keys that start with `_` or `$` are comments.
- A wrong type or an out-of-range value refuses to start.

`retentionDays` moves idle projects to `<data>/trash/` (kept 7 days) and deletes idle 0.6 flat sessions; open
sessions are never touched.

`maxDataMb` caps the size of `<data>/projects/`. Past it, a new session is refused (`storage-full`, with the size
and the cap in the detail, and a `disk.cap_reached` line in the log), and so is every new write to the sessions
already there (an edit, a save, an upload: `storage-full` too), by the game, `/v1/send`, an import or a replace, or
the console's version, branch and restore buttons alike. What they hold stays: members still join, read and
export, and a refused edit tells them why. Before 0.7.0 open sessions kept writing past the cap, so it held nothing
back. The figure is walked at start, kept up as objects and op lines are written, and
walked again every 5 minutes and as soon as a project leaves. The trash is not counted: it empties itself after 7
days, and putting a project there (by hand, `session.close` or retention) is how room is made.

??? info "Every configuration key"
    | Key | Default | Meaning |
    |---|---|---|
    | `port` | 8090 | TCP port, 1 to 65535 |
    | `bind` | `127.0.0.1`, or `0.0.0.0` in public mode | listen address |
    | `adminToken`, `adminTokenFile` | none | admin token, 12 characters or more; a relative file path is read from the configuration file's folder |
    | `dataDir` | per-user folder | data folder, relative to the configuration file's folder |
    | `maxSessions` | 1000 | session cap, 1 to 100000 |
    | `maxClients` | 2048 | connection cap, 1 to 100000 |
    | `maxPlayersPerSession` | 128 | members per session, 1 to 256 |
    | `sessionPasswords` | `optional` | `required` refuses a session without a password |
    | `requirePassword` | `false` | `true` does the same |
    | `logLevel` | `info` | `debug`, `info`, `warn` or `error` |
    | `maxDataMb` | 0 (no cap) | 0 to 10000000 (10 TB), the same from the file, `--max-data-mb`, `EEM_MAX_DATA_MB` and the console. The size in MB `<data>/projects/` may reach before new sessions and new writes are refused with `storage-full`; reads and joins keep working. The trash is not counted |
    | `retentionDays` | 0 (keep everything) | 0 to 36500. Puts away sessions idle for this many days, at start and then once a day. A project (a folder under `projects/`) moves to `<data>/trash/`, kept 7 days as after `session.close`; a session still in the 0.6 flat layout is deleted. Idle means no file of the project changed for that long. An open session, and the project a loopback server was started for, are never touched |

<a id="environment-variables"></a>

### Which environment variables does it read?

The flags' twins (`EEM_PORT`, `EEM_DATA`, `EEM_ADMIN_TOKEN`, `EEM_CONFIG`, `EEM_PUBLIC`), plus connection, proxy and
log settings. Never set `EEM_TRUST_PROXY=1` on a port the internet reaches directly.

??? info "Every operator variable"
    | Variable | Default | Meaning |
    |---|---|---|
    | `EEM_PORT` | 8090 | listen port; wins over `PORT` |
    | `PORT` | none | the port a hosting platform injects, used when `EEM_PORT` is unset |
    | `EEM_DATA` | per-user folder | data folder |
    | `EEM_ADMIN_TOKEN` | none | admin token |
    | `EEM_CONFIG` | none | configuration file, as `--config` |
    | `EEM_PUBLIC` | off | `1`, `true` or `yes` turns on public mode |
    | `EEM_HOME` | `%LOCALAPPDATA%\EEM`, else `$XDG_CONFIG_HOME/eem`, else `~/.config/eem` | the per-user EEM folder (`admin.token`, `.env`) |
    | `EEM_MAX_SESSIONS`, `EEM_MAX_CLIENTS`, `EEM_MAX_PLAYERS` | 1000, 2048, 128 | the same caps as the flags |
    | `EEM_MAX_CONN`, `EEM_MAX_CONN_IP` | 2048, 512 | open connections in total and per address |
    | `EEM_RETENTION_DAYS` | 0 | as `--retention-days` |
    | `EEM_MAX_DATA_MB` | 0 | as `--max-data-mb` |
    | `EEM_MAX_SESSION_MB` | 64 | the history one session keeps in memory, in MB; past it, its writes are refused with `storage-full` (the figure is rebuilt when a session loads, so a restart does not reset it). Nothing trims a history in place, a restore included (it adds ops too): save the mission in Eden and start a new session from it, or raise the cap and restart. A 4-player evening writes a few MB. `0`: no cap |
    | `EEM_BYTES_PER_SEC_KB`, `EEM_BYTES_BURST_MB` | 1024, 16 (a paste of 1500 loadout-heavy units, about 10 KB each, fits the burst) | what one socket may send, sustained and in a burst; past it the message is refused with `rate-limited`, and a socket that keeps going is closed. Uploads (import, objects, mission files, pushes) have their own limits and are not counted |
    | `EEM_TUNNEL` | none | `cloudflared` when this server is reached through a cloudflared tunnel on this machine: only then are `cf-connecting-ip` and `cf-ray` believed, and only on loopback sockets. Read once at start. The EEM app sets it when it starts a server for its tunnel |
    | `EEM_IDLE_MS` | 600000 | unload a session nobody is connected to after this many milliseconds |
    | `EEM_TRUST_PROXY` | off | `1` when only your reverse proxy can reach the port; per-client limits then use the address the proxy sends. Never set it on a port the internet reaches directly |
    | `EEM_PROXY_HEADER` | `X-Forwarded-For` | the one header your proxy uses for the client address |
    | `EEM_ALLOWED_HOSTS` | none | comma-separated DNS names accepted as a same-host `Origin` on a local or LAN server |
    | `EEM_PUBLIC_URL` | none | the addresses players reach this server at, comma-separated, 8 at most (`wss://eem.example.org`). A member who comes back through one of them, after joining through another address, keeps their slot ([Protocol](protocol.md#seat-proof)). Name only addresses that lead to this very server: members send their resume tokens there |
    | `EEM_LOG_LEVEL`, `EEM_LOG_JSON` | `info`, off | log level; `1` writes one JSON object per log line |

??? info "Variables for the game and the test harness, not for operators"
    | Variable | Use |
    |---|---|
    | `EEM_EMBEDDED=1` | set by the extension when the game starts the server; the host leaving then ends the session |
    | `EEM_LOOPBACK`, `EEM_PROJECT_ID` | a single-player server on 127.0.0.1 that opens one project copy |
    | `EEM_ADOPT_*` | host handoff (see [How does another member take over as host?](#how-does-another-member-take-over-as-host)) |
    | `EEM_SHUTDOWN_ON_STDIN=1` | the test control channel: end of input stops the server |
    | `EEM_SERVER_OPTS` | test knobs such as rate limits and timers; read only together with `EEM_SHUTDOWN_ON_STDIN=1`, so a stray copy in production loosens nothing |

<a id="bind-and-token-rules"></a>

### When does it refuse to start?

When the token is too short or missing where one is required. A refused configuration exits with code 2 and one
line on stderr.

- A token shorter than 12 characters is refused.
- Public mode refuses to start without a token, whatever the bind. None is generated: a token you never saw is a
  token you cannot rotate.
- Strict mode (a configuration file, `--dedicated` or public mode) refuses a non-loopback bind without a token.
- Outside strict mode the server always ends up with a token: yours, or `admin.token`.
- A damaged project copy it was told to adopt exits with code 3 before the port opens.

<a id="data-folder"></a>

## Where does the server keep its data?

In one data folder, which is the whole state of the server. Back it up while the server is stopped for a copy that
is consistent to the byte.

| System | Default |
|---|---|
| Windows | `%LOCALAPPDATA%\EEM\server` |
| Linux with `XDG_DATA_HOME` | `$XDG_DATA_HOME/eem/server` |
| Linux | `~/.local/share/eem/server` |

Each session is a project in `<data>/projects/<project id>/`:

| File | Content |
|---|---|
| `log.jsonl` | every accepted op, one per line, hash-chained |
| `commits.jsonl` | the commits |
| `project.json`, `session.json` | identity, join code, settings, members and roles |
| `refs.json` | branch heads |
| `checkpoints.json`, `snapshots.json` | full states the server can restore without replaying the log |
| `mfiles/index.json`, `objects/` | the mission-folder file table and the content-addressed objects |
| `offline/` | pushes made while a member was offline, and anything cut from a torn log |

The server log is `<data>/eem-server.log`, rotated at 8 MiB. Below `debug` level a session id is written as a
fingerprint (`#` and 8 hex characters), the same for every line of that session: a session without a password is
joined by its id, so a log pasted into a bug report should not carry it. `logLevel` `debug` writes the ids in full.

- A removed project goes to `<data>/trash/` and is purged after 7 days.
- A session whose content was replaced by an import (`replace: true`, [protocol](protocol.md#replace)) leaves its old content there too, restored from **Trash** in the console.
- `POST /admin/api/import/inspect` reads an export file and answers what it holds without importing it; `POST /admin/api/import` takes `replace: true` and `visibility`. The game uses `session.import` over the socket instead ([protocol](protocol.md#session-import)) and the app `POST /v1/session/import` ([protocol](protocol.md#http-import)); neither needs the admin token: anyone may import as a new session, as anyone may create one, and only the host or an admin of a session may replace it.
- Objects that no commit, checkpoint or file table references are collected after an hour.

The model behind this (commits, branches, merge bases, replicas) is in [PROJECTS.md](../PROJECTS.md); the sync
rules are in [Sync](sync.md).

### What happens to a 0.6 data folder?

It is migrated the first time each session loads. Nothing of the original is changed.

1. The 0.6 files are `session-<id>.jsonl`, `.meta.json`, `snapshots-<id>.json` and `mfiles-<id>/`.
2. The log is copied line for line.
3. Named versions become commits on `main`; server snapshots become checkpoints.
4. The originals are renamed `*.migrated`. Rename them back to roll back.

<a id="damaged-files"></a>

### What happens when a store file is damaged?

It is moved aside as `<file>.bad-<ms>`, never silently replaced, and the server rebuilds what it can from the other
files.

- Every store file is written to a temporary file in the same folder, flushed, then renamed over the old one.
- On Linux the folder is synced too, so the new name survives a power cut.
- The op log is append-only. A log with a few broken lines keeps every complete one.
- The damage is logged as `store.file_damaged` (`store.file_salvaged` when part was kept) and counted in
  `storeErrors` on `/admin/api/server`.

If you see a `.bad-` file, keep it and report it: a disk or a crash did something the server did not expect. What
happens to each file is in `server-rs/README.md`, "Store durability and damaged files".

<a id="admin-token"></a>

## How does the admin token work?

It opens the admin console and the admin API. Whoever holds it can read and close every session on the server.
Players never need it.

The server takes the first token it finds:

1. `--admin-token`, then `EEM_ADMIN_TOKEN`.
2. A `.env` file next to the program, in the folder above it, or in the per-user EEM folder. Only `EEM_` variables
   are read from it.
3. `adminToken`, then `adminTokenFile`, in the configuration file.
4. `admin.token` in the per-user EEM folder, created on first start with 48 hex characters. Strict mode skips this
   step.

On Unix the file is mode 0600 in a 0700 folder; a file holding fewer than 12 characters is replaced. Logs show only
the first 4 characters of a token.

Make a token with `openssl rand -hex 24`. To replace it, use **New admin key** in the console (no restart, see
[below](#new-admin-key)), or change it and restart the server.

### What if the server has no token at all?

Admin rights then go only to a request that is really local: a loopback socket, a loopback `Host` header, and no
proxy header. A tunnel or a reverse proxy on the same PC arrives from loopback too, so it never counts.

The server logs `admin.token_missing` at start.

<a id="the-admin-console"></a>

### What does the admin console show?

Open `http://<server>/admin/`. What you see depends on what you sign in with.

| Credential | Access |
|---|---|
| admin token | every session, client, branch and commit, the event log, and the actions (merge, restore, kick, close) |
| a session's join code | that session only, read-only, unless the session has a password |
| a join code, code sync off | names, counts and paths, but no stored code |

The page comes from `console/`, folded into the binary by `node tools/gen_console.cjs`, which writes
`server-rs/src/console_assets.rs`. `--check` tells you when the committed copy is stale.

`GET /admin/api/capabilities` lists what the console can use on this server, so a client greys out what is missing.

With the admin token, the console also shows (0.7.0):

- per session: size on disk, last activity, whether code is shared, and a frozen project. `GET /admin/api/overview`
  carries them in `details` (session id to `{ diskBytes, lastAt, codeShared, project?: { epoch, claimant, frozen } }`)
  and the data cap in `disk` (`{ usedBytes, capBytes, retentionDays }`, `capBytes` null without a cap);
- server health: connections, this minute's traffic and every refusal since start by error code, from
  `GET /admin/api/metrics`;
- a frozen project's **Take it back** button: `POST /admin/api/project/reclaim { sessionId }`;
- the trash: `GET /admin/api/trash` lists `<data>/trash/` (`{ ok, bytes, items: [{ name, projectId, sessionId, title,
  world, trashedAt, expiresAt, bytes }] }`), and `POST /admin/api/trash/restore { name }` moves an entry back to
  `projects/` and opens its session. A restore is refused (`project-exists`, `session-exists`) when that project or
  session is already there;
- who a kick keeps out, under a session's members: `details[sid].bans` (`[{ clientId, name, addr, at, until, by, byName,
  byRole, person?, canLift }]`, `addr` for the owner and admins only, empty when the kicked one came from this machine or an unnamed tunnel), each with a **Let back in** button,
  `POST /admin/api/unban { sessionId, clientId }`. A kick from the console (`POST /admin/api/kick`) changes the join
  code and bans, as the host's does ([Protocol](protocol.md#roles-and-permissions)): every slot of the kicked person
  goes with it, and letting one back in lets them all back. Letting back in is the host's, an admin's or the owner's;
  a moderator lets back in only somebody they removed themselves (`canLift` says so beforehand). The answer carries
  `lifted` and, except to a moderator, `code`: the kick retired the join code the person holds;
- the same for every session at once, loaded or not: `GET /admin/api/bans` (moderator) returns `{ bans: [{ sessionId,
  title, ... }] }`, newest first. **People** shows each ban on the row of the person it keeps out.

Every action asks first and reports success only on the server's answer.

### How is the admin API protected?

The token travels only in the `x-eem-admin` header. In the query string or a request body it is refused: URLs end up
in logs and `Referer` headers.

- The credential is checked first. A right one always passes; only failures are counted and delayed.
- Wrong credentials back off per caller: 5 free misses through a tunnel or the network, 30 on loopback.
- Then the wait doubles from 1 s up to 60 s, answered with `429` and `Retry-After`.
- Wrong keys and wrong join codes are counted apart. Only the admin key clears the key count; nothing a guesser can get
  (a pass, an account, a join code) clears either of them, and a join code is braked even beside a valid pass.
- Through a local tunnel the caller is the address in `cf-connecting-ip`, believed only beside the `cf-ray` that
  cloudflared adds, and only when the server was told a tunnel runs (`EEM_TUNNEL=cloudflared`, which the app sets when it
  starts a server for its tunnel). Caddy and nginx pass a client's own `cf-*` headers through, so behind them
  these headers name nobody: every such request shares one bucket. Use `EEM_TRUST_PROXY=1` there.
- An IPv6 caller is its /64: one line hands out a whole /64, and per-address limits on single addresses were no limit.
- A request is local only when it reaches the loopback, names a loopback `Host`, and carries no proxy header (any of
  22 that proxies and CDNs add: `Forwarded`, `Via`, the `X-Forwarded-*` family, `X-Real-IP`, `X-Client-IP`,
  `True-Client-IP`, `Fly-Client-IP`, the `cf-*` headers, and the like). A proxy that rewrites `Host` to `127.0.0.1` and sends no proxy header makes every caller local (the owner, on a server with
  no admin key): keep the client's `Host` (`proxy_set_header Host $host`, Caddy's default) and send its address.
- The request line is due within 5 s and the whole header block within 15 s, or the socket is answered `408` and
  closed. Loopback callers (a tunnel, a proxy) share 512 open sockets before their headers name who they are; past
  that, a header-named caller has its own per-address cap.
- Answers are never cached, CORS allows only the server's own origin, and join codes are masked in the event log.

```bash
curl -H "x-eem-admin: $EEM_ADMIN_TOKEN" http://127.0.0.1:8090/admin/api/server
```

## Who else can open the console?

Since 0.7.0, three kinds of key open it besides the admin key, each with less reach. The server decides what each key
may do, route by route; the page only hides the buttons the server would refuse.

| Key | Looks like | Who gets it | What it opens |
|---|---|---|---|
| admin key | 48 hex characters | whoever runs the server | everything (the `owner` role) |
| account key | `eema_` + 64 hex | a person the owner made an account for | `admin`: everything except accounts, a new admin key and the reset of settings; `moderator`: members and names on the whole server, as a session admin does in the game (see below) |
| host pass | `eemp_` + 64 hex | the host or an admin of one session, from the game or the app | that session's members, name, visibility, password, required mods and versions list, nothing else |
| join code | 6 characters | members | one session, read-only (unchanged) |

<a id="who-can-do-what"></a>

### Who can do what?

`/admin/api/routes` (owner) lists every route and what it needs; `server-rs/tests/console_access.rs` walks each one as
each caller below and checks the answer against this table, written there as data.

| | Pass, own session | Moderator | Admin | Owner |
|---|---|---|---|---|
| Members: kick, ban | yes, as from the game | yes, anyone but the host and session admins | yes, the host too | yes, the host too |
| Members: let back in (lift a ban) | yes, as from the game | only those they removed themselves | yes | yes |
| Roles | as from the game | up to editor, never over a session admin or the host (a session admin could open the doors a moderator may not) | yes | yes |
| Title, visibility, password, required mods | yes | stricter only (see below) | yes | yes |
| Lock and allow-list: switch on, take people off, withdraw invites | yes | yes | yes | yes |
| Lock and allow-list: switch off, add people, invite | yes | no | yes | yes |
| Whether editors may restore (`permissions`) | yes | no | yes | yes |
| `allowInit`, `compatCode`, `strictLocks`, size | no | no | yes | yes |
| Members list, people of the session, versions list | yes (from `/me`) | yes | yes | yes |
| Session list, server state, clients, history, files list, activity, presence | no | yes (no join codes in the list) | yes | yes |
| Notes on people | its own, for that session | the server's | the server's | the server's |
| Forget a person | no | no | yes | yes |
| Export, a mission file's text, snapshots, restore, merge, branches, import | no | no | yes | yes |
| Close a session, trash, reclaim | no | no | yes | yes |
| Server settings, the server's allow-list | no | read | read and change | and reset |
| Log, audit, metrics | no | no | yes | yes |
| Accounts, a new admin key, `/routes` | no | no | no | yes |

A pass on another session, a wrong key and no key at all open nothing (a join code still opens its one session,
read-only). Code a session keeps from its members (code sharing off, `allowInit: false`) is shown to the owner, an
admin account and the session's current host, whatever else the key may do.

A moderator only makes a session stricter: it may set visibility to `private`, set a password where the session has
none, rename it, add required mods, lock it and switch its allow-list on, but never make it public or listed, change or clear a password, or remove a
required mod, unlock it, switch its list off or let anyone in
(`403 not-allowed`). Otherwise a moderator, who can read every private session's id, could
open one to themselves.

Renaming a session is the host's or a session admin's in the game (`lobby.settings`), a pass's on its session, and a
moderator's and up in the console. A member's resume token alone does not rename over HTTP.

<a id="locks-and-lists"></a>

### How do I keep a session or the server to the people I choose?

A lock lets nobody new in; an allow-list lets in only the people on it, each one proven by the identity secret their
game keeps for this server (never by a name or a client id). Both exist for one session and for the whole server; a
one-time invite (7 days) puts one person on a list. Members already in stay, and come back to their own slot after a
dropped link or an Eden preview. The admin key always gets in; the server's own machine passes the server's lock and
list (not a session's). Wire rules, refusals and example frames: [Protocol](protocol.md#lock-and-allow-list).

| Route | Who | Does |
|---|---|---|
| `GET /admin/api/session/allow?sessionId=` | a pass on that session, moderator and up | `{ ok, sessionId, locked, allowList, people: [{ personId, name, addedAt, by }], invites }` |
| `POST /admin/api/session/allow { sessionId, action, clientId?, personId? }` | a pass on that session, moderator and up | `add` (a member by `clientId`, by the identity it proved; an admin may give a `personId`), `remove { personId }`, `invite` (the answer carries `invite` and `expiresAt`, shown once), `revoke` (every live invite). The answer is the list as GET gives it |
| `GET /admin/api/server/allow` | moderator and up | the server's list: `{ ok, locked, allowList, people, invites }` |
| `POST /admin/api/server/allow { action, personId? }` | admin and up | `add { personId }` (an id from the people page), `remove`, `invite`, `revoke` |
| `POST /admin/api/address { slot, url }` | the owner's key, from this machine only | `slot` `tunnel` or `public`: an address this server is reached at, one per slot, kept in memory; `""` removes it. The app and the game call it for the tunnel they start |

The switches themselves are settings: a session's `locked` and `allowList` through `POST /admin/api/session/settings`
(or `lobby.settings` in the game), the server's through `POST /admin/api/server/settings`. A moderator turns a lock or
a list on, takes people off and withdraws invites, and never does the opposite (`403 not-allowed`). A host pass runs its
own session's list, adding only members it can see. Errors: `not-verified` (that member proved no identity: send an
invite), `unknown-client`, `unknown-person`, `allow-full` (500 people or 50 live invites), `bad-request`.

A session's list and the hashes of its invites are saved with the session (and kept through a replace); the
server's are in `<data>/console/allowlist.json`. Forgetting a person takes them off every list. A person on a list is
never pushed out of the people record to make room. A record is kept when it carries a note, or when its secret came
back on a later day than its first visit, and then for 90 days after that return; a record made by one join, or shown
again the same day, is room whatever its age, so a flood of joins asking for an identity cannot fill the record. A
person on any list (the server's, or any session's, loaded, on disk or in the trash) and a person under a ban that has not ended are
never room either: a banned person made room with would come back as a stranger, ban gone.

The 2000 are ordinary people: listed people are counted apart (each list holds 500, a member sends at most one invite
every 2 s in a session, an address makes at most 20 new people a minute, sessions are bounded by the server's limits
and its data cap), and the whole file stops at 20000. Someone with many addresses and sessions of their own can fill it
with listed people (about 900 address-minutes); invites then answer `people-full` until the owner forgets those people
in the console (People), or closes those sessions: a closed session sits in the trash for 7 days and holds its people
until the trash is purged. An invite join takes the place of a record nobody keeps when there is one, and
otherwise is made anyway; it never erases a kept, listed, noted or banned record. `people-full` answers an invite only
when the whole file is at 20000. A person who leaves every list is an ordinary record again. When every ordinary
place is kept (people coming back on later days can fill them), a plain newcomer on an open session still joins,
without an identity: nothing they ask for is refused but the record. The people record is written before a list
names a newcomer, so a crash right after an invite join leaves no name nobody can prove.

An open public session can be read by anyone, including someone removed from it: lock it or list it to close it.

Only the host's and the admins' replicas of a session (`replica.meta.get`, part `session`) carry its list and its bans;
an editor's or a viewer's copy has neither, so an editor's copy that takes the session over opens with the list on
and empty (nobody new until the host lists people again). An export (`/admin/api/export`, the socket export) carries
neither, and an import restores neither: an imported session starts with no list.

While a lock or a list is on, the console's code routes and `/v1/poll` read nothing for a stranger, even with a join
code from before (see [the protocol](protocol.md#lock-and-allow-list)).

### Why no passwords?

A password is chosen by a person, so it is short and reused elsewhere. Every key here is drawn from the system's random
source (32 bytes), shown once, and kept on disk only as a SHA-256 fingerprint (`<data>/console/accounts.json`, mode
0600 on Unix). It is compared in constant time, never logged, and travels only in the `x-eem-admin` header. Links that
carry one put it after `#` (`/admin/#invite=...`, `/admin/#pass=...`): a browser never sends that part, so no server or
proxy log holds it, and the page removes it from the address bar at once. Wrong keys and wrong invites share the
backoff of the admin key (5 free misses from the network, 30 on loopback, then up to 60 s); a right key is never kept
waiting by them.

### How does someone get an account?

The owner opens **Accounts**, **New account**, gives a name and a role, and gets an invite link, valid 48 hours, once.
Opening it signs that person in and shows them their own key, once. The owner can disable an account (signed out at
once), enable it again, change its role, send a new invite (the old key stops at once) or delete it. At most 200
accounts.

| Route | Needs | Body or answer |
|---|---|---|
| `GET /admin/api/me` | any key | `{ who: { kind: owner\|account\|pass, role, name, sessionId?, expiresAt? } }`; a pass also gets its session: `session`, `lobby`, `detail` (bans without addresses), `players`, `snapshots`, `revision` |
| `GET /admin/api/accounts` | owner | `{ accounts: [{ id, name, role, createdAt, createdBy, disabled, lastUsedAt, active, invitePending, inviteExpiresAt }] }` |
| `POST /admin/api/accounts` | owner | `{ action: create, name, role: admin\|moderator }` gives `{ account, invite, inviteExpiresAt }`; `{ action: disable\|enable\|role\|reissue\|delete, id, role? }` |
| `POST /admin/api/accounts/redeem` | the invite | `{ invite }` gives `{ token, account: { name, role } }`, or `403 bad-invite` |
| `GET /admin/api/audit` | admin | `{ audit: [...], passAudit: [...] }`, each `{ t, who, action, target }`: the newest 300 of the owner's and accounts' lines and, apart, of the host passes' lines, newest first, never a secret |

Every change made through the console (a kick, a restore, a setting, an account) adds an audit line naming who did it.
A line is at most 256 bytes, and its target is only what the server checked (a session id, a member's id, with the name for a kick or an unban, a trash
entry), cut to 64 characters, never text from the request. Lines are appended to `<data>/console/audit.log`, and those
written through a host pass, with the kicks and unbans hosts make in the game (0.7.1), to `audit-pass.log`, so a busy pass cannot push the owner's lines out, on disk or in the
console (two lists). Refusals go to the event log instead (`GET /admin/api/log`): `join-denied` with who made the ban and
how long is left, `lobby-denied`, `op-denied` and the like with the reason the member was given, `console-denied` for a
signed-in console account or pass; the same one about once a minute at most. Each file is put aside as `.1` past 256 KB, and the list keeps the last 500 of each. `accounts.json` holds the accounts only.

<a id="host-pass"></a>

### What is a host pass?

A host who wants a friend to manage their session without a server account asks their game or the app for a pass:
`console.pass` over the socket ([Protocol](protocol.md#console-pass)). The answer carries a link, `/admin/#pass=...`,
valid 12 hours. Whoever opens it sees that session only: members (role, kick, kept out and let back in, a note), the
name in the list, visibility, password, required mods and the versions list. Every route checks that each `sessionId`
the request carries, in the query and in the body, is the pass's session; any other route answers `403 not-allowed`.

A pass is tied to its holder's role, slot and session as they were when it was asked for. It ends, for good, when that
role changes (a promotion, a demotion, a host handoff), when its holder is kicked or leaves, when the session closes or
is unloaded, when its 12 hours run out, when its holder has had no socket in the session for 5 minutes, when its holder asks for a new one or gives it up (`revoke: true` in the game,
**End my pass** or `POST /admin/api/me { action: "end" }` in the console), and when the server restarts (passes are
kept in memory only). Getting the role back later does not bring it back: ask for a new one. A member who is not host
or admin gets `not-host`.

One live pass per holder and session, at most 10 per address, 500 on the server; expired ones are dropped first, and
past a cap the answer is `rate-limited` (nothing is pushed out).

<a id="who-is-who"></a>

### How does the server remember who is who?

By a secret of the server's own. The server keeps a record of the people it has seen in `<data>/console/people.json`:
each person has an id of their own (`per_` + 16 hex), the client ids they came with (the last ten), the last five
names, first and last seen, the last ten sessions, how many joins, the server's note and the notes hosts wrote. Nothing
else: no address, no hardware id. **People** in the console lists them, and **Forget** (admin role) erases one.

A `clientId` is not a secret: it shows in `lobby.state`, and a game may make a new one. The secret is the person:

- A client that sends `idToken: ""` in `session.join`, and is not already someone, becomes a brand-new person and is
  handed that person's secret, once, in `identity.state`. A secret is never tied to a record that already exists.
- A join that presents a good secret is that person, `verified`, whatever its `clientId`.
- A `clientId` or a name proves nothing. A join that only borrows a protected person's client id is `unverified`, gets
  no secret and adds nothing to the record.
- A v:1 client (no `idToken`) is `new`, then `known` by its client id at best, never `verified`, never merged into a
  protected person. It keeps working exactly as before, never refused.
- When an older client's record and a protected person share a client id, the record that had it first owns it: a
  client id is random per install and shows only after its owner's first join, so whoever borrows it and asks for a
  secret cannot get the real owner flagged `unverified`.

| Status | Means |
|---|---|
| `new` | first time this server sees this person |
| `known` | seen before by client id, without a secret (an older client) |
| `verified` | showed the person's secret |
| `unverified` | a protected person's client id, without the secret: maybe someone else. Logged `identity-unverified` |

The host and the session's admins get this in `lobby.state`, in an extra `people` field; nobody else does, and it never
carries a note. A host pass reads the same rows, with the host's own note for that session and no list of the other
sessions a person was in.

Limits: at most 2000 people and 20 new ones a minute from one address. When the record is full, the person seen longest
ago who has neither been verified nor been given a note makes room; if every one has, no new record is made (the join
still works). The join statuses kept in memory are bounded the same way, and a full table never turns an `unverified`
into something milder.

Notes belong to where they were written: the server's note (owner, admin, moderator) shows in the console only; a
host's note, written through a pass, belongs to that session and that host and shows only through that host's pass.

### What can the console change while the server runs?

`GET /admin/api/server/settings` (moderator) gives the values in force, the start values, which ones the console
changed, what the data folder holds now (`dataBytes`) and the settings that need a restart (`restartOnly`).
`POST /admin/api/server/settings { settings }` (admin) changes `requirePassword`, `maxSessions`, `maxPlayers` (the cap
per session), `maxDataMb`, `locked` and `allowList` (the [server's lock and list](#locks-and-lists)) at once, without a
restart. `maxSessions: 0` and `maxDataMb: 0` mean no limit, and GET and
`/v1/info` report them so (`/v1/info` says `null`). At start, `maxSessions` 0 or unset is the default, 1000.
`maxPlayers` is 1 to 256 and never reported as 0. They are kept in `<data>/console/server-settings.json` and
applied over the start values at every start. Anything else is refused with `bad-settings`.

`POST /admin/api/server/reset { confirm: true }` (owner) goes back to the start values: `server-settings.json` is kept
beside itself as `server-settings.json.bak`, then removed. Sessions, their data, accounts and the admin key are not
touched, and no restart is needed. The answer lists what went back (`reset`), the values before (`before`), the
backup's path, and `backupReplaced: true` when an older backup was there and this one took its place.

<a id="new-admin-key"></a>

### How do I replace the admin key without a restart?

**New admin key** in the console's settings (owner), or `POST /admin/api/admin-key { confirm: true }`. The old key is
refused from that answer on. Every file the key came from or is recorded in (the per-user `admin.token` the app and the
game read, the file `hosting.json` names, a config's `adminTokenFile`) gets the new one if it held the old one. The
answer shows the key once (`adminKey`), lists the files written (`files`, and `filesRewritten` with their names only,
such as `admin.token`, for a starter that reads its key from one of them), says where the key in force came from
(`keySource`: `file`, `environment`, `generated` or `none`) and whether the new one survives a restart
(`survivesRestart`: true only when the key came from a file and the new one was written there; false when it came from
`--admin-token`, `EEM_ADMIN_TOKEN` or `adminToken`, which the server cannot rewrite). One a minute; the log says it happened, never the key. Accounts and passes are not affected.

### What is still command line only?

Port, bind address, data folder, the key's source, `maxClients`, retention, log level and TLS are read at start: change
them in the configuration file, the environment or the command line, then restart. Deleting a session's history for
good, the trash's 7 days and the `eem` command line's `save` and `status` have no console button.

### How big can a merge be?

20000 entities and 3 seconds.

| Limit | Value | Refusal |
|---|---|---|
| entities touched by one merge | 20000 | `merge-too-large` |
| merge time | 3 seconds; nothing is applied | `merge-too-slow` |
| conflicts listed | 500; `conflictsTotal` gives the real count | |

<a id="health-and-info"></a>

## How do I check that a server is up?

Ask `/v1/health`. Both routes below are public and hold no secret.

| Route | Answer |
|---|---|
| `/health`, `/v1/health` | `{ ok, v, sessions, mode, auth, serverVersion, features, projectsVersion, bind }` |
| `/v1/info` | `{ ok, v, serverVersion, uptimeSec, startedAt, sessions, mode, auth, requirePassword, maxSessions, maxClients }` |

- `auth` says whether the server has an admin token.
- `features` is `["mfile", "projects"]` and `projectsVersion` is 1: that marks a projects server.
- `bind` is `local` (bound to `127.0.0.1` or `localhost`), `network` or `loopback` (`EEM_LOOPBACK=1`).

To test a player's address, turn it into a health check: `ws://192.168.1.20:8090` becomes
`http://192.168.1.20:8090/v1/health`, and `wss://eem.example.org` becomes `https://eem.example.org/v1/health`.

Tools on the same machine read a running session through `/v1/local/*`: see
[Tools and the local API](tools.md#the-local-developer-api).

<a id="metrics"></a>

## Metrics: where are the server's performance figures?

In its log once a minute (`[EEM] perf server window ...`) and as JSON on `GET /admin/api/metrics`. Every line,
field and the capture route are in [Diagnostics](diagnostics.md#server-metrics).

<a id="the-eem-command-line"></a>

## The `eem` command line: how do I drive a server from a terminal?

With `eem`, built next to `eem-server`. It reads the admin token from `EEM_ADMIN_TOKEN`, or finds the local token
file by itself on the same machine. Every word and option: [Tools](tools.md#the-eem-command).

<a id="ports"></a>

## Which ports do I open?

One TCP port, 8090 by default. Who must reach it decides what you open.

| Setup | What to open |
|---|---|
| players on this PC only | nothing |
| players on the same network | allow the server through the PC's firewall on private networks |
| players on the internet, through the tunnel | nothing: cloudflared connects outward and players reach it on Cloudflare's side |
| players on the internet, direct | the port on the firewall and a port forward on the router, or a VPS |
| behind a reverse proxy | 80 and 443 on the proxy; bind the server to loopback |

The tunnel is started by the app or the game, not by the server; it points at the local port. Players' side:
[Hosting](../user/hosting.md).

When the asked port is taken, the app and the game try the next ten (8091 to 8100 by default). All taken: "No free
port" (`lan-no-free-port` in the app, `error:no-free-port` in the extension).

### Which program does Windows ask about?

`eem-server.exe`, the first time a server listens for other PCs. EEM adds no firewall rule itself
([The EEM app](app.md#firewall)).

An older (0.6) copy of the mod without `eem-server.exe` runs the server through `runtime\node.exe` in the mod's
`bin` folder. Windows calls that program "Node.js JavaScript Runtime".

<a id="capacity"></a>

## How many players can one server take?

128 members per session by default, 256 at most. Players per core is measured on your hardware; no figures are
published for the Rust server.

Measure with the comparison bench. To compare two builds, run it once for each binary.

```bash
node bench/server_compare.mjs --rust server-rs/target/release/eem-server.exe --clients 32 --rate 10
node bench/server_compare.mjs --rust server-rs/target/release/eem-server.exe --clients 128 --rate 10 --workers 8
```

Near 128 clients a single client thread is the bench's own bottleneck. The workers option spreads the clients over
threads, so the numbers are the server's. Older measurements and the other benches: [Testing](testing.md#capacity).

<a id="security"></a>
<a id="security-the-short-version"></a>

## How do I lock down a server on the internet?

Put a password on every session a stranger could reach.

- `"sessionPasswords": "required"` or `--require-password` makes passwords mandatory.
- A public session is listed for everyone on the server; a private one is reachable only with its join code.
- Code (init fields, conditions, mission-folder scripts) syncs only while code sync is on; off by default for
  public sessions.
- Anyone who reaches the server can create sessions. Cap them with `--max-sessions` and `EEM_MAX_CONN_IP`.
- Server and mod speak protocol `v:1`. Update the server when you update the mod.

The threat model is in [Security](security.md).

<a id="host-handoff"></a>

## How does another member take over as host?

The claimant starts its own server on its replica, and the old server sends everyone there. Every member keeps a
replica, so the new host already holds the history up to an agreed point.

```mermaid
sequenceDiagram
  participant H as Old server
  participant C as Claimant
  participant M as Other members
  H->>H: project.handoff from the host, writes frozen
  H->>C: project.moving (epoch + 1, agreed base)
  H->>M: project.moving
  C->>C: pull up to the base, start eem-server with EEM_ADOPT_*
  C->>H: project.took (port, addresses)
  H->>M: project.moved (where to go)
  M->>C: session.join with the new epoch
```

- The claimant's server starts with `EEM_ADOPT_EPOCH`, `EEM_ADOPT_CLAIMANT`, `EEM_ADOPT_AGREED="<revision>:<chain>"`
  and `EEM_ADOPT_RANK`.
- It refuses to start (exit 3) if its copy does not match the agreed chain.
- A join's epoch and claimant supersede a server only when the joiner proved its record (resume token or admin
  token) and is a host, admin or editor of the session.
- The old server then stays frozen and answers `moved`.

The unplanned case, ranks and the failure table are in [PROJECTS.md](../PROJECTS.md).

The server side is covered by `tests/projects_handoff.test.ts`. Nothing in the addon, the extension or the app
sends `project.handoff` yet, so a handoff happens only from a test or a script.

<a id="dedicated-server"></a>

## How do I run a dedicated server?

Pick your host below: systemd, the Linux kit, Docker, Windows or a hosting platform, then put TLS in front.

<a id="systemd"></a>
<a id="linux-with-systemd"></a>

### How do I run it under systemd?

With `server-rs/packaging/eem-server.service`. Run from `server-rs/` after the release build:

```bash
sudo mkdir -p /etc/eem
sudo useradd --system --home /var/lib/eem --create-home eem
sudo install -m 755 target/release/eem-server /usr/local/bin/eem-server
sudo install -m 600 -o eem eem-server.json /etc/eem/eem-server.json
sudo cp packaging/eem-server.service /etc/systemd/system/
sudo systemctl enable --now eem-server
```

Put the admin token in `/etc/eem/eem-server.json`, or point `adminTokenFile` at a file only `eem` can read.

The unit runs `--dedicated` with `EEM_CONFIG=/etc/eem/eem-server.json`. It is hardened (`ProtectSystem=strict`,
`NoNewPrivileges`, no home access) and may write only under `/var/lib/eem`, so `dataDir` must point there.

### How do I install it with the Linux kit?

Run the release kit's `linux/install.sh`. It installs the static Rust server and `eem`.

| Install | Program | Configuration | Data and user |
|---|---|---|---|
| `--user` (no sudo) | `~/.local/share/eem` | `~/.config/eem` | a `systemd --user` unit |
| as root | `/opt/eem` | `/etc/eem` | `/var/lib/eem`, user `eem` |

`--prefix DIR`, `--no-service`, `--no-start` and `--help` do what they say. It never overwrites an existing
`eem-server.json` or `admin.token`. Sources: `installer/kit/linux/`; the kit's unit is
`deploy/linux/eem-server.service`.

<a id="docker"></a>

### How do I run it in Docker?

With Compose, from the repository root. It builds the Rust server from `server-rs/packaging/Dockerfile` and starts
it with `--dedicated --bind 0.0.0.0`, so it needs an admin token.

```bash
docker compose -f deploy/docker-compose.yml up -d --build
```

- Settings live in `deploy/.env` (copy `deploy/.env.example`; never committed). `EEM_ADMIN_TOKEN` is required.
- `EEM_PORT` (default 8090) is the published port; `EEM_BIND=127.0.0.1` keeps it on this machine.
- `EEM_RETENTION_DAYS` defaults to 90 there: projects idle that long move to `<data>/trash/` at start and once a
  day. The log names each one and the way back (move the folder to `projects/` within 7 days).
  `EEM_RETENTION_DAYS=0` turns it off.
- `tools/docker_up.sh` and `tools\docker_up.bat` do the same, and first create `deploy/.env` with a random admin
  token if there is none.

The image is one static binary on `scratch`: no shell, uid 10001, everything in the `/data` volume, a read-only root
under Compose. It checks its own health with `eem-server health` (exit 0 up, 3 down). Without Compose, build from
the repository root:

```bash
docker build -f server-rs/packaging/Dockerfile -t eem-server .
docker run -d -p 8090:8090 -v eem-data:/data -e EEM_ADMIN_TOKEN=<token> eem-server
```

The container binds `0.0.0.0`, so the token is mandatory; without one it refuses to start. Make it with
`openssl rand -hex 24` and keep it in a password manager: the container never prints it. Publish on
`-p 127.0.0.1:8090:8090` to keep it on this machine.

| Image | Value |
|---|---|
| Base | `scratch` and the static server, no shell; base images pinned by digest |
| User | uid 10001 |
| Data | the `/data` volume (sessions, logs, `admin.token` if one is written) |
| Health | `HEALTHCHECK` runs `/eem-server health` every 30 s; `docker ps` shows `healthy` |
| No token | the server refuses to start, exit code 2 |

<a id="docker-from-a-release"></a>

### How do I build the image from a release folder?

With the release's `docker/` folder: the same Dockerfile, told to take the prebuilt `linux/eem-server` instead of
compiling.

1. `cp docker/.env.example docker/.env`, then put a token in it (`openssl rand -hex 24`).
2. `docker compose -f docker/docker-compose.yml up -d --build`, from the release folder's root.

By hand: `docker build -f docker/Dockerfile --build-arg EEM_BIN=prebuilt -t eem-server .`. The prebuilt binary is
x86_64 only.

### Can I run it on a Raspberry Pi or an ARM server?

Yes. `docker build` from the sources on the ARM machine makes an ARM image. A release holds `linux-arm64/eem-server`
only when it was built with `rustup target add aarch64-unknown-linux-musl`.

<a id="windows"></a>

### How do I run it on Windows?

Run `eem-server.exe --host` from a console, or with a configuration file.

A server started as a Windows service has no desktop to show the firewall question on. Create an inbound rule for
its TCP port in Windows Defender Firewall with Advanced Security yourself.

<a id="hosting-platforms"></a>

### How do I run it on a hosting platform?

On a platform that injects `PORT` (Fly.io, Render, Railway), set `EEM_PUBLIC=1` and `EEM_ADMIN_TOKEN` as secrets
and attach a volume for the data folder.

- The platform's edge terminates TLS.
- `EEM_PORT` wins over `PORT`: if your image sets `EEM_PORT`, set the platform's internal port to match.
- A free tier that sleeps when idle drops live sessions.

<a id="tls-with-a-reverse-proxy"></a>

### How do I put TLS in front of it?

With a reverse proxy that serves TLS, and the server bound to loopback. Over `ws://`, passwords and join codes
cross the network in clear.

Caddy gets and renews the certificate and forwards WebSocket on its own:

```text
eem.example.org {
    reverse_proxy 127.0.0.1:8090
}
```

Caddy appends the caller's address to `X-Forwarded-For` and keeps the `Host`: start the server with
`EEM_TRUST_PROXY=1` so per-client limits see each player, not one shared address. Without it, every player behind
the proxy shares one bucket (join-code brake, sessions per address).

Point the DNS record at the host and open TCP 80 and 443. Players then use `wss://eem.example.org`. Check it with
`curl https://eem.example.org/v1/info`.

nginx needs the upgrade headers. Start the server with `EEM_TRUST_PROXY=1` and `EEM_PROXY_HEADER=X-Real-IP`, the
one header this recipe sets (a client cannot write it: nginx replaces it):

```nginx
location / {
    proxy_pass http://127.0.0.1:8090;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_read_timeout 3600s;
}
```

<a id="testing"></a>
<a id="testing-the-server"></a>

## How do I test the server?

Run the unit tests, the shared-crate check, then the protocol suite.

```bash
(cd server-rs && cargo test)
cargo check --manifest-path eem-common/Cargo.toml
node tests/run.ts
EEM_SERVER_BIN=/path/to/eem-server node tests/run.ts
```

| Command | What it proves |
|---|---|
| `cargo test` | the unit tests, and `server-rs/tests/wire.rs` against the built binary |
| `cargo check` of `eem-common` | `server-rs/src/json.rs` and `crypto.rs` still compile alone: that crate builds them for the app. `tools\check.bat` runs it too |
| `node tests/run.ts` | the protocol suite over real sockets, against `server-rs/target/release/eem-server` (built if missing; each file gets a copy) |
| `EEM_SERVER_BIN=...` | the same suite against another binary |

The `projects_*` conformance tests join in once `/v1/health` advertises `projects`, which the Rust server does. To
check a Linux build without Linux: `cargo check --target x86_64-unknown-linux-gnu` and
`cargo check --target aarch64-unknown-linux-gnu`. Every test layer is in [Testing](testing.md).

<a id="what-still-uses-the-node-server"></a>

## Does anything still use the Node server?

No. It was removed from the repository in 0.7.0, and every tool here runs the Rust binary: the release packages, the
kit's `linux/install.sh`, `deploy/docker-compose.yml`, `deploy/linux/eem-server.service`, `tools\server_start.bat`,
`tests/run.ts`, the benches, `security/pentest.mjs` and `extension/mfile_selftest.py`.

The Rust server takes the same flags, variables and keys as the Node one did, and reads the 0.6 data layout.

<a id="the-node-deployment-files-while-they-exist"></a>
<a id="how-do-i-start-the-node-server-from-the-repository-on-windows"></a>

### How do I start a dedicated server from the repository on Windows?

1. Build it: `cargo build --release` in `server-rs`.
2. Copy `server-rs\packaging\eem-server.example.json` to `tools\eem-server.json`, and set the admin token in it.
3. Run `tools\server_start.bat`.

It restarts the server after a crash, and stops on a refused configuration or a clean stop.
