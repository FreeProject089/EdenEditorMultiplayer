# Troubleshooting: editing

Problems once you are in a session. Connection problems are in [Troubleshooting: connecting](troubleshooting.md).

## My changes do not reach the others

1. The top of the panel must say **In session**; "syncing (N)" means wait a moment.
2. **Session** tab > **Sync** > **Check sync** compares you with the server.
3. **Repair**, in the same card, fixes what differs, links between objects included.
4. Only init fields and scripts missing? The host must turn on code sync: see [Code sync](mission-files.md#code-sync).

## EEM says a change was not shared

Some changes stay on your PC on purpose. **Not shared: 3** in the **Work** tab lists them; select a row for the reason and the fix.

| Reason | Fix |
|---|---|
| Code while code sync is off | **Turn code sync on** (host) |
| A mod the others lack | **Get the missing mods** |
| An addon switched off | **Switch the addon on** |
| An edit on the wrong terrain | **Go to the session's terrain** |
| A locked object, or you are a viewer | Ask the host |

**Dismiss** removes a row, **Clear all** empties the list. Rows under **Standing** never sync in this session, such as a mod with no addon. **Tell me what is not shared** in **Settings** > **Connection** turns the alert off.

![The Not shared list, with a row selected](../images/dock-unsynced-en.png)

## "Not synced: the session is on ..."

Your Eden is on another terrain. Press **Change terrain**. **Stay here** keeps your scene, but nothing syncs.

## Some objects are missing for one person

That person lacks a mod. See [Mods](mods.md#members-without-the-mod).

## My scene was replaced

EEM kept a safety copy. See [get it back](versions.md#safety-copies).

## Someone changed the object I was moving

Touching an object someone is editing warns you first. The last change the server receives wins, and the other person is told. Move it back if you disagree. When the host turns on strict locks, a change to an object someone holds is refused instead.

## After a preview the session is gone

EEM rejoins by itself. If not, press **Rejoin the last session**; no password needed.

## Mission files do not sync

Save the mission first with **Save on this PC**. Scripts also need code sync. Check that **Pause or resume file sync** did not pause you. See [Mission files](mission-files.md).

## A mission attribute does not stick

An unsaved mission may not keep custom attributes. That is the engine. Save, then set it again.

## The app does not list all my mods

A mod needs an `addons` folder inside, in a Steam library Steam still lists. Open Steam once, then **Scan again** on the app's **Mods** page.

In full: [Diagnostics](../dev/diagnostics.md).
