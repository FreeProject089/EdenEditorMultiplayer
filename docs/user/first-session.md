# Your first session

<!-- ui-extra: Allow access | OK -->

The host presses **Start hosting** and sends the invite; the friend pastes it. Both need EEM: see [Install](install.md).

## Where is the EEM panel?

At the edge of the Eden view. Ctrl+Shift+E shows or hides it. The word at the top says where you stand, and the line under it says what to do next. Tour: [The Eden panel](panel.md).

## How do I host?

1. Open your mission in Eden, or start a new one.
2. In the **Session** tab, open **Host a session**.
3. Keep **This PC (LAN)** for a first test on one network.
4. Pick **Public** or **Private**. A private session is seen only by the people you invite.
5. Press **Start hosting**. The invite is copied.
6. Paste the invite to your friend. **Copy the invite** copies it again.

The first time, Windows asks to let the server on the network. The prompt hides behind the game: Alt+Tab, click **Allow access**. Missed it? See [Firewall](network.md#windows-firewall).

![After Start hosting: the panel is in session, the invite is copied](../images/dock-invite-en.png)

## How does my friend join?

1. Open Eden on the same terrain as the host.
2. In the **Session** tab, open **Join a session**.
3. Press **Paste an invite…**, paste the line, press **OK**.

The session mission replaces their scene. EEM keeps a [safety copy](versions.md#safety-copies) first. Next time, **Rejoin the last session** is one click.

## What syncs?

Objects, units, groups, vehicles and crews, triggers, waypoints, modules, markers, the environment and mission attributes, within a fraction of a second. Files of the mission folder follow once the mission is saved. Init fields and scripts travel only when the host allows [code sync](mission-files.md#code-sync).

## How do I show my friend something?

In the **People** tab, select them, then **Go to**, **Ping here** or **Follow**.

## We both grabbed the same tank. Who wins?

The last change the server receives. The other person sees "Bob replaced your change to tank_1". Nothing locks; move it back if you disagree.

## I opened another mission by mistake

The **Session** tab asks. **Keep the session mission** goes back. **Use this mission for everyone** replaces the session mission (host or admin).

## My friend is on another network

A **This PC (LAN)** invite works only on your network. Use the tunnel: see [Hosting](hosting.md).

## It does not work

| You see | Do this |
|---|---|
| "EEM extension not loaded" | Turn BattlEye off, restart Arma |
| "Server unreachable" when joining | See [Troubleshooting](troubleshooting.md#server-unreachable-or-did-not-answer) |
| "Not synced: the session is on …" | Press **Change terrain** |
| Objects missing for one person | They lack a mod: see [Mods](mods.md) |

In full: [Architecture](../dev/architecture.md).
