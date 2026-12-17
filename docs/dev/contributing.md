# Contributing

!!! abstract "In short"
    Run the checks before and after your change. Edit sources, never generated files. Prove SQF in Arma with the
    autotest. Pull request rules are in [CONTRIBUTING.md](../../CONTRIBUTING.md); engine pitfalls are in
    [AGENTS.md](../../AGENTS.md) section 4.

## Run the checks first

Run them before you start, so you know the tree was green, and again before you push. `tools\dev.bat check` runs
the no-game ones in one go and lists what failed at the end; the protocol tests are `tools\dev.bat test protocol`.
Every tool and its arguments: [tools/README.md](../../tools/README.md).

```bash
node tests/run.ts
cd tests && ./node_modules/.bin/tsc --noEmit -p tsconfig.json && cd ..
node tools/module_shape.cjs
node tools/sqf_lint.cjs
node tools/config_lint.cjs
node tools/check_dialog.cjs
node tools/theme.test.mjs
node tools/i18n.test.mjs
node tools/gen_i18n.cjs --check
node tools/sync_assets.cjs --check
node tools/prebuilt_dll.cjs
node tools/docs_check.cjs
node security/gate.test.mjs
node security/semgrep-sqf.test.mjs
node security/deps.test.mjs
node security/deps.mjs
```

If one fails before you touched anything, say so in the pull request rather than fixing it on the side. Most breakage
here is mechanical: the code is valid, it loads, and it does nothing. Every check exists because that happened once.

The full list, with the Rust and panel checks, is in [AGENTS.md](../../AGENTS.md) section 5.

<a id="repository-layout"></a>

## Where does each part live?

One top-level folder per part:

| Folder | What it is |
|---|---|
| `.github/` | CI workflows (tests, security gate, performance, site) |
| `addon/` | the Arma mod: SQF functions, `config.cpp`, the Eden panel, `data/` (PAA files inside the PBO) |
| `addons/` | official compatibility addons, one folder per mod ([Mod compatibility](mod-compat.md)) |
| `app/` | the Tauri shell of the 0.6 desktop app; frozen, no longer shipped, replaced by `app-native/` |
| `app-native/` | the native Rust desktop app, shipped as `EEM.exe` ([App](app.md)) |
| `assets/` | the one source of brand files: mark, wordmark, posters, fonts, textures, icons, mod images (`assets/README.md`) |
| `bench/` | benchmarks and the capacity test |
| `build/` | build output, not in git: staged mods (`@EEM`, `@EEM-TEST`), the DLL, compatibility indexes, screenshots |
| `console/` | sources of the server console page (folded into the servers by `tools/gen_console.cjs`) |
| `deploy/` | Docker files and the Linux systemd unit for the server |
| `dist/` | release output, not in git: `tools/build_release.bat` writes the release folder and zip there |
| `docs/` | this documentation (`user/`, `dev/`, `releases/`), in English and French, and the Steam Workshop page texts (`workshop/`, not published on the site) |
| `eem-common/` | Rust code shared by the native app and the Rust server |
| `extension/` | the C++ extension `EEM_x64.dll`: transport, mission files, local server, tunnel |
| `i18n/` | the single source of every user-facing string |
| `installer/` | Windows installers (NSIS, MSI, BetterInstaller) and the release kit, in today's releases; being retired |
| `keys/` | `EEM.bikey`, the public half of the signing key, copied into every signed mod. The private key never lives in the repository |
| `prebuilt/` | `EEM_x64.dll` and its stamp: the one extension DLL in git, for a machine without MSVC ([Build](build.md#the-extension)) |
| `security/` | the security gate and its tests, scanner settings |
| `server-rs/` | the session server, shipped as `eem-server.exe`, and the `eem` command line ([Server](server.md#rust-server)) |
| `site/` | the website (mostly generated, see `site/README.md`) |
| `tests/` | the protocol and server suite, run by `node tests/run.ts`; its typecheck tooling (`tests/package.json`) |
| `theme/` | `tokens.json`, the single source of colours, fonts and motion |
| `tools/` | generators, linters, packers, and the `eem.bat` and `build_release.bat` entry points |

The root holds only the READMEs, `LICENSE`, `CHANGELOG.md`, `CONTRIBUTING.md`, `AGENTS.md`, `version.json` (every
version number), `netlify.toml` (Netlify reads it there), `mkdocs.yml`, `requirements-docs.txt` and the dot-files.

<a id="sqf-mistakes-that-keep-coming-back"></a>

## Which SQF mistakes does new code hit most?

These five. [AGENTS.md](../../AGENTS.md) section 4 has the full list.

1. A local declared on one line may not be visible on the next inside a nested block. Write the expression on one
   line.
2. A command is not a suffix. `displayCtrl` takes the display first: `_display displayCtrl _idc`. One wrong form
   stops the whole file from loading.
3. `exitWith` leaves one scope, not the function. Inside a `forEach` it ends the loop. To stop the function, set a
   flag and exit at the top level.
4. `config.cpp` has no loop variable. `idc = 90 + i;` gives every control the same id. Use one literal per class, or
   let the generator write the block.
5. No markup in `RscStructuredText`. Only `<br/>` is reliable. Colour and size go through the control's properties.

```sqf
// fragile
private _set = {
    params ["_idc", "_text"];
    private _c = _d displayCtrl _idc;
};

// safe
private _set = { private _c = (_this select 0) displayCtrl (_this select 1); };
```

The error for the fragile form blames `displayCtrl`, and its line number does not match the file: comments are
removed before compilation. Trust the RPT's file name, not the line number, and read the whole function.

<a id="changing-the-eden-panel"></a>

## How do I change the Eden panel?

Edit `tools/gen_dock.cjs`, never the block between `EEM-UI-BEGIN` and `EEM-UI-END` in `addon/config.cpp`. The panel's
controls are generated.

```bash
node tools/gen_dock.cjs            # rewrite the block
node tools/gen_dock.cjs --check    # fail if the block is stale
node tools/dock_geometry.cjs       # every label fits its control, EN and FR
node tools/check_dialog.cjs        # every button has a handler
```

| You add | You also need | Checked by |
|---|---|---|
| a label or tooltip | `eden.<Class>` (and `eden.<Class>.tip`) in `i18n/strings.json`, every language. The generator also writes `addon/stringtable.xml` and `addon/functions/fn_uiStrings.sqf` | `dock_geometry` fails on a literal word left in the UI |
| a button | a `case` in `addon/functions/fn_dockAct.sqf` | `check_dialog` fails on a button that shows but does nothing |
| an SQF function | a declaration under `CfgFunctions` in `addon/config.cpp`, and a caller | `tests/pump_contract.test.ts` fails on a function with no caller |
| a renamed button or card | the user pages updated, both languages | `node tools/docs_check.cjs` fails on a bold label no longer in `i18n/strings.json` |

A function nothing calls loads without error and quietly takes its feature with it.

<a id="changing-a-text"></a>

## How do I change a text?

Through `i18n/strings.json`. No user-facing string is hardcoded.

1. Add the key in both `en` and `fr`.
2. Run `node tools/gen_i18n.cjs`.
3. In SQF: `["msg.myKey", _arg] call EEM_fnc_tr`. A count: `["msg.things", _n, _n] call EEM_fnc_trPlural` with
   `msg.things.one` and `msg.things.other`.

`tools/i18n.test.mjs` rejects a key missing in one language, a lost or extra placeholder, a key nothing uses, a
hardcoded `systemChat`, and an English literal handed to the screen from SQF. Mark a deliberate one, such as a
product name, with `// i18n-keep`.

Adding a language: [Translating EEM](translating.md).

<a id="changing-a-colour"></a>

## How do I change a colour?

Edit `theme/tokens.json`, the only source, then run `node tools/gen_theme.cjs`. It regenerates the SQF, CSS, server
and native app copies ([list](#files-you-do-not-edit-by-hand)). `tools/theme.test.mjs` fails if they drift.

<a id="changing-a-brand-file"></a>

## How do I change a logo, font or icon?

1. Edit the file under `assets/`. Brand files live there and nowhere else.
2. Run `node tools/sync_assets.cjs` to refresh the copies other parts read. `--check` fails on a stale copy.

Files derived by a generator rather than copied (the PAA images, installer art) are listed in `assets/README.md`,
with the command that rebuilds them.

<a id="changing-the-protocol"></a>

## How do I change the protocol?

By adding only. An older client must keep working: it ignores what it does not know.

1. Add the field or message kind.
2. Validate it on the server.
3. Document it in [Protocol](protocol.md).
4. Add a test with a scripted client in `tests/`.
5. Run `node tools/check_protocol_kinds.cjs`: the addon and the server must agree on message kinds.

The Rust server's project model (history, copies, replicas, host handoff) is specified in
[PROJECTS.md](../PROJECTS.md). On a server that advertises `projects`, that file wins over the protocol page.

<a id="changing-the-docs"></a>

## How do I change the docs?

Edit both `name.md` and `name.fr.md`, then run `node tools/docs_check.cjs` and `python -m mkdocs build --strict`.
Both must pass with zero warnings. How the site builds is in [Build](build.md#the-docs-site).

| Rule | Detail |
|---|---|
| Where | user pages in `docs/user/`, developer pages in `docs/dev/`, both languages complete. A French page is written in French, not run through a translator |
| New page | goes in the `nav` of `mkdocs.yml` and in `tools/site_docs/nav.cjs` (the native app reads it). `docs_check` fails when they disagree |
| Links | relative `.md` links (`../user/hosting.md`; the French page links the `.fr.md`). Anchors are GitHub-style. A French heading other pages link to carries an `<a id="...">` with the English anchor |
| Bold | only UI labels: a value of `i18n/strings.json` in the page's language, or listed in a `<!-- ui-extra: ... -->` comment (labels from Windows, Arma or Steam). For emphasis, rewrite the sentence |
| Boxes | a quote that starts with `> **Note**`, `> **Tip**`, `> **Warning**` or `> **If it goes wrong**` (French: `Remarque`, `Astuce`, `Attention`, `En cas de pépin`) becomes a box on the site and stays readable on GitHub |
| Style | short sentences, real commands and button labels, tables only for lists of facts. French pages use "vous" |

<a id="trying-it-in-arma"></a>

## How do I try a change in Arma?

Build the autotest mod, start Arma with it, open Eden. No static check replaces this step.

```bash
python tools/pack_pbo.py --force-autotest
```

1. The build writes `build/@EEM-TEST`.
2. Start Arma with that mod and open Eden. The autotest starts by itself. There is no `EEM_test_run` function.
3. Read the result in the RPT (`%LOCALAPPDATA%\Arma 3\*.rpt`): a `DONE pass=... fail=... skip=...` line. If the run
   stops before `DONE`, nothing was tested.

`tools\test_game.bat` does the launching and waiting for you. Read the RPT after every build, even when the autotest
passes: a file the engine refused shows up only there, as `File eem\functions\fn_X.sqf..., line N`.

Real multiplayer needs two PCs. One PC can prove the server, one real Arma and a scripted peer
([Testing](testing.md)).

<a id="writing-a-test"></a>

## How do I write a test?

Make it fail when the behaviour breaks. Grepping the source for a function name does not count: break the code once
and watch your test fail before you trust it.

| Kind | Where | How it runs |
|---|---|---|
| Server and app | `tests/*.test.ts` | `node tests/run.ts`, or one file passed to `node`. Each starts a real server on a free port and talks to it with scripted clients |
| In-engine | an `addon/functions/at/fn_at*.sqf` file called from `addon/functions/at/fn_atCoverage.sqf` | the autotest, through `EEM_fnc_atCheck`. Its fourth argument, the skip reason, is a string |

Case numbers and the full method are in [Testing](testing.md).

<a id="files-you-do-not-edit-by-hand"></a>

## Files you do not edit by hand: which, and what writes them?

These. Editing one is wasted work, not an error: the next generator run overwrites it.

| File | Written by |
|---|---|
| `addon/functions/fn_themeColor.sqf`, `app-native/src/gen/theme.rs`, `console/theme.css` | `tools/gen_theme.cjs` |
| `addon/functions/fn_tr.sqf`, `addon/functions/fn_langList.sqf`, `app-native/src/gen/i18n.rs`, `console/i18n.js` | `tools/gen_i18n.cjs` |
| `addon/functions/at/fn_atCodeKeyCases.sqf` | `tools/gen_codekeys.cjs`, from `tests/fixtures/code_keys.json` (the code-gate list shared with the server; `--check` fails when they differ) |
| the `EEM-UI` and `EEM-MOD` blocks in `addon/config.cpp`, `addon/stringtable.xml`, `addon/functions/fn_uiStrings.sqf`, `tools/mod.cpp` | `tools/gen_dock.cjs` |
| `addon/functions/fn_compatReviewed.sqf`, `build/addons-index.json`, `build/compat-index.json`, `site/data/addons.json`, the `eem_addon_<id>.pbo` files | `tools/gen_compat.cjs` (packed by `tools/pack_pbo.py`), from `addons/<id>/addon.json` and `sheet.hpp` ([Mod compatibility](mod-compat.md)) |
| `site/img/eem-mark.svg`, `site/img/og-eem.png` | `tools/sync_assets.cjs`, copies of `assets/` ([assets/README.md](../../assets/README.md)) |
| `assets/arma/`, `assets/wordmark/`, `assets/icon/tb_*.png`, `addon/data/*.paa` | `tools/gen_logo.py`, `tools/gen_icons.py` |
| version constants | `tools/gen_version.cjs`, from `version.json` |
| `build/`, `*.pbo` | `tools/pack_pbo.py`, `extension\build.bat` (`build/dll/`), and the tools that write next to them; not in git |
| `prebuilt/EEM_x64.dll` and its `.json` stamp | `extension\build.bat`, then `node tools/prebuilt_dll.cjs --update` |
| `site/docs/` | `python -m mkdocs build` |
| `tests/RESULTS.md` | `node tests/run.ts` |
| the reports in `security/reports/` | the CI workflows |

<a id="where-to-read-next"></a>

## Where do I read next?

- [Architecture](architecture.md): how the pieces talk to each other
- [Protocol](protocol.md): the wire format
- [Build](build.md): building every part
- [Testing](testing.md): what is tested and how
- [Security](security.md): the security model and the CI gate
- [Release](release.md): versions, signing and the Workshop
