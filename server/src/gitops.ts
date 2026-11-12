'use strict';
// Phase 12 (git-like): state diff, revert, branches, 3-way merge. Pure logic,
// no sockets, no I/O — everything here is a deterministic function of the op
// log so it can be unit-tested without a server.
//
// Design constraints this respects:
// - The op log stays LINEAR and APPEND-ONLY. A branch is a label on a subset
//   of ops, never a rewritten history. Revisions stay globally monotonic.
// - A merge REPLAYS a branch's ops onto main as fresh revisions (the same
//   trick as a state-diff revert). Nothing is ever deleted from the log.
// - A branch's folded state = main ops up to the fork point, then its own ops.
// That is what makes a branch state well defined without duplicating the log.
import type {
  Branch, ConnectionDiff, EntityDiff, MergeConflict, MergeResult,
  MissionAttrDiff, MissionEntity, MissionState, Op, SessionState, StateDiff
} from './types.ts';

const { emptyMissionState: emptyState, asState, nullMap, lineageOps }:
  {
    emptyMissionState(): MissionState; asState(s: MissionState | null | undefined): MissionState;
    nullMap<T>(src?: unknown): Record<string, T>;
    lineageOps(session: SessionState, name: string, upTo?: number): Op[];
  } = require('./snapshots.ts');

/** The reserved trunk name. Ops without a `branch` field live here. */
const MAIN = 'main';

function branchOf(op: Op): string {
  const b = op && op.branch;
  return typeof b === 'string' && b ? b : MAIN;
}

function isLive(e: MissionEntity | undefined): e is MissionEntity {
  return !!e && e.deleted !== true;
}

/** All fields we compare, in a stable order (so diffs are reproducible). */
const FIELDS: (keyof MissionEntity)[] = ['kind', 'class', 'position', 'rotation', 'scale', 'objectType', 'logicType', 'attrs'];

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  // Stable stringify so {b:1,a:2} and {a:2,b:1} compare equal.
  return JSON.stringify(a) === JSON.stringify(b);
}

function connKey(c: { connection: string; from: string; to: string }): string {
  return c.connection + '|' + c.from + '|' + c.to;
}

// ---------------------------------------------------------------------- diff

/**
 * Structured difference from state `a` to state `b`.
 * Deleted entities are treated as absent, so a delete/undelete pair cancels
 * out instead of reporting a phantom modification.
 */
function diffStates(a0: MissionState, b0: MissionState): StateDiff {
  // Ids are client-chosen: look them up in prototype-less maps only.
  const a = asState(a0), b = asState(b0);
  const entities: EntityDiff[] = [];
  const ids = new Set<string>([
    ...Object.keys((a && a.entities) || {}),
    ...Object.keys((b && b.entities) || {})
  ]);
  for (const id of Array.from(ids).sort()) {
    const before = (a && a.entities && a.entities[id]) || null;
    const after = (b && b.entities && b.entities[id]) || null;
    const bl = isLive(before), al = isLive(after);
    if (bl && !al) { entities.push({ entityId: id, change: 'deleted', fields: [], before, after: null }); continue; }
    if (!bl && al) { entities.push({ entityId: id, change: 'created', fields: [], before: null, after }); continue; }
    if (!bl && !al) continue; // both absent (or both tombstones)
    const fields: string[] = [];
    for (const f of FIELDS) {
      if (!sameValue((before as MissionEntity)[f], (after as MissionEntity)[f])) fields.push(f as string);
    }
    if (fields.length) entities.push({ entityId: id, change: 'modified', fields, before, after });
  }

  const connections: ConnectionDiff[] = [];
  const ac = new Map<string, ConnectionDiff>();
  const bc = new Map<string, ConnectionDiff>();
  for (const c of ((a && a.connections) || [])) ac.set(connKey(c), { connection: c.connection, from: c.from, to: c.to, change: 'removed' });
  for (const c of ((b && b.connections) || [])) bc.set(connKey(c), { connection: c.connection, from: c.from, to: c.to, change: 'added' });
  for (const [k, v] of ac) if (bc.has(k)) { bc.delete(k); ac.delete(k); }
  for (const v of bc.values()) connections.push(v);
  for (const v of ac.values()) connections.push(v);
  connections.sort((x, y) => connKey(x).localeCompare(connKey(y)));

  const mission: MissionAttrDiff[] = [];
  const am = (a && a.mission) || {}, bm = (b && b.mission) || {};
  for (const k of Array.from(new Set([...Object.keys(am), ...Object.keys(bm)])).sort()) {
    if (!sameValue(am[k], bm[k])) mission.push({ key: k, before: am[k], after: bm[k] });
  }

  const counts = { created: 0, deleted: 0, modified: 0, connections: connections.length, mission: mission.length };
  for (const e of entities) counts[e.change === 'created' ? 'created' : e.change === 'deleted' ? 'deleted' : 'modified'] += 1;
  return { entities, connections, mission, counts };
}

// -------------------------------------------------------------------- revert

let revertCounter = 0;
function revertOpId(): string {
  revertCounter += 1;
  return 'op_revert_' + Date.now() + '_' + revertCounter;
}

/** A clientId that stands in for ops the SERVER synthesises. */
const SERVER_CLIENT = 'server:revert';

/**
 * The op sequence that turns state `from` into state `to`.
 *
 * This is a state-diff revert, not op inversion: it is exactly what "revert to
 * revision N" means in Git, and it cannot fail the way op inversion does when
 * the pre-image of an op has been compacted away.
 *
 * Ops are returned with revision 0 so the normal submit path stamps them.
 */
function revertOps(from: MissionState, to: MissionState, entityId = 'mission'): Op[] {
  const d = diffStates(from, to);
  const out: Op[] = [];
  const now = Date.now();
  const push = (type: string, eid: string, payload?: Record<string, unknown>): void => {
    const op: Op = {
      operationId: revertOpId(), clientId: SERVER_CLIENT, sessionId: '',
      revision: 0, entityId: eid, type, timestamp: now
    };
    if (payload) op.payload = payload;
    out.push(op);
  };

  // diffStates(from, to) describes what must change to go from -> to, so an
  // entity present in `from` but gone in `to` must be DELETED, and vice versa.
  // Deletions go first so a delete+recreate of the same UUID cannot collide.
  for (const e of d.entities) {
    if (e.change === 'deleted') push('entity.delete', e.entityId, {});
  }
  for (const e of d.entities) {
    if (e.change === 'created' && e.after) push('entity.create', e.entityId, entityPayloadOf(e.after));
  }
  for (const e of d.entities) {
    if (e.change !== 'modified' || !e.after) continue;
    const fields = e.fields;
    if (fields.indexOf('position') >= 0 || fields.indexOf('rotation') >= 0) {
      const p: Record<string, unknown> = {};
      if (fields.indexOf('position') >= 0) p.position = (e.after.position || [0, 0, 0]).slice();
      if (fields.indexOf('rotation') >= 0) p.rotation = (e.after.rotation || [0, 0, 0]).slice();
      push('entity.transform', e.entityId, p);
    }
    if (fields.indexOf('scale') >= 0) {
      push('entity.transform', e.entityId, { scale: e.after.scale });
    }
    if (fields.indexOf('attrs') >= 0) {
      const ba = e.before && e.before.attrs ? e.before.attrs : {};
      const aa = e.after && e.after.attrs ? e.after.attrs : {};
      const keys = Array.from(new Set([...Object.keys(ba), ...Object.keys(aa)])).sort();
      for (const k of keys) {
        if (sameValue(ba[k], aa[k])) continue;
        // An attribute that exists in `from` but not in `to` must be REMOVED,
        // not set to "" — otherwise the fold keeps a phantom key and the state
        // can never converge back on the target.
        if (aa[k] === undefined) push('entity.attribute', e.entityId, { key: k, remove: true });
        else push('entity.attribute', e.entityId, { key: k, value: aa[k] });
      }
    }
    if (fields.indexOf('kind') >= 0 || fields.indexOf('class') >= 0) {
      // The fold has no "change class" op, so a class/kind change is replayed
      // as a create (same UUID), which the fold treats as an overwrite.
      push('entity.create', e.entityId, entityPayloadOf(e.after));
    }
    if (fields.indexOf('objectType') >= 0 || fields.indexOf('logicType') >= 0) {
      const p: Record<string, unknown> = {};
      if (fields.indexOf('objectType') >= 0) p.objectType = e.after.objectType;
      if (fields.indexOf('logicType') >= 0) p.logicType = e.after.logicType;
      push('entity.type', e.entityId, p);
    }
  }
  for (const c of d.connections) {
    push(c.change === 'added' ? 'connection.remove' : 'connection.add', 'connection',
      { connection: c.connection, from: c.from, to: c.to });
  }
  for (const m of d.mission) {
    push('mission.attribute', entityId, { section: m.key.split('.')[0], key: m.key.split('.').slice(1).join('.'), value: m.after });
  }
  return out;
}

function entityPayloadOf(e: MissionEntity): Record<string, unknown> {
  return {
    kind: e.kind || 'Object',
    class: e.class || '',
    position: (e.position || [0, 0, 0]).slice(),
    rotation: (e.rotation || [0, 0, 0]).slice(),
    attrs: Object.assign({}, e.attrs || {}),
    // K2: a replayed create keeps the mod the class came from.
    ...(typeof e.mod === 'string' ? { mod: e.mod } : {}),
    ...(typeof e.group === 'string' ? { group: e.group } : {}),
    // 0.4.6: a replayed waypoint create keeps its place in the route.
    ...(e.kind === 'Waypoint' && typeof e.wpIndex === 'number' ? { wpIndex: e.wpIndex } : {})
  };
}

// ------------------------------------------------------------------ branches

/** In-memory branch registry. `main` always exists. */
function createBranchStore(): Map<string, Branch> {
  const m = new Map<string, Branch>();
  m.set(MAIN, { name: MAIN, base: 0, head: 0, seq: 0, merged: false, createdAt: Date.now(), by: '', label: 'main line', parent: '' });
  return m;
}

const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

function validBranchName(name: unknown): name is string {
  return typeof name === 'string' && name !== MAIN && BRANCH_RE.test(name) && name.toLowerCase() !== MAIN;
}

// Exported through the module.exports block at the bottom, which is how this
// file has to expose a symbol: `export function` is a SyntaxError here, because
// Node strips types rather than transpiling and nothing is removed from an
// `export` - a CJS module cannot have one. The admin HTTP API reaches this
// function by injection, not by import, so the projection the browser shows and
// the one `v:1` sends are the same function by construction.
function branchList(session: SessionState): {
  name: string; parent: string; base: number; head: number; seq: number; merged: boolean; commits: number; createdAt: number; by: string; label: string;
}[] {
  const out: ReturnType<typeof branchList> = [];
  // One pass over the log for every branch's commit count (this ran a full
  // filter per branch on every branch event).
  const counts = new Map<string, number>();
  for (const o of session.ops) { const n = branchOf(o); counts.set(n, (counts.get(n) || 0) + 1); }
  for (const b of session.branches.values()) {
    out.push({
      name: b.name, parent: b.name === MAIN ? '' : (b.parent || MAIN), base: b.base, head: b.head, seq: b.seq, merged: b.merged,
      commits: counts.get(b.name) || 0,
      createdAt: b.createdAt, by: b.by, label: b.label
    });
  }
  out.sort((x, y) => (x.name === MAIN ? -1 : y.name === MAIN ? 1 : x.name.localeCompare(y.name)));
  return out;
}

/** Ops belonging to a branch, in revision order. */
function branchOps(session: SessionState, name: string): Op[] {
  return session.ops.filter((o) => branchOf(o) === name);
}

/**
 * Folded state of a branch: main's ops up to the fork point, then the
 * branch's own ops. For `main` this is just every main op.
 */
function branchState(session: SessionState, name: string, foldOps: (ops: Op[], from?: number) => MissionState): MissionState {
  if (!session.branches.get(name)) return emptyState();
  // Main's ops up to the fork point (or, for a branch of a branch, its parent's
  // line up to it), then the branch's own ops.
  return foldOps(lineageOps(session, name), 0);
}

/** Names of the live branches whose parent is `name`. */
function childrenOf(session: SessionState, name: string): string[] {
  const out: string[] = [];
  for (const b of session.branches.values()) if (b.name !== MAIN && (b.parent || MAIN) === name) out.push(b.name);
  return out;
}

/** [name, parent, grandparent, ..., main] with the revision each one forked at. */
function chainOf(session: SessionState, name: string): { name: string; base: number }[] {
  const out: { name: string; base: number }[] = [];
  let cur = name;
  for (let i = 0; i < 40; i++) {
    const b = session.branches.get(cur);
    if (cur === MAIN || !b) { out.push({ name: MAIN, base: 0 }); break; }
    out.push({ name: cur, base: b.base });
    cur = b.parent && b.parent !== cur ? b.parent : MAIN;
  }
  if (out[out.length - 1].name !== MAIN) out.push({ name: MAIN, base: 0 });
  return out;
}

/**
 * The common ancestor line of two branches and the revision to read it at:
 * the state both sides started from. For a branch merged into its own parent
 * this is the parent at the fork revision; for two siblings it is the parent at
 * the EARLIER fork.
 */
function mergeBase(session: SessionState, from: string, into: string): { ancestor: string; rev: number } {
  const cf = chainOf(session, from);
  const ci = chainOf(session, into);
  const inInto = new Set(ci.map((c) => c.name));
  let ai = cf.findIndex((c) => inInto.has(c.name));
  if (ai < 0) ai = cf.length - 1;
  const ancestor = cf[ai].name;
  const forkFrom = ai === 0 ? Infinity : cf[ai - 1].base;
  const ii = ci.findIndex((c) => c.name === ancestor);
  const forkInto = ii <= 0 ? Infinity : ci[ii - 1].base;
  return { ancestor, rev: Math.min(forkFrom, forkInto) };
}

// --------------------------------------------------------------------- merge

/**
 * Three-way merge at the state level.
 *
 * For every entity: if only one side changed it since `base`, take that side.
 * If both changed it the same way, take it. If both changed it differently, it
 * is a conflict and `strategy` decides the winner (default: keep OURS, i.e.
 * main, which is the conservative choice — main is what everyone else sees).
 *
 * `fail` reports conflicts without picking a side; the caller should then
 * abort and leave both sides untouched.
 */
function mergeStates(base0: MissionState, ours0: MissionState, theirs0: MissionState, strategy?: string): MergeResult {
  const base = asState(base0), ours = asState(ours0), theirs = asState(theirs0);
  const policy = strategy === 'theirs' || strategy === 'fail' ? strategy : 'ours';
  const merged: MissionState = { entities: nullMap(), mission: nullMap(), connections: [] };
  const conflicts: MergeConflict[] = [];
  const conflictedEntities: string[] = [];

  const bE = (base && base.entities) || {};
  const oE = (ours && ours.entities) || {};
  const tE = (theirs && theirs.entities) || {};

  const ids = Array.from(new Set([...Object.keys(bE), ...Object.keys(oE), ...Object.keys(tE)])).sort();
  for (const id of ids) {
    const bv = bE[id] || null, ov = oE[id] || null, tv = tE[id] || null;
    const bLive = isLive(bv), oLive = isLive(ov), tLive = isLive(tv);
    const oChanged = !sameValue(sel(bv), sel(ov));
    const tChanged = !sameValue(sel(bv), sel(tv));

    if (oChanged && !tChanged) { if (ov) merged.entities[id] = ov; continue; }
    if (!oChanged && tChanged) { if (tv) merged.entities[id] = tv; continue; }
    if (!oChanged && !tChanged) { if (ov) merged.entities[id] = ov; continue; }
    // Both changed.
    if (sameValue(sel(ov), sel(tv))) { if (ov) merged.entities[id] = ov; continue; }
    conflictedEntities.push(id);
    conflicts.push(entityConflict(id, bv, ov, tv, policy));
    if (policy === 'fail') continue;
    const winner = policy === 'theirs' ? tv : ov;
    if (winner) merged.entities[id] = winner;
  }

  // Connections: a real 3-way set merge keyed by (connection, from, to). A key
  // present/absent on one side only follows that side, so a removal on either
  // side sticks and an addition on either side survives; when both sides made
  // the same change the result is that change. The bookkeeping `rev` is NOT part
  // of the identity: both sides adding the same connection is not a conflict.
  const bC = new Set(((base && base.connections) || []).map(connKey));
  const oC = new Map<string, { connection: string; from: string; to: string }>();
  const tC = new Map<string, { connection: string; from: string; to: string }>();
  for (const c of ((ours && ours.connections) || [])) oC.set(connKey(c), c);
  for (const c of ((theirs && theirs.connections) || [])) tC.set(connKey(c), c);
  const allC = Array.from(new Set([...bC, ...oC.keys(), ...tC.keys()])).sort();
  for (const k of allC) {
    const inB = bC.has(k), inO = oC.has(k), inT = tC.has(k);
    const present = (inT !== inB && inO === inB) ? inT : inO;
    if (!present) continue;
    merged.connections!.push((oC.get(k) || tC.get(k)) as { connection: string; from: string; to: string });
  }

  // Mission attributes: same rule as entities.
  const bM = (base && base.mission) || {}, oM = (ours && ours.mission) || {}, tM = (theirs && theirs.mission) || {};
  for (const k of Array.from(new Set([...Object.keys(bM), ...Object.keys(oM), ...Object.keys(tM)])).sort()) {
    const oChanged = !sameValue(bM[k], oM[k]);
    const tChanged = !sameValue(bM[k], tM[k]);
    if (oChanged && tChanged && !sameValue(oM[k], tM[k])) {
      conflicts.push({
        kind: 'mission', id: k, base: bM[k], ours: oM[k], theirs: tM[k],
        text: `mission attribute ${k}: ours ${short(oM[k])}, theirs ${short(tM[k])} (${resolutionText(policy)})`,
        resolution: policy === 'fail' ? 'unresolved' : policy
      });
      if (policy === 'fail') continue;
      const w = policy === 'theirs' ? tM[k] : oM[k];
      if (w !== undefined) merged.mission[k] = w;
    } else {
      // An attribute absent on the winning side stays absent: writing
      // `undefined` used to leave a phantom key that later diffs as a change.
      const w = (tChanged && !oChanged) ? tM[k] : oM[k];
      if (w !== undefined) merged.mission[k] = w;
    }
  }
  return { state: merged, conflicts, conflictedEntities };
}

function short(v: unknown): string {
  const t = v === undefined ? 'unset' : JSON.stringify(v);
  return t.length > 40 ? t.slice(0, 39) + '~' : t;
}
function resolutionText(policy: string): string {
  return policy === 'fail' ? 'unresolved' : 'kept ' + policy;
}
function shortId(id: string): string { return id.length > 20 ? id.slice(0, 19) + '~' : id; }

/** One entity conflict, described for a person: which side did what. */
function entityConflict(id: string, bv: MissionEntity | null, ov: MissionEntity | null, tv: MissionEntity | null, policy: string): MergeConflict {
  const o = sel(ov) as Record<string, unknown> | null, t = sel(tv) as Record<string, unknown> | null;
  const fields: string[] = [];
  let text: string;
  const cls = (ov && ov.class) || (tv && tv.class) || (bv && bv.class) || 'object';
  const who = `${cls} ${shortId(id)}`;
  const oDel = !!(o && o.deleted) || !ov, tDel = !!(t && t.deleted) || !tv;
  if (oDel && !tDel) text = `${who}: deleted on ours, modified on theirs`;
  else if (!oDel && tDel) text = `${who}: modified on ours, deleted on theirs`;
  else {
    for (const f of FIELDS) {
      if (!sameValue(o ? o[f as string] : undefined, t ? t[f as string] : undefined)) fields.push(f as string);
    }
    text = `${who}: both sides changed ${fields.join(', ') || 'it'}`;
  }
  const res: 'ours' | 'theirs' | 'unresolved' = policy === 'fail' ? 'unresolved' : (policy === 'theirs' ? 'theirs' : 'ours');
  return { kind: 'entity', id, base: sel(bv), ours: o, theirs: t, text: `${text} (${resolutionText(policy)})`, fields, resolution: res };
}

/** Comparable projection of an entity (ignores the bookkeeping `rev`). */
function sel(e: MissionEntity | null): unknown {
  if (!e) return null;
  if (e.deleted) return { deleted: true };
  return {
    kind: e.kind || 'Object', class: e.class || '',
    position: e.position || [0, 0, 0], rotation: e.rotation || [0, 0, 0],
    scale: e.scale === undefined ? null : e.scale,
    objectType: e.objectType === undefined ? null : e.objectType,
    logicType: e.logicType === undefined ? null : e.logicType,
    attrs: e.attrs || {}
  };
}

/** A state diff as short lines a person can read: `+` created, `-` deleted,
 *  `~` modified (with the fields), then connections and mission attributes.
 *  Capped, because a full-map restore can touch thousands of entities. */
function describeDiff(d: StateDiff, cap?: number): string[] {
  const max = cap || 500;
  const all: string[] = [];
  const name = (e: MissionEntity | null, id: string): string => `${(e && e.class) || (e && e.kind) || 'entity'} ${shortId(id)}`;
  const at = (p: number[] | null | undefined): string => (Array.isArray(p) ? ' at ' + p.slice(0, 3).map((n) => String(Math.round(Number(n) * 10) / 10)).join(' ') : '');
  for (const e of d.entities) {
    if (e.change === 'created') all.push(`+ created ${name(e.after, e.entityId)}${at(e.after && e.after.position)}`);
    else if (e.change === 'deleted') all.push(`- deleted ${name(e.before, e.entityId)}${at(e.before && e.before.position)}`);
    else all.push(`~ modified ${name(e.after, e.entityId)}: ${e.fields.join(', ')}`);
  }
  for (const c of d.connections) all.push(`${c.change === 'added' ? '+' : '-'} connection ${c.connection} ${shortId(c.from)} -> ${shortId(c.to)}`);
  for (const m of d.mission) all.push(`~ mission ${m.key}: ${short(m.before)} -> ${short(m.after)}`);
  if (all.length <= max) return all;
  const out = all.slice(0, max);
  out.push(`... and ${all.length - max} more`);
  return out;
}

module.exports = {
  mergeBase, chainOf, childrenOf, describeDiff,
  MAIN, branchOf, validBranchName, createBranchStore, branchList, branchOps, branchState,
  diffStates, revertOps, mergeStates
};
