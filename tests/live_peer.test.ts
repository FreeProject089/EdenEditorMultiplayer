'use strict';
// The live-test peer (tests/e2e/fake_peer.ts) against a local server, with a
// SimEden standing in for the real game. This is what tools/test_live.bat
// --dry-run relies on: it proves the peer script itself works (joins, creates /
// moves / rotates / deletes, sends presence, reads what the other side sends)
// so that a silent screen in the real Eden points at Eden, not at the peer.
// Nothing here says the real Eden renders anything: only a human with the game does.
const assert = require('assert');
const { SimEden, makeOp, newEntId, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => import('../server/src/types.ts').SimEdenLike & { ws: { send(o: unknown): void } };
  makeOp(o: { clientId?: string; sessionId?: string; entityId: string; type: string; payload?: unknown; baseRevision?: number }): import('../server/src/types.ts').Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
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

  const peer = startPeer({ port, session: sid, name: 'FakePeer', color: '#ff8800', stepMs: 200, durationMs: 1, waitMs: 5000, log: () => undefined });
  await sleep(300);
  // The "real Eden" side: it creates an object and shows presence, like a human editing.
  const mine = newEntId();
  eden.local(makeOp({ sessionId: sid, entityId: mine, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [10, 10, 0], rotation: [0, 0, 0] } }));
  send({ v: 1, kind: 'presence.update', sessionId: sid, clientId: 'cli_sim_eden', name: 'Eden', color: '#00aaff', camera: [[1, 2, 3], [0, 1, 0]], selection: [mine], editing: mine });
  const s = await peer.done;
  await sleep(400);

  assert.deepStrictEqual(s.errors, [], 'peer reported errors');
  assert.ok(s.sent.creates >= 2 && s.sent.moves >= 3 && s.sent.rotates >= 1 && s.sent.deletes >= 2, 'peer ran a full cycle: ' + JSON.stringify(s.sent));
  assert.ok(s.sent.presence >= 3, 'peer sent presence updates');
  // What the game would see: the peer's ops arrived, in order, and the crate is gone at the end.
  const crateCreate = eden.allOps.find((o) => o.type === 'entity.create' && (o.payload as { class?: string }).class === 'Box_NATO_Ammo_F');
  assert.ok(crateCreate, 'Eden received the crate create');
  const id = (crateCreate as { entityId: string }).entityId;
  const kinds = eden.allOps.filter((o) => o.entityId === id).map((o) => o.type);
  assert.deepStrictEqual(kinds, ['entity.create', 'entity.transform', 'entity.transform', 'entity.transform', 'entity.transform', 'entity.delete'], 'crate lifecycle: ' + kinds.join(','));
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
  eden.close();
  return `live peer vs SimEden: ${JSON.stringify(s.sent)}, Eden saw FakePeer (camera+selection), peer saw ${s.foreignOps.length} Eden op(s)`;
}

module.exports = { test };
