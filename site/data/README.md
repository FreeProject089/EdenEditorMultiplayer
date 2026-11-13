# Site data

- `gallery.json` drives the home page "See it" product tour (a viewer with one tab per image) and the lightbox that every screenshot on the page opens. Add images with `node tools/add_gallery_image.cjs` (see `site/img/gallery/README.md`), then fill the optional tour fields by hand:
  - `tab_en` / `tab_fr`: the short tab name (defaults to the caption's text before the first colon).
  - `points_en` / `points_fr`: 2 to 4 short lines saying what the screen shows; they are numbered 1..n under the image.
  - `spots`: `[{ "x": 16.7, "y": 19.2 }, ...]`, one per point in the same order, as a percentage of the image width and height
    (pixel position at the image's native size divided by its width and height). The markers sit inside a 16:10 box, so they stay on
    the same element at every page width. Measure on the shipped image; on a phone narrower than 560 px the markers are hidden and
    the numbered list remains. Without `points_*` or `spots` the screen still shows, with its caption only.
  Then run `node tools/build_site_docs.cjs`. The images are the real launcher at 1440x900 (`node tools/launcher_shots.mjs --gallery <dir>`).
- `credits.json` drives `site/credits.html`.

## Add someone to the credits

Edit `credits.json`, then run `node tools/build_site_docs.cjs` (the Pages workflow does it on every push).

- Developer or contributor: add to `developers`:
  `{ "name": "Name", "role": { "en": "Tester", "fr": "Testeur" }, "link": "https://github.com/name", "avatar": "img/credits/name.webp" }`
  (`link` and `avatar` optional; `role` may also be a plain string). Anyone in `git shortlog` appears automatically as "Contributor"
  with a commit count: list them here only to give a role, a link or an avatar. Names only, never e-mail addresses.
- Images or media: add to `images`: `{ "name": "Name", "images": ["img/bg/photo.webp"], "link": "https://..." }`.
  A `credit` field on a `gallery.json` entry is merged in by name automatically.

## Public server address (optional)

`server.json` is `{ "publicServerUrl": "" }`. While the value is empty the home page shows nothing. Set it to a `wss://` address
and the "Join without a tunnel" block appears under Download, with the address and a Copy button. The page never contacts that
server and never claims it is online; it only shows the text. The address is not added to the CSP (nothing on the page connects to it).
