'use strict';
// Lobby rules: roles, permissions, join checks. Pure logic (no sockets).
const protocol: {
  normalizeCode(code: unknown): string;
  validCode(code: unknown): boolean;
  validRole(role: unknown): role is Role;
  sanitizeSettings(input: unknown): SettingsInput;
  sanitizeModList(input: unknown): ModEntry[];
  missingMods(required: ModEntry[] | undefined, clientMods: ModEntry[] | undefined): ModEntry[];
  eemMajor(v: unknown): number | null;
  EEM_VERSION: string;
  DEFAULT_PERMISSIONS: Permissions;
} = require('./protocol.ts');
const {
  normalizeCode, validRole, sanitizeSettings, sanitizeModList,
  missingMods, eemMajor, EEM_VERSION, DEFAULT_PERMISSIONS
} = protocol;
const { clientColor }: { clientColor(session: SessionState, clientId: string): string } = require('./presence.ts');
import type { ClientRecord, ModEntry, Permissions, Role, SessionSettings, SessionState, SettingsInput, WsMessage } from './types.ts';

/** Result of checkJoin when the join is allowed. */
export interface JoinOk {
  ok: true;
  session: SessionState | null;
  isNew: boolean;
  sessionId: string;
  mods: ModEntry[];
  missing: ModEntry[];
  /** D1: the joiner asked to be detached (different terrain, no op traffic). */
  detached?: boolean;
}
/** Result of checkJoin when the join is denied. */
export interface JoinFail {
  ok: false;
  code: string;
  detail: string;
  session?: SessionState | null;
  missing?: ModEntry[];
  /** K1, on `world-mismatch`: the terrain (and mods) the session needs. */
  world?: string;
  requiredMods?: ModEntry[];
}
/** Return type of checkJoin: either a successful or failed join. */
export type JoinCheck = JoinOk | JoinFail;

/** Role of clientId in session, or null if unknown/absent. */
function roleOf(session: SessionState, clientId: string | null): Role | null {
  if (!clientId) return null;
  const c: ClientRecord | undefined = session.clients.get(clientId);
  return c ? c.role : null;
}

function isPrivileged(session: SessionState, clientId: string | null): boolean {
  const r = roleOf(session, clientId);
  return r === 'host' || r === 'admin';
}

// Can this client perform an action gated by permission `perm`?
function canDo(session: SessionState, clientId: string | null, perm: string): boolean {
  const r = roleOf(session, clientId);
  if (!r) return false;
  if (r === 'host' || r === 'admin') return true;
  if (r === 'viewer') return false;
  const perms = (session.settings && session.settings.permissions) || DEFAULT_PERMISSIONS;
  return (perms as unknown as Record<string, unknown>)[perm] !== false;
}

function connectedCount(session: SessionState): number {
  let n = 0;
  for (const c of session.clients.values()) if (c.connected) n += 1;
  return n;
}

/** Sanitized lobby.state broadcast payload (no password material). */
function publicLobbyState(session: SessionState): WsMessage {
  const { publicSettings }: {
    publicSettings(session: SessionState): {
      maxPlayers: number; hasPassword: boolean; permissions: Permissions;
      requiredMods: ModEntry[]; enforceMods: boolean;
    };
  } = require('./session.ts');
  return {
    v: 1,
    kind: 'lobby.state',
    sessionId: session.sessionId,
    hostId: session.hostId,
    settings: publicSettings(session),
    maxPlayers: session.settings.maxPlayers,
    clients: Array.from(session.clients.entries()).map(([id, c]) => ({
      clientId: id, name: c.name, role: c.role, ready: !!c.ready,
      connected: !!c.connected, lastSeen: c.lastSeen || 0,
      color: clientColor(session, id),
      detached: c.detached ? true : undefined
    })),
    testProposal: session.testProposal ? {
      id: session.testProposal.id, mode: session.testProposal.mode,
      from: session.testProposal.from, fromName: session.testProposal.fromName,
      accept: session.testProposal.accept.slice(),
      decline: session.testProposal.decline.slice(),
      atRevision: session.testProposal.atRevision,
      joinHint: session.testProposal.joinHint || ''
    } : null
  };
}

// Validate a join/create request. Returns { ok: true, … } or { ok: false, code, detail }.
/** Pure admission check: resolves by code/id, then applies the version gate,
 *  password, capacity and mod checks. Does NOT mutate (server.ts does that). */
function checkJoin(store: { get(id: string): SessionState | undefined; getByCode(code: string): SessionState | null }, msg: WsMessage): JoinCheck {
  const code = normalizeCode(msg.code || '');
  let session: SessionState | null = null;
  if (code) {
    if (!protocol.validCode(code)) return { ok: false, code: 'bad-code', detail: 'code format' };
    session = store.getByCode(code);
    if (!session) return { ok: false, code: 'bad-code', detail: 'unknown code' };
  } else {
    const sessionId = String(msg.sessionId || '');
    if (!sessionId) return { ok: false, code: 'join-missing-ids', detail: 'sessionId or code required' };
    session = store.get(sessionId) || null;
  }

  // EEM addon version gate (major must match; absent = legacy client, allowed).
  if (msg.eemVersion !== undefined && msg.eemVersion !== '') {
    const got = eemMajor(msg.eemVersion);
    const want = eemMajor(EEM_VERSION);
    if (got === null || got !== want) {
      return { ok: false, code: 'incompatible-eem', detail: `client ${msg.eemVersion}, server wants major ${want} (server ${EEM_VERSION})` };
    }
  }

  const crypto = require('crypto');
  const requestedId = String(msg.sessionId || '');
  const sessionId = session ? session.sessionId : requestedId;
  const mods = sanitizeModList(msg.mods);

  if (session) {
    // Password gate.
    // A member coming back with the resume token this server issued to its clientId (after an
    // Eden preview, a dropped socket, a Rejoin click) was admitted with the password already:
    // the 256-bit token is the proof, so the password is not asked again. A kicked member has
    // no record any more, so this never re-admits one.
    const back = typeof msg.clientId === 'string' ? session.clients.get(msg.clientId) : undefined;
    const { tokenMatches }: { tokenMatches(token: unknown, tokenHash: string | undefined): boolean } = require('./limits.ts');
    const resumed = !!(back && tokenMatches(msg.resumeToken, back.tokenHash));
    if (session.settings.password && !resumed) {
      const { verifyPassword }: { verifyPassword(password: string, material: { salt: string; hash: string }): boolean } = require('./session.ts');
      const attempt = typeof msg.password === 'string' ? msg.password.slice(0, 128) : '';
      if (!verifyPassword(attempt, session.settings.password)) {
        return { ok: false, code: 'wrong-password', detail: 'incorrect session password' };
      }
    }
    // Capacity (rejoining clients don't consume a slot).
    const rejoin = typeof msg.clientId === 'string' && session.clients.has(msg.clientId);
    const srvCap = Number((store as { maxPlayersCap?: number }).maxPlayersCap) || 256;
    const effMax = Math.min(session.settings.maxPlayers, srvCap);
    if (!rejoin && connectedCount(session) >= effMax) {
      return { ok: false, code: 'session-full', detail: `max ${effMax} players` };
    }
    // K1: terrain check. Only when the joiner states its worldName (an older
    // client sends none and is let through, exactly as before), and only against
    // a session that recorded one. The refusal names the terrain and the mods so
    // the client can tell the user what to load.
    const wantWorld = typeof msg.world === 'string' ? msg.world.trim() : '';
    const haveWorld = session.settings.world || session.settings.map || '';
    // D1: a joiner that says `detached: true` accepts to stay out of the mission (no ops in
    // either direction), so neither the terrain nor the mods can matter to it.
    const detached = msg.detached === true;
    if (!detached && wantWorld && haveWorld && wantWorld.toLowerCase() !== haveWorld.toLowerCase()) {
      return {
        ok: false, code: 'world-mismatch',
        detail: `this session is on terrain "${haveWorld}", you have "${wantWorld}"`,
        world: haveWorld,
        requiredMods: (session.settings.requiredMods || []).map((m) => Object.assign({}, m))
      };
    }
    // Mod enforcement.
    const missing = missingMods(session.settings.requiredMods, mods);
    if (!detached && session.settings.enforceMods && missing.length > 0) {
      return {
        ok: false, code: 'missing-mods',
        detail: missing.map((m) => m.name).join(', '),
        missing: missing.map((m) => ({ name: m.name, version: m.version || '', workshopId: m.workshopId || '' }))
      };
    }
    return { ok: true, session, isNew: false, sessionId, mods, missing, detached };
  }

  // Implicit create via join (back-compat): brand-new session.
  return { ok: true, session: null, isNew: true, sessionId, mods, missing: [] };
}

/** Validate a role assignment. Returns null if allowed, else error code string. */
function checkRoleChange(session: SessionState, actorId: string | null, targetId: string, role: unknown): string | null {
  if (!validRole(role)) return 'bad-role';
  if (!session.clients.has(targetId)) return 'unknown-client';
  const actor = roleOf(session, actorId);
  if (actor === 'host') {
    // Host may assign anything, including transferring host (self becomes admin).
    if (targetId === actorId && role !== 'host') return 'role-denied';
    return null;
  }
  if (actor === 'admin') {
    if (targetId === session.hostId) return 'role-denied';
    const target = roleOf(session, targetId);
    if (target === 'host' || target === 'admin') return 'role-denied';
    if (role !== 'editor' && role !== 'viewer') return 'role-denied';
    return null;
  }
  return 'role-denied';
}

module.exports = {
  roleOf, isPrivileged, canDo, connectedCount, publicLobbyState, checkJoin, checkRoleChange
};
