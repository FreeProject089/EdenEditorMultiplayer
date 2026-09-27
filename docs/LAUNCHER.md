# Launcher — EEM

A standalone desktop-style launcher for EEM: browse open sessions, host a new
one, read join codes, copy the Eden mission attributes, and launch Arma 3 with
the mod loaded. Zero dependencies, same stack as the server (strict TypeScript
run through Node >= 22.18 native type-stripping).

```powershell
# terminal 1 — the session server
node server/src/index.ts --port 8090

# terminal 2 — the launcher
node launcher/src/index.ts --port 8181 --server http://127.0.0.1:8090
# then open http://127.0.0.1:8181
```

## What it actually does

Nothing on screen is faked. Every value comes from a live response, and a
failure is displayed rather than swallowed:

| UI | Backing call | Notes |
|---|---|---|
| server / arma status pills | `GET /api/config`, `GET /api/health` | `health` proxies the EEM server; a missing Arma path is reported, not hidden |
| session list | `GET /api/sessions` | live browser, polled every 4 s; player counts, capacity, password flag, head revision |
| create session | `POST /api/session` | proxies the EEM server, returns the real join code |
| join code box | create response, or `GET /admin/api/overview` when a token is set | see *Join codes* below |
| settings form | sent with create; permission checkboxes map to the EEM server's `Permissions` | `restore` defaults off, matching the server |
| Eden params | computed from the server URL + selected session | `EEM_url` / `EEM_session` for the mission attributes |
| launch Arma | `POST /api/launch` | spawns the configured exe detached; honest 400 when the path is missing |
| close session | `POST /api/close` | proxies the EEM server's **token-gated** admin route |
| log | every action, timestamped, colour-coded | |

### Join codes

`GET /v1/sessions` is deliberately code-free — a public list must not hand out
join codes. So the launcher shows a code when either:

- it created the session itself (the create response carries the code), or
- it was started with an admin token, in which case it also reads the
  token-gated `/admin/api/overview` and can display codes for **any** session.

Without a token the code box says `code hidden` and Copy stays disabled. It
never invents a placeholder code.

### Closing a session

There is deliberately **no unauthenticated HTTP close route** on the EEM
server: `DELETE /v1/session/:id` would let anyone kill any session. Closing
therefore goes through `/admin/api/close`, which is gated by the server's admin
token (`--admin-token` / `EEM_ADMIN_TOKEN`). A launcher without a token gets a
`409 no-admin-token` and the UI explains how to enable it. This is asserted in
`tests/launcher.test.ts` as a security property, including that the session
survives a refused close.

### Launching Arma

`POST /api/launch` spawns **only** the configured executable — the request body
can choose arguments, never the binary. The child is spawned with an argv array
(no shell), so nothing in the arguments can be interpreted as a command.
Arguments are length- and count-capped.

The `-EEM_url` / `-EEM_session` start-up parameters are a convenience for a
fresh profile. The addon's `init3DEN.sqf` reads its configuration from the
**mission attributes** (`EEM_url`, `EEM_session`), so a human still sets those
once per mission in Eden — the launcher's "Copy Eden params" button exists for
exactly that.

## Configuration

| Flag | Env | Default |
|---|---|---|
| `--port` | `EEM_LAUNCHER_PORT` | `8181` |
| `--server` | `EEM_SERVER` | `http://127.0.0.1:8090` |
| `--arma` | `EEM_ARMA` | Steam Arma 3 path |
| `--mod` | `EEM_MOD` | `@EEM` |
| `--admin-token` | `EEM_ADMIN_TOKEN` | empty (unprivileged) |

The launcher binds to whatever host you expose it on; keep it on `127.0.0.1`
unless the EEM server is reachable and you intend the launcher to be reachable
too — the launcher itself holds no collaboration state, but a reachable
privileged launcher can close sessions.

## Files

| File | Role |
|---|---|
| `launcher/src/index.ts` | HTTP server: `/api/*` proxy endpoints + static UI |
| `launcher/src/ui/index.html` | layout |
| `launcher/src/ui/launcher.css` | Arma-styled dark theme (gunmetal / olive / amber) |
| `launcher/src/ui/launcher.js` | UI logic (vanilla JS, no build step) |
| `tests/launcher.test.ts` | end-to-end test against a real EEM server |

## Verified

`tests/launcher.test.ts` (part of `node tests/run.ts`): UI and both assets
served; static route cannot escape `launcher/src/ui` (`..`, URL-encoded `..`);
`/api/config` reports a missing Arma path honestly; health proxy reaches the
server; create returns a well-formed 6-char code and the session really exists
with the settings applied; a token-less launcher is refused (409) and the
session survives; a wrong token is refused by the server (403); a privileged
launcher reads codes and really closes the session; launching a missing Arma
is an honest 400.

**UNVERIFIED — requires a desktop browser + Arma 3 run:** the visual layout,
the browser clipboard permission prompt, and the actual `POST /api/launch`
spawning a visible Arma 3 window. The API contract behind every button is
tested; the pixels are not.
