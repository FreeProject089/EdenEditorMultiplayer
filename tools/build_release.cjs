'use strict';
// The release pipeline, start to finish. tools/build_release.bat is a thin wrapper around this file.
//
//   node tools/build_release.cjs [options]
//
//   --version x.y.z   bump addon/server/launcher in version.json (and regenerate the constants) first
//   --skip-dll        keep build/dll/EEM_x64.dll (do not rebuild the extension with MSVC)
//   --skip-pack       keep build/@EEM (do not run tools/pack_pbo.py)
//   --skip-installers shorthand for --skip-nsis --skip-msi --skip-bi
//   --skip-build      do not run tools/build_all.cjs at all (keep the installers and executables already in dist/)
//   --skip-nsis  --skip-msi  --skip-bi  --skip-linux  --skip-win  --skip-zip     passed to tools/build_all.cjs
//   --skip-linux-app  leave out the Linux app (eem-app-<v>-linux-x64.tar.gz): it is built in Docker, so without a
//                     running Docker engine the build stops on it unless this is given
//                     (bi = the BetterInstaller setup, dist/EEM-<v>-installer.exe; first build needs git + Rust/cargo)
//   --skip-rust       keep dist/rust (do not run tools/build_rust.cjs: cargo builds of server-rs and app-native)
//   --target-dir DIR  cargo target folder for tools/build_rust.cjs (each crate under DIR/<crate>)
//   --skip-workshop   do not assemble build/@EEM-workshop (lean) and build/@EEM-workshop-full
//   --skip-verify     do not run tools/verify_release.cjs (the install/uninstall + WSL checks)
//   --no-wsl          verify without the Linux/WSL part
//   --no-bi           verify without the BetterInstaller silent install (it writes a real HKCU entry and shortcut)
//   --no-sign         the Workshop step keeps the signature pack_pbo.py made instead of signing again
//   --allow-unsigned  the Workshop folders are built even without a valid signature, loudly marked: never upload them
//   --no-fetch        no `git fetch --tags` for the changelog (read-only git)
//   --out DIR         everything into DIR instead of dist/ and build/: DIR/mod/@EEM (the packed mod), DIR/rust,
//                     the installers, DIR/release, DIR/@EEM-workshop(-full). For a scratch run that leaves the repo alone.
//   --fast            keep what is in dist/ and only assemble + verify (implies the skips above)
//   --open            open the output folder when done
//   --allow-missing-notes  warn instead of failing when docs/releases/v<version>.md / .fr.md are missing
//   --no-color        plain text (also: NO_COLOR=1)
//
// Output: dist/release/EEM-<v>/   dist/EEM-<v>-all.zip (+ .sha256)   dist/CHANGELOG-<v>.md
//         dist/EEM-<v>.zip (+ .sha256) and dist/SHA256SUMS: the mod zip the app updates a local @EEM from
//         build/@EEM-workshop (lean, upload this)   build/@EEM-workshop-full (same contents)
// The programs are Rust: tools/build_rust.cjs (names in tools/lib/rust_bins.cjs). No Node, no runtime ships.
// Nothing is signed, committed, tagged or published.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const rb = require('./lib/rust_bins.cjs');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const argOf = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
// --out: one folder for everything. The packed mod goes there too (EEM_MOD_DIR, read by every packaging script).
const outArg = argOf('--out');
const distDir = outArg ? path.resolve(outArg) : path.join(root, 'dist');
const wsDir = outArg ? distDir : path.join(root, 'build');
if (outArg) process.env.EEM_MOD_DIR = path.join(distDir, 'mod', '@EEM');
const rel = (f) => { const r = path.relative(root, f); return (r.startsWith('..') ? f : r).split(path.sep).join('/'); };
const color = !has('--no-color') && !process.env.NO_COLOR && (process.stdout.isTTY || process.env.FORCE_COLOR);
const C = (code, s) => (color ? '\x1b[' + code + 'm' + s + '\x1b[0m' : s);
const green = (s) => C('32', s), red = (s) => C('31', s), yellow = (s) => C('33', s), dim = (s) => C('2', s), bold = (s) => C('1', s), cyan = (s) => C('36', s);

const fast = has('--fast');
const skip = new Set();
for (const a of args) { const m = /^--skip-([\w-]+)$/.exec(a); if (m) skip.add(m[1]); }
if (has('--skip-installers')) { skip.add('nsis'); skip.add('msi'); skip.add('bi'); }
if (has('--skip')) for (const x of String(argOf('--skip') || '').split(',').filter(Boolean)) skip.add(x); // old syntax
if (has('--no-pack')) skip.add('pack');
if (skip.has('tauri')) skip.add('rust'); // the 0.6 switch name
if (fast) for (const x of ['dll', 'pack', 'rust', 'build', 'workshop']) skip.add(x);

const steps = []; // { name, ms, status, note }
const T0 = Date.now();
const fmt = (ms) => (ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s');
const hr = () => console.log(dim('-'.repeat(78)));
// One per step() call below, skipped ones included. Add a step, bump this, or the
// progress line reads [12/11].
const TOTAL = 11;
let stepNo = 0;

function fail(step, why, install) {
  console.log('\n' + red(bold('RELEASE FAILED at: ' + step)));
  console.log(why.split('\n').map((l) => '  ' + l).join('\n'));
  if (install && install.length) {
    console.log('\n' + yellow('What to install / do:'));
    for (const i of install) console.log('  - ' + i);
  }
  console.log('\n' + dim('Nothing was signed, committed or published. Total ' + fmt(Date.now() - T0) + '.'));
  summary(true);
  process.exit(1);
}

/** Run one step: prints "[n/N] name ...", then ok/skip/FAIL with the time. fn returns a note or throws. */
async function step(name, skipKey, fn) {
  stepNo++;
  const label = '[' + stepNo + '/' + TOTAL + '] ' + name;
  if (skipKey && skip.has(skipKey)) {
    console.log(cyan(label) + ' ' + yellow('skipped') + dim(' (--skip-' + skipKey + ')'));
    steps.push({ name, ms: 0, status: 'skipped' });
    return;
  }
  process.stdout.write(cyan(label) + ' ...');
  const t = Date.now();
  try {
    const note = await fn();
    const ms = Date.now() - t;
    steps.push({ name, ms, status: 'ok', note });
    console.log(' ' + green('ok') + ' ' + dim(fmt(ms)) + (note ? '  ' + dim(String(note)) : ''));
  } catch (e) {
    const ms = Date.now() - t;
    steps.push({ name, ms, status: 'FAILED', note: e.message });
    console.log(' ' + red('FAILED') + ' ' + dim(fmt(ms)));
    fail(name, e.message, e.install);
  }
}

/** Run a command, capture its output; on failure the LAST lines go into the error. */
function sh(cmd, a, o) {
  const r = spawnSync(cmd, a, Object.assign({ cwd: root, encoding: 'utf8', maxBuffer: 64 << 20, windowsHide: true }, o || {}));
  const out = (r.stdout || '') + (r.stderr || '');
  return { ok: !r.error && r.status === 0, status: r.status, out, error: r.error };
}
const tail = (s, n) => s.split(/\r?\n/).filter((l) => l.trim()).slice(-(n || 15)).join('\n');
function err(msg, install) { const e = new Error(msg); e.install = install; return e; }
const exists = (f) => fs.existsSync(path.join(root, f));
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const human = (n) => (n >= 1 << 20 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B');

function pythonCmd() {
  for (const py of ['python', 'python3', 'py']) { const r = sh(py, ['--version']); if (r.ok) return py; }
  return null;
}
function git(a) { const r = sh('git', a); return r.ok ? r.out.trim() : null; }

// Every version needs docs/releases/v<V>.md and .fr.md (AGENTS.md §8). Missing = the release stops,
// unless --allow-missing-notes, which only warns. A draft still carries its template placeholders: warn.
function notesCheck(v) {
  const files = ['v' + v + '.md', 'v' + v + '.fr.md'].map((n) => path.join(root, 'docs', 'releases', n));
  const missing = files.filter((f) => !fs.existsSync(f)).map((f) => path.relative(root, f).split(path.sep).join('/'));
  if (missing.length) {
    const msg = 'release notes missing: ' + missing.join(', ') + ' (scaffold them: node tools/new_release_notes.cjs ' + v + ')';
    if (!has('--allow-missing-notes')) throw err(msg, ['node tools/new_release_notes.cjs ' + v + ', edit both files, then run this again (or pass --allow-missing-notes to only warn)']);
    return '  ' + yellow('WARNING: ' + msg);
  }
  if (files.some((f) => /status=draft/.test(fs.readFileSync(f, 'utf8')))) return '  ' + yellow('WARNING: release notes for ' + v + ' are still marked status=draft');
  return '  notes ok';
}

function readVersion() { return JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8')); }

function summary(failed) {
  console.log('');
  hr();
  console.log(bold('Steps'));
  for (const s of steps) {
    const st = s.status === 'ok' ? green('ok     ') : s.status === 'skipped' ? yellow('skipped') : red('FAILED ');
    console.log('  ' + st + ' ' + String(s.ms ? fmt(s.ms) : '').padStart(8) + '  ' + s.name);
  }
}

(async () => {
  console.log(bold('EEM release') + dim('  (unsigned test build; nothing is signed, committed or published)'));
  hr();

  // Step 1. Preflight: every tool this run needs, checked BEFORE any work starts
  await step('Check the build tools', null, () => {
    const missing = [];
    const nodeV = process.versions.node.split('.').map(Number);
    if (nodeV[0] < 22 || (nodeV[0] === 22 && nodeV[1] < 18)) missing.push('Node.js >= 22.18 (this is ' + process.versions.node + '): https://nodejs.org (type stripping + single executables)');
    const py = skip.has('pack') ? 'skipped' : pythonCmd();
    if (!py) missing.push('Python 3 on PATH (tools/pack_pbo.py builds the PBO): winget install Python.Python.3.12');
    if (!skip.has('rust') && !sh('cargo', ['--version']).ok) missing.push('Rust (cargo) to build the server and the app: https://rustup.rs (MSVC toolchain). Or --skip-rust to reuse ' + rel(rb.distDir(distDir)));
    if (!skip.has('rust') && process.platform !== 'win32') missing.push('the Windows programs are built on Windows (MSVC); on Linux build server-rs with cargo (server-rs/README.md)');
    if (!skip.has('dll') && !fast) {
      const vc = ['C:\\Program Files\\Microsoft Visual Studio\\18\\Community', 'C:\\Program Files\\Microsoft Visual Studio\\2022\\Community', 'C:\\Program Files\\Microsoft Visual Studio\\2022\\BuildTools']
        .some((d) => fs.existsSync(path.join(d, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat')));
      if (!vc) missing.push('MSVC (Desktop development with C++) to rebuild EEM_x64.dll: winget install Microsoft.VisualStudio.2022.BuildTools. Or pass --skip-dll to ship build/dll/EEM_x64.dll as it is');
    }
    const notes = [];
    if (!skip.has('build') && !fast) {
      const tools = require('./lib/tools.cjs');
      if (!skip.has('nsis') && !tools.findMakensis()) notes.push('NSIS missing (setup.exe will not be built): winget install NSIS.NSIS, or --skip-nsis');
      if (!skip.has('bi') && !require('node:fs').existsSync(require('node:path').join(tools.cacheDir, 'BetterInstaller', 'target', 'release', 'bpkg.exe')) && !process.env.BPKG) notes.push('BetterInstaller engine not built yet (EEM-<v>-installer.exe): the first run clones it and builds it with cargo (rustup.rs, several minutes), or --skip-bi');
      if (!skip.has('msi') && !tools.findWix()) notes.push('WiX missing (msi will not be built): dotnet tool install --global wix, or --skip-msi');
      if (!skip.has('rust') && !skip.has('linux') && !skip.has('linux-app') && !require('./linux_app.cjs').dockerReady()) notes.push('Docker is not running (the Linux app will not be built and the build stops on it): start Docker Desktop, or --skip-linux-app');
      if (!skip.has('rust') && !skip.has('linux') && !rb.installedTargets().includes(rb.LINUX_TARGET)) notes.push('Rust target ' + rb.LINUX_TARGET + ' missing (the Linux server will not be built): rustup target add ' + rb.LINUX_TARGET + ', or --skip-linux');
    }
    if (missing.length) throw err('Missing prerequisites:\n- ' + missing.join('\n- '), []);
    if (notes.length) console.log('\n  ' + yellow(notes.join('\n  ')));
    return 'node ' + process.versions.node + (py && py !== 'skipped' ? ', ' + py : '');
  });

  // Step 2. Version.
  let ver = readVersion();
  await step('Version', null, () => {
    const want = argOf('--version');
    if (!want) return 'v' + ver.addon + ' (use --version x.y.z to bump)' + notesCheck(ver.addon);
    if (!/^\d+\.\d+\.\d+$/.test(want)) throw err('--version must look like 1.2.3, got "' + want + '"');
    const old = ver.addon;
    ver.addon = ver.server = ver.launcher = want;
    fs.writeFileSync(path.join(root, 'version.json'), JSON.stringify(ver, null, 2) + '\n');
    const g = sh(process.execPath, [path.join('tools', 'gen_version.cjs')]);
    if (!g.ok) throw err('tools/gen_version.cjs failed:\n' + tail(g.out));
    ver = readVersion();
    return old + ' -> ' + want + ' (version.json + generated constants)' + notesCheck(want);
  });
  const V = ver.addon;

  // Step 3. Extension DLL.
  await step('Build the extension (EEM_x64.dll)', 'dll', () => {
    const r = sh('cmd', ['/c', path.join('extension', 'build.bat')]);
    if (!r.ok) throw err('extension/build.bat failed:\n' + tail(r.out), ['Visual Studio C++ build tools (see above)']);
    return human(fs.statSync(path.join(root, 'build', 'dll', 'EEM_x64.dll')).size);
  });

  // Step 4. PBO and mod folder.
  await step('Pack the addon (' + rel(rb.modDir()) + ')', 'pack', () => {
    const py = pythonCmd();
    const r = sh(py, rb.packArgs());
    if (!r.ok) throw err('tools/pack_pbo.py failed:\n' + tail(r.out));
    return human(fs.statSync(path.join(rb.modDir(), 'addons', 'eem.pbo')).size) + ' pbo';
  });

  // Step 5. The Rust programs: server-rs (eem-server, eem) and app-native (EEM.exe), Windows + Linux server.
  await step('Build the Rust programs (server, command line, app)', 'rust', () => {
    const a = [path.join('tools', 'build_rust.cjs'), '--out', distDir];
    if (argOf('--target-dir')) a.push('--target-dir', path.resolve(argOf('--target-dir')));
    if (skip.has('linux')) a.push('--skip-linux');
    if (skip.has('linux-app')) a.push('--skip-linux-app');
    const r = sh(process.execPath, a, { timeout: 3600000 });
    if (!r.ok) throw err('tools/build_rust.cjs failed:\n' + tail(r.out, 25), ['Rust (rustup.rs, MSVC toolchain); rustup target add ' + rb.LINUX_TARGET + ' for the Linux server (or --skip-linux)', 'Docker running Linux containers for the Linux app (or --skip-linux-app)', 'or --skip-rust to reuse ' + rel(rb.distDir(distDir))]);
    const win = path.join(rb.distDir(distDir), 'windows');
    return rb.APP + ' ' + human(fs.statSync(path.join(win, rb.APP)).size) + ', ' + rb.SERVER + ' ' + human(fs.statSync(path.join(win, rb.SERVER)).size);
  });

  // Step 6. Executables, installers and the tester zip (tools/build_all.cjs).
  await step('Build executables and installers', 'build', () => {
    const a = [path.join('tools', 'build_all.cjs'), '--no-pack', '--out', distDir];
    const sk = ['nsis', 'msi', 'bi', 'linux', 'linux-app', 'win', 'zip'].filter((k) => skip.has(k));
    if (sk.length) a.push('--skip', sk.join(','));
    const r = sh(process.execPath, a);
    if (!r.ok) {
      const miss = r.out.split(/\r?\n/).filter((l) => /MISSING|NOT BUILT|^\s+- /.test(l));
      throw err('tools/build_all.cjs reported problems:\n' + (miss.length ? miss.join('\n') : tail(r.out)),
        ['NSIS 3: winget install NSIS.NSIS (or --skip-nsis)', 'WiX 4+: dotnet tool install --global wix (or --skip-msi)', 'the Rust programs first (step 5, or --skip-rust with ' + rel(rb.distDir(distDir)) + ' already there)']);
    }
    return rel(distDir) + '/';
  });

  // Step 7. Workshop folders.
  await step('Assemble the Workshop folders', 'workshop', () => {
    const w = require('./workshop.cjs');
    // --no-sign: key '' = keep and verify the signature pack_pbo.py wrote, never sign here.
    const o = (full) => Object.assign({ full, dist: distDir, out: path.join(wsDir, full ? '@EEM-workshop-full' : '@EEM-workshop'), allowUnsigned: has('--allow-unsigned') }, has('--no-sign') ? { key: '' } : {});
    const lean = w.assemble(o(false));
    const full = w.assemble(o(true));
    return '@EEM-workshop ' + human(lean.bytes) + ' (' + lean.signed + '), @EEM-workshop-full ' + human(full.bytes);
  });

  // Step 8. Changelog.
  let changelogFile = '';
// GitHub turns a bare "@name" in release notes into a user mention and lists that account as a
// contributor ("@EEM" credited a stranger called eem). Code-quote every @word outside backticks.
function mdSafe(s) {
  return s.split('`').map((part, i) => (i % 2 ? part : part.replace(/(^|[^\w`])@([\w-]+)/g, '$1`@$2`'))).join('`');
}
  await step('Generate the changelog', null, () => {
    // A fresh clone has no tags, so "since last tag" would silently fall back to the last 200 commits.
    // Best effort: offline, no remote or a slow network must not fail the release.
    // --no-fetch: read-only git (a scratch run, a review); the changelog then counts from the local tags.
    if (!has('--no-fetch')) sh('git', ['fetch', '--tags', '--quiet']);
    const last = git(['describe', '--tags', '--abbrev=0']);
    const range = last ? [last + '..HEAD'] : ['-n', '200'];
    const log = git(['log', '--no-merges', '--pretty=format:%h\t%s', ...range]);
    if (log === null) return 'git not available: no changelog';
    // Subjects only, no commit id: the site's download block is committed after the build (it holds the sizes of
    // the files just built), so an id written here would name a commit that the release commit then replaces.
    const lines = log.split('\n').filter(Boolean).map((l) => '- ' + mdSafe(l.split('\t').slice(1).join('\t')));
    changelogFile = path.join(distDir, 'CHANGELOG-' + V + '.md');
    fs.mkdirSync(path.dirname(changelogFile), { recursive: true });
    fs.writeFileSync(changelogFile, '# EEM ' + V + '\n\n' + (last ? 'Changes since `' + last + '`:' : 'Last ' + lines.length + ' commits (no tag yet):') + '\n\n' + (lines.join('\n') || '- no changes') + '\n');
    return lines.length + ' commit(s) since ' + (last || 'the start');
  });

  // Step 9. Assemble the release folder and zip.
  await step('Assemble the release folder and zip', null, () => {
    const r = sh(process.execPath, [path.join('tools', 'release_all.cjs'), '--dist', distDir, '--workshop', wsDir]);
    if (!r.ok) throw err('tools/release_all.cjs failed:\n' + tail(r.out), ['Run without --fast / --skip-* so every installer exists, or see the message above']);
    return rel(path.join(distDir, 'EEM-' + V + '-all.zip'));
  });

  // Step 10. Verify.
  let verifyNote = '';
  await step('Verify the release', 'verify', () => {
    const r = sh(process.execPath, [path.join('tools', 'verify_release.cjs'), '--install', '--dist', distDir].concat(has('--no-wsl') ? [] : ['--wsl'], has('--no-bi') ? ['--no-bi'] : [], skip.has('zip') ? ['--no-portable'] : []), { timeout: 600000 });
    const pass = (r.out.match(/^PASS /gm) || []).length, skp = (r.out.match(/^SKIP /gm) || []).length;
    const bad = r.out.split(/\r?\n/).filter((l) => /^FAIL /.test(l));
    if (!r.ok || bad.length) throw err('tools/verify_release.cjs: ' + bad.length + ' check(s) failed\n' + (bad.join('\n') || tail(r.out)));
    verifyNote = pass + ' checks passed' + (skp ? ', ' + skp + ' skipped' : '');
    return verifyNote;
  });

  // Step 11. Artefacts table.
  await step('Summarise the artefacts', null, () => 'below');
  const rows = [];
  const dist = distDir;
  const add = (label, f) => { if (fs.existsSync(f) && fs.statSync(f).isFile()) rows.push([label, rel(f), fs.statSync(f).size, sha256(f)]); };
  add('release zip', path.join(dist, 'EEM-' + V + '-all.zip'));
  add('Windows installer (BetterInstaller)', path.join(dist, 'EEM-' + V + '-installer.exe'));
  add('Windows setup (NSIS)', path.join(dist, 'EEM-' + V + '-setup.exe'));
  add('Windows MSI', path.join(dist, 'EEM-' + V + '.msi'));
  add('EEM app (Windows, native)', path.join(dist, 'EEM-win-x64.exe'));
  add('server (Windows)', path.join(dist, 'eem-server-win-x64.exe'));
  add('command line (Windows)', path.join(dist, 'eem-cli-win-x64.exe'));
  add('server (Linux, static)', path.join(dist, 'eem-server-linux-x64'));
  add('command line (Linux, static)', path.join(dist, 'eem-cli-linux-x64'));
  add('server (Linux tar.gz)', path.join(dist, 'eem-server-' + V + '-linux.tar.gz'));
  add('EEM app (Linux tar.gz)', path.join(dist, 'eem-app-' + V + '-linux-x64.tar.gz'));
  add('server (Linux arm64, static)', path.join(dist, 'eem-server-linux-arm64'));
  add('command line (Linux arm64, static)', path.join(dist, 'eem-cli-linux-arm64'));
  add('portable zip', path.join(dist, 'EEM-' + V + '.zip'));
  add('extension DLL', path.join(root, 'build', 'dll', 'EEM_x64.dll'));
  add('addon PBO', path.join(rb.modDir(), 'addons', 'eem.pbo'));
  add('changelog', changelogFile);

  summary(false);
  console.log('');
  console.log(bold('Artefacts') + dim('  (SHA-256, first 16 hex; full sums in dist/SHA256SUMS and the zip .sha256)'));
  const w0 = Math.max(...rows.map((r) => r[0].length)), w1 = Math.max(...rows.map((r) => r[1].length));
  for (const r of rows) console.log('  ' + r[0].padEnd(w0) + '  ' + r[1].padEnd(w1) + '  ' + human(r[2]).padStart(9) + '  ' + dim(r[3].slice(0, 16)));
  for (const [d, label] of [['@EEM-workshop', 'Workshop (lean)'], ['@EEM-workshop-full', 'Workshop (full)']]) {
    const f = path.join(wsDir, d);
    if (fs.existsSync(f)) {
      let n = 0; (function walk(x) { for (const e of fs.readdirSync(x, { withFileTypes: true })) { const p = path.join(x, e.name); if (e.isDirectory()) walk(p); else n += fs.statSync(p).size; } })(f);
      console.log('  ' + label.padEnd(w0) + '  ' + (rel(f) + '/').padEnd(w1) + '  ' + human(n).padStart(9) + '  ' + dim('folder'));
    }
  }
  console.log('');
  const total = fmt(Date.now() - T0);
  console.log(green(bold('Release ' + V + ' done in ' + total)) + (verifyNote ? dim('  (' + verifyNote + ')') : yellow('  (NOT verified: --skip-verify)')));
  console.log(dim('Release folder: ' + rel(path.join(distDir, 'release', 'EEM-' + V)) + '/   Upload the Workshop folder with the Arma 3 Publisher: docs/dev/release.md'));
  // The GitHub release: the app's Help > Updates replaces a local @EEM only from EEM-<v>.zip, and only with a
  // SHA-256 it can find for it (GitHub's digest, EEM-<v>.zip.sha256 or SHA256SUMS). Upload all of them.
  // The site's download buttons point at the release too (releases/latest/download/<name>): the installer and the
  // Linux packages go up with the zips, or those buttons lead nowhere. A package this run did not build is left out.
  const ghNeed = ['EEM-' + V + '-all.zip', 'EEM-' + V + '-all.zip.sha256', 'EEM-' + V + '.zip', 'EEM-' + V + '.zip.sha256', 'SHA256SUMS'];
  const ghMore = ['EEM-' + V + '-installer.exe', 'EEM-' + V + '-setup.exe', 'EEM-' + V + '.msi', 'eem-server-' + V + '-linux.tar.gz', 'eem-app-' + V + '-linux-x64.tar.gz']
    .filter((n) => fs.existsSync(path.join(distDir, n)));
  const gh = ghNeed.concat(ghMore);
  const ghMissing = ghNeed.filter((n) => !fs.existsSync(path.join(distDir, n)));
  console.log(dim('GitHub release: upload ' + gh.map((n) => rel(path.join(distDir, n))).join(', ')) + (ghMissing.length ? yellow('  (missing: ' + ghMissing.join(', ') + ')') : ''));

  if (has('--open')) {
    const f = path.join(distDir, 'release');
    if (process.platform === 'win32') spawnSync('explorer.exe', [f], { windowsHide: false });
    else spawnSync(process.platform === 'darwin' ? 'open' : 'xdg-open', [f]);
  }
})().catch((e) => { console.error(red('release crashed: ') + (e && e.stack || e)); process.exit(1); });
