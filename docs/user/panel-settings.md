# Settings, menu and shortcuts

**Settings**, at the top of the EEM panel, holds every option. Changes apply at once.

## What is in Settings?

| Card | What you set there |
|---|---|
| **You** | **Language: Auto**, **My name…**, **First-start setup…** |
| **Panel width** | **Compact**, **Normal** or **Wide**, and **Side: left** or right |
| **Connection** | **Server…** (empty means this PC), **Eden at start**, **Tell me what is not shared** |
| **Display** | **Show the other users**, **Only active editors**, **Map members**, **Ping sound**, **Notifications** |
| **Saving** | **Local copy: 5 min**, and in a session **Save to disk**, **Back up now**, **Export**, **Open folder** ([details](versions.md#settings-saving)) |
| **Command line** | **Write debug lines to the log**, a text box and **Run** |

At the top, **Mod compatibility…** opens the list of Eden mods ([Mod addons](addons.md)) and **Keyboard shortcuts…** the [shortcuts](#change-a-shortcut).

<a id="first-start-setup"></a>

## How do I get the first-start screen back?

Press **First-start setup…** in **Settings** > **You**. The **Set up EEM** screen asks again for your language, name, panel, the copy on this PC and code sync. **Continue** keeps the recommended values.

## How do I change the language?

Click **Language: Auto** until your language shows. **Auto** follows the game. EEM menu > **View** > **Language** and `lang en`, `lang fr` or `lang auto` in the command line do the same.

## How do I open Eden straight from the game start?

Turn on **Eden at start** in **Settings** > **Connection**, or in Arma's main menu. The next start opens the terrain selection, then Eden.

## What does Arma's main menu add?

- **EEM app** opens the app, or the EEM screen when the app is not installed.
- **EEM in game** opens the EEM screen: pick a terrain, then **Join selected**, **Join by code…**, **Rejoin last**, **Host on terrain** or **Open in Eden**.
- **Eden at start: on** or **Eden at start: off** toggles the setting above.

<a id="change-a-shortcut"></a>

## Which keyboard shortcuts are there, and can I change them?

Yes, in **Settings** > **Keyboard shortcuts…**: click an action, then press Ctrl, Shift or Alt with a key. Esc cancels, Backspace clears, **Reset to defaults** restores them all. The EEM menu shows your keys. EEM refuses keys Eden needs (save, undo, copy, paste, preview) or another EEM action has, warns when Eden uses them elsewhere, and ignores them while you type.

The defaults:

- Ctrl+Shift+E: show or hide the panel
- Ctrl+Shift+B: save a version now
- Ctrl+Shift+H: open the versions
- Ctrl+Shift+C: work on my own copy
- Ctrl+Shift+M: merge my copy back
- Ctrl+Shift+X: export the history
- Alt+Q: ping at the cursor (or Shift+middle click, fixed)

## Is there a menu instead of the panel?

Yes. The EEM menu in Eden's top bar has the same actions, sorted into **Session**, **People**, **Copies**, **Saves**, **Mission files**, **Export**, **Edit**, **View** and **Help**.

<a id="command-line"></a>

## Can I type commands instead of clicking?

Yes. Open the **Command line** card in **Settings**, or EEM menu > **View** > **Command line**. Type a word, press Enter or **Run**: the answer shows below. Up and Down recall earlier commands.

| Type | It does |
|---|---|
| `host Night ops private` | Hosts a private session called "Night ops" |
| `join` and the invite | Joins that session |
| `save before the bridge` | Stores a version with that name |
| `undo`, `redo` | Acts on your own last change |
| `help` | Lists every word, by theme |

In full: [The panel command line](../dev/architecture.md).
