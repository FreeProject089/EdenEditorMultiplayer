# Mod compatibility

Simple version: [Mods](../user/mods.md).

!!! abstract "In short"
    Most Eden mods sync with no work (tier 1). A compatibility sheet adds shape rules and refresh calls (tier 2).
    Two functions bridge a mod whose state lives outside Eden attributes (tier 3). Nothing received is compiled.

<a id="the-short-version"></a>

## How do I make my mod work with EEM?

Check what EEM detects, then add only what tier 1 cannot guess.

1. Load your mod and run `node tools/compat_check.cjs "<mod folder>"`.
2. Plain Eden attributes, none compiling its value: you are done (tier 1).
3. Values that need a shape, must never travel, or need the mod told after a remote change: write a sheet (tier 2).
4. State kept outside Eden attributes: give EEM an export and an import function (tier 3, a bridge).
5. Check the sheet with `node tools/compat_lint.cjs`.
6. Try it with two Eden editors and `compatDiag` on (see [Diagnostics](#diagnostics)).

Whether a given mod works already is listed on the website and in the app's Compatibility page.

<a id="rules-that-never-bend"></a>

## What does EEM never do with a mod?

It never depends on one, never compiles received data, and never deletes an entity because a mod is missing.

| Rule | In practice |
|---|---|
| No dependency either way | `eem.pbo` has no `requiredAddons` on any mod. Without EEM, `CfgEEMCompat` is config nobody reads |
| Official sheets ship apart | each is its own PBO (`eem_addon_<id>.pbo`, from [`addons/`](../../addons/README.md)) that loads only with its mod |
| The server decides | clients propose; no sheet changes that |
| Nothing from the network is compiled | a sheet names functions; EEM checks the name exists as compiled code, then calls it. Received values pass the sheet's rules before any write |
| A member without the mod loses nothing | unknown attribute values are kept aside untouched, and sent back as they were if the entity is deleted |

<a id="three-tiers"></a>

## Which tier is my mod?

The tier depends on where the mod keeps its data.

| Tier | What the mod provides | Example |
|---|---|---|
| 1. Automatic | Nothing. Its data is Eden attributes (`Cfg3DEN`). | 3den Enhanced, almost all of it |
| 2. Sheet | A `CfgEEMCompat` class: rules, a refresh call, attributes never to send. | Multiplayer Object Scaler |
| 3. Bridge | Two functions, one exports the mod's state, one imports it. | Deformer, CBA_A3 settings |

<a id="tier-1-automatic"></a>

### Which mod data syncs with no work?

Every `Cfg3DEN` attribute of the running game. EEM reads them from config, so no help is needed for:

- object, group, trigger, waypoint, logic and marker attributes (`Cfg3DEN >> <kind> >> AttributeCategories >> * >> Attributes >> *`);
- vehicle and module attributes of `CfgVehicles`;
- mission attributes of every `Cfg3DEN >> Mission` section except `Preferences` (the user's own editor settings).

The limits:

| Limit | Value |
|---|---|
| One value | 20000 characters; bigger needs a bridge |
| Attributes read per entity class | 300 (`EEM_attrSpecCap`, clamped to 1 to 500). The engine's own (`unitLoadout`, `ammoBox`, `pylons`...) come first, so a mod cannot push them out. Past the cap the RPT logs how many are not synced |
| Code attributes | a code editor control, or a name with a code word (`init`, `condition`, `statement`, `script`, `expression`, `code` and a few more), syncs only while the host allows init code (`allowInit`) |
| `NUMBER` and `BOOL` attributes | data even in a code editor control: only text can carry code |

<a id="tier-2-a-compatibility-sheet"></a>

### When do I need a compatibility sheet?

When tier 1 would guess wrong. A sheet tells EEM:

- a value's shape before it is written, because some mods `compile` their own attribute strings;
- to tell the mod after a remote write, because `set3DENAttribute` does not always run the attribute's `expression`;
- that an attribute must never travel (a cache, a value that only means something on one PC);
- which extra mission values to watch outside `Cfg3DEN >> Mission`.

<a id="tier-3-a-bridge"></a>

### How does a bridge carry a mod's state?

As ordinary mission attributes of a section `EEMCompat`. The mod gives two functions; EEM handles transport,
versions, copies, conflicts and size.

The header is the key `<base>|h`, each chunk `<base>|<i>`.

| Item | Value |
|---|---|
| Chunk size | 6000 characters, at most 60 chunks (a state over 360000 characters uses bigger chunks) |
| Header | a hash of each chunk and of the whole |
| Size limit | 400000 characters by default (`bridgeMaxChars`, up to 1000000) |
| Look interval | 5 s by default (`bridgeInterval`, 2 to 60) |
| Over the limit | nothing is sent, every member keeps the last version, the user sees a message once |

Mission attributes already ride in every snapshot, late join, copy, merge and restore, with no server change. A
400 KB state is about twenty ops. The mission-files channel was not used: the extension drives it, so a mod function
cannot feed it.

### What happens when two PCs change a bridged state?

The last complete version wins, since the whole state is one value.

- A remote version arriving while this PC has an unsent change: this PC keeps its own and sends it.
- Joining never overwrites the session with yours: the session's version is imported first.
- Only the host or an admin seeds a session that has no state.
- A failed import (the policy, a missing function, data the rules refuse): this PC keeps what it has, and does not push it over the session's version until it is edited here.
- An empty state is never sent, so wiping a mod's data does not travel.

<a id="tier-3-keyed-one-attribute-per-key"></a>

### How does a keyed bridge send one key at a time?

With `bridgeKeyed = 1`, each key of the export becomes its own mission attribute, so the merge works per key.

1. The export returns `[[key, value], ...]`. A key is 1 to 80 characters among `a-z 0-9 _`.
2. Each key becomes `EEMCompat` / `<base>|k|<key>`. `<base>` is the target in lower case; `_` is written `-` in both parts, because the server's code-word check splits names at `_`.
3. The value is `"a"` followed by `str [value]`, at most 20000 characters, read back with `parseSimpleArray`, never compiled.
4. `""` means the key was removed.

| Topic | Behaviour |
|---|---|
| Merge | The server keeps the last write of each attribute. Two members changing different keys both keep their change; the same key is last writer wins. |
| No ping-pong | Each PC remembers the last value it sent or applied per key, and sends a key only when the export differs. `str` keeps 6 significant digits, so every member compares the same rounded text. |
| Join | The session's keys win: they are imported first, and keys the session lacks are removed here. Only the host or an admin seeds a session with no key. |
| Held keys | An export entry `[key, value, "hold"]` is a key this PC cannot share (code while code sync is off, a value the mod refused). It is neither sent nor removed. Turning allow init code on offers the session's keys to the import again. |
| Import | Receives `[[[key, value] or [key], ...]]` (`[key]` alone means removed). Returns `"ok"`, `"busy"` (asked again on the next look) or a reason (kept, nothing sent over it). |
| Rate | At most 60 keys per look; the rest go on the next one. |

<a id="the-sheet-format"></a>

## The sheet format: which fields can a sheet set?

A sheet is one class inside `CfgEEMCompat` (your mod, or a bridge mod) or `CfgEEMCompatOfficial` (EEM's official
addons only, built from `addons/<id>/`). Set `role`; every other field is optional.

| Field | Type | Meaning |
|---|---|---|
| `id` | string | Lower case letters, digits and `_`, at most 40. Used by the switch and the mod list. Default: the class name in lower case. |
| `version` | string | The sheet's own version, shown in the mod list; cut at 32 characters. |
| `target` | string | The `CfgPatches` class of the mod (an identifier, at most 64). Default: the class name. The sheet is ignored when that addon is not loaded. |
| `name` | string | Shown in the dock and in messages. |
| `role` | `"editor"` or `"content"` | `editor`: the mod only helps editing, a member without it is not bothered. `content`: its values change what players get, and a mission that uses it lists it in the session's required mods. Any other value: a lint error, and the game uses `editor` with a problem. |
| `workshopId` | digits | Steam Workshop id, used for the "missing mod" link. |
| `url` | string | `http://` or `https://`, at most 200 characters; else ignored. |
| `attributes[]` | `{{kind, property}, ...}` | The attributes that belong to this mod. Decides whether a mission "uses" a content mod. |
| `neverSend[]` | `{{kind, property}, ...}` | Never read for sending, never written when received. |
| `rules[]` | `{{kind, property, shape}, ...}` or `{kind, property, shape, prefix}` | The value must have this shape, both ways. Prefix: at most 8 characters. |
| `refresh[]` | `{{kind, property, function, {arguments}}, ...}` | After a remote write of that attribute, call `function`. At most 8 argument tokens: `"entity"`, `"value"`, `"property"`, `"true"`, `"false"`, `"attr:Name"` (another attribute of the same entity), or a number. |
| `missionWatch[]` | `{{section, key}, ...}` | Extra mission values to watch. The `Preferences` section is refused. |
| `bridgeExport`, `bridgeImport` | function names | Tier 3. Both or neither. |
| `bridgeMaxChars` | number | Default 400000, between 1000 and 1000000. |
| `bridgeInterval` | number | Seconds, default 5, between 2 and 60. |
| `bridgeKeyed` | 0 or 1 | 1: one attribute per key. Needs `bridgeExport` and `bridgeImport`. |

Each array keeps its first 64 entries. A malformed entry is dropped and listed in the sheet's `problems`.

`kind` is one of `Object`, `Group`, `Trigger`, `Waypoint`, `Logic`, `Marker`, `Mission`. For `Mission`, the property
is written `"Section.Key"`.

### Which shapes can a rule require?

| Shape | Accepts |
|---|---|
| `number` | a number |
| `bool` | a boolean |
| `string` | any text, never compiled by EEM |
| `numlist` | digits, `-+.eE,[]` and spaces, after the optional prefix |
| `idlist` | digits and `-` |
| `code` | any text, but only written or sent while `allowInit` is on. For a value the mod compiles although its control and name do not say so. |

### How are the functions a sheet names called?

By name, looked up in `missionNamespace` at call time, never compiled.

- A name is identifier characters only (`A-Z a-z 0-9 _`, not starting with a digit), at most 80.
- `CfgFunctions` functions and globals a mod defines in its own init both work.
- A name that does not resolve to code is skipped and logged.

Mod functions run one scope below a `private` list of every local the reviewed mods assign (`assigns` in
`addons/<id>/manifest.json`, generated into `fn_compatReviewed.sqf`). SQF `call` is dynamically scoped: without that list, a
local a mod assigns without `private` would overwrite a local of the EEM function that called it. Yes, really.

<a id="which-sheet-wins"></a>

### Which sheet wins when a mod has several?

One sheet per mod, in this order: author, then bridge, then official.

| Rank | Where the sheet comes from |
|---|---|
| author | the mod's own addon, or an addon in the same mod folder |
| bridge | any other addon (a separate "EEM bridge" mod) |
| official | an EEM addon PBO (`eem_addon_<id>.pbo`) |

A `CfgEEMCompatOfficial` class counts as official only when exactly one addon defines it, that addon's `CfgPatches`
name starts with `EEM_addon_`, and it comes from EEM's own mod folder. Otherwise it ranks as a bridge sheet, and the
reason shows in its `problems` (dock and RPT).

Two sheets of the same rank: the class name decides, alphabetically. The losers are listed in the dock under the one
in use (`others`), and the choice is logged:

```text
[EEM] compat sheet used for PHEN_MP_ObjectScaler: PHEN_MP_ObjectScaler (official) code=true reviewed=true refresh=2 neverSend=0 rules=2 bridge=false
```

### What if a sheet names an attribute the game lacks?

That entry does nothing; the rest of the sheet still works. The sheet gets the problem
`... is not an Eden attribute of this game ...`, shown in the dock and the RPT.

At load, every name in `attributes`, `neverSend`, `rules` and `refresh` is checked against the game's `Cfg3DEN`
(mission keys also against `missionWatch`). How a mod update that renames one is caught before release:
[Tools](tools.md#what-happens-when-a-mod-update-renames-an-attribute).

### How do I switch a sheet off on one PC?

`[id, false] call EEM_fnc_compatAddonSet`; `true` turns it back on. The ids that are off live in `profileNamespace`
(`EEM_compatOff`), so the choice survives a restart. The next sheet then wins, or automatic sync when there is none.

<a id="the-code-gate"></a>

## The code gate: which sheet functions run?

The host's `compatCode` policy decides. A sheet carries code when it names at least one function. It is reviewed when
every function it names is in the `reviewed` lists of the official addons' `addon.json`, generated into
`fn_compatReviewed.sqf`.

| Policy | Sheets whose functions run |
|---|---|
| `off` | none |
| `reviewed` (default) | reviewed sheets only |
| `all` | every loaded sheet, and every member gets a warning; a sheet with unreviewed functions also needs each PC's own yes, given in the Addons window ([Addons folder](#addons-folder)) |

- A sheet without functions is always allowed: it can only restrict what is written.
- The policy never relaxes `allowInit`; a value that looks like code still needs it.
- From SQF the host sets it with `["reviewed"] call EEM_fnc_compatPolicySet` (`"off"`, `"reviewed"` or `"all"`).

### Why is a briefing link treated as code?

Because `<execute>` links in text run SQF when clicked. In any attribute, a text containing `<execute` (any case) is
code: not sent, and not written when received, while `allowInit` is off. The Rust server refuses such a value too
while init code is not allowed.

<a id="members-without-the-mod"></a>

## What happens to a member who lacks the mod?

They lose nothing, and a content mod they lack is listed as required.

- Editor mod: the member keeps values it cannot write in memory and passes them on untouched.
- If that member deletes the entity, the kept values ride along in the delete, so an undo by someone with the mod gets them back.
- Content mod: once the mission uses it, the mod joins the session's `requiredMods` with the sheet's `workshopId`. Members without it get the usual missing-content notice.

"Uses" means an entity holds a non-default value of one of its `attributes`, or one of its mission attributes is set.

<a id="worked-examples"></a>

## Worked examples: what do real sheets look like?

Each example shows the whole class as the game sees it. In an official addon, `id`, `version`, `name`, `target`,
`workshopId`, `url` and `role` come from `addon.json`, and `sheet.hpp` holds the rest.

<a id="3den-enhanced-tier-1-with-a-few-rules"></a>

### 3den Enhanced: why does a tier 1 mod need rules?

Three of its attributes compile their value without a code editor control, and one sets the scale only later.

| Fact (3den Enhanced 8.8.4) | Count or name |
|---|---|
| `Cfg3DEN` attributes | 138 object, 21 group, 4 marker; 94 mission in Intel, Scenario and Multiplayer |
| Preferences attributes | 55, local, never synced |
| Custom connections | `ENH_AttachObject`, `ENH_AttachMarker`: sync like any connection |
| Layer attribute | `ENH_DefaultLayer`: not synced (EEM syncs no layer attribute) |
| Code editor controls | 146, so they follow `allowInit` though most names hold no code word (`ENH_EventHandlers_*`, `ENH_MissionEventHandlers_*`) |
| Compile without such a control | `ENH_HoldAction` on objects, `Scenario.ENH_Airdrop` and `Scenario.ENH_SPR` on the mission: marked `code` |

`ENH_objectScaling` sets the scale in Eden only from a spawned thread that sleeps. So the sheet calls the addon's own
`EEM_addon_3den_enhanced_fnc_scale [entity, value]` after a remote write.

```cpp
class ENH_3denEnhanced {
    name = "3den Enhanced";
    target = "3denEnhanced";
    workshopId = "623475643";
    url = "https://steamcommunity.com/sharedfiles/filedetails/?id=623475643";
    role = "editor";
    rules[] = {
        {"Object", "ENH_HoldAction", "code"},
        {"Mission", "Scenario.ENH_Airdrop", "code"},
        {"Mission", "Scenario.ENH_SPR", "code"},
        {"Object", "ENH_objectScaling", "number"}
    };
    refresh[] = {{"Object", "ENH_objectScaling", "EEM_addon_3den_enhanced_fnc_scale", {"entity", "value"}}};
};
```

<a id="multiplayer-object-scaler-rules-and-refresh-calls"></a>

### Multiplayer Object Scaler: what if the mod's functions do not exist yet?

The official addon's own function sets the scale first, with `setObjectScale`, so a join never misses it.

| Mod item | What it is |
|---|---|
| `PHEN_MP_ObjectScale` | a number, in a code editor control |
| `PHEN_MP_ObjectScaleSimple` | a checkbox |
| `PHEN_MP_ObjectScaler_fnc_ApplyScale [object, scale]` | scales the object in Eden; does nothing at scale 1 |
| `PHEN_MP_ObjectScaler_fnc_Rescale3DEN [object]` | reads the attribute back; also covers 1 |

Both functions are globals made by the mod's CBA XEH preInit, not `CfgFunctions`. That preInit runs about 6 s after
Eden opens (measured, AGENTS.md 4.30) and after each preview. It then scales every object not at 1.
A remote write before it, typically a join's snapshot, finds the functions undefined.

```cpp
class PHEN_MP_ObjectScaler {
    name = "Multiplayer Object Scaler";
    target = "PHEN_MP_ObjectScaler";
    workshopId = "3591015353";
    role = "content";
    attributes[] = {{"Object", "PHEN_MP_ObjectScale"}, {"Object", "PHEN_MP_ObjectScaleSimple"}};
    rules[] = {{"Object", "PHEN_MP_ObjectScale", "number"}, {"Object", "PHEN_MP_ObjectScaleSimple", "bool"}};
    refresh[] = {
        {"Object", "PHEN_MP_ObjectScale", "EEM_addon_mp_object_scaler_fnc_scale", {"entity", "value"}},
        {"Object", "PHEN_MP_ObjectScale", "PHEN_MP_ObjectScaler_fnc_ApplyScale", {"entity", "value"}},
        {"Object", "PHEN_MP_ObjectScale", "PHEN_MP_ObjectScaler_fnc_Rescale3DEN", {"entity"}}
    };
};
```

When the mod's functions are absent (before its preInit, mod not loaded, or renamed), EEM:

1. logs `call skipped, function not defined in this game` at debug level;
2. counts `compat.skip.undefined`;
3. writes the attribute anyway, and its own scale function still sets the scale.

After a remote move or rotation (and the rotation of a remote create), EEM runs every Object `refresh` again with the
object's current values: a transform write can drop a scale the mod set. `AT221b` measures it.

- With no Object refresh in any sheet, this costs one lookup.
- What a refresh function writes is folded into EEM's base, so it is not sent back.

When both mods are loaded, Object Scaler's second PBO removes 3den Enhanced's `ENH_objectScaling`.

<a id="a-bridge-in-your-own-mod"></a>

### How do I write a bridge in my own mod?

Add two functions and a sheet. Say your mod keeps its data in `MYMOD_data`, an array:

```cpp
class CfgFunctions {
    class MYMOD {
        class EEM {
            file = "\mymod\eem";
            class eemExport {};   // returns MYMOD_data
            class eemImport {};   // [data] call: replaces MYMOD_data, redraws, returns true
        };
    };
};
class CfgEEMCompat {
    class MYMOD {
        name = "My mod";
        role = "content";
        workshopId = "123456789";
        bridgeExport = "MYMOD_fnc_eemExport";
        bridgeImport = "MYMOD_fnc_eemImport";
    };
};
```

The contract:

- `export` takes no argument and returns a string or a plain array (numbers, strings, booleans, arrays). Anything else is not sent. Return `""` when there is nothing.
- `import` receives `[data]`. It returns `true` (or `"ok"`) when done, `"busy"` to be asked again later (while your own save runs), anything else for a refusal.
- `import` runs inside EEM's apply: do not call `collect3DENHistory` or open UI from it.
- Arrays are rebuilt with `parseSimpleArray`, so they arrive exactly as plain data.

In your mod's own addon, add no `requiredAddons` on EEM: without EEM, `CfgEEMCompat` is ignored.

A separate PBO that exists only for EEM (in your mod folder or a bridge mod) can require both:
`requiredAddons[] = {"EEM", "<target>"}` with `skipWhenMissingDependencies = 1`. The game then skips it when either
is missing. Details in [`addons/README.md`](../../addons/README.md#ship-your-own-mod-authors-and-bridge-mods).

<a id="deformer-a-bridge-in-an-official-addon"></a>

### Deformer: how is a mod with no export function bridged?

The official addon (`addons/deformer`) reads and writes Deformer's saved mission attribute itself.

| Deformer data | What it is |
|---|---|
| `GF_deformMission >> GF_deformString` | `"x"` followed by the compressed height map, often hundreds of thousands of characters |
| `GF_deformObjects` | the terrain objects it hid (`"id-id-"`) |

Deformer runs both strings through `compile` when it loads them, and exposes no export or import function. The
addon's three functions copy no Deformer code:

| Function | What it does |
|---|---|
| `EEM_addon_deformer_fnc_export` | reads Deformer's saved attribute |
| `EEM_addon_deformer_fnc_import` | writes it, sets the heights and Deformer's `GF_gridMap`, and has EEM put what stands there back on the ground |
| `EEM_addon_deformer_fnc_objects` | hides the listed terrain objects |

On import, only the grid points that differ are set; one that is no longer deformed goes back to its base height
(from `GF_gridMap`, so the base stays the real terrain's). Deformer's own load is not used since 0.7.1: it pins each
object at its old world height, which left objects under the ground after a restore. The string is read with
`parseSimpleArray`, never compiled. The rules keep code out of both strings: `numlist`
with prefix `"x"` for the map, `idlist` for the object list.

A copy switch or version restore with no Deformer state (it predates the first save) clears the terrain edits on each
PC that had seen a state in this session. The other copy's terrain is not left behind.

What it cannot do faithfully, and what the author could expose to fix it:

| Today | What would fix it |
|---|---|
| The addon answers `"busy"` while the toolbar is open, a save is pending or an object is being dragged. | An import function that merges with an edit in progress. |
| An import keeps Deformer's undo steps (`GF_history`) that share no point with the ground it changes, nor with a newer step it removes. | An import that extends the history. |
| Deformer nudges nearby objects by 0.01 mm on each stroke (every object by 0.0001 mm after a preview) to redraw them. EEM sends no transform under 1 mm, so small moves add up until one is sent. | Nothing needed. |
| The map is one value. Two people deforming at once: the last complete save wins and the other edits are lost. When two saves cross, the session can hold chunks of both; the author of the torn copy sends it again, twice at most. | A per-cell export (changed cells only). |
| Deformer allows about 10 million characters; the bridge sends at most 1000000. Above that, nothing is sent and the dock says "too large". | A per-cell export. |
| The export reads the mission attribute, which only changes when Deformer saves (5 s idle, or closing). | A "saved" event, or an export of the live grid. |
| Deformer parses the strings with `compile`. EEM's rules make that safe for remote data, and its import does not. | A parser that does not compile (`parseSimpleArray`). |
| `set3DENMissionAttribute` may not keep its value in a mission that was never saved (AGENTS.md 4.9). | Saving the mission once fixes it; an import function would avoid the attribute entirely. |

### CBA_A3: how are CBA settings shared?

Through a keyed bridge in an official addon, one key per mission setting. EEM itself never needs CBA_A3.

- Only `eem_addon_cba.pbo` requires `cba_settings`, with `skipWhenMissingDependencies = 1`.
- `tests/compat_tools.test.ts` checks that EEM's own `CfgPatches` requires no `cba_*` class, and that every staged addon PBO is skipped when its target is missing.
- A CBA function EEM's own SQF calls is read with `getVariable` and a default, since it is nil without CBA.
- Sources read: the PBOs of CBA 3.20.0 and tag `v3.20.0` of [github.com/CBATeam/CBA_A3](https://github.com/CBATeam/CBA_A3).

Keybindings, client and server settings (profile) and the `userconfig` settings file are local to each PC and stay
out.

??? info "What EEM does with each kind of CBA content"
    | CBA content | Where it lives | What EEM does |
    |---|---|---|
    | Mission settings (Addon Options, Mission tab) | `Scenario.cba_settings_hash`, a CBA hash `["#CBA_HASH#", [setting, ...], [[value, priority], ...], nil]` | Keyed bridge, one key per setting. The hash itself is `neverSend`: its `nil` element is not plain data, so the automatic walk never sent it anyway. |
    | "A settings file exists" flag | `Scenario.cba_settings_hasSettingsFile`, set by CBA on each save | `neverSend`: each PC computes its own. |
    | The mission's `cba_settings.sqf` | a file in the mission folder | Mission file sync, as a `.sqf`, so it needs code sync on. CBA reads it at mission load or preview: the receiver saves once and sees it in Addon Options after the next preview or load. A setting it fixes cannot be changed in Addon Options, and a remote change to that setting is held. |
    | Target debug (`cba_diagnostic`) | `Scenario.EnableTargetDebug`, a checkbox | Tier 1, automatic. |
    | Group callsign (`cba_common`) | CBA overrides the expression of the vanilla `Callsign` attribute | The value is the vanilla `groupID`, already synced. |
    | Attack, Defend, Patrol modules (`cba_modules`) | Logic attributes `CBA_Module<Name>_<argument>` | Tier 1, with `code` rules on `attackPosition`, `defendPosition`, `patrolPosition` (run through `call compile` by `CBA_fnc_getPosFromString`), `timeout` (`BIS_fnc_parseNumber` compiles text) and `executableCode`. |
    | Lobby Manager (`cba_ui`) | writes unit `description` and group `groupID`, moves units by cut and paste | The attributes sync as usual. A moved unit should arrive as a delete and a create with a new id; this was not measured. |

The addon's functions, in `addons/cba/functions`:

- `EEM_addon_cba_fnc_export` reads `cba_settings_hash` and returns `[[setting, [value, priority]], ...]`, or `false` when it cannot be read. Never `[]`, which would remove every setting.
- In the export, a text value of a setting that is not a `LIST`, or any value holding `<execute`, is code: marked `"hold"` while allow init code is off.
- `EEM_addon_cba_fnc_import` applies each setting through CBA's own `cba_settings_fnc_set [setting, value, priority, "mission", true]`. CBA checks the type, writes the hash and runs the change script, exactly like Addon Options.
- `[setting]` alone resets a setting to its default.
- The import answers `"busy"` while Addon Options (display 151) is open: closing it with OK writes the whole Mission tab from its own copy.
- A setting CBA refuses here (unknown on this PC, out of range, fixed by `cba_settings.sqf`), and code while code sync is off, are held: this PC does not send its own value back until it changes here.

Who checks code where:

| Where | Check |
|---|---|
| Client | import and export apply the code rule with `EEM_allowInit`; `compatCode` decides whether the addon's functions and `cba_settings_fnc_set` run (default `reviewed`: they run) |
| Server | a value containing `<execute` is refused while init code is off |
| Each receiver | other text is checked against its own settings registry before CBA sees it, since the server cannot know a setting's type |

The module arguments above are not in the server's code-key list; only `executableCode` matches there, through
`code`.

| Limit | Why |
|---|---|
| A number travels with 6 significant digits. | `str` rounds, and every member compares the same rounded text. |
| A non-host who joins a session with no CBA key keeps its own settings and does not send them. | Only the host or an admin seeds the session. |
| A PC without some mod cannot apply that mod's settings: they are held there, and a mission saved on that PC lacks them. | CBA refuses a setting it does not know. |
| A change script of another mod runs inside `cba_settings_fnc_set`, and its locals are not in the isolation list. | Only the reviewed mods' locals are listed. |
| Module position and timeout arguments do not travel while code sync is off. | CBA compiles them. |

<a id="diagnostics"></a>

## Diagnostics: why did a mod value not sync?

Turn on `[true] call EEM_fnc_compatDiag` on both PCs, edit one attribute, and filter the RPT on `compatDiag`:

```text
[EEM] compatDiag SEEN+SENT kind=Object key=a.PHEN_MP_ObjectScale uuid=... size=1   (sender)
[EEM] compatDiag APPLIED kind=Object key=a.PHEN_MP_ObjectScale uuid=...            (receiver)
[EEM] compatDiag REFRESHED kind=Object key=PHEN_MP_ObjectScale calls=2              (receiver)
```

| You see | Meaning |
|---|---|
| no `SEEN+SENT` on the sender | the sender never captured the edit |
| `REFUSED` or `HELD` on the receiver | it was not written: a rule, the code gate, or an attribute this game does not have |

<a id="data-for-the-dock-and-the-app"></a>

## What can the dock and the app read about mods?

The mod list, the per-sheet switch, the policy, the diagnostic switch and the official index.

| Data | Where |
|---|---|
| Mod list | `call EEM_fnc_compatList`, also `uiNamespace getVariable "EEM_compatMods"`: one HashMap per Eden mod |
| Per-sheet switch | `[id, enabled] call EEM_fnc_compatAddonSet` (returns `true` when the switch changed, then rescans); `profileNamespace getVariable "EEM_compatOff"` |
| Policy | `missionNamespace getVariable "EEM_compatCode"`: `off`, `reviewed`, `all` |
| Diagnostic switch | `[true] call EEM_fnc_compatDiag`; `uiNamespace getVariable "EEM_compatDiagOn"` |
| Official index | `site/data/addons.json`, committed, read by the website |

`unsupported` means an addon that declares `is3DENMod` but has no Eden attribute and no sheet: whatever it stores is
invisible to EEM.

How the EEM app finds unofficial addons (Workshop items and local folders) is specified in
[`addons/README.md`](../../addons/README.md#how-the-app-finds-unofficial-addons-contract-for-the-native-app).

??? info "Fields of a mod list entry and of the official index"
    A mod list entry holds: `addon`, `mod`, `name`, `status` (`auto`, `sheet`, `bridge`, `unsupported`), `source`
    (`author`, `bridge`, `official`), `sheet`, `attributes`, `carriesCode`, `reviewed`, `allowed`, `role`,
    `workshopId`, `url`, `bridge` (transfer status), `others`, `problems`, `id`, `version`, `official`, `enabled`,
    `loaded`, `targetLoaded`.

    The official index (`site/data/addons.json`) has the same content as `build/addons-index.json` (read by the app)
    and `build/compat-index.json` (an older name kept for local tools). Both are generated and not in git. Under
    `mods`: id, name, version, authors, target, Workshop id and link, source link, role, tier, status, notes, minimum
    EEM version, PBO name.

<a id="addons-folder"></a>

## The addons folder: what do the game and the app agree on?

One folder, one format, read the same way by the game (extension `addons.*`, `extension/eem_extension.cpp`) and by
the app (`app-native/src/core/addon_import.rs`, `compat.rs`). Nothing is downloaded by either: a person puts a
folder or a zip there, or pastes a path.

| Item | Value |
|---|---|
| Folder | `%LOCALAPPDATA%\EEM\addons`, made on first use. The game ignores `EEM_HOME`; the app uses `EEM_HOME\addons` when it is set, so the two agree only when it is not |
| One item | A mod folder `@Name\` holding `addons\*.pbo`, one PBO with an uncompressed `config.cpp` or `config.bin` that declares `CfgEEMCompat` as a whole word (`CfgEEMCompatOfficial` alone does not count) |
| Optional details | `addon.json` at the root (under 256 KB, needs `name` or `title`): `id`, `version`, `authors` (8 at most, 60 characters each), `target`, `workshopId`, `url` / `steamUrl` (kept only on `steamcommunity.com` or `github.com`), `source` (`github.com` only), `role` (`editor` or `content`), `minEem`. Without it, `meta.cpp` (`name`, `publishedid`), then the folder name |
| Folder names | `@` then letters, digits, `_ - .` (anything else becomes `_`), 60 characters, `@addon` when empty: safe on a `-mod=` line. An item already in the folder whose path a `-mod=` line cannot carry (`; " < > \| & \` $`) is refused as `bad-name` |
| Zips | A `.zip` dropped in the folder is unpacked by **Check again** into `@Name\`, then moved to `addons\.zips\`; a refused zip stays where it is. The mod folder inside a zip is the shallowest folder holding `addons\*.pbo` |
| Skipped | Names starting with `.` (`.zips`, the `.import-*` staging folders of both programs), links and junctions (refused as `link`), symbolic links inside a zip (refused) |
| Caps | Folder: 20000 files, 2 GB. Zip: 512 MB, 20000 entries, 1 GB unpacked, stored or deflate only, no encryption, no zip64, every CRC checked. PBO header read up to 4 MB, config up to 16 MB, 400 PBOs per item, 64 items per check |
| Writes | Into a staging folder `addons\.import-<hex>`, checked as an addon there, then renamed into place: a refused item leaves nothing behind |

Refusal codes, as the extension sends them in `reason` (the app's `ImportErr` maps onto them):

| Code | Meaning |
|---|---|
| `not-found` | the path does not exist |
| `not-addon` | no `addons\*.pbo` declares `CfgEEMCompat` (or its config is compressed), or a file that is neither a folder nor a zip |
| `is-eem` | the folder holds `eem.pbo`: EEM itself |
| `too-large` | over one of the caps above |
| `bad-zip` | not a zip, cut short, encrypted, zip64, another compression method, a checksum mismatch |
| `unsafe-name` | a zip entry Windows would not write as listed: `\`, `:`, one of `<>"?*` or a vertical bar, a control character, a leading `/`, an empty, `.` or `..` part, a part ending with a dot or a space, a device name (`NUL`, `CON.txt`, `COM0`-`COM9`, `LPT¹`, `CONIN$`, ...), or two entries that are one file once case is folded. Checked before anything is written, so nothing is. The same names and verdicts as the app's reader: `tests/fixtures/entry_names.json` |
| `exists` | a folder of that name is already there; nothing is overwritten |
| `link` | the item or its `addons\` is a link or junction, or a zip holds a symbolic link |
| `bad-name` | an item whose path a `-mod=` line cannot carry |
| `io` | a read or a write failed |

`addons.status` answers `done|{"dir", "hasAdd", "add", "rows", "more"}`; a row holds `folder`, `from` (`folder` or
`zip`), `ok`, `new`, `reason`, `detail`, `id`, `name`, `version`, `authors`, `target`, `workshopId`, `url`, `source`,
`role`, `minEem`, `code` (a PBO holds `.sqf` / `.sqs` / `.fsm` / `.sqfc` files, or its config names `CfgFunctions`,
`EventHandlers` or CBA's `Extended_PreInit` / `Extended_PostInit`), `files`, `bytes`, `onLine` (this game was started
with the folder on its `-mod=` line; a `-par` file is not read). Rows that do not fit the caller's buffer are counted in
`more`. `addons.check`, `addons.add` and `addons.open` are refused during an Eden preview.

What the game cannot do: load a PBO it did not start with. Arma reads mods from `-mod=` at start, so an item added
from the game ends in "turn the mod on in the EEM app (Mods page) or the Arma launcher, then restart". And once Arma
loads a mod, its own scripts (`preInit`, `CfgFunctions`, Extended Event Handlers) run whatever EEM decides: `code` is
a warning, not a gate. The gate EEM does control is the sheet's functions: under the session policy `all`, a sheet
with functions EEM's maintainers have not reviewed also needs this PC's own yes (`EEM_fnc_addonTrust`, stored in
`profileNamespace` `EEM_compatTrusted` as `id|functions`, so an update that calls something new asks again). The yes
is asked in the Addons window, naming the addon and its authors, and takes a second click.

<a id="adding-an-official-addon"></a>

## Adding an official addon: what are the steps?

Write `addons/<id>/addon.json` and `sheet.hpp`, run the generators, build, and paste the check output into the pull
request. The folder layout and the build are in [Tools](tools.md#what-is-in-an-official-addon-folder); every
`addon.json` field is in [`addons/README.md`](../../addons/README.md).

1. Write `addons/<id>/addon.json`: id = folder name, semver `version` and `minEem`, https links on steamcommunity.com or github.com only, the files you `read`.
2. Write `sheet.hpp` with one class, opened by a comment that says where each fact comes from. No `#include`, no `#define`, none of the fields `addon.json` owns.
3. If the sheet names functions, read them in the mod's PBO and list them in `reviewed`. An official sheet cannot name an unreviewed function.
4. Run `node tools/compat_lint.cjs`.
5. Run `node tools/gen_compat.cjs`. It rewrites `fn_compatReviewed.sqf`, `site/data/addons.json` and the two index copies under `build/`. `addon/config.cpp` is not touched; it keeps an empty `CfgEEMCompatOfficial`.
6. Run `node tools/gen_compat.cjs --check`.
7. Build with `python tools/pack_pbo.py`. It packs `eem_addon_<id>.pbo` next to `eem.pbo`.
8. Run `node tools/compat_check.cjs "<path to the mod folder>"` and paste the output into the PR.
9. Run `node tools/compat_manifest.cjs <id>`. It writes `addons/<id>/manifest.json` (mod version, `CfgPatches`, Eden attributes, functions), which `tests/compat_manifest.test.ts` checks the sheet against.
10. Say in the PR what you checked in Arma and what you did not.

Never copy the mod's code into the sheet or into EEM. A sheet names things; it does not reimplement them. After a mod
update, `node tools/compat_manifest.cjs --check` tells you whether the manifest is stale.

<a id="testing-a-sheet"></a>

## How do I test a sheet?

Statically with three tools, then in Arma with the autotest and `compatDiag`.

| Check | What it does |
|---|---|
| `node tools/compat_check.cjs <mod folder or addon.pbo>` | lists what EEM would detect: attributes, which fall under the code gate, sheets and their problems, the resulting status |
| `node tools/compat_lint.cjs path/to/config.cpp` | checks your own `CfgEEMCompat`; `node tools/compat_lint.cjs path/to/folder` checks a folder holding an `addon.json` |
| `tests/compat_manifest.test.ts` | without the mods installed, checks that each official sheet names only attributes and functions in its `manifest.json` |
| Autotest `AT201` to `AT232` | `AT227` is the keyed bridge, `AT228` to `AT232` are CBA_A3. A case that needs a mod skips with a reason when it is not loaded |
| Two real Eden editors | `compatDiag` on both sides, edit one attribute, look for the three [diagnostic lines](#diagnostics) on each side |

`compat_check` reads binarized `config.bin` itself. A text `config.cpp` that includes files from outside the addon
needs CfgConvert from the Arma 3 Tools, used when installed (or set `EEM_CFGCONVERT`); it never ships with EEM.
Compressed (LZSS) PBO entries are listed as not read.

To run the autotest with the mods, give `tools/rpt_wait.cjs` the whole `-mod=` list, for example
`--mod "@EEM-TEST;@CBA_A3"` (see [Testing](testing.md)).
