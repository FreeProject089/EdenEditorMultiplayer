# EEM Transport Extension Spec (`callExtension "EEM"`)

SQF has no socket API, so networking lives in a minimal native extension.
The extension is mostly transport: framed JSON in, framed JSON out. It never
reads game memory, never hooks the engine, and never reads, writes or sends
`mission.sqm` (nor `*.sqm`, `*.bak`, `*.biedi`).

**Since 1.5.0 (EEM 0.4.8) it also writes files.** The mission-file sync (section
"Mission files" below) reads the OTHER files of one bound saved-mission folder
(scripts, `description.ext`, `stringtable.xml`, images, sounds) and writes the
versions other editors made into that folder, atomically, keeping a backup of any
local version it replaces. That is a remote file-write surface; its rules and
limits are listed below and in `docs/dev/security.md` (findings).

## Functions (array-args form: `"EEM" callExtension ["fn", args]`)

| fn | args | returns `[result, rc, err]` |
|---|---|---|
| `connect` | `[url, sessionId, clientId, name, "hold"?]` | `["ok", 0, 0]`; opens WS (falls back to HTTP poll if `url` starts with `http`) |
| `poll` | `[timeoutMs]` | JSON array string of pending inbound frames (`"[]"` when empty). ALWAYS a well-formed array that fits `outputSize - 2` bytes: whole frames are packed while they fit and the rest stay queued for the next `poll`. A frame that can never fit is delivered as `ext.chunk` parts (below); it is popped only after its LAST part was handed out. Nothing is truncated and nothing is dropped silently. |
| `send` | `[jsonFrame]` | `["ok", 0, 0]`; queues a frame for the socket (non-blocking) |
| `resume` | `[token]` | `["ok", 0, 0]`; stores the per-client resume secret (hex, <= 128 chars; an empty string clears it; anything else is refused with rc 1). Spliced into the REPLAYED `session.join` on a reconnect when that frame has no `resumeToken` of its own. Cleared by `connect`. |
| `seat.ask` / `seat.url` | `[]` | `nonce\|url` (new nonce from BCryptGenRandom) / the url: the address `connect` dialled, in the spelling the server compares; `error:no-address` without one |
| `seat.check` | `[token, url, sessionId, clientId, nonce, serverNonce, proof]` | `ok`, `no` or `bad` (docs/dev/protocol.md, `seat.prove`). With `hold`, `connect` sends no join of its own: SQF sends it after the check |
| `disconnect` | `[]` | `["ok", 0, 0]`; also resets the mission-file session state |
| `mfile.bind` | `[missionName, worldName, profileName, getMissionPath "", isHost 0/1, sessionName?]` | `["requested", 0, 0]`; the mfile thread looks for the folder (below). `sessionName` (0.6.0): for a non-host with the edit right, the session's mission name; the extension then announces `mfile.mission` itself when nothing is announced and the open mission is saved under that name |
| `mfile.unbind` | `[reason]` | `["requested", 0, 0]`; nothing more is read from or written to the folder |
| `mfile.enable` | `["0" or "1"]` | `["on"/"off", 0, 0]`; the per-user switch (off: no scan, no upload, no write) |
| `mfile.status` | `[]` | `state\|synced\|pending\|conflicts\|mission\|firstConflict\|conflictIsCode\|allowCode\|bindDetail\|total` (never an empty field: `-`); `allowCode` is the effective one: the manifest's AND this PC's consent (`mfile.allowCode`) |
| `mfile.allowCode` | `["0" or "1", sessionId]` | `on`/`off`, or `error:bad-session`. This PC's consent to the scripts of THAT session (sent by `fn_codeConsent` on every session state). Code files (`.sqf`, `.ext`, the reference copy) are uploaded, downloaded and written only when the server's manifest allows code AND this consent names the session the extension is in; a download that finishes after the consent was withdrawn is dropped. `connect` and `disconnect` clear it. The wire flag alone never lets a script in. |
| `mfile.resolve` | `["ours"/"theirs"/"both", path?]` | `["requested", 0, 0]`; sends `mfile.resolve` for the path, or the first conflicted file |
| `mfile.reference` | `[]` | `["requested", 0, 0]`; the copy is a mission.sqm, so it is code (0.7.0): it moves only under `mfile.allowCode`. Copies `<folder>\mission.sqm` to `eem_reference/mission_reference.sqm` (only when bound, within the file cap and when the content changed), then the watcher uploads it; every outcome is logged (`MFILE reference: ...`) |
| `mfile.refinfo` | `[]` | `<by>\|<ageSeconds>` of the session's reference copy, or `-`; the age is the server's, never more than the time this PC has seen that version |
| `url.workshop` | `[id]` | `ok`, `error:bad-id` (1-20 digits, not all zeros) or `error:rate-limited` (6 per 10 s); opens `https://steamcommunity.com/sharedfiles/filedetails/?id=<id>` off the game thread (`EEM_OPEN_CAPTURE` records it instead) |
| `mfile.check` | `[path]` | test hook: `ok\|<ext>\|<code 0/1>\|<mergeable 0/1>` or the error code, same rules and codes as the server |
| `mfile.sha256` | `[text]` | test hook: SHA-256 (Windows CNG) of the argument |

All frames are the v1 JSON envelope from `docs/dev/protocol.md`.

### Oversized inbound frames: `ext.chunk`

A single inbound frame larger than the output buffer (a `session.state` with a
snapshot or a long ops tail) comes out of `poll` as consecutive one-element
arrays:

```json
[{"v":1,"kind":"ext.chunk","id":"c7","i":0,"n":9,"d":"<JSON-escaped slice of the frame>"}]
```

Concatenating `d` (decoded) for `i = 0..n-1` yields the original frame text.
Slices never split a UTF-8 sequence. The SQF side reassembles them in
`fn_fragFeed` (bounded: 16 messages in flight, 8 MiB each, 30 s timeout), which
is the same buffer used for the server's own `frag` frames (contract C2). This
is a transport detail of the extension, distinct from the server's `frag`
frames; both are reassembled to the original text before dispatch.

### Join semantics

The extension no longer invents a `session.join` with an empty `sessionId`
(listen mode): the server answered that with `unknown-session` on every start.

- It remembers the LAST `session.join` / `session.list` frame SQF sent (matched
  on `"kind":"session.join"` / `"kind":"session.list"`) and replays it verbatim on
  every RECONNECT, so clientId, caps, code and `since` are the ones SQF chose.
- The server issues a `resumeToken` in `session.created` / `session.state.you`, AFTER the first
  join went out, so the remembered frame does not carry it and the server refuses a rejoin of a
  known clientId without it. SQF hands the token down with `resume`; the extension adds
  `"resumeToken"` to the replayed join. SQF binds the token to (session, clientId) and clears the
  extension's copy when it joins a session the token was not issued for.
- A `ui.open` frame that waited in the outbox for more than 5 s (server down) is dropped at flush:
  the person has long closed the panel, and replaying it would pop lobbies open late.
- On the FIRST connection it sends nothing of its own, except for out-of-engine
  harnesses that only call `connect` with a non-empty `sessionId` and send no
  join: then a minimal join (`caps:["frag"]`, `since:0`) is sent.
- Clients advertise `"caps":["frag"]` on their join / list frame (contract C2).
  The extension itself does not reassemble; it forwards `frag` frames untouched.

## Mission files (1.5.0, EEM 0.4.8)

Wire format: `docs/dev/protocol.md`, section "Mission files". What the extension does:

- **Capability.** Every `session.join` / `session.create` frame SQF sends gets `"mfile"` added to its
  `caps` (also the replayed join and the harness join). The server sends `mfile.*` frames only to a
  client with that cap; an older DLL never gets one.
- **Interception.** Every inbound frame whose kind starts with `mfile.` is consumed by the extension
  and never reaches the SQF inbox. SQF only receives `mfile.note` frames that the extension builds
  itself: `{"kind":"mfile.note","action":"bound|written|backed-up|deleted|conflict|refused|sent|sent-delete","path","by","reason"}`.
  The traffic log shows mfile frames as `kind path bytes=N` (a data frame carries up to 171 KiB of
  base64).
- **Threads.** One mfile thread owns all the state. The socket worker hands it frames; RVExtensionArgs
  only queues commands and copies the status string, so neither the game thread nor the socket ever
  waits for a hash or a write.
- **Binding.** Candidates in order: the `getMissionPath ""` value (trailing `mission.sqm` and slashes
  removed), then `Documents\Arma 3\{missions,mpmissions}\<name>.<world>` and
  `Documents\Arma 3 - Other Profiles\<profile>\{missions,mpmissions}\<name>.<world>` (Documents via
  `SHGetKnownFolderPath(FOLDERID_Documents)`; the URL-encoded spelling of the name and profile is tried
  too). A folder is accepted only if it exists, is not a reparse point, is named `<name>.<world>` and
  contains `mission.sqm`. A `tempMission*` name, or no name, is never bound. When the getMissionPath
  leaf is `<x>.<world>`, `x` is used as the mission name (what `missionName` returns in Eden is
  unmeasured). Every candidate and its verdict is logged (`MFILE bind candidate ... -> BOUND / missing /
  no mission.sqm / ...`).
- **Mission name.** The host's bound `<name>.<world>` is sent as `mfile.mission`. A joiner is active
  only when its own bound folder has the same `<name>.<world>`; otherwise `mfile.status` says
  `waiting-save` (no folder) or `wrong-mission`, with the session's mission and its file count.
- **Watcher.** Every 2 s: a walk of the folder (depth <= 8, at most 4000 entries; dot entries, so
  `.eem-backup`, and reparse points are skipped; only names that pass the path rules). A file is hashed
  (SHA-256, CNG) only once its mtime and size were identical on two scans in a row, then uploaded if
  its hash differs from the last synced one.
- **Index.** `%LOCALAPPDATA%\EEM\mfiles\<hash of folder>.idx`: session, branch, and the SHA-256 of
  each file at its last sync. It is what makes the three-way decision possible on the client: local ==
  index means "unchanged here, take the server version"; local != index means "edited here, send it
  with `baseSha` = index and let the server merge". An index from another session is discarded
  (differing files are then backed up before they are replaced).
- **Deletions are never inferred.** A local file is deleted (moved to `.eem-backup`) only on a tombstone
  (`deleted:true` in `mfile.changed` or the manifest) or a branch switch. A synced file that is merely
  absent from the manifest (a session re-created with the same id, a wiped server) is sent again. A local
  delete is sent as `mfile.del` only after two complete scans missed the file AND a fresh stat confirms it
  is gone; a scan that stopped early (4000-entry budget, unreadable folder) marks nothing missing.
- **Pacing.** One upload at a time, one 128 KiB chunk in flight (the next leaves on the server's
  `mfile.ack`); one download at a time, one `mfile.get` per chunk. A transfer idle for 60 s, or a
  dropped socket, is abandoned and picked up again by the next manifest or scan.
- **Writes.** Only inside the bound folder: the same path rules as the server (`mfValidatePath`
  mirrors `validatePath`; vectors in `tests/mfile_paths.json`), then `GetFullPathNameW` must stay under
  the folder, and no existing component of the path may be a reparse point (a junction inside the
  folder is refused, measured by `mfile_selftest.py`). Written to `.eem-tmp-<pid>-<rnd>` in the same
  directory, flushed, then `MoveFileExW(REPLACE_EXISTING | WRITE_THROUGH)`, retried 10 x 200 ms on a
  sharing violation; the downloaded bytes must match their SHA-256 first.
- **Backups.** Before a local file that differs from the last synced version is replaced, it is copied
  to `<folder>\.eem-backup\<YYYYMMDD-HHMMSS>\<path>`. A remote delete MOVES the file there. A branch
  switch replaces the folder's synced files by the branch's, with the same backups. `.eem-backup` is
  never synced.
- **Echo suppression.** A written file's hash goes into the index at once, so the next scan sees
  local == index and sends nothing; a scanned file whose hash equals the server's is only recorded.
- **Code files.** While the session's `allowInit` is off, code files (`.sqf .sqs .fsm .ext .hpp .h .cpp
  .inc .cfg .sqfc`) are neither sent nor written (the server refuses them too).

Out-of-engine proof: `python extension/mfile_selftest.py` (real Node server, the DLL, a scripted host).

## Hosting (EEM 0.6.0): one server and one tunnel per PC

Learned from a PC running two servers at once: the game's on 8090 (`server.start`) and the app's
LAN mode on 8091, each with its own data and token, each UI pointing at the other's port. Now the app
and the game share one state file, and whoever starts the server owns it. The other side **attaches**
instead of starting a second one. The app side is `app-native/src/core/hosting.rs` (same format, same rules).

**File** `%LOCALAPPDATA%\EEM\hosting.json`. It is written under `hosting.lock` (created exclusively; a
lock older than 5 s belongs to a crashed writer and is taken over), to a tmp file that then replaces
the real one, so a reader never sees half a file. Every field is validated on read and unknown fields
are dropped. The token is never in the file, only the path of the file that holds it. Since 0.7.0 the
game writes it from its hosting thread only, never from the game thread: a command queues its change and
answers, and `hosting.read` shows the file with every queued change laid over it.

```json
{ "v": 1, "owner": "app|game|", "pid": 1234,
  "server": { "state": "stopped|starting|running", "port": 8090, "lanAddrs": ["192.168.1.20"], "tokenFile": "C:\\...\\local-server.token" },
  "tunnel": { "state": "stopped|starting|up|failed", "url": "wss://<words>.trycloudflare.com", "error": "" },
  "shared": { "url": "wss://host[:port]" }, "mode": "lan|tunnel|shared|",
  "session": { "id": "", "code": "", "title": "" }, "updatedAt": 0 }
```

Rules:

- There is one owner at a time. The owner is **stale** when its pid is dead, or when its server is
  `running` but no longer answers `GET /v1/health`. A reader then treats owner, server and tunnel as
  stopped, and the next writer clears them. `mode`, `shared` and `session` survive and may be written
  by either side.
- `server.start` attaches to a live owner, or to an unrecorded EEM answering on the port (`other`).
  If the port is held by anything else, it takes the next free port of port+1..port+10, where free
  means nothing answers and both `127.0.0.1` and `0.0.0.0` can be bound. The port actually bound is
  the one returned and recorded.
- The tunnel child is in the same kill-on-close job as the server: both die with the game.

| Function | Returns |
|---|---|
| `server.start [port]` | `starting\|port\|pid` \| `already\|port\|pid` \| `attached\|port\|pid\|app\|game\|other` (pid 0 for other) \| `error:no-free-port` \| `error:stopping` (a stop is still running) \| `error:...` as before |
| `server.stop` | `stopping\|port\|pid` (0.7.0; was `ok`: the stop now runs off the game thread) \| `not-running` \| `error:not-owner\|<owner>` (attached: detaches only, never stops it) |
| `server.status` | as before, plus `stopping\|port\|pid\|no` while a stop runs (`stopped\|0\|0\|no` once the process is gone and `hosting.json` cleared); when attached a 5th field `attached:<owner>` |
| `server.token` | `error:refused` (0.7.0): the admin token is never handed to the game, where mission code at preview could read it; nothing in the addon asked for it. Test hook `EEM_EXT_TEST=1`: own server `local-server.token`; attached, the token read from the owner's `tokenFile` (a file named `admin.token` or `local-server.token`, content `[0-9A-Za-z_-]{12,128}`) |
| `preview.state [0\|1]` | `on`/`off`. Raised by `fn_previewSave` (and the pump outside Eden), lowered by `fn_previewTick` back in Eden. While raised, `server.start`, `tunnel.start`, `tunnel.stop`, `hosting.mode` and `app.open` answer `error:preview`: scripts synced into a mission run during a preview and have no business starting servers or programs. A speed bump, not a wall: mission code shares the SQF VM and can lower it itself. A per-call nonce was considered and refused for the same reason: whatever SQF holds, mission code can read (`uiNamespace`, `str` of a function shows its source) |
| `tunnel.start` | `starting\|port` \| `already\|url` \| `error:stopping` \| `attached\|url\|owner` \| `error:no-server` \| `error:not-installed` \| `error:hash-mismatch` \| `error:no-pin` \| `error:not-owner\|<owner>` \| `error:spawn-N` \| `error:job-N` |
| `tunnel.stop` | `stopped` \| `not-running` \| `error:not-owner\|<owner>` |
| `tunnel.status` | `<state>\|<url>\|<owner>\|<error>` (`stopped\|\|\|` when nothing runs); errors `exited`, `timeout` (no address after 45 s), the start codes above |
| `hosting.read` | the file after the liveness check, as JSON |
| `hosting.invite` | share addresses, best first, `\|` separated: tunnel, shared server, then `ws://<lan ip>:<port>` |
| `hosting.mode [mode, url]` | `ok` \| `error:bad-mode` \| `error:bad-url` (`ws://`/`wss://`, no credentials) |
| `hosting.session [id, code, title]` | `ok` \| `error:bad-arg` |

**cloudflared.** Fixed paths only. The pin is compiled into the DLL (`extension/cloudflared_pin.h`, generated
from `installer/bi/setup/cloudflared.json` by `node tools/gen_cf_pin.cjs`; `--check` fails when they differ), so
no file on disk can replace it. The program is `%LOCALAPPDATA%\EEM\tools\cloudflared.exe` or
`<app>\tools\cloudflared.exe` for a trusted app folder (below), and it runs only when its SHA-256 matches the pin. There is no download in the extension: `error:not-installed` tells the player
to install it from the app (Settings > Network). The argv is fixed:
`tunnel --no-autoupdate --url http://127.0.0.1:<this game's server port>`. The public URL is returned
and written to `hosting.json`, never logged. Test hook: `EEM_TUNNEL_TEST_DIR=<dir>` holding
`cloudflared.exe` and `cloudflared.json` replaces both lookups; the hash is still checked.

**Which EEM.exe (0.7.0).** `app.open`, the `server.start` fallback and the tunnel's app folder trust two places
only: this DLL's own mod folder (`<mod>\bin\EEM.exe`, the Workshop copy and a local mod folder alike) and the
installer's folder (registry `InstallDir`, or `%LOCALAPPDATA%\Programs\EEM`). Other `!Workshop` items are never
scanned: any subscribed item can ship `addons\eem.pbo` and a `bin\EEM.exe` with a higher FileVersion. With
neither, the start fails with a log line saying where to get EEM. Proof: `python extension/trust_selftest.py`.

Hash cache: `%LOCALAPPDATA%\EEM\cloudflared.sha256.json`, `{v:1, entries:[{path, size, mtimeMs, sha256}]}`,
at most 8 entries, written to a tmp file then renamed. When path, size and mtime (integer ms) match an
entry, the stored hash is compared with the pin at once. Otherwise `tunnel.start` answers
`starting|port`, the file is hashed on a worker thread, and a mismatch shows as
`failed||game|hash-mismatch` in `tunnel.status` and `hosting.json`. The cache stores hashes only, never
a verdict: the pin is compared on every start.

Out-of-engine proof: `python extension/hosting_selftest.py`, also run by `ext_selftest.py`. It uses a
temp `LOCALAPPDATA` and a fake server and fake cloudflared compiled with MSVC (a measured SKIP without
a compiler). It covers attach to the app, attach to an unrecorded EEM, a foreign process on the port
(next port), a stale file, the pin and hash refusals, tunnel up / stop / stop-with-server, and the file
read back by `hosting.ts`. Not proven: a real cloudflared, two real PCs.

## Addons folder (EEM 0.7): `addons.*`

The Addons window of the panel and of the main menu reads `%LOCALAPPDATA%\EEM\addons`, the folder the app imports
into. Nothing is downloaded and nothing in an addon is run: a PBO is read for its header and one config entry, a zip
is unpacked (own inflate and CRC-32, no library) after every name in it has been checked.

| Call | Answer |
|---|---|
| `addons.dir()` | the folder (made on first use) or `error:no-localappdata` |
| `addons.open()` | `ok` or `error:shell`: Explorer on the folder, on the game thread so the answer is true |
| `addons.check()` | `ok\|started` or `error:busy`: unpacks the zips dropped there (then moves them to `.zips\`), reads every item |
| `addons.add(path)` | `ok\|started`, `error:busy`, `error:bad-path`: copies a folder or unpacks a zip from a pasted drive path, then checks |
| `addons.status()` | `idle`, `running`, `done\|<json>`, `error:<reason>`; the JSON is cut to the caller's buffer, rows left out are counted in `more` |

`addons.open`, `addons.check` and `addons.add` are refused (`error:preview`) during an Eden preview. The folder,
fields, caps and refusal codes are the contract with the app, written once in
[`docs/dev/mod-compat.md`](../docs/dev/mod-compat.md#addons-folder).

Out-of-engine proof: `python extension/addons_selftest.py [dll]`. It points `LOCALAPPDATA` at a temp folder before
loading the DLL and builds its fixtures: PBOs with and without `CfgEEMCompat`, `eem.pbo`, scripts, `addon.json` and
`meta.cpp`, a bad folder name, stored and deflated zips (Python's zlib against the DLL's inflate, byte for byte), a zip
escaping with `../`, an encrypted one, a broken one, add from a path (folder, zip, twice, missing, not an addon,
relative), a small buffer, the preview latch. Not proven: Explorer opening, the `-mod=` line of a real Arma.

## Reference implementation (`extension/eem_extension.cpp`)

C++17, zero dependencies (WinSock2 + hand-rolled SHA-1/Base64/RFC6455 client),
built with MSVC x64 (`EEM_x64.dll`, deployed next to `arma3_x64.exe`):

```cmd
cl /nologo /LD /EHsc /O2 /std:c++17 extension\eem_extension.cpp ws2_32.lib /FeEEM_x64.dll
```

- Background worker thread, reconnect with backoff (1/3/…/15 s), replays the
  last SQF join/list frame on every reconnect; outbound queue survives
  reconnects.
- Inbound frames queued (bounded: 2000 frames / 32 MiB, a drop is logged as
  `DROP`); `poll` packs whole frames into the output buffer, or chunks a frame
  that cannot fit (see above).
- Traffic log `%TEMP%\\EEM_traffic.log`: `HH:MM:SS.mmm KIND message`, one rotation to `.1` at
  10 MB. Levels (`log.level`): error, warn (`DROP`, server refusals with their code), info (default:
  connections, hosting, reports), debug (`SEND`/`RECV` per frame: kind and bytes only), trace (whole
  frames, masked, capped at 2000 chars). The connect line never holds the player's name.
- `stats [reset]`: one JSON object: frames and bytes each way, queue depths, drops by cause, connects,
  failures, disconnects, refusals, outbox wait, SHA-256 count and time, log lines written and skipped,
  and per-command call time on the game thread (`calls.<fn>.n/avgUs/maxUs`). `reset=1` zeroes the maxima
  and the call table after reading. Shape: docs/dev/diagnostics.md.
- Extra `RVExtension` single-string form (`func|arg1|…`) for out-of-engine
  testing (PowerShell P/Invoke harness); engine path uses `RVExtensionArgs`.

## Status

v1.6.0 (EEM 0.7.0): problem report v2 (`report.plan`, `report.put`, `report.reset`, the optional 6th
argument of `report.bundle`: `dumps=1;mission=1;perf=1;missionDir=<path>`), the v2 scrub rules shared
with `eem-common/src/report.rs` (fixtures `tests/fixtures/report_scrub_v2.json`), `stats`, `log.level`,
timestamps and levels in the traffic log. `python extension/ext_selftest.py` passes headless, including a
bundle built from `tests/fixtures/report_tree.json` and checked by `tools/report_read.cjs --redact`.
Later in 0.7.0: known secrets (token files, the resume token, the hosted session's join code from
`hosting.json`, and what SQF hands over as `report.put "secrets"`, one per line) are masked with their hex and
base64 encodings, a known hex secret split by single separators is masked whole, and `pass`/`pwd` join the
secret keys (not after a letter or digit, and an all-digit value is a count: `DONE pass=334`). `report.redact`
takes the secrets as a third argument. Same rules in `eem-common/src/report.rs`; vectors
`tests/fixtures/report_secrets.json`.

v1.5.0 (EEM 0.4.8): mission-file sync (section above): `mfile.*` functions, the mfile thread, the
`"mfile"` cap spliced into joins, SHA-256 through `bcrypt.lib`, `shell32`/`ole32` for the Documents
folder. `python extension/ext_selftest.py` and `python extension/mfile_selftest.py` pass headless.
Not run inside Arma: how `getMissionPath` and `missionName` behave in Eden, and the `OnMissionSave`
event, are unmeasured.

v1.2.0 (2026-09-29): adds `resume` (resume token spliced into the replayed join) and drops
`ui.open` frames older than 5 s from the outbox. Rebuilt with MSVC 14.44 x64; the out-of-engine
self-test covers the token splice; the 5 s drop is compile-checked only.

v1.1.0 (2026-09-29): `poll` no longer truncates (chunked delivery), listen-mode
no longer joins with an empty sessionId, reconnect replays the SQF join frame.
Rebuilt with MSVC 14.44 x64 and exercised out-of-engine against a scripted
WebSocket server (`poll` output always well-formed and under the buffer, an
84 KB frame with quotes/backslashes/newlines/multibyte characters reassembled
byte-identical, no join in listen mode, join replayed on reconnect). NOT yet
exercised inside Arma: the in-engine `outputSize` is assumed to be the usual
10240 bytes.

ENGINE-VERIFIED 2026-09-27: DLL loads in-process (`RVExtensionVersion`
`1.0.0`), full-duplex WebSocket against the real server proven outside the
engine (connect → `session.state`, `op.submit` → `op.ack` + `op.broadcast`
round-trip, clean disconnect). In-engine `callExtension` framing verification
is the next Eden run (the `CallExtension 'EEM' could not be found` RPT lines
must disappear, replaced by `[EEM] transport connect ... connected=true`).

## Arma string marshaling (ENGINE-VERIFIED — read this first)

Array-args `callExtension` wraps every string argument SQF-literal-style:
`"..."` around the value with inner double-quotes DOUBLED
(`{"v":1}` arrives as `"{""v"":1}"`). The extension MUST unwrap (strip the
outer pair, `""` → `"`, `\"` → `"`) before queuing `send` payloads —
otherwise the server rejects every Eden submission (`bad-json`) and no local
edit ever lands. Identity fields (sessionId/clientId/name/url) need the same
trim, or quoted ids echo back and break own-op matching (echo loop). The
return path (poll output → SQF string) arrives verbatim and needs no inverse.

## Pitfalls found during bring-up (read before touching this code)

1. **Flag semantics**: the worker predicate is RUN (`g_run == true` means keep
   going). An early revision named the `recvAll` parameter `stopFlag` while
   passing `g_run` — every receive failed instantly (silent connect →
   instant-disconnect loop). Name flag parameters `runFlag`.
2. Test harnesses lie: an echo server that re-responds on every data chunk
   looks exactly like a receive-path bug (garbage frame → close opcode).
   Always check the traffic log + server side first.
3. Node helper processes started from short-lived shells die silently; use
   WMI-detached processes (`Win32_Process.Create`) for test servers.
