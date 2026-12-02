'use strict';
// EEM session server: HTTP + RFC6455 WebSocket on one port, same JSON envelope (docs/PROTOCOL.md).
// Trust model (docs/PROTOCOL.md "Identity"): a connection is bound to a clientId only by a
// successful session.join, and re-adopted only with that clientId's resume token. Nothing a
// client writes in a message body (msg.clientId, op.clientId) confers identity or rights.

const http = require('http');
const crypto = require('crypto');
const os = require('node:os');
const log = require('./logging.ts');
const { listLobbies, versionInfo }: {
  listLobbies(sessions: Iterable<SessionState>, q?: { visibility?: 'public' | 'all'; search?: string; hideEmpty?: boolean }): PublicLobby[];
  versionInfo(eem: string, protocol: number, server: string, startedAt: number, count: number, node: string, platform: string): { server: string; protocol: number; eem: string; node: string; platform: string; uptimeSec: number; sessions: number; startedAt: string };
} = require('./discover.ts');

/** Server build version. Distinct from EEM_VERSION (the addon version the wire
 *  protocol expects); the launcher shows both. */
const SERVER_VERSION = '0.6.0';

const { SessionStore, publicSettings, applySettings, sessionMeta, applyMeta, rebuildBranchRefs }: {
  SessionStore: new () => SessionStoreLike;
  applySettings(session: SessionState, s: SettingsInput): void;
  publicSettings(session: SessionState): {
    maxPlayers: number; hasPassword: boolean; permissions: Permissions;
    requiredMods: ModEntry[]; enforceMods: boolean;
    visibility: Visibility; title: string; topic: string; map: string; world: string;
  };
  sessionMeta(session: SessionState): Record<string, unknown>;
  applyMeta(session: SessionState, meta: unknown, byCode?: Map<string, string>): void;
  rebuildBranchRefs(session: SessionState): void;
} = require('./session.ts');
const {
  PROTOCOL_VERSION, EEM_VERSION, validateEnvelope, validateOp, OP_PERMISSION,
  sanitizeSettings, normalizeCode, cleanText, isObject, opCarriesCode, missionSlug,
  MAX_FRAME_BYTES, MAX_HTTP_BODY_BYTES, FRAG_THRESHOLD, SESSION_ID_RE
}: {
  PROTOCOL_VERSION: number;
  EEM_VERSION: string;
  validateEnvelope(msg: unknown): string | null;
  validateOp(op: unknown): string | null;
  OP_PERMISSION: Record<string, keyof Permissions>;
  sanitizeSettings(input: unknown): SettingsInput;
  normalizeCode(code: unknown): string;
  cleanText(v: unknown, max: number): string | undefined;
  isObject(x: unknown): x is Record<string, unknown>;
  opCarriesCode(op: { type?: unknown; payload?: unknown }): boolean;
  missionSlug(title: unknown): string;
  MAX_FRAME_BYTES: number;
  MAX_HTTP_BODY_BYTES: number;
  FRAG_THRESHOLD: number;
  SESSION_ID_RE: RegExp;
} = require('./protocol.ts');
const { submitOp, opsAfter, indexOp, firstAfter }: {
  submitOp(session: SessionState, op: Op, logFn?: (sessionId: string, op: Op) => void, opts?: { synthesised?: boolean }): SubmitResult;
  opsAfter(session: SessionState, since: number, branch?: string): Op[];
  indexOp(session: SessionState, op: Op): void;
  firstAfter(ops: Op[], since: number): number;
} = require('./operations.ts');
const { buildSnapshot, validateSnapshot, snapshotList, snapshotAt, foldToRevision, foldOps, digestState, asState, lineageOps, newSnapshotId, entityDigests, effClass }: {
  entityDigests(state: MissionState, offset: number, limit: number, onlyAttrs?: string[]): { total: number; entries: { id: string; d: string }[] };
  buildSnapshot(session: SessionState, label?: string, by?: { id: string; name: string }): Snapshot;
  validateSnapshot(snap: unknown, head: number): string | null;
  snapshotList(session: SessionState): { id: string; revision: number; createdAt: number; at: string; label: string; digest: string; by: string; byName: string }[];
  snapshotAt(ms: number): string;
  asState(s: MissionState | null | undefined): MissionState;
  lineageOps(session: SessionState, name: string, upTo?: number): Op[];
  newSnapshotId(): string;
  foldToRevision(session: SessionState, rev: number, branch?: string): MissionState | null;
  foldOps(ops: Op[], fromRevision?: number): MissionState;
  digestState(state: MissionState, onlyAttrs?: string[]): string;
  effClass(e: MissionEntity): string;
} = require('./snapshots.ts');
const { buildArchive, validateArchive, archiveToMarkdown, archiveToHtml, archiveStem, MAX_WS_BYTES, MAX_IMPORT_BYTES }: {
  buildArchive(session: SessionState, nameOf: (clientId: string) => { name: string; role?: string; color?: string }, opts?: { states?: boolean }): { ok: true; archive: Record<string, any> } | { ok: false; error: string; message: string };
  validateArchive(raw: unknown): { ok: true; parsed: Record<string, any> } | { ok: false; error: string; message: string };
  archiveToMarkdown(a: any): string;
  archiveToHtml(a: any): string;
  archiveStem(sessionId: string, now?: number): string;
  MAX_WS_BYTES: number;
  MAX_IMPORT_BYTES: number;
} = require('./archive.ts');
const { sanitizeLiveItems }: { sanitizeLiveItems(v: unknown): { entityId: string; pos: number[]; rot: number[] }[] } = require('./presence.ts');
const { updatePresence, presenceList, FANOUT_INTERVAL_MS, sanitizeHexColor, clientColor, presenceName }: {
  updatePresence(session: SessionState, clientId: string, presence: WsMessage, now?: number): { status: string; changed: boolean; identity: boolean };
  presenceList(session: SessionState): (PresenceEntry & { name: string; role: string })[];
  FANOUT_INTERVAL_MS: number;
  sanitizeHexColor(input: unknown): string | null;
  clientColor(session: SessionState, clientId: string): string;
  presenceName(v: unknown): string | undefined;
} = require('./presence.ts');
const { FileLogStore }: {
  FileLogStore: new (dir?: string) => FileLogStoreLike;
} = require('./store.ts');
// Mission files: pure logic + blob directory, wired below (handleMfile).
const MF: {
  MFILE_MAX_BYTES: number; MFILE_MAX_FILES: number; MFILE_MAX_TOTAL: number; MFILE_CHUNK: number;
  validatePath(p: unknown): { ok: true; path: string; key: string; code: boolean; mergeable: boolean } | { ok: false; error: string; detail: string };
  sha256(b: Buffer): string;
  BlobStore: new (dir: string) => MfBlobs;
  newSession(): MFileSession;
  tableOf(ms: MFileSession, branch: string): import('./types.ts').MFileTable;
  commitPut(ms: MFileSession, blobs: MfBlobs, branch: string, req: { path: string; data: Buffer; baseSha: string; allowCode: boolean }, who: MfActor): MfResult;
  commitDel(ms: MFileSession, branch: string, req: { path: string; baseSha: string; allowCode: boolean }, who: MfActor): MfResult;
  resolveConflict(ms: MFileSession, blobs: MfBlobs, branch: string, req: { path: string; choice: string; allowCode: boolean }, who: MfActor): MfResult;
  forkTable(ms: MFileSession, parent: string, child: string): void;
  mergeTables(ms: MFileSession, blobs: MfBlobs, from: string, into: string, who: MfActor, allowCode: boolean): { changed: MFileEntry[]; conflicts: string[]; skipped: string[] };
  tableFiles(ms: MFileSession, branch: string): Record<string, { path: string; sha256: string }>;
  restoreTable(ms: MFileSession, blobs: MfBlobs, branch: string, want: Record<string, { path: string; sha256: string }>, who: MfActor, allowCode: boolean): { changed: MFileEntry[]; skipped: string[] };
  revertTable(ms: MFileSession, blobs: MfBlobs, branch: string, to: number, who: MfActor, allowCode: boolean): { changed: MFileEntry[]; skipped: string[] };
  entryWire(e: MFileEntry): Record<string, unknown>;
  manifestFiles(ms: MFileSession, branch: string): Record<string, unknown>[];
  gcStore(ms: MFileSession, blobs: MfBlobs, extra?: string[]): number;
  toJSON(ms: MFileSession): Record<string, unknown>;
  fromJSON(raw: unknown): MFileSession;
  validMissionName(name: unknown, world: unknown): boolean;
} = require('./mfiles.ts');
interface MfBlobs { has(sha: string): boolean; get(sha: string): Buffer | null; put(b: Buffer): string; gc(keep: Set<string>): number }
interface MfActor { id: string; name: string; opRev: number }
interface MfResult { ok: boolean; error?: string; detail?: string; changed: MFileEntry[]; rev?: number; sha256?: string; merged?: boolean; conflicted?: boolean }
const { createAdmin }: {
  createAdmin(deps: AdminDeps): {
    handleAdmin(req: import('http').IncomingMessage, res: import('http').ServerResponse, url: URL): Promise<boolean>;
    gitView(s: SessionState): Record<string, unknown>;
    activityView(s: SessionState, limit: number): Record<string, unknown>;
  };
} = require('./admin.ts');
const {
  roleOf, isPrivileged, canDo, connectedCount, publicLobbyState, checkJoin, checkRoleChange
}: {
  roleOf(session: SessionState, clientId: string | null): Role | null;
  isPrivileged(session: SessionState, clientId: string | null): boolean;
  canDo(session: SessionState, clientId: string | null, perm: string): boolean;
  connectedCount(session: SessionState): number;
  publicLobbyState(session: SessionState): WsMessage;
  checkJoin(store: SessionStoreLike, msg: WsMessage): JoinCheck;
  checkRoleChange(session: SessionState, actorId: string | null, targetId: string, role: unknown): string | null;
} = require('./lobby.ts');
const {
  MAIN, branchOf, validBranchName, branchList, branchState, diffStates, revertOps, mergeStates,
  childrenOf, mergeBase, describeDiff
}: {
  MAIN: string;
  branchOf(op: Op): string;
  validBranchName(name: unknown): name is string;
  branchList(session: SessionState): {
    name: string; parent: string; base: number; head: number; merged: boolean; commits: number; createdAt: number; by: string; label: string;
  }[];
  childrenOf(session: SessionState, name: string): string[];
  mergeBase(session: SessionState, from: string, into: string): { ancestor: string; rev: number };
  describeDiff(d: import('./types.ts').StateDiff, cap?: number): string[];
  branchState(session: SessionState, name: string, foldOps: (ops: Op[], from?: number) => MissionState): MissionState;
  diffStates(a: MissionState, b: MissionState): import('./types.ts').StateDiff;
  revertOps(from: MissionState, to: MissionState, entityId?: string): Op[];
  mergeStates(base: MissionState, ours: MissionState, theirs: MissionState, strategy?: string): import('./types.ts').MergeResult;
  } = require('./gitops.ts');
const { activityFeed, authorStats, historyView }: {
  historyView(session: SessionState, branch: string, limit: number, entityId: string,
    nameOf: (clientId: string) => { name: string; role: string; color?: string }): Record<string, unknown>;
  activityFeed(session: SessionState, limit: number, nameOf: (clientId: string) => { name: string; role: string }): unknown[];
  authorStats(session: SessionState, nameOf: (clientId: string) => { name: string; role: string }): unknown[];
} = require('./activity.ts');
const { safeEqual, newToken, hashToken, tokenMatches, FailLimiter, TokenBucket, reallyLocal, clientKey, isLoopbackAddr }: {
  safeEqual(a: unknown, b: unknown): boolean;
  newToken(): string;
  hashToken(token: string): string;
  tokenMatches(token: unknown, tokenHash: string | undefined): boolean;
  FailLimiter: new (max: number, windowMs: number) => { allowed(key: string): boolean; fail(key: string): void; reset(key: string): void };
  TokenBucket: new (perSec: number, burst: number) => { take(): boolean };
  reallyLocal(req: unknown): boolean;
  clientKey(req: unknown): string;
  isLoopbackAddr(a: unknown): boolean;
} = require('./limits.ts');
const nodeNet = require('node:net');
import type { MFileEntry, MFileSession } from './types.ts';
import type {
  ClientRecord, EventLogEntry, MissionEntity, MissionState, ModEntry, Op, Permissions, PresenceEntry, PublicLobby,
  Role, SessionState, SessionStoreLike, SettingsInput, Snapshot, SocketLike,
  Visibility, WsMessage
} from './types.ts';
import type { SubmitResult } from './operations.ts';
import type { JoinCheck } from './lobby.ts';
import type { AdminDeps } from './admin.ts';

interface FileLogStoreLike {
  append(sessionId: string, op: Op): void;
  load(sessionId: string): Op[];
  saveSnapshots(sessionId: string, snapshots: Snapshot[]): void;
  loadSnapshots(sessionId: string): Snapshot[];
  saveMeta(sessionId: string, meta: Record<string, unknown>): void;
  loadMeta(sessionId: string): Record<string, unknown> | null;
  listMetas(): { sessionId: string; code: string }[];
  mfDirFor(sessionId: string): string;
  saveMfiles(sessionId: string, index: Record<string, unknown>): void;
  loadMfiles(sessionId: string): Record<string, unknown> | null;
  remove(sessionId: string): void;
  flush(sessionId?: string): void;
  close(): void;
}

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

// ---- Minimal WebSocket framing ------------------------------------------------
function wsAcceptKey(key: string): string {
  return crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
}

interface ParsedFrame { opcode: number; fin: boolean; data: Buffer }
type ParseResult = { frame: ParsedFrame; rest: Buffer } | { error: string } | null;

// Parse ONE client frame from buffer. Returns { frame, rest } or null if incomplete.
// A declared length above `maxLen` is an error as soon as the header is read,
// so a header claiming 2^40 bytes cannot make the buffer grow without bound.
function parseClientFrame(buf: Buffer, maxLen?: number): ParseResult {
  const cap = maxLen === undefined ? MAX_FRAME_BYTES : maxLen;
  if (buf.length < 2) return null;
  const b0 = buf[0]; const b1 = buf[1];
  const fin = (b0 & 0x80) !== 0;
  const opcode = b0 & 0x0f;
  const masked = (b1 & 0x80) !== 0;
  let len = b1 & 0x7f;
  let off = 2;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2); off = 4;
  } else if (len === 127) {
    if (buf.length < 10) return null;
    const big: bigint = buf.readBigUInt64BE(2);
    if (big > BigInt(cap)) return { error: 'frame-too-large' };
    len = Number(big); off = 10;
  }
  if (len > cap) return { error: 'frame-too-large' };
  if (!masked) return { error: 'unmasked-client-frame' };
  if (opcode >= 0x8 && (len > 125 || !fin)) return { error: 'bad-control-frame' };
  if (buf.length < off + 4 + len) return null;
  const mask = buf.slice(off, off + 4);
  const data = buf.slice(off + 4, off + 4 + len);
  for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
  return { frame: { opcode, fin, data }, rest: buf.slice(off + 4 + len) };
}

function encodeServerFrame(text: string): Buffer {
  const data = Buffer.from(text, 'utf8');
  const len = data.length;
  let header: Buffer;
  if (len < 126) { header = Buffer.alloc(2); header[0] = 0x81; header[1] = len; }
  else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(len, 2); }
  else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([header, data]);
}

/** Split one JSON text into `frag` frames. Concatenating the
 *  `part`s in `i` order yields the original text. Parts are sized so that each
 *  resulting frame stays well under FRAG_THRESHOLD even when every character of
 *  the part needs a two-character JSON escape. A part never ends between the
 *  two halves of a surrogate pair. */
function fragmentText(text: string): string[] {
  const fragId = crypto.randomBytes(6).toString('hex');
  const size = 3200;
  const parts: string[] = [];
  for (let i = 0; i < text.length;) {
    let end = Math.min(text.length, i + size);
    if (end < text.length) {
      const c = text.charCodeAt(end - 1);
      if (c >= 0xd800 && c <= 0xdbff) end -= 1;
    }
    parts.push(text.slice(i, end));
    i = end;
  }
  const n = parts.length;
  return parts.map((part, i) => JSON.stringify({ v: 1, kind: 'frag', fragId, i, n, part }));
}

/** Per-message encoding cache: a broadcast serialises once for plain peers and
 *  at most once more for peers that advertised the `frag` capability. */
interface EncodeCache {
  text: string; plain: Buffer | null; frag: Buffer[] | null;
  /** Ephemeral frame (presence/live/ping): may be skipped for a slow socket. Ops never are. */
  droppable?: boolean;
  /** presence.state only: the delta twin for peers that advertised `presence-delta`. */
  delta?: (EncodeCache & { seq: number; base: number; full: boolean; empty: boolean }) | null;
}

// ---- Write batching and slow-socket policy (module level, shared by all peers) ----
// One socket write per frame per recipient dominates CPU on a busy session, so
// cork()/uncork() on setImmediate turns all frames queued for one socket in a loop
// turn into a single writev, without reordering anything.
const corkQueue = new Set<Peer>();
let corkScheduled = false;
function flushCorks(): void {
  corkScheduled = false;
  for (const p of corkQueue) {
    p.corked = false;
    try { (p.socket as { uncork?: () => void }).uncork?.(); } catch (_) {}
  }
  corkQueue.clear();
}
/** A socket whose outgoing queue is past this many bytes is "slow": ephemeral frames
 *  (presence, live, ping) are skipped for it; op frames are never skipped. */
const DEFAULT_SLOW_SOCKET_BYTES = 256 * 1024;
/** EEM_WRITE_BATCH=0 turns cork batching off (A/B measurements only). */
const WRITE_BATCH = process.env.EEM_WRITE_BATCH !== '0';
const netStats = { droppedEphemeral: 0 };

/** Optional client correlation id: string, <=32 chars, [A-Za-z0-9_-]. */
const REQID_RE = /^[A-Za-z0-9_-]{1,32}$/;
/** Frames that are not direct replies (fan-out that may loop back to the sender). */
const REQID_SKIP = /^(op\.broadcast|presence\.|live\.|lobby\.|activity\.|kicked$|ui\.result$|lock\.(granted|released|warning)|op\.(overridden|rejected))/;
function cleanReqId(v: unknown): string | null {
  return typeof v === 'string' && REQID_RE.test(v) ? v : null;
}

class Peer {
  socket: SocketLike;
  isWs: boolean;
  buf: Buffer;
  clientId: string | null;
  sessionId: string | null;
  alive: boolean;
  /** Addressable identity of a connected-but-not-joined (listening) client. It
   *  carries NO authority: only `clientId`, set by a successful join, does. */
  listenId: string | null;
  /** Client advertised caps:["frag"]. */
  frag: boolean;
  addr: string;
  lastRx: number;
  bucket: { take(): boolean } | null;
  dropped: number;
  fragParts: Buffer[] | null;
  fragLen: number;
  /** HTTP peers: the resume token was verified for (clientId, sessionId). */
  httpVerified: boolean;
  /** Socket currently corked (see flushCorks). */
  corked = false;
  /** Queue size past which ephemeral frames are skipped for this socket (set per server). */
  slowBytes = DEFAULT_SLOW_SOCKET_BYTES;
  /** Client advertised caps:["presence-delta"]. */
  pdelta = false;
  /** Presence sequence this peer is known to hold (-1: needs a full state). */
  pdBase = -1;
  /** The request really came from this PC (loopback socket and Host, no proxy header), see limits.reallyLocal. */
  local = false;
  /** Client advertised caps:["mfile"] (mission files): it receives mfile.* frames, never fragmented. */
  mfile = false;
  /** The one upload in flight on this connection (mission files). */
  mfUp: { key: string; path: string; sha: string; size: number; baseSha: string; n: number; next: number; parts: Buffer[]; bytes: number; at: number } | null = null;

  constructor(socket: SocketLike) {
    this.socket = socket;
    this.isWs = false;
    this.buf = Buffer.alloc(0);
    this.clientId = null;
    this.sessionId = null;
    this.alive = true;
    this.listenId = null;
    this.frag = false;
    this.addr = '';
    this.lastRx = Date.now();
    this.bucket = null;
    this.dropped = 0;
    this.fragParts = null;
    this.fragLen = 0;
    this.httpVerified = false;
  }
  send(obj: WsMessage): void {
    if (!this.alive) return;
    try {
      if (this.isWs) this.sendText(JSON.stringify(obj));
    } catch (_) {}
  }
  /** Send one JSON text, fragmenting it when this peer asked for that. */
  sendText(text: string, cache?: EncodeCache): void {
    if (!this.alive || !this.isWs) return;
    try {
      if (this.frag && text.length > FRAG_THRESHOLD) {
        let frames: Buffer[];
        if (cache && cache.frag) frames = cache.frag;
        else {
          frames = fragmentText(text).map((t) => encodeServerFrame(t));
          if (cache) cache.frag = frames;
        }
        for (const f of frames) this.sendFrame(f, cache && cache.droppable);
        return;
      }
      if (cache) {
        if (!cache.plain) cache.plain = encodeServerFrame(text);
        this.sendFrame(cache.plain, cache.droppable);
      } else this.sendFrame(encodeServerFrame(text));
    } catch (_) {}
  }
  /** Write a pre-encoded frame (broadcast path encodes once for all peers). */
  sendFrame(frame: Buffer, droppable?: boolean): void {
    if (!this.alive) return;
    try {
      if (!this.isWs) return;
      // Backpressure: a reader that never drains would grow this socket's
      // outgoing queue without bound. Past 4 MiB it is cut off.
      const queued = (this.socket as { writableLength?: number }).writableLength;
      if (typeof queued === 'number' && queued > 4 * 1024 * 1024) { this.close(); return; }
      if (droppable && typeof queued === 'number' && queued > this.slowBytes) {
        netStats.droppedEphemeral++;
        this.pdBase = -1; // it missed a presence frame: next presence for it is a full state
        return;
      }
      const sk = this.socket as { cork?: () => void };
      if (WRITE_BATCH && !this.corked && typeof sk.cork === 'function') {
        this.corked = true; sk.cork(); corkQueue.add(this);
        if (!corkScheduled) { corkScheduled = true; setImmediate(flushCorks); }
      }
      this.socket.write(frame);
    } catch (_) {}
  }
  close(): void { this.alive = false; try { (this.socket as { uncork?: () => void }).uncork?.(); this.corked = false; } catch (_) {} try { this.socket.destroy(); } catch (_) {} }
}

export interface ServerOpts {
  port?: number;
  dataDir?: string;
  adminToken?: string;
  /** 'local' | 'lan' | 'dedicated': reported by /health so a launcher can probe it. */
  mode?: string;
  /** Refuse session.create that carries no password (hardening for exposed servers). */
  requirePassword?: boolean;
  /** Test/ops knobs. Defaults are sized for a real deployment. */
  maxConnections?: number;
  maxConnectionsPerIp?: number;
  maxSessions?: number;
  /** Members per session, default 128, hard ceiling 256 (also EEM_MAX_PLAYERS). */
  maxPlayersPerSession?: number;
  /** Outgoing-queue bytes past which presence/live/ping frames are skipped for a socket (default 262144). Ops are never skipped. */
  slowSocketBytes?: number;
  msgPerSec?: number;
  msgBurst?: number;
  pingMs?: number;
  idleSessionMs?: number;
  lockTtlMs?: number;
  /** A SOFT (automatic) lock is released after this long without an edit by its holder. */
  lockIdleMs?: number;
  /** Minimum gap between two heal digest requests from one client. */
  healMinMs?: number;
  /** Started by the Arma extension on the host's PC (EEM_EMBEDDED=1): the host leaving ends the session for everyone. */
  embedded?: boolean;
}

function o0MaxPlayers(o?: ServerOpts): number {
  const v = (o && o.maxPlayersPerSession) || Number(process.env.EEM_MAX_PLAYERS) || 128;
  return Number.isFinite(v) && v >= 1 ? v : 128;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
// Fragmented WS message: parts are charged this many bytes each on top of their payload, and capped in number.
const FRAG_OVERHEAD = 64;
const MAX_FRAG_PARTS = 1024;

// ---- Server -------------------------------------------------------------------
function createServer(opts?: ServerOpts): {
  httpServer: import('http').Server;
  sessions: SessionStoreLike;
  peers: Set<Peer>;
  handleMessage: (peer: Peer, msg: any, sessionsMap: SessionStoreLike) => void;
  broadcast: (session: SessionState, obj: WsMessage, exceptPeer: Peer | null) => void;
  sweep: () => void;
  close: () => Promise<void>;
} {
  opts = opts || {};
  const o: ServerOpts = opts;
  const port = opts.port || 0;
  const sessions = new SessionStore();
  const SLOW_BYTES = o.slowSocketBytes && o.slowSocketBytes > 0 ? o.slowSocketBytes : DEFAULT_SLOW_SOCKET_BYTES;
  // Members per session: server-wide cap, default 128, hard ceiling 256 (protocol.MAX_PLAYERS_PER_SESSION).
  const MAX_PLAYERS_CAP = Math.max(1, Math.min(256, Math.floor(o0MaxPlayers(opts))));
  (sessions as unknown as { maxPlayersCap: number }).maxPlayersCap = MAX_PLAYERS_CAP;
  const fileLog = new FileLogStore(opts.dataDir);
  // Queued op lines must reach the disk even when the process is told to stop.
  process.once('exit', () => { try { fileLog.flush(); } catch (_) {} });
  const peers = new Set<Peer>();
  let shuttingDown = false;
  const embedded = !!(opts && opts.embedded);

  const MAX_CONN = o.maxConnections || Number(process.env.EEM_MAX_CONN) || 2048;
  const MAX_CONN_IP = o.maxConnectionsPerIp || Number(process.env.EEM_MAX_CONN_IP) || 512;
  const MAX_SESSIONS = o.maxSessions || Number(process.env.EEM_MAX_SESSIONS) || 1000;
  const MSG_PER_SEC = o.msgPerSec || 200;
  const MSG_BURST = o.msgBurst || 1500;
  const PING_MS = o.pingMs || 30000;
  const IDLE_SESSION_MS = o.idleSessionMs || Number(process.env.EEM_IDLE_MS) || 10 * 60 * 1000;
  const LOCK_TTL_MS = o.lockTtlMs || 30000;
  const LOCK_IDLE_MS = o.lockIdleMs || 15000;
  const HEAL_MIN_MS = o.healMinMs === undefined ? 5000 : o.healMinMs;
  const MAX_LOCKS_PER_CLIENT = 64;
  // Heal bookkeeping: last digest-walk start per `${session}|${client}`, a tiny
  // fold cache so paging a 5000-entity mission does not re-fold the log per
  // page, and the notice throttle (one per client+entity per 1.5 s, because a
  // drag is dozens of conflicting transforms).
  const healAt = new Map<string, number>();
  const foldCache = new Map<string, { at: number; state: MissionState }>();
  const noticeAt = new Map<string, number>();
  const MAX_BRANCHES = 32;

  // Password / code guessing: failures only, per (target, source address).
  const pwLimiter = new FailLimiter(10, 60 * 1000);
  const HOST_RECLAIM_MS = 60 * 1000;
  // /v1/poll per address: 20 burst, 10/s sustained (a long-poll client is far below).
  const pollBuckets = new Map<string, { take(): boolean }>();
  const pollLimiter = {
    take(addr: string): boolean {
      let b = pollBuckets.get(addr);
      if (!b) { if (pollBuckets.size > 5000) pollBuckets.clear(); b = new TokenBucket(10, 20); pollBuckets.set(addr, b); }
      return b.take();
    }
  };
  const codeLimiter = new FailLimiter(30, 60 * 1000);
  const createLimiter = new FailLimiter(240, 60 * 1000);
  const connsByIp = new Map<string, number>();

  // Peers indexed by session, so a broadcast does not scan every peer of the server.
  const bySession = new Map<string, Set<Peer>>();
  function setPeerSession(peer: Peer, sessionId: string | null): void {
    if (peer.sessionId) {
      const set = bySession.get(peer.sessionId);
      if (set) { set.delete(peer); if (set.size === 0) bySession.delete(peer.sessionId); }
    }
    peer.sessionId = sessionId;
    if (sessionId) {
      let set = bySession.get(sessionId);
      if (!set) { set = new Set(); bySession.set(sessionId, set); }
      set.add(peer);
    }
  }
  function peersOf(sessionId: string): Iterable<Peer> {
    return bySession.get(sessionId) || [];
  }

  // Sessions known on disk by join code, for the join-by-code-after-restart path.
  const diskCodes = new Map<string, string>();
  try { for (const m of fileLog.listMetas()) if (m.code) diskCodes.set(m.code, m.sessionId); } catch (_) {}

  // ---- Event log (in-memory ring, exposed via web admin API) ----
  const eventLog: EventLogEntry[] = [];
  let eventSeq = 0;
  function logEvent(kind: string, msg: string, sessionId: string, clientId: string | null): void {
    eventSeq += 1;
    eventLog.push({ seq: eventSeq, t: Date.now(), kind, msg: String(msg || ''), sessionId: sessionId || '', clientId: clientId || '' });
    if (eventLog.length > 300) eventLog.splice(0, eventLog.length - 300);
    // Join-path evidence in the process log (docker logs): which session, which
    // client, why refused. `msg` never carries a password, token or code.
    if (/^(session-create|join|join-host|join-denied|join-admin-override|join-noreply|client-join)$/.test(kind)) {
      log.info('session.event', { kind, session: sessionId || '', client: clientId || '', detail: String(msg || '').slice(0, 160) });
    }
  }

  function saveSnapshots(session: SessionState): void {
    fileLog.saveSnapshots(session.sessionId, session.snapshots || []);
  }

  /** Persist the durable non-op state (settings, roles, branches). */
  function persistMeta(session: SessionState): void {
    try {
      fileLog.saveMeta(session.sessionId, sessionMeta(session));
      if (session.code) diskCodes.set(session.code, session.sessionId);
    } catch (_) {}
  }

  // Build + persist + announce a snapshot. Single choke point for all
  // snapshot creation (100-op rule, autosave timer, manual, test flow).
  /**
   * Build a snapshot (fold op log), persist it, announce it
   * (snapshot.saved to all members) and log the event.
   * Single choke point for all snapshot creation paths. */
  function takeSnapshot(session: SessionState, label?: string, byId?: string): Snapshot {
    const rec = byId ? session.clients.get(byId) : undefined;
    const snap = buildSnapshot(session, label, byId ? { id: byId, name: rec ? rec.name : byId } : undefined);
    // Mission files of main at this point: restore brings them back, the blobs stay pinned.
    const mfs = mfLoaded(session);
    if (mfs) snap.files = MF.tableFiles(mfs, MAIN);
    saveSnapshots(session);
    broadcast(session, {
      v: 1, kind: 'snapshot.saved', sessionId: session.sessionId, revision: snap.revision, label: snap.label, digest: snap.digest,
      id: snap.id, by: snap.by || '', byName: snap.byName || '', createdAt: snap.createdAt, at: snapshotAt(snap.createdAt)
    }, null);
    logEvent('snapshot', `rev ${snap.revision} (${snap.label}) digest ${snap.digest}`, session.sessionId, '');
    return snap;
  }

  // ---- Ephemeral-frame encoding and presence deltas ---------------------------------
  // presence.state is the whole member list (O(n) per frame, O(n^2) per tick). A peer
  // that advertised caps:["presence-delta"] gets `presence.delta` instead: only the
  // entries that changed since the previous tick plus the ids that left, chained by
  // `base` -> `seq`. A peer that is out of the chain (new, switched branch, skipped by
  // backpressure) and every 20th tick get the full state, which carries `seq` too.
  const EPHEMERAL_KINDS = new Set(['presence.state', 'live.state', 'ping.state']);
  const PRESENCE_FULL_EVERY = 20;
  let presSeq = 0;
  const presBase = new Map<string, { seq: number; entries: Map<string, string> }>();
  function newCache(session: SessionState, obj: WsMessage): EncodeCache {
    const kind = String(obj.kind);
    const droppable = EPHEMERAL_KINDS.has(kind);
    if (kind !== 'presence.state' || !Array.isArray(obj.clients)) return { text: JSON.stringify(obj), plain: null, frag: null, droppable };
    if (presBase.size > 4000) presBase.clear();
    const key = session.sessionId + '|' + String(obj.branch || '');
    let base = presBase.get(key);
    if (!base) { base = { seq: 0, entries: new Map() }; presBase.set(key, base); }
    const seq = ++presSeq;
    const cur = new Map<string, string>();
    const changed: unknown[] = [];
    for (const c of obj.clients as { clientId: string }[]) {
      const j = JSON.stringify(c);
      cur.set(c.clientId, j);
      if (base.entries.get(c.clientId) !== j) changed.push(c);
    }
    const gone: string[] = [];
    for (const id of base.entries.keys()) if (!cur.has(id)) gone.push(id);
    const prevSeq = base.seq;
    base.seq = seq; base.entries = cur;
    const dobj: WsMessage = { v: 1, kind: 'presence.delta', seq, base: prevSeq, clients: changed, gone };
    if (obj.branch !== undefined) dobj.branch = obj.branch;
    if (obj.sessionId !== undefined) dobj.sessionId = obj.sessionId;
    const delta = { text: JSON.stringify(dobj), plain: null, frag: null, droppable, seq, base: prevSeq,
      full: prevSeq === 0 || seq % PRESENCE_FULL_EVERY === 0, empty: changed.length === 0 && gone.length === 0 };
    return { text: JSON.stringify(Object.assign({}, obj, { seq })), plain: null, frag: null, droppable, delta };
  }
  function sendPres(peer: Peer, cache: EncodeCache): void {
    const d = cache.delta as NonNullable<EncodeCache['delta']>;
    if (peer.pdelta && !d.full && peer.pdBase === d.base) {
      peer.pdBase = d.seq; // a dropped frame resets this to -1 (Peer.sendFrame)
      if (!d.empty) peer.sendText(d.text, d);
    } else {
      peer.pdBase = d.seq;
      peer.sendText(cache.text, cache);
    }
  }

  function broadcastLobby(session: SessionState): void {
    broadcast(session, publicLobbyState(session), null);
  }

  // Apply creation settings (password/maxPlayers/permissions/mods) to a new
  // or still-empty session. Never touches a session that already has members.
  /** Settings go through the server-wide members cap (default 128, ceiling 256). */
  function applySettingsCapped(session: SessionState, s: SettingsInput): void {
    if (s.maxPlayers !== undefined && s.maxPlayers > MAX_PLAYERS_CAP) s.maxPlayers = MAX_PLAYERS_CAP;
    applySettings(session, s);
  }
  function applyCreateSettings(session: SessionState, msg: any): void {
    // The creation fields may sit at the top level of the frame (title,
    // visibility, password, maxPlayers, world, requiredMods, ...) or inside
    // `settings`; `settings` wins on conflict. Only this whitelist is read from
    // the top level, so an unrelated frame key can never become a setting.
    const top: Record<string, unknown> = {};
    for (const k of ['password', 'maxPlayers', 'title', 'topic', 'visibility', 'world', 'map', 'requiredMods', 'enforceMods', 'strictLocks', 'allowInit']) {
      if (msg[k] !== undefined) top[k] = msg[k];
    }
    const s = sanitizeSettings(Object.assign({}, top, isObject(msg.settings) ? msg.settings : {}));
    // Code sync default: ON for a private session (the host chose who may join),
    // OFF for a public one (any stranger could push SQF into every member's Eden).
    if (s.allowInit === undefined) s.allowInit = (s.visibility === 'private');
    if (s.maxPlayers !== undefined && s.maxPlayers > MAX_PLAYERS_CAP) s.maxPlayers = MAX_PLAYERS_CAP;
    applySettings(session, s);
  }

  /** Who an op is from. Every op broadcast carries it, so a UI can show
   *  "Alice moved 3 objects" without a second lookup. */
  function opFrame(session: SessionState, op: Op): WsMessage {
    const c = session.clients.get(op.clientId);
    return {
      v: 1, kind: 'op.broadcast', op,
      by: { clientId: op.clientId, name: c ? c.name : (op.clientId || 'server'), color: clientColor(session, op.clientId) }
    };
  }

  /** A detached member's local mission is a different map: it never receives frames that
   *  describe or move the mission, and everything it sends that would change it is refused. */
  const DETACHED_NO_FRAMES = new Set(['op.broadcast', 'live.state', 'ping.state', 'branch.state', 'snapshot.state', 'resync.required', 'lock.state', 'test.started',
    'mfile.manifest', 'mfile.changed', 'mfile.data']);
  const DETACHED_DENY = new Set(['mfile.mission', 'mfile.put', 'mfile.del', 'mfile.get', 'mfile.resolve', 'mfile.list', 'op.submit', 'live.update', 'ping.add', 'lock.request', 'lock.release', 'sync.request', 'snapshot.request', 'snapshot.create', 'snapshot.restore',
    'sync.verify', 'sync.digests', 'sync.entities', 'sync.full', 'branch.create', 'branch.switch', 'branch.delete', 'branch.merge', 'session.revert', 'test.propose', 'test.vote', 'test.start', 'test.return']);
  function isDetachedPeer(session: SessionState, peer: Peer): boolean {
    const rec = peer.clientId ? session.clients.get(peer.clientId) : null;
    return !!(rec && rec.detached && rec.ws === peer);
  }

  function broadcastPresence(session: SessionState): void {
    session.presenceFanoutAt = Date.now();
    broadcast(session, { v: 1, kind: 'presence.state', clients: presenceList(session) }, null);
  }

  function findSnapshot(session: SessionState, msg: WsMessage): Snapshot | null {
    const ring = session.snapshots || [];
    if (typeof msg.id === 'string' && msg.id) return ring.find((x) => x.id === msg.id) || null;
    const rev = Number.isInteger(msg.revision) ? msg.revision as number : (Number.isInteger(msg.rev) ? msg.rev as number : undefined);
    if (rev !== undefined) {
      for (let i = ring.length - 1; i >= 0; i--) if (ring[i].revision === rev) return ring[i];
      return null;
    }
    return session.snapshot || (ring.length ? ring[ring.length - 1] : null);
  }

  /**
   * Sanitized public representation of a session for lobby.state
   * broadcasts. No password material, ever. */
  function extendedSessionState(session: SessionState, clientId: string, ops: Op[], missing: ModEntry[], resumeToken?: string): WsMessage {
    const armaVersions: string[] = [];
    for (const c of session.clients.values()) {
      if (c.armaVersion && !armaVersions.includes(c.armaVersion)) armaVersions.push(c.armaVersion);
    }
    return {
      v: 1, kind: 'session.state', sessionId: session.sessionId, revision: session.revision,
      snapshot: session.snapshot, ops,
      clients: Array.from(session.clients.entries()).map(([id, c]) => ({
        clientId: id, name: c.name, role: c.role, ready: !!c.ready, connected: !!c.connected,
        color: clientColor(session, id), detached: c.detached ? true : undefined
      })),
      hostId: session.hostId,
      // What a joiner needs to know about the mission's content.
      world: session.settings.world || session.settings.map || '',
      requiredMods: (session.settings.requiredMods || []).map((m) => Object.assign({}, m)),
      session: {
        code: session.code,
        maxPlayers: session.settings.maxPlayers,
        hasPassword: !!session.settings.password,
        settings: publicSettings(session),
        version: { eem: EEM_VERSION, protocol: PROTOCOL_VERSION }
      },
      missingMods: missing || [],
      armaMismatch: armaVersions.length > 1,
      armaVersions,
      // resumeToken is a per-client secret: it is in THIS frame only, never in
      // any broadcast. It is required to re-adopt this clientId later.
      you: { clientId, role: roleOf(session, clientId), resumeToken: resumeToken || undefined, detached: (session.clients.get(clientId) || {} as any).detached ? true : undefined },
      // Additive: the folder name every member keeps its local mission.sqm under. The host's
      // announced mission (mfile.mission) when there is one, else a slug of the title.
      missionFile: missionFileOf(session),
      // Additive: true when this server runs inside the host's game (it stops when the host leaves).
      serverEmbedded: embedded,
      // Additive server features: a client syncs mission files only when 'mfile' is listed.
      features: ['mfile']
    };
  }

  /**
   * Broadcast obj to every alive peer in session (except exceptPeer).
   * Serializes once and shares the encoded frame across all recipients. */
  function broadcast(session: SessionState, obj: WsMessage, exceptPeer: Peer | null): void {
    const set = bySession.get(session.sessionId);
    if (!set || set.size === 0) return;
    let cache: EncodeCache | null = null;
    for (const peer of Array.from(set)) {
      if (peer === exceptPeer || !peer.alive) continue;
      if (isDetachedPeer(session, peer) && DETACHED_NO_FRAMES.has(String(obj.kind))) continue;
      if (!cache) cache = newCache(session, obj);
      if (cache.delta !== undefined) sendPres(peer, cache); else peer.sendText(cache.text, cache);
    }
  }

  /** Branch-scoped broadcast: only peers currently editing `branch`
   *  receive the frame. Clients on another branch must not see it. */
  function broadcastBranch(session: SessionState, obj: WsMessage, branch: string, exceptPeer: Peer | null): void {
    const set = bySession.get(session.sessionId);
    if (!set || set.size === 0) return;
    let cache: EncodeCache | null = null;
    for (const peer of Array.from(set)) {
      if (peer === exceptPeer || !peer.alive) continue;
      const rec = peer.clientId ? session.clients.get(peer.clientId) : null;
      const pb = (rec && rec.branch) || MAIN;
      if (pb !== branch) continue;
      if (rec && rec.detached && DETACHED_NO_FRAMES.has(String(obj.kind))) continue;
      if (!cache) cache = newCache(session, obj);
      if (cache.delta !== undefined) sendPres(peer, cache); else peer.sendText(cache.text, cache);
    }
  }

  /** branch.list is per recipient: `current` is the RECEIVER's branch, so it is
   *  sent individually rather than as one shared frame. */
  function sendBranchLists(session: SessionState, exceptPeer: Peer | null): void {
    const branches = branchList(session);
    for (const peer of Array.from(peersOf(session.sessionId))) {
      if (peer === exceptPeer || !peer.alive) continue;
      peer.send({ v: 1, kind: 'branch.list', sessionId: session.sessionId, branches, current: branchOfClient(session, peer.clientId) });
    }
  }

  // Server -> launcher events: one consumer, polled. Trimmed to 32 entries so the
  // array behind the poll cannot grow without bound.
  let uiEventSeq = 0;
  const uiEvents: { seq: number; at: number; view: string; sessionId: string }[] = [];

  function branchOfClient(session: SessionState, clientId: string | null): string {
    if (!clientId) return MAIN;
    const rec = session.clients.get(clientId);
    return (rec && rec.branch) || MAIN;
  }

  function sessionStateFor(session: SessionState, since: number, branch?: string): { ops: Op[]; needsResync: boolean } {
    const ops = opsAfter(session, since, branch || MAIN);
    const needsResync = since < session.compactedBefore;
    return { ops, needsResync };
  }

  // ---- Identity ---------------------------------------------------------------

  /** The clientId this peer is authorised to act as INSIDE `session`, or null.
   *  A peer is a member only when the session's record for its clientId is bound
   *  to this very connection (or, for HTTP, when the resume token was verified).
   *  Merely knowing somebody's clientId is not enough. */
  function memberId(peer: Peer, session: SessionState | undefined | null): string | null {
    if (!session || !peer.clientId || peer.sessionId !== session.sessionId) return null;
    const rec = session.clients.get(peer.clientId);
    if (!rec) return null;
    if (rec.ws === peer || peer.httpVerified) return peer.clientId;
    return null;
  }

  /** Resolve a session-scoped request to (session, caller) or answer the error. */
  /** The wire form of the lock table. name/color/soft are additive: they let a
   *  client draw a badge in the owner's colour without a second lookup. */
  function lockList(session: SessionState): Record<string, unknown>[] {
    return Array.from(session.locks.entries()).map(([entityId, l]) => {
      const c = session.clients.get(l.clientId);
      return { entityId, clientId: l.clientId, name: c ? c.name : l.clientId, color: clientColor(session, l.clientId), soft: !!l.soft };
    });
  }
  function broadcastLocks(session: SessionState): void {
    broadcast(session, { v: 1, kind: 'lock.state', locks: lockList(session) }, null);
  }
  // The first accepted edit of a free entity takes a soft lock, and lock.state
  // carries the whole lock list, so sending it per edit costs O(members x locks).
  // Coalesce: at most one lock.state per session per LOCK_COALESCE_MS, always
  // carrying the final list. Explicit lock/unlock stay immediate.
  const LOCK_COALESCE_MS = 250;
  const lockFlush = new Map<string, ReturnType<typeof setTimeout>>();
  function broadcastLocksSoon(session: SessionState): void {
    if (lockFlush.has(session.sessionId)) return;
    const t = setTimeout(() => { lockFlush.delete(session.sessionId); broadcastLocks(session); }, LOCK_COALESCE_MS);
    if (typeof t.unref === 'function') t.unref();
    lockFlush.set(session.sessionId, t);
  }
  /** Send a push frame to a member by clientId (no-op when not connected). */
  function sendToClient(session: SessionState, clientId: string, obj: WsMessage): void {
    const rec = session.clients.get(clientId);
    const w: Peer | null = rec ? (rec.ws as Peer | null) : null;
    if (w && w.alive) w.send(obj);
  }
  /** True at most once per `ms` for a key (notice throttle). */
  function throttled(key: string, ms: number): boolean {
    const now = Date.now();
    const last = noticeAt.get(key) || 0;
    if (now - last < ms) return true;
    noticeAt.set(key, now);
    if (noticeAt.size > 4000) { for (const [k, t] of noticeAt) if (now - t > 10000) noticeAt.delete(k); }
    return false;
  }
  function foldCached(session: SessionState, rev: number, branch: string): MissionState | null {
    const key = session.sessionId + '|' + branch + '|' + rev;
    const now = Date.now();
    const hit = foldCache.get(key);
    if (hit && now - hit.at < 15000) return hit.state;
    const st = foldToRevision(session, rev, branch);
    if (!st) return null;
    foldCache.set(key, { at: now, state: st });
    if (foldCache.size > 8) { for (const [k, v] of foldCache) { if (now - v.at >= 15000 || foldCache.size > 8) foldCache.delete(k); if (foldCache.size <= 8) break; } }
    return st;
  }

  function scoped(peer: Peer, msg: any, sessionsMap: SessionStoreLike): { session: SessionState; me: string } | null {
    const session = sessionsMap.get(String(msg.sessionId || peer.sessionId || ''));
    if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); return null; }
    const me = memberId(peer, session);
    if (!me) { peer.send({ v: 1, kind: 'error', code: 'not-joined' }); return null; }
    return { session, me };
  }

  /** A joined member leaves its session (explicit leave, or joining another). */
  function leavePeerSession(peer: Peer): void {
    const s = peer.sessionId ? sessions.get(peer.sessionId) : undefined;
    if (s && memberId(peer, s)) {
      const hadPresence = s.presence.has(peer.clientId as string);
      liveAt.delete(s.sessionId + '|' + (peer.clientId as string));
      pingAt.delete(s.sessionId + '|' + (peer.clientId as string));
      sessions.leave(s, peer.clientId as string);
      s.lastActive = Date.now();
      persistMeta(s);
      broadcastLobby(s);
      // A departed client's marker must not linger on the others' screens.
      if (hadPresence) broadcastPresence(s);
    }
    setPeerSession(peer, null);
  }

  /** Bring a persisted session back into memory (ops, snapshots, meta). Null
   *  when nothing (valid) is on disk. Safe on hostile files: every op is
   *  re-validated and a torn/poisoned log is repaired, never trusted. */
  function loadSession(sessionId: string): SessionState | null {
    const live = sessions.get(sessionId);
    if (live) return live;
    if (!SESSION_ID_RE.test(sessionId)) return null;
    const meta = fileLog.loadMeta(sessionId);
    if (meta && meta.sessionId !== sessionId) return null; // file-name collision
    const logged = fileLog.load(sessionId);
    if (!meta && logged.length === 0) return null;
    if (sessions.sessions.size >= MAX_SESSIONS) return null;
    const s = sessions.getOrCreate(sessionId);
    applyMeta(s, meta, (sessions as unknown as { byCode: Map<string, string> }).byCode);
    let dropped = 0;
    for (const op of logged) {
      const probe = Object.assign({}, op, { revision: 0 });
      if (op.sessionId !== sessionId || validateOp(probe) !== null || s.opIds.has(op.operationId)) { dropped += 1; continue; }
      s.ops.push(op);
      indexOp(s, op);
      s.revision = Math.max(s.revision, op.revision);
    }
    if (dropped) log.warn('session.restore_dropped_ops', { sessionId, dropped });
    rebuildBranchRefs(s);
    const snaps = fileLog.loadSnapshots(sessionId);
    if (snaps.length) {
      s.snapshots = snaps.slice(-10);
      // Snapshots saved before ids existed get one now.
      for (const sn of s.snapshots) if (!sn.id) sn.id = newSnapshotId();
      s.snapshot = s.snapshots[s.snapshots.length - 1];
    }
    s.lastActive = Date.now();
    return s;
  }

  /** Who an exported op belongs to: the display name, role and colour of the member. Nothing
   *  else about a member goes into an archive. */
  function archiveNameOf(session: SessionState): (clientId: string) => { name: string; role: string; color: string } {
    return (cid: string) => {
      const c = cid ? session.clients.get(cid) : undefined;
      return { name: (c && c.name) || '', role: (c && c.role) || 'editor', color: clientColor(session, cid) };
    };
  }

  /** Create a NEW session from a history archive (POST /admin/api/import). The archive is
   *  untrusted: validateArchive re-checks every field and the op log must fold to the digest the
   *  file claims. The new session is private, has no host and no password, and its authors are
   *  disconnected members nobody can resume (imp_a1, ...). Nothing is half-created: on any
   *  failure the memory and the disk are cleaned. */
  function importArchive(raw: unknown, want: { sessionId?: unknown; title?: unknown }): Record<string, unknown> {
    const v = validateArchive(raw);
    if (!v.ok) return { ok: false, error: v.error, message: v.message };
    const p = v.parsed;
    let id = typeof want.sessionId === 'string' && want.sessionId ? want.sessionId : '';
    if (id && !SESSION_ID_RE.test(id)) return { ok: false, error: 'bad-session-id', message: 'session id: 1 to 64 letters, digits, - or _' };
    if (!id) id = 'imp_' + crypto.randomBytes(4).toString('hex');
    if (sessions.get(id) || loadSession(id)) return { ok: false, error: 'session-exists', message: 'a session with that id already exists' };
    if (sessions.sessions.size >= MAX_SESSIONS) return { ok: false, error: 'server-full', message: 'the server holds as many sessions as it allows' };
    const s = sessions.getOrCreate(id);
    try {
      const title = cleanText(want.title, 64) || ((p.title || id) + ' (imported)').slice(0, 64);
      s.settings.title = title;
      s.settings.topic = p.topic;
      s.settings.map = p.map;
      s.settings.world = p.world || p.map;
      s.settings.visibility = 'private';
      s.settings.allowInit = false;
      s.createdAt = Date.now();
      s.lastActive = Date.now();
      s.compactedBefore = p.compactedBefore;
      for (const a of p.authors) {
        s.clients.set('imp_' + a.key, {
          ws: null, name: a.name, role: 'editor', ready: false, connected: false, lastAck: 0, lastSeen: 0, connectedAt: 0,
          eemVersion: '', armaVersion: '', mods: [], branch: 'main', color: a.color || undefined,
          // The hash of a token nobody ever sees: the id can never be resumed or taken over.
          tokenHash: hashToken(newToken())
        } as ClientRecord);
      }
      for (const b of p.branches) {
        s.branches.set(b.name, { name: b.name, base: b.base, head: b.base, seq: 0, parent: b.parent, merged: b.merged, createdAt: b.createdAt, by: b.by ? 'imp_' + b.by : '', label: b.label });
      }
      for (const op of p.ops as Op[]) {
        op.sessionId = id;
        s.ops.push(op);
        indexOp(s, op);
        s.revision = Math.max(s.revision, op.revision);
        fileLog.append(id, op);
      }
      rebuildBranchRefs(s);
      for (const sn of p.snapshots as Snapshot[]) sn.sessionId = id;
      s.snapshots = p.snapshots as Snapshot[];
      s.snapshot = s.snapshots.length ? s.snapshots[s.snapshots.length - 1] : null;
      saveSnapshots(s);
      if (!s.code) sessions.assignCode(s);
      persistMeta(s);
      fileLog.flush(id);
      logEvent('session-import', `${p.ops.length} ops, ${p.branches.length} branches, ${p.snapshots.length} versions`, id, '');
      return { ok: true, sessionId: id, code: s.code, title, revision: s.revision, ops: p.ops.length, branches: p.branches.length + 1, snapshots: p.snapshots.length, authors: p.authors.length };
    } catch (e) {
      try { if (s.code) diskCodes.delete(s.code); sessions.close(id); fileLog.remove(id); } catch (_) { /* best effort */ }
      log.warn('session.import_failed', { detail: e instanceof Error ? e.message : String(e) });
      return { ok: false, error: 'import-failed', message: 'the archive could not be loaded' };
    }
  }

  /** Make sure a session named by (sessionId | code) is in memory if it exists
   *  on disk, BEFORE the admission check: otherwise a restart forgot the
   *  password and a join sailed through as an implicit create. */
  function ensureLoaded(msg: { sessionId?: unknown; code?: unknown }): void {
    try {
      const code = normalizeCode(msg.code || '');
      if (code) {
        if (!sessions.getByCode(code)) { const sid = diskCodes.get(code); if (sid) loadSession(sid); }
        return;
      }
      const sid = String(msg.sessionId || '');
      if (sid && !sessions.get(sid)) loadSession(sid);
    } catch (e) { log.warn('session.restore_failed', { detail: e instanceof Error ? e.message : String(e) }); }
  }

  /** Close a session for good: tell, drop, forget on disk. */
  function dropSession(session: SessionState, reason?: string): void {
    broadcast(session, { v: 1, kind: 'session.closed', sessionId: session.sessionId, reason: reason || 'host closed the session' }, null);
    for (const p of Array.from(peersOf(session.sessionId))) { try { p.close(); } catch (_) {} setPeerSession(p, null); }
    if (session.code) diskCodes.delete(session.code);
    sessions.close(session.sessionId);
    fileLog.remove(session.sessionId);
  }

  const lockTouch = new Map<string, number>(); // `${sessionId}|${clientId}` -> last presence ms
  const presenceTimers = new Map<string, NodeJS.Timeout>();
  // Last accepted live.update per session|client. Ephemeral, never stored.
  const liveAt = new Map<string, { drag: number; end: number; open: boolean }>();
  // Pings: timestamps (ms) of the pings a member placed in the last PING_TTL_MS.
  // Ephemeral, never stored, never logged. Key `${sessionId}|${clientId}`.
  const pingAt = new Map<string, number[]>();
  const PING_MIN_GAP_MS = 1000;
  const PING_TTL_MS = 8000;
  const PING_MAX_ACTIVE = 5;
  const PING_KINDS = new Set(['attention', 'here', 'danger', 'go', 'question']);

  function lobbyPeerRow(session: SessionState, id: string): Record<string, unknown> {
    const c = session.clients.get(id) as ClientRecord;
    return { clientId: id, name: c.name, role: c.role, connected: !!c.connected, branch: c.branch || MAIN, sessionId: session.sessionId };
  }

  // ---- Mission files ----------------------------------------------------------------------------
  // docs/PROTOCOL.md "Mission files". Not ops: separate per-branch tables, persisted under
  // <data>/mfiles-<id>/, written to disk by the extension. mission.sqm is never one of them.
  const mfBlobCache = new Map<string, MfBlobs>();
  function mfBlobs(session: SessionState): MfBlobs {
    let b = mfBlobCache.get(session.sessionId);
    if (!b) {
      if (mfBlobCache.size > 256) mfBlobCache.clear();
      b = new MF.BlobStore(require('path').join(fileLog.mfDirFor(session.sessionId), 'blobs'));
      mfBlobCache.set(session.sessionId, b);
    }
    return b;
  }
  /** The mission folder name of the session (docs/PROTOCOL.md, "Mission file name"). */
  function missionFileOf(session: SessionState): { name: string; world: string; fromHost: boolean } {
    const ms = mfOf(session);
    const world = session.settings.world || session.settings.map || '';
    if (ms.mission) return { name: ms.mission.name, world: ms.mission.world || world, fromHost: true };
    return { name: missionSlug(session.settings.title || session.sessionId), world, fromHost: false };
  }
  /** The session's file tables, loaded from disk on first use; never null. */
  function mfOf(session: SessionState): MFileSession {
    if (!session.mfiles) {
      const raw = fileLog.loadMfiles(session.sessionId);
      session.mfiles = raw ? MF.fromJSON(raw) : MF.newSession();
      for (const name of session.branches.keys()) MF.tableOf(session.mfiles, name);
    }
    return session.mfiles;
  }
  /** Only when the session has (or had) files: snapshots and branches must not create an empty index. */
  function mfLoaded(session: SessionState): MFileSession | null {
    if (session.mfiles) return session.mfiles;
    return fileLog.loadMfiles(session.sessionId) ? mfOf(session) : null;
  }
  function mfSave(session: SessionState): void {
    const ms = session.mfiles;
    if (!ms) return;
    try {
      const pinned: string[] = [];
      for (const sn of session.snapshots || []) if (sn.files) for (const k of Object.keys(sn.files)) pinned.push(sn.files[k].sha256);
      MF.gcStore(ms, mfBlobs(session), pinned);
      fileLog.saveMfiles(session.sessionId, MF.toJSON(ms));
    } catch (e) { log.warn('mfile.save_failed', { sessionId: session.sessionId, detail: e instanceof Error ? e.message : String(e) }); }
  }
  function mfActor(session: SessionState, me: string): MfActor {
    const rec = session.clients.get(me);
    return { id: me, name: (rec && rec.name) || me, opRev: session.revision };
  }
  /** mfile.* frames are never fragmented: the extension consumes them before SQF sees anything. */
  function mfSend(peer: Peer, obj: WsMessage): void {
    if (!peer.alive || !peer.isWs) return;
    try { peer.sendFrame(encodeServerFrame(JSON.stringify(obj))); } catch (_) {}
  }
  function mfManifest(session: SessionState, branch: string): WsMessage {
    const ms = mfOf(session);
    return {
      v: 1, kind: 'mfile.manifest', sessionId: session.sessionId, branch, mission: ms.mission,
      allowCode: !!session.settings.allowInit,
      limits: { fileBytes: MF.MFILE_MAX_BYTES, files: MF.MFILE_MAX_FILES, totalBytes: MF.MFILE_MAX_TOTAL, chunkBytes: MF.MFILE_CHUNK },
      files: MF.manifestFiles(ms, branch)
    };
  }
  function mfSendManifest(session: SessionState, peer: Peer): void {
    if (!peer.mfile || isDetachedPeer(session, peer)) return;
    mfSend(peer, mfManifest(session, branchOfClient(session, peer.clientId)));
  }
  /** Every mfile peer of a branch (detached members never). */
  function mfPeers(session: SessionState, branch: string): Peer[] {
    const out: Peer[] = [];
    for (const p of Array.from(peersOf(session.sessionId))) {
      if (!p.alive || !p.mfile || isDetachedPeer(session, p)) continue;
      if (branchOfClient(session, p.clientId) === branch) out.push(p);
    }
    return out;
  }
  function mfManifestToBranch(session: SessionState, branch: string): void {
    const ps = mfPeers(session, branch);
    if (!ps.length) return;
    const m = mfManifest(session, branch);
    for (const p of ps) mfSend(p, m);
  }
  function mfChanged(session: SessionState, branch: string, entries: MFileEntry[]): void {
    const ps = mfPeers(session, branch);
    for (const e of entries) {
      const f = Object.assign({ v: 1, kind: 'mfile.changed', sessionId: session.sessionId, branch }, MF.entryWire(e)) as WsMessage;
      for (const p of ps) mfSend(p, f);
    }
  }
  function mfRefuse(peer: Peer, session: SessionState | null, pathv: unknown, code: string, detail: string): void {
    mfSend(peer, { v: 1, kind: 'mfile.refused', sessionId: session ? session.sessionId : '', path: typeof pathv === 'string' ? pathv.slice(0, 200) : '', code, detail });
    if (session) logEvent('mfile-refused', `${code} ${typeof pathv === 'string' ? pathv.slice(0, 120) : ''} ${detail}`, session.sessionId, peer.clientId);
  }
  const HEX64 = /^[0-9a-f]{64}$/;
  function handleMfile(peer: Peer, msg: any, sessionsMap: SessionStoreLike): void {
    const sc = scoped(peer, msg, sessionsMap); if (!sc) return;
    const { session, me } = sc;
    const ms = mfOf(session);
    const branch = branchOfClient(session, me);
    const allowCode = !!session.settings.allowInit;
    switch (msg.kind) {
      case 'mfile.list': mfSend(peer, mfManifest(session, branch)); return;
      case 'mfile.mission': {
        if (!MF.validMissionName(msg.name, msg.world)) { mfRefuse(peer, session, '', 'mfile-bad-mission', 'name: 1-120 characters without control characters or any of the nine Windows-reserved ones; world: [A-Za-z0-9_-]'); return; }
        const want = { name: msg.name as string, world: msg.world as string };
        const cur = ms.mission;
        // The host or an admin names the folder. Any member with the edit right may announce too, so
        // file sync never waits for the host to save, but only while nothing is announced and only the
        // session's own name (session.state.missionFile) on the session's terrain.
        const same = !!cur && cur.name.toLowerCase() === want.name.toLowerCase() && cur.world.toLowerCase() === want.world.toLowerCase();
        if (!isPrivileged(session, me)) {
          if (!canDo(session, me, 'edit')) { mfRefuse(peer, session, '', 'mfile-denied', 'the mission folder is set by a member with the edit right'); return; }
          if (cur && !same) { mfRefuse(peer, session, '', 'mfile-mission-locked', `the files of this session belong to ${cur.name}.${cur.world}`); return; }
          const own = missionFileOf(session);
          if (!cur && (want.name.toLowerCase() !== own.name.toLowerCase() || (own.world !== '' && want.world.toLowerCase() !== own.world.toLowerCase()))) {
            mfRefuse(peer, session, '', 'mfile-not-session-name', `only the session's own name ${own.name}.${own.world} may be announced by a member`); return;
          }
        }
        if (!same && cur) {
          let live = 0;
          for (const t of ms.tables.values()) for (const e of t.files.values()) if (!e.deleted) live += 1;
          if (live > 0) { mfRefuse(peer, session, '', 'mfile-mission-locked', `the files of this session belong to ${cur.name}.${cur.world}`); return; }
        }
        if (!same) { ms.mission = want; mfSave(session); logEvent('mfile-mission', `${want.name}.${want.world}`, session.sessionId, me); }
        for (const b of session.branches.keys()) mfManifestToBranch(session, b);
        if (!peer.mfile) mfSend(peer, mfManifest(session, branch));
        return;
      }
      case 'mfile.get': {
        const v = MF.validatePath(msg.path);
        if (!v.ok) { mfRefuse(peer, session, msg.path, v.error, v.detail); return; }
        if (v.code && !allowCode) { mfRefuse(peer, session, msg.path, 'mfile-code-off', 'code files need the session setting allowInit'); return; }
        const e = MF.tableOf(ms, branch).files.get(v.key);
        if (!e) { mfRefuse(peer, session, msg.path, 'mfile-not-found', v.path); return; }
        let sha = e.sha256;
        if (typeof msg.sha256 === 'string' && HEX64.test(msg.sha256) && msg.sha256 !== sha) {
          const c = e.conflict;
          const known = e.history.some((h) => h.sha256 === msg.sha256) || (!!c && (c.ours === msg.sha256 || c.theirs === msg.sha256 || c.base === msg.sha256));
          if (known) sha = msg.sha256;
        }
        if (!sha) { mfRefuse(peer, session, msg.path, 'mfile-not-found', 'deleted'); return; }
        const buf = mfBlobs(session).get(sha);
        if (!buf) { mfRefuse(peer, session, msg.path, 'mfile-not-found', 'content missing on the server'); return; }
        const n = Math.max(1, Math.ceil(buf.length / MF.MFILE_CHUNK));
        const i = Number.isInteger(msg.i) ? msg.i as number : 0;
        if (i < 0 || i >= n) { mfRefuse(peer, session, msg.path, 'mfile-bad-chunk', `i must be 0..${n - 1}`); return; }
        mfSend(peer, { v: 1, kind: 'mfile.data', sessionId: session.sessionId, branch, path: e.path, sha256: sha, size: buf.length, i, n,
          data: buf.subarray(i * MF.MFILE_CHUNK, (i + 1) * MF.MFILE_CHUNK).toString('base64') });
        return;
      }
      default: break;
    }
    // Writes: put, del, resolve.
    if (!canDo(session, me, 'edit')) { peer.mfUp = null; mfRefuse(peer, session, msg.path, 'mfile-denied', 'writing mission files needs the edit permission'); return; }
    const v = MF.validatePath(msg.path);
    if (!v.ok) { peer.mfUp = null; mfRefuse(peer, session, msg.path, v.error, v.detail); return; }
    if (v.code && !allowCode) { peer.mfUp = null; mfRefuse(peer, session, msg.path, 'mfile-code-off', 'code files need the session setting allowInit'); return; }
    const who = mfActor(session, me);
    let r: MfResult;
    if (msg.kind === 'mfile.del') {
      r = MF.commitDel(ms, branch, { path: v.path, baseSha: typeof msg.baseSha === 'string' ? msg.baseSha : '', allowCode }, who);
    } else if (msg.kind === 'mfile.resolve') {
      r = MF.resolveConflict(ms, mfBlobs(session), branch, { path: v.path, choice: String(msg.choice || ''), allowCode }, who);
    } else {
      // mfile.put, chunked: one upload in flight per connection, in order, bounded.
      const n = msg.n, i = msg.i, size = msg.size;
      const maxN = Math.ceil(MF.MFILE_MAX_BYTES / MF.MFILE_CHUNK);
      if (!Number.isInteger(n) || n < 1 || n > maxN || !Number.isInteger(i) || i < 0 || i >= n) { peer.mfUp = null; mfRefuse(peer, session, msg.path, 'mfile-bad-chunk', `i/n out of range (n <= ${maxN})`); return; }
      if (!Number.isInteger(size) || size < 0 || size > MF.MFILE_MAX_BYTES) { peer.mfUp = null; mfRefuse(peer, session, msg.path, 'mfile-too-large', `a file is at most ${MF.MFILE_MAX_BYTES} bytes`); return; }
      if (typeof msg.sha256 !== 'string' || !HEX64.test(msg.sha256)) { peer.mfUp = null; mfRefuse(peer, session, msg.path, 'mfile-bad-sha', 'sha256: 64 lower-case hex'); return; }
      const baseSha = typeof msg.baseSha === 'string' && HEX64.test(msg.baseSha) ? msg.baseSha : '';
      if (typeof msg.data !== 'string' || msg.data.length > MF.MFILE_CHUNK * 2) { peer.mfUp = null; mfRefuse(peer, session, msg.path, 'mfile-bad-chunk', 'data missing or too long'); return; }
      const part = msg.enc === 'utf8' ? Buffer.from(msg.data, 'utf8') : Buffer.from(msg.data, 'base64');
      if (part.length > MF.MFILE_CHUNK) { peer.mfUp = null; mfRefuse(peer, session, msg.path, 'mfile-bad-chunk', `a chunk is at most ${MF.MFILE_CHUNK} bytes`); return; }
      if (i === 0) peer.mfUp = { key: v.key, path: v.path, sha: msg.sha256, size, baseSha, n, next: 0, parts: [], bytes: 0, at: Date.now() };
      const up = peer.mfUp;
      if (!up || up.key !== v.key || up.sha !== msg.sha256 || up.n !== n || up.next !== i) { peer.mfUp = null; mfRefuse(peer, session, msg.path, 'mfile-bad-chunk', 'chunks must arrive in order, one upload at a time (restart at i=0)'); return; }
      up.parts.push(part); up.bytes += part.length; up.next += 1; up.at = Date.now();
      if (up.bytes > up.size) { peer.mfUp = null; mfRefuse(peer, session, msg.path, 'mfile-bad-size', 'more bytes than announced'); return; }
      if (i < n - 1) { mfSend(peer, { v: 1, kind: 'mfile.ack', sessionId: session.sessionId, path: v.path, i, n }); return; }
      peer.mfUp = null;
      const data = Buffer.concat(up.parts);
      if (data.length !== up.size) { mfRefuse(peer, session, msg.path, 'mfile-bad-size', `${data.length} bytes, ${up.size} announced`); return; }
      if (MF.sha256(data) !== up.sha) { mfRefuse(peer, session, msg.path, 'mfile-bad-sha', 'content does not match sha256'); return; }
      r = MF.commitPut(ms, mfBlobs(session), branch, { path: v.path, data, baseSha: up.baseSha, allowCode }, who);
    }
    if (!r.ok) { mfRefuse(peer, session, msg.path, r.error || 'mfile-refused', r.detail || ''); return; }
    if (r.changed.length) mfSave(session);
    mfSend(peer, { v: 1, kind: 'mfile.ack', sessionId: session.sessionId, path: v.path, i: msg.i, n: msg.n, done: true, rev: r.rev, sha256: r.sha256 || '',
      merged: r.merged ? true : undefined, conflicted: r.conflicted ? true : undefined, deleted: msg.kind === 'mfile.del' ? true : undefined });
    if (r.changed.length) {
      mfChanged(session, branch, r.changed);
      logEvent('mfile', `${String(msg.kind).slice(6)} ${v.path}${r.merged ? ' (merged)' : ''}${r.conflicted ? ' (CONFLICT)' : ''}`, session.sessionId, me);
    }
  }

  /**
   * Handle one incoming wire message for peer. Runtime-validated
   * (validateEnvelope + per-kind guards); intentionally typed as
   * `any` for the JSON.parse site. */
  function handleMessage(peer: Peer, msg: any, sessionsMap: SessionStoreLike): void {
    // Optional correlation id: every direct reply / error produced while
    // handling this message echoes it as `reqId`. Invalid values are dropped.
    const rid = cleanReqId(msg && msg.reqId);
    if (rid === null) { handleMessageInner(peer, msg, sessionsMap); return; }
    const orig = peer.send;
    peer.send = function (this: Peer, obj: WsMessage): void {
      const k = obj && typeof obj.kind === 'string' ? obj.kind : '';
      if (obj && obj.reqId === undefined && !REQID_SKIP.test(k)) orig.call(this, Object.assign({}, obj, { reqId: rid }));
      else orig.call(this, obj);
    };
    try { handleMessageInner(peer, msg, sessionsMap); }
    finally { peer.send = orig; }
  }
  /** A join/create is ALWAYS answered: if handling produced no frame for the
   *  asker (a path that returned early), say so instead of leaving the client to
   *  time out with no evidence. */
  function handleAnswered(peer: Peer, msg: any, sessionsMap: SessionStoreLike): void {
    const k = msg && msg.kind;
    if (k !== 'session.join' && k !== 'session.create') { handleMessage(peer, msg, sessionsMap); return; }
    const orig = peer.send;
    let answered = false;
    peer.send = function (this: Peer, obj: WsMessage): void {
      const ok = obj && (obj.kind === 'session.state' || obj.kind === 'session.created' || obj.kind === 'error');
      if (ok) answered = true;
      orig.call(this, obj);
    };
    try { handleMessage(peer, msg, sessionsMap); }
    finally { peer.send = orig; }
    if (!answered) {
      const r = cleanReqId(msg && msg.reqId);
      peer.send(r === null ? { v: 1, kind: 'error', code: 'join-no-answer', detail: 'the server produced no answer' } : { v: 1, kind: 'error', code: 'join-no-answer', detail: 'the server produced no answer', reqId: r });
      logEvent('join-noreply', 'no answer was produced', String((msg && msg.sessionId) || ''), String((msg && msg.clientId) || ''));
    }
  }
  // One-shot password tickets, so the launcher never writes a session password in
  // clear text into the launch order file. Accepted in place of the password by
  // session.create / session.join, once, within 15 minutes; an unknown or expired
  // ticket is just a wrong password.
  const TICKET_TTL_MS = 15 * 60 * 1000;
  const tickets = new Map<string, { pw: string; exp: number }>();
  function issueTicket(pw: string): string {
    const now = Date.now();
    for (const [k, v] of tickets) if (v.exp < now) tickets.delete(k);
    if (tickets.size >= 256) tickets.delete(tickets.keys().next().value as string);
    const t = 'tkt_' + crypto.randomBytes(12).toString('hex');
    tickets.set(t, { pw, exp: now + TICKET_TTL_MS });
    return t;
  }
  function takeTicket(v: unknown): string | undefined {
    if (typeof v !== 'string' || !/^tkt_[0-9a-f]{24}$/.test(v)) return undefined;
    const e = tickets.get(v);
    tickets.delete(v);
    return e && e.exp >= Date.now() ? e.pw : undefined;
  }
  /** Swap a ticket for its password in a session.create / session.join frame. */
  function resolveTickets(msg: any): void {
    if (!msg || typeof msg !== 'object') return;
    const a = takeTicket(msg.password);
    if (a !== undefined) msg.password = a;
    if (isObject(msg.settings)) {
      const b = takeTicket((msg.settings as any).password);
      if (b !== undefined) (msg.settings as any).password = b;
    }
  }
  /** What a launcher needs to open the right terrain and to show who is there. */
  function sessionFacts(s: SessionState): { world: string; requiredMods: unknown[]; hostPresent: boolean } {
    let hostPresent = false;
    for (const c of s.clients.values()) if (c.connected && (c.role === 'host' || c.role === 'admin')) { hostPresent = true; break; }
    return {
      world: s.settings.world || s.settings.map || '',
      requiredMods: (s.settings.requiredMods || []).map((m) => Object.assign({}, m)),
      hostPresent
    };
  }
  function handleMessageInner(peer: Peer, msg: any, sessionsMap: SessionStoreLike): void {
    const bad = validateEnvelope(msg);
    if (bad) { peer.send({ v: 1, kind: 'error', code: bad }); return; }
    // Capability negotiation: `caps` may ride any message.
    if (Array.isArray(msg.caps)) { peer.frag = msg.caps.includes('frag'); peer.pdelta = msg.caps.includes('presence-delta'); peer.mfile = msg.caps.includes('mfile'); }
    // A listening client (connected, not in a session) is addressable by the
    // launcher so it can be placed. That identity carries no authority (see
    // memberId) and it never displaces an identity another live peer holds.
    if (!peer.clientId && !peer.listenId && typeof msg.clientId === 'string' && msg.clientId &&
        msg.kind !== 'session.join' && msg.kind !== 'session.create') {
      const want = msg.clientId.slice(0, 64);
      let taken = false;
      for (const p of peers) { if (p !== peer && p.alive && (p.clientId === want || p.listenId === want)) { taken = true; break; } }
      if (!taken) { peer.listenId = want; dbg('peer listening as ' + want); }
    }
    // Liveness heartbeat for lobby presence/capacity accounting. Only the
    // connection that owns the record may keep it alive.
    try {
      if (peer.clientId && peer.sessionId) {
        const s = sessionsMap.get(peer.sessionId);
        const rec = s && s.clients.get(peer.clientId);
        if (s && rec && rec.ws === peer) { rec.lastSeen = Date.now(); rec.connected = true; s.lastActive = Date.now(); }
      }
    } catch (_) {}

    if (DETACHED_DENY.has(String(msg.kind)) && peer.clientId && peer.sessionId) {
      const ds = sessionsMap.get(peer.sessionId);
      if (ds && isDetachedPeer(ds, peer)) {
        if (msg.kind === 'op.submit') {
          const o: any = isObject(msg.op) ? msg.op : {};
          peer.send({ v: 1, kind: 'op.rejected', sessionId: ds.sessionId, operationId: o.operationId, entityId: o.entityId, code: 'detached' });
        } else {
          peer.send({ v: 1, kind: 'error', code: 'detached', detail: 'you joined on a different terrain: re-join without detached to edit' });
        }
        logEvent('op-rejected', 'detached member: ' + String(msg.kind), ds.sessionId, peer.clientId);
        return;
      }
    }
    switch (msg.kind) {
      case 'ping': peer.send({ v: 1, kind: 'pong' }); break;

      case 'session.create':
      case 'session.join': {
        const ticketIn = typeof msg.password === 'string' ? msg.password : '';
        resolveTickets(msg);
        const clientId = String(msg.clientId || '');
        log.info('session.request', { kind: msg.kind, by: msg.code ? 'code' : 'id', session: msg.code ? '' : String(msg.sessionId || '').slice(0, 64), client: clientId.slice(0, 64), world: typeof msg.world === 'string' ? msg.world.slice(0, 48) : '' });
        if (!clientId) { peer.send({ v: 1, kind: 'error', code: 'join-missing-ids' }); break; }
        if (clientId.length > 64 || /[\u0000-\u001f\u007f]/.test(clientId)) { peer.send({ v: 1, kind: 'error', code: 'bad-client-id' }); break; }
        if (msg.kind === 'session.create' && !msg.sessionId && !msg.code) {
          msg.sessionId = 'sess_' + crypto.randomBytes(4).toString('hex');
        }
        if (!normalizeCode(msg.code || '') && !SESSION_ID_RE.test(String(msg.sessionId || ''))) {
          peer.send({ v: 1, kind: 'error', code: String(msg.sessionId || '') ? 'bad-session-id' : 'join-missing-ids' }); break;
        }
        const ref = normalizeCode(msg.code || '') || String(msg.sessionId || '');
        const pwKey = ref + '|' + peer.addr;
        if (!pwLimiter.allowed(pwKey) || !codeLimiter.allowed(peer.addr)) {
          peer.send({ v: 1, kind: 'error', code: 'rate-limited', detail: 'too many failed joins, wait a minute' });
          break;
        }
        if (msg.kind === 'session.create' && opts && opts.requirePassword) {
          const st: any = isObject(msg.settings) ? msg.settings : {};
          const pw = st.password !== undefined ? st.password : msg.password;
          if (typeof pw !== 'string' || pw === '') { peer.send({ v: 1, kind: 'error', code: 'password-required', detail: 'this server requires a session password' }); break; }
        }
        ensureLoaded(msg);
        const chk = checkJoin(sessionsMap, msg);
        if (!chk.ok) {
          // A terrain refusal is followed by a detached re-join with the same credentials,
          // so a one-shot ticket that was spent on it is given back (same password, fresh 15 minutes).
          if (chk.code === 'world-mismatch' && /^tkt_[0-9a-f]{24}$/.test(ticketIn) && typeof msg.password === 'string') tickets.set(ticketIn, { pw: msg.password, exp: Date.now() + TICKET_TTL_MS });
          if (chk.code === 'wrong-password') pwLimiter.fail(pwKey);
          else if (chk.code === 'bad-code') codeLimiter.fail(peer.addr);
          const err: WsMessage = { v: 1, kind: 'error', code: chk.code, detail: chk.detail || '' };
          if (chk.missing) err.missing = chk.missing;
          // A terrain mismatch says which terrain (and mods) are needed.
          if (chk.world !== undefined) err.world = chk.world;
          if (chk.requiredMods) err.requiredMods = chk.requiredMods;
          peer.send(err);
          logEvent('join-denied', `${chk.code} (${chk.detail || ''})`, chk.session ? chk.session.sessionId : (msg.sessionId || msg.code || ''), clientId);
          break;
        }
        let session: SessionState | null = chk.session;
        // Server-issued creator token: only a session.create that really makes the
        // session gets one (see the listing rule in GET /v1/sessions).
        let creatorToken = '';
        if (chk.isNew) {
          if (msg.kind !== 'session.create' && sessionsMap.get(chk.sessionId)) {
            // (defensive; checkJoin returns existing sessions, so this is create-vs-join racing)
            session = sessionsMap.get(chk.sessionId) || null;
          } else if (!session) {
            if (sessionsMap.sessions.size >= MAX_SESSIONS) { peer.send({ v: 1, kind: 'error', code: 'server-full', detail: 'session limit reached' }); break; }
            session = sessionsMap.getOrCreate(chk.sessionId);
            // Implicit create carries optional settings (password/maxPlayers/settings).
            applyCreateSettings(session, msg);
            sessionsMap.assignCode(session);
            if (msg.kind === 'session.create') { creatorToken = newToken(); session.creatorHash = hashToken(creatorToken); }
            logEvent('session-create', `code ${session.code}`, session.sessionId, clientId);
          }
        }
        if (msg.kind === 'session.create' && session!.clients.size > 0 && !session!.clients.has(clientId)) {
          peer.send({ v: 1, kind: 'error', code: 'session-exists', detail: 'use session.join' });
          break;
        }
        const sess: SessionState = session!;
        const prev = sess.clients.get(clientId);

        // ---- clientId ownership ----
        // A clientId belongs to whoever holds its resume token; otherwise a re-join
        // "as" somebody else would inherit their role and slot.
        const presented = typeof msg.resumeToken === 'string' ? msg.resumeToken : '';
        let resumeToken = '';
        let tokenHash = prev ? prev.tokenHash : undefined;
        let replaced: Peer | null = null;
        if (prev) {
          const owner = prev.ws as Peer | null;
          const mine = owner === peer;
          const live = !!(owner && owner !== peer && owner.alive && prev.connected);
          const ok = mine || tokenMatches(presented, prev.tokenHash);
          // Escape hatch for a lost token (Eden crash, addon that does not keep
          // it): the operator's admin token re-adopts ANY slot, live socket
          // included, and rotates the slot's secret.
          const adminOverride = !ok && adminToken !== '' && typeof msg.adminToken === 'string' && safeEqual(msg.adminToken, adminToken);
          if (adminOverride) {
            resumeToken = newToken(); tokenHash = hashToken(resumeToken);
            if (live) replaced = owner;
            logEvent('join-admin-override', 'slot re-adopted with the admin token', sess.sessionId, clientId);
          } else if (!ok) {
            if (presented && prev.tokenHash) { peer.send({ v: 1, kind: 'error', code: 'bad-resume-token' }); logEvent('join-denied', 'bad-resume-token', sess.sessionId, clientId); break; }
            if (live) { peer.send({ v: 1, kind: 'error', code: 'clientid-in-use', detail: 'that clientId is connected; present its resumeToken' }); logEvent('join-denied', 'clientid-in-use', sess.sessionId, clientId); break; }
            // A slot that was issued a token is only re-taken with it: client ids are broadcast in
            // lobby.state, so a bare id would let any member become another offline member (EEM-S16).
            if (prev.tokenHash && !(prev.role === 'host' || prev.role === 'admin')) {
              peer.send({ v: 1, kind: 'error', code: 'resume-token-required', detail: 'that clientId needs its resumeToken' });
              logEvent('join-denied', 'resume-token-required', sess.sessionId, clientId);
              break;
            }
            // A host/admin slot (with a token, or a legacy one with none) is not
            // taken by a bare clientId. With an admin token configured the only
            // way in is that token. On an open server (no admin token) a slot
            // nobody has touched for HOST_RECLAIM_MS may be reclaimed, so a
            // crashed host is not locked out for good.
            const staleSlot = !adminToken && peer.local && (Date.now() - (prev.lastSeen || 0)) > HOST_RECLAIM_MS;
            if ((prev.role === 'host' || prev.role === 'admin') && !staleSlot) {
              peer.send({ v: 1, kind: 'error', code: 'resume-token-required', detail: 'a host/admin slot needs its resumeToken' });
              logEvent('join-denied', 'resume-token-required', sess.sessionId, clientId);
              break;
            }
            // The authors of an imported archive are history, not seats: never taken by a bare id.
            if (/^imp_/.test(clientId) && !prev.connectedAt) { peer.send({ v: 1, kind: 'error', code: 'clientid-reserved', detail: 'that id belongs to an imported author' }); logEvent('join-denied', 'clientid-reserved', sess.sessionId, clientId); break; }
            // Legacy client (no token) re-joining a slot nobody holds: allowed,
            // and it is issued a fresh token so it is protected from now on.
            resumeToken = newToken(); tokenHash = hashToken(resumeToken);
          } else {
            resumeToken = presented; // same secret: the holder already has it
            if (!prev.tokenHash) { resumeToken = newToken(); tokenHash = hashToken(resumeToken); }
            if (live) replaced = owner;
          }
        } else {
          resumeToken = newToken(); tokenHash = hashToken(resumeToken);
        }

        // Joining a different session (or identity) from this connection: leave
        // the old one first, or it keeps a ghost record bound to this socket.
        if (peer.sessionId && (peer.sessionId !== sess.sessionId || peer.clientId !== clientId)) leavePeerSession(peer);
        if (replaced) {
          try { replaced.send({ v: 1, kind: 'error', code: 'replaced', detail: 'the same clientId joined from another connection' }); } catch (_) {}
          setPeerSession(replaced, null);
          replaced.close();
        }

        const firstJoin = sess.clients.size === 0 || !sess.hostId;
        let role = 'editor';
        if (firstJoin) role = 'host';
        else if (prev) role = prev.role;
        else if (msg.role === 'viewer') role = 'viewer'; // a joiner may ask for LESS, never more
        const cleanName = cleanText(msg.name, 48);
        const name = cleanName !== undefined ? cleanName : (prev ? prev.name : 'anon');
        sessionsMap.join(sess, clientId, {
          ws: peer, name, role: role as Role,
          ready: prev ? !!prev.ready : false,
          connected: true, lastSeen: Date.now(),
          lastAck: prev ? prev.lastAck : 0,
          eemVersion: typeof msg.eemVersion === 'string' ? msg.eemVersion.slice(0, 16) : (prev ? prev.eemVersion : ''),
          armaVersion: typeof msg.armaVersion === 'string' ? msg.armaVersion.slice(0, 32) : (prev ? prev.armaVersion : ''),
          mods: chk.mods,
          tokenHash,
          world: typeof msg.world === 'string' ? msg.world.trim().slice(0, 48) : (prev ? prev.world || '' : ''),
          // Only an existing session can be joined detached; a new one has no mission to be apart from.
          detached: msg.kind === 'session.join' && !chk.isNew && chk.detached === true
        });
        peer.clientId = clientId; setPeerSession(peer, sess.sessionId);
        sess.lastActive = Date.now();
        persistMeta(sess);
        if (msg.kind === 'session.create') {
          peer.send({
            v: 1, kind: 'session.created', ok: true, sessionId: sess.sessionId, code: sess.code, resumeToken,
            creatorToken: creatorToken || undefined,
            world: sess.settings.world || sess.settings.map || '',
            requiredMods: (sess.settings.requiredMods || []).map((m) => Object.assign({}, m)),
            settings: publicSettings(sess),
            features: ['mfile']
          });
        }
        logEvent(firstJoin ? 'join-host' : 'join', `${name} as ${role}`, sess.sessionId, clientId);
        const since = Number.isInteger(msg.since) ? msg.since : 0;
        if (!sess.snapshot && sess.ops.length > 0) buildSnapshot(sess);
        // Incremental tail starts after both the client's watermark AND the
        // snapshot (ops at/under the snapshot are already folded into it).
        const floor = sess.snapshot ? Math.max(since, sess.snapshot.revision) : since;
        const joinedDetached = !!(sess.clients.get(clientId) || {} as any).detached;
        if (joinedDetached) {
          // Detached: state frame without the mission (no snapshot, no ops); lobby and presence only.
          const st: any = extendedSessionState(sess, clientId, [], [], resumeToken);
          st.snapshot = null;
          st.detached = true;
          peer.send(st);
          logEvent('join-detached', `${name} stays out of the mission (terrain "${String(msg.world || '')}")`, sess.sessionId, clientId);
          broadcastLobby(sess);
          if (sess.presence.size) broadcastPresence(sess);
          break;
        }
        const { ops, needsResync } = sessionStateFor(sess, floor, MAIN);
        if (needsResync) {
          peer.send({ v: 1, kind: 'resync.required', sessionId: sess.sessionId, head: sess.revision });
          const rs = sess.snapshot as Snapshot;
          peer.send({ v: 1, kind: 'snapshot.state', sessionId: sess.sessionId, revision: rs.revision, snapshot: rs });
          for (const op of sessionStateFor(sess, rs.revision, MAIN).ops) peer.send({ v: 1, kind: 'op.broadcast', op });
          // session.state (no ops) closes the handshake and carries you.resumeToken.
          peer.send(extendedSessionState(sess, clientId, [], chk.missing || [], resumeToken));
          mfSendManifest(sess, peer);
          broadcastLobby(sess);
          if (sess.presence.size) broadcastPresence(sess);
          break;
        }
        peer.send(extendedSessionState(sess, clientId, ops, chk.missing || [], resumeToken));
        mfSendManifest(sess, peer);
        broadcastLobby(sess);
        // The joiner learns where everybody already is without waiting for them to move.
        if (sess.presence.size) broadcastPresence(sess);
        break;
      }

      case 'session.list': {
        // Same visibility rule as GET /v1/sessions: a private lobby is reachable
        // only by its code, so it must not be enumerable here either.
        peer.send({
          v: 1, kind: 'session.list',
          sessions: Array.from(sessionsMap.sessions.values())
            .filter((s) => s.settings.visibility !== 'private' || memberId(peer, s) || tokenMatches(msg.creatorToken, s.creatorHash))
            .map((s) => ({
              sessionId: s.sessionId,
              players: connectedCount(s),
              maxPlayers: s.settings.maxPlayers,
              hasPassword: !!s.settings.password,
              revision: s.revision,
              createdAt: s.createdAt,
              // Enough to decide whether you can join before you try.
              title: s.settings.title || '',
              visibility: s.settings.visibility,
              world: s.settings.world || s.settings.map || '',
              requiredMods: (s.settings.requiredMods || []).map((m) => Object.assign({}, m))
            }))
        });
        break;
      }

      case 'session.export': {
        // Additive. A member asks for the history of its session: branches, saved versions and
        // the op log with authors and times (server/src/archive.ts). Read-only; no token, no
        // code, no client id leaves the server in it. Over MAX_WS_BYTES the answer carries no
        // archive, only the size and the HTTP path to fetch it from (a game client reads a
        // frame into SQF memory; a multi-megabyte frame is the wrong carrier).
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        const rq = cleanReqId(msg.reqId);
        const reply = (o: Record<string, unknown>): void => { peer.send(Object.assign({ v: 1, kind: 'session.exported', sessionId: session.sessionId }, rq === null ? {} : { reqId: rq }, o) as WsMessage); };
        if (throttled('x|' + session.sessionId + '|' + me, 3000)) { reply({ ok: false, error: 'export-rate-limited', message: 'one export every 3 seconds' }); break; }
        const fmt = msg.format === 'md' ? 'md' : 'json';
        const built = buildArchive(session, archiveNameOf(session), { states: msg.states !== false });
        if (!built.ok) { reply({ ok: false, error: built.error, message: built.message }); break; }
        const stem = archiveStem(session.sessionId);
        const text = fmt === 'md' ? archiveToMarkdown(built.archive) : JSON.stringify(built.archive);
        const bytes = Buffer.byteLength(text, 'utf8');
        const httpPath = '/v1/session/' + session.sessionId + '/export';
        if (bytes > MAX_WS_BYTES) { reply({ ok: false, error: 'too-large-for-ws', message: 'fetch it over HTTP', bytes, httpPath }); break; }
        logEvent('session-export', `${fmt} ${bytes} bytes`, session.sessionId, me);
        reply(fmt === 'md'
          ? { ok: true, format: 'md', filename: stem + '.md', bytes, text }
          : { ok: true, format: 'json', filename: stem + '.json', bytes, stats: built.archive.stats, archive: built.archive });
        break;
      }

      case 'session.close': {
        const session = sessionsMap.get(peer.sessionId || '');
        const me = memberId(peer, session);
        if (!session || !me) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        if (roleOf(session, me) !== 'host') { peer.send({ v: 1, kind: 'error', code: 'role-denied', detail: 'host only' }); break; }
        logEvent('session-close', `by ${me}`, session.sessionId, me);
        dropSession(session);
        break;
      }

      case 'session.leave': {
        const leftId = peer.sessionId || '';
        const ls = leftId ? sessions.get(leftId) : undefined;
        const lme = ls ? memberId(peer, ls) : null;
        const hostGone = !!(embedded && ls && lme && peer.local && roleOf(ls, lme) === 'host');
        leavePeerSession(peer);
        // On the host's embedded server the host leaving ends the session for the others: the
        // server stops with the host's game. Kept on disk: anyone can host the mission again.
        if (hostGone && ls) {
          logEvent('session-host-left', `by ${lme}`, ls.sessionId, lme);
          broadcast(ls, { v: 1, kind: 'session.closed', sessionId: ls.sessionId, reason: 'host-left', kept: true }, peer);
          for (const p of Array.from(peersOf(ls.sessionId))) { if (p !== peer) leavePeerSession(p); }
        }
        // Acknowledged: a UI leaving a lobby gets an answer, not silence.
        peer.send({ v: 1, kind: 'session.left', sessionId: leftId });
        break;
      }

      case 'op.submit': {
        const session = sessionsMap.get(String(msg.op && msg.op.sessionId || ''));
        if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        const me = memberId(peer, session);
        if (!me) { peer.send({ v: 1, kind: 'error', code: 'not-joined' }); break; }
        if (!isObject(msg.op)) { peer.send({ v: 1, kind: 'error', code: 'op-not-an-object' }); break; }
        const op: any = msg.op;
        // Authoritative attribution: the op is stamped with the sender's
        // connection identity, whatever the client wrote in op.clientId.
        op.clientId = me;
        // Branch attribution: an op without a branch lands on the
        // sender's current branch, never on an arbitrary client-supplied one.
        const meRec = session.clients.get(me);
        const wantBranch = (typeof op.branch === 'string' && op.branch)
          ? op.branch
          : (meRec && meRec.branch) || MAIN;
        if (!session.branches.has(wantBranch)) {
          peer.send({ v: 1, kind: 'error', code: 'unknown-branch', detail: wantBranch });
          break;
        }
        op.branch = wantBranch;
        const need = OP_PERMISSION[op.type || ''] || 'edit';
        // An undo wrapper carries a full inverse op, so it needs the EDIT right
        // as well: otherwise `undo` (default true) let an editor whose edit
        // permission was revoked keep editing through wrappers.
        if (!canDo(session, me, need) || (op.type === 'undo.inverse' && !canDo(session, me, 'edit'))) {
          peer.send({ v: 1, kind: 'error', code: 'op-denied', detail: `role ${roleOf(session, me)} lacks ${need}` });
          logEvent('op-denied', `${need} for ${roleOf(session, me)}`, session.sessionId, me);
          break;
        }
        // Shape first: the ownership check below reads the payload.
        const shapeErr = validateOp(op);
        if (shapeErr) { peer.send({ v: 1, kind: 'error', code: shapeErr }); break; }
        if (op.type === 'undo.inverse') {
          // Only the caller's OWN earlier op, on the same entity, may be undone.
          const pl = isObject(op.payload) ? op.payload : {};
          const undoes = typeof pl.undoes === 'string' ? pl.undoes : '';
          const rev = undoes ? session.opIdToRev.get(undoes) : undefined;
          let target: Op | undefined;
          if (rev !== undefined) {
            const i = firstAfter(session.ops, rev - 1);
            if (i < session.ops.length && session.ops[i].revision === rev) target = session.ops[i];
          }
          if (!target || target.clientId !== me || target.entityId !== op.entityId) {
            peer.send({ v: 1, kind: 'error', code: 'op-denied', detail: 'undo may only invert your own op' });
            logEvent('op-denied', 'undo of a foreign or unknown op', session.sessionId, me);
            break;
          }
        }
        // Code gate (additive): SQF-bearing attributes need the session setting allowInit.
        if (!session.settings.allowInit && opCarriesCode(op)) {
          peer.send({ v: 1, kind: 'op.rejected', sessionId: session.sessionId, operationId: op.operationId, entityId: op.entityId, code: 'code-disabled' });
          logEvent('op-rejected', 'code attribute while allowInit is off', session.sessionId, me);
          break;
        }
        // Locks (additive). Advisory by default: an edit to an entity someone
        // else holds goes through and the editor gets a `lock.warning`. With the
        // session setting strictLocks it is REJECTED (`op.rejected`) instead.
        const lockable = typeof op.entityId === 'string' && ((op.type || '').startsWith('entity.') || op.type === 'undo.inverse');
        const entLock = lockable ? session.locks.get(op.entityId) : undefined;
        // A lock is advisory state for people editing the SAME line of work. A
        // holder on another branch is editing another copy of the object, so it
        // neither warns nor (with strictLocks) blocks this edit.
        if (entLock && entLock.clientId !== me && branchOfClient(session, entLock.clientId) === wantBranch) {
          const holder = session.clients.get(entLock.clientId);
          const hname = holder ? holder.name : entLock.clientId;
          if (session.settings.strictLocks) {
            peer.send({ v: 1, kind: 'op.rejected', sessionId: session.sessionId, operationId: op.operationId, entityId: op.entityId, code: 'entity-locked', holder: entLock.clientId, holderName: hname });
            logEvent('op-rejected', `locked by ${entLock.clientId}`, session.sessionId, me);
            break;
          }
          if (!throttled('w|' + session.sessionId + '|' + me + '|' + op.entityId, 2000)) {
            peer.send({ v: 1, kind: 'lock.warning', sessionId: session.sessionId, entityId: op.entityId, holder: entLock.clientId, holderName: hname, color: clientColor(session, entLock.clientId) });
          }
        }
        const res = submitOp(session, op, (sid, op) => fileLog.append(sid, op));
        if (res.status === 'invalid') { peer.send({ v: 1, kind: 'error', code: res.reason }); break; }
        if (res.status === 'duplicate') {
          peer.send({ v: 1, kind: 'op.ack', operationId: op.operationId, revision: res.revision, duplicate: true });
          break;
        }
        const stamped = res.op;
        if (meRec) meRec.lastAck = stamped.revision;
        session.lastActive = Date.now();
        peer.send({ v: 1, kind: 'op.ack', operationId: stamped.operationId, revision: stamped.revision, seq: stamped.seq, branch: wantBranch,
          conflict: stamped.conflict ? stamped.conflict.withRevision : undefined });
        // Automatic SOFT lock: the first accepted edit of a free entity takes it,
        // every later edit by the holder refreshes it (released on idle, on
        // deselect by the client, or on disconnect). Never evicts another holder.
        if (typeof stamped.entityId === 'string' && (stamped.type || '').startsWith('entity.') && stamped.type !== 'entity.create' && stamped.type !== 'entity.delete' && wantBranch === MAIN) {
          const cur = session.locks.get(stamped.entityId);
          if (cur && cur.clientId === me) cur.since = Date.now();
          else if (!cur) {
            let mine = 0;
            for (const l of session.locks.values()) if (l.clientId === me) mine += 1;
            if (mine < MAX_LOCKS_PER_CLIENT) { session.locks.set(stamped.entityId, { clientId: me, since: Date.now(), soft: true }); broadcastLocksSoon(session); }
          }
        }
        // Lost-conflict notice: this op arrived after a concurrent one on the same
        // thing (baseRevision behind the head): tell the overridden author, throttled.
        if (stamped.conflict) {
          const wr = stamped.conflict.withRevision;
          const wi = firstAfter(session.ops, wr - 1);
          const lost = (wi < session.ops.length && session.ops[wi].revision === wr) ? session.ops[wi] : null;
          if (lost && lost.clientId && lost.clientId !== me && !throttled('o|' + session.sessionId + '|' + lost.clientId + '|' + stamped.entityId, 1500)) {
            sendToClient(session, lost.clientId, {
              v: 1, kind: 'op.overridden', sessionId: session.sessionId, entityId: stamped.entityId,
              type: lost.type, yourOperationId: lost.operationId, yourRevision: lost.revision,
              by: me, byName: meRec ? meRec.name : me, byColor: clientColor(session, me),
              revision: stamped.revision, newType: stamped.type
            });
          }
        }
        // Delivery is branch-scoped: peers on other branches must not see it.
        broadcastBranch(session, opFrame(session, stamped), wantBranch, null);
        if (session.ops.length % 100 === 0) takeSnapshot(session, 'auto');
        break;
      }

      // ---- Git-like history (diff / revert / branches / merge) ----

      case 'branch.list': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        peer.send({
          v: 1, kind: 'branch.list', sessionId: session.sessionId,
          branches: branchList(session), current: branchOfClient(session, me)
        });
        break;
      }

      case 'branch.create': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        if (!canDo(session, me, 'edit')) {
          peer.send({ v: 1, kind: 'error', code: 'op-denied', detail: 'branching needs edit' });
          break;
        }
        if (!validBranchName(msg.name)) {
          peer.send({ v: 1, kind: 'error', code: 'bad-branch-name', detail: String(msg.name || '') });
          break;
        }
        if (session.branches.has(msg.name)) {
          peer.send({ v: 1, kind: 'error', code: 'branch-exists', detail: msg.name });
          break;
        }
        if (session.deletedBranches && session.deletedBranches.has(msg.name)) {
          peer.send({ v: 1, kind: 'error', code: 'branch-exists', detail: msg.name + ' (deleted names stay reserved)' });
          break;
        }
        if (session.branches.size >= MAX_BRANCHES) {
          peer.send({ v: 1, kind: 'error', code: 'too-many-branches', detail: `max ${MAX_BRANCHES}` });
          break;
        }
        // Fork from any branch. `from` is a branch name (fork at that
        // branch's head) or a revision number; `fromBranch` and
        // `fromRevision` spell the two out and may be combined. Absent, the
        // parent is main and the fork point is main's head.
        const parentName = typeof msg.from === 'string' && msg.from ? msg.from
          : (typeof msg.fromBranch === 'string' && msg.fromBranch ? msg.fromBranch : MAIN);
        const parent = session.branches.get(parentName);
        if (!parent) {
          peer.send({ v: 1, kind: 'error', code: 'unknown-branch', detail: parentName });
          break;
        }
        let from = parent.head;
        const revIn = Number.isInteger(msg.fromRevision) ? msg.fromRevision as number : (Number.isInteger(msg.from) ? msg.from as number : undefined);
        if (revIn !== undefined) {
          from = revIn;
          if (from < 0 || from > session.revision) {
            peer.send({ v: 1, kind: 'error', code: 'bad-revision', detail: String(revIn) });
            break;
          }
        }
        const b = {
          name: msg.name as string, base: from, parent: parentName, head: from, seq: 0, merged: false,
          createdAt: Date.now(), by: me,
          label: typeof msg.label === 'string' ? msg.label.slice(0, 80) : ''
        };
        session.branches.set(b.name, b);
        persistMeta(session);
        // Mission files: the new branch starts with the parent's files, which are also its fork point.
        { const mfs = mfLoaded(session); if (mfs) { MF.forkTable(mfs, parentName, b.name); mfSave(session); } }
        logEvent('branch-create', `${b.name} from ${parentName}@${b.base}`, session.sessionId, me);
        peer.send({
          v: 1, kind: 'branch.state', sessionId: session.sessionId, branch: b.name,
          state: branchState(session, b.name, foldOps), base: b.base, parent: parentName, revision: b.head, seq: 0, created: true
        });
        sendBranchLists(session, peer);
        break;
      }

      case 'branch.switch': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        const name = typeof msg.name === 'string' ? msg.name : '';
        if (!session.branches.has(name)) {
          peer.send({ v: 1, kind: 'error', code: 'unknown-branch', detail: name });
          break;
        }
        const rec = session.clients.get(me);
        if (!rec) { peer.send({ v: 1, kind: 'error', code: 'not-joined' }); break; }
        const leaving = rec.branch || MAIN;
        // Whoever was watching my live drag on the branch I am leaving must not
        // keep a ghost of me: close it for them before I move.
        const lk = session.sessionId + '|' + me;
        const lst = liveAt.get(lk);
        if (leaving !== name && lst && lst.open) {
          lst.open = false;
          broadcastBranch(session, { v: 1, kind: 'live.state', sessionId: session.sessionId, clientId: me, name: rec.name, color: clientColor(session, me), items: [], phase: 'end', branch: leaving }, leaving, peer);
        }
        rec.branch = name;
        // Hand the switcher that branch's whole folded state: it is switching
        // away from whatever it was on, so a tail replay would be wrong.
        const br = session.branches.get(name)!;
        const st = branchState(session, name, foldOps);
        peer.send({
          v: 1, kind: 'branch.state', sessionId: session.sessionId, branch: name,
          state: st, base: br.base, revision: br.head, seq: br.seq, switched: true
        });
        logEvent('branch-switch', `${me} -> ${name}`, session.sessionId, me);
        // Mission files of that branch: the extension rewrites the folder (backing up unsynced changes).
        mfSendManifest(session, peer);
        sendBranchLists(session, null);
        // Presence names the branch of every member: tell the room who moved.
        if (leaving !== name && session.presence.size) broadcastPresence(session);
        break;
      }

      case 'branch.delete': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        const name = typeof msg.name === 'string' ? msg.name : '';
        if (name === MAIN) { peer.send({ v: 1, kind: 'error', code: 'cannot-delete-main' }); break; }
        const br = session.branches.get(name);
        if (!br) { peer.send({ v: 1, kind: 'error', code: 'unknown-branch', detail: name }); break; }
        // Author, or host/admin.
        if (!isPrivileged(session, me) && !(br.by && br.by === me && canDo(session, me, 'edit'))) {
          peer.send({ v: 1, kind: 'error', code: 'role-denied', detail: 'only the author or host/admin can delete' });
          break;
        }
        // A branch other branches were forked from cannot go: their state is
        // built on its ops. Delete the children first.
        const kids = childrenOf(session, name);
        if (kids.length) {
          peer.send({ v: 1, kind: 'error', code: 'branch-has-children', detail: kids.join(',') });
          break;
        }
        // Clients sitting on the deleted branch fall back to main and are told:
        // otherwise their local world silently diverges.
        const moved: string[] = [];
        for (const [cid, c] of session.clients) if (c.branch === name) { c.branch = MAIN; moved.push(cid); }
        session.branches.delete(name);
        // The name stays reserved: its ops are still in the append-only log, and
        // a new branch reusing the name would inherit them.
        if (!session.deletedBranches) session.deletedBranches = new Set();
        session.deletedBranches.add(name);
        persistMeta(session);
        { const mfs = mfLoaded(session); if (mfs && mfs.tables.delete(name)) mfSave(session); }
        logEvent('branch-delete', name, session.sessionId, me);
        for (const p of peersOf(session.sessionId)) if (p.clientId && moved.includes(p.clientId)) mfSendManifest(session, p);
        for (const cid of moved) {
          for (const p of peersOf(session.sessionId)) {
            if (p.clientId === cid && p.alive) {
              const mb = session.branches.get(MAIN)!;
              p.send({ v: 1, kind: 'branch.state', sessionId: session.sessionId, branch: MAIN, state: branchState(session, MAIN, foldOps), base: mb.base, revision: mb.head, seq: mb.seq, switched: true });
            }
          }
        }
        const delRec = session.clients.get(me);
        if (moved.length && session.presence.size) broadcastPresence(session);
        broadcast(session, { v: 1, kind: 'branch.deleted', sessionId: session.sessionId, branch: name, by: me, byName: delRec ? delRec.name : me }, null);
        sendBranchLists(session, null);
        break;
      }

      case 'branch.merge': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        // K5 spells it {from, into}; the older frame said {name} for "from" and
        // always merged into main. Both work.
        const fromName = typeof msg.from === 'string' && msg.from ? msg.from : (typeof msg.name === 'string' ? msg.name : '');
        const intoName = typeof msg.into === 'string' && msg.into ? msg.into : MAIN;
        const br = session.branches.get(fromName);
        const tgt = session.branches.get(intoName);
        if (!br) { peer.send({ v: 1, kind: 'error', code: 'unknown-branch', detail: fromName }); break; }
        if (!tgt) { peer.send({ v: 1, kind: 'error', code: 'unknown-branch', detail: intoName }); break; }
        if (fromName === intoName) { peer.send({ v: 1, kind: 'error', code: 'bad-merge', detail: 'cannot merge a branch into itself' }); break; }
        // Main is what everyone else sees: only host/admin change it by merge.
        // A private branch may also be merged into by its author.
        if (!isPrivileged(session, me) && !(intoName !== MAIN && tgt.by && tgt.by === me && canDo(session, me, 'edit'))) {
          peer.send({ v: 1, kind: 'error', code: 'role-denied', detail: intoName === MAIN ? 'merging into main is host/admin only' : 'merging is for the target branch author or host/admin' });
          break;
        }
        if (br.merged && fromName !== MAIN) { peer.send({ v: 1, kind: 'error', code: 'already-merged', detail: fromName }); break; }
        const strategy = msg.strategy === 'theirs' || msg.strategy === 'fail' ? msg.strategy : 'ours';

        // Three-way merge at the state level: base = the state both lines
        // started from, ours = the target as it stands, theirs = the source.
        const mb = mergeBase(session, fromName, intoName);
        const baseState = foldOps(lineageOps(session, mb.ancestor, mb.rev), 0);
        const oursState = branchState(session, intoName, foldOps);
        const theirsState = branchState(session, fromName, foldOps);
        const mr = mergeStates(baseState, oursState, theirsState, strategy);
        const report = mr.conflicts.map((c) => c.text || (c.kind + ' ' + c.id));
        const summary = mr.conflicts.length === 0 ? 'no conflicts'
          : `${mr.conflicts.length} conflict(s): ${mr.conflicts.filter((c) => c.kind === 'entity').length} entity, ${mr.conflicts.filter((c) => c.kind === 'mission').length} mission`;
        if (strategy === 'fail' && mr.conflicts.length) {
          peer.send({
            v: 1, kind: 'branch.mergeFailed', sessionId: session.sessionId, branch: fromName, from: fromName, into: intoName,
            conflicts: mr.conflicts, conflictedEntities: mr.conflictedEntities, report, summary
          });
          logEvent('branch-merge', `${fromName} -> ${intoName} FAILED: ${mr.conflicts.length} conflicts`, session.sessionId, me);
          break;
        }
        // Replay target -> merged state as fresh revisions on the target.
        // Append-only: the log is never rewritten and the source's own ops stay put.
        const replay = revertOps(oursState, mr.state);
        const applied: Op[] = [];
        for (const op of replay) {
          op.sessionId = session.sessionId;
          op.branch = intoName;
          op.clientId = me;
          const r = submitOp(session, op, (sid, o2) => fileLog.append(sid, o2), { synthesised: true });
          if (r.status === 'applied') applied.push(r.op);
        }
        // Mission files: same three-way merge, base = the source's fork point, after the op merge.
        let fileConflicts: string[] = [];
        let fileSkipped: string[] = [];
        { const mfs = mfLoaded(session); if (mfs && mfs.tables.has(fromName)) {
          const mrf = MF.mergeTables(mfs, mfBlobs(session), fromName, intoName, mfActor(session, me), !!session.settings.allowInit);
          fileConflicts = mrf.conflicts; fileSkipped = mrf.skipped;
          if (mrf.changed.length) { mfSave(session); mfManifestToBranch(session, intoName); }
        } }
        // submitOp already advanced the target's head ref and seq for these.
        if (fromName !== MAIN) br.merged = true;
        persistMeta(session);
        logEvent('branch-merge', `${fromName} -> ${intoName}: ${applied.length} op(s), ${mr.conflicts.length} conflict(s)`, session.sessionId, me);

        // Everybody on the target line receives the replayed ops as ordinary
        // op.broadcast frames; the summary goes to the whole session.
        for (const o2 of applied) broadcastBranch(session, opFrame(session, o2), intoName, null);
        broadcast(session, {
          v: 1, kind: 'branch.merged', sessionId: session.sessionId, branch: fromName, from: fromName, into: intoName, strategy,
          applied: applied.length, conflicts: mr.conflicts, conflictedEntities: mr.conflictedEntities, report, summary,
          revision: session.revision, fileConflicts, fileSkipped
        }, null);
        sendBranchLists(session, null);
        break;
      }

      case 'diff.get': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        const branch = typeof msg.branch === 'string' && session.branches.has(msg.branch) ? msg.branch : branchOfClient(session, me);
        const to = Number.isInteger(msg.to) ? msg.to as number : session.revision;
        const from = Number.isInteger(msg.from) ? msg.from as number : 0;
        if (from < 0 || to < 0 || to > session.revision) {
          peer.send({ v: 1, kind: 'error', code: 'bad-revision', detail: `${from}..${to}` });
          break;
        }
        const a = foldToRevision(session, from, branch);
        const b = foldToRevision(session, to, branch);
        if (!a || !b) {
          peer.send({ v: 1, kind: 'error', code: 'resync-required', detail: 'revision predates retained history' });
          break;
        }
        const d = diffStates(a, b);
        peer.send({ v: 1, kind: 'diff.state', sessionId: session.sessionId, from, to, diff: d, lines: describeDiff(d) });
        break;
      }

      case 'session.revert': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        if (!canDo(session, me, 'restore')) {
          peer.send({ v: 1, kind: 'error', code: 'op-denied', detail: 'revert needs the restore permission' });
          break;
        }
        const to = Number.isInteger(msg.to) ? msg.to as number : 0;
        if (to < 0 || to > session.revision) {
          peer.send({ v: 1, kind: 'error', code: 'bad-revision', detail: String(to) });
          break;
        }
        const onBranch = branchOfClient(session, me);
        // Branch-aware: reverting on a branch must neither read nor rewrite
        // another branch's effects.
        const head = foldToRevision(session, session.revision, onBranch);
        const target = foldToRevision(session, to, onBranch);
        if (!head || !target) {
          peer.send({ v: 1, kind: 'error', code: 'resync-required', detail: 'revision predates retained history' });
          break;
        }
        const ops = revertOps(head, target);
        const applied: Op[] = [];
        for (const op of ops) {
          op.sessionId = session.sessionId;
          op.branch = onBranch;
          op.clientId = me;
          const r = submitOp(session, op, (sid, o2) => fileLog.append(sid, o2), { synthesised: true });
          if (r.status === 'applied') applied.push(r.op);
        }
        // submitOp already advanced this branch's head ref and seq.
        // Mission files: each back to its latest version at or before op revision `to`.
        let filesReverted = 0, filesSkipped = 0;
        { const mfs = mfLoaded(session); if (mfs) {
          const rv = MF.revertTable(mfs, mfBlobs(session), onBranch, to, mfActor(session, me), !!session.settings.allowInit);
          filesReverted = rv.changed.length; filesSkipped = rv.skipped.length;
          if (rv.changed.length) { mfSave(session); mfManifestToBranch(session, onBranch); }
        } }
        logEvent('revert', `to rev ${to}: ${applied.length} op(s), ${filesReverted} file(s)`, session.sessionId, me);
        peer.send({ v: 1, kind: 'revert.done', sessionId: session.sessionId, to, applied: applied.length, branch: onBranch, filesReverted, filesSkipped });
        // unlike op.submit, the requester did NOT apply these locally (the
        // server synthesised them), so the sender is NOT excluded here.
        for (const o2 of applied) broadcastBranch(session, opFrame(session, o2), onBranch, null);
        break;
      }

      case 'sync.request': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        const since = Number.isInteger(msg.since) ? msg.since : 0;
        const { ops, needsResync } = sessionStateFor(session, since, branchOfClient(session, me));
        if (needsResync) { peer.send({ v: 1, kind: 'resync.required', sessionId: session.sessionId, head: session.revision }); break; }
        // Storm dampening: huge catch-up ranges go through a snapshot instead of
        // replay (a park -> request -> replay loop amplifies otherwise).
        if (ops.length > 200) { peer.send({ v: 1, kind: 'resync.required', sessionId: session.sessionId, head: session.revision }); break; }
        for (const op of ops) peer.send({ v: 1, kind: 'op.broadcast', op });
        break;
      }

      case 'snapshot.request': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        const onBranch = branchOfClient(session, me);
        let snap: Snapshot;
        if (onBranch === MAIN) snap = session.snapshot || buildSnapshot(session);
        else {
          // A branch client needs ITS branch's state, not main's snapshot.
          const st = branchState(session, onBranch, foldOps);
          snap = { sessionId: session.sessionId, revision: session.revision, createdAt: Date.now(), label: 'branch:' + onBranch, digest: digestState(st), state: st };
        }
        const err = validateSnapshot(snap, session.revision);
        if (err) { peer.send({ v: 1, kind: 'error', code: err }); break; }
        // `revision` is the revision the PAYLOAD is at, not the head: a client
        // adopting it as its watermark would otherwise skip the ops in between.
        peer.send({ v: 1, kind: 'snapshot.state', sessionId: session.sessionId, revision: snap.revision, snapshot: snap });
        const { ops } = sessionStateFor(session, snap.revision, onBranch);
        for (const op of ops) peer.send({ v: 1, kind: 'op.broadcast', op });
        break;
      }

      case 'snapshot.create': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        if (!canDo(session, me, 'save')) { peer.send({ v: 1, kind: 'error', code: 'op-denied', detail: 'save' }); break; }
        const label = typeof msg.label === 'string' ? msg.label.slice(0, 80) : 'manual';
        // Through takeSnapshot: persisted, announced and logged like every other.
        takeSnapshot(session, label, me);
        break;
      }

      case 'client.join': {
        // "Put this Eden client into that session", asked by the launcher or
        // anything else that is not a websocket.
        //
        // Routed by clientId, not by sessionId, because that is the only thing
        // a client has before it is in a session: peer.sessionId is null for one
        // that is connected and browsing.
        //
        // ADMIN-GATED: it puts an arbitrary client into an arbitrary session.
        // The caller must present the admin token (msg.adminToken); with no
        // token configured the caller must at least be a host/admin of a session.
        const callerSession = peer.sessionId ? sessionsMap.get(peer.sessionId) : undefined;
        const callerPriv = !!(callerSession && isPrivileged(callerSession, memberId(peer, callerSession)));
        const authed = adminToken ? safeEqual(msg.adminToken, adminToken) : (callerPriv && peer.local);
        if (!authed) {
          peer.send({ v: 1, kind: 'error', code: 'admin-denied', detail: 'client.join needs the admin token' });
          logEvent('client-join', 'denied', '', peer.clientId);
          break;
        }
        const want = typeof msg.clientId === 'string' ? msg.clientId : '';
        const code = typeof msg.code === 'string' ? msg.code : '';
        const target = want || (peer.clientId || '');
        if (!target) { peer.send({ v: 1, kind: 'error', code: 'join-missing-ids' }); break; }
        let found: Peer | null = null;
        for (const p of peers) {
          if (p && p.alive && p.clientId === target) { found = p; break; }
        }
        if (!found) for (const p of peers) { if (p && p.alive && p.listenId === target) { found = p; break; } }
        if (!found) {
          peer.send({ v: 1, kind: 'error', code: 'unknown-client', detail: target });
          logEvent('client-join', 'no such client ' + target, '', target);
          break;
        }
        ensureLoaded({ sessionId: msg.sessionId, code });
        // The admission check runs HERE, not in the client. A client that
        // honoured a join without the server having vetted it would be a client
        // that can be talked into a password-protected session.
        const chk2 = checkJoin(sessionsMap, {
          v: 1, kind: 'session.join', sessionId: msg.sessionId, code: code || undefined
        } as WsMessage);
        if (!chk2.ok) {
          found.send({ v: 1, kind: 'join.refused', code: chk2.code, detail: chk2.detail || '' });
          peer.send({ v: 1, kind: 'error', code: chk2.code, detail: chk2.detail || '' });
          logEvent('client-join', 'refused ' + chk2.code, target, target);
          break;
        }
        const s2 = chk2.session;
        if (!s2) { peer.send({ v: 1, kind: 'error', code: 'unknown-session', detail: String(msg.sessionId || '') }); break; }
        // The code of a private lobby is its only credential: it is passed on
        // only when the asker already supplied it (or the lobby is public).
        const mayShowCode = !!code || s2.settings.visibility === 'public';
        // `via: 'server'` rather than letting the client send its own clientId:
        // the peer it was found on is the one that must join, or the session
        // ends up with a client that is not attached to the connection.
        found.send({
          v: 1, kind: 'join.request',
          sessionId: s2.sessionId, code: mayShowCode ? (s2.code || '') : '',
          via: 'server', forClientId: target
        });
        logEvent('client-join', `${target} -> ${s2.sessionId} (asked by ${peer.clientId || '?'})`, s2.sessionId, target);
        peer.send({ v: 1, kind: 'client.joined', sessionId: s2.sessionId, clientId: target });
        break;
      }

      case 'ui.open': {
        // "open the real UI, in a window that is not Arma".
        //
        // Eden cannot render HTML: there is no webview control in
        // RscDisplayEEM, so a browser is the only place a stylesheet can
        // exist. The launcher already serves that page and already speaks HTTP
        // to this server, so the request is relayed rather than rebuilt.
        //
        // Not addressable per client. The event goes to whichever launcher is
        // polling, and a launcher serves one machine.
        const s2 = sessionsMap.get(String(msg.sessionId || peer.sessionId || ''));
        const shown = s2 && memberId(peer, s2) ? s2 : undefined; // never name a session the caller is not in
        const view = typeof msg.view === 'string' && /^[a-z0-9_-]{1,24}$/.test(msg.view) ? msg.view : 'git';
        uiEvents.push({ seq: ++uiEventSeq, at: Date.now(), view, sessionId: (shown && shown.sessionId) || '' });
        if (uiEvents.length > 32) uiEvents.splice(0, uiEvents.length - 32);
        logEvent('ui-open', view, (shown && shown.sessionId) || '', peer.clientId);
        peer.send({ v: 1, kind: 'ui.opened', view, sessionId: (shown && shown.sessionId) || '' });
        break;
      }

      case 'ui.query': {
        // Read-only views for the in-game panel. Same projections
        // the launcher's HTTP views serve (admin.gitView / activityView, the
        // /v1/sessions lobby list), so the two can never disagree.
        const reqId = msg.reqId;
        const fail = (code: string): void => { peer.send({ v: 1, kind: 'ui.result', reqId: Number.isInteger(reqId) ? reqId : null, ok: false, error: code }); };
        if (!Number.isInteger(reqId)) { fail('bad-request'); break; }
        const view = typeof msg.view === 'string' ? msg.view : '';
        const params: Record<string, unknown> = isObject(msg.params) ? msg.params : {};
        const okRes = (data: unknown): void => { peer.send({ v: 1, kind: 'ui.result', reqId, ok: true, data }); };
        if (view === 'sessions') {
          okRes({ v: 1, lobbies: listLobbies(sessionsMap.sessions.values(), {}), server: EEM_VERSION });
          break;
        }
        if (view !== 'status' && view !== 'git' && view !== 'activity' && view !== 'history' && view !== 'clients') { fail('bad-view'); break; }
        const sid = String(params.sessionId || peer.sessionId || '');
        const session = sessionsMap.get(sid);
        if (!session) { fail('unknown-session'); break; }
        const me = memberId(peer, session);
        // Members see their session. A non-member only sees a session that is
        // open to anyone anyway: public and without a password.
        if (!me && (session.settings.password || session.settings.visibility === 'private')) { fail('forbidden'); break; }
        if (view === 'clients' && !(me && isPrivileged(session, me))) { fail('forbidden'); break; }
        const limit = Math.min(500, Math.max(1, Number.isInteger(params.limit) ? params.limit as number : 80));
        if (view === 'status') {
          okRes({
            serverVersion: SERVER_VERSION, protocol: PROTOCOL_VERSION,
            sessionId: session.sessionId, revision: session.revision,
            clients: Array.from(session.clients.entries()).map(([cid, c]) => {
              return { clientId: cid, name: c.name, color: clientColor(session, cid), role: c.role, branch: c.branch || MAIN, connected: !!c.connected };
            })
          });
        } else if (view === 'history') {
          // Per author and per kind over the last N ops of one branch, plus the
          // last changes of one entity. Read-only and bounded (activity.ts).
          const names = branchList(session).map((b) => b.name);
          const wantBranch = params.branch === undefined ? branchOfClient(session, me) : params.branch;
          if (typeof wantBranch !== 'string' || !names.includes(wantBranch)) { fail('unknown-branch'); break; }
          const ent = params.entityId === undefined || params.entityId === '' ? '' : params.entityId;
          if (typeof ent !== 'string' || (ent !== '' && !/^[A-Za-z0-9_.:-]{1,64}$/.test(ent))) { fail('bad-request'); break; }
          const hl = Math.min(200, Math.max(1, Number.isInteger(params.limit) ? params.limit as number : 50));
          const nameOf = (cid: string) => {
            const c = cid ? session.clients.get(cid) : undefined;
            return { name: (c && c.name) || cid || '?', role: (c && c.role) || 'editor', color: clientColor(session, cid) };
          };
          okRes(Object.assign({ sessionId: session.sessionId, revision: session.revision, branches: names }, historyView(session, wantBranch, hl, ent, nameOf)));
        } else if (view === 'git') okRes(admin.gitView(session));
        else if (view === 'activity') okRes(admin.activityView(session, limit));
        else okRes({ sessionId: session.sessionId, clients: Array.from(session.clients.keys()).map((cid) => lobbyPeerRow(session, cid)) });
        break;
      }

      case 'snapshot.list': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session } = sc;
        if (!session.snapshot) takeSnapshot(session, 'auto');
        peer.send({ v: 1, kind: 'snapshot.list', sessionId: session.sessionId, head: session.revision, snapshots: snapshotList(session) });
        break;
      }

      case 'snapshot.diff': {
        // "What would change if I went back to this snapshot": snapshot -> head,
        // as structured data AND as readable lines. Read-only.
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        const snap = findSnapshot(session, msg);
        if (!snap) { peer.send({ v: 1, kind: 'error', code: 'no-snapshot' }); break; }
        const onBranch = branchOfClient(session, me);
        const head = foldToRevision(session, session.revision, onBranch);
        if (!head) { peer.send({ v: 1, kind: 'error', code: 'resync-required', detail: 'revision predates retained history' }); break; }
        const d = diffStates(snap.state, head);
        peer.send({
          v: 1, kind: 'snapshot.diffState', sessionId: session.sessionId, id: snap.id || '', revision: snap.revision,
          label: snap.label, createdAt: snap.createdAt, by: snap.by || '', byName: snap.byName || '',
          branch: onBranch, head: session.revision, diff: d, counts: d.counts, lines: describeDiff(d),
          identical: d.entities.length === 0 && d.connections.length === 0 && d.mission.length === 0
        });
        break;
      }

      case 'snapshot.restore': {
        // A restore is a SERVER-SIDE operation: the server works out the ops
        // that turn the caller's branch head into the snapshot's state, appends
        // them to the log as ordinary revisions and broadcasts them, so every
        // client applies the same change and the shared state moves. It is not a
        // client-local rewind. Before it runs, the current head is saved as a
        // 'pre-restore' snapshot, so the restore itself can be undone.
        //
        // `mode: 'local'` keeps the old behaviour (ship the snapshot to the
        // requester only, server state untouched) for a client that wants to
        // look without changing anything.
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        if (!canDo(session, me, 'restore')) { peer.send({ v: 1, kind: 'error', code: 'op-denied', detail: 'restore' }); break; }
        const snap = findSnapshot(session, msg);
        if (!snap) { peer.send({ v: 1, kind: 'error', code: 'no-snapshot' }); break; }
        if (msg.mode === 'local') {
          peer.send({ v: 1, kind: 'snapshot.state', sessionId: session.sessionId, revision: session.revision, snapshot: snap, restore: true });
          break;
        }
        const onBranch = branchOfClient(session, me);
        const head = foldToRevision(session, session.revision, onBranch);
        if (!head) { peer.send({ v: 1, kind: 'error', code: 'resync-required', detail: 'revision predates retained history' }); break; }
        const target = asState(JSON.parse(JSON.stringify(snap.state)));
        const ops = revertOps(head, target);
        if (ops.length) takeSnapshot(session, 'pre-restore', me);
        const applied: Op[] = [];
        for (const op of ops) {
          op.sessionId = session.sessionId;
          op.branch = onBranch;
          op.clientId = me;
          const r = submitOp(session, op, (sid, o2) => fileLog.append(sid, o2), { synthesised: true });
          if (r.status === 'applied') applied.push(r.op);
        }
        // Everybody on that line, the requester included, applies the ops.
        for (const o2 of applied) broadcastBranch(session, opFrame(session, o2), onBranch, null);
        // Mission files recorded with the snapshot: the caller's branch goes back to them.
        if (snap.files) { const mfs = mfOf(session);
          const rs = MF.restoreTable(mfs, mfBlobs(session), onBranch, snap.files, mfActor(session, me), !!session.settings.allowInit);
          if (rs.changed.length) { mfSave(session); mfManifestToBranch(session, onBranch); }
        }
        const after = onBranch === MAIN ? foldToRevision(session, session.revision, MAIN) : null;
        const rrec = session.clients.get(me);
        logEvent('snapshot-restore', `${snap.id || snap.revision} (${snap.label}): ${applied.length} op(s) on ${onBranch}`, session.sessionId, me);
        broadcast(session, {
          v: 1, kind: 'snapshot.restored', sessionId: session.sessionId, id: snap.id || '', revision: snap.revision,
          label: snap.label, applied: applied.length, branch: onBranch, head: session.revision,
          by: me, byName: rrec ? rrec.name : me,
          // Main's digest is comparable with the snapshot's; a branch has none to compare.
          // Recomputed from the state: a digest stored by an older server used another class rule.
          verified: after ? digestState(after) === (snap.state ? digestState(asState(snap.state)) : snap.digest) : null
        }, null);
        break;
      }

      case 'mission.replace': {
        // "This mission is the session's mission now" (docs/PROTOCOL.md, Mission replace).
        // Server-side like snapshot.restore: the current head is kept as a 'pre-replace'
        // snapshot (restorable), every entity and link of the caller's branch is deleted with
        // synthesised ops, then the requester seeds the new content as ordinary creates.
        // Mission attributes are left as they are: the seed overwrites every one it holds.
        // With a `world` other than the session's (main only), the session moves terrain and
        // every member whose last join stated another terrain is DETACHED before any op is
        // broadcast, so no coordinate of the new terrain reaches an Eden on the old one.
        // Accepted from a detached host/admin: loading a mission on another terrain is
        // exactly what leaves the requester detached.
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        const reqId = cleanReqId(msg.reqId);
        const deny = (code: string, detail: string): void => { const e: WsMessage = { v: 1, kind: 'error', code, detail }; if (reqId !== null) e.reqId = reqId; peer.send(e); };
        if (!isPrivileged(session, me)) { deny('op-denied', 'mission.replace is host/admin only'); logEvent('op-denied', 'mission.replace by a non host/admin', session.sessionId, me); break; }
        const wIn = typeof msg.world === 'string' ? msg.world.trim() : '';
        if (wIn !== '' && !/^[A-Za-z0-9_-]{1,48}$/.test(wIn)) { deny('bad-world', 'world: 1-48 of [A-Za-z0-9_-]'); break; }
        const mName = cleanText(msg.name, 120) || '';
        const onBranch = branchOfClient(session, me);
        const curWorld = session.settings.world || session.settings.map || '';
        const worldChanged = wIn !== '' && wIn.toLowerCase() !== curWorld.toLowerCase();
        if (worldChanged && onBranch !== MAIN) { deny('bad-branch', 'the terrain can only change on main'); break; }
        if (throttled('mr|' + session.sessionId, 3000)) { deny('rate-limited', 'mission.replace min 3000 ms'); break; }
        const head = foldToRevision(session, session.revision, onBranch);
        if (!head) { deny('resync-required', 'revision predates retained history'); break; }
        const snap = takeSnapshot(session, ('pre-replace' + (mName ? ': ' + mName : '')).slice(0, 80), me);
        // Target: no entity, no link, the same mission attributes.
        const target = asState({ entities: {}, mission: Object.assign({}, head.mission || {}), connections: [] } as MissionState);
        const ops = revertOps(head, target);
        const rrec = session.clients.get(me);
        let detachedNow = 0;
        if (worldChanged) {
          session.settings.world = wIn;
          session.settings.map = wIn;
          if (Array.isArray(msg.requiredMods)) { const ss = sanitizeSettings({ requiredMods: msg.requiredMods }); session.settings.requiredMods = ss.requiredMods || []; }
          else session.settings.requiredMods = [];
          for (const [cid, c] of session.clients) {
            if (cid === me) continue;
            const on = String(c.world || '');
            if (on.toLowerCase() !== wIn.toLowerCase()) { if (!c.detached) detachedNow += 1; c.detached = true; }
          }
          persistMeta(session);
        }
        if (rrec) { rrec.detached = false; if (wIn) rrec.world = wIn; }
        const applied: Op[] = [];
        for (const op of ops) {
          op.sessionId = session.sessionId;
          op.branch = onBranch;
          op.clientId = me;
          const r = submitOp(session, op, (sid, o2) => fileLog.append(sid, o2), { synthesised: true });
          if (r.status === 'applied') applied.push(r.op);
        }
        // The requester's Eden already holds the new mission: it does not apply the deletes.
        for (const o2 of applied) broadcastBranch(session, opFrame(session, o2), onBranch, peer);
        logEvent('mission-replace', `${mName || '(unnamed)'} on ${wIn || curWorld}: ${applied.length} op(s) on ${onBranch}, world ${worldChanged ? 'changed' : 'kept'}, ${detachedNow} member(s) detached`, session.sessionId, me);
        const done: WsMessage = {
          v: 1, kind: 'mission.replaced', sessionId: session.sessionId, branch: onBranch, head: session.revision,
          world: session.settings.world || session.settings.map || '', worldChanged, name: mName,
          requiredMods: (session.settings.requiredMods || []).map((m) => Object.assign({}, m)),
          snapshotId: snap.id || '', snapshotRevision: snap.revision, deleted: applied.length,
          by: me, byName: rrec ? rrec.name : me
        };
        // To everyone, detached members included: it is how they learn about the new terrain.
        for (const p2 of Array.from(bySession.get(session.sessionId) || [])) {
          if (!p2.alive) continue;
          const msgOut: WsMessage = Object.assign({}, done);
          if (p2 === peer && reqId !== null) msgOut.reqId = reqId;
          const pr = p2.clientId ? session.clients.get(p2.clientId) : null;
          if (pr && pr.detached) msgOut.detached = true;
          p2.send(msgOut);
        }
        broadcastLobby(session);
        break;
      }

      case 'sync.verify': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        const rev = Number.isInteger(msg.revision) ? msg.revision : -1;
        // The digest is compared against the CALLER's branch, not whichever
        // branch happens to have the latest edits.
        const state = foldToRevision(session, rev, branchOfClient(session, me));
        if (!state) { peer.send({ v: 1, kind: 'resync.required', sessionId: session.sessionId, head: session.revision }); break; }
        // attrs (additive): the attribute keys the client digests. An Eden client only holds
        // name/description, so a key set by another tool must not fail its verify forever.
        const vOnly = Array.isArray(msg.attrs) ? msg.attrs.filter((x: unknown) => typeof x === 'string' && x.length <= 64).slice(0, 16) : undefined;
        const expected = digestState(state, vOnly);
        if (expected === msg.digest) {
          peer.send({ v: 1, kind: 'sync.ok', sessionId: session.sessionId, revision: rev });
        } else {
          peer.send({ v: 1, kind: 'sync.mismatch', sessionId: session.sessionId, revision: rev, expected });
        }
        break;
      }

      // Desync auto-heal. The client walks the per-entity digests of the revision
      // it verified, compares with its own, then asks for ONLY the entities that
      // differ. Both answers are bounded pages; the server stays the authority.
      case 'sync.digests': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        const off = Number.isInteger(msg.offset) && msg.offset > 0 ? msg.offset : 0;
        const lim = Number.isInteger(msg.limit) && msg.limit > 0 ? Math.min(msg.limit, 500) : 200;
        if (off === 0 && HEAL_MIN_MS > 0) {
          const k = session.sessionId + '|' + me;
          const last = healAt.get(k) || 0;
          if (Date.now() - last < HEAL_MIN_MS) { peer.send({ v: 1, kind: 'error', code: 'heal-rate-limited', detail: `min ${HEAL_MIN_MS} ms` }); break; }
          healAt.set(k, Date.now());
          if (healAt.size > 4000) healAt.clear();
        }
        // A heal for a revision this session never reached (the client holds ops the server does
        // not: its server restarted without them, or it talks to another session of the same id)
        // used to be answered for the head instead; the client drops a page for a revision it did
        // not ask for ("digests page for rev 0 ignored (heal is at 3)", third 0.6.0 run) and the
        // heal timed out every 30 s. It is told to resync instead.
        if (Number.isInteger(msg.revision) && msg.revision > session.revision) {
          peer.send({ v: 1, kind: 'resync.required', sessionId: session.sessionId, head: session.revision });
          break;
        }
        const rev = Number.isInteger(msg.revision) && msg.revision >= 0 ? msg.revision : session.revision;
        const st = foldCached(session, rev, branchOfClient(session, me));
        if (!st) { peer.send({ v: 1, kind: 'resync.required', sessionId: session.sessionId, head: session.revision }); break; }
        const only = Array.isArray(msg.attrs) ? msg.attrs.filter((x: unknown) => typeof x === 'string' && x.length <= 64).slice(0, 16) : undefined;
        const pg = entityDigests(st, off, lim, only);
        peer.send({ v: 1, kind: 'sync.digests.page', sessionId: session.sessionId, revision: rev, offset: off, total: pg.total, entries: pg.entries, done: off + pg.entries.length >= pg.total });
        break;
      }

      case 'sync.entities': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        if (HEAL_MIN_MS > 0 && throttled('e|' + session.sessionId + '|' + me, 100)) { peer.send({ v: 1, kind: 'error', code: 'heal-rate-limited', detail: 'sync.entities min 100 ms' }); break; }
        const want: string[] = Array.isArray(msg.ids) ? msg.ids.filter((x: unknown) => typeof x === 'string' && x.length > 0 && x.length <= 64).slice(0, 50) : [];
        const rev = Number.isInteger(msg.revision) && msg.revision >= 0 && msg.revision <= session.revision ? msg.revision : session.revision;
        const st = foldCached(session, rev, branchOfClient(session, me));
        if (!st) { peer.send({ v: 1, kind: 'resync.required', sessionId: session.sessionId, head: session.revision }); break; }
        const ents: unknown[] = [];
        const absent: string[] = [];
        for (const id of want) {
          const e = Object.prototype.hasOwnProperty.call(st.entities, id) ? st.entities[id] : undefined;
          if (!e || e.deleted) { absent.push(id); continue; }
          ents.push({ entityId: id, kind: e.kind || '', class: effClass(e), position: e.position || null, rotation: e.rotation || null, attrs: e.attrs || {} });
        }
        peer.send({ v: 1, kind: 'sync.entities.page', sessionId: session.sessionId, revision: rev, entities: ents, absent });
        break;
      }

      case 'sync.full': {
        // Resync (additive): the folded state at the HEAD of the caller's branch. Unlike
        // snapshot.request it is never an older snapshot, so a client reconciling against it
        // cannot be pushed backwards. Rate limited: it is the heaviest reply there is.
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        if (throttled('f|' + session.sessionId + '|' + me, 2000)) { peer.send({ v: 1, kind: 'error', code: 'resync-rate-limited', detail: 'sync.full min 2000 ms' }); break; }
        const onBranch = branchOfClient(session, me);
        const st = foldCached(session, session.revision, onBranch);
        if (!st) { peer.send({ v: 1, kind: 'resync.required', sessionId: session.sessionId, head: session.revision }); break; }
        peer.send({ v: 1, kind: 'sync.full.state', sessionId: session.sessionId, revision: session.revision, branch: onBranch, state: st });
        break;
      }

      case 'lobby.update': {
        const sc = scoped(peer, msg, sessionsMap);
        if (!sc) break;
        const { session, me } = sc;
        const rec = session.clients.get(me);
        if (typeof msg.ready === 'boolean') rec!.ready = msg.ready;
        const nm = cleanText(msg.name, 48);
        if (nm !== undefined) rec!.name = nm;
        // K5 identity.set: name and colour travel together.
        const col = msg.color === undefined ? null : sanitizeHexColor(msg.color);
        const colChanged = !!col && rec!.color !== col;
        if (col) rec!.color = col;
        rec!.lastSeen = Date.now();
        if (nm !== undefined || colChanged) persistMeta(session);
        broadcastLobby(session);
        if ((colChanged || nm !== undefined) && session.presence.has(me)) broadcastPresence(session);
        break;
      }

      case 'lobby.settings': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        if (!isPrivileged(session, me)) { peer.send({ v: 1, kind: 'error', code: 'lobby-denied', detail: 'host/admin only' }); break; }
        const s = sanitizeSettings(msg.settings || msg);
        // strictLocks changes what other people may do: host only.
        if (s.strictLocks !== undefined && roleOf(session, me) !== 'host') { delete s.strictLocks; peer.send({ v: 1, kind: 'error', code: 'lobby-denied', detail: 'strictLocks is host only' }); }
        // allowInit decides whether SQF written by one member runs on every machine: host only.
        if (s.allowInit !== undefined && roleOf(session, me) !== 'host') { delete s.allowInit; peer.send({ v: 1, kind: 'error', code: 'lobby-denied', detail: 'allowInit is host only' }); }
        const codeWas = !!session.settings.allowInit;
        applySettingsCapped(session, s);
        persistMeta(session);
        logEvent('lobby-settings', `by ${me}`, session.sessionId, me);
        broadcastLobby(session);
        // Mission files: code files become (un)available with allowInit.
        if (codeWas !== !!session.settings.allowInit && mfLoaded(session)) for (const b of session.branches.keys()) mfManifestToBranch(session, b);
        break;
      }

      case 'lobby.role': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        const target = String(msg.clientId || '');
        const denied = checkRoleChange(session, me, target, msg.role);
        if (denied) { peer.send({ v: 1, kind: 'error', code: denied, detail: `${me} -> ${target} : ${msg.role}` }); break; }
        if (msg.role === 'host' && target !== me) {
          // Host handoff: old host becomes admin.
          session.clients.get(me)!.role = 'admin';
          session.hostId = target;
        }
        session.clients.get(target)!.role = msg.role;
        if (msg.role === 'host') session.hostId = target;
        persistMeta(session);
        logEvent('lobby-role', `${target} -> ${msg.role}`, session.sessionId, me);
        broadcastLobby(session);
        break;
      }

      case 'lobby.kick': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        const target = String(msg.clientId || '');
        const trole = roleOf(session, target);
        if (!trole || target === me) { peer.send({ v: 1, kind: 'error', code: 'unknown-client' }); break; }
        const actor = roleOf(session, me);
        const allowed = actor === 'host' ? trole !== 'host'
          : actor === 'admin' ? (trole === 'editor' || trole === 'viewer') : false;
        if (!allowed) { peer.send({ v: 1, kind: 'error', code: 'lobby-denied', detail: 'cannot kick' }); break; }
        logEvent('lobby-kick', `kicked ${target}`, session.sessionId, me);
        for (const p of Array.from(peersOf(session.sessionId))) {
          if (p.clientId === target) {
            try { p.send({ v: 1, kind: 'kicked', sessionId: session.sessionId, reason: 'kicked by host' }); } catch (_) {}
            setPeerSession(p, null);
            try { p.close(); } catch (_) {}
          }
        }
        liveAt.delete(session.sessionId + '|' + target);
        sessionsMap.leave(session, target);
        persistMeta(session);
        broadcastLobby(session);
        break;
      }

      case 'test.propose': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        if (!canDo(session, me, 'test')) { peer.send({ v: 1, kind: 'error', code: 'op-denied', detail: 'test' }); break; }
        if (msg.mode !== undefined && msg.mode !== 'mp-preview') { peer.send({ v: 1, kind: 'error', code: 'bad-test-mode' }); break; }
        // Snapshot BEFORE testing — never lose collaborative work.
        const snap = takeSnapshot(session, 'test-autosave');
        const rec = session.clients.get(me);
        session.testProposal = {
          id: crypto.randomBytes(4).toString('hex'),
          mode: 'mp-preview',
          from: me,
          fromName: rec ? rec.name : me,
          joinHint: typeof msg.joinHint === 'string' ? msg.joinHint.slice(0, 128) : '',
          accept: [me],
          decline: [],
          atRevision: session.revision,
          snapshotRev: snap.revision
        };
        logEvent('test-propose', `by ${me} at rev ${session.revision}`, session.sessionId, me);
        const p = session.testProposal;
        broadcast(session, {
          v: 1, kind: 'test.proposal', sessionId: session.sessionId,
          proposalId: p.id, mode: p.mode, from: p.from, fromName: p.fromName,
          joinHint: p.joinHint, atRevision: p.atRevision, snapshotRev: p.snapshotRev
        }, null);
        broadcastLobby(session);
        break;
      }

      case 'test.vote': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        const prop = session.testProposal;
        if (!prop || prop.id !== msg.proposalId) { peer.send({ v: 1, kind: 'error', code: 'unknown-proposal' }); break; }
        if (!canDo(session, me, 'test') && roleOf(session, me) === 'viewer') {
          peer.send({ v: 1, kind: 'error', code: 'op-denied', detail: 'vote' }); break;
        }
        prop.accept = prop.accept.filter((id) => id !== me);
        prop.decline = prop.decline.filter((id) => id !== me);
        (msg.accept ? prop.accept : prop.decline).push(me);
        broadcast(session, {
          v: 1, kind: 'test.tally', sessionId: session.sessionId, proposalId: prop.id,
          accept: prop.accept.slice(), decline: prop.decline.slice()
        }, null);
        break;
      }

      case 'test.start': {
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        if (!isPrivileged(session, me)) { peer.send({ v: 1, kind: 'error', code: 'test-denied', detail: 'host/admin only' }); break; }
        const prop = session.testProposal;
        if (!prop || prop.id !== msg.proposalId) { peer.send({ v: 1, kind: 'error', code: 'unknown-proposal' }); break; }
        const snap = takeSnapshot(session, 'test-start');
        const accepted = prop.accept.slice();
        logEvent('test-start', `accepted: ${accepted.join(',') || '(none)'}`, session.sessionId, me);
        broadcast(session, {
          v: 1, kind: 'test.started', sessionId: session.sessionId, proposalId: prop.id,
          joinHint: prop.joinHint, atRevision: session.revision,
          snapshotRev: snap.revision, accepted
        }, null);
        session.testProposal = null;
        broadcastLobby(session);
        break;
      }

      case 'test.return': {
        // Client is back in Eden after MP test: replay everything since its watermark.
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        const since = Number.isInteger(msg.since) ? msg.since : 0;
        const { ops, needsResync } = sessionStateFor(session, since, branchOfClient(session, me));
        if (needsResync) { peer.send({ v: 1, kind: 'resync.required', sessionId: session.sessionId, head: session.revision }); break; }
        if (ops.length > 200) { peer.send({ v: 1, kind: 'resync.required', sessionId: session.sessionId, head: session.revision }); break; }
        for (const op of ops) peer.send({ v: 1, kind: 'op.broadcast', op });
        break;
      }

      case 'presence.update': {
        const session = sessionsMap.get(peer.sessionId || '');
        const me = memberId(peer, session);
        if (!session || !me) break;
        const now = Date.now();
        lockTouch.set(session.sessionId + '|' + me, now);
        // presence.update {camera, selection, editing, name, color} at most
        // 4 Hz and only on change. Every field is sanitised in presence.ts (name
        // <= 32 printable characters, colour '#rrggbb[aa]', bounded arrays); a
        // field that is absent keeps its last value.
        const pn = presenceName(msg.name);
        const prec = session.clients.get(me);
        let renamed = false;
        if (pn !== undefined && prec && prec.name !== pn) { prec.name = pn; renamed = true; persistMeta(session); }
        const r = updatePresence(session, me, msg, now);
        if (r.identity) persistMeta(session);
        if (renamed || r.identity) session.presenceFanoutAt = 0; // identity is not ephemeral: fan out now
        // A heartbeat (nothing changed) is relayed too, but no more often than
        // every 1.5 s: receivers fade a peer whose `updatedAt` stops moving, so an
        // idle collaborator must keep showing up.
        const beat = r.status === 'unchanged' && now - session.presenceFanoutAt >= 1500;
        if (r.changed || renamed || r.identity || beat) {
          // Fan-out at most every FANOUT_INTERVAL_MS: presence is ephemeral,
          // dropping faster-than-fanout updates is correct (and N²-cheap). A
          // trailing flush makes sure the LAST position of a player who stopped
          // moving is still delivered.
          if (now - session.presenceFanoutAt >= FANOUT_INTERVAL_MS) {
            broadcastPresence(session);
          } else if (!presenceTimers.has(session.sessionId)) {
            const t = setTimeout(() => {
              presenceTimers.delete(session.sessionId);
              try {
                if (!sessions.get(session.sessionId)) return;
                broadcastPresence(session);
              } catch (_) {}
            }, FANOUT_INTERVAL_MS);
            if (t.unref) t.unref();
            presenceTimers.set(session.sessionId, t);
          }
        }
        break;
      }

      case 'ping.add': {
        // A temporary "look here" mark. Relayed to the members of the SENDER's branch
        // (the sender included, so it sees exactly what the others see), never stored,
        // never given a revision. Identity and colour come from the connection, never
        // from the frame. Any member may ping; a detached one may not (DETACHED_DENY).
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        const pp = msg.pos;
        const okPos = Array.isArray(pp) && pp.length === 3 && pp.every((v: unknown) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 100000);
        if (!okPos) { peer.send({ v: 1, kind: 'error', code: 'ping-bad-pos' }); break; }
        const pk = msg.pingKind === undefined ? 'attention' : msg.pingKind;
        if (typeof pk !== 'string' || !PING_KINDS.has(pk)) { peer.send({ v: 1, kind: 'error', code: 'ping-bad-kind' }); break; }
        const nowP = Date.now();
        const pkey = session.sessionId + '|' + me;
        const live = (pingAt.get(pkey) || []).filter((t) => nowP - t < PING_TTL_MS);
        if (live.length && nowP - live[live.length - 1] < PING_MIN_GAP_MS) { peer.send({ v: 1, kind: 'error', code: 'ping-rate-limited' }); break; }
        if (live.length >= PING_MAX_ACTIVE) { peer.send({ v: 1, kind: 'error', code: 'ping-too-many', detail: `max ${PING_MAX_ACTIVE}` }); break; }
        live.push(nowP);
        pingAt.set(pkey, live);
        const recP = session.clients.get(me);
        const pBranch = branchOfClient(session, me);
        broadcastBranch(session, { v: 1, kind: 'ping.state', sessionId: session.sessionId, clientId: me, name: recP ? recP.name : me, color: clientColor(session, me), pos: pp.slice(), pingKind: pk, ttl: PING_TTL_MS, branch: pBranch }, pBranch, null);
        break;
      }

      case 'live.update': {
        // Ephemeral edit stream. Relayed to the OTHER members only, never
        // stored, never given a revision, never folded. Needs the edit right.
        const sc = scoped(peer, msg, sessionsMap); if (!sc) break;
        const { session, me } = sc;
        if (!canDo(session, me, 'edit')) { peer.send({ v: 1, kind: 'error', code: 'op-denied', detail: 'live.update needs edit' }); break; }
        const phase = msg.phase === 'end' ? 'end' : (msg.phase === 'drag' ? 'drag' : '');
        if (!phase) { peer.send({ v: 1, kind: 'error', code: 'live-bad-phase' }); break; }
        const now = Date.now();
        const key = session.sessionId + '|' + me;
        // At most 10 Hz of 'drag' per client. 'end' is not reset-exempt: it is
        // only relayed when a drag was relayed since the last 'end' (so peers
        // can always clear ghosts) and is itself limited to one per 95 ms.
        const st = liveAt.get(key) || { drag: 0, end: 0, open: false };
        if (phase === 'drag') {
          if (now - st.drag < 95) break;
          st.drag = now; st.open = true;
        } else {
          if (!st.open || now - st.end < 95) break;
          st.end = now; st.open = false;
        }
        liveAt.set(key, st);
        const items = sanitizeLiveItems(msg.items);
        if (phase === 'drag' && items.length === 0) { peer.send({ v: 1, kind: 'error', code: 'live-bad-payload' }); break; }
        const rec = session.clients.get(me);
        // Ghosts are only meaningful between members of the same branch: a
        // member on another copy of the mission would see a drag of an object
        // that, on its own copy, may not be where the dragger thinks it is.
        const liveBranch = branchOfClient(session, me);
        broadcastBranch(session, { v: 1, kind: 'live.state', sessionId: session.sessionId, clientId: me, name: rec ? rec.name : me, color: clientColor(session, me), items, phase, branch: liveBranch }, liveBranch, peer);
        break;
      }

      case 'mfile.mission':
      case 'mfile.put':
      case 'mfile.del':
      case 'mfile.get':
      case 'mfile.resolve':
      case 'mfile.list': {
        handleMfile(peer, msg, sessionsMap);
        break;
      }

      case 'lock.request':
      case 'lock.release': {
        const session = sessionsMap.get(peer.sessionId || '');
        const me = memberId(peer, session);
        if (!session || !me) break;
        const ent = String(msg.entityId || '');
        if (!ent && msg.kind === 'lock.release') {
          // Empty id on release = drop every lock I hold.
          let any = false;
          for (const [e2, l2] of Array.from(session.locks)) if (l2.clientId === me) { session.locks.delete(e2); any = true; }
          if (any) broadcastLocks(session);
          break;
        }
        if (!ent) { peer.send({ v: 1, kind: 'error', code: 'lock-missing-entity' }); break; }
        if (ent.length > 64) { peer.send({ v: 1, kind: 'error', code: 'lock-bad-entity' }); break; }
        let changed = false;
        if (msg.kind === 'lock.request') {
          if (!canDo(session, me, 'lock')) { peer.send({ v: 1, kind: 'error', code: 'op-denied', detail: 'lock' }); break; }
          const existing = session.locks.get(ent);
          if (!existing) {
            let mine = 0;
            for (const l of session.locks.values()) if (l.clientId === me) mine += 1;
            if (mine >= MAX_LOCKS_PER_CLIENT) { peer.send({ v: 1, kind: 'error', code: 'too-many-locks', detail: `max ${MAX_LOCKS_PER_CLIENT}` }); break; }
            session.locks.set(ent, { clientId: me, since: Date.now() });
            changed = true;
          } else if (existing.clientId === me) {
            existing.since = Date.now(); // refresh, no state change
            if (existing.soft) { existing.soft = false; changed = true; } // an explicit request pins it
          } else {
            // Denied: say so to the requester, instead of a silent no-op.
            peer.send({ v: 1, kind: 'lock.denied', entityId: ent, holder: existing.clientId });
          }
        } else {
          const existing = session.locks.get(ent);
          if (existing && existing.clientId === me) { session.locks.delete(ent); changed = true; }
        }
        if (changed) broadcastLocks(session);
        break;
      }

      default:
        peer.send({ v: 1, kind: 'error', code: 'unknown-kind' });
    }
  }

  const adminToken = opts.adminToken || process.env.EEM_ADMIN_TOKEN || '';
  if (!adminToken) log.warn('admin.token_missing', { detail: '/admin/api is open' });

  // Bootstrap the structured logger and the crash handlers. The context
  // getter lets a crash dump name the sessions that were live, which is the
  // difference between "the server died" and "the server died with these three
  // sessions in it".
  log.init({ dataDir: opts.dataDir || process.env.EEM_DATA });
  log.installCrashHandlers(() => ({
    sessions: Array.from(sessions.sessions.values()).map((s) => ({
      id: s.sessionId,
      revision: s.revision,
      clients: s.clients.size,
      branches: s.branches ? s.branches.size : 0
    }))
  }));
  const startedAt = Date.now();
  log.info('server.boot', {
    port: opts.port,
    serverVersion: SERVER_VERSION,
    eemVersion: EEM_VERSION,
    protocolVersion: PROTOCOL_VERSION,
    node: process.version,
    dataDir: log.filePath() || '(console only)'
  });

  /** Constant-time token check for the privileged `?all=1` listing. */
  const isAdmin = (req: import('http').IncomingMessage): boolean => {
    if (!adminToken) return reallyLocal(req); // no token: open only to a request that is really local (not a tunnel)
    const h = req.headers['x-eem-admin'];
    const given = Array.isArray(h) ? h[0] : h;
    return safeEqual(given, adminToken);
  };

  /** Run one v:1 frame as `actorId` (a member of `session`) and return every
   *  frame the handler answered or broadcast. The admin HTTP routes use this so a
   *  branch or snapshot operation has ONE implementation, with the same role and
   *  permission checks as the websocket path. The caller has already decided
   *  that `actorId` may be acted as (resume token, or admin token -> host).
   *  With `forward`, the actor's own live sockets also get its branch.state. */
  function runAs(session: SessionState, actorId: string, msg: Record<string, unknown>, forward: boolean): WsMessage[] {
    const outbox: WsMessage[] = [];
    const vp = new Peer({ write() {}, destroy() {} });
    vp.isWs = false; vp.alive = true; vp.httpVerified = true; vp.addr = 'admin-http'; vp.local = true; // the admin route already decided
    vp.send = (o) => { outbox.push(o); };
    vp.sendText = (text: string) => { try { outbox.push(JSON.parse(text)); } catch (_) {} };
    vp.clientId = actorId;
    setPeerSession(vp, session.sessionId);
    try {
      handleMessage(vp, Object.assign({ v: 1 }, msg, { sessionId: session.sessionId, clientId: actorId }), sessions);
    } finally { setPeerSession(vp, null); }
    if (forward) {
      for (const f of outbox) {
        if (f.kind !== 'branch.state') continue;
        for (const p of peersOf(session.sessionId)) if (p.alive && p.clientId === actorId) p.send(f);
      }
    }
    return outbox;
  }
  /** Who an admin-token caller acts as: the named client when it is in the
   *  session (branch.switch on its behalf), else the host. */
  function adminActor(session: SessionState, want: unknown): string | null {
    if (typeof want === 'string' && want && session.clients.has(want)) return want;
    if (session.hostId && session.clients.has(session.hostId)) return session.hostId;
    for (const [cid, c] of session.clients) if (c.role === 'host' || c.role === 'admin') return cid;
    return null;
  }
  /** A member's own credentials: clientId + its resume token. */
  function memberActor(session: SessionState, clientId: unknown, token: unknown): string | null {
    if (typeof clientId !== 'string' || !clientId) return null;
    const rec = session.clients.get(clientId);
    return rec && tokenMatches(token, rec.tokenHash) ? clientId : null;
  }

  const admin = createAdmin({
    runAs, adminActor, memberActor,
    sessions, peers, takeSnapshot, broadcast, eventLog,
    getToken: () => adminToken,
    warn: (event: string, detail: string) => log.warn(event, { detail }),
    // The same projections `v:1` sends, so the browser view and the Eden dialog
    // cannot show two different branch lists for one session.
    listBranches: branchList, listSnapshots: snapshotList,
    // The activity feed renders the same op log the replay engine consumes; the
    // presence list is the same projection the Eden clients receive, so a browser
    // and a client cannot disagree about who is in the session.
    feed: activityFeed, authors: authorStats, presenceOf: presenceList,
    dropSession: (s: SessionState) => dropSession(s, 'closed by admin'),
    importArchive, maxImportBytes: MAX_IMPORT_BYTES
  });

  // ---- HTTP helpers -------------------------------------------------------------
  function json(res: import('http').ServerResponse, code: number, obj: unknown, extra?: Record<string, string>): void {
    if (res.headersSent || res.writableEnded) return;
    res.writeHead(code, Object.assign({ 'Content-Type': 'application/json' }, extra || {}));
    res.end(JSON.stringify(obj));
  }
  function fail500(res: import('http').ServerResponse, e: unknown): void {
    log.warn('http.handler_error', { detail: e instanceof Error ? (e.stack || e.message) : String(e) });
    try { json(res, 500, { error: 'internal' }); } catch (_) {}
    try { if (!res.writableEnded) res.end(); } catch (_) {}
  }
  /** Read a request body with a hard size cap, then call cb inside a try/catch:
   *  an uncaught exception would reach the crash handler and exit the process. */
  function withBody(req: import('http').IncomingMessage, res: import('http').ServerResponse, cb: (body: string) => void): void {
    const chunks: Buffer[] = [];
    let size = 0;
    let dead = false;
    req.on('data', (c: Buffer) => {
      if (dead) return;
      size += c.length;
      if (size > MAX_HTTP_BODY_BYTES) {
        dead = true;
        json(res, 413, { error: 'body-too-large' }, { Connection: 'close' });
        res.on('finish', () => { try { req.destroy(); } catch (_) {} });
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (dead) return;
      try { cb(Buffer.concat(chunks).toString('utf8')); } catch (e) { fail500(res, e); }
    });
    req.on('error', () => { dead = true; });
  }
  function parseObj(text: string): Record<string, any> {
    try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch (_) { return {}; }
  }
  /** Limiter key of a request: the socket address, or behind a local tunnel the forwarded client IP (limits.clientKey). */
  const remoteOf = (req: import('http').IncomingMessage): string => clientKey(req);

  /** Browser cross-origin guard. A page on another site can POST to
   *  http://localhost:PORT with no CORS preflight; the request still runs. A
   *  browser always sends Origin on such a request, so a foreign Origin is
   *  refused (native clients send none). */
  function originAllowed(req: import('http').IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (!origin || typeof origin !== 'string') return true;
    let host = '';
    try { host = new URL(origin).hostname; } catch (_) { return false; }
    if (LOOPBACK.has(host)) return true;
    const own = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
    if (host !== own) return false;
    return sameHostTrusted(req, own);
  }
  /** A same-host Origin under a DNS name proves nothing on a server meant for this PC or the LAN: after a
   *  DNS rebind, a foreign page has Origin and Host both set to its own name (EEM-S15). The name is trusted
   *  only on a dedicated / public server, when listed in EEM_ALLOWED_HOSTS, or behind a local tunnel
   *  (loopback socket carrying the tunnel's cf-ray header, which a browser WebSocket cannot set). */
  function sameHostTrusted(req: import('http').IncomingMessage, own: string): boolean {
    if (nodeNet.isIP(own) !== 0) return true;
    if (opts && opts.mode === 'dedicated') return true;
    const allow = String(process.env.EEM_ALLOWED_HOSTS || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
    if (allow.indexOf(own) >= 0) return true;
    return isLoopbackAddr(req.socket && req.socket.remoteAddress) && req.headers['cf-ray'] !== undefined;
  }

  function handleHttp(req: import('http').IncomingMessage, res: import('http').ServerResponse): void {
    const url = new URL(req.url || '/', 'http://localhost');
    const origin = req.headers.origin;
    const allowed = originAllowed(req);
    // CORS only for origins we would serve anyway (loopback / same host).
    if (typeof origin === 'string' && allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-eem-admin, x-eem-token, x-eem-creator, x-eem-code');
    if (req.method === 'OPTIONS') { res.writeHead(allowed ? 204 : 403); res.end(); return; }
    if (req.method === 'POST' && !allowed) { json(res, 403, { error: 'origin-denied' }); return; }

    if (url.pathname === '/health' || url.pathname === '/v1/health') {
      json(res, 200, {
        ok: true, v: PROTOCOL_VERSION, sessions: sessions.sessions.size,
        mode: (opts && opts.mode) || 'local', auth: adminToken !== '', serverVersion: SERVER_VERSION
      });
      return;
    }

    // HTTP fallback: POST /v1/send { ...envelope... } ; GET /v1/poll?sessionId=&since=&timeoutMs=
    //
    // Everything except joining needs the caller's resume token (msg.resumeToken
    // or the x-eem-token header) for (clientId, sessionId): an HTTP caller used
    // to be able to submit ops "as" any clientId it had read from a lobby.state.
    if (url.pathname === '/v1/send' && req.method === 'POST') {
      withBody(req, res, (body) => {
        const peer = new Peer({ write() {}, destroy() {} });
        peer.isWs = false; peer.alive = false;
        peer.addr = remoteOf(req);
        peer.local = reallyLocal(req);
        const outbox: WsMessage[] = [];
        peer.send = (o) => { outbox.push(o); };
        let status = 200;
        try {
          const msg = JSON.parse(body);
          if (msg && typeof msg === 'object' && msg.kind !== 'session.join' && msg.kind !== 'session.create' &&
              msg.kind !== 'session.list' && msg.kind !== 'ping' && msg.kind !== 'ui.query') {
            const sid = String(msg.sessionId || (msg.op && msg.op.sessionId) || '');
            const s = sid ? sessions.get(sid) : undefined;
            const cid = typeof msg.clientId === 'string' ? msg.clientId : (msg.op && typeof msg.op.clientId === 'string' ? msg.op.clientId : '');
            const th = req.headers['x-eem-token'];
            const token = typeof msg.resumeToken === 'string' ? msg.resumeToken : (Array.isArray(th) ? th[0] : th);
            const rec = s && cid ? s.clients.get(cid) : undefined;
            if (s && rec && tokenMatches(token, rec.tokenHash)) {
              peer.clientId = cid; peer.sessionId = s.sessionId; peer.httpVerified = true;
            } else {
              status = 401;
              outbox.push({ v: 1, kind: 'error', code: 'unauthorized', detail: 'clientId + resumeToken required' });
            }
          }
          // HTTP send is synchronous request/response: emulate minimal kinds
          if (status === 200) handleMessage(peer, msg, sessions);
        } catch (e) {
          outbox.push({ v: 1, kind: 'error', code: 'bad-json' });
        }
        setPeerSession(peer, null); // a one-request peer must not linger in the session index
        json(res, status, { ok: status === 200, messages: outbox });
      });
      return;
    }

    if (url.pathname === '/v1/poll' && req.method === 'GET') {
      const sid = url.searchParams.get('sessionId') || '';
      if (!pollLimiter.take(remoteOf(req))) { json(res, 429, { error: 'rate-limited' }); return; }
      const session = sessions.get(sid) || loadSession(sid) || undefined;
      const since = parseInt(url.searchParams.get('since') || '0', 10) || 0;
      if (!session) {
        json(res, 200, { v: 1, kind: 'resync.required', head: 0 });
        return;
      }
      // A password-protected session's log is readable by its members only.
      if (session.settings.password || session.settings.visibility !== 'public') {
        const cid = url.searchParams.get('clientId') || '';
        const th = req.headers['x-eem-token'];
        const token = url.searchParams.get('token') || (Array.isArray(th) ? th[0] : th);
        const rec = cid ? session.clients.get(cid) : undefined;
        if (!rec || !tokenMatches(token, rec.tokenHash)) { json(res, 403, { error: 'forbidden' }); return; }
      }
      const { ops, needsResync } = sessionStateFor(session, since, MAIN);
      if (needsResync) json(res, 200, { v: 1, kind: 'resync.required', head: session.revision });
      else json(res, 200, { v: 1, kind: 'session.state', revision: session.revision, ops });
      return;
    }

    // Put a connected Eden client into a session, on the browser's say-so.
    //
    // Read over HTTP because the launcher is HTTP; it forwards to the same
    // client.join message a websocket caller would send, so there is one
    // implementation of the decision. Admin-gated: it can place any client into
    // any session, and the admission check still runs server-side.
    if (url.pathname === '/v1/client/join' && req.method === 'POST') {
      withBody(req, res, (jb) => {
        const msg = parseObj(jb);
        // Same convention as /admin/api: open when no token is configured.
        // The x-eem-admin header is the way in. ?token= still works for one
        // release (older launchers) and is logged as deprecated: a token in a
        // URL ends up in proxies and access logs.
        if (!isAdmin(req)) {
          const qt = url.searchParams.get('token');
          if (qt && adminToken && safeEqual(qt, adminToken)) {
            log.warn('http.deprecated_query_token', { detail: '/v1/client/join: ?token= is deprecated, send the x-eem-admin header' });
          } else {
            json(res, 403, { error: 'admin-denied' });
            return;
          }
        }
        const want = typeof msg.clientId === 'string' ? msg.clientId : '';
        let found: Peer | null = null;
        for (const p of peers) { if (p && p.alive && p.clientId === want) { found = p; break; } }
        if (!found) for (const p of peers) { if (p && p.alive && p.listenId === want) { found = p; break; } }
        if (!found) {
          json(res, 200, { error: 'unknown-client', detail: want });
          return;
        }
        ensureLoaded(msg);
        const chk3 = checkJoin(sessions, {
          v: 1, kind: 'session.join', sessionId: msg.sessionId, code: msg.code
        } as WsMessage);
        if (!chk3.ok) {
          json(res, 200, { error: chk3.code, detail: chk3.detail || '' });
          return;
        }
        const s3 = chk3.session;
        if (!s3) { json(res, 404, { error: 'unknown-session' }); return; }
        found.send({
          v: 1, kind: 'join.request',
          sessionId: s3.sessionId, code: s3.code || '',
          via: 'server', forClientId: want
        });
        logEvent('client-join', `${want} -> ${s3.sessionId} (launcher)`, s3.sessionId, want);
        json(res, 200, { ok: true, clientId: want, sessionId: s3.sessionId });
      });
      return;
    }

    // JOIN over HTTP, for the launcher and for anything else that is not a
    // websocket. Same admission check as the websocket path, on purpose:
    // password, version gate, capacity and required mods, in that order, and the
    // same codes. A second set of rules here would be a second set of bugs.
    if (url.pathname === '/v1/join' && req.method === 'POST') {
      withBody(req, res, (jb) => {
        const msg = parseObj(jb);
        const addr = remoteOf(req);
        const ref = normalizeCode(msg.code || '') || String(msg.sessionId || '');
        const pwKey = ref + '|' + addr;
        if (!pwLimiter.allowed(pwKey) || !codeLimiter.allowed(addr)) { json(res, 429, { error: 'rate-limited' }); return; }
        resolveTickets(msg);
        ensureLoaded(msg);
        const chk = checkJoin(sessions, {
          v: 1, kind: 'session.join', sessionId: msg.sessionId, code: msg.code, password: msg.password
        } as WsMessage);
        if (!chk.ok) {
          if (chk.code === 'wrong-password') pwLimiter.fail(pwKey);
          else if (chk.code === 'bad-code') codeLimiter.fail(addr);
          json(res, 200, { error: chk.code, detail: chk.detail || '', missing: chk.missing || [] });
          return;
        }
        // checkJoin answers ok/isNew for an id it has never seen (the websocket
        // path creates the session implicitly). Over HTTP there is nothing to
        // hand back: dereferencing the null session here crashed the process.
        const s = chk.session;
        if (!s) { json(res, 404, { error: 'unknown-session', detail: String(msg.sessionId || '') }); return; }
        // The launcher needs the code to show the user, and it is the only
        // credential of a private lobby, so it is returned only when the caller
        // already supplied it or the lobby is public. (Handing it to anyone who
        // guessed a sessionId defeated the private-lobby rule.)
        const mayShowCode = !!msg.code || s.settings.visibility === 'public';
        json(res, 200, {
          ok: true, sessionId: s.sessionId, code: mayShowCode ? (s.code || '') : '',
          players: connectedCount(s), maxPlayers: s.settings.maxPlayers,
          ...sessionFacts(s)
        });
      });
      return;
    }

    // Trade a session password for a one-shot ticket (see issueTicket).
    if (url.pathname === '/v1/ticket' && req.method === 'POST') {
      withBody(req, res, (jb) => {
        const msg = parseObj(jb);
        if (!codeLimiter.allowed(remoteOf(req))) { json(res, 429, { error: 'rate-limited' }); return; }
        if (typeof msg.password !== 'string' || msg.password === '' || msg.password.length > 128) { json(res, 400, { error: 'bad-password' }); return; }
        json(res, 200, { ok: true, ticket: issueTicket(msg.password), ttlMs: TICKET_TTL_MS });
      });
      return;
    }

    // History archive of a session: GET /v1/session/<id>/export?format=json|md|html[&states=0]
    // Allowed for the admin token (x-eem-admin) or for a MEMBER of that session (x-eem-client +
    // x-eem-token, the resume token it was issued). Anything else is 403, an unknown session
    // included, so the route cannot be used to probe ids. Bounded and secret-free: archive.ts.
    const mExp = /^\/v1\/session\/([A-Za-z0-9_-]{1,64})\/export$/.exec(url.pathname);
    if (mExp && req.method === 'GET') {
      const addr = remoteOf(req);
      if (!codeLimiter.allowed(addr)) { json(res, 429, { error: 'rate-limited' }); return; }
      const sid = mExp[1];
      const hc = req.headers['x-eem-client'];
      const ht = req.headers['x-eem-token'];
      const cid = String((Array.isArray(hc) ? hc[0] : hc) || '');
      const tok = (Array.isArray(ht) ? ht[0] : ht) || '';
      const known = sessions.get(sid) || loadSession(sid);
      const rec = known && cid ? known.clients.get(cid) : undefined;
      const member = !!(rec && tokenMatches(tok, rec.tokenHash));
      if (!member && !isAdmin(req)) { codeLimiter.fail(addr); json(res, 403, { error: 'forbidden' }); return; }
      if (!known) { json(res, 404, { error: 'unknown-session' }); return; }
      if (throttled('xh|' + sid, 1000)) { json(res, 429, { error: 'rate-limited' }); return; }
      const f = url.searchParams.get('format') || 'json';
      if (f !== 'json' && f !== 'md' && f !== 'html') { json(res, 400, { error: 'bad-format', message: 'json, md or html' }); return; }
      const built = buildArchive(known, archiveNameOf(known), { states: url.searchParams.get('states') !== '0' });
      if (!built.ok) { json(res, built.error === 'too-large' ? 413 : 400, { error: built.error, message: built.message }); return; }
      const stem = archiveStem(sid);
      const body = f === 'md' ? archiveToMarkdown(built.archive) : (f === 'html' ? archiveToHtml(built.archive) : JSON.stringify(built.archive, null, 1));
      const ctype = f === 'md' ? 'text/markdown; charset=utf-8' : (f === 'html' ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8');
      logEvent('session-export', `${f} ${Buffer.byteLength(body)} bytes over HTTP`, sid, member ? cid : '');
      res.writeHead(200, {
        'Content-Type': ctype, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'attachment; filename="' + stem + '.' + f + '"',
        // The HTML summary is a document made of escaped text: it needs no script and gets none.
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'"
      });
      res.end(body);
      return;
    }

    // Who is in a session, for the launcher's progress line. Names and colours
    // only. A private or password-protected session answers only to its code.
    if (url.pathname === '/v1/session/members' && req.method === 'GET') {
      const addr = remoteOf(req);
      if (!codeLimiter.allowed(addr)) { json(res, 429, { error: 'rate-limited' }); return; }
      const qCode = normalizeCode(url.searchParams.get('code') || '');
      const qId = url.searchParams.get('sessionId') || '';
      let s: SessionState | null = null;
      if (qCode) s = sessions.getByCode(qCode);
      else if (SESSION_ID_RE.test(qId)) s = sessions.get(qId) || null;
      if (!s) { json(res, 200, { error: 'unknown-session' }); return; }
      if (!qCode && (s.settings.visibility === 'private' || s.settings.password)) { json(res, 200, { error: 'forbidden' }); return; }
      const players: { name: string; color: string; role: string }[] = [];
      for (const [cid, c] of s.clients) if (c.connected) players.push({ name: c.name, color: clientColor(s, cid), role: c.role });
      json(res, 200, { ok: true, sessionId: s.sessionId, players, ...sessionFacts(s) });
      return;
    }

    // Delete a session nobody is in, on the word of its creator (the token the
    // HTTP create returned). Never closes a session that has a live member.
    if (url.pathname === '/v1/session/close-empty' && req.method === 'POST') {
      withBody(req, res, (jb) => {
        const msg = parseObj(jb);
        const s = sessions.get(String(msg.sessionId || ''));
        if (!s) { json(res, 200, { error: 'unknown-session' }); return; }
        if (!tokenMatches(msg.creatorToken, s.creatorHash)) { json(res, 403, { error: 'forbidden' }); return; }
        if (connectedCount(s) > 0) { json(res, 200, { error: 'not-empty' }); return; }
        logEvent('session-close', 'empty session closed by its creator', s.sessionId, '');
        dropSession(s);
        json(res, 200, { ok: true });
      });
      return;
    }

    if (url.pathname === '/v1/session' && req.method === 'POST') {
      withBody(req, res, (body) => {
        const msg = parseObj(body);
        const addr = remoteOf(req);
        if (!createLimiter.allowed(addr)) { json(res, 429, { error: 'rate-limited' }); return; }
        createLimiter.fail(addr); // counts every create; the window is the limit
        let sessionId = typeof msg.sessionId === 'string' && msg.sessionId ? msg.sessionId : '';
        if (!sessionId) sessionId = 'sess_' + crypto.randomBytes(4).toString('hex');
        if (!SESSION_ID_RE.test(sessionId)) { json(res, 400, { error: 'bad-session-id' }); return; }
        // A session that exists (in memory or on disk) is not re-created: its
        // settings, including the password, are not for a stranger to overwrite.
        const existing = sessions.get(sessionId) || loadSession(sessionId);
        if (existing && (existing.clients.size > 0 || existing.revision > 0)) {
          json(res, 200, { error: 'session-exists' });
          return;
        }
        if (!existing && sessions.sessions.size >= MAX_SESSIONS) { json(res, 503, { error: 'server-full' }); return; }
        const session = sessions.getOrCreate(sessionId);
        // The whole body is passed through the sanitizer, which ignores keys it
        // does not know: that way `visibility`, `title` and `topic` work at the
        // top level exactly like they do inside `settings`, and a new field
        // needs no change here. `settings` still wins on conflict.
        resolveTickets(msg);
        const s = sanitizeSettings(Object.assign({}, msg, msg.settings || {}));
        applySettingsCapped(session, s);
        if (!session.code) sessions.assignCode(session);
        session.lastActive = Date.now();
        const creatorToken = newToken();
        session.creatorHash = hashToken(creatorToken);
        persistMeta(session);
        logEvent('session-create', `code ${session.code} via HTTP`, sessionId, '');
        json(res, 200, { sessionId, code: session.code, creatorToken, ...sessionFacts(session) });
      });
      return;
    }

    // Public lobby discovery for the Eden "Join" tab.
    //
    // Only `visibility: 'public'` sessions appear, never their join code: the
    // code is the only credential a private lobby has, so publishing it would
    // make the password check decorative. See discover.ts.
    if (url.pathname === '/v1/sessions' && req.method === 'GET') {
      const q: { visibility?: 'public' | 'all'; search?: string; hideEmpty?: boolean; ignoreAge?: boolean } = {};
      // The admin token sees everything: private and empty sessions included.
      if (url.searchParams.get('all') === '1' && isAdmin(req)) { q.visibility = 'all'; q.hideEmpty = false; q.ignoreAge = true; }
      const search = url.searchParams.get('q');
      if (search) q.search = search.slice(0, 64);
      let lobbies = listLobbies(sessions.sessions.values(), q);
      // The creator of a session sees it (private or empty) with the token the
      // server issued at creation, sent in x-eem-creator. A claim is not enough.
      const ch = req.headers['x-eem-creator'];
      const creatorTok = Array.isArray(ch) ? ch[0] : ch;
      if (creatorTok && q.visibility !== 'all') {
        const mine: SessionState[] = [];
        for (const s of sessions.sessions.values()) if (tokenMatches(creatorTok, s.creatorHash)) mine.push(s);
        if (mine.length) {
          const have = new Set(lobbies.map((l) => l.sessionId));
          const extra = listLobbies(mine, Object.assign({}, q, { visibility: 'all' as const, hideEmpty: false, ignoreAge: true }));
          lobbies = lobbies.concat(extra.filter((l) => !have.has(l.sessionId)));
        }
      }
      log.info('lobby.discovery', { count: lobbies.length, filtered: !!q.search, all: !!q.visibility });
      json(res, 200, { v: 1, lobbies, server: EEM_VERSION });
      return;
    }

    // Version handshake, shown by the launcher and the Eden About tab. Reports
    // the SERVER side of the compatibility check, so a user can compare it with
    // their own addon version without reading the RPT.
    if (url.pathname === '/v1/version' && req.method === 'GET') {
      const info: ReturnType<typeof versionInfo> = versionInfo(
        EEM_VERSION,
        PROTOCOL_VERSION,
        SERVER_VERSION,
        startedAt,
        sessions.sessions.size,
        process.version,
        `${os.platform()} ${os.arch()}`
      );
      json(res, 200, info, { 'Cache-Control': 'no-store' });
      return;
    }

    // Server -> launcher events, for the button that opens the web UI in a
    // browser. Read-only and untokened on purpose: it carries a view name and
    // the session the caller is already in, and it says nothing about anyone
    // else. The launcher polls it, so the whole transport is a bounded array
    // and a monotonic counter - no socket, no subscription, nothing to
    // reconnect after a restart.
    if (req.method === 'GET' && url.pathname === '/v1/ui') {
      const since = parseInt(url.searchParams.get('since') || '0', 10) || 0;
      json(res, 200, { events: uiEvents.filter((e) => e.seq > since) }, { 'Cache-Control': 'no-store' });
      return;
    }

    // Web admin console (page + JSON API). Async handler: it ends the response
    // itself when it handles the route; a route it does not know is a 404 (never
    // left open, which would leak a socket per request).
    // Only the slash-less form redirects — '/admin/' is the real page route and
    // must fall through to the startsWith() branch below (redirecting it here
    // would loop 302 -> '/admin/' -> 302 forever).
    if (url.pathname === '/admin') {
      res.writeHead(302, { Location: '/admin/' });
      res.end();
      return;
    }
    if (url.pathname.startsWith('/admin/')) {
      admin.handleAdmin(req, res, url).then((handled) => {
        if (!handled) json(res, 404, { error: 'not-found' });
      }).catch((e) => fail500(res, e));
      return;
    }

    json(res, 404, { error: 'not-found' });
  }

  const httpServer: import('http').Server = http.createServer(
    (req: import('http').IncomingMessage, res: import('http').ServerResponse) => {
      try { handleHttp(req, res); } catch (e) { fail500(res, e); }
    });
  httpServer.on('clientError', (_err: Error, socket: import('net').Socket) => {
    try { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); else socket.destroy(); } catch (_) {}
  });

  // Raw WebSocket upgrade handling
  const DBG = !!process.env.EEM_DEBUG;
  const dbg = (...a: unknown[]): void => { if (DBG) console.log('[EEM-DBG]', ...a); };
  httpServer.on('upgrade', (req: import('http').IncomingMessage, socket: import('net').Socket) => {
    const refuse = (line: string): void => { try { socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\n\r\n`); } catch (_) { try { socket.destroy(); } catch (_2) {} } };
    try {
      const key = req.headers['sec-websocket-key'];
      if (!key) { socket.destroy(); return; }
      if (!originAllowed(req)) { refuse('403 Forbidden'); return; }
      const addr = clientKey(req);
      const perIp = connsByIp.get(addr) || 0;
      if (peers.size >= MAX_CONN || perIp >= MAX_CONN_IP) { refuse('503 Service Unavailable'); return; }
      connsByIp.set(addr, perIp + 1);
      const peerLabel = `${socket.remoteAddress}:${socket.remotePort}`;
      dbg(`upgrade from ${peerLabel} path=${req.url}`);
      socket.on('close', (hadErr) => dbg(`socket close ${peerLabel} hadError=${hadErr}`));
      socket.on('error', (e) => dbg(`socket error ${peerLabel}: ${e && (e as Error).message}`));
      const accept = wsAcceptKey(String(key).trim());
      const resp = [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '', ''
      ].join('\r\n');
      socket.write(resp);
      const peer = new Peer(socket);
      peer.slowBytes = SLOW_BYTES;
      peer.isWs = true;
      peer.addr = addr;
      peer.local = reallyLocal(req);
      peer.bucket = new TokenBucket(MSG_PER_SEC, MSG_BURST);
      peers.add(peer);
      let released = false;
      const release = (): void => {
        if (released) return;
        released = true;
        const n = (connsByIp.get(addr) || 1) - 1;
        if (n <= 0) connsByIp.delete(addr); else connsByIp.set(addr, n);
      };
      const violate = (code: number, reason: string): void => {
        dbg(`protocol violation ${peerLabel}: ${reason}`);
        try { socket.write(Buffer.from([0x88, 0x02, (code >> 8) & 0xff, code & 0xff])); } catch (_) {}
        detachPeer(peer); peer.close();
      };
      const dispatch = (text: string): void => {
        let msg: any;
        try { msg = JSON.parse(text); }
        catch (_) { dbg(`bad json ${peerLabel}: ${text.slice(0, 120)}`); peer.send({ v: 1, kind: 'error', code: 'bad-json' }); return; }
        if (peer.bucket && !peer.bucket.take()) {
          peer.dropped += 1;
          const isJoin = !!msg && (msg.kind === 'session.join' || msg.kind === 'session.create');
          if (isJoin || peer.dropped % 100 === 1) { const r = cleanReqId(msg && msg.reqId); peer.send(r === null ? { v: 1, kind: 'error', code: 'rate-limited' } : { v: 1, kind: 'error', code: 'rate-limited', reqId: r }); }
          if (peer.dropped > 2000) violate(1008, 'message flood');
          return;
        }
        peer.dropped = 0;
        dbg(`msg ${peerLabel}: kind=${msg && msg.kind}`);
        try { handleAnswered(peer, msg, sessions); }
        catch (e) { { const r = cleanReqId(msg && msg.reqId); peer.send(r === null ? { v: 1, kind: 'error', code: 'internal', detail: e instanceof Error ? (e.message || String(e)) : String(e) } : { v: 1, kind: 'error', code: 'internal', detail: e instanceof Error ? (e.message || String(e)) : String(e), reqId: r }); } }
      };
      socket.on('data', (chunk: Buffer) => {
        if (!peer.alive) return;
        peer.lastRx = Date.now();
        dbg(`data ${peerLabel}: ${chunk.length} bytes (buffered ${peer.buf.length})`);
        // Fast path: adopt the chunk when nothing is buffered (saves an alloc+copy).
        peer.buf = peer.buf.length ? Buffer.concat([peer.buf, chunk]) : chunk;
        for (;;) {
          const parsed = parseClientFrame(peer.buf, MAX_FRAME_BYTES);
          if (!parsed) break;
          if ('error' in parsed) { violate(parsed.error === 'frame-too-large' ? 1009 : 1002, parsed.error); return; }
          dbg(`frame ${peerLabel}: opcode=${parsed.frame.opcode} len=${parsed.frame.data.length}`);
          peer.buf = parsed.rest;
          const fr = parsed.frame;
          if (fr.opcode === 0x8) { // close: answer it, then go
            try { socket.write(Buffer.from([0x88, 0x00])); } catch (_) {}
            detachPeer(peer); peer.close(); return;
          } else if (fr.opcode === 0x9) { // ping → pong
            // Pongs bypass Peer.send, so pings share the message bucket and a client that pings
            // without reading is dropped (EEM-S14).
            if (socket.writableLength > SLOW_BYTES) { violate(1008, 'ping flood'); return; }
            if (peer.bucket && !peer.bucket.take()) { peer.dropped += 1; if (peer.dropped > 2000) { violate(1008, 'ping flood'); return; } continue; }
            try { socket.write(Buffer.from([0x8a, 0x00])); } catch (_) {}
          } else if (fr.opcode === 0x1 || fr.opcode === 0x0) {
            if (fr.opcode === 0x1 && peer.fragParts) { violate(1002, 'new message inside a fragmented one'); return; }
            if (fr.opcode === 0x0 && !peer.fragParts) { violate(1002, 'stray continuation frame'); return; }
            if (fr.opcode === 0x1 && fr.fin) { dispatch(fr.data.toString('utf8')); continue; }
            // Fragmented text message: reassemble under the same size cap.
            if (fr.opcode === 0x1) { peer.fragParts = []; peer.fragLen = 0; }
            (peer.fragParts as Buffer[]).push(fr.data);
            // Each part is charged a fixed overhead and the part count is capped: empty continuation
            // frames would otherwise grow the array without growing fragLen (EEM-S14).
            peer.fragLen += fr.data.length + FRAG_OVERHEAD;
            if (peer.fragLen > MAX_FRAME_BYTES || (peer.fragParts as Buffer[]).length > MAX_FRAG_PARTS) { violate(1009, 'fragmented message too large'); return; }
            if (fr.fin) {
              const whole = Buffer.concat(peer.fragParts as Buffer[]).toString('utf8');
              peer.fragParts = null; peer.fragLen = 0;
              dispatch(whole);
            }
          } else if (fr.opcode === 0x2) {
            // binary is not part of the protocol: ignored
          }
        }
        // A partial frame may not sit in the buffer beyond the frame cap.
        if (peer.buf.length > MAX_FRAME_BYTES + 16) violate(1009, 'buffer overflow');
      });
      socket.on('close', () => { detachPeer(peer); release(); });
      socket.on('error', () => { detachPeer(peer); release(); });
      // On some stacks a graceful FIN on an upgraded socket surfaces as 'end'
      // with no 'close' following: treat it as a departure too.
      socket.on('end', () => { detachPeer(peer); release(); try { socket.destroy(); } catch (_) {} });
    } catch (e) {
      log.warn('ws.upgrade_error', { detail: e instanceof Error ? e.message : String(e) });
      try { socket.destroy(); } catch (_) {}
    }
  });

  function detachPeer(peer: Peer): void {
    peers.delete(peer);
    peer.alive = false;
    try {
      const sid = peer.sessionId;
      const cid = peer.clientId;
      setPeerSession(peer, null);
      if (sid && cid) {
        const s = sessions.get(sid);
        if (s) {
          // Keep client record (lastAck/role) for reconnect, drop live socket + presence.
          const rec = s.clients.get(cid);
          // Only the connection that owns the record may mark it gone: after a
          // reconnect the stale socket closes later and must not touch the live client.
          if (rec && rec.ws === peer) {
            rec.ws = null; rec.connected = false;
            const hadPresence = s.presence.delete(cid);
            for (const [ent, lock] of s.locks) {
              if (lock.clientId === cid) s.locks.delete(ent);
            }
            s.lastActive = Date.now();
            // Tell survivors: membership/presence changed (unless shutting down).
            if (!shuttingDown) {
              try { broadcastLobby(s); } catch (_) {}
              if (hadPresence) { try { broadcastPresence(s); } catch (_) {} }
            }
          }
        }
      }
    } catch (_) {}
  }

  let lastPingAt = Date.now();
  /** Periodic housekeeping: expire stale locks, unload idle empty sessions. */
  function sweep(): void {
    const now = Date.now();
    try {
      for (const s of sessions.sessions.values()) {
        // Locks: a lock is released when its holder has been silent for the TTL.
        let changed = false;
        for (const [ent, l] of s.locks) {
          const touched = Math.max(l.since, lockTouch.get(s.sessionId + '|' + l.clientId) || 0);
          if (now - touched > LOCK_TTL_MS) { s.locks.delete(ent); changed = true; }
          // A soft (automatic) lock also lapses when its holder stops EDITING,
          // presence heartbeats notwithstanding.
          else if (l.soft && now - l.since > LOCK_IDLE_MS) { s.locks.delete(ent); changed = true; }
        }
        if (changed) broadcastLocks(s);
      }
      // Sessions nobody is connected to for a while are unloaded from memory
      // (their ops, meta and snapshots stay on disk and come back on the next
      // join). A never-used empty session is forgotten entirely.
      for (const s of Array.from(sessions.sessions.values())) {
        if (connectedCount(s) > 0) continue;
        if (now - (s.lastActive || s.createdAt) < IDLE_SESSION_MS) continue;
        if (s.revision === 0 && s.clients.size === 0) { if (s.code) diskCodes.delete(s.code); sessions.close(s.sessionId); fileLog.remove(s.sessionId); }
        else { persistMeta(s); sessions.close(s.sessionId); }
        for (const k of Array.from(lockTouch.keys())) if (k.startsWith(s.sessionId + '|')) lockTouch.delete(k);
        for (const k of Array.from(liveAt.keys())) if (k.startsWith(s.sessionId + '|')) liveAt.delete(k);
      }
      // Liveness: ping everybody every PING_MS; cut off peers that have said
      // nothing for 2.5 intervals (a half-open socket otherwise lives forever).
      const pingNow = now - lastPingAt >= PING_MS;
      if (pingNow) lastPingAt = now;
      for (const p of Array.from(peers)) {
        if (p.mfUp && now - p.mfUp.at > 60000) p.mfUp = null;
        if (!p.isWs || !p.alive) continue;
        if (now - p.lastRx > PING_MS * 2.5) { detachPeer(p); p.close(); continue; }
        if (pingNow) { try { p.socket.write(Buffer.from([0x89, 0x00])); } catch (_) {} }
      }
    } catch (e) { log.warn('server.sweep_error', { detail: e instanceof Error ? e.message : String(e) }); }
  }
  const sweepTimer = setInterval(sweep, Math.min(PING_MS, 5000));
  if (sweepTimer.unref) sweepTimer.unref();

  // Autosave: every 5 min, snapshot dirty sessions (head past snapshot).
  // Complements the every-100-ops snapshot in op.submit. Broadcasts
  // snapshot.saved so clients can offer restore points in their UI.
  const autoTimer = setInterval(() => {
    try {
      for (const session of sessions.sessions.values()) {
        if (session.revision > 0 && (!session.snapshot || session.snapshot.revision < session.revision)) {
          takeSnapshot(session, 'auto');
        }
      }
    } catch (_) {}
  }, 5 * 60 * 1000);
  if (autoTimer.unref) autoTimer.unref();

  // Every accepted TCP socket, so shutdown can destroy the ones http.close()
  // waits on forever (keep-alive HTTP, half-open upgrades, slow readers).
  const rawSockets = new Set<import('net').Socket>();
  httpServer.on('connection', (s: import('net').Socket) => {
    rawSockets.add(s);
    s.once('close', () => { rawSockets.delete(s); });
  });
  let closing: Promise<void> | null = null;

  function close(): Promise<void> {
    if (closing) return closing;
    // Members hear that the server stops before their socket drops (session kept on disk).
    let told = 0;
    if (!shuttingDown) {
      for (const s of Array.from(sessions.sessions.values())) {
        for (const p of Array.from(peersOf(s.sessionId))) {
          if (!p.alive || !memberId(p, s)) continue;
          try { p.send({ v: 1, kind: 'session.closed', sessionId: s.sessionId, reason: 'server-stopping', kept: true }); told += 1; } catch (_) {}
        }
      }
    }
    shuttingDown = true;
    if (told > 0) { closing = new Promise<void>((r) => setTimeout(r, 150)).then(() => { closing = null; return closeNow(); }); return closing; }
    return closeNow();
  }
  function closeNow(): Promise<void> {
    if (closing) return closing;
    try { clearInterval(autoTimer); } catch (_) {}
    try { clearInterval(sweepTimer); } catch (_) {}
    for (const t of presenceTimers.values()) { try { clearTimeout(t); } catch (_) {} }
    presenceTimers.clear();
    try { fileLog.close(); } catch (_) {}
    for (const p of peers) { try { p.close(); } catch (_) {} }
    peers.clear();
    lockTouch.clear();
    closing = new Promise((resolve) => {
      // Not listening (never started, or already closed) is not an error here.
      try { httpServer.close(() => resolve()); } catch (_) { resolve(); }
      try { (httpServer as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); } catch (_) {}
      for (const s of Array.from(rawSockets)) { try { s.destroy(); } catch (_) {} }
      rawSockets.clear();
    });
    return closing;
  }

  return { httpServer, sessions, peers, handleMessage, broadcast, sweep, close };
}

module.exports = { createServer, parseClientFrame, encodeServerFrame, fragmentText };
