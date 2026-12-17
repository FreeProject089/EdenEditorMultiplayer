# EEM brand assets

[Français](README.fr.md)

This folder is the one source of every EEM brand file: the mark, the wordmark, the posters, the fonts,
the textures, the icons and the images the Arma mod shows. Tools read these files from here. When a
program needs a file at a fixed place (inside the PBO, in the website), that place holds a copy made by a command listed below. Edit the file here, then run
the command; never edit the copy.

## What to use for what

| I need | Use |
|---|---|
| the mark in a page or an app, any colour | `logo/eem-mark.svg` (fill `currentColor`) |
| the mark on a light background | `logo/eem-mark-black.svg` or `.png` |
| the mark on a dark background | `logo/eem-mark-white.svg` or `.png` |
| a square avatar or tile | `logo/eem-mark-white-on-black.png`, `logo/eem-mark-black-on-white.png` |
| the mark and the name "EEM" | `wordmark/eem-wordmark-black.png`, `wordmark/eem-wordmark-topo.png` |
| a Workshop or Steam image | `banner/eem-poster-square.png`, `banner/eem-poster-steam.png`, `banner/eem-poster-wide.png` |
| a link preview (Open Graph) | `banner/eem-poster-og.png` |
| a 0.7 release image (Workshop, Steam, site, Discord) | `banner/eem-0.7-*.png`, or `banner/eem-0.7-xmas-*.png` for the winter version |
| an app or exe icon | `icon/eem.ico`, `icon/eem-32.png`, `icon/eem-128.png`, `icon/eem-256.png` |
| a background | `texture/` |

## Files

### `logo/`: the mark

| File | Size | What |
|---|---|---|
| `eem-mark.svg` | vector, view box 408 x 358 | the mark alone, cropped, `fill="currentColor"`. Read by the Eden panel and the server console generators |
| `eem-mark-square.svg` | vector, 512 x 512 | the same mark in a 512 square, `currentColor` |
| `eem-mark-site.svg` | vector | the mark filled with the Arma accent `#a3bf35`: the website's tab icon and the source of its favicons |
| `eem-mark-black.svg` `.png` `.webp` | 512 x 512 | black mark, transparent background |
| `eem-mark-white.svg` `.png` `.webp` | 512 x 512 | white (light grey) mark, transparent background. Source of the in-game logos |
| `eem-mark-white-on-black.svg` `.png` `.webp` | 512 x 512 | white mark on a black square |
| `eem-mark-black-on-white.svg` `.png` `.webp` | 512 x 512 | black mark on a white square. The Linux desktop icon (and the favicon of the 0.6 launcher, retired) |
| `eem-mark-halftone-white-on-black.svg` `.png` | 1000 x 1000 | white mark with a halftone edge on black. Source of `icon/eem.ico` |
| `eem-mark-halftone-black.svg` `.png` | 1000 x 1000 | black mark with a halftone edge, transparent background |

### `wordmark/`: the mark and "EEM"

| File | Size | What |
|---|---|---|
| `eem-wordmark-black.png` | 1024 x 512 | the mark and "EEM" (Saira Stencil One), colour `text.fg1`, on black |
| `eem-wordmark-topo.png` | 1024 x 512 | the same on faint contour lines. It is the mod picture (`arma/picture.paa`) |

### `banner/`: posters

| File | Size | What |
|---|---|---|
| `eem-poster-square.png` | 1024 x 1024 | Workshop poster |
| `eem-poster-steam.png` | 1024 x 1024 | Steam thumbnail: big mark and name, readable very small |
| `eem-poster-wide.png` | 1280 x 720 | wide poster |
| `eem-poster-og.png` | 1200 x 630 | link preview of the website and of the README |
| `poster.html` | | the source of the four posters (fonts from `../font`, contour lines from `../texture`) |
| `eem-0.7-square.png` | 1024 x 1024 | 0.7 release, Workshop poster: the poster with an amber outlined "0.7", no text under it |
| `eem-0.7-steam.png` | 1024 x 1024 | 0.7 release, Steam thumbnail: big mark and name, then "0.7" |
| `eem-0.7-wide.png` | 1280 x 720 | 0.7 release, wide |
| `eem-0.7-og.png` | 1200 x 630 | 0.7 release, link preview size |
| `release.html` | | the source of the release banner for any version: the number comes from the address (`release.html?v=0.8#wide`), so the four `eem-0.7-*.png` and those of the next release come from the same page. A number longer than three characters is drawn smaller to fit. Its `eem-layers` meta line names the PSD layers |
| `eem-0.7-xmas-square.png` | 1024 x 1024 | 0.7 release, winter version: same layout, a cooler ground, snowflakes, falling snow, an ice-blue "0.7" and "Happy holidays from EEM" |
| `eem-0.7-xmas-steam.png` | 1024 x 1024 | 0.7 winter version, Steam thumbnail |
| `eem-0.7-xmas-wide.png` | 1280 x 720 | 0.7 winter version, wide |
| `eem-0.7-xmas-og.png` | 1200 x 630 | 0.7 winter version, link preview size |
| `release-xmas.html` | | the winter version of `release.html`, same address rule: the source of the four `eem-0.7-xmas-*.png`. Every seasonal shape is drawn on the page in CSS and SVG, and the snow has a fixed seed: a new render gives the same picture. Its `eem-layers` meta line names the PSD layers |

The layered `.psd` files next to the posters are not in git (`*.psd` is ignored). Each 0.7 image has one too
(`eem-0.7-<size>.psd`, `eem-0.7-xmas-<size>.psd`), with one layer per element, bottom to top: Background, Contour
lines, Glow (Winter glow), Snowflakes and Falling snow (winter only), Logo mark, Wordmark EEM, Version outline, Caption
Happy holidays (winter only, not on the steam size), Chip Early Access, Chip Version 0.7, Title Eden Editor, Title
Multiplayer, Tagline. The layers are pixels, not live text: to change a word, edit the HTML and render again.

The 0.7 images are extra: nothing reads them. The Workshop preview stays `eem-poster-steam.png` (`tools/workshop.cjs`) and
the site's link preview stays `eem-poster-og.png` (`tools/sync_assets.cjs`) until someone points them elsewhere.

### `font/`: fonts

Self-hosted WOFF2, Latin and Latin Extended subsets of the upstream releases (Google Fonts distribution).
All three families are under the SIL Open Font License 1.1; the full licence text sits next to the files.

| Family | Files | Role | Licence |
|---|---|---|---|
| Saira Stencil One 400 | `saira-stencil-400-latin.woff2`, `-latin-ext.woff2` | display: the name, titles, stamps | `OFL-sairastencilone.txt`, The Saira Stencil Project Authors |
| IBM Plex Sans Condensed 400, 500, 700 | `plex-cond-*.woff2` | text | `OFL-ibmplexsanscondensed.txt`, IBM Corp. |
| IBM Plex Mono 400, 500 | `plex-mono-*.woff2` | codes, revisions, command lines | `OFL-ibmplexmono.txt`, IBM Corp. |

`theme/tokens.json` (`acetateFonts`) lists every face with its Unicode range.

### `texture/`: backgrounds

| File | Size | What |
|---|---|---|
| `contours-table.svg` | 576 px tile, seamless | dark contour lines (`#12140f` ground). The Eden panel and the app |
| `contours-paper.svg` | 576 px tile, seamless | light contour lines (`#ece5d2` ground), printed sheets |
| `topo-neutral.svg` | tile | neutral contour lines of the posters and of the website |

### `icon/`: icons

| File | Size | What |
|---|---|---|
| `eem.ico` | 16, 24, 32, 48, 64, 128, 256 | the EEM icon: native app exe, installers |
| `eem-32.png` `eem-128.png` `eem-256.png` | 32, 128, 256 | the same icon as PNG. The native app embeds `eem-128.png` |
| `eem-tile.svg` | vector, 512 | amber mark on a dark rounded tile: the tab icon of the 0.6 launcher (retired) |
| `tb_eem.png` `tb_copy.png` `tb_merge.png` `tb_app.png` | 64 x 64 | Eden toolbar buttons (white on transparent) |

### `arma/`: images of the mod

| File | Size | What |
|---|---|---|
| `logo.paa` `.png` | 256 | main-menu mod strip (`text.fg1`) |
| `logo_over.paa` `.png` | 256 | the same under the mouse (`accent.strong`) |
| `logo_small.paa` `.png` | 64 | small logo in lists (`text.fg0`) |
| `picture.paa` | 1024 x 512 | Expansions window picture. Its PNG is `wordmark/eem-wordmark-topo.png` |

Every PAA is DXT5 with power-of-two sides. `tools/pack_pbo.py` copies them next to `mod.cpp`.

## Colours

From `theme/tokens.json`:

| Token | Value | Where |
|---|---|---|
| `accent.base` | `#a3bf35` | Arma accent (olive), the website mark |
| `accent.strong` | `#c3e04a` | mod strip logo under the mouse |
| `text.fg0` / `text.fg1` | `#f2f4f5` / `#c2c9cd` | in-game logos, wordmark |
| `app.dark.accent` | `#ffb000` | amber: posters, app and console in dark mode |
| `app.dark.bg` | `#171717` | poster ground, dark app background |
| `app.light.accent` | `#bf4f00` | app in light mode |
| `texture.contours.table.bg` | `#12140f` | dark contour tile, dark tile icon |

## Copies and generated files

| Copy or output | From | Command |
|---|---|---|
| `site/img/eem-mark.svg`, `site/img/og-eem.png` | `logo/eem-mark-site.svg`, `banner/eem-poster-og.png` | `node tools/sync_assets.cjs` |
| `arma/*.paa`, `arma/*.png`, `wordmark/*.png`, `addon/data/logo_ca.paa`, `addon/data/mod_*.paa` | `logo/eem-mark-white.png`, `font/saira-stencil-400-latin.woff2`, colours of `theme/tokens.json` | `python tools/gen_logo.py` |
| `icon/tb_*.png`, `addon/data/tb_*_ca.paa` | drawn by the script, `tb_eem` from the mark | `python tools/gen_icons.py` |
| `icon/eem.ico` | `logo/eem-mark-halftone-white-on-black.svg` | `python tools/gen_ico.py` (needs Edge) |
| `icon/eem-32.png`, `eem-128.png`, `eem-256.png` | `icon/eem.ico` | `python tools/gen_app_icons.py` |
| `installer/art/*` | `icon/eem.ico` | `python tools/gen_installer_art.py` |
| `texture/contours-*.svg` | seed and colours of `theme/tokens.json` | `node tools/gen_texture.cjs` |
| `banner/eem-poster-*.png` | `banner/poster.html` | `python tools/gen_poster.py` (needs Edge), writes to `build/poster/`; copy what you keep here |
| `banner/eem-<X.Y>-*.png`, `banner/eem-<X.Y>-xmas-*.png` | `banner/release.html`, `banner/release-xmas.html` | `python tools/gen_poster.py release X.Y` and the same with `--xmas` (need Edge), write the PNG and the PSD to `build/poster/`; copy what you keep here. `node tools/release_images.cjs` runs both and gathers every picture of a release, PSD included, in `dist/images-<version>/` |
| `site/img/og-image.png`, `favicon-32.png`, `apple-touch-icon.png`, `site/favicon.ico` | `logo/eem-mark-site.svg` | `node tools/gen_site_assets.mjs` (needs Edge or Chrome) |
| `site/css/saira-stencil.<hash>.woff2`, `site/css/OFL-saira-stencil.txt`, `site/img/topo.<hash>.svg` | `font/`, `texture/topo-neutral.svg` | `node tools/build_site_docs.cjs` |

After changing the icon: `python tools/gen_ico.py`, `python tools/gen_app_icons.py`,
`python tools/gen_installer_art.py`, `node tools/sync_assets.cjs`. After changing the mark:
`python tools/gen_logo.py`, `python tools/gen_icons.py`, `node tools/sync_assets.cjs`.

`node tools/sync_assets.cjs --check` fails when a copy differs from its source.

To render the banners of a release: `python tools/gen_poster.py release 0.8`, and the same with `--xmas` for the winter
version. Without a number the script takes the addon version of `version.json`; `--no-early-access` leaves that chip
out. For each
size the script takes one headless Edge screenshot per layer on a transparent ground (the URL fragment `#wide,ver`
shows the version outline of the wide size alone), stacks them into the PNG and writes the same layers into the PSD. Copy
`build/poster/eem-<X.Y>*-<size>.png` and `.psd` here. Look at every image before you keep it: a missing font falls back
to a system face without a word.

The background photos of the website (`site/img/bg/`) and the screenshots (`site/img/shots/`, `docs/img/`)
are content, not brand files: they stay where the site and the docs use them.
