# Contributor guide

How to change EEM without breaking it. The rules a pull request must meet are in
[`CONTRIBUTING.md`](../CONTRIBUTING.md); the full list of engine pitfalls is in
[`AGENTS.md`](../AGENTS.md). This page is the practical part.

Most breakage here is mechanical: the code is valid, it loads, and it does nothing.
The checks below exist for that reason.

## Run the checks first

```bash
node tests/run.ts
cd server && ./node_modules/.bin/tsc --noEmit -p tsconfig.json && cd ..
node tools/module_shape.cjs
node tools/sqf_lint.cjs
node tools/config_lint.cjs
node tools/check_dialog.cjs
node tools/theme.test.mjs
node tools/i18n.test.mjs
node security/gate.test.mjs
node security/semgrep-sqf.test.mjs
```

Run them before you start, so you know the tree was green, and again before you push.

## Where things live

| Folder | What it is |
|---|---|
| `addon/` | the Arma mod: SQF functions, `config.cpp`, the Eden panel |
| `extension/` | the C++ extension (`EEM_x64.dll`): network transport and mission files |
| `server/` | the session server (TypeScript, runs on Node without a build) |
| `launcher/`, `app/` | the desktop app: a local Node service, its web UI, and the Tauri shell |
| `tests/` | server and launcher tests, run by `node tests/run.ts` |
| `tools/` | generators, linters, packers |
| `theme/`, `i18n/` | the single source for colours and for every user-facing string |
| `site/` | the website |

## SQF mistakes that keep coming back

`AGENTS.md` section 4 has the full list. These five are the ones new code hits most.

**1. A local declared on one line may not be visible on the next inside a nested
block.** Write the expression on one line.

```sqf
// fragile
private _set = {
    params ["_idc", "_text"];
    private _c = _d displayCtrl _idc;
};

// safe
private _set = { private _c = (_this select 0) displayCtrl (_this select 1); };
```

The error message blames `displayCtrl`, not `params`, and its line number does not
match the file because comments are removed before compilation.

**2. A command is not a suffix.** `displayCtrl` takes the display first:
`_display displayCtrl _idc`. One wrong form stops the whole file from loading.

**3. `exitWith` leaves one scope, not the function.** Inside a `forEach` it ends the
loop; inside a nested `if` it only leaves that `if`. If you mean "stop the function", set a flag
and exit at the top level.

**4. `config.cpp` has no loop variable.** `idc = 90 + i;` gives every control the same
id. Use one literal per class, or let the generator write the block.

**5. No markup in `RscStructuredText`.** Only `<br/>` is reliable. Colour and size go
through the control's properties.

## Changing the Eden panel

The panel's controls are generated. Edit `tools/gen_dock.cjs`, never the block between
`EEM-UI-BEGIN` and `EEM-UI-END` in `addon/config.cpp`.

```bash
node tools/gen_dock.cjs            # rewrite the block
node tools/gen_dock.cjs --check    # fail if the block is stale
node tools/dock_geometry.cjs       # every label fits its control, EN and FR
node tools/check_dialog.cjs        # every button has a handler
```

A label or tooltip in the generator is `T`: its text is `eden.<Class>` (and `eden.<Class>.tip`)
in `i18n/strings.json`, in every language. The generator also writes `addon/stringtable.xml`
(first paint in the game's language, the only way a menu tooltip is translated) and
`addon/functions/fn_uiStrings.sqf` (what `fn_uiLabels` re-applies when the player picks
another language in EEM). `dock_geometry` fails on a literal word left in the UI.

A new button needs a `case` in `addon/functions/fn_dockAct.sqf`. `check_dialog`
fails on a button that shows but does nothing.

A new SQF function must be declared under `CfgFunctions` in `addon/config.cpp`, and
something must call it: `tests/pump_contract.test.ts` fails on a function with no
caller.

## Changing a text

No user-facing string is hardcoded. Everything goes through `i18n/strings.json`.

1. Add the key under both `en` and `fr`.
2. Run `node tools/gen_i18n.cjs`.
3. In SQF: `["msg.myKey", _arg] call EEM_fnc_tr`. A count: `["msg.things", _n, _n] call EEM_fnc_trPlural` with `msg.things.one` and `msg.things.other`.

Adding a language: its table (`"de": { ... }`) and its own name (`"lang.de": "Deutsch"`) in
`i18n/strings.json`, then `gen_i18n` and `gen_dock`. `tools/lib/langs.cjs` already knows how
Arma names every language and how it counts; the language switch, the EEM menu and
`fn_langList` pick it up by themselves.

`tools/i18n.test.mjs` rejects a key missing in one language, a lost or extra
placeholder, a key nothing uses, a hardcoded `systemChat`, an Eden UI text copied from
English, and an English literal handed to the screen from the dock or main-menu SQF
(mark a deliberate one, such as a product name, with `// i18n-keep`).

## Changing a colour

`theme/tokens.json` is the only source.

```bash
node tools/gen_theme.cjs
```

This regenerates `fn_themeColor.sqf`, `theme.css` and `server/src/palette.ts`.
`tools/theme.test.mjs` fails if they drift, including the values inlined in
`config.cpp`.

## Changing the protocol

Additions only. Add the field or message kind, validate it on the server, document it
in `docs/PROTOCOL.md`, and add a test with a scripted client in `tests/`. An older
client must keep working: it ignores what it does not know.
`node tools/check_protocol_kinds.cjs` checks that the addon and the server agree on
message kinds.

## Trying it in Arma

This is the step most often skipped, and static checks cannot replace it.

```bash
python tools/pack_pbo.py --force-autotest
```

This builds `build/@EEM-TEST`. Start Arma with that mod and open Eden: the autotest
starts by itself and writes its result to the RPT log
(`%LOCALAPPDATA%\Arma 3\*.rpt`):

```
DONE pass=… fail=… skip=…
```

Read the RPT after every build, even when the autotest passes. A file the engine
refused shows up there as `File eem\functions\fn_X.sqf..., line N` and nowhere else.
There is no `EEM_test_run` function; opening Eden with the test build is the only
trigger.

If the run stops before `DONE`, nothing was tested. Do not report it as a pass.

Real multiplayer needs two PCs. One PC can prove the server, one real Arma and a
scripted peer.

## Writing a test

Server and launcher tests are plain files in `tests/` named `*.test.ts`, run with
`node tests/run.ts` or one at a time with `node tests/name.test.ts`. They start a real
server on a free port and talk to it with scripted clients.

In-engine cases go in an `addon/functions/fn_at*.sqf` file called from
`fn_atCoverage.sqf`, using `EEM_fnc_atCheck`. Its fourth argument, the skip reason, is
a string.

Break the code once and watch your test fail before you trust it.

## Files you do not edit by hand

| File | Written by |
|---|---|
| `addon/functions/fn_themeColor.sqf` | `tools/gen_theme.cjs` |
| `launcher/src/ui/theme.css` | `tools/gen_theme.cjs` |
| `server/src/palette.ts` | `tools/gen_theme.cjs` |
| `addon/functions/fn_tr.sqf` | `tools/gen_i18n.cjs` |
| `launcher/src/i18n.js` | `tools/gen_i18n.cjs` |
| the `EEM-UI` block in `addon/config.cpp` | `tools/gen_dock.cjs` |
| `addon/stringtable.xml`, `addon/functions/fn_uiStrings.sqf` | `tools/gen_dock.cjs` |
| `addon/functions/fn_langList.sqf` | `tools/gen_i18n.cjs` |
| version constants | `tools/gen_version.cjs`, from `version.json` |
| `build/`, `*.pbo` | `tools/pack_pbo.py` |
| `tests/RESULTS.md` | `node tests/run.ts` |
| `security/reports/*` | the CI workflows |

Editing a generated file is not an error; the next generator run overwrites it.

## Where to read next

- [GETTING_STARTED.md](GETTING_STARTED.md) and [GUIDE.md](GUIDE.md): using the product
- [BUILD.md](BUILD.md): building every part
- [ARCHITECTURE.md](ARCHITECTURE.md): how the pieces talk to each other
- [PROTOCOL.md](PROTOCOL.md): the wire format
- [TESTING.md](TESTING.md): what is tested and how
- [SECURITY.md](SECURITY.md): the security model and the CI gate
- [TROUBLESHOOTING.md](TROUBLESHOOTING.md): a symptom and its cause
