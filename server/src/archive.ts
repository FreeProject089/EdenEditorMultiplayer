'use strict';
// The history archive: a session's "git" as one file, and the way back in.
//
//   buildArchive(session, nameOf)   branches, versions (snapshots) and the op log, with
//                                   authors and times, as a JSON-able object;
//   archiveToMarkdown / ToHtml      a human changelog of the same data ("who changed what");
//   validateArchive(raw)            the import side: a hostile file is the normal case, so
//                                   every field is re-checked, bounded and re-built, and the
//                                   op log must fold to the digest the archive claims;
//   MAX_*                           the bounds, one place.
//
// WHAT NEVER ENTERS AN ARCHIVE. No password material, no join code, no resume token, no token
// hash, no IP address, no real clientId. Authors are exported as a key (a1, a2, ...) with a
// display name and a colour; a client id is a credential-adjacent value (it names who a resume
// token belongs to), so it stays on the server. On import the keys become the ids imp_a1, ...,
// members that are not connected and that nobody can resume (they have no token hash).
//
// Wire format (docs/PROTOCOL.md, "History archive"): { v:1, kind:'eem.history', format:1, ... }.
// Additive: a reader ignores fields it does not know; a field is never renamed or removed.
import type { MissionState, Op, SessionState, Snapshot } from './types.ts';

const { foldOps, asState, digestState }: {
  foldOps(ops: Op[], from?: number): MissionState;
  asState(s: MissionState | null | undefined): MissionState;
  digestState(s: MissionState): string;
} = require('./snapshots.ts');
const { OP_TYPES, FORBIDDEN_KEYS, BRANCH_RE, validateOp, EEM_VERSION, ROLES }: {
  OP_TYPES: Set<string>; FORBIDDEN_KEYS: Set<string>; BRANCH_RE: RegExp;
  validateOp(op: unknown): string | null; EEM_VERSION: string; ROLES: string[];
} = require('./protocol.ts');

const MAX_OPS = 200000;
const MAX_BYTES = 24 * 1024 * 1024;       // an export is refused (too-large), never cut
const MAX_IMPORT_BYTES = 32 * 1024 * 1024; // the body of POST /admin/api/import
const MAX_AUTHORS = 256;
const MAX_BRANCHES = 32;
const MAX_SNAPSHOTS = 10;
const MAX_STATE_ENTITIES = 50000;          // across all snapshots of one archive
const MAX_WS_BYTES = 900 * 1024;           // session.export answers inline only below this
const MAX_CHANGELOG_LINES = 2000;

interface Author { key: string; name: string; color: string; role: string; ops: number }
interface ArchBranch { name: string; parent: string; base: number; head: number; merged: boolean; createdAt: number; by: string; label: string; ops: number }
interface ArchSnap { id: string; revision: number; createdAt: number; at: string; label: string; digest: string; author: string; authorName: string; state?: MissionState }
interface ArchOp {
  operationId: string; revision: number; seq?: number; branch?: string; type: string; entityId: string;
  author: string; timestamp: number; baseRevision?: number; batch?: string; payload?: unknown;
}
interface Archive {
  v: number; kind: string; format: number; exportedAt: string; generator: string; statesOmitted?: boolean;
  session: { id: string; title: string; topic: string; world: string; map: string; visibility: string; createdAt: number; revision: number; compactedBefore: number };
  authors: Author[]; branches: ArchBranch[]; snapshots: ArchSnap[]; ops: ArchOp[];
  stats: { ops: number; entities: number; branches: number; snapshots: number; headDigest: string; headRevision: number };
}
interface Err { ok: false; error: string; message: string }
type NameOf = (clientId: string) => { name: string; role?: string; color?: string };

const KEY_RE = /^[A-Za-z0-9_-]{1,16}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;
const SNAP_ID_RE = /^snap_[0-9a-f]{4,16}$/;
const OPID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

const fail = (error: string, message: string): Err => ({ ok: false, error, message });
const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** '2026-10-21 14:32' (UTC, minute resolution). A string, because a game client reads numbers as
 *  32-bit floats and a millisecond timestamp loses minutes in that precision. */
function atText(ms: number): string {
  const d = new Date(Number.isFinite(ms) ? ms : 0);
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

// ---------------------------------------------------------------- export
function buildArchive(session: SessionState, nameOf: NameOf, opts?: { states?: boolean; now?: number }): { ok: true; archive: Archive } | Err {
  const withStates = !opts || opts.states !== false;
  const ops = session.ops || [];
  if (ops.length > MAX_OPS) return fail('too-large', 'more than ' + MAX_OPS + ' operations');
  const keyOf = new Map<string, string>();
  const authors: Author[] = [];
  const author = (cid: string): string => {
    const id = cid || '';
    let k = keyOf.get(id);
    if (!k) {
      if (authors.length >= MAX_AUTHORS) return authors[authors.length - 1].key;
      k = 'a' + (authors.length + 1);
      keyOf.set(id, k);
      const info = id ? nameOf(id) : { name: 'server' };
      const role = info.role && ROLES.indexOf(info.role) >= 0 ? info.role : 'editor';
      authors.push({ key: k, name: clean(info.name, 48) || (id ? 'unknown' : 'server'), color: info.color && COLOR_RE.test(info.color) ? info.color : '', role, ops: 0 });
    }
    return k;
  };
  const perBranch = new Map<string, number>();
  const outOps: ArchOp[] = [];
  for (const op of ops) {
    const a = author(op.clientId);
    const au = authors.find((x) => x.key === a);
    if (au) au.ops += 1;
    const b = typeof op.branch === 'string' && op.branch ? op.branch : 'main';
    perBranch.set(b, (perBranch.get(b) || 0) + 1);
    const o: ArchOp = { operationId: op.operationId, revision: op.revision, type: op.type, entityId: op.entityId, author: a, timestamp: op.timestamp };
    if (Number.isInteger(op.seq)) o.seq = op.seq;
    if (b !== 'main') o.branch = b;
    if (Number.isInteger(op.baseRevision)) o.baseRevision = op.baseRevision;
    if (typeof op.batch === 'string') o.batch = op.batch;
    if (op.payload !== undefined) o.payload = op.payload;
    outOps.push(o);
  }
  const branches: ArchBranch[] = [];
  for (const b of session.branches.values()) {
    branches.push({
      name: b.name, parent: b.name === 'main' ? '' : (b.parent || 'main'), base: b.base, head: b.head, merged: !!b.merged,
      createdAt: b.createdAt, by: b.by ? author(b.by) : '', label: clean(b.label, 80), ops: perBranch.get(b.name) || 0
    });
  }
  const snaps: ArchSnap[] = [];
  for (const s of (session.snapshots || []).slice(-MAX_SNAPSHOTS)) {
    const o: ArchSnap = {
      id: s.id || '', revision: s.revision, createdAt: s.createdAt, at: atText(s.createdAt), label: clean(s.label, 80),
      digest: s.digest, author: s.by ? author(s.by) : '', authorName: clean(s.byName, 48)
    };
    if (withStates) o.state = JSON.parse(JSON.stringify(s.state)) as MissionState;
    snaps.push(o);
  }
  const head = foldOps(ops.filter((o) => !(typeof o.branch === 'string' && o.branch && o.branch !== 'main')), 0);
  let live = 0;
  for (const id of Object.keys(head.entities)) { const e = head.entities[id]; if (e && !e.deleted) live += 1; }
  const st = session.settings;
  const archive: Archive = {
    v: 1, kind: 'eem.history', format: 1, exportedAt: new Date(opts && opts.now ? opts.now : Date.now()).toISOString(), generator: 'eem-server ' + EEM_VERSION,
    session: {
      id: session.sessionId, title: clean(st.title, 64), topic: clean(st.topic, 96), world: clean(st.world || st.map, 64), map: clean(st.map, 64),
      visibility: st.visibility, createdAt: session.createdAt, revision: session.revision, compactedBefore: session.compactedBefore || 0
    },
    authors, branches, snapshots: snaps, ops: outOps,
    stats: { ops: outOps.length, entities: live, branches: branches.length, snapshots: snaps.length, headDigest: digestState(head), headRevision: session.revision }
  };
  let size = Buffer.byteLength(JSON.stringify(archive), 'utf8');
  if (size > MAX_BYTES && withStates) {
    // The states are the bulk and the op log rebuilds them: drop them before giving up.
    for (const s of archive.snapshots) delete s.state;
    archive.statesOmitted = true;
    size = Buffer.byteLength(JSON.stringify(archive), 'utf8');
  }
  if (size > MAX_BYTES) return fail('too-large', 'the archive exceeds ' + MAX_BYTES + ' bytes');
  return { ok: true, archive };
}

// ---------------------------------------------------------------- human summaries
function describe(ops: ArchOp[]): string {
  const ents = (t: string): number => new Set(ops.filter((o) => o.type === t).map((o) => o.entityId)).size;
  const n = (t: string): number => ops.filter((o) => o.type === t).length;
  const parts: string[] = [];
  const plural = (k: number, one: string, many: string): string => k + ' ' + (k === 1 ? one : many);
  if (n('entity.create')) parts.push('created ' + plural(ents('entity.create'), 'object', 'objects'));
  if (n('entity.transform')) parts.push('moved ' + plural(ents('entity.transform'), 'object', 'objects'));
  if (n('entity.attribute')) parts.push('changed ' + plural(n('entity.attribute'), 'attribute', 'attributes'));
  if (n('entity.type')) parts.push('changed the type of ' + plural(ents('entity.type'), 'object', 'objects'));
  if (n('entity.delete')) parts.push('deleted ' + plural(ents('entity.delete'), 'object', 'objects'));
  if (n('connection.add') || n('connection.remove')) parts.push('changed ' + plural(n('connection.add') + n('connection.remove'), 'link', 'links'));
  if (n('mission.attribute')) parts.push('changed ' + plural(n('mission.attribute'), 'mission setting', 'mission settings'));
  if (n('undo.inverse')) parts.push('undid ' + plural(n('undo.inverse'), 'change', 'changes'));
  return parts.join(', ') || 'edited';
}

interface Group { author: string; branch: string; from: number; to: number; ops: ArchOp[] }

/** Consecutive ops of one author on one branch, closer than two minutes, are one line. */
function groupOps(ops: ArchOp[]): Group[] {
  const out: Group[] = [];
  for (const o of ops) {
    const b = o.branch || 'main';
    const g = out[out.length - 1];
    if (g && g.author === o.author && g.branch === b && o.timestamp - g.to <= 120000) { g.to = o.timestamp; g.ops.push(o); }
    else out.push({ author: o.author, branch: b, from: o.timestamp, to: o.timestamp, ops: [o] });
  }
  return out;
}

interface Line { when: string; who: string; branch: string; what: string }

function changelog(a: Archive): { lines: Line[]; omitted: number } {
  const name = new Map(a.authors.map((x) => [x.key, x.name]));
  const groups = groupOps(a.ops);
  const lines: Line[] = groups.map((g) => ({ when: atText(g.from), who: name.get(g.author) || 'unknown', branch: g.branch, what: describe(g.ops) }));
  const omitted = Math.max(0, lines.length - MAX_CHANGELOG_LINES);
  return { lines: omitted ? lines.slice(-MAX_CHANGELOG_LINES) : lines, omitted };
}

const md = (s: string): string => String(s).replace(/[\r\n]+/g, ' ').replace(/([\\`*_{}\[\]<>|#])/g, '\\$1');

function archiveToMarkdown(a: Archive): string {
  const L: string[] = [];
  const title = a.session.title || a.session.id;
  L.push('# ' + md(title) + ' - history');
  L.push('');
  L.push('Session `' + a.session.id + '`' + (a.session.world ? ', terrain ' + md(a.session.world) : '') + '. Exported ' + atText(Date.parse(a.exportedAt)) + ' UTC by ' + md(a.generator) + '.');
  L.push('');
  L.push('Revision ' + a.session.revision + ', ' + a.stats.ops + ' operations, ' + a.stats.entities + ' objects now, ' + a.stats.branches + ' branch(es), ' + a.stats.snapshots + ' saved version(s).');
  L.push('');
  L.push('## People');
  L.push('');
  L.push('| Name | Operations |');
  L.push('|---|---|');
  for (const x of a.authors) L.push('| ' + md(x.name) + ' | ' + x.ops + ' |');
  L.push('');
  L.push('## Branches');
  L.push('');
  L.push('| Branch | From | Operations | State |');
  L.push('|---|---|---|---|');
  for (const b of a.branches) L.push('| ' + md(b.name) + ' | ' + (b.parent ? md(b.parent) + ' at r' + b.base : '-') + ' | ' + b.ops + ' | ' + (b.name === 'main' ? 'main line' : (b.merged ? 'merged' : 'open')) + ' |');
  L.push('');
  L.push('## Saved versions');
  L.push('');
  if (!a.snapshots.length) L.push('None.');
  else {
    L.push('| When (UTC) | Version | By | Revision |');
    L.push('|---|---|---|---|');
    for (const s of a.snapshots) L.push('| ' + s.at + ' | ' + md(s.label || '-') + ' | ' + md(s.authorName || '-') + ' | r' + s.revision + ' |');
  }
  L.push('');
  L.push('## Who changed what');
  L.push('');
  const cl = changelog(a);
  if (cl.omitted) L.push('_The ' + cl.omitted + ' oldest lines are left out; the JSON archive has everything._');
  if (cl.omitted) L.push('');
  if (!cl.lines.length) L.push('Nothing was edited yet.');
  for (const l of cl.lines) L.push('- ' + l.when + ' **' + md(l.who) + '**' + (l.branch !== 'main' ? ' [' + md(l.branch) + ']' : '') + ': ' + l.what);
  L.push('');
  return L.join('\n');
}

const esc = (s: unknown): string => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function archiveToHtml(a: Archive): string {
  const cl = changelog(a);
  const rows = (cells: string[][]): string => cells.map((r) => '<tr>' + r.map((c) => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('');
  const title = a.session.title || a.session.id;
  return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + esc(title) + ' - history</title>' +
    '<style>body{font:15px/1.5 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;color:#1d2125;background:#fff}' +
    'table{border-collapse:collapse;margin:.5rem 0 1.5rem}td,th{border:1px solid #c5ccd3;padding:.25rem .6rem;text-align:left}' +
    'code{background:#eef1f4;padding:0 .25rem}li{margin:.15rem 0}@media(prefers-color-scheme:dark){body{background:#14181c;color:#e4e8ec}td,th{border-color:#3a434c}code{background:#232a31}}</style></head><body>' +
    '<h1>' + esc(title) + ' - history</h1>' +
    '<p>Session <code>' + esc(a.session.id) + '</code>' + (a.session.world ? ', terrain ' + esc(a.session.world) : '') + '. Exported ' + esc(atText(Date.parse(a.exportedAt))) + ' UTC by ' + esc(a.generator) + '.</p>' +
    '<p>Revision ' + a.session.revision + ', ' + a.stats.ops + ' operations, ' + a.stats.entities + ' objects now, ' + a.stats.branches + ' branch(es), ' + a.stats.snapshots + ' saved version(s).</p>' +
    '<h2>People</h2><table><tr><th>Name</th><th>Operations</th></tr>' + rows(a.authors.map((x) => [x.name, String(x.ops)])) + '</table>' +
    '<h2>Branches</h2><table><tr><th>Branch</th><th>From</th><th>Operations</th><th>State</th></tr>' +
    rows(a.branches.map((b) => [b.name, b.parent ? b.parent + ' at r' + b.base : '-', String(b.ops), b.name === 'main' ? 'main line' : (b.merged ? 'merged' : 'open')])) + '</table>' +
    '<h2>Saved versions</h2>' + (a.snapshots.length ? '<table><tr><th>When (UTC)</th><th>Version</th><th>By</th><th>Revision</th></tr>' +
      rows(a.snapshots.map((s) => [s.at, s.label || '-', s.authorName || '-', 'r' + s.revision])) + '</table>' : '<p>None.</p>') +
    '<h2>Who changed what</h2>' + (cl.omitted ? '<p><em>The ' + cl.omitted + ' oldest lines are left out; the JSON archive has everything.</em></p>' : '') +
    (cl.lines.length ? '<ul>' + cl.lines.map((l) => '<li>' + esc(l.when) + ' <strong>' + esc(l.who) + '</strong>' + (l.branch !== 'main' ? ' [' + esc(l.branch) + ']' : '') + ': ' + esc(l.what) + '</li>').join('') + '</ul>' : '<p>Nothing was edited yet.</p>') +
    '</body></html>\n';
}

/** File name stem: EEM_<session>_<YYYYMMDD-HHMMSS>. Only [A-Za-z0-9_-]. */
function archiveStem(sessionId: string, now?: number): string {
  const d = new Date(now || Date.now()).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const sid = String(sessionId || 'session').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'session';
  return 'EEM_' + sid + '_' + d;
}

// ---------------------------------------------------------------- import
interface Parsed {
  title: string; topic: string; world: string; map: string; compactedBefore: number; createdAt: number;
  authors: Author[]; branches: ArchBranch[]; snapshots: Snapshot[]; ops: Op[];
}

/** Re-build a snapshot state from untrusted JSON: only well-formed entities survive. */
function cleanState(raw: unknown, budget: { left: number }): MissionState | null {
  if (!isObj(raw) || !isObj(raw.entities)) return null;
  let copy: MissionState;
  try { copy = JSON.parse(JSON.stringify(raw)) as MissionState; } catch (_) { return null; }
  const ids = Object.keys(copy.entities);
  budget.left -= ids.length;
  if (budget.left < 0) return null;
  for (const id of ids) {
    const e = copy.entities[id];
    if (FORBIDDEN_KEYS.has(id) || id.length > 64 || !isObj(e)) return null;
    e.entityId = id;
  }
  if (!isObj(copy.mission)) copy.mission = {};
  if (copy.connections !== undefined && !Array.isArray(copy.connections)) delete copy.connections;
  return asState(copy);
}

function validateArchive(raw: unknown): { ok: true; parsed: Parsed } | Err {
  if (!isObj(raw)) return fail('bad-archive', 'the file is not a JSON object');
  if (raw.kind !== 'eem.history') return fail('bad-archive', 'not an EEM history archive (kind eem.history expected)');
  if (raw.v !== 1 || raw.format !== 1) return fail('bad-version', 'unsupported archive version (this server reads v 1, format 1)');
  if (!isObj(raw.session)) return fail('bad-archive', 'session section is missing');
  if (!Array.isArray(raw.ops) || !Array.isArray(raw.authors) || !Array.isArray(raw.branches) || !Array.isArray(raw.snapshots)) return fail('bad-archive', 'ops, authors, branches and snapshots must be lists');
  if (raw.ops.length > MAX_OPS) return fail('too-large', 'more than ' + MAX_OPS + ' operations');
  if (raw.authors.length > MAX_AUTHORS) return fail('too-large', 'more than ' + MAX_AUTHORS + ' authors');
  if (raw.branches.length > MAX_BRANCHES) return fail('too-large', 'more than ' + MAX_BRANCHES + ' branches');
  if (raw.snapshots.length > MAX_SNAPSHOTS) return fail('too-large', 'more than ' + MAX_SNAPSHOTS + ' saved versions');
  const sess = raw.session;

  const authors: Author[] = [];
  const keys = new Set<string>();
  for (const a of raw.authors) {
    if (!isObj(a) || typeof a.key !== 'string' || !KEY_RE.test(a.key) || keys.has(a.key)) return fail('bad-author', 'an author has a missing, bad or repeated key');
    keys.add(a.key);
    authors.push({ key: a.key, name: clean(a.name, 48) || 'unknown', color: typeof a.color === 'string' && COLOR_RE.test(a.color) ? a.color.toLowerCase() : '', role: 'editor', ops: 0 });
  }

  const branches: ArchBranch[] = [];
  const names = new Set<string>(['main']);
  for (const b of raw.branches) {
    if (!isObj(b) || typeof b.name !== 'string' || !BRANCH_RE.test(b.name) || b.name.length > 40) return fail('bad-branch', 'a branch has a bad name');
    if (b.name === 'main') continue;
    if (names.has(b.name)) return fail('bad-branch', 'branch "' + b.name + '" is listed twice');
    names.add(b.name);
    const parent = typeof b.parent === 'string' && b.parent && b.parent !== b.name && BRANCH_RE.test(b.parent) ? b.parent : 'main';
    branches.push({
      name: b.name, parent, base: Number.isInteger(b.base) && (b.base as number) >= 0 ? b.base as number : 0, head: 0, merged: b.merged === true,
      createdAt: typeof b.createdAt === 'number' && Number.isFinite(b.createdAt) ? b.createdAt : Date.now(),
      by: typeof b.by === 'string' && keys.has(b.by) ? b.by : '', label: clean(b.label, 80), ops: 0
    });
  }
  for (const b of branches) if (!names.has(b.parent)) return fail('bad-branch', 'branch "' + b.name + '" forks from "' + b.parent + '" which is not in the archive');

  const ops: Op[] = [];
  const ids = new Set<string>();
  let last = 0;
  for (let i = 0; i < raw.ops.length; i++) {
    const o = raw.ops[i];
    const at = 'operation #' + (i + 1);
    if (!isObj(o)) return fail('bad-op', at + ' is not an object');
    if (!Number.isInteger(o.revision) || (o.revision as number) <= last) return fail('bad-op', at + ': revisions must be whole numbers in strictly increasing order');
    if (typeof o.type !== 'string' || !OP_TYPES.has(o.type)) return fail('bad-op', at + ': unknown operation type');
    if (typeof o.author !== 'string' || !keys.has(o.author)) return fail('bad-op', at + ': its author is not in the authors list');
    const branch = typeof o.branch === 'string' && o.branch ? o.branch : 'main';
    if (!names.has(branch)) return fail('bad-op', at + ': it names a branch the archive does not list');
    const opId = typeof o.operationId === 'string' && OPID_RE.test(o.operationId) && !ids.has(o.operationId) ? o.operationId : 'imp_' + o.revision;
    if (ids.has(opId)) return fail('bad-op', at + ': operation id repeated');
    ids.add(opId);
    const probe: Record<string, unknown> = {
      operationId: opId, clientId: 'imp_' + o.author, sessionId: 'imported', revision: 0, type: o.type, entityId: o.entityId,
      payload: o.payload, timestamp: o.timestamp
    };
    if (branch !== 'main') probe.branch = branch;
    if (o.batch !== undefined) probe.batch = o.batch;
    if (o.baseRevision !== undefined) probe.baseRevision = o.baseRevision;
    const bad = validateOp(probe);
    if (bad) return fail('bad-op', at + ': ' + bad);
    const op: Op = Object.assign({}, probe, { revision: o.revision as number }) as unknown as Op;
    if (Number.isInteger(o.seq) && (o.seq as number) > 0) op.seq = o.seq as number;
    ops.push(op);
    last = o.revision as number;
    const au = authors.find((x) => x.key === o.author);
    if (au) au.ops += 1;
  }

  const budget = { left: MAX_STATE_ENTITIES };
  const snapshots: Snapshot[] = [];
  const snapIds = new Set<string>();
  for (const s of raw.snapshots) {
    if (!isObj(s)) return fail('bad-snapshot', 'a saved version is not an object');
    if (!Number.isInteger(s.revision) || (s.revision as number) < 0 || (s.revision as number) > last) return fail('bad-snapshot', 'a saved version has a revision outside the history');
    const id = typeof s.id === 'string' && SNAP_ID_RE.test(s.id) && !snapIds.has(s.id) ? s.id : 'snap_' + require('crypto').randomBytes(4).toString('hex');
    snapIds.add(id);
    let state: MissionState | null;
    if (s.state === undefined) {
      // States left out of the archive: rebuilt from the op log (main line, up to that revision).
      state = foldOps(ops.filter((o) => !(typeof o.branch === 'string' && o.branch && o.branch !== 'main') && o.revision <= (s.revision as number)), 0);
    } else {
      state = cleanState(s.state, budget);
      if (!state) return fail('bad-snapshot', 'a saved version carries a state that is malformed or too large');
    }
    const au = typeof s.author === 'string' && keys.has(s.author) ? 'imp_' + s.author : '';
    snapshots.push({
      sessionId: 'imported', revision: s.revision as number, createdAt: typeof s.createdAt === 'number' && Number.isFinite(s.createdAt) ? s.createdAt : 0,
      label: clean(s.label, 80) || 'imported', digest: digestState(state), state, id, by: au, byName: clean(s.authorName, 48)
    });
  }

  const compactedBefore = Number.isInteger(sess.compactedBefore) && (sess.compactedBefore as number) > 0 ? sess.compactedBefore as number : 0;
  if (compactedBefore > 0) {
    if (!snapshots.some((s) => s.revision >= compactedBefore)) return fail('needs-base', 'the history was compacted and the archive has no saved version to start from');
  } else if (raw.stats && isObj(raw.stats) && typeof raw.stats.headDigest === 'string') {
    // The log must fold to the state the archive says it ended in: a file edited by hand, or
    // cut in half, does not.
    const head = foldOps(ops.filter((o) => !(typeof o.branch === 'string' && o.branch && o.branch !== 'main')), 0);
    if (digestState(head) !== raw.stats.headDigest) return fail('digest-mismatch', 'the operations do not add up to the state the archive claims (damaged or edited file)');
  }

  return {
    ok: true,
    parsed: {
      title: clean(sess.title, 64), topic: clean(sess.topic, 96), world: clean(sess.world, 64), map: clean(sess.map, 64),
      compactedBefore, createdAt: typeof sess.createdAt === 'number' && Number.isFinite(sess.createdAt) ? sess.createdAt : Date.now(),
      authors, branches, snapshots, ops
    }
  };
}

module.exports = {
  buildArchive, validateArchive, archiveToMarkdown, archiveToHtml, archiveStem, atText, changelog,
  MAX_OPS, MAX_BYTES, MAX_IMPORT_BYTES, MAX_WS_BYTES, MAX_AUTHORS, MAX_BRANCHES, MAX_SNAPSHOTS
};
