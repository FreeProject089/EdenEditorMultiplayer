// End-to-end click tests for the two UIs a person actually uses:
//
//   1. the launcher (launcher/src/ui) served by the real launcher over a real EEM
//      server, driven in headless Edge/Chrome through the DevTools protocol;
//   2. the in-game panel (addon/ui/panel.html) with a fake A3API whose SendAlert
//      is answered by a Node shim that plays the SQF side (tests/e2e/sqf_shim.mjs)
//      and talks to the same real server.
//
// For EVERY visible control of every screen the suite clicks it and asserts an
// observable effect (see tests/e2e/probe.mjs). A control that does nothing is
// reported as DEAD and fails the run; a control whose request comes back 5xx,
// or whose click throws in the page, is reported as BROKEN and fails too.
// Named flows then assert the SERVER state actually changed (a session was
// created, a branch exists, a colour reached the presence list, ...).
//
//   node tests/e2e/ui.e2e.mjs                 both suites
//   node tests/e2e/ui.e2e.mjs --launcher      launcher only
//   node tests/e2e/ui.e2e.mjs --panel         panel only
//   node tests/e2e/ui.e2e.mjs --only=regex    only controls whose key matches
//   node tests/e2e/ui.e2e.mjs --json=out.json machine-readable report
//   node tests/e2e/ui.e2e.mjs --shots=dir     screenshots of every screen
//   node tests/e2e/ui.e2e.mjs --verbose       one line per control as it runs
//   node tests/e2e/ui.e2e.mjs --serial        one process, one browser (slow: ~30 min)
//   node tests/e2e/ui.e2e.mjs --panel --shard=0/3   a third of the panel scopes
// With no selector the run is split over parallel child processes (launcher +
// EEM_E2E_SHARDS panel shards, default 3), each with its OWN browser, server and
// launcher on free ports; their results are merged. Env: EEM_E2E_TIMEOUT_MS (hard
// cap, default 20 min), EEM_E2E_STEP_MS (one control, default 30 s), EEM_E2E_BROWSER.
//
// Exit 0 = no dead control, no broken control, every flow held. 2 = the browser
// could not be started (CI treats that as a failure; a dev box without Edge/Chrome
// sets EEM_E2E_ALLOW_NO_BROWSER=1 to skip with exit 0).
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { launchBrowser, findBrowser } from './cdp.mjs';
import { armPage, sweep } from './probe.mjs';
import { startStack, seed, ensureSeed, sleep, until, ROOT } from './harness.mjs';
import { launcherScopes, launcherFlows, resetLauncher } from './launcher.e2e.mjs';
import { panelScopes, panelFlows } from './panel.e2e.mjs';

const argv = process.argv.slice(2);
const flag = (n) => { const h = argv.find((a) => a === n || a.startsWith(n + '=')); return h === undefined ? null : (h.includes('=') ? h.slice(h.indexOf('=') + 1) : ''); };
const wantLauncher = flag('--panel') === null || flag('--launcher') !== null;
const wantPanel = flag('--launcher') === null || flag('--panel') !== null;
const only = flag('--only') ? new RegExp(flag('--only'), 'i') : null;
const verbose = flag('--verbose') !== null;
const jsonOut = flag('--json');
const shotsDir = flag('--shots');
const shardArg = flag('--shard');
const shard = shardArg ? shardArg.split('/').map(Number) : null;   // [index, count]
const isChild = flag('--child') !== null;


if (!findBrowser()) {
  const msg = 'ui.e2e: no Edge/Chrome found (set EEM_E2E_BROWSER=<path>)';
  if (process.env.EEM_E2E_ALLOW_NO_BROWSER === '1') { console.log(msg + ' - skipped'); process.exit(0); }
  console.error(msg);
  process.exit(2);
}

// ---- orchestrator: split the run over parallel children --------------------
const selectorGiven = flag('--launcher') !== null || flag('--panel') !== null || shard !== null || flag('--serial') !== null || isChild;
if (!selectorGiven) {
  const self = fileURLToPath(import.meta.url);
  const shards = Math.max(1, Number(process.env.EEM_E2E_SHARDS) || 3);
  const pass = argv.filter((a) => /^--(only|verbose|shots)/.test(a));
  const jobs = [{ name: 'launcher', args: ['--launcher'] }];
  for (let i = 0; i < shards; i += 1) jobs.push({ name: 'panel ' + (i + 1) + '/' + shards, args: ['--panel', '--shard=' + i + '/' + shards] });
  const T = Number(process.env.EEM_E2E_TIMEOUT_MS) || 20 * 60 * 1000;
  const t0 = Date.now();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-e2e-rep-'));
  console.log(`ui.e2e: ${jobs.length} parallel job(s), hard cap ${Math.round(T / 1000)} s`);
  const running = [];
  const runJob = (job, n) => new Promise((resolve) => {
    const jf = path.join(tmpDir, 'r' + n + '.json');
    const child = spawn(process.execPath, [self, '--child', ...job.args, '--json=' + jf, ...pass], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
    running.push(child);
    let out = '';
    const feed = (buf) => {
      out += buf;
      let i;
      while ((i = out.indexOf('\n')) >= 0) {
        const line = out.slice(0, i).replace(/\r$/, '');
        out = out.slice(i + 1);
        if (/ INFO | WARN |^\[EEM launcher\]/.test(line)) continue;   // server chatter
        console.log(`[${job.name}] ${line}`);
      }
    };
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    child.on('exit', (code) => {
      let rep = null;
      try { rep = JSON.parse(fs.readFileSync(jf, 'utf8')); } catch (_) { /* child died before writing */ }
      resolve({ job, code: code === null ? 1 : code, rep });
    });
  });
  const stopAll = (why) => {
    console.error('ui.e2e: ' + why + ' - stopping children');
    for (const c of running) { try { c.send('stop'); } catch (_) { /* gone */ } }
    // Children clean up their browsers on 'stop'; a hard kill only if they do not.
    setTimeout(() => { for (const c of running) { try { c.kill(); } catch (_) { /* gone */ } } process.exit(why === 'timeout' ? 3 : 130); }, 20000);
  };
  process.on('SIGINT', () => stopAll('interrupted'));
  process.on('SIGTERM', () => stopAll('terminated'));
  const capTimer = setTimeout(() => stopAll('timeout'), T + 30000);
  // Concurrency cap: every child owns a browser, a server and a launcher. 6+ Edge instances
  // starting at once starve a 4-vCPU runner ("devtools http timeout" in CI). Default: half the
  // CPUs, at least 2; starts are staggered. CI itself runs one job per matrix entry instead.
  const cap = Math.max(1, Number(process.env.EEM_E2E_JOBS) || Math.max(2, Math.floor(os.cpus().length / 2)));
  console.log(`ui.e2e: at most ${cap} job(s) at once`);
  const done = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(cap, jobs.length) }, async (_, w) => {
    await sleep(w * 3000);
    while (next < jobs.length) { const n = next++; done[n] = await runJob(jobs[n], n); }
  }));
  clearTimeout(capTimer);
  const merged = { launcher: null, panel: { results: [], flows: [], calls: 0 } };
  let bad = 0;
  for (const d of done) {
    if (d.code !== 0) bad += 1;
    if (!d.rep) continue;
    if (d.rep.launcher) merged.launcher = d.rep.launcher;
    if (d.rep.panel) { merged.panel.results.push(...d.rep.panel.results); merged.panel.flows.push(...d.rep.panel.flows); merged.panel.calls += d.rep.panel.calls || 0; }
  }
  const sum = (r) => r ? `${r.results.length} controls, ${r.results.filter((x) => x.status === 'DEAD').length} dead, ${r.flows.filter((f) => !f.ok).length}/${r.flows.length} flows failed` : 'no report';
  console.log(`\nui.e2e summary (${Math.round((Date.now() - t0) / 1000)} s): launcher: ${sum(merged.launcher)}; panel: ${sum(merged.panel)}`);
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(merged, null, 2));
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) { /* best effort */ }
  console.log(bad ? `ui.e2e: FAIL (${bad} job(s) failed)` : 'ui.e2e: PASS');
  process.exit(bad ? 1 : 0);
}


const report = { launcher: null, panel: null };
let failed = 0;

function printResults(name, results, flows) {
  const dead = results.filter((r) => r.status === 'DEAD');
  const broken = results.filter((r) => r.status === 'ok' && r.errors && r.errors.length);
  const ok = results.filter((r) => r.status === 'ok');
  const skipped = results.filter((r) => r.status === 'SKIP');
  console.log(`\n=== ${name}: ${results.length} control(s): ${ok.length} alive, ${dead.length} DEAD, ${broken.length} with errors, ${skipped.length} skipped; ${flows.filter((f) => f.ok).length}/${flows.length} flow(s) hold ===`);
  const skipSeen = new Map();
  for (const r of results) {
    if (r.status === 'SKIP') { const k = r.scope + '|' + r.label + '|' + r.note; skipSeen.set(k, (skipSeen.get(k) || 0) + 1); if (skipSeen.get(k) > 1) continue; }
    const tag = r.status === 'ok' ? (r.errors && r.errors.length ? 'BROKEN' : 'ok    ') : r.status === 'DEAD' ? 'DEAD  ' : 'skip  ';
    if (r.status === 'ok' && !(r.errors && r.errors.length) && !verbose) continue;
    console.log(`  ${tag} [${r.scope}] ${r.tag} "${r.label}"${r.how && r.how !== 'click' ? ' (' + r.how + ')' : ''}`);
    if (r.status === 'SKIP') console.log(`         why: ${r.note}`);
    if (r.errors && r.errors.length) for (const e of r.errors) console.log(`         ERROR ${e}`);
    if (verbose && r.effects) console.log(`         effects: ${r.effects.slice(0, 6).join(' | ')}`);
  }
  for (const f of flows) console.log(`  ${f.ok ? 'flow ok  ' : 'FLOW FAIL'} ${f.name}${f.ok ? '' : ' -> ' + f.error}`);
  if (dead.length) console.log(`  DEAD controls (${dead.length}): ` + dead.map((r) => `[${r.scope}] "${r.label}"`).join(', '));
  failed += dead.length + broken.length + flows.filter((f) => !f.ok).length;
}

async function runFlows(flows, ctx) {
  const out = [];
  for (const [name, fn] of flows) {
    const t0 = Date.now();
    // The sweep clicked destructive controls: every flow starts from a healthy seed.
    try { await resetLauncher(stack); seeded = await ensureSeed(stack, seeded); ctx.seeded = seeded; } catch (_) { /* the flow will say what is missing */ }
    try { await fn(ctx); out.push({ name, ok: true, ms: Date.now() - t0 }); }
    catch (e) { out.push({ name, ok: false, error: String((e && e.message) || e), ms: Date.now() - t0 }); }
  }
  return out;
}

/** Links must point at something that exists. */
async function checkAnchors(results, origin) {
  for (const r of results) {
    for (const a of r.anchors || []) {
      if (!a.startsWith(origin)) continue;
      try {
        const res = await fetch(a);
        if (res.status >= 400) { r.errors = (r.errors || []).concat(['link target answers HTTP ' + res.status + ': ' + a]); }
      } catch (e) { r.errors = (r.errors || []).concat(['link target unreachable: ' + a]); }
    }
  }
}

// ---- lifecycle: hard cap, signals, cleanup on every exit path ---------------
const HARD_MS = Number(process.env.EEM_E2E_TIMEOUT_MS) || 20 * 60 * 1000;
const T0 = Date.now();
const stamp = () => '[' + String(Math.round((Date.now() - T0) / 1000)).padStart(4) + 's]';
const say = (m) => console.log(stamp() + ' ' + m);
let browser = null;
let stack = null;
let seeded = null;
let cleaned = false;
async function cleanup() {
  if (cleaned) return;
  cleaned = true;
  try { if (seeded) seeded.close(); } catch (_) { /* gone */ }
  try { if (stack) await Promise.race([stack.close(), sleep(5000)]); } catch (_) { /* gone */ }
  try { if (browser) await Promise.race([browser.close(), sleep(8000)]); } catch (_) { /* gone */ }
}
async function die(code, msg) {
  console.error('ui.e2e: ' + msg);
  await cleanup();
  process.exit(code);
}
const hard = setTimeout(() => { die(3, `FAIL (exceeded ${Math.round(HARD_MS / 1000)} s)`); }, HARD_MS);
hard.unref();
process.on('SIGINT', () => { die(130, 'interrupted'); });
process.on('message', (m) => { if (m === 'stop') die(143, 'stopped by the orchestrator'); });
process.on('disconnect', () => { die(143, 'orchestrator gone'); });
process.on('SIGTERM', () => { die(143, 'terminated'); });
process.on('uncaughtException', (e) => { die(1, 'uncaught: ' + (e && e.stack || e)); });
process.on('unhandledRejection', (e) => { die(1, 'unhandled rejection: ' + (e && e.stack || e)); });
// Last resort: a synchronous exit hook cannot await, but it can kill the browser tree.
process.on('exit', () => { try { if (browser && browser.child && !cleaned) browser.child.kill(); } catch (_) { /* gone */ } });

let nCtl = 0;
const sweepLog = (r) => {
  if (r.header) { say(`scope [${r.scope}]: ${r.unavailable ? 'unavailable' : r.count + ' control(s)'}`); return; }
  nCtl += 1;
  if (verbose) say(`  . [${r.scope}] ${r.label} -> ${r.status}`);
  else if (nCtl % 10 === 0) say(`  ... ${nCtl} controls done (last: [${r.scope}] ${r.label})`);
};

try {
  say('starting headless browser: ' + findBrowser());
  browser = await launchBrowser();
  say('starting server + launcher on free ports');
  stack = await startStack();
  seeded = await seed(stack);
  const ctxBase = { stack, seeded, browser, shotsDir, sleep, until };

  if (wantLauncher) {
    say('== launcher sweep ==');
    nCtl = 0;
    const page = await browser.newPage(1280, 900);
    const node = await armPage(page);
    const scopes = launcherScopes({ stack, page, ensure: async () => { seeded = await ensureSeed(stack, seeded); } });
    const results = await sweep({ page, node, scopes, only, log: sweepLog });
    await checkAnchors(results, stack.launcherUrl);
    say('launcher flows');
    const flows = await runFlows(launcherFlows, Object.assign({ page, node }, ctxBase, { seeded }));
    report.launcher = { results, flows };
    printResults('launcher', results, flows);
    page.close();
  }

  if (wantPanel) {
    say('== panel sweep ==');
    nCtl = 0;
    const page = await browser.newPage(1000, 760);
    const node = await armPage(page);
    const { shim, scopes: allScopes } = await panelScopes({ stack, page, seeded });
    const scopes = shard ? allScopes.filter((_, i) => i % shard[1] === shard[0]) : allScopes;
    say(`panel scopes: ${scopes.map((x) => x.name).join(', ')}`);
    const results = await sweep({ page, node, scopes, only, log: sweepLog });
    say('panel flows');
    const flows = (shard && shard[0] !== 0) ? [] : await runFlows(panelFlows, Object.assign({ page, node, shim }, ctxBase, { seeded }));
    report.panel = { results, flows, calls: shim.log.length };
    printResults('panel', results, flows);
    shim.close();
    page.close();
  }
} catch (e) {
  console.error('ui.e2e crashed: ' + (e && e.stack || e));
  failed += 1;
} finally {
  await cleanup();
}

if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(report, null, 2));
console.log(failed ? `ui.e2e: FAIL (${failed} finding(s))` : 'ui.e2e: PASS');
process.exit(failed ? 1 : 0);
