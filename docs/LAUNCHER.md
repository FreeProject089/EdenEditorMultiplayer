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
| ticker server chip, Play server card | `GET /api/net`, `GET /api/servers`, `GET /api/version` | the active server is always named (scope badge, name, address, state); a missing Arma path is reported, not hidden |
| server selector | `POST /api/servers`, `POST /api/settings`, `POST /api/net/probe` | one selector, on Play; see *Choosing the server* |
| launch progress card | `GET /api/launch/state`, `POST /api/launch/retry`, `POST /api/launch/dismiss`, `POST /api/session/close-empty` | see *The one flow* |
| session list | `GET /api/sessions` | live browser, polled every 8 s; player counts, capacity, password flag, head revision |
| create session | `POST /api/session` | proxies the EEM server, returns the real join code |
| join code box | create response, or `GET /admin/api/overview` when a token is set | see *Join codes* below |
| settings form | sent with create; permission checkboxes map to the EEM server's `Permissions` | `restore` defaults off, matching the server |
| Eden params | computed from the server URL + selected session | `EEM_url` / `EEM_session` for the mission attributes |
| **Install panel** | `GET /api/install/status`, `POST /api/install` | see below |
| Play / Join / Host | `POST /api/play`, `POST /api/session` | real pipeline, step by step; see *Launching Arma* |
| launch Arma | `POST /api/launch` | flag allowlist, discovered mods only; honest 400 when the path is missing |
| close session | `POST /api/close` | proxies the EEM server's **token-gated** admin route |
| log | every action, timestamped, colour-coded | |

### The one flow: server, then Join / Host / Solo, then one button

The Play page is one flow and nothing else on it is a signpost:

1. **Server.** A card names the server in use (scope badge `LOCAL` / `MY PC` / `REMOTE`,
   name, address, online or not). *Change server* opens the one selector (below). The
   same name and state sit in the ticker on every page, and clicking the ticker opens the
   selector.
2. **Join, Host or Solo.** Three cards side by side. Touching a card makes it the active
   one (its radio fills); there is no separate mode switch. Join: a code, a password when
   asked, and the last sessions joined from this launcher, one click to rejoin. Host: title,
   public or private, terrain (always a concrete terrain, defaulting to Altis; a host with
   none is stopped with a message), and *More options* (players, password, require my
   mods, start Arma afterwards). Solo: Eden with your mods and no session.
3. **One big button**, which says what it will do now:

   | State | Label | A click |
   |---|---|---|
   | Arma 3 not found | Find Arma 3 | opens Settings > Game on the folder form |
   | EEM missing or out of date (the mod and its extension are ONE question) | Install, then play / host / join | installs through `POST /api/install`, then does the mode's verb; *Play anyway* skips the install |
   | Host or Join and the server does not answer | Pick a server | opens the selector, spawns nothing |
   | otherwise | Play / Host / Join | `POST /api/play` (solo: `{}`; join: code or `sessionId`; host: `POST /api/session` first, then the join) |

The checks card shows **problems only**: one *Ready to play* line when all is green; when
not, only the failing rows (Arma, EEM, the server for Host / Join, mods needing the Arma
preset), each with its fix button, and the stamp reads *Ready* or *To fix*. There is no
BattlEye row (Play starts the game directly) and no "0 mods" row.

**First run.** Until a server has been chosen, a card asks *Where is the server?*: a friend
gave me an address (opens the selector on the address field), host from this PC (starts the
LAN server and uses it), or test alone (This PC). The default local server not running is
not an error: no red toast, the Sessions list says so and offers the selector. The first
time the launcher opens with no name saved, it picks one (the PC user name when the launcher
knows it) and a palette colour and saves them (`POST /api/identity`); the Profile tab changes
them.

**Launch progress.** After a launch the card renders `GET /api/launch/state`
(polled every 3 s while it is not finished): *Launch sent*, *Arma read the request*,
*Eden is open*, *You are in the session* (solo has no last step, a launch with Eden
automation off says Arma opens on the main menu). While it runs: "Keep this window open.
Click the Arma window and leave it alone until Eden is open (1 to 2 minutes)". A failure
shows the reason in words (`timeout`, `arma-exited`, `world-ask`, `world-giveup`,
`world-missing`, `world-switch-failed`, `server-unreachable`, `refused`, `no-answer`; an
unknown reason is shown as it came) with **Retry** (`POST /api/launch/retry`) and, when the
launcher created the session and nobody came, **Close this empty session**
(`POST /api/session/close-empty`). *Close* forgets the launch (`POST /api/launch/dismiss`).
If Arma is already running, nothing is started a second time: the card offers *Join from the
open Eden* (the same request with `fromOpenEden: true`). An older launcher without the route
gets "Launch sent" and no step list.

**Errors in words.** A failed call is shown as one sentence ("The server does not answer.",
"No answer in time.", "The server certificate was rejected."); the raw code is behind a
*Details* toggle on the toast. At most two toasts at a time, each with a close button, and a
new action clears the old ones. The vocabulary is *session* everywhere.

**Docs** shows the user guides only (`GUIDE`, `TESTERS`, `TROUBLESHOOTING`, `LAUNCHER`); the
protocol, the architecture and the engine audit stay in the repository. The guides are
written in French or in both languages (`TESTERS`); there is no per-language copy.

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

### Launching Arma: Play, Join, Host

`POST /api/play` is the real pipeline, and it reports **every step** (the UI
shows them as a green/red list under the Installation panel):

1. **arma** - the Arma folder is resolved by the launcher (see *Settings*).
2. **session** - if a session or code was named, the EEM server is asked first
   (`/v1/join`), so a wrong code or password is reported before a two minute
   game start.
3. **place** - with an admin token, an Eden that is already running and
   listening is placed in the session, and nothing is launched.
4. **install** - `@EEM` must be installed, **complete** (`addons/eem.pbo` AND
   `EEM_x64.dll` at the root of the mod folder) and current; it is
   (re)installed from `build/@EEM/` when anything is missing or older. A build
   without `EEM_x64.dll` is refused. A stale `EEM_x64.dll` in the Arma root is
   reported, never deleted, never written.
5. **mods** - `-mod=` is built from the enabled set (`@EEM` first). Paths come
   from the disk scan only (see "Where mods come from").
6. **launch** - Arma is started **directly** (`arma3_x64.exe`), never through
   `steam.exe -applaunch`, `arma3battleye.exe` or the BI launcher, and never
   with `-beservice`. Reason: BattlEye refuses unsigned extensions, so under
   BattlEye every `callExtension` fails and the addon shows `server OFFLINE`
   while the server runs (docs/TROUBLESHOOTING.md). Steam's launch path cannot
   switch BattlEye off. A direct start is still a Steam-session game when the
   Steam client runs (`steam_appid.txt` is next to the exe). The old reason for
   the Steam route was the ~1 fps clamp of `CT_WEBBROWSER` animation; the panel
   has no animation (docs/3DEN_API_AUDIT.md), so it is cosmetic.
   `-noSplash -skipIntro -world=empty -editor` go straight to Eden.

### Straight into Eden: the launch intent

Where the order lives: one file per Arma profile, `%LOCALAPPDATA%\EEM\intents\<profile>.json`, where `<profile>` is the `-name` the launcher passes to Arma (`default.json` for a normal launch without `-name`). The addon hands `profileName` to the extension (`intent` call), which reads its own file, then `default.json`, then the legacy `@EEM\eem_launch.json`, and deletes whatever it opened. Two instances on one PC therefore never race for one file.

Host, Join and Play start `arma3_x64.exe` directly (never BattlEye, never the BI
launcher) with `-noSplash -skipIntro -editor -world=<terrain of the session>
-mod=@EEM;...`. The terrain comes from the request (`world`), else from the
session as the server lists it, else `empty`. A terrain that lives in a mod
adds that mod to `-mod=`; a required mod that is installed but off is added; one
that is not installed is reported as a WARNING step, not a refusal.

For a session the launcher also writes `<Arma>/@EEM/eem_launch.json`, atomically
(temp file, rename), mode 0600 where the OS has modes, only for that launch:

```json
{ "v": 1, "serverUrl": "http://host:8090", "sessionId": "...", "code": "...",
  "password": "...", "name": "...", "color": "#rrggbb", "autoEden": true,
  "world": "Stratis", "instance": "main", "createdAt": 1790000000000 }
```

`password` is present only when one was typed. The addon reads the file at start
and DELETES it; if Arma cannot be spawned the launcher removes it itself. A
leftover file is a launch order that was never read.

- Setting **Open Eden automatically when joining / hosting** (Settings > Network,
  default on). Off: no `-editor`/`-world=`, the game opens on its menu, and the
  intent still says `autoEden:false` so the addon joins once Eden is opened.
- Arma already running: `POST /api/play` answers 409 `arma-running`; the UI asks
  and re-posts with `confirmRunning:true`. Nothing is launched behind your back.
- Host = the session is created on the chosen server first (`POST /api/session`),
  then Play is called with its id. Join = the server is asked first (wrong code or
  password is reported before the two-minute game start).

### Choosing the server (Play, *Change server*)

One selector, with a radio row per server, each showing what a probe found (latency, or a
short reason) and which one is in use:

| Row | Server | Intent `serverUrl` |
|---|---|---|
| This PC | the one given by `--server` (default `http://127.0.0.1:8090`) | that URL |
| Hosted on my PC | the launcher starts `node server/src/index.ts --lan --port N` as a managed child (admin token in the environment, not argv); stopped when you pick another server or the launcher exits | `http://127.0.0.1:N` for you; the **addresses to share** are listed in Settings > Network (`http://<ip>:N`) and a note: Windows shows its own "Allow access" dialog the first time (EEM adds no firewall rule and never elevates); the program it names is `node.exe` in the app (`runtime\node.exe`), `EEM.exe` for a single executable |
| each saved server | a dedicated server you added | that URL (http or https) |

*Add a server* takes one field: `host:8090`, `http(s)://` or `ws(s)://`. The line under it
says what it will connect to ("Will connect to http://host:8090"), and the game's own limits
are checked before saving (a `+`, a non-ASCII host name or an odd character is refused with
the reason, because the game refuses it and silently falls back to 127.0.0.1). The server is
probed first (`POST /api/net/probe`); one that does not answer asks once more before it is
saved, and selecting a saved server whose last probe failed asks once more before switching.
Adding a server also selects it. Friends join a host by adding the address you give them.

Routes: `GET /api/net`, `POST /api/net/lan {action:start|stop}`, `POST /api/net/probe {url}`,
`POST /api/settings {netMode, remoteUrl, lanPort, autoEden}`.

### Windows Firewall and the internet tunnel

**Firewall.** EEM adds no rule and never elevates (no `netsh`, no PowerShell). In LAN mode the managed server
(`process.execPath --lan`, bound to `0.0.0.0`) makes Windows show its "Allow access" dialog the first time; the
launcher keeps the child alive while it waits (`lan-firewall`) and the UI says "Windows is asking: click Allow access". A
read-only look at the rule store (`reg.exe query ...\SharedAccess\Parameters\FirewallPolicy\FirewallRules`, hidden, see
`launcher/src/winfw.ts`) explains a dialog that never came: a **Cancel** earlier wrote a *block* rule, which suppresses it.
`GET /api/firewall/status` returns `{exe, port, state: allowed|blocked|absent|unknown}`; `POST /api/firewall/open` starts
`control.exe /name Microsoft.WindowsFirewall /page pageConfigureApps` (fixed argv, body ignored). The start-up step
`firewall` is informational and never blocks the window.

**Tunnel.** Start is refused (`server-no-admin-token`) when the local server reports no admin token; the server the launcher starts always has one, so this only concerns a standalone `--config` server. `launcher/src/tunnel.ts` downloads (explicit click only), verifies and runs cloudflared as a quick tunnel.
One pin, `installer/bi/setup/cloudflared.json` (version, official GitHub URL, SHA-256), is read by this module and by
`setup/get-cloudflared.ps1`; upgrade by changing the three fields together. The file lands in
`%LOCALAPPDATA%\EEM\tools\cloudflared.exe` (the copy the installer puts in `<install>\tools` is found too); the SHA-256 is
checked after the download and again before every spawn, and a copy that does not match is never run. Downloads use
Node's `https`, follow redirects only to `github.com`, `objects.githubusercontent.com` and
`release-assets.githubusercontent.com`, write a temporary file and rename it. Start runs
`cloudflared tunnel --no-autoupdate --url http://127.0.0.1:<port>` (`shell:false`, `windowsHide:true`); the port is the
launcher's own server port (settings), never a request's. The `https://<words>.trycloudflare.com` line on stderr gives the
`wss://` address; the tunnel is killed when the launcher quits (also on the `--parent-pid` path). Routes, all behind the
Origin lock and the CSRF token, none reading a URL, path or argument from the request: `GET /api/tunnel/status`,
`POST /api/tunnel/download` (background job, progress in the status), `POST /api/tunnel/start`, `POST /api/tunnel/stop`.
The status carries a `no-password` warning when the server does not require session passwords. Settings > Network keeps what is
about serving from this PC (port, start / stop, the addresses to share, the firewall note and a button that opens Windows' own firewall settings, the internet tunnel) and
the *open Eden automatically* preference. Every UI request has a time limit and ends in a
visible error.

### Saved servers

A list of dedicated servers kept in `launcher-settings.json` (`servers`: id, name, url; `activeServer`).
The URL may be `ws://`, `wss://`, `http://` or `https://` (no credentials, at most 50 entries); the
launcher talks http(s), so `ws` becomes `http` and `wss` becomes `https` internally.

| Route | Body | Effect |
|---|---|---|
| `GET /api/servers` | | `{ servers, active }` |
| `POST /api/servers` | `{ action: "add", name, url }` | saves it (400 bad url/name, 409 duplicate) |
| | `{ action: "remove", id }` | removes it; clears `active` if it was the active one |
| | `{ action: "select", id }` | makes it THE server for Play / Host / Join (remote mode); `id: ""` returns to local |
| `POST /api/servers/probe` | `{}` or `{ id }` | calls `/v1/info` (fallback `/health`) of the stored servers: `ok`, `ms`, `serverVersion`, `sessions`, `uptimeSec`, `auth` |

The selector probes a saved server only by id: a URL in the body of `/api/servers/probe` is
ignored, so that route cannot be used to scan other hosts (`/api/net/probe` takes the URL the
person is about to add). Setup guide for the server side: `docs/DEDICATED.md`.

### Two games on one PC (testing)

Settings > Advanced > *Launch a second instance* (shown only when an admin token is set): starts another Arma
with `-name=<profile>` (default `EEM2`) so the two games do not share a profile.
It is refused (`intent-pending`) while the first game has not yet read and deleted
its `eem_launch.json`: start it after the first one reached Eden.

### Where mods come from

The Mods page lists every source Arma uses, deduplicated (a Workshop mod reached
through `!Workshop`, the Steam library and the BI launcher is one entry), with
source, name and size:

| Source | Read from | On `-mod=` as |
|---|---|---|
| game folder | `@Folders` in the Arma directory | `@Folder` |
| `!Workshop` | the links the BI launcher makes in `<Arma>/!Workshop/@Name` | `!Workshop\@Name` |
| Steam libraries | `steamapps/workshop/content/107410/<id>` of **every** library in `libraryfolders.vdf` (`meta.cpp` / `mod.cpp` give the name) | absolute path |
| BI launcher | `%LOCALAPPDATA%/Arma 3 Launcher/`: `Steam.json` (installed items, names, sizes), `UGC.json` (install dirs), `Local.json` (user directories, known local mods) | absolute path |

`publishedid = 0` in a `meta.cpp` (re-uploaded mods) is not an id: the folder
name is. The `Steam.json` / `UGC.json` shapes were read from a real machine;
`Local.json` was empty there, so the accepted shapes for `userDirectories` /
`knownLocalMods` / `autodetectionDirectories` (strings or objects with a `Path`)
are a tolerant guess. A request can toggle a mod by key but never supplies a
path. `EEM_MOD_SOURCES=none` restricts the scan to the game folder (tests).

### Pre-flight (`GET /api/preflight`)

Each item has `level` (`ok`/`warn`/`fail`), `detail` and `fix`: Arma found,
`@EEM` current, **extension in @EEM**, **BattlEye off** (it also reads the end of
the newest RPT and warns if the last session was blocked), stale root DLL, server
reachable. The Play screen shows the fix in place of the value when an item is
not ok.

The hero buttons use it: **Play with my mods** (no session), lobby rows and the
code box (**Join**), and the **Host a session** form (create, then optionally
start Arma).

`POST /api/launch` is the low-level call and is **not** a way to run arbitrary
argv: the executable always comes from config, flags come from a closed
allowlist (`-noSplash -skipIntro -noPause -noPauseAudio -window
-showScriptErrors -noLogs -editor -enableHT -hugePages`,
`-world=<[A-Za-z0-9_]+>`), and `-mod=` may only list `@Folders` this launcher
discovered in the Arma directory. Everything else (`-init=`, `-par=`,
`-config=`, `-profiles=`, `-filePatching`, ...) is reported in `dropped` and
never reaches Arma.

The `-EEM_url` / `-EEM_session` start-up parameters are not used: the addon's
`init3DEN.sqf` reads its configuration from the mission attributes, and the
running client is placed in a session from the server side (`client.join`).

### The Eden button (`OPEN CONTROL WINDOW`)

Eden asks the EEM server (`ui.open`), the server queues the event, and the
**launcher process polls `GET /v1/ui?since=<cursor>` every second** and opens
the default browser on `http://127.0.0.1:<real port>/#<view>`.

- The cursor starts at the **current maximum**, so clicks made before the
  launcher started are not replayed; each event is opened once.
- If the server stops answering, the cursor is dropped and re-initialised on
  reconnect (this also covers a server restart, whose counter starts over).
- Two clicks on the same view between two polls open one window.
- The port is the one the launcher is **really bound to** (`--port` is passed
  into `createLauncher`), and the view is validated against `[a-z0-9_-]{1,24}`.
- `launcher.js` reads `location.hash` (`#git`, `#activity`, `#sessions`,
  `#mods`, `#logs`, `#admin`, `#install`, `#docs`, `#credits`) and scrolls to
  the panel.
- `GET /api/ui` is **read-only**: it reports what is queued and never opens
  anything.

### Settings: the Arma folder

The Arma folder is chosen in the footer (**Changer**), validated (an absolute
folder that contains `arma3_x64.exe`), persisted in
`<data>\launcher-settings.json` and used by the very next request - no restart.
An explicit `--arma` / `EEM_ARMA` still wins at startup. The launcher never
takes a path for install, uninstall, open or launch from a request.

## Security model

The launcher deletes folders, writes into the game directory and starts Arma,
and a page on **any** website can aim requests at `127.0.0.1`. So:

| Defence | What it stops |
|---|---|
| binds `127.0.0.1` only | LAN peers reaching install / uninstall / launch |
| `Host` must be `localhost` / `127.0.0.1` / `[::1]` on the port actually bound | DNS rebinding (the rebound name arrives in `Host`) |
| `/api/*` refuses `Sec-Fetch-Site: cross-site` | cross-site reads and writes |
| every non-GET: same-site `Origin` (when sent), `Content-Type: application/json`, and the per-process token in `x-eem-csrf` | text/plain "simple" requests, forms, cross-site fetches. The token is injected into `index.html` (`<meta name="eem-csrf">`) when it is served |
| `Content-Security-Policy: default-src 'self'` and `frame-ancestors 'none'` on every page | injected script, clickjacking |
| body cap: 64 KiB per route, 10 MiB for `/api/mods` (presets); over the cap is `413` | memory exhaustion, silent truncation |
| install / uninstall: `armaPath` in the body is **ignored**; `modName` must match `^@[A-Za-z0-9_.-]{1,64}$` and resolve directly under the resolved Arma folder; uninstall only removes a folder that holds `addons/eem.pbo` | arbitrary recursive delete |
| docs: name must match `[A-Za-z0-9_-]{1,64}`, resolve (realpath) to a file directly in `docs/`; opened with `explorer.exe <path>` (argv, no `cmd /c start`) | traversal, shell metacharacters in file names |
| admin token only in the `x-eem-admin` header, never in a URL | tokens in logs, proxies and error messages |

`tests/launcher.test.ts` asserts each of these against a real launcher.

## Configuration

| Flag | Env | Default |
|---|---|---|
| `--port` | `EEM_LAUNCHER_PORT` | `8181` |
| `--server` | `EEM_SERVER` | `http://127.0.0.1:8090` |
| `--arma` | `EEM_ARMA` | Steam Arma 3 path (or the folder saved from the UI) |
| `--mod` | `EEM_MOD` | `@EEM` |
| `--admin-token` | `EEM_ADMIN_TOKEN` | empty (unprivileged) |

The launcher binds to `127.0.0.1` and refuses any other `Host`. There is no
flag to expose it: it can install, uninstall and start programs.

## Files

| File | Role |
|---|---|
| `launcher/src/index.ts` | HTTP server: `/api/*` proxy + install endpoints + static UI |
| `launcher/src/install.ts` | installer logic: detect, install, update-detect, uninstall, data dir |
| `launcher/src/ui/index.html` | layout: rail, ticker, eight views, inline SVG sprite |
| `launcher/src/ui/launcher.css` | ACETATE styling (no colour literal, no `:root`; everything from `theme.css`) |
| `launcher/src/ui/theme.css` | generated from `theme/tokens.json` by `tools/gen_theme.cjs`: colours, `@font-face`, motion, textures |
| `launcher/src/ui/fonts/` | self-hosted woff2 (latin + latin-ext) and the three OFL licences, ~200 KB |
| `launcher/src/ui/launcher.js` | UI logic (vanilla JS ES module, every label through `t()`) |
| `launcher/src/ui/markdown.js` | Markdown renderer for the docs view (imported by `launcher.js`) |
| `launcher/src/i18n.js` | generated by `tools/gen_i18n.cjs`; served to the browser as `/i18n.js` |
| `tests/launcher.test.ts` | end-to-end test against a real EEM server |
| `tests/install.test.ts` | installer tests against a real temp "game root" |

## Visual identity: ACETATE

The launcher is a mission-planning table. A dark chart table (`#12140f`) carries
printed map-paper sheets (`#ece5d2`, `#e0d8c2`, ink `#1b1d17`, grid `#c9c0a6`);
every collaborator is a transparent acetate overlay in their grease-pencil
colour (the existing peer colours). Amber `#ffb000` is the one primary/live
action (PLAY), stamp red `#c8452f` is destructive/error, cyanotype `#2f6f8f`
is info/selection.

| Screen | What it is |
|---|---|
| Play | the one flow: the server card (and its selector), three cards (Join with recent sessions, Host, Eden solo), the checks (problems only), the amber big button, and the launch progress card when something was sent to Arma |
| Sessions | session map sheets: the title leads, the terrain (and its DLC) is a small kicker above it (empty when unknown, never printed as "unknown"), seats as one segmented bar with a `2/16` count on the same line, a `VERROUILLÉ` stamp pinned to the corner, the required-mod checklist against the mods found locally; a click selects it and the panel beside the list says what this machine has, then *Join*. Joining with a code and hosting are on Play (two buttons here lead there) |
| Mods | two-column drawing board (available / on the command line) over every mod source, search and local/workshop filter, live `-mod=` line with Copy. Every row shows source and size. The list scrolls inside its sheet and the `-mod=` strip is sticky |
| Settings | four panes behind a segmented switch: **Profile** (name and colour), **Game** (installation, game folder, versions), **Network** (serving from this PC, open Eden automatically), **Advanced** (data and uninstall; administration and the two-game test only when an admin token is set) |
| Help: Logs | field-notes tabs: launcher, server, Arma RPT. The launcher and server lines are parsed into time / level / event columns with the other fields muted on the same line; the Arma report keeps its text with the clock in the gutter |
| Help: Docs | the user guides: list + full-text search on the left, rendered Markdown on the right |
| Help: About | versions from `/api/version`, stamp legend, licences |
| Help: Console | branches as a metro line, activity timeline, presence, tables; the session picker takes the join code, so it reads a session without the admin token (mutations need the token). With no session picked the panels collapse into ONE empty state. The "connected Eden clients" panel is shown only with an admin token |

The rail is **four tabs (Play, Sessions, Mods, Settings) and a small Help group** (Logs, Docs,
About, Console). Collapsed to icons below 1180 px, each icon shows its name in a tooltip on
hover and on focus. A skip link jumps to the content, and the three search boxes have labels.

The top strip names the server in use first (scope badge, name and address, online or not),
then round-trip latency (the sparkline appears once there are five samples), the last
revision seen in the Console (only once a session is open), the mod state, and the `-mod=`
line, which copies on click. It shares the content column's edges at any window width. The
URL hash still selects a view (`#docs`, `#mods`, `#git`, `#admin`, `#credits`, ...) and
`#setup/network` opens a Settings pane.

Signature elements: one amber pencil underline under each title (always the same
length and colour), stencil display type, rotated stamps with SVG turbulence
roughness, folded card corners (lobbies only), grid letters and registration marks
on map sheets.

**The rules the finish rests on** (each is enforced by `tools/theme.test.mjs`):

- One accent per job. Amber is the primary action and the live state, red is
  destructive and errors only, blue is information, green is OK. Collaborator
  colours appear on people, never on chrome.
- A 4/8 spacing grid (`--sp-1..6` = 4 / 8 / 12 / 16 / 24 / 32): 8 between controls,
  16 between cards, 24 inside a sheet, 32 between sections. One radius for
  controls (2 px), 0 for paper, 1 px borders, one hairline shadow, and a 1 px
  inner highlight on the sheets (`--shadow-sheet`).
- Six type sizes: 11 / 12 / 13 / 15 / 20 / display. 11 is for grid letters and
  the smallest tags, nothing readable goes under 12. Stencil for titles and the
  PLAY stamp, Plex Condensed for everything readable, Plex Mono only for data
  (codes, paths, revisions, times).
- One stamp component in three sizes, always at -1.5 deg, only for statuses. The
  PLAY stamp is the one hero element and the only thing that moves.
- Every empty panel is a dashed box with a glyph, one sentence and, when there is
  one, a next action.
- One focus ring: amber outside, an ink keyline inside, so it reads on the table
  and on paper.

**The CSS bug worth knowing about.** The header comment of `launcher.css` once
contained the characters `*/` inside a phrase about token names. That closes a CSS
comment, so the rest of the comment became a selector and the first real rule, the
`box-sizing: border-box` reset, was silently dropped. Every element was
`content-box`: inputs overflowed their cards, the rail was taller than the window
and cut off the language button, and the host form's fields had different heights.
`tools/theme.test.mjs` now checks that no comment swallows the rule after it.

**Tokens.** `theme/tokens.json` stays the single source: groups `acetate`
(shared with the in-game panel through `tools/gen_panel.cjs`), `acetateAux`
(text-safe twins of the accents), `textTable`, `textPaper`, `alpha` (derived
tints `--signal-a14` ...), `acetateFonts`, `acetateMotion`, `texture`.
`tools/theme.test.mjs` computes WCAG contrast for every text pair (4.5:1; 3:1
only for the decorative tertiary text), and fails on a colour literal, a
literal font-size, an undefined `var()`, a missing font file or an external URL.

**Type.** Saira Stencil One (display), IBM Plex Sans Condensed 400/500/700 (text),
IBM Plex Mono 400/500 (codes). All SIL OFL 1.1, taken from the Google Fonts
distribution of the upstream releases; licences sit in `ui/fonts/`. Every stack ends
in a system font, so a missing file degrades.

**Motion.** Three motions and no more: a 120 ms fill on hover, a 100 ms press on
the PLAY stamp, a 150 ms crossfade between views. Nothing tilts or lifts on hover.
`prefers-reduced-motion` zeroes every duration (generated block in `theme.css`).
Layout is one column with a collapsed icon rail below 1180 px (the active bar stays
on the left, every tab has a tooltip). At 1024 px the Join and Host cards sit side by side
with the go card under them, and in a short window (1024x768) the sub-title goes so the big
button stays in view; there is no horizontal scroll.

**One palette in the stylesheet.** `theme.css` no longer emits the olive palette of
the Eden dialog (`--accent`, `--bg-*`, `--fg-*`, `--ok`...). It is generated into
`fn_themeColor.sqf` for the dialog and nothing in the launcher read it; a second
palette one wrong `var()` away from being wired in was worse than none.

**Screenshots** of every screen at 1024x768, 1440x900 and 1920x1080 are in
`docs/img/launcher-<screen>-<size>.png`. Play also has its states: `play-first` (first run),
`play-picker` (the server selector with an address being added), `play-host` and `play-join`
(the active card), `play-problems` (EEM missing: the big button reads "Install, then play"),
`play-serverdown`, and `play-launch-spawned` / `-eden` / `-joined` / `-failed` (the launch
progress card, drawn from a mocked `/api/launch/state`). Settings has `setup` (Profile),
`setup-game`, `setup-network` and `setup-advanced`.

## Language

Every visible label goes through `t()` (English / French, `launcher.*` keys in
`i18n/strings.json`; run `node tools/gen_i18n.cjs` after editing). The language
follows `navigator.language`, can be toggled with the **FR/EN** button at the
foot of the rail, and is remembered in `localStorage`. `tests/launcher.test.ts` fails if
the UI uses a `launcher.*` key that either language lacks.

## Session console: what the launcher asks of the server

The console (branches, snapshots, activity, people) is a client of the
server's admin API, and the launcher only relays. Reads use routes that exist
today (`GET /admin/api/git`, `/activity`, `/presence`, `/clients`, `/overview`). Every
mutation is `POST /api/console {sessionId, action, ...}` on the launcher, validated
there (names, strategy, revision), then forwarded with the `x-eem-admin` token:

| Launcher action | Server route it calls | Body |
|---|---|---|
| `branch.create` / `switch` / `delete` | `POST /admin/api/branch` | `{sessionId, action:'create'|'switch'|'delete', name, from?, clientId?}` |
| `branch.merge` | `POST /admin/api/branch` | `{sessionId, action:'merge', from, into, strategy:'fail'|'ours'|'theirs'}` -> `{ok:false, error:'merge-conflict', data:{conflicts}}` on refusal |
| `snapshot.save` | `POST /admin/api/snapshot` | `{sessionId, label}` (exists) |
| `snapshot.diff` | `POST /admin/api/snapshot/diff` | `{sessionId, rev}` |
| `snapshot.restore` | `POST /admin/api/snapshot/restore` | `{sessionId, rev}` |

**Not present in the server at the time of writing:** `/admin/api/branch`,
`/admin/api/snapshot/diff` and `/admin/api/snapshot/restore` answer `404`. The
launcher reports that as `not-supported` with a sentence in the sheet that asked
(tested against a stub in `tests/launcher.test.ts`); the buttons start working
the moment the routes exist, with no launcher change. The launcher also lists
every session the token can manage (`managed` in `GET /api/sessions`, from
`/admin/api/overview`), because discovery hides private and empty sessions.
`#console/<sessionId>` in the URL opens the console on that session.

**No dead buttons against an old server.** `GET /api/console/caps` probes each
route once (15 s cache) with a session id that cannot exist, so a server that has
the route refuses it and changes nothing, and a `404` marks it missing. The
console disables exactly the controls whose route is missing (`data-cap` on the
button), gives them a tooltip, and shows a "server too old" note naming what is
missing. Unknown (no admin token, server down) is never treated as missing.
`snapshot.save` is only reported saved when the server's answer carries a numeric
`revision`. A lobby created from the launcher is remembered by it (24 h, or until
closed) and listed in Sessions even though discovery hides it while private or
empty; a privileged launcher drops it once the admin overview no longer has it.

**What the Sessions list covers.** Without the admin token the list is public
discovery plus the lobbies this launcher created (a private or empty lobby made
elsewhere, or before a restart, is absent); the page says so in a note under the
list, and hides the note when the admin overview makes the list complete. Join
such a lobby with its code.

**The join check is advisory in the launcher.** `checkLobby` compares the lobby's
`world` and `requiredMods` with the local scans and blocks Play, but the server
is what enforces: `lobby.ts` answers `world-mismatch` when the joiner states its
`worldName` (tested in `tests/functional_server.test.ts`), and refuses missing
mods only when the session sets `enforceMods`. The launcher check exists to tell
the user what to install before starting Arma; a client that skips it is still
stopped on the terrain, not necessarily on the mods.

## Verified

`tests/launcher.test.ts` (part of `node tests/run.ts`): UI and both assets
served; static route cannot escape `launcher/src/ui` (`..`, URL-encoded `..`);
`/api/config` reports a missing Arma path honestly; health proxy reaches the
server; create returns a well-formed 6-char code and the session really exists
with the settings applied; a token-less launcher is refused (409) and the
session survives; a wrong token is refused by the server (403); a privileged
launcher reads codes and really closes the session; launching a missing Arma
is an honest 400.

Hardening (same file): CSRF token, Host allowlist, Origin / `Sec-Fetch-Site`,
content-type and body cap refusals; traversal rejected on the static route, the
docs routes and uninstall / install; `armaPath` in a body ignored; the Arma
folder set from the UI and persisted; the launch allowlist; the Play pipeline
with an injected spawner; activation-set delete; the Eden-button poll (no
replay, one open per event, the real port, restart of the server); the
standalone process honouring `--port` and refusing a LAN address; the browser
script importing `renderMarkdown` and `t()`, every `#id` it uses existing, and
every `launcher.*` key present in both languages, and a **dead-control check**: every
`<button>` / `[data-action]` / `<a href="#">` in `index.html` must be wired by
`launcher.js`, `console.js` or `identity.js` (removing a handler fails the test), and
every `button()` made in script is given a handler. The redesign is tested apart (the block
"LAUNCHER UI REDESIGN" of the same file): four primary tabs and the Help group, one server
selector, `host:8090` normalised with its preview, the game's own address limits, the big
button for every blocking state (folder, install, server) and that a click installs
before it launches, `GET /api/launch/state` parsed in every state and the progress card drawn
for each, errors in plain words, and a string scan (no socket error name, no "lobby", no
missing accent). The console relay is tested
against a stub server (payload mapping, admin header, conflict report, missing
route, refused input never forwarded, CSRF, no-token). Screenshots of every screen
at 1024x768, 1440x900 and 1920x1080 are in `docs/img/launcher-<screen>-<size>.png`.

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
## Launch order lifetime and LAN safety

- `@EEM/eem_launch.json` carries `createdAt` and `expiresAt` (2 minutes). The
  launcher deletes an order the game never read after that delay and when it
  exits; the addon should also ignore an expired order and delete it once read.
  It holds the session password in plaintext, readable by local users who can
  read the Arma folder.
- LAN mode does not force `--require-password`. `/api/net` reports `warnings`
  (open LAN, plain http) for the UI to show; give every hosted session a password.
- `startLan` waits for the child to stay alive after a healthy probe: a port
  owned by another server is reported as `lan-exited`, not as running.

## The desktop app (Tauri shell, 0.4.2+)

`EEM.exe` is a **Tauri v2** shell (`app/`), no longer a Node single executable. It owns a native window titled
"EEM — Eden Editor Multiplayer", a tray icon (Open, Start server, Stop server, Quit), single-instance behaviour
(a second start focuses the first) and the window size/position (`tauri-plugin-window-state`).

The product logic is unchanged: the launcher (`launcher/src`) runs as a **sidecar**:

```
EEM.exe                       Tauri shell (Rust; the only compiled code of ours)
runtime\node.exe              the OFFICIAL Node.js binary, byte for byte (Authenticode: OpenJS Foundation)
eem-launcher.js               launcher + server in one plain JS file (tools/lib/bundle.cjs, type-stripped)
launcher\src\ui, i18n.js      the existing UI, served by the launcher from disk
build\@EEM, docs\             as before
```

Start-up: the shell shows a native splash (`app/splash`), starts `runtime\node.exe eem-launcher.js --no-app --port N
--parent-pid <shell pid>`, polls `GET /api/ping`, then `GET /api/startup` for up to 1.5 s, and navigates the window to
`http://127.0.0.1:N/` (or `/boot.html` when a startup check needs the user: firewall). The page is served by the launcher itself,
so the origin lock (`Host`/`Origin` = loopback + the launcher port), the per-process CSRF token and the CSP are **unchanged**
and nothing had to be added to the allow-list. The page gets no Tauri IPC (`capabilities/default.json` covers the splash only).
Port: 8181 (`--port N`), or the next free one; an EEM launcher of the same version already on 8181 is reused.

- The sidecar leaves when the shell dies (`--parent-pid` watchdog) and stops the managed LAN server with it. Quit asks
  `POST /api/quit` first, then ends the process after 3 s.
- Closing the window while the managed server runs hides it in the tray; otherwise it quits.
- Links the UI opens in a new window go to the system browser.
- `EEM.exe --eem-server ...` still works (the extension and old shortcuts use it): the shell starts the same bundle as the
  session server, tied to its own process by a kill-on-close job object.
- Why not the old single executable: a Node SEA is `node.exe` rewritten by postject, so its signature is no longer valid, and it
  is unsigned either way; heuristics and SmartScreen treat such files with suspicion. The sidecar is an unmodified, signed node.exe.
  The shell itself is still **unsigned**: SmartScreen reputation warnings ("Windows protected your PC") remain until it is signed.
- WebView2 (Windows 10/11) is required; the Tauri installer downloads its bootstrapper when missing.

Build: `node tools/build_tauri.cjs` (Rust + `cargo install tauri-cli --locked`; low-memory environment applied automatically:
`cargo +1.98.1`, `CARGO_BUILD_JOBS=1`, no LTO, 16 codegen units). `node tools/build_release.cjs` runs it as step `tauri`
(`--skip-tauri` reuses `dist/tauri`). Fallback: `--sea-app` ships the old single executable (`tools/build_all.cjs --sea-app`).
Sidecar log: `%LOCALAPPDATA%\EEM\app-sidecar.log`. Linux keeps the single executable `eem-linux-x64` (Tauri on Linux needs
webkit2gtk-4.1 development packages and has not been built here).
