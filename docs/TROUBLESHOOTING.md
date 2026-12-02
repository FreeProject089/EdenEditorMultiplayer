# Troubleshooting

Find the symptom, check the cause, apply the fix. If nothing here helps, collect the logs
([Collect the logs](#collect-the-logs)) and ask on the [Discord](https://discord.gg/9nv24TgwMu).

## The EEM panel says "EEM extension not loaded"

**Cause.** Arma did not load `EEM_x64.dll`. Almost always BattlEye is on: BattlEye blocks the EEM extension. The
Arma log (RPT) then contains `Call extension 'EEM' could not be loaded`.

**Fix.**

1. Close Arma.
2. In the Arma 3 Launcher, switch BattlEye off, then press **Play**. Or start Arma from the EEM app, which starts it without BattlEye.
3. If it still fails, check that `EEM_x64.dll` is inside the `@EEM` folder (for a Workshop install, verify the files in Steam). An old `EEM_x64.dll` at the root of the Arma folder can be loaded instead of the mod's copy: delete it.

Eden does not need BattlEye.

## "Server unreachable" or "Server ... did not answer"

**Cause.** Your game cannot reach the EEM server at the address it uses.

**Fix.**

- **You host on this PC:** press **Host session** again; it starts the server of this PC. Check the address in **Setup** > **Server...**: leave it empty for this PC.
- **You join someone:** the host's server must be running and reachable from your network. On the same network, the host must have allowed the EEM server in Windows Firewall (next section). On another network, the host needs a tunnel, a port forward or a VPN: see [Hosting](HOSTING.md).
- **A shared server:** check the address with its operator. A `wss://` address needs the proxy to be up.

## Friends on the same network cannot join (firewall)

**Cause.** Windows Firewall blocks the EEM server. EEM never adds a firewall rule itself.

**Fix.**

- The first time the EEM server runs, Windows asks whether to allow it. The window can hide behind the game. Click **Allow access**.
- Pressing **Cancel** once creates a blocking rule, and Windows does not ask again. Open Windows Security > Firewall > **Allow an app through firewall**, press **Change settings**, find the EEM server, tick **Private**, then **OK**.
- On a standard Windows account, allowing access needs an administrator password.
- If your network is set to **Public**, switch it to **Private** in the Windows network settings, or tick **Public** for the EEM server.
- A third-party antivirus firewall shows nothing: allow the program in that antivirus.

A cloudflared tunnel needs no firewall permission: it only connects outward.

## "Not synced: the session is on ..."

**Cause.** Your Eden is open on another terrain than the session.

**Fix.** Press **Switch map**: Eden closes and reopens on the session terrain. **Stay here** keeps your current
work: you see the people of the session but nothing is sent or applied. If the terrain is not installed, get it
(for a Workshop terrain, subscribe to it) and join again.

## Some objects are missing for one person

**Cause.** That person does not have a mod used by the mission. EEM sets those objects aside instead of creating
broken ones.

**Fix.** Load the same mods as the host (EEM menu > **Mission files** > **Get the missing mods** opens their
Workshop pages), then join again. Official Bohemia DLC is never required. Creator DLC counts as a mod.

## The joiner is refused

| Message or code | Cause | Fix |
|---|---|---|
| `wrong-password`, `password-required` | The session has a password | Ask the host for it |
| `bad-code` | The code is wrong or the session is gone | Ask the host for a new invite |
| `session-full` | The session reached its member cap | The host raises it, or someone leaves |
| `world-mismatch` | Another terrain | Open Eden on the session terrain |
| `missing-mods` | The session requires mods you do not have loaded | Load them, then join again |
| `version-mismatch`, `incompatible-eem` | The mod and the server are not compatible versions | Update the mod (Steam updates Workshop items when Arma restarts) or the server |
| `clientid-in-use`, `resume-token-required` | This game is already in the session, or lost its reconnection token | Wait a few seconds and use **Rejoin**; leave the other game first |

## Changes do not reach the others

1. Check the status line: it must say **IN SESSION** and "synced". "syncing (N)" means changes are still being applied.
2. EEM menu > **Edit** > **Verify sync** compares your mission with the server.
3. EEM menu > **Edit** > **Resync from server** repairs what differs. EEM also repairs a detected difference by itself.
4. If only scripts or init fields do not arrive, code sync is off for this session. The host turns it on with `codesync on` in the panel command line.

## After Play (preview) the session is gone

Eden replaces the mission while a preview runs. Back in Eden, EEM rejoins by itself. If the panel still says you
are not in a session, press **Rejoin**: it puts you back in your last session, without the password while this
game keeps its reconnection token. EEM menu > **Session** > **Rejoin last session** does the same.

## The app opened Eden but the session does not start

- If the game does not send the request, EEM sends it by itself about 15 seconds after Eden opens.
- If Eden opened on the wrong terrain with work in the scene, EEM does not reopen it. Save your work, then open an empty scenario on the session terrain yourself. Nothing is discarded.
- If the game window loads with no progress, click inside it: Arma stalls while loading without focus.
- A refused join (password, full, closed) shows its message in Eden.

## Mission files do not sync

- Save the mission first (**Save mission**). Files sync only from a saved mission folder.
- `mission.sqm` itself is never synced as a file; its content syncs live.
- Scripts (`.sqf`, `.ext`, `.hpp` and other code files) need code sync on for the session.
- You may have turned file sync off: EEM menu > **Mission files** > **Sync mission files on / off**.

## A mission attribute does not stick

A mission that was never saved may not keep custom mission attributes. Save the mission, then set the attribute
again.

## The EEM interface is in the wrong language

The EEM interface follows the game language by default. Change it with the language button in **Setup**, in EEM
menu > **View** > **Language**, or with `lang en`, `lang fr` or `lang auto` in the panel command line. See
[Language](GUIDE.md#language).

## The app does not list all my mods

The app reads the `@` folders of the game, `!Workshop`, the Workshop content of every Steam library, and the mods
known to the Arma 3 Launcher. A mod is missing when it has no `addons` folder, or when its Steam library is not
listed in `steamapps\libraryfolders.vdf`.

## Windows SmartScreen or an antivirus warns about EEM

The EEM app, the installers and `EEM_x64.dll` are not code-signed. SmartScreen shows "Windows protected your
PC": click **More info**, then **Run anyway**. Download only from the Steam Workshop or the GitHub releases page.

## Two Arma games on one PC

A second Arma instance on the same PC is unreliable: it can stop while loading or show no interface. Test with two
PCs.

## Collect the logs

One click builds a zip with the Arma logs, the EEM logs and your versions. Passwords, tokens and your Windows user
name are masked.

| Where | How |
|---|---|
| Eden | Panel > **Setup** > **Report problem**, or EEM menu > **Help** > **Report a problem...**. **Report a problem with crash dumps...** adds the crash dumps of the last 24 hours, which cannot be masked. |
| EEM app | **Logs** > **Report a problem** > **Collect logs**, then **Open folder** or **Copy path** |

The zip goes to `%LOCALAPPDATA%\EEM\reports\`. Send it on the Discord or attach it to a GitHub issue.

After a crash, Eden offers to collect the logs the next time it opens, and the app shows the same offer on its
**Logs** page.

## Where the logs are

| Log | Location |
|---|---|
| Arma (RPT) | `%LOCALAPPDATA%\Arma 3\*.rpt`, the newest one. EEM lines start with `[EEM]`. |
| EEM extension traffic | `%TEMP%\EEM_traffic.log` |
| Other EEM files | `%LOCALAPPDATA%\EEM\` |
| EEM app and server | the app's **Logs** page |
| Reports | `%LOCALAPPDATA%\EEM\reports\` |
