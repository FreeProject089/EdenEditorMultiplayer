'use strict';
// Every picture a release needs, in one folder, for any version.
//
//   node tools/release_images.cjs [--version X.Y.Z] [--out DIR] [--no-render] [--no-early-access]
//
// Writes dist/images-<version>/ (or DIR):
//   1-release/          the banner with the version number, four sizes, PNG and layered PSD
//   2-release-winter/   the same, winter version
//   3-poster/           the usual poster, no version number
//   4-app/              the app's screenshots (docs/images/app-*.png), English and French
//   5-eden-panel/       the Eden panel's screenshots (docs/images/dock-*.png, eden-setup-*.png)
//   README.md           which size goes where, in English and French
//
// The banners are drawn by tools/gen_poster.py (needs Edge and Pillow) from assets/banner/release.html,
// release-xmas.html and poster.html. The version on them is major.minor of --version, which defaults to the
// addon version of version.json: nothing is edited by hand for a new release.
// --no-render keeps what build/poster already holds (a second run, or a machine without Edge).
// The screenshots are copied as they are: redraw them first with `node tools/shots.cjs` after a version bump.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const argOf = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);

const V = argOf('--version') || JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8')).addon;
if (!/^\d+\.\d+(\.\d+)?$/.test(V)) { console.error('release_images: not a version: ' + V); process.exit(1); }
const short = V.split('.').slice(0, 2).join('.');
const out = path.resolve(argOf('--out') || path.join(root, 'dist', 'images-' + V));
const poster = path.join(root, 'build', 'poster');
const SIZES = ['square', 'steam', 'wide', 'og'];

function render(extra) {
  const r = spawnSync('python', [path.join(root, 'tools', 'gen_poster.py'), ...extra], { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) {
    console.error('release_images: gen_poster.py ' + extra.join(' ') + ' failed\n' + (r.stderr || r.stdout || r.error || ''));
    process.exit(1);
  }
}
if (!has('--no-render')) {
  const ea = has('--no-early-access') ? ['--no-early-access'] : [];
  render(['release', short, ...ea]);
  render(['release', short, '--xmas', ...ea]);
  render(['poster']);
}

// One banner set: four sizes, each a PNG and its PSD. A missing file is an error, not a quiet gap: a folder
// handed to someone with three sizes out of four is worse than no folder.
const missing = [];
function set(prefix, dir) {
  fs.mkdirSync(path.join(out, dir), { recursive: true });
  for (const s of SIZES) for (const ext of ['png', 'psd']) {
    const name = prefix + '-' + s + '.' + ext;
    const from = path.join(poster, name);
    if (!fs.existsSync(from)) { missing.push('build/poster/' + name); continue; }
    fs.copyFileSync(from, path.join(out, dir, name));
  }
}
function shots(re, dir) {
  const src = path.join(root, 'docs', 'images');
  const names = fs.readdirSync(src).filter((n) => re.test(n)).sort();
  fs.mkdirSync(path.join(out, dir), { recursive: true });
  for (const n of names) fs.copyFileSync(path.join(src, n), path.join(out, dir, n));
  return names.length;
}

fs.rmSync(out, { recursive: true, force: true });
set('eem-' + short, '1-release');
set('eem-' + short + '-xmas', '2-release-winter');
set('eem-poster', '3-poster');
if (missing.length) {
  fs.rmSync(out, { recursive: true, force: true }); // no half-filled folder left behind
  console.error('release_images: missing ' + missing.join(', ') + '\n  run without --no-render (needs Edge and Pillow)');
  process.exit(1);
}
const nApp = shots(/^app-.*\.png$/, '4-app');
const nDock = shots(/^(dock-|eden-setup-).*\.png$/, '5-eden-panel');

const readme = `# EEM ${V}: pictures

Made by \`node tools/release_images.cjs\`. Each banner comes as a PNG and a layered PSD (one layer per element).

| Folder | What | Use |
|---|---|---|
| \`1-release\` | the poster with "${short}" | announcing the release |
| \`2-release-winter\` | the same, winter version | announcing it over the holidays |
| \`3-poster\` | the usual poster, no number | everyday use |
| \`4-app\` | the app, English and French | Steam page, Discord, GitHub |
| \`5-eden-panel\` | the Eden panel and its windows, English and French | Steam page, Discord |

| File | Size | Where |
|---|---|---|
| \`*-steam\` | 1024 x 1024 | the Workshop item's thumbnail (preview in the Publisher) |
| \`*-square\` | 1024 x 1024 | square picture: Workshop gallery, Discord |
| \`*-wide\` | 1280 x 720 | wide picture: Workshop gallery, Steam announcement, Discord |
| \`*-og\` | 1200 x 630 | link preview: GitHub, website, social networks |

# EEM ${V} : images

Fabriqué par \`node tools/release_images.cjs\`. Chaque bannière existe en PNG et en PSD à calques (un calque par élément).

| Dossier | Contenu | Pour |
|---|---|---|
| \`1-release\` | l'affiche avec « ${short} » | annoncer la version |
| \`2-release-winter\` | la même, version hiver | l'annoncer pendant les fêtes |
| \`3-poster\` | l'affiche habituelle, sans numéro | usage courant |
| \`4-app\` | l'appli, anglais et français | page Steam, Discord, GitHub |
| \`5-eden-panel\` | le panneau Eden et ses fenêtres, anglais et français | page Steam, Discord |

| Fichier | Taille | Où |
|---|---|---|
| \`*-steam\` | 1024 x 1024 | vignette de l'objet Workshop (aperçu dans le Publisher) |
| \`*-square\` | 1024 x 1024 | image carrée : galerie Workshop, Discord |
| \`*-wide\` | 1280 x 720 | image large : galerie Workshop, annonce Steam, Discord |
| \`*-og\` | 1200 x 630 | aperçu de lien : GitHub, site, réseaux |
`;
fs.writeFileSync(path.join(out, 'README.md'), readme);

const rel = path.relative(root, out).split(path.sep).join('/');
console.log('release_images: ' + (rel.startsWith('..') ? out : rel) + '  (' + (SIZES.length * 3) + ' banners as PNG + PSD, ' + nApp + ' app and ' + nDock + ' panel screenshots)');
