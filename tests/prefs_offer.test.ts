'use strict';
// "Share my editor preferences", seen from three clients: a member's offer reaches the others as
// prefs.state, never comes back to the sender, is refused whole when malformed or too soon, and is
// not replayed to someone who joins afterwards (the server keeps nothing of it).
const assert = require('assert');
import type { WsMessage } from './lib/types.ts';
const { WsClient } = require('./helpers.ts');

type Frame = WsMessage & Record<string, any>;

async function none(c: any, kind: string, ms: number): Promise<boolean> {
  try { await c.nextKind(kind, ms); return false; } catch (_) { return true; }
}

async function test(port: number): Promise<string> {
  const RUN = String(Date.now() % 100000);
  const SID = 'sess_prefs_' + RUN;
  const open: { close(): void }[] = [];
  const join = async (cid: string) => {
    const c = new WsClient(); open.push(c); await c.connect(port);
    c.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: cid, name: cid, world: 'Altis' } as WsMessage);
    return { c, st: await c.nextKind('session.state') as Frame };
  };
  try {
    const { c: a, st } = await join('pf_a_' + RUN);
    assert.ok(st.features.includes('prefsOffer'), 'the server announces the feature: ' + JSON.stringify(st.features));
    const { c: b } = await join('pf_b_' + RUN);
    const offer = (items: unknown) => ({ v: 1, kind: 'prefs.offer', sessionId: SID, clientId: 'pf_a_' + RUN, items }) as unknown as WsMessage;

    a.send(offer([['camSpeed', 'fast']]));
    assert.strictEqual(((await a.nextKind('error')) as Frame).code, 'prefs-bad-payload');
    a.send(offer([['camSpeed', 2.5], ['gridSnap', true]]));
    const got = await b.nextKind('prefs.state') as Frame;
    assert.strictEqual(got.clientId, 'pf_a_' + RUN);
    assert.deepStrictEqual(got.items, [['camSpeed', 2.5], ['gridSnap', true]]);
    assert.ok(await none(a, 'prefs.state', 400), 'the sender does not get its own offer back');
    a.send(offer([['camSpeed', 3]]));
    assert.strictEqual(((await a.nextKind('error')) as Frame).code, 'prefs-rate-limited');

    const { c: late } = await join('pf_c_' + RUN);
    assert.ok(await none(late, 'prefs.state', 600), 'a later joiner is sent no offer');
  } finally {
    for (const c of open) { try { c.close(); } catch (_) { /* already closed */ } }
  }
  return 'prefs offer: relayed to the others, not to the sender, bad payload and rate limit refused, not replayed on join';
}

module.exports = { test };
