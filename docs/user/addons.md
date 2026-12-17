# Mod addons

An EEM addon teaches EEM how a mod's data syncs. Four official ones ship inside EEM and wake up only when their mod is loaded.

<a id="how-eden-mods-behave-in-a-session"></a>

## How does my Eden mod behave in a session?

| Kind of mod | What happens |
|---|---|
| Stores its settings as Eden attributes | Syncs by itself |
| Has an EEM addon | Syncs; each value is checked against the addon first |
| Keeps its data elsewhere, with a bridge addon | Its whole state travels as one piece every few seconds; last save wins |
| Keeps its data elsewhere, no addon | Does not sync |

Values that hold code follow [code sync](mission-files.md#code-sync).

## Where do I see each mod's state?

**Settings** > **Mod compatibility…** in the EEM panel lists your loaded Eden mods with one state line:

| State | Meaning |
|---|---|
| Active | The addon is in use |
| Off here: synced as a plain mod | You switched the addon off on this PC |
| Active, code blocked by the session | The addon runs, its code does not |
| Synced automatically, no addon | The mod needs no addon |
| Not synced: data hidden from EEM | Nobody wrote an addon yet |

The switch in front of a mod turns its addon off or on for this PC only. The panel shows four mods; the app's **Compatibility** page lists them all.

## Who decides which mod code runs?

The host, with **Mod code in the session**:

- **Off**: no mod code runs.
- **Reviewed**: only code EEM's maintainers have read. The default.
- **All**: any addon's code. Each member is warned; use it only with people you trust. Code from an unofficial
  addon that EEM's maintainers have not read also waits for each player's own yes, given in the Addons window.

<a id="limits-of-the-official-addons"></a>

## What do the official addons sync, and where do they stop?

| Mod | Syncs | Watch out |
|---|---|---|
| 3den Enhanced | Nearly everything | Its preferences stay on your PC (Eden's grid and camera can be [offered to the others](panel.md#editor-preferences)). Hold actions, airdrops, respawn settings and `<execute>` briefings are code |
| Multiplayer Object Scaler | The scale, kept when someone moves the object | Nothing |
| Deformer | The whole terrain, a few seconds after a save | Take turns: two people deforming at once, the last save wins. Use EEM's undo, not Deformer's |
| CBA_A3 | Mission settings, one by one | Text settings are code. Keybindings and client settings stay on your PC |

Changes from others wait while your Deformer toolbar or CBA Addon Options window is open.

<a id="how-do-i-add-an-addon"></a>

## How do I add an addon?

From the game: in Eden, **Settings**, **Mod compatibility…**, **Addons folder: add or check…**; from the main menu, EEM,
then **Addons**. The same window opens.

1. **Open the addons folder** opens it in Explorer (`%LOCALAPPDATA%\EEM\addons`). Drop the addon's mod folder
   (`@Something`) or its `.zip` there.
2. **Check again**. Each item gets one line: **restart Arma with it** (valid, not loaded yet), **loaded**, **refused**
   with the reason, or **official**. A zip is unpacked on the way.
3. Or paste a full path in the box (a folder or a `.zip`) and press **Add from this path**: it is copied in.
4. Turn the mod on in the EEM app (**Mods** page) or the Arma launcher and restart Arma. Arma only reads mods when it
   starts; nothing can load one into a running game.

Nothing is downloaded: EEM only reads what you put there. An addon with no author is marked as unknown. If it calls
code EEM's maintainers have not read, EEM runs none of it until you press **Allow its code…** and confirm (the question
names the addon and its author), and only if the host allows unreviewed code. Its own scripts are another matter: once
Arma loads a mod, the game runs them. Only load mods from people you trust.

## Can I add an addon that is not official?

Yes, as above, or in the EEM app: **Settings**, under addons, from a folder or a zip. It is marked as not official and never switched on by itself. See [The EEM app](app.md#unofficial-addon). Only take one from people you trust: it is their code running in your game.

## My mod is not listed. Can it sync?

If it uses Eden attributes, it already does. If not, its author can add a sheet: [Make your mod sync](modding.md).

In full: [Mod compatibility](../dev/mod-compat.md).
