'use strict';
Object.defineProperty(exports, "__esModule", { value: true });
const { SimEden, makeOp } = require('./helpers.ts');
const { createServer } = require('../server/src/server.ts');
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
