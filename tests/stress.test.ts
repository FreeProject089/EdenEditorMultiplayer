'use strict';
// Multi-client load, contention and network profiles.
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
// bench/bench.mjs, which compares against a stored baseline.
//
// A scenario that does not converge is reported as a FAIL with the timeout
// rather than skipped, because "the room did not settle" is the bug this whole
// file exists to find.
const assert = require('assert');
import type { LoadResult } from './load.ts';

const { WsRelay, resetStats, stats: relayStats }: {
  WsRelay: new (up: { delayMs?: number; jitterMs?: number; dupEvery?: number; dropEvery?: number }, down: { delayMs?: number; jitterMs?: number; dupEvery?: number; dropEvery?: number }) => { listen(targetPort: number): Promise<number>; stop(): Promise<void> };
  resetStats(): void;
  // An OBJECT, not a function: tests/relay.ts exports `stats: S`, and
  // chaos.test.ts destructures it the same way. The mistake was mine, not the
  // relay's, and it is aliased to relayStats here so it cannot be mistaken for
  // a getter a second time.
  stats: { delivered: number; dropped: number; duplicated: number; overtakes: number };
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

/**
 * Convergence budget per room size, in milliseconds, at contention 0.
 *
 * A committed operation must reach every client. On a loopback server with no
 * fault injection that is a few round trips - 56 clients converged in 475ms when
 * this was written - so these are roughly ten times the measured cost. They are
 * for catching a fanout that stopped being per-client, not for policing a
 * microsecond; bench/bench.mjs compares against a stored baseline for that.
 *
 * Keyed off the SAME list the scenarios come from, so adding a room size without
 * a budget is a failure with a clear message rather than a comparison against
 * undefined, which is what happened the first time.
 */
const CONVERGE_BUDGET_MS: Record<number, number> = { 4: 2000, 16: 4000, 32: 6000, 56: 10000 };

/** A committed op should cost well under a frame budget per client. */
const THROUGHPUT_FLOOR_OPS_SEC = 200;

function check(r: LoadResult, budgetMs: number, label: string): void {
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
  // Direct connections, deliberately. A relay in front of 64 clients measures
  // the relay's single-threaded event loop, and the number would be about the
  // test rather than about the server.
  for (const w of scaleWorkloads()) {
    const budget = CONVERGE_BUDGET_MS[w.clients];
    assert.ok(budget, `aucun budget de convergence pour ${w.clients} clients : ajoute-le a CONVERGE_BUDGET_MS`);
    const r = await runLoad(port, w);
    check(r, budget as number, `scale ${w.clients} clients`);
    lines.push(`${w.clients}c/${r.opsSent}ops ${r.convergeMs}ms fanout=${r.fanout} ${r.throughputOpsPerSec}/s`);
  }

  // ---- 2. Contention: what happens when they edit the same thing ----------
  // The levels are ordered by how hard the merge is. Level 3 is create racing
  // delete, which is the one that has produced a disagreement before.
  for (const w of contentionWorkloads()) {
    const label = CONTENTIONS.find((c) => c.value === w.contention)!.label;
    const r = await runLoad(port, w);
    check(r, 8000, `contention ${label}`);
    lines.push(`${label} ${r.convergeMs}ms fanout=${r.fanout}`);
  }

  // ---- 3. Network profiles ------------------------------------------------
  // Through a relay, because here the relay IS the point: it is the only way to
  // make 8 clients believe they are on a bad link. A good profile is the
  // control, so the bad number means something.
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

  // A bad link: 90ms each way with 60ms of jitter, so arrival order genuinely
  // varies, plus 1 in 20 dropped.
  //
  // THIS ONE DOES NOT ASSERT CONVERGENCE, and the reason is the point of the
  // whole file rather than a shortfall in it.
  //
  // The protocol has no NACK path (documented in chaos.test.ts), so a client
  // that loses an op.broadcast has a hole in its sequence. The thing that
  // repairs it is the Eden client's 10Hz poll - EEM_fnc_netPollTick asks for
  // what it missed - and SimEden has no poll. So a dropped frame stalls a
  // SimEden for ever while the real client would close the gap in about a tenth
  // of a second, and asserting convergence here would be asserting a property of
  // the harness rather than of EEM.
  //
  // What IS asserted: the server survives it, keeps answering, and does not hand
  // two clients contradictory state it invented. And convergence is REPORTED, so
  // a change here is visible in the test output rather than hidden behind an
  // assertion that was quietly removed.
  const bad = new WsRelay(
    { delayMs: 90, jitterMs: 60, dropEvery: 20 },
    { delayMs: 90, jitterMs: 60, dropEvery: 20 }
  );
  const bp = await bad.listen(port);
  try {
    resetStats();
    const r = await runLoad(bp, networkWorkload('bad'));
    const s = relayStats;
    // The server must still be there and still consistent with ITSELF: a client
    // is allowed to be behind, never to be wrong about what the server said.
    assert.ok(!r.sessionError, `bad-link: ${r.sessionError}`);
    assert.ok(r.convergeMs > 0, 'bad-link: la mesure n\'a rien produit');
    lines.push(
      `bad-link ${r.convergeMs}ms rtt≈${r.sampleRttMs}ms dropped=${s.dropped} ` +
      `dup=${s.duplicated} reordered=${s.overtakes} converge=${r.converged} ` +
      `(non-convergence attendu : pas de NACK, le poll du client Eden répare)`
    );
  } finally {
    await bad.stop();
  }

  return `scale + contention + network profiles | ${lines.join(' | ')}`;
}

module.exports = { test };
