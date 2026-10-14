'use strict';
// Noise-aware statistics shared by bench/load.mjs, bench/scenarios.mjs,
// bench/load-baseline.cjs and bench/compare.mjs.
//
// THE PROBLEM THIS SOLVES
// A convergence time is a few tens of milliseconds on a shared machine, which is
// the same order as timer and GC jitter. Comparing ONE sample with ONE stored
// sample under a fixed tolerance flagged 6 of 7 scenarios as regressions on the
// machine that produced the baseline, minutes after it was taken. So:
//
//   1. every number is the MEDIAN of N >= 5 repeated runs (p95 and MAD kept, so
//      the spread is known);
//   2. a change only counts if it is larger than the noise band (3 x MAD of
//      either side, and an absolute floor for the metric), AND larger than the
//      relative threshold;
//   3. two thresholds: `warn` (reported) and `fail` (exit code), so a 40 %
//      wobble is visible without turning a slow runner into a red X, while a 2x
//      slowdown still stops the build.

/** Repeats a real measurement needs before it is comparable at all. */
const MIN_SAMPLES = 5;

function sortedNums(xs) {
  return xs.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
}

function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function round(x) { return Math.round(x * 100) / 100; }

/** median / p95 / min / max / MAD of a list of samples. */
function summarize(samples) {
  const s = sortedNums(samples);
  if (!s.length) return { n: 0, median: 0, p95: 0, min: 0, max: 0, mad: 0, samples: [] };
  const median = quantile(s, 0.5);
  const dev = sortedNums(s.map((x) => Math.abs(x - median)));
  return {
    n: s.length,
    median: round(median),
    p95: round(quantile(s, 0.95)),
    min: s[0],
    max: s[s.length - 1],
    mad: round(quantile(dev, 0.5)),
    samples: samples.slice()
  };
}

/**
 * Compare a current summary with a previous one.
 *   opts.better    'lower' (times, bytes) or 'higher' (throughput)
 *   opts.absFloor  smallest change, in the metric's own unit, worth reporting
 *   opts.warn      relative change reported as a regression (default 0.35)
 *   opts.fail      relative change that fails (default 1.0, i.e. 2x)
 *   opts.minSamples  default MIN_SAMPLES
 * Returns { status, worseBy, rel, band, note }.
 * status: ok | improved | regression | fail | insufficient
 */
function compareMetric(prev, cur, opts) {
  const o = Object.assign({ better: 'lower', absFloor: 0, warn: 0.35, fail: 1.0, minSamples: MIN_SAMPLES }, opts || {});
  if (!prev || !cur) return { status: 'insufficient', worseBy: 0, rel: 0, band: 0, note: 'missing on one side' };
  if (prev.n < o.minSamples || cur.n < o.minSamples) {
    return { status: 'insufficient', worseBy: 0, rel: 0, band: 0, note: `needs ${o.minSamples} samples per side (have ${prev.n} / ${cur.n})` };
  }
  const worseBy = o.better === 'lower' ? cur.median - prev.median : prev.median - cur.median;
  const base = Math.max(Math.abs(prev.median), 1e-9);
  const rel = worseBy / base;
  const band = Math.max(3 * prev.mad, 3 * cur.mad, o.absFloor);
  const r = (status, note) => ({ status, worseBy: round(worseBy), rel: round(rel), band: round(band), note });
  if (Math.abs(worseBy) <= band) return r('ok', 'within noise');
  if (worseBy > 0) {
    if (rel > o.fail) return r('fail', '');
    if (rel > o.warn) return r('regression', '');
    return r('ok', 'below threshold');
  }
  if (-rel > o.warn) return r('improved', '');
  return r('ok', 'below threshold');
}

/**
 * Which way is better, and how small a change is noise, per metric name.
 * deterministic: true = does not depend on how loaded the machine is (bytes on the wire),
 * so a regression there is a code change. Every other metric is TIMING: on a shared
 * 2-vCPU runner it moves by 2-8x between two runs of the SAME commit (measured: applyP50
 * 6 -> 51 ms, load/16c -55 % on a commit whose server code was identical), so compare.mjs
 * only warns on it unless --strict-timing.
 */
const METRICS = {
  convergeMs: { better: 'lower', absFloor: 50 },
  recoveryMs: { better: 'lower', absFloor: 75 },
  applyP50Ms: { better: 'lower', absFloor: 25 },
  applyP95Ms: { better: 'lower', absFloor: 50 },
  applyP99Ms: { better: 'lower', absFloor: 60 },
  commitP95Ms: { better: 'lower', absFloor: 50 },
  opsPerSec: { better: 'higher', absFloor: 25 },
  bytesIn: { better: 'lower', absFloor: 4096, deterministic: true },
  bytesOut: { better: 'lower', absFloor: 2048, deterministic: true }
};

module.exports = { MIN_SAMPLES, METRICS, summarize, compareMetric, quantile };
