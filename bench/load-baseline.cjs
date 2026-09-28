'use strict';
// Compare the current load numbers against the stored baseline.
//
// WHY A FILE, AND WHY IT IS OPTIONAL
// The budgets in tests/stress.test.ts are orders of magnitude: they catch "the
// fanout stopped being per-client". This compares actual milliseconds against
// the last recorded run, which catches a 30% regression that a budget would not.
//
// Optional on purpose. A committed baseline is a measurement of ONE machine on
// ONE day, and CI runners are not that machine, so a hard comparison there would
// fail on hardware and train people to ignore the number. So: no baseline means
// "recorded, nothing to compare"; a baseline outside the tolerance is REPORTED
// and, with --strict, fails. Locally you get the comparison; in CI you get the
// recording, which is how the next baseline gets better.
const fs = require('node:fs');
const path = require('node:path');

const BASELINE = 'bench/baseline.json';
/** How much slower a number may get before it is called a regression. */
const TOLERANCE = 0.35;
/**
 * Below this, a convergence time is noise and is not compared.
 *
 * The create-vs-delete scenario settles in 1-2ms, and a 1ms jitter is a +100%
 * "regression". A checker that cries wolf gets ignored, which is worse than no
 * checker: the create-vs-delete number stayed in the report and was read by a
 * human for a while before anyone noticed the tool was flagging it every run.
 * A sub-20ms scenario is still measured and still printed - it is just not
 * diffed, and says so.
 */
const MIN_COMPARABLE_MS = 20;

function baselinePath(root) {
  return path.join(root, BASELINE);
}

function readBaseline(root) {
  try {
    const raw = JSON.parse(fs.readFileSync(baselinePath(root), 'utf8'));
    // A baseline from a different scenario list is not comparable, and saying
    // "no baseline" is better than comparing numbers that mean different things.
    if (!raw || !Array.isArray(raw.scenarios)) return null;
    return raw;
  } catch (_) {
    return null;
  }
}

/** Turn a LoadResult into something stable enough to diff. */
function key(r) {
  return `${r.clients}c-contention${r.contention}`;
}

function toRecord(r) {
  return {
    key: key(r),
    clients: r.clients,
    contention: r.contention,
    convergeMs: r.convergeMs,
    throughputOpsPerSec: r.throughputOpsPerSec,
    fanout: r.fanout,
    converged: r.converged
  };
}

function writeBaseline(root, meta, records) {
  const body = {
    $comment: [
      'Measured load numbers, one run, one machine. Not a specification.',
      'Compare with:  node bench/bench.mjs load',
      'Re-record after an intentional change:  node bench/bench.mjs load --update',
      'A number here is a fact about the day it was taken. The budgets in',
      'tests/stress.test.ts are the part that is meant to hold on any machine.'
    ],
    takenAt: new Date().toISOString(),
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    cpus: (() => { try { return require('node:os').cpus().length; } catch (_) { return 0; } })(),
    ...meta,
    scenarios: records
  };
  fs.mkdirSync(path.dirname(baselinePath(root)), { recursive: true });
  fs.writeFileSync(baselinePath(root), JSON.stringify(body, null, 2) + '\n');
  return body;
}

/**
 * Compare. Returns a list of human-readable verdicts; an empty list with
 * `compared: 0` means there was nothing to compare against.
 */
function compare(records, base, strict) {
  const notes = [];
  let compared = 0;
  let tooFast = 0;
  if (!base) {
    notes.push('no baseline on disk - this run is the baseline');
    return { notes, compared, tooFast, regressions: [] };
  }
  const byKey = new Map((base.scenarios || []).map((s) => [s.key, s]));
  for (const r of records) {
    const was = byKey.get(r.key);
    if (!was || !was.convergeMs) continue;
    if (was.convergeMs < MIN_COMPARABLE_MS || r.convergeMs < MIN_COMPARABLE_MS) {
      tooFast += 1;
      continue;
    }
    compared += 1;
    const ratio = r.convergeMs / was.convergeMs;
    const pct = Math.round((ratio - 1) * 100);
    if (ratio > 1 + TOLERANCE) {
      notes.push(`REGRESSION ${r.key}: ${r.convergeMs}ms vs ${was.convergeMs}ms baseline (+${pct}%, tolerance +${Math.round(TOLERANCE * 100)}%)`);
    } else if (ratio < 1 - TOLERANCE) {
      notes.push(`faster     ${r.key}: ${r.convergeMs}ms vs ${was.convergeMs}ms baseline (${pct}%)`);
    } else {
      notes.push(`stable     ${r.key}: ${r.convergeMs}ms vs ${was.convergeMs}ms baseline (${pct >= 0 ? '+' : ''}${pct}%)`);
    }
    if (was.converged && !r.converged) {
      notes.push(`REGRESSION ${r.key}: it used to converge and does not any more`);
    }
  }
  if (tooFast > 0) {
    notes.push(`not compared: ${tooFast} scenario(s) settle in under ${MIN_COMPARABLE_MS}ms, which is noise rather than a measurement`);
  }
  if (compared === 0 && tooFast === 0) {
    notes.push('baseline has none of these scenarios - re-record with --update');
  }
  const regressions = notes.filter((n) => n.startsWith('REGRESSION'));
  if (strict && regressions.length) {
    notes.push(`--strict: ${regressions.length} regression(s) is a failure`);
  }
  return { notes, compared, tooFast, regressions };
}

module.exports = { BASELINE, MIN_COMPARABLE_MS, TOLERANCE, baselinePath, compare, key, readBaseline, toRecord, writeBaseline };
