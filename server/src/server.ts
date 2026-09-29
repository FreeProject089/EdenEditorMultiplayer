'use strict';
// EEM session server: HTTP + RFC6455 WebSocket on one port. Zero dependencies.
// Transports speak the same JSON envelope (docs/PROTOCOL.md).

const http = require('http');
const crypto = require('crypto');
// `import os = require('node:os')` is forbidden (type stripping, AGENTS.md 3).
const os = require('node:os');
const log = require('./logging.ts');
const { listLobbies, versionInfo }: {
  listLobbies(sessions: Iterable<SessionState>, q?: { visibility?: 'public' | 'all'; search?: string; hideEmpty?: boolean }): PublicLobby[];
  versionInfo(eem: string, protocol: number, server: string, startedAt: number, count: number, node: string, platform: string): { server: string; protocol: number; eem: string; node: string; platform: string; uptimeSec: number; sessions: number; startedAt: string };
} = require('./discover.ts');

/** Server build version. Distinct from EEM_VERSION, which is the ADDON version
 *  the wire protocol expects: the two move independently, and the launcher
 *  shows both so a mismatch is diagnosable without a RPT. */
const SERVER_VERSION = '0.2.0';

const { SessionStore, hashPassword, publicSettings, applySettings }: {
  SessionStore: new () => SessionStoreLike;
  hashPassword(password: string, salt: string): string;
  applySettings(session: SessionState, s: SettingsInput): void;
  publicSettings(session: SessionState): {
    maxPlayers: number; hasPassword: boolean; permissions: Permissions;
    requiredMods: ModEntry[]; enforceMods: boolean;
    visibility: Visibility; title: string; topic: string;
  };
} = require('./session.ts');
const {
  PROTOCOL_VERSION, EEM_VERSION, validateEnvelope, errorFrame, OP_PERMISSION,
  sanitizeSettings, sanitizeModList, missingMods, normalizeCode, validCode
}: {
  PROTOCOL_VERSION: number;
  EEM_VERSION: string;
  validateEnvelope(msg: unknown): string | null;
  errorFrame(code: string, detail?: string): string;
  OP_PERMISSION: Record<string, keyof Permissions>;
  sanitizeSettings(input: unknown): SettingsInput;
  sanitizeModList(input: unknown): ModEntry[];
  missingMods(required: ModEntry[] | undefined, clientMods: ModEntry[] | undefined): ModEntry[];
  normalizeCode(code: unknown): string;
  validCode(code: unknown): boolean;
} = require('./protocol.ts');
const { submitOp, opsAfter }: {
  submitOp(session: SessionState, op: Op, logFn?: (sessionId: string, op: Op) => void): SubmitResult;
  opsAfter(session: SessionState, since: number): Op[];
} = require('./operations.ts');
const { buildSnapshot, validateSnapshot, snapshotList, foldToRevision, foldOps, digestState }: {
  buildSnapshot(session: SessionState, label?: string): Snapshot;
  validateSnapshot(snap: unknown, head: number): string | null;
  snapshotList(session: SessionState): { revision: number; createdAt: number; label: string; digest: string }[];
  foldToRevision(session: SessionState, rev: number): MissionState | null;
  foldOps(ops: Op[], fromRevision?: number): MissionState;
  digestState(state: MissionState): string;
} = require('./snapshots.ts');
const { updatePresence, presenceList, FANOUT_INTERVAL_MS }: {
  updatePresence(session: SessionState, clientId: string, presence: WsMessage, now?: number): { status: string };
  presenceList(session: SessionState): (PresenceEntry & { name: string; role: string })[];
  FANOUT_INTERVAL_MS: number;
} = require('./presence.ts');
const { FileLogStore }: {
  FileLogStore: new (dir?: string) => FileLogStoreLike;
} = require('./store.ts');
const { createAdmin }: {
  createAdmin(deps: AdminDeps): {
    handleAdmin(req: import('http').IncomingMessage, res: import('http').ServerResponse, url: URL): Promise<boolean>;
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
  MAIN, branchOf, validBranchName, branchList, branchOps, branchState, diffStates, revertOps, mergeStates
}: {
  MAIN: string;
  branchOf(op: Op): string;
  validBranchName(name: unknown): name is string;
  branchList(session: SessionState): {
    name: string; base: number; head: number; merged: boolean; commits: number; createdAt: number; by: string; label: string;
  }[];
  branchOps(session: SessionState, name: string): Op[];
  branchState(session: SessionState, name: string, foldOps: (ops: Op[], from?: number) => MissionState): MissionState;
  diffStates(a: MissionState, b: MissionState): import('./types.ts').StateDiff;
  revertOps(from: MissionState, to: MissionState, entityId?: string): Op[];
  mergeStates(base: MissionState, ours: MissionState, theirs: MissionState, strategy?: string): import('./types.ts').MergeResult;
  } = require('./gitops.ts');
const { activityFeed, authorStats }: {
  activityFeed(session: SessionState, limit: number, nameOf: (clientId: string) => { name: string; role: string }): unknown[];
  authorStats(session: SessionState, nameOf: (clientId: string) => { name: string; role: string }): unknown[];
} = require('./activity.ts');
import type {
  EventLogEntry, MissionState, ModEntry, Op, Permissions, PresenceEntry, PublicLobby,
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
}

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

// ---- Minimal WebSocket framing ------------------------------------------------
function wsAcceptKey(key: string): string {
  return crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
}

interface ParsedFrame { opcode: number; data: Buffer }
type ParseResult = { frame: ParsedFrame; rest: Buffer } | { error: string } | null;

// Parse ONE client frame from buffer. Returns { frame, rest } or null if incomplete.
function parseClientFrame(buf: Buffer): ParseResult {
  if (buf.length < 2) return null;
  const b0 = buf[0]; const b1 = buf[1];
  const opcode = b0 & 0x0f;
  const masked = (b1 & 0x80) !== 0;
  let len = b1 & 0x7f;
  let off = 2;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2); off = 4;
  } else if (len === 127) {
    if (buf.length < 10) return null;
    len = Number(buf.readBigUInt64BE(2)); off = 10;
  }
  if (!masked) return { error: 'unmasked-client-frame' };
  if (buf.length < off + 4 + len) return null;
  const mask = buf.slice(off, off + 4);
  const data = buf.slice(off + 4, off + 4 + len);
  for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
  return { frame: { opcode, data }, rest: buf.slice(off + 4 + len) };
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

class Peer {
  socket: SocketLike;
  isWs: boolean;
  buf: Buffer;
  clientId: string | null;
  sessionId: string | null;
  alive: boolean;

  constructor(socket: SocketLike) {
    this.socket = socket;
    this.isWs = false;
    this.buf = Buffer.alloc(0);
    this.clientId = null;
    this.sessionId = null;
    this.alive = true;
  }
  send(obj: WsMessage): void {
    if (!this.alive) return;
    try {
      if (this.isWs) this.sendFrame(encodeServerFrame(JSON.stringify(obj)));
    } catch (_) {}
  }
  /** Write a pre-encoded frame (broadcast path encodes once for all peers). */
  sendFrame(frame: Buffer): void {
    if (!this.alive) return;
    try {
      if (this.isWs) this.socket.write(frame);
    } catch (_) {}
  }
  close(): void { this.alive = false; try { this.socket.destroy(); } catch (_) {} }
}

export interface ServerOpts {
  port?: number;
  dataDir?: string;
  adminToken?: string;
}

// ---- Server -------------------------------------------------------------------
function createServer(opts?: ServerOpts): {
  httpServer: import('http').Server;
  sessions: SessionStoreLike;
  peers: Set<Peer>;
  handleMessage: (peer: Peer, msg: any, sessionsMap: SessionStoreLike) => void;
  broadcast: (session: SessionState, obj: WsMessage, exceptPeer: Peer | null) => void;
  close: () => Promise<void>;
} {
  opts = opts || {};
  const port = opts.port || 0;
  const sessions = new SessionStore();
  const fileLog = new FileLogStore(opts.dataDir);
  const peers = new Set<Peer>();
  let shuttingDown = false;

  // ---- Event log (in-memory ring, exposed via web admin API) ----
  const eventLog: EventLogEntry[] = [];
  let eventSeq = 0;
  function logEvent(kind: string, msg: string, sessionId: string, clientId: string | null): void {
    eventSeq += 1;
    eventLog.push({ seq: eventSeq, t: Date.now(), kind, msg: String(msg || ''), sessionId: sessionId || '', clientId: clientId || '' });
    if (eventLog.length > 300) eventLog.splice(0, eventLog.length - 300);
  }

  function saveSnapshots(session: SessionState): void {
    fileLog.saveSnapshots(session.sessionId, session.snapshots || []);
  }

  // Build + persist + announce a snapshot. Single choke point for all
  // snapshot creation (100-op rule, autosave timer, manual, test flow).
  /**
   * Build a snapshot (fold op log), persist it, announce it
   * (snapshot.saved to all members) and log the event.
   * Single choke point for all snapshot creation paths. */
  function takeSnapshot(session: SessionState, label?: string): Snapshot {
    const snap = buildSnapshot(session, label);
    saveSnapshots(session);
    broadcast(session, { v: 1, kind: 'snapshot.saved', sessionId: session.sessionId, revision: snap.revision, label: snap.label, digest: snap.digest }, null);
    logEvent('snapshot', `rev ${snap.revision} (${snap.label}) digest ${snap.digest}`, session.sessionId, '');
    return snap;
  }

  function broadcastLobby(session: SessionState): void {
    broadcast(session, publicLobbyState(session), null);
  }

  // Apply creation settings (password/maxPlayers/permissions/mods) to a new
  // or still-empty session. Never touches a session that already has members.
  function applyCreateSettings(session: SessionState, msg: any): void {
    const s = sanitizeSettings(Object.assign(
      {},
      (typeof msg.password === 'string' || Number.isInteger(msg.maxPlayers)) ?
        { password: msg.password, maxPlayers: msg.maxPlayers } : {},
      msg.settings || {}
    ));
    applySettings(session, s);
  }

  /**
   * Sanitized public representation of a session for lobby.state
   * broadcasts. No password material, ever. */
  function extendedSessionState(session: SessionState, clientId: string, ops: Op[], missing: ModEntry[]): WsMessage {
    const armaVersions: string[] = [];
    for (const c of session.clients.values()) {
      if (c.armaVersion && !armaVersions.includes(c.armaVersion)) armaVersions.push(c.armaVersion);
    }
    return {
      v: 1, kind: 'session.state', sessionId: session.sessionId, revision: session.revision,
      snapshot: session.snapshot, ops,
      clients: Array.from(session.clients.entries()).map(([id, c]) => ({
        clientId: id, name: c.name, role: c.role, ready: !!c.ready, connected: !!c.connected
      })),
      hostId: session.hostId,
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
      you: { clientId, role: roleOf(session, clientId) }
    };
  }

  /**
   * Broadcast obj to every alive peer in session (except exceptPeer).
   * Serializes once via JSON.stringify + encodeServerFrame then shares
   * the Buffer across all recipients. */
  function broadcast(session: SessionState, obj: WsMessage, exceptPeer: Peer | null): void {
    // Serialize once: N peers used to mean N JSON.stringify + N frame allocs.
    let frame: Buffer | null = null;
    for (const peer of peers) {
      if (peer === exceptPeer) continue;
      if (peer.sessionId === session.sessionId && peer.alive) {
        if (!frame) frame = encodeServerFrame(JSON.stringify(obj));
        peer.sendFrame(frame);
      }
    }
  }

  /** Branch-scoped broadcast (Phase 12): only peers currently editing `branch`
   *  receive the frame. Clients on another branch must not see it. */
  function broadcastBranch(session: SessionState, obj: WsMessage, branch: string, exceptPeer: Peer | null): void {
    let frame: Buffer | null = null;
    for (const peer of peers) {
      if (peer === exceptPeer) continue;
      if (peer.sessionId !== session.sessionId || !peer.alive) continue;
      const rec = peer.clientId ? session.clients.get(peer.clientId) : null;
      const pb = (rec && rec.branch) || MAIN;
      if (pb !== branch) continue;
      if (!frame) frame = encodeServerFrame(JSON.stringify(obj));
      peer.sendFrame(frame);
    }
  }

  /** Which branch a client is currently on (defaults to main). */

  // Server -> launcher events. One consumer, polled, so this is the entire
  // transport. Trimmed rather than grown: 32 is far more than a person asks
  // for in a session, and an unbounded array behind a poll is a slow leak.
  let uiEventSeq = 0;
  const uiEvents: { seq: number; at: number; view: string; sessionId: string }[] = [];

  function branchOfClient(session: SessionState, clientId: string | null): string {
    if (!clientId) return MAIN;
    const rec = session.clients.get(clientId);
    return (rec && rec.branch) || MAIN;
  }

  function sessionStateFor(session: SessionState, since: number): { ops: Op[]; needsResync: boolean } {
    const ops = opsAfter(session, since);
    const needsResync = since < session.compactedBefore;
    return { ops, needsResync };
  }

  /**
   * Handle one incoming wire message for peer. Runtime-validated
   * (validateEnvelope + per-kind guards); intentionally typed as
   * `any` for the JSON.parse site. */
  function handleMessage(peer: Peer, msg: any, sessionsMap: SessionStoreLike): void {
    const bad = validateEnvelope(msg);
    if (bad) { peer.send({ v: 1, kind: 'error', code: bad }); return; }
    // Adopt a clientId from any message that carries one, before the switch.
    //
    // A client that is connected but not in a session has no identity at all:
    // peer.clientId is set when it joins, and joining is exactly what it has not
    // done. The listen-mode session.list is the message that carries the id, and
    // it arrives here, so taking it makes a listening client addressable - which
    // is the whole precondition for the browser being able to place it.
    //
    // It only ever fills an empty slot. A client that is already known cannot
    // rename itself, so a forged id on an established connection changes nothing.
    if (!peer.clientId && typeof msg.clientId === 'string' && msg.clientId) {
      peer.clientId = msg.clientId.slice(0, 64);
      dbg('peer adopted clientId ' + peer.clientId);
    }
    // Liveness heartbeat for lobby presence/capacity accounting.
    try {
      if (peer.clientId && peer.sessionId) {
        const s = sessionsMap.get(peer.sessionId);
        const rec = s && s.clients.get(peer.clientId);
        if (rec) { rec.lastSeen = Date.now(); rec.connected = true; }
      }
    } catch (_) {}

    switch (msg.kind) {
      case 'ping': peer.send({ v: 1, kind: 'pong' }); break;

      case 'session.create':
      case 'session.join': {
        const clientId = String(msg.clientId || '');
        if (!clientId) { peer.send({ v: 1, kind: 'error', code: 'join-missing-ids' }); break; }
        if (msg.kind === 'session.create' && !msg.sessionId && !msg.code) {
          msg.sessionId = 'sess_' + crypto.randomBytes(4).toString('hex');
        }
        const chk = checkJoin(sessionsMap, msg);
        if (!chk.ok) {
          const err: WsMessage = { v: 1, kind: 'error', code: chk.code, detail: chk.detail || '' };
          if (chk.missing) err.missing = chk.missing;
          peer.send(err);
          logEvent('join-denied', `${chk.code} (${chk.detail || ''})`, chk.session ? chk.session.sessionId : (msg.sessionId || msg.code || ''), clientId);
          break;
        }
        let session: SessionState | null = chk.session;
        if (chk.isNew) {
          if (msg.kind !== 'session.create' && sessionsMap.get(chk.sessionId)) {
            // (defensive; checkJoin returns existing sessions, so this is create-vs-join racing)
            session = sessionsMap.get(chk.sessionId) || null;
          } else if (!session) {
            session = sessionsMap.getOrCreate(chk.sessionId);
            // Implicit create carries optional settings (password/maxPlayers/settings).
            applyCreateSettings(session, msg);
            sessionsMap.assignCode(session);
            logEvent('session-create', `code ${session.code}`, session.sessionId, clientId);
          }
        }
        if (msg.kind === 'session.create' && session!.clients.size > 0 && !session!.clients.has(clientId)) {
          peer.send({ v: 1, kind: 'error', code: 'session-exists', detail: 'use session.join' });
          break;
        }
        // Restore from disk on first touch (ops + snapshot ring).
        if (session!.revision === 0 && session!.ops.length === 0) {
          const logged = fileLog.load(session!.sessionId);
          for (const op of logged) {
            if (op && op.operationId && !session!.opIds.has(op.operationId)) {
              session!.ops.push(op);
              session!.opIds.add(op.operationId);
              session!.opIdToRev.set(op.operationId, op.revision);
              session!.entityHead[op.entityId] = Math.max(session!.entityHead[op.entityId] || 0, op.revision);
              session!.revision = Math.max(session!.revision, op.revision);
            }
          }
          if ((!session!.snapshots || session!.snapshots.length === 0)) {
            const snaps = fileLog.loadSnapshots(session!.sessionId);
            if (snaps.length) {
              session!.snapshots = snaps.slice(-10);
              session!.snapshot = session!.snapshots[session!.snapshots.length - 1];
            }
          }
        }
        const sess: SessionState = session!;
        const prev = sess.clients.get(clientId);
        const firstJoin = sess.clients.size === 0 || !sess.hostId;
        let role = 'editor';
        if (firstJoin) role = 'host';
        else if (prev) role = prev.role;
        else if (msg.role === 'editor' || msg.role === 'viewer') role = msg.role;
        const name = typeof msg.name === 'string' && msg.name.length > 0 ? msg.name.slice(0, 48) : (prev ? prev.name : 'anon');
        sessionsMap.join(sess, clientId, {
          ws: peer, name, role: role as Role,
          ready: prev ? !!prev.ready : false,
          connected: true, lastSeen: Date.now(),
          lastAck: prev ? prev.lastAck : 0,
          eemVersion: typeof msg.eemVersion === 'string' ? msg.eemVersion.slice(0, 16) : (prev ? prev.eemVersion : ''),
          armaVersion: typeof msg.armaVersion === 'string' ? msg.armaVersion.slice(0, 32) : (prev ? prev.armaVersion : ''),
          mods: chk.mods
        });
        peer.clientId = clientId; peer.sessionId = sess.sessionId;
        if (msg.kind === 'session.create') {
          peer.send({ v: 1, kind: 'session.created', sessionId: sess.sessionId, code: sess.code });
        }
        logEvent(firstJoin ? 'join-host' : 'join', `${name} as ${role}`, sess.sessionId, clientId);
        const since = Number.isInteger(msg.since) ? msg.since : 0;
        if (!sess.snapshot && sess.ops.length > 0) buildSnapshot(sess);
        // Incremental tail starts after both the client's watermark AND the
        // snapshot (ops at/under the snapshot are already folded into it).
        const floor = sess.snapshot ? Math.max(since, sess.snapshot.revision) : since;
        const { ops, needsResync } = sessionStateFor(sess, floor);
        if (needsResync) {
          peer.send({ v: 1, kind: 'resync.required', sessionId: sess.sessionId, head: sess.revision });
          peer.send({ v: 1, kind: 'snapshot.state', sessionId: sess.sessionId, revision: sess.revision, snapshot: sess.snapshot });
          broadcastLobby(sess);
          break;
        }
        peer.send(extendedSessionState(sess, clientId, ops, chk.missing || []));
        broadcastLobby(sess);
        break;
      }

      case 'session.list': {
        peer.send({
          v: 1, kind: 'session.list',
          sessions: Array.from(sessionsMap.sessions.values()).map((s) => ({
            sessionId: s.sessionId,
            players: connectedCount(s),
            maxPlayers: s.settings.maxPlayers,
            hasPassword: !!s.settings.password,
            revision: s.revision,
            createdAt: s.createdAt
          }))
        });
        break;
      }

      case 'session.close': {
        const session = sessionsMap.get(peer.sessionId || '');
        if (!session || !peer.clientId) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        if (roleOf(session, peer.clientId) !== 'host') { peer.send({ v: 1, kind: 'error', code: 'role-denied', detail: 'host only' }); break; }
        logEvent('session-close', `by ${peer.clientId}`, session.sessionId, peer.clientId);
        broadcast(session, { v: 1, kind: 'session.closed', sessionId: session.sessionId, reason: 'host closed the session' }, null);
        for (const p of peers) {
          if (p.sessionId === session.sessionId) { try { p.close(); } catch (_) {} }
        }
        sessionsMap.close(session.sessionId);
        break;
      }

      case 'session.leave': {
        const s = sessionsMap.get(msg.sessionId || peer.sessionId || '');
        if (s && peer.clientId) {
          sessionsMap.leave(s, peer.clientId);
          broadcastLobby(s);
        }
        peer.sessionId = null;
        break;
      }

      case 'op.submit': {
        const session = sessionsMap.get(msg.op && msg.op.sessionId);
        if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        // Authoritative attribution: a missing op.clientId defaults to the
        // sender's connection identity instead of failing validation.
        if (msg.op && !msg.op.clientId) msg.op.clientId = peer.clientId;
        // Branch attribution (Phase 12): an op without a branch lands on the
        // sender's current branch, never on an arbitrary client-supplied one.
        const meRec = peer.clientId ? session.clients.get(peer.clientId) : null;
        const wantBranch = (msg.op && typeof msg.op.branch === 'string' && msg.op.branch)
          ? msg.op.branch
          : (meRec && meRec.branch) || MAIN;
        if (!session.branches.has(wantBranch)) {
          peer.send({ v: 1, kind: 'error', code: 'unknown-branch', detail: wantBranch });
          break;
        }
        if (msg.op) msg.op.branch = wantBranch;
        const need = OP_PERMISSION[(msg.op && msg.op.type) || ''] || 'edit';
        if (!canDo(session, peer.clientId, need)) {
          peer.send({ v: 1, kind: 'error', code: 'op-denied', detail: `role ${roleOf(session, peer.clientId)} lacks ${need}` });
          logEvent('op-denied', `${need} for ${roleOf(session, peer.clientId)}`, session.sessionId, peer.clientId);
          break;
        }
        const res = submitOp(session, msg.op, (sid, op) => fileLog.append(sid, op));
        if (res.status === 'invalid') { peer.send({ v: 1, kind: 'error', code: res.reason }); break; }
        if (res.status === 'duplicate') {
          peer.send({ v: 1, kind: 'op.ack', operationId: msg.op.operationId, revision: res.revision, duplicate: true });
          break;
        }
        const stamped = res.op;
        const clientRec = session.clients.get(stamped.clientId);
        if (clientRec) clientRec.lastAck = stamped.revision;
        // NOTE: the branch head ref and the dense per-branch seq are advanced
        // inside submitOp (the single authority choke point).
        peer.send({ v: 1, kind: 'op.ack', operationId: stamped.operationId, revision: stamped.revision, seq: stamped.seq, branch: wantBranch });
        // Delivery is branch-scoped: peers on other branches must not see it.
        broadcastBranch(session, { v: 1, kind: 'op.broadcast', op: stamped }, wantBranch, null);
        if (session.ops.length % 100 === 0) takeSnapshot(session, 'auto');
        break;
      }

      // ---- Phase 12: git-like history (diff / revert / branches / merge) ----

      case 'branch.list': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        const you = peer.clientId ? session.clients.get(peer.clientId) : null;
        peer.send({
          v: 1, kind: 'branch.list', sessionId: session.sessionId,
          branches: branchList(session), current: (you && you.branch) || MAIN
        });
        break;
      }

      case 'branch.create': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        if (!canDo(session, peer.clientId, 'edit')) {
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
        // Fork from main's current head (or an explicit revision on main).
        const mainHead = (session.branches.get(MAIN) || { head: 0 }).head;
        let from = mainHead;
        if (Number.isInteger(msg.from)) {
          from = msg.from as number;
          if (from < 0 || from > session.revision) {
            peer.send({ v: 1, kind: 'error', code: 'bad-revision', detail: String(msg.from) });
            break;
          }
        }
        const b = {
          name: msg.name as string, base: from, head: from, seq: 0, merged: false,
          createdAt: Date.now(), by: peer.clientId || '',
          label: typeof msg.label === 'string' ? msg.label.slice(0, 80) : ''
        };
        session.branches.set(b.name, b);
        logEvent('branch-create', `${b.name} from ${b.base}`, session.sessionId, peer.clientId);
        peer.send({
          v: 1, kind: 'branch.state', sessionId: session.sessionId, branch: b.name,
          state: branchState(session, b.name, foldOps), base: b.base, revision: b.head, seq: 0, created: true
        });
        broadcast(session, { v: 1, kind: 'branch.list', sessionId: session.sessionId, branches: branchList(session), current: branchOfClient(session, peer.clientId) }, peer);
        break;
      }

      case 'branch.switch': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        const name = typeof msg.name === 'string' ? msg.name : '';
        if (!session.branches.has(name)) {
          peer.send({ v: 1, kind: 'error', code: 'unknown-branch', detail: name });
          break;
        }
        const rec = peer.clientId ? session.clients.get(peer.clientId) : null;
        if (!rec) { peer.send({ v: 1, kind: 'error', code: 'not-joined' }); break; }
        rec.branch = name;
        // Hand the switcher that branch's whole folded state: it is switching
        // away from whatever it was on, so a tail replay would be wrong.
        const br = session.branches.get(name)!;
        const st = branchState(session, name, foldOps);
        peer.send({
          v: 1, kind: 'branch.state', sessionId: session.sessionId, branch: name,
          state: st, base: br.base, revision: br.head, seq: br.seq, switched: true
        });
        logEvent('branch-switch', `${peer.clientId} -> ${name}`, session.sessionId, peer.clientId);
        broadcast(session, { v: 1, kind: 'branch.list', sessionId: session.sessionId, branches: branchList(session), current: branchOfClient(session, peer.clientId) }, null);
        break;
      }

      case 'branch.delete': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        const name = typeof msg.name === 'string' ? msg.name : '';
        if (name === MAIN) { peer.send({ v: 1, kind: 'error', code: 'cannot-delete-main' }); break; }
        if (!session.branches.has(name)) { peer.send({ v: 1, kind: 'error', code: 'unknown-branch', detail: name }); break; }
        if (!isPrivileged(session, peer.clientId) && !session.branches.get(name)!.by) {
          peer.send({ v: 1, kind: 'error', code: 'role-denied', detail: 'only the author or host/admin can delete' });
          break;
        }
        // Clients sitting on the deleted branch fall back to main.
        for (const c of session.clients.values()) if (c.branch === name) c.branch = MAIN;
        session.branches.delete(name);
        logEvent('branch-delete', name, session.sessionId, peer.clientId);
        broadcast(session, { v: 1, kind: 'branch.list', sessionId: session.sessionId, branches: branchList(session), current: MAIN }, null);
        break;
      }

      case 'branch.merge': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        if (!isPrivileged(session, peer.clientId)) {
          peer.send({ v: 1, kind: 'error', code: 'role-denied', detail: 'merging is host/admin only' });
          break;
        }
        const name = typeof msg.name === 'string' ? msg.name : '';
        const br = session.branches.get(name);
        if (!br) { peer.send({ v: 1, kind: 'error', code: 'unknown-branch', detail: name }); break; }
        if (br.merged) { peer.send({ v: 1, kind: 'error', code: 'already-merged', detail: name }); break; }
        const strategy = msg.strategy === 'theirs' || msg.strategy === 'fail' ? msg.strategy : 'ours';

        // Three-way merge at the state level: base = the fork point,
        // ours = main now, theirs = the branch as it stands.
        const prefix = session.ops.filter((o) => branchOf(o) === MAIN && o.revision <= br.base);
        const baseState = foldOps(prefix, 0);
        const oursState = foldOps(session.ops.filter((o) => branchOf(o) === MAIN), 0);
        const theirsState = foldOps(prefix.concat(branchOps(session, name)), 0);
        const mr = mergeStates(baseState, oursState, theirsState, strategy);
        if (strategy === 'fail' && mr.conflicts.length) {
          peer.send({
            v: 1, kind: 'branch.mergeFailed', sessionId: session.sessionId, branch: name,
            conflicts: mr.conflicts, conflictedEntities: mr.conflictedEntities
          });
          logEvent('branch-merge', `${name} FAILED: ${mr.conflicts.length} conflicts`, session.sessionId, peer.clientId);
          break;
        }
        // Replay main -> merged state as fresh main revisions. Append-only:
        // the log is never rewritten and the branch's own ops stay put.
        const replay = revertOps(oursState, mr.state);
        const applied: Op[] = [];
        for (const op of replay) {
          op.sessionId = session.sessionId;
          op.branch = MAIN;
          if (typeof msg.clientId === 'string' && msg.clientId) op.clientId = msg.clientId;
          const r = submitOp(session, op, (sid, o) => fileLog.append(sid, o));
          if (r.status === 'applied') applied.push(r.op);
        }
        // submitOp already advanced main's head ref and seq for these.
        br.merged = true;
        logEvent('branch-merge', `${name} -> main: ${applied.length} op(s), ${mr.conflicts.length} conflict(s)`, session.sessionId, peer.clientId);

        // The merged content is main's now, so every branch peer's state is
        // covered by the main snapshot below — no per-branch fan-out needed.
        broadcast(session, {
          v: 1, kind: 'branch.merged', sessionId: session.sessionId, branch: name,
          applied: applied.length, conflicts: mr.conflicts, conflictedEntities: mr.conflictedEntities
        }, null);
        for (const o of applied) broadcastBranch(session, { v: 1, kind: 'op.broadcast', op: o }, MAIN, null);
        broadcast(session, {
          v: 1, kind: 'branch.list', sessionId: session.sessionId,
          branches: branchList(session), current: MAIN
        }, null);
        break;
      }

      case 'diff.get': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        const to = Number.isInteger(msg.to) ? msg.to as number : session.revision;
        const from = Number.isInteger(msg.from) ? msg.from as number : 0;
        if (from < 0 || to < 0 || to > session.revision) {
          peer.send({ v: 1, kind: 'error', code: 'bad-revision', detail: `${from}..${to}` });
          break;
        }
        const a = foldToRevision(session, from);
        const b = foldToRevision(session, to);
        if (!a || !b) {
          peer.send({ v: 1, kind: 'error', code: 'resync-required', detail: 'revision predates retained history' });
          break;
        }
        const d = diffStates(a, b);
        peer.send({ v: 1, kind: 'diff.state', sessionId: session.sessionId, from, to, diff: d });
        break;
      }

      case 'session.revert': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        if (!canDo(session, peer.clientId, 'restore')) {
          peer.send({ v: 1, kind: 'error', code: 'op-denied', detail: 'revert needs the restore permission' });
          break;
        }
        const to = Number.isInteger(msg.to) ? msg.to as number : 0;
        if (to < 0 || to > session.revision) {
          peer.send({ v: 1, kind: 'error', code: 'bad-revision', detail: String(to) });
          break;
        }
        const head = foldToRevision(session, session.revision);
        const target = foldToRevision(session, to);
        if (!head || !target) {
          peer.send({ v: 1, kind: 'error', code: 'resync-required', detail: 'revision predates retained history' });
          break;
        }
        const me = peer.clientId ? session.clients.get(peer.clientId) : null;
        const onBranch = (me && me.branch) || MAIN;
        const ops = revertOps(head, target);
        const applied: Op[] = [];
        for (const op of ops) {
          op.sessionId = session.sessionId;
          op.branch = onBranch;
          if (typeof msg.clientId === 'string' && msg.clientId) op.clientId = msg.clientId;
          const r = submitOp(session, op, (sid, o) => fileLog.append(sid, o));
          if (r.status === 'applied') applied.push(r.op);
        }
        // submitOp already advanced this branch's head ref and seq.
        logEvent('revert', `to rev ${to}: ${applied.length} op(s)`, session.sessionId, peer.clientId);
        peer.send({ v: 1, kind: 'revert.done', sessionId: session.sessionId, to, applied: applied.length, branch: onBranch });
        // unlike op.submit, the requester did NOT apply these locally (the
        // server synthesised them), so the sender is NOT excluded here.
        for (const o of applied) broadcastBranch(session, { v: 1, kind: 'op.broadcast', op: o }, onBranch, null);
        break;
      }

      case 'sync.request': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        const since = Number.isInteger(msg.since) ? msg.since : 0;
        const { ops, needsResync } = sessionStateFor(session, since);
        if (needsResync) { peer.send({ v: 1, kind: 'resync.required', sessionId: session.sessionId, head: session.revision }); break; }
        // Storm dampening: huge catch-up ranges go through snapshot instead of
        // replay (ENGINE-OBSERVED 2026-09-27: park→request→replay amplification).
        if (ops.length > 200) { peer.send({ v: 1, kind: 'resync.required', sessionId: session.sessionId, head: session.revision }); break; }
        for (const op of ops) peer.send({ v: 1, kind: 'op.broadcast', op });
        break;
      }

      case 'snapshot.request': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        const snap = session.snapshot || buildSnapshot(session);
        const err = validateSnapshot(snap, session.revision);
        if (err) { peer.send({ v: 1, kind: 'error', code: err }); break; }
        peer.send({ v: 1, kind: 'snapshot.state', sessionId: session.sessionId, revision: session.revision, snapshot: snap });
        const { ops } = sessionStateFor(session, snap.revision);
        for (const op of ops) peer.send({ v: 1, kind: 'op.broadcast', op });
        break;
      }

      case 'snapshot.create': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        if (!canDo(session, peer.clientId, 'save')) { peer.send({ v: 1, kind: 'error', code: 'op-denied', detail: 'save' }); break; }
        const label = typeof msg.label === 'string' ? msg.label.slice(0, 80) : 'manual';
        const snap = buildSnapshot(session, label);
        broadcast(session, { v: 1, kind: 'snapshot.saved', sessionId: session.sessionId, revision: snap.revision, label: snap.label, digest: snap.digest }, null);
        break;
      }

      case 'client.join': {
        // "Put this Eden client into that session", asked by the launcher or
        // anything else that is not a websocket.
        //
        // This is the message that makes the web interface the front door. Eden
        // has no webview, so the browser holds the session list, the branch list
        // and the activity feed - but a client still has to JOIN the session
        // from inside the game, because that is where collect3DENHistory and the
        // 3DEN world live. So the browser decides and the addon obeys.
        //
        // Routed by clientId, not by sessionId, because that is the only thing
        // a client has before it is in a session: peer.sessionId is null for one
        // that is connected and browsing. Sending the join to the session
        // instead would reach nobody at all - the whole set of clients is, by
        // definition, the set that is not in it.
        //
        // admin-gated: it puts an arbitrary client into an arbitrary session.
        const want = typeof msg.clientId === 'string' ? msg.clientId : '';
        const code = typeof msg.code === 'string' ? msg.code : '';
        const target = want || (peer.clientId || '');
        if (!target) { peer.send({ v: 1, kind: 'error', code: 'join-missing-ids' }); break; }
        let found: import('./types.ts').PeerLike | null = null;
        for (const p of peers) {
          if (p && p.clientId === target) { found = p; break; }
        }
        if (!found) {
          peer.send({ v: 1, kind: 'error', code: 'unknown-client', detail: target });
          logEvent('client-join', 'no such client ' + target, '', target);
          break;
        }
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
        const s2 = chk2.session!;
        // `via: 'server'` rather than letting the client send its own clientId:
        // the peer it was found on is the one that must join, or the session
        // ends up with a client that is not attached to the connection.
        found.send({
          v: 1, kind: 'join.request',
          sessionId: s2.sessionId, code: s2.code || '',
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
        // polling, and a launcher serves one machine; adding a handshake to
        // route it would be a protocol change for a case that is one window on
        // one desktop.
        const s2 = sessionsMap.get(msg.sessionId || peer.sessionId || '');
        const view = typeof msg.view === 'string' && /^[a-z0-9_-]{1,24}$/.test(msg.view) ? msg.view : 'git';
        uiEvents.push({ seq: ++uiEventSeq, at: Date.now(), view, sessionId: (s2 && s2.sessionId) || '' });
        if (uiEvents.length > 32) uiEvents.splice(0, uiEvents.length - 32);
        logEvent('ui-open', view, (s2 && s2.sessionId) || '', peer.clientId);
        peer.send({ v: 1, kind: 'ui.opened', view, sessionId: (s2 && s2.sessionId) || '' });
        break;
      }

      case 'lobby.list': {
        // Discovery for the Eden "Join" tab. Answered to the REQUESTING client
        // only, and deliberately without any join code: the code is the only
        // credential a private lobby has, so putting it in a list that every
        // client can pull would make the password decorative.
        //
        // No session is required: a player who has not joined anything yet has
        // no session, and that is exactly the state the Join tab is for. So
        // unlike branch.list / snapshot.list, this case does NOT look up a
        // session first.
        const q: { visibility?: 'public' | 'all'; search?: string; hideEmpty?: boolean } = {};
        if (typeof msg.search === 'string') q.search = msg.search.slice(0, 64);
        peer.send({
          v: 1,
          kind: 'lobby.list',
          lobbies: listLobbies(sessionsMap.sessions.values(), q),
          at: Date.now()
        });
        log.info('lobby.requested', { clientId: peer.clientId || '', search: !!q.search });
        break;
      }

      case 'lobby.join': {
        // Join from the Eden dialog. Two ways in, with DIFFERENT rules, and
        // the difference is the whole point:
        //
        //   by CODE     -- the full path. Password is checked.
        //   by sessionId-- only for a PUBLIC lobby that has NO password.
        //
        // The second case exists because the discovery list deliberately does
        // not publish join codes: publishing them would make the password
        // decorative. So a client that clicked a row in the list has no code,
        // and refusing it would mean "public lobby" cannot be joined from the
        // list at all. What may be joined by id is exactly what a code is not
        // protecting: public and password-free. A private or password-bearing
        // lobby is refused here with a code that tells the user to use the code
        // box, so the failure is actionable instead of a generic rejection.
        const byCode = normalizeCode(msg.code || '');
        const byId = typeof msg.sessionId === 'string' ? msg.sessionId.slice(0, 64) : '';
        if (!byCode && !byId) {
          peer.send({ v: 1, kind: 'lobby.joined', ok: false, code: 'join-missing-ids', detail: 'need a code or a sessionId' });
          break;
        }

        const target = byCode
          ? (validCode(byCode) ? sessionsMap.getByCode(byCode) : null)
          : (sessionsMap.get(byId) || null);

        if (!target) {
          peer.send({
            v: 1, kind: 'lobby.joined', ok: false,
            code: byCode ? 'unknown-code' : 'unknown-session',
            detail: byCode ? 'no lobby with that code' : 'no such session'
          });
          break;
        }

        if (!byCode) {
          // Id-only join: only for a lobby a code was never protecting.
          if (target.settings.password) {
            peer.send({
              v: 1, kind: 'lobby.joined', ok: false, code: 'code-required',
              detail: 'this lobby has a password: use the code box in the JOIN tab'
            });
            break;
          }
          if (target.settings.visibility !== 'public') {
            peer.send({
              v: 1, kind: 'lobby.joined', ok: false, code: 'code-required',
              detail: 'this lobby is private: use the code box in the JOIN tab'
            });
            break;
          }
        }

        const chk = checkJoin(sessionsMap, {
          v: 1, kind: 'lobby.join', code: byCode, sessionId: byId,
          password: msg.password,
          eemVersion: msg.eemVersion, mods: msg.mods, clientId: msg.clientId
        } as unknown as WsMessage);
        if (!chk.ok) {
          peer.send({ v: 1, kind: 'lobby.joined', ok: false, code: chk.code, detail: chk.detail });
          break;
        }
        const got = chk.session;
        if (!got) {
          peer.send({ v: 1, kind: 'lobby.joined', ok: false, code: 'unknown-session', detail: 'session vanished' });
          break;
        }
        const clientId = typeof msg.clientId === 'string' && msg.clientId ? msg.clientId : (peer.clientId || ('cli_' + crypto.randomBytes(8).toString('hex')));
        sessionsMap.join(got, clientId, {
          name: typeof msg.name === 'string' ? msg.name.slice(0, 48) : 'player',
          mods: chk.mods,
          eemVersion: typeof msg.eemVersion === 'string' ? msg.eemVersion : '',
          armaVersion: typeof msg.armaVersion === 'string' ? msg.armaVersion : ''
        });
        peer.sessionId = got.sessionId;
        peer.clientId = clientId;
        peer.send({
          v: 1, kind: 'lobby.joined', ok: true, sessionId: got.sessionId,
          code: got.code || '', revision: got.revision, isNew: false,
          via: byCode ? 'code' : 'list', missing: chk.missing || []
        });
        log.info('lobby.joined', { sessionId: got.sessionId, clientId, via: byCode ? 'code' : 'list' });
        break;
      }

      case 'lobby.create': {
        // Host from the Eden dialog. Settings go through the same sanitizer and
        // the same applySettings as every other path, so `visibility` and
        // `password` cannot behave differently here.
        const sessionId = typeof msg.sessionId === 'string' && msg.sessionId
          ? msg.sessionId.slice(0, 64)
          : 'sess_' + crypto.randomBytes(4).toString('hex');
        const created = sessionsMap.getOrCreate(sessionId);
        const clientId = typeof msg.clientId === 'string' && msg.clientId ? msg.clientId : (peer.clientId || ('cli_' + crypto.randomBytes(8).toString('hex')));
        sessionsMap.join(created, clientId, {
          name: typeof msg.name === 'string' ? msg.name.slice(0, 48) : 'host',
          role: 'host',
          eemVersion: typeof msg.eemVersion === 'string' ? msg.eemVersion : ''
        });
        created.hostId = clientId;
        applySettings(created, sanitizeSettings(msg.settings || {}));
        if (!created.code) sessionsMap.assignCode(created);
        peer.sessionId = created.sessionId;
        peer.clientId = clientId;
        peer.send({
          v: 1, kind: 'lobby.created', ok: true, sessionId: created.sessionId,
          code: created.code, revision: created.revision
        });
        log.info('lobby.created', {
          sessionId: created.sessionId, clientId,
          visibility: created.settings.visibility, hasPassword: !!created.settings.password
        });
        break;
      }

      case 'snapshot.list': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        if (!session.snapshot) buildSnapshot(session);
        peer.send({ v: 1, kind: 'snapshot.list', sessionId: session.sessionId, snapshots: snapshotList(session) });
        break;
      }

      case 'snapshot.restore': {
        // Manual restore point delivery: client wipes + rebuilds (explicit,
        // user-confirmed on the Eden side). Server just ships the snapshot.
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        if (!canDo(session, peer.clientId, 'restore')) { peer.send({ v: 1, kind: 'error', code: 'op-denied', detail: 'restore' }); break; }
        const want = Number.isInteger(msg.revision) ? msg.revision : (session.snapshot && session.snapshot.revision);
        const snap = (session.snapshots || []).find((s) => s.revision === want) || session.snapshot;
        if (!snap) { peer.send({ v: 1, kind: 'error', code: 'no-snapshot' }); break; }
        peer.send({ v: 1, kind: 'snapshot.state', sessionId: session.sessionId, revision: session.revision, snapshot: snap, restore: true });
        break;
      }

      case 'sync.verify': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        const rev = Number.isInteger(msg.revision) ? msg.revision : -1;
        const state = foldToRevision(session, rev);
        if (!state) { peer.send({ v: 1, kind: 'resync.required', sessionId: session.sessionId, head: session.revision }); break; }
        const expected = digestState(state);
        if (expected === msg.digest) {
          peer.send({ v: 1, kind: 'sync.ok', sessionId: session.sessionId, revision: rev });
        } else {
          peer.send({ v: 1, kind: 'sync.mismatch', sessionId: session.sessionId, revision: rev, expected });
        }
        break;
      }

      case 'lobby.update': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session || !peer.clientId || !session.clients.has(peer.clientId)) {
          peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break;
        }
        const rec = session.clients.get(peer.clientId);
        if (typeof msg.ready === 'boolean') rec!.ready = msg.ready;
        if (typeof msg.name === 'string' && msg.name.length > 0) rec!.name = msg.name.slice(0, 48);
        rec!.lastSeen = Date.now();
        broadcastLobby(session);
        break;
      }

      case 'lobby.settings': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session || !peer.clientId) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        if (!isPrivileged(session, peer.clientId)) { peer.send({ v: 1, kind: 'error', code: 'lobby-denied', detail: 'host/admin only' }); break; }
        const s = sanitizeSettings(msg.settings || msg);
    applySettings(session, s);
        logEvent('lobby-settings', `by ${peer.clientId}`, session.sessionId, peer.clientId);
        broadcastLobby(session);
        break;
      }

      case 'lobby.role': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session || !peer.clientId) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        const target = String(msg.clientId || '');
        const denied = checkRoleChange(session, peer.clientId, target, msg.role);
        if (denied) { peer.send({ v: 1, kind: 'error', code: denied, detail: `${peer.clientId} -> ${target} : ${msg.role}` }); break; }
        if (msg.role === 'host' && target !== peer.clientId) {
          // Host handoff: old host becomes admin.
          session.clients.get(peer.clientId)!.role = 'admin';
          session.hostId = target;
        }
        session.clients.get(target)!.role = msg.role;
        if (msg.role === 'host') session.hostId = target;
        logEvent('lobby-role', `${target} -> ${msg.role}`, session.sessionId, peer.clientId);
        broadcastLobby(session);
        break;
      }

      case 'lobby.kick': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session || !peer.clientId) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        const target = String(msg.clientId || '');
        const trole = roleOf(session, target);
        if (!trole || target === peer.clientId) { peer.send({ v: 1, kind: 'error', code: 'unknown-client' }); break; }
        const actor = roleOf(session, peer.clientId);
        const allowed = actor === 'host' ? trole !== 'host'
          : actor === 'admin' ? (trole === 'editor' || trole === 'viewer') : false;
        if (!allowed) { peer.send({ v: 1, kind: 'error', code: 'lobby-denied', detail: 'cannot kick' }); break; }
        logEvent('lobby-kick', `kicked ${target}`, session.sessionId, peer.clientId);
        for (const p of peers) {
          if (p.sessionId === session.sessionId && p.clientId === target) {
            try { p.send({ v: 1, kind: 'kicked', sessionId: session.sessionId, reason: 'kicked by host' }); } catch (_) {}
            try { p.close(); } catch (_) {}
          }
        }
        sessionsMap.leave(session, target);
        broadcastLobby(session);
        break;
      }

      case 'test.propose': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session || !peer.clientId) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        if (!canDo(session, peer.clientId, 'test')) { peer.send({ v: 1, kind: 'error', code: 'op-denied', detail: 'test' }); break; }
        if (msg.mode !== undefined && msg.mode !== 'mp-preview') { peer.send({ v: 1, kind: 'error', code: 'bad-test-mode' }); break; }
        // Snapshot BEFORE testing — never lose collaborative work.
        const snap = takeSnapshot(session, 'test-autosave');
        const rec = session.clients.get(peer.clientId);
        session.testProposal = {
          id: crypto.randomBytes(4).toString('hex'),
          mode: 'mp-preview',
          from: peer.clientId,
          fromName: rec ? rec.name : peer.clientId,
          joinHint: typeof msg.joinHint === 'string' ? msg.joinHint.slice(0, 128) : '',
          accept: [peer.clientId],
          decline: [],
          atRevision: session.revision,
          snapshotRev: snap.revision
        };
        logEvent('test-propose', `by ${peer.clientId} at rev ${session.revision}`, session.sessionId, peer.clientId);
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
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session || !peer.clientId) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        const prop = session.testProposal;
        if (!prop || prop.id !== msg.proposalId) { peer.send({ v: 1, kind: 'error', code: 'unknown-proposal' }); break; }
        if (!canDo(session, peer.clientId, 'test') && roleOf(session, peer.clientId) === 'viewer') {
          peer.send({ v: 1, kind: 'error', code: 'op-denied', detail: 'vote' }); break;
        }
        prop.accept = prop.accept.filter((id) => id !== peer.clientId);
        prop.decline = prop.decline.filter((id) => id !== peer.clientId);
        (msg.accept ? prop.accept : prop.decline).push(peer.clientId);
        broadcast(session, {
          v: 1, kind: 'test.tally', sessionId: session.sessionId, proposalId: prop.id,
          accept: prop.accept.slice(), decline: prop.decline.slice()
        }, null);
        break;
      }

      case 'test.start': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session || !peer.clientId) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        if (!isPrivileged(session, peer.clientId)) { peer.send({ v: 1, kind: 'error', code: 'test-denied', detail: 'host/admin only' }); break; }
        const prop = session.testProposal;
        if (!prop || prop.id !== msg.proposalId) { peer.send({ v: 1, kind: 'error', code: 'unknown-proposal' }); break; }
        const snap = takeSnapshot(session, 'test-start');
        const accepted = prop.accept.slice();
        logEvent('test-start', `accepted: ${accepted.join(',') || '(none)'}`, session.sessionId, peer.clientId);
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
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        const since = Number.isInteger(msg.since) ? msg.since : 0;
        const { ops, needsResync } = sessionStateFor(session, since);
        if (needsResync) { peer.send({ v: 1, kind: 'resync.required', sessionId: session.sessionId, head: session.revision }); break; }
        if (ops.length > 200) { peer.send({ v: 1, kind: 'resync.required', sessionId: session.sessionId, head: session.revision }); break; }
        for (const op of ops) peer.send({ v: 1, kind: 'op.broadcast', op });
        break;
      }

      case 'presence.update': {
        const session = sessionsMap.get(peer.sessionId || '');
        if (!session || !peer.clientId) break;
        const now = Date.now();
        const r = updatePresence(session, peer.clientId, msg, now);
        if (r.status === 'ok') {
          // Fan-out at most every FANOUT_INTERVAL_MS: presence is ephemeral,
          // dropping faster-than-fanout updates is correct (and N²-cheap).
          if (now - session.presenceFanoutAt >= FANOUT_INTERVAL_MS) {
            session.presenceFanoutAt = now;
            broadcast(session, { v: 1, kind: 'presence.state', clients: presenceList(session) }, null);
          }
        }
        break;
      }

      case 'lock.request':
      case 'lock.release': {
        const session = sessionsMap.get(peer.sessionId || '');
        if (!session || !peer.clientId) break;
        const ent = String(msg.entityId || '');
        if (!ent) { peer.send({ v: 1, kind: 'error', code: 'lock-missing-entity' }); break; }
        if (msg.kind === 'lock.request') {
          const existing = session.locks.get(ent);
          if (!existing || existing.clientId === peer.clientId) {
            session.locks.set(ent, { clientId: peer.clientId, since: Date.now() });
          }
        } else {
          const existing = session.locks.get(ent);
          if (existing && existing.clientId === peer.clientId) session.locks.delete(ent);
        }
        broadcast(session, {
          v: 1, kind: 'lock.state',
          locks: Array.from(session.locks.entries()).map(([entityId, l]) => ({ entityId, clientId: l.clientId }))
        }, null);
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

  /** Constant-time-ish token check for the privileged `?all=1` listing. */
  const isAdmin = (req: import('http').IncomingMessage): boolean => {
    if (!adminToken) return true; // no token configured: already fully open
    const h = req.headers['x-eem-admin'];
    const given = Array.isArray(h) ? h[0] : h;
    if (typeof given !== 'string' || given.length !== adminToken.length) return false;
    let diff = 0;
    for (let i = 0; i < adminToken.length; i += 1) diff |= adminToken.charCodeAt(i) ^ given.charCodeAt(i);
    return diff === 0;
  };

const admin = createAdmin({
  sessions, peers, takeSnapshot, broadcast, eventLog,
  getToken: () => adminToken,
  // The same projections `v:1` sends, so the browser view and the Eden dialog
  // cannot show two different branch lists for one session.
  listBranches: branchList, listSnapshots: snapshotList,
  // The activity feed renders the same op log the replay engine consumes; the
  // presence list is the same projection the Eden clients receive, so a browser
  // and a client cannot disagree about who is in the session.
  feed: activityFeed, authors: authorStats, presenceOf: presenceList
});

  const httpServer: import('http').Server = http.createServer(
    (req: import('http').IncomingMessage, res: import('http').ServerResponse) => {
    const url = new URL(req.url || '/', 'http://localhost');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, v: PROTOCOL_VERSION, sessions: sessions.sessions.size }));
      return;
    }

    // HTTP fallback: POST /v1/send { ...envelope... } ; GET /v1/poll?sessionId=&since=&timeoutMs=
    if (url.pathname === '/v1/send' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const peer = new Peer({ write() {}, destroy() {} });
        peer.isWs = false; peer.alive = false;
        const outbox: WsMessage[] = [];
        peer.send = (o) => outbox.push(o);
        try {
          const msg = JSON.parse(body);
          // HTTP send is synchronous request/response: emulate minimal kinds
          handleMessage(peer, msg, sessions);
        } catch (e) {
          outbox.push({ v: 1, kind: 'error', code: 'bad-json' });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, messages: outbox }));
      });
      return;
    }

    if (url.pathname === '/v1/poll' && req.method === 'GET') {
      const session = sessions.get(url.searchParams.get('sessionId') || '');
      const since = parseInt(url.searchParams.get('since') || '0', 10) || 0;
      if (!session) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ v: 1, kind: 'resync.required', head: 0 }));
        return;
      }
      const { ops, needsResync } = sessionStateFor(session, since);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (needsResync) res.end(JSON.stringify({ v: 1, kind: 'resync.required', head: session.revision }));
      else res.end(JSON.stringify({ v: 1, kind: 'session.state', revision: session.revision, ops }));
      return;
    }

    // Create an empty session over HTTP (launcher host flow). Returns its code.
    // Put a connected Eden client into a session, on the browser's say-so.
    //
    // Read over HTTP because the launcher is HTTP; it forwards to the same
    // client.join message a websocket caller would send, so there is one
    // implementation of the decision. Admin-gated: it can place any client into
    // any session, and the admission check still runs server-side.
    if (url.pathname === '/v1/client/join' && req.method === 'POST') {
      let jb = '';
      req.on('data', (c) => { jb += c; });
      req.on('end', () => {
        let msg: any = {};
        try { msg = JSON.parse(jb) || {}; } catch (_) { msg = {}; }
        // Same convention as /admin/api: open when no token is configured. This
        // looked like a place to be stricter, and it would have been
        // inconsistent rather than safer - a server with no admin token already
        // answers /admin/api/overview, /admin/api/snapshot and /admin/api/kick
        // to anyone. The protection here is the pair that is already there: a
        // client must be connected, and checkJoin vets the session before
        // anything is sent.
        if (adminToken && adminToken !== url.searchParams.get('token')) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'admin-denied' }));
          return;
        }
        if (!Array.isArray(peers) && !peers) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'no-peers' }));
          return;
        }
        const want = typeof msg.clientId === 'string' ? msg.clientId : '';
        let found: import('./types.ts').PeerLike | null = null;
        for (const p of peers) {
          if (p && p.clientId === want) { found = p; break; }
        }
        if (!found) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'unknown-client', detail: want }));
          return;
        }
        const chk3 = checkJoin(sessions, {
          v: 1, kind: 'session.join', sessionId: msg.sessionId, code: msg.code
        } as WsMessage);
        if (!chk3.ok) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: chk3.code, detail: chk3.detail || '' }));
          return;
        }
        const s3 = chk3.session!;
        found.send({
          v: 1, kind: 'join.request',
          sessionId: s3.sessionId, code: s3.code || '',
          via: 'server', forClientId: want
        });
        logEvent('client-join', `${want} -> ${s3.sessionId} (launcher)`, s3.sessionId, want);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, clientId: want, sessionId: s3.sessionId }));
      });
      return;
    }

    // JOIN over HTTP, for the launcher and for anything else that is not a
    // websocket.
    //
    // It did not exist, and the launcher was posting its joins to /v1/session,
    // which is creation only. The result was that joining by code silently
    // created a brand new empty session, and joining a lobby from the list
    // answered `session-exists` - two paths that both looked like a network
    // problem and were neither.
    //
    // Same admission check as the websocket path, on purpose: password, version
    // gate, capacity and required mods, in that order, and the same codes. A
    // second set of rules here would be a second set of bugs.
    if (url.pathname === '/v1/join' && req.method === 'POST') {
      let jb = '';
      req.on('data', (c) => { jb += c; });
      req.on('end', () => {
        let msg: any = {};
        try { msg = JSON.parse(jb) || {}; } catch (_) { msg = {}; }
        // `sessions` here, not `sessionsMap`: this is the HTTP scope, where the
        // websocket's per-message store is not in view. Same object.
        const chk = checkJoin(sessions, {
          v: 1, kind: 'session.join', sessionId: msg.sessionId, code: msg.code, password: msg.password
        } as WsMessage);
        if (!chk.ok) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: chk.code, detail: chk.detail || '', missing: chk.missing || [] }));
          return;
        }
        const s = chk.session!;
        // The launcher needs the code to show the user, and it is the only
        // credential, so it is returned to the caller and never published in
        // the discovery list. Untokened because a join code IS the credential.
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true, sessionId: s.sessionId, code: s.code || '',
          players: connectedCount(s), maxPlayers: s.settings.maxPlayers
        }));
      });
      return;
    }

    if (url.pathname === '/v1/session' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        let msg: any = {};
        try { msg = JSON.parse(body) || {}; } catch (_) { msg = {}; }
        const sessionId = typeof msg.sessionId === 'string' && msg.sessionId ? msg.sessionId
          : 'sess_' + crypto.randomBytes(4).toString('hex');
        if (sessions.get(sessionId) && sessions.get(sessionId)!.clients.size > 0) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'session-exists' }));
          return;
        }
        const session = sessions.getOrCreate(sessionId);
        // Apply creation settings (same rules as WS session.create).
        const { sanitizeSettings: sanitizeCreateSettings }: {
          sanitizeSettings(input: unknown): SettingsInput;
        } = require('./protocol.ts');
        const { hashPassword: hashCreatePassword }: {
          hashPassword(password: string, salt: string): string;
        } = require('./session.ts');
        // The whole body is passed through the sanitizer, which ignores keys it
        // does not know: that way `visibility`, `title` and `topic` work at the
        // top level exactly like they do inside `settings`, and a new field
        // needs no change here. `settings` still wins on conflict, because it is
        // the more explicit of the two.
        const s = sanitizeCreateSettings(Object.assign({}, msg, msg.settings || {}));
        applySettings(session, s);
        if (!session.code) sessions.assignCode(session);
        logEvent('session-create', `code ${session.code} via HTTP`, sessionId, '');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ sessionId, code: session.code }));
      });
      return;
    }

    // Public lobby discovery for the Eden "Join" tab.
    //
    // Only `visibility: 'public'` sessions appear, never their join code: the
    // code is the only credential a private lobby has, so publishing it would
    // make the password check decorative. See discover.ts.
    if (url.pathname === '/v1/sessions' && req.method === 'GET') {
      const q: { visibility?: 'public' | 'all'; search?: string; hideEmpty?: boolean } = {};
      if (url.searchParams.get('all') === '1' && isAdmin(req)) q.visibility = 'all';
      const search = url.searchParams.get('q');
      if (search) q.search = search.slice(0, 64);
      const lobbies = listLobbies(sessions.sessions.values(), q);
      log.info('lobby.discovery', { count: lobbies.length, filtered: !!q.search, all: !!q.visibility });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ v: 1, lobbies, server: EEM_VERSION }));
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
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(info));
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
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ events: uiEvents.filter((e) => e.seq > since) }));
      return;
    }

    // Web admin console (page + JSON API). Async handler: fire and forget
    // (it ends the response itself when it handles the route).
    // Only the slash-less form redirects — '/admin/' is the real page route and
    // must fall through to the startsWith() branch below (redirecting it here
    // would loop 302 -> '/admin/' -> 302 forever).
    if (url.pathname === '/admin') {
      res.writeHead(302, { Location: '/admin/' });
      res.end();
      return;
    }
    if (url.pathname.startsWith('/admin/')) {
      admin.handleAdmin(req, res, url).catch(() => {
        try { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{}'); } catch (_) {}
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not-found' }));
  });

  // Raw WebSocket upgrade handling
  const DBG = !!process.env.EEM_DEBUG;
  const dbg = (...a: unknown[]): void => { if (DBG) console.log('[EEM-DBG]', ...a); };
  httpServer.on('upgrade', (req: import('http').IncomingMessage, socket: import('net').Socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) { socket.destroy(); return; }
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
    peer.isWs = true;
    peers.add(peer);
    socket.on('data', (chunk: Buffer) => {
      dbg(`data ${peerLabel}: ${chunk.length} bytes (buffered ${peer.buf.length})`);
      // Fast path: adopt the chunk when nothing is buffered (saves an alloc+copy).
      peer.buf = peer.buf.length ? Buffer.concat([peer.buf, chunk]) : chunk;
      for (;;) {
        const parsed = parseClientFrame(peer.buf);
        if (!parsed) break;
        if ('error' in parsed) { dbg(`frame error ${peerLabel}: ${parsed.error}`); peer.send({ v: 1, kind: 'error', code: parsed.error }); peer.close(); break; }
        dbg(`frame ${peerLabel}: opcode=${parsed.frame.opcode} len=${parsed.frame.data.length}`);
        peer.buf = parsed.rest;
        const fr = parsed.frame;
        if (fr.opcode === 0x8) { // close
          detachPeer(peer); peer.close(); break;
        } else if (fr.opcode === 0x9) { // ping → pong
          socket.write(Buffer.from([0x8a, 0x00]));
        } else if (fr.opcode === 0x1) {
          let msg: any;
          try { msg = JSON.parse(fr.data.toString('utf8')); }
          catch (_) { dbg(`bad json ${peerLabel}: ${fr.data.toString('utf8').slice(0, 120)}`); peer.send({ v: 1, kind: 'error', code: 'bad-json' }); continue; }
          dbg(`msg ${peerLabel}: kind=${msg && msg.kind}`);
          try { handleMessage(peer, msg, sessions); }
          catch (e) { peer.send({ v: 1, kind: 'error', code: 'internal', detail: e instanceof Error ? (e.message || String(e)) : String(e) }); }
        }
      }
    });
    socket.on('close', () => detachPeer(peer));
    socket.on('error', () => detachPeer(peer));
    // NOTE: on some stacks a graceful FIN surfaces as 'end' with no 'close'
    // following (observed on upgraded sockets). Treat it as a departure too.
    socket.on('end', () => { detachPeer(peer); try { socket.destroy(); } catch (_) {} });
  });

  function detachPeer(peer: Peer): void {
    peers.delete(peer);
    peer.alive = false;
    try {
      if (peer.sessionId && peer.clientId) {
        const s = sessions.get(peer.sessionId);
        if (s) {
          // Keep client record (lastAck/role) for reconnect, drop live socket + presence.
          const rec = s.clients.get(peer.clientId);
          if (rec) { rec.ws = null; rec.connected = false; }
          s.presence.delete(peer.clientId);
          for (const [ent, lock] of s.locks) {
            if (lock.clientId === peer.clientId) s.locks.delete(ent);
          }
          // Tell survivors: membership/presence changed (unless shutting down).
          if (!shuttingDown) { try { broadcastLobby(s); } catch (_) {} }
        }
      }
    } catch (_) {}
  }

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

  function close(): Promise<void> {
    shuttingDown = true;
    try { clearInterval(autoTimer); } catch (_) {}
    for (const p of peers) { try { p.close(); } catch (_) {} }
    peers.clear();
    return new Promise((resolve) => httpServer.close(() => resolve()));
  }

  return { httpServer, sessions, peers, handleMessage, broadcast, close };
}

module.exports = { createServer, parseClientFrame, encodeServerFrame };
