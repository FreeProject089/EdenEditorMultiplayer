# EEM app (native)

## Build and run

```bash
cd app-native
cargo run                      # debug build, opens the window
cargo build --release          # target/release/eem-app(.exe)
cargo test                     # unit tests, view tests, real server test (needs server-rs/target/release/eem-server)
cargo test --test shots -- --ignored   # screenshots into build/app-native-shots/
cargo test --test layout               # layout matrix: sizes x rail x language x theme
cargo check --target x86_64-unknown-linux-gnu
```

`EEM_SHOTS_SIZES=1280x2400,900x1600` replaces the screenshot sizes, and `EEM_SHOTS_OUT=<dir>` replaces the output folder.
`EEM_SERVER_BIN=<path>` points the app at a specific `eem-server` binary.
`EEM_ADDONS_INDEX=<file>` points the Compatibility tab at a specific addons index.
`EEM_LAYOUT_QUICK=1` runs a reduced layout matrix. `EEM_SNAP="page[-state],w,h,lang|pseudo,open|collapsed,light|dark[,label]"`
with `EEM_SNAP_OUT=<dir>` renders single frames (`cargo test --test layout snap -- --ignored`); the last field clicks the
first control whose label contains that text.

## Layout

All breakpoints live in `src/ui/layout.rs`. The window cannot be smaller than 720 x 600.

| Constant | Value | Effect |
|---|---|---|
| `RAIL_EXPAND_AT` | 1000 px | below it the sidebar collapses to icons, unless the user pinned it open |
| `RAIL_WIDE` / `RAIL_NARROW` | 220 / 60 px | sidebar width, expanded and collapsed |
| `RAIL_CELL` | 44 px | every collapsed sidebar item: same square cell, same 18 px icon |
| `RAIL_ROW` | 36 px | expanded nav rows (footer rows are 32 px) |
| `TWO_PANES_AT` | 1040 px | list and detail side by side (Sessions, Server); one pane below |
| `MOD_DETAIL_BESIDE_AT` | 820 px | a mod's details beside the list (about a 1100 px window); below, a page of its own with Back |
| `WIDE_COLUMNS_AT` | 900 px | tables show their optional columns |
| `STACK_FIELDS_UNDER` | 760 px | form labels go above their control |
| `DOCS_TOC_AT` | 860 px | Docs shows its page list beside the text |
| `MAX_CONTENT` / `MAX_READING` | 1180 / 880 px | content and reading widths on wide screens |
| `MIN_TARGET` | 32 px | smallest click target outside the sidebar |

`tests/layout.rs` renders every page at 720, 900, 1100, 1280, 1920 and 3440 px wide by 600, 720, 1080 and 1440 high,
sidebar collapsed and expanded, in English, French and the pseudo-locale, light and dark. It fails when an interactive
element leaves the window or its pane, when two of them overlap, when a target is under 32 px (44 in the collapsed
sidebar), when sidebar icons differ in size, or when a text cut with an ellipsis shows no tooltip on hover (each
cut text is hovered once per page). It runs in its own test binary because the pseudo-locale is global.

It never measures this PC's fonts: every view is drawn with egui's built-in face (the one the app falls back to when
the system has none it knows), then again with that face 15% wider and its semibold 30% wider, more than DejaVu Sans
and DejaVu Sans Bold, the widest faces the app picks up. The same bytes on every system, so Windows and Linux reach the
same verdict. `EEM_SNAP_SCALE=1.15,1.30` draws a snap with those faces instead of the system's.

## Navigation map

The sidebar follows this order. Each control has one owner page; other pages show its state and link to it.

| Page | Owns | Shows from elsewhere |
|---|---|---|
| Play | the launch: mods to use, how (Host, Join, Alone), where (a terrain or a saved mission), the one Launch button, and the network choice while no server runs | the server state and, once it runs, its network, with a link to Server |
| Sessions | connecting to this PC's server or another one, creating sessions, members and roles, branches and merges, versions, activity, session settings | |
| Mods | the list and its selection (first), presets and saved selections (one row above it), the detail of one mod | |
| Server | start and stop, the network of the running server (LAN, tunnel, forwarded), addresses and invite, checks, log | the session list, with a link to Sessions |
| Compatibility | addon support per mod | |
| Docs | the user guides, offline | |
| Settings | Arma folder, Eden, network, identity, shortcuts, addon folders, language and theme | |
| Help | the problem report, logs, community links | |

The sidebar has three groups: the logo, the eight pages, then the footer. The footer, from top to bottom: the
session's title on its own row when there is one, then Arma and server side by side on one row (a mark and a short
name each; the state is in the hover text and in the spoken name, "Arma 3: Found"; each opens the page that changes
it), Display (language and theme, one click; Settings shows the same values), then the version (opens Help, with a
mark once a check found a newer release) and Support EEM. Collapsed, each of these is one 44 px cell with its
popover; the status cell carries a mark whose shape, not only its colour, gives the worst state. When the window is
too short, cells leave in the order Support, Display, status, and a More cell lists what left.

"Start a game" opens with one sentence that says what the button will do ("Host "Night raid" on your local network:
a new mission on Altis, 5 mods, private, up to 8 players."), built by `src/ui/summary.rs` from what `launch` will
send. Launch is never greyed out without a reason: under it, one line says what is missing (Arma, the EEM mod, an
invite or one that holds no code, a code with no server on this PC, a terrain, a mission, an unpacked mission, a
shared server or public address) with the button that fixes it, or warns about selected mods missing on this PC.

Help, Updates asks GitHub for the latest release only when the button is pressed (`src/core/update.rs`). A Workshop
copy is Steam's to update (the Workshop page); an `@EEM` in the Arma folder is replaced from the release's
`EEM-<v>.zip` when the release publishes its SHA-256 (GitHub's asset digest, `EEM-<v>.zip.sha256` or `SHA256SUMS`),
Arma is closed and the app does not run from that folder; anything else opens the release page. The app never
replaces itself.

The problem report opens from Help and from the "Create a problem report…" link under any error. It states what the zip
contains and what it never contains, offers dumps, the chosen mission and the last performance capture, lists the
files with their size before writing, then shows the saved path with Open folder and Copy path. The work is done by
`eem_common::report` through `core::report::Shared`; `core::report::Local` is the fallback behind the same `Backend`
trait. Nothing needs Arma to be running and nothing is uploaded.

Escape goes back one level: a dialog closes, then an open detail (a mod, a session on a narrow window, the
mission list) returns to its list. Play remembers its last kind, network, start choice and terrain.

## What is embedded

- `docs/user/*.md` and `docs/user/*.fr.md`: every user page in the nav of `mkdocs.yml`, in the site's order and under
  its section titles, through `src/gen/docs.rs` (`node tools/gen_app_docs.cjs`; `--check` runs in `tools\check.bat`).
  A nav entry whose file is missing is left out; a page without its `.fr.md` shows the English text. The Docs tab
  needs no network. A link to another embedded page opens it; a link to any other docs file opens
  it on the website; a link out of `docs/` opens the file on GitHub.
- `assets/icon/eem.ico`, as a Windows resource. Windows uses it for the `.exe`, the taskbar and Alt-Tab. `build.rs` writes the `.res` file and passes it to the MSVC linker, so no resource crate is needed.

The window icon and the logo in the sidebar come from `assets/icon/eem-128.png`. `src/core/png.rs` decodes that file.

## Dependencies

| Crate | Why |
|---|---|
| `eframe` (egui, glow, winit, accesskit) | the window, the immediate-mode UI and screen-reader support, without a webview |
| `miniz_oxide` | deflate for the problem report `.zip`, and inflate for the PNG logo |
| `windows-sys` (Windows only) | job objects, WinHTTP, registry, file dialogs and process checks, without a wrapper crate |
| `eem-common` (in this repo) | the JSON reader/writer and SHA-256 shared with the Rust server |
| `egui_kittest`, `image` (tests only) | offscreen rendering of every view and PNG output for the screenshots |

There is no Markdown crate. `src/core/markdown.rs` reads the subset that `docs/user` uses: headings with anchors, paragraphs, lists, tables, code, quotes, links, bold, italic and inline code. A test parses every user page. Pictures show as their caption in italics; raw HTML is dropped; a fenced diagram shows as code.
