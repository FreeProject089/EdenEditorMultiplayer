'use strict';
// Build a tester-ready release: dist/EEM-<version>/ and dist/EEM-<version>.zip.
//
//   node tools/release.cjs [--no-pack] [--out DIR]
//
// Unsigned, not published, nothing committed. The folder holds:
//   @EEM/                 built addon (PBO + EEM_x64.dll + mod.cpp + logos), copy it to the Arma folder
//   launcher/src          the launcher (Node >= 22.18, no npm install)
//   server/src            the server runtime files only
//   build/@EEM            the same addon, where the launcher looks for it to install it
//   docs/*.md             the guides the launcher can open
//   Start EEM Launcher.bat, Start EEM Server.bat, README_FIRST.txt, SHA256SUMS
// Then verify it with: node tools/release_verify.cjs
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const zip = require('./zip.cjs');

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
    const r = spawnSync(py, [path.join(root, 'tools', 'pack_pbo.py')], { cwd: root, stdio: 'inherit' });
    if (!r.error && r.status === 0) { ok = true; break; }
  }
  if (!ok) die('tools/pack_pbo.py failed (is Python 3 installed?)');
}
const built = path.join(root, 'build', '@EEM');
for (const f of ['addons/eem.pbo', 'EEM_x64.dll', 'mod.cpp']) {
  if (!fs.existsSync(path.join(built, f))) die('missing build/@EEM/' + f + ' (run tools/pack_pbo.py; the DLL comes from extension/)');
}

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
const junk = (s, e) => !/^(node_modules|data|\.git)$/.test(e.name) && !/\.(log|pem|bikey|bisign|tmp)$/i.test(e.name) && e.name !== 'admin.token';
copyTree(built, path.join(dir, '@EEM'), junk);
copyTree(built, path.join(dir, 'build', '@EEM'), junk);
copyTree(path.join(root, 'launcher', 'src'), path.join(dir, 'launcher', 'src'), junk);
copyTree(path.join(root, 'server', 'src'), path.join(dir, 'server', 'src'), junk);
fs.copyFileSync(path.join(root, 'server', 'package.json'), path.join(dir, 'server', 'package.json'));
fs.copyFileSync(path.join(root, 'server', 'eem-server.example.json'), path.join(dir, 'eem-server.example.json'));
fs.copyFileSync(path.join(root, 'version.json'), path.join(dir, 'version.json'));
fs.mkdirSync(path.join(dir, 'tools'), { recursive: true });
for (const f of ['first_run.cjs', 'node_check.cjs']) fs.copyFileSync(path.join(root, 'tools', f), path.join(dir, 'tools', f));
fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
for (const f of fs.readdirSync(path.join(root, 'docs'))) {
  if (f.endsWith('.md')) fs.copyFileSync(path.join(root, 'docs', f), path.join(dir, 'docs', f));
}

const nodeCheck = 'node tools\\node_check.cjs\nif errorlevel 1 (\n  pause\n  exit /b 1\n)\n';
fs.writeFileSync(path.join(dir, 'Start EEM Launcher.bat'), CRLF(
  '@echo off\ncd /d "%~dp0"\ntitle EEM Launcher\n' + nodeCheck +
  'echo EEM launcher: open http://127.0.0.1:8181 in your browser if it does not open by itself.\n' +
  'node launcher\\src\\index.ts --port 8181\npause\n'));
fs.writeFileSync(path.join(dir, 'Start EEM Server.bat'), CRLF(
  '@echo off\ncd /d "%~dp0"\ntitle EEM Server\n' + nodeCheck +
  'node tools\\first_run.cjs\nif errorlevel 1 (\n  pause\n  exit /b 1\n)\n' +
  ':run\nnode server\\src\\index.ts --config "%~dp0eem-server.json"\n' +
  'set RC=%ERRORLEVEL%\nif "%RC%"=="0" exit /b 0\nif "%RC%"=="2" (\n  pause\n  exit /b 2\n)\n' +
  'echo EEM server exited with %RC%, restarting in 5 s (Ctrl+C to stop)\ntimeout /t 5 /nobreak >nul\ngoto run\n'));

fs.writeFileSync(path.join(dir, 'README_FIRST.txt'), CRLF(`EEM ${ver.addon} - test build (unsigned)  |  addon ${ver.addon}, server ${ver.server}, launcher ${ver.launcher}, protocol ${ver.protocol}

FRANCAIS
1. Installez Node.js 22.18 ou plus recent (https://nodejs.org).
2. Copiez le dossier "@EEM" dans le dossier d'Arma 3 (a cote de Arma3_x64.exe).
   Sinon le launcher peut le faire pour vous (bouton d'installation).
3. Double-cliquez "Start EEM Launcher.bat", puis ouvrez http://127.0.0.1:8181 .
4. Pour heberger vous-meme : "Start EEM Server.bat". Il cree eem-server.json et admin.token
   au premier lancement. Ouvrez le port TCP 8090. Donnez a vos testeurs l'adresse et le mot
   de passe de la session, jamais le fichier admin.token.
5. Guide pas a pas : docs\\GETTING_STARTED.fr.md (EN : GETTING_STARTED.md). Cette version n'est pas signee :
   lancez Arma sans BattlEye. Une seule instance d'Arma par PC.
6. Verification : comparez SHA256SUMS avec le fichier recu.

ENGLISH
1. Install Node.js 22.18 or newer (https://nodejs.org).
2. Copy the "@EEM" folder into your Arma 3 folder (next to Arma3_x64.exe).
   The launcher can also install it for you (install button).
3. Double-click "Start EEM Launcher.bat", then open http://127.0.0.1:8181 .
4. To host yourself: "Start EEM Server.bat". On first run it creates eem-server.json and
   admin.token. Open TCP port 8090. Give testers the address and the session password,
   never the admin.token file.
5. Step-by-step: docs\\GETTING_STARTED.md (FR : GETTING_STARTED.fr.md). This build is unsigned: start Arma without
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
fs.writeFileSync(zpath + '.sha256', zh + '  ' + name + '.zip\n');
console.log('release: ' + dir + ' (' + entries.length + ' files)');
console.log('release: ' + zpath + ' (' + zbuf.length + ' bytes)');
console.log('release: sha256 ' + zh);
