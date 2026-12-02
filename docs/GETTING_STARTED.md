# Getting started

EEM lets several people edit the same Arma 3 mission in the Eden editor at the same time. One person hosts a
session, the others join it with an invite, and every change appears for everybody.

This page takes you from a fresh install to two people editing together.

## What you need

- Arma 3 on Windows.
- EEM on every PC in the session.
- The session terrain on every PC. Mods used by the mission should be loaded by everyone.

## 1. Install

1. Subscribe to EEM on the [Steam Workshop](https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766).
2. Open the Arma 3 Launcher, go to **Mods** and enable **EEM**.
3. Switch **BattlEye** off in the Arma 3 Launcher, then press **Play**.

> **Warning** BattlEye blocks the EEM extension (`EEM_x64.dll`). With BattlEye on, the EEM panel shows
> "EEM extension not loaded" and nothing syncs. Eden does not need BattlEye.

The optional **EEM app** can also start Arma: it starts it without BattlEye and with EEM loaded. Download it
from the [releases page](https://github.com/FreeProject089/EdenEditorMultiplayer/releases/latest).

## 2. Open Eden and find the EEM panel

1. In Arma, open the editor (**Editor** in the main menu) and pick a terrain.
2. The **EEM panel** is docked at the side of the 3D view. **Ctrl+Shift+E** shows or hides it.
3. The header shows the state: **OFFLINE**, **CONNECTED**, **SERVER DOWN** or **IN SESSION**. The line under it says what to do next.

The panel has five tabs: **Session**, **People**, **Copies**, **Saves** and **Setup**. The **EEM** menu in Eden's
top bar has the same actions.

The EEM interface is in English or French and follows the game language. To change it, press the language
button in **Setup** (Auto, English, Français).

## 3. Host a session

On the PC that has the mission:

1. Open the mission in Eden, or start a new one.
2. Press **Session** > **Host session**. EEM starts the server bundled with the mod on this PC, connects to it and creates the session.
3. When the panel says "Session ready, invite copied", the invite is on your clipboard. **Copy invite** copies it again.
4. Send the invite to your friends (Discord, Steam chat). It is one line with the server address and a code.

The first time the server runs, Windows may ask whether to allow the EEM server on the network. Click
**Allow access**, or friends on your network cannot connect.

## 4. Join a session

On each friend's PC:

1. Open Eden on **the same terrain** as the host.
2. Press **Session** > **Join by invite**.
3. Paste the invite line (or only the code) and press **OK**.
4. The panel says "You are in the session." The host's mission replaces your scene.

Already connected to the right server? The public sessions are listed in the Session tab: select one and press
**Join selected**. **Rejoin** puts you back in your last session.

## 5. Work together

Each change you make in Eden reaches the others within a fraction of a second:

- objects, groups, units, vehicles and their crew;
- triggers, waypoints and their order, modules, markers;
- environment: date, time, weather;
- mission attributes;
- files of the mission folder, once the mission is saved.

You see the other people in the 3D view and on the map, with their name and colour.

Useful buttons:

- **Undo** and **Redo** undo or redo your own last change, for everybody.
- **Save** stores a version of the mission on the server. The **Saves** tab lists the versions.
- **Save mission** (Session tab) saves the mission in Eden. File sync starts from the saved mission folder.

If you load or start another mission during a session, the panel asks: **Sync mission** makes it the session
mission (host or admin only), **Keep session's** keeps the session mission and does not share yours.

Each member also keeps a copy of the session mission on their own PC, saved by Eden every 5 minutes by default
(**Setup** > **Local copy**). If the host leaves, nobody loses the mission.

## Friends on another network

| Where your friends are | What to do |
|---|---|
| Same network (home, LAN) | Nothing more. The invite holds your local address. |
| Internet, with the EEM app | EEM app > **Settings** > **Network** > **Internet tunnel (cloudflared)**: **Download cloudflared** once, then **Start tunnel**. Send the `wss://` address it shows. It changes each time the tunnel starts. |
| Internet, without the app | Forward **TCP port 8090** on your router to this PC, then give `ws://<your public address>:8090`. |
| Internet, any setup | A VPN that puts everyone on one network (Tailscale, ZeroTier, Radmin VPN). Give the host's VPN address. |
| A group that edits often | One person runs a shared server that everybody joins. |

Details for each option are in [Hosting](HOSTING.md). Give every session a password when the server is
reachable from the internet.

## If it does not work

| What you see | Fix |
|---|---|
| "EEM extension not loaded" | BattlEye is on. Close Arma, switch BattlEye off in the Arma 3 Launcher, press **Play**. Or start Arma from the EEM app. |
| "Server unreachable" or "did not answer" when joining | Your PC cannot reach the host's server. Check that you are on the same network, or use one of the options above. On the host, allow the EEM server in Windows Firewall. |
| "Not synced: the session is on ..." | Your Eden is on another terrain. Press **Switch map** to reopen Eden on the session terrain. |
| Objects missing for one person | That person lacks a mod used by the mission. EEM sets those objects aside instead of breaking the scene. Load the mod and join again. |

More in [Troubleshooting](TROUBLESHOOTING.md) and the [FAQ](FAQ.md). Questions:
[Discord](https://discord.gg/9nv24TgwMu).

## Next

- [User guide](GUIDE.md): every tab of the panel, versions, copies and merging, mission files, the app.
- [Hosting](HOSTING.md): a server for your group that everybody joins.
