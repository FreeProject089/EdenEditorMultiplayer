'use strict';
// Mission files (docs/PROTOCOL.md "Mission files"): the files of the saved mission folder shared
// between members. Never mission.sqm: Eden rewrites it on every save and its content travels as ops.
// Pure logic plus a content-addressed blob directory; server.ts wires it.
//   - path rules (mirrored byte for byte by the extension, vectors in tests/mfile_paths.json)
//   - a line-based three-way merge (diff3) with git conflict markers
//   - per-branch file tables with bounded per-path history, fork points, merge, restore, revert
const fs = require('fs');
const path = require('path');
const nodeCrypto = require('crypto');
import type { MFileConflict, MFileEntry, MFileSession, MFileTable, MFileVersion } from './types.ts';

// ---------------------------------------------------------------- limits
const MFILE_MAX_BYTES = 8 * 1024 * 1024;        // one file
const MFILE_MAX_FILES = 512;                    // live files per branch table
const MFILE_MAX_TOTAL = 64 * 1024 * 1024;       // live bytes per branch table
const MFILE_CHUNK = 128 * 1024;                 // raw bytes per transfer chunk
const MFILE_HISTORY = 20;                       // versions kept per path
const MFILE_TOMBSTONES = 64;                    // deleted entries listed in a manifest
const MFILE_STORE_MAX = 256 * 1024 * 1024;      // blob directory, history included
const MERGE_MAX_BYTES = 1024 * 1024;            // larger texts are merged as binary
const MERGE_MAX_LINES = 20000;
const LCS_MAX_CELLS = 4 * 1000 * 1000;          // DP budget for the changed middle of two texts

const CODE_EXTS = new Set(['sqf', 'sqs', 'fsm', 'ext', 'hpp', 'h', 'cpp', 'inc', 'cfg', 'sqfc']);
const TEXT_EXTS = new Set(['xml', 'txt', 'csv', 'json', 'html']);
const MEDIA_EXTS = new Set(['paa', 'jpg', 'jpeg', 'png', 'ogg', 'wss', 'wav', 'rtm']);
const EXCLUDED_EXTS = new Set(['sqm', 'bak', 'biedi']);
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const SEG_RE = /^[A-Za-z0-9 _.-]+$/;

interface PathOk { ok: true; path: string; key: string; ext: string; code: boolean; mergeable: boolean; reference?: boolean }

/** The one .sqm EEM syncs: a complete member's mission.sqm, copied by the extension into a folder
 *  Eden never loads. Whole file, never merged, last writer wins, no conflict copy. The working
 *  mission.sqm (and every other *.sqm) stays excluded. Same rule in mfValidatePath (extension). */
const REFERENCE_KEY = 'eem_reference/mission_reference.sqm';
interface PathBad { ok: false; error: string; detail: string }

/** The path rules. Same order and same codes as mfValidatePath in extension/eem_extension.cpp. */
function validatePath(p: unknown): PathOk | PathBad {
  const bad = (error: string, detail: string): PathBad => ({ ok: false, error, detail });
  if (typeof p !== 'string' || p.length === 0) return bad('mfile-bad-path', 'empty');
  if (p.length > 200) return bad('mfile-bad-path', 'longer than 200');
  if (p.indexOf('\\') >= 0) return bad('mfile-bad-path', 'backslash');
  if (p[0] === '/') return bad('mfile-bad-path', 'absolute');
  const segs = p.split('/');
  if (segs.length > 8) return bad('mfile-bad-path', 'more than 8 segments');
  for (const s of segs) {
    if (s.length === 0) return bad('mfile-bad-path', 'empty segment');
    if (!SEG_RE.test(s)) return bad('mfile-bad-path', 'character outside [A-Za-z0-9 _.-]');
    if (s[0] === '.' || s[0] === ' ') return bad('mfile-bad-path', 'segment starts with . or space');
    const last = s[s.length - 1];
    if (last === '.' || last === ' ') return bad('mfile-bad-path', 'segment ends with . or space');
    const stem = s.split('.')[0];
    if (RESERVED.test(stem)) return bad('mfile-bad-path', 'reserved device name');
  }
  const name = segs[segs.length - 1];
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return bad('mfile-bad-ext', 'no extension');
  const ext = name.slice(dot + 1).toLowerCase();
  if (p.toLowerCase() === REFERENCE_KEY) return { ok: true, path: p, key: REFERENCE_KEY, ext, code: false, mergeable: false, reference: true };
  if (EXCLUDED_EXTS.has(ext)) return bad('mfile-excluded', '*.' + ext + ' is never synced (Eden owns it)');
  const code = CODE_EXTS.has(ext);
  if (!code && !TEXT_EXTS.has(ext) && !MEDIA_EXTS.has(ext)) return bad('mfile-bad-ext', '.' + ext + ' is not a mission file type EEM syncs');
  return { ok: true, path: p, key: p.toLowerCase(), ext, code, mergeable: (code && ext !== 'sqfc') || TEXT_EXTS.has(ext) };
}

function sha256(buf: Buffer): string {
  return nodeCrypto.createHash('sha256').update(buf).digest('hex');
}

// ---------------------------------------------------------------- three-way merge
interface Lines { lines: string[]; eol: string; trailing: boolean }
function splitLines(t: string): Lines {
  const eol = t.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
  if (t.length === 0) return { lines: [], eol, trailing: false };
  const trailing = t.endsWith('\n');
  const lines = t.split(/\r?\n/);
  if (trailing) lines.pop();
  return { lines, eol, trailing };
}

/** For every line of `a`, the index of the line of `b` it is matched with in a longest common
 *  subsequence, or -1. Common prefix and suffix are matched first; the changed middle is solved by
 *  DP only when it fits LCS_MAX_CELLS, else it stays unmatched (which can only produce a conflict,
 *  never a wrong clean merge). */
function matchLines(a: string[], b: string[]): Int32Array {
  const m = new Int32Array(a.length).fill(-1);
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) { m[pre] = pre; pre += 1; }
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) {
    m[a.length - 1 - suf] = b.length - 1 - suf; suf += 1;
  }
  const n = a.length - pre - suf;
  const k = b.length - pre - suf;
  if (n === 0 || k === 0 || (n + 1) * (k + 1) > LCS_MAX_CELLS) return m;
  const dp = new Uint32Array((n + 1) * (k + 1));
  const W = k + 1;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = k - 1; j >= 0; j--) {
      dp[i * W + j] = a[pre + i] === b[pre + j] ? dp[(i + 1) * W + j + 1] + 1 : Math.max(dp[(i + 1) * W + j], dp[i * W + j + 1]);
    }
  }
  let i = 0, j = 0;
  while (i < n && j < k) {
    if (a[pre + i] === b[pre + j]) { m[pre + i] = pre + j; i += 1; j += 1; }
    else if (dp[(i + 1) * W + j] >= dp[i * W + j + 1]) i += 1;
    else j += 1;
  }
  return m;
}

function sameLines(x: string[], y: string[]): boolean {
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

/** One-line author label for a conflict marker: no control characters, bounded. */
function markerLabel(v: unknown, fallback: string): string {
  const s = typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) : '';
  return s || fallback;
}

interface MergeResult { text: string; conflicts: number }

/** Line-based diff3. `ours` is the server's current version, `theirs` the incoming one.
 *  union=true resolves every conflicting hunk as ours-then-theirs, without markers. */
function merge3(base: string, ours: string, theirs: string, labelOurs: string, labelTheirs: string, union?: boolean): MergeResult {
  const B = splitLines(base), O = splitLines(ours), T = splitLines(theirs);
  const mo = matchLines(B.lines, O.lines);
  const mt = matchLines(B.lines, T.lines);
  const out: string[] = [];
  let conflicts = 0;
  let i = 0, j = 0, k = 0;
  const nb = B.lines.length;
  for (;;) {
    let ii = i;
    while (ii < nb && !(mo[ii] >= j && mt[ii] >= k)) ii += 1;
    const jj = ii < nb ? mo[ii] : O.lines.length;
    const kk = ii < nb ? mt[ii] : T.lines.length;
    if (ii === i && jj === j && kk === k) {
      if (ii >= nb) break;
      out.push(O.lines[j]); i += 1; j += 1; k += 1;
      continue;
    }
    const b = B.lines.slice(i, ii), o = O.lines.slice(j, jj), t = T.lines.slice(k, kk);
    if (sameLines(o, b)) out.push(...t);
    else if (sameLines(t, b)) out.push(...o);
    else if (sameLines(o, t)) out.push(...o);
    else if (union) { out.push(...o); out.push(...t); }
    else {
      conflicts += 1;
      out.push('<<<<<<< ' + labelOurs, ...o, '=======', ...t, '>>>>>>> ' + labelTheirs);
    }
    i = ii; j = jj; k = kk;
  }
  // Line endings follow the server version (or the incoming one when the server side is empty); a
  // trailing newline follows the side that changed it.
  const eol = O.lines.length || !T.lines.length ? O.eol : T.eol;
  let trailing = O.trailing;
  if (O.trailing === B.trailing) trailing = T.trailing;
  if (out.length === 0) return { text: '', conflicts };
  return { text: out.join(eol) + (trailing ? eol : ''), conflicts };
}

/** Markers are looked for line-anchored, and only on a file that is already flagged conflicted. */
function hasConflictMarkers(text: string): boolean {
  return /^<<<<<<< /m.test(text) && /^=======\r?$/m.test(text) && /^>>>>>>> /m.test(text);
}

/** UTF-8 text without NUL, within the merge budget. */
function asText(buf: Buffer | null): string | null {
  if (!buf) return null;
  if (buf.length > MERGE_MAX_BYTES) return null;
  if (buf.indexOf(0) >= 0) return null;
  const s = buf.toString('utf8');
  if (!Buffer.from(s, 'utf8').equals(buf)) return null;
  let lines = 1;
  for (let i = 0; i < s.length && lines <= MERGE_MAX_LINES; i++) if (s.charCodeAt(i) === 10) lines += 1;
  return lines > MERGE_MAX_LINES ? null : s;
}

/** `dir/name.ext` -> `dir/name.conflict-<who>-<rev>.ext`, always a valid path. */
function siblingPath(p: string, who: string, rev: number): string {
  const slash = p.lastIndexOf('/');
  const dir = slash >= 0 ? p.slice(0, slash + 1) : '';
  const name = p.slice(slash + 1);
  const dot = name.lastIndexOf('.');
  const stem = name.slice(0, dot), ext = name.slice(dot + 1);
  const short = (who.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16)) || 'peer';
  let cand = `${dir}${stem}.conflict-${short}-${rev}.${ext}`;
  if (cand.length > 200) cand = `${dir}conflict-${rev}.${ext}`;
  const v = validatePath(cand);
  return v.ok ? cand : `conflict-${rev}.${ext}`;
}

// ---------------------------------------------------------------- blob store
class BlobStore {
  dir: string;
  constructor(dir: string) { this.dir = dir; }
  file(sha: string): string { return path.join(this.dir, sha); }
  has(sha: string): boolean {
    if (!/^[0-9a-f]{64}$/.test(sha)) return false;
    try { return fs.statSync(this.file(sha)).isFile(); } catch (_) { return false; }
  }
  get(sha: string): Buffer | null {
    if (!/^[0-9a-f]{64}$/.test(sha)) return null;
    try { return fs.readFileSync(this.file(sha)); } catch (_) { return null; }
  }
  /** Atomic write, idempotent. Returns the sha. */
  put(buf: Buffer): string {
    const sha = sha256(buf);
    if (this.has(sha)) return sha;
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = this.file(sha) + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, this.file(sha));
    return sha;
  }
  /** Delete every blob not in `keep`; returns the bytes still stored. */
  gc(keep: Set<string>): number {
    let bytes = 0;
    let names: string[] = [];
    try { names = fs.readdirSync(this.dir); } catch (_) { return 0; }
    for (const n of names) {
      const f = path.join(this.dir, n);
      if (!/^[0-9a-f]{64}$/.test(n) || !keep.has(n)) { try { fs.unlinkSync(f); } catch (_) {} continue; }
      try { bytes += fs.statSync(f).size; } catch (_) {}
    }
    return bytes;
  }
}

// ---------------------------------------------------------------- tables
function newSession(): MFileSession {
  return { mission: null, rev: 0, tables: new Map([['main', { files: new Map(), fork: null }]]) };
}

function tableOf(ms: MFileSession, branch: string): MFileTable {
  let t = ms.tables.get(branch);
  if (!t) { t = { files: new Map(), fork: null }; ms.tables.set(branch, t); }
  return t;
}

function liveStats(t: MFileTable, exceptKey?: string): { files: number; bytes: number } {
  let files = 0, bytes = 0;
  for (const e of t.files.values()) {
    if (e.deleted || e.key === exceptKey) continue;
    files += 1; bytes += e.size;
  }
  return { files, bytes };
}

/** A path may not be both a file and a folder. */
function collides(t: MFileTable, key: string): string | null {
  for (const e of t.files.values()) {
    if (e.deleted || e.key === key) continue;
    if (key.startsWith(e.key + '/') || e.key.startsWith(key + '/')) return e.path;
  }
  return null;
}

interface Actor { id: string; name: string; opRev: number }

/** Write a new version of an entry (or a tombstone when sha is ''). Stamps a fresh rev. */
function newVersion(ms: MFileSession, t: MFileTable, p: PathOk | { path: string; key: string; code: boolean; mergeable: boolean }, sha: string, size: number, who: Actor): MFileEntry {
  ms.rev += 1;
  const now = Date.now();
  let e = t.files.get(p.key);
  if (!e) {
    e = { path: p.path, key: p.key, sha256: '', size: 0, rev: 0, by: '', byName: '', at: 0, deleted: true, code: p.code, mergeable: p.mergeable,
      conflicted: false, conflictWith: [], conflictOf: '', conflict: null, history: [], createdOpRev: who.opRev };
    t.files.set(p.key, e);
  }
  const v: MFileVersion = { rev: ms.rev, sha256: sha, size: sha ? size : 0, parent: e.sha256, by: who.id, byName: who.name, at: now, opRev: who.opRev };
  if (!sha) v.deleted = true;
  e.history.push(v);
  while (e.history.length > MFILE_HISTORY) e.history.shift();
  e.path = p.path; e.sha256 = sha; e.size = sha ? size : 0; e.rev = ms.rev; e.by = who.id; e.byName = who.name; e.at = now; e.deleted = !sha;
  return e;
}

function bumpFlags(ms: MFileSession, e: MFileEntry): void { ms.rev += 1; e.rev = ms.rev; }

function clearConflict(e: MFileEntry): void { e.conflicted = false; e.conflictWith = []; e.conflict = null; }

interface CommitResult {
  ok: boolean; error?: string; detail?: string;
  changed: MFileEntry[]; rev?: number; sha256?: string; merged?: boolean; conflicted?: boolean;
}

function checkCaps(t: MFileTable, key: string, addSize: number, extraFiles?: number): { error: string; detail: string } | null {
  if (addSize > MFILE_MAX_BYTES) return { error: 'mfile-too-large', detail: `a file is at most ${MFILE_MAX_BYTES} bytes` };
  const st = liveStats(t, key);
  if (st.files + 1 + (extraFiles || 0) > MFILE_MAX_FILES) return { error: 'mfile-too-many', detail: `at most ${MFILE_MAX_FILES} files` };
  if (st.bytes + addSize > MFILE_MAX_TOTAL) return { error: 'mfile-quota', detail: `at most ${MFILE_MAX_TOTAL} bytes of files per session` };
  return null;
}

/** Commit an uploaded file. Git semantics: fast-forward when the client's base is current, else a
 *  three-way merge (text) or a conflict sibling (binary). */
function commitPut(ms: MFileSession, blobs: BlobStore, branch: string, req: { path: string; data: Buffer; baseSha: string; allowCode: boolean }, who: Actor): CommitResult {
  const v = validatePath(req.path);
  if (!v.ok) return { ok: false, error: v.error, detail: v.detail, changed: [] };
  if (v.code && !req.allowCode) return { ok: false, error: 'mfile-code-off', detail: 'code files need the session setting allowInit', changed: [] };
  const t = tableOf(ms, branch);
  const data = req.data;
  const capErr = checkCaps(t, v.key, data.length);
  if (capErr) return Object.assign({ ok: false, changed: [] }, capErr);
  const col = collides(t, v.key);
  if (col) return { ok: false, error: 'mfile-bad-path', detail: `file/folder collision with ${col}`, changed: [] };
  const sha = blobs.put(data);
  const cur = t.files.get(v.key);
  const curSha = cur && !cur.deleted ? cur.sha256 : '';
  const base = typeof req.baseSha === 'string' && /^[0-9a-f]{64}$/.test(req.baseSha) ? req.baseSha : '';
  // Same content: nothing new, except that a flagged file without markers is now resolved.
  if (sha === curSha && cur) {
    if (cur.conflicted && !(v.mergeable && hasConflictMarkers(data.toString('utf8')))) { clearConflict(cur); bumpFlags(ms, cur); return { ok: true, changed: [cur], rev: cur.rev, sha256: sha }; }
    return { ok: true, changed: [], rev: cur.rev, sha256: sha };
  }
  if (v.reference || base === curSha || (!cur && base !== '')) {
    // (the reference copy: always a fast-forward, the last complete writer wins)
    // fast-forward (an unknown base on a path the server never had is an add)
    const wasConflicted = !!(cur && cur.conflicted);
    const e = newVersion(ms, t, v, sha, data.length, who);
    if (wasConflicted && !(v.mergeable && hasConflictMarkers(data.toString('utf8')))) clearConflict(e);
    return { ok: true, changed: [e], rev: e.rev, sha256: sha, conflicted: e.conflicted };
  }
  // Diverged.
  if (!curSha && cur) {
    // deleted on the server after the client's base: delete vs modify, the modification wins, flagged.
    const by0 = cur.byName;
    const e = newVersion(ms, t, v, sha, data.length, who);
    e.conflicted = true; e.conflictWith = [by0, who.name];
    e.conflict = { base, ours: '', theirs: sha, oursBy: by0, theirsBy: who.name };
    return { ok: true, changed: [e], rev: e.rev, sha256: sha, conflicted: true };
  }
  const curEntry = cur as MFileEntry;
  const oursText = v.mergeable ? asText(blobs.get(curSha)) : null;
  const theirsText = v.mergeable ? asText(data) : null;
  const baseBuf = base ? blobs.get(base) : Buffer.alloc(0);
  const baseText = v.mergeable ? asText(baseBuf || Buffer.alloc(0)) : null;
  if (oursText !== null && theirsText !== null && baseText !== null) {
    const r = merge3(baseText, oursText, theirsText, markerLabel(curEntry.byName, 'server'), markerLabel(who.name, 'incoming'));
    const out = Buffer.from(r.text, 'utf8');
    if (out.length > MFILE_MAX_BYTES) return { ok: false, error: 'mfile-too-large', detail: 'the merged file is too large', changed: [] };
    const outSha = blobs.put(out);
    const by0 = curEntry.byName;
    const e = newVersion(ms, t, v, outSha, out.length, who);
    if (r.conflicts > 0) {
      e.conflicted = true; e.conflictWith = [by0, who.name];
      e.conflict = { base, ours: curSha, theirs: sha, oursBy: by0, theirsBy: who.name };
    } else if (e.conflicted && !hasConflictMarkers(r.text)) clearConflict(e);
    return { ok: true, changed: [e], rev: e.rev, sha256: outSha, merged: r.conflicts === 0, conflicted: r.conflicts > 0 };
  }
  // Binary (or too large to merge): keep the server version, store the incoming one beside it.
  const sib = validatePath(siblingPath(v.path, who.name, ms.rev + 1));
  if (!sib.ok) return { ok: false, error: 'mfile-bad-path', detail: 'no room for a conflict copy', changed: [] };
  const capSib = checkCaps(t, sib.key, data.length);
  if (capSib) return Object.assign({ ok: false, changed: [] }, capSib);
  const s = newVersion(ms, t, sib, sha, data.length, who);
  s.conflicted = true; s.conflictOf = v.path; s.conflictWith = [curEntry.byName, who.name];
  curEntry.conflicted = true; curEntry.conflictWith = [curEntry.byName, who.name];
  curEntry.conflict = { base, ours: curSha, theirs: sha, oursBy: curEntry.byName, theirsBy: who.name, sibling: sib.key };
  bumpFlags(ms, curEntry);
  return { ok: true, changed: [curEntry, s], rev: curEntry.rev, sha256: curSha, conflicted: true };
}

function commitDel(ms: MFileSession, branch: string, req: { path: string; baseSha: string; allowCode: boolean }, who: Actor): CommitResult {
  const v = validatePath(req.path);
  if (!v.ok) return { ok: false, error: v.error, detail: v.detail, changed: [] };
  if (v.code && !req.allowCode) return { ok: false, error: 'mfile-code-off', detail: 'code files need the session setting allowInit', changed: [] };
  const t = tableOf(ms, branch);
  const cur = t.files.get(v.key);
  if (!cur || cur.deleted) return { ok: true, changed: [], rev: cur ? cur.rev : 0 };
  const base = typeof req.baseSha === 'string' ? req.baseSha : '';
  if (cur.sha256 === base && !cur.conflicted) {
    const e = newVersion(ms, t, v, '', 0, who);
    return { ok: true, changed: [e], rev: e.rev };
  }
  // modify (on the server) vs delete (incoming): the modification stays, flagged.
  cur.conflicted = true; cur.conflictWith = [cur.byName, who.name];
  cur.conflict = { base, ours: cur.sha256, theirs: '', oursBy: cur.byName, theirsBy: who.name };
  bumpFlags(ms, cur);
  return { ok: true, changed: [cur], rev: cur.rev, conflicted: true };
}

/** git checkout --ours / --theirs / union, for a flagged file. */
function resolveConflict(ms: MFileSession, blobs: BlobStore, branch: string, req: { path: string; choice: string; allowCode: boolean }, who: Actor): CommitResult {
  const v = validatePath(req.path);
  if (!v.ok) return { ok: false, error: v.error, detail: v.detail, changed: [] };
  if (v.code && !req.allowCode) return { ok: false, error: 'mfile-code-off', detail: 'code files need the session setting allowInit', changed: [] };
  if (req.choice !== 'ours' && req.choice !== 'theirs' && req.choice !== 'both') return { ok: false, error: 'mfile-bad-choice', detail: 'ours, theirs or both', changed: [] };
  const t = tableOf(ms, branch);
  const e = t.files.get(v.key);
  if (!e || !e.conflicted) return { ok: false, error: 'mfile-not-conflicted', detail: req.path, changed: [] };
  const c = e.conflict;
  const changed: MFileEntry[] = [];
  if (!c) { clearConflict(e); bumpFlags(ms, e); return { ok: true, changed: [e], rev: e.rev, sha256: e.sha256 }; }
  const sib = c.sibling ? t.files.get(c.sibling) : undefined;
  const pick = (sha: string): MFileEntry => {
    const buf = sha ? blobs.get(sha) : null;
    if (sha && !buf) return e; // side lost (should not happen: conflict sides are kept by gc)
    return newVersion(ms, t, v, sha, buf ? buf.length : 0, who);
  };
  if (sib) {
    // binary conflict: ours = keep current, theirs = take the sibling, both = keep the two files
    if (req.choice === 'theirs') { pick(sib.sha256); }
    if (req.choice !== 'both') { newVersion(ms, t, { path: sib.path, key: sib.key, code: sib.code, mergeable: sib.mergeable }, '', 0, who); }
    clearConflict(sib); sib.conflictOf = ''; if (req.choice === 'both') bumpFlags(ms, sib);
    changed.push(sib);
  } else if (req.choice === 'both' && v.mergeable && c.ours && c.theirs) {
    const bt = asText(c.base ? blobs.get(c.base) : Buffer.alloc(0)), ot = asText(blobs.get(c.ours)), tt = asText(blobs.get(c.theirs));
    if (bt === null || ot === null || tt === null) return { ok: false, error: 'mfile-bad-choice', detail: 'both sides are not mergeable text', changed: [] };
    const r = merge3(bt, ot, tt, '', '', true);
    const buf = Buffer.from(r.text, 'utf8');
    newVersion(ms, t, v, blobs.put(buf), buf.length, who);
  } else if (req.choice === 'theirs' || (req.choice === 'both' && !c.ours)) {
    pick(c.theirs);
  } else {
    pick(c.ours);
  }
  if (req.choice === 'both' && !sib && (!c.ours || !c.theirs)) {
    // both on delete/modify = keep the modified side (the one that is not a delete)
    pick(c.ours || c.theirs);
  }
  clearConflict(e);
  if (changed.indexOf(e) < 0) changed.unshift(e);
  if (e.rev !== ms.rev) bumpFlags(ms, e);
  return { ok: true, changed, rev: e.rev, sha256: e.sha256 };
}

function cloneEntry(e: MFileEntry): MFileEntry {
  return JSON.parse(JSON.stringify(e)) as MFileEntry;
}

/** branch.create: the child starts with the parent's files; that table is its fork point. */
function forkTable(ms: MFileSession, parent: string, child: string): void {
  const p = tableOf(ms, parent);
  const c: MFileTable = { files: new Map(), fork: {} };
  for (const [k, e] of p.files) {
    c.files.set(k, cloneEntry(e));
    if (!e.deleted) (c.fork as Record<string, string>)[k] = e.sha256;
  }
  ms.tables.set(child, c);
}

/** branch.merge for files: three-way per path, base = the source's fork point. */
function mergeTables(ms: MFileSession, blobs: BlobStore, from: string, into: string, who: Actor, allowCode: boolean): { changed: MFileEntry[]; conflicts: string[]; skipped: string[] } {
  const F = tableOf(ms, from), I = tableOf(ms, into);
  const base = F.fork || {};
  const keys = new Set<string>([...F.files.keys(), ...I.files.keys(), ...Object.keys(base)]);
  const changed: MFileEntry[] = [], conflicts: string[] = [], skipped: string[] = [];
  for (const key of Array.from(keys).sort()) {
    const fe = F.files.get(key), ie = I.files.get(key);
    const ref = fe || ie;
    if (!ref) continue;
    const v = validatePath(ref.path);
    if (!v.ok) continue;
    if (v.code && !allowCode) { skipped.push(ref.path); continue; }
    const b = base[key] || '';
    const o = ie && !ie.deleted ? ie.sha256 : '';
    const t = fe && !fe.deleted ? fe.sha256 : '';
    if (t === o || t === b) continue;
    const name = (fe && fe.byName) || who.name;
    if (o === b) {
      const buf = t ? blobs.get(t) : null;
      if (t && !buf) { skipped.push(ref.path); continue; }
      if (t && checkCaps(I, key, buf ? buf.length : 0)) { skipped.push(ref.path); continue; }
      const e = newVersion(ms, I, v, t, buf ? buf.length : 0, { id: who.id, name, opRev: who.opRev });
      if (fe && fe.conflicted) { e.conflicted = true; e.conflictWith = fe.conflictWith.slice(); }
      changed.push(e);
      continue;
    }
    // both sides changed since the fork. The reference copy is a whole file that is never a conflict
    // (a sibling would be an excluded .sqm name): the newer side wins, a deletion never does.
    if (v.reference) {
      if (t && fe && (!o || !ie || fe.rev > ie.rev)) {
        const buf = blobs.get(t);
        if (!buf) { skipped.push(ref.path); continue; }
        changed.push(newVersion(ms, I, v, t, buf.length, { id: who.id, name, opRev: who.opRev }));
      }
      continue;
    }
    if (!o || !t) {
      const keep = o || t;
      const buf = blobs.get(keep);
      if (!buf) { skipped.push(ref.path); continue; }
      const e = o ? (ie as MFileEntry) : newVersion(ms, I, v, t, buf.length, { id: who.id, name, opRev: who.opRev });
      e.conflicted = true; e.conflictWith = [(ie && ie.byName) || into, name];
      e.conflict = { base: b, ours: o, theirs: t, oursBy: (ie && ie.byName) || into, theirsBy: name };
      if (o) bumpFlags(ms, e);
      changed.push(e); conflicts.push(e.path);
      continue;
    }
    const ot = v.mergeable ? asText(blobs.get(o)) : null;
    const tt = v.mergeable ? asText(blobs.get(t)) : null;
    const bt = v.mergeable ? asText(b ? blobs.get(b) : Buffer.alloc(0)) : null;
    const ie2 = ie as MFileEntry;
    if (ot !== null && tt !== null && bt !== null) {
      const r = merge3(bt, ot, tt, markerLabel(into, 'ours'), markerLabel(from, 'theirs'));
      const out = Buffer.from(r.text, 'utf8');
      const e = newVersion(ms, I, v, blobs.put(out), out.length, { id: who.id, name: who.name, opRev: who.opRev });
      if (r.conflicts > 0) {
        e.conflicted = true; e.conflictWith = [ie2.byName, name];
        e.conflict = { base: b, ours: o, theirs: t, oursBy: ie2.byName, theirsBy: name };
        conflicts.push(e.path);
      }
      changed.push(e);
    } else {
      const sp = validatePath(siblingPath(v.path, from, ms.rev + 1));
      const tb = blobs.get(t);
      if (!sp.ok || !tb || checkCaps(I, sp.key, tb.length)) { skipped.push(ref.path); continue; }
      const s = newVersion(ms, I, sp, t, tb.length, { id: who.id, name, opRev: who.opRev });
      s.conflicted = true; s.conflictOf = v.path; s.conflictWith = [ie2.byName, name];
      ie2.conflicted = true; ie2.conflictWith = [ie2.byName, name];
      ie2.conflict = { base: b, ours: o, theirs: t, oursBy: ie2.byName, theirsBy: name, sibling: sp.key };
      bumpFlags(ms, ie2);
      changed.push(ie2, s); conflicts.push(ie2.path);
    }
  }
  return { changed, conflicts, skipped };
}

/** {key: {path, sha256}} of the live files of a branch (what a snapshot records). */
function tableFiles(ms: MFileSession, branch: string): Record<string, { path: string; sha256: string }> {
  const out: Record<string, { path: string; sha256: string }> = {};
  for (const e of tableOf(ms, branch).files.values()) if (!e.deleted) out[e.key] = { path: e.path, sha256: e.sha256 };
  return out;
}

/** Bring a branch's files to a recorded table (snapshot restore). Missing blobs are skipped. */
function restoreTable(ms: MFileSession, blobs: BlobStore, branch: string, want: Record<string, { path: string; sha256: string }>, who: Actor, allowCode: boolean): { changed: MFileEntry[]; skipped: string[] } {
  const t = tableOf(ms, branch);
  const keys = new Set<string>([...t.files.keys(), ...Object.keys(want || {})]);
  const changed: MFileEntry[] = [], skipped: string[] = [];
  for (const key of Array.from(keys).sort()) {
    const e = t.files.get(key);
    const w = want[key];
    const p = validatePath(w ? w.path : (e ? e.path : ''));
    if (!p.ok) continue;
    if (p.code && !allowCode) { skipped.push(p.path); continue; }
    const curSha = e && !e.deleted ? e.sha256 : '';
    const wantSha = w ? w.sha256 : '';
    if (curSha === wantSha) continue;
    const buf = wantSha ? blobs.get(wantSha) : null;
    if (wantSha && !buf) { skipped.push(p.path); continue; }
    const ne = newVersion(ms, t, p, wantSha, buf ? buf.length : 0, who);
    clearConflict(ne);
    changed.push(ne);
  }
  return { changed, skipped };
}

/** session.revert { to }: each file back to its latest version at or before op revision `to`. */
function revertTable(ms: MFileSession, blobs: BlobStore, branch: string, to: number, who: Actor, allowCode: boolean): { changed: MFileEntry[]; skipped: string[] } {
  const t = tableOf(ms, branch);
  const changed: MFileEntry[] = [], skipped: string[] = [];
  for (const e of Array.from(t.files.values())) {
    const p = validatePath(e.path);
    if (!p.ok) continue;
    let target: MFileVersion | null = null;
    for (const h of e.history) if (h.opRev <= to) target = h;
    let wantSha: string;
    if (target) wantSha = target.deleted ? '' : target.sha256;
    else if (e.createdOpRev > to) wantSha = '';
    else { if (e.history.length && e.history[0].opRev > to) skipped.push(e.path); continue; }
    const curSha = e.deleted ? '' : e.sha256;
    if (curSha === wantSha) continue;
    if (p.code && !allowCode) { skipped.push(e.path); continue; }
    const buf = wantSha ? blobs.get(wantSha) : null;
    if (wantSha && !buf) { skipped.push(e.path); continue; }
    const ne = newVersion(ms, t, p, wantSha, buf ? buf.length : 0, who);
    clearConflict(ne);
    changed.push(ne);
  }
  return { changed, skipped };
}

/** Wire form of an entry. */
function entryWire(e: MFileEntry): Record<string, unknown> {
  const o: Record<string, unknown> = { path: e.path, sha256: e.sha256, size: e.size, rev: e.rev, by: e.by, byName: e.byName, at: e.at, code: e.code, mergeable: e.mergeable };
  if (e.deleted) o.deleted = true;
  if (e.conflicted) { o.conflicted = true; o.conflictWith = e.conflictWith.slice(); }
  if (e.conflictOf) o.conflictOf = e.conflictOf;
  return o;
}

function manifestFiles(ms: MFileSession, branch: string): Record<string, unknown>[] {
  const t = tableOf(ms, branch);
  const live: MFileEntry[] = [], dead: MFileEntry[] = [];
  for (const e of t.files.values()) (e.deleted ? dead : live).push(e);
  dead.sort((a, b) => b.rev - a.rev);
  return live.concat(dead.slice(0, MFILE_TOMBSTONES)).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).map(entryWire);
}

/** Every blob still needed: live, history, conflict sides, fork points, plus `extra` (snapshots). */
function referenced(ms: MFileSession, extra?: Iterable<string>): Set<string> {
  const keep = new Set<string>();
  const add = (s: string | undefined): void => { if (s) keep.add(s); };
  for (const t of ms.tables.values()) {
    for (const e of t.files.values()) {
      add(e.sha256);
      for (const h of e.history) add(h.sha256);
      if (e.conflict) { add(e.conflict.base); add(e.conflict.ours); add(e.conflict.theirs); }
    }
    if (t.fork) for (const k of Object.keys(t.fork)) add(t.fork[k]);
  }
  if (extra) for (const s of extra) add(s);
  return keep;
}

/** Trim histories (oldest first) until the blob directory is under MFILE_STORE_MAX. */
function gcStore(ms: MFileSession, blobs: BlobStore, extra?: string[]): number {
  let bytes = blobs.gc(referenced(ms, extra));
  for (let keep = MFILE_HISTORY - 5; bytes > MFILE_STORE_MAX && keep >= 1; keep -= 5) {
    for (const t of ms.tables.values()) for (const e of t.files.values()) while (e.history.length > keep) e.history.shift();
    bytes = blobs.gc(referenced(ms, extra));
  }
  return bytes;
}

// ---------------------------------------------------------------- persistence (index json)
function toJSON(ms: MFileSession): Record<string, unknown> {
  const tables: Record<string, unknown> = {};
  for (const [name, t] of ms.tables) tables[name] = { fork: t.fork, files: Array.from(t.files.values()) };
  return { v: 1, mission: ms.mission, rev: ms.rev, tables };
}

const SHA_RE = /^[0-9a-f]{64}$/;
function okSha(s: unknown, allowEmpty: boolean): s is string { return typeof s === 'string' && (SHA_RE.test(s) || (allowEmpty && s === '')); }

/** Untrusted file: every entry is re-validated; a bad one is dropped, never trusted. */
function fromJSON(raw: unknown): MFileSession {
  const ms = newSession();
  if (!raw || typeof raw !== 'object') return ms;
  const r = raw as Record<string, any>;
  if (r.mission && typeof r.mission.name === 'string' && typeof r.mission.world === 'string') ms.mission = { name: r.mission.name.slice(0, 120), world: r.mission.world.slice(0, 64) };
  if (Number.isInteger(r.rev) && r.rev >= 0) ms.rev = r.rev;
  if (r.tables && typeof r.tables === 'object') {
    for (const name of Object.keys(r.tables).slice(0, 64)) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(name)) continue;
      const rt = r.tables[name];
      if (!rt || !Array.isArray(rt.files)) continue;
      const t: MFileTable = { files: new Map(), fork: null };
      if (rt.fork && typeof rt.fork === 'object') {
        t.fork = {};
        for (const k of Object.keys(rt.fork).slice(0, 4096)) if (okSha(rt.fork[k], false) && validatePath(k).ok) t.fork[k] = rt.fork[k];
      }
      for (const fe of rt.files.slice(0, 4096)) {
        if (!fe || typeof fe !== 'object') continue;
        const v = validatePath(fe.path);
        if (!v.ok || !okSha(fe.sha256, true)) continue;
        const hist: MFileVersion[] = Array.isArray(fe.history) ? fe.history.filter((h: any) => h && Number.isInteger(h.rev) && okSha(h.sha256, true)).slice(-MFILE_HISTORY).map((h: any) => ({
          rev: h.rev, sha256: h.sha256, size: Number(h.size) || 0, parent: okSha(h.parent, true) ? h.parent : '', by: String(h.by || '').slice(0, 64), byName: String(h.byName || '').slice(0, 48),
          at: Number(h.at) || 0, opRev: Number.isInteger(h.opRev) ? h.opRev : 0, deleted: h.deleted ? true : undefined
        })) : [];
        let conflict: MFileConflict | null = null;
        const c = fe.conflict;
        if (c && typeof c === 'object' && okSha(c.base, true) && okSha(c.ours, true) && okSha(c.theirs, true)) {
          conflict = { base: c.base, ours: c.ours, theirs: c.theirs, oursBy: String(c.oursBy || '').slice(0, 48), theirsBy: String(c.theirsBy || '').slice(0, 48) };
          if (typeof c.sibling === 'string' && validatePath(c.sibling).ok) conflict.sibling = c.sibling.toLowerCase();
        }
        t.files.set(v.key, {
          path: v.path, key: v.key, sha256: fe.sha256, size: Number(fe.size) || 0, rev: Number.isInteger(fe.rev) ? fe.rev : 0,
          by: String(fe.by || '').slice(0, 64), byName: String(fe.byName || '').slice(0, 48), at: Number(fe.at) || 0,
          deleted: !!fe.deleted || fe.sha256 === '', code: v.code, mergeable: v.mergeable,
          conflicted: !!fe.conflicted, conflictWith: Array.isArray(fe.conflictWith) ? fe.conflictWith.filter((x: unknown) => typeof x === 'string').slice(0, 4).map((x: string) => x.slice(0, 48)) : [],
          conflictOf: typeof fe.conflictOf === 'string' && validatePath(fe.conflictOf).ok ? fe.conflictOf : '',
          conflict, history: hist, createdOpRev: Number.isInteger(fe.createdOpRev) ? fe.createdOpRev : 0
        });
      }
      ms.tables.set(name, t);
    }
  }
  if (!ms.tables.has('main')) ms.tables.set('main', { files: new Map(), fork: null });
  return ms;
}

function validMissionName(name: unknown, world: unknown): boolean {
  return typeof name === 'string' && name.length >= 1 && name.length <= 120 && !/[\x00-\x1f\x7f\\/:*?"<>|]/.test(name) && name.trim() === name && !name.endsWith('.') &&
    typeof world === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(world);
}

module.exports = {
  MFILE_MAX_BYTES, MFILE_MAX_FILES, MFILE_MAX_TOTAL, MFILE_CHUNK, MFILE_HISTORY, MFILE_STORE_MAX,
  validatePath, sha256, merge3, hasConflictMarkers, splitLines, siblingPath, asText, markerLabel,
  BlobStore, newSession, tableOf, commitPut, commitDel, resolveConflict, forkTable, mergeTables,
  tableFiles, restoreTable, revertTable, entryWire, manifestFiles, referenced, gcStore, toJSON, fromJSON,
  validMissionName, REFERENCE_KEY
};
