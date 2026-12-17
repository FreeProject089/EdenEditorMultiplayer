'use strict';
// The seat of a unit in a vehicle travels as the extension attribute "x.crew" of the UNIT
// ([vehicleUuid, role, cargoIndex, turretPath], flat list of 4 scalars; an empty vehicle uuid = out of
// the vehicle). Eden has no crew connection (Cfg3DEN >> Connections: Group, Sync, RandomStart,
// TriggerOwner, WaypointActivation), so no new op shape and no new protocol field exists: the value
// rides the existing, bounded "x." channel, stays out of the convergence digest, is folded, snapshotted
// and replayed to a late joiner. Also covers x.leader (group), x.baseColor and x.brush (marker).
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

function attrOp(entityId: string, key: string, value: unknown): Op {
  return makeOp({ clientId: 'c', sessionId: 's', entityId, type: 'entity.attribute', payload: { key, value }, baseRevision: 0 } as MakeOpOpts);
}
function createOp(entityId: string, payload: Record<string, unknown>): Op {
  return makeOp({ clientId: 'c', sessionId: 's', entityId, type: 'entity.create', payload, baseRevision: 0 } as MakeOpOpts);
}

async function test(port: number): Promise<string> {
  const seat = ['ent_veh', 'driver', -1, ''];
  // The Rust server is asked, op by op: null is an ack, a string the code it refused with.
  const V = await new Verdicts('sess_crew_v').open(port);
  const validateOp = (o: Op): Promise<string | null> => V.verdict(o);
  for (const [id, p] of [['u1', { kind: 'Object', class: 'B_Soldier_F', position: [1, 0, 0] }], ['g1', { kind: 'Group', class: 'WEST' }], ['m1', { kind: 'Marker', class: 'mil_dot', position: [1, 1, 0] }]] as [string, Record<string, unknown>][]) {
    assert.strictEqual(await validateOp(createOp(id, p)), null, 'setup: ' + id + ' exists on the server');
  }
  // ---- validation: the shapes crewRead produces are accepted ----
  assert.strictEqual(await validateOp(attrOp('u1', 'x.crew', seat)), null, 'a driver seat');
  assert.strictEqual(await validateOp(attrOp('u1', 'x.crew', ['ent_veh', 'cargo', 3, ''])), null, 'a cargo seat');
  assert.strictEqual(await validateOp(attrOp('u1', 'x.crew', ['ent_veh', 'turret', -1, '0,1'])), null, 'a turret path as text');
  assert.strictEqual(await validateOp(attrOp('u1', 'x.crew', ['', '', -1, ''])), null, 'an empty seat (the unit left the vehicle)');
  assert.strictEqual(await validateOp(createOp('u2', { kind: 'Object', class: 'B_Soldier_F', position: [1, 2, 3], attrs: { 'x.crew': seat } })), null, 'a create that already carries the seat');
  // ---- bounds: nothing nested, nothing long, nothing that is not a scalar ----
  assert.strictEqual(await validateOp(attrOp('u1', 'x.crew', [1, 2, 3, 4, 5, 6, 7, 8, 9])), 'op-bad-attrs', 'more than 8 elements');
  assert.strictEqual(await validateOp(attrOp('u1', 'x.crew', ['ent_veh', ['driver'], -1, ''])), 'op-bad-attrs', 'a nested list');
  assert.strictEqual(await validateOp(attrOp('u1', 'x.crew', { v: 'ent_veh' })), 'op-bad-attrs', 'an object');
  assert.strictEqual(await validateOp(attrOp('u1', 'x.crew', ['x'.repeat(201), 'driver', -1, ''])), 'op-bad-attrs', 'a string over 200 characters in a list');
  assert.strictEqual(await validateOp(attrOp('u1', 'x.crew', ['ent_veh', 'driver', 1e12, ''])), 'op-bad-attrs', 'a number out of range');
  assert.strictEqual(await validateOp(attrOp('u1', 'x.crew', ['ent_veh', 'driver', null, ''])), 'op-bad-attrs', 'a null element');
  assert.strictEqual(await validateOp(attrOp('u1', 'x.cre-w', seat)), 'op-bad-attrs', 'a key with a character outside the identifier set');
  assert.strictEqual(await validateOp(attrOp('u1', 'x.' + 'a'.repeat(49), seat)), 'op-bad-attrs', 'a key over 48 characters');
  // A fresh session has code sync off: a code key would answer code-disabled, the seat is acked.
  assert.strictEqual(await validateOp(attrOp('u1', 'x.crew', seat)), null, 'the seat is not code: it is not held back by the code gate');
  assert.strictEqual(await validateOp(attrOp('u1', 'init', 'hint "x"')), 'code-disabled', 'while a real code key is (the gate is on in this session)');
  // ---- fold: the seat is stored, replaced, and cleared by an empty seat ----
  let st = emptyMissionState();
  st = applyOpToState(st, createOp('ent_veh', { kind: 'Object', class: 'B_MRAP_01_F', position: [0, 0, 0] }));
  st = applyOpToState(st, createOp('u1', { kind: 'Object', class: 'B_Soldier_F', position: [1, 0, 0] }));
  const before = digestState(st);
  st = applyOpToState(st, attrOp('u1', 'x.crew', seat));
  assert.deepStrictEqual(st.entities.u1.attrs['x.crew'], seat, 'folded');
  assert.strictEqual(digestState(st), before, 'the seat is NOT part of the convergence digest (a peer that cannot seat the unit must not look desynchronised)');
  st = applyOpToState(st, attrOp('u1', 'x.crew', ['ent_veh', 'gunner', -1, '0']));
  assert.strictEqual(st.entities.u1.attrs['x.crew'][1], 'gunner', 'a new seat replaces the old one');
  st = applyOpToState(st, attrOp('u1', 'x.crew', ['', '', -1, '']));
  assert.strictEqual(st.entities.u1.attrs['x.crew'][0], '', 'leaving the vehicle is an explicit empty seat');
  // the unit created BEFORE its vehicle exists (order in a snapshot is not guaranteed): the fold does not care
  let st2 = emptyMissionState();
  st2 = applyOpToState(st2, createOp('u9', { kind: 'Object', class: 'B_Soldier_F', position: [1, 0, 0], attrs: { 'x.crew': ['ent_later', 'cargo', 0, ''] } }));
  st2 = applyOpToState(st2, createOp('ent_later', { kind: 'Object', class: 'B_Truck_01_transport_F', position: [0, 0, 0] }));
  assert.deepStrictEqual(st2.entities.u9.attrs['x.crew'], ['ent_later', 'cargo', 0, ''], 'a seat naming a vehicle that arrives later is kept as sent');

  // ---- x.leader / x.baseColor / x.brush: named, accepted, folded, outside the digest ----
  assert.strictEqual(await validateOp(createOp('g1', { kind: 'Group', class: 'WEST', attrs: { 'x.leader': 'ent_leader', 'x.groupID': 'Alpha' } })), null, 'a group with a leader and a callsign');
  assert.strictEqual(await validateOp(attrOp('g1', 'x.leader', 'ent_other')), null, 'a leader change');
  assert.strictEqual(await validateOp(attrOp('g1', 'x.leader', ['a'])), null, 'a leader as a one-element list is still bounded data');
  assert.strictEqual(await validateOp(attrOp('g1', 'x.leader', { a: 1 })), 'op-bad-attrs', 'a leader object');
  assert.strictEqual(await validateOp(createOp('m1', { kind: 'Marker', class: 'mil_dot', position: [1, 1, 0], attrs: { 'x.baseColor': 'ColorRed', 'x.brush': 'Solid', 'x.alpha': 0.5, 'x.markerType': 'ELLIPSE' } })), null, 'a marker with colour, brush, alpha and shape');
  assert.strictEqual(await validateOp(attrOp('m1', 'x.baseColor', ['ColorBlue'])), null, 'a colour change');
  assert.strictEqual(await validateOp(attrOp('m1', 'x.brush', 'x'.repeat(30000))), 'op-bad-attrs', 'a brush over the string bound');
  assert.strictEqual(await validateOp(attrOp('m1', 'x.baseColor', [1, 2, 3, 4, 5, 6, 7, 8, 9])), 'op-bad-attrs', 'a colour list over 8');
  let sg = emptyMissionState();
  sg = applyOpToState(sg, createOp('g1', { kind: 'Group', class: 'WEST', attrs: { 'x.leader': 'ent_leader' } }));
  sg = applyOpToState(sg, createOp('m1', { kind: 'Marker', class: 'mil_dot', position: [1, 1, 0], attrs: { 'x.baseColor': 'ColorRed', 'x.brush': 'Solid' } }));
  const dg = digestState(sg);
  sg = applyOpToState(sg, attrOp('g1', 'x.leader', 'ent_other'));
  sg = applyOpToState(sg, attrOp('m1', 'x.baseColor', 'ColorBlue'));
  sg = applyOpToState(sg, attrOp('m1', 'x.brush', 'Border'));
  assert.strictEqual(sg.entities.g1.attrs['x.leader'], 'ent_other', 'x.leader folded');
  assert.strictEqual(sg.entities.m1.attrs['x.baseColor'], 'ColorBlue', 'x.baseColor folded');
  assert.strictEqual(sg.entities.m1.attrs['x.brush'], 'Border', 'x.brush folded');
  assert.strictEqual(digestState(sg), dg, 'x.* never enters the digest');

  // ---- through the real server: accepted, relayed, and a late joiner holds the seat ----
  const A = new WsClient();
  await A.connect(port);
  const sid = 'sess_crew_046';
  A.send({ v: 1, kind: 'session.create', sessionId: sid, visibility: 'private', name: 'CREW', clientId: 'cli_crew', since: 0 } as WsMessage);
  await A.nextKind('session.state', 5000);
  const send = async (entityId: string, type: string, payload: Record<string, unknown>): Promise<WsMessage> => {
    A.send({ v: 1, kind: 'op.submit', op: makeOp({ clientId: 'cli_crew', sessionId: sid, entityId, type, payload, baseRevision: 0 } as MakeOpOpts) } as WsMessage);
    for (;;) { const m = await A.next(5000); if (m.kind === 'op.ack' || m.kind === 'error' || m.kind === 'op.rejected') return m; }
  };
  const veh = newEntId();
  const man = newEntId();
  assert.strictEqual((await send(veh, 'entity.create', { kind: 'Object', class: 'B_MRAP_01_F', position: [0, 0, 0] })).kind, 'op.ack');
  assert.strictEqual((await send(man, 'entity.create', { kind: 'Object', class: 'B_Soldier_F', position: [1, 0, 0], attrs: { 'x.crew': [veh, 'driver', -1, ''] } })).kind, 'op.ack', 'a unit created already seated');
  assert.strictEqual((await send(man, 'entity.attribute', { key: 'x.crew', value: [veh, 'cargo', 2, ''] })).kind, 'op.ack', 'a seat change');
  assert.strictEqual((await send(man, 'entity.attribute', { key: 'x.crew', value: [veh, 'driver', -1, '', 5, 6, 7, 8, 9] })).kind, 'error', 'an over-long seat is refused by the server');
  A.send({ v: 1, kind: 'sync.full', sessionId: sid } as WsMessage);
  const full = await A.nextKind('sync.full.state', 5000) as WsMessage & { state?: { entities: Record<string, { attrs?: Record<string, unknown> }> } };
  const ents = (full.state && full.state.entities) || {};
  assert.deepStrictEqual(ents[man] && ents[man].attrs && ents[man].attrs['x.crew'], [veh, 'cargo', 2, ''], 'sync.full carries the seat (a resync / heal can re-seat the unit)');
  const J = new WsClient();
  await J.connect(port);
  J.send({ v: 1, kind: 'session.join', sessionId: sid, name: 'J', clientId: 'cli_j2', since: 0 } as WsMessage);
  const js = await J.nextKind('session.state', 5000) as WsMessage & { ops?: Op[]; snapshot?: { state: unknown } };
  let jst: any = (js.snapshot && js.snapshot.state) ? js.snapshot.state : emptyMissionState();
  for (const op of (js.ops || [])) jst = applyOpToState(jst, op);
  assert.deepStrictEqual(jst.entities[man].attrs['x.crew'], [veh, 'cargo', 2, ''], 'a late joiner holds the seat');
  J.close();
  A.close();
  V.close();
  return 'crew as x.crew: validation + bounds, fold, digest exclusion, sync.full, late join; x.leader / x.baseColor / x.brush named OK';
}

module.exports = { test };
