# Site data

- `gallery.json` is the manifest of the home page "See it" rows (and of the picture next to the title). Each entry names a slot:
  `{ "file": "panel-versions", "hero": false, "frame": "window", "title": {en, fr}, "text": {en, fr}, "points": { "en": [...], "fr": [...] }, "alt": {en, fr}, "caption": {en, fr}, "credit": "Name" }`.
  The image is `site/img/shots/<file>.webp` (or `.png`, `.jpg`). **To replace a screenshot, drop the new file under the same name and run
  `node tools/build_site_docs.cjs`**: it is published as `<file>.<hash>.webp` (the `/img` cache is immutable) with its real width and
  height, and the older copy is removed. A slot without a file is left out. `hero: true` puts that image next to the title instead of in
  a row; `frame: "window"` draws a window bar around a full app screenshot. `lead` is the line under the section title.
- `eden.json` gives captions to the "In Eden" pictures: `[{ "file": "panel-session", "alt": {en, fr}, "caption": {en, fr} }]`. Every
  image dropped in `site/img/eden/` is shown, named or not (a file without an entry gets a caption from its file name). No image in that
  folder: no section, no link.
- `credits.json` drives `site/credits.html`.
- `downloads.json` is written by `node tools/build_site_docs.cjs` from the files in `dist/` for the newest published version
  (names, sizes, dates). The home page download cards show only the files it (or `dist/`) knows for that version, so commit it
  after a build that had the release's `dist/`: the published site has no `dist/`.
- The `app` slot is the desktop app's only picture on the site: replace `site/img/shots/app.webp` and build.
- Any slot may have variants beside it: `<file>-fr`, `<file>-dark`, `<file>-fr-dark` (French pages, dark theme). A missing one
  falls back to the English or light picture.
- Mod compatibility comes from `addons.json` (written by `tools/gen_compat.cjs` from `addons/`; name, version, Workshop link, source
  link, status, notes). Mods marked untested, or that need a newer
  EEM than the published one (`minEem` above `site/version.json`), are left out; nothing left means no section and no page.

## Add someone to the credits

Edit `credits.json`, then run `node tools/build_site_docs.cjs` (the Pages workflow does it on every push).

- Developer or contributor: add to `developers`:
  `{ "name": "Name", "role": { "en": "Tester", "fr": "Testeur" }, "link": "https://github.com/name", "avatar": "img/credits/name.webp" }`
  (`link` and `avatar` optional; `role` may also be a plain string). Anyone in `git shortlog` appears automatically as "Contributor"
  with a commit count: list them here only to give a role, a link or an avatar. Names only, never e-mail addresses.
- Images or media: add to `images`: `{ "name": "Name", "images": ["img/bg/photo.webp"], "link": "https://..." }`.
  A `credit` field on a `gallery.json` entry is merged in by name automatically.

## Public server address (optional)

`server.json` is `{ "publicServerUrl": "" }`. While the value is empty the home page shows nothing. Set it to a `ws://` or `wss://`
address and rebuild: a "shared server" note appears in the hosting section with the address. The page never contacts that server and
never claims it is online; it only shows the text. The address is not added to the CSP (nothing on the page connects to it).
