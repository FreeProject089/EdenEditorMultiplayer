// Replay a 1000-entity session through the real server and two SimEden clients.
//
//   node bench/session.mjs            run, print, compare with bench/perf-budget.json
//   node bench/bench.mjs session      same
//   node bench/session.mjs --out bench/results/session.json
//
// Exit 1 if the room did not converge or a budget is blown. Protocol level only:
// SimEden does no 3DEN work (see tests/perf_replay.ts).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

process.env.EEM_LOG_LEVEL = process.env.EEM_LOG_LEVEL || 'warn';
const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const budget = JSON.parse(fs.readFileSync(path.join(ROOT, 'bench', 'perf-budget.json'), 'utf8'));
const oi = process.argv.indexOf('--out');
const out = oi >= 0 ? path.resolve(ROOT, process.argv[oi + 1]) : path.join(ROOT, 'bench', 'results', 'session.json');

const { startEnv } = require(path.join(ROOT, 'tests', 'scenarios.ts'));
const { replaySession } = require(path.join(ROOT, 'tests', 'perf_replay.ts'));

const env = await startEnv();
let r;
try {
  await replaySession(env.port, { entities: 50, moves: 50 }); // warm-up, discarded
  r = await replaySession(env.port, { entities: budget.entities, moves: budget.moves });
} finally {
  await env.close();
}

const fails = [];
const line = (label, v, unit, max, min) => {
  const bad = (max !== undefined && v > max) || (min !== undefined && v < min);
  if (bad) fails.push(`${label}: ${v.toFixed(1)}${unit} (${max !== undefined ? 'max ' + max : 'min ' + min})`);
  console.log(`  ${bad ? 'OVER' : 'ok  '} ${label.padEnd(24)} ${v.toFixed(1).padStart(10)}${unit}  (${max !== undefined ? 'max ' + max : 'min ' + min})`);
};
console.log(`\nBENCH - session replay: ${r.entities} creates + ${r.moves} moves, 2 clients, real server\n`);
if (!r.converged) fails.push(`no convergence (peer applied ${r.peerApplied}/${r.opsTotal})`);
console.log(`  ${r.converged ? 'ok  ' : 'OVER'} converged                  peer applied ${r.peerApplied}/${r.opsTotal}`);
line('ops/s', r.opsPerSec, '', undefined, budget.minOpsPerSec);
line('latency p95', r.latencyP95Ms, ' ms', budget.maxLatencyP95Ms);
line('converge time', r.convergeMs, ' ms', budget.maxConvergeMs);
console.log(`  info  latency p50=${r.latencyP50Ms.toFixed(1)} ms  max=${r.latencyMaxMs.toFixed(1)} ms  submit=${r.submitMs.toFixed(0)} ms\n`);

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ schema: 2, suite: 'session', takenAt: new Date().toISOString(), node: process.version, result: r }, null, 2));
if (fails.length) { console.log('  BUDGET(S) BLOWN:\n    ' + fails.join('\n    ')); process.exit(1); }
process.exit(0);
