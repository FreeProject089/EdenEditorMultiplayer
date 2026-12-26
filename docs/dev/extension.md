# The extension

!!! abstract "In short"
    `EEM_x64.dll` is the game's only way onto the network: SQF calls it with `"EEM" callExtension ["fn", args]`.
    It carries frames to the server, syncs the mission folder's files, starts the local server and tunnel, reads
    the launch order and builds the problem report.

## What does the extension do, and what does it never do?

It carries framed JSON between Eden and the server, because SQF cannot open a socket.

| It does | It never does |
|---|---|
| carry frames between Eden and the server | read game memory or hook the engine |
| sync the files of the mission folder | read, write or send `mission.sqm`, any `*.sqm`, `*.bak` or `*.biedi` |
| start the local server and the tunnel when the game hosts | download cloudflared |
| read the launch order the app left behind | log a token, a password or a tunnel URL |
| build the problem report | |

The scene travels as ops, not as a file. The whole extension is one C++17 file with no dependency beyond Windows.

The contract, with every return format and its history, is
[EEM_EXTENSION_SPEC.md](../../extension/EEM_EXTENSION_SPEC.md).

<a id="build-it"></a>

## How do I build the DLL?

Run `extension\build.bat`, then refresh the copy in git.

```bat
extension\build.bat
node tools/prebuilt_dll.cjs --update
python tools/pack_pbo.py
```

1. `extension\build.bat` writes `build\dll\EEM_x64.dll` (`cl /LD /EHsc /O2 /std:c++17`, `ws2_32.lib`, `winhttp.lib`).
2. `node tools/prebuilt_dll.cjs --update` copies it to `prebuilt/`, the one DLL in git. `tools\check.bat` fails while
   that copy is older than the source.
3. `python tools/pack_pbo.py` copies the DLL to the root of the mod folder, next to `addons\`.

`RVExtensionVersion` reports `1.6.0`. Requirements and the rest of the build: [Build](build.md).

??? info "How `build.bat` finds a compiler"
    It asks `vswhere` for every Visual Studio on the PC, newest first. It keeps the first one whose `vcvars64.bat`
    really gives an x64 `cl.exe`: a VS 18 Community was seen installed without the x64 compiler, next to a working
    VS 2022.

    Without `vswhere` it tries the usual folders of VS 18 and 2022. With no usable compiler it stops and says what
    to install.

| File | Role |
|---|---|
| `extension/eem_extension.cpp` | the whole extension |
| `extension/build.bat` | the MSVC x64 build |
| `extension/EEM_EXTENSION_SPEC.md` | the contract |
| `extension/ext_selftest.py` | transport self-test |
| `extension/mfile_selftest.py` | mission-file self-test |
| `extension/hosting_selftest.py` | hosting self-test |
| `extension/server_selftest.py` | local-server self-test |
| `extension/seat_selftest.py` | the seat proof self-test (`seat.*`) |

## Does it work with BattlEye?

No. BattlEye refuses unsigned extensions, and this one is unsigned. EEM is an editor tool: the app never passes
`-useBE`. Signing the PBO does not make the DLL acceptable to BattlEye.

<a id="see-what-it-is-doing"></a>

## How do I see what it is doing?

Read `%TEMP%\EEM_traffic.log` first. It knows whether the socket was up, what the server refused and what was
dropped.

- One line per event, stamped `HH:MM:SS.mmm`.
- Past 10 MB the file becomes `EEM_traffic.log.1` and a new one starts.
- SQF sets the level with `log.level`: `error`, `warn`, `info` (default), `debug`, `trace`.

| Level | What it adds |
|---|---|
| `error` | errors only |
| `warn` | dropped frames (`DROP`) and warnings |
| `info` | connections, reconnects, server refusals with their code, hosting and tunnel events |
| `debug` | one `SEND` or `RECV` line per frame, with its kind and size |
| `trace` | the whole frame, secrets masked, cut at 2000 characters |

Whole frames appear at `trace` only, because a frame carries mission content. At every level, `password`,
`adminToken`, `resumeToken`, `token`, `code`, `ticket`, `nonce`, `serverNonce` and `proof` are masked.

`stats` returns counters and timings as one JSON object; `stats reset` zeroes them. Its keys:
[Diagnostics](diagnostics.md#the-extension). `crash.pending` tells the addon the previous run did not end cleanly;
`crash.ack` clears that note.

<a id="functions"></a>

## Which functions can SQF call?

Transport, mission files, hosting, and a set of helpers. The full tables are in the [Reference](#reference).

| Group | Functions |
|---|---|
| Transport | `connect`, `poll`, `send`, `resume`, `seat.*`, `disconnect`, `state`, `parseUrl`, `instance` |
| Mission files | `mfile.bind`, `mfile.unbind`, `mfile.enable`, `mfile.status`, `mfile.resolve`, `mfile.reference`, `mfile.refinfo`, `mfile.check`, `mfile.sha256` |
| Hosting | `server.*`, `tunnel.*`, `hosting.*` |
| Not in the spec | `intent`, `openConsole`, `console.passOpen`, `url.workshop`, `app.find`, `app.open`, `export.*`, `report.*`, `stats`, `log.level`, `crash.*` |

### Does `connect` returning `ok` mean connected?

No. `connect` answers `ok` as soon as its worker starts, whether a server exists or not. The truth about the socket
is `state`. Never show a player "connected" on the strength of `connect` alone (AGENTS.md 4.21).

### Where does `openConsole` go?

To `http://127.0.0.1:8181/` when something answers there (the old Node app's page), else to the `/admin/` page of
the server the game is connected to. The native app serves no page, so the second case is the normal one.

- `EEM_LAUNCHER_PORT` changes the 8181 port.
- The URL is built from the connect address only.
- One call every 2 seconds; a faster one answers `error:rate-limited`.

### How does `app.open` find the EEM app?

It looks for `EEM.exe` in four places and keeps the newest file version. On a tie, the earlier place wins.

1. The mod's own `bin\`.
2. Every Workshop mod under `<game>\!Workshop\` that holds `addons\eem.pbo`.
3. The installer's registry key.
4. `%LOCALAPPDATA%\Programs\EEM`.

The `server.start` fallback uses the same search. The app starts outside the game's process tree, or the download
page opens when no copy exists.

??? info "Why the search is cached, and its blind spot"
    With 300 Workshop mods the walk costs about 5 ms. Reading the version of a cold `EEM.exe` cost 90 to 210 ms the
    first time, on the game thread.

    The list is kept while nothing it was built from moved: the modification time of `!Workshop`, and the size and
    time of every `EEM.exe` found. The first search runs on a thread started when the engine loads the DLL.

    Blind spot: an `eem.pbo` added inside a mod folder that already existed is seen only once `!Workshop` itself
    changes.

### Does `report.plan` block the game?

It runs on the game thread, so its walk of the mission folder is capped. It skips dot entries, as the mission-file
watcher does, and stops at 4000 entries. Measured: a `.eem-backup` of 20000 files cost it 21 ms. The report itself
is described in [Diagnostics](diagnostics.md).

<a id="frames-and-joins"></a>

## How do frames travel between SQF and the server?

As v1 envelopes ([Protocol](protocol.md)): `send` queues one, `poll` returns every frame waiting.

- `poll` always returns a well-formed JSON array that fits the output buffer, `[]` when empty.
- A frame bigger than the buffer comes out as consecutive `ext.chunk` parts `{ id, i, n, d }`.
- Concatenating `d` for `i = 0..n-1` gives back the original text. No slice cuts a UTF-8 sequence.
- `EEM_fnc_fragFeed` reassembles them with the same buffer as the server's `frag` frames: 16 messages in flight,
  8 MiB each, 30 s timeout.
- Every `session.join` and `session.create` gets `"mfile"` added to its `caps`.

<a id="what-happens-when-the-connection-drops"></a>

### What happens when the connection drops?

A background worker reconnects and replays the last `session.join` or `session.list` SQF sent. It adds the resume
token from `resume` when the frame has none. After a `connect` with `hold`, it sends no join before SQF has sent one.

| Case | Wait between attempts |
|---|---|
| any failed attempt | 0.5 s, doubling, with 20 % jitter either way |
| handshake refused (something answers and says no) | capped at 30 s |
| nothing on the port, or a lost link (a local server still starting) | capped at 3 s |
| socket stayed up 10 s | the count resets |

The jitter keeps a room full of clients from knocking on a restarted server in step. On the first connection the
extension sends nothing of its own, except for test harnesses that call `connect` with a session id and never join.

### What happens to frames queued while offline?

They wait in the outbox, up to 1000 frames, and leave on the next connection to the same server. Past 1000 a frame
is dropped and logged as `DROP`.

- A `ui.open` or `ui.query` that waited more than 5 s is dropped at flush: a late dialog is worse than none.
- A `session.create` or `session.join` that waited more than 10 s is dropped too.
- On `connect` to a different server, every frame queued for the old one is dropped: queue after `connect`.

Inbound frames are capped at 2000 frames and 32 MiB in the inbox. Anything past that is dropped and logged as
`DROP`. A single WebSocket message over 8 MiB closes the socket.

A frame from the server that is not valid UTF-8, holds a raw NUL byte, or is not exactly one JSON object is
dropped on arrival, alone, with a `DROP` line giving the reason (`stats` counts them under `drops.bad`). The poll
hands SQF several frames in one array, so one such frame used to make the whole batch undecodable. An escaped
NUL (`\u0000`) is valid JSON the server itself writes, and passes: dropping it would leave a revision gap.

The `"adminToken":"@local"` placeholder in a frame from SQF is filled with this PC's server admin token only when it
is the frame's own top-level `adminToken`, the frame's top-level `kind` is `ui.query` or `session.list`, and the
socket is on that server. A frame that carries the placeholder twice is not sent (`send` answers `refused`).

<a id="string-marshaling"></a>

### Why does the extension strip quotes from arguments?

Because the array form of `callExtension` wraps every string SQF-style. `{"v":1}` arrives as `"{""v"":1}"`: quotes
around it, inner quotes doubled.

- The extension strips the outer pair and turns `""` back into `"` before it queues a `send` payload. Skip that
  and the server rejects every Eden submission as `bad-json`.
- Identity fields (session, client, name, URL) get the same trim. Otherwise quoted ids echo back and the addon no
  longer recognises its own ops.
- The return path needs no inverse.

<a id="mission-files"></a>

## How does the extension sync mission files?

One thread binds the mission folder, watches it, sends changed files and writes received ones. The server side and
the conflict rules are in [Sync](sync.md#mission-files); the wire messages in [Protocol](protocol.md).

- Every inbound frame whose kind starts with `mfile.` is consumed by the extension.
- SQF only sees the `mfile.note` frames the extension builds: `bound`, `written`, `backed-up`, `deleted`,
  `conflict`, `refused`, `sent`, `sent-delete`.
- One thread owns all the mission-file state. Neither the game thread nor the socket ever waits for a hash or a disk
  write.

<a id="binding-a-folder"></a>

### Which folder does it bind?

The first that qualifies among three places:

1. The `getMissionPath ""` folder.
2. `Documents\Arma 3\{missions,mpmissions}\<name>.<world>`.
3. The same under `Arma 3 - Other Profiles\<profile>`.

A folder qualifies only if it exists, is not a reparse point, is named `<name>.<world>` and holds `mission.sqm`. A
`tempMission*` name, or no name, is never bound.

The host's bound `<name>.<world>` is sent as `mfile.mission`. A joiner is active only when its own folder has the
same name; otherwise `mfile.status` says `waiting-save` or `wrong-mission`.

<a id="watching-and-sending"></a>

### When does it send a file?

When the file has been stable for two scans and its hash changed.

- The watcher walks the folder every 2 s: depth 8, at most 4000 entries.
- Dot entries such as `.eem-backup`, and reparse points, are skipped.
- A file is hashed once its modification time and size match on two scans in a row.
- One upload and one download at a time, in 128 KiB chunks.
- A transfer idle for 60 s is dropped, and picked up again by the next manifest or scan.

The index `%LOCALAPPDATA%\EEM\mfiles\<hash of folder>.idx` holds the session, the branch and each file's SHA-256 at
its last sync.

| Local file vs index | Meaning |
|---|---|
| equal | take the server's version |
| different | send it, with `baseSha` set to the index |

### Does it ever guess a deletion?

No. A local file moves to `.eem-backup` only on a tombstone or a branch switch. A local delete is sent only after two
full scans missed the file and a fresh check confirms it.

<a id="writing"></a>

### How does it write a received file?

Inside the bound folder only, after the bytes match their SHA-256.

1. Check the path: the server's rules (shared vectors in `tests/mfile_paths.json`), `GetFullPathNameW` under the
   folder, no reparse point anywhere in the path.
2. Copy a local file that differs from the last synced version to
   `<folder>\.eem-backup\<YYYYMMDD-HHMMSS>\<path>`.
3. Write the data to a temporary file.
4. Replace with `MoveFileExW` (`REPLACE_EXISTING`, `WRITE_THROUGH`), retried 10 times every 200 ms on a sharing
   violation, a lock violation or access denied.
5. Put the written file's hash in the index at once, so the next scan sends nothing back.

A remote delete moves the file to `.eem-backup` too. `.eem-backup` is never synced.

While `allowInit` is off, code files (`.sqf .sqs .fsm .ext .hpp .h .cpp .inc .cfg .sqfc`) are neither sent nor
written.

### Does it ever touch `mission.sqm`?

Only in `mfile.reference`, and only to copy it locally to `eem_reference/mission_reference.sqm` inside the bound
folder, when bound and changed. It is never sent.

<a id="hosting"></a>

## How do the game and the app share one server?

Through `%LOCALAPPDATA%\EEM\hosting.json`. A PC runs one EEM server and at most one tunnel. Whoever starts the server
owns it; the other side attaches and never stops it.

The app side is `app-native/src/core/hosting.rs`, with the same format and rules.

```json
{ "v": 1, "owner": "app|game|", "pid": 1234,
  "server": { "state": "stopped|starting|running", "port": 8090, "lanAddrs": ["192.168.1.20"], "tokenFile": "C:\\...\\local-server.token" },
  "tunnel": { "state": "stopped|starting|up|failed", "url": "wss://<words>.trycloudflare.com", "error": "" },
  "shared": { "url": "wss://host[:port]" }, "mode": "lan|tunnel|shared|",
  "session": { "id": "", "code": "", "title": "" }, "updatedAt": 0 }
```

- Every field is checked on read; unknown fields are dropped.
- The token is never in the file, only the path of the file that holds it.
- An owner is stale when its process is gone, or its server says `running` but no longer answers `GET /v1/health`.
  A reader then treats owner, server and tunnel as stopped; `mode`, `shared` and `session` survive.

### How is `hosting.json` written without blocking the game?

The hosting thread writes it under `hosting.lock`; a call only queues its change and returns.

- The lock is created exclusively. A lock older than 5 s belongs to a crashed writer and is taken over.
- The data goes to a temporary file that then replaces the real one.
- `hosting.read` lays every change not yet written over the file, so the game sees its own changes at once.
- `ok` from `hosting.mode` or `hosting.session` means "recorded, and what `hosting.read` now shows".
- The app sees the change once the lock lets the write through: 1.5 s at worst.

Measured before this design: waiting for a lock the app held cost 1.56 s on the game thread, for `hosting.mode`,
`server.start` and `tunnel.stop`.

??? info "Why the hosting thread cannot run code from an unloaded DLL"
    The hosting thread holds a reference on the DLL while it runs and leaves after 5 s with nothing to do. Its queue
    has its own small lock. The server and tunnel locks are only taken to read or change memory, never across a
    wait, so the 1 Hz status polls never wait for it.

### Which port does `server.start` use?

The one asked (8090 by default), unless something holds it.

- It attaches to a live owner, or to an EEM server that answers on the port without being recorded.
- If anything else holds the port, it takes the next free one from port+1 to port+10, else `error:no-free-port`.
- The port it returns is the one actually bound.

<a id="the-local-server"></a>

### How does the game start its own server?

`server.start` runs `bin\eem-server.exe` from the DLL's folder. SQF passes no path and no command line, only an
optional port number.

- Without it: `bin\EEM.exe --eem-server`, then the newest `EEM.exe` on the PC with the same argument. The app passes
  everything through to its own copy of `eem-server`.
- When Windows refuses with 1450 (`ERROR_NO_SYSTEM_RESOURCES`), it tries twice more, 250 ms apart, then answers
  `error:spawn-1450`. `tunnel.start` does the same. Any other code comes back at once.
- The server is bound to the LAN and keeps its data in `%LOCALAPPDATA%\EEM\local-server`.
- It gets `EEM_EMBEDDED=1`: when the host's game goes, the session ends for everyone.
- It gets `EEM_TUNNEL=cloudflared` (an inherited value is dropped): the game may open its tunnel later, and the server
  reads the variable once at start to believe cloudflared's `cf-*` headers on loopback sockets.
- The admin token is generated once (144 bits), kept in `%LOCALAPPDATA%\EEM\local-server.token`, passed to the child
  through its environment, never logged.
- The server and the tunnel run in one Job Object with kill-on-close: both die with the game, even on a crash.

### What does `server.stop` do?

It answers `stopping|port|pid` at once; the hosting thread does the rest.

1. Stop the tunnel.
2. Send `session.leave` when this game is joined to its own server, and give it up to 1 s to reach the members.
3. Kill the process and wait for it.
4. Clear `hosting.json`.

Until then `server.status` says `stopping|port|pid|no`, and `server.start` and `tunnel.start` answer
`error:stopping`. Then it says `stopped|0|0|no`. A process still alive 3 s after the kill is logged and reported
`running` again.

Measured before the hosting thread: the game thread waited 0.35 s when joined, and 1.5 s more when the app held
`hosting.lock`.

### Why does a closed port fail at once?

The loopback probes (`/v1/health`, "does anything answer on this port") turn off SYN retries on their socket.
Without that, each probe of a closed port waited its whole 250 ms: every `server.start`, and every status poll while
the server was up but not listening yet.

<a id="cloudflared"></a>

### How is the tunnel started and checked?

It is a cloudflared quick tunnel. It connects outward to Cloudflare, so the host opens no port.

| Item | Where or what |
|---|---|
| Pin (version, official URL, SHA-256) | `<mod>\bin\setup\cloudflared.json` or `<app>\setup\cloudflared.json`, the file the app's downloader reads |
| Program | `%LOCALAPPDATA%\EEM\tools\cloudflared.exe` or `<app>\tools\cloudflared.exe`; runs only when its SHA-256 matches the pin |
| Command line | fixed: `tunnel --no-autoupdate --url http://127.0.0.1:<port>` |
| Public URL | written to `hosting.json`, never logged |
| Not installed | `error:not-installed` sends the player to the app; the extension downloads nothing |

The hash cache is `%LOCALAPPDATA%\EEM\cloudflared.sha256.json`: `{v:1, entries:[{path, size, mtimeMs, sha256}]}`, at
most 8 entries.

- Path, size and time match: the stored hash is compared with the pin at once.
- Otherwise `tunnel.start` answers `starting|port` and a worker thread hashes the file. A mismatch shows as
  `failed||game|hash-mismatch`.
- The cache stores hashes, never a verdict: the pin is compared on every start.

<a id="launch-intent"></a>

## How does the game read the launch order?

`intent` reads the file the app wrote before starting the game, and deletes it in the same call. The first file that
exists wins:

1. `EEM_INTENT_DIR\eem_launch.json` (test override).
2. `%LOCALAPPDATA%\EEM\intents\<profile>.json`.
3. `%LOCALAPPDATA%\EEM\intents\default.json`.
4. An old `eem_launch.json` next to the DLL, then in `%LOCALAPPDATA%\Arma 3`.

The file must be at most 4096 bytes, a JSON object, and younger than 15 minutes. A refused file is deleted too, and
the next one is tried. A crashed run therefore cannot replay a stale join later.

SQF checks the fields again. The contract between the two sides is AGENTS.md 4.25.

<a id="self-tests"></a>

## How do I test it without Arma?

Run the four self-tests, with 64-bit Python on Windows. Each takes an optional DLL path; the default is the one
`extension\build.bat` writes.

| Command | What it proves |
|---|---|
| `python extension/ext_selftest.py` | `poll` output always well-formed and inside the 10240-byte buffer, `ext.chunk` reassembly byte for byte, no join in listen mode, the join replayed on reconnect |
| `python extension/mfile_selftest.py` | against a real server: path rules, binding refusals, upload, atomic write, backups, echo suppression, remote delete, conflict markers, junction refused, Workshop id checks |
| `python extension/hosting_selftest.py` | attaching to the app or to an unrecorded server, next free port, stale file, pin and hash refusals, tunnel up and stop, and game-thread times (below) |
| `python extension/server_selftest.py` | `server.start`, `status`, `stop` (answers `stopping`, then `stopped`), `token`, `addrs` in a throw-away mod folder with a temporary `LOCALAPPDATA` |

- `mfile_selftest.py` starts the Rust server: `EEM_SERVER_BIN`, else the `server-rs` release build.
- `server_selftest.py` runs against `dist\eem-server-win-x64.exe`, else the `server-rs` release build.
- `hosting_selftest.py` builds a fake server and a fake cloudflared with MSVC: a measured SKIP without a compiler.
  `ext_selftest.py` runs it too.
- Its game-thread times: `app.find` after the load warm-up, the status polls while the server does not listen, and
  `hosting.mode`, `tunnel.stop` and `server.stop` while another process holds `hosting.lock`.

Test hooks read from the environment: `EEM_OPEN_CAPTURE` (record URLs instead of opening them),
`EEM_LAUNCHER_PORT`, `EEM_INTENT_DIR`, `EEM_TUNNEL_TEST_DIR`.

What they cannot prove: the engine's real output size, a real cloudflared, two real PCs, and `getMissionPath`, `missionName` and
`OnMissionSave` inside Eden. Those need the game.

<a id="pitfalls-we-already-paid-for"></a>

## Pitfalls: what has already gone wrong?

| Trap | Rule |
|---|---|
| A run flag passed to a parameter named `stopFlag`: every receive failed at once | the worker's flag means run; name flag parameters `runFlag` |
| A test server that answers every data chunk looks exactly like a receive bug | read the traffic log and the server side before you touch the extension |
| Node helper processes started from short-lived shells die silently | start test servers detached |

<a id="reference"></a>

## Reference

??? info "Transport functions"
    | Function | Arguments | Result |
    |---|---|---|
    | `connect` | `[url, sessionId, clientId, name, "hold"?]` | `ok`; starts the worker that opens the socket (`ws://` over WinSock, `wss://` over WinHTTP with the certificate checked) |
    | `poll` | `[timeoutMs]` | a JSON array of pending inbound frames, `[]` when empty; always well-formed and inside the output buffer |
    | `send` | `[jsonFrame]` | `ok`; queues a frame without blocking |
    | `resume` | `[token]` | stores the resume secret (hex, at most 128 characters; empty clears it); `bad token` otherwise |
    | `seat.ask`, `seat.url` | `[]` | `nonce\|url` for a `seat.prove` (a new nonce each time), or the url alone: the address `connect` dialled, in its one spelling; `error:no-address` otherwise |
    | `seat.check` | `[token, url, sessionId, clientId, nonce, serverNonce, proof]` | `ok`, `no`, or `bad` for a malformed field; compared in constant time ([Protocol](protocol.md#seat-proof)) |
    | `disconnect` | `[]` | `ok`; also resets the mission-file state |
    | `state` | `[]` | `up`, `down` or `stopped`, then the outbox size and the last error |
    | `parseUrl` | `[url]` | `ws` or `wss`, host, port, path; `bad` when refused |
    | `instance` | `[]` | an id unique to this game process (`ent_` and 16 hex digits) |

??? info "Mission-file functions"
    | Function | Arguments | Result |
    |---|---|---|
    | `mfile.bind` | `[missionName, worldName, profileName, getMissionPath "", isHost 0/1, sessionName?]` | `requested`; the mission-file thread looks for the folder |
    | `mfile.unbind` | `[reason]` | `requested`; nothing more is read or written |
    | `mfile.enable` | `["0" or "1"]` | `on` or `off`; the per-user switch |
    | `mfile.status` | `[]` | `state\|synced\|pending\|conflicts\|mission\|firstConflict\|conflictIsCode\|allowCode\|bindDetail\|total`, `-` for an empty field |
    | `mfile.resolve` | `["ours" / "theirs" / "both", path?]` | `requested`; resolves the path, or the first conflicted file |
    | `mfile.reference` | `[]` | `requested`; copies `mission.sqm` to `eem_reference/mission_reference.sqm` when bound and changed |
    | `mfile.refinfo` | `[]` | `<by>\|<ageSeconds>` of the reference copy, or `-` |
    | `mfile.check` | `[path]` | test hook: the path verdict, same rules as the server |
    | `mfile.sha256` | `[text]` | test hook: SHA-256 of the argument |

??? info "Hosting functions"
    | Function | Result |
    |---|---|
    | `server.start [port]` | `starting\|port\|pid`, `already\|port\|pid`, `attached\|port\|pid\|<owner>`, `error:no-free-port`, `error:stopping` (a stop is still running) or another `error:` |
    | `server.stop` | `stopping\|port\|pid`, `not-running`, `error:not-owner\|<owner>` |
    | `server.status` | `running\|port\|pid\|healthy` or `starting`, `stopping\|port\|pid\|no`, `stopped\|0\|0\|no`, `exited\|...`; a 5th field `attached:<owner>` when attached |
    | `server.token` | the admin token of the server in use |
    | `server.addrs` | the LAN addresses of this PC |
    | `tunnel.start` | `starting\|port`, `already\|url`, `attached\|url\|owner`, or `error:no-server`, `not-installed`, `hash-mismatch`, `no-pin`, `not-owner`, `spawn-N`, `job-N` |
    | `tunnel.stop` | `stopped`, `not-running`, `error:not-owner\|<owner>` |
    | `tunnel.status` | `<state>\|<url>\|<owner>\|<error>`; errors include `exited` and `timeout` (no address after 45 s) |
    | `hosting.read` | `hosting.json` after the liveness check |
    | `hosting.invite` | the addresses to share, best first: tunnel, shared server, then `ws://<lan ip>:<port>` |
    | `hosting.mode [mode, url]` | `ok`, `error:bad-mode`, `error:bad-url` |
    | `hosting.session [id, code, title]` | `ok`, `error:bad-arg` |

??? info "Functions the spec does not list"
    | Function | What it does |
    |---|---|
    | `intent [profile]` | reads the launch order and deletes the file in the same call |
    | `openConsole [view]` | opens a console in the browser ([Where does `openConsole` go?](#where-does-openconsole-go)) |
    | `console.passOpen [token]` | opens the server's `/admin/` on a host pass (`console.pass`, 0.7.0): the token must be `eemp_` + 64 lowercase hex, the address is the connect address (`https` when it is `wss`), never the launcher; the log shows the address with `#pass=<omitted>`; one call every 2 s |
    | `url.workshop [id]` | opens one Workshop page; the id is 1 to 20 digits, at most 6 pages per 10 s |
    | `app.find`, `app.open` | finds the EEM app, and starts the newest copy outside the game's process tree, or opens the download page |
    | `export.start [sessionId]`, `export.status`, `export.open`, `export.dir`, `export.nameok` | downloads a session's history archive to `%LOCALAPPDATA%\EEM\exports` |
    | `report.bundle`, `report.plan`, `report.put`, `report.reset`, `report.status`, `report.open`, `report.dir`, `report.redact` | builds the problem report (schema `eem-report/2`) in `%LOCALAPPDATA%\EEM\reports`; see [Diagnostics](diagnostics.md) |
    | `stats [reset]`, `log.level [level]` | counters and timings; the log level |
    | `crash.pending`, `crash.ack` | the unclean-exit note of the previous run |
