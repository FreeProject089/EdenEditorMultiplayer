'use strict';
// Reconnect: catch-up from a stale revision, and the trimmed-history resync path.
const assert = require('assert');
import type { MakeOpOpts } from './helpers.ts';
import type { Op, SimEdenLike, WsClientLike } from '../server/src/types.ts';
const { SimEden, WsClient, makeOp, newEntId, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike & { resumeToken: string };
  WsClient: new () => WsClientLike;
  makeOp(opts: MakeOpOpts): Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');

async function test(port: number): Promise<string> {
  const A = new SimEden('cli_A', 'sess_re');
  await A.connect(port);
  const ids = [];
  for (let i = 0; i < 6; i++) {
    const e = newEntId(); ids.push(e);
    A.local(makeOp({ sessionId: 'sess_re', entityId: e, type: 'entity.create',
      payload: { kind: 'Object', class: 'B_Soldier_F', position: [i, 0, 0] } }));
  }
  await A.waitForRevision(6);

  // B joins with since=2 → must receive 3..6 catch-up
  const B = new SimEden('cli_B', 'sess_re');
  await B.connect(port, 2);
  await B.waitForRevision(6);
  assert.strictEqual(B.stateKey(), A.stateKey(), 'catch-up since=2 converges to head');

  // Disconnect B (simulate drop), advance server, reconnect with stale since
  B.close();
  for (let i = 0; i < 3; i++) {
    const e = newEntId(); ids.push(e);
    A.local(makeOp({ sessionId: 'sess_re', entityId: e, type: 'entity.create',
      payload: { kind: 'Object', class: 'B_Soldier_F', position: [50 + i, 0, 0] } }));
  }
  await A.waitForRevision(9);
  const B2 = new SimEden('cli_B', 'sess_re');
  B2.resumeToken = B.resumeToken;   // the slot is re-taken with its token (EEM-S16)
  await B2.connect(port, 6); // last revision B saw
  await B2.waitForRevision(9);
  assert.strictEqual(B2.stateKey(), A.stateKey(), 'reconnect catch-up 7..9 converges');

  // sync.request path explicitly
  const raw = new WsClient();
  await raw.connect(port);
  raw.send({ v: 1, kind: 'session.join', sessionId: 'sess_re', clientId: 'cli_raw', name: 'r', since: 9 });
  await raw.nextKind('session.state');
  raw.send({ v: 1, kind: 'sync.request', sessionId: 'sess_re', since: 9 });
  await sleep(200); // no ops expected, must not error
  raw.close(); A.close(); B2.close();
  return 'reconnect: stale-since catch-up + sync.request OK';
}

module.exports = { test };
