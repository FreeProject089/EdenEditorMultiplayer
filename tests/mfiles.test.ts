'use strict';
// Mission files, the rules behind the wire: what the three-way text merge makes of two concurrent
// writes (insertions, identical edits, add/add, delete + edit, CRLF vs LF, the trailing newline, a
// 15 000-line file edited at both ends), the conflict flag (kept while markers remain), resolve
// theirs / ours on text, delete then a stale modify, file/folder collision, what counts as binary (a NUL, invalid UTF-8: a sibling, never a
// merge), every valid path vector of tests/mfile_paths.json accepted, and the per-branch file count
// cap. All through a real server's mfile.put / mfile.get: tests/mfile_session.test.ts covers the
// protocol itself (chunks, roles, resolve, branches, restore) and the invalid path vectors; the pure
// layer's own tables are server-rs/src/mfiles.rs's tests.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const nodeCrypto = require('crypto');
import type { WsClientLike, WsMessage } from './lib/types.ts';
const { WsClient, tmpDir }: { WsClient: new () => WsClientLike; tmpDir(tag: string): string } = require('./helpers.ts');
const { startServer } = require('./server_target.ts') as { startServer(o: Record<string, unknown>): Promise<{ port: number; close(): Promise<void> }> };

const CHUNK = 128 * 1024;
const sha = (b: Buffer | string): string => nodeCrypto.createHash('sha256').update(typeof b === 'string' ? Buffer.from(b) : b).digest('hex');

/** The shared helper only frames < 64 KiB; a 128 KiB chunk needs the 64-bit length form. */
function sendBig(ws: WsClientLike, obj: WsMessage): void {
  const data = Buffer.from(JSON.stringify(obj), 'utf8');
  const mask = nodeCrypto.randomBytes(4);
  const masked = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) masked[i] = data[i] ^ mask[i % 4];
  let header: Buffer;
  if (data.length < 126) { header = Buffer.alloc(2); header[1] = 0x80 | data.length; }
  else if (data.length < 65536) { header = Buffer.alloc(4); header[1] = 0x80 | 126; header.writeUInt16BE(data.length, 2); }
  else { header = Buffer.alloc(10); header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(data.length), 2); }
  header[0] = 0x81;
  (ws as any).socket.write(Buffer.concat([header, mask, masked]));
}

/** Next frame of `kind` matching `pred`; other frames are parked and given back afterwards. */
async function nextWhere(ws: WsClientLike, kind: string, pred: (m: any) => boolean, ms?: number): Promise<any> {
  const deadline = Date.now() + (ms || 5000);
  const inbox: WsMessage[] = (ws as any).inbox;
  const parked: WsMessage[] = [];
  const done = (m: any): any => { inbox.unshift(...parked); return m; };
  const hit = (m: WsMessage): boolean => (kind === '*' || m.kind === kind) && pred(m);
  for (;;) {
    while (inbox.length) { const m = inbox.shift() as WsMessage; if (hit(m)) return done(m); parked.push(m); }
    if (Date.now() >= deadline) { inbox.unshift(...parked); throw new Error(`timeout waiting for ${kind}; inbox: ${inbox.map((m: any) => m.kind + (m.code ? ':' + m.code : '') + (m.path ? ':' + m.path : '')).join(', ').slice(0, 600)}`); }
    let m: WsMessage | null = null;
    try { m = await ws.next(Math.max(1, deadline - Date.now())); } catch (_) { /* the deadline check above reports */ }
    if (m) { if (hit(m)) return done(m); parked.push(m); }
  }
}

/** A chunked put; returns the last ack, or the refusal. Unmatched frames are dropped as it goes. */
async function put(ws: WsClientLike, sid: string, p: string, content: Buffer | string, baseSha: string): Promise<any> {
  const buf = typeof content === 'string' ? Buffer.from(content) : content;
  const n = Math.max(1, Math.ceil(buf.length / CHUNK));
  let last: any = null;
  for (let i = 0; i < n; i++) {
    sendBig(ws, { v: 1, kind: 'mfile.put', sessionId: sid, path: p, sha256: sha(buf), size: buf.length, baseSha, enc: 'base64', i, n, data: buf.subarray(i * CHUNK, (i + 1) * CHUNK).toString('base64') } as WsMessage);
    last = await nextWhere(ws, '*', (m) => (m.kind === 'mfile.ack' && m.path === p && m.i === i) || (m.kind === 'mfile.refused' && m.path === p.slice(0, 200)));
    if (last.kind === 'mfile.refused') break;
  }
  (ws as any).inbox.length = 0;
  return last;
}
async function get(ws: WsClientLike, sid: string, p: string): Promise<Buffer> {
  const parts: Buffer[] = [];
  let n = 1;
  for (let i = 0; i < n; i++) {
    ws.send({ v: 1, kind: 'mfile.get', sessionId: sid, path: p, i } as WsMessage);
    const d = await nextWhere(ws, 'mfile.data', (m) => m.path.toLowerCase() === p.toLowerCase() && m.i === i);
    n = d.n;
    parts.push(Buffer.from(d.data, 'base64'));
  }
  return Buffer.concat(parts);
}
async function manifest(ws: WsClientLike, sid: string): Promise<any[]> {
  ws.send({ v: 1, kind: 'mfile.list', sessionId: sid } as WsMessage);
  return (await nextWhere(ws, 'mfile.manifest', () => true)).files;
}

const L = (...a: string[]): string => a.join('\n') + '\n';

// base, ours (Alice writes first), theirs (Bob, from the same base), the file afterwards, conflicts.
const MERGES: Array<[string, string, string, string, string, boolean]> = (() => {
  const big: string[] = [];
  for (let i = 0; i < 15000; i++) big.push('line ' + i);
  const o = big.slice(); o[10] = 'ours';
  const t = big.slice(); t[14990] = 'theirs';
  const m = big.slice(); m[10] = 'ours'; m[14990] = 'theirs';
  return [
    ['two insertions', L('a', 'b', 'c'), L('a', 'x', 'b', 'c'), L('a', 'b', 'c', 'y'), L('a', 'x', 'b', 'c', 'y'), false],
    ['identical edits', L('a', 'b', 'c'), L('a', 'B', 'c'), L('a', 'B', 'c'), L('a', 'B', 'c'), false],
    ['overlapping edits', L('a', 'b', 'c'), L('a', 'B1', 'c'), L('a', 'B2', 'c'), L('a', '<<<<<<< Alice', 'B1', '=======', 'B2', '>>>>>>> Bob', 'c'), true],
    ['delete + edit elsewhere', L('a', 'b', 'c', 'd'), L('a', 'c', 'd'), L('a', 'b', 'c', 'D'), L('a', 'c', 'D'), false],
    ['CRLF kept, the LF side does not conflict', 'a\r\nb\r\nc\r\n', 'A\r\nb\r\nc\r\n', 'a\nb\nC\n', 'A\r\nb\r\nC\r\n', false],
    ['LF kept', 'a\nb\n', 'a\nb\nc\n', 'z\nb\n', 'z\nb\nc\n', false],
    ['theirs removed the trailing newline', 'a\nb\n', 'A\nb\n', 'a\nb', 'A\nb', false],
    ['theirs added it while ours edited a line', 'a\nb', 'A\nb', 'a\nb\n', 'A\nb\n', false],
    ['15 000 lines, edits at both ends', big.join('\n') + '\n', o.join('\n') + '\n', t.join('\n') + '\n', m.join('\n') + '\n', false]
  ];
})();

async function test(_port: number): Promise<string> {
  const dir = tmpDir('mfiles');
  // Its own server: 512 puts in a row would trip the shared one's message rate limit.
  const srv = await startServer({ dataDir: dir, msgPerSec: 100000, msgBurst: 100000, maxConnectionsPerIp: 100000 });
  const port = srv.port;
  const open = async (): Promise<WsClientLike> => { const ws = new WsClient(); await ws.connect(port); return ws; };
  const alice = await open();
  const bob = await open();
  try {
    const SID = 'sess_mfiles_rules';
    alice.send({ v: 1, kind: 'session.create', sessionId: SID, clientId: 'mfr_alice', name: 'Alice', caps: ['frag', 'mfile'], settings: { visibility: 'private', world: 'Altis' } } as WsMessage);
    await alice.nextKind('session.state');
    bob.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'mfr_bob', name: 'Bob', caps: ['frag', 'mfile'], world: 'Altis' } as WsMessage);
    await bob.nextKind('session.state');

    // ---- the text merge
    let k = 0;
    for (const [what, base, ours, theirs, want, conflict] of MERGES) {
      const p = 'merge/case' + (k++) + '.txt';
      assert.ok((await put(alice, SID, p, base, '')).done, what + ': base');
      if (ours !== base) assert.ok((await put(alice, SID, p, ours, sha(base))).done, what + ': ours');
      const r = await put(bob, SID, p, theirs, sha(base));
      assert.ok(r.done, what + ': theirs accepted: ' + JSON.stringify(r).slice(0, 200));
      assert.strictEqual((await get(alice, SID, p)).toString(), want, what);
      const e = (await manifest(alice, SID)).find((f: any) => f.path === p);
      assert.strictEqual(!!(e && e.conflicted), conflict, what + ': conflict flag');
    }
    // add/add: both create the same path from nothing
    assert.ok((await put(alice, SID, 'merge/addadd.txt', L('one'), '')).done);
    await put(bob, SID, 'merge/addadd.txt', L('two'), '');
    assert.ok((await get(alice, SID, 'merge/addadd.txt')).toString().includes('<<<<<<< Alice'), 'add/add with different content conflicts');
    assert.ok((await put(alice, SID, 'merge/addsame.txt', L('same'), '')).done);
    await put(bob, SID, 'merge/addsame.txt', L('same'), '');
    assert.strictEqual((await get(alice, SID, 'merge/addsame.txt')).toString(), L('same'), 'add/add with the same content merges');

    const flagged = async (p: string): Promise<boolean> => !!((await manifest(alice, SID)).find((f: any) => f.path === p) || {}).conflicted;
    const cur = async (p: string): Promise<string> => sha(await get(alice, SID, p));

    // ---- a conflicted file stays flagged while its markers remain; a put without them resolves it
    const cp = 'merge/case2.txt';
    assert.ok(await flagged(cp), 'the overlapping case is flagged');
    await put(alice, SID, cp, (await get(alice, SID, cp)).toString() + '// note\n', await cur(cp));
    assert.ok(await flagged(cp), 'markers kept: still flagged');
    await put(bob, SID, cp, L('a', 'B-both', 'c'), await cur(cp));
    assert.ok(!(await flagged(cp)), 'a put without markers resolves');

    // ---- resolve by choice, on text: theirs = the incoming version, ours = the one before it
    for (const [choice, want] of [['theirs', L('a', 'X2', 'c')], ['ours', L('a', 'X1', 'c')]]) {
      const p = 'merge/resolve-' + choice + '.txt';
      await put(alice, SID, p, L('a', 'b', 'c'), '');
      await put(alice, SID, p, L('a', 'X1', 'c'), sha(L('a', 'b', 'c')));
      await put(bob, SID, p, L('a', 'X2', 'c'), sha(L('a', 'b', 'c')));
      assert.ok(await flagged(p), choice + ': conflicted first');
      alice.send({ v: 1, kind: 'mfile.resolve', sessionId: SID, path: p, choice } as WsMessage);
      await nextWhere(alice, 'mfile.changed', (m) => m.path === p && !m.conflicted);
      assert.strictEqual((await get(alice, SID, p)).toString(), want, 'resolve ' + choice);
    }

    // ---- delete then a stale modify: the modified version is kept, flagged
    await put(alice, SID, 'merge/d2.txt', 'w1', '');
    alice.send({ v: 1, kind: 'mfile.del', sessionId: SID, path: 'merge/d2.txt', baseSha: sha('w1') } as WsMessage);
    await nextWhere(alice, 'mfile.changed', (m) => m.path === 'merge/d2.txt' && m.deleted === true);
    const r2 = await put(bob, SID, 'merge/d2.txt', 'w2', sha('w1'));
    assert.ok(r2.done, 'the stale modify is taken');
    assert.ok((await get(alice, SID, 'merge/d2.txt')).toString() === 'w2' && await flagged('merge/d2.txt'), 'delete then stale modify: modified kept, flagged');

    // ---- a path cannot be a file and a folder at once
    assert.strictEqual((await put(alice, SID, 'merge/case0.txt/inner.txt', 'x', '')).code, 'mfile-bad-path', 'file/folder collision');

    // ---- binary: a NUL or invalid UTF-8 makes a file binary, even a .txt. Two edits that a text merge
    // would combine cleanly give a sibling instead, and the current version stays.
    for (const [what, b, o, t] of [
      ['a NUL', Buffer.from('l1\nl2\u0000\n'), Buffer.from('L1\nl2\u0000\n'), Buffer.from('l1\nL2\u0000\n')],
      ['invalid UTF-8', Buffer.from([0x6c, 0x31, 0x0a, 0xff, 0xfe, 0x0a]), Buffer.from([0x4c, 0x31, 0x0a, 0xff, 0xfe, 0x0a]), Buffer.from([0x6c, 0x31, 0x0a, 0xff, 0xfd, 0x0a])]
    ] as Array<[string, Buffer, Buffer, Buffer]>) {
      const p = 'bin/' + (what === 'a NUL' ? 'zero-byte' : 'bad-utf8') + '.txt';
      await put(alice, SID, p, b, '');
      await put(alice, SID, p, o, sha(b));
      const r = await put(bob, SID, p, t, sha(b));
      assert.ok(r.done && !r.merged, what + ': not merged as text: ' + JSON.stringify(r).slice(0, 200));
      assert.ok((await get(alice, SID, p)).equals(o), what + ': the current version is kept');
      const files = await manifest(alice, SID);
      const sib = files.find((f: any) => f.conflictOf === p && !f.deleted);
      assert.ok(sib && /\.conflict-Bob-\d+\.txt$/.test(sib.path), what + ': the incoming version is kept beside it: ' + JSON.stringify(files.map((f: any) => f.path)));
      assert.ok((await get(alice, SID, sib.path)).equals(t), what + ': byte for byte');
    }

    // ---- every valid path vector is accepted (the invalid ones: mfile_session.test.ts)
    const vec = JSON.parse(fs.readFileSync(path.join(__dirname, 'mfile_paths.json'), 'utf8'));
    const SID2 = 'sess_mfiles_paths';
    const c = await open();
    c.send({ v: 1, kind: 'session.create', sessionId: SID2, clientId: 'mfr_paths', name: 'Paths', caps: ['frag', 'mfile'], settings: { visibility: 'private', world: 'Altis' } } as WsMessage);
    await c.nextKind('session.state');
    const seen = new Map<string, string>();
    for (const p of vec.valid as string[]) {
      const key = p.toLowerCase();
      const r = await put(c, SID2, p, 'v', seen.has(key) ? sha('v') : '');
      assert.ok(r.kind === 'mfile.ack' && r.done, 'valid path refused: ' + JSON.stringify(p) + ' ' + JSON.stringify(r));
      seen.set(key, p);
    }
    c.close();

    // ---- the file count cap: 512 live files per branch, the 513th is refused
    const SID3 = 'sess_mfiles_cap';
    const d = await open();
    d.send({ v: 1, kind: 'session.create', sessionId: SID3, clientId: 'mfr_cap', name: 'Cap', caps: ['frag', 'mfile'], settings: { visibility: 'private', world: 'Altis' } } as WsMessage);
    await d.nextKind('session.state');
    let refused = '';
    for (let i = 0; i < 600 && !refused; i++) {
      const r = await put(d, SID3, `f/${i}.txt`, String(i), '');
      if (r.kind === 'mfile.refused') refused = r.code + '@' + i;
    }
    assert.strictEqual(refused, 'mfile-too-many@512', 'file count cap');
    d.close();
    return `mfiles: ${MERGES.length + 2} text merges over the wire (15k lines included), markers keep the flag, resolve theirs/ours, delete then stale modify, file/folder collision, 2 binary siblings, ${vec.valid.length} valid paths, 512-file cap OK`;
  } finally {
    alice.close(); bob.close();
    await srv.close();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* busy */ }
  }
}

module.exports = { test };
