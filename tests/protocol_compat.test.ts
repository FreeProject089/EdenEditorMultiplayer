'use strict';
// Protocol v:1 is additive (AGENTS.md rule 1): a peer from a later version may send kinds and fields
// this server does not know. An unknown kind is not acted on and never costs the connection; unknown
// fields on a known message are ignored, the message itself is processed. Over the wire, both servers.
const assert = require('assert');
import type { Op, WsClientLike, WsMessage } from './lib/types.ts';
const { WsClient, makeOp, newEntId }: {
  WsClient: new () => WsClientLike & { socket: import('net').Socket };
  makeOp(o: Record<string, unknown>): Op;
  newEntId(): string;
} = require('./helpers.ts');

const SID = 'sess_proto_compat';

/** Frames received in `ms`, without waiting for a particular kind. */
async function drain(ws: WsClientLike, ms: number): Promise<WsMessage[]> {
  const out: WsMessage[] = [];
  const end = Date.now() + ms;
  for (;;) {
    const left = end - Date.now();
    if (left <= 0) return out;
    try { out.push(await ws.next(left)); } catch (_) { return out; }
  }
}

async function ackOf(ws: WsClientLike, opId: string): Promise<WsMessage> {
  const end = Date.now() + 5000;
  for (;;) {
    const m = await ws.next(Math.max(1, end - Date.now()));
    if ((m.kind === 'op.ack' || m.kind === 'op.rejected') && (m.operationId === opId || (m.op && (m.op as Op).operationId === opId))) return m;
    if (m.kind === 'error') return m;
  }
}

async function test(port: number): Promise<string> {
  const a = new WsClient();
  await a.connect(port);
  a.send({ v: 1, kind: 'session.create', sessionId: SID, clientId: 'pc_a', name: 'A', visibility: 'private', futureFlag: { x: 1 } } as WsMessage);
  await a.nextKind('session.state', 5000);
  const b = new WsClient();
  await b.connect(port);
  b.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'pc_b', name: 'B', since: 0, caps: ['some-future-cap'], futureField: 'x' } as WsMessage);
  await b.nextKind('session.state', 5000);

  // An unknown kind: no state change, no close, the connection keeps working.
  a.send({ v: 1, kind: 'future.feature', sessionId: SID, payload: { anything: [1, 2, 3] } } as WsMessage);
  const after = await drain(a, 300);
  assert.ok(!a.socket.destroyed, 'the server closed the connection on an unknown kind');
  const fatal = after.filter((m) => m.kind === 'error' && /fatal|closed|protocol/i.test(String(m.code)));
  assert.deepStrictEqual(fatal, [], 'an unknown kind is answered with a fatal error');

  // A known message with unknown fields, at both levels: processed as if they were absent.
  const ent = newEntId();
  const op = makeOp({ clientId: 'pc_a', sessionId: SID, entityId: ent, type: 'entity.create', payload: { kind: 'Object', class: 'Land_Crate', position: [1, 2, 0], futurePayloadField: true } });
  (op as unknown as Record<string, unknown>).futureOpField = 'later';
  a.send({ v: 1, kind: 'op.submit', op, futureEnvelopeField: 42 } as unknown as WsMessage);
  const ack = await ackOf(a, op.operationId);
  assert.strictEqual(ack.kind, 'op.ack', 'an op with unknown fields is accepted: ' + JSON.stringify(ack));
  const seen = await b.nextKind('op.broadcast', 5000);
  assert.strictEqual((seen.op as Op).entityId, ent, 'and relayed to the other member');

  // The connection that sent the unknown kind still edits.
  const op2 = makeOp({ clientId: 'pc_a', sessionId: SID, entityId: ent, type: 'entity.transform', payload: { position: [3, 4, 0] } });
  a.send({ v: 1, kind: 'op.submit', op: op2 } as WsMessage);
  assert.strictEqual((await ackOf(a, op2.operationId)).kind, 'op.ack', 'the next op after an unknown kind is accepted');
  const unknownReply = after.filter((m) => m.kind === 'error').map((m) => String(m.code)).join(',') || 'nothing';
  a.close(); b.close();
  return 'protocol v:1 additive: unknown kind kept the connection (error: ' + unknownReply + '), unknown fields ignored on join, create and op';
}

module.exports = { test };
