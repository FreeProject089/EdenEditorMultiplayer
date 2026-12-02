# The EEM app

The EEM app finds Arma 3, installs and updates the mod, picks a server, hosts or joins a session and
starts the game straight into Eden. It is a local Node service (`launcher/src`, TypeScript run by type
stripping, no npm package) with a web UI (`launcher/src/ui`), shown in a Tauri v2 window (`app/`).
Building it is in [BUILD.md](BUILD.md); using it is in [GUIDE.md](GUIDE.md).

```powershell
node server/src/index.ts --port 8090                                    # a session server
node launcher/src/index.ts --port 8181 --server http://127.0.0.1:8090   # the service, then open http://127.0.0.1:8181
```

## Configuration

| Flag | Environment | Default |
|---|---|---|
| `--port` | `EEM_LAUNCHER_PORT` | `8181` |
| `--server` | `EEM_SERVER` | `http://127.0.0.1:8090` |
| `--arma` | `EEM_ARMA` | the Steam Arma 3 folder, or the folder saved from the UI |
| `--mod` | `EEM_MOD` | `@EEM` |
| `--admin-token` | `EEM_ADMIN_TOKEN` | empty (unprivileged) |
| | `EEM_DATA` | data folder, default `%USERPROFILE%\EEM\data` |
| | `EEM_MOD_SOURCES=none` | scan the game folder only (tests) |
| | `EEM_LOG_LEVEL=debug`, `EEM_LOG_JSON=1` | more detail; JSON on stdout too |

The service binds `127.0.0.1` and refuses any other `Host`. There is no flag to expose it: it installs,
uninstalls and starts programs.

The Arma folder can be chosen in the UI: it is validated (an absolute folder containing
`arma3_x64.exe`), saved in `<data>\launcher-settings.json` and used by the next request without a
restart. `--arma` / `EEM_ARMA` wins at start-up. A path for install, uninstall, open or launch is never
taken from a request.

## The desktop shell

`EEM.exe` is a Tauri v2 shell: a native window ("EEM — Eden Editor Multiplayer"), a tray icon (Open,
Start server, Stop server, Quit), single-instance behaviour (a second start focuses the first) and the
saved window size and position (`tauri-plugin-window-state`). The service runs as a sidecar:

```text
EEM.exe                       Tauri shell (Rust)
runtime\node.exe              the official Node.js binary, unmodified (signed by the OpenJS Foundation)
eem-launcher.js               service and server in one plain JS file (tools/lib/bundle.cjs)
launcher\src\ui, i18n.js      the UI, served by the service from disk
build\@EEM, docs\             the bundled mod and the docs
```

- Start-up: the shell shows a native splash (`app/splash`), starts `runtime\node.exe eem-launcher.js --no-app --port N --parent-pid <shell pid>`, polls `GET /api/ping`, then `GET /api/startup` for up to 1.5 s, and loads `http://127.0.0.1:N/` (or `/boot.html` when a start-up check needs the user, such as the firewall). The page is served by the service itself, so the origin lock, the CSRF token and the CSP apply unchanged. The page gets no Tauri IPC (`capabilities/default.json` covers the splash only).
- Port 8181, or the next free one; a service of the same version already on 8181 is reused.
- The sidecar exits when the shell dies (`--parent-pid` watchdog) and stops the managed server with it. Quit calls `POST /api/quit`, then ends the process after 3 s.
- Closing the window while the managed server runs hides it in the tray; otherwise it quits.
- Links that open a new window go to the system browser.
- `EEM.exe --eem-server ...` runs the session server from the same bundle (used by the extension), tied to the shell by a kill-on-close job object.
- WebView2 is required; the Tauri installer downloads its bootstrapper when missing.
- The shell is unsigned, so SmartScreen may warn.
- Sidecar log: `%LOCALAPPDATA%\EEM\app-sidecar.log`. Linux uses the single executable `eem-linux-x64` instead of the Tauri shell.

## Play

The Play page is one flow:

1. **Server.** A card names the server in use (scope `LOCAL` / `MY PC` / `REMOTE`, name, address, state). *Change server* opens the selector; the same name and state are in the ticker on every page.
2. **Join, Host or Solo.** Join: a code, a password when asked, and recent sessions. Host: title, public or private, terrain (always a concrete terrain, Altis by default) and *More options* (players, password, require my mods, start Arma afterwards). Solo: Eden with your mods and no session.
3. **One button** that says what it will do:

| State | Label | A click |
|---|---|---|
| Arma 3 not found | Find Arma 3 | opens Settings > Game on the folder form |
| EEM missing or out of date (mod and extension together) | Install, then play / host / join | `POST /api/install`, then the action; *Play anyway* skips the install |
| Host or Join and the server does not answer | Pick a server | opens the selector |
| otherwise | Play / Host / Join | `POST /api/play` (Host calls `POST /api/session` first) |

The checks card shows problems only, each with its fix button. Until a server has been chosen, a card
asks where the server is: an address from a friend, host from this PC, or test alone. On first start
with no name saved, the app picks one (the PC user name when known) and a colour (`POST /api/identity`).

**Launch progress.** `GET /api/launch/state`, polled every 3 s: *Launch sent*, *Arma read the
request*, *Eden is open*, *You are in the session*. A failure is shown in words (`timeout`,
`arma-exited`, `world-ask`, `world-giveup`, `world-missing`, `world-switch-failed`,
`server-unreachable`, `refused`, `no-answer`) with **Retry** (`POST /api/launch/retry`) and, when the
app created the session and nobody came, **Close this empty session** (`POST /api/session/close-empty`).
*Close* forgets the launch (`POST /api/launch/dismiss`). If Arma is already running, `POST /api/play`
answers 409 `arma-running`; the card offers *Join from the open Eden* (`fromOpenEden: true`) or
re-posts with `confirmRunning: true`.

Errors are one sentence; the raw code is behind *Details*. At most two toasts at a time.

### The play pipeline

`POST /api/play` reports every step:

1. **arma**: the Arma folder is resolved.
2. **session**: if a session or code was named, the server is asked first (`/v1/join`), so a wrong code or password is reported before the game starts.
3. **place**: with an admin token, an Eden already running and listening is placed in the session; nothing is launched.
4. **install**: `@EEM` must be complete (`addons/eem.pbo` and `EEM_x64.dll` at the mod root) and current; it is reinstalled from `build/@EEM/` otherwise. A build without the DLL is refused. A stale `EEM_x64.dll` in the Arma root is reported, never deleted.
5. **mods**: `-mod=` is built from the enabled set, `@EEM` first. A terrain that lives in a mod adds that mod; a required mod that is installed but off is added; one that is not installed is a warning step.
6. **launch**: through Steam or directly (see "Steam"), with `-noSplash -skipIntro -editor -world=<terrain>`. The terrain comes from the request, else from the session, else `empty`.

**Open Eden automatically when joining or hosting** (Settings > Network, default off): off means no
`-editor` / `-world=`, the game opens on its menu, and the intent says `autoEden: false` so the addon
joins once Eden opens. The per-launch *Open Eden directly* checkbox (default on for a session launch)
asks for Eden explicitly.

### The launch intent

The order for the game is one file per Arma profile: `%LOCALAPPDATA%\EEM\intents\<profile>.json`,
where `<profile>` is the `-name` passed to Arma (`default.json` without `-name`). It is written
atomically (temp file, rename, mode 0600 where the OS has modes):

```json
{ "v": 1, "role": "...", "serverUrl": "http://host:8090", "sessionId": "...", "code": "...",
  "password": "...", "name": "...", "color": "#rrggbb", "autoEden": true, "world": "Stratis",
  "instance": "main", "lang": "", "createdAt": 1790000000000, "expiresAt": 1790000900000 }
```

`password` is present only when one was typed; the file is readable by local users who can read that
folder. The order expires after 15 minutes. The addon gives `profileName` to the extension (`intent`
call), which reads its own file, then `default.json`, then the legacy `eem_launch.json`, and deletes
what it opened, so two instances never race for one file. If Arma cannot be started, the app removes
the file. `launch-intents.log` in the data folder keeps the history with secrets stripped. The
contract is in `AGENTS.md` 4.25.

**Two games on one PC (testing).** Settings > Advanced > *Launch a second instance* (only with an
admin token) starts another Arma with `-name=<profile>` (default `EEM2`). It is refused
(`intent-pending`) while the first game has not read its order.

### `POST /api/launch`

The low-level call is not a way to run arbitrary arguments: the executable comes from config, flags
come from a closed list (`-noSplash -skipIntro -noPause -noPauseAudio -window -showScriptErrors
-noLogs -editor -enableHT -hugePages`, `-world=<[A-Za-z0-9_]+>`), and `-mod=` may only list mods the
app discovered. Anything else (`-init=`, `-par=`, `-config=`, `-profiles=`, `-filePatching`...) is
returned in `dropped` and never reaches Arma. A missing Arma path is a 400.

## Choosing the server

One selector, one row per server, each showing what a probe found (latency or a short reason):

| Row | Server | Intent `serverUrl` |
|---|---|---|
| This PC | the one given by `--server` | that URL |
| Hosted on my PC | the app runs the server with `--lan --port N` as a managed child (admin token in the environment, not argv), stopped when another server is picked or the app exits | `http://127.0.0.1:N`; the addresses to share are in Settings > Network |
| each saved server | a dedicated server you added | its URL |

*Add a server* takes `host:8090`, `http(s)://` or `ws(s)://`, previews what it will connect to, and
refuses what the game refuses (a `+`, a non-ASCII host name, an odd character: the game would silently
fall back to 127.0.0.1). The server is probed first (`POST /api/net/probe`); one that does not answer
asks once more. Adding a server selects it.

One server per PC. The app and the game share `%LOCALAPPDATA%\EEM\hosting.json` (format and rules:
`extension/EEM_EXTENSION_SPEC.md`, "Hosting"; app side `launcher/src/hosting.ts`). The LAN port
defaults to 8090, as in the game. `startLan`:

- attaches to a server the game (or another app) already runs, using its real port and its token file,
  and never stops it;
- attaches to an EEM that answers on the port but is not recorded (`portNote: attached-existing`);
- if the port is held by anything else, uses the next free port up to +10 and says so
  (`portNote: moved:<port>`); if all are taken, it returns `lan-no-free-port`;
- clears a stale file (dead owner, or a server that no longer answers).

The port shown, shared, health-checked and written to the launch intent is the one actually bound.
`GET /api/hosting` returns `{ hosting, invite, me }` (the token file shows only as `set`). A tunnel the
game started is shown and never stopped from the app (`409 not-owner`). LAN mode does not force
passwords; `/api/net` reports `warnings` (open LAN, plain http).

Saved servers live in `launcher-settings.json` (`servers`: id, name, url; `activeServer`), at most 50,
no credentials in the URL; `ws` becomes `http` and `wss` becomes `https` internally.

| Route | Body | Effect |
|---|---|---|
| `GET /api/net` | | network mode, LAN state, warnings |
| `POST /api/net/lan` | `{ action: "start" \| "stop" }` | the managed server |
| `POST /api/net/probe` | `{ url }` | probe an address about to be added |
| `POST /api/settings` | `{ netMode, remoteUrl, lanPort, autoEden }` | network settings |
| `GET /api/servers` | | `{ servers, active }` |
| `POST /api/servers` | `{ action: "add", name, url }` | save (400 bad url or name, 409 duplicate) |
| | `{ action: "remove", id }` | remove; clears `active` if needed |
| | `{ action: "select", id }` | make it the server for Play; `id: ""` returns to local |
| `POST /api/servers/probe` | `{}` or `{ id }` | `/v1/info` (fallback `/health`) of stored servers: `ok`, `ms`, `serverVersion`, `sessions`, `uptimeSec`, `auth` |

`/api/servers/probe` probes stored servers by id only; a URL in its body is ignored, so it cannot scan
other hosts. Running a server is in [HOSTING.md](HOSTING.md).

### Firewall

EEM adds no firewall rule and never elevates. The managed LAN server (bound to `0.0.0.0`) makes Windows
show its "Allow access" dialog the first time, naming `node.exe` (`runtime\node.exe`) in the app or
`EEM.exe` for a single executable; the app keeps the child alive while it waits (`lan-firewall`). A
read-only look at the rule store (`reg.exe query ...\SharedAccess\Parameters\FirewallPolicy\FirewallRules`,
`launcher/src/winfw.ts`) explains a dialog that never came: an earlier **Cancel** wrote a block rule.
`GET /api/firewall/status` returns `{ exe, port, state: allowed | blocked | absent | unknown }`;
`POST /api/firewall/open` opens Windows' own firewall settings (fixed argv, body ignored).

### Internet tunnel

`launcher/src/tunnel.ts` downloads (on an explicit click only), verifies and runs cloudflared as a
quick tunnel.

- One pin, `installer/bi/setup/cloudflared.json` (version, official GitHub URL, SHA-256), is read by this module and by `setup/get-cloudflared.ps1`; change the three fields together.
- The file lands in `%LOCALAPPDATA%\EEM\tools\cloudflared.exe` (the installer's copy in `<install>\tools` is found too). The SHA-256 is checked after the download and before every start; a copy that does not match is never run.
- Downloads use Node's `https`, follow redirects only to `github.com`, `objects.githubusercontent.com` and `release-assets.githubusercontent.com`, and write a temporary file then rename it.
- Start runs `cloudflared tunnel --no-autoupdate --url http://127.0.0.1:<port>` (`shell: false`, hidden window) on the app's own server port, never a port from the request. The `https://<words>.trycloudflare.com` line gives the `wss://` address. The tunnel is killed when the app quits.
- Start is refused (`server-no-admin-token`) when the local server has no admin token. The status carries a `no-password` warning when the server does not require session passwords.
- Routes (Origin lock and CSRF token, none reading a URL, path or argument from the request): `GET /api/tunnel/status`, `POST /api/tunnel/download`, `POST /api/tunnel/start`, `POST /api/tunnel/stop`.

## Install

`launcher/src/install.ts` is pure logic, tested in `tests/install.test.ts` against a real temp folder.

| Action | Effect |
|---|---|
| Detect | Steam paths and registry (`HKCU\Software\Valve\Steam\SteamPath`): the Arma exe, whether `@EEM` is installed, whether it is older than the build, whether `build/@EEM/addons/eem.pbo` exists, the server data folder |
| Install / update | copies the built mod (PBO, `EEM_x64.dll`, `mod.cpp`) to `<Arma 3>\@EEM`, reporting each step |
| Init server data | creates the data folder; never overwrites an existing `session-*.jsonl` |
| Uninstall | removes only the `@EEM` folder that holds `addons/eem.pbo`; never touches server data |

The app installs the PBO it was given and says so when `build/@EEM/addons/eem.pbo` is missing; it does
not build one.

## Steam

`launcher/src/steam.ts` finds Steam and decides which EEM copy the game loads and how Arma starts.
Everything is read-only; `tests/launcher_steam.test.ts` uses fake Steam trees.

**Finding Steam.** `HKCU\Software\Valve\Steam` `SteamPath`, then
`HKLM\SOFTWARE\WOW6432Node\Valve\Steam` `InstallPath`; every library in
`steamapps\libraryfolders.vdf`; Arma 3 at `<library>\steamapps\common\Arma 3`.

**Which EEM copy.** The Workshop item id is one constant, `WORKSHOP_ID` = `3848662766` in
`launcher/src/steam.ts` (`EEM_WORKSHOP_ID` is read only if the constant is emptied). Order:

1. the Workshop copy, `<library>\steamapps\workshop\content\107410\<id>`, when it has `addons\eem.pbo` and `EEM_x64.dll` (an app started from inside that folder counts as the Workshop copy);
2. the copy bundled with the app, installed into `<Arma>\@EEM`;
3. a local `@EEM` already in the game folder.

Settings > Network > *EEM copy to load* = *App copy / local @EEM* skips the Workshop copy. With the
Workshop copy, Play puts its folder on `-mod=` and installs nothing into the game folder. Two copies
with different `versionStr` (or files) give a warning step and the pre-flight warning `eem-copy`. The
Play page shows which copy is loaded and why (`chooseEem`), and links to the Workshop page
(`POST /api/workshop/open`) while the subscribed copy is not the one in use.

**How Arma starts.** Settings > Network > *Start Arma*: Automatic (default), Always through Steam,
Always direct.

- Through Steam: `steam.exe -applaunch 107410 -noLauncher <args>`. `-noLauncher` skips the BI launcher and, without `-useBE`, BattlEye stays off. Steam hands the arguments over and exits, so there is no game pid: the launch state follows the intent file, the RPT and the server.
- Directly (`arma3_x64.exe`) when Steam is not found, when the setting says so, for a second instance, when the Arma folder in use is not Steam's, or when the last RPT showed BattlEye blocking the extension. If `steam.exe` cannot be started, the app falls back to a direct start.
- `-useBE` and `-beservice` are never passed; `arma3battleye.exe` is never started. BattlEye refuses the unsigned extension, and every `callExtension` would fail.

**Routes.**

- `GET /api/steam`: `{ steam: { found, root, exe, running }, arma: { dir, fromSteam }, workshopId, workshopUrl, eem: { kind, dir, version, signed, reason, mismatch, copies[] }, launch: { via, why, setting }, battleye: { blocked } }`.
- `GET /api/game`: the live game state from what already exists (process list, pending intent, launch state, the server's lobby list): `phase` = `not-running` | `order-waiting` | `running` | `in-eden` | `in-session`, plus `eden`, `session`, `intent`, `launch`. It works the same for a game started from Steam or the Arma 3 Launcher.

Nothing here is needed to use EEM from Eden: a Workshop subscriber starts Arma from Steam, opens Eden
and joins from the EEM panel. The bundled app (`bin/` in the Workshop folder) runs from a read-only
folder and writes only to `%LOCALAPPDATA%\EEM` and `~/EEM/data`.

## Pre-flight

`GET /api/preflight`: each item has `level` (`ok` / `warn` / `fail`), `detail` and `fix`: Arma found,
`@EEM` current, extension in `@EEM`, BattlEye off (it also reads the end of the newest RPT), stale root
DLL, server reachable, `eem-copy`.

## Mods

The Mods page lists every source Arma uses, deduplicated, with source, name and size:

| Source | Read from | On `-mod=` as |
|---|---|---|
| game folder | `@Folders` in the Arma folder | `@Folder` |
| `!Workshop` | the links the BI launcher makes in `<Arma>/!Workshop/@Name` | `!Workshop\@Name` |
| Steam libraries | `steamapps/workshop/content/107410/<id>` of every library (`meta.cpp` / `mod.cpp` give the name) | absolute path |
| BI launcher | `%LOCALAPPDATA%/Arma 3 Launcher/`: `Steam.json`, `UGC.json`, `Local.json` | absolute path |

`publishedid = 0` in a `meta.cpp` is not an id; the folder name is. `Local.json` accepts strings or
objects with a `Path` for `userDirectories`, `knownLocalMods` and `autodetectionDirectories`. A request
can toggle a mod by key but never supplies a path.

## Sessions and join codes

`GET /api/sessions` lists public discovery (polled every 8 s), plus the lobbies this app created
(remembered 24 h or until closed). With an admin token it also lists every session the token can manage
(`managed`, from `/admin/api/overview`) and drops a remembered lobby the overview no longer has. Without
a token a note says the list may be incomplete.

`GET /v1/sessions` never carries join codes. The app shows a code only when it created the session (the
create answer carries it) or when it has an admin token (it reads `/admin/api/overview`). Otherwise the
code box says `code hidden` and Copy is disabled.

The server has no unauthenticated close route. Closing goes through `/admin/api/close`, gated by the
admin token; an app without a token gets `409 no-admin-token`, and the session survives.

`checkLobby` compares a lobby's `world` and `requiredMods` with the local scans and blocks Play, to say
what to install before starting Arma. The server enforces: it answers `world-mismatch` when the joiner
states its `worldName`, and refuses missing mods only when the session sets `enforceMods`.

## Session console

The console (branches, snapshots, activity, people) relays the server's admin API. Reads:
`GET /admin/api/git`, `/activity`, `/presence`, `/clients`, `/overview`. Every change is
`POST /api/console { sessionId, action, ... }`, validated by the app (names, strategy, revision), then
forwarded with the `x-eem-admin` header:

| App action | Server route | Body |
|---|---|---|
| `branch.create` / `switch` / `delete` | `POST /admin/api/branch` | `{ sessionId, action, name, from?, clientId? }` |
| `branch.merge` | `POST /admin/api/branch` | `{ sessionId, action: "merge", from, into, strategy: "fail" \| "ours" \| "theirs" }`; a refusal is `{ ok: false, error: "merge-conflict", data: { conflicts } }` |
| `snapshot.save` | `POST /admin/api/snapshot` | `{ sessionId, label }` |
| `snapshot.diff` | `POST /admin/api/snapshot/diff` | `{ sessionId, rev }` |
| `snapshot.restore` | `POST /admin/api/snapshot/restore` | `{ sessionId, rev }` |

`GET /api/console/caps` probes each route once (15 s cache) with a session id that cannot exist; a
`404` marks the route missing, and the console disables exactly those controls with a "server too
old" note. Unknown (no token, server down) is never treated as missing. `snapshot.save` is reported
saved only when the answer carries a numeric `revision`. `#console/<sessionId>` opens the console on
that session. The server routes are described in [BRANCHES.md](BRANCHES.md).

## The Eden button

Eden asks the server (`ui.open`), the server queues the event, and the app polls
`GET /v1/ui?since=<cursor>` every second and opens `http://127.0.0.1:<port>/#<view>`.

- The cursor starts at the current maximum, so earlier clicks are not replayed; each event opens once.
- If the server stops answering, the cursor is reset on reconnect (a restarted server counts from zero).
- The port is the one the service is bound to; the view must match `[a-z0-9_-]{1,24}`.
- `GET /api/ui` is read-only.

## Security model

The service deletes folders, writes into the game folder and starts Arma, and any website can aim
requests at `127.0.0.1`.

| Defence | What it stops |
|---|---|
| binds `127.0.0.1` only | LAN peers reaching install, uninstall or launch |
| `Host` must be `localhost` / `127.0.0.1` / `[::1]` on the bound port | DNS rebinding |
| `/api/*` refuses `Sec-Fetch-Site: cross-site` | cross-site reads and writes |
| every non-GET: same-site `Origin` (when sent), `Content-Type: application/json`, and the per-process token in `x-eem-csrf` (injected into `index.html` as `<meta name="eem-csrf">`) | forms, simple requests, cross-site fetches |
| `Content-Security-Policy: default-src 'self'` and `frame-ancestors 'none'` | injected script, clickjacking |
| body cap: 64 KiB per route, 10 MiB for `/api/mods` (presets); over the cap is `413` | memory exhaustion |
| install / uninstall: `armaPath` in the body is ignored; `modName` must match `^@[A-Za-z0-9_.-]{1,64}$` and sit directly under the Arma folder; uninstall only removes a folder holding `addons/eem.pbo` | arbitrary recursive delete |
| docs: the name must match `[A-Za-z0-9_-]{1,64}` and resolve to a file directly in `docs/` (or `docs/legal`); opened with `explorer.exe <path>`, no shell | traversal, shell metacharacters |
| admin token only in the `x-eem-admin` header, never in a URL | tokens in logs and proxies |

`tests/launcher.test.ts` asserts each of these against a real service and a real server.

## Logs

The Help > Logs view lists each log with its path, size and last write, shows the last 40 lines and
offers a download.

| What | Where | Content |
|---|---|---|
| Arma report | `%LOCALAPPDATA%\Arma 3\arma3_x64_<date>.rpt` | every `diag_log` of the mod (`[EEM]`, `[EEM-AT]` for the autotest), SQF compile errors, the autotest `DONE` line; Arma keeps the last ten |
| App log | `<data>\eem-launcher.log` | every action, failed request and crash; JSON, one record per line (`level`, `event`, fields) |
| Server log | `<data>\eem-server.log` | sessions, sync, HTTP access, permission decisions; same format |
| Crash dumps | `<data>\crash\crash-<timestamp>.json` | the error, stack, process, uptime and context |

The app log rotates at 4 MiB keeping 2 files; the server log at 8 MiB keeping 3. The admin token,
session passwords and join codes are never written; a redactor strips anything that looks like one by
key name. Folders are opened with `explorer.exe` and the path as its own argument. **Report a
problem** builds a zip of the logs with passwords and tokens masked (`launcher/src/report.ts`).

## Language

Every label goes through `t()` (`launcher.*` keys in `i18n/strings.json`; run
`node tools/gen_i18n.cjs` after editing). The app is in English unless the user picks another language
with the button at the foot of the rail; the choice is saved in `localStorage` (`eem.lang`). The
browser or system locale is never used.

Settings > Profile > Language has two settings:

- **App language**: this window.
- **Language in Eden**: EEM's menus and messages in Arma. *Follow the game* (default) or a language. It is sent as `lang` in every launch order (`""` = follow the game), and refused with `bad-eden-lang` if the addon has no such table.

Counts use `tn()` and `Intl.PluralRules` (`<key>.one`, `<key>.few`... beside `<key>`); numbers and
dates use `Intl.NumberFormat` / `Intl.DateTimeFormat`. `tests/launcher.test.ts` fails on a key missing
in a language, a plural without its other form, or a sentence hardcoded in the page scripts.

## Look

Every colour is a `--ui-*` token from `theme/tokens.json`, group `app`, emitted by
`tools/gen_theme.cjs` as `light-dark(<light>, <dark>)` in `launcher/src/ui/theme.css`. The app follows
the system theme until the user picks Auto / Light / Dark; the choice is saved in `localStorage`
(`eem.theme`) and applied before the first paint by `ui/theme-boot.js`. `tools/theme.test.mjs`
enforces: no colour literal, no `:root`, no literal font size and no undefined `var()` in
`launcher.css`; WCAG AA for every text pair in light and dark; motion off under
`prefers-reduced-motion`.

`node tools/launcher_shots.mjs --gallery <dir> --theme light|dark --only play,sessions [--lang en|fr]`
captures screens headlessly.

## Files

| File | Role |
|---|---|
| `launcher/src/index.ts` | HTTP service: `/api/*`, proxy to the server, static UI |
| `launcher/src/install.ts` | detect, install, update detection, uninstall, data folder |
| `launcher/src/steam.ts` | Steam, Workshop copy, launch path |
| `launcher/src/mods.ts`, `modsources.ts`, `armafind.ts` | mod scan and Arma detection |
| `launcher/src/tunnel.ts`, `winfw.ts` | cloudflared tunnel, firewall status |
| `launcher/src/logging.ts`, `report.ts`, `diagnostics.ts` | logs, problem report, diagnostics |
| `launcher/src/ui/index.html`, `launcher.js`, `console.js`, `identity.js`, `serverview.js` | the UI |
| `launcher/src/ui/boot.html` | start-up page |
| `launcher/src/ui/launcher.css`, `theme.css` (generated), `fonts/` | styles and self-hosted fonts |
| `launcher/src/ui/markdown.js` | Markdown renderer for the docs view |
| `launcher/src/i18n.js` | generated by `tools/gen_i18n.cjs`, served as `/i18n.js` |
| `app/` | the Tauri shell |
| `tests/launcher.test.ts` | end-to-end tests against a real server, including every security defence and a dead-control check (every button in `index.html` must be wired) |
| `tests/install.test.ts` | install tests against a real temp game folder |
| `tests/launcher_steam.test.ts` | Steam and Workshop logic against fake Steam trees |
