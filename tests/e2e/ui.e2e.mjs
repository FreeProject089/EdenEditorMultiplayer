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
//
// Exit 0 = no dead control, no broken control, every flow held. 2 = the browser
// could not be started (CI treats that as a failure; a dev box without Edge/Chrome
// sets EEM_E2E_ALLOW_NO_BROWSER=1 to skip with exit 0).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { launchBrowser, findBrowser } from './cdp.mjs';
import { armPage, sweep } from './probe.mjs';
import { startStack, seed, ensureSeed, sleep, until, ROOT } from './harness.mjs';
import { launcherScopes, launcherFlows } from './launcher.e2e.mjs';
import { panelScopes, panelFlows } from './panel.e2e.mjs';

const argv = process.argv.slice(2);
const flag = (n) => { const h = argv.find((a) => a === n || a.startsWith(n + '=')); return h === undefined ? null : (h.includes('=') ? h.slice(h.indexOf('=') + 1) : ''); };
const wantLauncher = flag('--panel') === null || flag('--launcher') !== null;
const wantPanel = flag('--launcher') === null || flag('--panel') !== null;
const only = flag('--only') ? new RegExp(flag('--only'), 'i') : null;
const verbose = flag('--verbose') !== null;
const jsonOut = flag('--json');
const shotsDir = flag('--shots');

if (!findBrowser()) {
  const msg = 'ui.e2e: no Edge/Chrome found (set EEM_E2E_BROWSER=<path>)';
  if (process.env.EEM_E2E_ALLOW_NO_BROWSER === '1') { console.log(msg + ' - skipped'); process.exit(0); }
  console.error(msg);
  process.exit(2);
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
    try { seeded = await ensureSeed(stack, seeded); ctx.seeded = seeded; } catch (_) { /* the flow will say what is missing */ }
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

// A hung page must fail the run, not hang CI: hard cap on the whole suite.
const HARD_MS = Number(process.env.EEM_E2E_TIMEOUT_MS) || 20 * 60 * 1000;
const hard = setTimeout(() => { console.error(`ui.e2e: FAIL (exceeded ${Math.round(HARD_MS / 1000)} s)`); process.exit(3); }, HARD_MS);
hard.unref();
const browser = await launchBrowser();
let stack = null;
let seeded = null;
try {
  stack = await startStack();
  seeded = await seed(stack);
  const ctxBase = { stack, seeded, browser, shotsDir, sleep, until };

  if (wantLauncher) {
    const page = await browser.newPage(1280, 900);
    const node = await armPage(page);
    const scopes = launcherScopes({ stack, page, ensure: async () => { seeded = await ensureSeed(stack, seeded); } });
    const results = await sweep({ page, node, scopes, only, log: verbose ? (r) => { if (!r.header) console.log(`  . [${r.scope}] ${r.label} -> ${r.status}`); } : null });
    await checkAnchors(results, stack.launcherUrl);
    const flows = await runFlows(launcherFlows, Object.assign({ page, node }, ctxBase, { seeded }));
    report.launcher = { results, flows };
    printResults('launcher', results, flows);
    page.close();
  }

  if (wantPanel) {
    const page = await browser.newPage(1000, 760);
    const node = await armPage(page);
    const { shim, scopes } = await panelScopes({ stack, page, seeded });
    const results = await sweep({ page, node, scopes, only, log: verbose ? (r) => { if (!r.header) console.log(`  . [${r.scope}] ${r.label} -> ${r.status}`); } : null });
    const flows = await runFlows(panelFlows, Object.assign({ page, node, shim }, ctxBase, { seeded }));
    report.panel = { results, flows, calls: shim.log.length };
    printResults('panel', results, flows);
    shim.close();
    page.close();
  }
} catch (e) {
  console.error('ui.e2e crashed: ' + (e && e.stack || e));
  failed += 1;
} finally {
  try { if (seeded) seeded.close(); } catch (_) { /* gone */ }
  try { if (stack) await stack.close(); } catch (_) { /* gone */ }
  await browser.close();
}

if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(report, null, 2));
console.log(failed ? `\nui.e2e: FAIL (${failed} finding(s))` : '\nui.e2e: PASS');
process.exit(failed ? 1 : 0);
