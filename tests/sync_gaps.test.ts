'use strict';
// Gaps found by the 0.6.0 sync audit, on the server side of each fix (the Eden side is
// AT98, AT99g/h, AT81, AT315-AT317 in the autotest):
// - a marker's icon (its class) changed in place travels as entity.type objectType: accepted,
//   folded into the class every client reads back, and the digest equals that of a marker
//   created with the new class (peers converge);
// - trigger-trigger, module-module and module-trigger Sync links are ordinary connections:
//   accepted, relayed to the other member, folded once (a link seen from both ends), in the
//   digest, held by a late joiner;
// - a crewed vehicle travels as the vehicle plus one create per crew unit carrying x.crew: the
//   receiver creates the vehicle EMPTY (fn_applyCreate), so the server state holds exactly the
//   sender's units, whatever order they arrive in;
// - a reorder by Eden's waypoint "order" attribute arrives as entity.transform { wpIndex } and the
//   fold moves the waypoint; an "a.order" from an older client is still accepted (additive v:1)
//   and does not move anything in the fold.
const assert = require('assert');
import type { MakeOpOpts } from './helpers.ts';
import type { Op, WsClientLike, WsMessage } from './lib/types.ts';
const { WsClient, makeOp, newEntId }: {
  WsClient: new () => WsClientLike;
  makeOp(opts: MakeOpOpts): Op;
  newEntId(): string;
} = require('./helpers.ts');
const { applyOpToState, emptyMissionState, digestState }: {
  applyOpToState(s: unknown, op: Op): any;
  emptyMissionState(): any;
  digestState(s: unknown): string;
} = require('./lib/model.ts');
const { Verdicts }: { Verdicts: new (sid: string) => { open(p: number): Promise<{ verdict(o: Op): Promise<string | null>; close(): void }> } } = require('./lib/wire.ts');

function op(entityId: string, type: string, payload: Record<string, unknown>): Op {
  return makeOp({ clientId: 'c', sessionId: 's', entityId, type, payload, baseRevision: 0 } as MakeOpOpts);
}

async function submit(ws: WsClientLike, sid: string, clientId: string, entityId: string, type: string, payload: Record<string, unknown>): Promise<WsMessage> {
  ws.send({ v: 1, kind: 'op.submit', op: makeOp({ clientId, sessionId: sid, entityId, type, payload, baseRevision: 0 } as MakeOpOpts) } as WsMessage);
  const deadline = Date.now() + 5000;
  for (;;) {
    const remain = deadline - Date.now();
    if (remain <= 0) throw new Error('no answer to ' + type);
    const m = await ws.next(remain);
    if (m.kind === 'op.ack' || m.kind === 'op.rejected' || m.kind === 'error') return m;
  }
}

async function joinFold(port: number, sid: string, clientId: string): Promise<any> {
  const j = new WsClient();
  await j.connect(port);
  j.send({ v: 1, kind: 'session.join', sessionId: sid, name: clientId, clientId, since: 0 } as WsMessage);
  const js = await j.nextKind('session.state', 5000) as WsMessage & { ops?: Op[]; snapshot?: { state: unknown } };
  let st: any = (js.snapshot && js.snapshot.state) ? js.snapshot.state : emptyMissionState();
  for (const o of (js.ops || [])) st = applyOpToState(st, o);
  j.close();
  return st;
}

async function test(port: number): Promise<string> {
  // Validity is the Rust server's answer, op by op: null is an ack, a string the code it refused with.
  const V = await new Verdicts('sess_v_sync_gaps').open(port);
  const validateOp = (o: Op): Promise<string | null> => V.verdict(o);
  for (const [id, p] of [['m1', { kind: 'Marker', class: 'mil_dot', position: [10, 20, 0] }], ['t1', { kind: 'Trigger', class: 'EmptyDetector', position: [0, 0, 0] }], ['t2', { kind: 'Trigger', class: 'EmptyDetector', position: [0, 0, 0] }], ['l1', { kind: 'Logic', class: 'Logic', position: [0, 0, 0] }], ['l2', { kind: 'Logic', class: 'Logic', position: [0, 0, 0] }]] as [string, Record<string, unknown>][]) {
    assert.strictEqual(await validateOp(op(id, 'entity.create', p)), null, 'setup: ' + id + ' exists on the server');
  }
  // ---- marker class (icon) change: fold and digest ----
  assert.strictEqual(await validateOp(op('m1', 'entity.type', { objectType: 'mil_flag' })), null, 'a marker class change is a valid entity.type');
  let a = emptyMissionState();
  a = applyOpToState(a, op('m1', 'entity.create', { kind: 'Marker', class: 'mil_dot', position: [10, 20, 0], rotation: [0, 0, 0] }));
  a = applyOpToState(a, op('m1', 'entity.type', { objectType: 'mil_flag' }));
  let b = emptyMissionState();
  b = applyOpToState(b, op('m1', 'entity.create', { kind: 'Marker', class: 'mil_flag', position: [10, 20, 0], rotation: [0, 0, 0] }));
  assert.strictEqual(a.entities.m1.class, 'mil_flag', 'the fold holds the new marker class');
  assert.strictEqual(digestState(a), digestState(b), 'a peer that applied the class change digests like one that created the marker with it');

  // ---- trigger / module links: fold, both ends, digest ----
  let c = emptyMissionState();
  for (const [id, kind, cls] of [['t1', 'Trigger', 'EmptyDetector'], ['t2', 'Trigger', 'EmptyDetector'], ['l1', 'Logic', 'Logic'], ['l2', 'Logic', 'Logic']]) {
    c = applyOpToState(c, op(id, 'entity.create', { kind, class: cls, position: [0, 0, 0] }));
  }
  const d0 = digestState(c);
  const links: [string, string][] = [['t1', 't2'], ['l1', 'l2'], ['l1', 't1']];
  for (const [f, t] of links) {
    assert.strictEqual(await validateOp(op('conn', 'connection.add', { connection: 'Sync', from: f, to: t })), null, `Sync ${f} -> ${t} is valid`);
    c = applyOpToState(c, op('conn', 'connection.add', { connection: 'Sync', from: f, to: t }));
    c = applyOpToState(c, op('conn', 'connection.add', { connection: 'Sync', from: f, to: t }));
  }
  assert.strictEqual(c.connections.length, 3, 'three links, each folded once');
  assert.notStrictEqual(digestState(c), d0, 'trigger and module links are in the digest');

  // ---- through the server: relay to a member and a late joiner ----
  const A = new WsClient();
  const B = new WsClient();
  await A.connect(port);
  await B.connect(port);
  const sid = 'sess_gaps_060';
  A.send({ v: 1, kind: 'session.create', sessionId: sid, visibility: 'private', name: 'GAPS', clientId: 'cli_ga', since: 0 } as WsMessage);
  await A.nextKind('session.state', 5000);
  B.send({ v: 1, kind: 'session.join', sessionId: sid, name: 'B', clientId: 'cli_gb', since: 0 } as WsMessage);
  await B.nextKind('session.state', 5000);
  const ids: Record<string, string> = {};
  for (const [k, kind, cls] of [['t1', 'Trigger', 'EmptyDetector'], ['t2', 'Trigger', 'EmptyDetector'], ['l1', 'Logic', 'Logic'], ['l2', 'Logic', 'Logic'], ['m', 'Marker', 'mil_dot']]) {
    ids[k] = newEntId();
    const r = await submit(A, sid, 'cli_ga', ids[k], 'entity.create', { kind, class: cls, position: [0, 0, 0] });
    assert.strictEqual(r.kind, 'op.ack', `${kind} create accepted`);
  }
  for (const [f, t] of links) {
    const r = await submit(A, sid, 'cli_ga', 'conn', 'connection.add', { connection: 'Sync', from: ids[f], to: ids[t] });
    assert.strictEqual(r.kind, 'op.ack', `Sync ${f} -> ${t} accepted`);
  }
  assert.strictEqual((await submit(A, sid, 'cli_ga', ids.m, 'entity.type', { objectType: 'mil_flag' })).kind, 'op.ack', 'marker class change accepted');
  // B received every link as a broadcast.
  const seen = new Set<string>();
  const deadline = Date.now() + 5000;
  while (seen.size < 3 && Date.now() < deadline) {
    const m = await B.next(deadline - Date.now()) as WsMessage & { op?: Op };
    if (m.kind === 'op.broadcast' && m.op && m.op.type === 'connection.add') {
      const p = m.op.payload as Record<string, string>;
      seen.add(p.from + '>' + p.to);
    }
  }
  assert.strictEqual(seen.size, 3, 'the other member received the trigger-trigger, module-module and module-trigger links');

  // ---- crewed vehicle: the vehicle and its crew units, any order ----
  const veh = newEntId();
  const drv = newEntId();
  const gun = newEntId();
  assert.strictEqual((await submit(A, sid, 'cli_ga', drv, 'entity.create', { kind: 'Object', class: 'B_crew_F', position: [5, 5, 0], attrs: { 'x.crew': [veh, 'driver', -1, ''] } })).kind, 'op.ack', 'a crew unit before its vehicle');
  assert.strictEqual((await submit(A, sid, 'cli_ga', veh, 'entity.create', { kind: 'Object', class: 'B_MRAP_01_hmg_F', position: [5, 5, 0] })).kind, 'op.ack', 'the vehicle');
  assert.strictEqual((await submit(A, sid, 'cli_ga', gun, 'entity.create', { kind: 'Object', class: 'B_crew_F', position: [5, 5, 0], attrs: { 'x.crew': [veh, 'gunner', -1, '0'] } })).kind, 'op.ack', 'a crew unit after its vehicle');

  // ---- waypoint reorder: wpIndex moves, a legacy a.order does not ----
  const grp = newEntId();
  const w: string[] = [newEntId(), newEntId(), newEntId()];
  assert.strictEqual((await submit(A, sid, 'cli_ga', grp, 'entity.create', { kind: 'Group', class: 'WEST' })).kind, 'op.ack', 'group');
  for (const wid of w) {
    assert.strictEqual((await submit(A, sid, 'cli_ga', wid, 'entity.create', { kind: 'Waypoint', class: 'Move', group: grp, position: [1, 1, 0] })).kind, 'op.ack', 'waypoint');
  }
  assert.strictEqual((await submit(A, sid, 'cli_ga', w[2], 'entity.transform', { wpIndex: 0 })).kind, 'op.ack', 'a reorder by wpIndex');
  assert.strictEqual((await submit(A, sid, 'cli_ga', w[0], 'entity.attribute', { key: 'a.order', value: 2 })).kind, 'op.ack', 'a legacy a.order is still accepted (protocol v:1 is additive)');

  const st = await joinFold(port, sid, 'cli_gj');
  const conns = (st.connections || []) as { connection: string; from: string; to: string }[];
  for (const [f, t] of links) {
    assert.ok(conns.some((x) => x.connection === 'Sync' && x.from === ids[f] && x.to === ids[t]), `a late joiner holds Sync ${f} -> ${t}`);
  }
  assert.strictEqual(st.entities[ids.m].class, 'mil_flag', 'a late joiner creates the marker with its new icon');
  const units = Object.keys(st.entities).filter((k) => st.entities[k].kind === 'Object' && st.entities[k].class === 'B_crew_F');
  assert.strictEqual(units.length, 2, 'exactly the sender\'s two crew units: no crew of the receiver\'s own');
  assert.deepStrictEqual(st.entities[drv].attrs['x.crew'], [veh, 'driver', -1, ''], 'the driver seat travels with the unit');
  const route = w.slice().sort((p, q) => Number(st.entities[p].wpIndex) - Number(st.entities[q].wpIndex));
  assert.deepStrictEqual(route, [w[2], w[0], w[1]], 'the route follows wpIndex, not a.order');
  A.close();
  B.close();
  V.close();
  return 'marker class change folded and digested like a fresh create; trigger/module Sync links relayed, folded once, digested, late join; crewed vehicle = vehicle + crew units in any order; wpIndex reorders, legacy a.order accepted and inert';
}

module.exports = { test };
