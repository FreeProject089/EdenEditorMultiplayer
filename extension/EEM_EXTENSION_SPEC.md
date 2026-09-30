# EEM Transport Extension Spec (`callExtension "EEM"`)

SQF has no socket API, so networking lives in a minimal native extension.
The extension is **transport-only**: framed JSON in, framed JSON out. It never
reads game memory, never hooks the engine, never touches `mission.sqm`.

## Functions (array-args form: `"EEM" callExtension ["fn", args]`)

| fn | args | returns `[result, rc, err]` |
|---|---|---|
| `connect` | `[url, sessionId, clientId, name]` | `["ok", 0, 0]`; opens WS (falls back to HTTP poll if `url` starts with `http`) |
| `poll` | `[timeoutMs]` | JSON array string of pending inbound frames (`"[]"` when empty). ALWAYS a well-formed array that fits `outputSize - 2` bytes: whole frames are packed while they fit and the rest stay queued for the next `poll`. A frame that can never fit is delivered as `ext.chunk` parts (below); it is popped only after its LAST part was handed out. Nothing is truncated and nothing is dropped silently. |
| `send` | `[jsonFrame]` | `["ok", 0, 0]`; queues a frame for the socket (non-blocking) |
| `resume` | `[token]` | `["ok", 0, 0]`; stores the per-client resume secret (hex, <= 128 chars; an empty string clears it; anything else is refused with rc 1). Spliced into the REPLAYED `session.join` on a reconnect when that frame has no `resumeToken` of its own. Cleared by `connect`. |
| `disconnect` | `[]` | `["ok", 0, 0]` |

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
