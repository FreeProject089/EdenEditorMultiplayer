'use strict';
// Run what tools/build_all.cjs built. Never touches the real Arma folder or Program Files.
//   node tools/verify_dist.cjs [--wsl] [--dist DIR]
//
//  1. eem-server-win-x64.exe: start, GET /v1/health, stop
//  2. NSIS setup: silent install to a temp folder with a FAKE Arma folder (/ARMA=), check the files,
//     check the installed app's version, run the installed eem-server.exe (health) and cli\eem.exe status,
//     and EEM.exe --eem-server (the app's pass-through to the server beside it), uninstall, check it is gone
//  3. MSI: administrative image (msiexec /a, no elevation), check the files
//  4. --wsl: eem-server-linux-x64 and the tar.gz (start.sh) under WSL, temp files removed
// The installers ask for administrator rights; the test runs them with RunAsInvoker, so registry and
// Start menu writes (HKLM, ProgramData) are skipped by Windows. Files are what is checked.
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const http = require('node:http');
const { spawn, spawnSync } = require('node:child_process');
const rb = require('./lib/rust_bins.cjs');
const { exeVersionString } = require('./workshop.cjs');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const dist = path.resolve(args.includes('--dist') ? args[args.indexOf('--dist') + 1] : path.join(root, 'dist'));
const VJ = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
const V = VJ.addon;
let failed = 0;
const pass = (m) => console.log('PASS  ' + m);
const fail = (m) => { failed++; console.error('FAIL  ' + m); };
const check = (c, m) => (c ? pass(m) : fail(m));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function get(port, p) {
  return new Promise((res) => http.get({ host: '127.0.0.1', port, path: p, timeout: 2000 }, (r) => {
    let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res({ status: r.statusCode, body: b }));
  }).on('error', () => res(null)));
}
const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitFor(port, p, tries = 40) { for (let i = 0; i < tries; i++) { const r = await get(port, p); if (r) return r; await sleep(250); } return null; }
function killTree(child) { if (child.pid) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); }
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

async function runServerExe(exe, label, extra, cli) {
  if (!fs.existsSync(exe)) { fail(label + ': ' + exe + ' is missing'); return; }
  const port = await freePort();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-vd-'));
  // EEM_HOME in temp: never the real %LOCALAPPDATA%\EEM\admin.token.
  const child = spawn(exe, (extra || []).concat(['--port', String(port), '--bind', '127.0.0.1', '--data', data]), { stdio: 'ignore', windowsHide: true, env: Object.assign({}, process.env, { EEM_HOME: data }) });
  const r = await waitFor(port, '/v1/health');
  let j = null; try { j = r && JSON.parse(r.body); } catch (_) { /* not json */ }
  check(r && r.status === 200 && j && j.ok === true, label + ': /v1/health ok (serverVersion ' + (j && j.serverVersion) + ')');
  if (cli) {
    const st = spawnSync(cli, ['status', '--server', 'http://127.0.0.1:' + port], { encoding: 'utf8', timeout: 20000, windowsHide: true, env: Object.assign({}, process.env, { EEM_HOME: data }) });
    check(st.status === 0, label + ': cli\\eem.exe status answers (exit ' + st.status + ')');
  }
  killTree(child); await sleep(500);
  check((await get(port, '/v1/health')) === null, label + ': stopped');
  fs.rmSync(data, { recursive: true, force: true });
}

/** HKLM\Software\EEM ArmaDir (64-bit view) -> {ok:true, value} ('' = no such value) or {ok:false, why}.
 *  run is spawnSync (a stub in tools/verify_dist.test.cjs). Only reg's own "not found" (exit 1, nothing on
 *  stdout) reads as absent; every other answer is an error, so the caller refuses to uninstall anything. */
function registryArmaDir(run) {
  let q;
  try { q = run('reg', ['query', 'HKLM\\Software\\EEM', '/v', 'ArmaDir', '/reg:64'], { encoding: 'utf8', timeout: 15000, windowsHide: true }); }
  catch (e) { return { ok: false, why: 'reg query threw: ' + (e && e.message) }; }
  if (!q || q.error) return { ok: false, why: 'reg query did not run' + (q && q.error ? ': ' + q.error.message : '') };
  if (q.status === 0) {
    const m = /ArmaDir\s+REG_(?:EXPAND_)?SZ\s+(.+)/.exec(q.stdout || '');
    return m && m[1].trim() ? { ok: true, value: m[1].trim() } : { ok: false, why: 'reg query exit 0 without a readable ArmaDir line' };
  }
  if (q.status === 1 && !String(q.stdout || '').trim()) return { ok: true, value: '' };
  return { ok: false, why: 'reg query exit ' + q.status + (q.signal ? ' (' + q.signal + ')' : '') };
}
exports.registryArmaDir = registryArmaDir;

if (require.main === module) (async () => {
  const need = ['eem-server-win-x64.exe', 'EEM-' + V + '-setup.exe', 'EEM-' + V + '.msi'];
  for (const n of need) if (!fs.existsSync(path.join(dist, n))) fail('missing dist/' + n + ' (run tools/build_all.cjs)');

  // 1. standalone Windows server
  if (fs.existsSync(path.join(dist, 'eem-server-win-x64.exe'))) await runServerExe(path.join(dist, 'eem-server-win-x64.exe'), 'server exe');

  // 2. NSIS
  const setup = path.join(dist, 'EEM-' + V + '-setup.exe');
  // The NSIS uninstaller finds the mod through HKLM\Software\EEM\ArmaDir before the install folder's
  // arma-dir.txt. On a PC with a real NSIS install that key names the REAL Arma folder, and the test's
  // uninstall would remove the real <Arma 3>\@EEM (it did once). So the NSIS part refuses to run there.
  // Fail closed: a reg query that did not run, timed out or said something unreadable counts as
  // "there may be a real install", never as "nothing there" (an empty stdout once read as the latter).
  const reg = registryArmaDir(spawnSync);
  const realArma = reg.ok ? reg.value : '';
  if (fs.existsSync(setup) && !reg.ok) fail('nsis: not run: cannot tell whether HKLM\\Software\\EEM\\ArmaDir names a real Arma folder (' + reg.why + '); the test uninstall could remove its @EEM.');
  if (fs.existsSync(setup) && reg.ok && realArma) fail('nsis: not run: HKLM\\Software\\EEM\\ArmaDir names a real Arma folder (' + realArma + '); the test uninstall would remove its @EEM. Run this on a PC without an NSIS install of EEM.');
  if (fs.existsSync(setup) && reg.ok && !realArma) {
    const t = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-nsis-'));
    const arma = path.join(t, 'arma'), inst = path.join(t, 'inst');
    fs.mkdirSync(arma); fs.writeFileSync(path.join(arma, 'arma3_x64.exe'), '');
    // the setup wants the game's own data too (eem.nsi IsArmaDir), not just an exe of that name
    fs.mkdirSync(path.join(arma, 'dta')); fs.writeFileSync(path.join(arma, 'dta', 'bin.pbo'), ''); fs.mkdirSync(path.join(arma, 'Addons'));
    const env = Object.assign({}, process.env, { __COMPAT_LAYER: 'RunAsInvoker' });
    // /ACCEPT=1 is required with /S (the setup exits 11 without it, having installed nothing).
    const r = spawnSync(setup, ['/S', '/ACCEPT=1', '/ARMA=' + arma, '/D=' + inst], { env, encoding: 'utf8' });
    check(r.status === 0, 'nsis: silent setup exit 0 (exit ' + r.status + ')');
    for (let i = 0; i < 40 && !fs.existsSync(path.join(inst, 'Uninstall EEM.exe')); i++) await sleep(250);
    check(fs.existsSync(path.join(inst, 'EEM.exe')), 'nsis: EEM.exe installed' + (r.error ? ' (' + r.error.message + ')' : ''));
    for (const f of rb.APP_FILES.concat(['build/@EEM/addons/eem.pbo', 'docs/user/first-session.md', 'Uninstall EEM.exe', 'EEM.install'])) {
      check(fs.existsSync(path.join(inst, f)), 'nsis: ' + f);
    }
    for (const f of ['mod.cpp', 'EEM_x64.dll', 'addons/eem.pbo']) check(fs.existsSync(path.join(arma, '@EEM', f)), 'nsis: <Arma>/@EEM/' + f);

    check(!fs.existsSync(path.join(inst, 'runtime')) && !fs.existsSync(path.join(inst, 'launcher')), 'nsis: no 0.6 runtime\\ or launcher\\ folder');
    // the installed app carries this release's version (the extension picks the newest EEM.exe by it)
    if (fs.existsSync(path.join(inst, rb.APP))) check(exeVersionString(fs.readFileSync(path.join(inst, rb.APP)), 'FileVersion') === VJ.launcher, 'nsis: installed EEM.exe FileVersion ' + VJ.launcher);
    // the installed server and command line, then the app's pass-through (what the extension's last fallback runs)
    await runServerExe(path.join(inst, rb.SERVER), 'installed eem-server.exe', [], path.join(inst, rb.CLI_DIR, rb.CLI));
    await runServerExe(path.join(inst, rb.APP), 'installed EEM.exe --eem-server', ['--eem-server']);

    const un = path.join(t, 'un.exe');
    fs.copyFileSync(path.join(inst, 'Uninstall EEM.exe'), un);
    spawnSync(un, ['/S', '_?=' + inst], { env });
    for (let i = 0; i < 40 && fs.existsSync(inst); i++) await sleep(250);
    check(!fs.existsSync(inst), 'nsis: uninstall removed the install folder');
    check(!fs.existsSync(path.join(arma, '@EEM')), 'nsis: uninstall removed <Arma>/@EEM');
    check(fs.existsSync(path.join(arma, 'arma3_x64.exe')), 'nsis: the Arma folder itself is untouched');
    fs.rmSync(t, { recursive: true, force: true });
  }

  // 3. MSI administrative image
  const msi = path.join(dist, 'EEM-' + V + '.msi');
  if (fs.existsSync(msi)) {
    const t = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-msi-'));
    const r = spawnSync('msiexec.exe', ['/a', msi, '/qn', 'TARGETDIR=' + path.join(t, 'img')], { encoding: 'utf8' });
    check(r.status === 0, 'msi: administrative image extracted (exit ' + r.status + ')');
    const files = fs.existsSync(path.join(t, 'img')) ? walk(path.join(t, 'img')).map((f) => path.relative(path.join(t, 'img'), f).split(path.sep).join('/')) : [];
    for (const f of rb.APP_FILES.map((x) => 'PFiles64/EEM/' + x).concat(['PFiles64/EEM/build/@EEM/addons/eem.pbo', '@EEM/mod.cpp', '@EEM/EEM_x64.dll', '@EEM/addons/eem.pbo'])) {
      check(files.includes(f), 'msi: ' + f);
    }
    fs.rmSync(t, { recursive: true, force: true });
  }

  // 4. Linux under WSL
  if (args.includes('--wsl')) {
    const lin = path.join(dist, 'eem-server-linux-x64'), tgz = path.join(dist, 'eem-server-' + V + '-linux.tar.gz');
    const wp = (p) => '/mnt/' + p[0].toLowerCase() + '/' + p.slice(3).replace(/\\/g, '/');
    const port1 = await freePort(), port2 = await freePort();
    const sh = [
      'set -u', 'W=$(mktemp -d)',
      wp(lin) + ' --port ' + port1 + ' --data $W/d > $W/o1 2>&1 &', 'P=$!', 'sleep 3',
      'echo "BIN:$(curl -s http://127.0.0.1:' + port1 + '/v1/health)"', 'kill $P',
      'mkdir $W/t && tar -xzf ' + wp(tgz) + ' -C $W/t', 'cd $W/t/*',
      'EEM_HOME=$W/home ./start.sh --port ' + port2 + ' > $W/o2 2>&1 &', 'sleep 4',
      'echo "TGZ:$(curl -s http://127.0.0.1:' + port2 + '/v1/health)"', 'echo "EXEC:$(test -x start.sh && echo yes || echo no)"',
      'pkill -f "$W/t" 2>/dev/null', 'sleep 1', 'cd /', 'rm -rf $W', ''].join('\n');
    const f = path.join(os.tmpdir(), 'eem-verify-wsl.sh');
    fs.writeFileSync(f, sh);
    const r = spawnSync('wsl.exe', ['-e', 'sh', wp(f)], { encoding: 'utf8' });
    fs.rmSync(f, { force: true });
    const out = (r.stdout || '').replace(/\0/g, '');
    check(/BIN:\{"ok":true/.test(out), 'wsl: eem-server-linux-x64 answers /v1/health');
    check(/TGZ:\{"ok":true/.test(out), 'wsl: tar.gz start.sh answers /v1/health (dedicated mode)');
    check(/EXEC:yes/.test(out), 'wsl: start.sh keeps its executable bit in the tar.gz');
    if (r.status !== 0) console.log(out + (r.stderr || ''));
  }

  console.log(failed ? '\nVERIFY FAILED (' + failed + ')' : '\nVERIFY OK');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
