'use strict';
// Mission sync journeys with three scripted clients (docs/SYNC.md, docs/PROTOCOL.md "Mission replace"):
//  1. seed + late joiner: what the host sends into an empty session reaches a member who joins later;
//  2. mission.replace on the same terrain: host/admin only, a 'pre-replace' snapshot is kept, the
//     others receive the deletes, the requester does not, then the new content flows as ordinary ops;
//  3. mission.replace onto another terrain: members on the old terrain are detached BEFORE any op
//     of the new mission is sent, get mission.replaced (detached), rejoin attached on the new terrain,
//     a late joiner on the old terrain is refused world-mismatch;
//  4. a detached admin can replace (Eden reopened on another terrain), and is attached by it;
//  5. reconnect with `since` gets only the tail;
//  6. official DLC is never required content (0.5.0 "jets missing" for Jets owners).
const assert = require('assert');
import type { WsClientLike, WsMessage, Op } from '../server/src/types.ts';
const { WsClient, makeOp, newEntId, sleep }: {
  WsClient: new () => WsClientLike;
  makeOp(opts: import('./helpers.ts').MakeOpOpts): Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');
const { missingMods, sanitizeSettings, isOfficialDlc }: {
  missingMods(req: { name: string }[], have: { name: string }[]): { name: string }[];
  sanitizeSettings(s: unknown): { requiredMods?: { name: string }[] };
  isOfficialDlc(n: unknown): boolean;
} = require('../server/src/protocol.ts');

type M = WsMessage & Record<string, any>;
const SID = 'sess_mrep1';

async function open(port: number): Promise<WsClientLike> { const ws = new WsClient(); await ws.connect(port); return ws; }

/** Every frame that arrived within `ms`. Waits with a plain timer and drains the inbox: a timed-out
 *  next() leaves its waiter registered in helpers.ts and would swallow the following frame. */
async function collect(ws: WsClientLike, ms: number): Promise<M[]> {
  await sleep(ms);
  const w = ws as unknown as { inbox: M[] };
  return w.inbox.splice(0, w.inbox.length);
}

function create(cls: string, x: number): Op {
  return makeOp({ sessionId: SID, entityId: newEntId(), type: 'entity.create', payload: { kind: 'Object', class: cls, position: [x, 10, 0], rotation: [0, 0, 0], attrs: {} } });
}

async function submitAll(ws: WsClientLike, ops: Op[]): Promise<void> {
  for (const op of ops) ws.send({ v: 1, kind: 'op.submit', op } as WsMessage);
  for (let i = 0; i < ops.length; i++) await ws.nextKind('op.ack');
}

async function liveEntities(ws: WsClientLike): Promise<string[]> {
  ws.send({ v: 1, kind: 'sync.full', sessionId: SID } as WsMessage);
  const st = await ws.nextKind('sync.full.state') as M;
  const ents = st.state.entities as Record<string, { deleted?: boolean; class?: string }>;
  return Object.keys(ents).filter((k) => !ents[k].deleted).map((k) => String(ents[k].class)).sort();
}

async function test(port: number): Promise<string> {
  // ---- 6. official DLC (pure) ----
  assert.ok(isOfficialDlc('jets') && isOfficialDlc('@Jets') && isOfficialDlc('ENOCH'), 'official DLC recognised without case or @');
  assert.ok(!isOfficialDlc('gm') && !isOfficialDlc('rhsusaf'), 'creator DLC and mods are not official');
  assert.deepStrictEqual(missingMods([{ name: 'jets' }, { name: 'tank' }], []), [], 'a DLC is never missing');
  assert.deepStrictEqual(missingMods([{ name: '@RHSUSAF' }], [{ name: 'rhsusaf' }]), [], "mods compared without case and '@'");
  assert.strictEqual(missingMods([{ name: 'rhsusaf' }], []).length, 1, 'a real mod still counts');
  const ss = sanitizeSettings({ requiredMods: [{ mod: 'jets', classes: 2 }, { mod: 'rhsusaf', classes: 1 }] });
  assert.deepStrictEqual((ss.requiredMods || []).map((m) => m.name), ['rhsusaf'], 'the session never records a DLC as required');

  // ---- 1. seed into an empty session, late joiner gets it ----
  const host = await open(port);
  host.send({ v: 1, kind: 'session.create', sessionId: SID, clientId: 'mr_host', name: 'Host', world: 'Altis',
    settings: { world: 'Altis', requiredMods: [{ mod: 'jets', classes: 3 }] } } as WsMessage);
  const created = await host.nextKind('session.created') as M;
  assert.deepStrictEqual(created.requiredMods, [], 'Jets is not a required mod of the session');
  const hs = await host.nextKind('session.state') as M;
  assert.strictEqual(hs.revision, 0, 'a new session is at revision 0 (the addon seeds then)');
  // The addon seeds only as host/admin (fn_seedAllowed): the role it reads is in `you` and clients[].
  assert.strictEqual(hs.you && hs.you.role, 'host', 'the creator is told it is the host (it seeds)');
  // Two members arriving together in an empty session: the second is an editor and does not seed.
  const e1 = await open(port);
  e1.send({ v: 1, kind: 'session.join', sessionId: SID + '_e', clientId: 'mr_e1', name: 'E1', world: 'Altis' } as WsMessage);
  const e1s = await e1.nextKind('session.state') as M;
  const e2 = await open(port);
  e2.send({ v: 1, kind: 'session.join', sessionId: SID + '_e', clientId: 'mr_e2', name: 'E2', world: 'Altis' } as WsMessage);
  const e2s = await e2.nextKind('session.state') as M;
  assert.strictEqual(e1s.revision, 0, 'the empty session is at revision 0');
  assert.strictEqual(e2s.revision, 0, 'still empty when the second member arrives');
  const roles = [e1s.you && e1s.you.role, e2s.you && e2s.you.role];
  assert.strictEqual(roles.filter((r) => r === 'host' || r === 'admin').length, 1, `exactly one of two simultaneous members may seed (roles ${roles.join(',')})`);
  const e2row = (e2s.clients || []).find((c: M) => c.clientId === 'mr_e2');
  assert.ok(e2row && e2row.role === e2s.you.role, 'clients[] carries the same role as `you`');
  e1.close(); e2.close();
  const seed = [create('B_Plane_Fighter_01_F', 1), create('Land_Carrier_01_base_F', 2), create('B_Soldier_F', 3)];
  await submitAll(host, seed);
  host.send({ v: 1, kind: 'op.submit', op: makeOp({ sessionId: SID, entityId: 'mission', type: 'mission.attribute', payload: { section: 'Intel', key: 'overcast', value: 0.7 } }) } as WsMessage);
  await host.nextKind('op.ack');

  const b = await open(port);
  b.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'mr_b', name: 'B', world: 'altis', mods: [] } as WsMessage);
  const bs = await b.nextKind('session.state') as M;
  // The join answer is the snapshot at the head (built on first join) plus the tail after it.
  const snapEnts = bs.snapshot && bs.snapshot.state ? Object.keys(bs.snapshot.state.entities).length : 0;
  assert.strictEqual(bs.snapshot ? bs.snapshot.revision : -1, 4, 'the late joiner receives the state at the head (3 creates + 1 attribute)');
  assert.strictEqual(snapEnts + bs.ops.length, 3, 'holding the three seeded entities (so it does not seed itself)');
  assert.deepStrictEqual(bs.missingMods, [], 'and is not told that Jets is missing');
  const c = await open(port);
  c.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'mr_c', name: 'C', world: 'Altis' } as WsMessage);
  await c.nextKind('session.state');
  await collect(host, 150); await collect(b, 150); await collect(c, 150);

  // ---- 2. replace on the same terrain ----
  c.send({ v: 1, kind: 'mission.replace', sessionId: SID, world: 'Altis', name: 'Nope', reqId: 'mreplace' } as WsMessage);
  const den = await c.nextKind('error') as M;
  assert.strictEqual(den.code, 'op-denied', 'an editor cannot replace the mission');
  assert.strictEqual(den.reqId, 'mreplace', 'the refusal carries the request id the addon waits for');
  host.send({ v: 1, kind: 'mission.replace', sessionId: SID, world: 'bad world!', reqId: 'mreplace' } as WsMessage);
  assert.strictEqual((await host.nextKind('error') as M).code, 'bad-world', 'the terrain name is validated');
  await sleep(3100); // one replace per 3 s per session
  host.send({ v: 1, kind: 'mission.replace', sessionId: SID, world: 'Altis', name: 'Op Two', reqId: 'mreplace' } as WsMessage);
  const hr = await host.nextKind('mission.replaced') as M;
  assert.strictEqual(hr.reqId, 'mreplace', 'the requester is answered with its request id');
  assert.strictEqual(hr.by, 'mr_host');
  assert.strictEqual(hr.deleted, 3, 'the three old entities are deleted');
  assert.strictEqual(hr.worldChanged, false);
  assert.ok(hr.snapshotId, 'a restorable pre-replace snapshot is named');
  const hostFrames = await collect(host, 300);
  assert.ok(!hostFrames.some((f) => f.kind === 'op.broadcast' && f.op && f.op.type === 'entity.delete'), 'the requester does not receive the deletes (its Eden holds the new mission)');
  const bFrames = await collect(b, 300);
  const bDel = bFrames.filter((f) => f.kind === 'op.broadcast' && f.op.type === 'entity.delete').length;
  assert.strictEqual(bDel, 3, 'a member on the same terrain receives the deletes');
  const bRep = bFrames.find((f) => f.kind === 'mission.replaced') as M;
  assert.ok(bRep && !bRep.detached && bRep.byName === 'Host', 'and the announcement, attached');
  assert.ok(bFrames.findIndex((f) => f.kind === 'op.broadcast') < bFrames.findIndex((f) => f.kind === 'mission.replaced'), 'deletes come before the announcement');
  await collect(c, 300);
  // The requester seeds the new mission (fn_onMissionReplaced -> drainInbox seed).
  await submitAll(host, [create('O_Truck_02_F', 5), create('Land_Cargo_HQ_V1_F', 6)]);
  await sleep(100);
  assert.deepStrictEqual(await liveEntities(b), ['Land_Cargo_HQ_V1_F', 'O_Truck_02_F'], 'B converges to the new mission');
  assert.deepStrictEqual(await liveEntities(host), ['Land_Cargo_HQ_V1_F', 'O_Truck_02_F'], 'the server state is the new mission');
  host.send({ v: 1, kind: 'snapshot.list', sessionId: SID } as WsMessage);
  const sl = await host.nextKind('snapshot.list') as M;
  assert.ok(sl.snapshots.some((s: M) => /^pre-replace: Op Two/.test(String(s.label))), 'the old mission is listed as a restorable version');
  // and it really restores: the old three are back
  const pre = sl.snapshots.find((s: M) => /^pre-replace: Op Two/.test(String(s.label))) as M;
  host.send({ v: 1, kind: 'snapshot.restore', sessionId: SID, id: pre.id } as WsMessage);
  await host.nextKind('snapshot.restored');
  assert.deepStrictEqual(await liveEntities(c), ['B_Plane_Fighter_01_F', 'B_Soldier_F', 'Land_Carrier_01_base_F'], 'restoring the pre-replace snapshot brings the old mission back');
  await collect(host, 200); await collect(b, 200); await collect(c, 200);

  // ---- 3. replace onto another terrain ----
  await sleep(3100);
  host.send({ v: 1, kind: 'mission.replace', sessionId: SID, world: 'Tanoa', name: 'Tanoa Op', requiredMods: [{ mod: 'enoch', classes: 1 }, { mod: 'cba_main', classes: 1 }], reqId: 'mreplace' } as WsMessage);
  const tr = await host.nextKind('mission.replaced') as M;
  assert.strictEqual(tr.world, 'Tanoa');
  assert.strictEqual(tr.worldChanged, true);
  assert.deepStrictEqual(tr.requiredMods.map((m: M) => m.name), ['cba_main'], 'required mods follow the new mission, DLC dropped');
  const bT = await collect(b, 300);
  assert.ok(!bT.some((f) => f.kind === 'op.broadcast'), 'a member on the old terrain gets no op of the replace (detached first)');
  const bTr = bT.find((f) => f.kind === 'mission.replaced') as M;
  assert.ok(bTr && bTr.detached === true && bTr.world === 'Tanoa', 'it is told the new terrain and that it is detached');
  await collect(c, 300);
  await submitAll(host, [create('O_T_Soldier_F', 7)]);
  const bT2 = await collect(b, 300);
  assert.ok(!bT2.some((f) => f.kind === 'op.broadcast'), 'no op of the Tanoa mission reaches an Eden on Altis');
  b.send({ v: 1, kind: 'op.submit', op: create('B_Soldier_F', 9) } as WsMessage);
  assert.strictEqual((await b.nextKind('op.rejected') as M).code, 'detached', 'its edits on the old terrain are refused');
  // B switches terrain (fn_worldFollow) and rejoins attached
  b.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'mr_b', name: 'B', world: 'Tanoa', resumeToken: bs.you && bs.you.resumeToken } as WsMessage);
  const bJ = await b.nextKind('session.state') as M;
  assert.ok(!(bJ.you && bJ.you.detached), 'rejoined on the new terrain: attached');
  assert.deepStrictEqual(await liveEntities(b), ['O_T_Soldier_F'], 'and it holds exactly the Tanoa mission');
  // a late joiner still on Altis
  const d = await open(port);
  d.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'mr_d', name: 'D', world: 'Altis' } as WsMessage);
  const dErr = await d.nextKind('error') as M;
  assert.strictEqual(dErr.code, 'world-mismatch', 'a late joiner on the old terrain is refused');
  assert.strictEqual(dErr.world, 'Tanoa', 'and told the terrain to load');

  // ---- 4. a detached admin replaces (its Eden reopened on Malden) ----
  host.send({ v: 1, kind: 'lobby.role', sessionId: SID, clientId: 'mr_c', role: 'admin' } as WsMessage);
  await sleep(150);
  c.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'mr_c', name: 'C', world: 'Malden', detached: true, resumeToken: '' } as WsMessage);
  const cJ = await c.nextKind('session.state', 5000).catch(() => null) as M | null;
  // A token-protected slot needs its token: take it from the first join if the plain rejoin is refused.
  assert.ok(cJ && cJ.you && cJ.you.detached === true, 'C is in the session detached on Malden');
  await collect(host, 200); await collect(b, 200); await collect(c, 200);
  await sleep(3100);
  c.send({ v: 1, kind: 'mission.replace', sessionId: SID, world: 'Malden', name: 'Malden Op', reqId: 'mreplace' } as WsMessage);
  const cr = await c.nextKind('mission.replaced') as M;
  assert.ok(!cr.detached && cr.by === 'mr_c', 'the detached admin is attached by its own replace');
  const hM = await collect(host, 300);
  const hRep = hM.find((f) => f.kind === 'mission.replaced') as M;
  assert.ok(hRep && hRep.detached === true, 'the host, still on Tanoa, is detached now');
  c.send({ v: 1, kind: 'op.submit', op: create('C_Offroad_01_F', 1) } as WsMessage);
  const ack = await c.nextKind('op.ack') as M;
  assert.ok(ack.revision > 0, "the admin's seed is accepted");

  // ---- 5. reconnect with since: only the tail ----
  b.close();
  await sleep(100);
  const b2 = await open(port);
  b2.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'mr_b', name: 'B', world: 'Malden', since: ack.revision - 1, resumeToken: bs.you && bs.you.resumeToken } as WsMessage);
  const b2s = await b2.nextKind('session.state') as M;
  assert.ok(b2s.ops.length <= 2 && b2s.ops.some((o: Op) => o.revision === ack.revision), 'a reconnect gets the tail after its watermark');

  host.close(); b2.close(); c.close(); d.close();
  return 'mission replace: seed by the host only + late joiner, same-terrain replace (role gate, pre-replace snapshot restorable, requester excluded), terrain move detaches first, detached admin replaces, reconnect tail, DLC never required OK';
}

module.exports = { test };
