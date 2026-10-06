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
  return 'sync: create/move/rotate/attribute/delete + late-join + connections/type/mission convergence OK';
}

module.exports = { test };
