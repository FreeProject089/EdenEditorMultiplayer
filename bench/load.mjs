// The load mode of bench: run the real scale/contention scenarios against a real
// server, REPEATED, and report median / p95 - never a single shot.
//
// Separate from bench.mjs on purpose. That file measures things that cost
// nothing to run (generators, a palette derivation) so it can be executed twenty
// times. This one starts a server and connects up to 56 sockets, N times over.
// It is reachable both ways:
//
//   node bench/load.mjs                         5 samples, compare with baseline
//   node bench/bench.mjs load                   same thing (forwards to this file)
//   node bench/load.mjs --samples 9
//   node bench/load.mjs --update                overwrite bench/baseline.json
//   node bench/load.mjs --strict                a failing regression is exit 1
//   node bench/load.mjs --out bench/results/load.json
//
// Two files, on purpose:
//   bench/baseline.json       committed, per-machine, only rewritten by --update
//   bench/results/load.json   THIS run's measurement, always written (CI keeps it
//                             and compares the next run with it)
// The earlier version wrote only the baseline and CI then uploaded the
// committed file as if it were a measurement.
//
// An .mjs file is an ES module by extension, so `require` does not exist in it;
// createRequire is the bridge, and everything required through it is CommonJS.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

process.env.EEM_LOG_LEVEL = process.env.EEM_LOG_LEVEL || 'warn';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : def;
}

async function main() {
  const { startServer } = require(path.join(ROOT, 'tests', 'server_target.ts'));
  const { runLoad, scaleWorkloads, contentionWorkloads } = require(path.join(ROOT, 'tests', 'load.ts'));
  const base = require('./load-baseline.cjs');

  const update = process.argv.includes('--update');
  const strict = process.argv.includes('--strict');
  const samples = Math.max(1, parseInt(arg('--samples', '5'), 10) || 5);
  const out = path.resolve(ROOT, arg('--out', base.RESULTS));

  const dataDir = path.join(ROOT, 'bench', '.tmp-load');
  // The Rust server (EEM_SERVER_BIN, else server-rs/target/release/eem-server: cargo build --release first).
  fs.rmSync(dataDir, { recursive: true, force: true });
  const srv = await startServer({ dataDir, maxConnectionsPerIp: 100000 });
  const port = srv.port;

  console.log(`\nBENCH - load, real server, real sockets, ${samples} sample(s) per scenario (median, p95)\n`);
  console.log('='.repeat(84));
  console.log('  scenario                          converge med   p95     ops/s   fanout   verdict');
  console.log('='.repeat(84));

  const entries = {};
  const scenarios = [...scaleWorkloads(), ...contentionWorkloads()];
  // Warm-up, discarded: the first scenario of a cold process pays for JIT and
  // socket setup, which made the smallest room look 3x slower on one run and
  // not on the next.
  for (let i = 0; i < 2; i += 1) await runLoad(port, scenarios[1]);
  for (const w of scenarios) {
    await runLoad(port, w); // per-scenario warm-up, discarded
    const runs = [];
    for (let i = 0; i < samples; i += 1) runs.push(await runLoad(port, w));
    const entry = base.toEntry(runs);
    entries[base.key(runs[0])] = entry;
    const m = entry.metrics;
    console.log(
      `  ${base.key(runs[0]).padEnd(32)} ${(m.convergeMs.median + 'ms').padStart(9)}` +
      `  ${(m.convergeMs.p95 + 'ms').padStart(7)}  ${String(m.opsPerSec.median).padStart(6)}` +
      `  ${String(entry.counters.fanout).padStart(6)}   ${entry.ok ? 'converged' : 'FAILED'}`
    );
    for (const f of entry.failures) console.log('      ! ' + f);
  }

  const doc = base.buildDoc(samples, entries);
  base.writeDoc(out, doc);
  console.log('='.repeat(84));
  console.log(`  measurement written: ${path.relative(ROOT, out)}`);

  const before = base.readBaseline(ROOT);
  if (before) {
    console.log(`  baseline: ${before.takenAt} on ${before.platform}, ${before.cpus || '?'} cpu, node ${before.node}, ${before.samples} sample(s)`);
    if (before.platform !== doc.platform || before.cpus !== doc.cpus) {
      console.log('  NOTE: the baseline is from a different machine class; slowdowns below are informational');
    }
  } else {
    console.log('  baseline: none (or a legacy single-sample file) - use --update to record one');
  }
  const verdict = base.compare(doc, before);
  for (const n of verdict.notes) console.log('  ' + n);

  if (update) {
    base.writeDoc(base.baselinePath(ROOT), doc);
    console.log(`  baseline written: ${base.BASELINE} (${Object.keys(entries).length} scenarios)`);
  }
  console.log('='.repeat(84) + '\n');
  await srv.close();

  // A scenario that did not converge is always a failure: the bad-link profile is
  // not part of this list, so anything failing here is news.
  const failed = Object.entries(entries).filter(([, e]) => !e.ok);
  if (failed.length) {
    console.log(`LOAD BENCH FAILED - ${failed.length} scenario(s) did not converge or were refused: ${failed.map(([k]) => k).join(', ')}\n`);
    return 1;
  }
  const sameMachine = before && before.platform === doc.platform && before.cpus === doc.cpus;
  if (strict && sameMachine && verdict.regressions.length) {
    console.log('LOAD BENCH FAILED - a regression against the stored baseline\n');
    return 1;
  }
  return 0;
}

main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
