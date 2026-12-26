# The EEM app

<!-- ui-extra: More info | Run anyway -->

The app starts Arma with your mods and BattlEye off, opens Eden on the right terrain, and hosts or joins on the way. It is optional: the Eden panel does the same in more steps.

Run `EEM.exe` from the `bin` folder of the Workshop mod, or from the Start menu after an installer.

## How do I find my way around?

The sidebar has **Play**, **Sessions**, **Mods**, **Server**, **Compatibility**, **Docs**, **Settings** and **Help**. Ctrl+1 to Ctrl+8 jump to them; F5 reads this PC again.

## What do the lines at the bottom of the sidebar say?

One line each for **Session**, **Arma 3** and **Server**, with the state in words:

- **Session**: the session you are in, with **Public** or **Private**, or **No session**;
- **Arma 3**: **Running**, **Not running**, or **Not found** (set the game folder in **Settings**);
- **Server**: **Running on this PC** or **Started by the game**, with its port, or stopped.

Click a line to open the page that manages it.

## How do I start a session from the app?

![The Play page: the checklist, the sentence that says what the launch does, and Host](../images/app-play-en.png)

On **Play**, fix anything amber or red in the checklist at the top. One sentence then says what the launch will do: host or join, where, which mission or terrain, how many mods and seats. Change it with:

1. **Mods**: the mods to load. **Choose mods** changes them.
2. **How**: **Host**, **Join** or **Alone**.
3. **Where**: **New on a terrain**, or **An existing mission**.

Then press **Host and start Arma**, **Join and start Arma** or **Open Eden**.

When hosting, set the **Network**, **Session title**, **Visibility** and **Maximum players**. **More settings** holds script sharing and the **Required mods**, picked from the mods you play with, with **Refuse players without them** if they are a must. When joining, paste the whole invite into **Invite**. The button stays at the bottom of the window; the line beside it says what is missing.

After the click, the steps show under the button as they happen: **Arma is running**, **The game read the launch order**, then **You are in the session**. The last one only shows for a session on this PC's server; on another server, the EEM panel in Eden tells you. **Public** or **Private** is remembered for the next time.

If the host gave you a list invite (it starts with `eeml_`), paste it into **Invite** too, after the address. When the session or the server is locked, or lets in listed people only, the app says so before Arma starts: **Join anyway** goes ahead if you are already a member or on the list, and the server decides.

### Which EEM copy does Play start?

The newest one on this PC. The app looks at the Workshop copy, the `@EEM` in each game folder and the copy it came with, and compares the version written inside each copy's `eem.pbo`, never folder dates. A copy without its `EEM_x64.dll` cannot reach the server: it starts only when there is nothing else.

In **Settings** > **Arma 3** > **EEM copy to load**, **Newest** is the default. **Local copy** starts a copy outside the Workshop, a build of your own for example.

Whenever there is a choice, a line under the start button says which copy starts, with its version and the end of its folder: "Starts EEM 0.7.1 from ...\Arma 3\@EEM." When another copy on the PC is newer, an amber line says which, there and in the message after the launch; the app log keeps the same line. With **Local copy** and two local copies, **Local copy to start** picks one, and the app remembers it. If that folder is gone, the newest local copy starts and the app says so.

## Why did the app refuse to start Arma?

A selected mod needs another one that is not installed (Ivanivka needs CUP Terrains - Core, for example). Arma would stop at start with "Addon ... requires addon ...". The app names the missing mods; each one opens its Workshop page. **Start anyway** starts Arma all the same. A needed mod that is installed is added to the launch for you.

The app reads what each mod needs from its PBOs. A mod it cannot name is shown by its addon name, with a Workshop search.

It also refuses a launch whose command line would pass Windows' limit of 32767 characters (around 430 mods), and says how many mods are selected: Windows would cut the line and Arma would load the wrong set. Switch some off on **Mods**.

## Can I join while Arma is already open?

Yes, if the app started that Arma with the same mods: the join goes to the open Eden, with no restart. With other mods, close Arma and click again.

## Why is my mission not in the list?

Eden opens missions only from the profile Arma starts with, and cannot open a packed `.pbo` mission until it is unpacked. The list marks both. **Browse…** picks another folder.

## How do I manage sessions?

![The Sessions page: each session with its host, players, terrain and what this PC lacks](../images/app-sessions-en.png)

On **Sessions**, press **Connect** for this PC's server, or give a **Server address** with its admin token or a session code. Each session says who hosts it, who is in, its terrain, and which of its required mods you lack. **Join** starts Arma with your mods and joins it. Open a session for **Members**, **Branches**, **Versions**, **Activity** and **Settings** (password, visibility, player limit, strict locks, code).

With the admin key, each member shows the server's mark: **New here**, **Seen before**, or **Name not confirmed** (a known player id that came without its proof); hover it for the note the server keeps. **Forget…** erases what the server remembers of that player, after a question. Under the members, **Kept out** lists who was removed, how long is left and by whom, with **Let back in**. **Manage in the console** opens the web console on that session; it asks for the admin key there. A host without the key gets a console pass from the game, not from the app.

### How do I rename a session?

Open the session, then **Rename…** beside its name (with the admin key). The new name, up to 64 characters, shows in the list once the server has taken it. In the game the host renames it from Eden.

Each session also says whether its terrain is on this PC and when it was last active. **Join** says, before you click, what happens: "Arma starts on Altis and joins Operation Harbor". You never pick the map: the app starts Arma on the session's terrain. A terrain this PC lacks is named, with the mod to install.

<a id="new-session"></a>

## How do I create a session?

![New session, from a terrain: the sentence says what joining will do](../images/app-new-session-en.png)

With the admin token, **New session** asks what it **Start from**:

| Choice | What happens |
|---|---|
| **Empty** | No terrain: the first person who joins hosts it, on the terrain they open. |
| **A terrain** | An empty mission on that terrain. Whoever joins from the app starts Arma on it; the first one hosts. A terrain from a mod says which mod players need. |
| **A mission** | One of the missions saved on this PC. You host it: **Continue on Play** fills in the Play page, which starts Arma on the mission's terrain with it open and makes the session from it. |
| **A session file** | **Choose the file…** opens the import below. |

Name, **Public** or **Private**, player limit and password are set as before. The dialog says in one sentence what will happen.

## How do I keep a copy of a session?

Open the session, then **Versions**. Under **Copies**: **Mission (.sqm)** is the map as Eden opens it, **History (page)** says who changed what. You choose where the file goes; the dialog starts in `Documents\EEM\Exports`. **Open folder** shows it. The history needs the admin token.

<a id="session-file"></a>

## How do I export a whole session, or import one?

**Export session**, beside the session's name, saves the whole session in one file: objects, history, saved versions and branches. It needs the admin token.

**Import session**, at the top of the page, reads such a file and shows what it holds (name, terrain, objects, versions, size, date) before anything is sent. It warns when:

- a session of that name or id is already on the server;
- the terrain is not the one picked on Play (a button switches Play to it);
- the file names mods this PC lacks (each with its Workshop page).

You choose whether the imported session is **Private** or **Public**; the file's own choice is picked first. It comes in with its own code, and the app keeps its host seat for you: **Join**, in the message that follows, opens it in Eden as its host.

When the file's session is already on the server and you may change it (with the admin token, or as the host this app imported it for), **Replace this session** swaps its content for the file's instead. Its members, code and rules stay; the old content goes to the server's trash for 7 days, where the console can restore it. When the file is on another terrain, the button names that terrain: everyone in the session is then asked to follow or stay (0.7.1 servers). The dialog says what is lost before you confirm, and the result says where the old content went.

Import works on any server that offers it (EEM 0.7 or later), with or without the admin token. The Eden panel does the same from the game: see [Saving and versions](versions.md#session-file).

<a id="unofficial-addon"></a>

## Can I add an addon that is not official?

![The EEM addons block on Mods: the list, Add an addon, and what became of the last ones](../images/app-mods-en.png)

On **Mods**, and the same on **Compatibility**, the **EEM addons** block lists the addons on this PC: official ones (when their mod is installed) and the ones you added, each with where it comes from and whether it works. Its box switches its mod on or off.

To add one, press **Add an addon…** and pick **A folder…** or **A zip…**, or drop the folder or the `.zip` anywhere on the window: a frame says where it lands while you drag. The app checks it is an EEM addon before copying it into its addons folder (**Open the addons folder** shows it). Each one you give is listed as **Added** or **Refused**, with the reason: not found, not an EEM addon, too large, a zip that cannot be read or that points outside its folder, one of that name already there, or a copy that failed.

An added addon is shown as not official and is never switched on by itself. **Delete copy** removes the app's copy only. An addon is someone else's code running in your game: only take one from people you trust. **Settings** keeps the raw list of folders, for an addon you work on in place.

## How do I load a friend's mod list?

On **Mods**, press **Open a preset** or drop the Arma 3 Launcher `.html` file on the window. You review it before it replaces your selection. **Export the selection** writes yours. **Scan again** after Steam downloads something.

When you join a session, the app adds the mods it requires that are on this PC to the launch, and names the ones that are missing. **Open on the Workshop** on a mod opens its page.

## What is the Server page for?

![The Server page: what runs and where, the address to give, the admin key and the data folder](../images/app-server-en.png)

Running an EEM server for your friends. The top block says in one sentence what runs and where (started by this app, by the game or by another program, on which port, for how long), with the actions that fit: **Start the server**, or **Restart** and **Stop the server** (Stop asks first, and warns when someone else started it). The server's **Last problems** are listed there in plain words.

- **The address to give**: the network (local, tunnel, public), the address and the session code to copy, **Copy invite**, and whether it answers.
- **Admin key**: hidden until **Show**; **Copy** copies it without showing it, and **Open the admin console** opens the web console that asks for it.
- **Address check** and **Check the connection** test the port and the firewall ([Firewall](network.md)).
- **What the server keeps**: its **Data folder** (with **Open folder**) and the **Space used**, against the limit when one is set: at the limit nothing more is saved, in new sessions or in those already open (they can still be read and joined). A single session also has a history limit: when it is full, save a version and continue in a new session. It also says what **Public** and **Private** mean for new sessions.
- **Technical details**, folded: the port (**Change in Settings**), the program, its version and the server's log.
- **Limits**, in the technical details while the server runs: **Password required**, **Most sessions**, **Most players per session** and the **Data cap**. **Save limits** applies them at once, no restart; the page shows what the server answered, never what you typed. **Reset server settings…** says first what goes back to the start values and what is not touched (sessions, data, accounts, the admin key).

## How do I change the admin key?

On **Server**, under **Admin key**, press **New admin key…**. The question says what happens: the old key stops working at once, and every other console tab or app that used it is signed out. This app keeps working: the server writes the new key into this PC's key file, and the new key is shown once, with **Copy the new key**, for another PC or console that needs it.

If someone makes a new key from the web console instead, the app notices the first refusal, reads this PC's key file again and carries on with the new key. When the file does not hold it either, the app says so and stops trying the old key: restart the server from the Server page, or connect with the new key under **Another server**.

Only the admin key itself (the owner) can make a new one. An app connected with an account's key sees why the button is not there.

## How do I give someone an admin account?

On **Server**, **People who can administer** lists the accounts: name, role, state (active, invited, invite expired, switched off) and when each was last used. **Add someone…** asks for a name and a role:

- **Admin**: everything except accounts, a new admin key and the reset of settings.
- **Moderator**: sessions and their members on the whole server; no server settings, no log.

You get a one-time link, valid 48 hours, shown only then, with **Copy the link**; it carries this server's tunnel address when there is one, else this PC's address on your network, and the page says which. Opening it gives that person their own key. Each account has **Switch off** (or **Switch on**), a role change, **New invite** (their current key stops) and **Delete**, each after a question. The app never writes a key or an invite link to its log, its settings or a problem report.

Only the admin key itself (the owner) sees this block.

## How do I lock my server?

On **Server**, **Who may come in** has two switches:

- **Lock**: nobody new comes in from another machine, no new member and no new session.
- **Only listed people**: from another machine, only the people on the server's list come in.

Each switch asks first and says who still gets in: this PC, whoever has the admin key, and members already in a session, who come back to their own seat. Turning **Only listed people** on while nobody is on the list asks once more: every newcomer would be turned away, maybe you too from another PC.

**On the list** shows each person, when they were added and by whom, with **Take off the list** (after a question; someone playing now stays). To put people on it:

- **Make an invite**: one invite for one person, good for 7 days, used once. It is shown only then, with **Copy the invite**: give it privately. They paste it into **Invite** with the address when they join, and they are on the list from then on. The app never writes an invite to its log, its settings or a problem report.
- **Add someone the server knows**: someone who came before and whose game proved its identity.
- **Withdraw the invites** stops every invite not used yet.

A session has the same, for itself alone, in its **Who may come in** tab on **Sessions**: **Lock**, **Only listed people**, its list, its invites, and its members not on the list, each with a button to add them. Its members always come back to their own seat.

Once a session is locked or lists its people, its join code alone no longer opens it on **Sessions** from another PC: the app says so. It still opens there with the admin key, or with the code of a session this app imported, since the app keeps its seat in it until it closes.

Who may do what: the owner and admins do everything. A moderator can close, not open: turn a switch on, take someone off, withdraw invites, but never turn a switch off, add or invite. A session's host can open and close their own session, by invite.

While the server is locked or lets in listed people only, **New session** and **Import session** are refused from another machine: make the session from the server's own PC, or with the admin key. In the sessions list, **Locked** or **Listed people only** shows next to each session it applies to.

## What are Compatibility, Docs and Help?

- **Compatibility**: which Eden mods work in a session, with the same **EEM addons** block as **Mods** (open the addons folder, add one from a folder or a zip, see what is installed).
- **Docs**: this guide, offline.
- **Help**: **Create a problem report…** ([Problem reports](debugging.md)), the data and Arma report folders, the community links, and **Updates**: **Check for updates** looks for a new EEM on GitHub, only when you click. Steam updates a Workshop copy; a copy from the zip is replaced by the app after it checks the download. Under **About**, **Read the licence** shows the GNU GPL v3 that EEM ships under. At the first start a short notice says so once; **OK** or Escape closes it, **View licence** opens the text.

## What is in Settings?

| Section | What you set |
|---|---|
| **Appearance** | **Language** and **Theme** of the app |
| **Eden** | **Language in Eden**, **Open Eden directly when Arma starts**, **Start Arma in a window** |
| **Arma 3** | **Game folder**, **Start the game through** Steam or the exe, **EEM copy to load** (**Newest** or **Local copy**) |
| **Network** | **Server port**, **Shared server**, **Public address of this PC** |
| **You** | **Name shown to the others** |
| **Keyboard** | The app's shortcuts |

Press **Save**, or **Undo changes**.

## "Arma 3 was not found". What do I do?

Set the folder holding `arma3_x64.exe` in **Settings** > **Arma 3** > **Game folder**. For "The EEM mod was not found": subscribe on the Workshop, then **Scan again** on **Mods**.

In full: [The app, internals](../dev/app.md).
