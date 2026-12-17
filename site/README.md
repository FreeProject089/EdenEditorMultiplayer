# EEM website

Static site (no framework, no runtime dependency). Every page exists in English (`X.html`) and French (`X.fr.html`):
`index`, `releases`, `tech`, `credits`, `compat` (only when there is a mod list). The docs under `docs/` are a separate MkDocs site (see Docs below).
`404.html` is one bilingual page. Everything except `data/`, `img/` sources and `site.config.json` is generated: do not edit `index.html`
here, edit `tools/site_pages/`.

## Build

```bash
pip install -r requirements-docs.txt   # once: MkDocs and its theme, pinned (build-time only)
python -m mkdocs build --strict        # the docs, both languages, into site/docs/
node tools/build_site_docs.cjs         # every other page, both languages, old docs redirects, SEO, sitemap, robots
node tools/gen_site_assets.mjs   # og-image.png, favicons from assets/logo/eem-mark-site.svg (needs Edge or Chrome); output is committed
node tools/sync_assets.cjs       # img/eem-mark.svg and img/og-eem.png are copies of assets/ (see assets/README.md)
```

Sources of the main pages, in `tools/site_pages/`:

- `index.html`: the home page in both languages, written `{{English || Français}}`. Links between pages are `@/page.html#id` and
  `@doc/<name>` (the docs page whose file name ends with that name, `@doc/hosting`); the build resolves them to the MkDocs page,
  `docs/fr/...` on French pages. Build the docs first, or these links cannot resolve.
- `site.css`, `site.js`, `boot.js`: published as `css/site.<hash>.css`, `js/site.<hash>.js`, `js/boot.<hash>.js`. The colours come from
  `theme/tokens.json` (`app.light`, `app.dark`). The stencil font (`css/saira-stencil.<hash>.woff2`) is used for the product name only.
- `build.cjs`: staging, "See it" (`data/gallery.json`), "In Eden" (`img/eden/`), mod compatibility, and the EN / FR split.

## Deploy on Netlify

`netlify.toml` at the repository root: base `/`, publish `site`, Node 22 and Python 3.12, command
`pip install -r requirements-docs.txt && python -m mkdocs build --strict && node tools/build_site_docs.cjs`, cache and security
headers (CSP is same-origin only). Redirects live in `site/_redirects`, written by the build. Netlify serves `site/404.html` for
unknown paths. The GitHub Pages workflow (`.github/workflows/pages.yml`) runs the same three steps.

The build needs nothing outside the repository:

- `dist/` is absent on Netlify: file sizes on the download cards come from `site/data/downloads.json`, written by the generator
  whenever `dist/` exists (only reused when the version matches).
- The credits page uses `git shortlog`. On a shallow clone it simply lists fewer authors; `site/data/credits.json` always applies.

## SITE_URL (canonical, og:url, og:image, sitemap, robots)

One value, resolved in this order:

1. the `SITE_URL` environment variable
2. Netlify: `DEPLOY_PRIME_URL` on previews and branch deploys (`CONTEXT` other than `production`), `URL` in production
3. `siteUrl` in `site/site.config.json` (`https://edeneditor-multiplayer.netlify.app`; edit it for a custom domain)

For a custom domain, set `SITE_URL=https://your.domain` in the Netlify site settings (or edit `site.config.json`).

## Checks (local)

```bash
node tools/site_check.mjs          # all pages at 1440 and 390, headless Edge/Chrome
node tools/site_check.mjs --quick  # main pages and two docs
```

It builds into a temp copy (MkDocs, then `build_site_docs`), serves `site/` with the CSP from `netlify.toml` and fails (exit 1) on: console error or warning, uncaught exception,
failed or 4xx/5xx request, broken internal link or anchor, horizontal overflow at 390 and 1440, an `<img>` without `alt`, a duplicate id,
a page without exactly one `h1` or without a meta description, and hero content that is clipped or covered at several viewport sizes.
It also checks that every main page has its French twin (paired, hreflang, one language per page), the home page JSON-LD, "In Eden"
with no image and with one, the mod compatibility page absent and present (a fixture in a temp folder), and that no file under
`/css`, `/js` or `/img` changed content under a name git already shipped. On the docs: every page has its hreflang pair, every
address the old docs site published still lands on a page, both search indexes point at real sections, and the phone drawer,
search and EN / FR switch work.
Set `EEM_E2E_BROWSER` to a browser executable if none is found.

## Look, language and cache

- Styles: `css/site.<hash>.css` (every main page; the docs have their own, below). Look = the sobre-ui skill: neutral palette, one amber
  accent for the main action, system font, mono for addresses and commands, the topographic texture once, behind the title. Scripts:
  `js/boot.<hash>.js` (theme and stored language, before the first render, external because the CSP forbids inline scripts) and
  `js/site.<hash>.js` (theme and language switches, phone menu, screenshot viewer).
- `/css/*`, `/js/*` and `/img/*` are cached for a year: a changed file needs a new name. The build names every generated asset after its
  content hash and removes the older copies; edit the sources in `tools/site_pages/`, never the hashed files.
  Screenshots: drop `img/shots/<slot>.webp` or any file in `img/eden/`, then build (see `data/README.md`).
- The desktop app has one picture, the `app` slot: `img/shots/app.webp` (or `.png` / `.jpg`), the only place the app is shown.
  Optional variants next to it, `app-fr`, `app-dark` and `app-fr-dark`, are shown on French pages and in the dark theme; any slot can
  have them. Replacing a slot's file and running `node tools/build_site_docs.cjs` publishes it under a new hashed name.
- Every picture of the product, on the site and in the docs, is made again from the current product with one command:

  ```bash
  node tools/shots.cjs
  ```

  It draws the Eden panel and its dialogs alone on plain black (`tools/dock_preview.cjs --shots`), renders the app from its fixture
  model (the ignored `screenshots` test of `app-native/tests/shots.rs`, 1680x850 for the site, 1280x720 for the docs), writes
  `site/img/shots/*.webp` and `docs/images/*.png` (EN and FR), then builds the docs and the site so the pages link the new hashed copies.
  The app shows its version: run it again after the version bump. `--panel` or `--app` does one half, `--no-site` skips the build.
  Needs Microsoft Edge, Rust, Python 3 with MkDocs, and Pillow or ffmpeg for the WebP files. Pictures from Arma show the EEM element
  alone, never a drawing of the game's menus or of Eden around it.
- Mod compatibility comes from `data/addons.json` (tracked, written by `tools/gen_compat.cjs` from `addons/`), not from `build/`.
- Ko-fi: one block (`support()` in `tools/site_pages/build.cjs`) on the home page and the credits page, plus the footer and the docs.
- Docs: MkDocs with the Material theme (`mkdocs.yml`, hooks and overrides in `tools/mkdocs/`, colours and fonts from
  `theme/tokens.json` and `assets/`). English at `docs/<section>/<page>/`, French at `docs/fr/<section>/<page>/`, from the `.fr.md`
  twin. The old addresses (`docs/user-install.html`, `docs/GUIDE.html` and the others in `MOVED`) get a stub page and a 301 in
  `_redirects`, from `tools/site_docs/nav.cjs`. That file also keeps the page list the EEM app embeds; `tools/docs_check.cjs` fails
  when it and the `mkdocs.yml` nav disagree. `site/docs/` is build output, never committed.
- Language: English is the default. The EN / FR switch links to the other page and stores the choice under `eem-site-lang2`; a page
  opened later in the other language goes to its twin before the first render. `navigator.language` is never read. Each pair carries
  `hreflang` en / fr / x-default.
- `data/server.json` (`{ "publicServerUrl": "" }`) feeds the optional "shared server" note of the hosting section; empty = hidden.
