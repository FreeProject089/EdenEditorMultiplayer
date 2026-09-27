# EEM Transport Extension Spec (`callExtension "EEM"`)

SQF has no socket API, so networking lives in a minimal native extension.
The extension is **transport-only**: framed JSON in, framed JSON out. It never
reads game memory, never hooks the engine, never touches `mission.sqm`.

## Functions (array-args form: `"EEM" callExtension ["fn", args]`)

| fn | args | returns `[result, rc, err]` |
|---|---|---|
| `connect` | `[url, sessionId, clientId, name]` | `["ok", 0, 0]`; opens WS (falls back to HTTP poll if `url` starts with `http`) |
| `poll` | `[timeoutMs]` | JSON array string of pending inbound frames (`"[]"` when empty). 10 KB chunking: if the inbox exceeds the return buffer, remaining frames stay queued for the next `poll`. |
| `send` | `[jsonFrame]` | `["ok", 0, 0]`; queues a frame for the socket (non-blocking) |
| `disconnect` | `[]` | `["ok", 0, 0]` |

All frames are the v1 JSON envelope from `docs/PROTOCOL.md`.

## Reference implementation (`extension/eem_extension.cpp`)

C++17, zero dependencies (WinSock2 + hand-rolled SHA-1/Base64/RFC6455 client),
built with MSVC x64 (`EEM_x64.dll`, deployed next to `arma3_x64.exe`):

```cmd
cl /nologo /LD /EHsc /O2 /std:c++17 extension\eem_extension.cpp ws2_32.lib /FeEEM_x64.dll
```

- Background worker thread, reconnect with backoff (1/3/…/15 s), sends
  `session.join` on every (re)connect; outbound queue survives reconnects.
- Inbound frames queued; `poll` drains up to ~9 KB as a JSON array string.
- Traffic log `%TEMP%\\EEM_traffic.log` (`SEND`/`RECV`/`INFO`, payloads capped
  at 2000 chars) — the primary offline-debugging tool.
- Extra `RVExtension` single-string form (`func|arg1|…`) for out-of-engine
  testing (PowerShell P/Invoke harness); engine path uses `RVExtensionArgs`.

## Status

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
