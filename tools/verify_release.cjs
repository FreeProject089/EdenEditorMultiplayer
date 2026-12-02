'use strict';
// Verify dist/EEM-<v>-all.zip (made by tools/release_all.cjs).
//   node tools/verify_release.cjs [--install] [--wsl] [--dist DIR]
//
// Always:   layout, no secrets, SHA256SUMS, line endings, exec bits inside the zip, icons in the exes
// --install runs windows/install.bat then uninstall.bat against a FAKE Arma folder in %TEMP%
//           (state, program folder, shortcuts and registry are redirected to temp: nothing real is touched)
// --wsl     runs linux/install.sh --user under WSL in a temp HOME, starts the server, GET /v1/health, uninstalls
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { readZip } = require('./zip.cjs');
const { listIcons } = require('./lib/peicons.cjs');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const dist = path.resolve(args.includes('--dist') ? args[args.indexOf('--dist') + 1] : path.join(root, 'dist'));
const V = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8')).addon;
const top = 'EEM-' + V + '/';
let failed = 0;
const pass = (m) => console.log('PASS  ' + m);
const fail = (m) => { failed++; console.error('FAIL  ' + m); };
const skip = (m) => console.log('SKIP  ' + m);
const check = (c, m) => (c ? pass(m) : fail(m));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const get = (port, p) => new Promise((res) => http.get({ host: '127.0.0.1', port, path: p, timeout: 2000 }, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res({ status: r.statusCode, body: b })); }).on('error', () => res(null)));
const FORBIDDEN_NAME = /(^|\/)(\.env|admin\.token|eem-server\.json|id_rsa|id_ed25519)$|\.(pem|key|bikey|bisign|biprivatekey|log|pfx|p12)$/i;
const TEXT = /\.(bat|ps1|txt|sh|service|yml|yaml|md|json|js|cjs|example)$|(^|\/)(Dockerfile|SHA256SUMS)$/;
const CRLF_FILES = /\.(bat|ps1|txt)$/i;

const REQUIRED = [
  'README.txt', 'VERSION.txt', 'SHA256SUMS',
  'windows/EEM-' + V + '-setup.exe', 'windows/EEM-' + V + '.msi', 'windows/EEM-' + V + '-installer.exe', 'windows/install.bat', 'windows/uninstall.bat',
  'windows/start-server.bat', 'windows/start-launcher.bat', 'windows/eem-server.exe', 'windows/EEM.exe', 'windows/eem.ico',
  'windows/find-arma.ps1', 'windows/make-shortcut.ps1',
  'windows/mod/@EEM/mod.cpp', 'windows/mod/@EEM/addons/eem.pbo', 'windows/mod/@EEM/EEM_x64.dll',
  'linux/eem-server', 'linux/eem', 'linux/eem.png', 'linux/install-app.sh', 'linux/uninstall-app.sh', 'linux/install.sh', 'linux/uninstall.sh', 'linux/start.sh', 'linux/eem-server.service',
  'linux/server-js/eem-server.js', 'linux/server-js/eem-server.example.json',
  'docker/Dockerfile', 'docker/docker-compose.yml', 'docker/.env.example',
  'cli/eem.bat', 'cli/eem.sh', 'cli/tools/eem.cjs', 'cli/launcher/src/ui/components/commands.js',
  'LICENSE', 'docs/legal/TERMS.md', 'docs/legal/PRIVACY.md', 'docs/legal/TERMS_FR.md', 'docs/legal/PRIVACY_FR.md',
  'docs/INSTALL_WINDOWS.md', 'docs/INSTALL_LINUX.md', 'docs/SERVER.md', 'docs/COMMANDS.md', 'docs/GETTING_STARTED.md', 'docs/TROUBLESHOOTING.md'
];
const isExec = (rel) => /\.sh$/.test(rel) || rel === 'linux/eem-server' || rel === 'linux/eem';

function extract(entries, to) {
  for (const e of entries) {
    if (e.name.endsWith('/')) continue;
    const f = path.join(to, e.name.slice(top.length));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, e.data());
  }
}

async function main() {
  const zp = path.join(dist, 'EEM-' + V + '-all.zip');
  if (!fs.existsSync(zp)) { fail('missing ' + zp + ' (run tools/release_all.cjs)'); return; }
  const zbuf = fs.readFileSync(zp);
  console.log('zip: ' + zp + ' ' + zbuf.length + ' bytes');
  const sidecar = fs.readFileSync(zp + '.sha256', 'utf8').trim().split(/\s+/)[0];
  check(sidecar === sha(zbuf), 'zip matches its .sha256');

  const entries = readZip(zbuf);
  const byRel = new Map(entries.filter((e) => e.name.startsWith(top)).map((e) => [e.name.slice(top.length), e]));
  check(entries.every((e) => e.name.startsWith(top)), 'every entry lives under ' + top);

  // layout
  const missing = REQUIRED.filter((r) => !byRel.has(r));
  check(missing.length === 0, 'layout: ' + REQUIRED.length + ' required files present' + (missing.length ? ' (missing: ' + missing.join(', ') + ')' : ''));

  // secrets
  const bad = [...byRel.keys()].filter((r) => FORBIDDEN_NAME.test(r));
  check(bad.length === 0, 'no secret-looking file names' + (bad.length ? ': ' + bad.join(', ') : ''));
  const leaks = [];
  for (const [rel, e] of byRel) {
    if (!TEXT.test(rel) || rel === 'SHA256SUMS' || e.size > 3e6) continue;
    const s = e.data().toString('utf8');
    const m = /EEM_ADMIN_TOKEN\s*[=:]\s*["']?([A-Za-z0-9_\-]{12,})/.exec(s);
    if (m && !/^(your|votre|a-long|<)/i.test(m[1])) leaks.push(rel + ' (token assignment)');
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(s)) leaks.push(rel + ' (private key)');
    if (/"adminToken"\s*:\s*"[^"]{12,}"/.test(s)) leaks.push(rel + ' (adminToken in json)');
  }
  const envEx = byRel.get('docker/.env.example');
  check(leaks.length === 0 && envEx && /^EEM_ADMIN_TOKEN=\s*$/m.test(envEx.data().toString()), 'no secrets in text files; docker/.env.example has an EMPTY token' + (leaks.length ? ': ' + leaks.join(', ') : ''));

  // checksums
  const sums = byRel.get('SHA256SUMS') ? byRel.get('SHA256SUMS').data().toString().split('\n').filter(Boolean) : [];
  const listed = new Map(sums.map((l) => [l.slice(66), l.slice(0, 64)]));
  let sumBad = 0;
  for (const [rel, e] of byRel) { if (rel === 'SHA256SUMS') continue; if (listed.get(rel) !== sha(e.data())) { sumBad++; console.error('   checksum differs or unlisted: ' + rel); } }
  for (const rel of listed.keys()) if (!byRel.has(rel)) { sumBad++; console.error('   listed but not in zip: ' + rel); }
  check(sumBad === 0, 'SHA256SUMS covers all ' + (byRel.size - 1) + ' files and every hash matches');

  // line endings
  const eolBad = [];
  for (const [rel, e] of byRel) {
    // Program trees are copied as built (cli sources, the app bundled in the Workshop folder): only loose
    // text files a user opens are held to the rule.
    if (!TEXT.test(rel) || /^(cli\/(tools|launcher))\//.test(rel) || /^workshop\/@EEM[^/]*\/bin\//.test(rel) || rel.startsWith('linux/server-js/') || rel === 'SHA256SUMS') continue;
    const s = e.data().toString('utf8');
    const crlf = (s.match(/\r\n/g) || []).length, lf = (s.match(/\n/g) || []).length;
    if (CRLF_FILES.test(rel) ? crlf !== lf : crlf !== 0) eolBad.push(rel);
  }
  check(eolBad.length === 0, 'line endings: .bat/.ps1/.txt are CRLF, .sh/.md/.yml/.service/Dockerfile are LF' + (eolBad.length ? ' (wrong: ' + eolBad.join(', ') + ')' : ''));
  const shs = [...byRel.keys()].filter((r) => /\.sh$/.test(r));
  check(shs.length >= 4 && shs.every((r) => !byRel.get(r).data().includes(13)), 'all ' + shs.length + ' .sh files are pure LF (no CR byte)');
  check(shs.every((r) => byRel.get(r).data().toString().startsWith('#!/bin/sh\n')), '.sh files start with #!/bin/sh');

  // exec bits inside the zip
  const execBad = [];
  for (const [rel, e] of byRel) {
    const want = isExec(rel) ? 0o755 : 0o644;
    if (e.mode !== want) execBad.push(rel + ' mode=' + (e.mode === null ? 'none' : e.mode.toString(8)));
  }
  check(execBad.length === 0, 'unix modes in the zip: *.sh and linux/eem-server are 755, everything else 644' + (execBad.length ? ' (' + execBad.slice(0, 5).join(', ') + ')' : ''));

  // icons
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-ico-'));
  const sizesOf = (rel) => { const f = path.join(t, path.basename(rel)); fs.writeFileSync(f, byRel.get(rel).data()); const g = listIcons(f).groups; return g.length ? g[0].entries.map((x) => x.w).join(',') : ''; };
  for (const rel of ['windows/eem-server.exe', 'windows/EEM.exe', 'windows/EEM-' + V + '-setup.exe', 'windows/EEM-' + V + '-installer.exe']) {
    if (!byRel.has(rel)) continue;
    const s = sizesOf(rel);
    check(/(^|,)256(,|$)/.test(s) && /(^|,)16(,|$)/.test(s), rel + ' carries the EEM icon (sizes ' + s + ')');
  }
  fs.rmSync(t, { recursive: true, force: true });
  const ico = byRel.get('windows/eem.ico').data();
  check(ico.readUInt16LE(2) === 1 && ico.readUInt16LE(4) === 7, 'windows/eem.ico has 7 sizes');

  if (args.includes('--install')) { await installTest(entries); await installersTest(entries); }
  if (args.includes('--wsl')) wslTest(zp);
}

function sh(cmd, env, cwd) { return spawnSync('cmd.exe', ['/d', '/s', '/c', '"' + cmd + '"'], { windowsVerbatimArguments: true, env: Object.assign({}, process.env, env), cwd, encoding: 'utf8' }); }
async function installTest(entries) {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-inst-'));
  const rel = path.join(t, 'release');
  extract(entries, rel);
  const arma = path.join(t, 'Arma 3 (test)'), steam = path.join(t, 'steam'), lib = path.join(t, 'lib', 'steamapps', 'common', 'Arma 3');
  fs.mkdirSync(arma, { recursive: true }); fs.writeFileSync(path.join(arma, 'arma3_x64.exe'), '');
  const env = { EEM_STATE: path.join(t, 'state'), EEM_DEST: path.join(t, 'prog files'), EEM_SHORTCUTS_DIR: path.join(t, 'startmenu', 'EEM'), EEM_DESKTOP_DIR: path.join(t, 'desktop'), EEM_NO_REG: '1' };
  const w = path.join(rel, 'windows');

  // find-arma.ps1 through a Steam library file (no registry)
  fs.mkdirSync(path.join(steam, 'steamapps'), { recursive: true }); fs.mkdirSync(lib, { recursive: true });
  fs.writeFileSync(path.join(lib, 'arma3_x64.exe'), '');
  fs.writeFileSync(path.join(steam, 'steamapps', 'libraryfolders.vdf'), '"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"' + path.join(t, 'lib').replace(/\\/g, '\\\\') + '"\n\t}\n}\n');
  const fa = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(w, 'find-arma.ps1')], { env: Object.assign({}, process.env, { EEM_SKIP_REG: '1', EEM_STEAM_DIR: steam }), encoding: 'utf8' });
  check(fa.stdout.trim().toLowerCase() === lib.toLowerCase(), 'find-arma.ps1 finds Arma through libraryfolders.vdf');

  // several installs (fake folders): all listed, Steam main first, a choice is remembered
  {
    const fx = path.join(t, 'multi'), x = path.join(fx, 'X');
    for (const d of [path.join(fx, 'st', 'steamapps', 'common', 'Arma 3'), path.join(x, 'Games', 'Arma 3'), path.join(x, 'SteamLibrary', 'steamapps', 'common', 'Arma 3')]) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'arma3_x64.exe'), ''); }
    const menv = Object.assign({}, process.env, { EEM_SKIP_REG: '1', EEM_STEAM_DIR: path.join(fx, 'st'), EEM_FAKE_DRIVES: x, EEM_STATE: path.join(fx, 'state') });
    const run = (a, input) => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(w, 'find-arma.ps1')].concat(a), { env: menv, encoding: 'utf8', input });
    const all = JSON.parse(run(['-All']).stdout || '[]');
    check(all.length === 3 && all[0].steamMain === true && all.filter((e) => e.source === 'drive-scan').length === 2, 'find-arma.ps1 -All lists 3 fake installs, the Steam main one first, 2 from the drive scan');
    const pick = run(['-Choose'], '2\n');
    check(pick.stdout.trim().toLowerCase() === all[1].path.toLowerCase(), 'find-arma.ps1 -Choose: the user picks the 2nd of several');
    check(run([]).stdout.trim().toLowerCase() === all[1].path.toLowerCase(), 'find-arma.ps1 remembers the choice');
  }

  const r = sh('"' + path.join(w, 'install.bat') + '" /Q /ACCEPT /ARMA "' + arma + '" /DESKTOP', env, w);
  check(r.status === 0, 'install.bat exit 0' + (r.status ? '\n' + r.stdout + r.stderr : ''));
  for (const f of ['mod.cpp', 'addons/eem.pbo', 'EEM_x64.dll']) check(fs.existsSync(path.join(arma, '@EEM', f)), 'install: <Arma>/@EEM/' + f);
  for (const f of ['EEM.exe', 'eem-server.exe', 'eem.ico', 'uninstall.bat']) check(fs.existsSync(path.join(env.EEM_DEST, f)), 'install: program folder has ' + f);
  const lnks = ['EEM.lnk', 'EEM Server (host a session).lnk', 'Uninstall EEM.lnk'].map((n) => path.join(env.EEM_SHORTCUTS_DIR, n));
  check(lnks.every((l) => fs.existsSync(l)) && fs.existsSync(path.join(env.EEM_DESKTOP_DIR, 'EEM.lnk')), 'install: 3 Start menu shortcuts + desktop shortcut');
  const ic = spawnSync('powershell.exe', ['-NoProfile', '-Command', "(New-Object -ComObject WScript.Shell).CreateShortcut('" + lnks[0] + "').IconLocation"], { encoding: 'utf8' });
  check(/eem\.ico/i.test(ic.stdout), 'install: the launcher shortcut uses eem.ico (' + ic.stdout.trim() + ')');
  const log = path.join(env.EEM_STATE, 'install.log');
  check(fs.existsSync(log) && /done/.test(fs.readFileSync(log, 'utf8')), 'install: log written (' + log + ')');
  check(fs.existsSync(path.join(arma, 'arma3_x64.exe')), 'install: the Arma folder content is untouched');

  // the installed server answers
  const port = await freePort(), data = path.join(t, 'sdata');
  let childOut = '';
  const child = spawn(path.join(env.EEM_DEST, 'eem-server.exe'), ['--port', String(port), '--data', data], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  child.stdout.on('data', (d) => { childOut += d; }); child.stderr.on('data', (d) => { childOut += d; });
  child.on('error', (e) => { childOut += String(e); });
  let h = null; for (let i = 0; i < 40 && !h; i++) { h = await get(port, '/v1/health'); if (!h) await sleep(250); }
  check(h && h.status === 200 && /"ok":true/.test(h.body), 'installed eem-server.exe answers /v1/health' + (h && h.status === 200 ? '' : ' ' + childOut.slice(-600)));
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); await sleep(500);

  const u = sh('"' + path.join(env.EEM_DEST, 'uninstall.bat') + '"', env, t);
  check(u.status === 0, 'uninstall.bat exit 0' + (u.status ? '\n' + u.stdout + u.stderr : ''));
  for (let i = 0; i < 20 && fs.existsSync(env.EEM_DEST); i++) await sleep(250);
  check(!fs.existsSync(path.join(arma, '@EEM')), 'uninstall: <Arma>/@EEM removed');
  check(!fs.existsSync(env.EEM_DEST), 'uninstall: program folder removed');
  check(!fs.existsSync(env.EEM_SHORTCUTS_DIR) && !fs.existsSync(path.join(env.EEM_DESKTOP_DIR, 'EEM.lnk')), 'uninstall: shortcuts removed');
  check(fs.existsSync(path.join(arma, 'arma3_x64.exe')), 'uninstall: the Arma folder itself is untouched');
  fs.rmSync(t, { recursive: true, force: true });
}

// BetterInstaller setup: silent install into a temp folder with a fake Arma 3, the helper scripts, the installed
// server, then uninstall. The setup writes its Apps & features entry (HKCU) and Start menu shortcut for real
// (it has no redirect switch); the uninstall removes them and this test checks it did.
// The NSIS setup and the msi need administrator rights (UAC) and are only built and inspected here, not run.
/** The launcher without a window: the sidecar of the Tauri app (node.exe + eem-launcher.js), else the single executable. */
function sidecarCmd(prog, extra) {
  const node = path.join(prog, 'runtime', 'node.exe'), js = path.join(prog, 'eem-launcher.js');
  if (fs.existsSync(node) && fs.existsSync(js)) return [node, [js].concat(extra)];
  return [path.join(prog, 'EEM.exe'), extra];
}

async function installersTest(entries) {
  const name = 'EEM-' + V + '-installer.exe';
  const e = entries.find((x) => x.name === top + 'windows/' + name);
  if (!e) { skip('installer: ' + name + ' is not in the zip'); return; }
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-bi-'));
  const exe = path.join(t, name);
  fs.writeFileSync(exe, e.data());
  const prog = path.join(t, 'prog files'), arma = path.join(t, 'Arma 3 (test)'), state = path.join(t, 'state'), sm = path.join(t, 'startmenu');
  fs.mkdirSync(arma, { recursive: true }); fs.writeFileSync(path.join(arma, 'arma3_x64.exe'), '');
  fs.mkdirSync(prog, { recursive: true });
  fs.writeFileSync(path.join(prog, 'eem-launcher.exe'), 'old'); fs.writeFileSync(path.join(prog, 'uninstall.bat'), 'old'); // what a 0.3.0 install left
  const env = Object.assign({}, process.env, { EEM_STATE: state, EEM_SHORTCUTS_DIR: sm, EEM_NO_REG: '1', EEM_NOPAUSE: '1', EEM_SKIP_REG: '1', EEM_STEAM_DIR: path.join(t, 'nosteam') });
  const run = (a, o) => spawnSync(exe, a, Object.assign({ encoding: 'utf8', env: process.env, timeout: 240000 }, o || {}));
  const ps = (file, a) => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(prog, 'setup', file)].concat(a || []), { env, encoding: 'utf8', timeout: 60000 });
  const regKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\com.freeproject089.eem';

  let r = run(['--mode', 'install', '--quiet', '--dir', prog, '--lang', 'en']);
  check(r.status === 11, 'installer: a silent install without --accept-terms/--accept-privacy is refused (exit ' + r.status + ')');
  check(!fs.existsSync(path.join(prog, 'EEM.exe')), 'installer: nothing was written without consent');

  const deskDir = spawnSync('powershell.exe', ['-NoProfile', '-Command', '[Environment]::GetFolderPath("Desktop")'], { encoding: 'utf8' }).stdout.trim();
  const deskLnk = path.join(deskDir, 'EEM.lnk');
  const hadDesk = fs.existsSync(deskLnk); // never delete a shortcut that was there before this test
  r = run(['--mode', 'install', '--quiet', '--accept-terms', '--accept-privacy', '--dir', prog, '--lang', 'en', '--shortcuts', 'desktop,startmenu', '--log', path.join(t, 'bi.log')]);
  check(r.status === 0, 'installer: silent install exit 0' + (r.status ? '\n' + r.stdout + r.stderr : ''));
  // the Tauri app: EEM.exe is the shell, the sidecar is the OFFICIAL node.exe (signature intact) + the JS bundle
  for (const f of ['runtime/node.exe', 'eem-launcher.js', 'launcher/src/ui/index.html']) check(fs.existsSync(path.join(prog, f)), 'installer: installed ' + f);
  {
    const sg = spawnSync('powershell.exe', ['-NoProfile', '-Command', '(Get-AuthenticodeSignature -LiteralPath "' + path.join(prog, 'runtime', 'node.exe') + '").Status'], { encoding: 'utf8' });
    check(/Valid/.test(sg.stdout || ''), 'installer: runtime/node.exe keeps its valid OpenJS Foundation signature (' + String(sg.stdout || '').trim() + ')');
  }
  for (const f of ['EEM.exe', 'build/@EEM/mod.cpp', 'build/@EEM/addons/eem.pbo', 'build/@EEM/EEM_x64.dll', 'TERMS.md', 'PRIVACY.md', 'TERMS_FR.md', 'PRIVACY_FR.md', 'LICENSE.txt', 'docs/legal/TERMS.md', 'setup/finish-setup.cmd', 'setup/cloudflared.json', 'setup/get-cloudflared.cmd', 'setup/find-arma.ps1', 'uninstall.exe']) {
    check(fs.existsSync(path.join(prog, f)), 'installer: installed ' + f);
  }
  check(spawnSync('reg', ['query', regKey], { encoding: 'utf8' }).status === 0, 'installer: Apps & features entry written');
  check(fs.existsSync(deskLnk), 'installer: desktop shortcut "EEM" created (' + deskLnk + ')');

  // the finish step: legacy cleanup, Arma detection by argument, the mod copy, the Start menu entry
  r = ps('finish-setup.ps1', ['-Quiet', '-Arma', arma]);
  check(r.status === 0, 'finish-setup: exit 0' + (r.status ? '\n' + r.stdout + r.stderr : ''));
  for (const f of ['mod.cpp', 'addons/eem.pbo', 'EEM_x64.dll']) check(fs.existsSync(path.join(arma, '@EEM', f)), 'finish-setup: <Arma>/@EEM/' + f);
  check(!fs.existsSync(path.join(prog, 'eem-launcher.exe')) && !fs.existsSync(path.join(prog, 'uninstall.bat')), 'finish-setup: stale 0.3.0 files removed (eem-launcher.exe, uninstall.bat)');
  check(fs.existsSync(path.join(sm, 'EEM Server (host a session).lnk')), 'finish-setup: Start menu entry to host a session');
  check(fs.existsSync(path.join(prog, 'arma-dir.txt')), 'finish-setup: arma-dir.txt recorded');
  r = ps('finish-setup.ps1', ['-Quiet', '-NoLegacy']);
  check(r.status === 0 || r.status === 3, 'finish-setup: without -Arma it finds none and -Quiet does not ask (exit ' + r.status + ')');
  fs.writeFileSync(path.join(arma, '@EEM-marker'), '');
  fs.mkdirSync(path.join(t, 'A2', '@EEM'), { recursive: true }); fs.writeFileSync(path.join(t, 'A2', 'arma3_x64.exe'), ''); fs.writeFileSync(path.join(t, 'A2', '@EEM', 'other.txt'), 'not ours');
  r = ps('finish-setup.ps1', ['-Quiet', '-NoLegacy', '-Arma', path.join(t, 'A2')]);
  check(r.status === 4 && fs.existsSync(path.join(t, 'A2', '@EEM', 'other.txt')), 'finish-setup: an @EEM folder that is not ours is left alone (exit ' + r.status + ')');

  check(!fs.existsSync(path.join(prog, 'setup', 'open-firewall.cmd')) && !fs.existsSync(path.join(prog, 'setup', 'open-firewall.ps1')), 'no firewall script is installed: Windows asks by itself, EEM adds no rule');
  r = ps('get-cloudflared.ps1', ['-DryRun']);
  check(r.status === 0 && /github\.com\/cloudflare\/cloudflared\/releases\/download/.test(r.stdout), 'get-cloudflared: -DryRun names the official release and downloads nothing');
  {
    let pin = {};
    try { pin = JSON.parse(fs.readFileSync(path.join(prog, 'setup', 'cloudflared.json'), 'utf8')); } catch (_) { /* checked below */ }
    check(/^[0-9a-f]{64}$/.test(String(pin.sha256 || '')) && String(pin.url || '').startsWith('https://github.com/cloudflare/cloudflared/releases/download/' + pin.version + '/'), 'get-cloudflared: setup/cloudflared.json pins an official release with a SHA-256 (the launcher reads the same file)');
    check(!/[0-9a-f]{64}/i.test(fs.readFileSync(path.join(prog, 'setup', 'get-cloudflared.ps1'), 'utf8')), 'get-cloudflared: the script holds no second pin');
  }

  // the installed EEM.exe serves the NEWEST launcher: version, build id and every page of this release
  {
    const lport = await freePort();
    const lch = spawn(...sidecarCmd(prog, ['--no-app', '--port', String(lport)]), { stdio: 'ignore', windowsHide: true });
    lch.on('error', () => {});
    let pg = null; for (let i = 0; i < 60 && !pg; i++) { pg = await get(lport, '/api/ping'); if (!pg) await sleep(250); }
    const pj = pg && pg.status === 200 ? JSON.parse(pg.body) : null;
    check(pj && pj.launcher === V, 'installed EEM.exe serves launcher version ' + V + ' (' + (pj ? pj.launcher : 'no answer') + ')');
    const idx = await get(lport, '/'), js = await get(lport, '/launcher.js'), tr = await get(lport, '/i18n.js');
    const html = idx ? idx.body : '', all = html + (js ? js.body : '') + (tr ? tr.body : '');
    for (const [label, mark] of [['Server page', 'id="view-server"'], ['command reference', 'id="cmdCard"'], ['Arma chooser', 'id="armaPrompt"'], ['Arma rescan', 'id="btnArmaRescan"'],
      ['mods load order', 'launcher.mods.order'], ['Legal section', 'launcher.docs.group.legal'], ['ui build id', 'name="eem-ui-build" content="' + (pj ? pj.ui : '?') + '"']]) {
      check(all.includes(mark), 'installed EEM.exe serves the ' + label);
    }
    check(/\/launcher\.js\?v=/.test(html), 'installed EEM.exe versions its asset URLs');
    const vv = await get(lport, '/api/version');
    check(vv && vv.status === 200 && JSON.parse(vv.body).launcher === V, 'installed EEM.exe reports launcher ' + V + ' on /api/version');
    // a second start on the same port reuses it instead of failing
    const sc2 = sidecarCmd(prog, ['--no-app', '--port', String(lport)]);
    const second = spawnSync(sc2[0], sc2[1], { encoding: 'utf8', timeout: 30000 });
    check(second.status === 0 && /reusing it/.test(second.stdout || ''), 'a second EEM.exe on the same port reuses the running one (exit ' + second.status + ')');
    spawnSync('taskkill', ['/PID', String(lch.pid), '/T', '/F']); await sleep(500);
  }

  // the installed EEM.exe is the server too
  const port = await freePort(), data = path.join(t, 'sdata');
  const child = spawn(path.join(prog, 'EEM.exe'), ['--eem-server', '--port', String(port), '--data', data], { stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  let h = null; for (let i = 0; i < 40 && !h; i++) { h = await get(port, '/v1/health'); if (!h) await sleep(250); }
  check(h && h.status === 200 && /"ok":true/.test(h.body), 'installer: installed EEM.exe --eem-server answers /v1/health');
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); await sleep(500);

  r = ps('remove-mod.ps1', ['-Arma', arma]);
  check(r.status === 0 && !fs.existsSync(path.join(arma, '@EEM')), 'remove-mod: <Arma>/@EEM removed');
  check(fs.existsSync(path.join(arma, 'arma3_x64.exe')), 'remove-mod: the Arma folder itself is untouched');

  r = spawnSync(path.join(prog, 'uninstall.exe'), ['--uninstall', '--quiet'], { encoding: 'utf8', timeout: 120000 });
  check(r.status === 0, 'installer: silent uninstall exit 0' + (r.status ? '\n' + r.stdout + r.stderr : ''));
  for (let i = 0; i < 40 && fs.existsSync(path.join(prog, 'EEM.exe')); i++) await sleep(250);
  check(!fs.existsSync(path.join(prog, 'EEM.exe')), 'installer: uninstall removed EEM.exe');
  check(hadDesk || !fs.existsSync(deskLnk), 'installer: uninstall removed the desktop shortcut');
  check(spawnSync('reg', ['query', regKey], { encoding: 'utf8' }).status !== 0, 'installer: uninstall removed the Apps & features entry');
  fs.rmSync(t, { recursive: true, force: true });
}

function wslTest(zp) {
  const probe = spawnSync('wsl.exe', ['-e', 'sh', '-c', 'echo up'], { encoding: 'utf8' });
  if (probe.status !== 0 || !/up/.test((probe.stdout || '').replace(/\0/g, ''))) { skip('wsl: not available'); return; }
  const wp = (p) => '/mnt/' + p[0].toLowerCase() + '/' + p.slice(3).replace(/\\/g, '/');
  const port = 20000 + Math.floor(Math.random() * 20000);
  const py = [
    'import sys,zipfile,os',
    'z=zipfile.ZipFile(sys.argv[1])',
    'for i in z.infolist():',
    '    p=os.path.join(sys.argv[2],i.filename)',
    '    os.makedirs(os.path.dirname(p),exist_ok=True)',
    '    open(p,"wb").write(z.read(i))',
    '    os.chmod(p,(i.external_attr>>16)&0o7777 or 0o644)'].join('\n');
  const script = [
    'set -u', 'W=$(mktemp -d)', 'cd "$W"',
    'python3 "$W/x.py" ' + wp(zp) + ' "$W/rel"',
    'R=$W/rel/EEM-' + V,
    'echo "EXEC:$(test -x $R/linux/install.sh && test -x $R/linux/eem-server && echo yes || echo no)"',
    'export HOME=$W/home XDG_CONFIG_HOME= XDG_DATA_HOME=; mkdir -p $HOME; unset XDG_CONFIG_HOME XDG_DATA_HOME',
    '$R/linux/install.sh --user --no-start > $W/install.out 2>&1; echo "INSTALL:$?"',
    'P=$HOME/.local/share/eem',
    'echo "FILES:$(test -x $P/eem-server && test -f $HOME/.config/eem/admin.token && test -f $HOME/.config/eem/eem-server.json && test -f $HOME/.config/systemd/user/eem-server.service && echo yes || echo no)"',
    'echo "TOKENMODE:$(stat -c %a $HOME/.config/eem/admin.token)"',
    '$P/start.sh --port ' + port + ' > $W/run.out 2>&1 &', 'S=$!', 'i=0; while [ $i -lt 30 ]; do curl -s http://127.0.0.1:' + port + '/v1/health >/dev/null 2>&1 && break; i=$((i+1)); sleep 0.5; done',
    'echo "BIN:$(curl -s http://127.0.0.1:' + port + '/v1/health)"',
    'kill $S 2>/dev/null; pkill -f "$P/eem-server" 2>/dev/null; sleep 1',
    // the node bundle too, with the binary hidden
    'mv $P/eem-server $P/eem-server.off; $P/start.sh --port ' + (port + 1) + ' > $W/run2.out 2>&1 &', 'S2=$!', 'i=0; while [ $i -lt 30 ]; do curl -s http://127.0.0.1:' + (port + 1) + '/v1/health >/dev/null 2>&1 && break; i=$((i+1)); sleep 0.5; done',
    'echo "JS:$(curl -s http://127.0.0.1:' + (port + 1) + '/v1/health)"',
    'kill $S2 2>/dev/null; pkill -f eem-server.js 2>/dev/null; sleep 1; mv $P/eem-server.off $P/eem-server',
    '$P/uninstall.sh --user > $W/un.out 2>&1; echo "UNINSTALL:$?"',
    'echo "GONE:$(test ! -e $P/start.sh && test ! -e $HOME/.config/systemd/user/eem-server.service && test ! -e $HOME/.local/bin/eem-server && echo yes || echo no)"',
    'echo "KEPT:$(test -f $HOME/.config/eem/admin.token && echo yes || echo no)"',
    'cd /; rm -rf "$W"', ''].join('\n');
  const f = path.join(os.tmpdir(), 'eem-verify-rel.sh'), pyf = path.join(os.tmpdir(), 'eem-verify-rel.py');
  fs.writeFileSync(pyf, py); fs.writeFileSync(f, script.replace('python3 "$W/x.py"', 'python3 ' + wp(pyf)));
  const r = spawnSync('wsl.exe', ['-e', 'sh', wp(f)], { encoding: 'utf8', timeout: 180000 });
  fs.rmSync(f, { force: true }); fs.rmSync(pyf, { force: true });
  const out = (r.stdout || '').replace(/\0/g, '');
  check(/EXEC:yes/.test(out), 'wsl: install.sh and linux/eem-server are executable after a standard zip extraction');
  check(/INSTALL:0/.test(out) && /FILES:yes/.test(out), 'wsl: install.sh --user installed binary, config, token and systemd user unit');
  check(/TOKENMODE:600/.test(out), 'wsl: admin.token has mode 600');
  check(/BIN:\{"ok":true/.test(out), 'wsl: installed start.sh (binary) answers /v1/health');
  check(/JS:\{"ok":true/.test(out), 'wsl: installed start.sh (node + eem-server.js fallback) answers /v1/health');
  check(/UNINSTALL:0/.test(out) && /GONE:yes/.test(out), 'wsl: uninstall.sh removed the install, the unit and the link');
  check(/KEPT:yes/.test(out), 'wsl: uninstall.sh kept the config and admin.token');
  if (r.status !== 0 || /:no/.test(out)) console.log(out + (r.stderr || ''));
}

main().then(() => { console.log(failed ? '\nRELEASE VERIFY FAILED (' + failed + ')' : '\nRELEASE VERIFY OK'); process.exit(failed ? 1 : 0); })
  .catch((e) => { console.error(e && e.stack || e); process.exit(1); });
