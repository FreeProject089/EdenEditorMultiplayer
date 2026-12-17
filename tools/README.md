# tools/: the developer tools

Français : [README.fr.md](README.fr.md).

Every script that builds, checks, generates or ships EEM lives here. You do not need to remember their names:
`tools\dev.bat` is one front door to all of them.

```bat
tools\dev.bat                      the command list, grouped by job
tools\dev.bat help gen dock        one command: its tool, what it does, its arguments
tools\dev.bat gen dock --check     run it (everything after the name goes to the tool as is)
```

`dev.bat` only dispatches. It prints the exact command line it runs (`> node tools/gen_dock.cjs --check`), so you
learn the real tool, and every tool still runs on its own exactly as before: the docs, `AGENTS.md` and CI call them by
name. `dev` options go before the group: `tools\dev.bat --print check` shows what would run and runs nothing. A
`--help` or `-h` after a command shows that command's help instead of running it, because some tools take any
unknown argument as "go" (`build_release.cjs` starts the real build).

Needs Node.js 22.18 or newer. Each tool below says what else it needs.

## I want to...

| I want to... | Run |
|---|---|
| check my change before a commit (no game, about a minute) | `tools\dev.bat check` |
| also run the protocol tests and what CI runs | `tools\dev.bat check ci` |
| regenerate everything after editing a source (UI, texts, theme...) | `tools\dev.bat gen` |
| see whether a generated file is stale | `tools\dev.bat gen --check` |
| build the mod and install it next to Arma | `tools\dev.bat build mod --test` |
| prove it works in the game (autotest, one `DONE` line) | `tools\dev.bat test game` |
| add or update a translation | `tools\dev.bat i18n new de`, then `tools\dev.bat i18n status de` |
| build the whole release | `tools\dev.bat release build --version x.y.z` |
| make the pictures of a release | `tools\dev.bat release images` |
| build the docs site | `tools\dev.bat site docs`, then `tools\dev.bat site build` |
| read a problem report a user sent | `tools\dev.bat diag report EEM-report-....zip` |

## Adding a tool

Put it in `tools/`, then add its row to `COMMANDS` in `tools/dev.cjs` (group, file, one line, what it does, every
argument and environment variable, both languages) and run `node tools/dev.cjs readme`. A library, a data file or a
wrapper goes in `NOT_A_COMMAND` with the reason instead. `tools/dev.test.cjs` (part of `tools\dev.bat check`) fails
on a tool that is in neither, on a documented flag the tool does not contain, and on a README that is not what the
table says.

Files here that are not commands: `lib/` (shared code), `mkdocs/` (MkDocs hooks and theme overrides),
`site_docs/nav.cjs` (the docs page list for the site and app builds), `site_pages/` (the website's templates),
`mod.cpp` (written by `gen dock`), the wrappers listed in `NOT_A_COMMAND`, and `signing.local.json` (the owner's
private, git-ignored signing settings: never commit it).

Everything below this line is generated from the table in `tools/dev.cjs`.

<!-- dev.cjs readme: generated from the table in tools/dev.cjs, do not edit by hand -->

## Checks (no game) (`check`)

Static checks and self-tests: what to run before a commit.

`tools\dev.bat check` runs every check of this group except `ci`, one after the other, then lists the ones that failed (non-zero exit code if any did). `--all` adds the slow ones (marked *slow*). The generators marked *--check* below are part of it too.

| Command | Tool | What it does |
|---|---|---|
| `check ci` | `tools/check.bat` | What CI runs on Windows: protocol tests, typecheck, linters, security, budgets. |
| `check module` | `tools/module_shape.cjs` | TypeScript module shape: CommonJS at run time, `import type` only (AGENTS.md 3). |
| `check types` | `tests/node_modules/typescript/bin/tsc` | Typecheck of the test suite (tsc --noEmit). |
| `check sqf` | `tools/sqf_lint.cjs` | SQF structure: bracket balance, `$name` typos, duplicate autotest ids. |
| `check config` | `tools/config_lint.cjs` | addon/config.cpp braces, brackets and duplicate declarations. |
| `check kinds` | `tools/check_protocol_kinds.cjs` | Every message kind the addon sends is accepted by the server, and the reverse. |
| `check dialog` | `tools/check_dialog.cjs` | Eden UI wiring: every button has an action, every action a case, every idc exists. |
| `check idc` | `tools/check_idc.cjs` | No two controls of the RscDisplayEEM* dialogs share an idc. |
| `check geometry` | `tools/dock_geometry.cjs` | Every label of the Eden panel fits its control, in every shipped language. |
| `check compat` | `tools/compat_lint.cjs` | Checks compatibility sheets: the official addons, or the files you name. |
| `check encoding` | `tools/check_encoding.cjs` | No CJK or replacement character outside languages.json, no CRLF where .gitattributes wants LF. |
| `check dll` | `tools/prebuilt_dll.cjs` | prebuilt/EEM_x64.dll is not older than extension/’s source. |
| `check docs` | `tools/docs_check.cjs` | docs/user and docs/dev: both languages, navs, links, real files and flags, UI labels, version stamp. |
| `check theme` | `tools/theme.test.mjs` | theme/tokens.json drives every derived file; no hand edit, no drift. |
| `check i18n` | `tools/i18n.test.mjs` | Translations against each other and the call sites: no missing key, no dropped placeholder. |
| `check bi-env` | `tools/bi_env.test.cjs` | Unit test of the BetterInstaller rebuild environment (tools/lib/bi_env.cjs). |
| `check markdown` | `tools/markdown.test.mjs` | The site’s Markdown renderer escapes everything it emits. |
| `check versions` | `tools/version.test.mjs` | Every generated version constant matches version.json. |
| `check versions-selftest` | `tools/version.selftest.cjs` | Breaks config.cpp’s version on purpose and proves `check versions` goes red. |
| `check rpt` | `tools/rpt_wait.test.mjs` | Self-test of the RPT watcher: every exit code can be produced. |
| `check installer` | `tools/installer_safety.test.cjs` | What installers and packagers must never do, on the real functions. |
| `check docs-test` | `tools/docs_check.test.cjs` | Self-test of `check docs`: each rule fires on its broken case. |
| `check notes` | `tools/release_notes.test.cjs` | Every version’s release notes exist in both languages with the same sections. |
| `check dev` | `tools/dev.test.cjs` | This front door: every tool documented, READMEs up to date, unknown commands refused. |
| `check security` | `security/gate.test.mjs` | The security gate decides correctly (security/gate.mjs). |
| `check semgrep` | `security/semgrep-sqf.test.mjs` | The SQF Semgrep rules fire on the faulty case and stay quiet on the fixed one. |
| `check deps-test` | `security/deps.test.mjs` | Self-test of the dependency policy checker. |
| `check deps` | `security/deps.mjs` | Rule 3: server-rs and eem-common lock no crate, the app only its allowed ones. |
| `check budget` | `bench/bench.mjs` | The static budgets CI enforces (sizes, counts). |
| `check docs-site` *slow* | `mkdocs` | The docs site builds with zero warnings (`python -m mkdocs build --strict`). |

### `check ci`

`tools/check.bat`. The historical quick check (`tools\check.bat`), run by .github/workflows/performance.yml. It starts with the fast protocol tier (builds server-rs if missing, about 40 s), so it is slower than `dev check`, and it writes tests/RESULTS.md.

| Argument | Effect |
|---|---|
| `--slow` | also the slow protocol tier (stress, scenarios at full size) |
| `--pentest` | also the active protocol pentest (security/pentest.mjs) against a local server |

- Writes: tests/RESULTS.md, %TEMP%\eem-deps-policy.json
- Needs: Node.js 22.18+, the test dev dependencies (`cd tests && npm ci`), Windows
- Example: `tools\dev.bat check ci --slow` (direct: `tools\check.bat --slow`)

### `check module`

`tools/module_shape.cjs`. Scans tests/lib for `import x from` and `export const`, which Node’s type stripping cannot run. Run it after touching a .ts module.

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check module` (direct: `node tools/module_shape.cjs`)

### `check types`

`tests/node_modules/typescript/bin/tsc`. The same as `cd tests && ./node_modules/.bin/tsc --noEmit -p tsconfig.json`. Needs the dev dependencies of tests/.

- Needs: Node.js 22.18+, the test dev dependencies (`cd tests && npm ci`)
- Example: `tools\dev.bat check types` (direct: `node tests/node_modules/typescript/bin/tsc --noEmit -p tests/tsconfig.json`)

### `check sqf`

`tools/sqf_lint.cjs`. Walks addon/ and addons/. One malformed statement stops a whole function file from compiling, and the engine only says so at mod load (AGENTS.md 4.7). Not a parser.

| Argument | Effect |
|---|---|
| `--selftest` | prove the rules fire on broken samples |

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check sqf` (direct: `node tools/sqf_lint.cjs`)

### `check config`

`tools/config_lint.cjs`. The engine reports a config error as a nesting path, far from the real line, and refuses the whole addon (AGENTS.md 4.10, 4.19). Run it after `gen dock` rewrote config.cpp.

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check config` (direct: `node tools/config_lint.cjs`)

### `check kinds`

`tools/check_protocol_kinds.cjs`. Compares the SQF senders and handlers with CLIENT_KINDS and the sends of server-rs/src.

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check kinds` (direct: `node tools/check_protocol_kinds.cjs`)

### `check dialog`

`tools/check_dialog.cjs`. Guards against a button that renders and does nothing (AGENTS.md 4.14). Reads the generated config.cpp and the dock SQF.

| Argument | Effect |
|---|---|
| `--selftest` | mutate the sources in memory and prove each check fails |

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check dialog` (direct: `node tools/check_dialog.cjs`)

### `check idc`

`tools/check_idc.cjs`. A duplicate idc is ambiguous in the engine: displayCtrl returns one of the two. The dock’s idcs are checked by `check dialog`.

| Argument | Effect |
|---|---|
| `--selftest` | prove a duplicate is reported |

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check idc` (direct: `node tools/check_idc.cjs`)

### `check geometry`

`tools/dock_geometry.cjs`. A conservative width estimate of each literal and translated label against its control; also self-checks its negative cases.

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check geometry` (direct: `node tools/dock_geometry.cjs`)

### `check compat`

`tools/compat_lint.cjs`. Without an argument: every addon in addons/. With files: the CfgEEMCompat classes of a mod author’s config, or an addon.json / addon folder. Exit 1 on any error.

| Argument | Effect |
|---|---|
| `&lt;file.hpp\|config.cpp\|addon.json\|folder> ...` | check only these |

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check compat addons/cba` (direct: `node tools/compat_lint.cjs addons/cba`)

### `check encoding`

`tools/check_encoding.cjs`. Walks the whole repository (build output skipped).

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check encoding` (direct: `node tools/check_encoding.cjs`)

### `check dll`

`tools/prebuilt_dll.cjs`. The one DLL in git carries a stamp (source hash, DLL hash). A source edit without a rebuild fails here. After `build dll`, run it with --update.

| Argument | Effect |
|---|---|
| `--update` | copy build/dll/EEM_x64.dll to prebuilt/ and rewrite the stamp |
| `--selftest` | prove the check can fail (changed source, swapped DLL) |

- Writes: with --update: prebuilt/EEM_x64.dll and prebuilt/EEM_x64.dll.json
- Needs: Node.js 22.18+
- Example: `tools\dev.bat check dll --update` (direct: `node tools/prebuilt_dll.cjs --update`)

### `check docs`

`tools/docs_check.cjs`. Fails when the docs fall behind the tree: a page in one language only, a dead link or anchor, a code span naming a missing file or a flag no source has, a **bold** text that is not a UI label. tools/README*.md are not in its scope.

| Argument | Effect |
|---|---|
| `--root DIR` | check another tree (the self-test uses it) |

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check docs` (direct: `node tools/docs_check.cjs`)

### `check theme`

`tools/theme.test.mjs`. Runs `gen theme` for real and puts the committed copies back on exit.

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check theme` (direct: `node tools/theme.test.mjs`)

### `check i18n`

`tools/i18n.test.mjs`. Runs gen_i18n in the real tree (outputs snapshotted and restored) and a third-language case in a temporary copy.

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check i18n` (direct: `node tools/i18n.test.mjs`)

### `check bi-env`

`tools/bi_env.test.cjs`. Low-memory cargo settings, toolchain choice, the out-of-memory hint.

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check bi-env` (direct: `node tools/bi_env.test.cjs`)

### `check markdown`

`tools/markdown.test.mjs`. Pins tools/lib/markdown.mjs, above all its escaping (a security property).

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check markdown` (direct: `node --test tools/markdown.test.mjs`)

### `check versions`

`tools/version.test.mjs`. And no other file declares a version literal of its own.

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check versions` (direct: `node --test tools/version.test.mjs`)

### `check versions-selftest`

`tools/version.selftest.cjs`. Restores the file afterwards; if the restore fails, git status shows versionStr = "0.0.0-stale".

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check versions-selftest` (direct: `node tools/version.selftest.cjs`)

### `check rpt`

`tools/rpt_wait.test.mjs`. Runs tools/rpt_wait.cjs with --no-launch against fabricated RPTs. Launches nothing.

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check rpt` (direct: `node tools/rpt_wait.test.mjs`)

### `check installer`

`tools/installer_safety.test.cjs`. Keys and debug symbols never ship (ship_filter), a failed registry query is never read as "not installed" (verify_dist), the NSIS uninstaller deletes by name and never through a link (nsis_filelist). Runs no installer.

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check installer` (direct: `node tools/installer_safety.test.cjs`)

### `check docs-test`

`tools/docs_check.test.cjs`. Builds fixture trees in the temp folder.

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check docs-test` (direct: `node tools/docs_check.test.cjs`)

### `check notes`

`tools/release_notes.test.cjs`. Also checks that version.json’s version has notes (AGENTS.md 8) and the scaffold’s keyword grouping.

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check notes` (direct: `node tools/release_notes.test.cjs`)

### `check dev`

`tools/dev.test.cjs`. Fails when a tool is added to tools/ without a row here (or a NOT_A_COMMAND line), when a documented flag is not in its tool, or when tools/README*.md differ from the table.

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check dev` (direct: `node tools/dev.test.cjs`)

### `check security`

`security/gate.test.mjs`. AGENTS.md 10: the gate decision is code, versioned and tested.

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check security` (direct: `node security/gate.test.mjs`)

### `check semgrep`

`security/semgrep-sqf.test.mjs`. Text rules with known blind spots; this proves both directions.

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check semgrep` (direct: `node security/semgrep-sqf.test.mjs`)

### `check deps-test`

`security/deps.test.mjs`. Rule 3 of AGENTS.md, proved in both directions.

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check deps-test` (direct: `node security/deps.test.mjs`)

### `check deps`

`security/deps.mjs`. Reads the Cargo manifests and lock files. dev writes its report to the temp folder, as check.bat does.

- Writes: %TEMP%\eem-deps-policy.json
- Needs: Node.js 22.18+
- Example: `tools\dev.bat check deps` (direct: `node security/deps.mjs --out %TEMP%/eem-deps-policy.json`)

### `check budget`

`bench/bench.mjs`. `node bench/bench.mjs budget`. The other bench modes (timing, load, scenarios) are run by hand.

- Needs: Node.js 22.18+
- Example: `tools\dev.bat check budget` (direct: `node bench/bench.mjs budget`)

### `check docs-site`

`mkdocs`. Writes site/docs/ (git-ignored). Part of `dev check --all` only.

- Writes: site/docs/
- Needs: Python 3, MkDocs (`pip install -r requirements-docs.txt`)
- Example: `tools\dev.bat check docs-site` (direct: `python -m mkdocs build --strict`)

## Generators (`gen`)

Rewrite the committed files that come from a source (UI block, translations, theme, versions...).

`tools\dev.bat gen` runs every generator marked *gen*; `tools\dev.bat gen --check` runs the `--check` form of each (those without one are skipped; `check theme` covers `gen theme`).

| Command | Tool | What it does |
|---|---|---|
| `gen theme` *gen* | `tools/gen_theme.cjs` | Theme tokens to SQF, Rust and CSS. |
| `gen i18n` *gen, --check* | `tools/gen_i18n.cjs` | Translation tables for the game, the app and the console. |
| `gen dock` *gen, --check* | `tools/gen_dock.cjs` | The Eden UI block of config.cpp, the stringtable and the run-time layout tables. |
| `gen console` *gen, --check* | `tools/gen_console.cjs` | Folds console/ into the one page the server serves. |
| `gen compat` *gen, --check* | `tools/gen_compat.cjs` | Official addons: reviewed-function list, addon index, staged PBO folders. |
| `gen codekeys` *gen, --check* | `tools/gen_codekeys.cjs` | The code-gate cases of tests/fixtures/code_keys.json as an SQF table. |
| `gen app-docs` *gen, --check* | `tools/gen_app_docs.cjs` | The user guides the EEM app embeds, from the mkdocs.yml nav. |
| `gen version` *gen, --check* | `tools/gen_version.cjs` | version.json’s numbers into every copy (config.cpp, server-rs, i18n label). |
| `gen assets` *gen, --check* | `tools/sync_assets.cjs` | Copies brand files from assets/ to where the site reads them. |
| `gen cf-pin` *gen, --check* | `tools/gen_cf_pin.cjs` | The cloudflared pin compiled into the extension. |
| `gen site-tech` | `tools/gen_site_tech.cjs` | The website’s "How it works" page from its EN/FR table. |

### `gen theme`

`tools/gen_theme.cjs`. theme/tokens.json is the one source of colour and size. No --check mode: `check theme` regenerates and compares. Run it after editing the tokens, then `gen console`.

- Writes: addon/functions/fn_themeColor.sqf, app-native/src/gen/theme.rs, console/theme.css
- Needs: Node.js 22.18+
- Example: `tools\dev.bat gen theme` (direct: `node tools/gen_theme.cjs`)

### `gen i18n`

`tools/gen_i18n.cjs`. From i18n/ (strings.json and i18n/&lt;code>.json). Run it after any text change. addon/stringtable.xml comes from `gen dock`.

| Argument | Effect |
|---|---|
| `--check` | write nothing; exit 1 when a committed output differs |
| `--no-geometry` | skip the panel label length check |

| Variable | Effect |
|---|---|
| `EEM_I18N_DRAFT` | `1` ships languages under the completeness threshold too (for a translator testing a draft) |

- Writes: addon/functions/fn_tr.sqf, fn_langList.sqf, app-native/src/gen/i18n.rs, console/i18n.js
- Needs: Node.js 22.18+
- Example: `tools\dev.bat gen i18n --check` (direct: `node tools/gen_i18n.cjs --check`)

### `gen dock`

`tools/gen_dock.cjs`. The dock, toolbar, menu and dialogs are tables in this file; never edit the generated block by hand. Then run `check config`, `check dialog`, `check geometry`.

| Argument | Effect |
|---|---|
| `--check` | fail when any output is out of date |

| Variable | Effect |
|---|---|
| `EEM_DOCK_WHY` | a width in grid units: print every label that needs more than that |

- Writes: addon/config.cpp (UI and CfgMods blocks), addon/stringtable.xml, addon/functions/fn_uiStrings.sqf, fn_dockGeom.sqf, tools/mod.cpp, addon/data/license.txt
- Needs: Node.js 22.18+
- Example: `tools\dev.bat gen dock --check` (direct: `node tools/gen_dock.cjs --check`)

### `gen console`

`tools/gen_console.cjs`. Inline style and script allowed by hash. Run it after `gen i18n` or `gen theme` touched console/.

| Argument | Effect |
|---|---|
| `--check` | write nothing; exit 1 when the page is stale |

- Writes: server-rs/src/console_assets.rs
- Needs: Node.js 22.18+
- Example: `tools\dev.bat gen console` (direct: `node tools/gen_console.cjs`)

### `gen compat`

`tools/gen_compat.cjs`. Reads addons/&lt;id>/addon.json and sheet.hpp. tools/pack_pbo.py runs the --stage form on every build.

| Argument | Effect |
|---|---|
| `--check` | write nothing; fail on an addon error or a stale committed output |
| `--stage DIR` | also write one eem_addon_&lt;id>/ folder per addon into DIR |

- Writes: addon/functions/fn_compatReviewed.sqf, site/data/addons.json, build/addons-index.json, build/compat-index.json
- Needs: Node.js 22.18+
- Example: `tools\dev.bat gen compat` (direct: `node tools/gen_compat.cjs`)

### `gen codekeys`

`tools/gen_codekeys.cjs`. The game cannot read JSON; autotest AT395 runs each row. Edit the JSON, never the SQF.

| Argument | Effect |
|---|---|
| `--check` | write nothing; fail when the SQF differs |

- Writes: addon/functions/at/fn_atCodeKeyCases.sqf
- Needs: Node.js 22.18+
- Example: `tools\dev.bat gen codekeys` (direct: `node tools/gen_codekeys.cjs`)

### `gen app-docs`

`tools/gen_app_docs.cjs`. Run it after adding, moving or renaming a docs/user page.

| Argument | Effect |
|---|---|
| `--check` | exit 1 when the file is not what mkdocs.yml and docs/user say |

- Writes: app-native/src/gen/docs.rs
- Needs: Node.js 22.18+
- Example: `tools\dev.bat gen app-docs` (direct: `node tools/gen_app_docs.cjs`)

### `gen version`

`tools/gen_version.cjs`. A version bump is one line in version.json, then this (`release build --version x.y.z` does both). Refuses to guess when a pattern is missing.

| Argument | Effect |
|---|---|
| `--check` | write nothing; name every copy behind version.json |

- Writes: addon/config.cpp, server-rs (constants, Cargo.toml, Cargo.lock), i18n tools.addon label, then gen_i18n outputs
- Needs: Node.js 22.18+
- Example: `tools\dev.bat gen version` (direct: `node tools/gen_version.cjs`)

### `gen assets`

`tools/sync_assets.cjs`. Plain copies only (site mark, social image). Edit the file under assets/, never the copy.

| Argument | Effect |
|---|---|
| `--check` | write nothing; exit 1 when a copy is missing or differs |
| `--list` | print the source/copy pairs |

- Writes: site/img/eem-mark.svg, site/img/og-eem.png
- Needs: Node.js 22.18+
- Example: `tools\dev.bat gen assets` (direct: `node tools/sync_assets.cjs`)

### `gen cf-pin`

`tools/gen_cf_pin.cjs`. From installer/bi/setup/cloudflared.json. After a pin change: this, then `build dll` and `check dll --update`.

| Argument | Effect |
|---|---|
| `--check` | exit 1 when the header does not match the pin file |

- Writes: extension/cloudflared_pin.h
- Needs: Node.js 22.18+
- Example: `tools\dev.bat gen cf-pin` (direct: `node tools/gen_cf_pin.cjs`)

### `gen site-tech`

`tools/gen_site_tech.cjs`. `site build` runs it too. Numbers in it are copies of docs/dev: update both.

| Variable | Effect |
|---|---|
| `EEM_SITE_DIR` | write into this copy of site/ instead |

- Writes: site/tech.html
- Needs: Node.js 22.18+
- Example: `tools\dev.bat gen site-tech` (direct: `node tools/gen_site_tech.cjs`)

## Build (`build`)

The mod, the DLL, the Rust programs, the installers, the Workshop folder.

| Command | Tool | What it does |
|---|---|---|
| `build mod` | `tools/build.bat` | Build @EEM and install it next to Arma, then compare built and installed bytes. |
| `build pbo` | `tools/pack_pbo.py` | Pack the addon into a mod folder (no Arma 3 Tools needed). |
| `build dll` | `extension/build.bat` | Build build\dll\EEM_x64.dll with MSVC. |
| `build rust` | `tools/build_rust.cjs` | Build the Rust programs a release ships into dist/rust/. |
| `build all` | `tools/build_all.cjs` | Every distributable into dist/: portable zip, NSIS, MSI, BetterInstaller, Linux packages. |
| `build installer` | `tools/build_installer.cjs` | The BetterInstaller setup, dist/EEM-&lt;v>-installer.exe. |
| `build linux-app` | `tools/linux_app.cjs` | Build the Linux app in Docker, or pack it with the server and CLI. |
| `build workshop` | `tools/workshop.cjs` | Assemble the Workshop-ready mod folders. |

### `build mod`

`tools/build.bat`. Run it before opening the game. Regenerates the theme and translations, packs, installs, and refuses a stale install.

| Argument | Effect |
|---|---|
| `--test` | also build and install @EEM-TEST (the autotest armed) |
| `--clean` | remove build\ first |
| `--run` | then start Arma with @EEM-TEST straight in Eden |

| Variable | Effect |
|---|---|
| `EEM_ARMA_DIR` | the Arma 3 folder (default: Steam’s default library) |

- Writes: build\@EEM, build\@EEM-TEST, &lt;Arma>\@EEM, &lt;Arma>\@EEM-TEST
- Needs: Node.js 22.18+, Python 3, Windows
- Example: `tools\dev.bat build mod --test` (direct: `tools\build.bat --test`)

### `build pbo`

`tools/pack_pbo.py`. Writes eem.pbo, the official addons, the DLL (newer of build/dll and prebuilt/), mod.cpp and its pictures, the public key; re-signs when a key is configured, else says UNSIGNED.

| Argument | Effect |
|---|---|
| `[addon_dir] [out_pbo]` | source folder and output PBO (default addon/ -> build/@EEM/addons/eem.pbo) |
| `--force-autotest` | build @EEM-TEST, the autotest armed, unsigned |
| `--install` | copy the built mod folder into the game |
| `--unsigned` | skip signing on purpose (says so) |

| Variable | Effect |
|---|---|
| `EEM_ARMA_DIR` | the game folder for --install (default: Steam’s default library) |
| `EEM_SIGN_KEY` | private key used by the re-sign step (see `release sign`) |

- Writes: build/@EEM (or build/@EEM-TEST); with --install the same folder under the game
- Needs: Python 3, Node.js 22.18+
- Example: `tools\dev.bat build pbo --force-autotest --install` (direct: `python tools/pack_pbo.py --force-autotest --install`)

### `build dll`

`extension/build.bat`. Tries every Visual Studio, newest first. Then `check dll --update` refreshes the copy in git.

- Writes: build\dll\EEM_x64.dll
- Needs: Visual Studio C++ build tools (x64 cl.exe), Windows
- Example: `tools\dev.bat build dll` (direct: `extension\build.bat`)

### `build rust`

`tools/build_rust.cjs`. EEM.exe, eem-server.exe, cli/eem.exe for Windows; static Linux server and CLI; the Linux app in Docker; aarch64 when that target is installed. Exit 1 when something was not built.

| Argument | Effect |
|---|---|
| `--out DIR` | instead of dist/ |
| `--target-dir DIR` | cargo target folder, each crate under DIR/&lt;crate> |
| `--skip-linux` | no Linux binaries |
| `--skip-linux-app` | no Linux app (needs Docker) |
| `--skip-cargo` | reuse what cargo built last |

| Variable | Effect |
|---|---|
| `CARGO_TARGET_DIR` | same as --target-dir |

- Writes: dist/rust/windows, dist/rust/linux, dist/rust/linux-arm64
- Needs: Node.js 22.18+, Rust (cargo, MSVC toolchain), a running Docker engine
- Example: `tools\dev.bat build rust --skip-linux` (direct: `node tools/build_rust.cjs --skip-linux`)

### `build all`

`tools/build_all.cjs`. Takes the programs from dist/rust (run `build rust` first). A missing build tool skips its artifact, names it, and exits 1. `release build` calls it.

| Argument | Effect |
|---|---|
| `--no-pack` | do not run pack_pbo.py first |
| `--skip nsis,msi,bi,linux,linux-app,win,zip` | leave these outputs out |
| `--out DIR` | instead of dist/ |

| Variable | Effect |
|---|---|
| `EEM_TOOLS` | cache of build tools (default ~/.eem-tools) |
| `NSIS_HOME` | folder holding makensis.exe |
| `EEM_MOD_DIR` | the built mod to package (default build/@EEM) |

- Writes: dist/ (EEM-&lt;v>.zip, -setup.exe, .msi, -installer.exe, Linux tar.gz, SHA256SUMS)
- Needs: Node.js 22.18+, Python 3, NSIS 3 (makensis), WiX v4+ (`wix` dotnet tool), Rust (cargo, MSVC toolchain)
- Example: `tools\dev.bat build all --skip msi` (direct: `node tools/build_all.cjs --skip msi`)

### `build installer`

`tools/build_installer.cjs`. Clones and builds BetterInstaller once into the tools cache, then packs the staged app. Unsigned on purpose. `build all` calls it.

| Argument | Effect |
|---|---|
| `--stage DIR` | staged tree (default dist/.stage), its app/ folder is the payload |
| `--out DIR` | instead of dist/ |
| `--rebuild-engine` | rebuild the BetterInstaller binaries even if cached |

| Variable | Effect |
|---|---|
| `BETTERINSTALLER_HOME` | a built BetterInstaller checkout |
| `BPKG` | path to bpkg.exe |
| `BETTERINSTALLER_EXE` | path to betterinstaller.exe |
| `EEM_BI_FULL_BUILD` | keep cargo’s defaults instead of the low-memory settings |
| `EEM_BI_TOOLCHAIN` | force a Rust toolchain |
| `EEM_TOOLS` | tools cache (default ~/.eem-tools) |

- Writes: dist/EEM-&lt;v>-installer.exe
- Needs: Node.js 22.18+, git, Rust (cargo, MSVC toolchain)
- Example: `tools\dev.bat build installer` (direct: `node tools/build_installer.cjs`)

### `build linux-app`

`tools/linux_app.cjs`. Built on Debian 11 (glibc 2.31) so it runs on that generation and newer. `build rust` and CI (linux.yml) call it.

| Argument | Effect |
|---|---|
| `build --out DIR` | build eem-app into DIR/eem-app |
| `pack --app F --server F --cli F --out DIR` | write DIR/eem-app-&lt;v>-linux-x64.tar.gz |

- Writes: DIR/eem-app, or DIR/eem-app-&lt;v>-linux-x64.tar.gz
- Needs: Node.js 22.18+, a running Docker engine
- Example: `tools\dev.bat build linux-app build --out dist/rust/linux` (direct: `node tools/linux_app.cjs build --out dist/rust/linux`)

### `build workshop`

`tools/workshop.cjs`. Mod plus bin/ (the whole app). Refuses an unsigned folder unless --allow-unsigned. `release build` runs it.

| Argument | Effect |
|---|---|
| `--lean` | only build/@EEM-workshop |
| `--full` | only build/@EEM-workshop-full |
| `--dist DIR` | where the Rust programs are (default dist/) |
| `--out DIR` | write DIR/@EEM-workshop(-full) instead |
| `--vdf` | also write build/workshop_item.vdf for steamcmd |
| `--allow-unsigned` | build without a valid signature, loudly marked: never upload it |

| Variable | Effect |
|---|---|
| `EEM_SIGN_KEY` | private key to sign with (see `release sign`) |
| `EEM_MOD_DIR` | the built mod (default build/@EEM) |

- Writes: build/@EEM-workshop, build/@EEM-workshop-full, build/workshop_item.vdf
- Needs: Node.js 22.18+, Arma 3 Tools (DSSignFile, DSCheckSignatures)
- Example: `tools\dev.bat build workshop --lean --vdf` (direct: `node tools/workshop.cjs --lean --vdf`)

## Tests with the game or a server (`test`)

Protocol suite, Arma autotest, two-instance and live tests.

| Command | Tool | What it does |
|---|---|---|
| `test protocol` | `tests/run.ts` | The protocol and server suites against the Rust server. |
| `test game` | `tools/test_game.bat` | Build @EEM-TEST, start Arma in Eden, wait for the autotest verdict. |
| `test rpt` | `tools/rpt_wait.cjs` | Launch Arma (or not) and tail the newest RPT until the autotest says DONE. |
| `test duo` | `tools/test_duo.cjs` | Two real Arma instances on one PC: A hosts, B joins, a scripted scenario, one verdict. |
| `test live` | `tools/test_live.cjs` | The real game against a scripted second editor (FakePeer); you check by eye. |

### `test protocol`

`tests/run.ts`. Builds server-rs when missing. A full unfiltered run writes tests/RESULTS.md.

| Argument | Effect |
|---|---|
| `--slow` | the slow tier too |
| `--all` | every tier |
| `--only=a,b / --skip=a,b` | filter suites by name |
| `--jobs=N` | parallel workers |
| `--list` | list the suites |
| `--verbose` | more output |
| `--json=FILE` | results as JSON |
| `--results=FILE` | write the results table there instead of tests/RESULTS.md |

- Writes: tests/RESULTS.md (full run)
- Needs: Node.js 22.18+, Rust (cargo, MSVC toolchain)
- Example: `tools\dev.bat test protocol --only=lobby` (direct: `node tests/run.ts --only=lobby`)

### `test game`

`tools/test_game.bat`. The engine-side proof (AGENTS.md 5): one DONE line, no script error. Arma must not be running already; the window needs focus.

| Argument | Effect |
|---|---|
| `--no-build` | reuse what is installed |
| `--timeout S` | seconds to wait for DONE (default 900) |
| `--isolate` | private profile and RPT |
| `--keep-open` | leave Arma running |
| `--verbose` | echo [EEM-AT] lines |
| `--dry-run` | print what would run, launch nothing |

| Variable | Effect |
|---|---|
| `EEM_ARMA_DIR` | the Arma 3 folder |

- Needs: Node.js 22.18+, Python 3, Arma 3, Windows
- Example: `tools\dev.bat test game --no-build --timeout 600` (direct: `tools\test_game.bat --no-build --timeout 600`)

### `test rpt`

`tools/rpt_wait.cjs`. `test game` uses it. Exit 0 pass, 1 fail or engine errors, 2 timeout, 3 Arma exited early, 4 usage.

| Argument | Effect |
|---|---|
| `--exe PATH` | Arma executable to start |
| `--mod NAME` | mod folder for -mod= (default @EEM-TEST) |
| `--arg FLAG` | extra launch argument, repeatable |
| `--rpt-dir DIR` | where RPTs are (default %LOCALAPPDATA%\Arma 3) |
| `--profiles DIR` | isolate the run with -profiles= |
| `--timeout S` | give up after S seconds (default 900) |
| `--no-launch` | wait for a run you started |
| `--keep-open` | leave the game running |
| `--dry-run` | print the command line only |
| `--allow-errors` | do not fail on RPT script errors |
| `--verbose` | echo [EEM-AT] lines |

| Variable | Effect |
|---|---|
| `LOCALAPPDATA` | base of the default RPT folder |

- Needs: Node.js 22.18+, Arma 3
- Example: `tools\dev.bat test rpt --no-launch --mod @EEM-TEST` (direct: `node tools/rpt_wait.cjs --no-launch --mod @EEM-TEST`)

### `test duo`

`tools/test_duo.cjs`. Does not build: run `build mod` first (uses @EEM). A scratch server, two profiles, both RPTs read. Exit 0 OK, 1 a check failed, 4 environment.

| Argument | Effect |
|---|---|
| `--dry-run` | no Arma: two SimEden stand-ins play A and B |
| `--manual` | server and intents only, you start both Arma |
| `--port N` | server port (default a free one; 8181 refused) |
| `--timeout S` | default 300 |
| `--arma-dir D` | Arma folder |
| `--intent-dir D` | default %LOCALAPPDATA%\EEM\intents |
| `--keep-open` | leave both Arma running |
| `--keep-logs` | keep the scratch folder |
| `--no-pos` | do not tile the two windows |

| Variable | Effect |
|---|---|
| `EEM_ARMA_DIR` | Arma folder (same as --arma-dir) |
| `EEM_SERVER_BIN` | server binary (default server-rs/target/release/eem-server) |

- Writes: %LOCALAPPDATA%\EEM\intents, %LOCALAPPDATA%\EEM\duo-profiles, a scratch folder
- Needs: Node.js 22.18+, Rust (cargo, MSVC toolchain), Arma 3
- Example: `tools\dev.bat test duo --dry-run` (direct: `node tools/test_duo.cjs --dry-run`)

### `test live`

`tools/test_live.cjs`. Does not build (uses @EEM). Prints what you should see. CI (e2e.yml) runs it with --dry-run.

| Argument | Effect |
|---|---|
| `--dry-run` | no Arma: a SimEden stands in |
| `--port N` | default 8090 (8181 refused) |
| `--session ID` | join that session instead of waiting for a public lobby |
| `--arma-dir D` | Arma folder |
| `--duration S` | stop after S seconds |
| `--step MS` | FakePeer step (default 1500) |
| `--no-arma` | server and peer only |

| Variable | Effect |
|---|---|
| `EEM_ARMA_DIR` | Arma folder |
| `EEM_SERVER_BIN` | server binary |

- Needs: Node.js 22.18+, Rust (cargo, MSVC toolchain), Arma 3
- Example: `tools\dev.bat test live --dry-run` (direct: `node tools/test_live.cjs --dry-run`)

## Release (`release`)

Notes, the full release build, its verification, signing, pictures.

| Command | Tool | What it does |
|---|---|---|
| `release notes` | `tools/new_release_notes.cjs` | Scaffold docs/releases/v&lt;version>.md and .fr.md from the git log. |
| `release build` | `tools/build_release.cjs` | The whole release: DLL, PBO, Rust, installers, Workshop, changelog, one folder and zip, verified. |
| `release assemble` | `tools/release_all.cjs` | One documented release folder and one zip from what `build all` put in dist/. |
| `release verify` | `tools/verify_release.cjs` | Verify dist/EEM-&lt;v>-all.zip: docs, layout, secrets, sums, icons; optionally install it. |
| `release tester` | `tools/release.cjs` | The portable tester zip, dist/EEM-&lt;v>.zip (what CI builds). |
| `release tester-verify` | `tools/release_verify.cjs` | Verify the tester zip: contents, sums, version, run its server and CLI. |
| `release dist-verify` | `tools/verify_dist.cjs` | Run what `build all` built: server exe, NSIS silent install, MSI image, Linux under WSL. |
| `release gate` | `tools/release.bat` | Pre-release gate: checks, budgets, generated files in sync, clean tree, secret scan, both PBOs, manifest. |
| `release manifest` | `tools/make_manifest.mjs` | dist/MANIFEST.txt: versions and SHA-256 of both PBOs and the generated files. |
| `release sign` | `tools/sign_pbo.cjs` | Sign and verify the PBOs with the owner’s own key (Arma 3 Tools). |
| `release images` | `tools/release_images.cjs` | Every picture a release needs, in one folder: banners, winter banners, poster, screenshots. |

### `release notes`

`tools/new_release_notes.cjs`. A starting point: a human rewrites each line for a user and the French file. Refuses to overwrite without --force.

| Argument | Effect |
|---|---|
| `&lt;version>` | x.y.z |
| `--since REF` | start of the log (default the previous version’s tag, else the last tag) |
| `--date YYYY-MM-DD` | default today |
| `--force` | overwrite existing notes |
| `--index` | only regenerate CHANGELOG.md |

- Writes: docs/releases/v&lt;version>.md, .fr.md, or CHANGELOG.md
- Needs: Node.js 22.18+, git
- Example: `tools\dev.bat release notes 0.7.1` (direct: `node tools/new_release_notes.cjs 0.7.1`)

### `release build`

`tools/build_release.cjs`. `tools\build_release.bat` wraps it. Nothing is signed, committed, tagged or published. Each --skip-&lt;step> below skips one step.

| Argument | Effect |
|---|---|
| `--version x.y.z` | bump version.json and the constants first |
| `--fast` | keep dist/ and build/, only assemble and verify |
| `--skip-dll` | keep build/dll/EEM_x64.dll (no MSVC rebuild) |
| `--skip-pack` | keep build/@EEM (no pack_pbo.py) |
| `--skip-rust` | keep dist/rust (no cargo builds) |
| `--skip-build` | do not run build_all.cjs (keep the installers in dist/) |
| `--skip-workshop` | do not assemble the Workshop folders |
| `--skip-verify` | do not run verify_release.cjs |
| `--skip-nsis / --skip-msi / --skip-bi` | leave out the NSIS setup, the MSI, the BetterInstaller setup |
| `--skip-installers` | same as --skip-nsis --skip-msi --skip-bi |
| `--skip-linux` | no Linux binaries or packages |
| `--skip-linux-app` | leave out the Linux app (built in Docker; without Docker the build stops on it otherwise) |
| `--skip-win` | no standalone Windows executables in dist/ |
| `--skip-zip` | no portable zip (verify skips that part too) |
| `--target-dir DIR` | cargo target folder for build_rust |
| `--no-wsl` | verify without the WSL part |
| `--no-bi` | verify without the BetterInstaller silent install (it writes a real HKCU entry) |
| `--no-sign` | Workshop step keeps pack_pbo’s signature |
| `--allow-unsigned` | build Workshop folders without a valid signature: never upload them |
| `--no-fetch` | no `git fetch --tags` for the changelog |
| `--out DIR` | everything into DIR (a scratch run that leaves the repo alone) |
| `--open` | open the output folder at the end |
| `--allow-missing-notes` | warn instead of failing when the release notes are missing |
| `--no-color` | plain text |

| Variable | Effect |
|---|---|
| `NO_COLOR` | plain text |
| `FORCE_COLOR` | colours even when not a terminal (the .bat sets it) |
| `BPKG` | see `build installer` |

- Writes: dist/release/EEM-&lt;v>/, dist/EEM-&lt;v>-all.zip (+ .sha256), build/@EEM-workshop
- Needs: Node.js 22.18+, Python 3, Visual Studio C++ build tools (x64 cl.exe), Rust (cargo, MSVC toolchain), NSIS 3 (makensis), WiX v4+ (`wix` dotnet tool), a running Docker engine, WSL, Arma 3 Tools (DSSignFile, DSCheckSignatures), git
- Example: `tools\dev.bat release build --version 0.7.1 --skip-linux-app` (direct: `node tools/build_release.cjs --version 0.7.1 --skip-linux-app`)

### `release assemble`

`tools/release_all.cjs`. `release build` calls it, then `release verify`. Fixes line endings of installer/kit text files.

| Argument | Effect |
|---|---|
| `--dist DIR` | default dist/ |
| `--workshop DIR` | where @EEM-workshop is (default build/) |

- Writes: dist/release/EEM-&lt;v>/, dist/EEM-&lt;v>-all.zip, .sha256
- Needs: Node.js 22.18+
- Example: `tools\dev.bat release assemble` (direct: `node tools/release_all.cjs`)

### `release verify`

`tools/verify_release.cjs`. Also checks dist/EEM-&lt;v>.zip the way the app’s updater reads it. Installs only into temp folders with a fake Arma.

| Argument | Effect |
|---|---|
| `--install` | run install.bat / uninstall.bat and the BetterInstaller setup against temp folders |
| `--no-bi` | leave out the BetterInstaller install |
| `--wsl` | install and run the Linux server under WSL |
| `--no-portable` | skip the portable zip part |
| `--dist DIR` | default dist/ |

- Needs: Node.js 22.18+, Windows, WSL
- Example: `tools\dev.bat release verify --install --no-bi` (direct: `node tools/verify_release.cjs --install --no-bi`)

### `release tester`

`tools/release.cjs`. Used by .github/workflows/release.yml and by `build all`; also what the app’s updater installs. Needs dist/rust/windows. Verify with `release tester-verify`.

| Argument | Effect |
|---|---|
| `--no-pack` | do not run pack_pbo.py first |
| `--out DIR` | instead of dist/ |

| Variable | Effect |
|---|---|
| `EEM_MOD_DIR` | the built mod (default build/@EEM) |

- Writes: dist/EEM-&lt;v>/, dist/EEM-&lt;v>.zip
- Needs: Node.js 22.18+, Python 3
- Example: `tools\dev.bat release tester` (direct: `node tools/release.cjs`)

### `release tester-verify`

`tools/release_verify.cjs`. Runs in CI right after `release tester`. EEM_HOME points at a temp folder, so your own token is not touched.

| Argument | Effect |
|---|---|
| `[zip]` | default dist/EEM-&lt;version>.zip |

- Needs: Node.js 22.18+, Windows
- Example: `tools\dev.bat release tester-verify` (direct: `node tools/release_verify.cjs`)

### `release dist-verify`

`tools/verify_dist.cjs`. Never touches the real Arma folder or Program Files (fake Arma folder, RunAsInvoker).

| Argument | Effect |
|---|---|
| `--wsl` | also the Linux server and tar.gz under WSL |
| `--dist DIR` | default dist/ |

- Needs: Node.js 22.18+, Windows
- Example: `tools\dev.bat release dist-verify` (direct: `node tools/verify_dist.cjs`)

### `release gate`

`tools/release.bat`. Refuses to produce a tree from a state that should not ship. Signs nothing, commits nothing. Installs both PBO variants into the game.

| Argument | Effect |
|---|---|
| `--dry-run` | checks only, build nothing |

- Writes: build/@EEM, build/@EEM-TEST (installed), dist/MANIFEST.txt
- Needs: Node.js 22.18+, Python 3, git, Windows
- Example: `tools\dev.bat release gate --dry-run` (direct: `tools\release.bat --dry-run`)

### `release manifest`

`tools/make_manifest.mjs`. The last step of `release gate`. Exit 1 when an artefact is missing.

- Writes: dist/MANIFEST.txt
- Needs: Node.js 22.18+, git
- Example: `tools\dev.bat release manifest` (direct: `node tools/make_manifest.mjs`)

### `release sign`

`tools/sign_pbo.cjs`. Never reads a key from the repository and never prints one (only its file name). pack_pbo.py runs it with --after-pack.

| Argument | Effect |
|---|---|
| `[modDir]` | default build/@EEM |
| `--check` | verify only: exit 1 on an unsigned, stale or wrong signature |
| `--after-pack` | sign when a key is configured, else only warn |

| Variable | Effect |
|---|---|
| `EEM_SIGN_KEY` | full path to &lt;name>.biprivatekey (else tools/signing.local.json, else %LOCALAPPDATA%\EEM\signing.json) |
| `EEM_DSSIGN_DIR` | folder holding DSSignFile.exe |
| `EEM_DSSIGN_NO_REG` | do not look the Arma 3 Tools up in the registry |

- Writes: &lt;modDir>/addons/*.bisign, &lt;modDir>/keys/&lt;name>.bikey
- Needs: Node.js 22.18+, Arma 3 Tools (DSSignFile, DSCheckSignatures)
- Example: `tools\dev.bat release sign --check` (direct: `node tools/sign_pbo.cjs --check`)

### `release images`

`tools/release_images.cjs`. Banners are drawn by `art poster` with the version number taken from version.json; screenshots are copied as they are (run `shots all` after a version bump).

| Argument | Effect |
|---|---|
| `--version X.Y.Z` | default version.json’s addon version (the banners show X.Y) |
| `--out DIR` | default dist/images-&lt;version>/ |
| `--no-render` | keep what build/poster already holds |
| `--no-early-access` | banners without the Early Access tag |

- Writes: dist/images-&lt;version>/ (1-release ... 5-eden-panel, README.md), build/poster/
- Needs: Node.js 22.18+, Python 3, Pillow (`pip install pillow`), Microsoft Edge (headless)
- Example: `tools\dev.bat release images --no-early-access` (direct: `node tools/release_images.cjs --no-early-access`)

## Translations (`i18n`)

Start a language, see its state, build the translators’ sheet.

| Command | Tool | What it does |
|---|---|---|
| `i18n new` | `tools/i18n_new.cjs` | Start or refresh i18n/&lt;code>.json with every English key. |
| `i18n status` | `tools/i18n_check.cjs` | The state of each translation: percent, shipped or not, missing keys, errors. |
| `i18n sheet` | `tools/i18n_sheet.cjs` | The translators’ spreadsheet (.xlsx and .csv) from the i18n data. |
| `i18n migrate` | `tools/i18n_migrate.cjs` | Move i18n/strings.json to one file per language (a one-shot, not done yet). |

### `i18n new`

`tools/i18n_new.cjs`. Untranslated keys hold ["English"], which every generator treats as missing. Run it again after English changed. The code needs its line in i18n/languages.json first.

| Argument | Effect |
|---|---|
| `&lt;code>` | 2 or 3 lowercase letters |
| `--pseudo` | a pseudo-locale for layout tests (write it outside i18n/) |
| `--out FILE` | write there instead of i18n/&lt;code>.json |

- Writes: i18n/&lt;code>.json
- Needs: Node.js 22.18+
- Example: `tools\dev.bat i18n new de` (direct: `node tools/i18n_new.cjs de`)

### `i18n status`

`tools/i18n_check.cjs`. Missing keys alone are not an error (English is shown); unknown keys, placeholder mismatches and labels too long for the panel are.

| Argument | Effect |
|---|---|
| `[code]` | only this language |
| `--all` | list every missing key, not the first 10 |

- Needs: Node.js 22.18+
- Example: `tools\dev.bat i18n status de --all` (direct: `node tools/i18n_check.cjs de --all`)

### `i18n sheet`

`tools/i18n_sheet.cjs`. Rebuilt from scratch each time. `tools\i18n_sheet.bat` does the same and opens the folder; the docs build publishes it.

| Argument | Effect |
|---|---|
| `--out DIR` | default build/i18n |

- Writes: build/i18n/EEM-translations.xlsx, .csv
- Needs: Node.js 22.18+
- Example: `tools\dev.bat i18n sheet` (direct: `node tools/i18n_sheet.cjs`)

### `i18n migrate`

`tools/i18n_migrate.cjs`. Only reports without --write. Refuses while strings.json has uncommitted changes or another file reads it directly. Afterwards `gen i18n` and `gen dock --check` must report no change.

| Argument | Effect |
|---|---|
| `--write` | write i18n/&lt;code>.json files and delete strings.json |

- Writes: with --write: i18n/en.json, i18n/fr.json...; deletes i18n/strings.json
- Needs: Node.js 22.18+, git
- Example: `tools\dev.bat i18n migrate` (direct: `node tools/i18n_migrate.cjs`)

## Website and docs (`site`)

The MkDocs docs, the website pages around them, the browser check.

| Command | Tool | What it does |
|---|---|---|
| `site docs` | `mkdocs` | Build the docs site into site/docs/ (zero warnings allowed). |
| `site build` | `tools/build_site_docs.cjs` | The website pages around the docs: releases, credits, tech, redirects, 404, SEO, sitemap. |
| `site check` | `tools/site_check.mjs` | Browser QA of the whole site in a temporary copy. |

### `site docs`

`mkdocs`. `python -m mkdocs build --strict`. Extra arguments go to mkdocs.

- Writes: site/docs/
- Needs: Python 3, MkDocs (`pip install -r requirements-docs.txt`)
- Example: `tools\dev.bat site docs` (direct: `python -m mkdocs build --strict`)

### `site build`

`tools/build_site_docs.cjs`. Run `site docs` first. Netlify and the Pages workflow run both.

| Variable | Effect |
|---|---|
| `EEM_SITE_DIR` | build into a copy of site/ |
| `SITE_URL` | the site origin for canonical links and the sitemap |
| `EEM_COMPAT_INDEX` | another addons index for the compatibility page |

- Writes: site/*.html, site/css, site/js, site/img (hashed copies), sitemap.xml, robots.txt
- Needs: Node.js 22.18+
- Example: `tools\dev.bat site build` (direct: `node tools/build_site_docs.cjs`)

### `site check`

`tools/site_check.mjs`. Console errors, failed requests, dead links and anchors, overflow at 390 and 1440 px, images without alt, duplicate ids, both search indexes. Never touches the tracked files.

| Argument | Effect |
|---|---|
| `--quick` | main pages and two docs pages only |

| Variable | Effect |
|---|---|
| `PYTHON` | the Python used for mkdocs (default python) |

- Needs: Node.js 22.18+, Python 3, MkDocs (`pip install -r requirements-docs.txt`), a Chromium browser (Edge or Chrome, found by tests/e2e/cdp.mjs)
- Example: `tools\dev.bat site check --quick` (direct: `node tools/site_check.mjs --quick`)

## Screenshots (`shots`)

Pictures of the panel, the app and the server console, and window capture helpers.

| Command | Tool | What it does |
|---|---|---|
| `shots all` | `tools/shots.cjs` | Every product picture of the site and the docs, made again from the product. |
| `shots panel` | `tools/dock_preview.cjs` | Static previews of the Eden panel and dialogs, drawn from the layout tables. |
| `shots console` | `tools/console_shots.mjs` | Screenshots of the server console against a real seeded server. |
| `shots window` | `tools/wincap.ps1` | Screenshot of a running game window (by hand). |
| `shots click` | `tools/winclick.ps1` | Click a point of a game window and/or send it keys (by hand). |

### `shots all`

`tools/shots.cjs`. The panel from the layout tables (Edge), the app from its fixture model (cargo), then copied under the names the pages use and converted to WebP. Run it after a version bump.

| Argument | Effect |
|---|---|
| `--panel` | only the Eden panel pictures (no Rust build) |
| `--app` | only the app pictures |
| `--no-site` | leave site/*.html alone (no MkDocs, no site build) |

- Writes: docs/images/*.png, site/img/shots/*.webp, build/dock-preview/shots, build/app-native-shots
- Needs: Node.js 22.18+, Microsoft Edge (headless), Rust (cargo, MSVC toolchain), Python 3, Pillow (`pip install pillow`)
- Example: `tools\dev.bat shots all --panel` (direct: `node tools/shots.cjs --panel`)

### `shots panel`

`tools/dock_preview.cjs`. In both languages at several screen sizes. An estimate, not the engine.

| Argument | Effect |
|---|---|
| `--html` | HTML only, no PNG |
| `--shots` | only the docs and site pictures, alone on black |

- Writes: build/dock-preview/ (and shots/)
- Needs: Node.js 22.18+, Microsoft Edge (headless)
- Example: `tools\dev.bat shots panel --html` (direct: `node tools/dock_preview.cjs --html`)

### `shots console`

`tools/console_shots.mjs`. Prints every CSP violation, page exception and console error and exits 1 on any. Run by hand.

| Argument | Effect |
|---|---|
| `--quick` | 1440x900, light, English only |
| `--only a,b` | only these screens |
| `--phone` | 390x844 only |

- Writes: build/consoleshots/
- Needs: Node.js 22.18+, Rust (cargo, MSVC toolchain), a Chromium browser (Edge or Chrome, found by tests/e2e/cdp.mjs)
- Example: `tools\dev.bat shots console --quick` (direct: `node tools/console_shots.mjs --quick`)

### `shots window`

`tools/wincap.ps1`. Brings the window to the front and copies its pixels from the screen (PrintWindow is blank for Arma).

| Argument | Effect |
|---|---|
| `-ProcessName NAME` | process to capture (default arma3_x64) |
| `-Out FILE` | PNG to write (default shot.png in the current folder) |
| `-KeepTopmost` | leave the window pinned on top (several captures in a row) |

- Writes: the -Out PNG
- Needs: Windows
- Example: `tools\dev.bat shots window -Out eden.png` (direct: `powershell -NoProfile -ExecutionPolicy Bypass -File tools\wincap.ps1 -Out eden.png`)

### `shots click`

`tools/winclick.ps1`. Without -RX it only focuses the window and prints its rectangle. DPI-aware, so the click lands where you aimed.

| Argument | Effect |
|---|---|
| `-ProcessName NAME` | default arma3_x64 |
| `-RX X -RY Y` | click position relative to the window |
| `-Keys KEYS` | keys to send after the click, e.g. "{ENTER}" |
| `-PostDelayMs MS` | wait afterwards |

- Needs: Windows
- Example: `tools\dev.bat shots click -RX 400 -RY 300` (direct: `powershell -NoProfile -ExecutionPolicy Bypass -File tools\winclick.ps1 -RX 400 -RY 300`)

## Brand art (`art`)

Icons, logos, PAA textures, posters: run by hand when the artwork changes.

| Command | Tool | What it does |
|---|---|---|
| `art ico` | `tools/gen_ico.py` | assets/icon/eem.ico from the logo SVG, as a rounded tile. |
| `art app-icons` | `tools/gen_app_icons.py` | The PNG sizes of the EEM icon (32, 128, 256) from eem.ico. |
| `art installer` | `tools/gen_installer_art.py` | Installer artwork (BetterInstaller, NSIS, MSI) from eem.ico. |
| `art toolbar` | `tools/gen_icons.py` | The Eden toolbar icons as DXT5 PAA. |
| `art logo` | `tools/gen_logo.py` | Every in-game logo and the mod picture from the existing artwork. |
| `art paa` | `tools/png_to_paa.py` | PNG to PAA (DXT5, or ARGB8888), and a PAA header reader. |
| `art poster` | `tools/gen_poster.py` | The poster, or a release’s banners, to PNG and layered PSD. |
| `art site` | `tools/gen_site_assets.mjs` | The site’s raster brand files: social image, favicons, touch icon. |
| `art texture` | `tools/gen_texture.cjs` | The topographic contour textures of the theme. |

### `art ico`

`tools/gen_ico.py`. Then `art app-icons`, `art installer`, `gen assets`.

- Writes: assets/icon/eem.ico
- Needs: Python 3, Pillow (`pip install pillow`), Microsoft Edge (headless)
- Example: `tools\dev.bat art ico` (direct: `python tools/gen_ico.py`)

### `art app-icons`

`tools/gen_app_icons.py`. The native app embeds eem-128.png.

- Writes: assets/icon/eem-32.png, eem-128.png, eem-256.png
- Needs: Python 3, Pillow (`pip install pillow`)
- Example: `tools\dev.bat art app-icons` (direct: `python tools/gen_app_icons.py`)

### `art installer`

`tools/gen_installer_art.py`. No version number drawn in (it would go stale).

- Writes: installer/art/
- Needs: Python 3, Pillow (`pip install pillow`)
- Example: `tools\dev.bat art installer` (direct: `python tools/gen_installer_art.py`)

### `art toolbar`

`tools/gen_icons.py`. Drawn in code from the EEM mark; PNG copies kept in assets/icon/.

- Writes: addon/data/tb_*_ca.paa, assets/icon/*.png
- Needs: Python 3, Pillow (`pip install pillow`)
- Example: `tools\dev.bat art toolbar` (direct: `python tools/gen_icons.py`)

### `art logo`

`tools/gen_logo.py`. Tinted with theme/tokens.json, DXT5 PAA, power-of-two sizes.

| Argument | Effect |
|---|---|
| `--preview` | also mock-ups of the mod picture in build/dock-preview/ |

- Writes: addon/data/logo_ca.paa, addon/data/mod_*.paa, assets/arma/*.paa and .png, assets/wordmark/*.png
- Needs: Python 3, Pillow (`pip install pillow`)
- Example: `tools\dev.bat art logo` (direct: `python tools/gen_logo.py`)

### `art paa`

`tools/png_to_paa.py`. Also the library `art toolbar` and `art logo` import. Width and height must be powers of two.

| Argument | Effect |
|---|---|
| `&lt;in.png> &lt;out.paa>` | convert, DXT5 |
| `--argb` | write ARGB8888 instead |
| `--read &lt;file.paa>` | decode it and print the header |

- Needs: Python 3, Pillow (`pip install pillow`)
- Example: `tools\dev.bat art paa in.png out.paa` (direct: `python tools/png_to_paa.py in.png out.paa`)

### `art poster`

`tools/gen_poster.py`. Renders assets/banner/*.html with Edge. The version comes from the page address, so nothing is edited for a new version.

| Argument | Effect |
|---|---|
| `poster` | the usual poster (default) |
| `release [X.Y]` | the release banners; X.Y defaults to version.json without the patch number |
| `--xmas` | the winter banner (release-xmas.html) |
| `--no-early-access` | without the Early Access tag |

- Writes: build/poster/ (eem-&lt;X.Y>[-xmas]-&lt;size>.png and .psd)
- Needs: Python 3, Pillow (`pip install pillow`), Microsoft Edge (headless)
- Example: `tools\dev.bat art poster release 0.7 --xmas` (direct: `python tools/gen_poster.py release 0.7 --xmas`)

### `art site`

`tools/gen_site_assets.mjs`. Run by hand when the logo or the background changes; outputs are committed.

- Writes: site/img/og-image.png, favicon-32.png, apple-touch-icon.png, site/favicon.ico
- Needs: Node.js 22.18+, a Chromium browser (Edge or Chrome, found by tests/e2e/cdp.mjs)
- Example: `tools\dev.bat art site` (direct: `node tools/gen_site_assets.mjs`)

### `art texture`

`tools/gen_texture.cjs`. Deterministic (fixed seed). `gen theme` embeds them afterwards.

- Writes: assets/texture/contours-table.svg, contours-paper.svg
- Needs: Node.js 22.18+
- Example: `tools\dev.bat art texture` (direct: `node tools/gen_texture.cjs`)

## Mod compatibility (`compat`)

Read a mod’s PBOs; refresh the manifests the official addons are checked against.

| Command | Tool | What it does |
|---|---|---|
| `compat inspect` | `tools/compat_check.cjs` | What EEM would detect in a mod: synced attributes, code gate, sheets, status. |
| `compat manifest` | `tools/compat_manifest.cjs` | Write addons/&lt;id>/manifest.json from the installed mod. |

### `compat inspect`

`tools/compat_check.cjs`. For mod authors and sheet reviewers. Reads the PBOs, never runs anything in them.

| Argument | Effect |
|---|---|
| `&lt;mod folder \| addon.pbo \| unpacked addon folder>` | what to read |
| `--json` | the report as JSON |

| Variable | Effect |
|---|---|
| `EEM_CFGCONVERT` | path to the Arma 3 Tools CfgConvert, for text configs that include files outside the addon |

- Needs: Node.js 22.18+
- Example: `tools\dev.bat compat inspect "D:\Steam\steamapps\workshop\content\107410\450814997"` (direct: `node tools/compat_check.cjs D:\Steam\steamapps\workshop\content\107410\450814997`)

### `compat manifest`

`tools/compat_manifest.cjs`. tests/compat_manifest.test.ts then checks each sheet only names what the manifest lists.

| Argument | Effect |
|---|---|
| `[id ...]` | these addons (default every one) |
| `--mod FOLDER` | read this mod folder (exactly one id) |
| `--check` | write nothing; fail when the installed mod no longer matches |

| Variable | Effect |
|---|---|
| `EEM_WORKSHOP` | the Workshop content folder (default Steam’s 107410 folder) |

- Writes: addons/&lt;id>/manifest.json
- Needs: Node.js 22.18+
- Example: `tools\dev.bat compat manifest cba --check` (direct: `node tools/compat_manifest.cjs cba --check`)

## Diagnostics (`diag`)

Read a problem report, dump a game config.

| Command | Tool | What it does |
|---|---|---|
| `diag report` | `tools/report_read.cjs` | Triage of a problem report zip, or a privacy check of one. |
| `diag config` | `tools/arma_config_dump.py` | Read-only PBO reader and config.bin to text converter. |

### `diag report`

`tools/report_read.cjs`. docs/dev/diagnostics.md, "Reading a report". The privacy check exits 1 when a secret survived the scrub.

| Argument | Effect |
|---|---|
| `&lt;EEM-report-*.zip>` | the report |
| `--json` | the summary as JSON |
| `--redact &lt;zip>` | privacy check |
| `--planted &lt;tree.json>` | also look for the literal values of a planted test tree |

- Needs: Node.js 22.18+
- Example: `tools\dev.bat diag report EEM-report-2026-12-17.zip` (direct: `node tools/report_read.cjs EEM-report-2026-12-17.zip`)

### `diag config`

`tools/arma_config_dump.py`. Re-run after a game update and diff the outputs. Never writes next to the PBO.

| Argument | Effect |
|---|---|
| `&lt;pbo>` | the PBO to read |
| `--list` | list the entries |
| `--entry NAME` | only this entry (default every config.bin / config.cpp) |
| `--out DIR` | write &lt;pbo>__&lt;entry>.cpp files there instead of stdout |

- Needs: Python 3
- Example: `tools\dev.bat diag config "C:\Program Files (x86)\Steam\steamapps\common\Arma 3\Addons\3den.pbo" --out build/cfg` (direct: `python tools/arma_config_dump.py "C:\Program Files (x86)\Steam\steamapps\common\Arma 3\Addons\3den.pbo" --out build/cfg`)

## Run from a checkout (`run`)

The server, the eem command line, Docker, the .env file.

| Command | Tool | What it does |
|---|---|---|
| `run server` | `tools/server_start.bat` | Dedicated server from a checkout, restarted when it crashes. |
| `run eem` | `tools/eem.bat` | The product’s `eem` command line, from a checkout. |
| `run docker` | `tools/docker_up.bat` | Start the server in Docker (creates deploy\.env with a random admin token). |
| `run env` | `tools/setup_env.bat` | Create .env from .env.example with a random admin token, only when missing. |

### `run server`

`tools/server_start.bat`. Build it first (`cd server-rs && cargo build --release`). Exit codes 0 and 2 are not restarted.

| Variable | Effect |
|---|---|
| `EEM_CONFIG` | config file (default tools\eem-server.json; start from server-rs\packaging\eem-server.example.json) |

- Needs: Rust (cargo, MSVC toolchain), Windows
- Example: `tools\dev.bat run server` (direct: `tools\server_start.bat`)

### `run eem`

`tools/eem.bat`. Runs server-rs/target/release/eem.exe with your arguments (`eem help` lists them). A release ships it as cli\eem.exe.

| Argument | Effect |
|---|---|
| `&lt;eem arguments>` | passed as they are, e.g. status, branch merge roads --dry-run |

- Needs: Rust (cargo, MSVC toolchain), Windows
- Example: `tools\dev.bat run eem status` (direct: `tools\eem.bat status`)

### `run docker`

`tools/docker_up.bat`. Never overwrites deploy\.env. tools/docker_up.sh is the Linux twin.

- Writes: deploy/.env (first run)
- Needs: Node.js 22.18+, a running Docker engine
- Example: `tools\dev.bat run docker` (direct: `tools\docker_up.bat`)

### `run env`

`tools/setup_env.bat`. Only 4 characters of the token are shown. .env is git-ignored.

| Argument | Effect |
|---|---|
| `[deploy]` | deploy\.env (Docker) instead of the root .env |

- Writes: .env or deploy/.env
- Needs: Node.js 22.18+
- Example: `tools\dev.bat run env deploy` (direct: `tools\setup_env.bat deploy`)

<!-- dev.cjs readme: end -->
