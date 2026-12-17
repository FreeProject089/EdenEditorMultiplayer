'use strict';
// Waypoint route order: entity.create (Waypoint) may carry `wpIndex`, the position in the
// route of its group at which the author inserted it. The folded state keeps a dense rank per
// group so a resync / restore recreates the route in the author's order. Additive: a create without
// wpIndex appends; the digest is untouched (a client cannot read the order back
// reliably, see docs/dev/sync.md).
const assert = require('assert');
import type { MakeOpOpts } from './helpers.ts';
import type { Op, WsClientLike, WsMessage } from './lib/types.ts';
const { WsClient, makeOp, newEntId }: {
  WsClient: new () => WsClientLike;
  makeOp(opts: MakeOpOpts): Op;
  newEntId(): string;
} = require('./helpers.ts');
const { applyOpToState, foldOps }: {
  applyOpToState(s: unknown, op: Op): unknown;
  foldOps(ops: Op[]): any;
} = require('./lib/model.ts');
const { Verdicts }: { Verdicts: new (sid: string) => { open(p: number): Promise<{ verdict(o: Op): Promise<string | null>; close(): void }> } } = require('./lib/wire.ts');

let rev = 0;
function wp(id: string, group: string, wpIndex?: number): Op {
  const payload: Record<string, unknown> = { kind: 'Waypoint', class: 'Move', position: [rev, 0, 0], rotation: [0, 0, 0], group };
  if (wpIndex !== undefined) payload.wpIndex = wpIndex;
  const o = makeOp({ clientId: 'c', sessionId: 's', entityId: id, type: 'entity.create', payload, baseRevision: 0 } as MakeOpOpts);
  o.revision = ++rev;
  return o;
}
function del(id: string): Op {
  const o = makeOp({ clientId: 'c', sessionId: 's', entityId: id, type: 'entity.delete', payload: {}, baseRevision: 0 } as MakeOpOpts);
  o.revision = ++rev;
  return o;
}
function route(state: any, group: string): string[] {
  return Object.keys(state.entities)
    .filter((k) => !state.entities[k].deleted && state.entities[k].kind === 'Waypoint' && state.entities[k].group === group)
    .sort((a, b) => state.entities[a].wpIndex - state.entities[b].wpIndex);
}

async function test(port: number): Promise<string> {
  // Validity is the Rust server's answer, op by op: null is an ack, a string the code it refused with.
  const V = await new Verdicts('sess_v_waypoint_order').open(port);
  const validateOp = (o: Op): Promise<string | null> => V.verdict(o);
  // ---- fold: append, insert in the middle, insert at the head, delete, two groups ----
  rev = 0;
  const g1 = 'grp_a', g2 = 'grp_b';
  let st: any = foldOps([wp('w1', g1, 0), wp('w2', g1, 1), wp('w3', g1, 2)]);
  assert.deepStrictEqual(route(st, g1), ['w1', 'w2', 'w3'], 'appends keep creation order');
  st = applyOpToState(st, wp('wm', g1, 1)) as any;
  assert.deepStrictEqual(route(st, g1), ['w1', 'wm', 'w2', 'w3'], 'an insert at index 1 lands in the middle');
  st = applyOpToState(st, wp('wh', g1, 0)) as any;
  assert.deepStrictEqual(route(st, g1), ['wh', 'w1', 'wm', 'w2', 'w3'], 'an insert at 0 lands at the head');
  assert.deepStrictEqual(route(st, g1).map((k) => st.entities[k].wpIndex), [0, 1, 2, 3, 4], 'ranks are dense');
  st = applyOpToState(st, wp('wn', g1)) as any;
  assert.strictEqual(route(st, g1).pop(), 'wn', 'no wpIndex = append');
  st = applyOpToState(st, wp('wbig', g1, 9999)) as any;
  assert.strictEqual(route(st, g1).pop(), 'wbig', 'an index past the end = append');
  st = applyOpToState(st, del('wm')) as any;
  assert.deepStrictEqual(route(st, g1).slice(0, 3), ['wh', 'w1', 'w2'], 'a delete closes the gap');
  assert.deepStrictEqual(route(st, g1).map((k) => st.entities[k].wpIndex), [0, 1, 2, 3, 4, 5], 'ranks stay dense after a delete');
  st = applyOpToState(st, wp('x1', g2, 0)) as any;
  assert.strictEqual(route(st, g1).length, 6, 'another group does not disturb this route');
  assert.deepStrictEqual(route(st, g2), ['x1'], 'each group has its own route');
  st = applyOpToState(st, wp('w1', g1, 0)) as any;
  assert.strictEqual(route(st, g1).filter((k) => k === 'w1').length, 1, 'a re-created waypoint is in the route once');
  assert.deepStrictEqual(route(st, g1).map((k) => st.entities[k].wpIndex), [0, 1, 2, 3, 4, 5], 'and the ranks are still dense');

  // ---- validation ----
  const base = (payload: Record<string, unknown>): Op => makeOp({ clientId: 'c', sessionId: 's', entityId: newEntId(), type: 'entity.create', payload, baseRevision: 0 } as MakeOpOpts);
  const ok = { kind: 'Waypoint', class: 'Move', position: [1, 2, 3], group: g1 };
  assert.strictEqual(await validateOp(base(Object.assign({ wpIndex: 3 }, ok))), null, 'an integer wpIndex is valid');
  assert.strictEqual(await validateOp(base(ok)), null, 'no wpIndex is valid (old clients)');
  for (const bad of [-1, 1.5, 10000, '2', null, [1], { n: 1 }, NaN]) {
    assert.strictEqual(await validateOp(base(Object.assign({ wpIndex: bad }, ok))), 'op-bad-payload', 'wpIndex ' + JSON.stringify(bad) + ' is refused');
  }

  // ---- through the real server: sync.full carries the route rank ----
  const ws = new WsClient();
  await ws.connect(port);
  const sid = 'sess_wp_order';
  ws.send({ v: 1, kind: 'session.create', sessionId: sid, visibility: 'private', name: 'WP', clientId: 'cli_wp', since: 0 } as WsMessage);
  await ws.nextKind('session.state', 5000);
  const send = async (entityId: string, payload: Record<string, unknown>): Promise<WsMessage> => {
    ws.send({ v: 1, kind: 'op.submit', op: makeOp({ clientId: 'cli_wp', sessionId: sid, entityId, type: 'entity.create', payload, baseRevision: 0 } as MakeOpOpts) } as WsMessage);
    for (;;) { const m = await ws.next(5000); if (m.kind === 'op.ack' || m.kind === 'error') return m; }
  };
  const ids = [newEntId(), newEntId(), newEntId()];
  assert.strictEqual((await send(ids[0], Object.assign({}, ok, { wpIndex: 0 }))).kind, 'op.ack');
  assert.strictEqual((await send(ids[1], Object.assign({}, ok, { wpIndex: 1 }))).kind, 'op.ack');
  assert.strictEqual((await send(ids[2], Object.assign({}, ok, { wpIndex: 1 }))).kind, 'op.ack', 'a mid-route insert is accepted');
  assert.strictEqual((await send(newEntId(), Object.assign({}, ok, { wpIndex: -4 }))).kind, 'error', 'a negative index is refused by the server');
  ws.send({ v: 1, kind: 'sync.full', sessionId: sid } as WsMessage);
  const full = await ws.nextKind('sync.full.state', 5000) as WsMessage & { state?: { entities: Record<string, { wpIndex?: number }> } };
  const ents = (full.state && full.state.entities) || {};
  assert.deepStrictEqual([ids[0], ids[2], ids[1]].map((i) => ents[i] && ents[i].wpIndex), [0, 1, 2], 'sync.full carries the route rank (a resync can rebuild the order)');
  ws.close();
  V.close();
  return 'waypoint route order: fold insert/append/delete/two groups, wpIndex validation, sync.full carries the rank OK';
}

module.exports = { test };
