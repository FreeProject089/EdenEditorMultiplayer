'use strict';
// Members of ONE session working on DIFFERENT branches at the same time.
//
// Real server, real sockets. The rules under test (docs/BRANCHES.md, "Each member
// has their own branch"):
//   * every member has a current branch; an old client that never says anything
//     is on main;
//   * ops are applied to, and delivered to, members of the SAME branch only;
//   * presence still lists everyone, and says which branch each one is on;
//   * live drag ghosts (live.state) only travel between members of one branch;
//   * a lock held by a member of another branch neither warns nor blocks;
//   * a merge replays ops onto the TARGET branch and only its members receive them.
const assert = require('assert');
import type { MissionState, Op, SimEdenLike, WsMessage } from '../server/src/types.ts';
const { SimEden, makeOp, newEntId, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  makeOp(opts: { clientId?: string; sessionId?: string; entityId: string; type: string; payload?: unknown; baseRevision?: number }): Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');

async function waitBroadcast(cli: SimEdenLike, kind: string, pred?: (m: WsMessage) => boolean, ms?: number): Promise<WsMessage> {
  const deadline = Date.now() + (ms || 8000);
  for (;;) {
    for (let i = 0; i < cli.broadcasts.length; i++) {
      const m = cli.broadcasts[i];
      if (m.kind === kind && (!pred || pred(m))) return m;
    }
    if (Date.now() >= deadline) {
      throw new Error('timeout waiting for ' + kind + '; saw: ' + cli.broadcasts.map((b) => b.kind + (b.code ? '(' + b.code + ')' : '')).join(', '));
    }
    await sleep(40);
  }
}

/** Take a branch.state handover the way a real client does (whole folded state + seq watermark). */
function adopt(cli: SimEdenLike, frame: WsMessage & { state: MissionState; revision: number; seq?: number }): void {
  cli.state = JSON.parse(JSON.stringify(frame.state));
  cli.lastApplied = frame.revision;
  cli.lastSeq = typeof frame.seq === 'number' ? frame.seq : frame.revision;
  cli.pending.clear();
  cli.seen.clear();
}

async function switchTo(cli: SimEdenLike, sid: string, name: string): Promise<void> {
  const before = cli.broadcasts.length;
  cli.ws.send({ v: 1, kind: 'branch.switch', sessionId: sid, name });
  const deadline = Date.now() + 8000;
  for (;;) {
    for (let i = before; i < cli.broadcasts.length; i++) {
      const m = cli.broadcasts[i] as WsMessage & { state: MissionState; revision: number; seq?: number };
      if (m.kind === 'branch.state' && m.branch === name && m.switched === true) { adopt(cli, m); return; }
    }
    if (Date.now() > deadline) throw new Error(cli.clientId + ' never got branch.state for ' + name);
    await sleep(30);
  }
}

const hasOpFor = (cli: SimEdenLike, ent: string): boolean =>
  cli.broadcasts.concat([]).some((b) => b.kind === 'op.broadcast' && (b as WsMessage & { op: Op }).op.entityId === ent) || cli.allOps.some((o) => o.entityId === ent);

function drag(cli: SimEdenLike, sid: string, ent: string, x: number): void {
  cli.ws.send({ v: 1, kind: 'live.update', sessionId: sid, phase: 'drag', items: [{ entityId: ent, pos: [x, 0, 0], rot: [0, 0, 0] }] });
}

const liveFrom = (cli: SimEdenLike, from: string): WsMessage[] =>
  cli.broadcasts.filter((b) => b.kind === 'live.state' && b.clientId === from);

async function test(port: number): Promise<string> {
  const sid = 'sess_members_branches';
  const H = new SimEden('cli_mH', sid);   // host, stays on main
  await H.connect(port);
  const E = new SimEden('cli_mE', sid);   // goes to 'wip'
  await E.connect(port);
  const F = new SimEden('cli_mF', sid);   // stays on main (second main member)
  await F.connect(port);
  const G = new SimEden('cli_mG', sid);   // joins 'wip' next to E
  await G.connect(port);

  // ---- shared history, then the fork ------------------------------------------
  const shared = newEntId();
  H.local(makeOp({ sessionId: sid, entityId: shared, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [10, 10, 10] } }));
  await H.waitForRevision(H.lastApplied + 1, 8000);
  await E.waitForRevision(H.lastApplied, 8000);
  H.ws.send({ v: 1, kind: 'branch.create', sessionId: sid, name: 'wip' });
  await waitBroadcast(H, 'branch.state', (m) => m.branch === 'wip' && m.created === true);

  // Presence first, while everybody is still on main: every row says 'main'.
  for (const c of [H, E, F, G]) c.presence([shared], [[0, 0, 50], [0, 1, 0]]);
  const p0 = await waitBroadcast(F, 'presence.state', (m) => (m.clients as unknown[]).length >= 4) as WsMessage & { clients: { clientId: string; branch?: string }[] };
  assert.ok(p0.clients.every((c) => c.branch === 'main'), 'before any switch every member is on main in presence');

  // ---- E and G move to wip: presence names it, and still lists everybody ---------
  await switchTo(E, sid, 'wip');
  await switchTo(G, sid, 'wip');
  const p1 = await waitBroadcast(F, 'presence.state', (m) => (m.clients as { clientId: string; branch?: string }[]).some((c) => c.clientId === 'cli_mG' && c.branch === 'wip')) as WsMessage & { clients: { clientId: string; branch?: string }[] };
  const bOf = (id: string): string | undefined => (p1.clients.find((c) => c.clientId === id) || {}).branch;
  assert.strictEqual(p1.clients.length, 4, 'presence still lists all four members, whatever their branch');
  assert.strictEqual(bOf('cli_mH'), 'main'); assert.strictEqual(bOf('cli_mF'), 'main');
  assert.strictEqual(bOf('cli_mE'), 'wip'); assert.strictEqual(bOf('cli_mG'), 'wip');
  // The wip members see the main members too (presence is session-wide).
  const pE = await waitBroadcast(E, 'presence.state', (m) => (m.clients as { clientId: string; branch?: string }[]).length >= 4 && (m.clients as { clientId: string; branch?: string }[]).some((c) => c.clientId === 'cli_mE' && c.branch === 'wip')) as WsMessage & { clients: { clientId: string; branch?: string }[] };
  assert.strictEqual(pE.clients.length, 4, 'a member on wip still sees everyone');
  assert.strictEqual((pE.clients.find((c) => c.clientId === 'cli_mH') || {}).branch, 'main', 'and sees that the host is on main');

  // The admin/panel projection says the same thing, from the client records.
  const http = require('http');
  const git = await new Promise<{ byBranch: Record<string, string[]>; members: { clientId: string; branch: string }[] }>((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/admin/api/git?sessionId=' + sid, headers: { 'x-eem-admin': process.env.EEM_ADMIN_TOKEN || '' } }, (r: import('http').IncomingMessage) => {
      let d = ''; r.on('data', (c: Buffer) => { d += c; }); r.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
  if (git && git.byBranch) {
    assert.deepStrictEqual((git.byBranch.wip || []).slice().sort(), ['cli_mE', 'cli_mG'], 'admin git view: who is on wip');
    assert.strictEqual((git.members || []).filter((m) => m.branch === 'main').length, 2, 'admin git view: two members on main');
  }

  // ---- op isolation, both directions -----------------------------------------------
  const wipOnly = newEntId();
  const mainOnly = newEntId();
  const hBefore = H.lastApplied;
  E.local(makeOp({ sessionId: sid, entityId: wipOnly, type: 'entity.create', payload: { kind: 'Object', class: 'C_man_poli', position: [200, 0, 0] } }));
  await G.waitForRevision(hBefore + 1, 8000);   // G is on wip: it gets E's op
  assert.ok(G.state.entities[wipOnly], 'a member on the same branch receives the op');
  H.local(makeOp({ sessionId: sid, entityId: mainOnly, type: 'entity.create', payload: { kind: 'Object', class: 'B_Signed_M4', position: [300, 0, 0] } }));
  await H.waitForRevision(hBefore + 2, 8000);
  await F.waitForRevision(hBefore + 2, 8000);
  assert.ok(F.state.entities[mainOnly], 'the other main member receives the main op');
  await sleep(500);
  assert.ok(!hasOpFor(H, wipOnly) && !hasOpFor(F, wipOnly), 'main members never receive an op made on wip');
  assert.ok(!hasOpFor(E, mainOnly) && !hasOpFor(G, mainOnly), 'wip members never receive an op made on main');
  assert.strictEqual(H.state.entities[wipOnly], undefined, 'main state has no wip entity');
  assert.strictEqual(E.state.entities[mainOnly], undefined, 'wip state has no main entity');

  // ---- live ghosts only inside one branch --------------------------------------------
  drag(H, sid, shared, 11);
  await waitBroadcast(F, 'live.state', (m) => m.clientId === 'cli_mH');
  await sleep(300);
  assert.strictEqual(liveFrom(E, 'cli_mH').length + liveFrom(G, 'cli_mH').length, 0, 'a main drag draws no ghost on wip');
  const seenByF = liveFrom(F, 'cli_mH')[0] as WsMessage;
  assert.strictEqual(seenByF.branch, 'main', 'live.state names the branch it came from');
  drag(E, sid, shared, 12);
  await waitBroadcast(G, 'live.state', (m) => m.clientId === 'cli_mE');
  await sleep(300);
  assert.strictEqual(liveFrom(H, 'cli_mE').length + liveFrom(F, 'cli_mE').length, 0, 'a wip drag draws no ghost on main');
  // Leaving the branch closes the ghost for the people left behind.
  const gBefore = G.broadcasts.length;
  await switchTo(E, sid, 'main');
  const ended = await waitBroadcast(G, 'live.state', (m) => m.clientId === 'cli_mE' && m.phase === 'end');
  assert.ok(G.broadcasts.indexOf(ended) >= gBefore, 'switching away ends the ghost on the branch that is left');
  await switchTo(E, sid, 'wip');

  // ---- locks: a holder on another branch does not warn you ------------------------------
  F.ws.send({ v: 1, kind: 'lock.request', sessionId: sid, entityId: shared });
  await waitBroadcast(E, 'lock.state', (m) => (m.locks as { entityId: string }[]).some((l) => l.entityId === shared));
  E.local(makeOp({ sessionId: sid, entityId: shared, type: 'entity.transform', payload: { position: [20, 20, 20] } }));
  H.local(makeOp({ sessionId: sid, entityId: shared, type: 'entity.transform', payload: { position: [30, 30, 30] } }));
  await waitBroadcast(H, 'lock.warning', (m) => m.entityId === shared);   // same branch as the holder: warned
  await sleep(500);
  assert.ok(!E.broadcasts.some((b) => b.kind === 'lock.warning'), 'a lock held by a member of another branch gives no warning');

  // ---- merge: the TARGET branch's members get the ops, nobody else does -------------------
  const eRev = E.lastApplied;
  H.ws.send({ v: 1, kind: 'branch.merge', sessionId: sid, from: 'wip', into: 'main', strategy: 'ours' });
  const merged = await waitBroadcast(H, 'branch.merged', (m) => m.from === 'wip') as WsMessage & { applied: number; into: string };
  assert.strictEqual(merged.into, 'main');
  assert.ok(merged.applied > 0, 'the merge replayed ops onto main');
  const deadline = Date.now() + 8000;
  while (!(F.state.entities[wipOnly] && H.state.entities[wipOnly]) && Date.now() < deadline) await sleep(40);
  assert.ok(H.state.entities[wipOnly] && !H.state.entities[wipOnly].deleted, 'host (main) received the merged entity');
  assert.ok(F.state.entities[wipOnly] && !F.state.entities[wipOnly].deleted, 'the other main member received the merged entity live');
  // E is on wip, G is on wip: the merge replay is on main, so they do not receive it,
  // and their own branch's counter did not move.
  await sleep(300);
  assert.ok(!hasOpFor(G, mainOnly), 'wip members do not receive the ops replayed onto main');
  assert.strictEqual(E.lastApplied, eRev, 'a wip member did not advance when main received a merge');
  // The summary reaches the whole session: everybody learns a merge happened.
  await waitBroadcast(G, 'branch.merged', (m) => m.from === 'wip');

  // ---- merge into a branch other than main: its members receive it -------------------------
  H.ws.send({ v: 1, kind: 'branch.create', sessionId: sid, name: 'feat' });
  await waitBroadcast(H, 'branch.state', (m) => m.branch === 'feat' && m.created === true);
  H.ws.send({ v: 1, kind: 'branch.create', sessionId: sid, name: 'idea' });
  await waitBroadcast(H, 'branch.state', (m) => m.branch === 'idea' && m.created === true);
  await switchTo(F, sid, 'feat');
  await switchTo(G, sid, 'idea');
  const extra = newEntId();
  const gRev = G.lastApplied;
  G.local(makeOp({ sessionId: sid, entityId: extra, type: 'entity.create', payload: { kind: 'Object', class: 'C_man_1', position: [400, 0, 0] } }));
  await G.waitForRevision(gRev + 1, 8000);
  H.ws.send({ v: 1, kind: 'branch.merge', sessionId: sid, from: 'idea', into: 'feat', strategy: 'ours' });
  await waitBroadcast(H, 'branch.merged', (m) => m.into === 'feat');
  const d2 = Date.now() + 8000;
  while (!F.state.entities[extra] && Date.now() < d2) await sleep(40);
  assert.ok(F.state.entities[extra], 'a member of the target branch (feat) received the merged entity');
  await sleep(300);
  assert.ok(!hasOpFor(H, extra), 'a member of main did not receive ops merged into feat');
  assert.ok(!hasOpFor(E, extra), 'a member of wip did not receive ops merged into feat');

  // ---- an old client that never heard of branches stays on main -------------------------------
  const old = new SimEden('cli_mOld', sid);
  await old.connect(port);
  old.presence([], null);
  const po = await waitBroadcast(old, 'presence.state', (m) => (m.clients as { clientId: string; branch?: string }[]).some((c) => c.clientId === 'cli_mOld')) as WsMessage & { clients: { clientId: string; branch?: string }[] };
  assert.strictEqual((po.clients.find((c) => c.clientId === 'cli_mOld') || {}).branch, 'main', 'a client that never switches is on main');

  // ---- the admin API can act FOR one member (the person at this PC) --------------------------
  // create: the branch is that member's; switch: only that member moves.
  const post = (path: string, body: unknown): Promise<{ ok?: boolean; error?: string; data?: Record<string, unknown> }> => new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const rq = http.request({ host: '127.0.0.1', port, path, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data), 'x-eem-admin': process.env.EEM_ADMIN_TOKEN || '' } }, (r: import('http').IncomingMessage) => {
      let d = ''; r.on('data', (c: Buffer) => { d += c; }); r.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    rq.on('error', reject); rq.end(data);
  });
  const made = await post('/admin/api/branch', { sessionId: sid, action: 'create', name: 'by-admin', clientId: 'cli_mE' });
  assert.strictEqual(made.ok, true, 'admin create acting for a member: ' + JSON.stringify(made));
  H.ws.send({ v: 1, kind: 'branch.list', sessionId: sid });
  const bl = await waitBroadcast(H, 'branch.list', (m) => (m.branches as { name: string }[]).some((b) => b.name === 'by-admin')) as WsMessage & { branches: { name: string; by: string }[] };
  assert.strictEqual(bl.branches.find((b) => b.name === 'by-admin')!.by, 'cli_mE', 'the branch belongs to the member the admin acted for, not to the host');
  const moved = await post('/admin/api/branch', { sessionId: sid, action: 'switch', name: 'by-admin', clientId: 'cli_mE' });
  assert.strictEqual(moved.ok, true, 'admin switch for a member');
  const pm = await waitBroadcast(H, 'presence.state', (m) => (m.clients as { clientId: string; branch?: string }[]).some((c) => c.clientId === 'cli_mE' && c.branch === 'by-admin')) as WsMessage & { clients: { clientId: string; branch?: string }[] };
  assert.strictEqual((pm.clients.find((c) => c.clientId === 'cli_mH') || {}).branch, 'main', 'the host did not move when the admin switched a member');

  [H, E, F, G, old].forEach((c) => c.close());
  return 'members on different branches: op isolation, presence names the branch, live ghosts and locks stay in-branch, merge delivers to the target branch only';
}

module.exports = { test };
