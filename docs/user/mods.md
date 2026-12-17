# Mods

EEM syncs what you place in Eden, not the mods. Every member needs EEM, the session's terrain and the mods the mission uses. The server needs none.

## Do we all need the same mods?

Everyone needs the terrain. A member without a mod loses nothing: its objects and values wait on their PC until they load it. Official Bohemia DLC is never required; Creator DLC counts as a mod.

## I am on the wrong terrain. What do I do?

Press **Change terrain**: Eden reopens on the session's terrain. **Stay here** keeps your scene, but nothing is sent or applied. For a terrain from a mod, EEM names the mod and its Workshop item: subscribe, restart Arma, join again.

<a id="members-without-the-mod"></a>

## Some objects are missing for me. Why?

Your game lacks a mod the mission uses. EEM sets those objects aside instead of breaking your scene, and says how many and from which mod, such as "12 object(s) from rhsusf missing".

- Load the mod, restart Arma and join again: the objects appear where the others left them.
- Until then, your save on this PC lacks them. The **Mission files** card says "Local copy incomplete".

## How do I get the missing mods?

EEM menu > **Mission files** > **Get the missing mods** opens their Steam Workshop pages, 5 at most. A local mod is only named in the chat: install it by hand.

In the EEM app, the **Mods** page loads presets and the session's mods: see [The EEM app](app.md).

<a id="what-syncs-without-an-eem-addon"></a>

## Which mod values sync without an addon?

Every value a mod sets in Eden's Attributes window. Code values travel only with [code sync](mission-files.md#code-sync) on.

What a mod keeps elsewhere (its own variables, files, the terrain) needs an EEM addon. EEM never guesses. See [Mod addons](addons.md).

<a id="when-a-mod-value-does-not-arrive"></a>

## A mod value does not reach my friend. What do I check?

1. Both PCs have the mod loaded.
2. If the value is code, the host turned on code sync.
3. Still nothing: tick **Diagnostic log** in **Settings** > **Mod compatibility…** on both PCs and follow [When a mod value does not arrive](modding.md#when-a-mod-value-does-not-arrive).

Stuck? Send a [problem report](debugging.md) from each PC.

In full: [Mod compatibility](../dev/mod-compat.md).
