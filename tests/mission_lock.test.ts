'use strict';
// File sync that does not wait for the host (docs/SYNC.md "Mission files", docs/PROTOCOL.md "mfile.mission"),
// the reference copy path, and the host leaving an embedded server:
//  1. the host never saves; an editor announces the session's own name (session.state.missionFile) and
//     the mission is locked to it; a second member gets the manifest and the files; the host saving
//     later under the same name is accepted as the same mission; the host announcing another name
//     once files exist is refused (mfile-mission-locked); a viewer cannot announce (mfile-denied); a
//     member announcing another name before the lock is refused (mfile-not-session-name);
//  2. eem_reference/mission_reference.sqm is accepted and always fast-forwards (whole file, no conflict,
//     no sibling); any other .sqm stays excluded;
//  3. on an embedded server (opts.embedded) the host's session.leave sends session.closed
//     {reason:'host-left', kept:true} to the members; close() sends session.closed
//     {reason:'server-stopping', kept:true} before the sockets drop. A non-embedded server's host leave
//     closes nothing.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const nodeCrypto = require('crypto');
import type { WsClientLike, WsMessage } from '../server/src/types.ts';
const { WsClient }: { WsClient: new () => WsClientLike } = require('./helpers.ts');
const { createServer }: { createServer(o: Record<string, unknown>): { httpServer: import('http').Server; close(): Promise<void> } } = require('../server/src/server.ts');

const sha = (b: string): string => nodeCrypto.createHash('sha256').update(Buffer.from(b)).digest('hex');
const REF = 'eem_reference/mission_reference.sqm';

async function open(port: number): Promise<WsClientLike> { const ws = new WsClient(); await ws.connect(port); return ws; }

async function nextWhere(ws: WsClientLike, kind: string, pred: (m: any) => boolean, ms?: number): Promise<any> {
  const deadline = Date.now() + (ms || 5000);
  const inbox: WsMessage[] = (ws as any).inbox;
  const parked: WsMessage[] = [];
  const done = (m: any): any => { inbox.unshift(...parked); return m; };
  const hit = (m: WsMessage): boolean => (kind === '*' || m.kind === kind) && pred(m);
  for (;;) {
    while (inbox.length) { const m = inbox.shift() as WsMessage; if (hit(m)) return done(m); parked.push(m); }
    if (Date.now() >= deadline) { inbox.unshift(...parked); throw new Error(`timeout waiting for ${kind}; inbox: ${inbox.map((m: any) => m.kind + (m.code ? ':' + m.code : '')).join(', ').slice(0, 600)}`); }
    let m: WsMessage | null = null;
    try { m = await ws.next(Math.max(1, deadline - Date.now())); } catch (_) { /* the deadline check reports */ }
    if (m) { if (hit(m)) return done(m); parked.push(m); }
  }
}
async function put(ws: WsClientLike, sid: string, p: string, content: string, baseSha: string): Promise<any> {
  ws.send({ v: 1, kind: 'mfile.put', sessionId: sid, path: p, sha256: sha(content), size: Buffer.byteLength(content), baseSha, enc: 'utf8', i: 0, n: 1, data: content } as WsMessage);
  return nextWhere(ws, '*', (m) => (m.kind === 'mfile.ack' && m.path === p) || (m.kind === 'mfile.refused' && m.path === p));
}
async function get(ws: WsClientLike, sid: string, p: string): Promise<string> {
  ws.send({ v: 1, kind: 'mfile.get', sessionId: sid, path: p, i: 0 } as WsMessage);
  const d = await nextWhere(ws, 'mfile.data', (m) => m.path.toLowerCase() === p.toLowerCase());
  return Buffer.from(d.data, 'base64').toString();
}
function refusedCode(ws: WsClientLike): Promise<string> { return nextWhere(ws, 'mfile.refused', () => true).then((m) => m.code); }

async function lockJourney(port: number): Promise<void> {
  const SID = 'sess_mlock_1';
  const host = await open(port);
  host.send({ v: 1, kind: 'session.create', sessionId: SID, clientId: 'ml_host', name: 'Host', caps: ['mfile'], settings: { world: 'Altis', title: 'Night Raid' } } as WsMessage);
  await host.nextKind('session.created');
  const hs = await host.nextKind('session.state') as any;
  assert.strictEqual(hs.serverEmbedded, false, 'a plain server says it is not embedded');
  assert.deepStrictEqual(hs.missionFile, { name: 'Night_Raid', world: 'Altis', fromHost: false });
  const ed = await open(port);
  ed.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'ml_ed', name: 'Ed', caps: ['mfile'], world: 'Altis' } as WsMessage);
  await ed.nextKind('session.state');
  await ed.nextKind('mfile.manifest');
  const vw = await open(port);
  vw.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'ml_vw', name: 'Vic', role: 'viewer', caps: ['mfile'], world: 'Altis' } as WsMessage);
  await vw.nextKind('session.state');
  await vw.nextKind('mfile.manifest');

  // a viewer cannot announce, a member cannot announce another name, nor another terrain
  vw.send({ v: 1, kind: 'mfile.mission', sessionId: SID, name: 'Night_Raid', world: 'Altis' } as WsMessage);
  assert.strictEqual(await refusedCode(vw), 'mfile-denied', 'a viewer cannot announce');
  ed.send({ v: 1, kind: 'mfile.mission', sessionId: SID, name: 'my_test', world: 'Altis' } as WsMessage);
  assert.strictEqual(await refusedCode(ed), 'mfile-not-session-name', 'a member may only announce the session name');
  ed.send({ v: 1, kind: 'mfile.mission', sessionId: SID, name: 'Night_Raid', world: 'Stratis' } as WsMessage);
  assert.strictEqual(await refusedCode(ed), 'mfile-not-session-name', 'nor on another terrain');

  // the host never saved: the editor saves under the slug and the mission is locked to it
  ed.send({ v: 1, kind: 'mfile.mission', sessionId: SID, name: 'night_raid', world: 'altis' } as WsMessage);
  const m1 = await nextWhere(host, 'mfile.manifest', (m) => !!m.mission);
  assert.deepStrictEqual(m1.mission, { name: 'night_raid', world: 'altis' }, 'the editor locked the session name (case-insensitive)');
  const p1 = await put(ed, SID, 'notes.txt', 'hint "x";\n', '');
  assert.ok(p1.kind === 'mfile.ack', 'the editor writes a file: ' + JSON.stringify(p1));
  await nextWhere(host, 'mfile.changed', (m) => m.path === 'notes.txt');

  // a second member binds and receives the files
  const b = await open(port);
  b.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'ml_b', name: 'B', caps: ['mfile'], world: 'Altis' } as WsMessage);
  const bs = await b.nextKind('session.state') as any;
  assert.deepStrictEqual(bs.missionFile, { name: 'night_raid', world: 'altis', fromHost: true }, 'the joiner is told the locked name');
  const bm = await nextWhere(b, 'mfile.manifest', () => true);
  assert.ok(bm.mission && bm.files.some((f: any) => f.path === 'notes.txt'), 'the joiner gets the manifest with the file');
  assert.strictEqual(await get(b, SID, 'notes.txt'), 'hint "x";\n', 'and the file');

  // the host saves later under the slug: same mission, accepted; the same member re-announcing too
  host.send({ v: 1, kind: 'mfile.mission', sessionId: SID, name: 'Night_Raid', world: 'Altis' } as WsMessage);
  const m2 = await nextWhere(host, '*', (m) => m.kind === 'mfile.manifest' || m.kind === 'mfile.refused');
  assert.strictEqual(m2.kind, 'mfile.manifest', 'the host joins the locked mission');
  b.send({ v: 1, kind: 'mfile.mission', sessionId: SID, name: 'NIGHT_RAID', world: 'Altis' } as WsMessage);
  assert.strictEqual((await nextWhere(b, '*', (m) => m.kind === 'mfile.manifest' || m.kind === 'mfile.refused')).kind, 'mfile.manifest', 'a member re-announcing the locked name is accepted');

  // after the lock, another name is refused for everyone
  host.send({ v: 1, kind: 'mfile.mission', sessionId: SID, name: 'other_name', world: 'Altis' } as WsMessage);
  assert.strictEqual(await refusedCode(host), 'mfile-mission-locked', 'the host cannot move the lock once files exist');
  ed.send({ v: 1, kind: 'mfile.mission', sessionId: SID, name: 'other_name', world: 'Altis' } as WsMessage);
  assert.strictEqual(await refusedCode(ed), 'mfile-mission-locked', 'nor a member');

  // reference copy: accepted, whole-file, always fast-forward (stale base included), no conflict
  const r1 = await put(ed, SID, REF, 'version=54;\nclass Mission {};\n', '');
  assert.ok(r1.kind === 'mfile.ack' && r1.done && !r1.conflicted, 'reference copy accepted: ' + JSON.stringify(r1));
  const r2 = await put(host, SID, REF, 'version=54;\nclass Mission { host=1; };\n', '');
  assert.ok(r2.kind === 'mfile.ack' && r2.done && !r2.conflicted && !r2.merged, 'a second writer with a stale base wins whole: ' + JSON.stringify(r2));
  const man = await (async () => { (b as any).inbox.length = 0; b.send({ v: 1, kind: 'mfile.list', sessionId: SID } as WsMessage); return nextWhere(b, 'mfile.manifest', () => true); })();
  const refs = man.files.filter((f: any) => f.path.toLowerCase().startsWith('eem_reference/'));
  assert.strictEqual(refs.length, 1, 'one reference entry, no sibling');
  assert.ok(!refs[0].conflicted, 'never conflicted');
  assert.strictEqual(await get(b, SID, REF), 'version=54;\nclass Mission { host=1; };\n', 'last complete writer wins');
  const bad = await put(ed, SID, 'eem_reference/other.sqm', 'x', '');
  assert.ok(bad.kind === 'mfile.refused', 'another .sqm under eem_reference is refused');
  const bad2 = await put(ed, SID, 'mission.sqm', 'x', '');
  assert.ok(bad2.kind === 'mfile.refused', 'the working mission.sqm stays excluded');

  // the host leaving a non-embedded server ends nothing for the others
  host.send({ v: 1, kind: 'session.leave', sessionId: SID } as WsMessage);
  await host.nextKind('session.left');
  let closed = false;
  try { await nextWhere(b, 'session.closed', () => true, 400); closed = true; } catch (_) { /* expected */ }
  assert.ok(!closed, 'no session.closed on a dedicated or LAN server');
  host.close(); ed.close(); vw.close(); b.close();
}

async function embeddedJourney(): Promise<void> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-emb-'));
  const srv = createServer({ dataDir, embedded: true });
  await new Promise<void>((r) => srv.httpServer.listen(0, '127.0.0.1', () => r()));
  const port = (srv.httpServer.address() as { port: number }).port;
  try {
    const SID = 'sess_emb_1';
    const host = await open(port);
    host.send({ v: 1, kind: 'session.create', sessionId: SID, clientId: 'em_host', name: 'Host', settings: { world: 'Altis', title: 'Emb' } } as WsMessage);
    await host.nextKind('session.created');
    const hs = await host.nextKind('session.state') as any;
    assert.strictEqual(hs.serverEmbedded, true, 'session.state says the server is embedded');
    const a = await open(port);
    a.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'em_a', name: 'A', world: 'Altis' } as WsMessage);
    await a.nextKind('session.state');
    // a member leaving closes nothing
    const c = await open(port);
    c.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'em_c', name: 'C', world: 'Altis' } as WsMessage);
    await c.nextKind('session.state');
    c.send({ v: 1, kind: 'session.leave', sessionId: SID } as WsMessage);
    await c.nextKind('session.left');
    let early = false;
    try { await nextWhere(a, 'session.closed', () => true, 300); early = true; } catch (_) { /* expected */ }
    assert.ok(!early, 'a member leaving does not close the session');
    host.send({ v: 1, kind: 'session.leave', sessionId: SID } as WsMessage);
    await host.nextKind('session.left');
    const cl = await nextWhere(a, 'session.closed', () => true);
    assert.ok(cl.sessionId === SID && cl.reason === 'host-left' && cl.kept === true, 'the member is told the host left: ' + JSON.stringify(cl));
    // the session is kept: the member can rejoin it later from disk
    a.close(); host.close(); c.close();

    // shutdown: every member hears server-stopping before the socket drops
    const SID2 = 'sess_emb_2';
    const h2 = await open(port);
    h2.send({ v: 1, kind: 'session.create', sessionId: SID2, clientId: 'em_h2', name: 'H2', settings: { world: 'Altis' } } as WsMessage);
    await h2.nextKind('session.state');
    const m2 = await open(port);
    m2.send({ v: 1, kind: 'session.join', sessionId: SID2, clientId: 'em_m2', name: 'M2', world: 'Altis' } as WsMessage);
    await m2.nextKind('session.state');
    const closing = srv.close();
    const st = await nextWhere(m2, 'session.closed', () => true);
    assert.ok(st.sessionId === SID2 && st.reason === 'server-stopping' && st.kept === true, 'shutdown notice: ' + JSON.stringify(st));
    await closing;
    h2.close(); m2.close();
  } finally {
    await srv.close();
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_) { /* temp */ }
  }
}

async function test(port: number): Promise<string> {
  await lockJourney(port);
  await embeddedJourney();
  return 'mission lock: editor announces the session name when the host never saved, joiner gets files, host joins later, rename after lock refused (host and member), viewer and wrong name/terrain refused; reference copy whole-file fast-forward, no sibling, other .sqm refused; embedded host leave and shutdown send session.closed kept:true, plain server does not';
}

module.exports = { test };
