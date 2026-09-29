'use strict';
// Session registry: create/join/leave/close + client records + lobby state.
const crypto = require('crypto');
const { CODE_ALPHABET, DEFAULT_PERMISSIONS }: { CODE_ALPHABET: string; DEFAULT_PERMISSIONS: Permissions } = require('./protocol.ts');
const { createBranchStore }: { createBranchStore(): Map<string, import('./types.ts').Branch> } = require('./gitops.ts');
import type { ClientRecord, Permissions, SessionSettings, SessionState, SettingsInput } from './types.ts';

/** Generate a 6-char join code from the CODE_ALPHABET (no 0/O/1/I/L). */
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
    enforceMods: false,
    // Default 'public': a v1 client that never sends `visibility` gets a
    // discoverable lobby, which matches the pre-discovery behaviour where
    // every session was listed. Hosts who want privacy set it explicitly.
    visibility: 'public',
    title: '',
    topic: '',
    map: ''
  };
}

/** Public (safe to broadcast) projection of settings — strips the password. */
function publicSettings(session: SessionState): {
  maxPlayers: number;
  hasPassword: boolean;
  permissions: SessionSettings['permissions'];
  requiredMods: SessionSettings['requiredMods'];
  enforceMods: boolean;
    visibility: SessionSettings['visibility'];
    title: string;
    topic: string;
    map: string;
  } {
  const s = session.settings;
  return {
    maxPlayers: s.maxPlayers,
    hasPassword: !!s.password,
    permissions: Object.assign({}, s.permissions),
    requiredMods: (s.requiredMods || []).map((m) => Object.assign({}, m)),
    enforceMods: !!s.enforceMods,
    visibility: s.visibility,
      title: s.title || '',
      topic: s.topic || '',
      map: s.map || ''
    };
}

/** Allocate a fresh SessionState (revision 0, no host, no code). */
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
    branches: createBranchStore(), // git-like branches; 'main' always present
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

  /** Look up or create a session by id. */
  getOrCreate(sessionId: string): SessionState {
    let s = this.sessions.get(sessionId);
    if (!s) { s = createSessionState(sessionId); this.sessions.set(sessionId, s); }
    return s;
  }

  get(sessionId: string): SessionState | undefined { return this.sessions.get(sessionId); }

  /** Resolve a join code to a live session, or null. */
  getByCode(code: string): SessionState | null {
    const id = this.byCode.get(code);
    return id ? this.sessions.get(id) || null : null;
  }

  /** Assign a unique 6-char join code to a session (idempotent). */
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

  /** Record a client joining a session (first joiner becomes host). */
  join(session: SessionState, clientId: string, info: Partial<ClientRecord>): void {
    session.clients.set(clientId, Object.assign({
      ws: null, name: 'anon', role: 'editor', ready: false, connected: true,
      lastAck: 0, lastSeen: Date.now(), connectedAt: Date.now(),
      eemVersion: '', armaVersion: '', mods: [], branch: 'main'
    }, info) as ClientRecord);
    if (!session.hostId) session.hostId = clientId;
  }

  /** Remove a client from a session; promote new host if needed;
   *  broadcast a lobby.state to survivors (called by server.ts). */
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

  /** Delete a session by id and its join-code index entry. */
  close(sessionId: string): void {
    const s = this.sessions.get(sessionId);
    if (s && s.code) this.byCode.delete(s.code);
    this.sessions.delete(sessionId);
  }
}

/**
 * Apply a sanitized SettingsInput to a session, in ONE place.
 *
 * This used to be copy-pasted at three call sites (WS session.create, WS
 * settings update, HTTP POST /v1/session). That duplication had already
 * drifted: the HTTP path silently ignored `visibility`, so a lobby created
 * private over HTTP was still advertised. Three copies of "which fields are
 * settable" is a bug waiting to happen, so there is one now.
 *
 * The password is hashed here, never stored in the clear, and an empty string
 * clears it.
 */
function applySettings(session: SessionState, s: SettingsInput): void {
  if (s.password !== undefined) {
    if (s.password) {
      const salt = require('crypto').randomBytes(8).toString('hex');
      session.settings.password = { salt, hash: hashPassword(s.password, salt) };
    } else {
      session.settings.password = null;
    }
  }
  if (s.maxPlayers !== undefined) session.settings.maxPlayers = s.maxPlayers;
  if (s.permissions) Object.assign(session.settings.permissions, s.permissions);
  if (s.requiredMods) session.settings.requiredMods = s.requiredMods;
  if (s.enforceMods !== undefined) session.settings.enforceMods = s.enforceMods;
  if (s.visibility !== undefined) session.settings.visibility = s.visibility;
  if (s.title !== undefined) session.settings.title = s.title;
    if (s.topic !== undefined) session.settings.topic = s.topic;
    if (s.map !== undefined) session.settings.map = s.map;
  }

module.exports = { SessionStore, createSessionState, makeCode, hashPassword, defaultSettings, publicSettings, applySettings };
