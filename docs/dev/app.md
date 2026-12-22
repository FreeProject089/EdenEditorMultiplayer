# The EEM app (internals)

Simple version: [The EEM app](../user/app.md).

!!! abstract "In short"
    `EEM.exe` is a native Rust program (`app-native/`, egui): no webview, no local web service, no Node. It finds
    Arma, picks mods, starts or attaches to this PC's server, opens a tunnel, writes the launch order and starts
    Arma into Eden.

<a id="build-it-and-run-it"></a>

## How do I build, run and test the app?

From `app-native/`, with cargo. Build `server-rs/` in release mode first: `cargo test` starts a real `eem-server`.

```bash
cd app-native
cargo run                      # debug build, opens the window
cargo build --release          # target/release/eem-app.exe
cargo test                     # unit tests, view tests, and a real server test
cargo check --target x86_64-unknown-linux-gnu
```

| Heavier test | What it does |
|---|---|
| `cargo test --test layout` | renders every page over window sizes, sidebar states, languages and themes |
| `cargo test --test shots -- --ignored` | writes screenshots to `build/app-native-shots/` |

Their environment knobs are in `app-native/README.md`. The full build is in [Build](build.md#the-eem-app).

Cargo names the program `eem-app`. The game's extension looks for `EEM.exe`: in the mod's `bin\`, in Workshop copies
of the mod, then where the installer puts it. A build the game must find has to carry that name.

<a id="what-talks-to-what"></a>

## How do the app and the game talk?

They never talk directly. They share two kinds of files: `hosting.json` (who runs this PC's server and tunnel) and the
launch intent (what the addon does once Eden opens).

```mermaid
flowchart LR
  A["EEM app"] -- "starts, owns" --> S["eem-server"]
  A -- "reads and writes" --> H[("hosting.json")]
  X["Extension in Arma"] -- "reads and writes" --> H
  A -- "writes" --> I[("intents, one file per profile")]
  X -- "reads, then deletes" --> I
  A -- "admin API over HTTP" --> S
  A -- "starts" --> G["Arma 3 via Steam"]
  A -- "starts" --> T["cloudflared"]
  T -- "outbound" --> CF["Cloudflare edge"]
```

<a id="the-process"></a>

## What happens when the app starts?

One app runs per user. In this order:

1. `EEM.exe --eem-server <args>` opens no window. It runs `eem-server` as a child in a kill-on-close job, with the
   same arguments and environment, and exits with its code. The extension uses this when the mod has no
   `bin\eem-server.exe`.
2. The single-instance check runs next. The first instance listens on a loopback port and writes it to
   `app-native.instance` in the per-user EEM folder. A second start asks the first to come to the front, then exits.
3. The window opens.

Step 1 must come before step 2. Otherwise an open app would answer for it, and the game would wait for a server that
never starts.

The server binary is `EEM_SERVER_BIN` when set, else next to the app, in its `bin\` folder, then (development)
`server-rs/target/release`. None found: error `no-server-binary`.

On exit the app saves the window position, the language and the theme. Its worker gets 3 seconds to stop what it
started.

<a id="pages-and-shortcuts"></a>

### Which pages, shortcuts and settings does the app have?

Eight pages in the sidebar, in this order (`Page::ALL` in `src/ui/mod.rs`), each with a default shortcut
(`src/ui/keys.rs`). The user can rebind every shortcut under **Keyboard** in **Settings**.

| Shortcut | Does |
|---|---|
| Ctrl+1 to Ctrl+8 | **Play**, **Sessions**, **Mods**, **Server**, **Compatibility**, **Docs**, **Settings**, **Help** |
| F5 | reads this PC again |
| Ctrl+O | opens an Arma 3 Launcher preset |
| Ctrl+Shift+C | copies the invite |

- The bottom of the sidebar is the status first, one fact per row and each state in words (`ui::rail_status`): the session (its name on its own line, wrapped on two lines then cut in the middle, Public or Private as a tag; "No session" when `model::session_line` has none), Arma 3 (running, not running, not found: the process watch) and the server (running on this PC or started by the game, from `hosting.json`'s `owner`, its port as a tag; stopped, starting, error). Each row opens the page that manages it. Under a quiet rule come the language and the one theme button, then the version and Support in small muted text. It is laid out top to bottom, so Tab goes the same way; what does not fit a short window goes behind one More cell. `cargo test --test layout rail` checks every state (`Model::RAIL_STATES`), and `rail_captures` in `app-native/tests/shots.rs` draws them.
- On a narrow window the sidebar shrinks to icons. Escape closes a dialog first, then returns an open detail to its list.
- A mod's name opens its details: beside the list on a wide window, on its own page with **Back to the mod list** on a narrow one.

| Settings section | Holds |
|---|---|
| **Appearance** | **Language**, **Theme** |
| **Eden** | **Language in Eden**, then **When Arma starts**: **Open Eden directly when Arma starts**, **Start Arma in a window**, **Bring this window back when Arma closes** |
| **Arma 3** | **Game folder** with **Detect**, **Start the game through**, **EEM copy to load** |
| **Network** | **Server port** (8090), **Shared server**, **Public address of this PC** |
| **You** | **Name shown to the others**, up to 32 characters |
| **Keyboard** | the shortcuts above |
| **Addon folders** | folders of addons the user writes or copied by hand |

<a id="files"></a>

## Where does the app keep its files?

In two folders: the per-user EEM folder and `<data>`.

| Folder | Where |
|---|---|
| per-user EEM folder | `%LOCALAPPDATA%\EEM` on Windows, else `$XDG_CONFIG_HOME/eem` or `~/.config/eem`; `EEM_HOME` replaces it |
| `<data>` | `EEM_DATA`, else `EEM\data` in the user's home folder on Windows, `$XDG_DATA_HOME/EEM/data` (`~/.local/share/EEM/data`) on Linux |
| intents | always `<the game's %LOCALAPPDATA%>\EEM\intents`, even with `EEM_HOME` set: the extension reads that exact folder. On Linux it is inside the Proton prefix ([Linux](#linux)) |

| Path | Content |
|---|---|
| `%LOCALAPPDATA%\EEM\hosting.json` | this PC's one server and tunnel, shared with the game ([Extension](extension.md#hosting)) |
| `%LOCALAPPDATA%\EEM\intents\<profile>.json` | the launch order for one Arma profile |
| `%LOCALAPPDATA%\EEM\admin.token` | the per-user admin token of the server the app starts |
| `%LOCALAPPDATA%\EEM\tools\cloudflared.exe` | the tunnel program, downloaded on request only |
| `%LOCALAPPDATA%\EEM\tools\cloudflared.sha256.json` | the app's cache of cloudflared hashes |
| `<data>\launcher-settings.json` | Arma folder, saved servers, network settings |
| `<data>\launcher-identity.json`, `launcher-mods.json` | the player's name and colour, the mod selection |
| `<data>\app-native.json` | window, language, theme, shortcuts, the Play page's last choices |
| `<data>\admin-remote.json` | one remote server address and token, only when the user ticks the box to remember it |
| `<data>\lan-server\` | the data folder of the server the app starts |
| `<data>\launches.log`, `launch-intents.log` | each game start, and each intent written (no secrets: the intent log drops `code` and `ticket`) |

Files named `launcher-*` are the 0.6 app's names, kept so switching apps loses no settings.

<a id="one-server-per-pc"></a>

## How does the app start this PC's server?

It reuses a running one when it can, else starts its own on port 8090. The app and the game follow the same
`hosting.json` rules (format in [Extension](extension.md#hosting)).

| Situation | What the app does |
|---|---|
| The game or another app runs a server | attaches with its real port and token file; never stops it |
| An EEM server answers on the port, unrecorded | attaches to it |
| Another program holds the port | tries the next ports up to +10 and says so; all taken: `lan-no-free-port` |
| A stale record (owner gone, server silent) | clears it |

A port is free when both `127.0.0.1` and `0.0.0.0` can be bound. The port shown, shared, health-checked and written
into the intent is the one actually bound.

The child runs `--lan --port N --data <data>/lan-server`. Its admin token goes in `EEM_ADMIN_TOKEN`, never on the
command line. When it is started for the app's own tunnel (hosting through the internet tunnel, or opening the tunnel from the Server page), it
also gets `EEM_TUNNEL=cloudflared`, and only then believes cloudflared's `cf-*` headers. The server reads it once: a
tunnel opened on a server already running without it works, but all its clients share one rate-limit key until the
server restarts.

### Which admin token does the local server get?

`admin.token` in the per-user EEM folder, created with 48 hex characters on first use. A server the app starts always
has one.

If that file cannot be written, the server gets a token only this process knows, and nobody else can adopt it.

The local token is sent only to `http://127.0.0.1:<port>`. To administer another server, the Sessions page asks for
that server's own token or a join code.

A server the game started is adopted with the game's token: the file `hosting.json` names as `tokenFile`
(`local-server.token`), never the app's own `admin.token` (`server::pick_token`). Stopping such a server ends the
`eem-server` process listening on its port, after a confirmation; the process name is checked first, and on Linux the
app cannot find that process and says so.

### What happens when the admin key changes?

The server makes a new admin key on `POST /admin/api/admin-key` (owner only, one a minute) and rewrites every key file
that held the old one. Every `admin::Conn` of the process asks `admin::key_now` for the key it sends, so one new key
reaches the Server page, the Sessions page and the worker's refresh at once (`admin::key_replaced`).

A key made elsewhere (another console, the game) shows as `403 admin-denied` on a loopback server. Only that answer
starts a re-read: the app reads the key files once (`admin::local_key_files`: the `tokenFile` of `hosting.json` for that
port, then `admin.token`), retries with a key that differs, and records it. When no file holds a newer key, the key is
marked stale and is not sent again (each refusal costs a step of the server's backoff, then a `429` even for the right
key); the call fails with `admin::KEY_STALE` and the page says what to do. A new sign-in clears the mark. Account and
pass keys (`eema_`, `eemp_`) and remote servers are never swapped for this PC's key.

<a id="firewall"></a>

### Why does Windows ask about the firewall?

Because the server listens on the network. EEM adds no firewall rule and never asks for elevation.

- The first time, Windows shows its own dialog naming `eem-server.exe`.
- No dialog usually means an earlier Cancel wrote a block rule.
- The app reads the firewall policy with `reg.exe` (read only) to tell which case it is.
- Its fix text explains how to allow `eem-server` on private networks in Windows' own settings.

<a id="internet-tunnel"></a>

### How does the internet tunnel work?

`core/tunnel.rs` runs a cloudflared quick tunnel to the local server's port. cloudflared connects outward, so nobody
opens a port.

1. The pin (version, official URL, SHA-256) is read from `setup\cloudflared.json` next to `EEM.exe`, else, in a
   development checkout, from `installer/bi/setup/cloudflared.json`. Change its three fields together.
2. cloudflared is downloaded only on an explicit click, only from GitHub's hosts.
3. The SHA-256 is checked after the download and before every start. A copy that does not match never runs.
4. The app runs `cloudflared tunnel --no-autoupdate --url http://127.0.0.1:<port>`.
5. The `trycloudflare.com` line in its output gives the `wss://` address. None within 45 seconds is a failure.

The extension reads the pin from the same `setup\` folder ([Extension](extension.md#cloudflared)), so one copy serves
both. The app stops only a tunnel it started. A tunnel the game started is shown and left alone.

<a id="launching-the-game"></a>

## How does the app start the game?

It writes a launch order, then starts Arma through Steam with `-applaunch 107410 -noLauncher`. Steam keeps the overlay
and Workshop updates; without Steam, the game starts directly.

The launch order is one file per Arma profile, `%LOCALAPPDATA%\EEM\intents\<profile>.json` (`default.json` when no
profile is named).

- It is written atomically and expires after 15 minutes.
- The addon reads its own file, then `default.json`, and deletes what it opened.
- A mission the addon's whitelist would drop (`fn_intentParse.sqf`) is not written.
- It is the contract of AGENTS.md 4.25: a field written by one side and read by the other is tested on both sides.

Before the order is written:

- the mods the selected ones need are added from what is installed, and a launch that lacks one is refused with its
  name and Workshop page, unless the user picks **Start anyway** (`core/deps.rs`, below);
- a host order must name a server that answers on its loopback port (`intent::server_up`). An old setting once gave
  the game `ws://127.0.0.1:8091` with nothing behind it.

If Arma already runs and this app started it with the same `-mod=` value (`last-launch.json` in the data folder), the
order is written and nothing is started: the open Eden picks it up within 5 s (`fn_intentPoll.sqf`). An Arma started
by hand, or with other mods, is not guessed at; the user is asked to close it.

While the game starts, Play shows the launch's steps under its start button (`core/progress.rs`). Each comes from a
signal this PC has, never from a timer:

| Step | Done when |
|---|---|
| Arma is running | the game's process is seen (checked every 4.5 s) |
| The game read the launch order | the order file is gone: the extension deletes it as it reads it |
| You are in the session | this PC's server lists the player connected in the session the order named |

The last step is shown as not visible from here when the session is on another server, and playing alone has only
the first two. A step that takes long (90 s for Arma, 3 minutes for the order) adds a line saying where to look.

The host form's Public or Private choice is kept with the Play page's other choices (`play.visibility` in
`app-native.json`, public by default as in the game) and written to the order as `visibility`, the field the addon
reads (`fn_intentParse.sqf`). The game's own choice stays in its profile (`EEM_hostVisibility`): the app does not
write there.

Extra game flags come from a closed list in `core/launch.rs`. Anything else, `-useBE` and `-beservice` included, is
dropped and reported.

Which EEM copy goes first on `-mod=` is `game::choose_eem`: `find_copies` lists every copy once (the Workshop item in
each Steam library and behind `!Workshop` links, the `@EEM` of every Arma folder found, and the copy the exe sits in,
at its root or under `bin\`), then `pick_copy` takes the highest `versionStr` read from each `eem.pbo` (never folder
dates; an unreadable version ranks last, a tie goes to the Workshop copy, a copy without `EEM_x64.dll` only wins when
none has one). The setting `eemCopy: "local"` takes a local copy instead: `eemLocal` (a folder, set from Play's pick
when there are two) while it exists, else the newest local one. `EemNote` carries what must be said: a newer copy
found, an unreadable version beside a readable one, a picked folder gone, no local copy at all. Play shows it beside
the start button whenever there is a choice, and `start_arma` puts it in the launch toast and the app log, from its own
scan at launch time. The other copies never reach the line: `mods::mod_arg`, `add_required` and `add_dependencies`
skip every folder holding `eem.pbo` (`launch::tests::the_launch_line_carries_the_chosen_copy_only`).

??? info "Launch order fields"
    | Field | When |
    |---|---|
    | `v` (1), `role`, `name`, `color`, `autoEden`, `world`, `instance` (`main` or `second`), `lang`, `createdAt`, `expiresAt` | always |
    | `serverUrl`, then `sessionId` and `code` when set | host and join |
    | `edenOnly: true` | solo |
    | `title`, `visibility`, `maxPlayers` | host |
    | `mission`, `missionProfile` | host or solo, when the addon's whitelist accepts them |
    | `ticket` | when set |
    | `allowInit`, `enforceMods`, `requiredMods` (`[{name, workshopId}]`, the names and ids the addon's whitelist keeps) | host |
    | `creatorToken`, `seat` (`{clientId, resumeToken}`) | join, only into the session the app imported with a host seat kept for it (same `sessionId`) |
    | `invite` | join, when the pasted invite carries a list invite (`eeml_` and 64 hex, found by `access::invite_in`); the game sends it in its `session.join` |

    Field order is part of the contract: a test pins it byte for byte against the Node writer. `launch-intents.log`
    keeps every field except `code`, `ticket`, `seat`, `invite` and any token.

Before anything is written, the whole command line is measured as Windows will see it (`launch::command_line_len`, with std's quoting, the Steam `-applaunch` form included). Past 32766 characters, about 430 Workshop mods, the launch is refused with the count (`app.launch.tooLong`): `CreateProcess` would fail or cut the `-mod=` list.

??? info "Allowed extra game flags"
    `-noSplash`, `-skipIntro`, `-noPause`, `-noPauseAudio`, `-window`, `-showScriptErrors`, `-noLogs`, `-editor`,
    `-enableHT`, `-hugePages`. Arma loads code from `-mod=`, `-init=`, `-par=` and `-config=`, which is why the list
    is closed.

<a id="mods-terrains-and-missions"></a>

## How does the app find mods, terrains and missions?

It reads every source Arma uses. A view picks a mod by key and a mission by id, never by path.

| What | Where it reads |
|---|---|
| Mods | `@` folders in the game folder, the `!Workshop` links, every Steam library, the Arma 3 Launcher files |
| Presets | Arma 3 Launcher presets, read and written (`core/preset.rs`) |
| Terrains | the official ones, Creator DLC folders, `@` folders, then every discovered mod: one row per world, with the providing mod's key |
| Missions | `missions`, `mpmissions` and the game's `MPMissions`, `.pbo` included (`core/missions.rs`); the terrain comes from the folder suffix |
| Compatibility | the addons index (`core/compat.rs`); `https` links only, the Steam link on `steamcommunity.com` or `github.com`, source links on `github.com` only |

### What does a mod's details panel read?

`core/moddetail.rs` reads:

- `mod.cpp` and `meta.cpp`;
- the PBO headers and root configs, rapified or text (`core/pbo.rs`);
- the `.bisign` files and the keys folder;
- Steam's `appworkshop_107410.acf`, for the update state.

**Needs** comes from `core/deps.rs`. The data source is the `CfgPatches` of every config in every PBO, root and
sub-folders alike, because Arma reads a `config.bin` or `config.cpp` at any depth:

- a patch required by a mod and declared by an installed mod gives that mod;
- a required patch nobody here declares is named by a short prefix table (`cba_` is CBA_A3, `cup_terrains_` and
  `castructures` are CUP Terrains - Core...), else shown by its patch name with a Workshop search;
- vanilla patches (`A3_*`, Creator DLC folders) are never "missing";
- a `CfgPatches` class with `skipWhenMissingDependencies` does not count, since Arma skips it.

Limits: a compressed (packed) config is not read, and the prefix table only knows the common packs.

The picture is the `.paa` or `.png` that `mod.cpp` names, decoded by `core/paa.rs`: DXT1 and DXT5 (LZO included), and
the 16-bit ARGB1555, ARGB4444 and AI88 formats (LZSS included). Steam's own preview image is not in the mod folder, so
it is not used.

<a id="sessions"></a>

## How does the Sessions page talk to a server?

Through the server's admin API, the same one the web console in `console/` uses (`core/admin.rs`, drawn by
`ui/admin_view.rs`).

- It signs in with `x-eem-admin`, or a join code in `x-eem-code`. With a code, the seat the app reserved in that
  session at its import goes along (`x-eem-client`, `x-eem-token`; `Auth::Member`, also for exports): from another
  machine, a locked or listed session reads only beside a seat, and the code alone gets 403 `session-locked`,
  `not-listed` or `server-locked`, said as such (`access::read_err_key`).
- It reads branches, commits, activity and members.
- It merges with per-entity or per-kind choices.
- A restore that would shrink the scene asks for an explicit confirmation.

Each view keeps one request in flight. A refresh asked meanwhile runs after it, and an action shows as done only when
the server confirms it (AGENTS.md 4.23).

The session list refreshes itself every 5 s while it is shown. Each row carries the host, visibility, players, terrain,
age and the session's required mods matched against this PC. **Join** sends the server's ws address and code as an
invite to the Play page's join path.

**Copies** (in **Versions**) are plain downloads written where the user chooses:

| Copy | Route |
|---|---|
| Mission (.sqm) | `GET /admin/api/export?sessionId=&format=sqm` |
| History (page) | `GET /v1/session/<id>/export?format=html` (admin token) |
| Backup (.json) | `GET /v1/session/<id>/export?format=json` (admin token; `POST /v1/session/import` takes it back) |

Import session (`core/session_file.rs`, `ui/admin_view.rs`) reads the file locally first (kind, size, mods), then asks the server's own reading (`POST /v1/session/import/inspect`) for the preview when `/v1/health` lists `sessionImport`. It sends to `POST /v1/session/import`, the route open to everyone, with the admin token when the app has it (the token alone may keep the file's session id). A new session is sent with a fresh `clientId` and the player's name: the server keeps the host seat for that id and answers its `resumeToken`, and the app hands both to the game in the next join order (`seat`, with the `creatorToken`). Replace sends `replace: true` and the session id, with the admin token or that kept seat; the answer's `previous` names the trash folder. When the file is on another terrain, the confirm button names it and the body adds `changeWorld: true`; it stays disabled when `/v1/health` does not list `importWorld`. Seats are kept in memory only: after a restart of the app, Join on that session is a plain join. An older server without `sessionImport` gets `POST /admin/api/import` (admin token only, never a replace). Every error code of the import routes has its own sentence (`import_err_text`).

A host's script sharing and required mods are not in the game's `session.create`. The app sends them with
`POST /admin/api/session/settings` once the new session appears in `hosting.json` and on the server (ten minutes at
most).

The creator token that `POST /v1/session` answers is dropped on read. The
answers it is tested against are in `tests/fixtures/console_api.json`.

### What do the console blocks on the Server and Sessions pages call?

`core/console.rs` reads the answers and builds the bodies; `ui/srv_admin.rs` draws the Server page's blocks with the
local server's `Conn` (handed over by the worker, `Msg::LocalConn`). Each block shows the server's answer, never what
was typed.

| Block | Route |
|---|---|
| Who the key is | `GET /admin/api/me` (a 404: an older server, the blocks stay hidden) |
| Limits | `GET`, then `POST /admin/api/server/settings` with only the changed keys |
| Reset server settings | `POST /admin/api/server/reset` `{confirm:true}` (owner) |
| New admin key | `POST /admin/api/admin-key` `{confirm:true}` (owner) |
| People who can administer | `GET`, `POST /admin/api/accounts` (create, disable, enable, role, reissue, delete; owner) |
| Rename a session | `POST /admin/api/session/settings` `{sessionId, settings:{title}}` |
| A member's mark, Forget | `GET /admin/api/people?sessionId=`, `POST /admin/api/people` `{action:"forget"}` (admin key) |
| Who may come in (server) | `GET /admin/api/server/allow`; the switches through `POST /admin/api/server/settings` `{locked}` or `{allowList}`; `POST /admin/api/server/allow` `{action: add, remove, invite, revoke, personId}` (admin) |
| Who may come in (a session) | `GET`, `POST /admin/api/session/allow?sessionId=`; the switches through `POST /admin/api/session/settings` |
| People to add from | `GET /admin/api/people` (admin key), those whose game proved its identity |

An invite link is `<base>/admin/#invite=<code>`: the tunnel's address when there is one, else this PC's first network
address, never `127.0.0.1` unless nothing else exists (the page says which). **Manage in the console** opens
`<server>/admin/#sessions/<id>/members` with no key in the address. A new key and an invite live only in their own
fields (`console::Secret` hides them from `Debug`), never in a note, a toast, the log or the settings; the report test
`console_keys_and_links_never_reach_a_report` proves the report scrubs them anyway. `app-native/tests/console_real.rs` runs all of
it against the real server.

The lock and list blocks show only when the server lists the features `lock` and `allowList` (`access::supported`).
`core/access.rs` reads the answers and builds the bodies; `ui/access_view.rs` is the one block both pages draw, with
the questions that say who still gets in, and the extra one before a list goes on with nobody on it. What a role is
offered comes from `/admin/api/me` (`access::offers`): owner and admin everything; a moderator turns a switch on, takes
people off and withdraws invites, never more (the server answers 403 `not-allowed`, said as
`app.access.err.notAllowed`); a session's host opens and closes its own session, by invite only. A list invite lives
in `allow_invite` (shown once, a `Secret`), never in a note, the log or the settings. Each refusal code has its words
(`access::err_key`, `list_err_key`, `create_err_key`): `not-listed`, `server-locked`, `session-locked`, `allow-full`,
`not-verified`, `unknown-client`, `unknown-person`, `people-full`, `rate-limited`.

Before Arma starts, a join reads the flags of `POST /v1/join` (`locked`, `allowList`, `serverLocked`,
`serverAllowList`) and asks first when they would turn the player away (`access::join_warning`): **Join anyway** goes
ahead, since only the server knows a member's seat. A seat the app reserved skips the question, and goes with the
check (`clientId`, `resumeToken`), as does a list invite pasted with the address: a gated session answers its `code`
empty to anyone else, and the app keeps the code it was given. The list's mark comes
from the rows' `locked` and `allowList` (overview, else lobby), or from the session's own list once it is loaded.
`console_real.rs` checks against the real server that a stranger from another machine (through the tunnel's
headers) is refused by each switch with the code the app has words for, that an invite is shown once and lets one
person in once, that a moderator is not offered Add, and that a locked session's code reads only beside the app's seat.

<a id="problem-report"></a>

## What goes in the problem report?

What `core/report.rs` plans before anything is written: what the zip will contain, what it never contains, the size of
each file. The work is done by `eem_common::report`, with the extension's rules (schema in
[Diagnostics](diagnostics.md)). The list shown before **Create the report** is `eem_common::report::plan`, which walks the same
entries as the build, down to the files the report writes itself (`README.txt`, `REDACTION.txt`, `manifest.json`), so
the two cannot drift: a test builds a real report in a temp folder and compares the rows with the zip's entries.

- It carries the app's own log, `eem-app.log` in the data folder (`core/applog.rs`: starts, launches, errors shown to
  the user; 1 MB, then `eem-app.log.1`), as `logs/app.log`. The 0.6 launcher's `eem-launcher.log`, if still there,
  goes in as `logs/launcher-0.6.log`.
- The manifest's `tz` is this PC's offset (`sys::utc_offset_min`).
- It opens from Help and from the link under any error.
- Token files and `admin-remote.json` are never candidates.
- Nothing is uploaded, and Arma does not need to be running.

`eem-common` (at the repository root) compiles the server's `json.rs` and `crypto.rs` a second time for the app. Both
sides parse JSON and compute SHA-256 with the same code.

<a id="updates"></a>

## How does the app check for updates?

Only when the user clicks **Check for updates** in **Help**. `core/update.rs` sends one request to
`api.github.com` for the latest release, then decides what it may do.

| This PC has | The app |
|---|---|
| a Workshop copy, older | says Steam updates it; never touches it |
| a local `@EEM` folder, older, on Windows | offers **Update the mod**, when the conditions below hold |
| only an older app | opens the release page: the installer is there |
| nothing newer | says so |

**Update the mod** is offered only when the release has `EEM-<v>.zip` and a SHA-256 for it, taken from, best first:

1. GitHub's own `sha256:` digest of the asset;
2. `EEM-<v>.zip.sha256`;
3. `SHA256SUMS`, one `<hex>  <name>` or `<hex> *<name>` line per file.

The release tools write and check these files: [Release](release.md#which-hash-does-the-apps-update-need).

### What does the mod update verify before it replaces anything?

The hash, the zip and the version, then it swaps folders so one complete `@EEM` is always in place.

- The zip must match the SHA-256, or it is deleted and nothing changes.
- Every entry is checked (CRC, sizes, count, and the name rules of `eem_common::names`: no `..`, no absolute path, no
  Windows device name such as `NUL`, no trailing dot or space, no two names that are one file once case is folded)
  before one file is written.
- The new `@EEM` must hold `eem.pbo` under `addons`, of the announced version: a version that cannot be read is
  refused too.
- Arma must be closed, asked again just before the swap. The old folder moves aside and comes back if the new one cannot take its place.
- Downloads come only from `github.com` and GitHub's asset hosts, at most 256 MB.

### What does the updater never do?

- It never checks on its own, at start or on a timer.
- It never runs a downloaded file, and never replaces `EEM.exe` itself.
- It never updates a Workshop copy, nor a folder the app itself runs from.
- It never installs a release that publishes no SHA-256 for the zip. The hash proves the file arrived whole and is
  the one published with the release, not who published it.
- Off Windows it only opens the release page.

<a id="language-look-and-layout"></a>

## Where do labels, colours, fonts and layout come from?

From generated files and constants. Do not edit `src/gen/` by hand.

| What | Source |
|---|---|
| Labels | `i18n/strings.json`, through `app-native/src/gen/i18n.rs` (`node tools/gen_i18n.cjs`); a missing key falls back to English |
| Colours | `theme/tokens.json`, through `app-native/src/gen/theme.rs` (`node tools/gen_theme.cjs`) |
| Layout breakpoints | constants in `src/ui/layout.rs`; their table, the navigation map and the layout test's rules are in `app-native/README.md` |
| Minimum window | 720 by 600 |
| Offline guides | `app-native/src/gen/docs.rs`, written by `node tools/gen_app_docs.cjs` ([below](#embedded-guides)) |
| Windows icon | `build.rs` embeds `assets/icon/eem.ico` |
| Fonts | read from the system, never shipped: Segoe UI on Windows, Noto Sans then DejaVu Sans on Linux; with none of them, egui's built-in face (`src/ui/style.rs`) |

`src/core/markdown.rs` reads the Markdown subset the guides use, and a test parses every guide.

<a id="embedded-guides"></a>

### How do the site's guides get into the app?

`node tools/gen_app_docs.cjs` writes `app-native/src/gen/docs.rs` from the `nav` of `mkdocs.yml`. The **Docs** page
then shows the site's own `docs/user` pages, compiled in with `include_str!`.

- Pages, order and section titles follow the site's nav; French titles come from its `nav_translations`.
- A page without a `.fr.md` shows the English text in French. A page the nav does not list is not embedded.
- `--check` fails when the file is stale; `tools\check.bat` runs it. Run the generator after changing the nav.

### Why do Chinese, Japanese or Korean show boxes?

No system CJK font was found. The app ships none: it loads one on a thread after the first frame, and logs a line when
none exists.

| Script | Fonts tried, in order |
|---|---|
| Japanese | `YuGothM.ttc`, `meiryo.ttc`, `msgothic.ttc`, `NotoSansCJK-Regular.ttc` |
| Korean | `malgun.ttf`, `NotoSansCJK-Regular.ttc` |
| Chinese (simplified) | `msyh.ttc`, `simsun.ttc`, `NotoSansCJK-Regular.ttc` |

<a id="linux"></a>

## What does the app do differently on Linux?

It hosts and manages a server, but does not start Arma yet: **Play** shows `app.play.noArmaPlatform` and its launch
is blocked (`platform_arma`, `src/ui/model.rs`). The internet tunnel is Windows only.

| Feature | Linux |
|---|---|
| Steam folders | `~/.steam/steam`, `~/.local/share/Steam`, Flatpak (`~/.var/app/com.valvesoftware.Steam/...`), Snap |
| Starting Arma (code kept for later) | through Steam only (`steam -applaunch 107410 ...`, the Flatpak export, or `steam.sh`), never the exe |
| `-mod=` paths outside the game folder | written `Z:\home\...` (Proton maps Z: to `/`) |
| "Arma is running" | a process whose command line names `arma3_x64.exe` (Wine and Proton's wrapper) |
| Internet tunnel | unavailable: the cloudflared pin names the Windows build |
| File dialogs | zenity, else kdialog; with neither, the dialog acts as cancelled |
| Firewall check | none |
| Fonts | Noto Sans, else DejaVu Sans; with neither, egui's built-in face. The layout test measures that face, then the same wider than DejaVu Sans Bold, so the layout holds with any of them |
| Single instance | the same loopback port file as on Windows |

### Where does the Linux app keep its files?

| What | Linux path |
|---|---|
| Settings, mods list, logs (`<data>`) | `$XDG_DATA_HOME/EEM/data` (`~/.local/share/EEM/data`); `EEM_DATA` wins |
| `hosting.json`, problem reports | `~/.local/share/EEM` |
| `admin.token`, `app-native.instance` | `$XDG_CONFIG_HOME/eem` (`~/.config/eem`); `EEM_HOME` wins |
| Launch orders, the game's RPT files | the Proton prefix (below) |

### Why does the launch order go into the Proton prefix?

The extension is a Windows DLL running in Proton, so it reads the prefix's `%LOCALAPPDATA%`:
`<Steam library>/steamapps/compatdata/107410/pfx/drive_c/users/steamuser/AppData/Local`.

- The app writes `EEM/intents/<profile>.json` there (`paths::game_local_app_data`, `game::proton_local_app_data`). The library holding Arma wins.
- Until Proton has made the prefix (Arma never started from Steam), a launch is refused with "start Arma 3 once from Steam first".

### Why is `hosting.json` not shared with the game on Linux?

Because the extension would judge the app's server dead. It clears an owner whose pid is dead, and from inside Wine
it cannot see a Linux pid. The file's `tokenFile` would also be a Linux path to a Windows DLL.

So the game does not see the app as the owner. Its `server.start` finds an EEM answering on the port and attaches
to it as `other`, without the app's token file.

### How is the Linux app built?

`node tools/linux_app.cjs build`, in Docker on `rust:1.96-bullseye` (Debian 11, glibc 2.31), so it runs on any newer
distribution.

- `tools/build_rust.cjs` calls it and reports "NOT BUILT" when Docker is not running; `--skip-linux-app` leaves it out.
- CI builds it too: `.github/workflows/linux.yml`.
- It ships as `eem-app-<version>-linux-x64.tar.gz`: app, server, command line, `install-app.sh`.
- No crate was added. The binary loads OpenGL, X11 or Wayland and libxkbcommon at run time.

<a id="dependencies"></a>

## Which crates does the app use?

A short list, because each crate ships in every player's download. `node security/deps.mjs` fails the security gate on
any other crate (AGENTS.md rule 3).

| Crate | Why |
|---|---|
| `eframe` (egui, glow, winit, accesskit) | the window and the UI, with screen-reader support, without a webview |
| `miniz_oxide` | deflate for the report zip, inflate for the PNG logo |
| `windows-sys` (Windows only) | job objects, WinHTTP, registry, file dialogs, process checks, the clipboard and the time zone |
| `eem-common` (in this repository) | JSON, SHA-256 and the problem report, shared with the server's code |
| `egui_kittest`, `image` (tests only) | offscreen rendering and PNG output for the screenshots |

### How does copy and paste work without eframe's clipboard?

eframe is built without its `clipboard` feature (it would pull in more crates). `ui/clip.rs` hooks
`App::raw_input_hook` and `App::output_hook`: copies go to the system clipboard (`core/clip.rs`: Win32 on Windows;
`wl-copy`, `xclip` or `xsel` on Linux), and Ctrl+V reads it. On a Linux PC without any of those tools, text copies
only inside the app.

### What does "Import an addon" do?

`core/addon_import.rs` copies a local folder, or the mod folder found in a zip, into `EEM_HOME\addons`, after checking
that a PBO in its `addons` declares `CfgEEMCompat` and that no zip name leaves its folder. Imported addons are listed as
not official and never put on the `-mod=` line by the import. Downloading an addon from a URL is not supported.

The folder is a contract with the Eden panel, which adds addons the same way:

| What | Rule |
|---|---|
| Where | `EEM_HOME\addons\@<Name>` (`EEM_HOME` defaults to `%LOCALAPPDATA%\EEM`). The game always uses `%LOCALAPPDATA%\EEM\addons`, so when `EEM_HOME` moves the app's folder both are listed (`addon_import::addon_roots`). Every folder directly inside is listed, whoever put it there; names starting with `.` (`.zips`, `.import-<hex>`), links and junctions are skipped |
| Name | `@` and the source folder's (or zip's mod folder's) name, letters, digits, `_ - .` kept, anything else `_`, 60 characters at most, `@addon` when nothing is left |
| An EEM addon | `addons\*.pbo` with one PBO whose root config (`config.cpp` or `config.bin`, not compressed) declares `CfgEEMCompat`; a folder holding `eem.pbo` is EEM itself and refused |
| Manifest | `addon.json` at the root, optional: `name` (80), `version` (20), `id` (40), `authors` (8 x 60), `target` (80), `workshopId` (digits), `url` or `steamUrl` (steamcommunity.com, github.com), `source`, `modSource` (github.com), `role` (`editor`, `content`), `tier` (1-3), `status`, `notes` (`{ en, fr }`), `minEem`, `carriesCode`. Without it: `meta.cpp` `name` and `publishedid`, else the folder name |
| Caps | a folder: 20,000 files, 2 GB; a zip: 512 MB, 20,000 entries, 1 GB unpacked; links inside a folder are skipped |
| Refusals | `ImportErr::code()` gives the game's words: `not-found`, `not-addon`, `is-eem`, `too-large`, `bad-zip` (unreadable), `unsafe-name` (a zip name with `..`, `\`, `:`, a leading `/`, a Windows device name such as `NUL`, a trailing dot or space, or two names that are one file once case is folded: `eem_common::names`, shared with the update and checked against `tests/fixtures/entry_names.json`), `exists` (that `@Name` is already there), `link` (the item or its `addons\` is a link or junction), `io`; the app log carries the code, the Mods page the sentence (keys `app.addons.err.*`). The game's `bad-name` never applies to an import, whose names are rewritten. A drop that is neither a folder, a zip nor a preset: `kind` |
| On or off | the addon's mod line in the app's mod list (`launcher-mods.json` in the data folder), like any mod: never switched on by the import |

`ui/mod.rs` `route_drops` sorts files dropped on the window (folders and zips are imported, the first preset opens for
review, the rest is refused with its reason); the Mods page lists the result of each.

<a id="source-map"></a>

## Where is each part in the source?

Paths are relative to `app-native/`.

| Path | Role |
|---|---|
| `src/main.rs` | entry point, server pass-through, single instance, window |
| `src/core/server.rs`, `hosting.rs`, `tunnel.rs`, `net.rs` | the local server, `hosting.json`, cloudflared, HTTP and ports |
| `src/core/session_file.rs` | Export session / Import session: reading the server's history archive, the warnings before an import, the request and its answer |
| `src/core/intent.rs`, `launch.rs`, `game.rs`, `progress.rs` | the launch order, the command line, finding and starting Arma, the launch steps |
| `src/core/mods.rs`, `moddetail.rs`, `preset.rs`, `pbo.rs`, `paa.rs`, `deps.rs` | mods, presets, what is inside them and what they need |
| `src/core/addon_import.rs`, `applog.rs`, `clip.rs` | imported addons, the app's log, the clipboard |
| `src/core/missions.rs`, `compat.rs`, `docs.rs`, `markdown.rs` | missions, compatibility, the embedded guides |
| `src/core/admin.rs`, `report.rs`, `settings.rs`, `paths.rs`, `update.rs` | admin API, problem report, settings, where files live, the update check |
| `src/core/access.rs`, `src/ui/access_view.rs` | who may come in: the lock and the lists of the server and of a session, the join question |
| `src/ui/` | the pages, the layout and the worker thread (`jobs.rs`) |
| `app-native/tests/layout.rs`, `app-native/tests/shots.rs`, `app-native/tests/lan_real.rs` | layout matrix, screenshots, a real server started and stopped |

<a id="the-old-app-while-it-still-ships"></a>
<a id="the-old-app-06"></a>
<a id="what-is-the-old-app-06-in-launcher-and-app"></a>

## What happened to the old app (0.6)?

It was removed from the repository in 0.7.0, after the native app replaced it. It was a Node service with a web UI
inside a Tauri window (`launcher/` and `app/`), and it needed WebView2. Its history stays in git.

Its tests went with it. What the native app does is tested by `cargo test` in `app-native`; the old service's web
defences (Host, Origin, CSRF token) have no counterpart, because the native app serves nothing.
