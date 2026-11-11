'use strict';
// Build the EEM desktop app: the Tauri v2 shell in app/ plus its sidecar (official node + the JS bundle).
//
//   node tools/build_tauri.cjs [--no-installer] [--skip-cargo] [--keep-stage]
//
// Output (dist/ is not committed):
//   dist/tauri/EEM.exe, runtime/node.exe, eem-launcher.js, launcher/, build/@EEM, docs/   the app folder (portable)
//   dist/EEM-<v>-app-setup.exe                                                           Tauri NSIS installer (WebView2 bootstrapper)
//   dist/EEM-<v>-app-portable.zip                                                        the app folder, zipped
//
// Why a sidecar made of an OFFICIAL node.exe plus a plain JS file: the previous EEM.exe was a Node
// single executable, node.exe rewritten by postject (its OpenJS signature no longer valid). A copy of the
// unmodified node.exe keeps its signature, and the JS bundle is data. Zero npm package is added: the
// front-end is the existing launcher/src/ui, there is no npm build. The Rust side needs `cargo install
// tauri-cli` (user profile) and the low-memory environment of tools/lib/bi_env.cjs.
// Nothing is signed, committed or published.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { bundle } = require('./lib/bundle.cjs');
const biEnv = require('./lib/bi_env.cjs');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const appDir = path.join(root, 'app');
const stage = path.join(appDir, 'stage');
const dist = path.join(root, 'dist');
const ver = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
const V = ver.addon;
const win = process.platform === 'win32';
const say = (m) => console.log('[build_tauri] ' + m);
function fail(m) { console.error('[build_tauri] FAILED: ' + m); process.exit(1); }

const junk = (s, e) => !/^(node_modules|data|\.git)$/.test(e.name) && !/\.(log|pem|bikey|bisign|tmp)$/i.test(e.name) && e.name !== 'admin.token';
function copyTree(src, dst, keep) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (keep && !keep(s, e)) continue;
    if (e.isDirectory()) copyTree(s, d, keep); else fs.copyFileSync(s, d);
  }
}

/** Keep app/Cargo.toml and app/tauri.conf.json in step with version.json (the shell compares its version with the launcher's). */
function syncVersions() {
  const ct = path.join(appDir, 'Cargo.toml');
  let c = fs.readFileSync(ct, 'utf8');
  c = c.replace(/^version = "[^"]*"/m, 'version = "' + V + '"');
  fs.writeFileSync(ct, c);
  const tc = path.join(appDir, 'tauri.conf.json');
  const j = JSON.parse(fs.readFileSync(tc, 'utf8'));
  j.version = V;
  fs.writeFileSync(tc, JSON.stringify(j, null, 2) + '\n');
}

function stageSidecar() {
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(path.join(stage, 'runtime'), { recursive: true });
  // The launcher and the server in one plain JS file, __dirname-relative, so ui/, docs/ and build/@EEM sit next to it.
  const multi = bundle({
    root,
    apps: { server: 'server/src/index.ts', launcher: 'launcher/src/index.ts' },
    baseExpr: '__dirname',
    dispatch: "globalThis.__EEM_BUNDLE_FILE = __filename;\n" +
      "const __i = process.argv.indexOf('--eem-server');\n" +
      "if (__i >= 0) { process.argv.splice(__i, 1); __eem_run(__eem_apps.server); } else { __eem_run(__eem_apps.launcher); }"
  });
  fs.writeFileSync(path.join(stage, 'eem-launcher.js'), multi.code);
  say('bundled launcher+server: ' + multi.modules.length + ' modules');
  // The official runtime, byte for byte (the build machine's node: the same one that type-stripped the sources).
  const node = process.execPath;
  fs.copyFileSync(node, path.join(stage, 'runtime', win ? 'node.exe' : 'node'));
  fs.writeFileSync(path.join(stage, 'runtime', 'README.txt'), 'The unmodified Node.js ' + process.version + ' runtime (' + (win ? 'node.exe, Authenticode-signed by the OpenJS Foundation' : 'node') + ').\nIt runs eem-launcher.js, the EEM launcher and server. https://nodejs.org\n');
  copyTree(path.join(root, 'launcher', 'src', 'ui'), path.join(stage, 'launcher', 'src', 'ui'), junk);
  fs.copyFileSync(path.join(root, 'launcher', 'src', 'i18n.js'), path.join(stage, 'launcher', 'src', 'i18n.js'));
  if (!fs.existsSync(path.join(root, 'build', '@EEM', 'mod.cpp'))) fail('build/@EEM is missing: python tools/pack_pbo.py first');
  copyTree(path.join(root, 'build', '@EEM'), path.join(stage, 'build', '@EEM'), junk);
  fs.mkdirSync(path.join(stage, 'docs'), { recursive: true });
  for (const f of fs.readdirSync(path.join(root, 'docs'))) if (f.endsWith('.md')) fs.copyFileSync(path.join(root, 'docs', f), path.join(stage, 'docs', f));
  fs.copyFileSync(path.join(root, 'version.json'), path.join(stage, 'version.json'));
  // The tunnel pin (cloudflared.json) is read by launcher/src/index.ts from <base>/setup (base = the stage); without it the
  // Tauri build could never offer the cloudflared download.
  fs.mkdirSync(path.join(stage, 'setup'), { recursive: true });
  fs.copyFileSync(path.join(root, 'installer', 'bi', 'setup', 'cloudflared.json'), path.join(stage, 'setup', 'cloudflared.json'));
}

function cargoCmd() {
  const list = spawnSync('rustup', ['toolchain', 'list'], { encoding: 'utf8' });
  const tc = biEnv.pickToolchain(process.env, list.stdout || '', null);
  return { tc, env: Object.assign({}, biEnv.lowMemEnv(process.env), process.env) };
}

function runTauri() {
  const have = spawnSync('cargo', ['tauri', '--version'], { encoding: 'utf8' });
  if (have.status !== 0) fail('cargo-tauri is missing: cargo install tauri-cli --locked (installs into your user profile; no npm involved)');
  const { tc, env } = cargoCmd();
  // resources: the staged tree, one entry per top-level item (source relative to app/)
  const resources = {};
  for (const n of fs.readdirSync(stage)) resources['stage/' + n] = fs.statSync(path.join(stage, n)).isDirectory() ? n + '/' : n;
  const cfg = { bundle: { resources } };
  const a = [].concat(tc, ['tauri', 'build', '--config', JSON.stringify(cfg)], has('--no-installer') ? ['--no-bundle'] : ['--bundles', 'nsis']);
  say('cargo ' + a.join(' ').slice(0, 80) + ' ... (low-memory: ' + ['CARGO_BUILD_JOBS', 'CARGO_PROFILE_RELEASE_LTO', 'CARGO_PROFILE_RELEASE_CODEGEN_UNITS'].map((k) => k + '=' + env[k]).join(' ') + ')');
  const r = spawnSync('cargo', a, { cwd: appDir, env, stdio: 'inherit' });
  if (r.status !== 0) fail('cargo tauri build failed.' + (biEnv.failureHint('') || ' On out-of-memory close other programs and retry.'));
}

function assemble() {
  const rel = path.join(appDir, 'target', 'release', win ? 'eem-app.exe' : 'eem-app');
  if (!fs.existsSync(rel)) fail('no ' + rel);
  const out = path.join(dist, 'tauri');
  fs.rmSync(out, { recursive: true, force: true });
  copyTree(stage, out);
  fs.copyFileSync(rel, path.join(out, win ? 'EEM.exe' : 'eem'));
  say('app folder: ' + out);
  const res = [['dist/tauri/' + (win ? 'EEM.exe' : 'eem'), fs.statSync(path.join(out, win ? 'EEM.exe' : 'eem')).size]];
  if (win) {
    const bdir = path.join(appDir, 'target', 'release', 'bundle', 'nsis');
    // The bundle dir keeps the setups of earlier versions: take THIS version's, never the first one listed
    // (0.4.3 and the first 0.4.5 build shipped the 0.4.2 setup that way).
    const setup = fs.existsSync(bdir) ? fs.readdirSync(bdir).find((f) => /-setup\.exe$/.test(f) && f.includes('_' + V + '_')) : null;
    if (setup) { const d = path.join(dist, 'EEM-' + V + '-app-setup.exe'); fs.copyFileSync(path.join(bdir, setup), d); res.push([path.relative(root, d), fs.statSync(d).size]); }
    else if (!has('--no-installer')) fail('tauri produced no NSIS setup in ' + bdir);
    const z = path.join(dist, 'EEM-' + V + '-app-portable.zip');
    fs.rmSync(z, { force: true });
    const t = spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Compress-Archive -Path "' + out + '\*" -DestinationPath "' + z + '" -CompressionLevel Optimal'], { encoding: 'utf8' });
    if (t.status === 0) res.push([path.relative(root, z), fs.statSync(z).size]); else say('zip skipped: ' + (t.stderr || t.error));
  }
  for (const [n, s] of res) say('ok  ' + n + '  ' + (s / 1048576).toFixed(1) + ' MB');
}

syncVersions();
if (!has('--skip-cargo')) { stageSidecar(); runTauri(); } else if (!fs.existsSync(stage)) stageSidecar();
assemble();
if (!has('--keep-stage')) { /* the stage is the Tauri resource source and is gitignored: kept for --skip-cargo reruns */ }
say('done (unsigned; nothing committed or published)');
