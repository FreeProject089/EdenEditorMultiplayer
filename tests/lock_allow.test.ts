'use strict';
// Who may come in (0.7.0, features `lock` and `allowList`), on the wire as the game and the app speak it:
//   * a locked session refuses a newcomer (session-locked), and its member comes back to its own slot;
//   * an allow-list refuses whoever is not a listed person (not-listed), whatever name it types;
//   * an invite lets one person in once, hands them their identity secret, and lists them;
//   * allow.state / allow.invite carry the fields docs/dev/protocol.md names, for the host only.
// The server-side bypass tests (tunnelled strangers, the server lock, moderators, passes, restarts) are in
// server-rs/tests/access.rs; this file pins the frames the two clients code against.
const assert = require('assert');
import type { WsMessage } from './lib/types.ts';
const { WsClient }: { WsClient: new () => any } = require('./helpers.ts');

type Frame = WsMessage & Record<string, any>;

/** A join and what came back: the session.state, the identity secret if one came, or the error code. */
async function join(port: number, frame: Record<string, unknown>): Promise<{ ws: any; state?: Frame; secret: string; error?: string }> {
  const ws = new WsClient();
  await ws.connect(port);
  ws.send(Object.assign({ v: 1, kind: 'session.join' }, frame));
  let secret = '';
  for (;;) {
    const m: Frame = await ws.next(8000);
    if (m.kind === 'identity.state') secret = String(m.idToken || '');
    else if (m.kind === 'session.state') return { ws, state: m, secret };
    else if (m.kind === 'error') { ws.close(); return { ws: null, secret, error: String(m.code) }; }
  }
}

/** Send a frame and wait for the answer of `kind` that `fits` (a lobby.state from an earlier join can still be queued). */
async function ask(ws: any, frame: Record<string, unknown>, kind: string, fits: (m: Frame) => boolean = () => true): Promise<Frame> {
  ws.send(Object.assign({ v: 1 }, frame));
  for (;;) {
    const m: Frame = await ws.next(8000);
    if ((m.kind === kind && fits(m)) || m.kind === 'error') return m;
  }
}

async function test(port: number): Promise<string> {
  const sid = 'sess_lockwire';
  const host = await join(port, { sessionId: sid, clientId: 'cli_lw_host', name: 'Host', idToken: '' });
  const feats: string[] = host.state!.features || [];
  assert.ok(feats.indexOf('lock') >= 0 && feats.indexOf('allowList') >= 0, 'both features announced: ' + feats.join(','));
  assert.strictEqual(host.state!.session.settings.locked, false, 'session.state.session.settings.locked, false by default');
  assert.strictEqual(host.state!.session.settings.allowList, false, 'session.state.session.settings.allowList, false by default');
  const bob = await join(port, { sessionId: sid, clientId: 'cli_lw_bob', name: 'Bob' });
  const bobTok: string = bob.state!.you.resumeToken;

  // ---- the lock -------------------------------------------------------------------------------------------------
  const ls = await ask(host.ws, { kind: 'lobby.settings', sessionId: sid, settings: { locked: true } }, 'lobby.state', (m) => m.settings && m.settings.locked === true);
  assert.strictEqual(ls.kind, 'lobby.state');
  assert.strictEqual(ls.settings.locked, true, 'lobby.state.settings.locked');
  assert.strictEqual((await join(port, { sessionId: sid, clientId: 'cli_lw_new', name: 'New' })).error, 'session-locked');
  bob.ws.close();
  await new Promise((r) => setTimeout(r, 200));
  assert.strictEqual((await join(port, { sessionId: sid, clientId: 'cli_lw_bob', name: 'Bob' })).error, 'session-locked', 'a client id alone is no slot');
  const back = await join(port, { sessionId: sid, clientId: 'cli_lw_bob', name: 'Bob', resumeToken: bobTok });
  assert.ok(back.state, 'the member with its slot token comes back');

  // ---- the list and an invite ---------------------------------------------------------------------------------------
  await ask(host.ws, { kind: 'lobby.settings', sessionId: sid, settings: { locked: false, allowList: true } }, 'lobby.state', (m) => m.settings && m.settings.allowList === true);
  assert.strictEqual((await join(port, { sessionId: sid, clientId: 'cli_lw_eve', name: 'Host', idToken: '' })).error, 'not-listed', 'a name is not a person');
  const denied = await ask(back.ws, { kind: 'allow.invite', sessionId: sid }, 'allow.invite');
  assert.strictEqual(denied.code, 'lobby-denied', 'an editor makes no invite');
  const inv = await ask(host.ws, { kind: 'allow.invite', sessionId: sid, reqId: 'inv1' }, 'allow.invite');
  assert.ok(/^eeml_[0-9a-f]{64}$/.test(inv.invite) && inv.expiresAt > Date.now() && inv.sessionId === sid && inv.reqId === 'inv1', JSON.stringify(inv));
  assert.strictEqual((await join(port, { sessionId: sid, clientId: 'cli_lw_old', name: 'Old', invite: inv.invite })).error, 'not-listed', 'no idToken: an older game cannot be listed, and the invite stays');
  const dan = await join(port, { sessionId: sid, clientId: 'cli_lw_dan', name: 'Dan', idToken: '', invite: inv.invite });
  assert.ok(dan.state && /^eemid_[0-9a-f]{64}$/.test(dan.secret), 'in on the invite, with a secret to keep');
  assert.strictEqual((await join(port, { sessionId: sid, clientId: 'cli_lw_fay', name: 'Fay', idToken: '', invite: inv.invite })).error, 'not-listed', 'one use');
  dan.ws.close();
  const dan2 = await join(port, { sessionId: sid, clientId: 'cli_lw_dan2', name: 'Dan', idToken: dan.secret });
  assert.ok(dan2.state, 'listed: back from a new client id with the secret alone');

  const st = await ask(host.ws, { kind: 'allow.get', sessionId: sid, reqId: 'g1' }, 'allow.state');
  assert.strictEqual(st.reqId, 'g1');
  assert.deepStrictEqual([st.sessionId, st.locked, st.allowList, st.invites], [sid, false, true, 0]);
  assert.strictEqual(st.people.length, 1);
  const p = st.people[0];
  assert.ok(/^per_[0-9a-f]{16}$/.test(p.personId) && p.name === 'Dan' && p.by === 'invite' && p.addedAt > 0, JSON.stringify(p));
  const rm = await ask(host.ws, { kind: 'allow.remove', sessionId: sid, personId: 'per_0000000000000000' }, 'allow.state');
  assert.strictEqual(rm.code, 'unknown-person');

  [host.ws, back.ws, dan2.ws].forEach((w) => w.close());
  return 'lock and allow-list on the wire: session-locked for a newcomer and a bare client id, the slot token comes back; not-listed for a name; an invite works once, needs an idToken, hands a secret and lists the person; allow.state and allow.invite fields as documented';
}

module.exports = { test };
