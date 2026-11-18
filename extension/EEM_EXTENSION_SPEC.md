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
limits are listed below and in `docs/SECURITY_TRACKING.md`.

## Functions (array-args form: `"EEM" callExtension ["fn", args]`)

| fn | args | returns `[result, rc, err]` |
|---|---|---|
| `connect` | `[url, sessionId, clientId, name]` | `["ok", 0, 0]`; opens WS (falls back to HTTP poll if `url` starts with `http`) |
| `poll` | `[timeoutMs]` | JSON array string of pending inbound frames (`"[]"` when empty). ALWAYS a well-formed array that fits `outputSize - 2` bytes: whole frames are packed while they fit and the rest stay queued for the next `poll`. A frame that can never fit is delivered as `ext.chunk` parts (below); it is popped only after its LAST part was handed out. Nothing is truncated and nothing is dropped silently. |
| `send` | `[jsonFrame]` | `["ok", 0, 0]`; queues a frame for the socket (non-blocking) |
| `resume` | `[token]` | `["ok", 0, 0]`; stores the per-client resume secret (hex, <= 128 chars; an empty string clears it; anything else is refused with rc 1). Spliced into the REPLAYED `session.join` on a reconnect when that frame has no `resumeToken` of its own. Cleared by `connect`. |
| `disconnect` | `[]` | `["ok", 0, 0]`; also resets the mission-file session state |
| `mfile.bind` | `[missionName, worldName, profileName, getMissionPath "", isHost 0/1]` | `["requested", 0, 0]`; the mfile thread looks for the folder (below) |
| `mfile.unbind` | `[reason]` | `["requested", 0, 0]`; nothing more is read from or written to the folder |
| `mfile.enable` | `["0" or "1"]` | `["on"/"off", 0, 0]`; the per-user switch (off: no scan, no upload, no write) |
| `mfile.status` | `[]` | `state\|synced\|pending\|conflicts\|mission\|firstConflict\|conflictIsCode\|allowCode\|bindDetail\|total` (never an empty field: `-`) |
| `mfile.resolve` | `["ours"/"theirs"/"both", path?]` | `["requested", 0, 0]`; sends `mfile.resolve` for the path, or the first conflicted file |
| `mfile.check` | `[path]` | test hook: `ok\|<ext>\|<code 0/1>\|<mergeable 0/1>` or the error code, same rules and codes as the server |
| `mfile.sha256` | `[text]` | test hook: SHA-256 (Windows CNG) of the argument |

All frames are the v1 JSON envelope from `docs/PROTOCOL.md`.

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

Wire format: `docs/PROTOCOL.md`, section "Mission files". What the extension does:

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
- Traffic log `%TEMP%\\EEM_traffic.log` (`SEND`/`RECV`/`INFO`, payloads capped
  at 2000 chars) — the primary offline-debugging tool.
- Extra `RVExtension` single-string form (`func|arg1|…`) for out-of-engine
  testing (PowerShell P/Invoke harness); engine path uses `RVExtensionArgs`.

## Status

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
