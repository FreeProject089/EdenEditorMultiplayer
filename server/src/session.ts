'use strict';
// Session registry: create/join/leave/close + client records + lobby state.
const crypto = require('crypto');
const { CODE_ALPHABET, DEFAULT_PERMISSIONS }: { CODE_ALPHABET: string; DEFAULT_PERMISSIONS: Permissions } = require('./protocol.ts');
import type { ClientRecord, Permissions, SessionSettings, SessionState } from './types.ts';

function makeCode(): string {
  const bytes: Buffer = crypto.randomBytes(6);
  let s = '';
  for (let i = 0; i < 6; i++) s += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return s;
}

function hashPassword(password: string, salt: string): string {
  return crypto.createHash('sha256').update(salt + '::' + password).digest('hex');
}

function defaultSettings(): SessionSettings {
  return {
    // Stored as { salt, hash } or null. Never sent to clients.
    password: null,
    maxPlayers: 16,
    permissions: Object.assign({}, DEFAULT_PERMISSIONS),
    requiredMods: [],
    enforceMods: false
  };
}

// Public (safe to broadcast) projection of settings — no password material.
function publicSettings(session: SessionState): {
  maxPlayers: number;
  hasPassword: boolean;
  permissions: SessionSettings['permissions'];
  requiredMods: SessionSettings['requiredMods'];
  enforceMods: boolean;
} {
  const s = session.settings;
  return {
    maxPlayers: s.maxPlayers,
    hasPassword: !!s.password,
    permissions: Object.assign({}, s.permissions),
    requiredMods: (s.requiredMods || []).map((m) => Object.assign({}, m)),
    enforceMods: !!s.enforceMods
  };
}

function createSessionState(sessionId: string): SessionState {
  return {
    sessionId,
    code: null,                // short join code, assigned on create
    revision: 0,               // head revision (monotonic, server-assigned)
    ops: [],                   // stamped ops in revision order
    opIds: new Set(),          // operationId dedupe
    opIdToRev: new Map(),
    entityHead: Object.create(null), // entityId -> last revision touching it
    clients: new Map(),        // clientId -> { ws, name, role, ready, connected, lastAck, lastSeen, connectedAt, eemVersion, armaVersion, mods }
    presence: new Map(),       // clientId -> presence object
    presenceFanoutAt: 0,       // last presence.state fan-out (ms epoch)
    locks: new Map(),          // entityId -> { clientId, since }
    snapshot: null,            // latest { revision, state, digest, label }
    snapshots: [],             // ring of last 10 (autosave + manual restore points)
    compactedBefore: 0,        // revisions < this are trimmed (not replayable)
    settings: defaultSettings(),
    hostId: null,              // clientId of host (first joiner)
    testProposal: null,        // active MP test proposal or null
    createdAt: Date.now()
  };
}

class SessionStore {
  sessions: Map<string, SessionState>;
  byCode: Map<string, string>; // CODE -> sessionId

  constructor() {
    this.sessions = new Map();
    this.byCode = new Map();
  }

  getOrCreate(sessionId: string): SessionState {
    let s = this.sessions.get(sessionId);
    if (!s) { s = createSessionState(sessionId); this.sessions.set(sessionId, s); }
    return s;
  }

  get(sessionId: string): SessionState | undefined { return this.sessions.get(sessionId); }

  getByCode(code: string): SessionState | null {
    const id = this.byCode.get(code);
    return id ? this.sessions.get(id) || null : null;
  }

  assignCode(session: SessionState): string {
    if (session.code) return session.code;
    for (let i = 0; i < 50; i++) {
      const code = makeCode();
      if (!this.byCode.has(code)) {
        session.code = code;
        this.byCode.set(code, session.sessionId);
        return code;
      }
    }
    throw new Error('code-space-exhausted');
  }

  join(session: SessionState, clientId: string, info: Partial<ClientRecord>): void {
    session.clients.set(clientId, Object.assign({
      ws: null, name: 'anon', role: 'editor', ready: false, connected: true,
      lastAck: 0, lastSeen: Date.now(), connectedAt: Date.now(),
      eemVersion: '', armaVersion: '', mods: []
    }, info) as ClientRecord);
    if (!session.hostId) session.hostId = clientId;
  }

  leave(session: SessionState, clientId: string): void {
    session.clients.delete(clientId);
    session.presence.delete(clientId);
    for (const [ent, lock] of session.locks) {
      if (lock.clientId === clientId) session.locks.delete(ent);
    }
    if (session.hostId === clientId) {
      // Host left: promote earliest-connected admin, else earliest client.
      let next: { id: string; rank: number; connectedAt: number } | null = null;
      for (const [id, c] of session.clients) {
        const rank = c.role === 'admin' ? 0 : 1;
        const cand = { id, rank, connectedAt: c.connectedAt };
        if (!next || cand.rank < next.rank ||
            (cand.rank === next.rank && cand.connectedAt < next.connectedAt)) next = cand;
      }
      if (next) {
        session.hostId = next.id;
        session.clients.get(next.id)!.role = 'host';
      } else {
        session.hostId = null;
      }
    }
  }

  close(sessionId: string): void {
    const s = this.sessions.get(sessionId);
    if (s && s.code) this.byCode.delete(s.code);
    this.sessions.delete(sessionId);
  }
}

module.exports = { SessionStore, createSessionState, makeCode, hashPassword, defaultSettings, publicSettings };
