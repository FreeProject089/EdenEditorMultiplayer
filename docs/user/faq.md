# FAQ

## What is EEM?

An Arma 3 mod that lets several people edit one mission in Eden at the same time. You move a tank, your friend sees it move.

## Is it free?

Yes, free and open source under GPL-3.0. The code is on [GitHub](https://github.com/FreeProject089/EdenEditorMultiplayer).

## Do the players of the finished mission need EEM?

No. Only editors need it. A saved mission is a normal Arma mission with no EEM dependency.

## Do I need the EEM app?

No. Everything works from the panel in Eden. The app saves clicks: see [The EEM app](app.md).

## Can I use EEM on Linux?

Yes for hosting: the app runs and manages your EEM server. Start Arma 3 from Steam yourself.

1. Download `eem-app-<version>-linux-x64.tar.gz` and extract it.
2. Run `./install-app.sh`. EEM appears in your application menu.
3. To remove it: `~/.local/share/eem-app/uninstall-app.sh`. Your settings stay.

The app does not start the game on Linux yet, and the internet tunnel is Windows only. It needs a system from 2020 or newer (Ubuntu 20.04, Debian 11, Fedora 32).

## Why must BattlEye be off?

BattlEye blocks `EEM_x64.dll`, which carries the connection. Eden never uses BattlEye, so you lose nothing.

## Do I need a server?

No. **Start hosting** runs one on your PC. A shared server suits groups that edit every week: see [Hosting](hosting.md).

## Can the app and the game both run a server?

No need: a PC runs one EEM server, and whichever starts first shares it with the other.

## Does the server need my mods?

No. It relays changes; it runs no Arma and no mods.

## How many people can edit together?

Up to 8 with **Start hosting**. A session made with a higher **Maximum players** is capped by the server: 128 by default, 256 at most.

## What happens when the host leaves?

On the host's PC, the session ends; everyone keeps the mission on their PC. On a shared server, it stays up.

## Who can see my session?

A public session is listed for everyone on the server. A private one is seen only by the people you invite and the server's admins: see [Hosting](hosting.md#password).

## Can I move a session to another server, or keep it for later?

Yes: **Export session** writes the whole session (objects, history, versions, branches) to one file, and **Import session** brings it back on any EEM 0.7 server. Both are in the Eden panel and in the app: see [Saving and versions](versions.md#session-file).

## Can I undo someone else's change?

No. **Undo mine** undoes only yours. To go further back, restore a [version](versions.md).

## Are init fields and scripts synced?

Only when the host allows it. See [Code sync](mission-files.md#code-sync).

## Is my mission safe if something crashes?

Yes. The server writes each change to disk, each member saves every 5 minutes, and versions can be restored.

## Which languages are there?

English and French, in Eden and in the app. Pick one in **Settings**: see [Settings, menu and shortcuts](panel-settings.md). Want another? [Translate EEM](translating.md).

## Where do I report a bug?

Make a [problem report](debugging.md), then post it on [Discord](https://discord.gg/9nv24TgwMu), then the [Steam discussion](https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/), or a [GitHub issue](https://github.com/FreeProject089/EdenEditorMultiplayer/issues).

In full: [Architecture](../dev/architecture.md).
