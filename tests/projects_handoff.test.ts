'use strict';
// docs/PROJECTS.md section 10: the roster, a planned handoff (refusals, a move that times out and resumes
// writes, a move that lands: frozen old server, stale-epoch with the new address, rotated token, same
// history on the new server), and an unplanned one with two claimants: the worse claim is superseded and
// frozen, and the work written on it comes back as a `recovered-<claimant>-<branch>` push.
// SKIP until features["projects"].
const assert = require('assert');
import type { WsMessage } from './lib/types.ts';
const K: any = require('./projects_kit.ts');

const LAN = ['192.168.77.2'];

function adoptEnv(pid: string, epoch: number, claimant: string, rank: number, at: { revision: number; chain: string }): Record<string, string> {
  return { EEM_PROJECT_ID: pid, EEM_ADOPT_EPOCH: String(epoch), EEM_ADOPT_CLAIMANT: claimant, EEM_ADOPT_RANK: String(rank), EEM_ADOPT_AGREED: at.revision + ':' + at.chain };
}

async function planned(): Promise<string> {
  const servers: any[] = [];
  const SID = K.uniq('sess_ph');
  const A = new K.Member('phA', 'Alice'), B = new K.Member('phB', 'Bob');
  try {
    const S1 = await K.ownServer('handoff-s1', { moveDeadlineMs: 1500, commitMinGapMs: 0 });
    servers.push(S1);
    await A.create(S1.port, SID);
    const pid = ((A.state as WsMessage).project as Record<string, string>).id;
    await B.join(S1.port, SID);
    for (let i = 0; i < 5; i++) await A.add('ph_u' + i, i);
    await A.commit('before handoff');

    await B.refused('project.ready', { canHost: true, addrs: ['not-an-address'], port: 47100 }, 'project-bad-addr');
    B.send('project.ready', { canHost: true, addrs: LAN, port: 47100 });
    const roster = await A.waitFor('project.roster', (m: WsMessage) => Array.isArray(m.successors) && (m.successors as any[]).some((s) => s.clientId === 'phB'), 5000);
    const sB = (roster.successors as any[]).find((s) => s.clientId === 'phB');
    assert.strictEqual(sB.rank, 0, 'the only eligible member is rank 0');
    assert.strictEqual(roster.epoch, 1);
    await B.refused('project.handoff', {}, 'role-denied');
    await A.refused('project.handoff', { to: 'nobody' }, 'project-not-eligible');

    // A move that never lands: writes frozen, then resumed.
    A.send('project.handoff', { to: 'phB' });
    const mv1 = await B.c.nextKind('project.moving', 5000);
    assert.deepStrictEqual([mv1.epoch, mv1.claimant], [2, 'phB']);
    await A.refused('commit.create', { message: 'during move' }, 'moving');
    const failed = await A.c.nextKind('project.moveFailed', 6000);
    assert.strictEqual(failed.epoch, 2);
    await A.add('ph_after_fail', 9);

    // A move that lands.
    A.send('project.handoff', { to: 'phB' });
    const mv = await B.c.nextKind('project.moving', 5000);
    const base = mv.base as Record<string, any>;
    const root = K.tmpDir('handoff-copy');
    const rep = await K.writeReplica(B, root, pid, base.revision);
    assert.deepStrictEqual([rep.revision, rep.chain, rep.commits, rep.cchain], [base.revision, base.chain, base.commits, base.cchain], 'the copy stops exactly at the base');
    const S2 = await K.ownServer('handoff-s2', { dataDir: root, env: Object.assign({ EEM_EMBEDDED: '1' }, adoptEnv(pid, 2, 'phB', 0, rep)) });
    servers.push(S2);
    B.send('project.took', { epoch: 2, port: S2.port, addrs: ['127.0.0.1'] });
    const moved = await A.c.nextKind('project.moved', 5000);
    assert.deepStrictEqual([moved.epoch, moved.claimant, moved.port], [2, 'phB', S2.port]);
    const oldToken = A.token;
    await A.refused('commit.create', { message: 'after move' }, 'moved');
    const A2 = new K.Member('phA', 'Alice');
    await A2.connect(S1.port);
    A2.sid = SID;
    A2.c.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'phA', name: 'Alice', world: 'Altis', caps: K.CAPS, resumeToken: oldToken });
    const stale = await A2.c.nextKind('error', 5000);
    assert.strictEqual(stale.code, 'stale-epoch');
    assert.strictEqual((stale.moved as Record<string, unknown>).port, S2.port, 'stale-epoch names where the project went');
    A2.close();

    const A3 = new K.Member('phA', 'Alice');
    A3.token = oldToken;
    const st = await A3.join(S2.port, SID, { projectId: pid, epoch: 1, claimant: 'phA', claimRank: 0 });
    const pj = st.project as Record<string, any>;
    assert.deepStrictEqual([pj.epoch, pj.claimant, pj.head.revision, pj.head.chain], [2, 'phB', base.revision, base.chain], 'same history on the new server');
    assert.ok(A3.token && A3.token !== oldToken, 'the first join of a new epoch rotates the token');
    assert.strictEqual((st.you as Record<string, unknown>).role, 'admin', 'roles survive the move');
    await A3.add('ph_on_s2', 11);
    A3.close();
    return 'roster rank, bad-addr, role-denied, not-eligible, moveFailed resumes writes, moving/moved freeze, stale-epoch with address, same chain on epoch 2, token rotated';
  } finally {
    A.close(); B.close();
    for (const s of servers) await s.close();
  }
}

async function unplanned(): Promise<string> {
  const servers: any[] = [];
  const SID = K.uniq('sess_pu');
  const A = new K.Member('puA', 'Alice'), B = new K.Member('puB', 'Bob'), C = new K.Member('puC', 'Cleo');
  try {
    const S1 = await K.ownServer('handoff-u1');
    await A.create(S1.port, SID);
    const pid = ((A.state as WsMessage).project as Record<string, string>).id;
    await B.join(S1.port, SID);
    await C.join(S1.port, SID);
    for (let i = 0; i < 4; i++) await A.add('pu_u' + i, i);
    const c1 = await A.commit('shared');
    B.send('project.ready', { canHost: true, addrs: LAN, port: 47101 });
    C.send('project.ready', { canHost: true, addrs: ['192.168.77.3'], port: 47102 });
    const roster = await C.waitFor('project.roster', (m: WsMessage) => (m.successors as any[] || []).length === 2, 5000);
    const rank = (id: string): number => (roster.successors as any[]).find((s) => s.clientId === id).rank;
    assert.deepStrictEqual([rank('puB'), rank('puC')], [0, 1], 'first-join order');
    const rootB = K.tmpDir('pu-b'), rootC = K.tmpDir('pu-c');
    const repB = await K.writeReplica(B, rootB, pid);
    const repC = await K.writeReplica(C, rootC, pid);
    assert.strictEqual(repB.chain, repC.chain);
    await S1.close();

    // Both claim epoch 2 (C did not see B in time).
    const SB = await K.ownServer('handoff-ub', { dataDir: rootB, env: Object.assign({ EEM_EMBEDDED: '1' }, adoptEnv(pid, 2, 'puB', 0, repB)) });
    servers.push(SB);
    const SC = await K.ownServer('handoff-uc', { dataDir: rootC, commitMinGapMs: 0, env: Object.assign({ EEM_EMBEDDED: '1' }, adoptEnv(pid, 2, 'puC', 1, repC)) });
    servers.push(SC);
    const C2 = new K.Member('puC', 'Cleo');
    C2.token = C.token;
    await C2.join(SC.port, SID, { projectId: pid, epoch: 2, claimant: 'puC', claimRank: 1 });
    await C2.add('pu_lost', 50);
    const cLost = await C2.commit('written on the losing server');
    const tree = await K.getObject(C2, cLost.tree);
    const files = await K.getObject(C2, cLost.files);
    const lostHead = ((await C2.join(SC.port, SID, { projectId: pid, epoch: 2, claimant: 'puC', claimRank: 1 })).project as Record<string, any>).head;

    // B arrives with the better claim: SC is superseded and freezes.
    const B2 = new K.Member('puB', 'Bob');
    await B2.connect(SC.port);
    B2.sid = SID;
    B2.c.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'puB', name: 'Bob', world: 'Altis', caps: K.CAPS, resumeToken: B.token, projectId: pid, epoch: 2, claimant: 'puB', claimRank: 0 });
    const sup = await B2.c.nextKind('error', 5000);
    assert.deepStrictEqual([sup.code, sup.epoch, sup.claimant, sup.claimRank], ['project-superseded', 2, 'puB', 0]);
    B2.close();
    const rej = await C2.op('entity.transform', 'pu_lost', { position: [51, 10, 0] }).then(() => 'accepted', (e: Error) => e.message);
    assert.notStrictEqual(rej, 'accepted', 'a superseded server takes no write');
    C2.close();
    const C3 = new K.Member('puC', 'Cleo');
    await C3.connect(SC.port);
    C3.c.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'puC', name: 'Cleo', world: 'Altis', caps: K.CAPS, resumeToken: C2.token });
    assert.strictEqual((await C3.c.nextKind('error', 5000)).code, 'stale-epoch');
    C3.close();

    // C goes to the winner, equal epoch and worse rank: accepted; its work comes back as recovered.
    // SB was adopted from a copy taken before SC rotated C's token: C rejoins with the epoch-1 token.
    const C4 = new K.Member('puC', 'Cleo');
    C4.token = C.token;
    const st = await C4.join(SB.port, SID, { projectId: pid, epoch: 2, claimant: 'puC', claimRank: 1 });
    assert.strictEqual((st.project as Record<string, unknown>).claimant, 'puB');
    const welcome = await C4.ask('project.hello', { projectId: pid, epoch: 2, claimant: 'puC', claimRank: 1, points: [lostHead, { revision: repC.revision, chain: repC.chain }], heads: { main: cLost.id }, have: [c1.id, cLost.id] }, 'project.welcome');
    assert.deepStrictEqual(welcome.agreed, { revision: repC.revision, chain: repC.chain });
    assert.deepStrictEqual(welcome.missing, [cLost.id]);
    await K.putObject(C4, tree);
    await K.putObject(C4, files);
    const pushed = await C4.ask('project.push', { branch: 'main', commits: [cLost] }, 'project.pushed');
    assert.strictEqual(pushed.branch, 'recovered-puC-main', 'work from the losing server never lands on main');
    const got = await C4.commits('recovered-puC-main');
    assert.strictEqual(got[0].kind, 'recovered');
    assert.deepStrictEqual(got[0].parents, [c1.id]);
    C4.close();
    return 'two claimants: rank 1 superseded by rank 0 and frozen, stale-epoch after, equal-epoch worse claim accepted, recovered-puC-main push of kind recovered';
  } finally {
    A.close(); B.close(); C.close();
    for (const s of servers) await s.close();
  }
}

async function test(port: number): Promise<string> {
  const skip = await K.skipReason(port, 'projects_handoff'); if (skip) return skip;
  return 'planned: ' + await planned() + '; unplanned: ' + await unplanned();
}

module.exports = { test };
