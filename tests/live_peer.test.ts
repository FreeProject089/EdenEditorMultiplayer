'use strict';
// The live-test peer (tests/e2e/fake_peer.ts) against a local server, with a
// SimEden standing in for the game (what tools/test_live.bat --dry-run relies on).
// It proves the peer script works, so a silent screen in the real Eden points at
// Eden, not at the peer.
const assert = require('assert');
const { SimEden, makeOp, newEntId, sleep, until }: {
  SimEden: new (clientId: string, sessionId: string) => import('./lib/types.ts').SimEdenLike & { ws: { send(o: unknown): void } };
  makeOp(o: { clientId?: string; sessionId?: string; entityId: string; type: string; payload?: unknown; baseRevision?: number }): import('./lib/types.ts').Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
  until(what: string, fn: () => boolean, ms?: number): Promise<void>;
} = require('./helpers.ts');
const { startPeer }: {
  startPeer(o: Record<string, unknown>): { done: Promise<{ sent: Record<string, number>; foreignOps: { type: string; entityId: string; by: string }[]; others: Record<string, { color: unknown; camera: unknown }>; errors: string[] }>; stop(): void };
} = require('./e2e/fake_peer.ts');

async function test(port: number): Promise<string> {
  const sid = 'sess_live_sim';
  const eden = new SimEden('cli_sim_eden', sid);
  await eden.connect(port, 0);
  const send = (o: Record<string, unknown>): void => (eden as unknown as { ws: { send(o: unknown): void } }).ws.send(o);
  send({ v: 1, kind: 'lobby.update', name: 'Eden' });

  const peer = startPeer({ port, session: sid, name: 'FakePeer', color: '#ff8800', stepMs: 200, cycles: 1, waitMs: 5000, log: () => undefined });
  // In the session before Eden acts, so Eden's create reaches the peer as a broadcast. A fixed
  // 300 ms used to stand for this, and a busy machine let the peer join after the create.
  const peerIn = (): boolean => eden.broadcasts.some((b) => b.kind === 'presence.state' && ((b.clients as { name?: string }[]) || []).some((c) => c.name === 'FakePeer'));
  await until('the peer joined', peerIn, 8000);
  // The "real Eden" side: it creates an object and shows presence, like a human editing.
  const mine = newEntId();
  eden.local(makeOp({ sessionId: sid, entityId: mine, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [10, 10, 0], rotation: [0, 0, 0] } }));
  send({ v: 1, kind: 'presence.update', sessionId: sid, clientId: 'cli_sim_eden', name: 'Eden', color: '#00aaff', camera: [[1, 2, 3], [0, 1, 0]], selection: [mine], editing: mine });
  const s = await peer.done;
  // The peer's last frames (the crate's delete, the end of its drag) on their way to Eden.
  const crateDone = (): boolean => {
    const c = eden.allOps.find((o) => o.type === 'entity.create' && (o.payload as { class?: string }).class === 'Box_NATO_Ammo_F');
    return !!c && eden.allOps.some((o) => o.entityId === c.entityId && o.type === 'entity.delete');
  };
  const dragEnded = (): boolean => eden.broadcasts.some((b) => b.kind === 'live.state' && b.name === 'FakePeer' && b.phase === 'end');
  await until('the peer\'s crate deleted and its drag ended, in Eden', () => crateDone() && dragEnded(), 8000);

  assert.deepStrictEqual(s.errors, [], 'peer reported errors');
  assert.ok(s.sent.creates >= 2 && s.sent.moves >= 3 && s.sent.rotates >= 1 && s.sent.deletes >= 2, 'peer ran a full cycle: ' + JSON.stringify(s.sent));
  assert.ok(s.sent.presence >= 3, 'peer sent presence updates');
  // What the game would see: the peer's ops arrived, in order, and the crate is gone at the end.
  const crateCreate = eden.allOps.find((o) => o.type === 'entity.create' && (o.payload as { class?: string }).class === 'Box_NATO_Ammo_F');
  assert.ok(crateCreate, 'Eden received the crate create');
  const id = (crateCreate as { entityId: string }).entityId;
  const kinds = eden.allOps.filter((o) => o.entityId === id).map((o) => o.type);
  assert.deepStrictEqual(kinds, ['entity.create', 'entity.transform', 'entity.transform', 'entity.transform', 'entity.transform', 'entity.transform', 'entity.delete'], 'crate lifecycle: ' + kinds.join(','));
  const ent = (eden.state.entities || {})[id];
  assert.ok(!ent || ent.deleted, 'the crate is deleted in Eden after the cycle');
  // Not the LAST presence.state: by then the peer has said goodbye and left.
  let fp: { name?: string; camera?: unknown } | undefined;
  for (const b of eden.broadcasts) {
    if (b.kind !== 'presence.state') continue;
    const row = ((b.clients as { name?: string; camera?: unknown }[]) || []).find((c) => c.name === 'FakePeer' && Array.isArray(c.camera));
    if (row) fp = row;
  }
  assert.ok(fp, 'Eden sees a peer named FakePeer in presence.state');
  assert.ok(fp !== undefined && Array.isArray(fp.camera) && (fp.camera as unknown[]).length === 2, 'FakePeer camera is [pos, dir]');
  const anyWithSel = eden.broadcasts.some((b) => b.kind === 'presence.state' && ((b.clients as { name?: string; selection?: unknown[] }[]) || []).some((c) => c.name === 'FakePeer' && (c.selection || []).length > 0));
  assert.ok(anyWithSel, 'FakePeer selection reached Eden at some point');
  // And the other direction: the peer prints what the real Eden sends.
  assert.ok(s.foreignOps.some((o) => o.entityId === mine && o.type === 'entity.create'), 'peer received Eden\'s create');
  assert.ok(s.others['Eden'], 'peer saw Eden in presence.state');
  // K7: the peer streamed a drag; the SimEden got live.state (not ops) and the ghosts end.
  assert.ok(s.sent.live >= 25 && s.sent.liveEnds >= 1, 'peer streamed live.update: ' + JSON.stringify(s.sent));
  const liveFrames = eden.broadcasts.filter((b) => b.kind === 'live.state' && b.name === 'FakePeer');
  assert.ok(liveFrames.some((b) => b.phase === 'drag') && liveFrames.some((b) => b.phase === 'end'), 'Eden received live.state drag then end');
  assert.ok(liveFrames.length <= s.sent.live + s.sent.liveEnds, 'live.state is relayed, never multiplied');
  assert.ok(liveFrames.every((b) => typeof b.clientId === 'string' && b.color !== undefined), 'live.state carries clientId, name, colour');

  // K7 relay in isolation: two members, sanitising, rate limit, no storage.
  const sid2 = 'sess_live_k7';
  const a = new SimEden('cli_k7_a', sid2);
  const b = new SimEden('cli_k7_b', sid2);
  await a.connect(port, 0);
  await b.connect(port, 0);
  const sa = (o: Record<string, unknown>): void => (a as unknown as { ws: { send(o: unknown): void } }).ws.send(o);
  const kent = newEntId();
  const liveOf = (): Record<string, unknown>[] => b.broadcasts.filter((m) => m.kind === 'live.state') as unknown as Record<string, unknown>[];
  // Everything a's frames so far made the server send b is in b's hands: a's pong says the server
  // has handled them (one connection's frames are handled in order), and b's pong, queued after any
  // relay to b, says b has read it. "Nothing came" is then a fact, not a guess after a sleep.
  const fence = async (): Promise<void> => {
    sa({ v: 1, kind: 'ping' });
    await a.waitFor('pong', 8000);
    (b as unknown as { ws: { send(o: unknown): void } }).ws.send({ v: 1, kind: 'ping' });
    await b.waitFor('pong', 8000);
  };
  sa({ v: 1, kind: 'live.update', sessionId: sid2, items: [{ entityId: kent, pos: [1, 2, 3], rot: [0, 0, 90] }], phase: 'drag' });
  await fence();
  assert.strictEqual(liveOf().length, 1, 'one live.update gives one live.state');
  const f = liveOf()[0] as { clientId: string; items: { entityId: string; pos: number[]; rot: number[] }[]; phase: string; revision?: unknown };
  assert.strictEqual(f.clientId, 'cli_k7_a');
  assert.strictEqual(f.phase, 'drag');
  assert.deepStrictEqual(f.items[0].pos, [1, 2, 3]);
  assert.strictEqual(f.revision, undefined, 'a live frame has no revision');
  assert.ok(!a.broadcasts.some((m) => m.kind === 'live.state'), 'the sender does not get its own frame back');
  // sanitising: non-finite / huge / bad uuid items are dropped, over 32 is capped
  const before = liveOf().length;
  sa({ v: 1, kind: 'live.update', sessionId: sid2, items: [{ entityId: 'not a uuid!', pos: [1, 2, 3], rot: [0, 0, 0] }, { entityId: kent, pos: [1e30, 0, 0], rot: [0, 0, 0] }, { entityId: kent, pos: ['x', 0, 0], rot: [0, 0, 0] }], phase: 'drag' });
  await fence();
  const bad = liveOf().slice(before);
  assert.ok(bad.every((m) => ((m.items as unknown[]) || []).length === 0), 'bad items are not relayed');
  await sleep(300);
  const many = Array.from({ length: 40 }, (_, i) => ({ entityId: 'ent_k7_' + i, pos: [i, 0, 0], rot: [0, 0, 0] }));
  const before2 = liveOf().length;
  sa({ v: 1, kind: 'live.update', sessionId: sid2, items: many, phase: 'drag' });
  await fence();
  const capped = liveOf().slice(before2);
  assert.ok(capped.every((m) => ((m.items as unknown[]) || []).length <= 32), 'at most 32 items per frame');
  // rate limit: a tight burst of 60 frames is throttled well below 60
  await sleep(300);
  const before3 = liveOf().length;
  for (let i = 0; i < 60; i += 1) sa({ v: 1, kind: 'live.update', sessionId: sid2, items: [{ entityId: kent, pos: [i, 0, 0], rot: [0, 0, 0] }], phase: 'drag' });
  await fence();
  const burst = liveOf().length - before3;
  assert.ok(burst >= 1 && burst < 30, 'live.update is rate-limited per client, relayed ' + burst + ' of 60');
  // an end frame is never swallowed by the limiter's cadence for the next drag
  await sleep(300);
  sa({ v: 1, kind: 'live.update', sessionId: sid2, items: [], phase: 'end' });
  await fence();
  assert.ok(liveOf().some((m) => m.phase === 'end'), 'phase end is relayed');
  // never stored: no revision, no ops
  assert.strictEqual(b.allOps.length, 0, 'live frames never become ops');
  assert.strictEqual(b.lastApplied, 0, 'live frames never advance the revision');
  // a connection that is not a member of the session cannot relay
  const outsider = new SimEden('cli_k7_out', 'sess_live_other');
  await outsider.connect(port, 0);
  const n0 = liveOf().length;
  (outsider as unknown as { ws: { send(o: unknown): void } }).ws.send({ v: 1, kind: 'live.update', sessionId: sid2, items: [{ entityId: kent, pos: [9, 9, 9], rot: [0, 0, 0] }], phase: 'drag' });
  // The outsider's frame handled (its pong), then a's and b's fence: a relay would be in b's hands.
  (outsider as unknown as { ws: { send(o: unknown): void } }).ws.send({ v: 1, kind: 'ping' });
  await outsider.waitFor('pong', 8000);
  await fence();
  assert.strictEqual(liveOf().length, n0, 'a non-member cannot inject live.state into another session');
  outsider.close(); a.close(); b.close();
  eden.close();
  return `live peer vs SimEden: ${JSON.stringify(s.sent)}, Eden saw FakePeer (camera+selection), peer saw ${s.foreignOps.length} Eden op(s)`;
}

module.exports = { test };
