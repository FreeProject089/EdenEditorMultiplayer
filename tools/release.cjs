'use strict';
// Build the portable tester release: dist/EEM-<version>/ and dist/EEM-<version>.zip. Nothing to install.
//
//   node tools/release.cjs [--no-pack] [--out DIR]
//
// Unsigned, not published, nothing committed. The folder holds:
//   @EEM/                 the built mod (PBO + EEM_x64.dll + mod.cpp + logos), copy it to the Arma folder
//   @EEM/bin/             the app folder of tools/build_rust.cjs: EEM.exe, eem-server.exe, cli/eem.exe,
//                         setup/cloudflared.json. Where the game's extension looks first, as in the Workshop copy.
//   docs/user/*.md        the guides
//   Start EEM.bat, Start EEM Server.bat, README_FIRST.txt, version.json, SHA256SUMS
// Needs dist/rust/windows (node tools/build_rust.cjs). Then verify it with: node tools/release_verify.cjs
// Called by tools/build_all.cjs with --no-pack --out dist, and by .github/workflows/release.yml.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const zip = require('./zip.cjs');
const rb = require('./lib/rust_bins.cjs');
const ship = require('./lib/ship_filter.cjs');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const outBase = args.includes('--out') ? path.resolve(args[args.indexOf('--out') + 1]) : path.join(root, 'dist');
const ver = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
const name = 'EEM-' + ver.addon;
const dir = path.join(outBase, name);

function die(m) { console.error('release: ' + m); process.exit(1); }
const CRLF = (s) => s.replace(/\r?\n/g, '\r\n');

// 1. the PBO. pack_pbo.py also copies the DLL and mod.cpp next to it.
if (!args.includes('--no-pack')) {
  let ok = false;
  for (const py of ['python', 'python3', 'py']) {
    const r = spawnSync(py, rb.packArgs(), { cwd: root, stdio: 'inherit' });
    if (!r.error && r.status === 0) { ok = true; break; }
  }
  if (!ok) die('tools/pack_pbo.py failed (is Python 3 installed?)');
}
const built = rb.modDir();
for (const f of ['addons/eem.pbo', 'EEM_x64.dll', 'mod.cpp']) {
  if (!fs.existsSync(path.join(built, f))) die('missing build/@EEM/' + f + ' (run tools/pack_pbo.py; the DLL comes from extension\\build.bat)');
}
const appSrc = path.join(rb.distDir(outBase), 'windows');
const gone = fs.existsSync(appSrc) ? rb.checkApp(appSrc) : rb.APP_FILES;
if (gone.length) die('the app folder ' + appSrc + ' is incomplete (' + gone.join(', ') + '): run node tools/build_rust.cjs' + (outBase !== path.join(root, 'dist') ? ' --out ' + outBase : '') + ' first');

// 2. assemble
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
function copyTree(src, dst, keep) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (keep && !keep(s, e)) continue;
    if (e.isDirectory()) copyTree(s, d, keep); else fs.copyFileSync(s, d);
  }
}
const junk = (s, e) => !/^(node_modules|data|\.git)$/.test(e.name) && !/\.(log|pem|bikey|bisign|tmp)$/i.test(e.name) && e.name !== 'admin.token' && (e.isDirectory() || ship.ok(e.name));
copyTree(built, path.join(dir, '@EEM'), junk);
copyTree(appSrc, path.join(dir, '@EEM', 'bin'), junk);
fs.copyFileSync(path.join(root, 'version.json'), path.join(dir, 'version.json'));
fs.mkdirSync(path.join(dir, 'docs', 'user'), { recursive: true });
for (const f of fs.readdirSync(path.join(root, 'docs', 'user'))) {
  if (f.endsWith('.md')) fs.copyFileSync(path.join(root, 'docs', 'user', f), path.join(dir, 'docs', 'user', f));
}

fs.writeFileSync(path.join(dir, 'Start EEM.bat'), CRLF(
  '@echo off\r\nrem The EEM app. It is also in @EEM\\bin, where the game looks for it.\n' +
  'start "" "%~dp0@EEM\\bin\\EEM.exe" %*\n'));
fs.writeFileSync(path.join(dir, 'Start EEM Server.bat'), CRLF(
  '@echo off\ncd /d "%~dp0"\ntitle EEM Server\n' +
  'rem Hosts a session on your network (TCP 8090). The admin token is made on first start in\n' +
  'rem %LOCALAPPDATA%\\EEM\\admin.token; only where it is gets printed. Never share it.\n' +
  '"%~dp0@EEM\\bin\\eem-server.exe" --host %*\npause\n'));

fs.writeFileSync(path.join(dir, 'README_FIRST.txt'), CRLF(`EEM ${ver.addon} - test build (unsigned)  |  addon ${ver.addon}, server ${ver.server}, app ${ver.launcher}, protocol ${ver.protocol}

FRANCAIS
1. Copiez le dossier "@EEM" dans le dossier d'Arma 3 (a cote de Arma3_x64.exe).
2. Double-cliquez "Start EEM.bat" (ou @EEM\\bin\\EEM.exe) : l'app EEM s'ouvre. Rien a installer.
3. Pour heberger vous-meme : "Start EEM Server.bat". Il cree admin.token au premier lancement
   (dans %LOCALAPPDATA%\\EEM). Ouvrez le port TCP 8090. Donnez a vos testeurs l'adresse et le mot
   de passe de la session, jamais le fichier admin.token.
4. Ligne de commande : @EEM\\bin\\cli\\eem.exe status
5. Guide pas a pas : docs\\user\\first-session.fr.md (EN : first-session.md). Cette version n'est pas signee :
   lancez Arma sans BattlEye. Une seule instance d'Arma par PC.
6. Verification : comparez SHA256SUMS avec le fichier recu.

ENGLISH
1. Copy the "@EEM" folder into your Arma 3 folder (next to Arma3_x64.exe).
2. Double-click "Start EEM.bat" (or @EEM\\bin\\EEM.exe): the EEM app opens. Nothing to install.
3. To host yourself: "Start EEM Server.bat". On first run it creates admin.token (in
   %LOCALAPPDATA%\\EEM). Open TCP port 8090. Give testers the address and the session password,
   never the admin.token file.
4. Command line: @EEM\\bin\\cli\\eem.exe status
5. Step-by-step: docs\\user\\first-session.md (FR : first-session.fr.md). This build is unsigned: start Arma without
   BattlEye. One Arma instance per PC.
6. Verify: compare SHA256SUMS with the files you received.
`));

// 3. refuse to ship anything that looks like a secret or a data dir
const all = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else all.push(f); } })(dir);
const bad = all.filter((f) => /(^|[\\/])(admin\.token|\.env|eem-server\.json|data|node_modules)([\\/]|$)|\.(pem|bikey|bisign|log)$/i.test(path.relative(dir, f)));
if (bad.length) die('forbidden files in the release: ' + bad.join(', '));

// 4. checksums
const sums = all.map((f) => ({ rel: path.relative(dir, f).split(path.sep).join('/'), h: crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') }))
  .sort((a, b) => (a.rel < b.rel ? -1 : 1));
fs.writeFileSync(path.join(dir, 'SHA256SUMS'), sums.map((s) => s.h + '  ' + s.rel).join('\n') + '\n');

// 5. zip
const entries = zip.collect(dir, name + '/');
const zbuf = zip.writeZip(entries);
const zpath = path.join(outBase, name + '.zip');
fs.writeFileSync(zpath, zbuf);
const zh = crypto.createHash('sha256').update(zbuf).digest('hex');
// "<hex>  EEM-<v>.zip": the line the app's updater looks for (app-native/src/core/update.rs, sums_entry) before it
// replaces a local @EEM with this zip. Upload it next to the zip; tools/verify_release.cjs checks both.
fs.writeFileSync(zpath + '.sha256', zh + '  ' + name + '.zip\n');
console.log('release: ' + dir + ' (' + entries.length + ' files)');
console.log('release: ' + zpath + ' (' + zbuf.length + ' bytes)');
console.log('release: sha256 ' + zh);
