'use strict';
// Operation log: validation, operationId dedupe, monotonic revision assignment.

const { validateOp }: { validateOp(op: unknown): string | null } = require('./protocol.ts');
import type { Op, SessionState } from './types.ts';

export type SubmitResult =
  | { status: 'applied'; op: Op }
  | { status: 'duplicate'; revision: number }
  | { status: 'invalid'; reason: string };

/** Detect conflict of an incoming op against per-entity head revisions.
 *  Returns null when clean, or { withRevision } when concurrent. */
function detectConflict(session: SessionState, op: Op): { withRevision: number } | null {
  const head = session.entityHead[op.entityId];
  if (head === undefined) return null;
  const base = Number.isInteger(op.baseRevision) ? (op.baseRevision as number) : 0;
  if (base >= head) return null;
  return { withRevision: head };
}

/** Submit a client op: returns { status: 'applied', op } |
 *  { status: 'duplicate', revision } | { status: 'invalid', reason }. */
function submitOp(session: SessionState, op: Op, logFn?: (sessionId: string, op: Op) => void): SubmitResult {
  const bad = validateOp(op);
  if (bad) return { status: 'invalid', reason: bad };
  if (session.opIds.has(op.operationId)) {
    return { status: 'duplicate', revision: session.opIdToRev.get(op.operationId) as number };
  }
  session.revision += 1;
  const stamped: Op = Object.assign({}, op, { revision: session.revision });
  delete stamped.v; delete stamped.kind;
  const conflict = detectConflict(session, stamped);
  if (conflict) stamped.conflict = conflict;
  session.ops.push(stamped);
  session.opIds.add(stamped.operationId);
  session.opIdToRev.set(stamped.operationId, stamped.revision);
  session.entityHead[stamped.entityId] = stamped.revision;
  if (typeof logFn === 'function') { try { logFn(session.sessionId, stamped); } catch (_) {} }
  return { status: 'applied', op: stamped };
}

/** Return ops after `since` (or empty when trimmed). */
function opsAfter(session: SessionState, since: number): Op[] {
  return session.ops.filter((o) => o.revision > since);
}

module.exports = { detectConflict, submitOp, opsAfter };
