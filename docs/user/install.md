# Install

<!-- ui-extra: Mods | Play | Editor | More info | Run anyway -->

Subscribe on the Steam Workshop, select EEM, start Arma with BattlEye off. This guide is for EEM 0.7.0.

## Who needs EEM?

Everyone who edits the mission. The people who later play it do not: a saved mission is a normal Arma mission.

## How do I install it from Steam?

1. Subscribe to EEM on the [Steam Workshop](https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766).
2. In the Arma 3 Launcher, open **Mods** and select EEM.
3. Turn BattlEye off in the Arma 3 Launcher.
4. Press **Play**.

Steam updates EEM at the next Arma start. Everyone in a session needs the same version, so all restart.

## Which other download do I want?

| Download | Holds | Take it if |
|---|---|---|
| `EEM-<version>-installer.exe` | App, mod and server, with repair and uninstall | You want the app in the Start menu |
| `EEM-<version>.zip` | The `@EEM` folder, with the app and the server in `@EEM\bin` | You install mods by hand: copy it into the Arma 3 folder and add it under **Mods** |
| `eem-app-<version>-linux-x64.tar.gz` | The app, the server and the `eem` command for Linux | You host from Linux: see the [FAQ](faq.md#can-i-use-eem-on-linux) |
| `eem-server-<version>-linux.tar.gz` | The server for Linux | You run a group server: see [run a server](network.md#how-do-i-run-a-server-that-stays-on) |
| `EEM-<version>-all.zip` | Every package of the version, the Docker files and the command line | You want everything in one file |

All are on the [releases page](https://github.com/FreeProject089/EdenEditorMultiplayer/releases/latest). Steam updates a Workshop copy. A copy from the zip is updated by the app when you ask, in **Help** > **Updates**, after it checks the download.

## Which programs come with EEM?

Three, in the `bin` folder of the mod (or the install folder), with nothing else to install:

| Program | What it is |
|---|---|
| `EEM.exe` | The [EEM app](app.md), optional |
| `eem-server.exe` | The server; the game and the app start it for you |
| `cli\eem.exe` | The `eem` command, for people who run a server from a terminal |

## Why must BattlEye be off?

BattlEye blocks `EEM_x64.dll`, the part that talks to the network. With it on, the panel shows "EEM extension not loaded" and nothing syncs. Eden never needs BattlEye. The EEM app turns it off for you.

## Windows warns "Windows protected your PC"

EEM is not code-signed. Click **More info**, then **Run anyway**. Download only from the Steam Workshop or the GitHub releases page.

## What does the first start ask?

Open **Editor** and pick a terrain. **Set up EEM** opens once, with the recommended values set: press **Continue**.

| Row | Default |
|---|---|
| **Language** | **Auto**, the game's language |
| **Your name** | Your Arma profile name |
| **Panel** | **Left**, **Normal** |
| **Copy on this PC** | 5 min |
| **Init and code** | On for **Private sessions**, off for **Public sessions** |

**Init and code** decides whether scripts from members run on every PC in sessions you host. Keep it off with strangers. **First-start setup…** in **Settings** brings this back.

![The Set up EEM screen in Eden, first start](../images/eden-setup-en.png)

Next: [Your first session](first-session.md).

In full: [Build](../dev/build.md).
