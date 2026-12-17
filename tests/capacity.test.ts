'use strict';
// Capacity features: the configurable members-per-session cap, delta presence with old
// and new clients mixed, and the slow-socket policy (ephemeral frames dropped, ops never).
const assert = require('assert');
import type { SimEdenLike, WsMessage } from './lib/types.ts';
const { SimEden, sleep, makeOp }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike & { caps: string[] | undefined };
  sleep(ms: number): Promise<void>;
  makeOp(o: Record<string, unknown>): any;
} = require('./helpers.ts');
// srv is null against an external server binary (tests/server_target.ts): the cap is then read from the
// wire, and the slow-socket part (it fakes a full socket buffer in process) is covered by the Rust unit tests.
const target: {
  external: boolean;
  startServer(o: Record<string, unknown>): Promise<{ port: number; close(): Promise<void> }>;
} = require('./server_target.ts');

async function until(f: () => boolean, ms?: number): Promise<void> {
  const end = Date.now() + (ms || 5000);
  while (!f()) { if (Date.now() > end) throw new Error('timeout'); await sleep(25); }
}
async function start(o: Record<string, unknown>): Promise<{ srv: { close(): Promise<void> }; port: number }> {
  // A fresh data folder: the default one keeps sessions (and their member slots) from earlier runs.
  const dataDir = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'eem-cap-'));
  const s = await target.startServer(Object.assign({ dataDir }, o));
  const close = async (): Promise<void> => { await s.close(); require('fs').rmSync(dataDir, { recursive: true, force: true }); };
  return { srv: { close }, port: s.port };
}
/** The members cap a server applies, read from the wire: what a session asking for 999 is given. */
async function capOf(port: number, sid: string): Promise<number> {
  const r = await fetch(`http://127.0.0.1:${port}/v1/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: sid, settings: { maxPlayers: 999, visibility: 'public' } }) });
  assert.ok(r.ok, 'session create ' + r.status);
  const l = await (await fetch(`http://127.0.0.1:${port}/v1/sessions`)).json() as { lobbies: { sessionId: string; maxPlayers: number }[] };
  const row = l.lobbies.find((x) => x.sessionId === sid);
  return row ? row.maxPlayers : -1;
}
const kinds = (c: SimEdenLike, k: string): any[] => c.broadcasts.filter((b) => b.kind === k) as any[];

async function test(_port: number): Promise<string> {
  // ---- 1. the cap: default 128, ceiling 256, configurable, enforced as session-full ----
  const d = await start({});
  assert.strictEqual(await capOf(d.port, 'sess_cap_default'), 128, 'default cap, on the wire');
  await d.srv.close();
  const h = await start({ maxPlayersPerSession: 9999 });
  assert.strictEqual(await capOf(h.port, 'sess_cap_ceiling'), 256, 'hard ceiling, on the wire');
  await h.srv.close();

  const { srv, port } = await start({ maxPlayersPerSession: 3 });
  try {
    const r = await fetch(`http://127.0.0.1:${port}/v1/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'sess_capacity', settings: { maxPlayers: 100, visibility: 'public' } }) });
    assert.ok(r.ok, 'session create ' + r.status);
    const l = await (await fetch(`http://127.0.0.1:${port}/v1/sessions`)).json() as { lobbies: { sessionId: string; maxPlayers: number }[] };
    assert.strictEqual((l.lobbies.find((x) => x.sessionId === 'sess_capacity') || { maxPlayers: -1 }).maxPlayers, 3, 'clamped, on the wire');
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
  // Needs a socket that stops reading, which only the server can fake: server-rs
  // transport::tests::slow_sockets_skip_presence_and_live_but_get_ops.

  return 'capacity: cap default 128 / ceiling 256 / configurable and answered as session-full; presence.delta for presence-delta clients next to old full-state clients (slow sockets: server-rs unit test)';
}

module.exports = { test };
