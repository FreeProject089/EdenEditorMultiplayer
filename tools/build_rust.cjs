'use strict';
// Build the Rust programs a release ships and lay them out in dist/rust/.
//
//   node tools/build_rust.cjs [--out DIR] [--target-dir DIR] [--skip-linux] [--skip-linux-app] [--skip-cargo]
//
//   dist/rust/windows/   EEM.exe (app-native, cargo name eem-app), eem-server.exe, cli/eem.exe,
//                        setup/cloudflared.json: the portable app folder, as every package ships it
//   dist/rust/linux/     eem-server, eem: static x86_64 musl binaries (no C toolchain: rust-lld links them),
//                        and eem-app, the Linux app, built in Docker on Debian 11 (tools/linux_app.cjs)
//   dist/rust/linux-arm64/  eem-server, eem for aarch64, only when that Rust target is installed (a note says
//                        so otherwise: rustup target add aarch64-unknown-linux-musl)
//
// Names and folders come from tools/lib/rust_bins.cjs, the one place they are decided.
// --target-dir puts each crate under DIR/<crate> instead of <crate>/target (CARGO_TARGET_DIR does the same).
// --skip-cargo reuses what cargo built last. --skip-linux leaves dist/rust/linux out. --skip-linux-app leaves out
// the Linux app only (it needs a running Docker engine; without one it is reported NOT BUILT, exit 1).
// The app's FileVersion must equal version.json "launcher" (the extension picks the newest EEM.exe by it).
// Exit 1 when something was not built, naming what is missing. Nothing is signed or published.
const fs = require('node:fs');
const path = require('node:path');
const rb = require('./lib/rust_bins.cjs');
const linuxApp = require('./linux_app.cjs');
const { exeVersionString } = require('./workshop.cjs');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const argOf = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const dist = path.resolve(argOf('--out') || path.join(root, 'dist'));
const targetDirArg = argOf('--target-dir');
const ver = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
const say = (m) => console.log('[build_rust] ' + m);
const human = (n) => (n >= 1 << 20 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1024).toFixed(0) + ' KB');
const tail = (s) => s.split(/\r?\n/).filter((l) => l.trim()).slice(-20).join('\n');
const missing = [];
const notes = []; // reported, not failures

function main() {
if (process.platform !== 'win32') { console.error('[build_rust] the Windows programs are built on Windows (MSVC toolchain); on Linux build server-rs with cargo directly (server-rs/README.md)'); process.exit(1); }

const out = rb.distDir(dist);
fs.rmSync(out, { recursive: true, force: true });

// 1. Windows: the server and its command line (one cargo call), then the app.
if (!args.includes('--skip-cargo')) {
  for (const dir of ['server-rs', 'app-native']) {
    say('cargo build --release in ' + dir + ' (target ' + rb.targetDir(dir, targetDirArg) + ')');
    // --locked: the lock file in git is what ships (security/deps.mjs checks it); cargo may not change it here.
    const r = rb.cargoBuild(dir, { targetDir: targetDirArg, locked: fs.existsSync(path.join(root, dir, 'Cargo.lock')) });
    if (!r.ok) { console.error('[build_rust] cargo build failed in ' + dir + ':\n' + tail(r.out)); process.exit(1); }
  }
}
const bins = { app: rb.outFile('app', { targetDir: targetDirArg }), server: rb.outFile('server', { targetDir: targetDirArg }), cli: rb.outFile('cli', { targetDir: targetDirArg }) };
for (const [k, f] of Object.entries(bins)) if (!fs.existsSync(f)) { console.error('[build_rust] missing ' + k + ' binary ' + f + ' (run without --skip-cargo)'); process.exit(1); }
const appBuf = fs.readFileSync(bins.app);
for (const key of ['FileVersion', 'ProductVersion']) {
  const s = exeVersionString(appBuf, key);
  if (s !== ver.launcher) { console.error('[build_rust] ' + bins.app + ': ' + key + ' "' + s + '", version.json launcher ' + ver.launcher + ' (app-native/build.rs writes it: rebuild)'); process.exit(1); }
}
const win = path.join(out, 'windows');
rb.layoutApp(win, bins);
for (const f of rb.APP_FILES) say('ok  windows/' + f.padEnd(24) + human(fs.statSync(path.join(win, f)).size));

// 2. Linux: static musl builds of the server and its command line.
if (!args.includes('--skip-linux')) {
  const lin = path.join(out, 'linux');
  if (!rb.installedTargets().includes(rb.LINUX_TARGET)) {
    missing.push('Linux binaries: the Rust target is not installed (rustup target add ' + rb.LINUX_TARGET + '), or --skip-linux');
  } else {
    let ok = true;
    if (!args.includes('--skip-cargo')) {
      say('cargo build --release --target ' + rb.LINUX_TARGET + ' in server-rs (linker rust-lld)');
      const r = rb.cargoBuild('server-rs', { targetDir: targetDirArg, target: rb.LINUX_TARGET, env: rb.linuxEnv(), locked: true });
      if (!r.ok) { ok = false; missing.push('Linux binaries: cargo failed:\n' + tail(r.out)); }
    }
    if (ok) {
      fs.mkdirSync(lin, { recursive: true });
      for (const [which, name] of [['server', 'eem-server'], ['cli', 'eem']]) {
        const f = rb.outFile(which, { targetDir: targetDirArg, target: rb.LINUX_TARGET });
        if (!fs.existsSync(f)) { missing.push('Linux ' + name + ': ' + f + ' not found'); continue; }
        const b = fs.readFileSync(f);
        if (b.readUInt32BE(0) !== 0x7f454c46) { missing.push('Linux ' + name + ' is not an ELF file'); continue; }
        fs.writeFileSync(path.join(lin, name), b, { mode: 0o755 });
        say('ok  linux/' + name.padEnd(26) + human(b.length));
      }
    }
  }

  // aarch64: the same server for ARM boards and VPS. Optional: a missing target is a note, not a failure.
  if (!rb.installedTargets().includes(rb.LINUX_ARM_TARGET)) {
    notes.push('aarch64 Linux server not built: rustup target add ' + rb.LINUX_ARM_TARGET);
  } else {
    let ok = true;
    if (!args.includes('--skip-cargo')) {
      say('cargo build --release --target ' + rb.LINUX_ARM_TARGET + ' in server-rs (linker rust-lld)');
      const r = rb.cargoBuild('server-rs', { targetDir: targetDirArg, target: rb.LINUX_ARM_TARGET, env: rb.linuxEnv(), locked: true });
      if (!r.ok) { ok = false; missing.push('aarch64 Linux binaries: cargo failed:\n' + tail(r.out)); }
    }
    if (ok) {
      const arm = path.join(out, 'linux-arm64');
      fs.mkdirSync(arm, { recursive: true });
      for (const [which, name] of [['server', 'eem-server'], ['cli', 'eem']]) {
        const f = rb.outFile(which, { targetDir: targetDirArg, target: rb.LINUX_ARM_TARGET });
        if (!fs.existsSync(f) || fs.readFileSync(f).readUInt32BE(0) !== 0x7f454c46) { missing.push('aarch64 Linux ' + name + ': ' + f + ' missing or not ELF'); continue; }
        fs.copyFileSync(f, path.join(arm, name)); fs.chmodSync(path.join(arm, name), 0o755);
        say('ok  linux-arm64/' + name.padEnd(20) + human(fs.statSync(f).size));
      }
    }
  }

  // The Linux app: glibc-linked, so built in a Debian 11 container (Windows has no Linux C linker).
  if (!args.includes('--skip-linux-app')) {
    if (!linuxApp.dockerReady()) {
      missing.push('Linux app (eem-app): no Docker engine running Linux containers. Start Docker Desktop, take it from the CI artifact (.github/workflows/linux.yml), or --skip-linux-app');
    } else {
      say('Linux app: cargo build --release in ' + linuxApp.IMAGE.split('@')[0] + ' (Docker)');
      const r = linuxApp.dockerBuild(lin);
      if (!r.ok) missing.push('Linux app (eem-app): the Docker build failed:\n' + r.out);
      else say('ok  linux/' + rb.LINUX_APP.padEnd(26) + human(fs.statSync(path.join(lin, rb.LINUX_APP)).size));
    }
  }
}

for (const n of notes) say('note: ' + n);

if (missing.length) { console.log('\n[build_rust] NOT BUILT:'); for (const m of missing) console.log('  - ' + m); process.exit(1); }
say('done: ' + out + ' (app ' + ver.launcher + ', unsigned)');
}

// Run only from the command line: requiring this file (a test, another tool) must not start cargo.
if (require.main === module) main();
