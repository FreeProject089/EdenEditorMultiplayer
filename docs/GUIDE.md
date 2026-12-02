# User guide

This guide describes what EEM adds to Arma 3 and to the Eden editor. To install EEM and run a first session,
read [Getting started](GETTING_STARTED.md).

## The EEM panel

The EEM panel is docked flush to the left edge of the screen, right of Eden's left panel, from under Eden's
toolbar down to its status bar. It never covers the toolbar, the mission tabs or the **Play** button, at any screen
ratio or interface size.

- **Ctrl+Shift+E** shows or hides it. The EEM button of Eden's toolbar does the same.
- **Settings** > **Side** docks it on the right instead, just left of Eden's right panel.
- The **«** button folds it to a thin tab on the same edge; the tab keeps the state dot, and **»** unfolds it.

From top to bottom:

- The header: the EEM logo, a coloured dot and one word for the state (**Offline**, **Online**, **In session**, **Server down**, **Working** or **Other map**), the number of people here and the fold button.
- One sentence for the state, and one for the next step. A failure names the address that was tried and how to fix it.
- One main action. Out of a session: **Host session**, with **Join by invite** under it. In a session: **Copy invite**, with the quick buttons under it.
- One row of tabs, then the tab's content in short sections. Buttons a state cannot use are hidden, not greyed.
- The footer: the last message, then **EEM app**, **Help** and **Settings**.

The quick buttons, shown only in a session:

| Button | What it does |
|---|---|
| **Copy** | Work on your own copy of the mission (a branch named after you) |
| **Merge** | Merge your copy back into the copy you came from |
| **Undo** / **Redo** | Undo or redo your own last change, for everybody |
| **Save** | Save a version of the mission on the server (Ctrl+Shift+B) |

The four tabs, and **Settings** in the footer:

| Tab | Content |
|---|---|
| **Session** | Out of a session: the three steps, and **Advanced** (server address, **Connect**, the public sessions). In a session: the session, **Share**, **Mission** and **Sync** sections |
| **People** | Who is in the session, their copy, go to them, ping |
| **Copies** | Branches: your own copy, new copies, switch, merge, delete |
| **Saves** | Versions on the server, auto-save, save to disk, backup, history export |
| **Settings** | Language, name, display options, local copy, side, help and tools, the command line |

**Settings** ends with the command line. See [Command line](#command-line).

## The EEM menu

The **EEM** menu in Eden's top bar has the same actions, grouped:

| Menu | Entries |
|---|---|
| Session | Connect, Rejoin last session, Disconnect, Host session, Host session with a title..., Join by invite..., Sessions list, Copy invite, Copy server address, Sync mission, Leave session |
| People | Who is here, Go to selected person, Ping here, Show / hide other users, Show others only while they edit, Show members on map, Ping sound on / off |
| Copies | Work on my own copy, Merge my copy back, Copies list, New copy..., Switch to selected copy, Merge selected copy into..., Delete selected copy |
| Saves | Save a version now, Save a version with a name..., Versions list, Restore selected version, Preview selected version, Auto-save, Save mission to disk..., Local backup now |
| Mission files | Mission files status, Save mission (starts file sync), Sync mission files on / off, the three conflict choices, Get the missing mods |
| Export | Export history..., Open exports folder |
| Edit | Undo my last change, Redo my last change, Resync from server, Verify sync |
| View | Show / hide EEM panel, Command line, Settings page, Notifications on / off, My name..., Server..., Language |
| Help | How it works, Open EEM app, Admin console, Web console, Copy diagnostics, Report a problem..., Report a problem with crash dumps..., About / Credits |

## Keyboard shortcuts

| Keys | Action |
|---|---|
| Ctrl+Shift+E | Show or hide the panel |
| Ctrl+Shift+B | Save a version now |
| Ctrl+Shift+H | Versions list |
| Ctrl+Shift+C | Work on my own copy |
| Ctrl+Shift+M | Merge my copy back |
| Ctrl+Shift+X | Export history |
| Alt+Q, or Shift+middle click | Ping at the cursor |

## Sessions

### Host

**Session** > **Host session** creates a public session and copies its invite.

- Not connected: EEM first starts the server bundled with the mod on this PC and connects to it. It uses TCP port 8090, or the next free port up to 8099 when 8090 is taken; the invite carries the port really used. That server stops when the game closes.
- **Connect** tries the saved address first. When that address is on this PC, it also tries the server this game started and the usual local ports (8090, and 8091 for the EEM app), and keeps the first that answers.
- Connected to another server: the session is created on that server.
- The session title is "<your name> - <terrain>". EEM menu > **Session** > **Host session with a title...** sets another title.
- A session made this way takes up to 8 members.
- The scene open in Eden becomes the session mission. In a new, empty session, only the scene of the host or of an admin is sent; an editor's local scene stays on their PC.

The Session tab then shows what to send: the code, the addresses of this PC on the local network, and what to do
for friends on another network. **Copy invite** copies one line with the server address, the code and the
terrain. **Copy address** copies only the address. Only the host has the code; a member's **Copy invite** gives
the address and the session.

A public session is listed for everyone on the server. A private session is reachable only with its code: type
`host <title> private` in the command line.

### Join

- **Join by invite**: paste the invite line or only the code, then **OK**. EEM switches to the server named in the invite, connects and joins.
- **Join selected**: when connected to a server, select a public session in the list.
- **Rejoin**: puts you back in your last session, on its server. No password is needed while this game keeps its reconnection token.

Open Eden on the session terrain before joining. When you join, the session mission replaces your scene.

### Leave

**Leave session** leaves the session and keeps a local backup. **Disconnect** leaves the server; your objects
stay in Eden and remote changes stop.

When the host of a session started with **Host session** leaves it or quits the game, the session ends for
everyone. Each member's game saves the local copy first, shows one message that says where the mission is, and
**Host session** becomes the next step: a new session starts from the mission open in Eden. On a shared or
dedicated server, the session stays when the host leaves.

### Another mission during a session

If you open or create another mission during a session, the panel asks:

- **Sync mission** makes the open mission the session mission. Host or admin only.
- **Keep session's** keeps the session mission. EEM menu > **Edit** > **Resync from server** brings it back.

Sync mission can also move the session to another terrain. Members who have that terrain follow: Eden reopens
there after 8 seconds. Members without it stay in the session, detached, until they get the terrain.

### Another terrain

If your Eden is on another terrain than the session, the panel shows "Not synced: the session is on ...":

- **Switch map** closes Eden and reopens it on the session terrain.
- **Stay here** keeps your scene. You see the people of the session, but nothing is sent or applied.

### From Arma's main menu

EEM adds three buttons to Arma's main menu, at the left under the top bar, clear of the profile, options and quit
buttons:

- **EEM app** opens the EEM app, or the in-game EEM screen when the app is not installed.
- **EEM in game** always opens the EEM screen.
- **Eden at start: on / off**. When on, the next game start opens the editor's terrain selection (the same screen as main menu > **Editor**); pick a terrain and Eden opens on it. Only a session invite or the EEM app, which name a terrain, open Eden on a terrain directly. If the terrain selection cannot be opened, the main menu stays with the EEM screen open. The same setting is in **Settings**.

The EEM screen shows the server state, its public sessions and a terrain list, with **Join selected**,
**Join by code...**, **Rejoin last**, **Host on terrain**, **Open in Eden** (no session), **Connect**,
**Refresh**, **Server...**, **Command line...**, **Credits** and the language button. The chosen action opens
Eden on the terrain, then hosts or joins.

## People and roles

The **People** tab lists the members, their colour, their copy and who is editing now.

- **Go to person** moves your camera to where the selected person is looking.
- **Ping here** places a ping in your colour in the middle of the view. **Alt+Q** or **Shift+middle click** places it at the cursor. Everybody on your copy sees it for 8 seconds.
- Other members are drawn in the 3D view (name, camera, selection) and on the 2D map. Settings turns each on or off.

Roles:

| Role | Can |
|---|---|
| Host | Everything, including session settings, code sync and closing the session. The member who creates a session is its host. |
| Admin | Edit, save, restore, merge into `main`, manage editors and viewers |
| Editor | Edit, undo, save versions, work on copies. Restoring a version and merging into `main` are for the host and admins. |
| Viewer | Look only |

When the host leaves a shared server, the earliest connected admin becomes host, else the earliest member.
The admin console can remove a member from a session.

## What syncs

Every change goes to the server, which orders it and sends it to the others:

- objects, units, groups, vehicles, crew and seats;
- triggers, waypoints and their order, modules, markers, and the links between them (see [Known limitations](#known-limitations));
- top-level layers and the attributes of every entity;
- environment: date, time, weather;
- mission attributes;
- files of the mission folder (see [Mission files](#mission-files)).

Init fields, conditions, scripts and mission-folder scripts travel only when code sync is on for the session. It
is off by default for public sessions, including **Host session**. The host turns it on or off with `codesync on`
or `codesync off`.

While someone drags an object, the others see it move. **Edit** > **Verify sync** compares your mission with the
server; **Resync from server** repairs differences. A detected difference is also repaired automatically.

## Undo and redo

**Undo** sends the inverse of your own last change; everybody sees it. **Redo** sends it again. Undo only touches
your changes, never someone else's.

## Versions and saves

The **Saves** tab manages versions of the mission stored on the server.

| Button | What it does |
|---|---|
| **Save now** | Store a version now (Ctrl+Shift+B) |
| **Save as...** | Store a version with a name |
| **Preview** | Show what restoring the selected version would change, without changing anything |
| **Restore** | Replace the mission with the selected version, for everybody. Asks first. Host and admins only. |
| **Auto-save** | Off, 5, 10 or 30 minutes (off by default). Only the host's game saves, and only when the mission changed. |
| **Refresh** | Reload the list |
| **Save to disk** | Open Eden's Save As with the name `EEM_<session>_r<version>` on the clipboard: paste, save. You get a normal mission folder with its `.sqm`. |
| **Backup** | Keep a local copy of the session in your Arma profile. The last 5 are kept. |
| **Export** | Write the history (copies, versions, who changed what) to `%LOCALAPPDATA%\EEM\exports\` as `.json` and `.md` (Ctrl+Shift+X) |
| **Open folder** | Open the exports folder |

The list shows the version number, its name, its author and the time. In the EEM app, the **Server** page
downloads the history of each session, and **Import a history...** creates a new private session from a history
file.

EEM never saves over your own mission. Versions live on the server; a mission on disk is written only when you
save in Eden, or by the copy on this PC below.

## Copy on this PC

Every member keeps the session mission saved on their PC, in a folder with the same name for everybody: the
host's saved mission name or, failing that, the session title (letters, digits, `_` and `-`, at most 40
characters). If the host leaves, nobody loses the mission.

- The first time, Eden's Save As opens with the name filled in: press **OK**. If you cancel, EEM asks once more 10 minutes later.
- Then Eden saves again every 5 minutes, on every version saved on the server, and when you leave the session. **Settings** > **Local copy** sets the interval: off, 2, 5 or 10 minutes.
- It never saves during a preview, on another terrain, while changes are being applied, or more than once a minute.
- Only a folder already named after the session is saved over. Your own missions are never overwritten.
- The mission files line says "local copy saved N min ago" or "not saved on this PC yet". While objects of a mod you do not have are set aside, it says "Local copy incomplete: N objects from <mods> are not on this PC"; those objects are not in your copy.

This is separate from the host's auto-save, which makes a version on the server.

## Copies and merging

A copy is a branch of the mission. Everyone starts on `main`.

- **Work on my own copy** (Ctrl+Shift+C) creates a copy named after you and moves you to it. Nothing you do there touches `main`. Only you move; the others stay where they are.
- **Merge my copy back** (Ctrl+Shift+M) merges your copy into the copy you came from. Conflicts are listed, and nothing is overwritten until you choose: **Keep target** or **Keep my copy** decides who wins every conflicting object.
- The **Copies** tab lists every copy with its members. **New...** makes a named copy of `main`, **Switch** rebuilds your mission from the selected copy, **Merge into...** merges the selected copy into another, **Delete** removes a copy (never `main`).

You always see every member, with the copy each one is on. Pings reach only people on the same copy.

Merging into `main` needs the host or an admin. Merging into another copy needs the author of that copy, the
host or an admin.

## Mission files

The files of the saved mission folder sync between everyone in the session:

- scripts and configuration: `.sqf`, `.sqs`, `.fsm`, `.ext` (such as `description.ext`), `.hpp`, `.h`, `.inc`, `.cfg`;
- text: `.xml` (such as `stringtable.xml`), `.txt`, `.csv`, `.json`, `.html`;
- images: `.paa`, `.jpg`, `.png`;
- sounds: `.ogg`, `.wss`, `.wav`.

`mission.sqm` is never synced as a file (nor any `.sqm`, `.bak` or `.biedi`). Eden keeps the mission in memory and
rewrites `mission.sqm` on every save; its content already syncs object by object, and each member's Eden writes
its own.

How it works:

1. The mission must be saved under the session's mission name. Any member who can edit and saves under that name starts file sync; it does not wait for the host. Until then the mission files line says "save the mission as <name> to start file sync". The copy on this PC saves it for you.
2. Script files need code sync on.
3. When two people change the same line, the file gets a conflict in git style (`<<<<<<<`, `=======`, `>>>>>>>`). Fix the file, or use EEM menu > **Mission files**: keep the first version, keep the second, or keep both.
4. A local file that is replaced is first copied to the `.eem-backup` folder of the mission. Nothing is lost.

EEM menu > **Mission files** > **Sync mission files on / off** turns file sync off for you only.

A member with the whole mission also shares a **reference copy** of their `mission.sqm`:
`eem_reference\mission_reference.sqm` in every member's mission folder. Eden never loads it. The mission files
line shows "reference copy from <name>, N min ago".

**Get the missing mods** (Mission files menu) opens the Steam Workshop page of each mod you lack, at most 5,
when the session knows its Workshop id.

## Language

The EEM interface is in English or French. By default (**Auto**) it follows the game language. To change it:

- the language button in **Settings**: each click moves to the next of Auto, English, Français;
- EEM menu > **View** > **Language**;
- the language button of the EEM screen in the main menu;
- `lang auto`, `lang en` or `lang fr` in the command line.

The change applies at once to the panel, the EEM menu, the main-menu screen and the credits, and is saved in your
Arma profile. The tooltips of the EEM menu stay in the game language. In the EEM app, **Settings** > **Profile** >
**Language in Eden** sets the language sent to the game when the app starts Arma.

## Settings

| Setting | What it does |
|---|---|
| Show the other users | Draw others in the 3D view |
| Show others only while editing | Others fade when idle |
| Notifications | Messages such as "Alice moved 3 objects" |
| Local copy | Off, 2, 5 or 10 minutes (see [Copy on this PC](#copy-on-this-pc)) |
| Map members | Draw others on the 2D map |
| Ping sound | A soft sound on pings |
| Eden at start | Open Eden by itself when the game starts |
| Side | Dock the panel left or right |
| Language | Auto, English, Français |
| **My name...** | The name others see |
| **Server...** | The EEM server address. Empty means this PC. Also under **Session** > **Advanced**. |
| **Web console** | Open the web console in a browser |
| **Sync check** | Put who you see and the last changes sent and received on the clipboard and in the log |
| **Open EEM app** | Open the app, or its download page when it is not installed |
| **How it works** | Show the three steps on the Session tab (the footer's **Help** does the same) |
| **Report problem** | Collect the logs in one zip (see [Troubleshooting](TROUBLESHOOTING.md#collect-the-logs)) |
| **About** | Version, author, links (Steam Workshop, GitHub, Discord) with copy buttons, licence |

## Command line

Every button has a command. The command line is at the end of **Settings** (EEM menu > **View** > **Command line**
puts the cursor there). Type `help` for the list. Everything after the command word is the argument; no quotes are
needed.

| Command | What it does |
|---|---|
| `connect`, `disconnect` | Connect to or leave the server |
| `host [title] [private]` | Host a session |
| `join <code or invite line>` | Join a session |
| `sessions`, `invite`, `who`, `leave` | List sessions, copy the invite, list members, leave |
| `mine`, `merge [from [into]]` | Own copy, merge |
| `branch list`, `branch new <name>`, `branch switch <name>`, `branch merge <from> [into]`, `branch delete <name>` | Copies |
| `save [label]`, `versions`, `restore [version]` | Versions |
| `undo`, `redo`, `resync`, `verify` | Edit |
| `backup`, `sqm`, `export` | Local backup, save to disk, export history |
| `codesync on`, `codesync off` | Code sync for the session (host only) |
| `name <text>`, `server <address>`, `lang auto`, `lang en`, `lang fr` | Settings |
| `peers`, `active`, `toasts` | Display toggles |
| `local` | Start or stop the server of this PC |
| `open <tab>` | Open a tab of the panel |
| `app`, `console`, `howto`, `about` | Open the app, the web console, the steps, the credits |

The EEM app has the same vocabulary in **Console** > **Command line**. A terminal can use it through `eem.bat`
(Windows) or `eem.sh` (Linux), in the `cli` folder of the release. In the app and the terminal, a command that
replaces work (switch a copy, restore, delete) asks first; `--yes` skips the question. `connect`, `disconnect`,
`leave`, `undo` and `redo` work only in the game. From a terminal, `host` and `join` act on the Eden already open;
they never start Arma.

Terminal examples:

```text
eem status
eem sessions
eem host "Night op" --private --max 6
eem join K7Q2MX
eem branch new roads
eem branch merge roads into main --strategy ours
eem restore latest --yes
eem export <session> [file] [--format json|md|html]
eem import <file>
```

The terminal talks to the app (`http://127.0.0.1:8181`). With `--server URL`, it talks to a server directly and
reads the admin token from `EEM_ADMIN_TOKEN` only. Options: `--json`, `--lang en|fr`, `--yes`, `--timeout MS`.
Exit codes: 0 done, 1 refused, 2 bad command, 3 nothing to talk to. `export` and `import` move history files and
need the admin token; `import` creates a new private session and prints its join code.

## The EEM app

The EEM app is an optional desktop app. Everything also works from the Eden panel.

| Page | What it does |
|---|---|
| **Play** | Pick a server (this PC, the shared server, a saved server), then **Join**, **Host** or **Eden solo**. One button starts Arma without BattlEye, with EEM and the needed mods, opens Eden on the session terrain and joins or hosts. |
| **Sessions** | The sessions of the server, their members and copies, and the join card |
| **Mods** | The mods found on this PC: game folder, Steam libraries, Arma 3 Launcher |
| **Settings** | Profile (name, colour, language), Game (Arma folder, versions), Network (host from this PC, internet tunnel, shared server, firewall state, window mode), Advanced |
| **Server** | The server of this PC, its addresses, the admin console, history download and import |
| **Logs** | The logs of the app, the server and Arma, and **Report a problem** |
| **Documentation** | These guides |
| **About** | Version and credits |
| **Console** | Command line, activity, connected Eden clients, who is here, branches, snapshots |

**Settings** > **Network** > **Open Eden automatically when joining or hosting** controls whether Arma goes
straight to Eden. The language switch in the app's top bar changes the app window only.

## Known limitations

- BattlEye must be off: it blocks the EEM extension.
- The app, the installers and the extension are not code-signed. SmartScreen and some antivirus programs warn about them.
- Everyone needs the session terrain. A member on another terrain sees the session but does not sync.
- `mission.sqm` is not synced as a file; each Eden writes its own from the synced content.
- Code (init fields, conditions, scripts) syncs only with code sync on.
- Only top-level layers sync. Eden comments do not sync.
- Links between two triggers, a trigger and a module, or two modules do not sync.
- Inserting a waypoint rebuilds the waypoints after it.
- A waypoint reorder cannot be undone. Undoing a seat change for a unit that had no seat leaves the seat empty. Mission files have no undo.
- Waypoint order, vehicle seats, extra attributes and mission attributes are not part of the automatic desync check; **Resync from server** repairs them.
- A mission that was never saved may not keep custom mission attributes. Save it first.
- Hosting with **Host session** ends the session when your game closes. Members keep the mission, not the session's history and copies.
- A removed member who knows the session password can join again. Change the password.
- Two Arma games on one PC are unreliable. Test with two PCs.
