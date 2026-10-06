'use strict';
// M1 vertical slice: A creates, moves, rotates, deletes; B reproduces; convergence.
const assert = require('assert');
import type { MakeOpOpts } from './helpers.ts';
import type { Op, SimEdenLike } from '../server/src/types.ts';
const { SimEden, makeOp, newEntId, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  makeOp(opts: MakeOpOpts): Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');

async function test(port: number): Promise<string> {
  const A = new SimEden('cli_A', 'sess_m1');
  const B = new SimEden('cli_B', 'sess_m1');
  await A.connect(port);
  await B.connect(port);

  // 1. create
  const ent = newEntId();
  A.local(makeOp({ sessionId: 'sess_m1', entityId: ent, type: 'entity.create',
    payload: { kind: 'Object', class: 'B_Soldier_F', position: [10, 20, 0], rotation: [0, 0, 0] } }));
  await A.waitForRevision(1); await B.waitForRevision(1);
  assert.strictEqual(A.stateKey(), B.stateKey(), 'converge after create');

  // 2. move
  A.local(makeOp({ sessionId: 'sess_m1', entityId: ent, type: 'entity.transform',
    payload: { position: [100, 200, 0] } }));
  await A.waitForRevision(2); await B.waitForRevision(2);
  assert.strictEqual(A.stateKey(), B.stateKey(), 'converge after move');

  // 3. rotate
  A.local(makeOp({ sessionId: 'sess_m1', entityId: ent, type: 'entity.transform',
    payload: { rotation: [0, 0, 90] } }));
  await A.waitForRevision(3); await B.waitForRevision(3);
  assert.strictEqual(A.stateKey(), B.stateKey(), 'converge after rotate');

  // 4. attribute
  A.local(makeOp({ sessionId: 'sess_m1', entityId: ent, type: 'entity.attribute',
    payload: { key: 'name', value: 'Alpha-1' } }));
  await A.waitForRevision(4); await B.waitForRevision(4);
  assert.strictEqual(A.stateKey(), B.stateKey(), 'converge after attribute');

  // 5. delete
  A.local(makeOp({ sessionId: 'sess_m1', entityId: ent, type: 'entity.delete', payload: {} }));
  await A.waitForRevision(5); await B.waitForRevision(5);
  assert.strictEqual(A.stateKey(), B.stateKey(), 'converge after delete');
  assert.strictEqual(B.state.entities[ent].deleted, true, 'B sees deletion');

  // 3-client fan-out: C joins late, must converge via snapshot+ops
  const C = new SimEden('cli_C', 'sess_m1');
  await C.connect(port);
  await C.waitForRevision(5);
  assert.strictEqual(C.stateKey(), A.stateKey(), 'late joiner converges');

  // 6. coverage kinds: connections, type change, mission attributes (3 clients)
  // Fresh session with three clients joined at revision 0 (a snapshot-joined
  // SimEden has no seq watermark, which would gap-buffer every later op).
  A.close(); B.close(); C.close();
  {
  const sid = 'sess_cov';
  const A = new SimEden('cli_A', sid);
  const B = new SimEden('cli_B', sid);
  const C = new SimEden('cli_C', sid);
  await A.connect(port); await B.connect(port); await C.connect(port);
  const e1 = newEntId(); const e2 = newEntId();
  const send = async (A_: typeof A, o: Op, rev: number): Promise<void> => {
    A_.local(o); await A.waitForRevision(rev); await B.waitForRevision(rev); await C.waitForRevision(rev);
  };
  await send(A, makeOp({ sessionId: sid, entityId: e1, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [1, 1, 0], rotation: [0, 0, 0] } }), 1);
  await send(A, makeOp({ sessionId: sid, entityId: e2, type: 'entity.create', payload: { kind: 'Logic', class: 'Module_F', position: [2, 2, 0], rotation: [0, 0, 0] } }), 2);
  for (const conn of ['Sync', 'Group', 'TriggerOwner', 'WaypointActivation', 'RandomStart']) {
    const pl = { connection: conn, from: e1, to: e2 };
    const before = (A.state.connections || []).length;
    await send(A, makeOp({ sessionId: sid, entityId: 'connection', type: 'connection.add', payload: pl }), A.lastApplied + 1);
    assert.strictEqual((B.state.connections || []).length, before + 1, conn + ' link folded on B');
    assert.strictEqual(A.stateKey(), C.stateKey(), 'converge after link ' + conn);
  }
  // duplicate add is idempotent, then every link unlinks cleanly
  await send(A, makeOp({ sessionId: sid, entityId: 'connection', type: 'connection.add', payload: { connection: 'Sync', from: e1, to: e2 } }), A.lastApplied + 1);
  assert.strictEqual((C.state.connections || []).length, 5, 'duplicate link not folded twice');
  for (const conn of ['Sync', 'Group', 'TriggerOwner', 'WaypointActivation', 'RandomStart']) {
    await send(B, makeOp({ sessionId: sid, entityId: 'connection', type: 'connection.remove', payload: { connection: conn, from: e1, to: e2 } }), A.lastApplied + 1);
  }
  assert.strictEqual((A.state.connections || []).length, 0, 'all links removed');
  assert.strictEqual(A.stateKey(), C.stateKey(), 'converge after unlink');
  // entity.type + mission attribute
  await send(A, makeOp({ sessionId: sid, entityId: e1, type: 'entity.type', payload: { objectType: 'O_Soldier_F' } }), A.lastApplied + 1);
  assert.strictEqual(C.state.entities[e1].objectType, 'O_Soldier_F', 'type change folded');
  await send(C, makeOp({ sessionId: sid, entityId: 'mission', type: 'mission.attribute', payload: { section: 'Intel', key: 'briefingName', value: 'Op Test' } }), A.lastApplied + 1);
  assert.strictEqual(B.state.mission['Intel.briefingName'], 'Op Test', 'mission attribute folded');
  assert.strictEqual(A.stateKey(), B.stateKey(), 'converge after mission attribute');
  // invalid payloads are refused, state untouched
  const rev0 = A.lastApplied;
  A.local(makeOp({ sessionId: sid, entityId: 'connection', type: 'connection.add', payload: { connection: 'Sync', from: e1, to: e1 } }));
  A.local(makeOp({ sessionId: sid, entityId: 'mission', type: 'mission.attribute', payload: { section: 'Intel', key: 'x', value: { a: 1 } } }));
  A.local(makeOp({ sessionId: sid, entityId: e1, type: 'entity.type', payload: {} }));
  await sleep(300);
  assert.strictEqual(A.lastApplied, rev0, 'invalid coverage ops not applied');

  A.close(); B.close(); C.close();
  }
  // 7. groups, waypoints, markers, triggers: identity, membership links,
  // extension attributes (x.*), digest exclusion, bounded payloads (3 clients).
  {
  const sid = 'sess_ext';
  const { digestState } = require('../server/src/snapshots.ts');
  const A = new SimEden('cli_A', sid);
  const B = new SimEden('cli_B', sid);
  const C = new SimEden('cli_C', sid);
  await A.connect(port); await B.connect(port); await C.connect(port);
  const send = async (A_: typeof A, o: Op, rev: number): Promise<void> => {
    A_.local(o); await A.waitForRevision(rev); await B.waitForRevision(rev); await C.waitForRevision(rev);
  };
  const nx = (): number => A.lastApplied + 1;
  const unit = newEntId(); const grp = newEntId(); const wp = newEntId(); const mk = newEntId(); const trg = newEntId();
  await send(A, makeOp({ sessionId: sid, entityId: unit, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [5, 5, 0], rotation: [0, 0, 0] } }), nx());
  await send(A, makeOp({ sessionId: sid, entityId: grp, type: 'entity.create', payload: { kind: 'Group', class: 'WEST', position: [0, 0, 0], rotation: [0, 0, 0], attrs: { 'x.groupID': 'Alpha 1-1', 'x.formation': 'LINE' } } }), nx());
  await send(A, makeOp({ sessionId: sid, entityId: 'connection', type: 'connection.add', payload: { connection: 'Group', from: unit, to: grp } }), nx());
  assert.strictEqual(C.state.entities[grp].kind, 'Group', 'group folded as a Group');
  assert.strictEqual(C.state.entities[grp].class, 'WEST', 'group side kept as class');
  assert.strictEqual(C.state.entities[grp].attrs!['x.groupID'], 'Alpha 1-1', 'group attribute folded');
  assert.strictEqual((B.state.connections || []).length, 1, 'membership link folded');
  await send(A, makeOp({ sessionId: sid, entityId: wp, type: 'entity.create', payload: { kind: 'Waypoint', class: 'Move', position: [50, 60, 0], rotation: [0, 0, 0], attrs: { 'x.completionRadius': 20, 'x.timeout': [0, 5, 10], 'x.condition': 'true' } } }), nx());
  await send(A, makeOp({ sessionId: sid, entityId: 'connection', type: 'connection.add', payload: { connection: 'Group', from: wp, to: grp } }), nx());
  await send(B, makeOp({ sessionId: sid, entityId: mk, type: 'entity.create', payload: { kind: 'Marker', class: 'mil_dot', position: [70, 80, 0], rotation: [0, 0, 45], attrs: { 'x.text': 'Rally', 'x.markerName': 'rally_1', 'x.size2': [1, 1] } } }), nx());
  await send(C, makeOp({ sessionId: sid, entityId: trg, type: 'entity.create', payload: { kind: 'Trigger', class: 'EmptyDetector', position: [90, 90, 0], rotation: [0, 0, 0], attrs: { 'x.size2': [50, 50], 'x.IsRectangle': true, 'x.onActivation': 'hint "x"' } } }), nx());
  assert.strictEqual(A.stateKey(), B.stateKey(), 'A and B converge on the new kinds');
  assert.strictEqual(B.stateKey(), C.stateKey(), 'B and C converge on the new kinds');
  assert.strictEqual(A.state.entities[wp].kind, 'Waypoint', 'waypoint kind folded');
  assert.strictEqual(A.state.entities[mk].kind, 'Marker', 'marker kind folded');
  assert.strictEqual(A.state.entities[trg].kind, 'Trigger', 'trigger kind folded');
  assert.strictEqual((A.state.connections || []).length, 2, 'two Group links (a unit and a waypoint)');

  // Moves, an extension attribute, a rename: still convergent.
  await send(A, makeOp({ sessionId: sid, entityId: mk, type: 'entity.transform', payload: { position: [71, 81, 0], rotation: [0, 0, 90] } }), nx());
  await send(B, makeOp({ sessionId: sid, entityId: mk, type: 'entity.attribute', payload: { key: 'x.text', value: 'Fallback' } }), nx());
  await send(C, makeOp({ sessionId: sid, entityId: wp, type: 'entity.attribute', payload: { key: 'x.completionRadius', value: 35 } }), nx());
  assert.strictEqual(A.state.entities[mk].attrs!['x.text'], 'Fallback', 'marker text folded');
  assert.strictEqual(C.state.entities[wp].attrs!['x.completionRadius'], 35, 'waypoint radius folded');
  assert.strictEqual(A.stateKey(), C.stateKey(), 'converge after extension attribute ops');

  // The digest covers kind/class/position/rotation/links, NOT x.* attributes.
  const d0 = digestState(A.state);
  await send(A, makeOp({ sessionId: sid, entityId: mk, type: 'entity.attribute', payload: { key: 'x.text', value: 'Again' } }), nx());
  assert.strictEqual(digestState(A.state), d0, 'an x.* attribute does not change the digest');
  await send(A, makeOp({ sessionId: sid, entityId: mk, type: 'entity.transform', payload: { position: [72, 81, 0] } }), nx());
  assert.notStrictEqual(digestState(A.state), d0, 'a position change does');
  const d1 = digestState(A.state);
  await send(A, makeOp({ sessionId: sid, entityId: 'connection', type: 'connection.remove', payload: { connection: 'Group', from: wp, to: grp } }), nx());
  assert.notStrictEqual(digestState(A.state), d1, 'a membership change does');

  // Bounded payloads: nested values, bad keys, oversized lists are refused.
  const rev0 = A.lastApplied;
  // Sent from a throwaway client: SimEden.local applies optimistically, so the
  // refused ops would otherwise dirty the local copy that the final compare uses.
  const X = new SimEden('cli_X', sid);
  await X.connect(port);
  X.local(makeOp({ sessionId: sid, entityId: mk, type: 'entity.attribute', payload: { key: 'x.text', value: { nested: 1 } } }));
  X.local(makeOp({ sessionId: sid, entityId: mk, type: 'entity.attribute', payload: { key: 'x.bad key!', value: 'a' } }));
  X.local(makeOp({ sessionId: sid, entityId: mk, type: 'entity.attribute', payload: { key: 'x.size2', value: [1, 2, 3, 4, 5, 6, 7, 8, 9] } }));
  X.local(makeOp({ sessionId: sid, entityId: newEntId(), type: 'entity.create', payload: { kind: 'Marker', class: 'mil_dot', position: [0, 0, 0], attrs: { 'x.text': [[1]] } } }));
  X.local(makeOp({ sessionId: sid, entityId: newEntId(), type: 'entity.create', payload: { kind: 'Group', class: 'WEST', attrs: { ['x.' + 'k'.repeat(60)]: 'a' } } }));
  await sleep(300);
  assert.strictEqual(A.lastApplied, rev0, 'invalid extension payloads not applied');
  assert.strictEqual(B.lastApplied, rev0, 'and no peer saw them');
  X.close();

  // Delete of a group and a waypoint, then a late joiner converges on all of it.
  await send(A, makeOp({ sessionId: sid, entityId: wp, type: 'entity.delete', payload: {} }), nx());
  await send(A, makeOp({ sessionId: sid, entityId: grp, type: 'entity.delete', payload: {} }), nx());
  assert.strictEqual(B.state.entities[grp].deleted, true, 'group deletion folded');
  const D = new SimEden('cli_D', sid);
  await D.connect(port);
  await D.waitForRevision(A.lastApplied);
  assert.strictEqual(D.stateKey(), A.stateKey(), 'late joiner converges on groups, waypoints, markers, triggers');
  A.close(); B.close(); C.close(); D.close();
  }
  // 7. batches: one user action = several ops sharing `batch`; undo inverts ALL
  // of them (one undo.inverse per op, last first, under a new batch id).
  {
  const sid = 'sess_batch';
  const A = new SimEden('cli_A', sid);
  const B = new SimEden('cli_B', sid);
  await A.connect(port); await B.connect(port);
  const unit = newEntId(); const grp = newEntId();
  const b1 = 'bt_one';
  const withBatch = (o: Op, b: string): Op => { o.batch = b; return o; };
  const send = async (o: Op): Promise<void> => {
    A.local(o); const r = A.lastApplied + 1; await A.waitForRevision(r); await B.waitForRevision(r);
  };
  const o1 = withBatch(makeOp({ sessionId: sid, entityId: unit, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [5, 5, 0], rotation: [0, 0, 0] } }), b1);
  const o2 = withBatch(makeOp({ sessionId: sid, entityId: grp, type: 'entity.create', payload: { kind: 'Group', class: 'WEST' } }), b1);
  const o3 = withBatch(makeOp({ sessionId: sid, entityId: 'connection', type: 'connection.add', payload: { connection: 'Group', from: unit, to: grp } }), b1);
  await send(o1); await send(o2); await send(o3);
  assert.strictEqual(B.state.entities[unit].deleted !== true, true, 'unit exists on B');
  assert.strictEqual((B.state.connections || []).length, 1, 'link exists on B');
  assert.deepStrictEqual(B.allOps.map((o) => o.batch), [b1, b1, b1], 'batch relayed untouched on every op');
  // The undo of the whole batch: inverses in reverse order, one new batch id.
  const b2 = 'bt_two';
  const inv = (target: Op, inner: Op['payload'] & object, type: string): Op =>
    withBatch(makeOp({ sessionId: sid, entityId: target.entityId, type: 'undo.inverse', payload: { undoes: target.operationId, inverse: { type, payload: inner } } }), b2);
  await send(inv(o3, { connection: 'Group', from: unit, to: grp }, 'connection.remove'));
  await send(inv(o2, {}, 'entity.delete'));
  await send(inv(o1, {}, 'entity.delete'));
  assert.strictEqual(B.state.entities[unit].deleted, true, 'unit undone on B');
  assert.strictEqual(B.state.entities[grp].deleted, true, 'group undone on B');
  assert.strictEqual((B.state.connections || []).length, 0, 'link undone on B');
  assert.deepStrictEqual(B.allOps.slice(3).map((o) => o.batch), [b2, b2, b2], 'inverse batch relayed');
  assert.strictEqual(A.stateKey(), B.stateKey(), 'converge after a multi-op undo');
  // Redo = the same three ops again, in order, same uuids, one more batch id.
  const b3 = 'bt_three';
  for (const o of [o1, o2, o3]) await send(withBatch(makeOp({ sessionId: sid, entityId: o.entityId, type: o.type, payload: o.payload as Record<string, unknown> }), b3));
  assert.strictEqual(B.state.entities[unit].deleted !== true, true, 'unit redone with its uuid');
  assert.strictEqual((B.state.connections || []).length, 1, 'link redone');
  assert.strictEqual(A.stateKey(), B.stateKey(), 'converge after redo');
  // A bad batch tag is refused and changes nothing.
  const rv = A.lastApplied;
  const X = new SimEden('cli_X', sid);
  await X.connect(port);
  X.local(withBatch(makeOp({ sessionId: sid, entityId: unit, type: 'entity.transform', payload: { position: [1, 1, 0] } }), 'x'.repeat(65)));
  X.local(withBatch(makeOp({ sessionId: sid, entityId: unit, type: 'entity.transform', payload: { position: [1, 1, 0] } }), ''));
  X.local(withBatch(makeOp({ sessionId: sid, entityId: unit, type: 'entity.transform', payload: { position: [1, 1, 0] } }), 'a\nb'));
  await sleep(300);
  assert.strictEqual(A.lastApplied, rv, 'oversized, empty and control-character batch ids refused');
  X.close(); A.close(); B.close();
  }
  return 'sync: create/move/rotate/attribute/delete + late-join + connections/type/mission + group/waypoint/marker/trigger convergence + multi-op undo/redo batch OK';
}

module.exports = { test };
