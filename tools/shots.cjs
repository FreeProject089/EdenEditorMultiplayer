'use strict';
// Every picture of the product on the website and in the docs, made again from the current
// product by the existing generators, never drawn by hand:
//
//   node tools/shots.cjs              all of it, then the site pages that link the hashed copies
//   node tools/shots.cjs --panel      only the Eden panel pictures (no Rust build)
//   node tools/shots.cjs --app        only the EEM app pictures
//   node tools/shots.cjs --no-site    leave site/*.html alone (no MkDocs, no build_site_docs)
//
// The Eden panel and its dialogs: tools/dock_preview.cjs --shots draws them from the generated
// layout (tools/gen_dock.cjs) and the strings, alone on plain black (never Eden or the main menu
// around them), into build/dock-preview/shots/. The EEM app: the ignored `screenshots` test of
// app-native/tests/shots.rs renders every page from the fixture model (nothing read from this PC)
// at 1680x850 (the site's size) and 1280x720 (the docs'), into build/app-native-shots/pictures/.
// Then this script copies them under the names the pages use (docs/images/*.png) and converts the
// site's to WebP with Pillow (site/img/shots/*.webp, quality 90), and the site build publishes them
// under content-hashed names (site/README.md, "Screenshots").
//
// The app shows its version (the sidebar's footer): run this again after the version bump.
// Needs Microsoft Edge (headless), Rust, Python 3 (MkDocs), and Pillow (pip install pillow) or ffmpeg for the WebP files.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const only = args.includes('--panel') ? 'panel' : args.includes('--app') ? 'app' : '';
const PANEL_OUT = path.join(ROOT, 'build', 'dock-preview', 'shots');
const APP_OUT = path.join(ROOT, 'build', 'app-native-shots', 'pictures');
const DOCS = path.join(ROOT, 'docs', 'images');
const SHOTS = path.join(ROOT, 'site', 'img', 'shots');

function run(cmd, a, opts) {
  console.log('> ' + [cmd].concat(a).join(' '));
  const r = spawnSync(cmd, a, Object.assign({ cwd: ROOT, stdio: 'inherit', shell: false }, opts || {}));
  if (r.status !== 0) { console.error(`shots: ${cmd} failed (${r.status === null ? r.error : 'exit ' + r.status})`); process.exit(1); }
}
const python = process.platform === 'win32' ? 'python' : 'python3';

// [source picture, destination]; a .webp destination is converted, a .png one copied.
const jobs = [];
const both = (fn) => ['en', 'fr'].forEach(fn);
if (only !== 'app') {
  run(process.execPath, ['tools/dock_preview.cjs', '--shots']);
  // Only the pictures the docs already carry: a new state drawn by dock_preview does not land in docs/images unused.
  for (const f of fs.readdirSync(PANEL_OUT).filter((x) => /^(dock-|eden-setup-).*\.png$/.test(x) && fs.existsSync(path.join(DOCS, x)))) jobs.push([path.join(PANEL_OUT, f), path.join(DOCS, f)]);
  // The site's "See it" slots: <slot>.webp in English, <slot>-fr.webp on French pages.
  for (const [slot, stem] of [['panel-invite', 'dock-invite'], ['panel-versions', 'dock-work'], ['panel-merge', 'dock-merge'], ['panel-people', 'dock-people'], ['main-menu-screen', 'main-menu-screen']]) {
    both((l) => jobs.push([path.join(PANEL_OUT, `${stem}-${l}.png`), path.join(SHOTS, `${slot}${l === 'fr' ? '-fr' : ''}.webp`)]));
  }
}
if (only !== 'panel') {
  // The fixture renders read nothing from this PC; the env still points every EEM folder away from it.
  const env = Object.assign({}, process.env);
  const scratch = path.join(ROOT, 'build', 'shots-env');
  for (const k of ['EEM_HOME', 'EEM_DATA']) { env[k] = path.join(scratch, k.toLowerCase()); fs.mkdirSync(env[k], { recursive: true }); }
  env.EEM_SHOTS_OUT = APP_OUT;
  env.EEM_SHOTS_SIZES = '1680x850,1280x720';
  fs.rmSync(APP_OUT, { recursive: true, force: true });
  run('cargo', ['test', '--manifest-path', 'app-native/Cargo.toml', '--test', 'shots', 'screenshots', '--', '--ignored', '--exact'], { env });
  both((l) => {
    // The site's one picture of the app (the `app` slot and its -fr / -dark variants).
    for (const th of ['light', 'dark']) jobs.push([path.join(APP_OUT, `play_${l}_${th}_1680x850.png`), path.join(SHOTS, `app${l === 'fr' ? '-fr' : ''}${th === 'dark' ? '-dark' : ''}.webp`)]);
    // The docs: dark, 1280x720.
    for (const [page, src] of [['play', 'play'], ['sessions', 'sessions'], ['new-session', 'sessions-new'], ['mods', 'mods-addons'], ['server', 'server']]) {
      jobs.push([path.join(APP_OUT, `${src}_${l}_dark_1280x720.png`), path.join(DOCS, `app-${page}-${l}.png`)]);
    }
  });
}
for (const [src] of jobs) if (!fs.existsSync(src)) { console.error('shots: missing ' + path.relative(ROOT, src)); process.exit(1); }
// WebP with Pillow when it is there, else with ffmpeg (libwebp, the same quality); PNGs are copied as they are.
const pillow = spawnSync(python, ['-I', '-c', 'import PIL'], { stdio: 'ignore' }).status === 0;
if (pillow) {
  const list = path.join(os.tmpdir(), `eem-shots-${process.pid}.json`);
  fs.writeFileSync(list, JSON.stringify(jobs));
  run(python, ['-I', '-c', [
    'import json, shutil, sys',
    'from PIL import Image',
    'for src, dst in json.load(open(sys.argv[1], encoding="utf-8")):',
    '    if dst.endswith(".webp"):',
    '        Image.open(src).convert("RGB").save(dst, "WEBP", quality=90, method=6)',
    '    else:',
    '        shutil.copyfile(src, dst)',
    '    print("  " + dst)'
  ].join('\n'), list]);
  fs.unlinkSync(list);
} else {
  console.log('shots: Pillow not found, WebP through ffmpeg');
  for (const [src, dst] of jobs) {
    if (dst.endsWith('.webp')) {
      const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-c:v', 'libwebp', '-quality', '90', '-compression_level', '6', '-pix_fmt', 'yuv420p', dst], { stdio: 'inherit' });
      if (r.status !== 0) { console.error('shots: neither Pillow (pip install pillow) nor ffmpeg with libwebp could write ' + path.relative(ROOT, dst)); process.exit(1); }
    } else {
      fs.copyFileSync(src, dst);
    }
    console.log('  ' + path.relative(ROOT, dst));
  }
}
console.log(`shots: ${jobs.length} pictures written`);
if (!args.includes('--no-site')) {
  run(python, ['-m', 'mkdocs', 'build', '--strict']);
  run(process.execPath, ['tools/build_site_docs.cjs']);
}
