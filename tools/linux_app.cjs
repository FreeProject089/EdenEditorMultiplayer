'use strict';
// The EEM app for Linux: build it, and pack it with the server and the command line into one tar.gz.
//
//   node tools/linux_app.cjs build --out DIR               build eem-app in Docker (Debian 11 base), into DIR/eem-app
//   node tools/linux_app.cjs pack --app F --server F --cli F --out DIR
//                                                          write DIR/eem-app-<v>-linux-x64.tar.gz
//
// Why Docker: the app links against glibc, and a binary runs only on systems whose glibc is at least the one it
// was built against. Building on Debian 11 (glibc 2.31) covers Ubuntu 20.04+, Debian 11+, Fedora 32+ and the
// rest of that generation. Windows has no Linux C linker; a container has one, and the same image builds it in
// CI (.github/workflows/linux.yml). The source is mounted read-only; cargo's output and registry cache live in
// two named volumes (eem-linux-app-target, eem-linux-app-cargo), which `docker volume rm` deletes.
//
// The package (top folder eem-app-<v>-linux-x64/): eem-app, eem-server, eem (all 755), install-app.sh and
// uninstall-app.sh (755), eem.png (assets/icon/eem-256.png), README.txt, version.json, LICENSE.
// Nothing is signed or published. tools/build_rust.cjs and tools/build_all.cjs call this file.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { tarGz } = require('./lib/tar.cjs');

const root = path.resolve(__dirname, '..');
// rust:1.96-bullseye, pinned. Move it with: docker buildx imagetools inspect rust:1.96-bullseye
const IMAGE = 'rust:1.96-bullseye@sha256:21d112adb6ab370d39eef8f861f10b42342419b9569e7a05dac15e19eb65a3b4';
const GLIBC = '2.31';
const ver = () => JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
const tail = (s) => String(s || '').split(/\r?\n/).filter((l) => l.trim()).slice(-20).join('\n');

/** True when a Docker engine answers and runs Linux containers. */
function dockerReady() {
  const r = spawnSync('docker', ['info', '--format', '{{.OSType}}'], { encoding: 'utf8', windowsHide: true });
  return !r.error && r.status === 0 && r.stdout.trim() === 'linux';
}

/** cargo build --release --locked of app-native inside IMAGE; the binary lands in outDir/eem-app. { ok, out }. */
function dockerBuild(outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const a = ['run', '--rm',
    '-v', root + ':/src:ro',
    '-v', 'eem-linux-app-target:/target',
    '-v', 'eem-linux-app-cargo:/usr/local/cargo/registry',
    '-v', path.resolve(outDir) + ':/out',
    '-w', '/src/app-native', '-e', 'CARGO_TARGET_DIR=/target',
    IMAGE, 'sh', '-c', 'cargo build --release --locked && cp /target/release/eem-app /out/eem-app'];
  // MSYS_NO_PATHCONV: from Git Bash, /src and /out would otherwise be rewritten into Windows paths.
  const r = spawnSync('docker', a, { encoding: 'utf8', maxBuffer: 64 << 20, windowsHide: true, env: Object.assign({}, process.env, { MSYS_NO_PATHCONV: '1' }) });
  const out = (r.stdout || '') + (r.stderr || '');
  const f = path.join(outDir, 'eem-app');
  const ok = !r.error && r.status === 0 && fs.existsSync(f) && fs.readFileSync(f).readUInt32BE(0) === 0x7f454c46;
  return { ok, out: r.error ? String(r.error.message) : tail(out) };
}

function readme(v) {
  return [
    'EEM ' + v + ' for Linux (x86_64), unsigned test build',
    '',
    'The EEM app (eem-app), the session server it starts (eem-server) and the command line (eem).',
    '',
    'Install for your user (no sudo):   ./install-app.sh      then start "EEM" from your menu, or run eem-app',
    'Remove:                            ~/.local/share/eem-app/uninstall-app.sh',
    'Or run it from here:               ./eem-app',
    '',
    'Needs: glibc ' + GLIBC + ' or newer (Ubuntu 20.04+, Debian 11+, Fedora 32+, any current distribution),',
    'a Wayland or X11 desktop with OpenGL (Mesa is enough), and libxkbcommon (installed on every desktop).',
    'File dialogs use zenity or kdialog when one is installed.',
    '',
    'On Linux the app hosts and joins sessions and runs the server. Starting Arma 3 from the app is not',
    'available yet on Linux: Arma runs through Steam and Proton there; start it from Steam with the EEM mod.',
    'The internet tunnel (cloudflared) is Windows only in this version: share a LAN, VPN or forwarded address.',
    '',
    'Your settings and sessions: ~/.local/share/EEM and ~/.config/eem (kept when you uninstall).',
    ''
  ].join('\n');
}

/** The tar.gz. files: { app, server, cli } paths. Returns the written file. */
function pack(files, outDir) {
  const v = ver().addon;
  const top = 'eem-app-' + v + '-linux-x64/';
  const elf = (f, n) => { const b = fs.readFileSync(f); if (b.readUInt32BE(0) !== 0x7f454c46) throw new Error(n + ' (' + f + ') is not a Linux ELF binary'); return b; };
  const lf = (f) => Buffer.from(fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'));
  const kit = path.join(root, 'installer', 'kit', 'linux');
  const entries = [
    { name: top, dir: true },
    { name: top + 'eem-app', data: elf(files.app, 'eem-app'), mode: 0o755 },
    { name: top + 'eem-server', data: elf(files.server, 'eem-server'), mode: 0o755 },
    { name: top + 'eem', data: elf(files.cli, 'eem'), mode: 0o755 },
    { name: top + 'install-app.sh', data: lf(path.join(kit, 'install-app.sh')), mode: 0o755 },
    { name: top + 'uninstall-app.sh', data: lf(path.join(kit, 'uninstall-app.sh')), mode: 0o755 },
    { name: top + 'eem.png', data: fs.readFileSync(path.join(root, 'assets', 'icon', 'eem-256.png')), mode: 0o644 },
    { name: top + 'README.txt', data: Buffer.from(readme(v)), mode: 0o644 },
    { name: top + 'version.json', data: fs.readFileSync(path.join(root, 'version.json')), mode: 0o644 },
    { name: top + 'LICENSE', data: lf(path.join(root, 'LICENSE')), mode: 0o644 }
  ];
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, 'eem-app-' + v + '-linux-x64.tar.gz');
  fs.writeFileSync(out, tarGz(entries, Math.floor(fs.statSync(path.join(root, 'version.json')).mtimeMs / 1000)));
  return out;
}

module.exports = { IMAGE, GLIBC, dockerReady, dockerBuild, pack, readme };

if (require.main === module) {
  const args = process.argv.slice(2);
  const argOf = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
  const outDir = path.resolve(argOf('--out') || path.join(root, 'dist'));
  if (args[0] === 'build') {
    if (!dockerReady()) { console.error('[linux_app] no Docker engine running Linux containers: start Docker, or build in CI (.github/workflows/linux.yml)'); process.exit(1); }
    const r = dockerBuild(outDir);
    if (!r.ok) { console.error('[linux_app] build failed:\n' + r.out); process.exit(1); }
    console.log('[linux_app] built ' + path.join(outDir, 'eem-app'));
  } else if (args[0] === 'pack') {
    const files = { app: argOf('--app'), server: argOf('--server'), cli: argOf('--cli') };
    for (const [k, f] of Object.entries(files)) if (!f || !fs.existsSync(f)) { console.error('[linux_app] --' + k + ' FILE is required (got ' + f + ')'); process.exit(1); }
    console.log('[linux_app] wrote ' + pack(files, outDir));
  } else {
    console.error('usage: node tools/linux_app.cjs build --out DIR | pack --app F --server F --cli F --out DIR');
    process.exit(1);
  }
}
