'use strict';
// Run what tools/build_all.cjs built. Never touches the real Arma folder or Program Files.
//   node tools/verify_dist.cjs [--wsl] [--dist DIR]
//
//  1. eem-server-win-x64.exe: start, GET /v1/health, stop
//  2. NSIS setup: silent install to a temp folder with a FAKE Arma folder (/ARMA=), check the files,
//     run the installed eem-launcher.exe (UI served, then --eem-server health), uninstall, check it is gone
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

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const dist = path.resolve(args.includes('--dist') ? args[args.indexOf('--dist') + 1] : path.join(root, 'dist'));
const V = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8')).addon;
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

async function runServerExe(exe, label, extra) {
  const port = await freePort();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-vd-'));
  const child = spawn(exe, (extra || []).concat(['--port', String(port), '--data', data]), { stdio: 'ignore', windowsHide: true });
  const r = await waitFor(port, '/v1/health');
  let j = null; try { j = r && JSON.parse(r.body); } catch (_) { /* not json */ }
  check(r && r.status === 200 && j && j.ok === true, label + ': /v1/health ok (serverVersion ' + (j && j.serverVersion) + ')');
  killTree(child); await sleep(500);
  check((await get(port, '/v1/health')) === null, label + ': stopped');
  fs.rmSync(data, { recursive: true, force: true });
}

(async () => {
  const need = ['eem-server-win-x64.exe', 'EEM-' + V + '-setup.exe', 'EEM-' + V + '.msi'];
  for (const n of need) if (!fs.existsSync(path.join(dist, n))) fail('missing dist/' + n + ' (run tools/build_all.cjs)');

  // 1. standalone Windows server
  if (fs.existsSync(path.join(dist, 'eem-server-win-x64.exe'))) await runServerExe(path.join(dist, 'eem-server-win-x64.exe'), 'server exe');

  // 2. NSIS
  const setup = path.join(dist, 'EEM-' + V + '-setup.exe');
  if (fs.existsSync(setup)) {
    const t = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-nsis-'));
    const arma = path.join(t, 'arma'), inst = path.join(t, 'inst');
    fs.mkdirSync(arma); fs.writeFileSync(path.join(arma, 'arma3_x64.exe'), '');
    const env = Object.assign({}, process.env, { __COMPAT_LAYER: 'RunAsInvoker' });
    const r = spawnSync(setup, ['/S', '/ARMA=' + arma, '/D=' + inst], { env, encoding: 'utf8' });
    for (let i = 0; i < 40 && !fs.existsSync(path.join(inst, 'Uninstall EEM.exe')); i++) await sleep(250);
    check(fs.existsSync(path.join(inst, 'eem-launcher.exe')), 'nsis: eem-launcher.exe installed' + (r.error ? ' (' + r.error.message + ')' : ''));
    for (const f of ['eem-server.cmd', 'launcher/src/ui/index.html', 'launcher/src/i18n.js', 'build/@EEM/addons/eem.pbo', 'docs/TESTERS.md', 'Uninstall EEM.exe']) {
      check(fs.existsSync(path.join(inst, f)), 'nsis: ' + f);
    }
    for (const f of ['mod.cpp', 'EEM_x64.dll', 'addons/eem.pbo']) check(fs.existsSync(path.join(arma, '@EEM', f)), 'nsis: <Arma>/@EEM/' + f);

    // the installed launcher exe: UI + its embedded server
    const lp = await freePort();
    const lchild = spawn(path.join(inst, 'eem-launcher.exe'), ['--port', String(lp), '--arma', path.join(arma, 'arma3_x64.exe')],
      { cwd: inst, stdio: 'ignore', windowsHide: true, env: Object.assign({}, process.env, { EEM_DATA: path.join(t, 'ldata') }) });
    const ui = await waitFor(lp, '/');
    check(ui && ui.status === 200 && /<html/i.test(ui.body), 'launcher exe: UI served from the installed folder');
    const css = await get(lp, '/launcher.css');
    check(css && css.status === 200, 'launcher exe: static files found next to the exe');
    killTree(lchild); await sleep(500);
    await runServerExe(path.join(inst, 'eem-launcher.exe'), 'launcher exe --eem-server', ['--eem-server']);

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
    for (const f of ['PFiles64/EEM/eem-launcher.exe', 'PFiles64/EEM/launcher/src/ui/index.html', 'PFiles64/EEM/build/@EEM/addons/eem.pbo', '@EEM/mod.cpp', '@EEM/EEM_x64.dll', '@EEM/addons/eem.pbo']) {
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
      'pkill -f eem-server.js 2>/dev/null', 'sleep 1', 'cd /', 'rm -rf $W', ''].join('\n');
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
