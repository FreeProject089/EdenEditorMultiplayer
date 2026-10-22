'use strict';
// Adds an image to the site's "See it" gallery.
//   node tools/add_gallery_image.cjs <file> "caption en" "caption fr" [credit]
// Converts to WebP (max 1920 px wide) with python PIL into site/img/gallery/, or copies the original if
// python or PIL is missing, then appends {src, caption_en, caption_fr, credit?} to site/data/gallery.json.
// Then run: node tools/build_site_docs.cjs (the Pages workflow does it too). Nothing is committed.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const [file, en, fr, credit] = process.argv.slice(2);
if (!file || !en || !fr) { console.error('usage: node tools/add_gallery_image.cjs <file> "caption en" "caption fr" [credit]'); process.exit(2); }
if (!fs.existsSync(file)) { console.error('no such file: ' + file); process.exit(1); }
const dir = path.join(root, 'site', 'img', 'gallery');
const jsonFile = path.join(root, 'site', 'data', 'gallery.json');
fs.mkdirSync(dir, { recursive: true });
const base = path.basename(file, path.extname(file)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'image';
let name = base + '.webp', n = 1;
while (fs.existsSync(path.join(dir, name))) name = base + '-' + (++n) + '.webp';
let out = path.join(dir, name);

const py = 'import sys\nfrom PIL import Image\nim=Image.open(sys.argv[1])\nim=im.convert("RGBA" if im.mode in ("RGBA","LA","P") else "RGB")\nif im.width>1920: im=im.resize((1920,round(im.height*1920/im.width)),Image.LANCZOS)\nim.save(sys.argv[2],"WEBP",quality=82,method=6)\n';
let done = false;
for (const cmd of ['python', 'python3', 'py']) {
  const r = spawnSync(cmd, ['-I', '-c', py, path.resolve(file), out], { encoding: 'utf8' });
  if (r.status === 0 && fs.existsSync(out)) { done = true; break; }
}
if (!done) {
  name = base + path.extname(file).toLowerCase(); out = path.join(dir, name);
  fs.copyFileSync(file, out);
  console.warn('python/PIL not available: kept the original file (not resized or converted).');
}
const doc = fs.existsSync(jsonFile) ? JSON.parse(fs.readFileSync(jsonFile, 'utf8').replace(/^﻿/, '')) : { images: [] };
const entry = { src: 'img/gallery/' + name, caption_en: en, caption_fr: fr };
if (credit) entry.credit = credit;
doc.images.push(entry);
fs.writeFileSync(jsonFile, JSON.stringify(doc, null, 2) + '\n');
console.log('added ' + entry.src + ' (' + (fs.statSync(out).size / 1024).toFixed(0) + ' KB) to site/data/gallery.json. Now: node tools/build_site_docs.cjs');
