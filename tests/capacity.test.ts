'use strict';
// Capacity features: the configurable members-per-session cap, delta presence with old
// and new clients mixed, and the slow-socket policy (ephemeral frames dropped, ops never).
const assert = require('assert');
import type { SimEdenLike, WsMessage } from '../server/src/types.ts';
const { SimEden, sleep, makeOp }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike & { caps: string[] | undefined };
  sleep(ms: number): Promise<void>;
  makeOp(o: Record<string, unknown>): any;
} = require('./helpers.ts');
const { createServer }: {
  createServer(opts?: Record<string, unknown>): { httpServer: import('http').Server; sessions: any; peers: Set<any>; close(): Promise<void> };
} = require('../server/src/server.ts');

async function until(f: () => boolean, ms?: number): Promise<void> {
  const end = Date.now() + (ms || 5000);
  while (!f()) { if (Date.now() > end) throw new Error('timeout'); await sleep(25); }
}
async function start(o: Record<string, unknown>): Promise<{ srv: ReturnType<typeof createServer>; port: number }> {
  // A fresh data folder: the default one keeps sessions (and their member slots) from earlier runs.
  const dataDir = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'eem-cap-'));
  const srv = createServer(Object.assign({ dataDir }, o));
  await new Promise<void>((r) => srv.httpServer.listen(0, '127.0.0.1', () => r()));
  const a = srv.httpServer.address();
  return { srv, port: typeof a === 'object' && a ? a.port : 0 };
}
const kinds = (c: SimEdenLike, k: string): any[] => c.broadcasts.filter((b) => b.kind === k) as any[];

async function test(_port: number): Promise<string> {
  // ---- 1. the cap: default 128, ceiling 256, configurable, enforced as session-full ----
  const d = await start({});
  assert.strictEqual(d.srv.sessions.maxPlayersCap, 128, 'default cap');
  await d.srv.close();
  const h = await start({ maxPlayersPerSession: 9999 });
  assert.strictEqual(h.srv.sessions.maxPlayersCap, 256, 'hard ceiling');
  await h.srv.close();

  const { srv, port } = await start({ maxPlayersPerSession: 3 });
  try {
    const r = await fetch(`http://127.0.0.1:${port}/v1/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'sess_capacity', settings: { maxPlayers: 100, visibility: 'public' } }) });
    assert.ok(r.ok, 'session create ' + r.status);
    assert.strictEqual(srv.sessions.get('sess_capacity').settings.maxPlayers, 3, 'a request above the server cap is clamped');
    const m1 = new SimEden('cli_cap1', 'sess_capacity'); await m1.connect(port);
    const m2 = new SimEden('cli_cap2', 'sess_capacity'); await m2.connect(port);
    const m3 = new SimEden('cli_cap3', 'sess_capacity'); await m3.connect(port);
    const m4 = new SimEden('cli_cap4', 'sess_capacity');
    await assert.rejects(() => m4.connect(port), /session-full/, 'the fourth member is refused with the pre-existing session-full code');
    [m1, m2, m3].forEach((c) => c.close());

    // ---- 2. delta presence with old and new clients mixed ----
    const sid = 'sess_pdelta';
    const O = new SimEden('cli_old', sid); await O.connect(port);                       // old client: no caps
    const N1 = new SimEden('cli_new1', sid); N1.caps = ['presence-delta']; await N1.connect(port);
    const N2 = new SimEden('cli_new2', sid); N2.caps = ['presence-delta']; await N2.connect(port);
    const pu = (c: SimEdenLike, x: number): void => c.ws.send({ v: 1, kind: 'presence.update', sessionId: sid, camera: [[x, 0, 10], [0, 1, 0]] } as unknown as WsMessage);
    pu(O, 1); pu(N1, 2); pu(N2, 3);
    await until(() => kinds(O, 'presence.state').some((p) => p.clients.length === 3) && kinds(N1, 'presence.state').length > 0 && kinds(N2, 'presence.state').length > 0);
    assert.ok(Number.isInteger(kinds(N1, 'presence.state').slice(-1)[0].seq), 'full states carry a seq (additive field)');
    assert.strictEqual(kinds(O, 'presence.delta').length, 0, 'an old client never receives presence.delta');
    // one member moves: new clients get a delta of one entry, the old one still gets the full list
    const fullsBefore = kinds(O, 'presence.state').length;
    await sleep(600);
    pu(N1, 50);
    await until(() => kinds(N2, 'presence.delta').length > 0 && kinds(O, 'presence.state').length > fullsBefore);
    const dl = kinds(N2, 'presence.delta').slice(-1)[0];
    assert.strictEqual(dl.clients.length, 1, 'delta carries only what changed');
    assert.strictEqual(dl.clients[0].clientId, 'cli_new1');
    assert.deepStrictEqual(dl.gone, []);
    assert.ok(Number.isInteger(dl.base) && dl.base < dl.seq, 'delta chains base -> seq');
    assert.strictEqual(kinds(O, 'presence.state').slice(-1)[0].clients.length, 3, 'the old client keeps the whole list');
    assert.strictEqual(kinds(O, 'presence.delta').length, 0, 'still no delta for the old client');
    // a member leaves: the delta names the id that is gone
    O.close();
    await until(() => kinds(N2, 'presence.delta').some((x) => Array.isArray(x.gone) && x.gone.includes('cli_old')));
    [N1, N2].forEach((c) => c.close());
  } finally { await srv.close(); }

  // ---- 3. slow socket: ephemeral frames are skipped, ops never ----
  const s = await start({ slowSocketBytes: 1000 });
  try {
    const sid = 'sess_slow';
    const A = new SimEden('cli_slowA', sid); await A.connect(s.port);
    const B = new SimEden('cli_slowB', sid); await B.connect(s.port);
    const peerB = Array.from(s.srv.peers).find((p: any) => p.clientId === 'cli_slowB') as any;
    assert.ok(peerB, 'peer of B found');
    Object.defineProperty(peerB.socket, 'writableLength', { get: () => 5000, configurable: true }); // pretend B stopped reading
    const base = { p: kinds(B, 'presence.state').length, l: kinds(B, 'live.state').length };
    A.ws.send({ v: 1, kind: 'presence.update', sessionId: sid, camera: [[7, 7, 7], [0, 1, 0]] } as unknown as WsMessage);
    A.ws.send({ v: 1, kind: 'live.update', sessionId: sid, phase: 'drag', items: [{ entityId: 'ent_x', pos: [1, 2, 3], rot: [0, 0, 0] }] } as unknown as WsMessage);
    await sleep(800);
    assert.strictEqual(kinds(B, 'presence.state').length, base.p, 'presence is not sent to a slow socket');
    assert.strictEqual(kinds(B, 'live.state').length, base.l, 'live is not sent to a slow socket');
    const before = B.allOps.length;
    for (let i = 0; i < 5; i++) {
      A.local(makeOp({ sessionId: sid, entityId: 'ent_slow_' + i, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [i, 0, 0], rotation: [0, 0, 0] } }));
    }
    await until(() => B.allOps.length >= before + 5);
    // it recovers: once the queue drains the next presence reaches it again
    Object.defineProperty(peerB.socket, 'writableLength', { get: () => 0, configurable: true });
    A.ws.send({ v: 1, kind: 'presence.update', sessionId: sid, camera: [[8, 8, 8], [0, 1, 0]] } as unknown as WsMessage);
    await until(() => kinds(B, 'presence.state').length > base.p);
    [A, B].forEach((c) => c.close());
  } finally { await s.srv.close(); }

  return 'capacity: cap default 128 / ceiling 256 / configurable and answered as session-full; presence.delta for presence-delta clients next to old full-state clients; slow sockets skip presence/live but always get ops';
}

module.exports = { test };
