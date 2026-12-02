'use strict';
// Assemble one documented release folder + one zip from what tools/build_all.cjs put in dist/.
//
//   node tools/release_all.cjs [--dist DIR]
//
//   dist/release/EEM-<v>/        the folder (windows/, linux/, docker/, cli/, docs/, README.txt, ...)
//   dist/EEM-<v>-all.zip         the same folder in one zip, unix modes kept (sh scripts and the Linux binary are 755)
//   dist/EEM-<v>-all.zip.sha256
//
// Text from installer/kit/ gets its line endings fixed here: CRLF for .bat/.ps1/.txt, LF for the rest.
// Nothing is signed, committed or published, and nothing is read from deploy/.env.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const zip = require('./zip.cjs');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const dist = path.resolve(args.includes('--dist') ? args[args.indexOf('--dist') + 1] : path.join(root, 'dist'));
const ver = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
const V = ver.addon;
const kit = path.join(root, 'installer', 'kit');
const outDir = path.join(dist, 'release', 'EEM-' + V);
const say = (m) => console.log('[release_all] ' + m);
const die = (m) => { console.error('[release_all] ' + m); process.exit(1); };

const CRLF = /\.(bat|ps1|txt)$/i;
const LF = /(\.(sh|service|yml|yaml|md|json|example)|Dockerfile)$/;
function text(buf, rel) {
  let s = buf.toString('utf8').replace(/\{\{VER\}\}/g, V).replace(/\r\n/g, '\n');
  if (CRLF.test(rel)) s = s.replace(/\n/g, '\r\n');
  return Buffer.from(s, 'utf8');
}
function put(rel, data, isText) {
  const f = path.join(outDir, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, isText ? text(data, rel) : data);
}
const need = (f) => { if (!fs.existsSync(f)) die('missing ' + path.relative(root, f) + ' (run tools/build_all.cjs first)'); return f; };
function kitTree(sub, destSub) {
  const d = path.join(kit, sub);
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) walk(f);
      else put(destSub + path.relative(d, f).split(path.sep).join('/'), fs.readFileSync(f), true);
    }
  })(d);
}

/** Minimal ustar reader: [{ name, data, mode }] for regular files. */
function untar(gz) {
  const b = zlib.gunzipSync(gz), out = [];
  for (let p = 0; p + 512 <= b.length && b[p] !== 0;) {
    const name = b.toString('utf8', p, p + 100).replace(/\0.*$/, ''), prefix = b.toString('utf8', p + 345, p + 500).replace(/\0.*$/, '');
    const size = parseInt(b.toString('ascii', p + 124, p + 135), 8), mode = parseInt(b.toString('ascii', p + 100, p + 107), 8), type = String.fromCharCode(b[p + 156]);
    p += 512;
    if (type === '0' || type === '\0') out.push({ name: (prefix ? prefix + '/' : '') + name, data: b.subarray(p, p + size), mode });
    p += Math.ceil(size / 512) * 512;
  }
  return out;
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

// ---- windows/
const setup = need(path.join(dist, 'EEM-' + V + '-setup.exe'));
const msi = need(path.join(dist, 'EEM-' + V + '.msi'));
put('windows/EEM-' + V + '-setup.exe', fs.readFileSync(setup));
put('windows/EEM-' + V + '.msi', fs.readFileSync(msi));
const biSetup = path.join(dist, 'EEM-' + V + '-installer.exe'); // BetterInstaller (tools/build_installer.cjs); absent with --skip bi
if (fs.existsSync(biSetup)) put('windows/EEM-' + V + '-installer.exe', fs.readFileSync(biSetup));
else console.log('[release_all] no EEM-' + V + '-installer.exe in dist: the BetterInstaller setup is not in this release');
put('windows/eem-server.exe', fs.readFileSync(need(path.join(dist, 'eem-server-win-x64.exe'))));
put('windows/EEM.exe', fs.readFileSync(need(path.join(dist, 'EEM-win-x64.exe'))));
// The Tauri app: EEM.exe is only the shell. The runnable app folder (shell + runtime/node.exe + eem-launcher.js + UI) is the portable zip.
const portableApp = path.join(dist, 'EEM-' + V + '-app-portable.zip');
if (fs.existsSync(portableApp)) put('windows/EEM-' + V + '-app-portable.zip', fs.readFileSync(portableApp));
const appSetup = path.join(dist, 'EEM-' + V + '-app-setup.exe');
if (fs.existsSync(appSetup)) put('windows/EEM-' + V + '-app-setup.exe', fs.readFileSync(appSetup));
put('windows/eem.ico', fs.readFileSync(need(path.join(root, 'installer', 'eem.ico'))));
kitTree('windows', 'windows/');
const modSrc = need(path.join(root, 'build', '@EEM', 'mod.cpp')) && path.join(root, 'build', '@EEM');
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const f = path.join(d, e.name);
    if (e.isDirectory()) { walk(f); continue; }
    if (/\.(log|pem|bikey|bisign|tmp)$/i.test(e.name) || e.name === 'admin.token') continue; // never ship keys
    put('windows/mod/@EEM/' + path.relative(modSrc, f).split(path.sep).join('/'), fs.readFileSync(f));
  }
})(modSrc);

// ---- linux/
put('linux/eem-server', fs.readFileSync(need(path.join(dist, 'eem-server-linux-x64'))));
put('linux/eem', fs.readFileSync(need(path.join(dist, 'eem-linux-x64')))); // the app (UI + server)
put('linux/eem.png', fs.readFileSync(need(path.join(root, 'launcher', 'src', 'ui', 'assets', 'favicon.png'))));
kitTree('linux', 'linux/');
for (const t of untar(fs.readFileSync(need(path.join(dist, 'eem-server-' + V + '-linux.tar.gz'))))) {
  const rel = t.name.split('/').slice(1).join('/');
  if (rel) put('linux/server-js/' + rel, t.data, /\.(sh|service|json|txt)$/.test(rel) && !/^version\.json$/.test(rel));
}

// ---- docker/, cli/, docs/
kitTree('docker', 'docker/');
kitTree('cli', 'cli/');
put('cli/tools/eem.cjs', fs.readFileSync(path.join(root, 'tools', 'eem.cjs')), true);
put('cli/launcher/src/ui/components/commands.js', fs.readFileSync(path.join(root, 'launcher', 'src', 'ui', 'components', 'commands.js')), true);
kitTree('docs', 'docs/');
// legal texts (templates, EN + FR) and the licence, readable from the zip root without installing
put('LICENSE', fs.readFileSync(need(path.join(root, 'LICENSE'))), true);
for (const f of fs.readdirSync(path.join(root, 'docs', 'legal'))) if (f.endsWith('.md')) put('docs/legal/' + f, fs.readFileSync(path.join(root, 'docs', 'legal', f)), true);
// the user guides, English and French
for (const n of ['GETTING_STARTED', 'GUIDE', 'HOSTING', 'TROUBLESHOOTING', 'FAQ']) for (const f of [n + '.md', n + '.fr.md']) put('docs/' + f, fs.readFileSync(need(path.join(root, 'docs', f))), true);

// ---- changelog + the lean Workshop folder (EEM_x64.dll + addon only; tools/workshop.cjs builds it)
const clog = path.join(dist, 'CHANGELOG-' + V + '.md');
if (fs.existsSync(clog)) put('CHANGELOG.md', fs.readFileSync(clog), true);
// the written release notes (EN + FR) for this version, from docs/releases/
for (const [src, dst] of [['v' + V + '.md', 'RELEASE_NOTES.md'], ['v' + V + '.fr.md', 'RELEASE_NOTES.fr.md']]) {
  const nf = path.join(root, 'docs', 'releases', src);
  if (fs.existsSync(nf)) put(dst, fs.readFileSync(nf), true); else console.warn('warning: docs/releases/' + src + ' is missing; not in the release folder');
}
const wsLean = path.join(root, 'build', '@EEM-workshop');
if (fs.existsSync(wsLean)) {
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { walk(f); continue; }
      if (/\.(log|pem|bikey|bisign|tmp)$/i.test(e.name) || e.name === 'admin.token') continue;
      put('workshop/@EEM/' + path.relative(wsLean, f).split(path.sep).join('/'), fs.readFileSync(f));
    }
  })(wsLean);
}

// ---- top level
put('README.txt', fs.readFileSync(path.join(kit, 'README.txt')), true);
put('VERSION.txt', Buffer.from([
  'EEM ' + V + ' (unsigned test build)',
  'addon     ' + ver.addon, 'server    ' + ver.server, 'launcher  ' + ver.launcher, 'protocol  ' + ver.protocol,
  'built     ' + new Date().toISOString(), ''].join('\n')), true);

// ---- SHA256SUMS of everything in the folder (not itself)
function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((e) => (e.isDirectory() ? listFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}
const rels = (p) => path.relative(outDir, p).split(path.sep).join('/');
const sums = listFiles(outDir).filter((f) => rels(f) !== 'SHA256SUMS')
  .map((f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') + '  ' + rels(f));
fs.writeFileSync(path.join(outDir, 'SHA256SUMS'), sums.join('\n') + '\n');

// ---- the zip, with unix modes
const EXEC = (rel) => /\.sh$/.test(rel) || rel === 'linux/eem-server' || rel === 'linux/eem';
const STORED = /\.(msi|exe|zip|gz|pbo)$/i; // already compressed or not worth the time
const top = 'EEM-' + V + '/';
const entries = listFiles(outDir).map((f) => ({
  name: top + rels(f), data: fs.readFileSync(f), mode: EXEC(rels(f)) ? 0o755 : 0o644, level: STORED.test(f) && !/(eem-server|EEM)\.exe$/.test(f) ? 1 : 6
}));
const zp = path.join(dist, 'EEM-' + V + '-all.zip');
fs.writeFileSync(zp, zip.writeZip(entries, new Date()));
const h = crypto.createHash('sha256').update(fs.readFileSync(zp)).digest('hex');
fs.writeFileSync(zp + '.sha256', h + '  ' + path.basename(zp) + '\n');
say('folder ' + outDir + ' (' + entries.length + ' files)');
say('zip    ' + zp + ' ' + fs.statSync(zp).size + ' bytes');
say('sha256 ' + h);
