# Eden Editor Multiplayer (EEM)

![Eden Editor Multiplayer](assets/banner/eem-poster-og.png)

EEM is an Arma 3 mod that puts several people in the same Eden mission at the same time. One person hosts, the
others join with an invite, and when anyone moves a tank, the tank moves for everybody.

[Français](README.fr.md)

## What you can do with it

Build a mission with your unit instead of passing a `mission.sqm` around on Discord and asking who has the latest
one. Objects, groups, waypoints, triggers, modules, markers, weather, mission attributes and the files in the
mission folder stay in sync. Each person keeps the mission on their own PC, so a crash does not take the work
with it.

On top of the live editing:

- versions saved on the server, and a restore that asks a second time when it would remove most of the mission;
- personal copies you can work on alone and merge back, with a conflict list when two people touched the same thing;
- "undo mine", which undoes your own last change for everyone without touching anybody else's;
- a "Not shared" view that lists what a mod changed on your PC and EEM could not send;
- init code and scripts that only travel when the host allows it, and run on a member's PC only once they accept;
- public or private sessions, and a kick that holds: the join code changes and the person stays out for a day;
- a whole session (objects, history, versions, branches) exported to one file and imported again, on the same server
  or another one.

## Install (players)

1. Subscribe to EEM on the [Steam Workshop](https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766).
2. In the Arma 3 Launcher, enable EEM and turn BattlEye off. BattlEye blocks the extension EEM talks through, and
   it has no business in the editor anyway.
3. Start the game and open Eden on a terrain. The EEM panel sits at the edge of the 3D view (Ctrl+Shift+E shows or
   hides it).

The [releases page](https://github.com/FreeProject089/EdenEditorMultiplayer/releases/latest) also has a Windows
installer, the mod as a zip, and the app and the server for Linux, for people who do not use the Workshop or want a
dedicated server. Three programs come with the mod, in `@EEM\bin`: the optional desktop app (`EEM.exe`), the server
(`eem-server.exe`, started for you) and the `eem` command (`cli\eem.exe`).

## Start a session

1. The host opens the mission in Eden, goes to **Session**, opens **Host a session** and presses
   **Start hosting**. EEM starts a server on that PC and copies the invite.
2. The host sends the invite (one line) to the others.
3. Each of them opens Eden on the same terrain, opens **Join a session**, presses **Paste an invite…** and pastes
   it. The session mission replaces their scene, after a safety copy of what they had.

That works as is on one network. Friends elsewhere need a tunnel or a server; the
[hosting page](https://edeneditor-multiplayer.netlify.app/docs/user/hosting/) covers both. The first time, Windows
asks whether the server may use the network, usually from behind the game window. Alt+Tab and allow it.

## Links

- Website: <https://edeneditor-multiplayer.netlify.app>
- Documentation: <https://edeneditor-multiplayer.netlify.app/docs/> (in French: <https://edeneditor-multiplayer.netlify.app/docs/fr/>)
- Discord, for questions and bug hunting: <https://discord.gg/9nv24TgwMu>
- Steam discussion, to report a problem: <https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/>
- GitHub issues: <https://github.com/FreeProject089/EdenEditorMultiplayer/issues>
- Ko-fi, if EEM saved your unit an evening: <https://ko-fi.com/freeproject>

The docs are also in this repository as Markdown, in English and French: [docs/user](docs/user) for people who
make missions, [docs/dev](docs/dev) for people who work on EEM.

## Status

EEM is in active development; the current release is on the Workshop and on GitHub. The protocol is at version 1
and only grows: an older client keeps working against a newer server.

Some Eden mods store their own values on objects. EEM syncs those through small official compatibility addons,
each in its own PBO (see [addons/](addons)):

| Mod | Status |
|---|---|
| CBA_A3 | supported |
| Multiplayer Object Scaler | supported |
| 3den Enhanced | partial: most attributes, a few stay local |
| Deformer | partial |

The [Mod addons page](https://edeneditor-multiplayer.netlify.app/docs/user/addons/) says what "partial" means for each,
and the website keeps the current list. A mod without an addon still works; its own values just stay on your PC,
and the "Not shared" view shows which ones.

## Building it

Everything is built from this repository with the scripts in `tools/`. The two builds you will run:

```powershell
python tools/pack_pbo.py --install   # the mod, copied next to Arma 3, to try a change in Eden
tools\build_release.bat              # every distributable for a version
```

You need Node 22.18 or newer, Python 3.10 or newer, and for the native parts MSVC and a Rust toolchain. The
server is Rust (`server-rs/`, standard library only) and so is the desktop app (`app-native/`); the release
scripts package those. The Node server and the 0.6 app they replaced were removed in 0.7.0. [Build](docs/dev/build.md) has the details, [CONTRIBUTING.md](CONTRIBUTING.md) the checks, and
[AGENTS.md](AGENTS.md) the rules learned the hard way. Read that last one before you touch SQF.

## Licence

GPL-3.0, see [LICENSE](LICENSE). Arma 3 and Eden Editor are trademarks of Bohemia Interactive a.s.; EEM is not
affiliated with Bohemia Interactive. Terms of use and privacy: [docs/legal](docs/legal).
