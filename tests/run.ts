'use strict';
// Minimal zero-dep test runner. Starts the real server on an ephemeral port,
// runs the tests/*.test.ts files of the chosen tier (fast by default), writes
// tests/RESULTS.md.
const fs = require('fs');
// Module boundary: without an import statement tsc treats this file as a global
// script and its `const fs` collides with the other test files.
import type { Stats } from 'fs';
const path = require('path');
const { createServer }: {
  createServer(opts?: { port?: number; dataDir?: string; adminToken?: string; maxConnectionsPerIp?: number }): { httpServer: import('http').Server };
} = require('../server/src/server.ts');

// ---- hang protection -------------------------------------------------------
// Two distinct ways a test run used to "never finish":
//  (a) an ASYNC hang (a promise that never settles, a socket left open): caught
//      by the per-file timeout below, which FAILs the file and lists what still
//      holds the process open;
//  (b) a SYNCHRONOUS spin (a microtask livelock in SimEden.connect froze
//      sync/chaos/scenarios): no timer on the main thread can fire while the
//      thread is blocked, so only another thread can notice. A worker watches a
//      heartbeat and kills the process, naming the file that was running.
const FILE_TIMEOUT_MS = Number(process.env.EEM_TEST_FILE_TIMEOUT_MS) || 120000;
const SLOW_FILE_TIMEOUT_MS = Number(process.env.EEM_TEST_SLOW_TIMEOUT_MS) || 900000;
const STALL_MS = Number(process.env.EEM_TEST_STALL_MS) || 20000;

function activeHandles(): string {
  const counts: Record<string, number> = {};
  try {
    const hs: unknown[] = (process as unknown as { _getActiveHandles(): unknown[] })._getActiveHandles();
    for (const h of hs) {
      const o = h as { constructor?: { name?: string }; remotePort?: number; localPort?: number };
      let n = (o.constructor && o.constructor.name) || 'handle';
      if (o.localPort) n += ':local' + o.localPort;
      if (o.remotePort) n += ':remote' + o.remotePort;
      counts[n] = (counts[n] || 0) + 1;
    }
  } catch (_) {}
  const parts = Object.keys(counts).sort().map((k) => k + (counts[k] > 1 ? ' x' + counts[k] : ''));
  return parts.length ? parts.join(', ') : 'none';
}

/** Watchdog thread: kills the process if the main thread stops beating (sync
 *  spin) or the whole run exceeds totalMs. */
function startWatchdog(names: string[], totalMs: number): { setCurrent(i: number): void; stop(): void } {
  const { Worker } = require('worker_threads');
  const hb = new Float64Array(new SharedArrayBuffer(8));
  const cur = new Int32Array(new SharedArrayBuffer(4));
  Atomics.store(cur, 0, -1);
  hb[0] = Date.now();
  const src = [
    "const { workerData } = require('worker_threads');",
    'const { hb, cur, names, stallMs, totalMs, pid } = workerData;',
    'const t0 = Date.now();',
    'const die = (why) => {',
    '  const i = Atomics.load(cur, 0);',
    "  const fs = require('fs');", // writeSync: process.stderr in a worker is piped through the blocked main thread
    "  fs.writeSync(2, 'FAIL ' + (i >= 0 ? names[i] : '(no file running)') + ': ' + why + '\\n');",
    "  fs.writeSync(2, '[EEM tests] watchdog killed the run\\n');",
    "  process.kill(pid, 'SIGKILL');",
    '};',
    'setInterval(() => {',
    "  if (Date.now() - hb[0] > stallMs) die('main thread blocked for over ' + Math.round(stallMs / 1000) + 's (synchronous spin / microtask livelock)');",
    "  else if (Date.now() - t0 > totalMs) die('whole run exceeded ' + Math.round(totalMs / 1000) + 's');",
    '}, 1000);'
  ].join('\n');
  const w = new Worker(src, { eval: true, workerData: { hb, cur, names, stallMs: STALL_MS, totalMs, pid: process.pid } });
  w.unref();
  const iv = setInterval(() => { hb[0] = Date.now(); }, 500);
  iv.unref();
  return {
    setCurrent(i: number) { Atomics.store(cur, 0, i); hb[0] = Date.now(); },
    stop() { clearInterval(iv); w.terminate(); }
  };
}

/** A free TCP port picked by the harness, so no test file hardcodes one. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = require('net').createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      const p = typeof a === 'object' && a ? a.port : 0;
      s.close(() => resolve(p));
    });
  });
}

async function main() {
  // Fresh data dir per run: FileLog persistence must not leak between runs. It is
  // UNIQUE per run (os.tmpdir), not tests/.tmp-data: two runs at the same time
  // (a second terminal, CI shards, several people on one box) used to rmSync each
  // other's directory in the middle of the run.
  const dataDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'eem-tests-'));
  // The shared server sees every connection of every test from one address
  // (127.0.0.1), and the server now caps connections per IP (512 by default).
  // Observed: sync.test.ts, run fifteenth in the alphabetical order, timed out
  // waiting for session.state; alone it passes, and with the cap raised the whole
  // tier passed. The exact cause was NOT isolated (the machine was also loaded by
  // other runs), so this is a precaution, not a diagnosis. The cap itself is
  // exercised by security_server.test.ts and security/pentest.mjs on servers of
  // their own, so lifting it here hides nothing.
  const { httpServer } = createServer({ dataDir, maxConnectionsPerIp: 1000000 });
  await new Promise<void>((r) => httpServer.listen(0, () => r()));
  const addr = httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  console.log(`[EEM tests] server on :${port}`);
  const cleanup = (): void => {
    try { httpServer.close(); } catch (_) {}
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_) {}
  };

  // The file list is DERIVED, not written down: a hardcoded list meant a new
  // tests/*.test.ts silently never ran. Every tests/*.test.ts is picked up.
  //
  // Two tiers. Fast (default) is what you run before every commit. Slow is the
  // long network/stress work (tens of seconds); a module opts in by exporting
  // `slow: true`, a self-contained child-process file by carrying the marker
  // "@tier slow" in its source.
  //   node tests/run.ts                 fast tier
  //   node tests/run.ts --slow          slow tier only
  //   node tests/run.ts --all           both
  //   node tests/run.ts --only=sync,gitops   name substrings (each must match a file)
  //   node tests/run.ts --skip=stress
  //   node tests/run.ts --list          show the plan, run nothing
  //   node tests/run.ts --json=out.json machine-readable results
  // Exit codes: 0 all pass, 1 a file failed, 2 nothing selected / bad filter / crash.
  // Environment: EEM_TEST_FILE_TIMEOUT_MS (120000), EEM_TEST_SLOW_TIMEOUT_MS
  // (900000), EEM_TEST_STALL_MS (20000, main-thread stall before the watchdog kills).
  const argv = process.argv.slice(2);
  const flag = (n: string): string | null => {
    const hit = argv.find((a) => a === n || a.startsWith(n + '='));
    return hit === undefined ? null : (hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : '');
  };
  const wantAll = flag('--all') !== null;
  const wantSlow = flag('--slow') !== null;
  const only = (flag('--only') || '').split(',').filter(Boolean);
  const skip = (flag('--skip') || '').split(',').filter(Boolean);
  const jsonOut = flag('--json');
  const tier = wantAll ? 'all' : wantSlow ? 'slow' : 'fast';

  const discovered: string[] = fs.readdirSync(__dirname).filter((f: string) => f.endsWith('.test.ts')).sort();
  // Every --only / --skip token must match at least one test file. A typo used
  // to be ignored as long as ANOTHER token matched.
  for (const [label, toks] of [['--only', only], ['--skip', skip]] as [string, string[]][]) {
    const bad = toks.filter((t) => !discovered.some((f) => f.includes(t)));
    if (bad.length) {
      console.error(`[EEM tests] ${label}=${bad.join(',')} matches no tests/*.test.ts file (have: ${discovered.map((f) => f.replace('.test.ts', '')).join(', ')})`);
      cleanup();
      process.exit(2);
    }
  }
  interface Planned { file: string; slow: boolean; child: boolean; mod: { test?: (port: number) => Promise<string> } | null }
  const plan: Planned[] = [];
  for (const f of discovered) {
    // Name filters first: a file that is not selected is not even loaded.
    if (only.length && !only.some((o) => f.includes(o))) continue;
    if (skip.some((o) => f.includes(o))) continue;
    const src: string = fs.readFileSync(path.join(__dirname, f), 'utf8');
    const child = !/module\.exports\s*=/.test(src);
    const mod = child ? null : require(path.join(__dirname, f));
    const slow = child ? /@tier\s+slow/.test(src) : !!(mod && (mod as { slow?: boolean }).slow);
    if (tier === 'fast' && slow) continue;
    if (tier === 'slow' && !slow) continue;
    plan.push({ file: f, slow, child, mod });
  }
  if (plan.length === 0 && flag('--list') === null) {
    // A filter that selects nothing used to report "0 file(s), 0 failing" and
    // exit 0: success while testing nothing.
    console.error(`[EEM tests] no test file selected (tier=${tier}, only=${only.join(',') || '-'}, skip=${skip.join(',') || '-'}); a slow file needs --slow or --all`);
    cleanup();
    process.exit(2);
  }
  if (flag('--list') !== null) {
    for (const p of plan) console.log(`${p.slow ? 'slow' : 'fast'}  ${p.file}${p.child ? '  (child process)' : ''}`);
    cleanup();
    process.exit(0);
  }

  const results: { file: string; ok: boolean; msg: string; ms: number }[] = [];
  let failed = 0;
  // Whole-run budget: the per-file limits summed plus slack, enforced by the
  // watchdog thread (which also catches a blocked main thread).
  const totalMs = plan.reduce((a, p) => a + (p.slow ? SLOW_FILE_TIMEOUT_MS : FILE_TIMEOUT_MS), 0) + 60000;
  const dog = startWatchdog(plan.map((p) => p.file), totalMs);
  const record = (f: string, ok: boolean, msg: string, t0: number, shown: string): void => {
    if (!ok) failed += 1;
    results.push({ file: f, ok, msg, ms: Date.now() - t0 });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${f}: ${shown}`);
  };
  process.on('unhandledRejection', (e) => {
    console.log('[EEM tests] unhandled rejection: ' + (e instanceof Error ? e.stack || e.message : String(e)));
  });
  for (let pi = 0; pi < plan.length; pi += 1) {
    const p = plan[pi];
    const f = p.file;
    const limit = p.slow ? SLOW_FILE_TIMEOUT_MS : FILE_TIMEOUT_MS;
    const t0 = Date.now();
    dog.setCurrent(pi);
    if (p.child) {
      // Self-contained files (they spawn and kill their own server) run as a
      // child process and are judged by their exit code. EEM_TEST_PORT hands
      // them a free port chosen here, so none has to hardcode one.
      let childPort = 0;
      try { childPort = await freePort(); } catch (_) {}
      const code = await new Promise<number | string>((resolve) => {
        const child = require('child_process').spawn(process.execPath, [path.join(__dirname, f)], {
          stdio: 'inherit', detached: process.platform !== 'win32', env: Object.assign({}, process.env, { EEM_TEST_PORT: String(childPort) })
        });
        const timer = setTimeout(() => {
          // Kill the whole tree: the child spawns its own server.
          try {
            if (process.platform === 'win32') require('child_process').spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)]);
            else process.kill(-child.pid, 'SIGKILL');
          } catch (_) { try { child.kill('SIGKILL'); } catch (_e) {} }
          resolve(`timeout after ${limit} ms (child killed)`);
        }, limit);
        child.on('error', () => { clearTimeout(timer); resolve(2); });
        child.on('close', (c: number) => { clearTimeout(timer); resolve(c); });
      });
      if (code === 0) record(f, true, 'child process exit 0', t0, 'child process exit 0');
      else record(f, false, `child exit code ${code}`, t0, `child exit code ${code}`);
      continue;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const run = (p.mod as { test: (port: number) => Promise<string> }).test(port);
      run.catch(() => {}); // a late rejection after the timeout must not be "unhandled"
      const guard = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timeout after ${limit} ms; still open: ${activeHandles()}`)), limit);
      });
      const msg = await Promise.race([run, guard]);
      record(f, true, msg, t0, msg);
    } catch (e) {
      record(f, false, String(e instanceof Error ? e.stack || e.message : e), t0, e instanceof Error ? e.message : String(e));
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  dog.stop();
  console.log(`[EEM tests] tier=${tier} ${results.length} file(s), ${failed} failing, ${results.reduce((a, r) => a + r.ms, 0)} ms`);
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ tier, results: results.map((r) => ({ file: r.file, ok: r.ok, ms: r.ms })) }, null, 2));

  const lines = [
    '# EEM Test Results (generated)',
    '',
    `Date (UTC): ${new Date().toISOString()}`,
    `Tier: ${tier}${only.length ? ' (filtered: ' + only.join(',') + ')' : ''}`,
    `Server: real server/src over real WebSockets, port ${port}`,
    `SQF status: UNVERIFIED — requires Arma 3 Eden runtime test (see tests/eden_manual/EDEN_MANUAL_TESTS.md)`,
    '',
    ...results.map((r) => `- [${r.ok ? 'PASS' : 'FAIL'}] ${r.file} (${r.ms} ms): ${r.ok ? r.msg : ''}`),
  ];
  if (failed) {
    lines.push('', '## Failures', '');
    for (const r of results.filter((r) => !r.ok)) lines.push(`### ${r.file}`, '```', r.msg, '```');
  }
  lines.push('', failed ? `RESULT: ${failed} failing` : 'RESULT: all protocol-level tests pass');
  // A filtered run must not overwrite the report of a whole run.
  if (!only.length && !skip.length) fs.writeFileSync(path.join(__dirname, 'RESULTS.md'), lines.join('\n'), 'utf8');

  cleanup();
  // Explicit exit: a leaked socket or timer in any test must not keep the run alive.
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
