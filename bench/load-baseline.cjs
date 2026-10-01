'use strict';
// The load bench's records, and the comparison with the stored baseline.
//
// WHY A FILE, AND WHY IT IS OPTIONAL
// The budgets in tests/stress.test.ts are orders of magnitude: they catch "the
// fanout stopped being per-client". This compares actual milliseconds with the
// last recorded run, which catches a 30% regression that a budget would not.
//
// Optional on purpose. A committed baseline is a measurement of ONE machine on
// ONE day, so a hard comparison on another machine fails on hardware. Locally
// you get the comparison; in CI the comparison is against the PREVIOUS CI run
// (bench/compare.mjs, same file format, same rule), which is the same machine
// class.
//
// FORMAT (schema 2, shared with bench/scenarios.mjs and bench/compare.mjs)
//   { schema: 2, suite: 'load', samples, takenAt, node, platform, cpus,
//     scenarios: { '<clients>c-contention<n>': { clients, ok, failures[],
//                  metrics: { convergeMs: {median,p95,mad,n,samples,...}, ... } } } }
// Every number is the median of repeated runs, never a single shot: the single-
// shot baseline flagged 6 of 7 scenarios as regressions on the machine that
// produced it.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const stats = require('./stats.cjs');

const BASELINE = 'bench/baseline.json';
const RESULTS = 'bench/results/load.json';

function baselinePath(root) {
  return path.join(root, BASELINE);
}

/** Read the committed baseline. Legacy single-sample files (no schema) are
 *  treated as absent: they cannot be compared under the noise rule. */
function readBaseline(root) {
  try {
    const raw = JSON.parse(fs.readFileSync(baselinePath(root), 'utf8'));
    if (!raw || raw.schema !== 2 || !raw.scenarios) return null;
    return raw;
  } catch (_) {
    return null;
  }
}

function key(r) {
  return `${r.clients}c-contention${r.contention}`;
}

/** Fold N LoadResults of the same scenario into one schema-2 entry. */
function toEntry(runs) {
  const r0 = runs[0];
  const failures = [];
  for (const r of runs) {
    if (r.sessionError) failures.push(r.sessionError);
    else if (!r.converged) failures.push(`did not converge in ${r.convergeMs}ms (${r.stragglers} straggler(s), ${r.distinctStates} distinct states)`);
    if (r.serverErrors && Object.keys(r.serverErrors).length) failures.push('server refused ops: ' + JSON.stringify(r.serverErrors));
  }
  const metric = (name, pick, better, absFloor) => Object.assign({ better, absFloor }, stats.summarize(runs.map(pick)));
  return {
    clients: r0.clients,
    opsSent: r0.opsSent,
    contention: r0.contention,
    ok: failures.length === 0,
    failures: [...new Set(failures)],
    metrics: {
      convergeMs: metric('convergeMs', (r) => r.convergeMs, 'lower', stats.METRICS.convergeMs.absFloor),
      opsPerSec: metric('opsPerSec', (r) => r.throughputOpsPerSec, 'higher', stats.METRICS.opsPerSec.absFloor)
    },
    counters: { fanout: stats.summarize(runs.map((r) => r.fanout)).median, lostOps: 0, duplicateOpsOnServer: 0, duplicateApplies: 0 }
  };
}

function buildDoc(samples, entries) {
  return {
    schema: 2,
    suite: 'load',
    $comment: [
      'Measured load numbers: median of repeated runs on ONE machine. Not a specification.',
      'Compare with:  node bench/load.mjs',
      'Re-record after an intentional change:  node bench/load.mjs --update',
      'CI compares against the previous CI run (bench/compare.mjs), not this file.'
    ],
    samples,
    takenAt: new Date().toISOString(),
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    cpus: os.cpus().length,
    commit: process.env.GITHUB_SHA || '',
    scenarios: entries
  };
}

function writeDoc(file, doc) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(doc, null, 2) + '\n');
}

/**
 * Compare a fresh doc with a baseline doc under the noise-aware rule.
 * Returns { notes, compared, regressions } - `regressions` holds the failing
 * lines (a plain "regression" is reported in notes but only `fail` and
 * correctness losses are listed there, so --strict cannot be tripped by a wobble).
 */
function compare(doc, base, opts) {
  const o = Object.assign({ warn: 0.35, fail: 1.0 }, opts || {});
  const notes = [];
  const regressions = [];
  let compared = 0;
  if (!base) {
    notes.push('no usable baseline on disk - re-record with --update');
    return { notes, compared, regressions };
  }
  for (const [k, cur] of Object.entries(doc.scenarios)) {
    const was = base.scenarios[k];
    if (!was) { notes.push(`new        ${k}: not in the baseline`); continue; }
    if (was.ok && !cur.ok) {
      const line = `REGRESSION ${k}: it used to converge and does not any more`;
      notes.push(line); regressions.push(line);
      continue;
    }
    for (const name of ['convergeMs', 'opsPerSec']) {
      const pm = was.metrics && was.metrics[name];
      const cm = cur.metrics[name];
      if (!pm) continue;
      const def = stats.METRICS[name];
      const r = stats.compareMetric(pm, cm, { better: def.better, absFloor: def.absFloor, warn: o.warn, fail: o.fail });
      if (r.status === 'insufficient') { notes.push(`skipped    ${k} ${name}: ${r.note}`); continue; }
      compared += 1;
      const chg = pm.median ? (cm.median - pm.median) / pm.median : 0;
      const pct = `${chg >= 0 ? '+' : ''}${Math.round(chg * 100)}%`;
      const line = `${name} ${cm.median} vs ${pm.median} (${pct}, noise band ${r.band})`;
      if (r.status === 'fail') { const l = `REGRESSION ${k} ${line}`; notes.push(l); regressions.push(l); }
      else if (r.status === 'regression') notes.push(`slower     ${k} ${line}`);
      else if (r.status === 'improved') notes.push(`faster     ${k} ${line}`);
      else notes.push(`stable     ${k} ${line}`);
    }
  }
  return { notes, compared, regressions };
}

module.exports = { BASELINE, RESULTS, baselinePath, buildDoc, compare, key, readBaseline, toEntry, writeDoc };
