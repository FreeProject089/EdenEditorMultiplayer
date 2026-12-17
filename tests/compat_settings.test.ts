'use strict';
// Mod compatibility, server side (docs/dev/mod-compat.md): the compatCode session setting
// (default, create, host-only toggle, junk refused) and the bridge transport, which is plain
// mission attributes of the section "EEMCompat" (header array + chunks of 18000 characters).
// Additive protocol: v:1 unchanged.
const assert = require('assert');
import type { MakeOpOpts } from './helpers.ts';
import type { Op, WsClientLike, WsMessage } from './lib/types.ts';
const { WsClient, makeOp }: {
  WsClient: new () => WsClientLike;
  makeOp(opts: MakeOpOpts): Op;
} = require('./helpers.ts');
const { emptyMissionState, applyOpToState }: {
  emptyMissionState(): unknown;
  applyOpToState(s: unknown, op: Op): unknown;
} = require('./lib/model.ts');

/** What a late joiner folds: snapshot + ops of its session.state. */
async function foldFor(port: number, sid: string, clientId: string): Promise<Record<string, unknown>> {
  const j = new WsClient();
  await j.connect(port);
  j.send({ v: 1, kind: 'session.join', sessionId: sid, name: clientId, clientId, since: 0 } as WsMessage);
  const js = await j.nextKind('session.state', 10000) as WsMessage & { ops?: Op[]; snapshot?: { state: unknown } };
  let st = (js.snapshot && js.snapshot.state) ? js.snapshot.state : emptyMissionState();
  for (const op of (js.ops || [])) st = applyOpToState(st, op);
  j.close();
  return (st as { mission: Record<string, unknown> }).mission;
}

async function open(port: number, clientId: string, join: Record<string, unknown>): Promise<WsClientLike> {
  const ws = new WsClient();
  await ws.connect(port);
  ws.send(Object.assign({ v: 1, kind: 'session.join', name: clientId, since: 0 }, join, { clientId }) as WsMessage);
  return ws;
}

async function submit(ws: WsClientLike, sid: string, o: Partial<MakeOpOpts> & { type: string; entityId: string }): Promise<WsMessage> {
  const op = makeOp(Object.assign({ sessionId: sid }, o) as MakeOpOpts);
  ws.send({ v: 1, kind: 'op.submit', op } as WsMessage);
  const deadline = Date.now() + 5000;
  for (;;) {
    const remain = deadline - Date.now();
    if (remain <= 0) throw new Error('no answer to op ' + o.type);
    const m = await ws.next(remain);
    if (m.kind === 'op.ack' || m.kind === 'op.rejected' || m.kind === 'error') return m;
  }
}

async function lobbyCompat(ws: WsClientLike, want: string): Promise<boolean> {
  for (let i = 0; i < 20; i++) {
    const m = await ws.nextKind('lobby.state', 5000) as WsMessage & { settings: { compatCode: string } };
    if (m.settings.compatCode === want) return true;
  }
  return false;
}

async function test(port: number): Promise<string> {
  // ---- only the three values pass: the server keeps 'all' and 'off', and anything else leaves the default ----
  let n = 0;
  const created = async (v: unknown): Promise<string> => {
    n += 1;
    const c = await open(port, 'cli_cc_v' + n, { kind: 'session.create', sessionId: 'sess_cc_v' + n, visibility: 'private', compatCode: v, name: 'V' });
    const s = await c.nextKind('session.state', 5000) as WsMessage & { session: { settings: { compatCode: string } } };
    c.close();
    return s.session.settings.compatCode;
  };
  assert.strictEqual(await created('all'), 'all');
  assert.strictEqual(await created('off'), 'off');
  for (const bad of ['ALL', 'yes', 1, true, null, { x: 1 }]) assert.strictEqual(await created(bad), 'reviewed', 'refused: ' + JSON.stringify(bad));

  // ---- default and create ----
  const h = await open(port, 'cli_cc_h', { kind: 'session.create', sessionId: 'sess_compat', visibility: 'private', name: 'H' });
  const st = await h.nextKind('session.state', 5000) as WsMessage & { session: { settings: { compatCode: string } } };
  assert.strictEqual(st.session.settings.compatCode, 'reviewed', 'default policy is reviewed');
  const h2 = await open(port, 'cli_cc_h2', { kind: 'session.create', sessionId: 'sess_compat2', visibility: 'private', compatCode: 'off', name: 'H2' });
  const st2 = await h2.nextKind('session.state', 5000) as WsMessage & { session: { settings: { compatCode: string } } };
  assert.strictEqual(st2.session.settings.compatCode, 'off', 'compatCode read from the create frame');
  h2.close();

  // ---- host toggles, members see it; a member cannot ----
  const sid = 'sess_compat';
  const m = await open(port, 'cli_cc_m', { kind: 'session.join', sessionId: sid });
  await m.nextKind('session.state', 5000);
  h.send({ v: 1, kind: 'lobby.settings', sessionId: sid, settings: { compatCode: 'all' } } as WsMessage);
  assert.ok(await lobbyCompat(h, 'all'), 'host sees the new policy');
  assert.ok(await lobbyCompat(m, 'all'), 'members see the new policy');
  m.send({ v: 1, kind: 'lobby.settings', sessionId: sid, settings: { compatCode: 'off' } } as WsMessage);
  const den = await m.nextKind('error', 5000);
  assert.strictEqual(den.code, 'lobby-denied', 'a member cannot change compatCode');

  // ---- bridge transport: header + full-size chunks are ordinary mission attributes ----
  const chunk = '[' + '1,'.repeat(8998) + '1]';
  assert.ok(chunk.length <= 18000);
  let r = await submit(h, sid, { entityId: 'mission', type: 'mission.attribute', payload: { section: 'EEMCompat', key: 'gf-deformer|0', value: chunk } });
  assert.strictEqual(r.kind, 'op.ack', 'an 18000-character chunk is accepted: ' + JSON.stringify(r).slice(0, 200));
  r = await submit(h, sid, { entityId: 'mission', type: 'mission.attribute', payload: { section: 'EEMCompat', key: 'gf-deformer|h', value: [1, 12345, 1, chunk.length, [678]] } });
  assert.strictEqual(r.kind, 'op.ack', 'the header array is accepted');
  r = await submit(h, sid, { entityId: 'mission', type: 'mission.attribute', payload: { section: 'EEMCompat', key: 'gf-deformer|1', value: '' } });
  assert.strictEqual(r.kind, 'op.ack', 'an emptied stale chunk is accepted');

  // ---- a 400 KB state in one burst (23 chunks + header, as fn_compatBridge sends it), then a late joiner ----
  const N = 23;
  const batch = 'b_compat_' + Date.now();
  const ids: string[] = [];
  for (let i = 0; i < N; i++) {
    const op = makeOp({ sessionId: sid, entityId: 'mission', type: 'mission.attribute', payload: { section: 'EEMCompat', key: 'big-mod|' + i, value: chunk.slice(0, 17990) + String(i).padStart(10, '0') } } as MakeOpOpts);
    (op as Op & { batch?: string }).batch = batch;
    ids.push(String((op as Op & { operationId?: string }).operationId));
    h.send({ v: 1, kind: 'op.submit', op } as WsMessage);
  }
  const hop = makeOp({ sessionId: sid, entityId: 'mission', type: 'mission.attribute', payload: { section: 'EEMCompat', key: 'big-mod|h', value: [1, 'hash', N, N * 18000, new Array(N).fill('x')] } } as MakeOpOpts);
  ids.push(String((hop as Op & { operationId?: string }).operationId));
  h.send({ v: 1, kind: 'op.submit', op: hop } as WsMessage);
  const acked = new Set<string>();
  const deadline = Date.now() + 20000;
  while (acked.size < ids.length && Date.now() < deadline) {
    const msg = await h.next(deadline - Date.now()) as WsMessage & { operationId?: string };
    if (msg.kind === 'op.rejected' || msg.kind === 'error') assert.fail('burst op refused: ' + JSON.stringify(msg).slice(0, 300));
    if (msg.kind === 'op.ack') acked.add(String(msg.operationId));
  }
  assert.strictEqual(acked.size, ids.length, `all ${ids.length} burst ops acknowledged`);
  const late = await foldFor(port, sid, 'cli_cc_late');
  for (let i = 0; i < N; i++) {
    const v = late['EEMCompat.big-mod|' + i];
    assert.ok(typeof v === 'string' && (v as string).length === 18000 && (v as string).endsWith(String(i).padStart(10, '0')), 'late joiner has chunk ' + i);
  }
  assert.strictEqual((late['EEMCompat.big-mod|h'] as unknown[])[2], N, 'late joiner has the header');

  h.close(); m.close();
  return 'compat: compatCode default/create/host-only/sanitised, EEMCompat header and 18000-char chunks accepted, a 23-chunk burst reaches a late joiner';
}

module.exports = { test };
