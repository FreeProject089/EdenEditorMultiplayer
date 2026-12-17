# eem-server (Rust)

Standard library only, no third-party crates. `unsafe` is denied crate-wide and allowed in
`src/sys.rs` alone: operating-system randomness on Windows (`BCryptGenRandom`) and the stop
signal handlers (`signal`, `SetConsoleCtrlHandler`), which the standard library does not offer.

## Build

Windows (MSVC toolchain):

```bat
cd server-rs
cargo build --release
:: target\release\eem-server.exe
```

Linux (x86_64 or arm64), on the target machine:

```bash
cd server-rs
cargo build --release
# target/release/eem-server
```

Static Linux binary from Windows, no C toolchain needed:

```bash
rustup target add x86_64-unknown-linux-musl
CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld cargo build --release --target x86_64-unknown-linux-musl
```

Check only: `cargo check --target x86_64-unknown-linux-gnu` and `--target aarch64-unknown-linux-gnu`.

`node tools/build_rust.cjs` does this musl build (with `--locked`) next to the Windows one and lays out
`dist/rust/linux/eem-server` and `eem`, which the release packages ship (`eem-server-linux-x64`, the
`linux/` folder and the tar.gz). No CI job builds Linux binaries; they are built on the release machine.

## Run

Same flags, environment variables, data folder and file formats as the retired Node server (`server/src/index.ts`):

```bash
eem-server --port 8090
eem-server --port 8090 --data /var/lib/eem --dedicated
eem-server --host
eem-server --config /etc/eem/server.json
```

`eem-server --help` lists the options and `eem-server --version` prints the version; both exit without
reading a setting or creating a folder. An argument the server does not know stops it with exit code 2
(the Node server ignored it).

A loopback bind also listens on the other family's loopback (`127.0.0.1` and `::1`), so
`ws://localhost:PORT` works whichever address `localhost` resolves to. `0.0.0.0` adds `::1`;
`::` adds `0.0.0.0` where the IPv6 socket is not dual-stack.

## Threads

One reader thread per connection. Websocket messages go to one dispatcher thread, which takes the
state lock once per batch; frames are written by a pool of writer threads (half the CPUs, 2 to 8),
and everything a socket gets during one batch leaves in one write. A peer whose socket accepts
nothing for 10 s is cut: on Windows neither `shutdown` nor closing a handle ends a blocked send.

## Admin API

The console is served at `/admin/` from `src/console_assets.rs` (generated, do not edit). The
admin token goes in the `x-eem-admin` header only; `?token=` and a `token` in the body are
refused. Wrong tokens or join codes back off per caller (5 free misses through a tunnel or from
the network, 30 on loopback, then a doubling wait up to 60 s, answered with 429 and
`Retry-After`). Answers under `/admin/api/` are `Cache-Control: no-store`; CORS is reflected for
the server's own origin only. Join codes are masked in the event log when it is written.

`GET /admin/api/capabilities` lists what this server adds to the Node one: `role`,
`sessionSettings`, `mfiles`, `serverInfo`, `mergeDryRun`, `diffAgainst`, `branchStats`,
`versionBranch`, `activityBranch`, `mergeCaps`, `unsyncedDiag`.

`GET /admin/api/unsynced?sessionId=S` returns each member's last `diag.unsynced` report. Members
send at most one every 30 s; the host and admins receive `diag.unsyncedState` on the wire, other
members never see the reports.

With `allowInit` off, code the log still holds (from before the setting changed, or brought back by
a restore, merge or revert) is not sent to members: code attributes and mission values are left out
of states, and an attribute op that sets code reaches them as a removal with `codeWithheld:true`.
Digests are computed on that view. The log keeps the data; turning `allowInit` on delivers it again.

Merges are capped: at most 20000 distinct entities (`merge-too-large`) and 3 s of work
(`merge-too-slow`, nothing applied), 500 conflicts listed (`conflictsTotal` has the count). Measured
with every entity in conflict, about 55 us per entity (20000: 1.1 s). A merge that applies more than
2000 ops sends the target branch's members `resync.required` (`reason:"merge"`) instead of one frame
per op. An unresolved conflict keeps the target's value in the trial merge's diff and counts.

```sh
H='x-eem-admin: <token>'
curl -s -H "$H" http://127.0.0.1:$PORT/admin/api/server
# trial merge: applies nothing; pass its revisions as `expect` to the real merge (merge-stale if either moved)
curl -s -H "$H" -H 'content-type: application/json' -d '{"sessionId":"S","action":"merge","from":"feat","into":"main","dryRun":true}' http://127.0.0.1:$PORT/admin/api/branch
# compare a version with another id, "head" or {"branch":"name"}; at most 2000 entity rows, then truncated:true
curl -s -H "$H" -H 'content-type: application/json' -d '{"sessionId":"S","id":"snap_1","against":{"branch":"feat"}}' http://127.0.0.1:$PORT/admin/api/snapshot/diff
```

`ahead` counts a branch's ops since its fork, replayed merge ops included; `behind` counts the
parent's ops since the fork or the last merge of the parent into the branch. Both come from
counters kept in the branch meta (`parentSeqAtSync`, `lastMergedParentRevision`); a data dir
written before they existed gets them from its op log once, at load.

## Packaging

systemd (`packaging/eem-server.service`):
copy the binary to `/usr/local/bin/eem-server` and the unit to `/etc/systemd/system/`, create the `eem` user,
put the configuration (admin token included) in `/etc/eem/eem-server.json`, then `systemctl enable --now eem-server`.

Docker (`packaging/Dockerfile`, the only Dockerfile: `deploy/docker-compose.yml` builds it, and the release folder
gets a copy as `docker/Dockerfile`). Scratch plus the static binary, uid 10001, a `/data` volume, and a HEALTHCHECK
that is the binary itself (`eem-server health`). The context is the repository root:
`docker build -f server-rs/packaging/Dockerfile -t eem-server .`, then
`docker run -d -p 8090:8090 -v eem-data:/data -e EEM_ADMIN_TOKEN=<token> eem-server` (the token is mandatory on
0.0.0.0; `-p 127.0.0.1:8090:8090` keeps it on this machine). From a release folder, add
`--build-arg EEM_BIN=prebuilt`: it takes `linux/eem-server` instead of compiling.

## Projects (docs/PROJECTS.md)

Each session lives in `<data>/projects/<prj_id>/`: `log.jsonl` (op log, hash-chained),
`commits.jsonl`, `project.json`, `session.json`, `refs.json`, `checkpoints.json`, `snapshots.json`,
`mfiles/index.json`, content-addressed `objects/aa/<62 hex>`, `offline/`. A 0.6 data dir
(`session-<sid>.jsonl`, `.meta.json`, `snapshots-<sid>.json`, `mfiles-<sid>/`) is migrated at first
load: the log is copied line for line, named versions become commits on main, server snapshots
become checkpoints, and the originals are renamed `*.migrated`, unchanged. A removed project goes to
`trash/` and is purged after 7 days; objects no commit, checkpoint or file table references are
collected after an hour (every 10 min at most).

A personal branch (`branch.create` with `personal:true`) is written by its owner, the host and
admins only: ops, commits, pushes, merges into it, `mission.replace`, `snapshot.restore`,
`session.revert` and mission-file writes made on it answer `branch-readonly`. At most 64 branches.

A join's `epoch`/`claimant` can supersede this server only when the join proved its record with its
resume token (or the admin token) and names a host, admin or editor of the session; any other claim
is ignored.

`/v1/health` advertises `features:["mfile","projects"]` and `projectsVersion:1`. Additive fields:
`branch.list` rows carry `headCommit`, `commitsAhead`, `commitsBehind` (commit-graph distance to
the parent branch; `ahead`/`behind` stay op counts as in 0.6); a projects merge whose sides share no
commit because a branch started before any commit (fresh session, `fromRevision`, migrated 0.6
branch) uses the op-lineage fork tree, reported as `base:{kind:"fork",fork:{branch,revision}}`.

Terrain: the `terrain` a creating client sends (`{world, mod, workshopId, description}`, each cut to
128 characters) is kept in `session.json` (written only when given, so older files keep their bytes)
and shown as `terrain` (`world` from the settings; `mod` and `workshopId` as given, else the first
required mod with `classes:0`; empty strings when unknown) in `session.state`, `session.list` rows,
`/v1/sessions` rows, `/admin/api/overview` lobbies and the `world-mismatch` refusal (frame and
`/v1/join`), so a joiner's UI can name the mod to subscribe to. `mission.replace` on main updates it.

Who sees stored code in a code-off session (`allowInit` off):

| Reader | What it gets |
|---|---|
| any member (frames, `commit.get`, `commit.diff`, merge rows) | code removed, `codeWithheld:true` |
| `replica.pull` ops page, `object.get` of a tree or a code file | `error code-withheld` |
| `session.export` (WS) | `ok:false, error:"code-withheld"` when the data holds code |
| join code over HTTP (`/admin/api/export`, `/admin/api/mfile` of a code path) | refused, `code-withheld` |
| join code over HTTP (`/admin/api/git`, `activity`, `mfiles` list) | served: names, counts, paths, no values |
| admin token | stored data as it is |

## Store durability and damaged files

Every store file is replaced with `write_durable`: a temp file in the same folder, written,
`flush` + `sync_all`, then renamed over the target. On Linux the folder is opened and fsynced after
the rename so the new name survives a power cut; Windows has no folder handle to sync (NTFS journals
the rename). The op log is append-only (one writer, one line per op).

A file that does not read is never silently replaced. It is moved aside as `<file>.bad-<ms>`
(copied if the rename fails), an error is logged (`store.file_damaged`, or `..._salvaged` with the
count), and a row is added to `storeErrors` in `/admin/api/server`.

| File | On damage |
|---|---|
| `log.jsonl` | complete lines load; dropped lines: file kept aside, rewritten with the good ones, reported with `salvaged` = ops kept. Loopback restart (`EEM_LOOPBACK=1`): a torn last line with no newline is moved to `offline/torn-<ms>.jsonl` and cut; an adopted copy (`EEM_ADOPT_*`) stays strict and exits 3 |
| `snapshots.json` | kept aside; a truncated array is salvaged up to its last complete version (cut back and closed), logged as salvaged |
| `session.json` | kept aside; rebuilt from `project.json` (join code), the log (host slot = author of the first op, with no token: the admin token or the local reclaim rule re-adopts it) and `refs.json` + the log (branches, fork point = revision before the branch's first op). Settings are salvaged from the damaged copy when its `settings` object is still whole; otherwise the session reopens private (not listed) with defaults, code sharing off, and any password lost until the host sets it again |
| `project.json` | kept aside; rebuilt from the folder (session id from `session.json`, chains from the log and commits). Strict loads (adopt, loopback) refuse to start |
| `refs.json` | kept aside; rebuilt from the newest commit of each branch |
| `checkpoints.json` | kept aside; the ring starts empty (commits are not affected) |
| `commits.jsonl` | an unreadable line, or a commit whose id does not hash or whose parent is missing, is dropped with its descendants; the rest load; file kept aside, rewritten, reported with `salvaged` = commits kept. Strict loads refuse to start |
| `mfiles/index.json` | kept aside; the session opens with no mission files listed; object collection skips the session while the index is missing |
| `objects/*` | content-addressed: bytes whose sha256 does not match are kept aside and never served (`object.get`, `mfile` reads answer as missing) |

## Local developer API (`/v1/local/*`)

For tools on the same machine (generators, linters, dashboards). Gates, in order, each with its own
403: the server is bound to loopback (`local-api-off` otherwise, `--bind 0.0.0.0` included), the
caller is a loopback peer with a loopback `Host` and no proxy header (`local-only`), its `Origin`, if
any, is `localhost`/`127.0.0.1`/`[::1]` (`origin-denied`), the server has an admin token
(`token-required`) and the caller sends it in `x-eem-admin` (`admin-denied`). Reads are open after
that; the write routes answer `read-only` unless the server was started with `--local-api-write`.

A code-off session (`allowInit` off) gives this API the member view, admin token or not: code
attributes and mission values are left out of entities, versions and streamed frames.

| Route | Answer |
|---|---|
| `GET /v1/local/sessions` | loaded sessions: id, title, visibility, terrain, revision, members, connected, branches, codeOff, project |
| `GET /v1/local/sessions/<sid>/members` | clientId, name, role, connected, branch, detached |
| `GET .../branches`, `.../versions` | the `branch.list` and `snapshot.list` answers a member gets |
| `GET .../commits?branch=&all=1&limit=&before=` | the `commit.list.state` answer (projects only, else 409 `not-a-project`) |
| `GET .../entities?branch=main&offset=0&limit=200` | live entities sorted by id, `total`, `next` (null on the last page); limit 1 to 1000 |
| `GET /v1/local/events[?sessionId=<sid>]` | `text/event-stream`: `hello`, then one event per frame members receive (`event:` its kind, `data:` `{sessionId, branch, frame}`); a comment every 10 s; at most 16 streams, a stream 1024 events behind is cut |
| `POST .../ops` `{tool, op}` or `{tool, ops:[...], branch}` | each op through `op.submit` as the member `tool_<tool>` (made on first use: editor, never connected, named `<tool> (tool)`); 200, or 409 with per-op `error` |
| `POST .../versions` `{label}` | a version taken as the host: id, label, revision, digest |
| `POST .../merge-preview` `{from, into}` | a trial merge (`branch.mergePreview`); nothing is applied, the real merge stays with members and `/admin/api/branch` |

```sh
H="x-eem-admin: $(cat ~/.config/eem/admin.token)"   # Windows: %LOCALAPPDATA%\EEM\admin.token; or EEM_ADMIN_TOKEN
curl -s -H "$H" http://127.0.0.1:8090/v1/local/sessions
curl -s -H "$H" "http://127.0.0.1:8090/v1/local/sessions/S/entities?limit=50&offset=50"
curl -sN -H "$H" "http://127.0.0.1:8090/v1/local/events?sessionId=S"
# with --local-api-write
curl -s -H "$H" -H 'content-type: application/json'   -d '{"tool":"gen","op":{"type":"entity.create","entityId":"gen_1","payload":{"class":"Land_CamoBox","position":[0,0,0]}}}'   http://127.0.0.1:8090/v1/local/sessions/S/ops
curl -s -H "$H" -H 'content-type: application/json' -d '{"from":"feat","into":"main"}' http://127.0.0.1:8090/v1/local/sessions/S/merge-preview
```

## Command line (`eem`)

`target/release/eem` (also `eem-server <word>`): the terminal words of the retired Node command line,
talking to a running server over the admin API. Server: `--server http://HOST:PORT`, `EEM_SERVER`,
else `http://127.0.0.1:8090`; plain http only (no TLS in a std-only build; run it on the server's
machine or through a tunnel). Token: `EEM_ADMIN_TOKEN`, else, for a loopback server, the
`admin.token` file the server made; never an argument, never printed. Session: `--session`,
`EEM_SESSION`, else the only loaded one.

| Words | Server call |
|---|---|
| `status` (`server status`), `health` | `/admin/api/server`, `/v1/health` |
| `sessions`, `members` | `/admin/api/overview` (join codes with the token), else `/v1/sessions` |
| `host [title] [--private] [--world W] [--id ID]` (`create`) | `POST /v1/session`: an empty session, its id and join code (the creator token is not shown) |
| `branch list`, `branch new <name> [--from B]`, `branch delete <name>`, `branch merge <from> [into] [--dry-run] [--all copy\|target]` | `/admin/api/git`, `/admin/api/branch` (`copy` = `theirs`, the side merged from; `target` = `ours`) |
| `save [label]`, `versions`, `restore <id\|latest>` | `/admin/api/snapshot`, `/admin/api/git`, `/admin/api/snapshot/restore`; a restore that removes entities names the counts and needs the confirmation again |
| `commits` (`log`) `[--branch B] [--all] [--limit N]` | `GET /admin/api/commits` (new: the `commit.list.state` a member gets) |
| `export [session] [file\|-] [--format json\|md\|html]` | `/v1/session/<id>/export`; never overwrites without `--yes` |

`--json` prints one object `{ok, code, lines, data}`; `--help` after any word prints its usage;
`branch delete` and `restore` need `--yes` or a typed `yes` at a terminal. A refusal goes to stderr
only. Exit codes: 0 done, 1 refused or failed, 2 bad command line, 3 server unreachable. Not
carried over from Node: the launcher transport (`host`/`join` placing an open game), `import`, the
interactive prompt and French messages. Releases ship it as `cli\eem.exe` (Windows) and `eem` (Linux).
In the repository, `tools/eem.bat` runs the built `eem.exe` (and says how to build it when it is missing).

## Metrics (docs/dev/diagnostics.md, "Server metrics")

Once a minute, on stdout and in `eem-server.log` (info level), in the game's line grammar so
`tools/report_read.cjs` reads them:

```text
[EEM] perf server window dur=60 sessions=2 clients=5 opsIn=140 opsOut=520 framesIn=900 framesOut=2400 bytesIn=81234 bytesOut=402311 maxOpMs=1.2 avgOpMs=0.1 snapshotMs=4.1 mergeMs=0 hashMs=2.3 queueMax=0 refusals=3
[EEM] perf server refusals op_denied=2 rate_limited=1
[EEM] perf server session sid=S clients=3 revision=812 opsPerSec=2.1 slowOpMs=1.2 slowOp=entity.create snapshotMs=4.1 mergeMs=0
[EEM] perf server client cid=C sid=S queue=65536 dropped=12 pongMs=48.5
```

`opsIn` ops submitted, `opsOut` op frames delivered (one per member), frames and bytes of websocket
text each way, op handling time (max, mean), the longest version save and merge, time in SHA-256,
the largest send queue (bytes, sampled each second), error frames by code (`-` becomes `_` in the
key). Session lines for sessions that did something (10 at most); client lines for sockets with a
queue or dropped frames (10 at most). Session and client ids only: no name, address or join code.

`GET /admin/api/metrics` (admin token only; a join code is refused) answers the current window,
the last whole one, `refusalsTotal` since start, `sessionsDetail`, `clientsDetail` (queue, dropped,
last ping-to-pong time) and the capture. `POST /admin/api/metrics/capture` `{"seconds":30}` (5 to
60) writes `[EEM] perf server capture t=1 opsIn= opsOut= framesIn= framesOut= bytesIn= bytesOut= maxOpMs= clients= queueMax=`
once a second and keeps the rows in the endpoint; `{"stop":true}` ends it. The test knob
`metricsWindowMs` (with `EEM_SHUTDOWN_ON_STDIN=1`) shortens the window.

## Layout reserved for later

- Op log: one line per op, exactly `json::stringify(op)` and `\n`, appended in revision order by one
  writer (`store.rs`). `load` reports a log whose lines are not in that form (`last_canonical`) and
  `rewrite_lines` replaces it atomically, so a hash chain over the line bytes can be added without
  changing the file format.

## Test

```bash
cd server-rs && cargo test      # unit tests and tests/wire.rs (spawns the built binary)
# the protocol suite: it runs against target/release/eem-server by default (built if missing,
# copied to a temp folder first so the run does not lock the build)
node tests/run.ts
# or another binary
EEM_SERVER_BIN=/tmp/eem-server-copy node tests/run.ts
# load, Node server vs this binary
node bench/server_compare.mjs --rust server-rs/target/release/eem-server.exe --clients 32 --rate 10
node bench/server_compare.mjs --rust server-rs/target/release/eem-server.exe --clients 128 --rate 10 --workers 8
```

Near 128 clients a single client thread is the bottleneck of the bench; `--workers` spreads the
clients over threads so the numbers are the server's.

`EEM_SERVER_OPTS` (test knobs such as `msgPerSec`, `pingMs`, `headersTimeoutMs`) is read only
together with `EEM_SHUTDOWN_ON_STDIN=1`, the test control channel.
