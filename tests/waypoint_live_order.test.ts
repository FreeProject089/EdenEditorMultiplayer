'use strict';
// Live waypoint order. The server replaces the `wpIndex` an author sends with the rank its own
// fold gives the waypoint at that revision (stampWaypointRank), so every client applies the rank the
// server decided: two authors inserting at the same index at the same time, an own echo, a late joiner
// replaying the tail. A waypoint can also be moved inside its route with entity.transform { wpIndex }.
// Everything additive: an old client ignores wpIndex on a transform and the op still folds.
const assert = require('assert');
import type { MakeOpOpts } from './helpers.ts';
import type { Op, SessionState, WsClientLike, WsMessage } from './lib/types.ts';
const { WsClient, makeOp, newEntId }: {
  WsClient: new () => WsClientLike;
  makeOp(opts: MakeOpOpts): Op;
  newEntId(): string;
} = require('./helpers.ts');
const { applyOpToState, foldOps, emptyMissionState }: {
  applyOpToState(s: unknown, op: Op): unknown;
  foldOps(ops: Op[]): any;
  emptyMissionState(): any;
} = require('./lib/model.ts');
const { Verdicts }: { Verdicts: new (sid: string, cid?: string) => { open(port: number): Promise<any>; verdict(o: Op): Promise<string | null>; close(): void } } = require('./lib/wire.ts');

/** One session on the server under test: an author that submits, and an observer whose op.broadcast
 *  copies are the ops as the server stored them (the stamp included). `ops` is that log, in order. */
class Route {
  sid: string; A: WsClientLike; B: WsClientLike; ops: Op[] = []; rev = 0;
  constructor(sid: string) { this.sid = sid; this.A = new WsClient(); this.B = new WsClient(); }
  async open(port: number): Promise<this> {
    await this.A.connect(port); await this.B.connect(port);
    this.A.send({ v: 1, kind: 'session.create', sessionId: this.sid, visibility: 'private', name: 'WP', clientId: 'c', since: 0 } as WsMessage);
    await this.A.nextKind('session.state', 5000);
    this.B.send({ v: 1, kind: 'session.join', sessionId: this.sid, name: 'obs', clientId: 'c_obs', since: 0 } as WsMessage);
    await this.B.nextKind('session.state', 5000);
    return this;
  }
  /** Submit as the author; resolve the op the server stored, as the observer received it. */
  async submit(o: Op): Promise<Op> {
    o.sessionId = this.sid; o.clientId = 'c'; o.baseRevision = this.rev;
    this.A.send({ v: 1, kind: 'op.submit', op: o } as WsMessage);
    for (;;) {
      const m = await this.A.next(5000);
      if (m.kind === 'op.ack') break;
      if (m.kind === 'error' || m.kind === 'op.rejected') assert.fail('submit ' + o.type + ' ' + o.entityId + ': ' + JSON.stringify(m));
    }
    for (;;) {
      const m = await this.B.next(5000);
      if (m.kind !== 'op.broadcast') continue;
      const bo = (m as unknown as { op: Op }).op;
      if (bo.operationId !== o.operationId) continue;
      this.ops.push(bo); this.rev = Math.max(this.rev, bo.revision);
      return bo;
    }
  }
  close(): void { this.A.close(); this.B.close(); }
}

function wpOp(id: string, group: string, wpIndex?: number, extra?: Record<string, unknown>): Op {
  const payload: Record<string, unknown> = Object.assign({ kind: 'Waypoint', class: 'Move', position: [1, 2, 3], rotation: [0, 0, 0], group }, extra || {});
  if (wpIndex !== undefined) payload.wpIndex = wpIndex;
  return makeOp({ clientId: 'c', sessionId: 's', entityId: id, type: 'entity.create', payload, baseRevision: 0 } as MakeOpOpts);
}
function moveOp(id: string, wpIndex: unknown, extra?: Record<string, unknown>): Op {
  return makeOp({ clientId: 'c', sessionId: 's', entityId: id, type: 'entity.transform', payload: Object.assign({ wpIndex }, extra || {}), baseRevision: 0 } as MakeOpOpts);
}
function delOp(id: string): Op {
  return makeOp({ clientId: 'c', sessionId: 's', entityId: id, type: 'entity.delete', payload: {}, baseRevision: 0 } as MakeOpOpts);
}
function route(state: any, group: string): string[] {
  return Object.keys(state.entities)
    .filter((k) => !state.entities[k].deleted && state.entities[k].kind === 'Waypoint' && state.entities[k].group === group)
    .sort((a, b) => state.entities[a].wpIndex - state.entities[b].wpIndex);
}
function rankOf(o: Op): number { return ((o.payload as Record<string, unknown>).wpIndex as number); }

async function test(port: number): Promise<string> {
  // ---- the stamp replaces the author's guess by the folded rank (one author, the server's stored ops) ----
  const s = await new Route('sess_wp_stamp').open(port);
  const submit = (_: unknown, o: Op): Promise<Op> => s.submit(o);
  const g = 'grp_1';
  assert.strictEqual(rankOf(await submit(s, wpOp('wa', g, 0))), 0);
  assert.strictEqual(rankOf(await submit(s, wpOp('wb', g, 1))), 1);
  assert.strictEqual(rankOf(await submit(s, wpOp('wc', g))), 2, 'no wpIndex = append, and the append rank is stamped');
  assert.strictEqual(rankOf(await submit(s, wpOp('wd', g, 1))), 1, 'a mid-route insert keeps its rank');
  assert.strictEqual(rankOf(await submit(s, wpOp('we', g, 1))), 1, 'a second insert at the same index (the concurrent case) is placed at 1 and pushes the first one');
  assert.deepStrictEqual(route(foldOps(s.ops), g), ['wa', 'we', 'wd', 'wb', 'wc'], 'the fold is the route every client must show');
  assert.strictEqual(rankOf(await submit(s, wpOp('wf', g, 9999))), 5, 'an index past the end is stamped as the real rank (the end)');
  assert.strictEqual(rankOf(await submit(s, wpOp('wh', 'grp_2', 3))), 0, 'another group has its own route');
  // reorder
  assert.strictEqual(rankOf(await submit(s, moveOp('wf', 0))), 0, 'a reorder to the head is stamped');
  assert.deepStrictEqual(route(foldOps(s.ops), g), ['wf', 'wa', 'we', 'wd', 'wb', 'wc'], 'the reordered route');
  assert.strictEqual(rankOf(await submit(s, moveOp('wf', 5))), 5, 'a reorder to the end');
  assert.strictEqual(rankOf(await submit(s, moveOp('wa', 50))), 5, 'a reorder past the end lands last and the stamp says so');
  assert.deepStrictEqual(route(foldOps(s.ops), g), ['we', 'wd', 'wb', 'wc', 'wf', 'wa']);
  // a transform without wpIndex is not touched
  const plain = await submit(s, makeOp({ clientId: 'c', sessionId: 's', entityId: 'wa', type: 'entity.transform', payload: { position: [9, 9, 9] }, baseRevision: 0 } as MakeOpOpts));
  assert.strictEqual((plain.payload as Record<string, unknown>).wpIndex, undefined, 'a plain transform carries no rank');
  assert.deepStrictEqual(route(foldOps(s.ops), g).length, 6);
  // reorder + position in one op (an old client sends position; a new one may add the rank)
  const both = await submit(s, moveOp('we', 2, { position: [4, 4, 4] }));
  assert.strictEqual(rankOf(both), 2);
  assert.deepStrictEqual((both.payload as Record<string, unknown>).position, [4, 4, 4]);
  // delete closes the gap and the next insert sees the closed route
  const delD = await submit(s, delOp('wd'));
  assert.strictEqual(rankOf(await submit(s, wpOp('wi', g, 2))), 2, 'after a delete the ranks are dense again');
  assert.deepStrictEqual(route(foldOps(s.ops), g).map((k) => foldOps(s.ops).entities[k].wpIndex), [0, 1, 2, 3, 4, 5], 'dense after delete + insert');
  // a non-waypoint create is never stamped
  const obj = await submit(s, makeOp({ clientId: 'c', sessionId: 's', entityId: 'wo1', type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [0, 0, 0], group: g, wpIndex: 3 }, baseRevision: 0 } as MakeOpOpts));
  assert.strictEqual(rankOf(obj), 3, 'an object keeps whatever it sent (wpIndex has no meaning there)');
  // undo.inverse that re-creates a deleted waypoint is stamped inside the wrapper
  const wrap = makeOp({ clientId: 'c', sessionId: 's', entityId: 'wd', type: 'undo.inverse', payload: { undoes: delD.operationId, inverse: { type: 'entity.create', payload: { kind: 'Waypoint', class: 'Move', position: [0, 0, 0], group: g, wpIndex: 1 } } }, baseRevision: 0 } as MakeOpOpts);
  const wr = await submit(s, wrap);
  const inner = (wr.payload as { inverse: { payload: { wpIndex: number } } }).inverse.payload;
  assert.strictEqual(inner.wpIndex, 1, 'the undo of a waypoint delete puts it back at its place');
  assert.deepStrictEqual(route(foldOps(s.ops), g).indexOf('wd'), 1);
  s.close();
  // Not reached through the wire here (known gap, no Rust unit test either): a reorder of a waypoint the server
  // never saw, ranking against a compacted snapshot, an op on an unknown branch, and the bound on the log scan
  // (server-rs snapshots::stamp_waypoint_rank).

  // ---- validation of the reorder field ----
  const V = await new Verdicts('sess_wp_valid').open(port);
  const validateOp = (o: Op): Promise<string | null> => V.verdict(o);
  const mk = (payload: Record<string, unknown>): Op => makeOp({ clientId: 'c', sessionId: 's', entityId: newEntId(), type: 'entity.transform', payload, baseRevision: 0 } as MakeOpOpts);
  assert.notStrictEqual(await validateOp(mk({ wpIndex: 3 })), 'op-bad-payload', 'an integer wpIndex on a transform is valid');
  assert.notStrictEqual(await validateOp(mk({ wpIndex: 0, position: [1, 2, 3] })), 'op-bad-payload', 'with a position too');
  for (const bad of [-1, 1.5, 10000, '2', null, [1], { n: 1 }, true]) {
    assert.strictEqual(await validateOp(mk({ wpIndex: bad })), 'op-bad-payload', 'transform wpIndex ' + JSON.stringify(bad) + ' is refused');
  }
  // the wrapper's inner transform is validated the same way
  const wbad = makeOp({ clientId: 'c', sessionId: 's', entityId: newEntId(), type: 'undo.inverse', payload: { inverse: { type: 'entity.transform', payload: { wpIndex: -2 } } }, baseRevision: 0 } as MakeOpOpts);
  assert.strictEqual(await validateOp(wbad), 'op-bad-payload', 'a wrapped bad wpIndex is refused');
  V.close();

  // ---- through the real server: two clients, a concurrent insert, a late joiner ----
  const A = new WsClient();
  const B = new WsClient();
  await A.connect(port);
  await B.connect(port);
  const sid = 'sess_wp_live_order';
  A.send({ v: 1, kind: 'session.create', sessionId: sid, visibility: 'private', name: 'WPL', clientId: 'cli_a', since: 0 } as WsMessage);
  await A.nextKind('session.state', 5000);
  B.send({ v: 1, kind: 'session.join', sessionId: sid, name: 'B', clientId: 'cli_b', since: 0 } as WsMessage);
  await B.nextKind('session.state', 5000);
  const grp = 'grp_live';
  const bcast = new Map<string, Op>();
  const sendOp = async (c: WsClientLike, cid: string, entityId: string, type: string, payload: Record<string, unknown>): Promise<WsMessage> => {
    c.send({ v: 1, kind: 'op.submit', op: makeOp({ clientId: cid, sessionId: sid, entityId, type, payload, baseRevision: 0 } as MakeOpOpts) } as WsMessage);
    for (;;) {
      const m = await c.next(5000);
      if (m.kind === 'op.broadcast') { const bo = (m as unknown as { op: Op }).op; bcast.set(bo.operationId, bo); }
      if (m.kind === 'op.ack' || m.kind === 'error' || m.kind === 'op.rejected') return m;
    }
  };
  const ids = [newEntId(), newEntId(), newEntId(), newEntId()];
  const base = { kind: 'Waypoint', class: 'Move', position: [1, 1, 0], group: grp };
  assert.strictEqual((await sendOp(A, 'cli_a', ids[0], 'entity.create', Object.assign({ wpIndex: 0 }, base))).kind, 'op.ack');
  assert.strictEqual((await sendOp(A, 'cli_a', ids[1], 'entity.create', Object.assign({ wpIndex: 1 }, base))).kind, 'op.ack');
  // both insert at 1 "at the same time": the server orders them
  assert.strictEqual((await sendOp(A, 'cli_a', ids[2], 'entity.create', Object.assign({ wpIndex: 1 }, base))).kind, 'op.ack');
  assert.strictEqual((await sendOp(B, 'cli_b', ids[3], 'entity.create', Object.assign({ wpIndex: 1 }, base))).kind, 'op.ack');
  assert.strictEqual((await sendOp(B, 'cli_b', ids[0], 'entity.transform', { wpIndex: 4 })).kind, 'op.ack', 'a reorder is accepted');
  assert.strictEqual((await sendOp(B, 'cli_b', newEntId(), 'entity.transform', { wpIndex: -1 })).kind, 'error', 'a bad wpIndex is refused by the server');
  // a late joiner replays the tail: the stored ops carry the ranks the server decided
  const J = new WsClient();
  await J.connect(port);
  J.send({ v: 1, kind: 'session.join', sessionId: sid, name: 'J', clientId: 'cli_j', since: 0 } as WsMessage);
  const js = await J.nextKind('session.state', 5000) as WsMessage & { ops?: Op[]; snapshot?: { state: unknown } };
  const seen: Record<string, number[]> = {};
  for (const op of bcast.values()) {
    const wi = (op.payload as Record<string, unknown>).wpIndex;
    if (typeof wi === 'number') (seen[op.entityId] = seen[op.entityId] || []).push(wi);
  }
  assert.deepStrictEqual(seen[ids[3]], [1], 'the second insert at 1 was ranked 1 too: it goes before the first (server order), so a peer applying ranks ends with the server route');
  assert.deepStrictEqual(seen[ids[0]], [0, 3], 'the first waypoint: created at 0, then moved to the end (4 asked, the route has 4, so rank 3)');
  let st: unknown = (js.snapshot && js.snapshot.state) ? js.snapshot.state : emptyMissionState();
  for (const op of (js.ops || [])) st = applyOpToState(st, op);
  assert.deepStrictEqual(route(st, grp), [ids[3], ids[2], ids[1], ids[0]], 'the route a joiner rebuilds');
  assert.deepStrictEqual(route(st, grp).map((k: string) => (st as any).entities[k].wpIndex), [0, 1, 2, 3], 'dense ranks for the joiner');
  J.close();
  A.close();
  B.close();
  void ({} as SessionState);
  return 'live waypoint order: stamped rank (insert, concurrent insert, reorder, delete, undo wrapper), validation, two clients + late joiner OK';
}

module.exports = { test };
