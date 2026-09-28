'use strict';
// Snapshots: fold op log into mission state, restore, validate, compact.
import type { MissionState, Op, SessionState, Snapshot } from './types.ts';

function emptyMissionState(): MissionState {
  return { entities: {}, mission: {} };
}

/** Apply one stamped op to a folded state (mutates + returns `state`). */
function applyOpToState(state: MissionState, op: Op): MissionState {
  const id = op.entityId;
  const p: Record<string, unknown> = (op.payload && typeof op.payload === 'object' && !Array.isArray(op.payload)
    ? op.payload as Record<string, unknown> : {});
  switch (op.type) {
    case 'entity.create':
      state.entities[id] = {
        entityId: id, kind: str(p.kind, 'Object'), class: str(p.class, ''),
        position: p.position ? (p.position as number[]).slice() : [0, 0, 0],
        rotation: p.rotation ? (p.rotation as number[]).slice() : [0, 0, 0],
        attrs: Object.assign({}, (p.attrs as Record<string, unknown>) || {}),
        deleted: false, rev: op.revision
      };
      break;
    case 'entity.delete':
      if (state.entities[id]) { state.entities[id].deleted = true; state.entities[id].rev = op.revision; }
      else { state.entities[id] = { entityId: id, deleted: true, rev: op.revision }; }
      break;
    case 'entity.transform':
      if (!state.entities[id] || state.entities[id].deleted) break;
      if (p.position) state.entities[id].position = (p.position as number[]).slice();
      if (p.rotation) state.entities[id].rotation = (p.rotation as number[]).slice();
      if (p.scale !== undefined) state.entities[id].scale = p.scale as number;
      state.entities[id].rev = op.revision;
      break;
    case 'entity.attribute':
      if (!state.entities[id] || state.entities[id].deleted) break;
      state.entities[id].attrs = state.entities[id].attrs || {};
      // { key, remove: true } clears an attribute. Needed so a revert can
      // reproduce "absent" exactly — setting a value can never remove a key,
      // which would otherwise leave a phantom attribute in the fold.
      if (p.remove === true) delete state.entities[id].attrs![p.key as string];
      else state.entities[id].attrs![p.key as string] = p.value;
      state.entities[id].rev = op.revision;
      break;
    case 'entity.type':
      if (!state.entities[id] || state.entities[id].deleted) break;
      if (p.objectType !== undefined) state.entities[id].objectType = p.objectType;
      if (p.logicType !== undefined) state.entities[id].logicType = p.logicType;
      state.entities[id].rev = op.revision;
      break;
    case 'connection.add':
      state.connections = state.connections || [];
      state.connections.push({
        connection: p.connection as string,
        from: p.from as string,
        to: p.to as string,
        rev: op.revision
      });
      break;
    case 'connection.remove': {
      state.connections = state.connections || [];
      state.connections = state.connections.filter(
        (c) => !(c.connection === p.connection && c.from === p.from && c.to === p.to));
      break;
    }
    case 'mission.attribute':
      state.mission[(str(p.section, 'Scenario')) + '.' + String(p.key)] = p.value;
      break;
    case 'undo.inverse': {
      // Wrapper: payload carries the fully-resolved inverse op effect.
      const inner = p.inverse as Op | undefined;
      if (inner && inner.type) applyOpToState(state, Object.assign({}, inner, { revision: op.revision }));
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

/** Fold the full op log into a snapshot at head revision (ring of 10). */
function buildSnapshot(session: SessionState, label?: string): Snapshot {
  const state = foldOps(session.ops, 0);
  const snap: Snapshot = {
    sessionId: session.sessionId,
    revision: session.revision,
    createdAt: Date.now(),
    label: label || 'auto',
    digest: digestState(state),
    state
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
// - mission attributes EXCLUDED (SQF doesn't baseline them in M1).
function canonicalState(state: MissionState): string {
  const parts: string[] = [];
  const ids = Object.keys(state.entities || {}).sort();
  for (const id of ids) {
    const e = state.entities[id];
    if (!e || e.deleted) continue;
    const q = (v: unknown): string => (Array.isArray(v) ? v.map((n) => Math.round(Number(n) * 1000)).join(',') : '');
    const attrs = e.attrs || {};
    const ak = Object.keys(attrs).sort().map((k) => `${k}=${JSON.stringify(attrs[k])}`).join(';');
    parts.push([id, e.kind || '', e.class || '', q(e.position), q(e.rotation), ak].join('|'));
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

/** Metadata-only view of the snapshot ring (no folded state). */
// Exported through the module.exports block below, for the same reason
// branchList is: an `export` keyword is a SyntaxError in a file this loader
// requires. The web view and the Eden dialog must read the identical list, and
// one function is the only way to guarantee it.
function snapshotList(session: SessionState): { revision: number; createdAt: number; label: string; digest: string }[] {
  return (session.snapshots || []).map((s) => ({
    revision: s.revision, createdAt: s.createdAt, label: s.label, digest: s.digest
  }));
}

// Fold the log to an exact revision (for sync.verify). Returns null when the
// revision predates retained history (caller must answer resync.required).
function foldToRevision(session: SessionState, rev: number): MissionState | null {
  const base = session.snapshot && session.snapshot.revision <= rev ? session.snapshot : null;
  const from = base ? base.revision : session.compactedBefore;
  if (rev < from) return null;
  const state: MissionState = base ? JSON.parse(JSON.stringify(base.state)) : emptyMissionState();
  const ops = session.ops.filter((o) => o.revision > (base ? base.revision : 0) && o.revision <= rev);
  for (const op of ops) applyOpToState(state, op);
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
  emptyMissionState, applyOpToState, foldOps,
  buildSnapshot, validateSnapshot, compact,
  canonicalState, djb2, digestState, snapshotList, foldToRevision
};
