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

/** Password hash: scrypt (built into Node, so no dependency), salted per
 *  session. A fast unsalted-cost hash made offline guessing of a leaked
 *  session.meta.json cheap; scrypt makes each guess cost real memory and time. */
function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(String(password), String(salt), 32, { N: 4096, r: 8, p: 1 }).toString('hex');
}

/** Constant-time password check against stored { salt, hash } material. */
function verifyPassword(attempt: string, material: { salt: string; hash: string }): boolean {
  const got: Buffer = Buffer.from(hashPassword(attempt, material.salt), 'hex');
  const want: Buffer = Buffer.from(String(material.hash), 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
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
    map: '',
    world: '',
    strictLocks: false,
    allowInit: false
  };
}

/** Public (safe to broadcast) projection of settings — strips the password. */
function publicSettings(session: SessionState): {
  maxPlayers: number;
  hasPassword: boolean;
  permissions: SessionSettings['permissions'];
  requiredMods: SessionSettings['requiredMods'];
  enforceMods: boolean;
    strictLocks: boolean;
    allowInit: boolean;
    visibility: SessionSettings['visibility'];
    title: string;
    topic: string;
    map: string;
    world: string;
  } {
  const s = session.settings;
  return {
    maxPlayers: s.maxPlayers,
    hasPassword: !!s.password,
    permissions: Object.assign({}, s.permissions),
    requiredMods: (s.requiredMods || []).map((m) => Object.assign({}, m)),
    enforceMods: !!s.enforceMods,
    strictLocks: !!s.strictLocks,
    allowInit: !!s.allowInit,
    visibility: s.visibility,
      title: s.title || '',
      topic: s.topic || '',
      map: s.map || '',
      world: s.world || s.map || ''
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
    deletedBranches: new Set(),
    createdAt: Date.now(),
    lastActive: Date.now()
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
  if (s.strictLocks !== undefined) session.settings.strictLocks = s.strictLocks;
  if (s.allowInit !== undefined) session.settings.allowInit = s.allowInit;
  if (s.visibility !== undefined) session.settings.visibility = s.visibility;
  if (s.title !== undefined) session.settings.title = s.title;
    if (s.topic !== undefined) session.settings.topic = s.topic;
    if (s.map !== undefined) session.settings.map = s.map;
    if (s.world !== undefined) session.settings.world = s.world;
  }

/** Durable, non-op state of a session: everything the JSONL log cannot rebuild.
 *  Without it a restart forgot the password, the host, every role and every
 *  branch, and the first stranger to join became host of the restored mission.
 *  Branch head/seq are NOT stored: they are rebuilt from the ops. */
function sessionMeta(session: SessionState): Record<string, unknown> {
  const clients: Record<string, unknown>[] = [];
  for (const [id, c] of session.clients) {
    clients.push({ clientId: id, name: c.name, role: c.role, color: c.color || '', tokenHash: c.tokenHash || '', armaVersion: c.armaVersion || '', eemVersion: c.eemVersion || '' });
  }
  const branches: Record<string, unknown>[] = [];
  for (const b of session.branches.values()) {
    if (b.name === 'main') continue;
    branches.push({ name: b.name, base: b.base, parent: b.parent || 'main', merged: b.merged, createdAt: b.createdAt, by: b.by, label: b.label });
  }
  return {
    v: 1, sessionId: session.sessionId, code: session.code, hostId: session.hostId,
    createdAt: session.createdAt, creatorHash: session.creatorHash || '', settings: session.settings, clients, branches,
    deleted: Array.from(session.deletedBranches || [])
  };
}

/** Re-apply persisted meta onto a fresh session. Untrusted shape: every field
 *  is type-checked, a malformed file restores what it can and never throws. */
function applyMeta(session: SessionState, meta: unknown, byCode?: Map<string, string>): void {
  if (!meta || typeof meta !== 'object') return;
  const m = meta as Record<string, any>;
  if (m.sessionId !== session.sessionId) return;
  const st = m.settings;
  if (st && typeof st === 'object') {
    const d = session.settings;
    if (st.password && typeof st.password.salt === 'string' && typeof st.password.hash === 'string') d.password = { salt: st.password.salt, hash: st.password.hash };
    if (Number.isInteger(st.maxPlayers) && st.maxPlayers >= 1 && st.maxPlayers <= 256) d.maxPlayers = st.maxPlayers;
    if (st.permissions && typeof st.permissions === 'object') {
      for (const k of Object.keys(d.permissions) as (keyof Permissions)[]) if (typeof st.permissions[k] === 'boolean') d.permissions[k] = st.permissions[k];
    }
    if (Array.isArray(st.requiredMods)) d.requiredMods = st.requiredMods.filter((x: any) => x && typeof x.name === 'string').slice(0, 128);
    if (typeof st.enforceMods === 'boolean') d.enforceMods = st.enforceMods;
    if (typeof st.strictLocks === 'boolean') d.strictLocks = st.strictLocks;
    if (typeof st.allowInit === 'boolean') d.allowInit = st.allowInit;
    if (st.visibility === 'public' || st.visibility === 'private') d.visibility = st.visibility;
    if (typeof st.title === 'string') d.title = st.title.slice(0, 64);
    if (typeof st.topic === 'string') d.topic = st.topic.slice(0, 96);
    if (typeof st.map === 'string') d.map = st.map.slice(0, 64);
    if (typeof st.world === 'string') d.world = st.world.slice(0, 64);
  }
  if (typeof m.code === 'string' && /^[A-Z2-9]{4,8}$/.test(m.code)) {
    session.code = m.code;
    if (byCode) byCode.set(m.code, session.sessionId);
  }
  if (typeof m.createdAt === 'number') session.createdAt = m.createdAt;
  if (typeof m.creatorHash === 'string' && /^[0-9a-f]{64}$/.test(m.creatorHash)) session.creatorHash = m.creatorHash;
  if (Array.isArray(m.clients)) {
    for (const c of m.clients.slice(0, 256)) {
      if (!c || typeof c.clientId !== 'string' || !c.clientId || c.clientId.length > 64) continue;
      const role = (c.role === 'host' || c.role === 'admin' || c.role === 'editor' || c.role === 'viewer') ? c.role : 'editor';
      session.clients.set(c.clientId, {
        ws: null, name: typeof c.name === 'string' ? c.name.slice(0, 48) : 'anon', role, ready: false, connected: false,
        lastAck: 0, lastSeen: 0, connectedAt: 0,
        eemVersion: typeof c.eemVersion === 'string' ? c.eemVersion.slice(0, 16) : '',
        armaVersion: typeof c.armaVersion === 'string' ? c.armaVersion.slice(0, 32) : '',
        mods: [], branch: 'main', tokenHash: typeof c.tokenHash === 'string' ? c.tokenHash : '',
        color: (typeof c.color === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(c.color)) ? c.color : undefined
      });
    }
  }
  if (typeof m.hostId === 'string' && session.clients.has(m.hostId)) session.hostId = m.hostId;
  if (Array.isArray(m.branches)) {
    for (const b of m.branches.slice(0, 64)) {
      if (!b || typeof b.name !== 'string' || b.name === 'main' || session.branches.has(b.name)) continue;
      session.branches.set(b.name, {
        name: b.name, base: Number.isInteger(b.base) ? b.base : 0, head: Number.isInteger(b.base) ? b.base : 0, seq: 0,
        parent: (typeof b.parent === 'string' && b.parent !== b.name && /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(b.parent)) ? b.parent : 'main',
        merged: !!b.merged, createdAt: typeof b.createdAt === 'number' ? b.createdAt : Date.now(),
        by: typeof b.by === 'string' ? b.by.slice(0, 64) : '', label: typeof b.label === 'string' ? b.label.slice(0, 80) : ''
      });
    }
  }
  if (Array.isArray(m.deleted) && session.deletedBranches) for (const n of m.deleted.slice(0, 256)) if (typeof n === 'string') session.deletedBranches.add(n);
}

/** Recompute each branch's head ref and dense seq from the op log. */
function rebuildBranchRefs(session: SessionState): void {
  for (const b of session.branches.values()) { b.seq = 0; b.head = b.name === 'main' ? 0 : b.base; }
  for (const op of session.ops) {
    const name = typeof op.branch === 'string' && op.branch ? op.branch : 'main';
    let b = session.branches.get(name);
    if (!b) {
      if (session.deletedBranches && session.deletedBranches.has(name)) continue;
      // Legacy log written before meta existed: keep the branch visible.
      b = { name, base: 0, head: 0, seq: 0, merged: false, createdAt: Date.now(), by: '', label: '' };
      session.branches.set(name, b);
    }
    b.seq = Math.max(b.seq, Number.isInteger(op.seq) ? (op.seq as number) : b.seq + 1);
    if (op.revision > b.head) b.head = op.revision;
  }
}

module.exports = { SessionStore, createSessionState, makeCode, hashPassword, verifyPassword, defaultSettings, publicSettings, applySettings, sessionMeta, applyMeta, rebuildBranchRefs };
