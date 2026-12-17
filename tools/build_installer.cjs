'use strict';
// Builds dist/EEM-<version>-installer.exe with BetterInstaller (https://github.com/FreeProject089/BetterInstaller).
//
//   node tools/build_installer.cjs [--stage DIR] [--out DIR] [--rebuild-engine]
//
// Build-time only; nothing is added to the runtime. BetterInstaller is a Rust program: it is cloned
// (read-only, https) and built once with cargo into ~/.eem-tools/BetterInstaller, and the two
// binaries it needs (bpkg.exe, betterinstaller.exe) are kept there. Override with BETTERINSTALLER_HOME
// (a built checkout) or BPKG / BETTERINSTALLER_EXE (explicit paths).
//
// Pipeline: payload folder -> `bpkg pack` -> `bpkg build` (stamps config + payload into the engine exe).
// Unsigned on purpose (no `bpkg sign`, no key): the installer says "Unsigned package". Nothing is
// committed, signed or published.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const tools = require('./lib/tools.cjs');
const legal = require('./lib/legal.cjs');
const biEnv = require('./lib/bi_env.cjs');
const rb = require('./lib/rust_bins.cjs');
const ship = require('./lib/ship_filter.cjs');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const argOf = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const ver = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
const V = ver.addon;
const dist = path.resolve(argOf('--out') || path.join(root, 'dist'));
const say = (m) => console.log('[build_installer] ' + m);

function fail(m) { console.error('[build_installer] ' + m); process.exit(1); }
function run(cmd, a, o) { return spawnSync(cmd, a, Object.assign({ encoding: 'utf8', maxBuffer: 64 << 20 }, o || {})); }

/** bpkg.exe + betterinstaller.exe, building BetterInstaller with cargo when they are not there yet. */
function engine() {
  const home = process.env.BETTERINSTALLER_HOME || path.join(tools.cacheDir, 'BetterInstaller');
  const rel = path.join(home, 'target', 'release');
  const bpkg = process.env.BPKG || path.join(rel, 'bpkg.exe');
  const inst = process.env.BETTERINSTALLER_EXE || path.join(rel, 'betterinstaller.exe');
  // The exe icon is compiled INTO the engine (BI_ICON), so a cached engine only counts if it was built with this icon.
  const icon = path.join(root, 'assets', 'icon', 'eem.ico');
  const iconSha = require('node:crypto').createHash('sha256').update(fs.readFileSync(icon)).digest('hex');
  const stamp = path.join(rel, '.eem-icon');
  const stamped = fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8').trim() === iconSha;
  if (fs.existsSync(bpkg) && fs.existsSync(inst) && stamped && !args.includes('--rebuild-engine')) return { bpkg, inst };
  if (!fs.existsSync(path.join(home, 'Cargo.toml'))) {
    say('cloning BetterInstaller into ' + home);
    const c = run('git', ['clone', '--depth', '1', 'https://github.com/FreeProject089/BetterInstaller.git', home], { stdio: 'inherit' });
    if (c.status !== 0) fail('git clone failed. Clone https://github.com/FreeProject089/BetterInstaller there by hand, or set BETTERINSTALLER_HOME.');
  }
  if (run('cargo', ['--version']).status !== 0) fail('cargo not found. Install Rust for the current user: https://rustup.rs (rustup-init.exe), then run this again. BetterInstaller needs the MSVC build tools (already needed for EEM_x64.dll).');
  say('building BetterInstaller with cargo (first time only, several minutes, needs about 4 GB of free RAM)');
  // Toolchain: EEM_BI_TOOLCHAIN wins; else the newest installed rustup toolchain that runs (rustc 1.96 crashes on i-slint-compiler).
  const rl = run('rustup', ['toolchain', 'list']);
  const tc = biEnv.pickToolchain(process.env, rl.error ? '' : rl.stdout, (v) => run('cargo', ['+' + v, '--version']).status === 0);
  // Low-memory env (one job, no LTO, 16 codegen units; see tools/lib/bi_env.cjs). EEM_BI_FULL_BUILD=1 keeps cargo's defaults.
  const env = biEnv.cargoEnv(process.env, icon);
  say('cargo ' + tc.concat(['build', '--release']).join(' ') + ' with ' + Object.keys(biEnv.lowMemEnv(process.env)).map((k) => k + '=' + env[k]).join(' '));
  const b = run('cargo', tc.concat(['build', '--release', '-p', 'bpkg-cli', '-p', 'installer']), { cwd: home, env, stdio: ['inherit', 'inherit', 'pipe'] });
  if (b.stderr) process.stderr.write(b.stderr);
  if (b.status !== 0 || !fs.existsSync(bpkg) || !fs.existsSync(inst)) {
    const hint = biEnv.failureHint(b.stderr);
    fail('cargo build of BetterInstaller failed (see above).' + (hint ? ' HINT: ' + hint : ' On "out of memory" or STATUS_STACK_BUFFER_OVERRUN close other programs and retry.'));
  }
  fs.writeFileSync(stamp, iconSha + '\n');
  return { bpkg, inst };
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d); else if (ship.ok(e.name)) fs.copyFileSync(s, d);
  }
}

function main() {
  // The app folder: the staged install tree of tools/build_all.cjs, else dist/rust/windows (tools/build_rust.cjs).
  const stageApp = path.resolve(argOf('--stage') || path.join(dist, '.stage'), 'app');
  const appDir = rb.checkApp(stageApp).length === 0 ? stageApp : path.join(rb.distDir(dist), 'windows');
  const gone = rb.checkApp(appDir);
  if (gone.length) fail('the app folder is incomplete (' + gone.join(', ') + '): run node tools/build_rust.cjs first');
  const modSrc = rb.modDir();
  if (!fs.existsSync(path.join(modSrc, 'mod.cpp'))) fail('build/@EEM is missing (pack the addon first)');
  const eng = engine();

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-bi-'));
  const payload = path.join(work, 'payload');
  fs.mkdirSync(payload, { recursive: true });
  // EEM.exe, eem-server.exe next to it, cli\eem.exe; setup\cloudflared.json comes with installer/bi/setup below.
  fs.copyFileSync(path.join(appDir, rb.APP), path.join(payload, rb.APP));
  fs.copyFileSync(path.join(appDir, rb.SERVER), path.join(payload, rb.SERVER));
  copyDir(path.join(appDir, rb.CLI_DIR), path.join(payload, rb.CLI_DIR));
  copyDir(modSrc, path.join(payload, 'build', '@EEM'));
  for (const f of fs.readdirSync(path.join(payload, 'build', '@EEM'), { recursive: true })) {
    // The signed copy is the Workshop one (tools/workshop.cjs). Installers and archives ship the mod
    // without its signature files, like tools/release_all.cjs; a private key or a token is an error.
    if (/\.(bikey|bisign)$/i.test(String(f))) { fs.rmSync(path.join(payload, 'build', '@EEM', String(f)), { force: true }); continue; }
    if (/\.(pem|biprivatekey|log)$/i.test(String(f)) || /admin\.token$/.test(String(f))) fail('forbidden file in the mod folder: ' + f);
  }
  fs.mkdirSync(path.join(payload, 'docs'), { recursive: true });
  for (const f of fs.readdirSync(path.join(root, 'docs'))) if (f.endsWith('.md')) fs.copyFileSync(path.join(root, 'docs', f), path.join(payload, 'docs', f));
  for (const f of fs.readdirSync(legal.legalDir)) if (f.endsWith('.md')) { fs.copyFileSync(path.join(legal.legalDir, f), path.join(payload, f)); } // TERMS*.md, PRIVACY*.md at the root: the Terms step reads them there
  fs.mkdirSync(path.join(payload, 'docs', 'legal'), { recursive: true });
  for (const f of fs.readdirSync(legal.legalDir)) if (f.endsWith('.md')) fs.copyFileSync(path.join(legal.legalDir, f), path.join(payload, 'docs', 'legal', f));
  fs.copyFileSync(path.join(root, 'LICENSE'), path.join(payload, 'LICENSE.txt'));
  fs.copyFileSync(path.join(root, 'version.json'), path.join(payload, 'version.json'));
  fs.copyFileSync(path.join(root, 'server-rs', 'packaging', 'eem-server.example.json'), path.join(payload, 'eem-server.example.json'));
  copyDir(path.join(root, 'installer', 'bi', 'setup'), path.join(payload, 'setup'));
  fs.copyFileSync(path.join(root, 'installer', 'kit', 'windows', 'find-arma.ps1'), path.join(payload, 'setup', 'find-arma.ps1'));
  fs.mkdirSync(path.join(payload, 'assets'), { recursive: true });
  for (const f of ['logo.png', 'installer-bg.png']) fs.copyFileSync(path.join(root, 'installer', 'art', f), path.join(payload, 'assets', f));
  copyDir(path.join(root, 'installer', 'bi', 'locales'), path.join(payload, 'installer-locales'));
  fs.writeFileSync(path.join(payload, 'README.txt'), [
    'EEM ' + V + ' (unsigned test build)', '',
    'Start menu > EEM opens the app. The mod is copied to <Arma 3>\\@EEM by setup\\finish-setup.cmd',
    '(the last page of the installer runs it; run it again any time, e.g. after moving Arma).',
    'Host a session: Start menu > EEM Server, or eem-server.exe --host (TCP 8090). Command line: cli\\eem.exe status.',
    'Other PCs on your network: Windows asks "Allow access" the first time you host (click Allow access). Internet: Settings > Network > Download cloudflared, or setup\\get-cloudflared.cmd.',
    'Before uninstalling: setup\\remove-mod.cmd removes <Arma 3>\\@EEM (the uninstaller cannot).',
    'Start Arma WITHOUT BattlEye (the mod is not signed). Never share admin.token.',
    'Legal: TERMS.md, PRIVACY.md (FR: *_FR.md), LICENSE.txt. Template texts, not legal advice.', ''].join('\r\n'));

  const toml = fs.readFileSync(path.join(root, 'installer', 'bi', 'installer.toml'), 'utf8').replace(/@VERSION@/g, V);
  const cfg = path.join(work, 'installer.toml');
  fs.writeFileSync(cfg, toml);

  const pkg = path.join(work, 'eem.bpkg');
  let r = run(eng.bpkg, ['pack', '--root', payload, '--config', cfg, '--out', pkg]);
  if (r.status !== 0) fail('bpkg pack failed:\n' + r.stdout + r.stderr);
  fs.mkdirSync(dist, { recursive: true });
  const out = path.join(dist, 'EEM-' + V + '-installer.exe');
  fs.rmSync(out, { force: true });
  r = run(eng.bpkg, ['build', '--installer', eng.inst, '--config', cfg, '--package', pkg, '--out', out]);
  if (r.status !== 0 || !fs.existsSync(out)) fail('bpkg build failed:\n' + r.stdout + r.stderr);
  fs.rmSync(work, { recursive: true, force: true });
  say('ok       BetterInstaller setup  ' + path.basename(out) + '  ' + fs.statSync(out).size + ' bytes');
}
main();
