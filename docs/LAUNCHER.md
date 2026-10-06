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

### Network modes (Settings > Network)

| Mode | Server | Intent `serverUrl` |
|---|---|---|
| Local only | the one given by `--server` (default `http://127.0.0.1:8090`) | that URL |
| Host (LAN / Internet) | the launcher starts `node server/src/index.ts --lan --port N` as a managed child (admin token in the environment, not argv); stopped when you leave the mode or the launcher exits | `http://127.0.0.1:N` for you; the **addresses to share** are listed (`http://<ip>:N`) with the `netsh` firewall rule to run yourself |
| Remote server | a URL you type; **Test** probes `GET /health` | that URL (http or https) |

Friends join a host by choosing *Remote server* and typing the address you give
them. Routes: `GET /api/net`, `POST /api/net/lan {action:start|stop}`,
`POST /api/net/probe {url}`, `POST /api/settings {netMode, remoteUrl, lanPort,
autoEden}`. Every UI request has a time limit and ends in a visible error.

### Saved servers (Settings > Network)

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

Probing only ever targets a stored favourite by id: a URL in the request body is ignored, so the
route cannot be used to scan other hosts. Typing a URL by hand in the "Remote server" field detaches
the active favourite. Setup guide for the server side: `docs/DEDICATED.md`.

### Two games on one PC (testing)

Settings > Network > Advanced > *Launch a second instance*: starts another Arma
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
| Play | pre-flight checklist (Arma found, @EEM current, extension in @EEM, BattlEye off, server reachable, mods resolved, each with its fix), mode (Eden solo / Host / Join), the amber PLAY stamp, recent sessions (remembered in `localStorage`, joined from this launcher only) |
| Sessions | lobby map sheets: the title leads, the terrain (and its DLC) is a small kicker above it (empty when unknown, never printed as "unknown"), seats as one segmented bar with a `2/16` count on the same line, a `VERROUILLÉ` stamp pinned to the corner, the required-mod checklist against the mods found locally, and a `Rejoindre` call to action so the card says what a click does |
| Console | branches as a metro line (main trunk, forks at their base revision, stations from the activity log coloured by author, snapshot flags), activity timeline with an author-colour edge, presence, clients, tables. With no session picked (or no admin token) the panels collapse into ONE empty state; only the listening Eden clients card stays |
| Mods | two-column drawing board (available / on the command line) over every mod source, search and local/workshop filter, live `-mod=` line with Copy. Every row shows source and size. The list scrolls inside its sheet and the `-mod=` strip is sticky |
| Setup | install and settings form sheets; the destructive action is an outline button, apart from the primary |
| Logs | field-notes tabs: launcher, server, Arma RPT. The launcher and server lines are parsed into time / level / event columns with the other fields muted on the same line; the Arma report keeps its text with the clock in the gutter |
| Docs | list + full-text search on the left, rendered Markdown on the right (a table with an empty header row renders without a header bar) |
| About | versions from `/api/version`, stamp legend, licences |

The top strip shows a server dot, round-trip latency with a sparkline of the last
30 polls, the last revision seen in the Console, the mod state, and the `-mod=`
line, which copies on click. It shares the content column's edges at any window
width. The URL hash still selects a view (`#docs`, `#mods`, `#git`, `#admin`,
`#credits`, ...).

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
on the left, every tab has a tooltip, and the join card and the host form move above
the lobby list) and has no horizontal scroll at 1024 px.

**One palette in the stylesheet.** `theme.css` no longer emits the olive palette of
the Eden dialog (`--accent`, `--bg-*`, `--fg-*`, `--ok`...). It is generated into
`fn_themeColor.sqf` for the dialog and nothing in the launcher read it; a second
palette one wrong `var()` away from being wired in was worse than none.

**Screenshots** of every screen at 1024x768, 1440x900 and 1920x1080, plus the states
(host and join mode, host form open, empty lobby list, session console, hover and
focus) are in `docs/img/launcher-*.png`.

The Play pre-flight shows a translated headline on each failing row (the server's
English text stays in the tooltip), an inline Install button on the @EEM and
extension rows, and the stamp turns amber when the server is up but a check fails.
`launcher-play-serverdown-1024x768.png` is the server-unreachable state.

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
every `button()` made in script is given a handler. The console relay is tested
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
