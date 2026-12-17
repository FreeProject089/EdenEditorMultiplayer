# The Eden panel

The EEM panel sits at the edge of the Eden view. Ctrl+Shift+E shows or hides it.

![The Work tab of the EEM panel, in a session](../images/dock-work-en.png)

## How do I show, hide or fold it?

Ctrl+Shift+E or the EEM button in Eden's toolbar shows or hides it. « folds it to a thin tab; » brings it back. Side and width: **Settings** > **Panel width**.

<a id="header"></a>

## What does the word at the top mean?

| Word | Meaning |
|---|---|
| **Offline** | Not connected to a server |
| **Online** | Connected, not in a session yet |
| **In session** | Changes flow both ways |
| **Server down** | The server does not answer |
| **Working** | An action is running |
| **Not synced: other terrain** | Your Eden is on another terrain than the session |

The line under it says what to do next. Read it first.

## Why does the panel ask me to confirm?

Anything that replaces or removes work asks for **Confirm** or **Cancel** first. With no answer within 60 seconds, nothing changes.

After File > New or Open in a session, nothing is sent until you choose: **Keep the session mission**, or
**Use this mission for everyone** (also **Use the open mission** under Mission files), which replaces everyone's
mission with yours. It asks first, gives the number of items it
will send, and says so in capitals when your mission is EMPTY. The session's old mission is kept as a version either
way. The choice is still waiting for you after a preview.

## What is in the Session tab?

Out of a session:

- **Host a session**: start one ([Hosting](hosting.md)), or **Start server** and **Start tunnel** by hand.
- **Join a session**: **Paste an invite…** or **Rejoin the last session**.
- **Server and public list**: connect to a server, join a listed session.

In a session:

- **Invite**: the code and addresses, **Copy the address only**. The host or an admin also gets **Make it private**
  (or public) and **Rename**: the new name shows in the session list and in everyone's panel.
- **Init and code fields**: whether [code travels](mission-files.md#code-sync).
- **Sync**: **Check sync** and **Repair** ([when to use them](editing-problems.md#my-changes-do-not-reach-the-others)).
- **Leave**: **Leave session**, keeping a local backup.

## What is in the Work tab?

At the top: **Save on this PC**, **Shared version…**, **Undo mine**, **Redo mine** and **Not shared**. Then [**Export session** and **Import session**](versions.md#session-file): a whole session in one file and back, a remote server included, and for the host **Replace this session** with the file's content (the old content goes to the server's trash). Then the cards [**Versions** and **Safety copies**](versions.md), [**Copies and branches** and **Merge conflicts**](branches.md), and [**Mission files**](mission-files.md).

## What does "Not shared: 3" mean?

Three of your changes stayed on your PC, such as code while code sync is off. Press it to see each one with its reason and a fix button. See [A change was not shared](editing-problems.md#eem-says-a-change-was-not-shared).

<a id="people-tab"></a>

## What can I do from the People tab?

Select a member, then:

- **Go to** moves your camera to where they look.
- **Ping here** marks the middle of your view for 8 seconds, for everyone on your copy. Alt+Q pings at the cursor. Right-click in Eden, then **Ping here**, pings the point you clicked.
- **Follow** keeps your camera on them. Move the camera to stop.
- **Editor / viewer** and **Remove from the session**: host or admin only.

Someone removed is kept out for 24 hours and the invite code changes, so an old invite no longer works; everyone still in the session gets the new code, and **Copy invite** gives it. Who is kept out shows at the end of the list, with the time it ends; select them and press **Let back in** (host or admin) to lift it early.

Members also show in the 3D view and on the map (**Settings** > **Display**).

<a id="who-is-who"></a>

## How do I know who someone really is?

If you are the host or an admin, a 0.7.0 server tells you what it knows about each member, in brackets after their name
in the list:

- **new**: the first time this server sees them.
- **known**: seen before. Their game does not prove it yet, so it is a good guess, not a proof.
- **verified**: seen before, and their game proved it with the secret the server gave it.
- **name not confirmed**: someone uses the id of a person the server knows, without that person's proof. Maybe
  someone else: check with them before you give them a role.

Select a member to see, under the list, the other names they used on this server, when it first saw them and how
many times they came. Notes on people are written and read in the web console ([Manage in the console](#console-pass)).
Other members see none of this, and an older server sends none of it.

Your game keeps the secret its server gave it in your Arma profile, one per server address (16 servers at most), and
shows it at every join there: you stay the same person after a restart of the game. It goes to no other server and is
never written to a log or a problem report. The first time you join a server, your game only learns that it can ask for
one; it asks at your next join, so until then the server knows you as **known** at best.

<a id="console-pass"></a>

## How do I let a friend manage my session?

**Manage in the console**, at the bottom of the People tab, for the host and the session's admins, when the server
offers it:

- **Open** asks the server for a pass and opens the web console in your browser, on this session.
- **Copy link** asks for a pass and copies the link, to open it on another PC or send it to a friend.
- **End pass** stops your pass at once.

Whoever has the link can manage this session's members (roles, remove, let back in, notes) and its settings (name,
visibility, password, required mods) and see its versions, for 12 hours, and nothing else on the server. Give it only to someone you
trust, never post it. Asking again ends the previous pass. It also ends when you stop being host or admin, when the
session closes and when the server restarts. If the server runs on your PC, the copied link uses its internet or network address, so a friend
can open it; with neither, it opens on your PC only, and the panel says so. See also
[the network page](network.md#how-do-i-let-a-friend-manage-my-session).

<a id="lock"></a>

## How do I lock my session?

**Who may come in**, in the People tab, for the host and the session's admins, when the server offers it. Click
**Locked**: nobody new can join, whatever code or link they have. Everyone already in keeps their place, and comes
back after a preview or a lost connection as usual. Click it again to open the session. The switch shows what the
server says, so it changes a moment after your click. The other members see one line saying the session is locked,
and the session lists (Eden and the main menu) mark it `[locked]`, or `[invite only]` when only listed people come in.

Someone who tries to join a locked session is told so, in the panel and in the main menu, and asked to see the host.
A server can also be locked as a whole by its owner (in the server console or the app, not from the game): a join
then says the server takes nobody new.

<a id="allow-list"></a>

## How do I let only certain people in?

In the same card, click **Only listed people**. From then on only the people on the list come in; anyone else needs
an invite.

- **Add selected** puts the member selected in the People list on the list, in one click. The server lists a person,
  not a name, so it refuses a member who never proved who they are to it (an older game, or a first visit): send
  them an invite instead.
- **Invite** makes an invite and copies it: the usual invite line followed by `eeml_...`. It lets one person in,
  once, within 7 days, and is shown once in the card. Your friend pastes the whole line in Paste an invite... (Session tab, or in
  the main menu's code box); an `eeml_...` invite alone joins the session selected in the list.
- **Remove** takes the selected person off the list, after a question. Someone there now keeps their place.
- **Withdraw invites**, after a question, stops every invite not used yet.

When you turn the list on while others are here, the panel says so first: they keep their place and need an invite
only to come back as someone new. It then offers to put everyone here on the list.

A refused join always says why: the session is locked, the server is locked, the session lets in listed people only
(ask the host for an invite), the list is full (500 people), the server's record of people is full (its owner makes
room in the console, People), or too many tries came from that address this minute, failed joins and wrong invites
included (try again in a minute).

<a id="editor-preferences"></a>

## Can I give someone my grid and camera settings?

Yes, with **Editor preferences** at the bottom of the People tab. **Share my editor preferences** offers yours: the
grid steps for move, rotate and scale and whether each grid is on, vertical mode, snapping to the surface,
the camera speeds and height, automatic grouping and compositions in a layer. Your sound, graphics,
controls, difficulty and CBA client settings are never sent.

Nothing changes on anyone's PC by itself. The others get one small notice; the offer waits in the card with each
change, old value then new one:

- **Accept** applies it. Your values from before are kept first.
- **Not now** sets it aside; the same offer is not asked again.
- **Never** stops offers from that person.
- **Mute preference offers** drops every offer without a notice.

**Put my preferences back** returns to what you had before the last offer you accepted. The five latest backups are
kept in your Arma profile, with the date and whose preferences replaced them, so they survive a restart and a preview.
The server has to carry offers: on one that cannot yet, the button says so and sends nothing.

## Who can do what?

- Host: everything, including code sync and session settings.
- Admin: edit, save, restore, merge into `main`, change roles.
- Editor: edit, undo, save versions, work on copies.
- Viewer: look only.

The creator is host. On a shared server, if the host leaves, the first admin connected takes over, else the first member.

## What is behind the ? button?

The first-session steps and the **Tools** card: **Check sync**, **Open EEM app**, **Web console**, **Create a problem report…** ([Problem reports](debugging.md)), **Put back a safety copy**, **About** and **Support EEM (Ko-fi)**.

**About** shows the licence line and **Read the licence**, the whole GNU GPL v3 in a scrollable window. The first
time you open EEM (the panel or the main-menu window), a short notice says the same in one sentence, with
**View licence** and **OK**; Enter or Escape also close it, and it comes back only if the licence changes.

Settings, the EEM menu, shortcuts and the command line: [Settings, menu and shortcuts](panel-settings.md).

In full: [Architecture](../dev/architecture.md).
