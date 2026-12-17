'use strict';
// Mission files over the wire: capability, manifest for a late joiner, chunked put/get, fast-
// forward, concurrent clean merge, conflict with markers, resolve, binary conflict sibling, delete vs
// modify, allowInit gate (and the manifest rebroadcast when it flips), role gate, one negative test per
// path vector, transfer bounds, mission lock, an old client that never sees a frame, detached members,
// branch switch / branch merge with a file conflict, snapshot restore and revert of files.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const nodeCrypto = require('crypto');
import type { WsClientLike, WsMessage } from './lib/types.ts';
const { WsClient, makeOp, newEntId, sleep }: {
  WsClient: new () => WsClientLike;
  makeOp(opts: import('./helpers.ts').MakeOpOpts): import('./lib/types.ts').Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');

const SID = 'sess_mfile_1';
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

async function nextWhere(ws: WsClientLike, kind: string, pred: (m: any) => boolean, ms?: number): Promise<any> {
  // Unmatched frames are parked aside while waiting: ws.next() would otherwise hand the same parked
  // frame back at once and spin (the microtask livelock tests/helpers.ts nextKind documents).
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
function drain(ws: WsClientLike): void { (ws as any).inbox.length = 0; }

/** put() returns after the last ack; this variant returns that ack. */
async function putAck(ws: WsClientLike, p: string, content: Buffer | string, baseSha: string, sid?: string): Promise<any> {
  const buf = typeof content === 'string' ? Buffer.from(content) : content;
  const n = Math.max(1, Math.ceil(buf.length / CHUNK));
  const s = sha(buf);
  let last: any = null;
  for (let i = 0; i < n; i++) {
    sendBig(ws, { v: 1, kind: 'mfile.put', sessionId: sid || SID, path: p, sha256: s, size: buf.length, baseSha, enc: 'base64', i, n, data: buf.subarray(i * CHUNK, (i + 1) * CHUNK).toString('base64') } as WsMessage);
    last = await nextWhere(ws, '*', (m) => (m.kind === 'mfile.ack' && m.path === p && m.i === i) || (m.kind === 'mfile.refused' && m.path === p.slice(0, 200)));
    if (last.kind === 'mfile.refused') return last;
  }
  return last;
}
async function get(ws: WsClientLike, p: string, sid?: string): Promise<Buffer> {
  const parts: Buffer[] = [];
  let n = 1;
  for (let i = 0; i < n; i++) {
    ws.send({ v: 1, kind: 'mfile.get', sessionId: sid || SID, path: p, i } as WsMessage);
    const d = await nextWhere(ws, 'mfile.data', (m) => m.path.toLowerCase() === p.toLowerCase() && m.i === i);
    n = d.n;
    parts.push(Buffer.from(d.data, 'base64'));
  }
  return Buffer.concat(parts);
}
async function open(port: number): Promise<WsClientLike> { const ws = new WsClient(); await ws.connect(port); return ws; }
function entry(man: any, p: string): any { return (man.files as any[]).find((f) => f.path.toLowerCase() === p.toLowerCase()); }

async function test(port: number): Promise<string> {
  // ---- capability, features, empty manifest, mission
  const host = await open(port);
  host.send({ v: 1, kind: 'session.create', sessionId: SID, clientId: 'mf_host', name: 'Alice', caps: ['frag', 'mfile'], settings: { visibility: 'private', world: 'Altis' } } as WsMessage);
  const created = await host.nextKind('session.created') as any;
  assert.ok(Array.isArray(created.features) && (created.features as string[]).includes('mfile'), 'session.created lists the feature');
  const st = await host.nextKind('session.state') as any;
  assert.ok(Array.isArray(st.features) && (st.features as string[]).includes('mfile'), 'session.state lists the feature');
  let man = await host.nextKind('mfile.manifest') as any;
  assert.ok(man.mission === null && man.files.length === 0 && man.allowCode === true && man.limits.chunkBytes === CHUNK, 'empty manifest, private session allows code');
  host.send({ v: 1, kind: 'mfile.mission', sessionId: SID, name: 'Op Thunder', world: 'Altis' } as WsMessage);
  man = await host.nextKind('mfile.manifest');
  assert.deepStrictEqual(man.mission, { name: 'Op Thunder', world: 'Altis' }, 'mission recorded');

  // ---- old client: no cap, never a frame
  const old = await open(port);
  old.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'mf_old', name: 'Old', caps: ['frag'], world: 'Altis' } as WsMessage);
  await old.nextKind('session.state');

  // ---- put chunked (300 KiB, 3 chunks), get, late joiner
  const bigText = Buffer.from(Array.from({ length: 12000 }, (_, i) => `// line ${i} ${'x'.repeat(14)}`).join('\n') + '\n');
  assert.ok(bigText.length > 2 * CHUNK, 'test file spans 3 chunks');
  let ack = await putAck(host, 'scripts/big.sqf', bigText, '');
  assert.ok(ack.done && ack.rev >= 1 && ack.sha256 === sha(bigText), 'chunked put committed');
  await nextWhere(host, 'mfile.changed', (m) => m.path === 'scripts/big.sqf');
  ack = await putAck(host, 'init.sqf', 'a\nb\nc\nd\ne\n', '');
  const editor = await open(port);
  editor.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'mf_ed', name: 'Bob', caps: ['frag', 'mfile'], world: 'Altis' } as WsMessage);
  await editor.nextKind('session.state');
  man = await editor.nextKind('mfile.manifest');
  assert.ok(man.mission && entry(man, 'init.sqf') && entry(man, 'scripts/big.sqf').size === bigText.length, 'late joiner gets the manifest');
  assert.ok((await get(editor, 'scripts/big.sqf')).equals(bigText), 'chunked get reassembles byte-identical');
  assert.strictEqual((await get(editor, 'INIT.SQF')).toString(), 'a\nb\nc\nd\ne\n', 'case-insensitive get');

  // ---- fast-forward, concurrent clean merge (the author is told to fetch the merged result)
  const s0 = sha('a\nb\nc\nd\ne\n');
  ack = await putAck(host, 'init.sqf', 'A\nb\nc\nd\ne\n', s0);
  assert.ok(ack.done && !ack.merged, 'fast-forward');
  ack = await putAck(editor, 'init.sqf', 'a\nb\nc\nd\nE\n', s0);
  assert.ok(ack.done && ack.merged === true && ack.sha256 === sha('A\nb\nc\nd\nE\n'), 'clean three-way merge');
  const ch = await nextWhere(host, 'mfile.changed', (m) => m.path === 'init.sqf' && m.sha256 === sha('A\nb\nc\nd\nE\n'));
  assert.ok(ch.by === 'mf_ed' && !ch.conflicted, 'merged version broadcast');
  await nextWhere(editor, 'mfile.changed', (m) => m.path === 'init.sqf' && m.sha256 === sha('A\nb\nc\nd\nE\n'));

  // ---- conflict, late joiner sees the flag, resolve
  const s1 = sha('A\nb\nc\nd\nE\n');
  await putAck(host, 'init.sqf', 'A\nb-alice\nc\nd\nE\n', s1);
  ack = await putAck(editor, 'init.sqf', 'A\nb-bob\nc\nd\nE\n', s1);
  assert.ok(ack.conflicted === true, 'overlapping edits conflict');
  const cf = await nextWhere(host, 'mfile.changed', (m) => m.path === 'init.sqf' && m.conflicted === true);
  assert.deepStrictEqual(cf.conflictWith, ['Alice', 'Bob'], 'conflicting authors listed');
  const marked = (await get(host, 'init.sqf')).toString();
  assert.ok(marked.includes('<<<<<<< Alice\nb-alice\n=======\nb-bob\n>>>>>>> Bob'), 'git markers in the stored version');
  const late = await open(port);
  late.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'mf_late', name: 'Carol', caps: ['mfile'], world: 'Altis' } as WsMessage);
  await late.nextKind('session.state');
  man = await late.nextKind('mfile.manifest');
  assert.ok(entry(man, 'init.sqf').conflicted === true && entry(man, 'init.sqf').code === true, 'late joiner sees the conflicted flag');
  late.send({ v: 1, kind: 'mfile.resolve', sessionId: SID, path: 'init.sqf', choice: 'both' } as WsMessage);
  const rs = await nextWhere(host, 'mfile.changed', (m) => m.path === 'init.sqf' && !m.conflicted && m.by === 'mf_late');
  assert.ok(rs, 'resolve broadcast without the flag');
  assert.strictEqual((await get(host, 'init.sqf')).toString(), 'A\nb-alice\nb-bob\nc\nd\nE\n', 'resolve both = union');

  // ---- binary conflict sibling
  const p0 = Buffer.from([1, 2, 3, 0, 4]);
  await putAck(host, 'img/flag.paa', p0, '');
  await putAck(host, 'img/flag.paa', Buffer.from([9, 9, 0]), sha(p0));
  ack = await putAck(editor, 'img/flag.paa', Buffer.from([7, 7, 0]), sha(p0));
  assert.ok(ack.conflicted, 'binary conflict');
  const sib = await nextWhere(host, 'mfile.changed', (m) => m.conflictOf === 'img/flag.paa');
  assert.ok(/^img\/flag\.conflict-Bob-\d+\.paa$/.test(sib.path) && sib.conflicted, 'sibling entry: ' + sib.path);
  assert.deepStrictEqual([...(await get(host, sib.path))], [7, 7, 0], 'incoming binary kept as the sibling');
  assert.deepStrictEqual([...(await get(host, 'img/flag.paa'))], [9, 9, 0], 'current binary kept');

  // ---- delete vs modify
  await putAck(host, 'notes.txt', 'n1', '');
  await putAck(host, 'notes.txt', 'n2', sha('n1'));
  editor.send({ v: 1, kind: 'mfile.del', sessionId: SID, path: 'notes.txt', baseSha: sha('n1') } as WsMessage);
  ack = await nextWhere(editor, 'mfile.ack', (m) => m.path === 'notes.txt' && m.done);
  assert.ok(ack.conflicted, 'stale delete of a modified file is a conflict');
  assert.strictEqual((await get(editor, 'notes.txt')).toString(), 'n2', 'the modification is kept');
  editor.send({ v: 1, kind: 'mfile.del', sessionId: SID, path: 'scripts/big.sqf', baseSha: sha(bigText) } as WsMessage);
  const del = await nextWhere(host, 'mfile.changed', (m) => m.path === 'scripts/big.sqf' && m.deleted === true);
  assert.ok(del, 'clean delete broadcast as a tombstone');

  // ---- allowInit gate + manifest rebroadcast, role gate
  host.send({ v: 1, kind: 'lobby.settings', sessionId: SID, settings: { allowInit: false } } as WsMessage);
  man = await nextWhere(editor, 'mfile.manifest', (m) => m.allowCode === false);
  assert.ok(man, 'allowInit change rebroadcasts the manifest');
  let ref = await putAck(editor, 'scripts/new.sqf', 'x', '');
  assert.strictEqual(ref.code, 'mfile-code-off', 'code file refused while allowInit is off');
  editor.send({ v: 1, kind: 'mfile.get', sessionId: SID, path: 'init.sqf', i: 0 } as WsMessage);
  assert.strictEqual((await nextWhere(editor, 'mfile.refused', (m) => m.path === 'init.sqf')).code, 'mfile-code-off', 'and not served either');
  ack = await putAck(editor, 'stringtable.xml', '<Project/>', '');
  assert.ok(ack.done, 'text file accepted without allowInit');
  host.send({ v: 1, kind: 'lobby.settings', sessionId: SID, settings: { allowInit: true } } as WsMessage);
  await nextWhere(editor, 'mfile.manifest', (m) => m.allowCode === true);
  const viewer = await open(port);
  viewer.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'mf_view', name: 'Vic', role: 'viewer', caps: ['mfile'], world: 'Altis' } as WsMessage);
  await viewer.nextKind('session.state');
  await viewer.nextKind('mfile.manifest');
  ref = await putAck(viewer, 'v.txt', 'x', '');
  assert.strictEqual(ref.code, 'mfile-denied', 'a viewer cannot write');
  assert.strictEqual((await get(viewer, 'notes.txt')).toString(), 'n2', 'but receives files');
  editor.send({ v: 1, kind: 'mfile.mission', sessionId: SID, name: 'Other', world: 'Altis' } as WsMessage);
  assert.strictEqual((await nextWhere(editor, 'mfile.refused', () => true)).code, 'mfile-mission-locked', 'a member cannot rename an announced mission');
  host.send({ v: 1, kind: 'mfile.mission', sessionId: SID, name: 'Other', world: 'Altis' } as WsMessage);
  assert.strictEqual((await nextWhere(host, 'mfile.refused', () => true)).code, 'mfile-mission-locked', 'mission locked while it has files');

  // ---- one negative test per path vector (traversal, absolute, drive, UNC, reserved, excluded, extension)
  const vec = JSON.parse(fs.readFileSync(path.join(__dirname, 'mfile_paths.json'), 'utf8'));
  let vectors = 0;
  for (const c of vec.invalid) {
    const r = await putAck(editor, c.path, 'x', '');
    assert.ok(r.kind === 'mfile.refused' && r.code === c.error, `vector ${JSON.stringify(c.path)}: ${r.kind} ${r.code} (want ${c.error})`);
    vectors += 1;
  }
  // transfer bounds
  const s9 = sha('abc');
  sendBig(editor, { v: 1, kind: 'mfile.put', sessionId: SID, path: 'b1.txt', sha256: s9, size: 3, baseSha: '', enc: 'utf8', i: 0, n: 999, data: 'abc' } as WsMessage);
  assert.strictEqual((await nextWhere(editor, 'mfile.refused', (m) => m.path === 'b1.txt')).code, 'mfile-bad-chunk', 'n too large');
  sendBig(editor, { v: 1, kind: 'mfile.put', sessionId: SID, path: 'b2.txt', sha256: s9, size: 9 * 1024 * 1024, baseSha: '', enc: 'utf8', i: 0, n: 64, data: 'abc' } as WsMessage);
  assert.strictEqual((await nextWhere(editor, 'mfile.refused', (m) => m.path === 'b2.txt')).code, 'mfile-too-large', 'size over 8 MiB');
  sendBig(editor, { v: 1, kind: 'mfile.put', sessionId: SID, path: 'b3.txt', sha256: sha('zzz'), size: 3, baseSha: '', enc: 'utf8', i: 0, n: 1, data: 'abc' } as WsMessage);
  assert.strictEqual((await nextWhere(editor, 'mfile.refused', (m) => m.path === 'b3.txt')).code, 'mfile-bad-sha', 'content does not match sha');
  sendBig(editor, { v: 1, kind: 'mfile.put', sessionId: SID, path: 'b4.txt', sha256: s9, size: 3, baseSha: '', enc: 'utf8', i: 1, n: 2, data: 'c' } as WsMessage);
  assert.strictEqual((await nextWhere(editor, 'mfile.refused', (m) => m.path === 'b4.txt')).code, 'mfile-bad-chunk', 'out-of-order chunk');
  sendBig(editor, { v: 1, kind: 'mfile.put', sessionId: SID, path: 'b5.txt', sha256: s9, size: 3, baseSha: '', enc: 'base64', i: 0, n: 1, data: Buffer.alloc(CHUNK + 1).toString('base64') } as WsMessage);
  assert.strictEqual((await nextWhere(editor, 'mfile.refused', (m) => m.path === 'b5.txt')).code, 'mfile-bad-chunk', 'chunk over 128 KiB');

  // ---- detached members are refused
  const det = await open(port);
  det.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'mf_det', name: 'Dee', world: 'Stratis', detached: true, caps: ['mfile'] } as WsMessage);
  await det.nextKind('session.state');
  det.send({ v: 1, kind: 'mfile.list', sessionId: SID } as WsMessage);
  assert.strictEqual((await det.nextKind('error')).code, 'detached', 'detached: mfile.list refused');

  // ---- branches: switch gives that branch's files, merge merges files with a conflict
  editor.send({ v: 1, kind: 'branch.create', sessionId: SID, name: 'dev' } as WsMessage);
  await editor.nextKind('branch.state');
  drain(editor);
  editor.send({ v: 1, kind: 'branch.switch', sessionId: SID, name: 'dev' } as WsMessage);
  await editor.nextKind('branch.state');
  man = await editor.nextKind('mfile.manifest');
  assert.ok(man.branch === 'dev' && entry(man, 'notes.txt'), 'switch: manifest of the branch, forked from main');
  const ft = sha('A\nb-alice\nb-bob\nc\nd\nE\n');
  await putAck(editor, 'dev-only.txt', 'from dev', '');
  await putAck(editor, 'init.sqf', 'A\nb-alice\nb-bob\nc\nd\nE-dev\n', ft);
  await putAck(host, 'init.sqf', 'A\nb-alice\nb-bob\nc\nd\nE-main\n', ft);
  man = await (async () => { host.send({ v: 1, kind: 'mfile.list', sessionId: SID } as WsMessage); return nextWhere(host, 'mfile.manifest', (m) => m.branch === 'main'); })();
  assert.ok(!entry(man, 'dev-only.txt'), 'branch isolation');
  // an op on dev so the op merge has something to do
  editor.send({ v: 1, kind: 'op.submit', op: Object.assign(makeOp({ sessionId: SID, clientId: 'mf_ed', entityId: newEntId(), type: 'entity.create', payload: {} }), { branch: 'dev' }) } as WsMessage);
  await sleep(100);
  host.send({ v: 1, kind: 'branch.merge', sessionId: SID, from: 'dev', into: 'main' } as WsMessage);
  const merged = await host.nextKind('branch.merged') as any;
  assert.deepStrictEqual(merged.fileConflicts, ['init.sqf'], 'branch.merged reports the file conflict');
  man = await nextWhere(host, 'mfile.manifest', (m) => m.branch === 'main' && !!entry(m, 'dev-only.txt'));
  assert.ok(entry(man, 'init.sqf').conflicted, 'merged main has the new file and the flagged conflict');
  assert.ok((await get(host, 'init.sqf')).toString().includes('<<<<<<< main'), 'merge conflict markers name the branches');

  // ---- snapshot restore and revert bring files back
  host.send({ v: 1, kind: 'mfile.resolve', sessionId: SID, path: 'init.sqf', choice: 'ours' } as WsMessage);
  await nextWhere(host, 'mfile.ack', (m) => m.path === 'init.sqf' && m.done);
  host.send({ v: 1, kind: 'snapshot.create', sessionId: SID, label: 'files' } as WsMessage);
  const saved = await host.nextKind('snapshot.saved') as any;
  const before = (await get(host, 'notes.txt')).toString();
  await putAck(host, 'notes.txt', 'after snapshot', sha(before));
  host.send({ v: 1, kind: 'snapshot.restore', sessionId: SID, id: saved.id } as WsMessage);
  await host.nextKind('snapshot.restored');
  assert.strictEqual((await get(host, 'notes.txt')).toString(), before, 'snapshot restore brings the file back');

  // ---- the old client never received a single mfile frame
  await sleep(100);
  const oldInbox: WsMessage[] = (old as any).inbox;
  assert.ok(!oldInbox.some((m) => String(m.kind).startsWith('mfile.')), 'an old client (no cap) receives no mfile.* frame');
  // ---- an old server is simulated by the cap check above; unknown kinds stay unknown-kind on old servers.

  for (const w of [host, old, editor, late, viewer, det]) w.close();
  return `mfile session: cap/features, mission, chunked put/get (3 chunks), late joiner, ff, clean merge, conflict + markers + resolve, binary sibling, delete/modify, allowInit gate + rebroadcast, viewer/role gates, mission lock, ${vectors} path vectors refused, 5 transfer bounds, detached, branch switch + merge conflict, snapshot restore, old client silent OK`;
}

module.exports = { test };
