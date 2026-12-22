'use strict';
// The test suite's model of an Eden client: fold ops into a mission state and digest it the way
// fn_applyRemote.sqf and EEM_fnc_stateDigest do. It is what SimEden (tests/helpers.ts) holds, so a test
// can compare what a client ends with against what the Rust server says (`sync.verify`, the digest in
// session.state). Extracted from the retired Node server's snapshots module (0.6); the server-side
// parts (snapshot ring, waypoint rank stamping, compaction) stayed behind: the server is the Rust one.
// Change the digest here only together with server-rs/src/snapshots.rs and the SQF.
import type { MissionEntity, MissionState, Op } from './types.ts';

/** Keys a client must never write into a map (prototype pollution). */
const FORBIDDEN_KEYS: Set<string> = new Set(['__proto__', 'constructor', 'prototype']);

/** A prototype-less map. Ids and attribute keys come from clients, and a plain
 *  `{}` would answer `map['toString']` with an inherited function. */
function nullMap<T>(src?: unknown): Record<string, T> {
  const m: Record<string, T> = Object.create(null);
  if (src && typeof src === 'object') {
    for (const k of Object.keys(src as object)) m[k] = (src as Record<string, T>)[k];
  }
  return m;
}

/** A state whose id-keyed maps are prototype-less (entities, mission, attrs). */
function asState(s: MissionState | null | undefined): MissionState {
  const out: MissionState = { entities: nullMap(s && s.entities), mission: nullMap(s && s.mission) };
  if (s && s.connections) out.connections = s.connections;
  for (const id of Object.keys(out.entities)) {
    const e = out.entities[id];
    if (e && e.attrs) e.attrs = nullMap(e.attrs);
    // A state folded before 0.5.0 kept the old class next to objectType / logicType.
    // Lift it here, so a restore or a diff of such a state does not undo the type change.
    if (e && !e.deleted && typeof e.class === 'string' && effClass(e) !== e.class) out.entities[id] = Object.assign({}, e, { class: effClass(e) });
  }
  return out;
}

function nonEmpty(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

/** The class an Eden client reads back for this entity. An entity.type swaps the class in
 *  Eden (fn_applyType), so a type set by objectType (logicType for a Logic) wins over the
 *  create's class. A waypoint's class already follows waypointType in the fold. */
function effClass(e: MissionEntity): string {
  const c = typeof e.class === 'string' ? e.class : '';
  if (e.kind === 'Waypoint') return c;
  if (e.kind === 'Logic' && nonEmpty(e.logicType)) return e.logicType;
  if (nonEmpty(e.objectType)) return e.objectType;
  return c;
}

// Archive import checks a headDigest written by an older server, whose fold left the class
// alone on entity.type. Only foldOpsLegacy sets this, for the duration of one fold.
let legacyTypeFold = false;

function emptyMissionState(): MissionState {
  return { entities: nullMap(), mission: nullMap() };
}

/** A well-formed 3-vector (copied), else the fallback. The fold must never
 *  throw on a bad log entry, or one poisoned op breaks the session for good. */
function vec3(v: unknown, fallback: number[] | null): number[] | null {
  if (Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n))) return (v as number[]).slice();
  return fallback;
}

/** Route order of a group's waypoints. A create may carry `wpIndex` (the position the author
 *  saw); the fold keeps a dense rank 0..n-1 on every live waypoint of the group, so a remote Eden
 *  (which can only append) rebuilds the route in order. A missing or out-of-range ask appends. */
function placeWaypoint(state: MissionState, id: string, group: string, want: unknown): void {
  const route: MissionEntity[] = [];
  for (const k of Object.keys(state.entities)) {
    const e = state.entities[k];
    if (e && !e.deleted && e.kind === 'Waypoint' && e.group === group && k !== id) route.push(e);
  }
  route.sort((a, b) => ((a.wpIndex as number) - (b.wpIndex as number)) || ((a.rev as number) - (b.rev as number)));
  const me = state.entities[id];
  const at = (typeof want === 'number' && Number.isInteger(want) && want >= 0 && want < route.length) ? want : route.length;
  route.splice(at, 0, me);
  for (let i = 0; i < route.length; i++) route[i].wpIndex = i;
}
function renumberRoute(state: MissionState, group: string): void {
  const route: MissionEntity[] = [];
  for (const k of Object.keys(state.entities)) {
    const e = state.entities[k];
    if (e && !e.deleted && e.kind === 'Waypoint' && e.group === group) route.push(e);
  }
  route.sort((a, b) => ((a.wpIndex as number) - (b.wpIndex as number)) || ((a.rev as number) - (b.rev as number)));
  for (let i = 0; i < route.length; i++) route[i].wpIndex = i;
}

/** Authoritative route rank. Concurrent authors each send the position they saw, so before an op
 *  is stored its `wpIndex` is replaced by the rank the fold gives the waypoint at that revision;
 *  every client (own echo included) and every late joiner then applies the same rank. */
/** Apply one stamped op to a folded state (mutates + returns `state`). */
function applyOpToState(state: MissionState, op: Op): MissionState {
  const id = op.entityId;
  if (typeof id !== 'string' || FORBIDDEN_KEYS.has(id)) return state;
  const p: Record<string, unknown> = (op.payload && typeof op.payload === 'object' && !Array.isArray(op.payload)
    ? op.payload as Record<string, unknown> : {});
  switch (op.type) {
    case 'entity.create':
      state.entities[id] = {
        entityId: id, kind: str(p.kind, 'Object'), class: str(p.class, ''),
        position: vec3(p.position, [0, 0, 0]) as number[],
        rotation: vec3(p.rotation, [0, 0, 0]) as number[],
        attrs: Object.assign(nullMap<unknown>(), (p.attrs && typeof p.attrs === 'object' && !Array.isArray(p.attrs) ? p.attrs : {}) as Record<string, unknown>),
        deleted: false, rev: op.revision
      };
      // Keep the source mod of the class so a joiner (or a restore) can
      // tell "missing content" from "unknown class". Absent stays absent.
      if (typeof p.mod === 'string') state.entities[id].mod = p.mod;
      if (typeof p.group === 'string' && p.group.length <= 128) state.entities[id].group = p.group;
      if (state.entities[id].kind === 'Waypoint' && typeof state.entities[id].group === 'string') placeWaypoint(state, id, state.entities[id].group as string, p.wpIndex);
      break;
    case 'entity.delete':
      if (state.entities[id]) {
        state.entities[id].deleted = true; state.entities[id].rev = op.revision;
        if (state.entities[id].kind === 'Waypoint' && typeof state.entities[id].group === 'string') renumberRoute(state, state.entities[id].group as string);
      }
      else { state.entities[id] = { entityId: id, deleted: true, rev: op.revision }; }
      break;
    case 'entity.transform':
      if (!state.entities[id] || state.entities[id].deleted) break;
      if (p.position) state.entities[id].position = vec3(p.position, state.entities[id].position || [0, 0, 0]) as number[];
      if (p.rotation) state.entities[id].rotation = vec3(p.rotation, state.entities[id].rotation || [0, 0, 0]) as number[];
      if (typeof p.scale === 'number' && Number.isFinite(p.scale)) state.entities[id].scale = p.scale;
      state.entities[id].rev = op.revision;
      // A route reorder: only a waypoint that belongs to a group has a route.
      if (state.entities[id].kind === 'Waypoint' && typeof state.entities[id].group === 'string' && typeof p.wpIndex === 'number' && Number.isInteger(p.wpIndex) && p.wpIndex >= 0) {
        placeWaypoint(state, id, state.entities[id].group as string, p.wpIndex);
      }
      break;
    case 'entity.attribute':
      if (!state.entities[id] || state.entities[id].deleted) break;
      state.entities[id].attrs = state.entities[id].attrs || nullMap<unknown>();
      // { key, remove: true } clears an attribute, so a revert can reproduce "absent" exactly.
      if (typeof p.key !== 'string' || FORBIDDEN_KEYS.has(p.key)) break;
      if (p.remove === true) delete state.entities[id].attrs![p.key];
      else state.entities[id].attrs![p.key] = p.value;
      state.entities[id].rev = op.revision;
      break;
    case 'entity.type':
      if (!state.entities[id] || state.entities[id].deleted) break;
      if (p.objectType !== undefined) state.entities[id].objectType = p.objectType;
      if (p.logicType !== undefined) state.entities[id].logicType = p.logicType;
      // The swap changes the class in Eden, so it changes the class here: a joiner, a heal and
      // the digest all read `class` (missingApply does the same for a parked entity).
      if (!legacyTypeFold && state.entities[id].kind !== 'Waypoint') state.entities[id].class = effClass(state.entities[id]);
      // A waypoint type change IS a class change for a waypoint (its class is its type), so the
      // digest line (which carries the class) follows what every client reads back.
      if (typeof p.waypointType === 'string' && p.waypointType.length > 0 && state.entities[id].kind === 'Waypoint') {
        state.entities[id].waypointType = p.waypointType;
        state.entities[id].class = p.waypointType;
      }
      state.entities[id].rev = op.revision;
      break;
    case 'connection.add':
      state.connections = state.connections || [];
      // Idempotent: re-adding an existing link (a retransmit, a bidirectional
      // echo) must not fold a second copy, or one remove would leave a ghost.
      if (!state.connections.some((c) => c.connection === p.connection && c.from === p.from && c.to === p.to)) {
        state.connections.push({
          connection: p.connection as string,
          from: p.from as string,
          to: p.to as string,
          rev: op.revision
        });
      }
      break;
    case 'connection.remove': {
      state.connections = state.connections || [];
      state.connections = state.connections.filter(
        (c) => !(c.connection === p.connection && c.from === p.from && c.to === p.to));
      break;
    }
    case 'mission.attribute':
      // section + '.' + key always contains a dot, so it can never be __proto__.
      // No value is a removal, as in the server's fold.
      if (p.value === undefined) delete state.mission[(str(p.section, 'Scenario')) + '.' + String(p.key)];
      else state.mission[(str(p.section, 'Scenario')) + '.' + String(p.key)] = p.value;
      break;
    case 'undo.inverse': {
      // Wrapper: payload carries the fully-resolved inverse op effect.
      // Never nested (bounds the recursion) and always aimed at the entity the
      // wrapper names, whatever the inner op claims.
      const inner = p.inverse as Op | undefined;
      if (inner && typeof inner === 'object' && inner.type && inner.type !== 'undo.inverse') {
        applyOpToState(state, Object.assign({}, inner, { revision: op.revision, entityId: op.entityId }));
      }
      break;
    }
    default:
      // Unknown op types: advance revision but change nothing (forward compat).
      break;
  }
  return state;
}

function str(v: unknown, fallback: string): string {
  return typeof v === 'string' ? v : fallback;
}

/** Fold ops (above fromRevision) into a fresh mission state. */
function foldOps(ops: Op[], fromRevision?: number): MissionState {
  const state = emptyMissionState();
  for (const op of ops) {
    if (op.revision > (fromRevision || 0)) applyOpToState(state, op);
  }
  return state;
}

/** The fold as it was before 0.5.0 (entity.type left `class` alone), digested with the raw
 *  class. Only for checking an archive's headDigest written by an older server. */
function digestLegacyOps(ops: Op[]): string {
  legacyTypeFold = true;
  try {
    const st = foldOps(ops, 0);
    const parts: string[] = [];
    for (const id of Object.keys(st.entities || {}).sort()) {
      const e = st.entities[id];
      if (e && !e.deleted) parts.push(entityLine(id, e, undefined, true));
    }
    const conns = (st.connections || []).map((c) => `${c.connection}|${c.from}|${c.to}`).sort();
    return djb2(parts.join(';') + '#' + conns.join(';'));
  } finally {
    legacyTypeFold = false;
  }
}

function isMainOp(o: Op): boolean {
  return !(typeof o.branch === 'string' && o.branch) || o.branch === 'main';
}


// Canonical encoding for the convergence digest. Rules (mirrored EXACTLY by
// SQF EEM_fnc_stateDigest / EEM_fnc_healLine — read both when changing either;
// docs/PROTOCOL.md "Convergence digest" has the field-by-field table):
// - entities: live only, sorted by UUID,
//   `id|kind|class|posMilli|rotMilli|sorted-k=v` (; joined).
// - class: effClass (the type an entity.type set wins over the create's class),
// - posMilli / rotMilli: each number as integer thousandths, comma joined, taken
//   from the text of fround(x).toFixed(3) exactly as EEM_fnc_milliStr does it
//   (sign kept, dot dropped, leading zeros stripped, -0 -> 0). A client holds the
//   float32 of what the server stores, so rounding that float32 is the only rule
//   that agrees with it for every stored value, including the 4-6 decimal `str`
//   values written before 0.5.0 (Math.round(x*1000) disagreed on ~11% of those).
//   For the 3-decimal values clients now send, both rules give the same integer.
// - k=v: `k=` + JSON.stringify(v); SQF encodes strings the same way (EEM_fnc_digestJson).
// - connections: `type|from|to` sorted (NO revision: SQF doesn't track them).
// - the `init` attribute and every `x.*` / `a.*` attribute are EXCLUDED (see
//   entityLine; SQF only digests name/description, and says so on sync.verify),
// - Group / Waypoint / Marker entities are plain lines: `id|kind|class|pos|rot|`
//   (a group has zero position and rotation and its side as class), and a group
//   or waypoint link is an ordinary `Group|from|to` connection line,
// - mission attributes EXCLUDED (SQF doesn't baseline them).
// - Layer and Comment entities EXCLUDED (0.6.0): they travel as entities so a late joiner
//   gets them, but an older client cannot hold them (it refuses their class-less create), and
//   SQF keeps them out of its baseline (fn_lcCapture has its own). Same rule in entityDigests.
const DIGEST_SKIP_KINDS = new Set(['Layer', 'Comment']);
const inDigest = (e: MissionEntity | undefined): boolean => !!e && !e.deleted && !DIGEST_SKIP_KINDS.has(String(e.kind || ''));
function milli(n: unknown): string {
  let s = Math.fround(Number(n)).toFixed(3);
  const neg = s.charAt(0) === '-';
  s = s.replace(/[-.]/g, '').replace(/^0+(?=.)/, '');
  return neg && s !== '0' ? '-' + s : s;
}

/** `legacy`: the pre-0.5.0 line (create's class, Math.round(x*1000)), for old archives only. */
function entityLine(id: string, e: MissionEntity, onlyAttrs?: string[], legacy?: boolean): string {
  const q = (v: unknown): string => (!Array.isArray(v) ? '' : legacy ? v.map((n) => Math.round(Number(n) * 1000)).join(',')
    : v.some((n) => !Number.isFinite(Math.fround(Number(n)))) ? '' : v.map(milli).join(','));
  const attrs = e.attrs || {};
  // The digest covers only what every peer is guaranteed to hold: `init` (refused
  // unless EEM_allowInit) and `x.` / `a.` attributes (code refused by policy, an
  // attribute a build cannot write) may legitimately differ between peers.
  const ak = Object.keys(attrs).filter((k) => k !== 'init' && !k.startsWith('x.') && !k.startsWith('a.') && (!onlyAttrs || onlyAttrs.includes(k))).sort().map((k) => `${k}=${JSON.stringify(attrs[k])}`).join(';');
  return [id, e.kind || '', legacy ? (e.class || '') : effClass(e), q(e.position), q(e.rotation), ak].join('|');
}

/** `onlyAttrs`: the attribute keys the caller digests (sync.verify `attrs`), all of them when absent. */
function canonicalState(state: MissionState, onlyAttrs?: string[]): string {
  const parts: string[] = [];
  const ids = Object.keys(state.entities || {}).sort();
  for (const id of ids) {
    const e = state.entities[id];
    if (!inDigest(e)) continue;
    parts.push(entityLine(id, e, onlyAttrs));
  }
  // Links whose two ends are in the mission: a delete leaves the entity's links in the state.
  const live = (id: string) => !!state.entities[id] && !state.entities[id].deleted;
  const conns = (state.connections || []).filter((c) => live(c.from) && live(c.to)).map((c) => `${c.connection}|${c.from}|${c.to}`).sort();
  return parts.join(';') + '#' + conns.join(';');
}

// DJB2, 32-bit, hex8. Chosen over FNV-1a: no XOR step, so SQF's double-only
// arithmetic reproduces it exactly via 16-bit limbs.
function djb2(str: string): string {
  let h = 5381;
  for (let i = 0; i < str.length; i++) {
    h = ((h * 33) + str.charCodeAt(i)) >>> 0;
  }
  return ('0000000' + h.toString(16)).slice(-8);
}

/** DJB2-32 digest of a mission state (matches SQF EEM_fnc_stateDigest). */
function digestState(state: MissionState, onlyAttrs?: string[]): string {
  return djb2(canonicalState(state, onlyAttrs));
}

/** One page of per-entity digests (desync auto-heal). Each digest is the DJB2
 *  of the entity's canonical line, i.e. the exact substring digestState folds
 *  for that entity, so a client that computes the same line can compare
 *  entity by entity. `onlyAttrs` restricts the attribute part to those keys (the
 *  Eden client only baselines name/description, so it asks for that view).
 *  Sorted by id; offset/limit bound the page (limit <= 500). */
function entityDigests(state: MissionState, offset: number, limit: number, onlyAttrs?: string[]): { total: number; entries: { id: string; d: string }[] } {
  const ids = Object.keys(state.entities || {}).filter((id) => inDigest(state.entities[id])).sort();
  const off = Math.max(0, Math.floor(offset) || 0);
  const lim = Math.min(500, Math.max(1, Math.floor(limit) || 200));
  const entries = ids.slice(off, off + lim).map((id) => ({ id, d: djb2(entityLine(id, state.entities[id], onlyAttrs)) }));
  return { total: ids.length, entries };
}


module.exports = {
  emptyMissionState, nullMap, asState, applyOpToState, foldOps, isMainOp,
  canonicalState, entityLine, effClass, entityDigests, djb2, digestState, digestLegacyOps
};
