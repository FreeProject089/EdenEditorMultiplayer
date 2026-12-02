'use strict';
// Mission files, pure layer (server/src/mfiles.ts): path rules (one negative vector per attack, shared
// with the extension self-test through tests/mfile_paths.json), the line-based three-way merge, and the
// per-branch tables (fast-forward, merge, conflict, binary sibling, delete/modify, resolve, fork/merge,
// restore, revert, persistence round trip).
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
import type { MFileSession } from '../server/src/types.ts';
const M: any = require('../server/src/mfiles.ts');

const who = (name: string, opRev?: number): { id: string; name: string; opRev: number } => ({ id: 'c_' + name, name, opRev: opRev || 0 });

function pathRules(): number {
  const vec = JSON.parse(fs.readFileSync(path.join(__dirname, 'mfile_paths.json'), 'utf8'));
  let n = 0;
  for (const p of vec.valid) { const r = M.validatePath(p); assert.ok(r.ok, `valid path refused: ${JSON.stringify(p)} (${r.error} ${r.detail})`); n += 1; }
  for (const c of vec.invalid) {
    const r = M.validatePath(c.path);
    assert.ok(!r.ok, `invalid path accepted: ${JSON.stringify(c.path)}`);
    assert.strictEqual(r.error, c.error, `${JSON.stringify(c.path)}: ${r.error} instead of ${c.error}`);
    n += 1;
  }
  const long200 = 'x/x/x/x/' + 'a'.repeat(200 - 8 - 4) + '.sqf';
  assert.strictEqual(long200.length, 200);
  assert.ok(M.validatePath(long200).ok, '200 characters is allowed');
  assert.strictEqual(M.validatePath(long200 + 'x').error, 'mfile-bad-path', '201 is not');
  assert.strictEqual(M.validatePath(42).error, 'mfile-bad-path', 'a number is not a path');
  const k = M.validatePath('Scripts/Init.SQF');
  assert.strictEqual(k.key, 'scripts/init.sqf', 'case-insensitive key');
  assert.ok(k.code && k.mergeable, 'sqf is code and mergeable');
  assert.ok(!M.validatePath('a.paa').mergeable && !M.validatePath('a.paa').code, 'paa is binary media');
  assert.ok(M.validatePath('compiled.sqfc').code && !M.validatePath('compiled.sqfc').mergeable, 'sqfc is code, not mergeable');
  const ref = M.validatePath('EEM_Reference/Mission_Reference.sqm');
  assert.ok(ref.ok && ref.reference === true && !ref.code && !ref.mergeable && ref.key === 'eem_reference/mission_reference.sqm', 'the reference copy is the one .sqm allowed: whole file, not code');
  assert.ok(!M.validatePath('mission.sqm').ok && !M.validatePath('eem_reference/x.sqm').ok, 'every other .sqm stays excluded');
  return n + 4;
}

function mergeAlgo(): void {
  const L = (...a: string[]): string => a.join('\n') + '\n';
  // non-overlapping edits merge cleanly
  let r = M.merge3(L('a', 'b', 'c', 'd', 'e'), L('A', 'b', 'c', 'd', 'e'), L('a', 'b', 'c', 'd', 'E'), 'alice', 'bob');
  assert.deepStrictEqual(r, { text: L('A', 'b', 'c', 'd', 'E'), conflicts: 0 }, 'non-overlapping edits');
  // insertions at different places
  r = M.merge3(L('a', 'b', 'c'), L('a', 'x', 'b', 'c'), L('a', 'b', 'c', 'y'), 'o', 't');
  assert.deepStrictEqual(r, { text: L('a', 'x', 'b', 'c', 'y'), conflicts: 0 }, 'two insertions');
  // identical edits merge
  r = M.merge3(L('a', 'b', 'c'), L('a', 'B', 'c'), L('a', 'B', 'c'), 'o', 't');
  assert.deepStrictEqual(r, { text: L('a', 'B', 'c'), conflicts: 0 }, 'identical edits');
  // overlapping different edits conflict, with git markers and the author names
  r = M.merge3(L('a', 'b', 'c'), L('a', 'B1', 'c'), L('a', 'B2', 'c'), 'Alice', 'Bob');
  assert.strictEqual(r.conflicts, 1);
  assert.strictEqual(r.text, L('a', '<<<<<<< Alice', 'B1', '=======', 'B2', '>>>>>>> Bob', 'c'), 'conflict markers');
  assert.ok(M.hasConflictMarkers(r.text), 'markers detected');
  assert.ok(!M.hasConflictMarkers('a\n=======\nb\n'), 'a lone ======= line is not a conflict');
  // add/add: empty base
  r = M.merge3('', L('one'), L('two'), 'o', 't');
  assert.strictEqual(r.conflicts, 1, 'add/add different content conflicts');
  r = M.merge3('', L('same'), L('same'), 'o', 't');
  assert.deepStrictEqual(r, { text: L('same'), conflicts: 0 }, 'add/add same content merges');
  // delete a line on one side, edit elsewhere on the other
  r = M.merge3(L('a', 'b', 'c', 'd'), L('a', 'c', 'd'), L('a', 'b', 'c', 'D'), 'o', 't');
  assert.deepStrictEqual(r, { text: L('a', 'c', 'D'), conflicts: 0 }, 'delete + edit');
  // CRLF kept per file (server side style), even when the other side used LF
  r = M.merge3('a\r\nb\r\nc\r\n', 'A\r\nb\r\nc\r\n', 'a\nb\nC\n', 'o', 't');
  assert.deepStrictEqual(r, { text: 'A\r\nb\r\nC\r\n', conflicts: 0 }, 'CRLF preserved, LF side does not conflict');
  r = M.merge3('a\nb\n', 'a\nb\nc\n', 'z\nb\n', 'o', 't');
  assert.deepStrictEqual(r, { text: 'z\nb\nc\n', conflicts: 0 }, 'LF preserved');
  // trailing newline: follows the side that changed it
  r = M.merge3('a\nb\n', 'a\nb\n', 'a\nb', 'o', 't');
  assert.strictEqual(r.text, 'a\nb', 'theirs removed the trailing newline');
  r = M.merge3('a\nb', 'A\nb', 'a\nb\n', 'o', 't');
  assert.strictEqual(r.text, 'A\nb\n', 'theirs added it while ours edited a line');
  r = M.merge3('a\nb', 'a\nb', 'a\nb', 'o', 't');
  assert.strictEqual(r.text, 'a\nb', 'nobody added one');
  // union (resolve "both"): both sides, no markers
  r = M.merge3(L('a', 'b', 'c'), L('a', 'B1', 'c'), L('a', 'B2', 'c'), 'o', 't', true);
  assert.deepStrictEqual(r, { text: L('a', 'B1', 'B2', 'c'), conflicts: 0 }, 'union');
  // a large file with edits at both ends still merges (prefix/suffix trimming keeps the DP small)
  const big: string[] = [];
  for (let i = 0; i < 15000; i++) big.push('line ' + i);
  const o = big.slice(); o[10] = 'ours';
  const t = big.slice(); t[14990] = 'theirs';
  r = M.merge3(big.join('\n') + '\n', o.join('\n') + '\n', t.join('\n') + '\n', 'o', 't');
  assert.strictEqual(r.conflicts, 0, 'big file, edits at both ends');
  assert.ok(r.text.includes('\nours\n') && r.text.includes('\ntheirs\n'), 'both edits kept');
  assert.strictEqual(M.asText(Buffer.from([0x61, 0x00, 0x62])), null, 'NUL makes it binary');
  assert.strictEqual(M.asText(Buffer.from([0xff, 0xfe, 0x41])), null, 'invalid UTF-8 makes it binary');
}

function tables(): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-mf-'));
  try {
    const blobs = new M.BlobStore(path.join(dir, 'blobs'));
    const ms: MFileSession = M.newSession();
    const sha = (s: string): string => M.sha256(Buffer.from(s));
    const put = (p: string, s: string, base: string, by: string, branch?: string, allowCode?: boolean): any =>
      M.commitPut(ms, blobs, branch || 'main', { path: p, data: Buffer.from(s), baseSha: base, allowCode: allowCode !== false }, who(by));
    const content = (p: string, branch?: string): string => { const e = M.tableOf(ms, branch || 'main').files.get(p.toLowerCase()); return e && !e.deleted ? blobs.get(e.sha256).toString() : '<none>'; };

    // add, fast-forward, code gate
    let r = put('init.sqf', 'a\nb\nc\n', '', 'Alice');
    assert.ok(r.ok && r.changed.length === 1 && r.rev === 1, 'add');
    assert.strictEqual(put('x.sqf', 'x', '', 'Alice', 'main', false).error, 'mfile-code-off', 'code gate');
    assert.ok(put('readme.txt', 'hello', '', 'Alice', 'main', false).ok, 'text passes without allowInit');
    r = put('init.sqf', 'a\nb\nC\n', sha('a\nb\nc\n'), 'Alice');
    assert.ok(r.ok && !r.merged && !r.conflicted, 'fast-forward');
    // concurrent edit from a stale base: clean merge
    r = put('init.sqf', 'A\nb\nc\n', sha('a\nb\nc\n'), 'Bob');
    assert.ok(r.ok && r.merged && !r.conflicted, 'clean merge');
    assert.strictEqual(content('init.sqf'), 'A\nb\nC\n', 'both edits in the merged version');
    // overlapping: conflict with markers, flagged, authors listed
    const cur = sha('A\nb\nC\n');
    put('init.sqf', 'A\nB-alice\nC\n', cur, 'Alice');
    r = put('init.sqf', 'A\nB-bob\nC\n', cur, 'Bob');
    assert.ok(r.ok && r.conflicted, 'conflict');
    const e = M.tableOf(ms, 'main').files.get('init.sqf');
    assert.ok(e.conflicted && e.conflictWith.join(',') === 'Alice,Bob', 'flag + authors');
    assert.ok(content('init.sqf').includes('<<<<<<< Alice\nB-alice\n=======\nB-bob\n>>>>>>> Bob'), 'markers name both authors');
    // still conflicted while markers remain; resolved by a marker-free put
    r = put('init.sqf', content('init.sqf') + '// note\n', e.sha256, 'Carol');
    assert.ok(r.ok && M.tableOf(ms, 'main').files.get('init.sqf').conflicted, 'markers kept: still flagged');
    r = put('init.sqf', 'A\nB-both\nC\n', M.tableOf(ms, 'main').files.get('init.sqf').sha256, 'Carol');
    assert.ok(r.ok && !M.tableOf(ms, 'main').files.get('init.sqf').conflicted, 'a put without markers resolves');
    // resolve choices
    const c0 = sha('A\nB-both\nC\n');
    put('init.sqf', 'A\nX1\nC\n', c0, 'Alice');
    put('init.sqf', 'A\nX2\nC\n', c0, 'Bob');
    assert.strictEqual(M.resolveConflict(ms, blobs, 'main', { path: 'init.sqf', choice: 'theirs', allowCode: true }, who('Dan')).ok, true);
    assert.strictEqual(content('init.sqf'), 'A\nX2\nC\n', 'theirs = the incoming version');
    const c1 = sha('A\nX2\nC\n');
    put('init.sqf', 'A\nY1\nC\n', c1, 'Alice');
    put('init.sqf', 'A\nY2\nC\n', c1, 'Bob');
    M.resolveConflict(ms, blobs, 'main', { path: 'init.sqf', choice: 'ours', allowCode: true }, who('Dan'));
    assert.strictEqual(content('init.sqf'), 'A\nY1\nC\n', 'ours = the server version before the conflicting write');
    const c2 = sha('A\nY1\nC\n');
    put('init.sqf', 'A\nZ1\nC\n', c2, 'Alice');
    put('init.sqf', 'A\nZ2\nC\n', c2, 'Bob');
    M.resolveConflict(ms, blobs, 'main', { path: 'init.sqf', choice: 'both', allowCode: true }, who('Dan'));
    assert.strictEqual(content('init.sqf'), 'A\nZ1\nZ2\nC\n', 'both = union, no markers');
    assert.ok(!M.tableOf(ms, 'main').files.get('init.sqf').conflicted, 'resolved');
    assert.strictEqual(M.resolveConflict(ms, blobs, 'main', { path: 'init.sqf', choice: 'ours', allowCode: true }, who('Dan')).error, 'mfile-not-conflicted');

    // binary conflict: current stays, incoming becomes a sibling; resolve both keeps the two
    r = put('img/a.paa', 'PAA-1', '', 'Alice');
    const p1 = sha('PAA-1');
    put('img/a.paa', 'PAA-2', p1, 'Alice');
    r = put('img/a.paa', 'PAA-3', p1, 'Bob');
    assert.ok(r.ok && r.conflicted && r.changed.length === 2, 'binary conflict: original + sibling');
    const sib = r.changed[1];
    assert.ok(/^img\/a\.conflict-Bob-\d+\.paa$/.test(sib.path) && sib.conflictOf === 'img/a.paa', 'sibling name: ' + sib.path);
    assert.ok(M.validatePath(sib.path).ok, 'sibling path is valid');
    assert.strictEqual(content('img/a.paa'), 'PAA-2', 'current version kept');
    assert.strictEqual(content(sib.path), 'PAA-3', 'incoming kept beside it');
    M.resolveConflict(ms, blobs, 'main', { path: 'img/a.paa', choice: 'theirs', allowCode: true }, who('Dan'));
    assert.strictEqual(content('img/a.paa'), 'PAA-3', 'binary theirs takes the sibling');
    assert.strictEqual(content(sib.path), '<none>', 'and the sibling is gone');

    // delete vs modify, both orders
    put('d1.txt', 'v1', '', 'Alice');
    put('d1.txt', 'v2', sha('v1'), 'Alice');
    r = M.commitDel(ms, 'main', { path: 'd1.txt', baseSha: sha('v1'), allowCode: true }, who('Bob'));
    assert.ok(r.conflicted && content('d1.txt') === 'v2', 'modify then stale delete: modified kept, flagged');
    put('d2.txt', 'w1', '', 'Alice');
    M.commitDel(ms, 'main', { path: 'd2.txt', baseSha: sha('w1'), allowCode: true }, who('Alice'));
    assert.strictEqual(content('d2.txt'), '<none>', 'clean delete');
    r = put('d2.txt', 'w2', sha('w1'), 'Bob');
    assert.ok(r.conflicted && content('d2.txt') === 'w2', 'delete then stale modify: modified kept, flagged');

    // caps and collisions
    assert.strictEqual(put('big.paa', 'x'.repeat(M.MFILE_MAX_BYTES + 1), '', 'Alice').error, 'mfile-too-large');
    assert.strictEqual(put('init.sqf/inner.sqf', 'x', '', 'Alice').error, 'mfile-bad-path', 'file/folder collision');
    assert.strictEqual(put('img', 'x', '', 'Alice').error, 'mfile-bad-ext');
    const ms2: MFileSession = M.newSession();
    let refused = '';
    for (let i = 0; i < M.MFILE_MAX_FILES + 1 && !refused; i++) {
      const rr = M.commitPut(ms2, blobs, 'main', { path: `f/${i}.txt`, data: Buffer.from(String(i)), baseSha: '', allowCode: true }, who('A'));
      if (!rr.ok) refused = rr.error + '@' + i;
    }
    assert.strictEqual(refused, 'mfile-too-many@' + M.MFILE_MAX_FILES, 'file count cap');
    const ms3: MFileSession = M.newSession();
    let q = '';
    const chunk = Buffer.alloc(7 * 1024 * 1024, 1);
    for (let i = 0; i < 12 && !q; i++) { chunk[0] = i; const rr = M.commitPut(ms3, blobs, 'main', { path: `m/${i}.paa`, data: chunk, baseSha: '', allowCode: true }, who('A')); if (!rr.ok) q = rr.error + '@' + i; }
    assert.strictEqual(q, 'mfile-quota@9', 'total size cap (9 x 7 MiB > 64 MiB)');

    // branches: fork, change both sides, merge with a clean text merge, a text conflict and a binary sibling
    put('b.sqf', '1\n2\n3\n', '', 'Alice');
    put('c.sqf', 'x\n', '', 'Alice');
    put('pic.png', 'P0', '', 'Alice');
    M.forkTable(ms, 'main', 'dev');
    assert.strictEqual(content('b.sqf', 'dev'), '1\n2\n3\n', 'fork copies the files');
    put('b.sqf', 'ONE\n2\n3\n', sha('1\n2\n3\n'), 'Alice', 'main');
    put('b.sqf', '1\n2\nTHREE\n', sha('1\n2\n3\n'), 'Bob', 'dev');
    put('c.sqf', 'main\n', sha('x\n'), 'Alice', 'main');
    put('c.sqf', 'dev\n', sha('x\n'), 'Bob', 'dev');
    put('pic.png', 'P-main', sha('P0'), 'Alice', 'main');
    put('pic.png', 'P-dev', sha('P0'), 'Bob', 'dev');
    put('only-dev.txt', 'new', '', 'Bob', 'dev');
    assert.strictEqual(content('only-dev.txt', 'main'), '<none>', 'branches are isolated');
    // the reference copy changed on both sides: the newer side (dev, written last) wins whole
    put('eem_reference/mission_reference.sqm', 'R-main', '', 'Alice', 'main');
    put('eem_reference/mission_reference.sqm', 'R-dev', '', 'Bob', 'dev');
    const mr = M.mergeTables(ms, blobs, 'dev', 'main', who('Host'), true);
    assert.strictEqual(content('eem_reference/mission_reference.sqm'), 'R-dev', 'branch merge: the newer reference copy wins');
    assert.ok(!mr.conflicts.includes('eem_reference/mission_reference.sqm') && !mr.skipped.includes('eem_reference/mission_reference.sqm'), 'the reference copy is never a conflict');
    assert.ok(!Array.from(M.tableOf(ms, 'main').files.values()).some((x: any) => x.conflictOf === 'eem_reference/mission_reference.sqm'), 'and never gets a sibling');
    assert.strictEqual(content('b.sqf'), 'ONE\n2\nTHREE\n', 'branch merge: clean text merge');
    assert.strictEqual(content('only-dev.txt'), 'new', 'branch merge: new file');
    assert.ok(mr.conflicts.includes('c.sqf') && content('c.sqf').includes('<<<<<<< main'), 'branch merge: text conflict with markers');
    assert.ok(mr.conflicts.includes('pic.png') && content('pic.png') === 'P-main', 'branch merge: binary keeps target');
    assert.ok(Array.from(M.tableOf(ms, 'main').files.values()).some((x: any) => x.conflictOf === 'pic.png' && !x.deleted), 'and stores a sibling');

    // snapshot record + restore, revert by op revision
    const snap = M.tableFiles(ms, 'main');
    put('readme.txt', 'changed', sha('hello'), 'Alice');
    M.restoreTable(ms, blobs, 'main', snap, who('Host'), true);
    assert.strictEqual(content('readme.txt'), 'hello', 'restore brings the file back');
    const ms4: MFileSession = M.newSession();
    M.commitPut(ms4, blobs, 'main', { path: 'r.txt', data: Buffer.from('r1'), baseSha: '', allowCode: true }, who('A', 5));
    M.commitPut(ms4, blobs, 'main', { path: 'r.txt', data: Buffer.from('r2'), baseSha: sha('r1'), allowCode: true }, who('A', 9));
    M.commitPut(ms4, blobs, 'main', { path: 'late.txt', data: Buffer.from('l'), baseSha: '', allowCode: true }, who('A', 12));
    const rv = M.revertTable(ms4, blobs, 'main', 6, who('Host', 13), true);
    assert.strictEqual(blobs.get(M.tableOf(ms4, 'main').files.get('r.txt').sha256).toString(), 'r1', 'revert: version at op rev 6');
    assert.ok(M.tableOf(ms4, 'main').files.get('late.txt').deleted, 'revert: a file created later is removed');
    assert.strictEqual(rv.changed.length, 2);

    // persistence round trip and gc (snapshots pin their blobs)
    const back: MFileSession = M.fromJSON(JSON.parse(JSON.stringify(M.toJSON(ms))));
    assert.deepStrictEqual(M.manifestFiles(back, 'main'), M.manifestFiles(ms, 'main'), 'index round trip');
    assert.deepStrictEqual(M.manifestFiles(back, 'dev'), M.manifestFiles(ms, 'dev'), 'branch tables too');
    const poisoned = M.fromJSON({ tables: { main: { files: [{ path: '../evil.sqf', sha256: sha('x') }, { path: 'ok.sqf', sha256: 'nothex' }] }, '../x': { files: [] } } });
    assert.strictEqual(poisoned.tables.get('main').files.size, 0, 'a hostile index restores nothing it cannot validate');
    assert.ok(!poisoned.tables.has('../x'), 'nor a bad branch name');
    M.gcStore(ms, blobs, Object.values(snap).map((x: any) => x.sha256));
    for (const f of M.manifestFiles(ms, 'main') as any[]) if (!f.deleted) assert.ok(blobs.has(f.sha256), 'gc keeps live blobs: ' + f.path);
    assert.ok(blobs.has(sha('hello')), 'gc keeps a snapshot blob');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function test(_port: number): Promise<string> {
  const n = pathRules();
  mergeAlgo();
  tables();
  return `mfiles: ${n} path vectors, diff3 (clean, identical, conflict, add/add, CRLF, trailing newline, union, 15k lines), tables (ff, merge, conflict, resolve x3, binary sibling, delete/modify x2, caps, branch fork/merge, restore, revert, persistence, gc) OK`;
}

module.exports = { test };
