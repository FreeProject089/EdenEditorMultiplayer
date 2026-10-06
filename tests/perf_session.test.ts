'use strict';
// Protocol-level performance: a 300-entity session replayed through the real
// server must converge, with a deliberately loose floor (a budget tight enough
// to catch a 5 % regression would fail on a slow CI box; this only catches an
// order of magnitude). The 1000-entity run with real budgets is
// `node bench/bench.mjs session`.
const assert = require('assert');
import type { ReplayResultShape } from './perf_types.ts';
const { replaySession }: { replaySession(port: number, o: { entities: number; moves: number }): Promise<ReplayResultShape> } = require('./perf_replay.ts');

async function test(port: number): Promise<string> {
  const r = await replaySession(port, { entities: 300, moves: 300 });
  assert.ok(r.converged, `no convergence: peer applied ${r.peerApplied}/${r.opsTotal}`);
  assert.ok(r.opsPerSec > 30, `throughput collapsed: ${r.opsPerSec.toFixed(0)} ops/s`);
  assert.ok(r.latencyP95Ms < 5000, `p95 latency ${r.latencyP95Ms.toFixed(0)} ms`);
  return `perf: ${r.opsTotal} ops, ${r.opsPerSec.toFixed(0)} ops/s, p95 ${r.latencyP95Ms.toFixed(0)} ms`;
}

module.exports = { test };
