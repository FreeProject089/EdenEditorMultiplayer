'use strict';
// The load mode of bench: run the real scenarios against a real server, print
// the numbers, compare them with the last run.
//
// Separate from bench.mjs on purpose. That file measures things that cost
// nothing to run - generators, a palette derivation - so it can be executed
// twenty times. This one starts a server, connects up to 56 sockets and takes
// seconds, so it is a mode and not the default. Running it by accident would
// make the fast path slow, and a tool people stop running is a tool that stops
// finding anything.
//
//   node bench/bench.mjs load             measure, then compare with the baseline
//   node bench/bench.mjs load --update    measure, then overwrite the baseline
//   node bench/bench.mjs load --strict    fail on a regression instead of reporting
//
// An .mjs file is an ES module by extension, so `require` does not exist in it -
// the same class of mistake as the export/require one, caught by extension
// rather than by syntax. createRequire is the bridge, and everything required
// through it (server.ts, tests/load.ts) is CommonJS, which is what it is for.
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function main() {
  const { createServer } = require(path.join(ROOT, 'server', 'src', 'server.ts'));
  const { runLoad, scaleWorkloads, contentionWorkloads } = require(path.join(ROOT, 'tests', 'load.ts'));
  const base = require('./load-baseline.cjs');

  const update = process.argv.includes('--update');
  const strict = process.argv.includes('--strict');

  const dataDir = path.join(ROOT, 'bench', '.tmp-load');
  const { httpServer } = createServer({ dataDir });
  await new Promise((r) => httpServer.listen(0, () => r()));
  const port = httpServer.address().port;

  console.log('\nBENCH — load, real server, real sockets\n');
  console.log('='.repeat(72));
  console.log('  scenario                          converge   fanout    ops/s   verdict');
  console.log('='.repeat(72));

  const records = [];
  const scenarios = [...scaleWorkloads(), ...contentionWorkloads()];
  for (const w of scenarios) {
    const r = await runLoad(port, w);
    if (r.sessionError) {
      console.log(`  ${base.key(r).padEnd(32)} ${'FAILED'.padStart(9)}   ${r.sessionError}`);
      records.push({ ...base.toRecord(r), convergeMs: 0 });
      continue;
    }
    records.push(base.toRecord(r));
    console.log(
      `  ${base.key(r).padEnd(32)} ${(r.convergeMs + 'ms').padStart(9)}` +
      `  ${String(r.fanout).padStart(6)}  ${String(r.throughputOpsPerSec).padStart(6)}` +
      `   ${r.converged ? 'converged' : 'STALLED'}`
    );
  }

  console.log('='.repeat(72));
  const before = base.readBaseline(ROOT);
  if (before) {
    console.log(`  baseline: ${before.takenAt} on ${before.platform}, ${before.cpus || '?'} cpu, node ${before.node}`);
  } else {
    console.log('  baseline: none');
  }

  const verdict = base.compare(records, before, strict);
  for (const n of verdict.notes) console.log('  ' + n);

  if (update || !before) {
    const written = base.writeBaseline(ROOT, { tolerance: base.TOLERANCE }, records);
    console.log(`  baseline written: ${base.BASELINE} (${written.scenarios.length} scenarios)`);
  }

  console.log('='.repeat(72) + '\n');
  httpServer.close();

  if (strict && verdict.regressions.length) {
    console.log('LOAD BENCH FAILED — a regression against the stored baseline\n');
    process.exit(1);
  }
  // A scenario that did not converge is always worth failing on in this mode,
  // even outside --strict: the bad-link profile is the documented exception and
  // it is not part of this scenario list, so anything STALLED here is news.
  const stalled = records.filter((r) => !r.converged);
  if (stalled.length) {
    console.log(`LOAD BENCH FAILED — ${stalled.length} scenario(s) did not converge\n`);
    process.exit(1);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
