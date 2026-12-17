'use strict';
// Assemble one documented release folder + one zip from what tools/build_all.cjs put in dist/.
//
//   node tools/release_all.cjs [--dist DIR] [--workshop DIR]   (--workshop: where @EEM-workshop is, default build/)
//
//   dist/release/EEM-<v>/        the folder (windows/, linux/, docker/, cli/, docs/, README.txt, ...);
//                                the programs come from dist/rust (tools/build_rust.cjs) and dist/ (tools/build_all.cjs)
//   dist/EEM-<v>-all.zip         the same folder in one zip, unix modes kept (sh scripts and the Linux binary are 755)
//   dist/EEM-<v>-all.zip.sha256
//
// Text from installer/kit/ gets its line endings fixed here: CRLF for .bat/.ps1/.txt, LF for the rest.
// Nothing is signed, committed or published, and nothing is read from deploy/.env.
// Called by tools/build_release.cjs, which then runs tools/verify_release.cjs on the result.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const zip = require('./zip.cjs');
const rb = require('./lib/rust_bins.cjs');
const ship = require('./lib/ship_filter.cjs');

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

// windows/: installers, the two exes, the kit files and a copy of the mod.
const setup = need(path.join(dist, 'EEM-' + V + '-setup.exe'));
const msi = need(path.join(dist, 'EEM-' + V + '.msi'));
put('windows/EEM-' + V + '-setup.exe', fs.readFileSync(setup));
put('windows/EEM-' + V + '.msi', fs.readFileSync(msi));
const biSetup = path.join(dist, 'EEM-' + V + '-installer.exe'); // BetterInstaller (tools/build_installer.cjs); absent with --skip bi
if (fs.existsSync(biSetup)) put('windows/EEM-' + V + '-installer.exe', fs.readFileSync(biSetup));
else console.log('[release_all] no EEM-' + V + '-installer.exe in dist: the BetterInstaller setup is not in this release');
// The app folder as tools/build_rust.cjs laid it out (EEM.exe, eem-server.exe, cli/eem.exe, setup/cloudflared.json):
// run from here as it is, and install.bat copies it.
const appDir = path.join(rb.distDir(dist), 'windows');
for (const f of rb.APP_FILES) put('windows/' + f, fs.readFileSync(need(path.join(appDir, f))));
put('windows/eem.ico', fs.readFileSync(need(path.join(root, 'assets', 'icon', 'eem.ico'))));
kitTree('windows', 'windows/');
const modSrc = need(path.join(rb.modDir(), 'mod.cpp')) && rb.modDir();
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const f = path.join(d, e.name);
    if (e.isDirectory()) { walk(f); continue; }
    if (/\.(log|pem|bikey|bisign|tmp)$/i.test(e.name) || e.name === 'admin.token' || (!e.isDirectory() && !ship.ok(e.name))) continue; // never ship keys
    put('windows/mod/@EEM/' + path.relative(modSrc, f).split(path.sep).join('/'), fs.readFileSync(f));
  }
})(modSrc);

// linux/: the static server (and the command line, for install.sh), the kit files and the example config.
// The tarball is checked here too: it must hold the same server binary.
const linuxServer = fs.readFileSync(need(path.join(dist, 'eem-server-linux-x64')));
const linuxCli = fs.readFileSync(need(path.join(dist, 'eem-cli-linux-x64')));
put('linux/eem-server', linuxServer);
put('linux/eem', linuxCli);
put('linux/eem-server.example.json', fs.readFileSync(need(path.join(root, 'server-rs', 'packaging', 'eem-server.example.json'))), true);
const kitLinux = new Set(['install.sh', 'uninstall.sh', 'start.sh', 'eem-server.service']); // install-app.sh ships inside the app's tar.gz below
for (const f of fs.readdirSync(path.join(kit, 'linux'))) if (kitLinux.has(f)) put('linux/' + f, fs.readFileSync(path.join(kit, 'linux', f)), true);
{
  const inTar = untar(fs.readFileSync(need(path.join(dist, 'eem-server-' + V + '-linux.tar.gz')))).find((t) => /\/eem-server$/.test(t.name));
  if (!inTar || Buffer.compare(inTar.data, linuxServer) !== 0) die('eem-server-' + V + '-linux.tar.gz does not hold the same eem-server as dist/eem-server-linux-x64');
}

// The Linux app (eem-app with its server and command line, tools/linux_app.cjs), as its own tar.gz, and the
// aarch64 server: both optional, and said when absent so a release without them is never a surprise.
{
  const appTgz = path.join(dist, 'eem-app-' + V + '-linux-x64.tar.gz');
  if (fs.existsSync(appTgz)) put('linux/' + path.basename(appTgz), fs.readFileSync(appTgz));
  else console.log('[release_all] no ' + path.basename(appTgz) + ' in dist: the Linux app is NOT in this release (tools/build_rust.cjs with Docker, or the CI artifact)');
  const armSrv = path.join(dist, 'eem-server-linux-arm64'), armCli = path.join(dist, 'eem-cli-linux-arm64');
  if (fs.existsSync(armSrv) && fs.existsSync(armCli)) { put('linux-arm64/eem-server', fs.readFileSync(armSrv)); put('linux-arm64/eem', fs.readFileSync(armCli)); }
  else console.log('[release_all] no eem-server-linux-arm64 in dist: the aarch64 server is not in this release');
}

// docker/, cli/ (the command line for both systems, with the two wrappers), docs/
kitTree('docker', 'docker/');
// The one Dockerfile (server-rs/packaging/Dockerfile); the kit's compose builds it with EEM_BIN=prebuilt,
// so it takes linux/eem-server from this folder instead of compiling.
put('docker/Dockerfile', fs.readFileSync(need(path.join(root, 'server-rs', 'packaging', 'Dockerfile'))), true);
kitTree('cli', 'cli/');
put('cli/' + rb.CLI, fs.readFileSync(need(path.join(dist, 'eem-cli-win-x64.exe'))));
put('cli/eem', linuxCli);
kitTree('docs', 'docs/');
// legal texts (templates, EN + FR) and the licence, readable from the zip root without installing
put('LICENSE', fs.readFileSync(need(path.join(root, 'LICENSE'))), true);
for (const f of fs.readdirSync(path.join(root, 'docs', 'legal'))) if (f.endsWith('.md')) put('docs/legal/' + f, fs.readFileSync(path.join(root, 'docs', 'legal', f)), true);
// the user guides, English and French (docs/user/)
for (const f of fs.readdirSync(path.join(root, 'docs', 'user'))) if (f.endsWith('.md')) put('docs/user/' + f, fs.readFileSync(path.join(root, 'docs', 'user', f)), true);

// Changelog, then the lean Workshop folder (EEM_x64.dll + addon only; tools/workshop.cjs builds it)
const clog = path.join(dist, 'CHANGELOG-' + V + '.md');
if (fs.existsSync(clog)) put('CHANGELOG.md', fs.readFileSync(clog), true);
// the written release notes (EN + FR) for this version, from docs/releases/
for (const [src, dst] of [['v' + V + '.md', 'RELEASE_NOTES.md'], ['v' + V + '.fr.md', 'RELEASE_NOTES.fr.md']]) {
  const nf = path.join(root, 'docs', 'releases', src);
  if (fs.existsSync(nf)) put(dst, fs.readFileSync(nf), true); else console.warn('warning: docs/releases/' + src + ' is missing; not in the release folder');
}
const wsLean = path.join(args.includes('--workshop') ? path.resolve(args[args.indexOf('--workshop') + 1]) : path.join(root, 'build'), '@EEM-workshop');
if (fs.existsSync(wsLean)) {
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { walk(f); continue; }
      if (/\.(log|pem|bikey|bisign|tmp)$/i.test(e.name) || e.name === 'admin.token' || (!e.isDirectory() && !ship.ok(e.name))) continue;
      put('workshop/@EEM/' + path.relative(wsLean, f).split(path.sep).join('/'), fs.readFileSync(f));
    }
  })(wsLean);
}

// Top level: README.txt and VERSION.txt.
put('README.txt', fs.readFileSync(path.join(kit, 'README.txt')), true);
put('VERSION.txt', Buffer.from([
  'EEM ' + V + ' (unsigned test build)',
  'addon     ' + ver.addon, 'server    ' + ver.server, 'launcher  ' + ver.launcher, 'protocol  ' + ver.protocol,
  'built     ' + new Date().toISOString(),
  'programs  EEM.exe (app-native), eem-server and eem (server-rs): Rust, no runtime to install', ''].join('\n')), true);

// SHA256SUMS of everything in the folder (not itself)
function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((e) => (e.isDirectory() ? listFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}
const rels = (p) => path.relative(outDir, p).split(path.sep).join('/');
const sums = listFiles(outDir).filter((f) => rels(f) !== 'SHA256SUMS')
  .map((f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') + '  ' + rels(f));
fs.writeFileSync(path.join(outDir, 'SHA256SUMS'), sums.join('\n') + '\n');

// The zip, with unix modes so the .sh scripts and Linux binaries stay executable after unzip.
const EXEC = (rel) => /\.sh$/.test(rel) || /^linux(-arm64)?\/(eem-server|eem)$/.test(rel) || rel === 'cli/eem';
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
