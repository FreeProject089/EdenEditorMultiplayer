'use strict';
// The release pipeline, start to finish. BUILD_RELEASE.bat is a thin wrapper around this file.
//
//   node tools/build_release.cjs [options]
//
//   --version x.y.z   bump addon/server/launcher in version.json (and regenerate the constants) first
//   --skip-dll        keep build/dll/EEM_x64.dll (do not rebuild the extension with MSVC)
//   --skip-pack       keep build/@EEM (do not run tools/pack_pbo.py)
//   --skip-installers shorthand for --skip-nsis --skip-msi
//   --skip-nsis  --skip-msi  --skip-bi  --skip-linux  --skip-win  --skip-zip     passed to tools/build_all.cjs
//                     (bi = the BetterInstaller setup, dist/EEM-<v>-installer.exe; first build needs git + Rust/cargo)
//   --skip-tauri      keep dist/tauri (do not rebuild the Tauri desktop app: first build needs Rust + cargo-tauri, see docs/LAUNCHER.md)
//   --sea-app         ship the old Node single executable EEM.exe instead of the Tauri app (fallback; implies --skip-tauri)
//   --skip-workshop   do not assemble build/@EEM-workshop (lean) and build/@EEM-workshop-full
//   --skip-verify     do not run tools/verify_release.cjs (the install/uninstall + WSL checks)
//   --no-wsl          verify without the Linux/WSL part
//   --fast            keep what is in dist/ and only assemble + verify (implies the skips above)
//   --open            open the output folder when done
//   --allow-missing-notes  warn instead of failing when docs/releases/v<version>.md / .fr.md are missing
//   --no-color        plain text (also: NO_COLOR=1)
//
// Output: dist/release/EEM-<v>/   dist/EEM-<v>-all.zip (+ .sha256)   dist/CHANGELOG-<v>.md
//         build/@EEM-workshop (lean, upload this)   build/@EEM-workshop-full (with bin/EEM.exe)
// Nothing is signed, committed, tagged or published.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const argOf = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const color = !has('--no-color') && !process.env.NO_COLOR && (process.stdout.isTTY || process.env.FORCE_COLOR);
const C = (code, s) => (color ? '\x1b[' + code + 'm' + s + '\x1b[0m' : s);
const green = (s) => C('32', s), red = (s) => C('31', s), yellow = (s) => C('33', s), dim = (s) => C('2', s), bold = (s) => C('1', s), cyan = (s) => C('36', s);

const fast = has('--fast');
const skip = new Set();
for (const a of args) { const m = /^--skip-(\w+)$/.exec(a); if (m) skip.add(m[1]); }
if (has('--skip-installers')) { skip.add('nsis'); skip.add('msi'); skip.add('bi'); }
if (has('--skip')) for (const x of String(argOf('--skip') || '').split(',').filter(Boolean)) skip.add(x); // old syntax
if (has('--no-pack')) skip.add('pack');
if (fast) for (const x of ['dll', 'pack', 'tauri', 'build', 'workshop']) skip.add(x);

const steps = []; // { name, ms, status, note }
const T0 = Date.now();
const fmt = (ms) => (ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s');
const hr = () => console.log(dim('-'.repeat(78)));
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

// Every version needs docs/releases/v<V>.md and .fr.md (AGENTS.md section 8). Missing = the release stops,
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

  // ---- 1. preflight: every tool this run needs, checked BEFORE any work starts
  await step('Check the build tools', null, () => {
    const missing = [];
    const nodeV = process.versions.node.split('.').map(Number);
    if (nodeV[0] < 22 || (nodeV[0] === 22 && nodeV[1] < 18)) missing.push('Node.js >= 22.18 (this is ' + process.versions.node + '): https://nodejs.org (type stripping + single executables)');
    const py = skip.has('pack') ? 'skipped' : pythonCmd();
    if (!py) missing.push('Python 3 on PATH (tools/pack_pbo.py builds the PBO): winget install Python.Python.3.12');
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
    }
    if (missing.length) throw err('Missing prerequisites:\n- ' + missing.join('\n- '), []);
    if (notes.length) console.log('\n  ' + yellow(notes.join('\n  ')));
    return 'node ' + process.versions.node + (py && py !== 'skipped' ? ', ' + py : '');
  });

  // ---- 2. version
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

  // ---- 3. extension DLL
  await step('Build the extension (EEM_x64.dll)', 'dll', () => {
    const r = sh('cmd', ['/c', path.join('extension', 'build.bat')]);
    if (!r.ok) throw err('extension/build.bat failed:\n' + tail(r.out), ['Visual Studio C++ build tools (see above)']);
    return human(fs.statSync(path.join(root, 'build', 'dll', 'EEM_x64.dll')).size);
  });

  // ---- 4. PBO + mod folder
  await step('Pack the addon (build/@EEM)', 'pack', () => {
    const py = pythonCmd();
    const r = sh(py, [path.join('tools', 'pack_pbo.py')]);
    if (!r.ok) throw err('tools/pack_pbo.py failed:\n' + tail(r.out));
    return human(fs.statSync(path.join(root, 'build', '@EEM', 'addons', 'eem.pbo')).size) + ' pbo';
  });

  // ---- 4b. the Tauri desktop app (shell + official node.exe sidecar)
  await step('Build the Tauri desktop app', 'tauri', () => {
    if (has('--sea-app')) return 'skipped: --sea-app ships the Node single executable';
    const r = sh(process.execPath, [path.join('tools', 'build_tauri.cjs')], { timeout: 3600000 });
    if (!r.ok) throw err('tools/build_tauri.cjs failed:' + String.fromCharCode(10) + tail(r.out, 25), ['Rust (rustup.rs), cargo install tauri-cli --locked, and the low-memory settings are applied automatically', 'or --skip-tauri to reuse dist/tauri, or --sea-app for the old exe']);
    return human(fs.statSync(path.join(root, 'dist', 'tauri', 'EEM.exe')).size) + ' shell';
  });

  // ---- 5. executables + installers + zip
  await step('Build executables and installers', 'build', () => {
    const a = [path.join('tools', 'build_all.cjs'), '--no-pack'];
    const sk = ['nsis', 'msi', 'bi', 'linux', 'win', 'zip'].filter((k) => skip.has(k));
    if (sk.length) a.push('--skip', sk.join(','));
    if (has('--sea-app')) a.push('--sea-app');
    const r = sh(process.execPath, a);
    if (!r.ok) {
      const miss = r.out.split(/\r?\n/).filter((l) => /MISSING|NOT BUILT|^\s+- /.test(l));
      throw err('tools/build_all.cjs reported problems:\n' + (miss.length ? miss.join('\n') : tail(r.out)),
        ['NSIS 3: winget install NSIS.NSIS (or --skip-nsis)', 'WiX 4+: dotnet tool install --global wix (or --skip-msi)', 'Internet once, to fetch postject and the Linux node binary into ~/.eem-tools (or --skip-linux)']);
    }
    return 'dist/';
  });

  // ---- 6. Workshop folders
  await step('Assemble the Workshop folders', 'workshop', () => {
    const w = require('./workshop.cjs');
    const lean = w.assemble({ full: false });
    let note = '@EEM-workshop ' + human(lean.bytes);
    if (fs.existsSync(path.join(root, 'dist', 'EEM-win-x64.exe'))) { const full = w.assemble({ full: true }); note += ', @EEM-workshop-full ' + human(full.bytes); }
    else note += ' (no EEM.exe in dist: the full folder was not built)';
    return note;
  });

  // ---- 7. changelog
  let changelogFile = '';
// GitHub turns a bare "@name" in release notes into a user mention and lists that account as a
// contributor ("@EEM" credited a stranger called eem). Code-quote every @word outside backticks.
function mdSafe(s) {
  return s.split('`').map((part, i) => (i % 2 ? part : part.replace(/(^|[^\w`])@([\w-]+)/g, '$1`@$2`'))).join('`');
}
  await step('Generate the changelog', null, () => {
    // A fresh clone has no tags, so "since last tag" would silently fall back to the last 200 commits.
    // Best effort: offline, no remote or a slow network must not fail the release.
    sh('git', ['fetch', '--tags', '--quiet']);
    const last = git(['describe', '--tags', '--abbrev=0']);
    const range = last ? [last + '..HEAD'] : ['-n', '200'];
    const log = git(['log', '--no-merges', '--pretty=format:%h\t%s', ...range]);
    if (log === null) return 'git not available: no changelog';
    const lines = log.split('\n').filter(Boolean).map((l) => { const [h, ...s] = l.split('\t'); return '- ' + mdSafe(s.join('\t')) + ' (`' + h + '`)'; });
    changelogFile = path.join(root, 'dist', 'CHANGELOG-' + V + '.md');
    fs.mkdirSync(path.dirname(changelogFile), { recursive: true });
    fs.writeFileSync(changelogFile, '# EEM ' + V + '\n\n' + (last ? 'Changes since `' + last + '`:' : 'Last ' + lines.length + ' commits (no tag yet):') + '\n\n' + (lines.join('\n') || '- no changes') + '\n');
    return lines.length + ' commit(s) since ' + (last || 'the start');
  });

  // ---- 8. assemble the release folder and zip
  await step('Assemble the release folder and zip', null, () => {
    const r = sh(process.execPath, [path.join('tools', 'release_all.cjs')]);
    if (!r.ok) throw err('tools/release_all.cjs failed:\n' + tail(r.out), ['Run without --fast / --skip-* so every installer exists, or see the message above']);
    return 'dist/EEM-' + V + '-all.zip';
  });

  // ---- 9. verify
  let verifyNote = '';
  await step('Verify the release', 'verify', () => {
    const r = sh(process.execPath, [path.join('tools', 'verify_release.cjs'), '--install'].concat(has('--no-wsl') ? [] : ['--wsl']), { timeout: 600000 });
    const pass = (r.out.match(/^PASS /gm) || []).length, skp = (r.out.match(/^SKIP /gm) || []).length;
    const bad = r.out.split(/\r?\n/).filter((l) => /^FAIL /.test(l));
    if (!r.ok || bad.length) throw err('tools/verify_release.cjs: ' + bad.length + ' check(s) failed\n' + (bad.join('\n') || tail(r.out)));
    verifyNote = pass + ' checks passed' + (skp ? ', ' + skp + ' skipped' : '');
    return verifyNote;
  });

  // ---- 10. artefacts table
  await step('Summarise the artefacts', null, () => 'below');
  const rows = [];
  const dist = path.join(root, 'dist');
  const add = (label, f) => { if (fs.existsSync(f) && fs.statSync(f).isFile()) rows.push([label, path.relative(root, f).split(path.sep).join('/'), fs.statSync(f).size, sha256(f)]); };
  add('release zip', path.join(dist, 'EEM-' + V + '-all.zip'));
  add('Windows installer (BetterInstaller)', path.join(dist, 'EEM-' + V + '-installer.exe'));
  add('Windows setup (NSIS)', path.join(dist, 'EEM-' + V + '-setup.exe'));
  add('Windows MSI', path.join(dist, 'EEM-' + V + '.msi'));
  add('EEM app installer (Tauri NSIS)', path.join(dist, 'EEM-' + V + '-app-setup.exe'));
  add('EEM app portable (zip)', path.join(dist, 'EEM-' + V + '-app-portable.zip'));
  add('EEM app shell (Tauri EEM.exe)', path.join(dist, 'EEM-win-x64.exe'));
  add('server (Windows)', path.join(dist, 'eem-server-win-x64.exe'));
  add('server (Linux)', path.join(dist, 'eem-server-linux-x64'));
  add('EEM app (Linux)', path.join(dist, 'eem-linux-x64'));
  add('server (Linux tar.gz)', path.join(dist, 'eem-server-' + V + '-linux.tar.gz'));
  add('tester zip', path.join(dist, 'EEM-' + V + '.zip'));
  add('extension DLL', path.join(root, 'build', 'dll', 'EEM_x64.dll'));
  add('addon PBO', path.join(root, 'build', '@EEM', 'addons', 'eem.pbo'));
  add('changelog', changelogFile);

  summary(false);
  console.log('');
  console.log(bold('Artefacts') + dim('  (SHA-256, first 16 hex; full sums in dist/SHA256SUMS and the zip .sha256)'));
  const w0 = Math.max(...rows.map((r) => r[0].length)), w1 = Math.max(...rows.map((r) => r[1].length));
  for (const r of rows) console.log('  ' + r[0].padEnd(w0) + '  ' + r[1].padEnd(w1) + '  ' + human(r[2]).padStart(9) + '  ' + dim(r[3].slice(0, 16)));
  for (const [d, label] of [['@EEM-workshop', 'Workshop (lean)'], ['@EEM-workshop-full', 'Workshop (full)']]) {
    const f = path.join(root, 'build', d);
    if (fs.existsSync(f)) {
      let n = 0; (function walk(x) { for (const e of fs.readdirSync(x, { withFileTypes: true })) { const p = path.join(x, e.name); if (e.isDirectory()) walk(p); else n += fs.statSync(p).size; } })(f);
      console.log('  ' + label.padEnd(w0) + '  ' + ('build/' + d + '/').padEnd(w1) + '  ' + human(n).padStart(9) + '  ' + dim('folder'));
    }
  }
  console.log('');
  const total = fmt(Date.now() - T0);
  console.log(green(bold('Release ' + V + ' done in ' + total)) + (verifyNote ? dim('  (' + verifyNote + ')') : yellow('  (NOT verified: --skip-verify)')));
  console.log(dim('Release folder: dist/release/EEM-' + V + '/   Upload the Workshop folder with the Arma 3 Publisher: docs/WORKSHOP.md'));

  if (has('--open')) {
    const f = path.join(root, 'dist', 'release');
    if (process.platform === 'win32') spawnSync('explorer.exe', [f], { windowsHide: false });
    else spawnSync(process.platform === 'darwin' ? 'open' : 'xdg-open', [f]);
  }
})().catch((e) => { console.error(red('release crashed: ') + (e && e.stack || e)); process.exit(1); });
