# Troubleshooting: connecting

<!-- ui-extra: Allow access | More info | Run anyway -->

Find what you see, apply the fix. Problems once you are in a session are in [Problems while editing](editing-problems.md).

## "EEM extension not loaded"

BattlEye blocked EEM. Close Arma, turn BattlEye off in the Arma 3 Launcher (or start from the EEM app), start again. Still there: check `EEM_x64.dll` is in `@EEM`, and delete any old copy at the root of the Arma folder.

## "Server unreachable" or "did not answer"

- Hosting here: press **Start hosting** again, with **Settings** > **Connection** > **Server…** empty.
- Joining: the host's server must run and be reachable. [Test the address](network.md#test-an-address) in a browser.
- Shared server: check the address with whoever runs it.

## Friends on my network cannot join

The Windows firewall blocks the server. Click **Allow access** on the prompt, or follow [I closed the firewall prompt](network.md#i-closed-the-firewall-prompt-how-do-i-allow-the-server).

## Friends on another network cannot join

A `ws://` invite needs a port forward, which Starlink and 4G cannot do. Use the internet tunnel or a VPN: see [Hosting](hosting.md#my-friends-are-on-another-network-which-fix).

## The join is refused

| The message says | Do this |
|---|---|
| Wrong password | Ask the host for it |
| No session has this code | Ask for a fresh invite |
| The session is full | The host raises the limit |
| Different terrain | Open Eden on that terrain, join again |
| Required mods are missing | Load them, restart Arma |
| EEM version not compatible | Restart Arma so Steam updates EEM, or update the server |
| Already in the session | Wait a few seconds, then **Rejoin the last session** |
| The host removed you, or the session keeps you out | You are kept out for 24 hours and your old invite no longer works. Ask the host to let you back in, then use the new invite |
| No session with this id on this server | The session is private, or gone: join with its invite code, not its id |

## The app refuses to start Arma: too many mods

Windows takes at most 32767 characters on a command line, about 430 mods. The app counts before it starts Arma and says how many mods you selected. Switch some off on **Mods**, then launch again.

## The tunnel does not start

| Message | Fix |
|---|---|
| Not installed | Host once from the app with **Local + internet** |
| Start the server first | Start the server, then the tunnel |
| Failed its integrity check | Host from the app again to fetch a clean copy |
| No verified tunnel version | Update EEM, or use a VPN meanwhile |
| Did not come up within 45 s | Check the internet; some networks block Cloudflare |

## Windows refused to start the server

The message ends with a Windows code.

- Code 1450: turn BattlEye off in the Arma 3 Launcher, or start Arma from the EEM app, which never uses it. If the code comes back, Windows may be short of resources: restart the PC. You can also start the server from the app's **Server** page, then join it from Eden.
- Another code, or 1450 again: look in the history of your antivirus. If it blocked `eem-server.exe`, allow that file. Do not switch the antivirus off.

## Stop server does nothing

The game's server stops with the game. The app's **Server** page says who started the server (this app, the game or another program) and stops it after a warning: **Stop the server**, then **Stop now**. Or close the game.

## The app opened Eden but the session does not start

Wait 15 seconds: EEM retries by itself. Click inside a game window stuck loading; Arma stalls without focus. On a wrong terrain with work in the scene, save, then open the session's terrain yourself.

## Windows SmartScreen warns about EEM

EEM is not code-signed. Click **More info**, then **Run anyway**. Download only from the Steam Workshop or GitHub releases.

## Two Arma games on one PC misbehave

A second Arma on one PC freezes or has no interface. Test with two PCs.

<a id="collect-the-logs"></a>

## Nothing here fits

Make a [problem report](debugging.md) and post it on [Discord](https://discord.gg/9nv24TgwMu), else in the [Steam bug discussion](https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/), else in a [GitHub issue](https://github.com/FreeProject089/EdenEditorMultiplayer/issues).

In full: [Diagnostics](../dev/diagnostics.md).
