'use strict';
// One command: every distributable into dist/.
//
//   node tools/build_all.cjs [--no-pack] [--skip nsis,msi,bi,linux,linux-app,win,zip] [--out DIR]
//
// The programs are the Rust ones, built by tools/build_rust.cjs into dist/rust/ (run it first; build_release
// does): dist/rust/windows is the app folder (EEM.exe, eem-server.exe, cli/eem.exe, setup/cloudflared.json),
// dist/rust/linux the static Linux server and command line. Names: tools/lib/rust_bins.cjs.
//
// dist/EEM-<v>.zip                    portable Windows folder (mod with bin/ = the app), tools/release.cjs
// dist/EEM-<v>-setup.exe              NSIS installer (app + server + mod), machine-wide
// dist/EEM-<v>.msi                    WiX installer, same content
// dist/EEM-<v>-installer.exe          BetterInstaller setup (primary Windows installer, per-user; tools/build_installer.cjs)
// dist/EEM-win-x64.exe                the EEM app (native, app-native/)
// dist/eem-server-win-x64.exe         the server (server-rs/)
// dist/eem-cli-win-x64.exe            the command line (server-rs/, `eem`)
// dist/eem-server-linux-x64           the server for Linux x86_64 (static, musl)
// dist/eem-cli-linux-x64              the command line for Linux x86_64 (static, musl)
// dist/eem-server-<v>-linux.tar.gz    the Linux server, start.sh and a systemd unit (no runtime to install)
// dist/eem-app-<v>-linux-x64.tar.gz  the Linux app with eem-server and eem, install-app.sh (tools/linux_app.cjs)
// dist/eem-server-linux-arm64, dist/eem-cli-linux-arm64   aarch64, when build_rust made them
// dist/SHA256SUMS
//
// Build-time tools only: makensis (NSIS 3), `wix` (WiX v4+ dotnet tool), BetterInstaller (cargo, cached in
// ~/.eem-tools). A missing tool skips its artifact, names what is missing, and the exit code is 1 so a half
// build is never mistaken for a full one. Nothing is signed, committed or published.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const tools = require('./lib/tools.cjs');
const rb = require('./lib/rust_bins.cjs');
const ship = require('./lib/ship_filter.cjs');
const { tarGz } = require('./lib/tar.cjs');
const legal = require('./lib/legal.cjs');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const argOf = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const skip = new Set((argOf('--skip') || '').split(',').filter(Boolean));
const dist = path.resolve(argOf('--out') || path.join(root, 'dist'));
const ver = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
const V = ver.addon;
const icon = path.join(root, 'assets', 'icon', 'eem.ico'); // python tools/gen_ico.py rebuilds it
const stage = path.join(dist, '.stage');
const app = path.join(stage, 'app');
const rustWin = path.join(rb.distDir(dist), 'windows');
const rustLinux = path.join(rb.distDir(dist), 'linux');
const example = path.join(root, 'server-rs', 'packaging', 'eem-server.example.json');
const results = []; // { name, file?, status, note }
const say = (m) => console.log('[build_all] ' + m);
const ok = (name, file) => { results.push({ name, file, status: 'ok' }); say('ok       ' + name + '  ' + path.basename(file) + '  ' + fs.statSync(file).size + ' bytes'); };
const miss = (name, why) => { results.push({ name, status: 'MISSING', note: why }); say('MISSING  ' + name + ': ' + why); };

fs.mkdirSync(dist, { recursive: true });
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(app, { recursive: true });

const junk = (s, e) => !/^(node_modules|data|\.git)$/.test(e.name) && !/\.(log|pem|bikey|bisign|tmp)$/i.test(e.name) && e.name !== 'admin.token' && (e.isDirectory() || ship.ok(e.name));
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
  // 0. the addon (PBO) is a prerequisite of everything else
  if (!args.includes('--no-pack')) {
    let packed = false;
    for (const py of ['python', 'python3', 'py']) {
      const r = run(py, rb.packArgs(), { cwd: root, stdio: 'inherit' });
      if (!r.error && r.status === 0) { packed = true; break; }
    }
    if (!packed) { console.error('[build_all] tools/pack_pbo.py failed (Python 3 needed); use --no-pack to reuse build/@EEM'); process.exit(1); }
  }
  for (const f of ['addons/eem.pbo', 'EEM_x64.dll', 'mod.cpp']) {
    if (!fs.existsSync(path.join(rb.modDir(), f))) { console.error('[build_all] missing build/@EEM/' + f + ' (python tools/pack_pbo.py; the DLL comes from extension\\build.bat)'); process.exit(1); }
  }

  // 1. the Windows programs (tools/build_rust.cjs): the app folder, and one loose copy of each for dist/
  const appMissing = fs.existsSync(rustWin) ? rb.checkApp(rustWin) : rb.APP_FILES;
  const haveWinExes = appMissing.length === 0;
  if (!haveWinExes) miss('Windows programs', 'dist/rust/windows is incomplete (' + appMissing.join(', ') + '): run node tools/build_rust.cjs first');
  else if (!skip.has('win')) {
    for (const [src, name, label] of [[rb.APP, 'EEM-win-x64.exe', 'EEM app (Windows)'], [rb.SERVER, 'eem-server-win-x64.exe', 'server (Windows)'], [rb.CLI_DIR + '/' + rb.CLI, 'eem-cli-win-x64.exe', 'command line (Windows)']]) {
      const out = path.join(dist, name);
      fs.copyFileSync(path.join(rustWin, src), out); ok(label, out);
    }
  }

  // 2. zip: the portable Windows folder (tools/release.cjs)
  if (!skip.has('zip')) {
    const r = run(process.execPath, [path.join(root, 'tools', 'release.cjs'), '--no-pack', '--out', dist], { cwd: root, stdio: 'inherit' });
    const z = path.join(dist, 'EEM-' + V + '.zip');
    if (r.status === 0 && fs.existsSync(z)) ok('zip', z); else miss('zip', 'tools/release.cjs failed');
  }

  // 3. Linux: the static binaries + tar.gz
  if (!skip.has('linux')) {
    const srv = path.join(rustLinux, 'eem-server'), cli = path.join(rustLinux, 'eem');
    if (!fs.existsSync(srv) || !fs.existsSync(cli)) miss('Linux binaries', 'dist/rust/linux is missing: node tools/build_rust.cjs (needs rustup target add ' + rb.LINUX_TARGET + '), or --skip linux');
    else {
      for (const [src, name, label] of [[srv, 'eem-server-linux-x64', 'server (Linux x64, static)'], [cli, 'eem-cli-linux-x64', 'command line (Linux x64, static)']]) {
        const out = path.join(dist, name);
        fs.copyFileSync(src, out); ok(label, out);
      }
      try {
        const top = 'eem-server-' + ver.server + '-linux/';
        const readme = 'EEM server ' + ver.server + ' (Linux x86_64, static binary, unsigned test build)\n\n' +
          'Nothing to install: eem-server and eem (the command line) are static binaries.\n\n' +
          '  ./start.sh                run in the foreground (creates eem-server.json and admin.token on first run)\n' +
          '  ./eem status              the command line, against the server on this machine\n' +
          '  systemd: see eem-server.service (the header lists the commands)\n\n' +
          'Open TCP 8090. Give testers the address and the session password, never admin.token.\n' +
          'Docs: docs/user/hosting.md and docs/dev/server.md in the repository.\n';
        const startSh = fs.readFileSync(path.join(root, 'installer', 'kit', 'linux', 'start.sh'), 'utf8').replace(/\r\n/g, '\n');
        const unit = fs.readFileSync(path.join(root, 'deploy', 'linux', 'eem-server.service'), 'utf8').replace(/\r\n/g, '\n');
        const tgz = tarGz([
          { name: top, dir: true },
          { name: top + 'eem-server', data: fs.readFileSync(srv), mode: 0o755 },
          { name: top + 'eem', data: fs.readFileSync(cli), mode: 0o755 },
          { name: top + 'start.sh', data: Buffer.from(startSh), mode: 0o755 },
          { name: top + 'eem-server.service', data: Buffer.from(unit), mode: 0o644 },
          { name: top + 'eem-server.example.json', data: fs.readFileSync(example), mode: 0o644 },
          { name: top + 'version.json', data: fs.readFileSync(path.join(root, 'version.json')), mode: 0o644 },
          { name: top + 'README.txt', data: Buffer.from(readme), mode: 0o644 }
        ], Math.floor(fs.statSync(path.join(root, 'version.json')).mtimeMs / 1000));
        const tp = path.join(dist, 'eem-server-' + V + '-linux.tar.gz');
        fs.writeFileSync(tp, tgz); ok('tar.gz (Linux server, start.sh, systemd)', tp);
      } catch (e) { miss('Linux tar.gz', e.message); }
      // The Linux app with the server and the command line, one tar.gz (tools/linux_app.cjs packs it).
      const linApp = path.join(rustLinux, rb.LINUX_APP);
      if (skip.has('linux-app')) say('skipped  Linux app (--skip linux-app)');
      else if (!fs.existsSync(linApp)) miss('Linux app', 'dist/rust/linux/' + rb.LINUX_APP + ' is missing: node tools/build_rust.cjs with Docker running, or the eem-app-linux artifact of .github/workflows/linux.yml');
      else {
        try { ok('tar.gz (Linux app, server, command line)', require('./linux_app.cjs').pack({ app: linApp, server: srv, cli }, dist)); } catch (e) { miss('Linux app tar.gz', e.message); }
      }
    }
    // aarch64 server and command line: only when build_rust made them (optional target).
    const arm = path.join(rb.distDir(dist), 'linux-arm64');
    for (const [src, name, label] of [['eem-server', 'eem-server-linux-arm64', 'server (Linux arm64, static)'], ['eem', 'eem-cli-linux-arm64', 'command line (Linux arm64, static)']]) {
      if (fs.existsSync(path.join(arm, src))) { fs.copyFileSync(path.join(arm, src), path.join(dist, name)); ok(label, path.join(dist, name)); }
    }
  }

  // 4. installers: stage the install tree. The app folder from build_rust, the mod, docs, legal texts, setup helpers.
  if (haveWinExes && (!skip.has('nsis') || !skip.has('msi') || !skip.has('bi'))) {
    copyTree(rustWin, app, (s, e) => e.isDirectory() || ship.ok(e.name));   // no .pdb or key next to the exes
    copyTree(rb.modDir(), path.join(app, 'build', '@EEM'), junk);
    copyTree(rb.modDir(), path.join(stage, 'mod'), junk); // second copy: WiX harvests by source path
    fs.mkdirSync(path.join(app, 'docs', 'user'), { recursive: true });
    for (const f of fs.readdirSync(path.join(root, 'docs', 'user'))) if (f.endsWith('.md')) fs.copyFileSync(path.join(root, 'docs', 'user', f), path.join(app, 'docs', 'user', f));
    fs.copyFileSync(example, path.join(app, 'eem-server.example.json'));
    // legal texts (Terms of Use, Privacy Policy, LICENSE) + the helper scripts the optional components use
    copyTree(legal.legalDir, path.join(app, 'legal'), junk);
    fs.copyFileSync(path.join(root, 'LICENSE'), path.join(app, 'LICENSE.txt'));
    for (const f of ['get-cloudflared.ps1', 'remove-mod.ps1']) fs.copyFileSync(path.join(root, 'installer', 'bi', 'setup', f), path.join(app, 'setup', f));
    // licence pages: plain text for NSIS (UTF-8 with BOM, CRLF), RTF for WiX (English then French)
    for (const l of ['en', 'fr']) fs.writeFileSync(path.join(stage, 'license_' + l + '.txt'), '﻿' + CRLF(legal.licenseText(l)));
    fs.writeFileSync(path.join(stage, 'license.rtf'), legal.rtf([legal.licenseText('en'), '='.repeat(70), 'FRANCAIS', '='.repeat(70), '', legal.licenseText('fr')].join('\n')));
    fs.copyFileSync(path.join(root, 'version.json'), path.join(app, 'version.json'));
    fs.writeFileSync(path.join(app, 'README.txt'), CRLF(
      'EEM ' + V + ' (unsigned test build)\n\n' +
      'Start menu > EEM > EEM Launcher opens the EEM app.\n' +
      'Start menu > EEM > EEM Server (host a session) runs eem-server.exe --host on your network (TCP 8090; it prints where the admin token file is, never the token).\n' +
      'The mod is in <Arma 3>\\@EEM. Start Arma WITHOUT BattlEye (the mod is not signed).\n' +
      'Command line: cli\\eem.exe status   (the server on this PC; cli\\eem.exe --help lists the words)\n' +
      'Docs: the docs folder. Never share admin.token.\n'));
    const bad = [];
    (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/(^|[\\/])(admin\.token|\.env|eem-server\.json)$|\.(pem|bikey|bisign|log)$/i.test(f)) bad.push(f); } })(app);
    if (bad.length) { console.error('[build_all] forbidden files in the install tree: ' + bad.join(', ')); process.exit(1); }
  }

  if (!skip.has('nsis')) {
    const mk = tools.findMakensis();
    if (!haveWinExes) miss('NSIS setup', 'needs the Windows programs (node tools/build_rust.cjs)');
    else if (!mk) miss('NSIS setup', 'makensis not found. Install NSIS 3 (winget install NSIS.NSIS, or unzip nsis-3.x.zip from https://sourceforge.net/projects/nsis/ into ' + tools.cacheDir + ') or set NSIS_HOME');
    else {
      const out = path.join(dist, 'EEM-' + V + '-setup.exe');
      fs.rmSync(out, { force: true });
      // MSYS-style argument mangling does not apply to spawnSync; "-" prefixes avoid the "/D" ambiguity.
      const r = run(mk, ['-V2', '-DVERSION=' + V, '-DSTAGE=' + stage, '-DOUTFILE=' + out, '-DICON=' + icon, '-DART=' + path.join(root, 'installer', 'art'), '-DNODE=' + process.execPath, path.join(root, 'installer', 'eem.nsi')], { cwd: root });
      if (r.status === 0 && fs.existsSync(out)) ok('NSIS setup', out); else miss('NSIS setup', 'makensis failed:\n' + r.stdout + r.stderr);
    }
  }

  if (!skip.has('msi')) {
    const wix = tools.findWix();
    if (!haveWinExes) miss('MSI', 'needs the Windows programs (node tools/build_rust.cjs)');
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
    if (!haveWinExes) miss('BetterInstaller setup', 'needs the Windows programs (node tools/build_rust.cjs)');
    else {
      const r = run(process.execPath, [path.join(root, 'tools', 'build_installer.cjs'), '--stage', stage, '--out', dist], { cwd: root, stdio: 'inherit' });
      const out = path.join(dist, 'EEM-' + V + '-installer.exe');
      if (r.status === 0 && fs.existsSync(out)) ok('BetterInstaller setup', out); else miss('BetterInstaller setup', 'tools/build_installer.cjs failed (needs git + cargo/Rust the first time; see its output above). Use --skip bi to leave it out');
    }
  }

  // 5. checksums of what is in dist/ (top level files only)
  const names = fs.readdirSync(dist, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.endsWith('.sha256') && ((e.name.startsWith('EEM-' + V) && !/-all\.zip$/.test(e.name)) || /^(eem|EEM)-.*(\.exe|\.tar\.gz|-linux-x64|-linux-arm64)$/.test(e.name))).map((e) => e.name).sort();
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
