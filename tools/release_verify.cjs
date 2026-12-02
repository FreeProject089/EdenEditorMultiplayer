'use strict';
// Verify a release zip: list contents with sizes, refuse forbidden files, check the
// SHA256SUMS inside, extract to a temp dir, start the server from it on a free port and
// ask /v1/health and /v1/info. Kills the server afterwards.
//   node tools/release_verify.cjs [path/to/EEM-x.y.z.zip]
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const zip = require('./zip.cjs');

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
  const entries = zip.readZip(fs.readFileSync(zpath));
  let total = 0;
  for (const e of entries) { total += e.size; console.log(String(e.size).padStart(10) + '  ' + e.name); }
  console.log(entries.length + ' files, ' + total + ' bytes unpacked\n');
  const top = entries[0].name.split('/')[0];
  const need = ['@EEM/EEM_x64.dll', '@EEM/addons/eem.pbo', '@EEM/mod.cpp', 'launcher/src/index.ts', 'server/src/index.ts',
    'Start EEM Launcher.bat', 'Start EEM Server.bat', 'README_FIRST.txt', 'SHA256SUMS', 'docs/GETTING_STARTED.md'];
  for (const n of need) if (!entries.some((e) => e.name === top + '/' + n)) fail('missing ' + n);
  for (const e of entries) {
    const rel = e.name.slice(top.length + 1);
    if (/(^|\/)(admin\.token|\.env|eem-server\.json|data|node_modules|tests)(\/|$)|\.(pem|bikey|bisign|log)$/i.test(rel)) fail('forbidden ' + rel);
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
  const port = await freePort();
  // same steps as "Start EEM Server.bat": first_run, then the server from the config
  const fr = spawnSync(process.execPath, [path.join(dir, 'tools', 'first_run.cjs')], { cwd: dir, encoding: 'utf8' });
  if (fr.status !== 0) fail('first_run: ' + fr.stderr);
  // The admin token is never printed: only where it is.
  const tokNow = fs.readFileSync(path.join(dir, 'admin.token'), 'utf8').trim();
  if (!tokNow || (fr.stdout + fr.stderr).includes(tokNow)) fail('first_run printed the admin token');
  if (!fr.stdout.includes(path.join(dir, 'admin.token'))) fail('first_run does not say where the admin token is');
  const srv = spawn(process.execPath, [path.join(dir, 'server', 'src', 'index.ts'), '--config', path.join(dir, 'eem-server.json'),
    '--port', String(port), '--bind', '127.0.0.1'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  srv.stdout.on('data', (c) => (out += c)); srv.stderr.on('data', (c) => (out += c));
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
  } catch (e) { fail(String(e) + '\n' + out); }
  srv.kill();
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(failed ? '\nVERIFY FAILED (' + failed + ')' : '\nVERIFY OK');
  process.exit(failed ? 1 : 0);
})();
