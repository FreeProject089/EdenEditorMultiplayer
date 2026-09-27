'use strict';
// Lobby rules: roles, permissions, join checks. Pure logic (no sockets).
const {
  normalizeCode, validRole, sanitizeSettings, sanitizeModList,
  missingMods, eemMajor, EEM_VERSION, DEFAULT_PERMISSIONS
} = require('./protocol');

function roleOf(session, clientId) {
  const c = session.clients.get(clientId);
  return c ? c.role : null;
}

function isPrivileged(session, clientId) {
  const r = roleOf(session, clientId);
  return r === 'host' || r === 'admin';
}

// Can this client perform an action gated by permission `perm`?
function canDo(session, clientId, perm) {
  const r = roleOf(session, clientId);
  if (!r) return false;
  if (r === 'host' || r === 'admin') return true;
  if (r === 'viewer') return false;
  const perms = (session.settings && session.settings.permissions) || DEFAULT_PERMISSIONS;
  return perms[perm] !== false;
}

function connectedCount(session) {
  let n = 0;
  for (const c of session.clients.values()) if (c.connected) n += 1;
  return n;
}

function publicLobbyState(session) {
  const { publicSettings } = require('./session');
  return {
    v: 1,
    kind: 'lobby.state',
    sessionId: session.sessionId,
    hostId: session.hostId,
    settings: publicSettings(session),
    maxPlayers: session.settings.maxPlayers,
    clients: Array.from(session.clients.entries()).map(([id, c]) => ({
      clientId: id, name: c.name, role: c.role, ready: !!c.ready,
      connected: !!c.connected, lastSeen: c.lastSeen || 0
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
// Does NOT mutate (mutation happens in server.js after success).
function checkJoin(store, msg) {
  const code = normalizeCode(msg.code || '');
  let session = null;
  if (code) {
    if (!require('./protocol').validCode(code)) return { ok: false, code: 'bad-code', detail: 'code format' };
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

  const isNew = !session;
  const crypto = require('crypto');
  const requestedId = String(msg.sessionId || '');
  const sessionId = session ? session.sessionId : requestedId;
  const mods = sanitizeModList(msg.mods);

  if (session) {
    // Password gate.
    if (session.settings.password) {
      const { hashPassword } = require('./session');
      const attempt = typeof msg.password === 'string' ? msg.password : '';
      if (hashPassword(attempt, session.settings.password.salt) !== session.settings.password.hash) {
        return { ok: false, code: 'wrong-password', detail: 'incorrect session password' };
      }
    }
    // Capacity (rejoining clients don't consume a slot).
    const rejoin = msg.clientId && session.clients.has(msg.clientId);
    if (!rejoin && connectedCount(session) >= session.settings.maxPlayers) {
      return { ok: false, code: 'session-full', detail: `max ${session.settings.maxPlayers} players` };
    }
    // Mod enforcement.
    const missing = missingMods(session.settings.requiredMods, mods);
    if (session.settings.enforceMods && missing.length > 0) {
      return {
        ok: false, code: 'missing-mods',
        detail: missing.map((m) => m.name).join(', '),
        missing: missing.map((m) => ({ name: m.name, version: m.version || '', workshopId: m.workshopId || '' }))
      };
    }
    return { ok: true, session, isNew: false, mods, missing };
  }

  // Implicit create via join (back-compat): brand-new session.
  return { ok: true, session: null, isNew: true, sessionId, mods, missing: [] };
}

// Validate role assignment. Returns null if allowed, else error code string.
function checkRoleChange(session, actorId, targetId, role) {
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
