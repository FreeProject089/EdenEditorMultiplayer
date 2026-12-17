'use strict';
// docs/PROJECTS.md sections 8, 13: B copies the project, works offline on its own loopback server
// (the replica folder opened as a data root), comes back: project.hello finds the agreed point and the
// commits the server lacks, B uploads the objects and pushes. The push lands on B's branch (kind
// offline, author forced), never on main; forged and foreign pushes are refused; the merge is ordinary.
// SKIP until features["projects"].
const assert = require('assert');
import type { WsMessage } from './lib/types.ts';
const K: any = require('./projects_kit.ts');

async function test(port: number): Promise<string> {
  const skip = await K.skipReason(port, 'projects_offline'); if (skip) return skip;
  const SID = K.uniq('sess_po');
  const A = new K.Member('poA', 'Alice'), B = new K.Member('poB', 'Bob'), V = new K.Member('poV', 'Vic');
  let L: any = null;
  try {
    await A.create(port, SID);
    const pid = ((A.state as WsMessage).project as Record<string, string>).id;
    await B.join(port, SID);
    await V.join(port, SID, { role: 'viewer' });
    for (let i = 0; i < 4; i++) await A.add('po_a' + i, i);
    const c0 = await A.commit('base');

    // B copies the project and opens it alone on loopback.
    const root = K.tmpDir('offline-root');
    const rep = await K.writeReplica(B, root, pid);
    assert.strictEqual(rep.commits, 1, 'one commit copied');
    B.close();
    L = await K.ownServer('offline-loop', { dataDir: root, env: { EEM_LOOPBACK: '1', EEM_EMBEDDED: '1', EEM_PROJECT_ID: pid } });
    const Bl = new K.Member('poB', 'Bob');
    Bl.token = B.token;
    const stL = await Bl.join(L.port, SID);
    assert.strictEqual(((stL.project as Record<string, unknown>).head as Record<string, unknown>).chain, rep.chain, 'the loopback server opened the copy as it is');
    await Bl.branch('scouting', { personal: true });
    await Bl.switchTo('scouting');
    await Bl.add('po_b1', 50);
    await Bl.move('po_a0', 60);
    const b1 = await Bl.commit('scouted north');
    await K.sleep(2100);
    await Bl.add('po_b2', 51);
    const b2 = await Bl.commit('scouted east');
    assert.deepStrictEqual(b1.parents, [c0.id], 'offline work starts from the shared commit');
    const objs: Record<string, Buffer> = {};
    for (const c of [b1, b2]) for (const h of [c.tree, c.files]) objs[h] = await K.getObject(Bl, h);
    Bl.close();

    // Meanwhile on the server.
    await A.add('po_a9', 90);
    await K.sleep(2100);
    const a1 = await A.commit('main moved on');

    // B comes back.
    const back = new K.Member('poB', 'Bob');
    back.token = B.token;
    await back.join(port, SID);
    const wel = await back.ask('project.hello', {
      projectId: pid, epoch: 1,
      points: [{ revision: rep.revision + 3, chain: 'b'.repeat(64) }, { revision: rep.revision + 2, chain: 'd'.repeat(64) }, { revision: rep.revision, chain: rep.chain }, { revision: 0, chain: K.genesis(pid) }],
      heads: { main: c0.id, scouting: b2.id }, have: [b2.id, b1.id, c0.id]
    }, 'project.welcome');
    assert.deepStrictEqual(wel.agreed, { revision: rep.revision, chain: rep.chain }, 'agreed point = what both logs share');
    assert.deepStrictEqual((wel.missing as string[]).slice().sort(), [b1.id, b2.id].sort(), 'the server lacks B\'s two commits');
    assert.ok(Number(wel.behind) >= 1, 'B is behind on the log');
    assert.strictEqual(wel.ahead, 3, 'B holds 3 revisions the server never saw');
    await back.refused('project.hello', { projectId: pid, epoch: 1, points: [{ revision: 1, chain: 'f'.repeat(64) }], heads: {}, have: [] }, 'project-forked');

    for (const h of Object.keys(objs)) assert.strictEqual(await K.putObject(back, objs[h]), h, 'object uploaded');
    // Forged pushes first: nothing is stored.
    const forged = Object.assign({}, b1, { message: 'tampered' });
    await back.refused('project.push', { branch: 'scouting', commits: [forged] }, 'bad-commit');
    const orphan = Object.assign({}, b1, { parents: ['e'.repeat(64)] });
    orphan.id = K.commitId(orphan);
    await back.refused('project.push', { branch: 'scouting', commits: [orphan] }, 'unknown-commit');
    await V.refused('project.push', { branch: 'scouting', commits: [b1] }, 'push-denied');

    const pushed = await back.ask('project.push', { branch: 'scouting', commits: [b1, b2] }, 'project.pushed');
    assert.strictEqual(pushed.branch, 'scouting', 'a branch the server did not have is created with that name');
    assert.strictEqual(pushed.created, true);
    const map = pushed.ids as Record<string, string>;
    assert.ok(map[b1.id] && map[b2.id], 'every pushed id is mapped');
    assert.strictEqual(pushed.head, map[b2.id]);
    const list = await A.commits('scouting');
    const top = list[0] as Record<string, any>;
    assert.strictEqual(top.id, map[b2.id]);
    assert.strictEqual(top.kind, 'offline', 'kind forced to offline');
    assert.strictEqual(top.author, 'poB', 'author forced to the pusher');
    assert.deepStrictEqual(top.parents, [map[b1.id]], 'parents rewritten through the mapping');
    assert.strictEqual(K.commitId(top), top.id, 'stored commits hash');
    assert.strictEqual(top.tree, b2.tree, 'the tree travels unchanged');

    // The merge is an ordinary one.
    const mg = await A.merge('scouting', 'main');
    assert.strictEqual(mg.kind, 'branch.merged', 'offline work merges cleanly');
    assert.strictEqual((mg.base as Record<string, unknown>).commit, c0.id, 'base = the commit B started from');
    const t = await A.tree(mg.commit as string);
    for (const id of ['po_a1', 'po_a9', 'po_b1', 'po_b2']) assert.ok(t.entities[id], id + ' in the merge');
    assert.deepStrictEqual(t.entities.po_a0.position, [60, 10, 0], 'B\'s offline move kept');
    void a1;

    // A push to main never moves main.
    const mainHead = ((await A.commits('main'))[0] as Record<string, unknown>).id;
    const b3 = Object.assign({}, b2, { message: 'for main', parents: [b2.id] });
    b3.id = K.commitId(b3);
    const pm = await back.ask('project.push', { branch: 'main', commits: [b1, b2, b3] }, 'project.pushed');
    assert.strictEqual(pm.branch, 'offline-Bob-main', 'pushed to its own branch instead of main');
    assert.strictEqual(((await A.commits('main'))[0] as Record<string, unknown>).id, mainHead, 'main did not move');
    back.close();
    return 'replica opened on loopback, offline commits, hello (agreed point, missing), objects, forged pushes refused, push to own branch (offline, author forced, parents remapped), clean merge, main never moved by a push';
  } finally {
    A.close(); B.close(); V.close();
    if (L) await L.close();
  }
}

module.exports = { test };
