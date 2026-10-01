// The scenario bench: the four named room shapes (many-users-good, bad-link,
// mixed, flappy) against a real server, repeated, summarised, written as JSON
// for bench/compare.mjs.
//
//   node bench/scenarios.mjs                       5 samples, full size
//   node bench/scenarios.mjs --samples 9
//   node bench/scenarios.mjs --size quick          the sizes the fast test runs
//   node bench/scenarios.mjs --only mixed,flappy
//   node bench/scenarios.mjs --out bench/results/scenarios.json
//
// Exit code 1 if ANY sample of ANY scenario failed its verdict (no convergence,
// a lost or duplicated op, a blown time bound): correctness is not a
// noise-aware comparison, it either held or it did not. Speed regressions are
// bench/compare.mjs's business.
//
// Numbers are the SERVER converging under simulated links. They say nothing
// about Eden's responsiveness (no rendering, no engine).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Quiet server log: the bench prints its own table. Set BEFORE the server loads.
process.env.EEM_LOG_LEVEL = process.env.EEM_LOG_LEVEL || 'warn';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stats = require('./stats.cjs');

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

async function main() {
  const samples = Math.max(1, parseInt(arg('--samples', '5'), 10) || 5);
  const size = arg('--size', 'full') === 'quick' ? 'quick' : 'full';
  const only = (arg('--only', '') || '').split(',').filter(Boolean);
  const out = path.resolve(ROOT, arg('--out', 'bench/results/scenarios.json'));

  const { runScenario, buildScenarios, startEnv } = require(path.join(ROOT, 'tests', 'scenarios.ts'));
  const env = await startEnv();
  const specs = buildScenarios(size).filter((s) => !only.length || only.includes(s.name));

  console.log(`\nBENCH - scenarios (${size}), ${samples} sample(s) each, real server, simulated links\n`);
  console.log('='.repeat(96));
  console.log('  scenario          clients  converge(med)  apply p95  apply p99   ops/s   bytes in  verdict');
  console.log('='.repeat(96));

  const doc = {
    schema: 2, suite: 'scenarios', size, samples,
    takenAt: new Date().toISOString(), node: process.version,
    platform: `${process.platform} ${process.arch}`, cpus: os.cpus().length,
    commit: process.env.GITHUB_SHA || '', scenarios: {}
  };
  let anyFail = false;

  for (const spec of specs) {
    await runScenario(env, spec); // warm-up, discarded (JIT, first sockets)
    const runs = [];
    for (let i = 0; i < samples; i += 1) runs.push(await runScenario(env, spec));
    const bad = runs.filter((r) => !r.ok);
    const metrics = {};
    for (const name of Object.keys(stats.METRICS)) {
      const s = stats.summarize(runs.map((r) => r[name]));
      metrics[name] = Object.assign({ better: stats.METRICS[name].better, absFloor: stats.METRICS[name].absFloor }, s);
    }
    const med = (k) => Math.round(stats.summarize(runs.map((r) => r[k])).median);
    const counters = {
      lostOps: Math.max(...runs.map((r) => r.lostOps)),
      duplicateOpsOnServer: Math.max(...runs.map((r) => r.duplicateOpsOnServer)),
      duplicateApplies: Math.max(...runs.map((r) => r.duplicateApplies)),
      relayDropped: med('relayDropped'),
      reconnects: med('reconnects'),
      resubmitted: med('resubmitted'),
      resyncs: med('resyncs')
    };
    doc.scenarios[spec.name] = {
      clients: runs[0].clients, opsSent: runs[0].opsSent, ok: bad.length === 0,
      failedSamples: bad.length, failures: [...new Set(bad.flatMap((r) => r.failures))], metrics, counters
    };
    if (bad.length) anyFail = true;
    const m = metrics;
    console.log(
      `  ${spec.name.padEnd(17)} ${String(runs[0].clients).padStart(5)}  ${(m.convergeMs.median + 'ms').padStart(12)}` +
      `  ${(m.applyP95Ms.median + 'ms').padStart(9)}  ${(m.applyP99Ms.median + 'ms').padStart(9)}` +
      `  ${String(m.opsPerSec.median).padStart(6)}  ${String(Math.round(m.bytesIn.median / 1024) + 'KiB').padStart(9)}` +
      `  ${bad.length ? 'FAIL ' + bad.length + '/' + samples : 'ok'}`
    );
    for (const f of doc.scenarios[spec.name].failures) console.log('      ! ' + f);
  }
  console.log('='.repeat(96));

  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(doc, null, 2) + '\n');
  console.log(`  written: ${path.relative(ROOT, out)}\n`);
  await env.close();
  return anyFail ? 1 : 0;
}

main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
