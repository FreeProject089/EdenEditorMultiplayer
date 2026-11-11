'use strict';
// 0.4.4 sync coverage: mission attributes that are arrays (date, time) or nested lists,
// every mission section, waypoint type changes (entity.type waypointType) and waypoint links,
// through the real server on real sockets. Additive protocol: v:1 unchanged.
const assert = require('assert');
import type { MakeOpOpts } from './helpers.ts';
import type { Op, WsClientLike, WsMessage } from '../server/src/types.ts';
const { WsClient, makeOp, newEntId }: {
  WsClient: new () => WsClientLike;
  makeOp(opts: MakeOpOpts): Op;
  newEntId(): string;
} = require('./helpers.ts');
const { applyOpToState, emptyMissionState }: {
  applyOpToState(s: unknown, op: Op): unknown;
  emptyMissionState(): unknown;
} = require('../server/src/snapshots.ts');

async function submit(ws: WsClientLike, sid: string, o: Partial<MakeOpOpts> & { type: string; entityId: string }): Promise<WsMessage> {
  const op = makeOp(Object.assign({ sessionId: sid }, o) as MakeOpOpts);
  ws.send({ v: 1, kind: 'op.submit', op } as WsMessage);
  const deadline = Date.now() + 5000;
  for (;;) {
    const remain = deadline - Date.now();
    if (remain <= 0) throw new Error('no answer to op ' + o.type);
    const m = await ws.next(remain);
    if (m.kind === 'op.ack' || m.kind === 'op.rejected' || m.kind === 'error') return m;
  }
}

async function foldFor(port: number, sid: string, clientId: string): Promise<{ entities: Record<string, { class?: string; attrs: Record<string, unknown> }>; mission: Record<string, unknown>; connections?: unknown[] }> {
  const j = new WsClient();
  await j.connect(port);
  j.send({ v: 1, kind: 'session.join', sessionId: sid, name: clientId, clientId, since: 0 } as WsMessage);
  const js = await j.nextKind('session.state', 5000) as WsMessage & { ops?: Op[]; snapshot?: { state: unknown } };
  let st = (js.snapshot && js.snapshot.state) ? js.snapshot.state : emptyMissionState();
  for (const op of (js.ops || [])) st = applyOpToState(st, op);
  j.close();
  return st as { entities: Record<string, { class?: string; attrs: Record<string, unknown> }>; mission: Record<string, unknown>; connections?: unknown[] };
}

async function test(port: number): Promise<string> {
  const ws = new WsClient();
  await ws.connect(port);
  const sid = 'sess_cov_044';
  ws.send({ v: 1, kind: 'session.create', sessionId: sid, visibility: 'private', name: 'COV', clientId: 'cli_cov', since: 0 } as WsMessage);
  await ws.nextKind('session.state', 5000);

  // ---- mission attributes: scalar, date array, nested list, any section ----
  const cases: [string, string, unknown][] = [
    ['Intel', 'IntelTimeOfChanges', 0.5],
    ['Intel', 'IntelStartDate', [2035, 6, 24, 12, 30]],
    ['Intel', 'IntelWeatherStart', 0.2],
    ['Multiplayer', 'RespawnTemplates', ['Counter', 'Wave']],
    ['Scenario', 'SomeList', [['a', 1], ['b', 2]]],
    ['ModSection', 'ModOption', true]
  ];
  for (const [section, key, value] of cases) {
    const r = await submit(ws, sid, { entityId: 'mission', type: 'mission.attribute', payload: { section, key, value } });
    assert.strictEqual(r.kind, 'op.ack', `mission attribute ${section}.${key} accepted: ` + JSON.stringify(r));
  }
  const badVals: [string, unknown][] = [['an object', { a: 1 }], ['a deep list', [[[[[[[[1]]]]]]]]], ['too many values', Array.from({ length: 6001 }, () => 1)], ['an object in a list', [{ a: 1 }]]];
  for (const [label, value] of badVals) {
    const r = await submit(ws, sid, { entityId: 'mission', type: 'mission.attribute', payload: { section: 'Intel', key: 'X', value } });
    assert.strictEqual(r.kind, 'error', 'refused: ' + label);
    assert.strictEqual(r.code, 'op-bad-payload', 'code for ' + label);
  }
  const f1 = await foldFor(port, sid, 'cli_cov_j');
  assert.deepStrictEqual(f1.mission['Intel.IntelStartDate'], [2035, 6, 24, 12, 30], 'the date array is folded intact');
  assert.deepStrictEqual(f1.mission['Scenario.SomeList'], [['a', 1], ['b', 2]], 'a nested list is folded intact');
  assert.strictEqual(f1.mission['ModSection.ModOption'], true, 'a section other than Scenario/Intel/Multiplayer is folded');

  // ---- waypoint: create with generic attrs, type change, link to another waypoint ----
  const grp = newEntId();
  const wp1 = newEntId();
  const wp2 = newEntId();
  let r = await submit(ws, sid, { entityId: grp, type: 'entity.create', payload: { kind: 'Group', class: 'WEST', attrs: { 'x.formation': 'WEDGE', 'a.groupID': 'Alpha' } } });
  assert.strictEqual(r.kind, 'op.ack', 'group create accepted');
  for (const w of [wp1, wp2]) {
    r = await submit(ws, sid, { entityId: w, type: 'entity.create', payload: { kind: 'Waypoint', class: 'Move', group: grp, position: [10, 20, 0], attrs: { 'x.behaviour': 'COMBAT', 'a.speedMode': 'FULL' } } });
    assert.strictEqual(r.kind, 'op.ack', 'waypoint create with x. and a. attrs accepted');
  }
  r = await submit(ws, sid, { entityId: wp1, type: 'entity.type', payload: { waypointType: 'SAD' } });
  assert.strictEqual(r.kind, 'op.ack', 'a waypoint type change is accepted: ' + JSON.stringify(r));
  r = await submit(ws, sid, { entityId: wp1, type: 'entity.type', payload: { waypointType: { a: 1 } } });
  assert.strictEqual(r.code, 'op-bad-payload', 'an object type is refused');
  r = await submit(ws, sid, { entityId: wp1, type: 'entity.type', payload: {} });
  assert.strictEqual(r.code, 'op-bad-payload', 'an empty type change is still refused');
  r = await submit(ws, sid, { entityId: 'connection', type: 'connection.add', payload: { connection: 'Sync', from: wp1, to: wp2 } });
  assert.strictEqual(r.kind, 'op.ack', 'a link between two waypoints is accepted');
  r = await submit(ws, sid, { entityId: wp2, type: 'entity.attribute', payload: { key: 'x.completionRadius', value: 25 } });
  assert.strictEqual(r.kind, 'op.ack', 'a waypoint attribute is accepted');

  const f2 = await foldFor(port, sid, 'cli_cov_j2');
  assert.strictEqual(f2.entities[wp1].class, 'SAD', 'the folded waypoint class follows its type (digest parity with the clients)');
  assert.strictEqual(f2.entities[wp2].attrs['a.speedMode'], 'FULL', 'the generic waypoint attribute is folded');
  assert.strictEqual(f2.entities[wp2].attrs['x.completionRadius'], 25, 'the waypoint attribute edit is folded');
  assert.strictEqual((f2.connections || []).length, 1, 'the waypoint link is folded');

  ws.close();
  return 'coverage: mission arrays/nested/any section, waypoint type + attrs + link OK';
}

module.exports = { test };
