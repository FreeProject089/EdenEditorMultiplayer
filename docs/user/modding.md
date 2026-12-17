# Make your mod sync

For mod authors. Most Eden mods need nothing: values set in Eden's Attributes window already sync.

## Does my mod already sync?

Open **Settings** > **Mod compatibility…** in the EEM panel and read your mod's line:

| Line | Meaning |
|---|---|
| Synced automatically, no addon | Its values are Eden attributes. Test it (next step) |
| Not synced: data hidden from EEM | Its data lives outside attributes: you need a bridge |
| Active | An EEM addon for it is in use |

## How do I test it?

Host a session, have a friend join from another PC, change one value. A second Arma on one PC is too fragile for this.

- It arrives and the mod reacts: done.
- It arrives but the mod does not redraw: add a `refresh` line.
- It never arrives: see [When a mod value does not arrive](#when-a-mod-value-does-not-arrive).

## How do I tell EEM how to treat my values?

Add a compatibility sheet to your mod's config. It names things and holds no code. The official Object Scaler sheet:

```cpp
class CfgEEMCompat {
    class PHEN_MP_ObjectScaler {
        role = "content";
        rules[] = {{"Object", "PHEN_MP_ObjectScale", "number"}};
        refresh[] = {{"Object", "PHEN_MP_ObjectScale", "PHEN_MP_ObjectScaler_fnc_ApplyScale", {"entity", "value"}}};
    };
};
```

| Line | Says |
|---|---|
| Class name | The mod's own addon name: the sheet counts only when it is loaded |
| `role` | `"content"` changes what players get; `"editor"` only helps editing |
| `rules` | The scale must be a number; text from another PC is refused |
| `refresh` | After a remote change, call the mod's function so the object rescales |

Without EEM, the block is config nobody reads.

## My data lives outside Eden attributes. Now what?

Your mod gives EEM two functions: one returns its state, one applies a state from others. EEM handles sending, versions and late joiners. Deformer works this way. The rules are in the complete page.

## How do I check and share my sheet?

1. Run `node tools/compat_lint.cjs path/to/config.cpp` in a copy of the EEM repository.
2. Test again with two PCs.
3. Ship the sheet in your mod, or offer it to EEM through a GitHub pull request.

The host's **Mod code in the session** decides whether your functions run: **Reviewed**, the default, runs only code the maintainers read; **All** runs yours.

## When a mod value does not arrive

1. Both PCs load the mod; code values also need code sync.
2. Tick **Diagnostic log** in **Settings** > **Mod compatibility…** on both PCs.
3. Change the value, then search the newest `.rpt` in `%LOCALAPPDATA%\Arma 3` for `compatDiag`.

| You see | It stopped |
|---|---|
| No SEEN+SENT on the sending PC | EEM never saw the change: not an attribute, or a sheet holds it |
| SEEN+SENT, then APPLIED | It arrived; the mod needs a `refresh` |
| REFUSED or HELD on the receiving PC | Not written; the line says why |

In full: [Mod compatibility](../dev/mod-compat.md) and [Tools and the local API](../dev/tools.md).
