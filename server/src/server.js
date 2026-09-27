'use strict';
// EEM session server: HTTP + RFC6455 WebSocket on one port. Zero dependencies.
// Transports speak the same JSON envelope (docs/PROTOCOL.md).

const http = require('http');
const crypto = require('crypto');
const { SessionStore, hashPassword, publicSettings } = require('./session');
const {
  PROTOCOL_VERSION, EEM_VERSION, validateEnvelope, errorFrame, OP_PERMISSION,
  sanitizeSettings, sanitizeModList, missingMods, normalizeCode
} = require('./protocol');
const { submitOp, opsAfter } = require('./operations');
const { buildSnapshot, validateSnapshot, snapshotList, foldToRevision, digestState } = require('./snapshots');
const { updatePresence, presenceList } = require('./presence');
const { FileLogStore } = require('./store');
const { createAdmin } = require('./admin');
const {
  roleOf, isPrivileged, canDo, connectedCount, publicLobbyState, checkJoin, checkRoleChange
} = require('./lobby');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

// ---- Minimal WebSocket framing ------------------------------------------------
function wsAcceptKey(key) {
  return crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
}

// Parse ONE client frame from buffer. Returns { frame, rest } or null if incomplete.
function parseClientFrame(buf) {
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

function encodeServerFrame(text) {
  const data = Buffer.from(text, 'utf8');
  const len = data.length;
  let header;
  if (len < 126) { header = Buffer.alloc(2); header[0] = 0x81; header[1] = len; }
  else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(len, 2); }
  else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([header, data]);
}

class Peer {
  constructor(socket) {
    this.socket = socket;
    this.isWs = false;
    this.buf = Buffer.alloc(0);
    this.clientId = null;
    this.sessionId = null;
    this.alive = true;
  }
  send(obj) {
    if (!this.alive) return;
    try {
      if (this.isWs) this.socket.write(encodeServerFrame(JSON.stringify(obj)));
    } catch (_) {}
  }
  close() { this.alive = false; try { this.socket.destroy(); } catch (_) {} }
}

// ---- Server -------------------------------------------------------------------
function createServer(opts) {
  opts = opts || {};
  const port = opts.port || 0;
  const sessions = new SessionStore();
  const fileLog = new FileLogStore(opts.dataDir);
  const peers = new Set();

  // ---- Event log (in-memory ring, exposed via web admin API) ----
  const eventLog = [];
  let eventSeq = 0;
  function logEvent(kind, msg, sessionId, clientId) {
    eventSeq += 1;
    eventLog.push({ seq: eventSeq, t: Date.now(), kind, msg: String(msg || ''), sessionId: sessionId || '', clientId: clientId || '' });
    if (eventLog.length > 300) eventLog.splice(0, eventLog.length - 300);
  }

  function saveSnapshots(session) {
    fileLog.saveSnapshots(session.sessionId, session.snapshots || []);
  }

  // Build + persist + announce a snapshot. Single choke point for all
  // snapshot creation (100-op rule, autosave timer, manual, test flow).
  function takeSnapshot(session, label) {
    const snap = buildSnapshot(session, label);
    saveSnapshots(session);
    broadcast(session, { v: 1, kind: 'snapshot.saved', sessionId: session.sessionId, revision: snap.revision, label: snap.label, digest: snap.digest }, null);
    logEvent('snapshot', `rev ${snap.revision} (${snap.label}) digest ${snap.digest}`, session.sessionId, '');
    return snap;
  }

  function broadcastLobby(session) {
    broadcast(session, publicLobbyState(session), null);
  }

  // Apply creation settings (password/maxPlayers/permissions/mods) to a new
  // or still-empty session. Never touches a session that already has members.
  function applyCreateSettings(session, msg) {
    const s = sanitizeSettings(Object.assign(
      {},
      (typeof msg.password === 'string' || Number.isInteger(msg.maxPlayers)) ?
        { password: msg.password, maxPlayers: msg.maxPlayers } : {},
      msg.settings || {}
    ));
    if (s.password !== undefined) {
      if (s.password) {
        const salt = crypto.randomBytes(8).toString('hex');
        session.settings.password = { salt, hash: hashPassword(s.password, salt) };
      } else {
        session.settings.password = null;
      }
    }
    if (s.maxPlayers !== undefined) session.settings.maxPlayers = s.maxPlayers;
    if (s.permissions) Object.assign(session.settings.permissions, s.permissions);
    if (s.requiredMods) session.settings.requiredMods = s.requiredMods;
    if (s.enforceMods !== undefined) session.settings.enforceMods = s.enforceMods;
  }

  function extendedSessionState(session, clientId, ops, missing) {
    const armaVersions = [];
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

  function broadcast(session, obj, exceptPeer) {
    for (const peer of peers) {
      if (peer === exceptPeer) continue;
      if (peer.sessionId === session.sessionId && peer.alive) peer.send(obj);
    }
  }

  function sessionStateFor(session, since) {
    const ops = opsAfter(session, since);
    const needsResync = since < session.compactedBefore;
    return { ops, needsResync };
  }

  function handleMessage(peer, msg, sessionsMap) {
    const bad = validateEnvelope(msg);
    if (bad) { peer.send({ v: 1, kind: 'error', code: bad }); return; }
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
          const err = { v: 1, kind: 'error', code: chk.code, detail: chk.detail || '' };
          if (chk.missing) err.missing = chk.missing;
          peer.send(err);
          logEvent('join-denied', `${chk.code} (${chk.detail || ''})`, chk.session ? chk.session.sessionId : (msg.sessionId || msg.code || ''), clientId);
          break;
        }
        let session = chk.session;
        if (chk.isNew) {
          if (msg.kind !== 'session.create' && sessionsMap.get(chk.sessionId)) {
            // (defensive; checkJoin returns existing sessions, so this is create-vs-join racing)
            session = sessionsMap.get(chk.sessionId);
          } else if (!session) {
            session = sessionsMap.getOrCreate(chk.sessionId);
            // Implicit create carries optional settings (password/maxPlayers/settings).
            applyCreateSettings(session, msg);
            sessionsMap.assignCode(session);
            logEvent('session-create', `code ${session.code}`, session.sessionId, clientId);
          }
        }
        if (msg.kind === 'session.create' && session.clients.size > 0 && !session.clients.has(clientId)) {
          peer.send({ v: 1, kind: 'error', code: 'session-exists', detail: 'use session.join' });
          break;
        }
        // Restore from disk on first touch (ops + snapshot ring).
        if (session.revision === 0 && session.ops.length === 0) {
          const logged = fileLog.load(session.sessionId);
          for (const op of logged) {
            if (op && op.operationId && !session.opIds.has(op.operationId)) {
              session.ops.push(op);
              session.opIds.add(op.operationId);
              session.opIdToRev.set(op.operationId, op.revision);
              session.entityHead[op.entityId] = Math.max(session.entityHead[op.entityId] || 0, op.revision);
              session.revision = Math.max(session.revision, op.revision);
            }
          }
          if ((!session.snapshots || session.snapshots.length === 0)) {
            const snaps = fileLog.loadSnapshots(session.sessionId);
            if (snaps.length) {
              session.snapshots = snaps.slice(-10);
              session.snapshot = session.snapshots[session.snapshots.length - 1];
            }
          }
        }
        const prev = session.clients.get(clientId);
        const firstJoin = session.clients.size === 0 || !session.hostId;
        let role = 'editor';
        if (firstJoin) role = 'host';
        else if (prev) role = prev.role;
        else if (msg.role === 'editor' || msg.role === 'viewer') role = msg.role;
        const name = typeof msg.name === 'string' && msg.name.length > 0 ? msg.name.slice(0, 48) : (prev ? prev.name : 'anon');
        sessionsMap.join(session, clientId, {
          ws: peer, name, role,
          ready: prev ? !!prev.ready : false,
          connected: true, lastSeen: Date.now(),
          lastAck: prev ? prev.lastAck : 0,
          eemVersion: typeof msg.eemVersion === 'string' ? msg.eemVersion.slice(0, 16) : (prev ? prev.eemVersion : ''),
          armaVersion: typeof msg.armaVersion === 'string' ? msg.armaVersion.slice(0, 32) : (prev ? prev.armaVersion : ''),
          mods: chk.mods
        });
        peer.clientId = clientId; peer.sessionId = session.sessionId;
        if (msg.kind === 'session.create') {
          peer.send({ v: 1, kind: 'session.created', sessionId: session.sessionId, code: session.code });
        }
        logEvent(firstJoin ? 'join-host' : 'join', `${name} as ${role}`, session.sessionId, clientId);
        const since = Number.isInteger(msg.since) ? msg.since : 0;
        if (!session.snapshot && session.ops.length > 0) buildSnapshot(session);
        // Incremental tail starts after both the client's watermark AND the
        // snapshot (ops at/under the snapshot are already folded into it).
        const floor = session.snapshot ? Math.max(since, session.snapshot.revision) : since;
        const { ops, needsResync } = sessionStateFor(session, floor);
        if (needsResync) {
          peer.send({ v: 1, kind: 'resync.required', sessionId: session.sessionId, head: session.revision });
          peer.send({ v: 1, kind: 'snapshot.state', sessionId: session.sessionId, revision: session.revision, snapshot: session.snapshot });
          broadcastLobby(session);
          break;
        }
        peer.send(extendedSessionState(session, clientId, ops, chk.missing || []));
        broadcastLobby(session);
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
        const session = sessionsMap.get(peer.sessionId);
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
        const s = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (s && peer.clientId) sessionsMap.leave(s, peer.clientId);
        peer.sessionId = null;
        break;
      }

      case 'op.submit': {
        const session = sessionsMap.get(msg.op && msg.op.sessionId);
        if (process.env.EEM_DEBUG) console.error('[DBG-submit] S1 sessionFound=', !!session);
        if (!session) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        if (process.env.EEM_DEBUG) console.error('[DBG-submit] S2 checks done');
        const need = OP_PERMISSION[(msg.op && msg.op.type) || ''] || 'edit';
        if (!canDo(session, peer.clientId, need)) {
          peer.send({ v: 1, kind: 'error', code: 'op-denied', detail: `role ${roleOf(session, peer.clientId)} lacks ${need}` });
          logEvent('op-denied', `${need} for ${roleOf(session, peer.clientId)}`, session.sessionId, peer.clientId);
          break;
        }
        if (process.env.EEM_DEBUG) console.error('[DBG-submit] S3 submitting');
        const res = submitOp(session, msg.op, (sid, op) => fileLog.append(sid, op));
        if (process.env.EEM_DEBUG) console.error('[DBG-submit] S4 status=', res.status);
        if (res.status === 'invalid') { peer.send({ v: 1, kind: 'error', code: res.reason }); break; }
        if (res.status === 'duplicate') {
          if (process.env.EEM_DEBUG) console.error('[DBG-submit] S4b dup ack: alive=', peer.alive, 'destroyed=', peer.socket && peer.socket.destroyed, 'writable=', peer.socket && peer.socket.writable, 'wlenBefore=', peer.socket && peer.socket.writableLength);
          peer.send({ v: 1, kind: 'op.ack', operationId: msg.op.operationId, revision: res.revision, duplicate: true });
          if (process.env.EEM_DEBUG) console.error('[DBG-submit] S4c after send, wlen=', peer.socket && peer.socket.writableLength);
          break;
        }
        const stamped = res.op;
        const clientRec = session.clients.get(stamped.clientId);
        if (clientRec) clientRec.lastAck = stamped.revision;
        peer.send({ v: 1, kind: 'op.ack', operationId: stamped.operationId, revision: stamped.revision });
        if (process.env.EEM_DEBUG) console.error('[DBG-submit] S5 ack sent');
        broadcast(session, { v: 1, kind: 'op.broadcast', op: stamped }, null);
        if (session.ops.length % 100 === 0) takeSnapshot(session, 'auto');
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
        if (!session.snapshot) buildSnapshot(session);
        const err = validateSnapshot(session.snapshot, session.revision);
        if (err) { peer.send({ v: 1, kind: 'error', code: err }); break; }
        peer.send({ v: 1, kind: 'snapshot.state', sessionId: session.sessionId, revision: session.revision, snapshot: session.snapshot });
        const { ops } = sessionStateFor(session, session.snapshot.revision);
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
        if (typeof msg.ready === 'boolean') rec.ready = msg.ready;
        if (typeof msg.name === 'string' && msg.name.length > 0) rec.name = msg.name.slice(0, 48);
        rec.lastSeen = Date.now();
        broadcastLobby(session);
        break;
      }

      case 'lobby.settings': {
        const session = sessionsMap.get(msg.sessionId || peer.sessionId);
        if (!session || !peer.clientId) { peer.send({ v: 1, kind: 'error', code: 'unknown-session' }); break; }
        if (!isPrivileged(session, peer.clientId)) { peer.send({ v: 1, kind: 'error', code: 'lobby-denied', detail: 'host/admin only' }); break; }
        const s = sanitizeSettings(msg.settings || msg);
        if (s.password !== undefined) {
          if (s.password) {
            const salt = crypto.randomBytes(8).toString('hex');
            session.settings.password = { salt, hash: hashPassword(s.password, salt) };
          } else {
            session.settings.password = null;
          }
        }
        if (s.maxPlayers !== undefined) session.settings.maxPlayers = s.maxPlayers;
        if (s.permissions) Object.assign(session.settings.permissions, s.permissions);
        if (s.requiredMods) session.settings.requiredMods = s.requiredMods;
        if (s.enforceMods !== undefined) session.settings.enforceMods = s.enforceMods;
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
          session.clients.get(peer.clientId).role = 'admin';
          session.hostId = target;
        }
        session.clients.get(target).role = msg.role;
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
        const session = sessionsMap.get(peer.sessionId);
        if (!session || !peer.clientId) break;
        const r = updatePresence(session, peer.clientId, msg, Date.now());
        if (r.status === 'ok') {
          broadcast(session, { v: 1, kind: 'presence.state', clients: presenceList(session) }, null);
        }
        break;
      }

      case 'lock.request':
      case 'lock.release': {
        const session = sessionsMap.get(peer.sessionId);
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
  if (!adminToken) console.warn('[EEM] no admin token configured (EEM_ADMIN_TOKEN): /admin/api is open');
  const admin = createAdmin({
    sessions, peers, takeSnapshot, broadcast, eventLog,
    getToken: () => adminToken
  });

  const httpServer = http.createServer((req, res) => {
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
        const outbox = [];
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
    if (url.pathname === '/v1/session' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        let msg = {};
        try { msg = JSON.parse(body) || {}; } catch (_) { msg = {}; }
        const sessionId = typeof msg.sessionId === 'string' && msg.sessionId ? msg.sessionId
          : 'sess_' + crypto.randomBytes(4).toString('hex');
        if (sessions.get(sessionId) && sessions.get(sessionId).clients.size > 0) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'session-exists' }));
          return;
        }
        const session = sessions.getOrCreate(sessionId);
        // Apply creation settings (same rules as WS session.create).
        const { sanitizeSettings: sanitizeCreateSettings } = require('./protocol');
        const { hashPassword: hashCreatePassword } = require('./session');
        const s = sanitizeCreateSettings(Object.assign({}, msg.settings || {},
          (typeof msg.password === 'string' || Number.isInteger(msg.maxPlayers)) ?
            { password: msg.password, maxPlayers: msg.maxPlayers } : {}));
        if (s.password !== undefined) {
          if (s.password) {
            const salt = crypto.randomBytes(8).toString('hex');
            session.settings.password = { salt, hash: hashCreatePassword(s.password, salt) };
          } else {
            session.settings.password = null;
          }
        }
        if (s.maxPlayers !== undefined) session.settings.maxPlayers = s.maxPlayers;
        if (s.permissions) Object.assign(session.settings.permissions, s.permissions);
        if (s.requiredMods) session.settings.requiredMods = s.requiredMods;
        if (s.enforceMods !== undefined) session.settings.enforceMods = s.enforceMods;
        if (!session.code) sessions.assignCode(session);
        logEvent('session-create', `code ${session.code} via HTTP`, sessionId, '');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ sessionId, code: session.code }));
      });
      return;
    }

    // Public session browser (no codes, no password material).
    if (url.pathname === '/v1/sessions' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        sessions: Array.from(sessions.sessions.values()).map((s) => ({
          sessionId: s.sessionId,
          players: connectedCount(s),
          maxPlayers: s.settings.maxPlayers,
          hasPassword: !!s.settings.password,
          revision: s.revision,
          createdAt: s.createdAt
        }))
      }));
      return;
    }

    // Web admin console (page + JSON API). Async handler: fire and forget
    // (it ends the response itself when it handles the route).
    if (url.pathname === '/admin/' || url.pathname === '/admin') {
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
  const dbg = (...a) => { if (DBG) console.log('[EEM-DBG]', ...a); };
  httpServer.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) { socket.destroy(); return; }
    const peerLabel = `${socket.remoteAddress}:${socket.remotePort}`;
    dbg(`upgrade from ${peerLabel} path=${req.url}`);
    socket.on('close', (hadErr) => dbg(`socket close ${peerLabel} hadError=${hadErr}`));
    socket.on('error', (e) => dbg(`socket error ${peerLabel}: ${e && e.message}`));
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
    socket.on('data', (chunk) => {
      dbg(`data ${peerLabel}: ${chunk.length} bytes (buffered ${peer.buf.length})`);
      peer.buf = Buffer.concat([peer.buf, chunk]);
      for (;;) {
        const parsed = parseClientFrame(peer.buf);
        if (!parsed) break;
        if (parsed.error) { dbg(`frame error ${peerLabel}: ${parsed.error}`); peer.send({ v: 1, kind: 'error', code: parsed.error }); peer.close(); break; }
        dbg(`frame ${peerLabel}: opcode=${parsed.frame.opcode} len=${parsed.frame.data.length}`);
        peer.buf = parsed.rest;
        const fr = parsed.frame;
        if (fr.opcode === 0x8) { // close
          detachPeer(peer); peer.close(); break;
        } else if (fr.opcode === 0x9) { // ping → pong
          socket.write(Buffer.from([0x8a, 0x00]));
        } else if (fr.opcode === 0x1) {
          let msg;
          try { msg = JSON.parse(fr.data.toString('utf8')); }
          catch (_) { dbg(`bad json ${peerLabel}: ${fr.data.toString('utf8').slice(0, 120)}`); peer.send({ v: 1, kind: 'error', code: 'bad-json' }); continue; }
          dbg(`msg ${peerLabel}: kind=${msg && msg.kind}`);
          if (process.env.EEM_DEBUG && msg && msg.kind === 'op.submit') {
            console.error('[DBG-dispatch] kindCodes=', JSON.stringify(msg.kind), 'hasOp=', !!msg.op, 'keys=', msg.op && Object.keys(msg.op).join(','));
          }
          try { handleMessage(peer, msg, sessions); }
          catch (e) { peer.send({ v: 1, kind: 'error', code: 'internal', detail: String(e && e.message || e) }); }
        }
      }
    });
    socket.on('close', () => detachPeer(peer));
    socket.on('error', () => detachPeer(peer));
  });

  function detachPeer(peer) {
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

  function close() {
    try { clearInterval(autoTimer); } catch (_) {}
    for (const p of peers) { try { p.close(); } catch (_) {} }
    peers.clear();
    return new Promise((resolve) => httpServer.close(() => resolve()));
  }

  return { httpServer, sessions, peers, handleMessage, broadcast, close };
}

module.exports = { createServer, parseClientFrame, encodeServerFrame };
