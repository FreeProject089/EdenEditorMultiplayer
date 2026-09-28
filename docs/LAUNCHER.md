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
| **Install panel** | `GET /api/install/status`, `POST /api/install` | see below |
| launch Arma | `POST /api/launch` | spawns the configured exe detached; honest 400 when the path is missing |
| close session | `POST /api/close` | proxies the EEM server's **token-gated** admin route |
| log | every action, timestamped, colour-coded | |

### Install panel (hosts)

`launcher/src/install.ts` — pure logic, no sockets, fully unit-tested in
`tests/install.test.ts` against a real temp directory (not mocked).

| Action | Effect |
|---|---|
| **Detect** | Probes the standard Steam paths plus the registry (`HKCU\Software\Valve\Steam\SteamPath`), reports the Arma exe, whether `@EEM` is installed, whether the installed PBO is **older than the source** (→ "needs update"), whether `build/@EEM/addons/eem.pbo` has been packed yet, and the server data dir. Auto-refreshes every 15 s. |
| **Install / update mod** | Copies the packed PBO to `<Arma 3>/@EEM/addons/eem.pbo` **and** `mod.cpp` to `<Arma 3>/@EEM/mod.cpp` (a GAME DIR mod needs both). Reports each step individually, including failures. |
| **Init server data** | Creates the data dir (default `%USERPROFILE%\EEM\data`, override with `EEM_DATA`) with a README. Idempotent: it never clobbers an existing `session-*.jsonl` op log. |
| **Uninstall mod** | Removes only the `@EEM` folder. Never touches server data or mission history. |

The mod folder and the server data are deliberately separate: removing the mod
must not discard recorded operations and snapshots.

**Packing is not automated.** Building the PBO needs `tools/pack_pbo.py`
(Python), so the launcher installs the PBO it was given and says so plainly when
`build/@EEM/addons/eem.pbo` is missing rather than shipping a stale copy.

### Who needs the installer

A player who subscribes on the Steam Workshop needs **nothing** but the mod and
a server URL. Only **hosts** run this launcher. See `docs/WORKSHOP.md`.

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
| `launcher/src/index.ts` | HTTP server: `/api/*` proxy + install endpoints + static UI |
| `launcher/src/install.ts` | installer logic: detect, install, update-detect, uninstall, data dir |
| `launcher/src/ui/index.html` | layout |
| `launcher/src/ui/launcher.css` | Arma-styled dark theme (gunmetal / olive / amber) |
| `launcher/src/ui/launcher.js` | UI logic (vanilla JS, no build step) |
| `tests/launcher.test.ts` | end-to-end test against a real EEM server |
| `tests/install.test.ts` | installer tests against a real temp "game root" |

## Verified

`tests/launcher.test.ts` (part of `node tests/run.ts`): UI and both assets
served; static route cannot escape `launcher/src/ui` (`..`, URL-encoded `..`);
`/api/config` reports a missing Arma path honestly; health proxy reaches the
server; create returns a well-formed 6-char code and the session really exists
with the settings applied; a token-less launcher is refused (409) and the
session survives; a wrong token is refused by the server (403); a privileged
launcher reads codes and really closes the session; launching a missing Arma
is an honest 400.

`tests/install.test.ts`: detect (explicit path + probed candidates), install
(PBO + mod.cpp really on disk, byte-identical), outdated detection via mtime,
re-install clears the flag and is idempotent, uninstall removes the folder and
is idempotent, custom mod names coexist, a missing game root and a missing
source PBO are both *reported* rather than thrown, the data dir is idempotent
and never clobbers an existing op log, and `addon versionStr` equals the
server's `EEM_VERSION`.

Verified by hand against the real install: Arma 3 at
`C:\Program Files (x86)\Steam\steamapps\common\Arma 3` was detected, Steam was
resolved from the registry, and Install wrote
`@EEM\addons\eem.pbo` (135259 bytes) + `@EEM\mod.cpp`, with the data dir created
at `%USERPROFILE%\EEM\data`.

**UNVERIFIED — requires a desktop browser + Arma 3 run:** the visual layout,
the browser clipboard permission prompt, and the actual `POST /api/launch`
spawning a visible Arma 3 window. The API contract behind every button is
tested; the pixels are not.

## Where the logs are

Four places, and the launcher now says where all four are instead of leaving you
to know the layout. The **Journaux** panel lists each one with its full path, its
size, when it was last written, a button to see the last 40 lines, and a download
for pasting into a bug report.

| What | Where | What is in it |
|---|---|---|
| Arma report | `%LOCALAPPDATA%\Arma 3\arma3_x64_<date>.rpt` | **This is the one for addon problems.** Every `diag_log` from the mod, every SQF compile error, and the autotest summary `DONE pass=… fail=… skip=…`. A new report per run; Arma keeps the last ten. |
| Launcher log | `<data>\eem-launcher.log` | Every action, every failed request, every crash. JSON, one record per line. |
| Server log | `<data>\eem-server.log` | Sessions, synchronisation, HTTP access, permission decisions. Same format. |
| Crash dumps | `<data>\crash\crash-<timestamp>.json` | One file per crash: the error, its stack, the process, uptime, and whatever context was attached. |

`<data>` is the data directory, shown at the top of the **Installation** panel
and in the launcher's first lines of output. It defaults to
`%USERPROFILE%\EEM\data`, or whatever `EEM_DATA` points at.

Two buttons in the panel open the two folders. The launcher cannot open a folder
from a web page by itself, so the server does it — with `explorer.exe` and the
path as its own argument, never through a shell.

### Reading them

- **The launcher log is JSON, one record per line.** `level`, `event`, then the
  fields. `event` is a stable name, so `grep launcher.listening` works.
- **The server log is the same shape.** `EEM_LOG_JSON=1` makes stdout JSON too.
- **The RPT is Arma's own format and is not ours.** The useful lines are tagged
  `[EEM]` for the mod and `[EEM-AT]` for the autotest.
- **Nothing sensitive is written.** The admin token, session passwords and join
  codes never reach a log, and a redactor strips anything that looks like one by
  key name. A log file gets pasted into a forum, so it is treated as public.

### Tuning

- `EEM_LOG_LEVEL=debug` — more detail, including every 4xx.
- `EEM_LOG_JSON=1` — JSON on stdout as well as in the file.
- Logs rotate at 4 MiB (launcher) or 8 MiB (server), keeping 2 and 3 files.

### When something did nothing

That is the case these exist for. A control that looks clickable and is not
wired produces no error, no log line and no visible change; the only evidence is
the RPT. So: open the panel, hit **Voir la fin** on the RPT, and look for
`[EEM]`. Silence there means the code never ran, which is a different bug from a
line that appears and reports a failure.