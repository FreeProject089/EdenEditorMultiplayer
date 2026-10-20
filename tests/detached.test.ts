'use strict';
// D1: joining a session while a different terrain is loaded. Without `detached` the join is
// refused (world-mismatch, as before). With `detached: true` the member stays in the lobby and
// the presence list but the SERVER keeps it out of the mission: its ops are rejected
// (op.rejected code 'detached'), it receives no op.broadcast, and re-joining without the flag
// puts the terrain check back.
const assert = require('assert');
import type { WsClientLike, WsMessage } from '../server/src/types.ts';
const { WsClient, makeOp, newEntId, sleep }: {
  WsClient: new () => WsClientLike;
  makeOp(opts: import('./helpers.ts').MakeOpOpts): import('../server/src/types.ts').Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');

async function open(port: number): Promise<WsClientLike> {
  const ws = new WsClient();
  await ws.connect(port);
  return ws;
}

async function test(port: number): Promise<string> {
  const host2 = await open(port);
  host2.send({ v: 1, kind: 'session.create', sessionId: 'sess_detach2', clientId: 'dt_host2', name: 'Host', settings: { world: 'Altis' } } as WsMessage);
  const created = await host2.nextKind('session.created') as WsMessage & { world: string };
  assert.strictEqual(created.world, 'Altis', 'the session records its terrain');
  await host2.nextKind('session.state');
  const sid2 = 'sess_detach2';

  // 1. refused as before, then accepted when the joiner says it is detached
  const d = await open(port);
  d.send({ v: 1, kind: 'session.join', sessionId: sid2, clientId: 'dt_d', name: 'Dee', world: 'Stratis' } as WsMessage);
  assert.strictEqual((await d.nextKind('error')).code, 'world-mismatch', 'no flag: still refused');
  d.send({ v: 1, kind: 'session.join', sessionId: sid2, clientId: 'dt_d', name: 'Dee', world: 'Stratis', detached: true } as WsMessage);
  const st = await d.nextKind('session.state') as WsMessage & { snapshot: unknown; ops: unknown[]; world: string; you: { detached?: boolean }; clients: { clientId: string; detached?: boolean }[] };
  assert.strictEqual(st.world, 'Altis', 'the detached member is still told the session terrain');
  assert.strictEqual(st.you.detached, true, 'and that it is detached');
  assert.strictEqual(st.ops.length, 0, 'it is sent no ops');
  assert.ok(!st.snapshot, 'and no snapshot');
  assert.ok(st.clients.some((c) => c.clientId === 'dt_d' && c.detached === true), 'the lobby marks it detached');

  // 2. its ops are rejected, not applied
  const op = makeOp({ sessionId: sid2, entityId: newEntId(), type: 'entity.create', payload: {} });
  d.send({ v: 1, kind: 'op.submit', op } as WsMessage);
  const rej = await d.nextKind('op.rejected');
  assert.strictEqual(rej.code, 'detached', 'op.rejected detached');
  assert.strictEqual(rej.operationId, op.operationId, 'for that operation');
  d.send({ v: 1, kind: 'sync.request', sessionId: sid2, since: 0 } as WsMessage);
  assert.strictEqual((await d.nextKind('error')).code, 'detached', 'sync.request is refused too');

  // 3. an attached member's op is applied, and the detached one does not get the broadcast
  const hostOp = makeOp({ sessionId: sid2, entityId: newEntId(), type: 'entity.create', payload: {} });
  host2.send({ v: 1, kind: 'op.submit', op: hostOp } as WsMessage);
  await host2.nextKind('op.broadcast');
  await sleep(150);
  let got = false;
  try { await d.nextKind('op.broadcast', 300); got = true; } catch (_) { /* expected: nothing arrives */ }
  assert.ok(!got, 'a detached member never receives op.broadcast');

  // 4. presence still reaches it
  host2.send({ v: 1, kind: 'presence.update', sessionId: sid2, camera: [[1, 2, 3], [0, 1, 0]], selection: [] } as WsMessage);
  const pres = await d.nextKind('presence.state', 3000) as WsMessage & { clients: unknown[] };
  assert.ok(Array.isArray(pres.clients), 'presence.state is delivered to a detached member');

  // 5. the host cannot be detached by a flag on a session.create (a new session has no mission to be apart from)
  const c = await open(port);
  c.send({ v: 1, kind: 'session.join', sessionId: 'sess_detach3', clientId: 'dt_c', name: 'C', detached: true } as WsMessage);
  const cs = await c.nextKind('session.state') as WsMessage & { you: { detached?: boolean; role: string } };
  assert.ok(!cs.you.detached && cs.you.role === 'host', 'an implicit create is never detached');

  // 6. re-joining WITHOUT the flag on the wrong terrain is refused again, on the right one it attaches
  d.send({ v: 1, kind: 'session.join', sessionId: sid2, clientId: 'dt_d', name: 'Dee', world: 'Stratis' } as WsMessage);
  assert.strictEqual((await d.nextKind('error')).code, 'world-mismatch', 'the terrain check is back without the flag');
  d.send({ v: 1, kind: 'session.join', sessionId: sid2, clientId: 'dt_d', name: 'Dee', world: 'Altis' } as WsMessage);
  const st2 = await d.nextKind('session.state') as WsMessage & { you: { detached?: boolean } };
  assert.ok(!st2.you.detached, 'switching to the right terrain attaches');
  const op2 = makeOp({ sessionId: sid2, entityId: newEntId(), type: 'entity.create', payload: {} });
  d.send({ v: 1, kind: 'op.submit', op: op2 } as WsMessage);
  await d.nextKind('op.broadcast');

  host2.close(); d.close(); c.close();
  return 'detached: join flagged, ops refused, no op broadcast, presence kept, re-join attaches OK';
}

module.exports = { test };
