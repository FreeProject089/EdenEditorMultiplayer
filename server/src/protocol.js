'use strict';
// EEM protocol v1 — validation + envelope helpers. No dependencies.
//
// Additive lobby/version/test layer (still v1 on the wire):
// - short session codes, password, capacity
// - roles (host/admin/editor/viewer) + per-action permissions
// - client version handshake (EEM addon + Arma) + mod manifest check
// - multiplayer test proposal flow

const PROTOCOL_VERSION = 1;

// Must match addon CfgPatches EEM versionStr (see docs/COMPAT.md).
const EEM_VERSION = '0.2.0';
function eemMajor(v) {
  const m = String(v || '').match(/^(\d+)\./);
  return m ? parseInt(m[1], 10) : null;
}

const CLIENT_KINDS = new Set([
  'session.create', 'session.join', 'session.leave', 'session.list', 'session.close',
  'op.submit', 'sync.request', 'snapshot.request',
  'snapshot.create', 'snapshot.list', 'snapshot.restore', 'sync.verify',
  'presence.update', 'lock.request', 'lock.release', 'ping',
  'lobby.update', 'lobby.settings', 'lobby.role', 'lobby.kick',
  'test.propose', 'test.vote', 'test.start', 'test.return'
]);

const OP_TYPES = new Set([
  'entity.create', 'entity.delete', 'entity.transform',
  'entity.attribute', 'entity.type',
  'connection.add', 'connection.remove',
  'mission.attribute', 'undo.inverse'
]);

const ROLES = ['host', 'admin', 'editor', 'viewer'];

// Permission flags. Meaning: "may a client with role EDITOR do this?"
// host/admin: always allowed. viewer: never allowed op.submit.
const DEFAULT_PERMISSIONS = {
  edit: true,    // entity/connection/mission ops
  undo: true,    // undo.inverse
  save: true,    // snapshot.create
  restore: false,// snapshot.restore (destructive)
  test: true,    // test.propose (start stays host/admin)
  lock: true     // lock.request/release
};

// Which permission gate guards each op type.
const OP_PERMISSION = {
  'entity.create': 'edit', 'entity.delete': 'edit', 'entity.transform': 'edit',
  'entity.attribute': 'edit', 'entity.type': 'edit',
  'connection.add': 'edit', 'connection.remove': 'edit',
  'mission.attribute': 'edit', 'undo.inverse': 'undo'
};

// 6-char unambiguous codes (no 0/O/1/I/L).
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_RE = /^[A-Z2-9]{4,8}$/;

function isObject(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
function isNonEmptyString(x) { return typeof x === 'string' && x.length > 0; }

function normalizeCode(code) {
  if (typeof code !== 'string') return '';
  return code.trim().toUpperCase();
}

function validCode(code) {
  return CODE_RE.test(normalizeCode(code));
}

function validRole(role) {
  return ROLES.includes(role);
}

function sanitizeSettings(input) {
  const out = {};
  if (!isObject(input)) return out;
  if (typeof input.password === 'string' && input.password.length <= 128) out.password = input.password;
  if (Number.isInteger(input.maxPlayers) && input.maxPlayers >= 1 && input.maxPlayers <= 64) out.maxPlayers = input.maxPlayers;
  if (isObject(input.permissions)) {
    out.permissions = {};
    for (const k of Object.keys(DEFAULT_PERMISSIONS)) {
      if (typeof input.permissions[k] === 'boolean') out.permissions[k] = input.permissions[k];
    }
  }
  if (Array.isArray(input.requiredMods)) {
    out.requiredMods = input.requiredMods
      .filter((m) => m && typeof m.name === 'string' && m.name.length > 0 && m.name.length <= 128)
      .slice(0, 128)
      .map((m) => ({
        name: m.name,
        version: typeof m.version === 'string' ? m.version.slice(0, 32) : '',
        workshopId: typeof m.workshopId === 'string' ? m.workshopId.slice(0, 32) : ''
      }));
  }
  if (typeof input.enforceMods === 'boolean') out.enforceMods = input.enforceMods;
  return out;
}

function sanitizeModList(input) {
  if (!Array.isArray(input)) return [];
  return input
    .filter((m) => m && typeof m.name === 'string' && m.name.length > 0 && m.name.length <= 128)
    .slice(0, 512)
    .map((m) => ({
      name: m.name,
      version: typeof m.version === 'string' ? m.version.slice(0, 32) : ''
    }));
}

// Names present in required but absent from client (case-insensitive).
function missingMods(required, clientMods) {
  const have = new Set((clientMods || []).map((m) => String(m.name || '').toLowerCase()));
  return (required || []).filter((r) => !have.has(String(r.name || '').toLowerCase()));
}

function validateEnvelope(msg) {
  if (!isObject(msg)) return 'not-an-object';
  if (msg.v !== PROTOCOL_VERSION) return 'version-mismatch';
  if (!isNonEmptyString(msg.kind)) return 'missing-kind';
  if (!CLIENT_KINDS.has(msg.kind)) return 'unknown-kind';
  return null;
}

// Client-submitted op must have revision 0 (server stamps authority).
function validateOp(op) {
  if (!isObject(op)) return 'op-not-an-object';
  for (const f of ['operationId', 'clientId', 'sessionId', 'type', 'entityId']) {
    if (!isNonEmptyString(op[f])) return `op-missing-${f}`;
  }
  if (!OP_TYPES.has(op.type)) return 'op-unknown-type';
  if (op.revision !== 0 && op.revision !== undefined) return 'op-revision-must-be-0';
  if (op.payload !== undefined && !isObject(op.payload) && !Array.isArray(op.payload)) return 'op-bad-payload';
  if (op.baseRevision !== undefined && (!Number.isInteger(op.baseRevision) || op.baseRevision < 0)) return 'op-bad-baseRevision';
  if (typeof op.timestamp !== 'number') return 'op-missing-timestamp';
  return null;
}

function errorFrame(code, detail) {
  return JSON.stringify({ v: PROTOCOL_VERSION, kind: 'error', code, detail: detail || '' });
}

module.exports = {
  PROTOCOL_VERSION, EEM_VERSION, eemMajor, CLIENT_KINDS, OP_TYPES,
  ROLES, DEFAULT_PERMISSIONS, OP_PERMISSION,
  CODE_ALPHABET, CODE_RE,
  validateEnvelope, validateOp, errorFrame, isObject,
  normalizeCode, validCode, validRole, sanitizeSettings, sanitizeModList, missingMods
};
