'use strict';
// LIVE two-way test, part A (SimEden -> real Eden).
// The real Eden client (autotest build) left EEM_lastApplied=4 (crafted AT6
// revisions), while the server "default" session head is 0. The first live
// ops (revs 1..4) are therefore correctly dropped as stale; rev 5+ applies.
// Run: node tests/live_a.js  (game must be in Eden, session "default")
import type { MakeOpOpts } from './helpers.ts';
import type { Op, SimEdenLike } from '../server/src/types.ts';
const { SimEden, makeOp }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  makeOp(opts: MakeOpOpts): Op;
} = require('./helpers.ts');
const { createServer }: {
  createServer(opts?: { port?: number; dataDir?: string; adminToken?: string }): { httpServer: import('http').Server };
} = require('../server/src/server.ts');

async function main() {
  // Use the LIVE server on 8090 (already running), not a test instance.
  const A = new SimEden('cli_NODE', 'default');
  await A.connect(8090);
  console.log(`[live-a] joined default at rev ${A.lastApplied}`);
  // Fresh UUIDs every run (reusing UUIDs across revisions duplicates entities —
  // UUIDs are single-use by design; see docs/SYNC.md).
  const stamp = Date.now().toString(36);
  const ids = [];
  for (let i = 0; i < 5; i++) {
    const ent = `ent_liveA_${stamp}_${i + 1}`;
    ids.push(ent);
    A.local(makeOp({
      sessionId: 'default', entityId: ent, type: 'entity.create',
      payload: { kind: 'Object', class: 'B_Soldier_F', position: [5000 + i * 10, 5000, 0], rotation: [0, 0, 0] }
    }));
    console.log(`[live-a] submitted ${ent}`);
  }
  await A.waitForRevision(5, 8000);
  console.log('[live-a] server head is now 5; rev-5 op must appear in Eden.');
  console.log('[live-a] holding connection 60s for screenshot/RPT check...');
  await new Promise((r) => setTimeout(r, 60000));
  A.close();
  console.log('[live-a] done. Expected in Eden: ONE soldier ~[5040,5000,0] (revs 1-4 stale-dropped by design).');
}
main().catch((e) => { console.error('[live-a] FAIL:', e.message); process.exit(1); });
