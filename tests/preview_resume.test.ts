'use strict';
// 0.4.9: an Eden preview (Play) and back, and the one-click Rejoin.
//
// What the addon does after a preview (fn_previewResume / fn_rejoinLast): it sends a second
// session.join with since=lastApplied and the resume token, either on the socket the extension
// kept (it stayed in the session the whole time, RPT 0.4.8) or on a new one. This proves, through
// the real server on real sockets:
//   * ops made by a peer while the member was silent (the preview) come back in the join answer;
//   * a second join on the SAME connection is answered (no clientid-in-use, no password asked);
//   * a join on a NEW connection with the token re-enters the slot, role kept, no password;
//   * without the token, or with a wrong one, a password session still asks for the password,
//     and a kicked member is not re-admitted by its old token.
const assert = require('assert');
import type { MakeOpOpts } from './helpers.ts';
import type { Op, WsClientLike, WsMessage } from '../server/src/types.ts';
const { WsClient, makeOp, newEntId }: {
  WsClient: new () => WsClientLike;
  makeOp(opts: MakeOpOpts): Op;
  newEntId(): string;
} = require('./helpers.ts');

interface StateMsg extends WsMessage {
  revision: number;
  ops: Op[];
  you: { clientId: string; role: string; resumeToken?: string };
}

async function submit(ws: WsClientLike, sid: string, clientId: string): Promise<WsMessage> {
  const op = makeOp({ clientId, sessionId: sid, entityId: newEntId(), type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [1, 2, 0] } } as MakeOpOpts);
  ws.send({ v: 1, kind: 'op.submit', op } as WsMessage);
  const deadline = Date.now() + 5000;
  for (;;) {
    const remain = deadline - Date.now();
    if (remain <= 0) throw new Error('no answer to op.submit');
    const m = await ws.next(remain);
    if (m.kind === 'op.ack' || m.kind === 'op.rejected' || m.kind === 'error') return m;
  }
}

async function nextStateOrError(ws: WsClientLike): Promise<WsMessage> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const remain = deadline - Date.now();
    if (remain <= 0) throw new Error('no session.state nor error');
    const m = await ws.next(remain);
    if (m.kind === 'session.state' || m.kind === 'error') return m;
  }
}

async function test(port: number): Promise<string> {
  const sid = 'sess_prev_049';
  const host = new WsClient();
  await host.connect(port);
  host.send({ v: 1, kind: 'session.create', sessionId: sid, clientId: 'cli_ph', name: 'Host', password: 'pw049', since: 0 } as WsMessage);
  await host.nextKind('session.state', 5000);
  // One op before B joins: B's join then builds the session snapshot at rev 1, so the answers
  // below are the incremental tail (a client behind a NEWER snapshot gets the snapshot instead).
  assert.strictEqual((await submit(host, sid, 'cli_ph')).kind, 'op.ack');

  // B joins with the password and keeps the token, as fn_resumeStore does.
  const b = new WsClient();
  await b.connect(port);
  b.send({ v: 1, kind: 'session.join', sessionId: sid, clientId: 'cli_pb', name: 'B', password: 'pw049', since: 0 } as WsMessage);
  const st0 = await b.nextKind('session.state', 5000) as StateMsg;
  const tok = st0.you && st0.you.resumeToken;
  assert.ok(typeof tok === 'string' && tok.length >= 32, 'B got a resume token');
  assert.strictEqual(st0.you.role, 'editor');
  const seen = st0.revision;

  // "Preview": B says nothing while the host edits.
  for (let i = 0; i < 3; i++) assert.strictEqual((await submit(host, sid, 'cli_ph')).kind, 'op.ack');

  // Return: a second join on the SAME connection, token, no password (fn_netConnect reuse mode).
  b.send({ v: 1, kind: 'session.join', sessionId: sid, clientId: 'cli_pb', name: 'B', resumeToken: tok, since: seen } as WsMessage);
  const st1 = await nextStateOrError(b) as StateMsg;
  assert.strictEqual(st1.kind, 'session.state', 'same-socket rejoin answered: ' + JSON.stringify(st1).slice(0, 200));
  assert.strictEqual((st1.ops || []).length, 3, 'the 3 ops made during the preview come back');
  assert.ok(st1.ops.every((o) => o.revision > seen), 'only ops after lastApplied');
  assert.strictEqual(st1.you.role, 'editor', 'role kept');

  // The socket died during a long preview: new connection, token, no password (Rejoin button).
  b.close();
  assert.strictEqual((await submit(host, sid, 'cli_ph')).kind, 'op.ack');
  const b2 = new WsClient();
  await b2.connect(port);
  b2.send({ v: 1, kind: 'session.join', sessionId: sid, clientId: 'cli_pb', name: 'B', resumeToken: tok, since: st1.revision } as WsMessage);
  const st2 = await nextStateOrError(b2) as StateMsg;
  assert.strictEqual(st2.kind, 'session.state', 'new-socket rejoin with the token: ' + JSON.stringify(st2).slice(0, 200));
  assert.strictEqual((st2.ops || []).length, 1, 'the op made while away comes back');
  assert.strictEqual(st2.you.role, 'editor');
  b2.close();

  // Without the token, or with a wrong one, the password is still required.
  const b3 = new WsClient();
  await b3.connect(port);
  b3.send({ v: 1, kind: 'session.join', sessionId: sid, clientId: 'cli_pb', name: 'B', since: 0 } as WsMessage);
  const e3 = await nextStateOrError(b3);
  assert.strictEqual(e3.kind, 'error'); assert.strictEqual(e3.code, 'wrong-password', 'no token: password asked');
  b3.close();
  const b4 = new WsClient();
  await b4.connect(port);
  b4.send({ v: 1, kind: 'session.join', sessionId: sid, clientId: 'cli_pb', name: 'B', resumeToken: 'f'.repeat(64), since: 0 } as WsMessage);
  const e4 = await nextStateOrError(b4);
  assert.strictEqual(e4.kind, 'error'); assert.strictEqual(e4.code, 'wrong-password', 'wrong token: password asked');
  b4.close();
  // Someone else's token does not open another clientId.
  const c = new WsClient();
  await c.connect(port);
  c.send({ v: 1, kind: 'session.join', sessionId: sid, clientId: 'cli_pc', name: 'C', resumeToken: tok, since: 0 } as WsMessage);
  const e5 = await nextStateOrError(c);
  assert.strictEqual(e5.kind, 'error'); assert.strictEqual(e5.code, 'wrong-password', 'a token is bound to its clientId');
  c.close();

  // A kicked member is not re-admitted by its old token.
  const b5 = new WsClient();
  await b5.connect(port);
  b5.send({ v: 1, kind: 'session.join', sessionId: sid, clientId: 'cli_pb', name: 'B', resumeToken: tok, since: 0 } as WsMessage);
  assert.strictEqual((await nextStateOrError(b5)).kind, 'session.state');
  host.send({ v: 1, kind: 'lobby.kick', sessionId: sid, clientId: 'cli_pb' } as WsMessage);
  await b5.nextKind('kicked', 5000);
  b5.close();
  const b6 = new WsClient();
  await b6.connect(port);
  b6.send({ v: 1, kind: 'session.join', sessionId: sid, clientId: 'cli_pb', name: 'B', resumeToken: tok, since: 0 } as WsMessage);
  const e6 = await nextStateOrError(b6);
  assert.strictEqual(e6.kind, 'error'); assert.strictEqual(e6.code, 'wrong-password', 'kicked: the old token is worthless');
  b6.close();

  // The session vanished meanwhile (server restarted, store dropped): the rejoin is answered by a
  // NEW empty session whose revision is below the client's lastApplied. fn_onSessionState relies
  // on exactly that (revision < lastApplied after a resume) to skip the verify, drop the resume
  // record and tell the user, instead of "healing" the scene against an empty session.
  const g = new WsClient();
  await g.connect(port);
  g.send({ v: 1, kind: 'session.join', sessionId: 'sess_prev_gone', clientId: 'cli_pg', name: 'G', resumeToken: tok, since: 4 } as WsMessage);
  const sg = await nextStateOrError(g) as StateMsg;
  assert.strictEqual(sg.kind, 'session.state', 'a vanished session answers with a new one');
  assert.ok(sg.revision < 4, 'its revision is below the lastApplied the client sent: ' + sg.revision);
  g.close();
  host.close();
  return 'preview resume: same-socket rejoin, new-socket rejoin with token (no password), token bound to its slot, vanished session seen as revision < lastApplied';
}

module.exports = { test };
