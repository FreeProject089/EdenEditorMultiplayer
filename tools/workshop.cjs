// Assemble the Workshop-ready mod folders.
//
//   node tools/workshop.cjs [--full] [--lean] [--dist DIR]
//
//   build/@EEM-workshop/            LEAN (default, the one to upload publicly): ~2.5 MB
//     mod.cpp  logo*.paa  addons/eem.pbo  EEM_x64.dll
//     Joining a session needs nothing else. "Host on this PC" / "Open the EEM app" find no exe in
//     bin\ and fall back to an installed EEM.exe, else the download page.
//   build/@EEM-workshop-full/       FULL: lean + bin/eem-server.exe (~92 MB, the session server; it is
//     server too: EEM_x64.dll starts it with --eem-server). For private/friends distribution or a
//     Workshop item whose owner accepts an unsigned exe (see docs/WORKSHOP.md, caveats).
//
// With no flag both are built. Nothing is signed, no key is created, nothing is uploaded.
// Exports assemble() so tools/release_all.cjs can call it.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
const FORBIDDEN = /\.(log|pem|bikey|bisign|biprivatekey|tmp|pfx|p12)$|^admin\.token$|^\.env$|^eem-server\.json$/i;

function copyTree(src, dst, onFile) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (FORBIDDEN.test(e.name)) continue;
    if (e.isDirectory()) copyTree(s, d, onFile); else { fs.copyFileSync(s, d); if (onFile) onFile(d); }
  }
}

function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((e) => (e.isDirectory() ? listFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

/** @returns {{ out: string, files: {rel:string,size:number,sha:string}[], bytes: number, warnings: string[] }} */
function assemble(opts) {
  const o = opts || {};
  const dist = path.resolve(o.dist || path.join(root, 'dist'));
  const out = path.resolve(o.out || path.join(root, 'build', o.full ? '@EEM-workshop-full' : '@EEM-workshop'));
  const src = path.join(root, 'build', '@EEM');
  const warnings = [];
  for (const f of ['mod.cpp', 'addons/eem.pbo', 'EEM_x64.dll', 'logo.paa', 'logo_over.paa', 'logo_small.paa']) {
    if (!fs.existsSync(path.join(src, f))) throw new Error('build/@EEM/' + f + ' is missing: run python tools/pack_pbo.py first');
  }
  // The full folder carries the headless session server (a Node single executable, unchanged): the extension
  // starts bin/eem-server.exe as "Host on this PC". The desktop app is the Tauri installer, not part of the Workshop item.
  const app = path.join(dist, 'eem-server-win-x64.exe');
  if (o.full && !fs.existsSync(app)) throw new Error('dist/eem-server-win-x64.exe is missing: run node tools/build_all.cjs first (needed for the full Workshop folder)');
  fs.rmSync(out, { recursive: true, force: true });
  copyTree(src, out);
  if (o.full) {
    const bin = path.join(out, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.copyFileSync(app, path.join(bin, 'eem-server.exe'));
    fs.writeFileSync(path.join(bin, 'README.txt'), [
      'eem-server.exe: the EEM session server (one file, no Node.js needed).',
      'EEM_x64.dll starts it hidden as "Host on this PC" and stops it with the game.',
      'The desktop app (window, tray) is installed separately: EEM-<version>-installer.exe or EEM-<version>-app-setup.exe.',
      'Data and log: %LOCALAPPDATA%/EEM/local-server. Admin token (never share): %LOCALAPPDATA%/EEM/local-server.token',
      '',
      'It is a Node.js single executable and it is NOT code-signed: Windows SmartScreen may warn.',
      'Windows Firewall asks once to allow it on private networks. Arma 3 must run WITHOUT BattlEye (the DLL is unsigned).',
      ''].join(String.fromCharCode(10)));
  }
  // The one rule that matters for a public upload: nothing secret and no signing material.
  const files = listFiles(out).map((f) => {
    const rel = path.relative(out, f).split(path.sep).join('/');
    const buf = fs.readFileSync(f);
    return { rel, size: buf.length, sha: crypto.createHash('sha256').update(buf).digest('hex') };
  });
  const bad = files.filter((f) => FORBIDDEN.test(path.basename(f.rel)));
  if (bad.length) throw new Error('forbidden files in the Workshop folder: ' + bad.map((b) => b.rel).join(', '));
  const bytes = files.reduce((n, f) => n + f.size, 0);
  return { out, files, bytes, warnings };
}

module.exports = { assemble };

if (require.main === module) {
  const a = process.argv.slice(2);
  const argOf = (n) => (a.includes(n) ? a[a.indexOf(n) + 1] : undefined);
  const modes = a.includes('--full') && !a.includes('--lean') ? [true] : a.includes('--lean') && !a.includes('--full') ? [false] : [false, true];
  try {
    for (const full of modes) {
      const r = assemble({ full, dist: argOf('--dist') });
      for (const f of r.files) console.log('  ' + String(f.size).padStart(11) + '  ' + f.rel);
      console.log('[workshop] ' + r.out + '  ' + (r.bytes / 1048576).toFixed(1) + ' MB, ' + r.files.length + ' files (unsigned; upload with the Arma 3 Publisher)');
    }
  } catch (e) { console.error('[workshop] ' + e.message); process.exit(1); }
}
