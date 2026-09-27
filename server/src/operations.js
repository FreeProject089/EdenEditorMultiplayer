'use strict';
// Operation log: validation, operationId dedupe, monotonic revision assignment.

const { validateOp } = require('./protocol');

function stampOp(op, revision) {
  return Object.assign({}, op, { revision, v: undefined, kind: undefined });
}

// Detect conflict of an incoming op against per-entity head revisions.
// Returns null when clean, or { withRevision } when concurrent.
function detectConflict(session, op) {
  const head = session.entityHead[op.entityId];
  if (head === undefined) return null;
  const base = Number.isInteger(op.baseRevision) ? op.baseRevision : 0;
  if (base >= head) return null;
  return { withRevision: head };
}

// Submit a client op: returns { status: 'applied', op } |
// { status: 'duplicate', revision } | { status: 'invalid', reason }
function submitOp(session, op, logFn) {
  const bad = validateOp(op);
  if (bad) return { status: 'invalid', reason: bad };
  if (session.opIds.has(op.operationId)) {
    return { status: 'duplicate', revision: session.opIdToRev.get(op.operationId) };
  }
  session.revision += 1;
  const stamped = Object.assign({}, op, { revision: session.revision });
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

function opsAfter(session, since) {
  return session.ops.filter((o) => o.revision > since);
}

module.exports = { stampOp, detectConflict, submitOp, opsAfter };
