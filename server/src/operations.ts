'use strict';
// Operation log: validation, operationId dedupe, monotonic revision assignment.

const { validateOp }: { validateOp(op: unknown): string | null } = require('./protocol.ts');
const { stampWaypointRank }: { stampWaypointRank(session: SessionState, op: Op): void } = require('./snapshots.ts');
import type { Op, SessionState } from './types.ts';

export type SubmitResult =
  | { status: 'applied'; op: Op }
  | { status: 'duplicate'; revision: number }
  | { status: 'invalid'; reason: string };

/** Key under which an op's "last touching revision" is tracked. Branches are
 *  isolated, so an edit on branch B must not be flagged against main's history
 *  of the same entity; connection and mission ops share one entityId each
 *  ('connection'/'mission'), which made every such op conflict with every
 *  other, so they are keyed by what they actually touch. */
function headKey(op: Op): string {
  const b = typeof op.branch === 'string' && op.branch ? op.branch : 'main';
  const p: Record<string, unknown> = (op.payload && typeof op.payload === 'object' && !Array.isArray(op.payload)
    ? op.payload as Record<string, unknown> : {});
  let k = op.entityId;
  if (op.type === 'connection.add' || op.type === 'connection.remove') k = 'connection|' + String(p.connection) + '|' + String(p.from) + '|' + String(p.to);
  else if (op.type === 'mission.attribute') k = 'mission|' + String(p.section || 'Scenario') + '.' + String(p.key);
  return b === 'main' ? k : b + '\x01' + k;
}

/** Record an op in the per-session indexes (dedupe set, revision map, entity
 *  heads). Shared by the live submit path and the restore-from-disk path so
 *  the two cannot drift. */
function indexOp(session: SessionState, op: Op): void {
  session.opIds.add(op.operationId);
  session.opIdToRev.set(op.operationId, op.revision);
  const k = headKey(op);
  session.entityHead[k] = Math.max(session.entityHead[k] || 0, op.revision);
}

/** Detect conflict of an incoming op against per-entity head revisions.
 *  Returns null when clean, or { withRevision } when concurrent. */
function detectConflict(session: SessionState, op: Op): { withRevision: number } | null {
  const head = session.entityHead[headKey(op)];
  if (head === undefined) return null;
  const base = Number.isInteger(op.baseRevision) ? (op.baseRevision as number) : 0;
  if (base >= head) return null;
  return { withRevision: head };
}
/** Submit a client op: returns { status: 'applied', op } |
 *  { status: 'duplicate', revision } | { status: 'invalid', reason }.
 *
 *  This is the single choke point where authority is stamped, so it is also
 *  where the per-branch dense sequence (`seq`) and the branch head ref are
 *  advanced. `revision` stays globally monotonic (history order) while `seq`
 *  is dense per branch (the client's gap-buffer watermark) — see
 *  docs/BRANCHES.md.
 *
 *  `opts.synthesised` marks ops the SERVER generated (merge / revert replays):
 *  they carry no baseRevision, so conflict tagging would stamp every one of them. */
function submitOp(session: SessionState, op: Op, logFn?: (sessionId: string, op: Op) => void, opts?: { synthesised?: boolean }): SubmitResult {
  const bad = validateOp(op);
  if (bad) return { status: 'invalid', reason: bad };
  if (session.opIds.has(op.operationId)) {
    return { status: 'duplicate', revision: session.opIdToRev.get(op.operationId) as number };
  }
  session.revision += 1;
  // Whitelist, not Object.assign: validateOp bounds the known fields only, so an
  // unknown top-level field (up to the 96 KB op cap, nested as deep as JSON allows)
  // used to be persisted and rebroadcast verbatim (CWE-770 / CWE-674 on every
  // client's parser). Unknown fields are ignored, as the v:1 contract says.
  const stamped: Op = { operationId: op.operationId, clientId: op.clientId, sessionId: op.sessionId, revision: session.revision, entityId: op.entityId, type: op.type, timestamp: op.timestamp };
  if (op.payload !== undefined) stamped.payload = op.payload;
  if (op.baseRevision !== undefined) stamped.baseRevision = op.baseRevision;
  if (op.branch !== undefined) stamped.branch = op.branch;
  if (op.batch !== undefined) stamped.batch = op.batch;
  // A client cannot claim to have seen a revision that does not exist yet:
  // that would switch conflict detection off for its op.
  if (Number.isInteger(stamped.baseRevision) && (stamped.baseRevision as number) > session.revision - 1) {
    stamped.baseRevision = session.revision - 1;
  }
  // Dense per-branch sequence. Absent/unknown branch falls back to main.
  const bname = typeof stamped.branch === 'string' && stamped.branch ? stamped.branch : 'main';
  const br = session.branches && session.branches.get(bname);
  if (br) {
    br.seq = (br.seq || 0) + 1;
    stamped.seq = br.seq;
    if (stamped.revision > br.head) br.head = stamped.revision;
  } else {
    delete stamped.seq;
  }
  // 0.4.6: the rank the server gives a waypoint at this revision replaces the one the author guessed.
  try { stampWaypointRank(session, stamped); } catch (_) { /* a stamp that cannot be computed leaves the op as sent */ }
  const conflict = (opts && opts.synthesised) ? null : detectConflict(session, stamped);
  if (conflict) stamped.conflict = conflict;
  session.ops.push(stamped);
  indexOp(session, stamped);
  if (typeof logFn === 'function') { try { logFn(session.sessionId, stamped); } catch (_) {} }
  return { status: 'applied', op: stamped };
}

/** Index of the first op with revision > since (ops are kept in revision order). */
function firstAfter(ops: Op[], since: number): number {
  let lo = 0, hi = ops.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ops[mid].revision > since) hi = mid; else lo = mid + 1;
  }
  return lo;
}

/** Return the ops after `since` that belong to `branch` (default main): a
 *  client only ever sees the branch it is on, so catch-up must not leak the
 *  ops of another one. Binary search: O(log n + tail), not O(history). */
function opsAfter(session: SessionState, since: number, branch?: string): Op[] {
  const want = branch || 'main';
  const out: Op[] = [];
  for (let i = firstAfter(session.ops, since); i < session.ops.length; i++) {
    const o = session.ops[i];
    const b = typeof o.branch === 'string' && o.branch ? o.branch : 'main';
    if (b === want) out.push(o);
  }
  return out;
}

module.exports = { detectConflict, submitOp, opsAfter, indexOp, headKey, firstAfter };
