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

  A.close(); B.close(); C.close();
  return 'sync: create/move/rotate/attribute/delete + late-join convergence OK';
}

module.exports = { test };
