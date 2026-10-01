'use strict';
// @tier slow
// Stress: room size, contention, and the four connection-quality scenarios at
// FULL size. Slow tier: `node tests/run.ts --slow` (or --all).
//
// The question these answer is the one that decides whether EEM is usable at
// all: at what room size does the server stop converging, and how does that move
// when the people in the room are editing the SAME object, or the network is
// bad, or there are a lot of them.
//
// The budgets below are MEASURED on a development machine, not designed. They
// are deliberately loose - a budget that is tight enough to catch a regression
// is also tight enough to fail on a slow CI box. What they are for is noticing a
// change of order of magnitude, not a 5% difference; for that there is
// bench/scenarios.mjs, which compares against the PREVIOUS run (median of
// several samples, noise-aware).
//
// Every scenario asserts convergence, and the bad-link case is no exception:
// it used to run 20 s, report converge=false and PASS. It now asserts that the
// room converges once the link recovers, within a bound.
const assert = require('assert');
import type { LoadResult } from './load.ts';
import type { ScenarioResult } from './scenarios.ts';

const { WsRelay, resetStats }: {
  WsRelay: new (up: { delayMs?: number; jitterMs?: number }, down: { delayMs?: number; jitterMs?: number }) => { listen(targetPort: number): Promise<number>; stop(): Promise<void> };
  resetStats(): void;
} = require('./relay.ts');
const {
  runLoad, scaleWorkloads, contentionWorkloads, networkWorkload, CONTENTIONS
}: {
  runLoad: (port: number, w: { clients: number; opsPerClient: number; contention: 0 | 1 | 2 | 3; thinkMs?: number; convergeTimeoutMs?: number }) => Promise<LoadResult>;
  scaleWorkloads: () => { clients: number; opsPerClient: number; contention: 0 | 1 | 2 | 3 }[];
  contentionWorkloads: () => { clients: number; opsPerClient: number; contention: 0 | 1 | 2 | 3 }[];
  networkWorkload: (p: 'good' | 'bad') => { clients: number; opsPerClient: number; contention: 2; thinkMs: number };
  CONTENTIONS: { label: string; value: 0 | 1 | 2 | 3 }[];
} = require('./load.ts');
const { runScenario, buildScenarios, startEnv }: {
  runScenario(env: unknown, spec: unknown): Promise<ScenarioResult>;
  buildScenarios(size: 'quick' | 'full'): { name: string }[];
  startEnv(): Promise<{ port: number; close(): Promise<void> }>;
} = require('./scenarios.ts');

/**
 * Convergence budget per room size, in milliseconds, at contention 0.
 * Roughly ten times the cost measured when this was written (56 clients
 * converged in ~250-475 ms). Keyed off the SAME list the scenarios come from, so
 * adding a room size without a budget is a failure with a clear message.
 */
const CONVERGE_BUDGET_MS: Record<number, number> = { 4: 2000, 16: 4000, 32: 6000, 56: 10000 };

/** A committed op should cost well under a frame budget per client. */
const THROUGHPUT_FLOOR_OPS_SEC = 200;

function check(r: LoadResult, budgetMs: number, label: string): void {
  assert.ok(!r.sessionError, `${label}: ${r.sessionError}`);
  assert.deepStrictEqual(r.serverErrors, {}, `${label}: the server refused ops: ${JSON.stringify(r.serverErrors)}`);
  assert.ok(
    r.converged,
    `${label}: la session n'a pas convergé en ${r.convergeMs}ms (${r.stragglers} client(s) en attente, ${r.distinctStates} états distincts)`
  );
  assert.strictEqual(r.distinctStates, 1, `${label}: les clients ne voient pas le même état (${r.distinctStates} variantes)`);
  assert.strictEqual(r.stragglers, 0, `${label}: ${r.stragglers} client(s) ont encore des opérations en attente`);
  assert.ok(
    r.convergeMs <= budgetMs,
    `${label}: convergence en ${r.convergeMs}ms, budget ${budgetMs}ms (${r.clients} clients, fanout ${r.fanout})`
  );
  assert.ok(
    r.throughputOpsPerSec >= THROUGHPUT_FLOOR_OPS_SEC,
    `${label}: ${r.throughputOpsPerSec} ops/s, plancher ${THROUGHPUT_FLOOR_OPS_SEC}`
  );
}

async function test(port: number): Promise<string> {
  const lines: string[] = [];

  // ---- 1. Scale: does the room grow? --------------------------------------
  // Direct connections, deliberately: a relay in front of 56 clients measures
  // the relay's single-threaded event loop, not the server.
  for (const w of scaleWorkloads()) {
    const budget = CONVERGE_BUDGET_MS[w.clients];
    assert.ok(budget, `aucun budget de convergence pour ${w.clients} clients : ajoute-le a CONVERGE_BUDGET_MS`);
    const r = await runLoad(port, w);
    check(r, budget as number, `scale ${w.clients} clients`);
    lines.push(`${w.clients}c/${r.opsSent}ops ${r.convergeMs}ms fanout=${r.fanout} ${r.throughputOpsPerSec}/s`);
  }

  // ---- 2. Contention: what happens when they edit the same thing ----------
  for (const w of contentionWorkloads()) {
    const label = CONTENTIONS.find((c) => c.value === w.contention)!.label;
    const r = await runLoad(port, w);
    check(r, 8000, `contention ${label}`);
    lines.push(`${label} ${r.convergeMs}ms fanout=${r.fanout}`);
  }

  // ---- 3. Good link, control ----------------------------------------------
  const good = new WsRelay({ delayMs: 2, jitterMs: 1 }, { delayMs: 2, jitterMs: 1 });
  const gp = await good.listen(port);
  try {
    resetStats();
    const r = await runLoad(gp, networkWorkload('good'));
    check(r, 8000, 'network good (2ms)');
    lines.push(`good-link ${r.convergeMs}ms rtt≈${r.sampleRttMs}ms`);
  } finally {
    await good.stop();
  }

  // ---- 4. The four room shapes at full size --------------------------------
  // many-users-good (50 on a LAN), bad-link (300 ms + jitter + 5 % loss),
  // mixed (good/avg/bad/awful tiers side by side) and flappy (reconnect
  // storms). Each has its own verdict: convergence with the SERVER digest, no
  // lost op, no duplicate op, bounded time. The bad-link and flappy ones need
  // the recovery phase - and they FAIL if the room does not converge after it.
  const env = await startEnv();
  try {
    for (const spec of buildScenarios('full')) {
      const r = await runScenario(env, spec);
      assert.ok(r.ok, `${r.name}: ${r.failures.join(' | ')}`);
      lines.push(`${r.name} ${r.clients}c ${r.convergeMs}ms apply p95=${r.applyP95Ms}ms p99=${r.applyP99Ms}ms ${r.opsPerSec}/s` +
        (r.relayDropped ? ` dropped=${r.relayDropped}` : '') + (r.reconnects ? ` reconnects=${r.reconnects}` : '') +
        (r.recoveryMs ? ` recovery=${r.recoveryMs}ms` : ''));
    }
  } finally {
    await env.close();
  }

  return `scale + contention + scenarios | ${lines.join(' | ')}`;
}

module.exports = { test, slow: true };
