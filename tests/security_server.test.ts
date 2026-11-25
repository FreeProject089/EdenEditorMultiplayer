'use strict';
// Server hardening regressions (hostile input, identity, isolation): each case reproduces
// an audit finding and checks both that it is closed and that the server is still alive.
const assert = require('assert');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
import type { Op, WsClientLike, WsMessage } from '../server/src/types.ts';
const { WsClient, makeOp, newEntId, sleep }: {
  WsClient: new () => WsClientLike & { socket: import('net').Socket };
  makeOp(o: unknown): Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');
const { createServer, fragmentText }: {
  createServer(opts?: Record<string, unknown>): { httpServer: import('http').Server; sessions: any; peers: Set<unknown>; sweep(): void; close(): Promise<void> };
  fragmentText(text: string): string[];
} = require('../server/src/server.ts');
const { FileLogStore }: { FileLogStore: new (dir?: string) => any } = require('../server/src/store.ts');
const { mergeStates }: { mergeStates(b: any, o: any, t: any, s?: string): { state: any; conflicts: any[] } } = require('../server/src/gitops.ts');
const { validateOp }: { validateOp(op: unknown): string | null } = require('../server/src/protocol.ts');
const { foldToRevision, foldOps, buildSnapshot, digestState }: {
  foldToRevision(s: any, rev: number): any; foldOps(ops: Op[]): any; buildSnapshot(s: any): any; digestState(st: any): string;
} = require('../server/src/snapshots.ts');

interface Res { status: number; body: string }

function httpCall(port: number, method: string, p: string, body?: unknown, headers?: Record<string, string>): Promise<Res> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : (typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request({
      host: '127.0.0.1', port, path: p, method,
      headers: Object.assign({ 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }, headers || {})
    }, (res: import('http').IncomingMessage) => {
      let out = '';
      res.on('data', (c: Buffer) => { out += c.toString('utf8'); });
      res.on('end', () => resolve({ status: res.statusCode || 0, body: out }));
    });
    req.on('error', reject);
    req.setTimeout(8000, () => { req.destroy(new Error('http-timeout')); });
    req.end(payload);
  });
}
const j = (r: Res): any => { try { return JSON.parse(r.body); } catch (_) { return {}; } };

async function alive(port: number, why: string): Promise<void> {
  const r = await httpCall(port, 'GET', '/health');
  assert.strictEqual(r.status, 200, 'server must still answer /health after: ' + why);
}

interface Joined { ws: WsClientLike & { socket: import('net').Socket }; st: WsMessage; token: string }
async function join(port: number, sid: string, cid: string, extra?: Record<string, unknown>): Promise<Joined> {
  const ws = new WsClient();
  await ws.connect(port);
  ws.send(Object.assign({ v: 1, kind: 'session.join', sessionId: sid, clientId: cid, name: cid }, extra || {}) as WsMessage);
  const st = await ws.nextKind('session.state', 5000);
  const you = st.you as { resumeToken?: string };
  return { ws, st, token: you.resumeToken || '' };
}
/** Join and expect a refusal: returns the error frame. */
async function joinDenied(port: number, sid: string, cid: string, extra?: Record<string, unknown>): Promise<WsMessage> {
  const ws = new WsClient();
  await ws.connect(port);
  ws.send(Object.assign({ v: 1, kind: 'session.join', sessionId: sid, clientId: cid, name: cid }, extra || {}) as WsMessage);
  const m = await ws.nextKind('error', 5000);
  ws.close();
  return m;
}
function op(sid: string, cid: string, ent: string, type: string, payload: unknown, base?: number): Op {
  return makeOp({ clientId: cid, sessionId: sid, entityId: ent, type, payload, baseRevision: base || 0 });
}
async function submit(c: Joined, o: Op): Promise<WsMessage> {
  c.ws.send({ v: 1, kind: 'op.submit', op: o } as WsMessage);
  for (;;) {
    const m = await c.ws.next(4000);
    if (m.kind === 'op.ack' || m.kind === 'error') return m;
  }
}
/** Next op.broadcast attributed to `cid` (skips other clients' ops in the inbox). */
async function opBy(ws: WsClientLike, cid: string): Promise<Op> {
  for (let i = 0; i < 50; i++) {
    const o = (await ws.nextKind('op.broadcast', 3000)).op as Op;
    if (o.clientId === cid) return o;
  }
  throw new Error('no op by ' + cid);
}
/** Wait `ms`, then take everything that arrived. (Not next() in a loop: a
 *  timed-out next() leaves a dead waiter behind that swallows the next frame.) */
async function collect(ws: WsClientLike, ms: number): Promise<WsMessage[]> {
  await sleep(ms);
  return ws.inbox.splice(0, ws.inbox.length);
}

async function test(port: number): Promise<string> {
  const checks: string[] = [];
  const ok = (name: string): void => { checks.push(name); if (process.env.EEM_TEST_TRACE) console.log('[sec] ok', name); };

  // ---- 1. an HTTP request must never take the process down ------------------
  let r = await httpCall(port, 'POST', '/v1/join', { sessionId: 'no_such_session_xyz' });
  assert.strictEqual(r.status, 404, 'join of an unknown session is a 404, got ' + r.status + ' ' + r.body);
  assert.strictEqual(j(r).error, 'unknown-session');
  await alive(port, 'POST /v1/join unknown');
  r = await httpCall(port, 'POST', '/v1/client/join', { clientId: 'x', sessionId: 'no_such_session_xyz' });
  await alive(port, 'POST /v1/client/join unknown');
  r = await httpCall(port, 'POST', '/v1/join', '{not json');
  assert.ok(r.status >= 200 && r.status < 500, 'garbage body is answered, got ' + r.status);
  const huge = 'x'.repeat(400 * 1024);
  try {
    r = await httpCall(port, 'POST', '/v1/session', { sessionId: 'sess_huge', title: huge });
    assert.strictEqual(r.status, 413, 'an oversized HTTP body is 413, got ' + r.status);
  } catch (e) { /* the server may also cut the connection: acceptable, alive is what counts */ }
  await alive(port, 'oversized HTTP body');
  r = await httpCall(port, 'GET', '/admin/definitely-not-a-route');
  assert.strictEqual(r.status, 404, 'an unknown /admin route answers (it used to hang), got ' + r.status);
  r = await httpCall(port, 'POST', '/v1/session', { sessionId: 'x' }, { Origin: 'http://evil.example' });
  assert.strictEqual(r.status, 403, 'a cross-site POST is refused, got ' + r.status);
  r = await httpCall(port, 'POST', '/v1/session', { sessionId: '../../etc' });
  assert.strictEqual(r.status, 400, 'a path-like sessionId is refused, got ' + r.status);
  ok('http-never-crashes');

  // ---- 2. identity: a clientId belongs to its resume token ------------------
  const SID = 'sess_sec_ident';
  const host = await join(port, SID, 'cli_host', { password: 'pw1', maxPlayers: 8 });
  assert.strictEqual((host.st.you as { role: string }).role, 'host');
  assert.ok(host.token.length >= 32, 'a resume token is issued to the joiner, got ' + host.token);
  // the token is a per-client secret: it must not be in the shared session frame
  assert.ok(!JSON.stringify(host.st.clients).includes(host.token), 'the token is not broadcast');
  let denied = await joinDenied(port, SID, 'cli_host', { password: 'pw1' });
  assert.strictEqual(denied.code, 'clientid-in-use', 'taking over a LIVE clientId without its token is refused, got ' + denied.code);
  denied = await joinDenied(port, SID, 'cli_host', { password: 'pw1', resumeToken: 'f'.repeat(64) });
  assert.strictEqual(denied.code, 'bad-resume-token', 'a wrong token is refused, got ' + denied.code);
  // an op "as" the host from a stranger connection must not be attributed to the host
  const guest = await join(port, SID, 'cli_guest', { password: 'pw1' });
  assert.strictEqual((guest.st.you as { role: string }).role, 'editor');
  const ent = newEntId();
  let ack = await submit(guest, op(SID, 'cli_host', ent, 'entity.create', { kind: 'Object', class: 'B_Soldier_F', position: [1, 2, 3] }));
  assert.strictEqual(ack.kind, 'op.ack', 'guest op accepted');
  const stamped = await opBy(host.ws, 'cli_guest');
  assert.strictEqual(stamped.clientId, 'cli_guest', 'the op is attributed to the CONNECTION identity, not to op.clientId, got ' + stamped.clientId);
  // token holder can resume, and the stale socket is replaced
  const resumed = await join(port, SID, 'cli_host', { password: 'pw1', resumeToken: host.token });
  assert.strictEqual((resumed.st.you as { role: string }).role, 'host', 'the token holder keeps the host role');
  const rep = await host.ws.nextKind('error', 3000);
  assert.strictEqual(rep.code, 'replaced', 'the previous connection is told it was replaced');
  ok('identity-binding');

  // reconnect race: the old socket closing must not mark the live client gone
  try { host.ws.socket.destroy(); } catch (_) { /* already closed by the server */ }
  await sleep(300);
  const lobby = await httpCall(port, 'GET', '/admin/api/overview');
  const me = (j(lobby).sessions as { sessionId: string; players: { clientId: string; connected: boolean }[] }[])
    .find((s) => s.sessionId === SID)!.players.find((p) => p.clientId === 'cli_host')!;
  assert.strictEqual(me.connected, true, 'closing the stale socket leaves the live client connected');
  ok('reconnect-race');

  // ---- 3. HTTP /v1/send needs the token -------------------------------------
  const noTok = await httpCall(port, 'POST', '/v1/send', { v: 1, kind: 'op.submit', clientId: 'cli_host', op: op(SID, 'cli_host', newEntId(), 'entity.create', { position: [0, 0, 0] }) });
  assert.strictEqual(noTok.status, 401, 'anonymous /v1/send is refused, got ' + noTok.status);
  const withTok = await httpCall(port, 'POST', '/v1/send', { v: 1, kind: 'op.submit', clientId: 'cli_host', resumeToken: host.token, op: op(SID, 'cli_host', newEntId(), 'entity.create', { position: [0, 0, 0] }) });
  assert.strictEqual(withTok.status, 200, 'with the token /v1/send works, got ' + withTok.status + withTok.body);
  assert.ok((j(withTok).messages as WsMessage[]).some((m) => m.kind === 'op.ack'), 'and the op is acked');
  const pollNo = await httpCall(port, 'GET', '/v1/poll?sessionId=' + SID + '&since=0');
  assert.strictEqual(pollNo.status, 403, 'a password session log is not pollable anonymously, got ' + pollNo.status);
  const pollOk = await httpCall(port, 'GET', '/v1/poll?sessionId=' + SID + '&since=0&clientId=cli_host&token=' + host.token);
  assert.strictEqual(pollOk.status, 200, 'the member can poll');
  ok('http-send-token');

  // ---- 4. non-members cannot read a password session ------------------------
  const outsider = new WsClient();
  await outsider.connect(port);
  for (const kind of ['snapshot.request', 'diff.get', 'branch.list', 'sync.request', 'snapshot.list', 'sync.verify', 'test.return']) {
    outsider.send({ v: 1, kind, sessionId: SID, since: 0 } as WsMessage);
    const m = await outsider.next(3000);
    assert.strictEqual(m.kind, 'error', kind + ' from a non-member is an error, got ' + m.kind);
    assert.strictEqual(m.code, 'not-joined', kind + ' -> not-joined, got ' + m.code);
  }
  outsider.send({ v: 1, kind: 'test.vote', sessionId: SID, proposalId: 'x', accept: true } as WsMessage);
  assert.strictEqual((await outsider.next(3000)).kind, 'error');
  outsider.close();
  ok('membership-gate');

  // ---- 5. op payload validation --------------------------------------------
  const PS = 'sess_sec_poison';
  const pe = await join(port, PS, 'cli_p1');
  const e1 = newEntId();
  ack = await submit(pe, op(PS, 'cli_p1', e1, 'entity.create', { kind: 'Object', class: 'X', position: [1, 1, 1], rotation: [0, 0, 0] }));
  assert.strictEqual(ack.kind, 'op.ack');
  const bad: [string, string, unknown, string][] = [
    ['position number', 'entity.create', { position: 5 }, 'op-bad-position'],
    ['position len', 'entity.create', { position: [1, 2] }, 'op-bad-position'],
    ['position string', 'entity.transform', { position: ['a', 'b', 'c'] }, 'op-bad-position'],
    ['rotation obj', 'entity.transform', { rotation: { x: 1 } }, 'op-bad-rotation'],
    ['attrs array', 'entity.create', { attrs: [1] }, 'op-bad-attrs'],
    ['attr key proto', 'entity.attribute', { key: '__proto__', value: 1 }, 'op-bad-attrs'],
    ['attr key long', 'entity.attribute', { key: 'k'.repeat(300), value: 1 }, 'op-bad-attrs'],
    ['connection missing', 'connection.add', { connection: 'x' }, 'op-bad-payload'],
    ['mission key', 'mission.attribute', { section: 's', value: 1 }, 'op-bad-attrs'],
    ['undo no inverse', 'undo.inverse', { undoes: 'a' }, 'op-bad-inverse'],
    ['undo nested', 'undo.inverse', { undoes: 'a', inverse: { type: 'undo.inverse', payload: {} } }, 'op-bad-inverse'],
    ['undo bad inner', 'undo.inverse', { undoes: 'a', inverse: { type: 'entity.transform', payload: { position: 7 } } }, 'op-bad-position']
  ];
  for (const [name, type, payload, want] of bad) {
    const m = await submit(pe, op(PS, 'cli_p1', e1, type, payload));
    assert.strictEqual(m.kind, 'error', name + ' must be refused, got ' + JSON.stringify(m));
    assert.strictEqual(m.code, want, name + ' -> ' + want + ', got ' + m.code);
  }
  // deep chains: bounded, never reach the fold. Frames are built as text: JSON.stringify of
  // a 4000-deep object overflows the test's own stack, and a raw frame is what an attacker sends.
  const DEEP_ARR = '['.repeat(30000) + ']'.repeat(30000);       // 60 KB, under the 64 KB frame cap
  const DEEP_OBJ = '{"n":'.repeat(4000) + '1' + '}'.repeat(4000);
  const rawOp = (type: string, entityId: string, payloadJson: string, extraTop?: string): string => {
    const o = JSON.stringify(op(PS, 'cli_p1', entityId, type, {}));
    return '{"v":1,"kind":"op.submit","op":' + o.replace('"payload":{}', '"payload":' + payloadJson) .replace(/\}$/, extraTop ? ',"junk":' + extraTop + '}' : '}') + '}';
  };
  const rawAnswer = async (text: string): Promise<WsMessage> => {
    pe.ws.sendText(text);
    for (;;) { const r = await pe.ws.next(4000); if (r.kind === 'op.ack' || r.kind === 'error') return r; }
  };
  let m = await rawAnswer(rawOp('entity.attribute', e1, '{"key":"k","value":' + DEEP_OBJ + '}'));
  assert.strictEqual(m.kind, 'error', 'a deeply nested value is refused');
  m = await rawAnswer(rawOp('mission.attribute', e1, '{"key":"k","value":' + DEEP_ARR + '}'));
  assert.strictEqual(m.kind, 'error', 'a 30000-deep mission array is refused');
  m = await rawAnswer(rawOp('entity.attribute', e1, '{"key":"a.x","value":' + DEEP_ARR + '}'));
  assert.strictEqual(m.kind, 'error', 'a 30000-deep a.* array is refused');
  m = await rawAnswer(rawOp('undo.inverse', e1, '{"undoes":"a","inverse":{"type":"entity.attribute","payload":{"key":"k","value":' + DEEP_ARR + '}}}'));
  assert.strictEqual(m.kind, 'error', 'a deep value inside an undo inverse is refused');
  // entity.delete validates its payload: a deep array is not acked, logged or relayed
  m = await rawAnswer(rawOp('entity.delete', 'e_del_deep', DEEP_ARR));
  assert.strictEqual(m.kind, 'error', 'a deep entity.delete payload is refused, got ' + m.kind);
  m = await rawAnswer(rawOp('entity.delete', 'e_del_big', '{' + Array.from({ length: 40 }, (_, i) => '"k' + i + '":1').join(',') + '}'));
  assert.strictEqual(m.kind, 'error', 'an entity.delete payload with 40 keys is refused');
  // unknown top-level op fields are neither persisted nor rebroadcast
  const eJ = newEntId();
  m = await rawAnswer(rawOp('entity.create', newEntId(), '{"kind":"Object","class":"X","position":[1,1,1]}', DEEP_ARR));
  assert.deepStrictEqual([m.kind, m.code], ['error', 'too-deep'], 'a 30000-deep unknown field is refused by the envelope, got ' + JSON.stringify(m));
  m = await rawAnswer(rawOp('entity.create', eJ, '{"kind":"Object","class":"X","position":[1,1,1]}', '{"a":"' + 'x'.repeat(5000) + '","b":[[[1]]]}'));
  assert.strictEqual(m.kind, 'op.ack', 'the op itself is accepted (unknown fields are ignored), got ' + JSON.stringify(m));
  { const hist = await httpCall(port, 'GET', '/v1/poll?sessionId=' + PS + '&since=0&clientId=cli_p1&token=' + pe.token);
    assert.ok(hist.body.indexOf('junk') < 0, 'an unknown top-level op field is not stored or relayed'); }
  // A deep array in a field a handler coerces with String() would overflow the stack: the
  // envelope refuses any message nested over 32 levels with 'too-deep'.
  const DEEP8 = '['.repeat(8000) + ']'.repeat(8000);
  for (const [kind, field] of [['lock.request', 'entityId'], ['branch.create', 'name'], ['lobby.role', 'targetId'], ['sync.digests', 'onlyAttrs']]) {
    m = await rawAnswer('{"v":1,"kind":"' + kind + '","sessionId":"' + PS + '","' + field + '":' + DEEP8 + '}');
    assert.deepStrictEqual([m.kind, m.code], ['error', 'too-deep'], kind + ' with a 8000-deep ' + field + ' is refused as too-deep, got ' + JSON.stringify(m));
  }
  assert.strictEqual(require('../server/src/protocol.ts').jsonNestOk(JSON.parse('['.repeat(32) + ']'.repeat(32)), 32), true, 'exactly 32 levels are allowed');
  assert.strictEqual(require('../server/src/protocol.ts').jsonNestOk(JSON.parse('['.repeat(33) + ']'.repeat(33)), 32), false, '33 are not');
  m = await submit(pe, op(PS, 'cli_p1', e1, 'entity.attribute', { key: 'k', value: 1 }));
  assert.strictEqual(m.kind, 'op.ack', 'the connection still works after the hostile frames');
  { // the test socket cannot frame more than 64 KB, so the 96 KB op limit is checked on the validator itself
    const { validateOp } = require('../server/src/protocol.ts');
    const mk = (n: number) => op(PS, 'cli_p1', e1, 'entity.attribute', { key: 'k', value: 'v'.repeat(n) });
    assert.strictEqual(validateOp(mk(120000)), 'op-too-large', 'an oversized op (over 96 KB) is refused');
    assert.notStrictEqual(validateOp(mk(60000)), 'op-too-large', 'an op under 96 KB is not too large');
  }
  m = await submit(pe, op(PS, 'cli_p1', 'e'.repeat(80), 'entity.create', {}));
  assert.strictEqual(m.kind, 'error', 'an overlong entityId is refused');
  m = await submit(pe, op(PS, 'cli_p1', '__proto__', 'entity.create', {}));
  assert.strictEqual(m.kind, 'error', 'entityId __proto__ is refused');
  assert.strictEqual(validateOp(Object.assign(op(PS, 'c', e1, 'entity.transform', { position: [0, 0, 1e400] }))), 'op-bad-position', 'Infinity is not a finite number');
  // the session must still fold and diff
  pe.ws.send({ v: 1, kind: 'diff.get', sessionId: PS, from: 0 } as WsMessage);
  const df = await pe.ws.nextKind('diff.state', 3000);
  assert.strictEqual((df.diff as { counts: { created: number } }).counts.created, 2, 'the log is still foldable after the hostile ops (the seed entity plus the junk-field create)');
  ok('op-validation');

  // ---- 6. undo.inverse honours edit and ownership ----------------------------
  const US = 'sess_sec_undo';
  const uh = await join(port, US, 'cli_uh');
  const ue = await join(port, US, 'cli_ue');
  const ent2 = newEntId();
  ack = await submit(uh, op(US, 'cli_uh', ent2, 'entity.create', { kind: 'Object', class: 'X', position: [1, 1, 1] }));
  const hostOpId = (await opBy(uh.ws, 'cli_uh')).operationId;
  ack = await submit(ue, op(US, 'cli_ue', ent2, 'entity.transform', { position: [2, 2, 2] }));
  const editorOpId = (await opBy(ue.ws, 'cli_ue')).operationId;
  const undoOf = (who: string, target: string, e: string): Op => op(US, who, e, 'undo.inverse', { undoes: target, inverse: { type: 'entity.transform', payload: { position: [9, 9, 9] } } });
  m = await submit(ue, undoOf('cli_ue', hostOpId, ent2));
  assert.strictEqual(m.code, 'op-denied', 'an editor may not invert somebody else\'s op, got ' + JSON.stringify(m));
  m = await submit(ue, undoOf('cli_ue', 'op_does_not_exist', ent2));
  assert.strictEqual(m.code, 'op-denied', 'undoing an unknown op is refused');
  m = await submit(ue, undoOf('cli_ue', editorOpId, ent2));
  assert.strictEqual(m.kind, 'op.ack', 'undoing your own op works, got ' + JSON.stringify(m));
  uh.ws.send({ v: 1, kind: 'lobby.settings', sessionId: US, settings: { permissions: { edit: false } } } as WsMessage);
  await ue.ws.nextKind('lobby.state', 3000);
  await sleep(50);
  const own2 = op(US, 'cli_ue', ent2, 'entity.transform', { position: [3, 3, 3] });
  m = await submit(ue, own2);
  assert.strictEqual(m.code, 'op-denied', 'edit revoked: a plain op is denied');
  const ue2Op = ((): Op => op(US, 'cli_ue', ent2, 'undo.inverse', { undoes: editorOpId, inverse: { type: 'entity.transform', payload: { position: [4, 4, 4] } } }))();
  m = await submit(ue, ue2Op);
  assert.strictEqual(m.code, 'op-denied', 'edit revoked: an undo wrapper is denied too, got ' + JSON.stringify(m));
  ok('undo-permission');

  // ---- 7. branch isolation ---------------------------------------------------
  const BS = 'sess_sec_branch';
  const tr = (x: string): void => { if (process.env.EEM_TEST_TRACE) console.log('[sec]  ..', x); };
  const b1 = await join(port, BS, 'cli_b1');
  const eb = newEntId();
  ack = await submit(b1, op(BS, 'cli_b1', eb, 'entity.create', { kind: 'Object', class: 'X', position: [1, 1, 1] }));
  b1.ws.send({ v: 1, kind: 'branch.create', sessionId: BS, name: 'feature' } as WsMessage);
  await b1.ws.nextKind('branch.state', 3000);
  b1.ws.send({ v: 1, kind: 'branch.switch', sessionId: BS, name: 'feature' } as WsMessage);
  await b1.ws.nextKind('branch.state', 3000);
  ack = await submit(b1, op(BS, 'cli_b1', eb, 'entity.transform', { position: [5, 5, 5] }, 1));
  assert.strictEqual(ack.kind, 'op.ack');
  tr('b1 done');
  const b2 = await join(port, BS, 'cli_b2');
  tr('b2 joined');
  const snap = b2.st.snapshot as { state: { entities: Record<string, { position: number[] }> } };
  assert.deepStrictEqual(snap.state.entities[eb].position, [1, 1, 1], 'a joiner on main does not receive the branch edit in its snapshot');
  assert.ok(!(b2.st.ops as Op[]).some((o) => o.branch === 'feature'), 'nor the branch ops in the catch-up');
  b2.ws.send({ v: 1, kind: 'sync.request', sessionId: BS, since: 0 } as WsMessage);
  const leaked = (await collect(b2.ws, 300)).filter((f) => f.kind === 'op.broadcast' && (f.op as Op).branch === 'feature');
  assert.strictEqual(leaked.length, 0, 'sync.request does not leak branch ops');
  tr('sync checked');
  // branch.delete: a bystander cannot, the author can; the name stays reserved
  b2.ws.send({ v: 1, kind: 'branch.delete', sessionId: BS, name: 'feature' } as WsMessage);
  assert.strictEqual((await b2.ws.nextKind('error', 3000)).code, 'role-denied', 'a non-author editor cannot delete another\'s branch');
  tr('role denied ok');
  b1.ws.send({ v: 1, kind: 'branch.delete', sessionId: BS, name: 'feature' } as WsMessage);
  await b1.ws.nextKind('branch.list', 3000);
  tr('deleted');
  b1.ws.send({ v: 1, kind: 'branch.create', sessionId: BS, name: 'feature' } as WsMessage);
  assert.strictEqual((await b1.ws.nextKind('error', 3000)).code, 'branch-exists', 'a deleted branch name stays reserved');
  ok('branch-isolation');

  // ---- 8. WS transport limits ------------------------------------------------
  const big = new WsClient();
  await big.connect(port);
  // header of a masked text frame claiming 2^40 bytes: must be refused, not buffered
  const hdr = Buffer.alloc(14);
  hdr[0] = 0x81; hdr[1] = 0x80 | 127; hdr.writeBigUInt64BE(1n << 40n, 2);
  big.socket.write(hdr);
  await sleep(200);
  assert.ok(big.socket.destroyed || (await collect(big, 300)).length >= 0, 'oversized frame handled');
  await sleep(200);
  assert.ok(big.socket.destroyed, 'a frame header claiming 1 TiB closes the connection');
  await alive(port, 'oversized WS frame');
  ok('ws-frame-limit');

  // ---- 9. WS client.join is admin-gated -------------------------------------
  const lst = await join(port, 'sess_sec_listen', 'cli_listener'); // becomes a placed client
  const spy = new WsClient();
  await spy.connect(port);
  spy.send({ v: 1, kind: 'client.join', clientId: 'cli_listener', sessionId: 'sess_sec_ident' } as WsMessage);
  const spyRes = await spy.nextKind('error', 3000);
  assert.strictEqual(spyRes.code, 'admin-denied', 'an anonymous client.join is refused, got ' + spyRes.code);
  const leak = (await collect(lst.ws, 250)).filter((f) => f.kind === 'join.request');
  assert.strictEqual(leak.length, 0, 'and the target was never told to join');
  ok('client-join-gate');

  // ---- 10. private lobbies are not enumerable --------------------------------
  await httpCall(port, 'POST', '/v1/session', { sessionId: 'sess_sec_private', visibility: 'private' });
  const sl = new WsClient();
  await sl.connect(port);
  sl.send({ v: 1, kind: 'session.list' } as WsMessage);
  const lres = await sl.nextKind('session.list', 3000);
  assert.ok(!(lres.sessions as { sessionId: string }[]).some((s) => s.sessionId === 'sess_sec_private'), 'WS session.list hides private lobbies');
  const byId = j(await httpCall(port, 'POST', '/v1/join', { sessionId: 'sess_sec_private' }));
  assert.strictEqual(byId.ok, true);
  assert.strictEqual(byId.code, '', 'the code of a private lobby is not handed to whoever guesses its id');
  ok('private-lobby');

  // ---- 11. ui.query (contract C1) -------------------------------------------
  const uq = async (c: Joined | { ws: WsClientLike }, view: string, params?: unknown, reqId?: number): Promise<WsMessage> => {
    c.ws.send({ v: 1, kind: 'ui.query', reqId: reqId === undefined ? 7 : reqId, view, params } as WsMessage);
    return c.ws.nextKind('ui.result', 3000);
  };
  let q = await uq(guest, 'status');
  assert.strictEqual(q.ok, true, 'status ok');
  assert.strictEqual(q.reqId, 7, 'reqId is echoed');
  const sd = q.data as { serverVersion: string; protocol: number; sessionId: string; revision: number; clients: { clientId: string; name: string; color: unknown; role: string }[] };
  assert.strictEqual(sd.sessionId, SID);
  assert.strictEqual(sd.protocol, 1);
  assert.ok(sd.serverVersion && sd.clients.length >= 2 && sd.clients.every((c) => c.clientId && c.name && c.role && 'color' in c), 'status carries clients with color');
  q = await uq(guest, 'git');
  assert.ok(q.ok && Array.isArray((q.data as { branches: unknown[] }).branches), 'git view');
  q = await uq(guest, 'activity', { limit: 5 });
  assert.ok(q.ok && Array.isArray((q.data as { entries: unknown[] }).entries), 'activity view');
  q = await uq(guest, 'sessions');
  assert.ok(q.ok && Array.isArray((q.data as { lobbies: unknown[] }).lobbies), 'sessions view');
  q = await uq(guest, 'clients');
  assert.deepStrictEqual([q.ok, q.error], [false, 'forbidden'], 'clients is admin-only');
  q = await uq(resumed, 'clients');
  assert.strictEqual(q.ok, true, 'the host may list clients');
  q = await uq(guest, 'nonsense');
  assert.strictEqual(q.error, 'bad-view');
  q = await uq(guest, 'status', { sessionId: 'nope_nope' });
  assert.strictEqual(q.error, 'unknown-session');
  const nm = new WsClient();
  await nm.connect(port);
  q = await uq({ ws: nm }, 'status', { sessionId: SID });
  assert.deepStrictEqual([q.ok, q.error], [false, 'forbidden'], 'a non-member cannot query a password-protected session');
  nm.close();
  ok('ui-query');

  // ---- 12. private helpers: store, merge, frag ------------------------------
  const dir = path.join(__dirname, '.tmp-data-sec-store');
  fs.rmSync(dir, { recursive: true, force: true });
  const st = new FileLogStore(dir);
  const mk = (rev: number): Op => Object.assign(op('s1', 'c', 'e' + rev, 'entity.create', { position: [0, 0, 0] }), { revision: rev });
  st.append('s1', mk(1)); st.append('s1', mk(2));
  st.flush(); // appends are batched per event-loop turn; this test writes the file by hand next
  fs.appendFileSync(st.fileFor('s1'), '{"operationId":"op_torn","clientId":"c","sess', 'utf8');
  const loaded: Op[] = st.load('s1');
  assert.strictEqual(loaded.length, 2, 'a torn last line drops only that line, got ' + loaded.length);
  assert.strictEqual(st.load('s1').length, 2, 'the file was repaired');
  st.append('s1', mk(3));
  assert.deepStrictEqual(st.load('s1').map((o: Op) => o.revision), [1, 2, 3], 'a later append is not glued onto the torn line');
  assert.ok(fs.readdirSync(dir).some((f: string) => f.includes('.bad-')), 'the damaged original is kept');
  fs.rmSync(dir, { recursive: true, force: true });
  ok('store-torn-line');

  const conn = (k: string): { connection: string; from: string; to: string; rev?: number } => ({ connection: 'c', from: k, to: 't', rev: 1 });
  const S = (cs: unknown[]): { entities: object; mission: object; connections: unknown[] } => ({ entities: {}, mission: {}, connections: cs });
  let mr = mergeStates(S([conn('a')]), S([conn('a')]), S([]));
  assert.strictEqual(mr.state.connections.length, 0, 'a connection removed on the branch is removed in the merge');
  mr = mergeStates(S([conn('a')]), S([]), S([conn('a')]));
  assert.strictEqual(mr.state.connections.length, 0, 'a connection removed on main is not resurrected');
  mr = mergeStates(S([]), S([Object.assign(conn('n'), { rev: 5 })]), S([Object.assign(conn('n'), { rev: 9 })]));
  assert.strictEqual(mr.conflicts.length, 0, 'both sides adding the same connection is not a conflict');
  assert.strictEqual(mr.state.connections.length, 1);
  const bm = mergeStates({ entities: {}, mission: { 'A.k': 1 } }, { entities: {}, mission: { 'A.k': 1 } }, { entities: {}, mission: {} });
  assert.ok(!('A.k' in bm.state.mission) || bm.state.mission['A.k'] !== undefined, 'no phantom undefined mission key');
  ok('merge-connections');

  const text = JSON.stringify({ v: 1, kind: 'x', blob: 'a"b\\c\n'.repeat(4000) });
  const parts = fragmentText(text).map((t) => JSON.parse(t));
  assert.ok(parts.length > 1 && parts.every((p) => p.kind === 'frag' && p.n === parts.length), 'text is split into n frag frames');
  assert.ok(parts.every((p, i) => p.i === i && JSON.stringify(p).length <= 7000), 'each frame is under the threshold');
  assert.strictEqual(parts.map((p) => p.part).join(''), text, 'parts concatenate to the original text');
  ok('frag-split');

  await alive(port, 'the whole suite');
  return 'server hardening: ' + checks.join(', ') + ' OK';
}

/** Cases that need their own server instance (options / restart). */
async function testIsolated(): Promise<string> {
  const done: string[] = [];
  const mkDir = (n: string): string => {
    const d = path.join(__dirname, '.tmp-data-sec-' + n);
    fs.rmSync(d, { recursive: true, force: true });
    return d;
  };
  const start = async (o: Record<string, unknown>): Promise<{ srv: ReturnType<typeof createServer>; port: number }> => {
    const srv = createServer(o);
    await new Promise<void>((r) => srv.httpServer.listen(0, () => r()));
    const a = srv.httpServer.address();
    return { srv, port: typeof a === 'object' && a ? a.port : 0 };
  };

  // -- restart keeps password, host, roles, seq --
  const dir = mkDir('restart');
  let { srv, port } = await start({ dataDir: dir });
  const SID = 'sess_sec_restart';
  const h = await join(port, SID, 'cli_h', { password: 'sekret' });
  const ent = newEntId();
  let a = await submit(h, op(SID, 'cli_h', ent, 'entity.create', { kind: 'Object', class: 'X', position: [1, 2, 3] }));
  a = await submit(h, op(SID, 'cli_h', ent, 'entity.transform', { position: [4, 5, 6] }, 1));
  const lastSeq = a.seq as number;
  h.ws.close();
  await sleep(150);
  await srv.close();
  ({ srv, port } = await start({ dataDir: dir }));
  let d = await joinDenied(port, SID, 'cli_stranger');
  assert.strictEqual(d.code, 'wrong-password', 'after a restart the password is still enforced, got ' + d.code);
  const stranger = await join(port, SID, 'cli_stranger', { password: 'sekret' });
  assert.strictEqual((stranger.st.you as { role: string }).role, 'editor', 'a stranger does not become host of a restored mission');
  const h2 = await join(port, SID, 'cli_h', { password: 'sekret', resumeToken: h.token });
  assert.strictEqual((h2.st.you as { role: string }).role, 'host', 'the host, with its token, is still host');
  a = await submit(h2, op(SID, 'cli_h', ent, 'entity.transform', { position: [7, 7, 7] }, 2));
  assert.strictEqual(a.seq, lastSeq + 1, 'the per-branch seq continues after a restart, got ' + a.seq);
  assert.strictEqual(a.revision, 3, 'and so does the revision');
  stranger.ws.close(); h2.ws.close();
  await sleep(100);
  await srv.close();
  done.push('restart-persistence');

  // -- close deletes the mission: a reused id does not resurrect it --
  ({ srv, port } = await start({ dataDir: dir }));
  const h3 = await join(port, SID, 'cli_h', { password: 'sekret', resumeToken: h.token });
  h3.ws.send({ v: 1, kind: 'session.close' } as WsMessage);
  await sleep(300);
  const again = await join(port, SID, 'cli_new');
  assert.strictEqual((again.st.snapshot as unknown) === null || (again.st.ops as Op[]).length === 0, true, 'a closed session does not come back with its old mission');
  assert.strictEqual((again.st.you as { role: string }).role, 'host');
  again.ws.close();
  await srv.close();
  done.push('close-forgets');

  // -- lost token: admin-token escape hatch, no bare-clientId host takeover --
  ({ srv, port } = await start({ dataDir: mkDir('lost'), adminToken: 'adm-xyz' }));
  const LS = 'sess_sec_lost';
  const lh = await join(port, LS, 'cli_lh');
  lh.ws.close();
  await sleep(150);
  d = await joinDenied(port, LS, 'cli_lh');
  assert.strictEqual(d.code, 'resume-token-required', 'a host slot is not re-taken with a bare clientId, got ' + d.code);
  d = await joinDenied(port, LS, 'cli_lh', { adminToken: 'wrong' });
  assert.strictEqual(d.code, 'resume-token-required', 'a wrong admin token does not help, got ' + d.code);
  const lh2 = await join(port, LS, 'cli_lh', { adminToken: 'adm-xyz' });
  assert.strictEqual((lh2.st.you as { role: string }).role, 'host', 'the admin token re-adopts the host slot');
  assert.ok(lh2.token.length >= 32 && lh2.token !== lh.token, 'and the slot secret is rotated');
  d = await joinDenied(port, LS, 'cli_lh', { resumeToken: lh.token });
  assert.strictEqual(d.code, 'bad-resume-token', 'the old token is dead after the rotation, got ' + d.code);
  // a live host is replaced by the admin override too
  const lh3 = await join(port, LS, 'cli_lh', { adminToken: 'adm-xyz' });
  assert.strictEqual((lh3.st.you as { role: string }).role, 'host');
  lh2.ws.close(); lh3.ws.close();
  await sleep(100);
  await srv.close();
  done.push('lost-token');

  // -- /v1/poll: private sessions need credentials even without a password --
  ({ srv, port } = await start({ dataDir: mkDir('poll') }));
  const PS = 'sess_sec_poll';
  const ph = await join(port, PS, 'cli_ph', { settings: { visibility: 'private' } });
  let pr = await httpCall(port, 'GET', '/v1/poll?sessionId=' + PS + '&since=0');
  assert.strictEqual(pr.status, 403, 'a private session is not readable anonymously, got ' + pr.status);
  pr = await httpCall(port, 'GET', '/v1/poll?sessionId=' + PS + '&since=0&clientId=cli_ph&token=' + ph.token);
  assert.strictEqual(pr.status, 200, 'the member reads it, got ' + pr.status);
  let limited = false;
  for (let i = 0; i < 60 && !limited; i++) limited = (await httpCall(port, 'GET', '/v1/poll?sessionId=nope_' + i + '&since=0')).status === 429;
  assert.ok(limited, '/v1/poll is rate limited per address');
  ph.ws.close();
  await sleep(100);
  await srv.close();
  done.push('poll-auth');

  // -- rate limit, message flood --
  ({ srv, port } = await start({ dataDir: mkDir('rate'), msgPerSec: 5, msgBurst: 10 }));
  const f = await join(port, 'sess_sec_rate', 'cli_f');
  for (let i = 0; i < 60; i++) f.ws.send({ v: 1, kind: 'ping' } as WsMessage);
  const got = await collect(f.ws, 500);
  assert.ok(got.some((m) => m.kind === 'error' && m.code === 'rate-limited'), 'a flooding peer is told it is rate limited');
  assert.ok(got.filter((m) => m.kind === 'pong').length < 60, 'and its excess messages are dropped');
  await alive(port, 'flood');
  f.ws.close();
  await srv.close();
  done.push('rate-limit');

  // -- WS client.join with a configured admin token --
  ({ srv, port } = await start({ dataDir: mkDir('admin'), adminToken: 'tok-123' }));
  const target = await join(port, 'sess_sec_t1', 'cli_target');
  await httpCall(port, 'POST', '/v1/session', { sessionId: 'sess_sec_dest' }, { 'x-eem-admin': 'tok-123' });
  const caller = new WsClient();
  await caller.connect(port);
  caller.send({ v: 1, kind: 'client.join', clientId: 'cli_target', sessionId: 'sess_sec_dest' } as WsMessage);
  assert.strictEqual((await caller.nextKind('error', 3000)).code, 'admin-denied', 'no token, no client.join');
  caller.send({ v: 1, kind: 'client.join', clientId: 'cli_target', sessionId: 'sess_sec_dest', adminToken: 'wrong' } as WsMessage);
  assert.strictEqual((await caller.nextKind('error', 3000)).code, 'admin-denied', 'wrong token, no client.join');
  caller.send({ v: 1, kind: 'client.join', clientId: 'cli_target', sessionId: 'sess_sec_dest', adminToken: 'tok-123' } as WsMessage);
  const jr = await target.ws.nextKind('join.request', 3000);
  assert.strictEqual(jr.sessionId, 'sess_sec_dest', 'the right token places the client');
  const viaBad = await httpCall(port, 'POST', '/v1/client/join?token=nope', { clientId: 'cli_target', sessionId: 'sess_sec_dest' });
  assert.strictEqual(viaBad.status, 403, 'HTTP client.join with a bad token is 403');
  target.ws.close(); caller.close();
  await srv.close();
  done.push('admin-token');

  // -- frag capability, locks, idle GC --
  ({ srv, port } = await start({ dataDir: mkDir('frag'), lockTtlMs: 200, idleSessionMs: 400 }));
  const fs1 = 'sess_sec_frag';
  const fa = await join(port, fs1, 'cli_fa', { allowInit: true });
  const fe = newEntId();
  for (let i = 0; i < 40; i++) {
    await submit(fa, op(fs1, 'cli_fa', fe + '_' + i, 'entity.create', { kind: 'Object', class: 'B_Soldier_F', position: [i, i, i], attrs: { name: 'unit number ' + i, init: 'x'.repeat(80) } }));
  }
  fa.ws.close();
  await sleep(100);
  // a client that advertises frag gets the big session.state in pieces...
  const fw = new WsClient();
  await fw.connect(port);
  fw.send({ v: 1, kind: 'session.join', sessionId: fs1, clientId: 'cli_fw', name: 'fw', caps: ['frag'] } as WsMessage);
  const pieces: WsMessage[] = [];
  for (const f2 of await collect(fw, 800)) {
    if (f2.kind === 'frag') pieces.push(f2);
    else if (f2.kind === 'session.state') { assert.fail('a frag-capable client must not receive the oversized frame whole'); }
  }
  assert.ok(pieces.length > 1, 'oversized frames are fragmented for frag-capable clients, got ' + pieces.length);
  const byId = new Map<string, WsMessage[]>();
  for (const p of pieces) { const l = byId.get(p.fragId as string) || []; l.push(p); byId.set(p.fragId as string, l); }
  let rebuilt: WsMessage | null = null;
  for (const l of byId.values()) {
    if (l.length !== (l[0].n as number)) continue;
    l.sort((x, y) => (x.i as number) - (y.i as number));
    const whole = JSON.parse(l.map((x) => x.part as string).join('')) as WsMessage;
    if (whole.kind === 'session.state') rebuilt = whole;
  }
  assert.ok(rebuilt, 'the pieces reassemble into the original session.state');
  assert.strictEqual(((rebuilt as unknown as { ops: Op[] }).ops.length + Object.keys(((rebuilt as unknown as { snapshot?: { state: { entities: object } } }).snapshot || { state: { entities: {} } }).state.entities).length) > 0, true);
  fw.close();
  // ...and one that did not gets it in one frame
  const fo = await join(port, fs1, 'cli_fo');
  assert.strictEqual(fo.st.kind, 'session.state', 'a client without the cap gets the frame whole');
  // locks: TTL expiry, denial, viewer refusal
  const lk1 = await join(port, fs1, 'cli_lk1');
  lk1.ws.send({ v: 1, kind: 'lock.request', entityId: 'ent_L' } as WsMessage);
  await lk1.ws.nextKind('lock.state', 2000);
  fo.ws.send({ v: 1, kind: 'lock.request', entityId: 'ent_L' } as WsMessage);
  const den = await fo.ws.nextKind('lock.denied', 2000);
  assert.strictEqual(den.holder, 'cli_lk1', 'a denied lock says who holds it');
  await sleep(300);
  srv.sweep();
  const lk = await collect(fo.ws, 300);
  assert.ok(lk.some((m) => m.kind === 'lock.state' && (m.locks as unknown[]).length === 0), 'a silent holder\'s lock expires');
  const vw = await join(port, fs1, 'cli_vw', { role: 'viewer' });
  vw.ws.send({ v: 1, kind: 'lock.request', entityId: 'ent_V' } as WsMessage);
  assert.strictEqual((await vw.ws.nextKind('error', 2000)).code, 'op-denied', 'a viewer cannot lock');
  lk1.ws.close(); fo.ws.close(); vw.ws.close();
  await sleep(600);
  srv.sweep();
  assert.ok(!srv.sessions.get(fs1), 'an idle empty session is unloaded from memory');
  const back = await join(port, fs1, 'cli_back');
  assert.ok((back.st.snapshot as { state: { entities: object } } | null) !== null || (back.st.ops as Op[]).length > 0, 'and it comes back from disk on the next join');
  back.ws.close();
  await srv.close();
  done.push('frag', 'locks', 'idle-gc');


  // ==== server integration ====================================================
  // -- /v1/client/join takes the admin token from x-eem-admin; ?token= is deprecated --
  ({ srv, port } = await start({ dataDir: mkDir('sg1'), adminToken: 'sg-admin-token' }));
  const lsn = await join(port, 'sess_sg_listen', 'cli_sg_listener');
  await httpCall(port, 'POST', '/v1/session', { sessionId: 'sess_sg_target', visibility: 'public' });
  const cj = (q: string, hdr?: Record<string, string>) => httpCall(port, 'POST', '/v1/client/join' + q, { clientId: 'cli_sg_listener', sessionId: 'sess_sg_target' }, hdr);
  assert.strictEqual((await cj('')).status, 403, 'client.join without any token is refused');
  assert.strictEqual((await cj('', { 'x-eem-admin': 'wrong' })).status, 403, 'client.join with a wrong header is refused');
  assert.strictEqual((await cj('?token=wrong')).status, 403, 'client.join with a wrong ?token= is refused');
  const viaHeader = await cj('', { 'x-eem-admin': 'sg-admin-token' });
  assert.strictEqual(viaHeader.status, 200, 'client.join with the x-eem-admin header passes admission, got ' + viaHeader.status);
  assert.notStrictEqual(j(viaHeader).error, 'admin-denied');
  const viaQuery = await cj('?token=sg-admin-token');
  assert.strictEqual(viaQuery.status, 200, 'the deprecated ?token= form still works for one release');
  assert.notStrictEqual(j(viaQuery).error, 'admin-denied');
  // GET /v1/sessions?all=1 only lists private lobbies for the admin header.
  await httpCall(port, 'POST', '/v1/session', { sessionId: 'sess_sg_hidden', visibility: 'private' });
  const allNo = j(await httpCall(port, 'GET', '/v1/sessions?all=1'));
  assert.ok(!(allNo.lobbies as { sessionId: string }[]).some((l) => l.sessionId === 'sess_sg_hidden'), '?all=1 without the header hides private lobbies');
  const allYes = j(await httpCall(port, 'GET', '/v1/sessions?all=1', undefined, { 'x-eem-admin': 'sg-admin-token' }));
  assert.ok((allYes.lobbies as { sessionId: string }[]).some((l) => l.sessionId === 'sess_sg_hidden'), '?all=1 with the header lists them');
  lsn.ws.close();
  await srv.close();
  done.push('client-join-header');

  // -- caps:["frag"] is read from every entry message; resync join carries the token --
  ({ srv, port } = await start({ dataDir: mkDir('sg2') }));
  const fragOf = (): boolean[] => Array.from(srv.peers as Set<{ frag: boolean }>).map((p) => p.frag);
  for (const kind of ['session.list', 'ui.query', 'session.create', 'session.join', 'ping']) {
    const w = new WsClient();
    await w.connect(port);
    const m: Record<string, unknown> = { v: 1, kind, caps: ['frag'] };
    if (kind === 'ui.query') Object.assign(m, { view: 'sessions', reqId: 1 });
    if (kind === 'session.create' || kind === 'session.join') Object.assign(m, { sessionId: 'sess_sg_caps_' + kind.replace('.', '_'), clientId: 'cli_caps_' + kind.replace('.', '_'), name: 'c' });
    w.send(m as WsMessage);
    await sleep(150);
    assert.ok(fragOf().includes(true), 'caps:["frag"] on ' + kind + ' is honoured');
    w.close();
    await sleep(100);
  }
  const rj = await join(port, 'sess_sg_resync', 'cli_rs');
  const rsEnt = newEntId();
  for (let i = 0; i < 3; i++) {
    const r = await submit(rj, op('sess_sg_resync', 'cli_rs', rsEnt, i === 0 ? 'entity.create' : 'entity.transform', i === 0 ? { kind: 'Object', class: 'X', position: [1, 2, 3] } : { position: [i, i, i] }, i));
    assert.strictEqual(r.kind, 'op.ack');
  }
  srv.sessions.get('sess_sg_resync').compactedBefore = 10;
  const rj2 = new WsClient();
  await rj2.connect(port);
  rj2.send({ v: 1, kind: 'session.join', sessionId: 'sess_sg_resync', clientId: 'cli_rs2', name: 'rs2', since: 0 } as WsMessage);
  const kinds: string[] = [];
  let finalState: WsMessage | null = null;
  for (let i = 0; i < 12 && !finalState; i++) {
    const m = await rj2.next(3000);
    kinds.push(m.kind);
    if (m.kind === 'session.state') finalState = m;
  }
  assert.ok(kinds.includes('resync.required') && kinds.includes('snapshot.state'), 'a resync join gets resync.required + snapshot, got ' + kinds.join(','));
  assert.ok(finalState, 'a resync join is closed by a session.state');
  assert.ok(typeof (finalState!.you as { resumeToken?: string }).resumeToken === 'string' && (finalState!.you as { resumeToken: string }).resumeToken.length > 0, 'and that session.state carries the resumeToken');
  rj.ws.close(); rj2.close();
  await srv.close();
  done.push('caps-frag', 'resync-token');

  // -- GET /v1/poll: a private session (no password) needs membership --
  ({ srv, port } = await start({ dataDir: mkDir('sg3') }));
  await httpCall(port, 'POST', '/v1/session', { sessionId: 'sess_sg_poll', visibility: 'private' });
  const pm = await join(port, 'sess_sg_poll', 'cli_poll_m');
  assert.strictEqual((await httpCall(port, 'GET', '/v1/poll?sessionId=sess_sg_poll&since=0&timeoutMs=0')).status, 403, 'a private session without password: anonymous poll is refused');
  assert.strictEqual((await httpCall(port, 'GET', '/v1/poll?sessionId=sess_sg_poll&since=0&clientId=cli_poll_m&token=nope')).status, 403, 'a wrong token is refused');
  assert.strictEqual((await httpCall(port, 'GET', '/v1/poll?sessionId=sess_sg_poll&since=0&clientId=cli_poll_m', undefined, { 'x-eem-token': pm.token })).status, 200, 'a member with its token may poll');
  pm.ws.close();
  await srv.close();
  done.push('poll-private');

  // -- prototype-shaped ids never corrupt state --
  ({ srv, port } = await start({ dataDir: mkDir('sg4') }));
  const pp = await join(port, 'sess_sg_proto', 'cli_pp');
  const protoToString = Object.prototype.toString;
  for (const bad of ['__proto__', 'constructor', 'prototype']) {
    const r = await submit(pp, op('sess_sg_proto', 'cli_pp', bad, 'entity.create', { kind: 'Object', class: 'X', position: [1, 1, 1] }));
    assert.strictEqual(r.kind, 'error', bad + ' is refused as an entity id');
  }
  // An id that was never created must not be found "live" through the prototype.
  for (const nm of ['toString', 'hasOwnProperty', 'valueOf']) {
    await submit(pp, op('sess_sg_proto', 'cli_pp', nm, 'entity.transform', { position: [9, 9, 9], scale: 5 }, 0));
    await submit(pp, op('sess_sg_proto', 'cli_pp', nm, 'entity.attribute', { key: 'name', value: 'x' }, 0));
  }
  assert.strictEqual(Object.prototype.toString, protoToString, 'Object.prototype.toString is untouched');
  assert.strictEqual(({} as { polluted?: unknown }).polluted, undefined);
  // Names Object.prototype owns are refused as ids outright (pentest P10): no real client sends one
  // (ids are ent_<hex>), and any plain-object map in the server would be one step from a prototype hit.
  for (const nm of ['toString', 'hasOwnProperty', 'valueOf']) {
    const r = await submit(pp, op('sess_sg_proto', 'cli_pp', nm, 'entity.create', { kind: 'Object', class: 'X', position: [2, 2, 2], attrs: { toString: 'a', hasOwnProperty: 'b' } }));
    assert.deepStrictEqual([r.kind, r.code], ['error', 'op-bad-entityId'], nm + ' is refused as an id, got ' + JSON.stringify(r));
  }
  // attribute names of that shape stay legal (attrs is a prototype-less map)
  const okId = newEntId();
  const okR = await submit(pp, op('sess_sg_proto', 'cli_pp', okId, 'entity.create', { kind: 'Object', class: 'X', position: [2, 2, 2], attrs: { toString: 'a', hasOwnProperty: 'b' } }));
  assert.strictEqual(okR.kind, 'op.ack', 'an ordinary id with prototype-shaped attribute names is accepted');
  const ps = srv.sessions.get('sess_sg_proto');
  const folded = foldToRevision(ps, ps.revision);
  assert.strictEqual(Object.getPrototypeOf(folded.entities), null, 'entities is a prototype-less map');
  assert.strictEqual(Object.prototype.hasOwnProperty.call(folded.entities, 'toString'), false, 'no entity named toString exists');
  assert.strictEqual(folded.entities[okId].position[0], 2);
  assert.strictEqual(Object.getPrototypeOf(folded.entities[okId].attrs), null, 'attrs too');
  ps.snapshot = null; ps.snapshots = [];
  const snapA = buildSnapshot(ps);
  const folded2 = foldToRevision(ps, ps.revision); // now cloned from the snapshot
  assert.strictEqual(Object.getPrototypeOf(folded2.entities), null, 'a state cloned from a snapshot is prototype-less as well');
  assert.strictEqual(digestState(folded2), snapA.digest, 'and digests the same');
  pp.ws.close();
  await srv.close();
  done.push('proto-ids');

  // -- close() completes with a keep-alive HTTP client and a live websocket attached --
  const childSrc = [
    "const { createServer } = require(" + JSON.stringify(path.join(__dirname, '..', 'server', 'src', 'server.ts')) + ");",
    "const http = require('http'), net = require('net');",
    "const srv = createServer({ dataDir: " + JSON.stringify(mkDir('sg5')) + " });",
    "srv.httpServer.listen(0, async () => {",
    "  const port = srv.httpServer.address().port;",
    "  const agent = new http.Agent({ keepAlive: true });",
    "  await new Promise((r) => http.get({ port, path: '/health', agent }, (res) => { res.resume(); res.on('end', r); }));",
    "  const ws = net.createConnection({ port }, () => ws.write('GET / HTTP/1.1\\r\\nHost: x\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\\r\\nSec-WebSocket-Version: 13\\r\\n\\r\\n'));",
    "  ws.on('error', () => {});",
    "  await new Promise((r) => setTimeout(r, 300));",
    "  await srv.close();",
    "  await srv.close();",
    "});"
  ].join('\n');
  const child = require('child_process').spawnSync(process.execPath, ['-e', childSrc], { timeout: 15000, encoding: 'utf8' });
  assert.ok(!child.error, 'the server process exits by itself after close() (keep-alive + websocket attached): ' + (child.error && child.error.message));
  assert.strictEqual(child.status, 0, 'and exits cleanly, status=' + child.status + ' ' + (child.stderr || '').slice(0, 200));
  done.push('close-exits');

  // -- colours and names (presence) --
  const cs = require('../server/src/presence.ts').sanitizeColor as (v: unknown) => number[] | null;
  const near = (a: number[] | null, b: number[]): boolean => !!a && a.length === 3 && a.every((n, i) => Math.abs(n - b[i]) < 1e-9);
  assert.ok(near(cs('#FF8000'), [1, 128 / 255, 0]), 'any #rrggbb is accepted (upper case)');
  assert.ok(near(cs('#ff8000'), [1, 128 / 255, 0]), 'and lower case gives the same colour');
  assert.ok(near(cs('  #8A2BE2 '), [138 / 255, 43 / 255, 226 / 255]), 'surrounding blanks are trimmed');
  assert.ok(near(cs([0.5, 0.5, 0.5]), [128 / 255, 128 / 255, 128 / 255]), 'the existing [r,g,b] form still works');
  for (const bad of ['#12', '#1234567', '#gggggg', 'red', 'ff8000', '#ff80', '#ff8000; x', null, undefined, 5, {}, [1, 2], [2, 0, 0], ['a', 0, 0], new Array(500).fill(0.5)]) {
    assert.strictEqual(cs(bad), null, 'rejected: ' + JSON.stringify(bad));
  }
  ({ srv, port } = await start({ dataDir: mkDir('sg6') }));
  const n1 = await join(port, 'sess_sg_name', 'cli_n1');
  const n2 = await join(port, 'sess_sg_name', 'cli_n2');
  n1.ws.send({ v: 1, kind: 'presence.update', sessionId: 'sess_sg_name', color: '#A1B2C3', name: 'Al\u0007ice\n' + 'x'.repeat(200) } as WsMessage);
  let seen: { name: string; color: string; rgb: number[] } | null = null;
  for (let i = 0; i < 10 && !seen; i++) {
    const m = await n2.ws.nextKind('presence.state', 3000);
    const row = (m.clients as { clientId: string; name: string; color: string; rgb: number[] }[]).find((c) => c.clientId === 'cli_n1');
    if (row && row.name !== 'cli_n1') seen = row;
  }
  assert.ok(seen, 'a display-name change arrives through presence.update');
  assert.ok(!/[\u0000-\u001f\u007f]/.test(seen!.name) && seen!.name.length <= 32, 'the name is bounded and stripped of control characters: ' + JSON.stringify(seen!.name));
  assert.ok(seen!.name.startsWith('Al ice'), 'and keeps its text');
  assert.strictEqual(seen!.color, '#a1b2c3', 'K6: the colour reaches the peers as a normalised hex string');
  assert.ok(seen!.rgb.slice(0, 3).every((n, i) => Math.abs(n - [161 / 255, 178 / 255, 195 / 255][i]) < 0.002), 'and as an [r,g,b,a] triple for drawing');
  n1.ws.close(); n2.ws.close();
  await srv.close();
  done.push('color-name');

  // -- the digest ignores entity init text (the addon refuses remote init by default) --
  const mk = (attrs: Record<string, unknown>): any => foldOps([{ operationId: 'a', clientId: 'c', sessionId: 's', revision: 1, entityId: 'e1', type: 'entity.create', payload: { kind: 'Object', class: 'X', position: [1, 2, 3], attrs }, timestamp: 0 } as Op]);
  assert.strictEqual(digestState(mk({ name: 'n', init: 'hint "x"' })), digestState(mk({ name: 'n' })), 'init text does not change the digest');
  assert.notStrictEqual(digestState(mk({ name: 'n' })), digestState(mk({ name: 'other' })), 'but other attributes still do');
  done.push('digest-init');

  // -- EEM-S14: empty continuation frames and unread pings cannot grow the heap --
  ({ srv, port } = await start({ dataDir: mkDir('s14') }));
  {
    const fr = new WsClient();
    await fr.connect(port);
    const mask = Buffer.from([0x01, 0x02, 0x03, 0x04]);
    fr.socket.write(Buffer.concat([Buffer.from([0x01, 0x81]), mask, Buffer.from(['{'.charCodeAt(0) ^ 0x01])]));
    const empty = Buffer.concat([Buffer.from([0x00, 0x80]), mask]);
    fr.socket.write(Buffer.concat(new Array(5000).fill(empty)));
    await sleep(300);
    const p = [...srv.peers] as Array<{ fragParts: Buffer[] | null; alive: boolean }>;
    assert.ok(p.every((x) => !x.alive || !x.fragParts || x.fragParts.length <= 1024), 'a fragmented message holds at most 1024 parts');
    assert.ok(fr.socket.destroyed || p.every((x) => !x.alive), 'the flooding connection is closed');
    const pg = new WsClient();
    await pg.connect(port);
    const ping = Buffer.concat([Buffer.from([0x89, 0x80]), mask]);
    pg.socket.write(Buffer.concat(new Array(20000).fill(ping)));
    await sleep(400);
    assert.ok(pg.socket.destroyed || [...srv.peers].every((x: any) => !x.alive), 'a ping flood beyond the message bucket closes the connection');
    await alive(port, 'continuation / ping flood');
  }
  await srv.close();
  done.push('S14-frag-ping');

  // -- EEM-S15: a DNS-rebound page (Origin and Host both a foreign name) cannot open a socket --
  ({ srv, port } = await start({ dataDir: mkDir('s15') }));
  {
    const CRLF = String.fromCharCode(13, 10);
    const upgrade = (headers: Record<string, string>): Promise<string> => new Promise((resolve) => {
      const sock = require('net').connect(port, '127.0.0.1', () => {
        const lines = ['GET / HTTP/1.1', 'Upgrade: websocket', 'Connection: Upgrade', 'Sec-WebSocket-Version: 13', 'Sec-WebSocket-Key: ' + crypto.randomBytes(16).toString('base64')];
        for (const k of Object.keys(headers)) lines.push(k + ': ' + headers[k]);
        sock.write(lines.join(CRLF) + CRLF + CRLF);
      });
      let got = '';
      sock.on('data', (c: Buffer) => { got += c.toString('latin1'); if (got.indexOf(CRLF) > 0) { sock.destroy(); resolve(got.split(CRLF)[0]); } });
      sock.on('error', () => resolve('error'));
      sock.setTimeout(3000, () => { sock.destroy(); resolve('timeout'); });
    });
    assert.match(await upgrade({ Host: 'rebind.example:' + port, Origin: 'http://rebind.example:' + port }), / 403 /, 'rebound Origin == Host under a DNS name is refused');
    assert.match(await upgrade({ Host: '127.0.0.1:' + port }), / 101 /, 'a native client (no Origin) is accepted');
    assert.match(await upgrade({ Host: '127.0.0.1:' + port, Origin: 'http://127.0.0.1:' + port }), / 101 /, 'a loopback page is accepted');
    assert.match(await upgrade({ Host: '192.168.1.20:' + port, Origin: 'http://192.168.1.20:' + port }), / 101 /, 'a same-host IP literal is accepted');
    assert.match(await upgrade({ Host: 'abc.trycloudflare.com', Origin: 'https://abc.trycloudflare.com', 'cf-ray': '1-AMS', 'cf-connecting-ip': '203.0.113.9' }), / 101 /, 'the admin page through a local tunnel is accepted');
    process.env.EEM_ALLOWED_HOSTS = 'eem.lan';
    try { assert.match(await upgrade({ Host: 'eem.lan:' + port, Origin: 'http://eem.lan:' + port }), / 101 /, 'EEM_ALLOWED_HOSTS'); }
    finally { delete process.env.EEM_ALLOWED_HOSTS; }
    const r = await httpCall(port, 'POST', '/v1/session', { sessionId: 'sess_s15' }, { Host: 'rebind.example:' + port, Origin: 'http://rebind.example:' + port });
    assert.strictEqual(r.status, 403, 'and so is a rebound POST');
  }
  await srv.close();
  done.push('S15-rebind');

  // -- EEM-S16: an offline member's slot is not taken by another member with a bare clientId --
  ({ srv, port } = await start({ dataDir: mkDir('s16') }));
  {
    const S16 = 'sess_sec_s16';
    const host = await join(port, S16, 'cli_s16h', { password: 'pw16' });
    const b = await join(port, S16, 'cli_s16b', { password: 'pw16' });
    b.ws.close();
    await sleep(150);
    d = await joinDenied(port, S16, 'cli_s16b', { password: 'pw16' });
    assert.strictEqual(d.code, 'resume-token-required', 'an editor slot with a token is not taken by a bare clientId, got ' + d.code);
    const back = await join(port, S16, 'cli_s16b', { resumeToken: b.token });
    assert.strictEqual((back.st.you as { role: string }).role, 'editor', 'the owner still gets back in with its token');
    back.ws.close(); host.ws.close();
    await sleep(100);
  }
  await srv.close();
  done.push('S16-slot');

  for (const n of ['restart', 'lost', 's14', 's15', 's16', 'poll', 'rate', 'admin', 'frag', 'sg1', 'sg2', 'sg3', 'sg4', 'sg5', 'sg6']) fs.rmSync(path.join(__dirname, '.tmp-data-sec-' + n), { recursive: true, force: true });
  return done.join(', ');
}

async function run(port: number): Promise<string> {
  const a = await test(port);
  const b = await testIsolated();
  return a + ' | isolated: ' + b;
}

module.exports = { test: run };
