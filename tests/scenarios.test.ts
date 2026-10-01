'use strict';
// Fast multi-client scenarios: the four named room shapes at a size that runs in
// a few seconds. The same scenarios at full size are in stress.test.ts (slow) and
// bench/scenarios.mjs (measured, compared with the previous run).
//
// Each scenario has its own verdict (see tests/scenarios.ts): convergence with
// the SERVER digest, no lost op, no duplicate op, bounded time. This file also
// checks that the injected faults really happened, so a scenario cannot pass by
// silently degenerating into a clean-network run.
const assert = require('assert');
import type { ScenarioResult } from './scenarios.ts';
const { runScenario, buildScenarios, startEnv }: {
  runScenario(env: unknown, spec: unknown): Promise<ScenarioResult>;
  buildScenarios(size: 'quick' | 'full'): { name: string }[];
  startEnv(): Promise<{ port: number; close(): Promise<void> }>;
} = require('./scenarios.ts');

async function test(_port: number): Promise<string> {
  const env = await startEnv();
  const parts: string[] = [];
  try {
    for (const spec of buildScenarios('quick')) {
      const r = await runScenario(env, spec);
      assert.ok(r.ok, `${r.name}: ${r.failures.join(' | ')}`);
      assert.strictEqual(r.distinctStates, 1, `${r.name}: clients disagree`);
      assert.strictEqual(r.lostOps, 0);
      assert.strictEqual(r.duplicateOpsOnServer, 0);
      assert.strictEqual(r.duplicateApplies, 0);
      if (r.name === 'bad-link') assert.ok(r.relayDropped > 0, 'bad-link: the relay really dropped frames');
      if (r.name === 'mixed') assert.ok(r.relayDropped + r.relayOvertakes > 0, 'mixed: the bad tiers really misbehaved');
      if (r.name === 'flappy') assert.ok(r.relayCuts > 0 && r.reconnects > 0, 'flappy: links were really cut and re-established');
      parts.push(`${r.name} ${r.clients}c ${r.convergeMs}ms apply p95=${r.applyP95Ms}ms ${r.opsPerSec}/s` +
        (r.relayDropped ? ` dropped=${r.relayDropped}` : '') + (r.reconnects ? ` reconnects=${r.reconnects}` : ''));
    }
  } finally {
    await env.close();
  }
  // Caveat kept in the output: loss is synthetic (tests/relay.ts) and repair is a
  // stand-in for EEM_fnc_netPollTick, so this proves SERVER convergence only.
  return 'scenarios (quick, server-side convergence; not Eden client behaviour): ' + parts.join(' | ');
}

module.exports = { test };
