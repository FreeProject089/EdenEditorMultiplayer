'use strict';
// Desync auto-heal, soft locks, strictLocks, lock expiry.
//
// Runs against its OWN server (the shared one has the production heal
// rate-limit and lock idle time). The heal client below is a line-for-line
// model of the SQF side (fn_healStart / fn_healOnDigests / fn_healOnEntities):
// walk the digest pages, compare per entity, fetch only the divergent ones,
// repair them, never touch the rest.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
import type { MakeOpOpts } from './helpers.ts';
import type { MissionEntity, Op, SimEdenLike, WsMessage } from '../server/src/types.ts';
const { SimEden, makeOp, newEntId, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  makeOp(opts: MakeOpOpts): Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');
const { entityLine, djb2 }: {
  entityLine(id: string, e: MissionEntity, onlyAttrs?: string[]): string;
  djb2(s: string): string;
} = require('../server/src/snapshots.ts');
const { createServer }: {
  createServer(o: Record<string, unknown>): { httpServer: import('http').Server; sweep(): void; close(): Promise<void> };
} = require('../server/src/server.ts');

interface Started { port: number; sweep(): void; stop(): Promise<void>; dir: string }

async function start(o: Record<string, unknown>): Promise<Started> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-heal-'));
  const srv = createServer(Object.assign({ dataDir: dir, maxConnectionsPerIp: 1000000 }, o));
  await new Promise<void>((r) => srv.httpServer.listen(0, () => r()));
  const a = srv.httpServer.address();
  const port = typeof a === 'object' && a ? a.port : 0;
  return {
    port, sweep: () => srv.sweep(), dir,
    stop: async () => { try { await srv.close(); } catch (_) {} try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} }
  };
}

function drop(c: SimEdenLike, kind: string): void { c.broadcasts = c.broadcasts.filter((m) => m.kind !== kind); }

/** The client half of the heal. Returns what it repaired and what it asked for. */
async function heal(c: SimEdenLike, pageSize: number): Promise<{ repaired: string[]; fetched: string[]; pages: number }> {
  const rev = c.lastApplied;
  const server = new Map<string, string>();
  let off = 0; let pages = 0;
  for (;;) {
    c.ws.send({ v: 1, kind: 'sync.digests', sessionId: c.sessionId, revision: rev, offset: off, limit: pageSize });
    const pg = await c.waitFor('sync.digests.page');
    pages += 1;
    for (const e of (pg.entries as { id: string; d: string }[])) server.set(e.id, e.d);
    off += (pg.entries as unknown[]).length;
    if (pg.done) break;
  }
  const local = new Map<string, string>();
  for (const id of Object.keys(c.state.entities)) {
    const e = c.state.entities[id];
    if (e && !e.deleted) local.set(id, djb2(entityLine(id, e)));
  }
  const want: string[] = [];
  for (const [id, d] of server) if (local.get(id) !== d) want.push(id);
  const extra: string[] = [];
  for (const id of local.keys()) if (!server.has(id)) extra.push(id);
  const repaired: string[] = [];
  if (want.length) {
    c.ws.send({ v: 1, kind: 'sync.entities', sessionId: c.sessionId, revision: rev, ids: want });
    const got = await c.waitFor('sync.entities.page');
    for (const e of (got.entities as MissionEntity[])) {
      c.state.entities[e.entityId] = { entityId: e.entityId, kind: e.kind, class: e.class, position: e.position || undefined, rotation: e.rotation || undefined, attrs: e.attrs || {} };
      repaired.push(e.entityId);
    }
  }
  for (const id of extra) { delete c.state.entities[id]; repaired.push(id); }
  return { repaired, fetched: want, pages };
}

async function test(_port: number): Promise<string> {
  const S = await start({ healMinMs: 0, lockIdleMs: 250 });
  const sid = 'sess_heal';
  try {
    const A = new SimEden('cli_A', sid);
    const B = new SimEden('cli_B', sid);
    await A.connect(S.port); await B.connect(S.port);

    // ---- auto-heal -------------------------------------------------------
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) {
      const id = newEntId(); ids.push(id);
      A.local(makeOp({ sessionId: sid, entityId: id, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [i * 10, 0, 0] } }));
    }
    await A.waitForRevision(6); await B.waitForRevision(6);
    assert.strictEqual(A.stateKey(), B.stateKey(), 'converged before the injected divergence');

    // Divergence on B only: moved, deleted, attribute changed, plus a rogue entity.
    B.state.entities[ids[1]].position = [999, 0, 0];
    delete B.state.entities[ids[2]];
    B.state.entities[ids[3]].attrs = { name: 'tampered' };
    B.state.entities['ent_rogue'] = { entityId: 'ent_rogue', kind: 'Object', class: 'B_Soldier_F', position: [1, 1, 1], attrs: {} };
    assert.notStrictEqual(A.stateKey(), B.stateKey(), 'divergence injected');
    const untouched = [ids[0], ids[4], ids[5]];
    const before = untouched.map((i) => JSON.stringify(B.state.entities[i]));
    const refs = untouched.map((i) => B.state.entities[i]);

    const r = await heal(B, 4);
    assert.ok(r.pages >= 2, 'digests are paged (' + r.pages + ' pages for 6 entities at 4 per page)');
    assert.deepStrictEqual(r.fetched.slice().sort(), [ids[1], ids[2], ids[3]].sort(), 'only the divergent entities were requested');
    assert.deepStrictEqual(r.repaired.slice().sort(), [ids[1], ids[2], ids[3], 'ent_rogue'].sort(), 'repaired = divergent + extra, nothing else');
    assert.strictEqual(A.stateKey(), B.stateKey(), 'B converged after the heal');
    untouched.forEach((i, k) => {
      assert.strictEqual(B.state.entities[i], refs[k], 'converged entity object not replaced: ' + i);
      assert.strictEqual(JSON.stringify(B.state.entities[i]), before[k], 'converged entity unchanged: ' + i);
    });
    const again = await heal(B, 200);
    assert.strictEqual(again.repaired.length, 0, 'a second heal on a converged client repairs nothing');
    assert.strictEqual(again.fetched.length, 0, 'and requests nothing');

    // The attrs filter: the Eden client only baselines name/description, so with
    // that view an attribute outside it does not make an entity look divergent.
    A.state.entities[ids[5]].attrs = { weird: 1 };
    const wholeLine = djb2(entityLine(ids[5], A.state.entities[ids[5]]));
    const viewLine = djb2(entityLine(ids[5], A.state.entities[ids[5]], ['name', 'description']));
    assert.notStrictEqual(wholeLine, viewLine, 'attrs view changes the digest of an entity with other attrs');
    A.state.entities[ids[5]].attrs = {};

    // The server digest page is bounded whatever the client asks.
    B.ws.send({ v: 1, kind: 'sync.digests', sessionId: sid, revision: B.lastApplied, offset: 0, limit: 100000 });
    const big = await B.waitFor('sync.digests.page');
    assert.ok((big.entries as unknown[]).length <= 500, 'page size is capped');

    // ---- conflict notice + locks ----------------------------------------
    const e = ids[0];
    const base = A.lastApplied;
    // A edits e: first accepted edit takes a soft lock for A, announced to B with name/colour.
    drop(B, 'lock.state');
    A.local(makeOp({ sessionId: sid, entityId: e, type: 'entity.transform', payload: { position: [5, 5, 0] } }));
    await A.waitForRevision(base + 1); await B.waitForRevision(base + 1);
    const ls = await B.waitFor('lock.state');
    const lk = (ls.locks as Record<string, unknown>[]).find((x) => x.entityId === e);
    assert.ok(lk, 'lock.state lists the auto lock');
    assert.strictEqual(lk!.clientId, 'cli_A', 'held by A');
    assert.strictEqual(lk!.soft, true, 'it is a soft lock');
    assert.ok(typeof lk!.color === 'string' && lk!.color, 'lock carries the owner colour for the badge');
    assert.ok(typeof lk!.name === 'string' && lk!.name, 'and the owner name');

    // B edits the same entity: advisory warning, op still applied.
    drop(B, 'lock.warning');
    B.local(makeOp({ sessionId: sid, entityId: e, type: 'entity.transform', payload: { position: [6, 6, 0] } }));
    const w = await B.waitFor('lock.warning');
    assert.strictEqual(w.entityId, e, 'warning names the entity');
    assert.strictEqual(w.holder, 'cli_A', 'and the holder');
    await A.waitForRevision(base + 2); await B.waitForRevision(base + 2);
    assert.deepStrictEqual(A.state.entities[e].position, [6, 6, 0], 'advisory lock does not block the edit');

    // ---- strictLocks: host only, then enforced -----------------------------
    B.ws.send({ v: 1, kind: 'lobby.settings', sessionId: sid, settings: { strictLocks: true } });
    const denied = await B.waitFor('error');
    assert.strictEqual(denied.code, 'lobby-denied', 'a non-host cannot turn strictLocks on');
    A.ws.send({ v: 1, kind: 'lobby.settings', sessionId: sid, settings: { strictLocks: true } });
    await A.waitFor('lobby.state');
    drop(B, 'op.rejected');
    const rv = A.lastApplied;
    const rej = B.local(makeOp({ sessionId: sid, entityId: e, type: 'entity.transform', payload: { position: [7, 7, 0] } }));
    const rr = await B.waitFor('op.rejected');
    assert.strictEqual(rr.code, 'entity-locked', 'strict mode rejects an edit of a foreign lock');
    assert.strictEqual(rr.operationId, rej.operationId, 'naming the rejected op');
    await sleep(100);
    assert.strictEqual(A.lastApplied, rv, 'a rejected op takes no revision');
    A.ws.send({ v: 1, kind: 'lobby.settings', sessionId: sid, settings: { strictLocks: false } });
    await A.waitFor('lobby.state');

    // ---- lock expiry ------------------------------------------------------
    await sleep(350); // > lockIdleMs
    drop(B, 'lock.state');
    S.sweep();
    const ex = await B.waitFor('lock.state');
    assert.ok(!(ex.locks as Record<string, unknown>[]).some((x) => x.entityId === e), 'idle soft lock expired and was announced');
    // After expiry B may edit without a warning.
    drop(B, 'lock.warning');
    B.local(makeOp({ sessionId: sid, entityId: e, type: 'entity.transform', payload: { position: [8, 8, 0] } }));
    await A.waitForRevision(A.lastApplied + 1);
    assert.ok(!B.broadcasts.some((m: WsMessage) => m.kind === 'lock.warning'), 'no warning once the lock lapsed');

    // Release on deselect: explicit release by the holder (B holds a soft lock now).
    drop(A, 'lock.state');
    B.ws.send({ v: 1, kind: 'lock.release', entityId: e });
    const rel = await A.waitFor('lock.state');
    assert.ok(!(rel.locks as Record<string, unknown>[]).some((x) => x.entityId === e), 'explicit release clears the lock');

    A.close(); B.close();
  } finally { await S.stop(); }

  // ---- heal rate limit (production default) -------------------------------
  const R = await start({});
  try {
    const C = new SimEden('cli_C', 'sess_heal_rl');
    await C.connect(R.port);
    C.ws.send({ v: 1, kind: 'sync.digests', sessionId: 'sess_heal_rl', revision: 0, offset: 0, limit: 10 });
    await C.waitFor('sync.digests.page');
    C.ws.send({ v: 1, kind: 'sync.digests', sessionId: 'sess_heal_rl', revision: 0, offset: 0, limit: 10 });
    const err = await C.waitFor('error');
    assert.strictEqual(err.code, 'heal-rate-limited', 'a second heal walk inside the window is refused');
    C.close();
  } finally { await R.stop(); }
  return 'heal: per-entity digests, only divergent repaired, soft lock + warning + strict + expiry + rate limit OK';
}

module.exports = { test };
