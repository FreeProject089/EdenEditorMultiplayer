'use strict';
// One command: every distributable into dist/.
//
//   node tools/build_all.cjs [--no-pack] [--skip nsis,msi,bi,linux,win,zip] [--out DIR] [--sea-app]
//
// The Windows app (EEM.exe) is the Tauri shell + official node.exe sidecar built by tools/build_tauri.cjs into
// dist/tauri/ (run it first; build_release does). --sea-app builds the Node single executable instead (fallback).
//
// dist/EEM-<v>.zip                    tester folder (needs Node), tools/release.cjs
// dist/EEM-<v>-setup.exe              NSIS installer (mod + launcher + server)
// dist/EEM-<v>.msi                    WiX installer, same content
// dist/EEM-<v>-installer.exe          BetterInstaller setup (primary Windows installer, per-user; tools/build_installer.cjs)
// dist/eem-server-win-x64.exe         standalone server (Node SEA, no Node needed)
// dist/eem-server-linux-x64           standalone server for Linux x64 (Node SEA, injected from Windows)
// dist/eem-linux-x64                  the EEM app for Linux x64 (launcher UI + server in one file; install-app.sh adds the .desktop entry)
// dist/eem-server-<v>-linux.tar.gz    plain JS bundle + start.sh + systemd unit (needs Node >= 22.18)
// dist/SHA256SUMS
//
// Build-time tools only (nothing is added to the runtime, which stays at zero npm packages):
//   node >= 22.18 (this script, type stripping, SEA), postject (npm, cached in ~/.eem-tools),
//   makensis (NSIS 3), `wix` (WiX v4+ dotnet tool), the official Linux node binary (nodejs.org,
//   SHA-256 checked). A missing tool skips its artifact, names what is missing, and the
//   exit code is 1 so a half build is never mistaken for a full one.
// Nothing is signed, committed or published.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { bundle } = require('./lib/bundle.cjs');
const sea = require('./lib/sea.cjs');
const tools = require('./lib/tools.cjs');
const { tarGz } = require('./lib/tar.cjs');
const legal = require('./lib/legal.cjs');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const argOf = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const seaApp = args.includes('--sea-app');
const skip = new Set((argOf('--skip') || '').split(',').filter(Boolean));
const dist = path.resolve(argOf('--out') || path.join(root, 'dist'));
const ver = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
const V = ver.addon;
const icon = path.join(root, 'installer', 'eem.ico'); // python tools/gen_ico.py rebuilds it
const stage = path.join(dist, '.stage');
const app = path.join(stage, 'app');
const results = []; // { name, file?, status, note }
const say = (m) => console.log('[build_all] ' + m);
const ok = (name, file) => { results.push({ name, file, status: 'ok' }); say('ok       ' + name + '  ' + path.basename(file) + '  ' + fs.statSync(file).size + ' bytes'); };
const miss = (name, why) => { results.push({ name, status: 'MISSING', note: why }); say('MISSING  ' + name + ': ' + why); };

fs.mkdirSync(dist, { recursive: true });
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(app, { recursive: true });

const junk = (s, e) => !/^(node_modules|data|\.git)$/.test(e.name) && !/\.(log|pem|bikey|bisign|tmp)$/i.test(e.name) && e.name !== 'admin.token';
function copyTree(src, dst, keep) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (keep && !keep(s, e)) continue;
    if (e.isDirectory()) copyTree(s, d, keep); else fs.copyFileSync(s, d);
  }
}
const run = (cmd, a, o) => spawnSync(cmd, a, Object.assign({ encoding: 'utf8' }, o || {}));
const CRLF = (s) => s.replace(/\r?\n/g, '\r\n');

(async () => {
  // ---- 0. the addon (PBO) is a prerequisite of everything else
  if (!args.includes('--no-pack')) {
    let packed = false;
    for (const py of ['python', 'python3', 'py']) {
      const r = run(py, [path.join(root, 'tools', 'pack_pbo.py')], { cwd: root, stdio: 'inherit' });
      if (!r.error && r.status === 0) { packed = true; break; }
    }
    if (!packed) { console.error('[build_all] tools/pack_pbo.py failed (Python 3 needed); use --no-pack to reuse build/@EEM'); process.exit(1); }
  }
  for (const f of ['addons/eem.pbo', 'EEM_x64.dll', 'mod.cpp']) {
    if (!fs.existsSync(path.join(root, 'build', '@EEM', f))) { console.error('[build_all] missing build/@EEM/' + f); process.exit(1); }
  }

  // ---- 1. zip (tester folder)
  if (!skip.has('zip')) {
    const r = run(process.execPath, [path.join(root, 'tools', 'release.cjs'), '--no-pack', '--out', dist], { cwd: root, stdio: 'inherit' });
    const z = path.join(dist, 'EEM-' + V + '.zip');
    if (r.status === 0 && fs.existsSync(z)) ok('zip', z); else miss('zip', 'tools/release.cjs failed');
  }

  // ---- 2. bundles: TypeScript -> one plain JS file
  const serverBundle = bundle({ root, apps: { server: 'server/src/index.ts' } });
  const serverJs = path.join(stage, 'eem-server.js');
  fs.writeFileSync(serverJs, serverBundle.code);
  say('bundled server: ' + serverBundle.modules.length + ' modules, ' + serverBundle.code.length + ' bytes');
  const multi = bundle({
    root,
    apps: { server: 'server/src/index.ts', launcher: 'launcher/src/index.ts' },
    // EEM.exe is both programs: --eem-server runs the server (the launcher spawns itself with it)
    dispatch: "const __i = process.argv.indexOf('--eem-server');\n" +
      "if (__i >= 0) { process.argv.splice(__i, 1); __eem_run(__eem_apps.server); } else { __eem_run(__eem_apps.launcher); }"
  });
  const multiJs = path.join(stage, 'eem-launcher.js');
  fs.writeFileSync(multiJs, multi.code);
  say('bundled launcher+server: ' + multi.modules.length + ' modules, ' + multi.code.length + ' bytes');

  // The UI is embedded in the app binary (node:sea assets), so the app is one file that works anywhere.
  function uiAssets() {
    const uiRoot = path.join(root, 'launcher', 'src', 'ui');
    const assets = { 'i18n.js': path.join(root, 'launcher', 'src', 'i18n.js') };
    (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else assets['ui/' + path.relative(uiRoot, f).split(path.sep).join('/')] = f; } })(uiRoot);
    return assets;
  }

  // The Tauri app folder (tools/build_tauri.cjs): EEM.exe + runtime/node.exe + eem-launcher.js go into the install tree.
  function stageTauri() {
    const t = path.join(dist, 'tauri');
    if (!fs.existsSync(path.join(t, 'EEM.exe')) || !fs.existsSync(path.join(t, 'runtime', 'node.exe'))) {
      miss('EEM app (Tauri)', 'dist/tauri is missing: run node tools/build_tauri.cjs first (or --sea-app for the old single executable)');
      return false;
    }
    fs.copyFileSync(path.join(t, 'EEM.exe'), path.join(app, 'EEM.exe'));
    copyTree(path.join(t, 'runtime'), path.join(app, 'runtime'));
    fs.copyFileSync(path.join(t, 'eem-launcher.js'), path.join(app, 'eem-launcher.js'));
    fs.copyFileSync(path.join(t, 'EEM.exe'), path.join(dist, 'EEM-win-x64.exe'));
    ok('EEM app (Tauri shell; runtime/ and eem-launcher.js are staged beside it)', path.join(dist, 'EEM-win-x64.exe'));
    return true;
  }

  // ---- 3. Windows executables
  let haveWinExes = false;
  if (!skip.has('win')) {
    try {
      const blobS = path.join(stage, 'server.blob'), blobL = path.join(stage, 'launcher.blob');
      sea.makeBlob(serverJs, blobS);
      const assets = uiAssets();
      if (seaApp) sea.makeBlob(multiJs, blobL, assets);
      const sExe = path.join(dist, 'eem-server-win-x64.exe');
      sea.inject(process.execPath, blobS, sExe, { icon }); ok('server exe (Windows)', sExe);
      if (seaApp) {
        const lExe = path.join(app, 'EEM.exe');
        sea.inject(process.execPath, blobL, lExe, { icon });
        const lDist = path.join(dist, 'EEM-win-x64.exe');
        fs.copyFileSync(lExe, lDist); ok('launcher exe (Windows SEA fallback, also holds the server)', lDist);
        haveWinExes = true;
      } else haveWinExes = stageTauri();
    } catch (e) { miss('Windows executables', e.message); }
  }

  if (skip.has('win') && !seaApp) haveWinExes = stageTauri();
  else if (skip.has('win') && fs.existsSync(path.join(dist, 'EEM-win-x64.exe'))) {
    fs.copyFileSync(path.join(dist, 'EEM-win-x64.exe'), path.join(app, 'EEM.exe'));
    haveWinExes = true; say('reusing dist/EEM-win-x64.exe');
  }

  // ---- 4. Linux: SEA binary + tar.gz
  if (!skip.has('linux')) {
    try {
      const linuxNode = await tools.ensureLinuxNode();
      const blob = path.join(stage, 'server.blob');
      if (!fs.existsSync(blob)) sea.makeBlob(serverJs, blob);
      const out = path.join(dist, 'eem-server-linux-x64');
      sea.inject(linuxNode, blob, out); ok('server binary (Linux x64)', out);
      // The app itself (launcher UI + server dashboard + server in one file): opens its window with a
      // Chromium-family browser in --app mode, else xdg-open.
      const blobApp = path.join(stage, 'launcher-linux.blob');
      sea.makeBlob(multiJs, blobApp, uiAssets());
      const appOut = path.join(dist, 'eem-linux-x64');
      sea.inject(linuxNode, blobApp, appOut); ok('EEM app (Linux x64, also holds the server)', appOut);
    } catch (e) { miss('Linux SEA binary', e.message); }
    try {
      const top = 'eem-server-' + ver.server + '-linux/';
      const readme = 'EEM server ' + ver.server + ' (Linux, unsigned test build)\n\n' +
        'Needs Node.js >= 22.18 (or use the eem-server-linux-x64 binary, which needs no Node).\n\n' +
        '  ./start.sh                run in the foreground (creates eem-server.json and admin.token on first run)\n' +
        '  systemd: see eem-server.service (the header lists the commands)\n\n' +
        'Open TCP 8090. Give testers the address and the session password, never admin.token.\n' +
        'Docs: docs/GETTING_STARTED.md and docs/WORKSHOP.md in the repository.\n';
      const startSh = fs.readFileSync(path.join(root, 'deploy', 'linux', 'start.sh'), 'utf8').replace(/\r\n/g, '\n');
      const unit = fs.readFileSync(path.join(root, 'deploy', 'linux', 'eem-server.service'), 'utf8').replace(/\r\n/g, '\n');
      const tgz = tarGz([
        { name: top, dir: true },
        { name: top + 'eem-server.js', data: Buffer.from(serverBundle.code), mode: 0o644 },
        { name: top + 'start.sh', data: Buffer.from(startSh), mode: 0o755 },
        { name: top + 'eem-server.service', data: Buffer.from(unit), mode: 0o644 },
        { name: top + 'eem-server.example.json', data: fs.readFileSync(path.join(root, 'server', 'eem-server.example.json')), mode: 0o644 },
        { name: top + 'version.json', data: fs.readFileSync(path.join(root, 'version.json')), mode: 0o644 },
        { name: top + 'README.txt', data: Buffer.from(readme), mode: 0o644 }
      ], Math.floor(fs.statSync(path.join(root, 'version.json')).mtimeMs / 1000));
      const tp = path.join(dist, 'eem-server-' + V + '-linux.tar.gz');
      fs.writeFileSync(tp, tgz); ok('tar.gz (Linux, JS + start.sh + systemd)', tp);
    } catch (e) { miss('Linux tar.gz', e.message); }
  }

  // ---- 5. installers: stage the install tree
  if (!skip.has('nsis') || !skip.has('msi') || !skip.has('bi')) {
    copyTree(path.join(root, 'launcher', 'src', 'ui'), path.join(app, 'launcher', 'src', 'ui'), junk);
    fs.copyFileSync(path.join(root, 'launcher', 'src', 'i18n.js'), path.join(app, 'launcher', 'src', 'i18n.js'));
    copyTree(path.join(root, 'build', '@EEM'), path.join(app, 'build', '@EEM'), junk);
    copyTree(path.join(root, 'build', '@EEM'), path.join(stage, 'mod'), junk); // second copy: WiX harvests by source path
    fs.mkdirSync(path.join(app, 'docs'), { recursive: true });
    for (const f of fs.readdirSync(path.join(root, 'docs'))) if (f.endsWith('.md')) fs.copyFileSync(path.join(root, 'docs', f), path.join(app, 'docs', f));
    fs.copyFileSync(path.join(root, 'server', 'eem-server.example.json'), path.join(app, 'eem-server.example.json'));
    // legal texts (Terms of Use, Privacy Policy, LICENSE) + the helper scripts the optional components use
    copyTree(legal.legalDir, path.join(app, 'legal'), junk);
    fs.copyFileSync(path.join(root, 'LICENSE'), path.join(app, 'LICENSE.txt'));
    fs.mkdirSync(path.join(app, 'setup'), { recursive: true });
    for (const f of ['get-cloudflared.ps1', 'cloudflared.json', 'remove-mod.ps1']) fs.copyFileSync(path.join(root, 'installer', 'bi', 'setup', f), path.join(app, 'setup', f));
    // licence pages: plain text for NSIS (UTF-8 with BOM, CRLF), RTF for WiX (English then French)
    for (const l of ['en', 'fr']) fs.writeFileSync(path.join(stage, 'license_' + l + '.txt'), '﻿' + CRLF(legal.licenseText(l)));
    fs.writeFileSync(path.join(stage, 'license.rtf'), legal.rtf([legal.licenseText('en'), '='.repeat(70), 'FRANCAIS', '='.repeat(70), '', legal.licenseText('fr')].join('\n')));
    fs.copyFileSync(path.join(root, 'version.json'), path.join(app, 'version.json'));
    fs.writeFileSync(path.join(app, 'eem-server.cmd'), CRLF('@echo off\n"%~dp0EEM.exe" --eem-server %*\n'));
    fs.writeFileSync(path.join(app, 'README.txt'), CRLF(
      'EEM ' + V + ' (unsigned test build)\n\n' +
      'Start menu > EEM > EEM Launcher opens the launcher; browse to http://127.0.0.1:8181 if it does not open by itself.\n' +
      'Start menu > EEM > EEM Server (host a session) runs the server on your network (TCP 8090; it prints where the admin token file is, never the token).\n' +
      'The mod is in <Arma 3>\\@EEM. Start Arma WITHOUT BattlEye (the mod is not signed).\n' +
      'Command line server: eem-server.cmd --host   or   eem-server.cmd --config eem-server.json\n' +
      'Docs: the docs folder. Never share admin.token.\n'));
    const bad = [];
    (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/(^|[\\/])(admin\.token|\.env|eem-server\.json)$|\.(pem|bikey|bisign|log)$/i.test(f)) bad.push(f); } })(app);
    if (bad.length) { console.error('[build_all] forbidden files in the install tree: ' + bad.join(', ')); process.exit(1); }
  }

  if (!skip.has('nsis')) {
    const mk = tools.findMakensis();
    if (!haveWinExes) miss('NSIS setup', 'needs EEM.exe (the Windows executables step did not run)');
    else if (!mk) miss('NSIS setup', 'makensis not found. Install NSIS 3 (winget install NSIS.NSIS, or unzip nsis-3.x.zip from https://sourceforge.net/projects/nsis/ into ' + tools.cacheDir + ') or set NSIS_HOME');
    else {
      const out = path.join(dist, 'EEM-' + V + '-setup.exe');
      fs.rmSync(out, { force: true });
      // MSYS-style argument mangling does not apply to spawnSync; "-" prefixes avoid the "/D" ambiguity.
      const r = run(mk, ['-V2', '-DVERSION=' + V, '-DSTAGE=' + stage, '-DOUTFILE=' + out, '-DICON=' + icon, '-DART=' + path.join(root, 'installer', 'art'), path.join(root, 'installer', 'eem.nsi')], { cwd: root });
      if (r.status === 0 && fs.existsSync(out)) ok('NSIS setup', out); else miss('NSIS setup', 'makensis failed:\n' + r.stdout + r.stderr);
    }
  }

  if (!skip.has('msi')) {
    const wix = tools.findWix();
    if (!haveWinExes) miss('MSI', 'needs EEM.exe (the Windows executables step did not run)');
    else if (!wix) miss('MSI', 'wix not found. Install it with: dotnet tool install --global wix, then wix extension add -g WixToolset.UI.wixext (WiX 3 candle/light cannot build installer/eem.wxs, which is v4+ syntax)');
    else {
      const out = path.join(dist, 'EEM-' + V + '.msi');
      fs.rmSync(out, { force: true });
      fs.rmSync(out.replace(/\.msi$/, '.wixpdb'), { force: true });
      const r = run(wix, ['build', path.join(root, 'installer', 'eem.wxs'), '-ext', 'WixToolset.UI.wixext', '-arch', 'x64',
        '-d', 'Version=' + V, '-d', 'IconFile=' + icon, '-d', 'Stage=' + stage, '-d', 'Art=' + path.join(root, 'installer', 'art'), '-o', out], { cwd: root });
      fs.rmSync(out.replace(/\.msi$/, '.wixpdb'), { force: true }); // debug symbols, not shipped
      if (r.status === 0 && fs.existsSync(out)) ok('MSI', out); else miss('MSI', 'wix build failed:\n' + r.stdout + r.stderr);
    }
  }

  if (!skip.has('bi')) {
    if (!haveWinExes) miss('BetterInstaller setup', 'needs EEM.exe (the Windows executables step did not run)');
    else {
      const r = run(process.execPath, [path.join(root, 'tools', 'build_installer.cjs'), '--stage', stage, '--out', dist], { cwd: root, stdio: 'inherit' });
      const out = path.join(dist, 'EEM-' + V + '-installer.exe');
      if (r.status === 0 && fs.existsSync(out)) ok('BetterInstaller setup', out); else miss('BetterInstaller setup', 'tools/build_installer.cjs failed (needs git + cargo/Rust the first time; see its output above). Use --skip bi to leave it out');
    }
  }

  // ---- 6. checksums of what is in dist/ (top level files only)
  const names = fs.readdirSync(dist, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.endsWith('.sha256') && ((e.name.startsWith('EEM-' + V) && !/-all\.zip$/.test(e.name)) || /^(eem|EEM)-.*(\.exe|\.tar\.gz|-linux-x64)$/.test(e.name))).map((e) => e.name).sort();
  const sums = names.map((n) => crypto.createHash('sha256').update(fs.readFileSync(path.join(dist, n))).digest('hex') + '  ' + n);
  fs.writeFileSync(path.join(dist, 'SHA256SUMS'), sums.join('\n') + '\n');
  fs.rmSync(stage, { recursive: true, force: true });

  console.log('\n[build_all] dist/ (' + dist + ')');
  for (const n of names) console.log('  ' + String(fs.statSync(path.join(dist, n)).size).padStart(12) + '  ' + n);
  console.log('  SHA256SUMS (' + names.length + ' files)');
  const missing = results.filter((r) => r.status !== 'ok');
  if (missing.length) { console.log('\n[build_all] NOT BUILT:'); for (const m of missing) console.log('  - ' + m.name + ': ' + m.note); process.exit(1); }
  console.log('[build_all] all artifacts built (unsigned, nothing committed or published)');
})().catch((e) => { console.error('[build_all] ' + (e && e.stack || e)); process.exit(1); });
