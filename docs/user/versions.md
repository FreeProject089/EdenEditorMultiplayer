# Saving and versions

<!-- ui-extra: Save As | OK -->

EEM keeps your mission in three places. The save is yours, versions are everyone's, safety copies are EEM covering for you.

| What | Where | Made | Button |
|---|---|---|---|
| Save | A normal Eden mission in your Arma profile | When you ask, then every 5 minutes | **Save on this PC** |
| Version | The server, for everyone | When someone asks, and by the server | **Shared version…** |
| Safety copy | Your Arma profile | Before EEM replaces your scene | **Safety copies** card |

<a id="copy-on-this-pc"></a>

## How do I save the mission on my PC?

1. At the top of the **Work** tab, press **Save on this PC**.
2. The first time, Eden's **Save As** opens with the name filled in. Press **OK**.
3. From then on EEM saves by itself: every 5 minutes, at each shared version, and when you leave.

Nothing happens? **Save As** may be waiting behind the panel. EEM never overwrites one of your missions: if the name is taken, it saves as `<name>_eem`.

## How do I save a version everyone can go back to?

Press **Shared version…** in the **Work** tab and type a name. "before the bridge" is easier to find than "#12". Ctrl+Shift+B saves one without a name.

The **Versions** card lists them. A version a person saved is never deleted.

## How do I go back to a version?

1. Select it in the **Versions** card.
2. Press **Compare** to see what would change. It changes nothing.
3. Press **Restore…**, then **Confirm**.

The host and the session admins can always do it. Editors can too, unless the host or an admin unticks **Editors may restore** in the **Versions** card; the button is then greyed and the card says so. The same setting is in the app and the web console. The panel says when the restore is done, and who did it.

Terrain made with Deformer goes back with the version, and what stands on it stays on the ground.

Restore changes the mission for everyone. If the version holds less than half the objects, EEM asks again with both counts. To undo a restore, restore the version named `pre-restore`.

## Does the server save versions by itself?

Yes, while people edit and before each restore: at most one every 2 minutes, 10 kept. **Auto-save: off** in the **Versions** card adds timed versions from the host's game; those pile up and stay.

## What do Undo mine and Redo mine do?

**Undo mine** takes back your own last change, for everyone. **Redo mine** puts it back. You can never undo someone else's change. Waypoint reorders and mission files have no undo: use a version.

<a id="safety-copies"></a>

## My scene vanished when I joined. How do I get it back?

EEM kept a safety copy before replacing it.

1. Leave the session and open a new scenario on the same terrain.
2. Open the Help page (the ? button) and press **Put back a safety copy**.

For an older copy: **Safety copies** card, select one, **Put back…**, **Confirm**. Its objects are added; nothing is removed. **Copy now** makes one before something bold. EEM keeps the 5 newest, with groups, waypoints and links.

<a id="session-file"></a>

## How do I put a whole session in one file, and bring it back?

On the **Work** tab, **Export session** saves the mission, then writes the whole session (objects, history, saved versions, branches) to one file in `%LOCALAPPDATA%\EEM\exports`. The path is copied, and **Open folder** shows it. It is the same file the EEM app exports and imports.

**Import session** lists that folder; **Paste a path** takes a file from anywhere else. **Look at this file** shows its name, terrain, size, objects, versions and date, and what an import would do here, before anything is sent:

- this will replace what is here, when Eden already has a mission open or you are in a session;
- the file is on another terrain: **Import and open** reopens Eden on that terrain first, never imports onto the wrong map;
- the terrain is not installed: only **Import only** works;
- the mods it uses that this PC does not have, by name.

**Import and open** imports the file and opens it here. **Import only** adds it to the server as a new session and copies its invite code; you stay where you are. The button under them, **Visibility: Private** or **Visibility: Public**, says what that new session will be: it starts on the file's choice, and a press switches it.

**Replace this session** is for the host or an admin, in a session. It puts the file's content in place of the session's, for everyone in it, after a question that names both. The old content is not lost: it goes to the server's trash, where an admin can bring it back. A server that keeps no project folder has no trash, and refuses.

When the file is on another terrain, the question says so: the whole session moves there (0.7.1 servers; an older one refuses). Nobody's Eden moves by itself:

- everyone on the main mission is asked to switch or to stay;
- someone in a branch gets a note and keeps working on their PC. Those changes are not shared until they switch. If the file does not hold their branch, they should save their mission: the old content stays 7 days in the server's trash;
- someone without the terrain is told which one, and stays.

Switching keeps a [safety copy](#safety-copies) of the open scene first (objects, triggers, modules, markers, groups, waypoints and links).

When a file is refused, the panel says which entry is wrong and why. Changes made on branches deleted before the export are left out, and the panel says how many.

In a session on a 0.7 server, the file goes through the game's own connection, so a remote server takes it too, through a tunnel as well, with no admin token. Export uses the same way. Outside a session, or on an older server, importing goes through the server on this PC (started with **Host** or the server button), because it needs that server's admin rights; **Replace this session** is not offered there. The command line has `export` and `import [file]`.

<a id="settings-saving"></a>

## What is in Settings > Saving?

| Button | What it does |
|---|---|
| **Local copy: 5 min** | How often the save runs: off, 2, 5 or 10 minutes |
| **Save to disk** | A separate mission folder at the current version |
| **Back up now** | A copy of the session in your profile; the last 5 are kept |
| **Export** | The session's history, as two files. Ctrl+Shift+X |
| **Open folder** | Opens the exports folder |

In full: [Sync model](../dev/sync.md).
