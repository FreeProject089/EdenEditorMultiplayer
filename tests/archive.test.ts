'use strict';
// The history archive: export of a session's "git" (branches, saved versions, op log with
// authors and times), the three ways to get it (HTTP, websocket, markdown/html summary), and
// the way back in (POST /admin/api/import) with its refusals and a full round trip.
//
// Real server, real sockets, its own data directory (the import writes to disk and the last
// block restarts the server on the same directory to prove the imported session is durable).
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
import type { MissionState, Op, SimEdenLike, WsMessage } from '../server/src/types.ts';
const { SimEden, makeOp, newEntId, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike & { resumeToken: string };
  makeOp(o: unknown): Op; newEntId(): string; sleep(ms: number): Promise<void>;
} = require('./helpers.ts');
const { createServer }: { createServer(o?: Record<string, unknown>): { httpServer: import('http').Server; close(): Promise<void> } } = require('../server/src/server.ts');
const { validateArchive, buildArchive }: {
  validateArchive(raw: unknown): { ok: boolean; error?: string; message?: string };
  buildArchive: unknown;
} = require('../server/src/archive.ts');
void buildArchive;

const ADMIN = 'archive-test-admin-token-0123456789';

interface Res { status: number; type: string; disposition: string; body: string }
function req(port: number, method: string, p: string, headers?: Record<string, string>, body?: string): Promise<Res> {
  return new Promise((resolve, reject) => {
    const h: Record<string, string> = Object.assign({}, headers || {});
    if (body !== undefined) { h['Content-Type'] = 'application/json'; h['Content-Length'] = String(Buffer.byteLength(body)); }
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: h }, (res: import('http').IncomingMessage) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode || 0, type: String(res.headers['content-type'] || ''), disposition: String(res.headers['content-disposition'] || ''), body: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('error', reject);
    r.setTimeout(20000, () => r.destroy(new Error('http-timeout')));
    r.end(body);
  });
}
const listen = (s: import('http').Server): Promise<number> => new Promise((resolve) => s.listen(0, '127.0.0.1', () => { const a = s.address(); resolve(typeof a === 'object' && a ? a.port : 0); }));
const adm = { 'x-eem-admin': ADMIN };

interface Arch {
  v: number; kind: string; format: number; statesOmitted?: boolean;
  session: { id: string; revision: number; title: string };
  authors: { key: string; name: string; color: string; ops: number }[];
  branches: { name: string; parent: string; base: number; ops: number }[];
  snapshots: { id: string; revision: number; label: string; at: string; authorName: string; digest: string; state?: MissionState }[];
  ops: { operationId: string; revision: number; branch?: string; type: string; entityId: string; author: string; payload?: Record<string, unknown> }[];
  stats: { ops: number; entities: number; headDigest: string; headRevision: number };
}

/** The next frame of `kind` that SimEden's own pump collects after `from` frames were seen. */
async function nextB(m: SimEdenLike, kind: string, from: number): Promise<WsMessage> {
  return until(() => m.broadcasts.slice(from).find((b) => b.kind === kind), 6000, kind);
}

async function until<T>(fn: () => T | undefined | null | false, ms: number, what: string): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timeout waiting for ' + what);
    await sleep(25);
  }
}

async function test(_port: number): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-archive-'));
  let srv = createServer({ dataDir: dir, adminToken: ADMIN, maxConnectionsPerIp: 100000 });
  let port = await listen(srv.httpServer);
  const SID = 'sess_arch';
  const A = new SimEden('cli_alice', SID);
  const B = new SimEden('cli_bob', SID);
  try {
    // ---- a session with some history: two authors, a branch, a named version
    await A.connect(port);
    await B.connect(port);
    const e1 = newEntId(), e2 = newEntId(), e3 = newEntId();
    for (const [i, e] of [e1, e2, e3].entries()) {
      A.local(makeOp({ sessionId: SID, entityId: e, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [i * 10, 0, 0], rotation: [0, 0, 0] } }));
    }
    await A.waitForRevision(3);
    B.local(makeOp({ sessionId: SID, entityId: e2, type: 'entity.transform', payload: { position: [55, 5, 0] } }));
    B.local(makeOp({ sessionId: SID, entityId: e3, type: 'entity.attribute', payload: { key: 'name', value: 'Sniper "Joe"' } }));
    await A.waitForRevision(5);
    let n0 = A.broadcasts.length;
    A.ws.send({ v: 1, kind: 'snapshot.create', sessionId: SID, label: 'before the assault' });
    const saved = await nextB(A, 'snapshot.saved', n0) as WsMessage & { at?: string };
    assert.ok(typeof saved.at === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(saved.at), 'snapshot.saved carries a readable UTC time in `at`');
    n0 = A.broadcasts.length;
    A.ws.send({ v: 1, kind: 'branch.create', sessionId: SID, name: 'roads', label: 'roads work' });
    await nextB(A, 'branch.state', n0);
    n0 = A.broadcasts.length;
    A.ws.send({ v: 1, kind: 'branch.switch', sessionId: SID, name: 'roads' });
    await nextB(A, 'branch.state', n0);
    const e4 = newEntId();
    A.local(makeOp({ sessionId: SID, entityId: e4, type: 'entity.create', payload: { kind: 'Object', class: 'Land_Cargo20_blue_F', position: [5, 5, 0] } }));
    await until(() => A.allOps.some((o) => o.entityId === e4) || undefined, 4000, 'the branch op');
    n0 = A.broadcasts.length;
    A.ws.send({ v: 1, kind: 'branch.switch', sessionId: SID, name: 'main' });
    await nextB(A, 'branch.state', n0);
    await sleep(100);

    // ---- who may export
    const url = '/v1/session/' + SID + '/export';
    assert.strictEqual((await req(port, 'GET', url)).status, 403, 'nobody gets it');
    assert.strictEqual((await req(port, 'GET', '/v1/session/nope_nope/export')).status, 403, 'an unknown session answers like a bad credential');
    assert.strictEqual((await req(port, 'GET', url, { 'x-eem-client': 'cli_alice', 'x-eem-token': 'wrong' })).status, 403, 'a wrong member token');
    assert.strictEqual((await req(port, 'GET', '/v1/session/nope_nope/export', adm)).status, 404, 'the admin learns it does not exist');
    assert.strictEqual((await req(port, 'GET', url + '?format=pdf', adm)).status, 400, 'unknown format');
    await sleep(1100);
    const ok = await req(port, 'GET', url, adm);
    assert.strictEqual(ok.status, 200, ok.body.slice(0, 200));
    assert.ok(/application\/json/.test(ok.type) && /attachment; filename="EEM_sess_arch_\d{8}-\d{6}\.json"/.test(ok.disposition), ok.disposition);
    const arch = JSON.parse(ok.body) as Arch;
    assert.strictEqual(arch.kind, 'eem.history'); assert.strictEqual(arch.v, 1); assert.strictEqual(arch.format, 1);
    assert.strictEqual(arch.session.id, SID);
    assert.deepStrictEqual(arch.authors.map((a) => a.name).sort(), ['cli_alice', 'cli_bob'], 'authors by name');
    assert.ok(arch.authors.every((a) => /^a\d+$/.test(a.key)), 'authors are keys');
    assert.strictEqual(arch.stats.ops, arch.ops.length);
    assert.strictEqual(arch.ops.filter((o) => o.type === 'entity.create').length, 4);
    assert.strictEqual(arch.ops.filter((o) => o.branch === 'roads').length, 1, 'the branch op is tagged');
    assert.deepStrictEqual(arch.branches.map((b) => b.name).sort(), ['main', 'roads']);
    assert.ok(arch.snapshots.some((s) => s.label === 'before the assault' && s.authorName === 'cli_alice' && /^\d{4}-/.test(s.at) && s.state), 'the named version, its author and its time');
    assert.ok(arch.ops.every((o) => arch.authors.some((a) => a.key === o.author)));
    // ---- nothing secret, no real client id, no address
    const raw = ok.body;
    assert.ok(!raw.includes(A.resumeToken) && !raw.includes(B.resumeToken), 'no resume token');
    assert.ok(!/tokenHash|resumeToken|creatorHash|"password"|"code"|127\.0\.0\.1|::1/.test(raw), 'no token, hash, join code or address');
    assert.ok(!/"clientId"/.test(raw), 'no clientId field');
    assert.ok(!raw.includes(adm['x-eem-admin']), 'not the admin token');
    // ---- a member may, with its own token
    await sleep(1100);
    const mem = await req(port, 'GET', url + '?states=0', { 'x-eem-client': 'cli_bob', 'x-eem-token': B.resumeToken });
    assert.strictEqual(mem.status, 200, 'a member exports');
    const slim = JSON.parse(mem.body) as Arch;
    assert.ok(slim.snapshots.every((s) => s.state === undefined), 'states=0 leaves the states out');
    assert.strictEqual(slim.ops.length, arch.ops.length);
    // ---- human summaries
    await sleep(1100);
    const md = await req(port, 'GET', url + '?format=md', adm);
    assert.strictEqual(md.status, 200);
    assert.ok(/^# /.test(md.body) && /## Who changed what/.test(md.body) && /cli.{1,2}alice/.test(md.body) && /created 3 objects/.test(md.body) && /before the assault/.test(md.body) && /\[roads\]/.test(md.body), md.body.slice(-500));
    await sleep(1100);
    const html = await req(port, 'GET', url + '?format=html', adm);
    assert.ok(/text\/html/.test(html.type) && /<h1>/.test(html.body) && !/<script/i.test(html.body), 'html summary, no script');

    // ---- websocket request, rate limit
    n0 = A.broadcasts.length;
    A.ws.send({ v: 1, kind: 'session.export', sessionId: SID, reqId: 'x1' });
    const wx = await nextB(A, 'session.exported', n0) as WsMessage & { ok: boolean; reqId?: string; archive?: Arch; filename?: string };
    assert.ok(wx.ok && wx.reqId === 'x1' && wx.archive && wx.archive.ops.length === arch.ops.length && /^EEM_sess_arch_/.test(String(wx.filename)), JSON.stringify(wx).slice(0, 200));
    n0 = A.broadcasts.length;
    A.ws.send({ v: 1, kind: 'session.export', sessionId: SID, reqId: 'x2' });
    const wx2 = await nextB(A, 'session.exported', n0) as WsMessage & { ok: boolean; error?: string };
    assert.ok(!wx2.ok && wx2.error === 'export-rate-limited', 'a second request within 3 s is refused');
    await sleep(3100);
    n0 = A.broadcasts.length;
    A.ws.send({ v: 1, kind: 'session.export', sessionId: SID, reqId: 'x3', format: 'md' });
    const wx3 = await nextB(A, 'session.exported', n0) as WsMessage & { ok: boolean; text?: string };
    assert.ok(wx3.ok && /Who changed what/.test(String(wx3.text)), 'markdown over the websocket');
    const stranger = new SimEden('cli_stranger', 'sess_other');
    await stranger.connect(port);
    n0 = stranger.broadcasts.length;
    stranger.ws.send({ v: 1, kind: 'session.export', sessionId: SID, reqId: 'x4' });
    const wx4 = await nextB(stranger, 'error', n0) as WsMessage & { code?: string };
    assert.ok(wx4.code === 'not-joined', 'a non-member cannot ask (got ' + wx4.code + ')');
    stranger.close();

    // ---- import: refusals first
    const imp = (b: string, h?: Record<string, string>): Promise<Res> => req(port, 'POST', '/admin/api/import', h || adm, b);
    const jr = (r: Res): { ok?: boolean; error?: string; message?: string; sessionId?: string; code?: string; ops?: number } => JSON.parse(r.body);
    assert.strictEqual((await imp(ok.body, {})).status, 403, 'import needs the admin token');
    assert.strictEqual((await imp(ok.body, { 'x-eem-admin': 'wrong' })).status, 403);
    assert.strictEqual(jr(await imp('not json')).error, 'bad-json');
    assert.strictEqual(jr(await imp('{"kind":"other"}')).error, 'bad-archive');
    assert.strictEqual(jr(await imp(JSON.stringify(Object.assign({}, arch, { v: 2 })))).error, 'bad-version');
    const mut = (f: (a: Arch) => void): string => { const c = JSON.parse(ok.body) as Arch; f(c); return JSON.stringify(c); };
    assert.strictEqual(jr(await imp(mut((a) => { a.ops[0].payload = { kind: 'Object', class: 'B_Soldier_F', position: [999, 0, 0], rotation: [0, 0, 0] }; }))).error, 'digest-mismatch', 'an edited op log does not add up');
    assert.strictEqual(jr(await imp(mut((a) => { a.ops[1].type = 'entity.explode'; }))).error, 'bad-op');
    assert.strictEqual(jr(await imp(mut((a) => { a.ops[1].author = 'zz'; }))).error, 'bad-op', 'an op by a stranger');
    assert.strictEqual(jr(await imp(mut((a) => { a.ops[2].revision = 1; }))).error, 'bad-op', 'revisions out of order');
    assert.strictEqual(jr(await imp(mut((a) => { a.ops[0].branch = 'ghost'; }))).error, 'bad-op', 'an unknown branch');
    assert.strictEqual(jr(await imp(mut((a) => { a.ops[0].entityId = '__proto__'; }))).error, 'bad-op', 'a forbidden key');
    assert.strictEqual(jr(await imp(mut((a) => { a.branches.push({ name: 'roads', parent: 'main', base: 0, ops: 0 }); }))).error, 'bad-branch', 'a repeated branch');
    assert.strictEqual(jr(await imp(mut((a) => { (a.snapshots[0] as { state: unknown }).state = { entities: [] }; }))).error, 'bad-snapshot');
    assert.strictEqual(jr(await imp(JSON.stringify({ archive: JSON.parse(ok.body), sessionId: SID }))).error, 'session-exists', 'it never overwrites a session');
    assert.strictEqual(jr(await imp(JSON.stringify({ archive: JSON.parse(ok.body), sessionId: '../etc' }))).error, 'bad-session-id');
    assert.strictEqual(validateArchive(null).ok, false);
    const huge = '{"kind":"eem.history","pad":"' + 'x'.repeat(33 * 1024 * 1024) + '"}';
    assert.strictEqual((await imp(huge)).status, 413, 'over the size cap');

    // ---- import: the round trip
    const r1 = await imp(JSON.stringify({ archive: JSON.parse(ok.body), sessionId: 'sess_copy', title: 'Copy of the night op' }));
    const j1 = jr(r1);
    assert.strictEqual(r1.status, 200, r1.body);
    assert.ok(j1.ok && j1.sessionId === 'sess_copy' && /^[A-Z2-9]{4,8}$/.test(String(j1.code)) && j1.ops === arch.ops.length, r1.body);
    await sleep(1100);
    const back = JSON.parse((await req(port, 'GET', '/v1/session/sess_copy/export', adm)).body) as Arch;
    assert.strictEqual(back.session.title, 'Copy of the night op');
    assert.strictEqual(back.stats.headDigest, arch.stats.headDigest, 'same state at the head');
    assert.strictEqual(back.stats.headRevision, arch.stats.headRevision);
    assert.strictEqual(back.ops.length, arch.ops.length);
    assert.deepStrictEqual(back.ops.map((o) => [o.revision, o.type, o.entityId, o.branch || 'main']), arch.ops.map((o) => [o.revision, o.type, o.entityId, o.branch || 'main']), 'every operation, in order');
    assert.deepStrictEqual(back.authors.map((a) => a.name).sort(), ['cli_alice', 'cli_bob'], 'authors keep their names');
    assert.deepStrictEqual(back.branches.map((b) => b.name).sort(), ['main', 'roads']);
    assert.deepStrictEqual(back.snapshots.map((s) => s.label), arch.snapshots.map((s) => s.label), 'the versions');
    assert.deepStrictEqual(back.snapshots.map((s) => s.digest), arch.snapshots.map((s) => s.digest));
    // ---- a real client can join the imported session by its code and sees the mission
    const C = new SimEden('cli_carol', 'sess_copy');
    const cj = new (require('./helpers.ts').WsClient)();
    await cj.connect(port);
    cj.send({ v: 1, kind: 'session.join', sessionId: 'sess_copy', code: j1.code, clientId: 'cli_carol', name: 'carol', since: 0 });
    const st = await cj.nextKind('session.state') as WsMessage & { snapshot?: { state: MissionState } };
    assert.ok(st.snapshot, 'the joiner gets the mission');
    const live = Object.values((st.snapshot as { state: MissionState }).state.entities).filter((e) => !e.deleted).length;
    assert.strictEqual(live, 3, 'three objects on main');
    cj.close(); void C;
    // an imported author cannot be impersonated: the ids are imp_a1.., not resumable
    const sneak = new (require('./helpers.ts').WsClient)();
    await sneak.connect(port);
    sneak.send({ v: 1, kind: 'session.join', sessionId: 'sess_copy', code: j1.code, clientId: 'imp_a1', name: 'mallory', since: 0 });
    const sm = await sneak.next(3000) as WsMessage;
    assert.ok(sm.kind === 'error', 'an imported author id cannot be taken over (got ' + sm.kind + ')');
    sneak.close();

    // ---- durable: restart on the same directory
    A.close(); B.close();
    await srv.close();
    srv = createServer({ dataDir: dir, adminToken: ADMIN, maxConnectionsPerIp: 100000 });
    port = await listen(srv.httpServer);
    const again = JSON.parse((await req(port, 'GET', '/v1/session/sess_copy/export', adm)).body) as Arch;
    assert.strictEqual(again.stats.headDigest, arch.stats.headDigest, 'the imported session survives a restart');
    assert.strictEqual(again.ops.length, arch.ops.length);
    return `archive: export (admin, member, ws, md, html, no secrets), ${arch.ops.length} ops round trip, 15 refusals, restart`;
  } finally {
    try { A.close(); B.close(); } catch (_) { /* closed */ }
    try { await srv.close(); } catch (_) { /* closed */ }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* best effort */ }
  }
}

module.exports = { test };
