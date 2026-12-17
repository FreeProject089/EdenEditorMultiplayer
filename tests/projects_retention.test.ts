'use strict';
// docs/PROJECTS.md section 5: checkpoints are server-made (every N ops, with a gap), deduplicated, kept
// in a ring of 20 per branch; clients cannot fill the ring (legacy "auto-save" labels become commits);
// a restore is a new commit with the old tree, takes a pre-restore checkpoint and never moves a ref back.
// SKIP until features["projects"].
const assert = require('assert');
import type { WsMessage } from './lib/types.ts';
const K: any = require('./projects_kit.ts');

async function checkpoints(m: any): Promise<Record<string, any>[]> {
  const st = await m.ask('checkpoint.list', { branch: 'main' }, 'checkpoint.list.state');
  return (st.checkpoints as Record<string, any>[]) || [];
}

async function test(port: number): Promise<string> {
  const skip = await K.skipReason(port, 'projects_retention'); if (skip) return skip;
  const servers: any[] = [];
  const SID = K.uniq('sess_pt');
  const A = new K.Member('ptA', 'Alice');
  try {
    const S = await K.ownServer('retention', { checkpointEveryOps: 5, checkpointGapMs: 0, commitMinGapMs: 0 });
    servers.push(S);
    await A.create(S.port, SID);
    await A.add('pt_u', 0);
    for (let i = 1; i <= 4; i++) await A.move('pt_u', i);
    let cps = await checkpoints(A);
    assert.strictEqual(cps.length, 1, 'one automatic checkpoint after 5 ops');
    assert.strictEqual(cps[0].label, 'auto');
    assert.strictEqual(cps[0].revision, 5);
    const first = cps[0].id;

    // Ring of 20.
    for (let b = 0; b < 21; b++) for (let i = 0; i < 5; i++) await A.move('pt_u', 100 + b * 5 + i);
    cps = await checkpoints(A);
    assert.strictEqual(cps.length, 20, 'at most 20 per branch');
    assert.ok(!cps.some((c) => c.id === first), 'the oldest is dropped');
    assert.ok(cps.every((c) => c.label === 'auto'));

    // A client cannot fill the ring.
    for (const label of ['auto', 'auto-save', '']) {
      await A.move('pt_u', 900 + label.length);
      A.send('snapshot.create', { label });
      const n = await A.c.nextKind('commit.new', 5000);
      assert.strictEqual((n.commit as Record<string, unknown>).message, 'Version');
    }
    const after = await checkpoints(A);
    assert.ok(!after.some((c) => c.label !== 'auto'), 'no client-labelled checkpoint');

    // Restore: new commit with the old tree, pre-restore checkpoint, no ref moves back. Revisions: the
    // move to 1000 is 115 (an auto checkpoint of c1's tree), the move to 2000 is 116 (none).
    await A.move('pt_u', 999);
    await A.move('pt_u', 1000);
    const c1 = await A.commit('one');
    await A.move('pt_u', 2000);
    const c2 = await A.commit('two');
    const before = await A.commits('main');
    A.send('snapshot.restore', { id: c1.id });
    const rn = await A.waitFor('commit.new', (m: WsMessage) => (m.commit as Record<string, unknown>).kind === 'restore', 8000);
    const rc = rn.commit as Record<string, any>;
    assert.strictEqual(rc.tree, c1.tree, 'the restore commit carries the old tree');
    assert.deepStrictEqual(rc.parents, [c2.id], 'its parent is the head');
    const list = await A.commits('main');
    assert.strictEqual(list.length, before.length + 1, 'history only grows');
    assert.strictEqual(list[0].id, rc.id);
    const pre = (await checkpoints(A)).filter((c) => c.label === 'pre-restore');
    assert.strictEqual(pre.length, 1, 'a pre-restore checkpoint');
    assert.strictEqual(pre[0].tree, c2.tree);

    // Two more restores of c1: the first checkpoints tree c1 (pre-restore), the second finds that tree
    // as the newest checkpoint and reuses it. A restore commit's tree is the head's, so no auto follows.
    for (let i = 0; i < 2; i++) {
      A.send('snapshot.restore', { id: c1.id });
      await K.sleep(800);
    }
    const pre2 = (await checkpoints(A)).filter((c) => c.label === 'pre-restore');
    assert.deepStrictEqual(pre2.map((c) => c.tree).sort(), [c2.tree, c1.tree].sort(), 'deduplicated against the newest checkpoint');
    assert.strictEqual((await checkpoints(A)).filter((c) => c.tree === c1.tree).length, 2, 'the auto of revision 115 and one pre-restore');
    return 'auto every 5 ops (knob), ring of 20 drops the oldest, client "auto"/"auto-save"/"" labels are commits named Version, restore commit with old tree and head parent, pre-restore checkpoint, history only grows';
  } finally {
    A.close();
    for (const s of servers) await s.close();
  }
}

module.exports = { test };
