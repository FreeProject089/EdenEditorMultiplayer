'use strict';
/** Protocol version 1 — validation + envelope helpers. Zero dependencies.
 *
 * Additive lobby/version/test layer (still v1 on the wire):
 * - short session codes, password, capacity
 * - roles (host/admin/editor/viewer) + per-action permissions
 * - client version handshake (EEM addon + Arma) + mod manifest check
 * - multiplayer test proposal flow */
import type { ModEntry, Permissions, Role, SettingsInput, Visibility } from './types.ts';

/** Wire protocol version negotiated on every connect. */
const PROTOCOL_VERSION = 1;

// Must match addon CfgPatches EEM versionStr (see docs/COMPAT.md).
const EEM_VERSION = '0.4.9';
function eemMajor(v: unknown): number | null {
  const m = String(v || '').match(/^(\d+)\./);
  return m ? parseInt(m[1], 10) : null;
}

const CLIENT_KINDS: Set<string> = new Set([
  'session.create', 'session.join', 'session.leave', 'session.list', 'session.close',
  'op.submit', 'sync.request', 'snapshot.request', 'session.export',
  'snapshot.create', 'snapshot.list', 'snapshot.restore', 'sync.verify',
  'presence.update', 'live.update', 'ping.add', 'lock.request', 'lock.release', 'ping',
  // Desync auto-heal (additive): per-entity digest pages, then the authoritative
  // state of just the entities that differ.
  'sync.digests', 'sync.entities',
  // Resync (additive): the whole folded state at the head, for a client that wants to
  // reconcile its Eden against the server (create missing, delete extra, patch attributes).
  'sync.full',
  'lobby.update', 'lobby.settings', 'lobby.role', 'lobby.kick',
  // Opens the web control surface in the OS browser. The Eden dialog does not
  // render it - there is no webview control in RscDisplayEEM - so the client
  // asks the launcher to, and the launcher is already serving the HTML.
  'ui.open',
  // Put a connected Eden client into a session on the browser's say-so.
  // See server.ts 'client.join' for why this is routed by clientId.
  'client.join',
  'test.propose', 'test.vote', 'test.start', 'test.return',
  // Phase 12: git-like history.
  'diff.get', 'session.revert', 'snapshot.diff',
  'branch.create', 'branch.list', 'branch.switch', 'branch.delete', 'branch.merge',
  // Read-only query for the in-game panel (contract C1): answered with a
  // `ui.result` frame carrying the same JSON the launcher's HTTP views serve.
  'ui.query',
  // Mission files (0.4.8): the files of the saved mission folder, never mission.sqm. Spoken by the
  // extension, not by SQF; see server/src/mfiles.ts and docs/PROTOCOL.md "Mission files".
  'mfile.mission', 'mfile.put', 'mfile.del', 'mfile.get', 'mfile.resolve', 'mfile.list'
]);

// ---- Limits (hostile-input hardening) -----------------------------------------
/** Largest WebSocket message we accept from a client (bytes). */
const MAX_FRAME_BYTES = 1024 * 1024;
/** Largest HTTP request body (bytes). Ops are capped far below this. */
const MAX_HTTP_BODY_BYTES = 256 * 1024;
/** A single op, serialised, may not exceed this many characters. 32 KB until 2026-10-21; raised so a full
 *  modded loadout (ACE items, several thousand values) and an arsenal box list fit in one `a.` op. */
const MAX_OP_JSON = 96 * 1024;
const MAX_ID_LEN = 64;
const MAX_KEY_LEN = 128;
const MAX_ATTRS = 160;
/** Server->client frames longer than this are fragmented for clients that
 *  advertised the `frag` capability (contract C2). */
const FRAG_THRESHOLD = 7000;
const MAX_SESSION_ID_LEN = 64;
const SESSION_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const OP_TYPES: Set<string> = new Set([
  'entity.create', 'entity.delete', 'entity.transform',
  'entity.attribute', 'entity.type',
  'connection.add', 'connection.remove',
  'mission.attribute', 'undo.inverse'
]);

const ROLES: Role[] = ['host', 'admin', 'editor', 'viewer'];

// Permission flags. Meaning: "may a client with role EDITOR do this?"
// host/admin: always allowed. viewer: never allowed op.submit.
const DEFAULT_PERMISSIONS: Permissions = {
  edit: true,    // entity/connection/mission ops
  undo: true,    // undo.inverse
  save: true,    // snapshot.create
  restore: false,// snapshot.restore (destructive)
  test: true,    // test.propose (start stays host/admin)
  lock: true     // lock.request/release
};

// Which permission gate guards each op type.
const OP_PERMISSION: Record<string, keyof Permissions> = {
  'entity.create': 'edit', 'entity.delete': 'edit', 'entity.transform': 'edit',
  'entity.attribute': 'edit', 'entity.type': 'edit',
  'connection.add': 'edit', 'connection.remove': 'edit',
  'mission.attribute': 'edit', 'undo.inverse': 'undo'
};

// 6-char unambiguous codes (no 0/O/1/I/L).
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_RE = /^[A-Z2-9]{4,8}$/;

// Branch names (Phase 12). 'main' is reserved (see gitops.ts).
const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

function isObject(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}
function isNonEmptyString(x: unknown): x is string {
  return typeof x === 'string' && x.length > 0;
}

/** Resolve a join-code string to uppercase; returns '' for non-strings. */
function normalizeCode(code: unknown): string {
  if (typeof code !== 'string') return '';
  return code.trim().toUpperCase();
}

/** Check whether a code matches the 6-char unambiguous alphabet. */
function validCode(code: unknown): boolean {
  return CODE_RE.test(normalizeCode(code));
}

function validRole(role: unknown): role is Role {
  return typeof role === 'string' && (ROLES as readonly string[]).includes(role);
}

/** Visibility is a closed set of two strings; anything else is rejected
 *  rather than coerced, so a typo cannot silently make a private lobby
 *  public (or the reverse). */
function validVisibility(v: unknown): v is Visibility {
  return v === 'public' || v === 'private';
}

/** Display strings are trimmed and length-capped: they reach an Arma dialog
 *  with no text wrapping, and an unbounded title is a way to break the layout. */
function cleanText(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length === 0) return undefined;
  return t.slice(0, max);
}

const MAX_PLAYERS_PER_SESSION = 256; // hard ceiling; the server default is 128 (EEM_MAX_PLAYERS)

function sanitizeSettings(input: unknown): SettingsInput {
  const out: SettingsInput = {};
  if (!isObject(input)) return out;
  if (typeof input.password === 'string' && input.password.length <= 128) out.password = input.password;
  // The terrain the scenario is on, reported by the host's client.
  //
  // Kept as a bounded free string on purpose. The server has no list of Arma
  // terrains and must not grow one: a CUP map, a private mod and an official
  // DLC are all "a name a client can read", and the launcher is where a name
  // becomes "Tanoa (Arma 3: Contact)". A whitelist here would reject exactly
  // the custom maps this feature exists to identify.
  //
  // Stripped rather than rejected, because a name with an apostrophe or an
  // accented letter is a real terrain name and dropping the whole field over it
  // would make the lobby say nothing, which is the failure this is meant to fix.
  if (typeof input.map === 'string') {
    // biome/format/escape characters have no place in a name shown in a list
    out.map = input.map.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 64);
  }
  // Clamp, do not drop.
  //
  // This used to be `(input.maxPlayers >= 1 && input.maxPlayers <= 64)`, so
  // asking for 68 left the key out of the sanitised settings entirely and the
  // session kept its DEFAULT of 16. No error, no clamp, no message: a host who
  // typed 100 into the Eden dialog's "MAX PLAYERS" field got a 16-player room
  // and nothing anywhere said so. Found by tests/stress.test.ts, which asked for
  // 66 clients and was told "session-full max 16 players".
  //
  // Bounding is the right answer because the request is still understood: a host
  // asking for more than the ceiling gets the ceiling, which is a room they can
  // fill, instead of the default, which is a room they did not ask for and
  // cannot explain.
  if (Number.isInteger(input.maxPlayers) && (input.maxPlayers as number) >= 1) {
    out.maxPlayers = Math.min(input.maxPlayers as number, MAX_PLAYERS_PER_SESSION);
  }
  if (isObject(input.permissions)) {
    const perms: Partial<Permissions> = {};
    for (const k of Object.keys(DEFAULT_PERMISSIONS) as (keyof Permissions)[]) {
      if (typeof input.permissions[k] === 'boolean') perms[k] = input.permissions[k] as boolean;
    }
    out.permissions = perms;
  }
  // K1: the terrain (worldName) a joiner must have. Same bounded free string as
  // `map` - the server has no list of terrains - and it is mirrored into `map`
  // so the lobby list, which has always shown `map`, shows it too.
  if (typeof input.world === 'string') {
    const w = input.world.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 64);
    // 'empty' is Arma's no-terrain launch flag, not a terrain: a session recorded
    // with it made every joiner refuse to join (measured 2026-10-06).
    out.world = w.toLowerCase() === 'empty' ? '' : w;
    if (out.map === undefined) out.map = out.world;
  }
  if (Array.isArray(input.requiredMods)) {
    // Two shapes are accepted and normalised to one that carries both spellings:
    //  - the manifest form  {name, version, workshopId}   (client mod list, enforceMods)
    //  - the K1 content form {mod, classes}               (what the mission uses)
    const rm: ModEntry[] = [];
    for (const m of input.requiredMods.slice(0, 128)) {
      if (!m || typeof m !== 'object') continue;
      const mm = m as Record<string, unknown>;
      const raw = typeof mm.name === 'string' && mm.name ? mm.name : (typeof mm.mod === 'string' ? mm.mod : '');
      const nm = raw.replace(/[\x00-\x1f\x7f]/g, '').trim();
      if (nm.length === 0 || nm.length > 128) continue;
      const e: ModEntry & { mod?: string } = {
        name: nm,
        mod: nm,
        version: typeof mm.version === 'string' ? (mm.version as string).slice(0, 32) : '',
        workshopId: typeof mm.workshopId === 'string' ? (mm.workshopId as string).slice(0, 32) : '',
        classes: (typeof mm.classes === 'number' && Number.isInteger(mm.classes) && mm.classes >= 0) ? Math.min(mm.classes, 1000000) : 0
      };
      rm.push(e);
    }
    out.requiredMods = rm;
  }
  if (typeof input.enforceMods === 'boolean') out.enforceMods = input.enforceMods;
  if (typeof input.strictLocks === 'boolean') out.strictLocks = input.strictLocks;
  if (typeof input.allowInit === 'boolean') out.allowInit = input.allowInit;
  if (validVisibility(input.visibility)) out.visibility = input.visibility;
  const title = cleanText(input.title, 64);
  if (title !== undefined) out.title = title;
  const topic = cleanText(input.topic, 96);
  if (topic !== undefined) out.topic = topic;
  return out;
}

function sanitizeModList(input: unknown): ModEntry[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((m) => m && typeof (m as ModEntry).name === 'string' && ((m as ModEntry).name as string).length > 0 && ((m as ModEntry).name as string).length <= 128)
    .slice(0, 512)
    .map((m) => {
      const mm = m as Record<string, unknown>;
      return {
        name: mm.name as string,
        version: typeof mm.version === 'string' ? (mm.version as string).slice(0, 32) : ''
      };
    });
}

// Names present in required but absent from client (case-insensitive).
function missingMods(required: ModEntry[] | undefined, clientMods: ModEntry[] | undefined): ModEntry[] {
  const have = new Set((clientMods || []).map((m) => String(m.name || '').toLowerCase()));
  return (required || []).filter((r) => !have.has(String(r.name || '').toLowerCase()));
}

/** True when a parsed JSON value nests at most `max` levels. Iterative: a hostile 30000-deep array is
 *  measured without recursing. Every legitimate client message is under 16 levels (an op payload is
 *  limited to 12), so the envelope cap is 32. Before this check a deep array in a field the handler
 *  coerces with String() (lock.request, branch.create, lobby.role) threw "Maximum call stack size
 *  exceeded" from inside the handler: caught, but a CWE-674 on every code path that touches a field. */
function jsonNestOk(root: unknown, max: number): boolean {
  if (root === null || typeof root !== 'object') return true;
  const stack: [unknown, number][] = [[root, 1]];
  while (stack.length) {
    const [v, d] = stack.pop() as [unknown, number];
    if (d > max) return false;
    if (Array.isArray(v)) { for (const x of v) if (x !== null && typeof x === 'object') stack.push([x, d + 1]); }
    else if (v !== null && typeof v === 'object') { for (const k of Object.keys(v as object)) { const x = (v as Record<string, unknown>)[k]; if (x !== null && typeof x === 'object') stack.push([x, d + 1]); } }
  }
  return true;
}
const MAX_MSG_NEST = 32;

/** Validate the wire envelope (v + kind). Returns an error code or null. */
function validateEnvelope(msg: unknown): string | null {
  if (!isObject(msg)) return 'not-an-object';
  if (!jsonNestOk(msg, MAX_MSG_NEST)) return 'too-deep';
  if (msg.v !== PROTOCOL_VERSION) return 'version-mismatch';
  if (!isNonEmptyString(msg.kind)) return 'missing-kind';
  if (!CLIENT_KINDS.has(msg.kind)) return 'unknown-kind';
  return null;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function boundedString(x: unknown, max: number): x is string {
  return typeof x === 'string' && x.length <= max;
}
function isVec3(x: unknown): boolean {
  return Array.isArray(x) && x.length === 3 && x.every((n) => typeof n === 'number' && Number.isFinite(n));
}
/** JSON value nesting depth check (values arrive from JSON.parse, so they are
 *  acyclic; the cap is what stops a deep chain overflowing a recursive fold). */
function depthOk(v: unknown, left: number): boolean {
  if (v === null || typeof v !== 'object') return true;
  if (left <= 0) return false;
  if (Array.isArray(v)) return v.every((x) => depthOk(x, left - 1));
  for (const k of Object.keys(v as object)) {
    if (FORBIDDEN_KEYS.has(k)) return false;
    if (!depthOk((v as Record<string, unknown>)[k], left - 1)) return false;
  }
  return true;
}
function optString(p: Record<string, unknown>, k: string, max: number): boolean {
  return p[k] === undefined || boundedString(p[k], max);
}

// Extension attributes: the Eden attributes of groups, waypoints, markers and
// triggers travel as entity attributes keyed "x." + name. The key is a short
// identifier and the value a bounded scalar or a flat list of at most 8 scalars:
// no nested object ever reaches the folded state or another client.
const EXT_KEY_RE = /^x\.[A-Za-z0-9_]{1,48}$/;
function extScalar(x: unknown): boolean {
  return typeof x === 'boolean' || (typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 1e9) || (typeof x === 'string' && x.length <= 20000);
}
function extValueOk(v: unknown): boolean {
  if (Array.isArray(v)) return v.length <= 8 && v.every((x) => extScalar(x) && (typeof x !== 'string' || x.length <= 200));
  return extScalar(v);
}


// Generic Eden attributes (additive): ANY attribute Eden knows for an entity, vanilla
// or modded (inventory, loadout, vehicle appearance, module arguments, ...), travels
// as an entity attribute keyed "a." + the Eden attribute name. The value is plain
// data only: boolean, finite number, string, or an array of those nested at most 7
// deep with at most 6000 values in all (3000 before 2026-10-21; the op as a whole stays under MAX_OP_JSON). An object, null or anything else is refused
// with `op-bad-attrs`. They are folded, snapshotted and relayed, and kept out of the
// convergence digest like "x." keys. `a._layer` carries the layer path of an entity.
const GEN_KEY_RE = /^a\.[A-Za-z0-9_]{1,64}$/;
const GEN_MAX_NODES = 6000;
function genValueOk(v: unknown): boolean {
  let nodes = 0;
  const walk = (x: unknown, depth: number): boolean => {
    nodes += 1;
    if (nodes > GEN_MAX_NODES || depth > 7) return false;
    if (typeof x === 'boolean') return true;
    if (typeof x === 'number') return Number.isFinite(x) && Math.abs(x) < 1e12;
    if (typeof x === 'string') return x.length <= 20000;
    if (Array.isArray(x)) return x.every((e) => walk(e, depth + 1));
    return false;
  };
  return walk(v, 0);
}
function attrKeyOk(k: string): boolean {
  if (k.startsWith('x.')) return EXT_KEY_RE.test(k);
  if (k.startsWith('a.')) return GEN_KEY_RE.test(k);
  return true;
}
function attrValueOk(k: string, v: unknown): boolean {
  if (k.startsWith('x.')) return extValueOk(v);
  if (k.startsWith('a.')) return genValueOk(v);
  return true;
}

// Code gate. Attributes whose value is SQF (init, condition, onActivation, statements,
// scripts, ...) are only accepted while the session setting `allowInit` is on. The
// clients enforce the same rule (EEM_allowInit); this is the server's own check so a
// modified client cannot push code into a session that forbids it. Only a non-empty
// STRING value can carry code, so a number or a boolean under a code-like name passes.
const CODE_TOKENS = new Set(['init', 'condition', 'statement', 'statements', 'script', 'scripts', 'expression', 'code', 'onplace', 'oncreate', 'onload', 'ontimer', 'oneach']);
const CODE_NAMES = new Set(['onactivation', 'ondeactivation']);
function isCodeKey(key: string): boolean {
  let name = key;
  if (name.startsWith('x.') || name.startsWith('a.')) name = name.slice(2);
  if (CODE_NAMES.has(name.toLowerCase())) return true;
  // Split on camelCase and underscores so "unitInit" and "Module_Code" match while
  // "description" (which merely contains "script") and "activationType" do not.
  const tokens = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split('_').filter((t) => t.length > 0);
  return tokens.some((t) => CODE_TOKENS.has(t));
}
function codeValue(v: unknown): boolean {
  if (typeof v === 'string') return v.length > 0;
  if (Array.isArray(v)) return v.some((e) => codeValue(e));
  return false;
}
/** True when the op writes SQF text into the mission (see the code gate above). */
function opCarriesCode(op: { type?: unknown; payload?: unknown }): boolean {
  const p = op.payload;
  if (!isObject(p)) return false;
  const q = p as Record<string, unknown>;
  switch (op.type) {
    case 'entity.create': {
      if (!isObject(q.attrs)) return false;
      const a = q.attrs as Record<string, unknown>;
      return Object.keys(a).some((k) => isCodeKey(k) && codeValue(a[k]));
    }
    case 'entity.attribute':
      return typeof q.key === 'string' && q.remove !== true && isCodeKey(q.key) && codeValue(q.value);
    case 'mission.attribute':
      return typeof q.key === 'string' && isCodeKey(q.key) && codeValue(q.value);
    case 'undo.inverse':
      return isObject(q.inverse) ? opCarriesCode(q.inverse as { type?: unknown; payload?: unknown }) : false;
    default:
      return false;
  }
}

/** Per-type payload validation. `inner` is true for the op wrapped by an
 *  undo.inverse: that inner op may not itself be an undo.inverse, which is
 *  what bounds the recursion. Returns an error code or null. */
function validatePayload(type: string, payload: unknown, inner?: boolean): string | null {
  if (payload === undefined) payload = {};
  if (type === 'entity.delete') {
    // The payload of a delete is always {}: bound it anyway. It used to be accepted
    // unchecked (a 30000-deep array was acked, logged and relayed to every client).
    if (Array.isArray(payload)) return payload.length <= 16 && depthOk(payload, 4) ? null : 'op-bad-payload';
    if (!isObject(payload)) return 'op-bad-payload';
    return Object.keys(payload).length <= 16 && depthOk(payload, 4) ? null : 'op-bad-payload';
  }
  if (!isObject(payload)) return 'op-bad-payload';
  const p = payload as Record<string, unknown>;
  if (!depthOk(p, 12)) return 'op-bad-payload';
  switch (type) {
    case 'entity.create': {
      if (!optString(p, 'kind', 32) || !optString(p, 'class', MAX_KEY_LEN)) return 'op-bad-payload';
      // K2: the mod the class comes from ('' = vanilla). Relayed to peers who
      // may not have it, so it is bounded and free of control characters.
      if (p.mod !== undefined && (!boundedString(p.mod, 64) || /[\x00-\x1f\x7f]/.test(p.mod))) return 'op-bad-payload';
      if (p.group !== undefined && (!boundedString(p.group, 128) || /[\x00-\x1f\x7f]/.test(p.group))) return 'op-bad-payload';
      // wpIndex (additive, 0.4.5): where in its group's route a waypoint was inserted. An integer, so a
      // fractional / huge / negative value is refused rather than silently clamped.
      if (p.wpIndex !== undefined && !(typeof p.wpIndex === 'number' && Number.isInteger(p.wpIndex) && p.wpIndex >= 0 && p.wpIndex <= 9999)) return 'op-bad-payload';
      if (p.position !== undefined && !isVec3(p.position)) return 'op-bad-position';
      if (p.rotation !== undefined && !isVec3(p.rotation)) return 'op-bad-rotation';
      if (p.attrs !== undefined) {
        if (!isObject(p.attrs)) return 'op-bad-attrs';
        const keys = Object.keys(p.attrs);
        if (keys.length > MAX_ATTRS) return 'op-bad-attrs';
        for (const k of keys) {
          if (k.length === 0 || k.length > MAX_KEY_LEN || FORBIDDEN_KEYS.has(k)) return 'op-bad-attrs';
          if (!attrKeyOk(k) || !attrValueOk(k, (p.attrs as Record<string, unknown>)[k])) return 'op-bad-attrs';
        }
      }
      return null;
    }
    case 'entity.transform': {
      if (p.position !== undefined && !isVec3(p.position)) return 'op-bad-position';
      if (p.rotation !== undefined && !isVec3(p.rotation)) return 'op-bad-rotation';
      if (p.scale !== undefined && !(typeof p.scale === 'number' && Number.isFinite(p.scale))) return 'op-bad-payload';
      // wpIndex (additive, 0.4.6): move a waypoint to this position in the route of its group. An integer,
      // refused (not clamped) when fractional, negative or huge, like the create form above.
      if (p.wpIndex !== undefined && !(typeof p.wpIndex === 'number' && Number.isInteger(p.wpIndex) && p.wpIndex >= 0 && p.wpIndex <= 9999)) return 'op-bad-payload';
      return null;
    }
    case 'entity.attribute': {
      if (!boundedString(p.key, MAX_KEY_LEN) || p.key.length === 0 || FORBIDDEN_KEYS.has(p.key)) return 'op-bad-attrs';
      if (p.remove !== undefined && typeof p.remove !== 'boolean') return 'op-bad-payload';
      if (!attrKeyOk(p.key)) return 'op-bad-attrs';
      if (p.remove !== true && !attrValueOk(p.key, p.value)) return 'op-bad-attrs';
      return null;
    }
    case 'entity.type': {
      // waypointType (additive, 0.4.4): the waypoint type (Move, SAD, Hold, ...) of a Waypoint entity.
      for (const k of ['objectType', 'logicType', 'waypointType']) {
        const v = p[k];
        if (v !== undefined && v !== null && !boundedString(v, MAX_KEY_LEN) && typeof v !== 'number') return 'op-bad-payload';
      }
      // A type change must name a type: an empty payload would be a silent no-op.
      if ((p.objectType === undefined || p.objectType === null) && (p.logicType === undefined || p.logicType === null) && (p.waypointType === undefined || p.waypointType === null)) return 'op-bad-payload';
      return null;
    }
    case 'connection.add':
    case 'connection.remove': {
      for (const k of ['connection', 'from', 'to']) {
        if (!boundedString(p[k], MAX_KEY_LEN) || (p[k] as string).length === 0) return 'op-bad-payload';
      }
      if (p.from === p.to) return 'op-bad-payload'; // a link to itself is never an Eden connection
      return null;
    }
    case 'mission.attribute': {
      if (p.section !== undefined && !boundedString(p.section, 64)) return 'op-bad-payload';
      if (!boundedString(p.key, MAX_KEY_LEN) || p.key.length === 0 || FORBIDDEN_KEYS.has(p.key)) return 'op-bad-attrs';
      // Plain data only: a bounded scalar, or an array of those (nested at most 7 deep, at most
      // 6000 values: a mission date is [y,m,d,h,min], a list attribute can be a list of lists).
      // Never an object, so no nested object ever reaches the mission state.
      const mv = p.value;
      if (mv !== undefined && mv !== null) {
        const scalar = (x: unknown): boolean => typeof x === 'boolean' || (typeof x === 'number' && Number.isFinite(x)) || (typeof x === 'string' && x.length <= 20000);
        if (Array.isArray(mv)) { if (!genValueOk(mv)) return 'op-bad-payload'; }
        else if (!scalar(mv)) return 'op-bad-payload';
      }
      return null;
    }
    case 'undo.inverse': {
      if (inner) return 'op-bad-payload'; // never nested
      if (p.undoes !== undefined && !boundedString(p.undoes, MAX_ID_LEN)) return 'op-bad-payload';
      const inv = p.inverse;
      if (!isObject(inv)) return 'op-bad-inverse';
      if (typeof inv.type !== 'string' || !OP_TYPES.has(inv.type) || inv.type === 'undo.inverse') return 'op-bad-inverse';
      if (inv.entityId !== undefined && !boundedString(inv.entityId, MAX_ID_LEN)) return 'op-bad-inverse';
      return validatePayload(inv.type, inv.payload, true);
    }
    default:
      return 'op-unknown-type';
  }
}

/** Validate a client-submitted op frame; returns error code or null. */
function validateOp(op: unknown): string | null {
  if (!isObject(op)) return 'op-not-an-object';
  for (const f of ['operationId', 'clientId', 'sessionId', 'type', 'entityId']) {
    if (!isNonEmptyString(op[f])) return `op-missing-${f}`;
    if ((op[f] as string).length > MAX_ID_LEN) return `op-too-long-${f}`;
  }
  // Any name Object.prototype owns (toString, hasOwnProperty, valueOf, ...) would resolve to an
  // inherited function in an entity map and get attributes written onto it (pentest P10).
  if (FORBIDDEN_KEYS.has(op.entityId as string) || (op.entityId as string) in Object.prototype) return 'op-bad-entityId';
  if (!OP_TYPES.has(op.type as string)) return 'op-unknown-type';
  if (op.revision !== 0 && op.revision !== undefined) return 'op-revision-must-be-0';
  if (op.payload !== undefined && !isObject(op.payload) && !Array.isArray(op.payload)) return 'op-bad-payload';
  if (op.baseRevision !== undefined && (!Number.isInteger(op.baseRevision) || (op.baseRevision as number) < 0)) return 'op-bad-baseRevision';
  // Branch tag (Phase 12). Optional: absent means 'main', so v1 clients that
  // predate branching keep working untouched.
  if (op.branch !== undefined) {
    if (typeof op.branch !== 'string' || !BRANCH_RE.test(op.branch) || op.branch.length > 40) return 'op-bad-branch';
  }
  // Batch tag (additive): every op one user action produced shares it, so undo can
  // invert the whole action. Optional, opaque, bounded; the server only relays it.
  if (op.batch !== undefined) {
    if (!boundedString(op.batch, MAX_ID_LEN) || op.batch.length === 0 || /[\x00-\x1f\x7f]/.test(op.batch)) return 'op-bad-batch';
  }
  if (typeof op.timestamp !== 'number' || !Number.isFinite(op.timestamp)) return 'op-missing-timestamp';
  const bad = validatePayload(op.type as string, op.payload);
  if (bad) return bad;
  if (op.type === 'undo.inverse') {
    // The inverse acts on the entity the wrapper names: nothing else.
    const inv = (op.payload as Record<string, unknown>).inverse as Record<string, unknown>;
    if (inv.entityId !== undefined && inv.entityId !== op.entityId) return 'op-bad-inverse';
  }
  let size = 0;
  try { size = JSON.stringify(op).length; } catch (_) { return 'op-not-serializable'; }
  if (size > MAX_OP_JSON) return 'op-too-large';
  return null;
}

/** Build a JSON wire frame for an error response (server -> client). */
function errorFrame(code: string, detail?: string): string {
  return JSON.stringify({ v: PROTOCOL_VERSION, kind: 'error', code, detail: detail || '' });
}

module.exports = {
  PROTOCOL_VERSION, EEM_VERSION, eemMajor, CLIENT_KINDS, OP_TYPES,
  MAX_FRAME_BYTES, MAX_HTTP_BODY_BYTES, MAX_OP_JSON, MAX_ID_LEN, FRAG_THRESHOLD, MAX_SESSION_ID_LEN, SESSION_ID_RE,
  validatePayload, FORBIDDEN_KEYS, opCarriesCode, isCodeKey, GEN_KEY_RE,
  ROLES, DEFAULT_PERMISSIONS, OP_PERMISSION,
  CODE_ALPHABET, CODE_RE, BRANCH_RE, MAX_PLAYERS_PER_SESSION,
  validateEnvelope, validateOp, jsonNestOk, errorFrame, isObject, cleanText,
  normalizeCode, validCode, validRole, validVisibility, sanitizeSettings, sanitizeModList, missingMods
};
