'use strict';
// Verify the portable tester zip: list contents with sizes, refuse forbidden files, check the SHA256SUMS
// inside, the app's version resource, extract to a temp dir, start @EEM/bin/eem-server.exe from it on a free
// loopback port, ask /v1/health and /v1/info, run @EEM/bin/cli/eem.exe status against it, then stop the
// server it started. EEM_HOME points at the temp dir, so the user's admin.token and hosting.json are not touched.
//   node tools/release_verify.cjs [path/to/EEM-x.y.z.zip]
// Default zip: dist/EEM-<version>.zip, as written by tools/release.cjs. Windows only (the programs are
// Windows builds). Runs in .github/workflows/release.yml right after release.cjs.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const zip = require('./zip.cjs');
const rb = require('./lib/rust_bins.cjs');
const { exeVersionString } = require('./workshop.cjs');

const root = path.resolve(__dirname, '..');
const ver = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
const zpath = path.resolve(process.argv[2] || path.join(root, 'dist', 'EEM-' + ver.addon + '.zip'));
let failed = 0;
const fail = (m) => { failed++; console.error('FAIL  ' + m); };

function get(port, p) {
  return new Promise((res, rej) => http.get({ host: '127.0.0.1', port, path: p, timeout: 3000 }, (r) => {
    let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res({ status: r.statusCode, body: b }));
  }).on('error', rej));
}
function freePort() {
  return new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
}

(async () => {
  if (process.platform !== 'win32') { console.error('release_verify: the zip holds Windows programs; run it on Windows'); process.exit(1); }
  const entries = zip.readZip(fs.readFileSync(zpath));
  let total = 0;
  for (const e of entries) { total += e.size; console.log(String(e.size).padStart(10) + '  ' + e.name); }
  console.log(entries.length + ' files, ' + total + ' bytes unpacked\n');
  const top = entries[0].name.split('/')[0];
  const need = ['@EEM/EEM_x64.dll', '@EEM/addons/eem.pbo', '@EEM/mod.cpp'].concat(rb.APP_FILES.map((f) => '@EEM/bin/' + f))
    .concat(['Start EEM.bat', 'Start EEM Server.bat', 'README_FIRST.txt', 'SHA256SUMS', 'version.json', 'docs/user/first-session.md']);
  for (const n of need) if (!entries.some((e) => e.name === top + '/' + n)) fail('missing ' + n);
  for (const e of entries) {
    const rel = e.name.slice(top.length + 1);
    if (/(^|\/)(admin\.token|\.env|eem-server\.json|data|node_modules|tests|runtime|launcher)(\/|$)|\.(pem|bikey|bisign|log|js|ts)$/i.test(rel)) fail('forbidden ' + rel);
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-rel-'));
  for (const e of entries) {
    const f = path.join(tmp, e.name);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, e.data());
  }
  const dir = path.join(tmp, top);
  for (const line of fs.readFileSync(path.join(dir, 'SHA256SUMS'), 'utf8').trim().split('\n')) {
    const [h, rel] = line.split(/ {2}(.+)/);
    const got = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, rel))).digest('hex');
    if (got !== h) fail('checksum ' + rel);
  }
  const bin = path.join(dir, '@EEM', 'bin');
  const appBuf = fs.readFileSync(path.join(bin, rb.APP));
  for (const k of ['FileVersion', 'ProductVersion']) {
    const s = exeVersionString(appBuf, k);
    if (s !== ver.launcher) fail('@EEM/bin/EEM.exe ' + k + ' "' + s + '", version.json launcher ' + ver.launcher);
  }
  const port = await freePort();
  const home = path.join(tmp, 'home'), data = path.join(tmp, 'sdata');
  fs.mkdirSync(home, { recursive: true });
  const env = Object.assign({}, process.env, { EEM_HOME: home });
  for (const k of ['EEM_ADMIN_TOKEN', 'EEM_PORT', 'EEM_DATA', 'EEM_EMBEDDED', 'EEM_SERVER']) delete env[k];
  const srv = spawn(path.join(bin, rb.SERVER), ['--port', String(port), '--bind', '127.0.0.1', '--data', data], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  srv.stdout.on('data', (c) => (out += c)); srv.stderr.on('data', (c) => (out += c));
  srv.on('error', (e) => { out += String(e); });
  try {
    let h = null;
    for (let i = 0; i < 40 && !h; i++) {
      await new Promise((r) => setTimeout(r, 250));
      try { h = await get(port, '/v1/health'); } catch (_) { /* not yet */ }
    }
    if (!h || h.status !== 200 || !JSON.parse(h.body).ok) fail('/v1/health: ' + (h && h.body) + '\n' + out);
    else console.log('/v1/health ' + h.body);
    const i = await get(port, '/v1/info');
    if (i.status !== 200) fail('/v1/info status ' + i.status); else console.log('/v1/info ' + i.body);
    // The admin token is never printed: only where it is.
    const tokFile = path.join(home, 'admin.token');
    const tok = fs.existsSync(tokFile) ? fs.readFileSync(tokFile, 'utf8').trim() : '';
    if (tok && out.includes(tok)) fail('eem-server printed the admin token');
    const st = spawnSync(path.join(bin, rb.CLI_DIR, rb.CLI), ['status', '--server', 'http://127.0.0.1:' + port], { env, encoding: 'utf8', timeout: 20000, windowsHide: true });
    const so = (st.stdout || '') + (st.stderr || '');
    if (st.status !== 0) fail('cli/eem.exe status: exit ' + st.status + '\n' + so); else console.log('cli/eem.exe status:\n' + so.trim());
    if (tok && so.includes(tok)) fail('cli/eem.exe status printed the admin token');
  } catch (e) { fail(String(e) + '\n' + out); }
  srv.kill();
  await new Promise((r) => setTimeout(r, 500));
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* a file still open */ }
  console.log(failed ? '\nVERIFY FAILED (' + failed + ')' : '\nVERIFY OK');
  process.exit(failed ? 1 : 0);
})();
