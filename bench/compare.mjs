// Compare the current measurement with the PREVIOUS run's.
//
//   node bench/compare.mjs --prev <file|dir> --cur <file|dir> [options]
//
//   --summary <file>   append a markdown table (CI: $GITHUB_STEP_SUMMARY)
//   --warn <0.35>      relative slowdown reported as a regression
//   --fail <1.0>       relative slowdown that fails (1.0 = twice as slow)
//   --min-samples <5>  repeats per side before a metric is compared at all
//   --strict           regressions (not only failures) give exit code 1
//   --ignore-env       compare even when platform/cpu count differ
//   --strict-timing    a latency/throughput 'fail' fails the run (default: warning only;
//                      bytes, correctness and lost/duplicated ops always fail)
//
// WHAT COUNTS
// A metric only regresses when its median moved by more than the noise band
// (3 x MAD of either side, plus a floor per metric, see bench/stats.cjs) AND by
// more than the relative threshold. Correctness never goes through that: a
// scenario that converged in the previous run and does not now is a FAILURE at
// any speed, and so is any lost or duplicated operation.
//
// WHEN THERE IS NOTHING TO COMPARE
// No previous run (first run, expired cache, new scenario) is reported and is
// exit code 0: the current run becomes the reference. A previous run from a
// different machine class (platform or CPU count) is reported but not enforced,
// because comparing a 4-core runner with a 24-core workstation measures the
// hardware.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const stats = require('./stats.cjs');

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
const has = (n) => process.argv.includes(n);

/** Read a file, or every *.json in a directory, keeping only schema-2 results. */
function load(p) {
  if (!p || !fs.existsSync(p)) return [];
  const files = fs.statSync(p).isDirectory()
    ? fs.readdirSync(p).filter((f) => f.endsWith('.json')).map((f) => path.join(p, f))
    : [p];
  const docs = [];
  for (const f of files) {
    try {
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (d && d.schema === 2 && d.scenarios) docs.push(d);
    } catch (_) { /* not a result file */ }
  }
  return docs;
}

function flatten(docs) {
  const m = new Map();
  for (const d of docs) for (const [name, sc] of Object.entries(d.scenarios)) m.set(`${d.suite}/${name}`, { doc: d, sc });
  return m;
}

const prevDocs = load(arg('--prev'));
const curDocs = load(arg('--cur'));
const warn = parseFloat(arg('--warn', '0.35'));
const fail = parseFloat(arg('--fail', '1.0'));
const minSamples = parseInt(arg('--min-samples', String(stats.MIN_SAMPLES)), 10);
const strict = has('--strict');
const ignoreEnv = has('--ignore-env');
// Timing metrics are advisory by default (see stats.cjs METRICS): a shared runner is too noisy to fail on.
const strictTiming = has('--strict-timing') || has('--strict');
const summaryPath = arg('--summary', '');

const lines = [];
const out = (s = '') => { lines.push(s); console.log(s); };

if (!curDocs.length) {
  out('bench compare: no current results found (--cur). Nothing to compare.');
  process.exit(2);
}

const prev = flatten(prevDocs);
const cur = flatten(curDocs);
let failures = 0;
let regressions = 0;
let improvements = 0;

out('### Benchmark comparison with the previous run');
out('');
if (!prevDocs.length) {
  out('No previous run available (first run, expired cache, or the first run on this branch).');
  out('**This run becomes the reference for the next one.** Nothing was compared.');
  out('');
}

const env = (d) => `${d.platform}/${d.cpus}cpu`;
const sameEnv = (a, b) => ignoreEnv || (a.platform === b.platform && a.cpus === b.cpus);

const rows = [];
for (const [key, c] of cur) {
  const p = prev.get(key);
  const cs = c.sc;
  // Correctness first: independent of speed and of the environment.
  if (!cs.ok) {
    failures += 1;
    rows.push(`| ${key} | correctness | - | - | - | **FAIL** ${(cs.failures || []).join('; ') || 'a sample failed its verdict'} |`);
  }
  if (cs.counters && (cs.counters.lostOps > 0 || cs.counters.duplicateOpsOnServer > 0 || cs.counters.duplicateApplies > 0)) {
    failures += 1;
    rows.push(`| ${key} | integrity | - | - | - | **FAIL** lost=${cs.counters.lostOps} dupOnServer=${cs.counters.duplicateOpsOnServer} dupApplies=${cs.counters.duplicateApplies} |`);
  }
  if (!p) { rows.push(`| ${key} | (new scenario) | - | - | - | no previous data |`); continue; }
  if (p.sc.ok && !cs.ok) {
    // already counted above; make the cause explicit
    rows.push(`| ${key} | converged before | yes | no | - | **REGRESSION** |`);
  }
  const enforce = sameEnv(p.doc, c.doc);
  if (!enforce) {
    rows.push(`| ${key} | environment | ${env(p.doc)} | ${env(c.doc)} | - | not enforced: different machine class |`);
  }
  for (const [name, def] of Object.entries(stats.METRICS)) {
    const pm = p.sc.metrics && p.sc.metrics[name];
    const cm = cs.metrics && cs.metrics[name];
    if (!pm || !cm) continue;
    const r = stats.compareMetric(pm, cm, { better: def.better, absFloor: def.absFloor, warn, fail, minSamples });
    if (r.status === 'insufficient') { rows.push(`| ${key} | ${name} | ${pm.median} | ${cm.median} | - | ${r.note} |`); continue; }
    let verdict = r.status;
    if (r.status === 'fail' && !def.deterministic && !strictTiming) { r.status = 'regression'; r.note = 'timing: advisory'; }
    if (!enforce && (r.status === 'fail' || r.status === 'regression')) verdict = r.status + ' (not enforced)';
    else if (r.status === 'fail') { failures += 1; verdict = '**FAIL**'; }
    else if (r.status === 'regression') { regressions += 1; verdict = '**REGRESSION**'; }
    else if (r.status === 'improved') { improvements += 1; verdict = 'improved'; }
    else verdict = 'ok' + (r.note ? ` (${r.note})` : '');
    const chg = pm.median ? (cm.median - pm.median) / pm.median : 0;
    const pct = `${chg >= 0 ? '+' : ''}${Math.round(chg * 100)}%`;
    // Only rows that say something: a table of 40 "ok" lines hides the one that matters.
    if (!/^ok/.test(verdict) || has('--all')) {
      rows.push(`| ${key} | ${name} | ${pm.median} | ${cm.median} | ${pct} | ${verdict} |`);
    }
  }
}
for (const key of prev.keys()) if (!cur.has(key)) rows.push(`| ${key} | (scenario removed) | - | - | - | was in the previous run |`);

if (rows.length) {
  out('| scenario | metric | previous (median) | current (median) | change | verdict |');
  out('|---|---|---|---|---|---|');
  for (const r of rows) out(r);
  out('');
} else if (prevDocs.length) {
  out('Every metric is within the noise band of the previous run.');
  out('');
}
const first = curDocs[0];
out(`Rule: median of >= ${minSamples} samples; a change counts only beyond 3 x MAD (and a per-metric floor) and beyond +${Math.round(warn * 100)}% (warn) / +${Math.round(fail * 100)}% (fail).`);
out(`Current: ${env(first)}, node ${first.node}${first.commit ? ', ' + first.commit.slice(0, 7) : ''}. Previous: ${prevDocs.length ? env(prevDocs[0]) + (prevDocs[0].commit ? ', ' + prevDocs[0].commit.slice(0, 7) : '') : 'none'}.`);
out(`Result: ${failures} failure(s), ${regressions} regression(s), ${improvements} improvement(s).`);

if (summaryPath) {
  try { fs.appendFileSync(summaryPath, lines.join('\n') + '\n'); } catch (e) { console.error('could not write summary: ' + e.message); }
}
if (regressions && !strict && process.env.GITHUB_ACTIONS) console.log(`::warning title=Benchmark regression::${regressions} metric(s) regressed against the previous run (see the job summary)`);
process.exit(failures || (strict && regressions) ? 1 : 0);
