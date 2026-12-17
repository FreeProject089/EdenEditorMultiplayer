'use strict';
// Shared pieces of the projects conformance tests (docs/PROJECTS.md): the capability probe, scripted
// members, servers with their own data folders, and a pure reference model of the spec (canonical JSON,
// chains, ids, base selection, key-level three-way merge) that the vectors test checks today.
// Nothing here loads server code: the same files run against any server binary (tests/server_target.ts).
const crypto = require('crypto');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
import type { WsMessage, Op } from './lib/types.ts';
const { WsClient, makeOp, scaled }: {
  WsClient: new () => RawClient;
  scaled(ms: number): number;
  makeOp(o: { sessionId: string; entityId: string; type: string; payload?: Record<string, unknown>; baseRevision?: number }): Op;
} = require('./helpers.ts');
const target: {
  startServer(o: Record<string, unknown>): Promise<Started>;
} = require('./server_target.ts');

export interface RawClient {
  connect(port: number, path?: string): Promise<void>;
  send(m: WsMessage): void;
  next(ms?: number): Promise<WsMessage>;
  nextKind(kind: string, ms?: number): Promise<WsMessage>;
  _nextKindBy(kind: string, deadline: number, limit: number): Promise<WsMessage>;
  close(): void;
  inbox: WsMessage[];
}
export interface Started { port: number; dataDir: string; sweep(): Promise<void>; close(): Promise<void>; out(): string }

const FEATURE = 'projects';
const CAPS = ['projects', 'mfile'];

// ------------------------------------------------------------------ capability

function health(port: number): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/v1/health', timeout: 2000 }, (res: import('http').IncomingMessage) => {
      let body = '';
      res.on('data', (c: Buffer) => { body += c.toString('utf8'); });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (_) { resolve(null); } });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

/** '' when the server at `port` advertises the projects feature, else the SKIP line the test returns. */
async function skipReason(port: number, file: string): Promise<string> {
  const h = await health(port);
  const f = h && Array.isArray(h.features) ? h.features as unknown[] : [];
  if (f.includes(FEATURE) && h && h.projectsVersion === 1) return '';
  return 'SKIP ' + file + ': the server does not advertise features["' + FEATURE + '"] with projectsVersion 1 in /v1/health (docs/PROJECTS.md)';
}

// ------------------------------------------------------------------ canonical forms

function cjson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map((x) => (x === undefined ? 'null' : cjson(x))).join(',') + ']';
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + cjson(o[k])).join(',') + '}';
}
function sha(s: string | Buffer): string { return crypto.createHash('sha256').update(s).digest('hex'); }
function genesis(projectId: string): string { return sha('eem-project-v2|' + projectId); }
function commitsGenesis(projectId: string): string { return sha('eem-commits-v2|' + projectId); }
function chainNext(prev: string, line: string): string { return sha(prev + '|' + line); }
function chainOver(start: string, lines: string[]): string { let c = start; for (const l of lines) c = chainNext(c, l); return c; }
function commitId(c: Record<string, unknown>): string {
  const o = Object.assign({}, c);
  delete o.id;
  return sha(cjson(o));
}
function treeId(tree: unknown): string { return sha(cjson(tree)); }

// ------------------------------------------------------------------ reference: base selection

export interface RefCommit { id: string; parents: string[] }

function ancestors(commits: Map<string, RefCommit>, id: string): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const x = stack.pop() as string;
    if (out.has(x)) continue;
    out.add(x);
    const c = commits.get(x);
    if (c) for (const p of c.parents) stack.push(p);
  }
  return out;
}
function generation(commits: Map<string, RefCommit>, id: string, memo?: Map<string, number>): number {
  const m = memo || new Map<string, number>();
  if (m.has(id)) return m.get(id) as number;
  const c = commits.get(id);
  let g = 0;
  if (c && c.parents.length) g = 1 + Math.max(...c.parents.map((p) => generation(commits, p, m)));
  m.set(id, g);
  return g;
}
/** docs/PROJECTS.md 7.1: the maximal common ancestors of a and b, ordered generation desc then id asc. */
function mergeBases(list: RefCommit[], a: string, b: string): { kind: 'commit' | 'virtual' | 'none'; commit?: string; candidates: string[] } {
  const commits = new Map<string, RefCommit>();
  for (const c of list) commits.set(c.id, c);
  const A = ancestors(commits, a), B = ancestors(commits, b);
  const common = Array.from(A).filter((x) => B.has(x));
  const maximal = common.filter((x) => !common.some((y) => y !== x && ancestors(commits, y).has(x)));
  const memo = new Map<string, number>();
  maximal.sort((x, y) => (generation(commits, y, memo) - generation(commits, x, memo)) || (x < y ? -1 : x > y ? 1 : 0));
  if (maximal.length === 0) return { kind: 'none', candidates: [] };
  if (maximal.length === 1) return { kind: 'commit', commit: maximal[0], candidates: maximal };
  return { kind: 'virtual', candidates: maximal };
}
/** The 0.6 rule: the fork point, i.e. the first common ancestor along first parents only. */
function forkPointBase(list: RefCommit[], a: string, b: string): string | null {
  const commits = new Map<string, RefCommit>();
  for (const c of list) commits.set(c.id, c);
  const firstLine = (id: string): string[] => { const out: string[] = []; let x: string | undefined = id; while (x) { out.push(x); const c = commits.get(x); x = c && c.parents.length ? c.parents[0] : undefined; } return out; };
  const la = firstLine(a), lb = new Set(firstLine(b));
  for (const x of la) if (lb.has(x)) return x;
  return null;
}

// ------------------------------------------------------------------ reference: key-level merge

export interface Tree { v: 1; world: string; entities: Record<string, Record<string, unknown>>; connections: string[][]; mission: Record<string, unknown> }

const CLASS_FIELDS = ['kind', 'class', 'objectType', 'logicType', 'waypointType'];
const PLAIN_FIELDS = ['position', 'rotation', 'scale', 'group', 'wpIndex', 'mod'];

/** Every key of a tree with its value (docs/PROJECTS.md 7.2). */
function keysOf(t: Tree): Map<string, string> {
  const m = new Map<string, string>();
  for (const id of Object.keys(t.entities)) {
    const e = t.entities[id];
    m.set('e:' + id, 'live');
    m.set('e:' + id + ':class', cjson(CLASS_FIELDS.map((f) => (e[f] === undefined ? null : e[f]))));
    for (const f of PLAIN_FIELDS) if (e[f] !== undefined) m.set('e:' + id + ':' + f, cjson(e[f]));
    const at = (e.attrs || {}) as Record<string, unknown>;
    for (const k of Object.keys(at)) m.set('e:' + id + ':a:' + k, cjson(at[k]));
  }
  for (const c of t.connections) m.set('c:' + c.join('|'), 'present');
  for (const k of Object.keys(t.mission)) m.set('m:' + k, cjson(t.mission[k]));
  return m;
}

export interface RefConflict { key: string; resolution: string }

/** Reference three-way merge. Returns the merged key map and the conflicts, with strategy and resolve. */
function mergeRef(base: Tree, ours: Tree, theirs: Tree, strategy: string, resolve?: { byKey?: Record<string, string>; byId?: Record<string, string>; byKind?: Record<string, string> }): { keys: Map<string, string>; conflicts: RefConflict[] } {
  const kb = keysOf(base), ko = keysOf(ours), kt = keysOf(theirs);
  const out = new Map<string, string>();
  const conflicts: RefConflict[] = [];
  const entityOf = (k: string): string => (k.startsWith('e:') ? k.split(':')[1] : '');
  const kindOf = (k: string): string => {
    if (k.startsWith('m:')) return 'mission';
    const id = entityOf(k);
    const e = ours.entities[id] || theirs.entities[id] || base.entities[id];
    return e ? String(e.kind || 'Object') : 'Object';
  };
  const pick = (k: string): string => {
    const r = resolve || {};
    if (r.byKey && r.byKey[k]) return r.byKey[k];
    const id = k.startsWith('m:') ? 'mission:' + k.slice(2) : entityOf(k);
    if (r.byId && r.byId[id]) return r.byId[id];
    if (r.byKind && r.byKind[kindOf(k)]) return r.byKind[kindOf(k)];
    return strategy;
  };
  // Existence first: delete against modify is one conflict on e:<id>.
  const ids = new Set<string>([...Object.keys(base.entities), ...Object.keys(ours.entities), ...Object.keys(theirs.entities)]);
  const settled = new Set<string>();
  for (const id of Array.from(ids).sort()) {
    const inB = !!base.entities[id], inO = !!ours.entities[id], inT = !!theirs.entities[id];
    const sub = (m: Map<string, string>): string => cjson(Array.from(m.keys()).filter((k) => k.startsWith('e:' + id + ':')).sort().map((k) => [k, m.get(k)]));
    const oCh = sub(kb) !== sub(ko), tCh = sub(kb) !== sub(kt);
    if (inB && ((!inO && inT && tCh) || (!inT && inO && oCh))) {
      const side = pick('e:' + id);
      conflicts.push({ key: 'e:' + id, resolution: side === 'fail' ? 'unresolved' : side });
      const src = side === 'theirs' ? kt : ko;
      for (const [k, v] of src) if (k === 'e:' + id || k.startsWith('e:' + id + ':')) out.set(k, v);
      settled.add(id);
    } else if (inB && (!inO || !inT)) {
      settled.add(id);
    }
  }
  const all = new Set<string>([...kb.keys(), ...ko.keys(), ...kt.keys()]);
  for (const k of Array.from(all).sort()) {
    if (k.startsWith('e:') && settled.has(entityOf(k))) continue;
    const b = kb.get(k), o = ko.get(k), t = kt.get(k);
    const oCh = b !== o, tCh = b !== t;
    let v: string | undefined;
    if (oCh && !tCh) v = o; else if (!oCh && tCh) v = t; else if (!oCh && !tCh) v = o;
    else if (o === t) v = o;
    else {
      const side = pick(k);
      conflicts.push({ key: k, resolution: side === 'fail' ? 'unresolved' : side });
      v = side === 'theirs' ? t : o;
    }
    if (v !== undefined) out.set(k, v);
  }
  return { keys: out, conflicts };
}

// ------------------------------------------------------------------ scripted member

let opN = 0;
class Member {
  id: string; name: string; c: RawClient; sid = ''; token = ''; state: WsMessage | null = null; port = 0;
  constructor(id: string, name: string) { this.id = id; this.name = name; this.c = new WsClient(); }
  async connect(port: number): Promise<void> { this.port = port; this.c = new WsClient(); await this.c.connect(port); }
  async create(port: number, sid: string, extra?: Record<string, unknown>): Promise<WsMessage> {
    await this.connect(port);
    this.sid = sid;
    this.c.send(Object.assign({ v: 1, kind: 'session.create', sessionId: sid, clientId: this.id, name: this.name, world: 'Altis', caps: CAPS }, extra || {}));
    const created = await this.c.nextKind('session.created', 8000);
    this.token = String(created.resumeToken || '');
    this.state = await this.c.nextKind('session.state', 8000);
    return created;
  }
  async join(port: number, sid: string, extra?: Record<string, unknown>): Promise<WsMessage> {
    await this.connect(port);
    this.sid = sid;
    const m: WsMessage = Object.assign({ v: 1, kind: 'session.join', sessionId: sid, clientId: this.id, name: this.name, world: 'Altis', caps: CAPS }, extra || {});
    if (this.token) m.resumeToken = this.token;
    this.c.send(m);
    const st = await this.c.nextKind('session.state', 8000);
    const you = st.you as Record<string, unknown> | undefined;
    if (you && typeof you.resumeToken === 'string' && you.resumeToken) this.token = you.resumeToken;
    this.state = st;
    return st;
  }
  send(kind: string, extra?: Record<string, unknown>): void { this.c.send(Object.assign({ v: 1, kind, sessionId: this.sid }, extra || {})); }
  async ask(kind: string, extra: Record<string, unknown>, answer: string, ms?: number): Promise<WsMessage> {
    this.send(kind, extra);
    return this.c.nextKind(answer, ms || 8000);
  }
  /** The next `error` frame, asserting its code. */
  async refused(kind: string, extra: Record<string, unknown>, code: string): Promise<WsMessage> {
    this.send(kind, extra);
    for (;;) {
      const m = await this.c.next(8000);
      if (m.kind === 'error' || m.kind === 'op.rejected') {
        if (m.code !== code) throw new Error(kind + ': expected error ' + code + ', got ' + JSON.stringify(m).slice(0, 300));
        return m;
      }
    }
  }
  async waitFor(kind: string, pred: (m: WsMessage) => boolean, ms?: number): Promise<WsMessage> {
    const limit = scaled(ms || 8000);
    const end = Date.now() + limit;
    for (;;) {
      const m = await this.c._nextKindBy(kind, end, limit);
      if (pred(m)) return m;
    }
  }
  async op(type: string, entityId: string, payload: Record<string, unknown>): Promise<number> {
    const op = makeOp({ sessionId: this.sid, entityId, type, payload });
    opN += 1;
    op.operationId = 'op_prj_' + process.pid + '_' + Date.now() + '_' + opN;
    op.clientId = this.id;
    this.c.send({ v: 1, kind: 'op.submit', op });
    const ack = await this.waitFor('op.ack', (m) => m.operationId === op.operationId);
    return Number(ack.revision);
  }
  add(id: string, x: number, attrs?: Record<string, unknown>, cls?: string): Promise<number> {
    return this.op('entity.create', id, { kind: 'Object', class: cls || 'B_Soldier_F', position: [x, 10, 0], rotation: [0, 0, 0], attrs: attrs || {} });
  }
  move(id: string, x: number, y?: number): Promise<number> { return this.op('entity.transform', id, { position: [x, y === undefined ? 10 : y, 0] }); }
  attr(id: string, key: string, value: unknown): Promise<number> { return this.op('entity.attribute', id, { key, value }); }
  del(id: string): Promise<number> { return this.op('entity.delete', id, {}); }
  mission(section: string, key: string, value: unknown): Promise<number> { return this.op('mission.attribute', 'mission', { section, key, value }); }
  async commit(message: string): Promise<Record<string, unknown>> {
    const m = await this.ask('commit.create', { message }, 'commit.created');
    return m.commit as Record<string, unknown>;
  }
  async branch(name: string, extra?: Record<string, unknown>): Promise<WsMessage> {
    return this.ask('branch.create', Object.assign({ name }, extra || {}), 'branch.state');
  }
  async switchTo(name: string): Promise<WsMessage> {
    this.send('branch.switch', { name });
    return this.waitFor('branch.state', (m) => m.switched === true && m.branch === name);
  }
  /** branch.merged or branch.mergeFailed, whichever comes. */
  async merge(from: string, into: string, extra?: Record<string, unknown>): Promise<WsMessage> {
    this.send('branch.merge', Object.assign({ from, into }, extra || {}));
    for (;;) {
      const m = await this.c.next(10000);
      if (m.kind === 'branch.merged' || m.kind === 'branch.mergeFailed') return m;
      if (m.kind === 'error') throw new Error('merge ' + from + ' -> ' + into + ': ' + JSON.stringify(m));
    }
  }
  async tree(commitIdHex: string): Promise<Tree> {
    const m = await this.waitForAsk('commit.get', { id: commitIdHex, part: 'tree' }, 'commit.data', (f) => f.id === commitIdHex && f.part === 'tree');
    return m.data as Tree;
  }
  async waitForAsk(kind: string, extra: Record<string, unknown>, answer: string, pred: (m: WsMessage) => boolean): Promise<WsMessage> {
    this.send(kind, extra);
    return this.waitFor(answer, pred);
  }
  async commits(branch: string, limit?: number): Promise<Record<string, unknown>[]> {
    const m = await this.ask('commit.list', { branch, limit: limit || 200 }, 'commit.list.state');
    return (m.commits as Record<string, unknown>[]) || [];
  }
  close(): void { try { this.c.close(); } catch (_) { /* closed */ } }
}

// ------------------------------------------------------------------ servers and folders

function tmpDir(tag: string): string { return fs.mkdtempSync(path.join(os.tmpdir(), 'eem-prj-' + tag + '-')); }

/** A server of its own (data folder, env, knobs), through tests/server_target.ts. */
async function ownServer(tag: string, opts?: Record<string, unknown>): Promise<Started> {
  const dataDir = (opts && opts.dataDir as string) || tmpDir(tag);
  return target.startServer(Object.assign({ dataDir, maxConnectionsPerIp: 100000 }, opts || {}));
}

function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }
function uniq(tag: string): string { return tag + '_' + process.pid.toString(36) + Date.now().toString(36); }

/** One replica.pull: the replica.page or replica.reset it gets, waiting out replica.wait. */
async function pull(m: Member, req: Record<string, unknown>): Promise<WsMessage> {
  for (let tries = 0; tries < 50; tries++) {
    m.send('replica.pull', req);
    for (;;) {
      const f = await m.c.next(8000);
      if (f.kind === 'replica.page' || f.kind === 'replica.reset') return f;
      if (f.kind === 'error') throw new Error('replica.pull: ' + JSON.stringify(f).slice(0, 200));
      if (f.kind === 'replica.wait') { await sleep(Math.max(50, Number(f.retryMs) || 200)); break; }
    }
  }
  throw new Error('replica.pull: still told to wait after 50 tries');
}

/** Pull a whole stream into `lines`, checking every page; returns the final chain. */
async function pullStream(m: Member, stream: 'ops' | 'commits', start: string, until?: number): Promise<{ lines: string[]; chain: string; pages: number; to: number }> {
  const lines: string[] = [];
  let chain = start, since = 0, pages = 0;
  for (let guard = 0; guard < 100000; guard++) {
    const req: Record<string, unknown> = { stream, since, chain };
    if (until !== undefined) req.until = until;
    const f = await pull(m, req);
    if (f.kind !== 'replica.page') throw new Error('replica.pull answered ' + JSON.stringify(f).slice(0, 200));
    if (f.stream !== stream || f.prevChain !== chain || f.from !== since) throw new Error('page does not continue the copy: ' + JSON.stringify({ from: f.from, prevChain: f.prevChain }));
    const text = Buffer.from(String(f.data || ''), 'base64').toString('utf8');
    const got = text.split('\n').filter((l: string) => l !== '');
    if (got.length !== f.count) throw new Error('page count ' + f.count + ' but ' + got.length + ' lines');
    const c = chainOver(chain, got);
    if (c !== f.chain) throw new Error('page chain mismatch');
    lines.push(...got);
    chain = c; since = Number(f.to); pages += 1;
    if (!f.more) break;
  }
  return { lines, chain, pages, to: since };
}

/** One meta part (chunked, sha-checked). */
async function metaPart(m: Member, part: string): Promise<Buffer> {
  const bufs: Buffer[] = [];
  let n = 1, want = '';
  for (let i = 0; i < n; i++) {
    const f = await m.waitForAsk('replica.meta.get', { part, i }, 'replica.meta', (x) => x.part === part && x.i === i);
    if (i === 0) { n = Number(f.n); want = String(f.sha256); }
    bufs.push(Buffer.from(String(f.data || ''), 'base64'));
  }
  const all = Buffer.concat(bufs);
  if (sha(all) !== want) throw new Error('meta part ' + part + ': sha mismatch');
  return all;
}

function objectPath(projectDir: string, hex: string): string { return path.join(projectDir, 'objects', hex.slice(0, 2), hex.slice(2)); }

/** A replica in the server folder format (docs/PROJECTS.md section 3) under `<root>/projects/<projectId>`,
 *  as the extension writes it: both streams checked page by page, meta parts, every object a commit or a
 *  checkpoint references (trees, file tables, file blobs). `until` stops the op stream at a revision. */
async function writeReplica(m: Member, root: string, projectId: string, until?: number): Promise<{ dir: string; revision: number; chain: string; commits: number; cchain: string }> {
  const dir = path.join(root, 'projects', projectId);
  fs.mkdirSync(dir, { recursive: true });
  const ops = await pullStream(m, 'ops', genesis(projectId), until);
  fs.writeFileSync(path.join(dir, 'log.jsonl'), ops.lines.map((l) => l + '\n').join(''));
  const cs = await pullStream(m, 'commits', commitsGenesis(projectId));
  fs.writeFileSync(path.join(dir, 'commits.jsonl'), cs.lines.map((l) => l + '\n').join(''));
  for (const [part, file] of [['project', 'project.json'], ['session', 'session.json'], ['refs', 'refs.json'], ['checkpoints', 'checkpoints.json'], ['mfiles', path.join('mfiles', 'index.json')]]) {
    const b = await metaPart(m, part);
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), b);
  }
  const want = new Set<string>();
  for (const l of cs.lines) { const c = JSON.parse(l); want.add(c.tree); want.add(c.files); }
  try { for (const cp of JSON.parse(fs.readFileSync(path.join(dir, 'checkpoints.json'), 'utf8')).checkpoints || []) { want.add(cp.tree); want.add(cp.files); } } catch (_) { /* none */ }
  const tables: string[] = [];
  for (const l of cs.lines) tables.push(JSON.parse(l).files);
  for (const hex of Array.from(want)) {
    const p = objectPath(dir, hex);
    if (fs.existsSync(p)) continue;
    const b = await getObject(m, hex);
    if (sha(b) !== hex) throw new Error('object ' + hex + ': sha mismatch');
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, b);
  }
  for (const t of tables) {
    const table = JSON.parse(fs.readFileSync(objectPath(dir, t), 'utf8'));
    for (const k of Object.keys(table.files || {})) {
      const hex = table.files[k].sha256;
      const p = objectPath(dir, hex);
      if (fs.existsSync(p)) continue;
      const b = await getObject(m, hex);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, b);
    }
  }
  return { dir, revision: ops.to, chain: ops.chain, commits: cs.lines.length, cchain: cs.chain };
}

/** Download one object (chunked). */
async function getObject(m: Member, hex: string): Promise<Buffer> {
  const parts: Buffer[] = [];
  let n = 1;
  for (let i = 0; i < n; i++) {
    const f = await m.waitForAsk('object.get', { sha256: hex, i }, 'object.data', (x) => x.sha256 === hex && x.i === i);
    n = Number(f.n);
    parts.push(Buffer.from(String(f.data || ''), 'base64'));
  }
  return Buffer.concat(parts);
}
/** Upload one object (chunked, 256 KiB). */
async function putObject(m: Member, bytes: Buffer): Promise<string> {
  const hex = sha(bytes);
  const CH = 256 * 1024, n = Math.max(1, Math.ceil(bytes.length / CH));
  for (let i = 0; i < n; i++) {
    m.send('object.put', { sha256: hex, size: bytes.length, i, n, data: bytes.subarray(i * CH, (i + 1) * CH).toString('base64') });
    await m.waitFor('object.ack', (x) => x.sha256 === hex && x.i === i);
  }
  return hex;
}

module.exports = {
  FEATURE, CAPS, health, skipReason, cjson, sha, genesis, commitsGenesis, chainNext, chainOver, commitId, treeId,
  mergeBases, forkPointBase, generation, keysOf, mergeRef, Member, tmpDir, ownServer, sleep, uniq, pull, pullStream, getObject, putObject, metaPart, objectPath, writeReplica
};
