'use strict';
// Eden layers and editor comments as entities (0.6.0, kind "Layer" / "Comment"; the Eden side is
// fn_lcCapture / fn_lcApply and AT290 in the autotest), and the server answers the trace of the
// concurrency scenarios found reading the code:
// - a Layer / Comment create (class "") is a valid op, folded, renamed, moved and deleted like
//   any entity, relayed to a member and held by a late joiner;
// - both kinds stay OUT of the convergence digest and of the heal pages (an older client refuses
//   their class-less create and would otherwise heal forever): the digest of a state with them
//   equals the digest of the same state without them;
// - a heal (sync.digests) for a revision the session never reached is answered resync.required,
//   not a page for another revision the client then drops (third 0.6.0 run: "digests page for
//   rev 0 ignored (heal is at 3)" every 30 s);
// - two editors changing the same entity at once: both ops are acknowledged, both members get
//   both broadcasts, and every fold ends on the op with the higher revision;
// - a burst of 250 creates (a multi-select paste or a composition): every op gets an answer,
//   an ack or a rejection with a code; nothing is dropped silently.
const assert = require('assert');
import type { MakeOpOpts } from './helpers.ts';
import type { Op, WsClientLike, WsMessage } from './lib/types.ts';
const { WsClient, makeOp, newEntId }: {
  WsClient: new () => WsClientLike;
  makeOp(opts: MakeOpOpts): Op;
  newEntId(): string;
} = require('./helpers.ts');
const { applyOpToState, emptyMissionState, digestState, entityDigests }: {
  applyOpToState(s: unknown, op: Op): any;
  emptyMissionState(): any;
  digestState(s: unknown): string;
  entityDigests(s: unknown, off: number, lim: number): { total: number; entries: { id: string; d: string }[] };
} = require('./lib/model.ts');
const { Verdicts }: { Verdicts: new (sid: string) => { open(p: number): Promise<{ verdict(o: Op): Promise<string | null>; close(): void }> } } = require('./lib/wire.ts');

function op(entityId: string, type: string, payload: Record<string, unknown>): Op {
  return makeOp({ clientId: 'c', sessionId: 's', entityId, type, payload, baseRevision: 0 } as MakeOpOpts);
}

async function answer(ws: WsClientLike, ms: number): Promise<WsMessage> {
  const deadline = Date.now() + ms;
  for (;;) {
    const remain = deadline - Date.now();
    if (remain <= 0) throw new Error('no answer');
    const m = await ws.next(remain);
    if (m.kind === 'op.ack' || m.kind === 'op.rejected' || m.kind === 'error') return m;
  }
}

async function submit(ws: WsClientLike, sid: string, clientId: string, entityId: string, type: string, payload: Record<string, unknown>): Promise<WsMessage> {
  ws.send({ v: 1, kind: 'op.submit', op: makeOp({ clientId, sessionId: sid, entityId, type, payload, baseRevision: 0 } as MakeOpOpts) } as WsMessage);
  return answer(ws, 5000);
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
  const V = await new Verdicts('sess_v_layers_comments').open(port);
  const validateOp = (o: Op): Promise<string | null> => V.verdict(o);
  // ---- validation and fold ----
  const layerCreate = { kind: 'Layer', class: '', position: [0, 0, 0], rotation: [0, 0, 0], attrs: { name: 'Base', 'x.visibility': true, 'x.transformation': false } };
  const commentCreate = { kind: 'Comment', class: '', position: [100.5, 200.25, 0], rotation: [0, 0, 0], attrs: { name: 'Note', description: 'Check the bridge' } };
  assert.strictEqual(await validateOp(op('L1', 'entity.create', layerCreate)), null, 'a layer create (class "") is valid');
  assert.strictEqual(await validateOp(op('C1', 'entity.create', commentCreate)), null, 'a comment create is valid');
  assert.strictEqual(await validateOp(op('L1', 'entity.attribute', { key: 'name', value: 'Base 2' })), null, 'a layer rename is valid');
  assert.strictEqual(await validateOp(op('L1', 'entity.attribute', { key: 'x.visibility', value: false })), null, 'a layer visibility change is valid');
  assert.strictEqual(await validateOp(op('C1', 'entity.transform', { position: [1, 2, 0], rotation: [0, 0, 0] })), null, 'a comment move is valid');
  let s = emptyMissionState();
  s = applyOpToState(s, op('O1', 'entity.create', { kind: 'Object', class: 'B_Soldier_F', position: [1, 1, 0], rotation: [0, 0, 0] }));
  const onlyObject = digestState(s);
  const pagesBefore = entityDigests(s, 0, 200);
  s = applyOpToState(s, op('L1', 'entity.create', layerCreate));
  s = applyOpToState(s, op('C1', 'entity.create', commentCreate));
  s = applyOpToState(s, op('L1', 'entity.attribute', { key: 'name', value: 'Base 2' }));
  s = applyOpToState(s, op('C1', 'entity.transform', { position: [1, 2, 0], rotation: [0, 0, 0] }));
  assert.strictEqual(s.entities.L1.kind, 'Layer', 'the fold holds the layer');
  assert.strictEqual(s.entities.L1.attrs.name, 'Base 2', 'the fold holds the rename');
  assert.deepStrictEqual(s.entities.C1.position, [1, 2, 0], 'the fold holds the comment move');
  assert.strictEqual(digestState(s), onlyObject, 'layers and comments are not in the digest');
  const pagesWith = entityDigests(s, 0, 200);
  assert.strictEqual(pagesWith.total, pagesBefore.total, 'nor in the heal pages');
  assert.ok(!pagesWith.entries.some((e) => e.id === 'L1' || e.id === 'C1'), 'no heal entry for a layer or a comment');
  s = applyOpToState(s, op('L1', 'entity.delete', {}));
  assert.ok(!s.entities.L1 || s.entities.L1.deleted, 'a layer delete folds');

  // ---- through the server: relay, late join, delete ----
  const A = new WsClient();
  const B = new WsClient();
  await A.connect(port);
  await B.connect(port);
  const sid = 'sess_lc_060';
  A.send({ v: 1, kind: 'session.create', sessionId: sid, visibility: 'private', name: 'LC', clientId: 'cli_la', since: 0 } as WsMessage);
  await A.nextKind('session.state', 5000);
  B.send({ v: 1, kind: 'session.join', sessionId: sid, name: 'B', clientId: 'cli_lb', since: 0 } as WsMessage);
  await B.nextKind('session.state', 5000);
  const lay = newEntId();
  const com = newEntId();
  const gone = newEntId();
  assert.strictEqual((await submit(A, sid, 'cli_la', lay, 'entity.create', layerCreate)).kind, 'op.ack', 'layer create accepted');
  assert.strictEqual((await submit(A, sid, 'cli_la', com, 'entity.create', commentCreate)).kind, 'op.ack', 'comment create accepted');
  assert.strictEqual((await submit(A, sid, 'cli_la', gone, 'entity.create', Object.assign({}, layerCreate, { attrs: { name: 'Temp' } }))).kind, 'op.ack', 'second layer accepted');
  assert.strictEqual((await submit(A, sid, 'cli_la', lay, 'entity.attribute', { key: 'name', value: 'Assault' })).kind, 'op.ack', 'rename accepted');
  assert.strictEqual((await submit(A, sid, 'cli_la', com, 'entity.attribute', { key: 'description', value: 'Bridge is mined' })).kind, 'op.ack', 'comment edit accepted');
  assert.strictEqual((await submit(A, sid, 'cli_la', gone, 'entity.delete', {})).kind, 'op.ack', 'layer delete accepted');
  const kinds = new Set<string>();
  const dl = Date.now() + 5000;
  while (kinds.size < 2 && Date.now() < dl) {
    const m = await B.next(dl - Date.now()) as WsMessage & { op?: Op };
    if (m.kind === 'op.broadcast' && m.op && m.op.type === 'entity.create') kinds.add(String((m.op.payload as Record<string, unknown>).kind));
  }
  assert.ok(kinds.has('Layer') && kinds.has('Comment'), 'the other member received the layer and the comment');
  const late = await joinFold(port, sid, 'cli_lj');
  assert.strictEqual(late.entities[lay].attrs.name, 'Assault', 'a late joiner holds the renamed layer');
  assert.strictEqual(late.entities[com].attrs.description, 'Bridge is mined', 'a late joiner holds the edited comment');
  assert.ok(!late.entities[gone] || late.entities[gone].deleted, 'a late joiner does not get the deleted layer');

  // ---- undo of a layer rename (the shape fn_undoMyLast sends: undo.inverse around entity.attribute) ----
  const ren = makeOp({ clientId: 'cli_la', sessionId: sid, entityId: lay, type: 'entity.attribute', payload: { key: 'name', value: 'Assault 2' }, baseRevision: 0 } as MakeOpOpts);
  A.send({ v: 1, kind: 'op.submit', op: ren } as WsMessage);
  assert.strictEqual((await answer(A, 3000)).kind, 'op.ack', 'second rename accepted');
  const undoOp = makeOp({ clientId: 'cli_la', sessionId: sid, entityId: lay, type: 'undo.inverse', payload: { undoes: ren.operationId, inverse: { type: 'entity.attribute', payload: { key: 'name', value: 'Assault' } } }, baseRevision: 0 } as MakeOpOpts);
  A.send({ v: 1, kind: 'op.submit', op: undoOp } as WsMessage);
  assert.strictEqual((await answer(A, 3000)).kind, 'op.ack', 'undo of a layer rename accepted');
  const lateU = await joinFold(port, sid, 'cli_lu');
  assert.strictEqual(lateU.entities[lay].attrs.name, 'Assault', 'after the undo a late joiner holds the old layer name');
  const undoDel = makeOp({ clientId: 'cli_lb', sessionId: sid, entityId: lay, type: 'undo.inverse', payload: { undoes: ren.operationId, inverse: { type: 'entity.delete', payload: {} } }, baseRevision: 0 } as MakeOpOpts);
  B.send({ v: 1, kind: 'op.submit', op: undoDel } as WsMessage);
  let undoDenied: WsMessage | null = null;
  const ud = Date.now() + 3000;
  while (!undoDenied && Date.now() < ud) {
    const m = await B.next(ud - Date.now()) as WsMessage & { code?: string };
    if (m.kind === 'error' && m.code === 'op-denied') undoDenied = m;
  }
  assert.ok(undoDenied, 'another member cannot undo the layer rename');

  // ---- heal for a revision the session never reached ----
  B.send({ v: 1, kind: 'sync.digests', sessionId: sid, revision: 999999, offset: 0, limit: 200 } as WsMessage);
  let healAns: WsMessage | null = null;
  const hd = Date.now() + 5000;
  while (!healAns && Date.now() < hd) {
    const m = await B.next(hd - Date.now());
    if (m.kind === 'resync.required' || m.kind === 'sync.digests.page' || (m.kind === 'error' && (m as WsMessage & { code?: string }).code === 'heal-rate-limited')) healAns = m;
  }
  assert.ok(healAns, 'the heal request got an answer');
  assert.strictEqual(healAns!.kind, 'resync.required', 'a heal beyond the head is told to resync, not given a page of another revision');

  // ---- two editors, same entity, same moment ----
  const obj = newEntId();
  assert.strictEqual((await submit(A, sid, 'cli_la', obj, 'entity.create', { kind: 'Object', class: 'B_Soldier_F', position: [0, 0, 0], rotation: [0, 0, 0] })).kind, 'op.ack', 'shared object');
  A.send({ v: 1, kind: 'op.submit', op: makeOp({ clientId: 'cli_la', sessionId: sid, entityId: obj, type: 'entity.transform', payload: { position: [10, 0, 0], rotation: [0, 0, 0] }, baseRevision: 0 } as MakeOpOpts) } as WsMessage);
  B.send({ v: 1, kind: 'op.submit', op: makeOp({ clientId: 'cli_lb', sessionId: sid, entityId: obj, type: 'entity.transform', payload: { position: [20, 0, 0], rotation: [0, 0, 0] }, baseRevision: 0 } as MakeOpOpts) } as WsMessage);
  const ra = await answer(A, 5000) as WsMessage & { revision?: number };
  const rb = await answer(B, 5000) as WsMessage & { revision?: number };
  assert.strictEqual(ra.kind, 'op.ack', 'the first editor is acknowledged');
  assert.strictEqual(rb.kind, 'op.ack', 'the second editor is acknowledged');
  const both = await joinFold(port, sid, 'cli_lk');
  const winner = Number(ra.revision) > Number(rb.revision) ? [10, 0, 0] : [20, 0, 0];
  assert.deepStrictEqual(both.entities[obj].position, winner, 'every fold ends on the op with the higher revision (the order every member applied)');

  // ---- a burst of 250 creates: nothing dropped silently ----
  const N = 250;
  for (let i = 0; i < N; i++) {
    A.send({ v: 1, kind: 'op.submit', op: makeOp({ clientId: 'cli_la', sessionId: sid, entityId: newEntId(), type: 'entity.create', payload: { kind: 'Object', class: 'Land_Wall_F', position: [i, 0, 0], rotation: [0, 0, 0] }, baseRevision: 0 } as MakeOpOpts) } as WsMessage);
  }
  let acks = 0;
  const rejected: string[] = [];
  const bd = Date.now() + 30000;
  while (acks + rejected.length < N && Date.now() < bd) {
    const m = await A.next(bd - Date.now()) as WsMessage & { code?: string; reason?: string };
    if (m.kind === 'op.ack') acks++;
    else if (m.kind === 'op.rejected' || m.kind === 'error') rejected.push(String(m.code || m.reason || m.kind));
  }
  assert.strictEqual(acks + rejected.length, N, `every one of the ${N} ops got an answer (acks ${acks}, rejections ${rejected.length})`);
  assert.ok(rejected.every((c) => c.length > 0), 'a rejected op carries a code the client can show');
  A.close();
  B.close();
  V.close();
  return `layer / comment create, rename, move, delete validated, folded, relayed, late join; undo of a layer rename folded, foreign undo denied; outside the digest and heal pages; heal beyond head -> resync.required; concurrent edits acked and folded by revision; burst of ${N}: ${acks} acked, ${rejected.length} rejected with a code (${[...new Set(rejected)].join(',') || 'none'})`;
}

module.exports = { test };
