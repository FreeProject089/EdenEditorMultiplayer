# Mission files and code

<!-- ui-extra: Save As | Scenario | Open -->

Objects sync the moment you place them. The other files of the mission folder sync once the mission is saved. Code travels only when the host allows it.

## Which files sync?

| Syncs | Does not sync |
|---|---|
| Scripts, `description.ext`, config and text files | `mission.sqm`: its content already syncs object by object |
| Pictures (also `.paa`), sounds, animations | Eden's backup files, models, unusual files |

Scripts and config files are code: they need code sync. Limits: 8 MB a file, 512 files and 64 MB a mission.

## How do I start file sync?

1. Press **Save on this PC** at the top of the **Work** tab.
2. Save in Eden's **Save As** with the name already filled in.
3. The **Mission files** card now counts the synced files.

Any editor can do it; nobody waits for the host. **Pause or resume file sync** stops it for you only.

## My friend does not get my init.sqf. Why?

- The **Mission files** card still asks you to save: press **Save on this PC**.
- The **Init and code fields** card says code is not synced: a script is code, so the host must turn it on.

## Two of us edited the same file. What happens?

Different lines merge by themselves. The same line gives a conflict, and that script does not run until it is solved. Edit the file by hand, or press:

| Button | Result |
|---|---|
| **Mine** | Your files win |
| **Session** | The session's files win |
| **Both** | Both are kept; one is renamed |

A replaced file is first copied to the mission's `.eem-backup` folder.

## How do I bring another mission into the session?

Open it in Eden (**Scenario**, **Open**), then press **Use the open mission**. Host or admin only. The old mission is kept as a version first.

## What is eem_reference?

A copy of a member's `mission.sqm`, saved in your mission folder for comparing or recovering by hand. Eden never loads it.

<a id="code-sync"></a>

## Why is code not synced, and how do I turn it on?

Init fields, trigger and waypoint code, module scripts and script files run on every PC when the mission plays. So code sync is the host's call.

The host presses **Sync init and code** in the **Init and code fields** card, or types `codesync on`. Others see the state and cannot change it.

Each member still says yes on their own PC. When you join a session that shares scripts, EEM asks first: **Accept** lets the others' scripts run in your preview, **Keep off** keeps them off here. **Run this session's scripts here**, in the same card, changes your answer later.

| Session | Default |
|---|---|
| Private | On |
| Public | Off |

Turn it on only with people you trust. Mod addon code has its own switch: see [Mod addons](addons.md).

In full: [Sync model](../dev/sync.md).
