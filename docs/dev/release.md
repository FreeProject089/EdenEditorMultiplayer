# Release

!!! abstract "In short"
    Bump the version, write the notes, run the checks and a two-PC test, then `tools\build_release.bat`. It builds,
    assembles and verifies. No script commits, tags, publishes or signs with a key it was not given: the maintainer
    does those by hand.

<a id="the-whole-path"></a>

## What are the steps of a release?

Five, in this order. Building each part on its own is in [Build](build.md).

```mermaid
flowchart TD
  A[Bump version.json<br/>gen_version.cjs] --> B[Release notes<br/>new_release_notes.cjs]
  B --> C[Rewrite the notes by hand<br/>EN and FR]
  C --> D[Checks and autotest<br/>two-PC test]
  D --> E[tools\build_release.bat]
  E --> F[Verify<br/>verify_release.cjs]
  F --> G[Sign<br/>sign_pbo.cjs]
  G --> H[Publish to the Workshop<br/>by the owner]
  H --> I[GitHub release<br/>zips, .sha256, SHA256SUMS]
```

1. Bump the version and write the release notes ([How do I bump the version?](#version-and-release-notes)).
2. Run the checks, the autotest and a two-PC test ([What must pass before building?](#checks-before-building)).
3. Run `tools\build_release.bat` ([How do I build a release?](#build)). It builds, assembles and verifies.
4. Sign with the project key if the build did not already ([Signing](#signing)).
5. Publish the Workshop folder ([Publish](#publish)) and hand over the zip ([Hand over](#hand-over)).

<a id="version-and-release-notes"></a>

## How do I bump the version and write the release notes?

1. Edit `version.json` (addon, server, launcher). The protocol number changes only when the wire format does.
2. Run `node tools/gen_version.cjs`, then `node tools/version.test.mjs`.
3. Run `node tools/new_release_notes.cjs X.Y.Z [--since REF] [--date YYYY-MM-DD]`. It writes `docs/releases/vX.Y.Z.md`
   and `vX.Y.Z.fr.md`: commit subjects since the previous release, grouped by keyword. `--force` overwrites existing
   notes.
4. Rewrite both files by hand from the real history, for players: highlights, known issues, upgrade notes. Write the
   French file in French.
5. Run `node tools/new_release_notes.cjs --index` to regenerate `CHANGELOG.md`.
6. Run `node tools/release_notes.test.cjs`.

`tools/build_release.cjs --version X.Y.Z` does steps 1 and 2. The release folder and zip are named after the addon
version.

`release_notes.test.cjs` checks:

- both languages exist;
- the `eem-release` comment and the summary line;
- no placeholder is left;
- both files have the same number of sections.

### What does the `eem-release` marker mean?

It is the first line of each notes file, and the tools read it.

```text
<!-- eem-release: version=0.7.0 date=2026-12-09 status=draft -->
```

| Part | Meaning |
|---|---|
| `status=draft` | notes still being written; `tools/build_release.cjs` warns while it is there |
| `status=released` | notes final: set it at release |
| `date` | the release date, not the day you started writing |

<a id="docs-check"></a>

## Docs check: what does it fail on?

`node tools/docs_check.cjs` fails when:

- a page exists in one language only, or a relative link or anchor is dead;
- a page names a file, function, command or flag that no longer exists;
- a bold text in `docs/user` or `docs/dev` is not a UI label (a value of `i18n/strings.json` in the page's language,
  or listed in a `<!-- ui-extra: ... -->` line for Windows, Arma or Steam labels);
- the page lists of `mkdocs.yml` and `tools/site_docs/nav.cjs` disagree;
- the version stamp in `docs/user/install.md` differs from `version.json`, or that version's notes are missing.

It runs inside `node tools/verify_release.cjs`, so a release cannot be verified with stale docs. The site must also
build: `python -m mkdocs build --strict` fails on any warning ([Build](build.md#the-docs-site)).

When a release changes a panel label, a command or a flag, update the page in both languages before tagging.

<a id="checks-before-building"></a>

## What must pass before building?

The checks, the autotest and a two-PC test.

1. Run `node tests/run.ts`, `cd tests && ./node_modules/.bin/tsc --noEmit -p tsconfig.json`,
   `node tools/module_shape.cjs`, `node tools/check_encoding.cjs` and `node security/gate.test.mjs`. All must pass.
2. Run the autotest in Eden: `python tools/pack_pbo.py --force-autotest`, then `tools\test_game.bat`. Expect
   `DONE ... fail=0` and no RPT error ([Testing](testing.md#engine-autotest)).
3. Test on two PCs, one host and one joiner.

One PC cannot run two Arma games reliably (AGENTS.md 4.24), so a single-PC run never stands in for step 3.

<a id="build"></a>

## How do I build a release?

Run `tools\build_release.bat`. It runs `node tools/build_release.cjs`, which does every step in order.

| Step | Skipped by |
|---|---|
| Check the build tools | |
| Version (`--version x.y.z` bumps it) | |
| Build the extension (`extension\build.bat`) | `--skip-dll` |
| Pack the addon (`tools/pack_pbo.py`) | `--skip-pack` |
| Build the Rust programs: server, command line, app (`tools/build_rust.cjs`) | `--skip-rust` |
| Build executables and installers (`tools/build_all.cjs`) | `--skip-nsis`, `--skip-msi`, `--skip-bi`, `--skip-linux`, `--skip-win`, `--skip-zip`, `--skip-installers` (= `--skip-nsis --skip-msi`) |
| Assemble the Workshop folders (`tools/workshop.cjs`) | `--skip-workshop` |
| Generate the changelog | |
| Assemble the release folder and zip (`tools/release_all.cjs`) | |
| Verify the release (`tools/verify_release.cjs --install`, with `--wsl` unless `--no-wsl`, the BetterInstaller run unless `--no-bi`) | `--skip-verify` |

Missing release notes stop the build. Nothing is signed without a configured key, and nothing is committed, tagged or
published.

| Output | Where |
|---|---|
| Release folder | `dist/release/EEM-<v>/` |
| Zip and its hash | `dist/EEM-<v>-all.zip` and `.sha256` |
| Mod zip for the in-app update, its hash, the sums | `dist/EEM-<v>.zip`, `EEM-<v>.zip.sha256`, `dist/SHA256SUMS` |
| Changelog | `dist/CHANGELOG-<v>.md` |
| Workshop folders | `build/@EEM-workshop` (upload this), `build/@EEM-workshop-full` |

The release ships the Rust server (`server-rs`), its command line and the native app (`app-native`), under the names
`tools/lib/rust_bins.cjs` gives them ([Build](build.md#the-eem-app)). Nothing in it needs Node or another runtime.

??? info "Other `build_release.cjs` options"
    | Option | Effect |
    |---|---|
    | `--fast` | keeps what is built; only assembles and verifies |
    | `--allow-missing-notes` | missing release notes only warn |
    | `--allow-unsigned` | builds the Workshop folders without a valid signature, loudly marked: never upload them |
    | `--open` | opens the output folder at the end |
    | `--no-color` | plain text (also `NO_COLOR=1`) |
    | `--out DIR` | everything in DIR instead of dist/ and build/: the packed mod (`DIR/mod/@EEM`), the Rust programs, the installers, the release folder, the Workshop folders |
    | `--target-dir DIR` | cargo's output folder |
    | `--no-sign` | keeps the signature `pack_pbo.py` made instead of signing again |
    | `--no-fetch` | skips `git fetch --tags` |

### How do I try the pipeline without touching a release?

Pass `--out DIR --target-dir DIR --no-sign --no-fetch`. With the four, a run leaves the repository alone.

<a id="the-release-zip"></a>

### What is in the release zip, and how is it checked?

`tools/release_all.cjs` assembles it from what `build_all.cjs` wrote.

| Folder | Content |
|---|---|
| `windows/` | installers, `install.bat`, the app folder (`EEM.exe`, `eem-server.exe`, `cli\eem.exe`, `setup\cloudflared.json`), the mod |
| `linux/` | the static `eem-server` and `eem`, `install.sh`, systemd unit, example config |
| `docker/` | the container files |
| `cli/` | `eem.exe` and `eem`, with the `eem.bat` and `eem.sh` wrappers |
| `docs/`, legal texts | |

Text files from `installer/kit/` get their line endings fixed: CRLF for `.bat`, `.ps1` and `.txt`, LF for the rest.

`node tools/verify_release.cjs [--install] [--no-bi] [--wsl] [--no-portable] [--dist DIR]` checks the zip and ends with
`RELEASE VERIFY OK`. To add a check, add a `check(condition, 'message')` line in the matching function, or a path to
its `REQUIRED` list.

??? info "What `verify_release.cjs` checks"
    | Mode | Checks |
    |---|---|
    | always | the `.sha256` sidecar, the required layout and nothing of the 0.6 Node app, the app's version resource, no secret file names or contents, `SHA256SUMS`, line endings, shebangs, unix modes, executable icons, the docs check |
    | `--install` | `windows\install.bat` then `uninstall.bat` against a fake Arma folder in the temp folder; a health check of the installed server and `cli\eem.exe status`; a silent install of the BetterInstaller setup |
    | `--no-bi` | leaves the BetterInstaller run out: it writes a real HKCU Apps & features entry and Start menu shortcut, which its uninstall removes |
    | `--wsl` | `linux/install.sh --user` under WSL, a health check of the server and `eem status` through the installed link, then uninstall |
    | always, unless `--no-portable` | `dist/EEM-<v>.zip` as the app's updater reads it: its `.sha256`, its line in `dist/SHA256SUMS`, entry names, compression, and the same `eem.pbo` as the release folder. `build_release.cjs --skip-zip` passes `--no-portable` |

<a id="the-portable-zip"></a>

### How do I build the portable zip?

Run `node tools/release.cjs [--no-pack] [--out DIR]`. It needs `dist/rust/windows` (`node tools/build_rust.cjs`).

It writes the folder `EEM-<v>` and `EEM-<v>.zip`: `@EEM` with the app folder in `@EEM\bin` (where the game's
extension looks first), the guides, `Start EEM.bat`, `Start EEM Server.bat` and `SHA256SUMS`. Nothing to install, no
runtime.

`node tools/release_verify.cjs` checks it on Windows and ends with `VERIFY OK`:

1. file list, no secrets, `SHA256SUMS`, the app's version resource;
2. starts `@EEM\bin\eem-server.exe` from the extracted folder;
3. asks `/v1/health` and `/v1/info`, and runs `cli\eem.exe status` against it.

### Which hash does the app's update need?

A SHA-256 of `EEM-<v>.zip` that it can find on the GitHub release. Without one, Help > Updates never offers to
update a local `@EEM`: it opens the release page instead.

The app (`app-native/src/core/update.rs`) takes the first of these:

1. GitHub's own `sha256:` digest of the uploaded `EEM-<v>.zip`;
2. the asset `EEM-<v>.zip.sha256`;
3. the asset `SHA256SUMS`.

Both files hold lines `<64 hex>  EEM-<v>.zip` (or `<hex> *<name>`). `tools/release.cjs` writes the `.sha256`,
`tools/build_all.cjs` writes `dist/SHA256SUMS`, and `tools/verify_release.cjs` checks both against the zip.

`.github/workflows/release.yml` builds this zip on a `v*` tag on a Windows runner, and uploads it as a workflow
artifact. It does not sign or publish. It has not run since it moved to the Rust programs.

### What must never be in a zip?

`admin.token`, `eem-server.json`, `.env`, server data, logs, keys, and `.bikey` or `.bisign` files outside the mod.

<a id="signing"></a>

## Signing: how is a release signed?

With `node tools/sign_pbo.cjs` and the project's private key. A server that checks signatures loads the mod only when
each PBO has a matching `.bisign` and the server has the matching `.bikey`.

| File | Where | Shipped |
|---|---|---|
| `EEM.biprivatekey` | outside the repository | never |
| `EEM.bikey` | `keys/` in the repository (the tracked copy), then `keys/` of the mod and of the Workshop folder | yes, public key |
| `eem.pbo.EEM.bisign` | next to `eem.pbo` in `addons/` | yes |

```powershell
$env:EEM_SIGN_KEY = "C:\Users\you\keys\EEM.biprivatekey"
node tools/sign_pbo.cjs                          # sign build/@EEM, copy EEM.bikey to keys/, verify
node tools/sign_pbo.cjs --check                  # verify only, no key needed
node tools/sign_pbo.cjs build\@EEM-workshop --check
```

The tools are Arma 3 Tools from Steam, folder `DSSignFile` (`DSSignFile.exe`, `DSCheckSignatures.exe`,
`DSCreateKey.exe`). `tools/sign_pbo.cjs` finds them through `EEM_DSSIGN_DIR`, then the Arma 3 Tools registry key
(`HKCU\Software\Bohemia Interactive\arma 3 tools`, value `path`), then the default Steam folder.

### Where does the private key come from?

From the first source that is set. Only its file name is ever printed.

1. `EEM_SIGN_KEY`: the full path of the `.biprivatekey`.
2. `tools/signing.local.json` (ignored by git): `{ "privateKey": "C:\\...\\EEM.biprivatekey" }`.
3. `%LOCALAPPDATA%\EEM\signing.json`, same shape.

The key must exist, end in `.biprivatekey` and live outside the repository. With no key, signing stops with exit
code 1.

### Does packing sign the mod?

Yes, when a key is configured. `python tools/pack_pbo.py` copies `keys/EEM.bikey` into `build/@EEM/keys/` and re-signs
`build/@EEM` after every repack (`--after-pack`).

- With no key it prints `UNSIGNED` and warns about a stale signature if one is left. The next Workshop build refuses it.
- `--unsigned` skips signing on purpose (tests, a fresh clone) and says so.

### How is the first key made?

Once, by the owner: `DSCreateKey.exe EEM` in a folder outside the repository. Back up `EEM.biprivatekey`.

Keep the same key for every release. A new key makes every server that trusts the old `.bikey` refuse the mod, and you
get to explain that to every server admin.

### What blocks a Workshop build?

A missing or bad signature. `node tools/workshop.cjs` signs the assembled folder when a key is configured; without
one, it keeps the existing signature only if it verifies. It refuses (exit 1) when:

- a PBO has no `.bisign`, or a `.bisign` is older than its PBO;
- no `.bikey` in `keys/` matches;
- `DSCheckSignatures -deep` rejects a file;
- a `.biprivatekey` sits in `keys/`.

`--allow-unsigned` turns the refusal into a warning, for a private test upload only.

<a id="mod-metadata"></a>

## Which mod metadata does Arma read?

`mod.cpp`, `CfgMods` and `CfgPatches`, all generated from `version.json`.

| Requirement | Where |
|---|---|
| `$PBOPREFIX$` | written by `tools/pack_pbo.py` (`eem`) |
| `mod.cpp` with name, author, logos | `tools/mod.cpp`, copied next to `addons/` |
| `CfgMods` | `addon/config.cpp` |
| `CfgPatches` `name`, `author`, `versionStr` | `addon/config.cpp` |
| `requiredAddons[] = {"3DEN"}` | loads after the 3DEN addon |
| `requiredVersion = 2.22` | minimum Arma build |

`versionStr` is sent as `eemVersion` when joining (`EEM_fnc_netConnect`). The server refuses a different major with
`incompatible-eem`. Both come from `version.json` through `tools/gen_version.cjs`.

`meta.cpp` is not in the repository: Steam writes it into the subscribed folder.

<a id="main-menu-presentation"></a>

### Main-menu presentation: where do the icon strip and the Expansions window come from?

From `mod.cpp`, which `tools/lib/modinfo.cjs` defines: links, action button, image names, and texts built from
`version.json` and `i18n/strings.json` (`eden.EEM_Mod*`, plus the credits keys `eden.EEM_ALine*` and
`eden.EEM_ALink*`).

`node tools/gen_dock.cjs` writes three things from it:

- `tools/mod.cpp`, in English. No source says `$STR` keys resolve in `mod.cpp`, so none are used.
- The `CfgMods` block of `addon/config.cpp`, between the `EEM-MOD` markers.
- The `STR_EEM_mod_*` entries of `addon/stringtable.xml`, in English and French.

`gen_dock --check` fails when one is stale. `tests/modinfo.test.ts` checks that both files carry the version, every
link and the same action, that the Eden credits copy the same addresses, and that every image exists at its declared
size.

??? info "What the Expansions window shows (`RscDisplayModLauncher` in `ui_f.pbo`)"
    - The picture is a 2:1 keep-aspect control, about 780 x 390 pixels at 1080p.
    - The overview is structured text in a scrolled group. It carries `<br/>`, `<t color>` and `<a href='...'>`.
    - One action button opens the website's credits page, which lists the Workshop, Discord, GitHub and Ko-fi links.
      The overview lists them too.
    - The window has no control for `overviewPicture`, `overviewFootnote` or `author`, so EEM does not set them.

### Where do the mod's images come from?

`python tools/gen_logo.py` makes them from the existing artwork, with no redrawing.

| File | Size | Use | Source |
|---|---|---|---|
| `logo.paa` | 256 | strip icon | the mark, tinted `text.fg1` |
| `logo_over.paa` | 256 | strip icon under the mouse | the mark, tinted `accent.strong` |
| `logo_small.paa` | 64 | small logo in lists | the mark, tinted `text.fg0` |
| `picture.paa` | 1024 x 512 | the window's picture | the wordmark (mark and "EEM") on faint contour lines, `assets/wordmark/eem-wordmark-topo.png` |

- Every image is DXT5 PAA with power-of-two sides.
- The files sit in `assets/arma/` and are copied next to `mod.cpp`.
- `CfgMods` points at copies inside the PBO (`addon/data/mod_*.paa`), so it does not depend on the folder name Steam
  gives the mod.
- `tools/workshop.cjs` requires every file `mod.cpp` names.

<a id="workshop-folders"></a>

## What goes in the Workshop folders?

The mod plus the app folder. `tools/workshop.cjs [--full] [--lean] [--dist DIR] [--out DIR]` assembles
`build/@EEM-workshop` (the public upload) and `build/@EEM-workshop-full` (the same content under an older name).
`--lean` or `--full` builds only one.

Each holds `mod.cpp`, the logos, `eem.pbo` under `addons/`, `EEM_x64.dll`, `keys/EEM.bikey`, and `bin/`: the app
folder from `tools/build_rust.cjs` (`EEM.exe`, `eem-server.exe`, `cli\eem.exe`, `setup\cloudflared.json`).

| Rule | Why |
|---|---|
| The app folder must hold all four files | without `bin\eem-server.exe` the game cannot host, without `bin\EEM.exe` it cannot open the app |
| `EEM.exe` must carry this release's version resource | an older one is refused |
| No PBO under `bin/` | the Publisher refuses PBOs outside the root `addons/` |
| The extension DLL sits at the mod folder's root | the PBO signature does not cover it |

<a id="the-workshop-item"></a>

## The Workshop item: which item does every upload update?

Item 3848662766: https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766. Never use Create new in the
Publisher.

The id has one home: `WORKSHOP_ID` in `app-native/src/core/game.rs`. Never empty it.

| Reader | How |
|---|---|
| the app, to find the subscribed copy | uses the constant |
| `tools/workshop.cjs`, for the steamcmd `.vdf` | reads that line of `game.rs` |
| the app's Workshop and Steam discussion links (`ui/mod.rs`) | a test in `ui/mod.rs` fails when they name another id |

<a id="publish"></a>

### Publish: how do I upload to the Workshop?

By the owner, logged in to Steam with the account that owns the item. With the Arma 3 Publisher:

1. Open Arma 3 Tools, then Publisher.
2. Open item 3848662766.
3. Content folder: `build\@EEM-workshop`. Preview: `assets\banner\eem-poster-steam.png`.
4. Change note: `EEM <version>`. Keep the title and visibility.
5. Publish. Accept the Steam Workshop agreement if Steam asks.

The page texts (description and past change notes, BBCode, English and French) are kept in `docs/workshop/`. The site
does not publish them.

With steamcmd, `node tools/workshop.cjs --vdf` writes `build\workshop_item.vdf`: appid 107410, the item id, the
content folder, the preview, the change note, no visibility line.

```powershell
steamcmd +login <steam user> +workshop_build_item "C:\full\path\to\EEM\build\workshop_item.vdf" +quit
```

steamcmd asks for the password and the Steam Guard code itself. Never put them in a file.

<a id="hand-over"></a>

### Hand over: what goes on the GitHub release?

Always five files: `EEM-<v>-all.zip` and its `.sha256`, `EEM-<v>.zip` and its `.sha256`, and `dist/SHA256SUMS`.
With them, every package the site's download buttons point at: `EEM-<v>-installer.exe`, `EEM-<v>-setup.exe`,
`EEM-<v>.msi`, `eem-server-<v>-linux.tar.gz` and, when it was built, `eem-app-<v>-linux-x64.tar.gz`. A button whose
file is not on the release leads to a missing page, so make the release before the site goes live.
`build_release.cjs` prints the list at the end. Without `EEM-<v>.zip` and a hash for it, the app cannot update a
local copy ([Which hash does the app's update need?](#which-hash-does-the-apps-update-need)). Never hand out an
`admin.token`.

<a id="constraints"></a>

## What limits does a release carry?

| Limit | Why |
|---|---|
| Arma runs without BattlEye | BattlEye does not accept the unsigned `EEM_x64.dll`. The app never passes `-useBE`; through Steam it passes `-noLauncher` |
| SmartScreen and some antivirus programs may warn | `EEM.exe`, `eem-server.exe` and `cli\eem.exe` are unsigned |
| Every update uploads `bin/` again, about 11 MB | the folder is self-contained, so a player never downloads the app separately |
