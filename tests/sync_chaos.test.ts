'use strict';
// Sync correctness under chaos: out-of-order delivery, duplicated frames and
// delete-vs-modify races, each run through per-client relays and judged against
// the SERVER's own state (not against "the clients agree with each other", which
// two equally wrong clients would satisfy).
//
// tests/chaos.test.ts proves single mechanisms with hand-built frames. This
// proves the mechanisms together, with concurrent writers, several seeds each:
// a race that loses once in twenty runs is still a race that loses.
//
// Faults are synthetic (TCP never reorders or duplicates); see tests/relay.ts and
// docs/TESTING.md for what each one is a stand-in for.
const assert = require('assert');
import type { ScenarioResult, ScenarioSpec } from './scenarios.ts';
const { runScenario, startEnv }: {
  runScenario(env: unknown, spec: ScenarioSpec): Promise<ScenarioResult>;
  startEnv(): Promise<{ port: number; close(): Promise<void> }>;
} = require('./scenarios.ts');

const REORDER = { delayMs: 20, jitterMs: 120, reorderPct: 30, reorderMs: 60 };
const DUP = { delayMs: 10, jitterMs: 20, dupPct: 40 };
const RACE = { delayMs: 15, jitterMs: 80 };

function spec(name: string, tier: object, workload: ScenarioSpec['workload'], clients: number, seed: number): ScenarioSpec {
  const t = { up: Object.assign({}, tier), down: Object.assign({}, tier) };
  return {
    name, tiers: Array.from({ length: clients }, () => t), opsPerClient: 8, thinkMs: 15,
    workload, seed, repair: true, timeoutMs: 15000, budgetMs: 20000
  };
}

async function test(_port: number): Promise<string> {
  const env = await startEnv();
  const out: string[] = [];
  try {
    // 1. Out of order: frames genuinely overtake each other, upstream and down.
    for (const seed of [1, 2, 3]) {
      const r = await runScenario(env, spec('reorder-storm', REORDER, 'shared', 3, seed));
      assert.ok(r.ok, `reorder seed ${seed}: ${r.failures.join(' | ')}`);
      assert.ok(r.relayOvertakes > 0, `reorder seed ${seed}: the relay really reordered frames`);
      if (seed === 1) out.push(`reorder overtakes=${r.relayOvertakes} ${r.convergeMs}ms`);
    }
    // 2. Duplicates: the same frame delivered twice, both directions. The server
    //    must log an operationId once and a client must apply it once.
    for (const seed of [4, 5]) {
      const r = await runScenario(env, spec('duplicate-flood', DUP, 'disjoint', 4, seed));
      assert.ok(r.ok, `dup seed ${seed}: ${r.failures.join(' | ')}`);
      assert.ok(r.relayDuplicated > 0, `dup seed ${seed}: the relay really duplicated frames`);
      assert.strictEqual(r.duplicateOpsOnServer, 0);
      assert.strictEqual(r.duplicateApplies, 0);
      if (seed === 4) out.push(`dup dupFrames=${r.relayDuplicated} ${r.convergeMs}ms`);
    }
    // 3. Delete vs modify: one client deletes an entity three others keep
    //    editing, with jitter deciding who reaches the server first.
    for (const seed of [6, 7, 8, 9]) {
      const r = await runScenario(env, spec('delete-vs-modify', RACE, 'delete-vs-modify', 4, seed));
      assert.ok(r.ok, `delete-vs-modify seed ${seed}: ${r.failures.join(' | ')}`);
      if (seed === 6) out.push(`delete-vs-modify ${r.convergeMs}ms`);
    }
    // 4. Create racing delete on the same entity id.
    for (const seed of [10, 11]) {
      const r = await runScenario(env, spec('create-delete', RACE, 'create-delete', 3, seed));
      assert.ok(r.ok, `create-delete seed ${seed}: ${r.failures.join(' | ')}`);
      if (seed === 10) out.push(`create-delete ${r.convergeMs}ms`);
    }
  } finally {
    await env.close();
  }
  return 'sync under chaos (server digest is the oracle): ' + out.join(' | ');
}

module.exports = { test };
