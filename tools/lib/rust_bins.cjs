'use strict';
// The Rust programs a release ships, and the ONE place their shipped names and folders are decided.
// Every packaging script (build_rust, build_all, release, release_all, workshop, build_installer) reads
// them from here; the docs name this file.
//
//   crate        cargo output          shipped as                where it ships
//   app-native   eem-app(.exe)         EEM.exe                   the app folder root, the mod's bin\
//   server-rs    eem-server(.exe)      eem-server.exe            next to EEM.exe
//   server-rs    eem(.exe)             cli\eem.exe               NEVER next to EEM.exe: Windows file names
//                                                                ignore case, so eem.exe there IS EEM.exe
//   (pin)        installer/bi/setup/cloudflared.json -> setup\cloudflared.json next to EEM.exe
//
// Why EEM.exe: the game's extension starts exactly `<mod>\bin\eem-server.exe`, else `<mod>\bin\EEM.exe
// --eem-server`, else the newest `EEM.exe` it finds (mod bin\, Workshop copies, the installed one), and
// reads the tunnel pin from `<mod>\bin\setup\cloudflared.json` or `<app>\setup\cloudflared.json`. The app
// (app-native/src/core/server.rs, tunnel.rs) looks next to itself and in setup\. Cargo keeps the name
// `eem-app` so the app and the server-rs `eem` never meet in one target folder.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..', '..');
const isWin = process.platform === 'win32';
const exe = (n, win) => n + ((win === undefined ? isWin : win) ? '.exe' : '');

const APP = 'EEM.exe';
const SERVER = 'eem-server.exe';
const CLI_DIR = 'cli';
const CLI = 'eem.exe';
const PIN_SRC = path.join(root, 'installer', 'bi', 'setup', 'cloudflared.json');
const PIN_REL = 'setup/cloudflared.json';
const LINUX_TARGET = 'x86_64-unknown-linux-musl';
// The same server for 64-bit ARM (Raspberry Pi 4/5, ARM VPS): built when that Rust target is installed.
const LINUX_ARM_TARGET = 'aarch64-unknown-linux-musl';
// The Linux app: cargo's own name (no clash with the command line `eem` on a case-sensitive system), built in
// Docker by tools/linux_app.cjs and shipped in eem-app-<v>-linux-x64.tar.gz with eem-server and eem.
const LINUX_APP = 'eem-app';
// What a shipped app folder holds, relative to it (the Windows names).
const APP_FILES = [APP, SERVER, PIN_REL, CLI_DIR + '/' + CLI];

const CRATES = {
  app: { dir: 'app-native', bin: 'eem-app' },
  server: { dir: 'server-rs', bin: 'eem-server' },
  cli: { dir: 'server-rs', bin: 'eem' }
};

/** Where cargo writes a crate: <base>/<crate dir> when a base is given (or CARGO_TARGET_DIR), else <crate>/target. */
function targetDir(crateDir, base) {
  const b = base || process.env.CARGO_TARGET_DIR || '';
  return b ? path.join(path.resolve(b), crateDir) : path.join(root, crateDir, 'target');
}

/** The cargo output file of one program. target: undefined (host) or a triple. */
function outFile(which, opts) {
  const o = opts || {};
  const c = CRATES[which];
  const t = targetDir(c.dir, o.targetDir);
  const win = o.target ? /windows/.test(o.target) : isWin;
  return path.join(t, o.target || '', 'release', exe(c.bin, win));
}

function installedTargets() {
  const r = spawnSync('rustup', ['target', 'list', '--installed'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
}

/** cargo build --release for one crate folder. Returns { ok, out } (out = the last lines on failure). */
function cargoBuild(crateDir, opts) {
  const o = opts || {};
  const a = ['build', '--release', '--target-dir', targetDir(crateDir, o.targetDir)];
  if (o.target) a.push('--target', o.target);
  if (o.locked) a.push('--locked');
  const env = Object.assign({}, process.env, o.env || {});
  delete env.CARGO_TARGET_DIR; // --target-dir says it, and one variable must not move both crates into one folder
  const r = spawnSync('cargo', a, { cwd: path.join(root, crateDir), env, encoding: 'utf8', maxBuffer: 64 << 20, windowsHide: true });
  const out = (r.stdout || '') + (r.stderr || '');
  return { ok: !r.error && r.status === 0, out: r.error ? String(r.error.message) : out };
}

/** The Linux build env: a static musl binary linked by rust-lld, so no C toolchain is needed (server-rs/README.md). */
function linuxEnv() {
  return { CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER: 'rust-lld', CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER: 'rust-lld' };
}

/** Lay out an app folder (Windows names) from the three binaries: EEM.exe, eem-server.exe, cli\eem.exe, setup\cloudflared.json. */
function layoutApp(dest, bins) {
  fs.mkdirSync(path.join(dest, CLI_DIR), { recursive: true });
  fs.mkdirSync(path.join(dest, 'setup'), { recursive: true });
  fs.copyFileSync(bins.app, path.join(dest, APP));
  fs.copyFileSync(bins.server, path.join(dest, SERVER));
  fs.copyFileSync(bins.cli, path.join(dest, CLI_DIR, CLI));
  fs.copyFileSync(PIN_SRC, path.join(dest, PIN_REL));
}

/** Missing members of an app folder laid out by layoutApp, [] when complete. */
function checkApp(dir) {
  return APP_FILES.filter((f) => !fs.existsSync(path.join(dir, f)));
}

/** dist/rust (tools/build_rust.cjs): windows/ is the portable app folder, linux/ the static Linux binaries and
 *  the Linux app (eem-app), linux-arm64/ the static aarch64 server and command line. */
function distDir(dist) { return path.join(dist, 'rust'); }

/** The built mod every package copies: build/@EEM (tools/pack_pbo.py), or EEM_MOD_DIR when
 *  tools/build_release.cjs --out packs it somewhere else, so a scratch release leaves build/ alone. */
function modDir() { return path.resolve(process.env.EEM_MOD_DIR || path.join(root, 'build', '@EEM')); }
/** Arguments for python: tools/pack_pbo.py writing the mod into modDir() (the same as its defaults when EEM_MOD_DIR is unset). */
function packArgs() { return [path.join(root, 'tools', 'pack_pbo.py'), path.join(root, 'addon'), path.join(modDir(), 'addons', 'eem.pbo')]; }

module.exports = {
  APP, SERVER, CLI_DIR, CLI, PIN_SRC, PIN_REL, LINUX_TARGET, LINUX_ARM_TARGET, LINUX_APP, APP_FILES, CRATES,
  targetDir, outFile, installedTargets, cargoBuild, linuxEnv, layoutApp, checkApp, distDir, modDir, packArgs
};
