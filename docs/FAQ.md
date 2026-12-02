# FAQ

## What is EEM?

EEM (Eden Editor Multiplayer) is an Arma 3 mod that lets several people edit the same mission in the Eden editor
at the same time. Changes appear for everyone within a fraction of a second.

## Is it free?

Yes. EEM is free and open source under the GPL-3.0 licence. Source code:
[GitHub](https://github.com/FreeProject089/EdenEditorMultiplayer).

## Do all players need EEM?

Everyone who edits needs EEM. Players of the finished mission do not: EEM only works in the editor, and the mission
you save is a normal Arma mission.

## Does my finished mission depend on EEM?

No. The mission saved by Eden is a normal mission folder with its `mission.sqm`. EEM adds no dependency to it.

## Do I need the EEM app?

No. Everything works from the EEM panel in Eden. The app adds a one-click start without BattlEye, mod checks, an
internet tunnel, a server page and a console.

## Why must BattlEye be off?

BattlEye blocks the EEM extension (`EEM_x64.dll`), which carries the network connection. Eden does not use
BattlEye. Start Arma with BattlEye off in the Arma 3 Launcher, or from the EEM app.

## Do I need a server?

No. **Host session** starts the server bundled with the mod on your PC. A dedicated server is useful for a group
that edits often or from many places. See [Hosting](HOSTING.md).

## How many people can edit together?

A session started with **Host session** takes up to 8 members. A session created with a higher limit (for example
`eem host --max N`) is capped by the server: 128 members by default, 256 at most. A small group needs no special
hardware.

## Do we all need the same mods?

Everyone needs the session terrain. Objects from a mod someone lacks are set aside on their PC until they load it;
EEM menu > **Mission files** > **Get the missing mods** opens the Workshop pages. Official Bohemia DLC is never
required. Creator DLC counts as a mod.

## Can friends on another network join?

Yes: with the internet tunnel of the EEM app, by forwarding TCP port 8090 on the host's router, through a VPN, or
on a shared server. See [Getting started](GETTING_STARTED.md#friends-on-another-network).

## What happens when the host leaves?

On a session started with **Host session**, the session ends for everyone, and each member keeps the mission saved
on their PC. Anyone can host again from it. On a shared server the session stays.

## Can I undo someone else's change?

No. **Undo** only undoes your own changes, for everybody. To go back further, the host or an admin restores a
version from the **Saves** tab.

## Are scripts and init fields synced?

Only when code sync is on for the session. It is off by default for public sessions, because code sent by one
member runs in every other member's game. The host turns it on with `codesync on`.

## Is my mission safe if something crashes?

The server writes every accepted change to disk as it arrives. Each member also keeps a copy of the mission on
their PC, saved every few minutes. Versions saved in the **Saves** tab can be restored.

## Which languages are supported?

English and French, in the game and in the app. By default the in-game interface follows the game language.

## Where do I report a bug?

Collect the logs with **Report problem** (Setup tab) and post them on the
[Discord](https://discord.gg/9nv24TgwMu) or in a
[GitHub issue](https://github.com/FreeProject089/EdenEditorMultiplayer/issues).
