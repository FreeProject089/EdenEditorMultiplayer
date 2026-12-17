'use strict';
// docs/PROJECTS.md sections 2, 4, 5, 17: the project block, commits (ids, trees, parents, fan-out,
// unchanged, rate limit, rights), the op chain a commit carries, commit.list / get / diff / checkout,
// legacy snapshot.create mapped to commits. SKIP until the server advertises features["projects"].
const assert = require('assert');
import type { WsMessage } from './lib/types.ts';
const K: any = require('./projects_kit.ts');

async function test(port: number): Promise<string> {
  const skip = await K.skipReason(port, 'projects_commits'); if (skip) return skip;
  const SID = K.uniq('sess_pc');
  const A = new K.Member('pcA', 'Alice'), B = new K.Member('pcB', 'Bob'), V = new K.Member('pcV', 'Vic');
  try {
    const created: WsMessage = await A.create(port, SID);
    assert.ok(Array.isArray(created.features) && (created.features as string[]).includes('projects'), 'session.created lists the feature');
    const pj = (A.state as WsMessage).project as Record<string, any>;
    assert.ok(/^prj_[0-9a-f]{16}$/.test(pj.id), 'project id format: ' + pj.id);
    assert.strictEqual(pj.epoch, 1, 'epoch starts at 1');
    assert.deepStrictEqual(pj.head, { revision: 0, chain: K.genesis(pj.id) }, 'head of an empty log is the genesis');
    assert.strictEqual(pj.commits, 0, 'no commit yet');
    assert.strictEqual(pj.cchain, K.commitsGenesis(pj.id), 'commit chain genesis');
    assert.strictEqual(pj.branch, 'main');
    await B.join(port, SID);
    await V.join(port, SID, { role: 'viewer' });

    await A.add('pc_u1', 1, { name: 'u1' });
    await A.add('pc_u2', 2);
    await A.add('pc_u3', 3);
    await A.del('pc_u3');
    const r5 = await A.attr('pc_u1', 'description', 'lead');
    const c1 = await A.commit('first');
    assert.strictEqual(c1.id, K.commitId(c1), 'commit id = sha256(cjson(commit without id))');
    assert.deepStrictEqual(c1.parents, [], 'the first commit has no parent');
    assert.strictEqual(c1.kind, 'manual');
    assert.strictEqual(c1.author, 'pcA');
    assert.strictEqual(c1.authorName, 'Alice');
    assert.strictEqual(c1.branch, 'main');
    assert.strictEqual(c1.world, 'Altis');
    assert.strictEqual(c1.message, 'first');
    assert.strictEqual(c1.revision, r5, 'the tree is the state at the last op');
    const fanned = await B.waitFor('commit.new', (m: WsMessage) => (m.commit as Record<string, unknown>).id === c1.id);
    assert.ok(fanned, 'commit.new reaches the other members');

    // The tree: live entities only, hashes to commit.tree.
    const t1 = await A.tree(c1.id);
    assert.strictEqual(K.treeId(t1), c1.tree, 'tree id = sha256(cjson(tree))');
    assert.deepStrictEqual(Object.keys(t1.entities).sort(), ['pc_u1', 'pc_u2'], 'tombstones are not in a tree');
    assert.strictEqual((t1.entities.pc_u1.attrs as Record<string, unknown>).description, 'lead');
    assert.strictEqual(t1.world, 'Altis');
    assert.ok(!('rev' in t1.entities.pc_u1), 'no bookkeeping in a tree');

    // The commit's chain is the op log's chain at its revision (pulled from the replica stream).
    const ops = await K.pullStream(B, 'ops', K.genesis(pj.id));
    assert.strictEqual(ops.lines.length, r5, 'one line per op');
    assert.strictEqual(K.chainOver(K.genesis(pj.id), ops.lines), c1.chain, 'commit.chain = chain(revision)');

    // Unchanged: same tree, no op since: no new commit (from B, so the rate limit does not apply).
    const again = await B.ask('commit.create', { message: 'again' }, 'commit.created');
    assert.strictEqual(again.unchanged, true, 'nothing changed: unchanged');
    assert.strictEqual((again.commit as Record<string, unknown>).id, c1.id, 'unchanged answers the head');

    // Rate limit: a second commit.create from A within 2 s.
    await A.move('pc_u2', 20);
    await A.refused('commit.create', { message: 'too soon' }, 'rate-limited');
    await K.sleep(2100);
    const c2 = await A.commit('second');
    assert.deepStrictEqual(c2.parents, [c1.id], 'parent = previous head');
    await V.refused('commit.create', { message: 'viewer' }, 'op-denied');

    // Legacy snapshot.create: a commit; an "auto" label from a client is a commit too.
    await A.move('pc_u2', 21);
    await K.sleep(2100);
    A.send('snapshot.create', { label: 'legacy name' });
    const lg = await B.waitFor('commit.new', (m: WsMessage) => (m.commit as Record<string, unknown>).message === 'legacy name');
    assert.strictEqual((lg.commit as Record<string, unknown>).kind, 'manual');
    await A.move('pc_u2', 22);
    await K.sleep(2100);
    A.send('snapshot.create', { label: 'auto' });
    const la = await B.waitFor('commit.new', (m: WsMessage) => (m.commit as Record<string, unknown>).message === 'Version');
    assert.deepStrictEqual((la.commit as Record<string, any>).parents, [(lg.commit as Record<string, any>).id], 'a client "auto" is an ordinary commit on the line');
    const cps = await A.ask('checkpoint.list', { branch: 'main' }, 'checkpoint.list.state');
    assert.ok(!((cps.checkpoints as Record<string, unknown>[]) || []).some((x) => x.by === 'pcA' && x.label === 'auto'), 'a client never fills the checkpoint ring');

    // List: newest first, linked by parents.
    const list = await B.commits('main');
    assert.deepStrictEqual(list.map((c: Record<string, unknown>) => c.message), ['Version', 'legacy name', 'second', 'first']);
    for (let i = 0; i + 1 < list.length; i++) assert.deepStrictEqual(list[i].parents, [list[i + 1].id], 'linked line at ' + i);
    for (const c of list) assert.strictEqual(K.commitId(c), c.id, 'every listed commit hashes');

    // Diff between two commits, and a local checkout (requester only).
    const d = await A.ask('commit.diff', { from: c1.id, to: c2.id }, 'commit.diffState');
    assert.strictEqual((d.counts as Record<string, number>).modified, 1, 'one entity moved between first and second');
    const co = await A.waitForAsk('commit.checkout', { id: c1.id, mode: 'local' }, 'snapshot.state', (m: WsMessage) => m.restore === true);
    assert.strictEqual(co.mode, 'local', 'local checkout rebuilds the requester only');
    await A.refused('commit.get', { id: 'f'.repeat(64), part: 'tree' }, 'unknown-commit');

    // A branch is created at a commit and reports its head.
    const bs = await A.branch('from-first', { at: c1.id });
    assert.strictEqual(bs.head, c1.id, 'branch.create { at } starts at that commit');
    const st = await B.join(port, SID);
    const p2 = st.project as Record<string, any>;
    assert.strictEqual(p2.commits, 4, 'session.state counts the commits');
    assert.strictEqual(p2.branchHead, list[0].id, 'session.state names the head of the member\'s branch');
    return 'project block, 4 commits (ids, trees, parents, chain), unchanged, rate limit, rights, legacy labels, list, diff, checkout, branch at a commit';
  } finally {
    A.close(); B.close(); V.close();
  }
}

module.exports = { test };
