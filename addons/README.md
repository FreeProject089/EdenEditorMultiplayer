# EEM addons

An EEM addon tells EEM how to keep one Eden mod in sync. It holds no code from that mod.
Each addon is a small PBO that loads only when both EEM and its target mod are loaded.

There are two kinds of addon:

- **Official addons** live in this folder. Maintainers review them through pull requests,
  and EEM ships them next to `eem.pbo`.
- **Unofficial addons** ship inside a mod author's own PBO, or inside a separate "bridge"
  mod. Users find them, enable them and disable them from the EEM app or from the in-game
  settings.

## Folder layout

```text
addons/<id>/
  addon.json        who, what, for which mod, what was read (see below)
  sheet.hpp         one class: what EEM syncs for the mod and how (docs/dev/mod-compat.md)
  functions/        optional: fn_<name>.sqf, only when a bridge or a refresh needs code
  manifest.json     what the mod defines, written by node tools/compat_manifest.cjs <id>
```

`<id>` is lower case: letters, digits and `_`, 2 to 40 characters. The folder name is the id.

## addon.json

| Field | Required | Content |
|---|---|---|
| `id` | yes | the folder name |
| `name` | yes | the mod's name as players know it (80 characters at most, no quote or backslash) |
| `version` | yes | the addon's own version, semver (`1.0.0`) |
| `authors` | yes | list of names, no e-mail address |
| `target` | yes | the mod's `CfgPatches` class (`GF_Deformer`) |
| `workshopId` | yes | the mod's Steam Workshop id, digits only |
| `url` | yes | `https://steamcommunity.com/...` or `https://github.com/...` |
| `source` | yes | `https://github.com/...`: this addon's folder in the repository |
| `modSource` | no | `https://github.com/...`: the mod's own source code, when it is public (CBA_A3) |
| `role` | yes | `editor` (only the editor needs the mod) or `content` (players need it too) |
| `minEem` | yes | the oldest EEM version the addon works with, semver |
| `read` | yes | what was read to write the sheet: `[{ "pbo", "file", "version" }]` |
| `reviewed` | no | the functions the sheet calls that a maintainer has read: the mod's functions, and this addon's own `EEM_addon_<id>_fnc_<name>` |
| `status` | no | `supported` (default), `partial` or `unsupported` |
| `notes` | no | `{ "en": "...", "fr": "..." }`, shown in the app and on the site |

Links must use https, and only steamcommunity.com and github.com are accepted (`source` and
`modSource`: github.com only). Any other field is an error. `node tools/compat_lint.cjs addons/<id>`
checks a folder on its own.

The build writes `id`, `version`, `name`, `target`, `workshopId`, `url` and `role` into the
sheet class from `addon.json`. `sheet.hpp` must not set them, and preprocessor directives
are refused.

## What the build makes of it

`python tools/pack_pbo.py` (both builds) runs `node tools/gen_compat.cjs --stage`. It packs
each folder into `@EEM/addons/eem_addon_<id>.pbo` and `@EEM-TEST/addons/eem_addon_<id>.pbo`.
A release build signs these PBOs with the same key as `eem.pbo`. Each PBO contains:

- `CfgPatches` class `EEM_addon_<id>`, with `requiredAddons[] = {"EEM", "<target>"}` and
  `skipWhenMissingDependencies = 1`. Without the target mod, the game skips the addon
  instead of refusing to load. 3den Enhanced uses the same form for its optional ACE
  module.
- `CfgFunctions` class `EEM_addon_<id>`, for the files in `functions/`. A function is called
  `EEM_addon_<id>_fnc_<name>`.
- `CfgEEMCompatOfficial >> <sheet class>`. EEM's own `config.cpp` declares this root empty.

EEM loads and works with no addon PBO at all.

`node tools/gen_compat.cjs` also writes:

- `addon/functions/fn_compatReviewed.sqf`: the union of the `reviewed` lists, used by the
  default mod-code policy;
- `build/addons-index.json`, `build/compat-index.json` and `site/data/addons.json`: the same
  list, described under "The index". Only `site/data/addons.json` is in git; `build/` is not.

`node tools/gen_compat.cjs --check` fails when one of the committed outputs is stale.

At load, `EEM_fnc_compatScan` accepts a `CfgEEMCompatOfficial` class only when all three of
these hold:

- exactly one addon defines it;
- that addon's `CfgPatches` name starts with `EEM_addon_`;
- that addon comes from the same mod folder as EEM.

If a check fails, the sheet is still used, but with the rank of a bridge sheet (an author's sheet
wins over it); the reason is logged in the RPT and listed in its `problems`.

## Switching an addon off

Each sheet can be switched off on one PC without unloading anything:

```sqf
["mp_object_scaler", false] call EEM_fnc_compatAddonSet;   // off
["mp_object_scaler", true]  call EEM_fnc_compatAddonSet;   // on again
```

The ids that are switched off are stored in `profileNamespace` as `EEM_compatOff`, so the
choice survives a restart. The sheets are read again at once. When a sheet is switched off,
the mod falls back to the next sheet, or to automatic sync.

`EEM_fnc_compatList` (copied to `uiNamespace` as `EEM_compatMods`) returns one row per Eden
mod. On top of the earlier fields, each row has:

| Field | Meaning |
|---|---|
| `id` | the sheet id, which is what `EEM_fnc_compatAddonSet` takes |
| `version` | the sheet's version |
| `official` | whether the sheet comes from an EEM addon PBO |
| `enabled` | whether the sheet is switched on |
| `loaded` | whether the sheet is in use now |
| `targetLoaded` | whether the mod itself is loaded |

## The index (for the app and the site)

The three files have the same content: `{ "format": 2, "generator", "official": true, "mods": [...] }`.
Each entry in `mods` has these fields:

| Field | Content |
|---|---|
| `id`, `name`, `version`, `authors` | from `addon.json` |
| `target` | the mod's `CfgPatches` class |
| `workshopId`, `steamUrl` | the mod on the Steam Workshop |
| `source` | the addon's folder in this repository |
| `modSource` | the mod's own source code, only when `addon.json` gives it |
| `role` | `editor` or `content` |
| `tier` | 1 automatic attributes, 2 sheet, 3 bridge |
| `status`, `notes` | as in `addon.json` |
| `minEem` | the oldest EEM version the addon works with |
| `carriesCode` | whether the sheet calls functions |
| `pbo` | `eem_addon_<id>.pbo` |

Where each consumer reads it:

- The site build (`tools/site_pages/build.cjs`) reads `site/data/addons.json`, or the path in
  `EEM_COMPAT_INDEX`.
- The native app (`app-native/src/core/compat.rs`) reads the path in `EEM_ADDONS_INDEX` or
  `EEM_COMPAT_INDEX`, then `build/addons-index.json` and `build/compat-index.json` when
  `node tools/gen_compat.cjs` has written them, then `site/data/addons.json`.
- The app also looks for `compat-index.json` next to its executable.
- Both read the list under `mods`.

## Add an official addon by pull request

1. Get the mod from the Workshop. Read its PBOs with `node tools/compat_check.cjs <mod folder>`.
   This tool only reads the files; it never runs anything in them. Note which Eden
   attributes EEM already syncs on its own (tier 1).
2. Write a sheet only for what tier 1 does not cover: attributes that need a refresh call,
   mission data too big for an attribute (a bridge), values that must never travel, or
   shape rules.
3. Create `addons/<id>/addon.json` and `addons/<id>/sheet.hpp`. Add `functions/` only for a
   bridge or a refresh that has no function in the mod. Run `node tools/compat_manifest.cjs <id>`
   to record what the mod defines in `manifest.json`; `tests/compat_manifest.test.ts` fails when
   the sheet names an attribute or a function the mod lacks.
4. EEM only calls the mod's functions; it never copies their code. List every function the
   sheet calls in `reviewed`, and only after reading it. In `read`, give the PBO, the files
   and the version.
5. Run `node tools/gen_compat.cjs`, `node tools/compat_lint.cjs`, `node tools/sqf_lint.cjs`
   and `node tests/run.ts`. Commit the regenerated `fn_compatReviewed.sqf` and
   `site/data/addons.json`.
6. Build both mods with `python tools/pack_pbo.py` and `python tools/pack_pbo.py --force-autotest`.
   Check in the RPT that `eem_addon_<id>` loads with the mod and is skipped without it.
7. In the pull request, link the Workshop page, list what you checked in Eden with two
   PCs, and say what does not sync.

A reviewer checks:

- `addon.json` and its links;
- that every called function was read;
- that the rules keep code out of any value that the mod compiles;
- that `role` is right;
- that no code was copied from the mod.

## Ship your own (mod authors and bridge mods)

An unofficial addon has the same shape. The only difference is that the class goes in your
own PBO, under `CfgEEMCompat`. Here it is a small PBO that exists only for EEM:

```cpp
class CfgPatches {
    class MyMod_EEM {
        requiredAddons[] = {"EEM", "MyMod"};
        skipWhenMissingDependencies = 1;
        units[] = {}; weapons[] = {};
        requiredVersion = 2.22;
    };
};
class CfgEEMCompat {
    class MyMod {
        id = "mymod"; version = "1.0.0"; name = "My Mod"; target = "MyMod";
        workshopId = "123456789"; url = "https://steamcommunity.com/sharedfiles/filedetails/?id=123456789";
        role = "content";
        attributes[] = {{"Object", "MyMod_size"}};
        rules[] = {{"Object", "MyMod_size", "number"}};
    };
};
```

- **A mod author** can ship that small PBO in the mod's own `addons/` folder. With
  `skipWhenMissingDependencies = 1` and EEM in `requiredAddons`, the game skips it for players
  who do not use EEM. Or put only the `CfgEEMCompat` class in the mod's main addon, with no
  `requiredAddons` on EEM: without EEM it is config nobody reads. Never add EEM to the main
  addon's `requiredAddons`, since that would make the mod itself need EEM.
- **A bridge mod** is a separate Workshop item that requires both EEM and the target mod.
- Put an `addon.json` with the same fields at the root of the mod folder. The app uses it to
  show the addon before Arma starts. `source` may be any github.com repository.
- Check the class with `node tools/compat_lint.cjs path/to/config.cpp`, and the folder with
  `node tools/compat_lint.cjs path/to/folder`.

The rules for an unofficial sheet:

- When several sheets target the same mod, one wins: the mod author's, then a bridge
  mod's, then the official one. Switching the winner off lets the next one take over.
- Functions your sheet calls run only if the session's mod-code policy allows it. The
  default policy runs only the functions that EEM maintainers have reviewed.
- A `CfgEEMCompatOfficial` class from your PBO is not official: it counts as a bridge sheet,
  with a problem logged. Only EEM's own addon PBOs can fill that root. Use `CfgEEMCompat`.

### How the app finds unofficial addons (contract for the native app)

The app reads the following. This is a specification; the app code is not written yet.

1. **Official list:** `compat-index.json` (see "The index").
2. **Workshop items:** every folder under `steamapps/workshop/content/107410/<workshopId>/`.
   A folder is an EEM addon when one of its `addons/*.pbo` declares `CfgEEMCompat`. Most
   often, that PBO's `CfgPatches` also lists `EEM` in `requiredAddons`. The app reads the
   PBOs with the same reader as `tools/compat_check.cjs` and never runs anything. An
   `addon.json` at the folder's root, when there is one, gives the details. Workshop
   dependencies are not in the mod folder, so the app does not rely on them.
3. **Local folders:** each folder that the user adds in the app settings. It has the same
   layout as a Workshop mod (`addon.json` at the root, `addons/*.pbo`).

For each addon it finds, the app reads these fields from its `addon.json`:

- `id`, `name`, `version`, `authors`, `target`, `workshopId`, `url`, `source`, `role`,
  `minEem`, `status`, `notes`.

Without an `addon.json`, the app uses the class's own `name`, `target`, `workshopId` and
`role`.

The app shows the addon as unofficial, with its source link. The app uses these terms:

- **Installed:** the folder exists.
- **Enabled:** the mod is in the launch list.
- **Searched:** filtered by name or by target in the list.

The per-addon switch (`EEM_compatOff`) lives in the game profile. It is changed in game,
through `EEM_fnc_compatAddonSet`. The app does not write it.
