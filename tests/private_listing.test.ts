'use strict';
// A private session is seen by the people in it and by nobody else: the owner's rule for 0.7
// ("visible only to the people invited and to the server's admins"). The HTTP listing (anonymous,
// admin token, creator token) is in functional_server.test.ts; this file covers the socket side:
// the member, who joined with the code and holds no creator token, the dock's own list
// (ui.query sessions), a kick (new code, the kicked one kept out), and what a stranger hears
// about a private id. The server tests in server-rs/tests/private.rs add another machine's view
// (tunnelled sockets, the admin token, the address ban, a restart).
const assert = require('assert');
const http = require('node:http');
import type { WsMessage } from './lib/types.ts';
const { WsClient } = require('./helpers.ts');

interface Listing { sessions: { sessionId: string }[] }
interface UiList { ok: boolean; error?: string; data?: { lobbies?: { sessionId?: string }[] } }

function get(port: number, path: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path, headers }, (res: { statusCode: number; on(e: string, f: (c?: Buffer) => void): void }) => {
      let body = '';
      res.on('data', (c?: Buffer) => { body += String(c); });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
  });
}

async function test(port: number): Promise<string> {
  const RUN = String(Date.now() % 100000);
  const SID = 'sess_priv_list_' + RUN;
  const open: { close(): void }[] = [];
  const client = async () => { const c = new WsClient(); open.push(c); await c.connect(port); return c; };
  const dock = async (c: { send(m: WsMessage): void; nextKind(k: string): Promise<WsMessage> }, reqId: number, params?: object) => {
    c.send({ v: 1, kind: 'ui.query', reqId, view: 'sessions', params: params || {} } as WsMessage);
    const r = await c.nextKind('ui.result') as WsMessage & UiList;
    assert.strictEqual(r.ok, true, 'ui.query sessions answers');
    return ((r.data && r.data.lobbies) || []).map((l) => String(l.sessionId));
  };
  try {
    const host = await client();
    host.send({ v: 1, kind: 'session.create', sessionId: SID, clientId: 'pl_host_' + RUN, name: 'host', visibility: 'private' } as WsMessage);
    const made = await host.nextKind('session.created') as WsMessage & { code?: string; creatorToken?: string };
    assert.ok(typeof made.code === 'string' && made.code !== '', 'the host gets a join code');
    const code = String(made.code);

    // A member: joined with the code, no creator token.
    const member = await client();
    member.send({ v: 1, kind: 'session.join', sessionId: SID, code, clientId: 'pl_member_' + RUN, name: 'member', since: 0 } as WsMessage);
    await member.nextKind('session.state');
    member.send({ v: 1, kind: 'session.list' } as WsMessage);
    const ml = await member.nextKind('session.list') as WsMessage & Listing;
    assert.ok(ml.sessions.some((s) => s.sessionId === SID), 'a member sees the private session it is in');

    // A stranger on the same server: not in session.list, not in the dock's list.
    const stranger = await client();
    stranger.send({ v: 1, kind: 'session.list' } as WsMessage);
    const sl = await stranger.nextKind('session.list') as WsMessage & Listing;
    assert.ok(!sl.sessions.some((s) => s.sessionId === SID), 'a stranger does not see it in session.list');
    assert.ok(!JSON.stringify(sl).includes(code), 'the listing never carries the code');
    assert.ok(!(await dock(stranger, 4242)).includes(SID), 'the dock list (ui.query sessions) does not carry it for a stranger');

    // The dock list now shows a private session to its own people: a member, and its creator by
    // the token it was given (params.creatorToken). Never with the code.
    member.send({ v: 1, kind: 'ui.query', reqId: 4243, view: 'sessions' } as WsMessage);
    const mu = await member.nextKind('ui.result') as WsMessage & UiList;
    assert.ok(((mu.data && mu.data.lobbies) || []).some((l) => l.sessionId === SID), 'a member sees its private session in the dock list');
    assert.ok(!JSON.stringify(mu).includes(code), 'the dock list never carries the code');
    const owner = await client();
    assert.ok((await dock(owner, 4244, { creatorToken: made.creatorToken })).includes(SID), 'the creator token shows it in the dock list');
    assert.ok(!(await dock(owner, 4245, { creatorToken: 'f'.repeat(64) })).includes(SID), 'a wrong creator token shows nothing');

    // A stranger asking for its views hears what an unknown id gets.
    stranger.send({ v: 1, kind: 'ui.query', reqId: 4246, view: 'status', params: { sessionId: SID } } as WsMessage);
    const v1 = await stranger.nextKind('ui.result') as WsMessage & UiList;
    stranger.send({ v: 1, kind: 'ui.query', reqId: 4246, view: 'status', params: { sessionId: 'sess_priv_none_' + RUN } } as WsMessage);
    const v2 = await stranger.nextKind('ui.result') as WsMessage & UiList;
    assert.deepStrictEqual(v1, v2, 'a private id and an unknown one answer alike');
    assert.strictEqual(v1.error, 'unknown-session');

    // A kick: the kicked socket is closed, the code changes for the people still in (lobby.state
    // carries it), and the old code opens nothing any more.
    const kicked = await client();
    kicked.send({ v: 1, kind: 'session.join', code, clientId: 'pl_kicked_' + RUN, name: 'kicked' } as WsMessage);
    await kicked.nextKind('session.state');
    host.send({ v: 1, kind: 'lobby.kick', clientId: 'pl_kicked_' + RUN } as WsMessage);
    const k = await kicked.nextKind('kicked') as WsMessage & { reason?: string };
    assert.strictEqual(k.reason, 'kicked by host');
    let lobby: WsMessage & { code?: string; bans?: { clientId: string }[] } = { v: 1, kind: '' };
    for (let i = 0; i < 10 && !(lobby.bans && lobby.bans.length); i++) lobby = await member.nextKind('lobby.state') as typeof lobby;
    assert.ok(typeof lobby.code === 'string' && lobby.code !== '' && lobby.code !== code, 'lobby.state carries a new code: ' + JSON.stringify(lobby.code));
    assert.ok((lobby.bans || []).some((b) => b.clientId === 'pl_kicked_' + RUN), 'and the ban, by client id');
    const late = await client();
    late.send({ v: 1, kind: 'session.join', code, clientId: 'pl_late_' + RUN, name: 'late' } as WsMessage);
    assert.strictEqual((await late.nextKind('error') as WsMessage & { code?: string }).code, 'bad-code', 'the old code is dead');
    const back = await client();
    back.send({ v: 1, kind: 'session.join', code: lobby.code, clientId: 'pl_kicked_' + RUN, name: 'kicked' } as WsMessage);
    assert.strictEqual((await back.nextKind('error') as WsMessage & { code?: string }).code, 'banned', 'the kicked client id is kept out');
    host.send({ v: 1, kind: 'lobby.unban', clientId: 'pl_kicked_' + RUN } as WsMessage);
    // Lifted when the server says so: a lobby.state with no ban left.
    let lifted: WsMessage & { bans?: unknown[] } = { v: 1, kind: '', bans: [1] };
    for (let i = 0; i < 20 && lifted.bans; i++) lifted = await host.nextKind('lobby.state') as typeof lifted;
    assert.ok(!lifted.bans, 'the host sees the ban lifted');
    const again = await client();
    again.send({ v: 1, kind: 'session.join', code: lobby.code, clientId: 'pl_kicked_' + RUN, name: 'kicked' } as WsMessage);
    await again.nextKind('session.state');

    // /health from another machine (a tunnel's header) counts the public sessions only.
    const here = JSON.parse((await get(port, '/health', {})).body) as { sessions: number };
    const afar = JSON.parse((await get(port, '/health', { 'cf-ray': '1-AMS', 'cf-connecting-ip': '198.51.100.77' })).body) as { sessions: number };
    assert.ok(here.sessions >= 1 && afar.sessions === here.sessions - 1, '/health: ' + here.sessions + ' here, ' + afar.sessions + ' from afar');
  } finally {
    for (const c of open) { try { c.close(); } catch (_) { /* already closed */ } }
  }
  return 'private listing: members and the creator see a private session in the dock list, a stranger does not and hears what an unknown id gets; a kick changes the code and keeps the kicked out until lifted; /health from afar counts public sessions';
}

module.exports = { test };
