# Gallery images ("See it")

The home page gallery and the credits page are generated from `site/data/gallery.json`.

## Add an image (one command)

```
node tools/add_gallery_image.cjs path/to/shot.png "English caption" "Légende française" "Credit name"
node tools/build_site_docs.cjs
```

The tool converts to WebP (max 1920 px wide, needs python + Pillow; without them it keeps the original), puts the file
here, and appends an entry to `site/data/gallery.json`. The credit is optional; when given, it appears on the credits page
under "Images & media contributors" automatically.

## By hand

1. Copy the image here (WebP or JPG, 1920 px wide at most, under about 400 KB).
2. Add to `site/data/gallery.json`:
   `{ "src": "img/gallery/shot.webp", "caption_en": "...", "caption_fr": "...", "credit": "Name" }`
3. Run `node tools/build_site_docs.cjs` (the Pages workflow does it on every push).

Only use captures you made yourself, or that the author allowed you to use. No Bohemia Interactive marketing images.
Credits for the hero backgrounds (`site/img/bg/`) are listed in `site/data/credits.json`.
