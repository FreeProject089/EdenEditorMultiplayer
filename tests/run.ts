'use strict';
// Zero-dependency test runner. Every tests/*.test.ts runs in its own process with its own server on
// an ephemeral port and its own temp folder, a few at a time, so a hung or leaking file cannot touch
// the next one. Usage and rules: docs/dev/testing.md.
//
//   node tests/run.ts                      fast tier, in parallel
//   node tests/run.ts --slow | --all       slow tier only | both tiers
//   node tests/run.ts --only=sync,gitops   name substrings (each must match a file); --skip=stress
//   node tests/run.ts --jobs=1             one file at a time (default: up to 4)
//   node tests/run.ts --list               the plan, nothing run
//   node tests/run.ts --verbose            stream every file's output
//   node tests/run.ts --json=out.json      timings for scripts
//   node tests/run.ts --results=path.md    where the report goes (default tests/RESULTS.md, full unfiltered run only)
// The server is the Rust one: server-rs/target/release/eem-server(.exe), built with `cargo build --release`
// when it is missing or older than server-rs/src (no cargo: exit 2 with what to do). Every file gets a COPY of the binary (EEM_SERVER_BIN),
// so a rebuild during the run, or a running eem-server.exe, never collides with it.
// Exit codes: 0 all pass, 1 a file failed, 2 nothing selected / bad argument / crash / no server binary.
// Environment: EEM_TEST_FILE_TIMEOUT_MS (120000), EEM_TEST_SLOW_TIMEOUT_MS (900000), EEM_TEST_STALL_MS
// (20000), EEM_SERVER_BIN (run the suite against that server binary instead, tests/server_target.ts),
// EEM_TEST_TIME_SCALE (force the deadline factor, see below).
//
// Deadlines (tests/lib/deadline.ts): every wait in the suite is written for an idle machine and
// multiplied by EEM_TEST_TIME_SCALE. The runner measures the machine while it runs (CPU busy share,
// how late its own timers fire, how long a durable write takes: the server writes under its state
// lock) and hands each file, as it starts, the factor the last few seconds call for, 1 to 4. An
// idle machine runs exactly as before; a loaded one gets longer limits, never longer waits.
//
// A file is a module (`module.exports = { test }`, given a fresh server's port) or a self-contained
// script (no module.exports: judged by its exit code, handed a free port in EEM_TEST_PORT). Markers:
// `slow: true` in module.exports or `@tier slow` puts a file in the slow tier; `@serial` makes it run
// alone, after the parallel pool (timing-sensitive files).
import type { Stats } from 'fs';
const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');

const FILE_TIMEOUT_MS = Number(process.env.EEM_TEST_FILE_TIMEOUT_MS) || 120000;
const SLOW_FILE_TIMEOUT_MS = Number(process.env.EEM_TEST_SLOW_TIMEOUT_MS) || 900000;
const STALL_MS = Number(process.env.EEM_TEST_STALL_MS) || 20000;
const RESULT_TAG = '@@EEM-RESULT ';

const argv: string[] = process.argv.slice(2);
const KNOWN = ['--all', '--slow', '--only', '--skip', '--jobs', '--list', '--verbose', '--json', '--results', '--worker'];
function flag(n: string): string | null {
  const hit = argv.find((a) => a === n || a.startsWith(n + '='));
  return hit === undefined ? null : (hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : '');
}

/** Watchdog thread: kills this process when its main thread stops beating (a synchronous spin). */
function startStallWatchdog(name: string): void {
  const { Worker } = require('worker_threads');
  const hb = new Float64Array(new SharedArrayBuffer(8));
  hb[0] = Date.now();
  const src = [
    "const { workerData } = require('worker_threads');",
    'const { hb, name, stallMs, pid } = workerData;',
    'setInterval(() => {',
    '  if (Date.now() - hb[0] <= stallMs) return;',
    // writeSync: process.stderr in a worker is piped through the blocked main thread.
    "  require('fs').writeSync(2, 'FAIL ' + name + ': main thread blocked for over ' + Math.round(stallMs / 1000) + ' s (synchronous spin, catastrophic regex or microtask livelock)\\n');",
    "  process.kill(pid, 'SIGKILL');",
    '}, 1000);'
  ].join('\n');
  const w = new Worker(src, { eval: true, workerData: { hb, name, stallMs: STALL_MS, pid: process.pid } });
  w.unref();
  setInterval(() => { hb[0] = Date.now(); }, 500).unref();
}

function activeHandles(): string {
  const counts: Record<string, number> = {};
  try {
    for (const h of (process as unknown as { _getActiveHandles(): unknown[] })._getActiveHandles()) {
      const o = h as { constructor?: { name?: string }; remotePort?: number; localPort?: number };
      let n = (o.constructor && o.constructor.name) || 'handle';
      if (o.localPort) n += ':local' + o.localPort;
      if (o.remotePort) n += ':remote' + o.remotePort;
      counts[n] = (counts[n] || 0) + 1;
    }
  } catch (_) { /* best effort */ }
  const parts = Object.keys(counts).sort().map((k) => k + (counts[k] > 1 ? ' x' + counts[k] : ''));
  return parts.length ? parts.join(', ') : 'none';
}

/** Worker mode: one module file against its own server. Prints one RESULT_TAG line, exits 0 or 1. */
async function worker(file: string): Promise<void> {
  startStallWatchdog(file);
  const target = require('./server_target.ts');
  const report = (ok: boolean, msg: string): void => {
    process.stdout.write('\n' + RESULT_TAG + JSON.stringify({ ok, msg }) + '\n', () => process.exit(ok ? 0 : 1));
  };
  // A stray rejection is logged, as the old in-process runner did; an uncaught exception fails the file with its stack.
  process.on('unhandledRejection', (e) => { console.error('[EEM tests] unhandled rejection: ' + (e instanceof Error ? e.stack || e.message : String(e))); });
  process.on('uncaughtException', (e) => { report(false, 'uncaught exception: ' + (e instanceof Error ? e.stack || e.message : String(e))); });
  let srv: { port: number; close(): Promise<void> } | null = null;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-srv-'));
  const stop = async (): Promise<void> => {
    if (srv) { try { await srv.close(); } catch (_) { /* closed */ } }
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_) { /* still open */ }
  };
  try {
    // Every test connects from 127.0.0.1, so the per-IP connection cap is lifted on this server; the cap
    // itself is tested by security_server.test.ts on servers of its own.
    const started: { port: number; close(): Promise<void> } = await target.startServer({ dataDir, maxConnectionsPerIp: 1000000 });
    srv = started;
    const mod = require(path.join(__dirname, file)) as { test(port: number): Promise<string> };
    const limit = Number(process.env.EEM_TEST_LIMIT_MS) || FILE_TIMEOUT_MS;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const guard = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timeout after ${limit} ms; still open: ${activeHandles()}`)), limit - 2000);
    });
    const run = mod.test(started.port);
    run.catch(() => { /* reported through the race */ });
    const msg = await Promise.race([run, guard]);
    if (timer) clearTimeout(timer);
    await stop();
    report(true, String(msg));
  } catch (e) {
    await stop();
    report(false, e instanceof Error ? (e.stack || e.message) : String(e));
  }
}

interface Planned { file: string; slow: boolean; child: boolean; serial: boolean }
interface Result { file: string; ok: boolean; msg: string; ms: number; leaked: number; scale?: number }

function plan(): Planned[] {
  const wantAll = flag('--all') !== null;
  const wantSlow = flag('--slow') !== null;
  const only = (flag('--only') || '').split(',').filter(Boolean);
  const skip = (flag('--skip') || '').split(',').filter(Boolean);
  const discovered: string[] = fs.readdirSync(__dirname).filter((f: string) => f.endsWith('.test.ts')).sort();
  for (const [label, toks] of [['--only', only], ['--skip', skip]] as [string, string[]][]) {
    const bad = toks.filter((t) => !discovered.some((f) => f.includes(t)));
    if (bad.length) {
      console.error(`[EEM tests] ${label}=${bad.join(',')} matches no tests/*.test.ts file (have: ${discovered.map((f) => f.replace('.test.ts', '')).join(', ')})`);
      process.exit(2);
    }
  }
  const out: Planned[] = [];
  for (const f of discovered) {
    if (only.length && !only.some((o) => f.includes(o))) continue;
    if (skip.some((o) => f.includes(o))) continue;
    const src: string = fs.readFileSync(path.join(__dirname, f), 'utf8');
    const child = !/module\.exports\s*=/.test(src);
    const slow = /@tier\s+slow\b/.test(src) || /module\.exports\s*=\s*\{[^}]*\bslow:\s*true/.test(src);
    if (!wantAll && wantSlow !== slow) continue;
    out.push({ file: f, slow, child, serial: /@serial\b/.test(src) });
  }
  return out;
}

function killTree(pid: number): void {
  try {
    if (process.platform === 'win32') childProcess.spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)]);
    else process.kill(-pid, 'SIGKILL');
  } catch (_) { /* gone */ }
}

function countEntries(dir: string): number {
  try { return fs.readdirSync(dir).length; } catch (_) { return 0; }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = require('net').createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const a = s.address(); s.close(() => resolve(typeof a === 'object' && a ? a.port : 0)); });
  });
}

/** Run one file in a child process with a private temp folder; output is kept, shown on failure. */
async function runFile(p: Planned, runTmp: string, verbose: boolean, scale: number): Promise<Result & { out: string }> {
  // The file's own limit follows the deadline factor its waits get.
  const limit = Math.round((p.slow ? SLOW_FILE_TIMEOUT_MS : FILE_TIMEOUT_MS) * scale);
  const tmp = fs.mkdtempSync(path.join(runTmp, p.file.replace('.test.ts', '') + '-'));
  const env: Record<string, string | undefined> = Object.assign({}, process.env, { TMP: tmp, TEMP: tmp, TMPDIR: tmp, EEM_TEST_LIMIT_MS: String(limit), EEM_TEST_TIME_SCALE: String(scale) });
  const args = p.child ? [path.join(__dirname, p.file)] : [__filename, '--worker=' + p.file];
  if (p.child) env.EEM_TEST_PORT = String(await freePort().catch(() => 0));
  const t0 = Date.now();
  let out = '';
  const code = await new Promise<number | string>((resolve) => {
    const c = childProcess.spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    const take = (d: Buffer): void => { const s = d.toString('utf8'); out += s; if (verbose) process.stdout.write(s); };
    c.stdout.on('data', take);
    c.stderr.on('data', take);
    const timer = setTimeout(() => { killTree(c.pid); resolve(`timeout after ${limit} ms (process tree killed)`); }, limit);
    c.on('error', (e: Error) => { clearTimeout(timer); resolve('spawn failed: ' + e.message); });
    c.on('close', (n: number | null) => { clearTimeout(timer); resolve(n === null ? 'killed' : n); });
  });
  const ms = Date.now() - t0;
  let ok = code === 0;
  let msg = '';
  const tagAt = out.lastIndexOf(RESULT_TAG);
  if (tagAt >= 0) {
    try { const r = JSON.parse(out.slice(tagAt + RESULT_TAG.length).split('\n')[0]); ok = ok && r.ok; msg = r.msg; } catch (_) { ok = false; msg = 'unreadable result line'; }
  } else if (ok) {
    const lines = out.split(/\r?\n/).filter((l) => /^PASS\b/.test(l));
    const last = out.split(/\r?\n/).filter((l) => l.trim() && !/^\d{4}-\d\d-\d\dT/.test(l)).pop();
    msg = lines.length ? lines[lines.length - 1].replace(/^PASS\s+\S+?:\s*/, '') : (last ? last.trim() : 'exit 0');
  } else {
    const why = out.split(/\r?\n/).filter((l) => /\bFAIL\b|Error\b/.test(l)).shift();
    msg = (typeof code === 'string' ? code : 'exit code ' + code) + (why ? ': ' + why.trim() : '');
  }
  const leaked = countEntries(tmp);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* a file still open on Windows */ }
  return { file: p.file, ok, msg, ms, leaked, out, scale };
}

/**
 * The Rust server for this run: EEM_SERVER_BIN when set, else server-rs/target/release/eem-server(.exe),
 * built first when it is missing or older than its sources. Copied into the run folder so every file runs the same bytes.
 * Returns '' after printing why when there is none.
 */
/** Newest modification time (ms) of what the release binary is built from. */
function newestSource(): number {
  const root = path.resolve(__dirname, '..', 'server-rs');
  let newest = 0;
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else newest = Math.max(newest, fs.statSync(f).mtimeMs);
    }
  };
  walk(path.join(root, 'src'));
  for (const f of ['Cargo.toml', 'Cargo.lock']) if (fs.existsSync(path.join(root, f))) newest = Math.max(newest, fs.statSync(path.join(root, f)).mtimeMs);
  return newest;
}

function rustServer(runTmp: string, defaultBin: string): string {
  let bin = process.env.EEM_SERVER_BIN || '';
  if (bin && !fs.existsSync(bin)) { console.error('[EEM tests] EEM_SERVER_BIN=' + bin + ' does not exist'); return ''; }
  if (!bin) {
    bin = defaultBin;
    // Built when missing, and again when a source file is newer than it: a stale binary failed
    // tests for changes it did not have (the console page, a new route) and looked like a bug.
    const stale = fs.existsSync(bin) && newestSource() > fs.statSync(bin).mtimeMs;
    if (!fs.existsSync(bin) || stale) {
      console.log('[EEM tests] ' + path.relative(path.resolve(__dirname, '..'), bin) + (stale ? ' is older than server-rs/src' : ' is missing') + ': cargo build --release in server-rs');
      // CARGO_TARGET_DIR would send the build elsewhere; this binary is the one the suite looks for.
      const env = Object.assign({}, process.env);
      delete env.CARGO_TARGET_DIR;
      const r = childProcess.spawnSync('cargo', ['build', '--release', '--bin', 'eem-server'], { cwd: path.resolve(__dirname, '..', 'server-rs'), env, stdio: 'inherit', windowsHide: true });
      if (r.error || r.status !== 0 || !fs.existsSync(bin)) {
        console.error('[EEM tests] could not build the Rust server (' + (r.error ? r.error.message : 'cargo exit ' + r.status) + ').\n'
          + '  Install Rust (https://rustup.rs) and run `cargo build --release` in server-rs, point EEM_SERVER_BIN at a built eem-server,\n'
          + '  or run `node tests/run.ts --node` for the Node server.');
        return '';
      }
    }
  }
  const copy = path.join(runTmp, path.basename(bin));
  fs.copyFileSync(bin, copy);
  if (process.platform !== 'win32') fs.chmodSync(copy, 0o755);
  return copy;
}

/**
 * How far behind the machine runs now, sampled every 500 ms over the last 10 s: the share of CPU time
 * spent busy, how late this process's own timer fires, and the time a small write + fsync takes (the
 * server does those under its state lock, and a busy disk stalled it for seconds). factor() turns the
 * worst of them into a deadline factor, 1 when idle. Measured, not guessed: the files' servers are part
 * of the load, so a parallel run on a small machine scales itself too.
 */
function loadMeter(dir: string): { factor(): number; stop(): void; peak(): number } {
  const MAX = 4;
  const win: { busy: number; lag: number; disk: number }[] = [];
  const cpuTimes = (): { busy: number; all: number } => {
    let busy = 0, all = 0;
    for (const c of os.cpus()) { const t = c.times; busy += t.user + t.nice + t.sys + t.irq; all += t.user + t.nice + t.sys + t.irq + t.idle; }
    return { busy, all };
  };
  let prev = cpuTimes();
  let due = Date.now() + 500;
  let tick = 0;
  let peak = 1;
  const probe = path.join(dir, 'load-probe');
  const sample = (): void => {
    const now = Date.now();
    const lag = Math.max(0, now - due);
    due = now + 500;
    const cur = cpuTimes();
    const busy = cur.all > prev.all ? (cur.busy - prev.busy) / (cur.all - prev.all) : 0;
    prev = cur;
    let disk = -1;
    if (tick++ % 4 === 0) {
      // A durable write every 2 s: 4 KB, flushed to the disk, as store.rs's write_durable does.
      const t0 = Date.now();
      try { const fd = fs.openSync(probe, 'w'); fs.writeSync(fd, Buffer.alloc(4096, 1)); fs.fsyncSync(fd); fs.closeSync(fd); disk = Date.now() - t0; } catch (_) { /* no probe */ }
    }
    win.push({ busy, lag, disk });
    if (win.length > 20) win.shift();
  };
  const timer = setInterval(sample, 500);
  timer.unref();
  const factor = (): number => {
    const forced = Number(process.env.EEM_TEST_TIME_SCALE);
    if (Number.isFinite(forced) && forced >= 1) return Math.min(MAX, forced);
    if (!win.length) return 1;
    const busy = win.reduce((a, w) => a + w.busy, 0) / win.length;
    const lag = Math.max(...win.map((w) => w.lag));
    const disk = Math.max(0, ...win.map((w) => w.disk));
    // Under 80 % busy, timers on time within 100 ms and a durable write under 100 ms: idle, 1.
    const f = Math.max(1, 1 + (busy - 0.8) * 15, 1 + (lag - 100) / 250, 1 + (disk - 100) / 200);
    const out = Math.min(MAX, Math.round(f * 10) / 10);
    peak = Math.max(peak, out);
    return out;
  };
  return { factor, stop: () => clearInterval(timer), peak: () => peak };
}

function sec(ms: number): string { return (ms / 1000).toFixed(1).padStart(6) + ' s'; }
function firstLine(s: string): string { return String(s).split('\n')[0].slice(0, 200); }

async function main(): Promise<void> {
  const unknown = argv.filter((a) => !KNOWN.some((k) => a === k || a.startsWith(k + '=')));
  if (unknown.length) { console.error('[EEM tests] unknown argument(s): ' + unknown.join(' ')); process.exit(2); }
  const w = flag('--worker');
  if (w) return worker(w);

  const target = require('./server_target.ts') as { DEFAULT_BIN: string };
  const tier = flag('--all') !== null ? 'all' : flag('--slow') !== null ? 'slow' : 'fast';
  const planned = plan();
  if (flag('--list') !== null) {
    for (const p of planned) console.log(`${p.slow ? 'slow' : 'fast'}  ${p.file}${p.child ? '  (script)' : ''}${p.serial ? '  (serial)' : ''}`);
    process.exit(0);
  }
  if (!planned.length) {
    console.error(`[EEM tests] no test file selected (tier=${tier}); a slow file needs --slow or --all`);
    process.exit(2);
  }
  const jobsArg = Number(flag('--jobs'));
  const jobs = jobsArg >= 1 ? Math.floor(jobsArg) : Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2)));
  const verbose = flag('--verbose') !== null;
  const runTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-run-'));
  const meter = loadMeter(runTmp);
  const metered = Date.now();
  const named = process.env.EEM_SERVER_BIN || '';
  const bin = rustServer(runTmp, target.DEFAULT_BIN);
  if (!bin) { meter.stop(); try { fs.rmSync(runTmp, { recursive: true, force: true }); } catch (_) { /* busy */ } process.exit(2); }
  process.env.EEM_SERVER_BIN = bin; // every file (worker or script) inherits the copy
  const server = named ? 'EEM_SERVER_BIN ' + named : 'server-rs (Rust, release build)';
  console.log(`[EEM tests] ${planned.length} file(s), tier=${tier}, ${jobs} at a time, server: ${server}`);

  const results: Result[] = [];
  // One sample of the machine before the first files start (the binary copy above usually covers it).
  await new Promise((r) => setTimeout(r, Math.max(0, 650 - (Date.now() - metered))));
  const t0 = Date.now();
  const show = (r: Result & { out: string }): void => {
    results.push({ file: r.file, ok: r.ok, msg: r.msg, ms: r.ms, leaked: r.leaked, scale: r.scale });
    const scaleNote = r.scale && r.scale > 1 ? `  [deadlines x${r.scale}]` : '';
    console.log(`${!r.ok ? 'FAIL' : /^SKIP\b/.test(r.msg) ? 'SKIP' : 'PASS'} ${sec(r.ms)}  ${r.file}  ${firstLine(r.msg)}${r.leaked ? `  [left ${r.leaked} temp entr${r.leaked === 1 ? 'y' : 'ies'}]` : ''}${scaleNote}`);
    if (!r.ok && !verbose) {
      const tail = r.out.split(/\r?\n/).filter((l) => l && !l.startsWith(RESULT_TAG) && !/^\d{4}-\d\d-\d\dT\S+ INFO /.test(l)).slice(-40);
      console.log('  | ' + tail.join('\n  | '));
      if (r.msg.includes('\n')) console.log('  ' + r.msg.split('\n').slice(0, 12).join('\n  '));
    }
  };
  const pool = planned.filter((p) => !p.serial);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(jobs, pool.length) }, async () => {
    while (next < pool.length) show(await runFile(pool[next++], runTmp, verbose, meter.factor()));
  }));
  for (const p of planned.filter((x) => x.serial)) show(await runFile(p, runTmp, verbose, meter.factor()));
  meter.stop();
  const wall = Date.now() - t0;
  try { fs.rmSync(runTmp, { recursive: true, force: true }); } catch (_) { /* busy */ }

  const failed = results.filter((r) => !r.ok);
  // A file that ran nothing says so with a message starting SKIP; it passes, but it is counted apart.
  const skipped = results.filter((r) => r.ok && /^SKIP\b/.test(r.msg));
  const sum = results.reduce((a, r) => a + r.ms, 0);
  console.log('\n[EEM tests] slowest:');
  for (const r of results.slice().sort((a, b) => b.ms - a.ms).slice(0, 10)) console.log(`  ${sec(r.ms)}  ${r.file}`);
  const leaky = results.filter((r) => r.leaked);
  if (leaky.length) console.log('[EEM tests] left temp files behind (cleaned by the runner): ' + leaky.map((r) => r.file + ' (' + r.leaked + ')').join(', '));
  if (failed.length) {
    console.log('[EEM tests] failed:');
    for (const r of failed) console.log(`  ${r.file}: ${firstLine(r.msg)}`);
  }
  if (skipped.length) console.log('[EEM tests] skipped (nothing tested): ' + skipped.map((r) => r.file).join(', '));
  console.log(`[EEM tests] ${results.length - failed.length - skipped.length} passed, ${skipped.length} skipped, ${failed.length} failed, ${results.length} file(s); wall ${(wall / 1000).toFixed(1)} s, sum of files ${(sum / 1000).toFixed(1)} s${meter.peak() > 1 ? `; busy machine, deadlines scaled up to x${meter.peak()}` : ''}`);

  const jsonOut = flag('--json');
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ tier, jobs, wallMs: wall, results: results.map((r) => ({ file: r.file, ok: r.ok, ms: r.ms, leaked: r.leaked })) }, null, 2));
  const filtered = flag('--only') !== null || flag('--skip') !== null;
  // The report is the default server's: a full run on the Rust server. A filtered run, or another
  // binary named in EEM_SERVER_BIN does not overwrite it.
  const resultsPath = flag('--results') || (!filtered && !named ? path.join(__dirname, 'RESULTS.md') : '');
  if (resultsPath) {
    const sorted = results.slice().sort((a, b) => a.file.localeCompare(b.file));
    const lines = [
      '# EEM Test Results (generated)',
      '',
      `Date (UTC): ${new Date().toISOString()}`,
      `Tier: ${tier}${filtered ? ' (filtered)' : ''}`,
      `Server: ${server}, one server per file over real WebSockets`,
      'SQF status: UNVERIFIED — requires Arma 3 Eden runtime test (see tests/eden_manual/EDEN_MANUAL_TESTS.md)',
      '',
      ...sorted.map((r) => `- [${!r.ok ? 'FAIL' : /^SKIP\b/.test(r.msg) ? 'SKIP' : 'PASS'}] ${r.file} (${r.ms} ms): ${r.ok ? firstLine(r.msg) : ''}`)
    ];
    if (failed.length) {
      lines.push('', '## Failures', '');
      for (const r of failed) lines.push(`### ${r.file}`, '```', r.msg, '```');
    }
    lines.push('', failed.length ? `RESULT: ${failed.length} failing` : 'RESULT: all protocol-level tests pass');
    fs.writeFileSync(resultsPath, lines.join('\n'), 'utf8');
  }
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
