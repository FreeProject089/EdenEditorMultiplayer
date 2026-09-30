'use strict';
// Echo-loop freedom: own broadcasts never re-applied; duplicate operationIds dropped.
const assert = require('assert');
import type { MakeOpOpts } from './helpers.ts';
import type { Op, SimEdenLike, WsClientLike } from '../server/src/types.ts';
const { SimEden, WsClient, makeOp, newEntId, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  WsClient: new () => WsClientLike;
  makeOp(opts: MakeOpOpts): Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');

async function test(port: number): Promise<string> {
  const A = new SimEden('cli_A', 'sess_echo');
  const B = new SimEden('cli_B', 'sess_echo');
  await A.connect(port);
  await B.connect(port);

  const ent = newEntId();
  const op = makeOp({ sessionId: 'sess_echo', entityId: ent, type: 'entity.create',
    payload: { kind: 'Object', class: 'B_Soldier_F', position: [1, 2, 0] } });
  const before = B.appliedRemote;
  A.local(op);
  await A.waitForRevision(1); await B.waitForRevision(1);

  // Loop-freedom: own broadcast is an idempotent ordered re-apply (never a
  // re-emission); peer applies exactly once; no new submissions are caused by
  // inbound broadcasts (emitted stays 1 on both sides).
  assert.strictEqual(A.appliedRemote, 0, 'originator never counts own echo as remote');
  assert.strictEqual(A.appliedOwn, 1, 'originator ordered re-apply of own op is idempotent');
  assert.strictEqual(B.appliedRemote, before + 1, 'peer applies once');
  await sleep(200);
  assert.strictEqual(A.emitted, 1, 'no re-emission from own broadcast (A)');
  assert.strictEqual(B.emitted, 0, 'no re-emission from remote broadcast (B)');

  // Duplicate submit (same operationId) → server dedupes, no new revision.
  // A THIRD client sends it: re-joining as 'cli_A' would now be refused (that
  // clientId is live and owned by A's resume token), which is the point.
  const raw = new WsClient();
  await raw.connect(port);
  raw.send({ v: 1, kind: 'session.join', sessionId: 'sess_echo', clientId: 'cli_dup', name: 'x', since: 0 });
  await raw.nextKind('session.state');
  raw.send({ v: 1, kind: 'op.submit', op }); // same op object, revision 0
  const ack = await raw.nextKind('op.ack');
  assert.strictEqual(ack.duplicate, true, 'duplicate flagged');
  assert.strictEqual(ack.revision, 1, 'duplicate maps to original revision');
  await sleep(200);
  assert.strictEqual(A.lastApplied, 1, 'no new revision from duplicate');
  assert.strictEqual(B.lastApplied, 1, 'peer unaffected by duplicate');
  raw.close(); A.close(); B.close();
  return 'echo-loop: self-ack skip + operationId dedupe OK';
}

module.exports = { test };
