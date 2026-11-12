'use strict';
// Snapshots: fold op log into mission state, restore, validate, compact.
import type { MissionEntity, MissionState, Op, SessionState, Snapshot } from './types.ts';

const { FORBIDDEN_KEYS }: { FORBIDDEN_KEYS: Set<string> } = require('./protocol.ts');

/** A prototype-less map. Entity ids and attribute keys come from clients, and a
 *  plain `{}` answers `map['toString']` / `map['hasOwnProperty']` with an
 *  inherited function: a transform on an id that was never created then found a
 *  "live entity" and wrote onto Object.prototype's method. With no prototype,
 *  the only keys are the ones somebody stored. */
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
  }
  return out;
}

function emptyMissionState(): MissionState {
  return { entities: nullMap(), mission: nullMap() };
}

/** A well-formed 3-vector (copied), else the fallback. The fold must never
 *  throw on a bad log entry: one poisoned op used to make every later
 *  snapshot, diff, verify and join throw for the life of the session. */
function vec3(v: unknown, fallback: number[] | null): number[] | null {
  if (Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n))) return (v as number[]).slice();
  return fallback;
}

/** Route order of a group's waypoints (additive, 0.4.5). Eden creates a waypoint at the END of a
 *  route but lets the user insert one in the middle; the create op then carries `wpIndex` (the
 *  position the author saw) and the fold keeps a DENSE rank `wpIndex` 0..n-1 on every live waypoint
 *  of the group. A joiner or a resync creates waypoints in that order, so the route is rebuilt the
 *  way the author has it even though a remote Eden can only append. Missing, negative or too large
 *  asks mean "append". */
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

/** Authoritative route rank (additive, 0.4.6). The author of a waypoint create (or of a route reorder)
 *  sends the position it SAW; two authors inserting at the same index at the same time both saw a
 *  different route. The server orders them, so before an op is stored its `wpIndex` is replaced by the
 *  rank the fold gives the waypoint at that revision. Every client then applies the rank the server
 *  decided (an own echo included), not its own guess, and a late joiner replaying the tail gets the same
 *  ranks. The fold of the stamped op yields the same route, so nothing else changes. Only the ops of
 *  the group concerned are folded, and only for a waypoint create or a reorder (rare ops). */
const WP_STAMP_MAX_LOG = 50000;
function stampWaypointRank(session: SessionState, op: Op): void {
  const p = op.payload;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return;
  const pl = p as Record<string, unknown>;
  let effType: unknown = op.type;
  let effPl: Record<string, unknown> = pl;
  const wrapped = op.type === 'undo.inverse';
  if (wrapped) {
    const iv = pl.inverse as Record<string, unknown> | undefined;
    if (!iv || typeof iv !== 'object' || typeof iv.type !== 'string') return;
    effType = iv.type;
    effPl = (iv.payload && typeof iv.payload === 'object' && !Array.isArray(iv.payload)) ? iv.payload as Record<string, unknown> : {};
  }
  const id = op.entityId;
  const isCreate = effType === 'entity.create' && effPl.kind === 'Waypoint' && typeof effPl.group === 'string';
  const isMove = effType === 'entity.transform' && typeof effPl.wpIndex === 'number';
  if (!isCreate && !isMove) return;
  const branch = typeof op.branch === 'string' && op.branch ? op.branch : 'main';
  if (branch !== 'main' && !(session.branches && session.branches.has(branch))) return;
  // Bound: a waypoint op folds the op log of its group, so a log that was never compacted is not scanned for
  // every submit (a flood of reorders of unknown waypoints must not become a flood of full scans). Past the
  // bound the op keeps the rank its author sent, as before 0.4.6.
  if (session.ops.length > WP_STAMP_MAX_LOG) return;
  const log = lineageOps(session, branch);
  const unwrap = (o: Op): { type: unknown; id: string; pl: Record<string, unknown> } => {
    if (o.type === 'undo.inverse' && o.payload && typeof o.payload === 'object' && !Array.isArray(o.payload)) {
      const iv = (o.payload as Record<string, unknown>).inverse as Record<string, unknown> | undefined;
      if (iv && typeof iv === 'object') {
        return { type: iv.type, id: o.entityId, pl: (iv.payload && typeof iv.payload === 'object' && !Array.isArray(iv.payload)) ? iv.payload as Record<string, unknown> : {} };
      }
    }
    return { type: o.type, id: o.entityId, pl: (o.payload && typeof o.payload === 'object' && !Array.isArray(o.payload)) ? o.payload as Record<string, unknown> : {} };
  };
  let group: string | null = isCreate ? effPl.group as string : null;
  if (group === null) {
    for (const o of log) {
      const u = unwrap(o);
      if (u.type === 'entity.create' && u.id === id && u.pl.kind === 'Waypoint' && typeof u.pl.group === 'string') group = u.pl.group;
    }
  }
  if (group === null && branch === 'main' && session.snapshot && session.snapshot.state && session.snapshot.state.entities) {
    const se = session.snapshot.state.entities[id];
    if (se && !se.deleted && se.kind === 'Waypoint' && typeof se.group === 'string') group = se.group;
  }
  if (group === null) return;
  const st = emptyMissionState();
  const ids = new Set<string>();
  // Compaction drops the oldest ops: the waypoints of this group that were created before the cut
  // live in the snapshot, so they seed the route and only the ops after it are folded.
  let floor = 0;
  if (branch === 'main' && session.compactedBefore && session.snapshot) {
    floor = session.snapshot.revision;
    const be = session.snapshot.state && session.snapshot.state.entities ? session.snapshot.state.entities : {};
    for (const k of Object.keys(be)) {
      const e = be[k];
      if (e && !e.deleted && e.kind === 'Waypoint' && e.group === group) { st.entities[k] = Object.assign({}, e); ids.add(k); }
    }
  }
  for (const o of log) {
    if (o.revision <= floor) continue;
    const u = unwrap(o);
    if (u.type === 'entity.create' && u.pl.kind === 'Waypoint' && u.pl.group === group) { ids.add(u.id); applyOpToState(st, o); }
    else if ((u.type === 'entity.delete' || u.type === 'entity.transform') && ids.has(u.id)) applyOpToState(st, o);
  }
  applyOpToState(st, op);
  const e = st.entities[id];
  if (!e || e.deleted || typeof e.wpIndex !== 'number') return;
  const rank = e.wpIndex;
  if (wrapped) {
    const iv = pl.inverse as Record<string, unknown>;
    op.payload = Object.assign({}, pl, { inverse: Object.assign({}, iv, { payload: Object.assign({}, effPl, { wpIndex: rank }) }) });
  } else {
    op.payload = Object.assign({}, pl, { wpIndex: rank });
  }
}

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
      // K2: keep the source mod of the class so a joiner (or a restore) can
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
      // A route reorder (0.4.6): only a waypoint that belongs to a group has a route.
      if (state.entities[id].kind === 'Waypoint' && typeof state.entities[id].group === 'string' && typeof p.wpIndex === 'number' && Number.isInteger(p.wpIndex) && p.wpIndex >= 0) {
        placeWaypoint(state, id, state.entities[id].group as string, p.wpIndex);
      }
      break;
    case 'entity.attribute':
      if (!state.entities[id] || state.entities[id].deleted) break;
      state.entities[id].attrs = state.entities[id].attrs || nullMap<unknown>();
      // { key, remove: true } clears an attribute. Needed so a revert can
      // reproduce "absent" exactly — setting a value can never remove a key,
      // which would otherwise leave a phantom attribute in the fold.
      if (typeof p.key !== 'string' || FORBIDDEN_KEYS.has(p.key)) break;
      if (p.remove === true) delete state.entities[id].attrs![p.key];
      else state.entities[id].attrs![p.key] = p.value;
      state.entities[id].rev = op.revision;
      break;
    case 'entity.type':
      if (!state.entities[id] || state.entities[id].deleted) break;
      if (p.objectType !== undefined) state.entities[id].objectType = p.objectType;
      if (p.logicType !== undefined) state.entities[id].logicType = p.logicType;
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
      state.mission[(str(p.section, 'Scenario')) + '.' + String(p.key)] = p.value;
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

function isMainOp(o: Op): boolean {
  return !(typeof o.branch === 'string' && o.branch) || o.branch === 'main';
}

/** Fold the MAIN line of the op log into a snapshot at head revision (ring of
 *  10). A snapshot is what a joiner on main starts from, so it must not contain
 *  the edits of a feature branch that has not been merged. */
function newSnapshotId(): string {
  return 'snap_' + require('crypto').randomBytes(4).toString('hex');
}

function buildSnapshot(session: SessionState, label?: string, by?: { id: string; name: string }): Snapshot {
  const state = foldOps(session.ops.filter(isMainOp), 0);
  const snap: Snapshot = {
    sessionId: session.sessionId,
    revision: session.revision,
    createdAt: Date.now(),
    label: label || 'auto',
    digest: digestState(state),
    state,
    id: newSnapshotId(),
    by: by ? by.id : '',
    byName: by ? by.name : ''
  };
  session.snapshot = snap;
  session.snapshots = session.snapshots || [];
  session.snapshots.push(snap);
  while (session.snapshots.length > 10) session.snapshots.shift();
  return snap;
}

// Canonical encoding for the convergence digest. Rules (mirrored EXACTLY by
// SQF EEM_fnc_stateDigest — read both when changing either):
// - entities: live only, sorted by UUID,
//   `id|kind|class|posMilli|rotMilli|sorted-k=v` (; joined). Positions and
//   rotations use MILLI-INTEGERS (Math.round(x*1000)) so SQF (double-only,
//   no bitwise ops) computes the identical digest — DJB2 needs no XOR.
// - connections: `type|from|to` sorted (NO revision: SQF doesn't track them).
// - the `init` attribute and every extension attribute `x.*` are EXCLUDED (see
//   entityLine; SQF only digests name/description),
// - Group / Waypoint / Marker entities are plain lines: `id|kind|class|pos|rot|`
//   (a group has zero position and rotation and its side as class), and a group
//   or waypoint link is an ordinary `Group|from|to` connection line,
// - mission attributes EXCLUDED (SQF doesn't baseline them in M1).
function entityLine(id: string, e: MissionEntity, onlyAttrs?: string[]): string {
  const q = (v: unknown): string => (Array.isArray(v) ? v.map((n) => Math.round(Number(n) * 1000)).join(',') : '');
  const attrs = e.attrs || {};
  // `init` is EXCLUDED from the digest: the addon refuses remote init text
  // unless EEM_allowInit is on, so a peer that refused it can never agree with
  // one that did. Digest = what every peer is guaranteed to hold.
  // Extension attributes ("x." + Eden attribute name: group callsign, trigger
  // area, marker text, statements...) are folded and relayed but are NOT part of the
  // digest, for the same reason as init: a peer may legitimately hold a different
  // value (code refused by policy, an attribute this build cannot write), so the
  // digest only covers what every peer is guaranteed to hold.
  const ak = Object.keys(attrs).filter((k) => k !== 'init' && !k.startsWith('x.') && !k.startsWith('a.') && (!onlyAttrs || onlyAttrs.includes(k))).sort().map((k) => `${k}=${JSON.stringify(attrs[k])}`).join(';');
  return [id, e.kind || '', e.class || '', q(e.position), q(e.rotation), ak].join('|');
}

function canonicalState(state: MissionState): string {
  const parts: string[] = [];
  const ids = Object.keys(state.entities || {}).sort();
  for (const id of ids) {
    const e = state.entities[id];
    if (!e || e.deleted) continue;
    parts.push(entityLine(id, e));
  }
  const conns = (state.connections || []).map((c) => `${c.connection}|${c.from}|${c.to}`).sort();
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
function digestState(state: MissionState): string {
  return djb2(canonicalState(state));
}

/** One page of per-entity digests (desync auto-heal). Each digest is the DJB2
 *  of the entity's canonical line, i.e. the exact substring digestState folds
 *  for that entity, so a client that computes the same line can compare
 *  entity by entity. `onlyAttrs` restricts the attribute part to those keys (the
 *  Eden client only baselines name/description, so it asks for that view).
 *  Sorted by id; offset/limit bound the page (limit <= 500). */
function entityDigests(state: MissionState, offset: number, limit: number, onlyAttrs?: string[]): { total: number; entries: { id: string; d: string }[] } {
  const ids = Object.keys(state.entities || {}).filter((id) => { const e = state.entities[id]; return !!e && !e.deleted; }).sort();
  const off = Math.max(0, Math.floor(offset) || 0);
  const lim = Math.min(500, Math.max(1, Math.floor(limit) || 200));
  const entries = ids.slice(off, off + lim).map((id) => ({ id, d: djb2(entityLine(id, state.entities[id], onlyAttrs)) }));
  return { total: ids.length, entries };
}

/** Metadata-only view of the snapshot ring (no folded state). */
// Exported through the module.exports block below, for the same reason
// branchList is: an `export` keyword is a SyntaxError in a file this loader
// requires. The web view and the Eden dialog must read the identical list, and
// one function is the only way to guarantee it.
function snapshotList(session: SessionState): { id: string; revision: number; createdAt: number; at: string; label: string; digest: string; by: string; byName: string }[] {
  return (session.snapshots || []).map((s) => ({
    id: s.id || '', revision: s.revision, createdAt: s.createdAt, at: snapshotAt(s.createdAt), label: s.label, digest: s.digest,
    by: s.by || '', byName: s.byName || ''
  }));
}

/** '2026-10-21 14:32' (UTC). Additive field `at` of snapshot.list / snapshot.saved: the game
 *  reads numbers as 32-bit floats, so a millisecond `createdAt` cannot be shown as a time there. */
function snapshotAt(ms: number): string {
  return new Date(Number.isFinite(ms) ? ms : 0).toISOString().slice(0, 16).replace('T', ' ');
}

/** The ops that make up a branch's line, in revision order, no later than
 *  `upTo`: its parent's line up to the fork revision, then its own ops.
 *  A branch may fork from ANY branch, so this recurses up the parent chain
 *  (bounded, and a missing parent counts as main rather than an error). */
function lineageOps(session: SessionState, name: string, upTo?: number, depth?: number): Op[] {
  const limit = upTo === undefined ? Infinity : upTo;
  const d = depth || 0;
  if (name === 'main' || d > 40) return session.ops.filter((o) => isMainOp(o) && o.revision <= limit);
  const br = session.branches.get(name);
  if (!br) return [];
  const parent = br.parent && br.parent !== name ? br.parent : 'main';
  const up = lineageOps(session, session.branches.has(parent) ? parent : 'main', Math.min(br.base, limit), d + 1);
  return up.concat(session.ops.filter((o) => o.branch === name && o.revision <= limit));
}

// Fold the log to an exact revision (for sync.verify / diff / revert), on the
// given branch (default main). A branch's state is main up to its fork point plus
// its own ops. Returns null when the revision predates retained history (caller
// must answer resync.required).
function foldToRevision(session: SessionState, rev: number, branch?: string): MissionState | null {
  const name = branch || 'main';
  if (name !== 'main') {
    const br = session.branches.get(name);
    if (!br) return null;
    void br;
    return foldOps(lineageOps(session, name, rev), 0);
  }
  const base = session.snapshot && session.snapshot.revision <= rev ? session.snapshot : null;
  const from = base ? base.revision : session.compactedBefore;
  if (rev < from) return null;
  // The JSON round trip yields plain objects again: re-wrap the id-keyed maps.
  const state: MissionState = base ? asState(JSON.parse(JSON.stringify(base.state))) : emptyMissionState();
  const floor = base ? base.revision : 0;
  for (const op of session.ops) {
    if (op.revision > floor && op.revision <= rev && isMainOp(op)) applyOpToState(state, op);
  }
  return state;
}

/** Validate a client-supplied snapshot against the head revision. */
function validateSnapshot(snap: unknown, head: number): string | null {
  if (!snap || typeof snap !== 'object') return 'snapshot-not-an-object';
  const s = snap as Record<string, unknown>;
  if (!Number.isInteger(s.revision) || (s.revision as number) < 0) return 'snapshot-bad-revision';
  if ((s.revision as number) > head) return 'snapshot-revision-ahead-of-head';
  if (!s.state || typeof s.state !== 'object') return 'snapshot-bad-state';
  try { JSON.parse(JSON.stringify(snap)); } catch (_) { return 'snapshot-not-serializable'; }
  return null;
}

/** Trim ops at/under snapshot revision but keep the last `keepTail` ops for catch-up. */
function compact(session: SessionState, keepTail?: number): { compacted: number; compactedBefore?: number } {
  keepTail = keepTail === undefined ? 500 : keepTail;
  if (session.ops.length <= keepTail) return { compacted: 0 };
  if (!session.snapshot) buildSnapshot(session);
  const cutoff = session.ops.length - keepTail;
  const removed = session.ops.slice(0, cutoff);
  session.ops = session.ops.slice(cutoff);
  session.compactedBefore = removed.length ? removed[removed.length - 1].revision : 0;
  return { compacted: removed.length, compactedBefore: session.compactedBefore };
}

module.exports = {
  emptyMissionState, nullMap, asState, applyOpToState, foldOps, stampWaypointRank,
  buildSnapshot, validateSnapshot, compact,
  canonicalState, entityLine, entityDigests, djb2, digestState, snapshotList, snapshotAt, foldToRevision, lineageOps, newSnapshotId
};
