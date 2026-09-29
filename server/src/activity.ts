// "Who did what": the activity feed.
//
// This is the one view the Eden dialog cannot offer at all. Presence is drawn
// in the 3D view, so you can see WHO is where, but there is no scrollback: a
// player moves something, closes Arma, and an hour later nobody can say what
// changed or who did it. The op log already has every answer - it is the
// authoritative append-only history - but it is written for the replay engine,
// not for a reader.
//
// So this module turns ops into sentences. It is deliberately separate from
// snapshots.ts: that file replays ops into state and must stay exact and total,
// and a human-readable rendering has no business anywhere near it. The rule
// here is the opposite: an unknown op type must produce a line, never an
// exception and never a blank, because a feed with holes is worse than one with
// ugly rows - a hole reads as "nothing happened" and "nothing happened" is a
// claim.
//
// It is also read-only by construction: it reads the log and builds strings.
// Nothing here can change a mission, which is what makes it safe to serve over
// HTTP to a browser that has no permission model of its own.

import type { Op, SessionState } from './types.ts';

function str(v: unknown, fallback: string): string {
  return typeof v === 'string' && v ? v : fallback;
}

function payload(op: Op): Record<string, unknown> {
  return (op.payload && typeof op.payload === 'object' && !Array.isArray(op.payload))
    ? (op.payload as Record<string, unknown>) : {};
}

/** Round to 1 decimal, and drop the trailing zero, so a position reads as
 *  "x 1200" rather than "x 1200.0000001" or "x 1200.0". */
function num(v: unknown): string {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return '?';
  return String(Math.round(n * 10) / 10);
}

function pos3(p: unknown): string {
  return Array.isArray(p) ? [0, 1, 2].map((i) => num((p as unknown[])[i])).join(' ') : '?';
}

function short(v: unknown, max = 28): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  if (s === undefined) return '?';
  return s.length > max ? s.slice(0, max - 1) + '~' : s;
}

/** A class name is more useful as its short form: `CamoLogic` or `Land_CamoBox`
 *  rather than the full path, which pushes the verb off the end of the line. */
function className(op: Op): string {
  const c = str(payload(op).class, '');
  if (!c) return str(payload(op).kind, 'object');
  const cut = c.lastIndexOf('\\');
  return cut >= 0 ? c.slice(cut + 1) : c;
}

function entityName(op: Op): string {
  const e = op.entityId || '?';
  return e.length > 20 ? e.slice(0, 19) + '~' : e;
}

export interface ActivityEntry {
  revision: number;
  seq?: number;
  branch: string;
  clientId: string;
  author: string;
  role: string;
  entityId: string;
  type: string;
  /** One sentence, present-tense, no trailing full stop. */
  text: string;
  at: number;
  conflict?: number;
}

/**
 * One line per op, newest first.
 *
 * `limit` is a hard cap because the log is append-only and unbounded: a long
 * session with a 60 Hz client would otherwise serialise tens of thousands of
 * entries into a browser that shows twenty. The slice happens before any
 * mapping, so the cost is O(limit) rather than O(history).
 */
function activityFeed(session: SessionState, limit: number, nameOf: (clientId: string) => { name: string; role: string }): ActivityEntry[] {
  const cap = Math.max(1, Math.min(limit, 1000));
  const ops = (session.ops || []).slice(-cap);
  const out: ActivityEntry[] = [];
  // Newest first: the feed is read while people are working, so the latest
  // action must be at the top without a scroll.
  for (let i = ops.length - 1; i >= 0; i--) {
    const op = ops[i];
    const who = nameOf(op.clientId || '');
    out.push({
      revision: op.revision,
      seq: op.seq,
      branch: op.branch || 'main',
      clientId: op.clientId || '',
      author: who.name,
      role: who.role,
      entityId: op.entityId || '',
      type: op.type,
      text: describeOp(op),
      at: op.timestamp,
      conflict: op.conflict ? op.conflict.withRevision : undefined
    });
  }
  return out;
}

/** The sentence. Every branch returns something, always. */
function describeOp(op: Op): string {
  const p = payload(op);
  const e = entityName(op);
  switch (op.type) {
    case 'entity.create':
      return 'created ' + className(op) + ' ' + e + ' at ' + pos3(p.position);
    case 'entity.delete':
      return 'deleted ' + e;
    case 'entity.transform': {
      // Both position and rotation may ride in one op, so say only what is
      // actually present. A line reading "moved to ?" is a bug report waiting.
      const bits: string[] = [];
      if (p.position) bits.push('to ' + pos3(p.position));
      if (p.rotation) bits.push('facing ' + pos3(p.rotation));
      if (p.scale) bits.push('scaled ' + pos3(p.scale));
      return bits.length ? 'moved ' + e + ' ' + bits.join(', ') : 'moved ' + e;
    }
    case 'entity.attribute': {
      if (p.remove === true) return 'removed attribute ' + str(p.key, '?') + ' from ' + e;
      return 'set ' + str(p.key, '?') + ' on ' + e + ' to ' + short(p.value);
    }
    case 'entity.type':
      return 'changed the type of ' + e;
    case 'connection.add':
      return 'connected ' + str(p.connection, '?') + ' to ' + str(p.to, '?');
    case 'connection.remove':
      return 'disconnected ' + str(p.connection, '?') + ' from ' + str(p.to, '?');
    case 'mission.attribute':
      return 'set ' + str(p.section, 'Scenario') + '.' + str(p.key, '?') + ' to ' + short(p.value);
    case 'undo.inverse':
      return 'undid ' + str(p.type, 'a change') + ' on ' + e;
    default:
      // Deliberate. An op type this build does not know about still happened,
      // and hiding it would make the feed look complete when it is not.
      return op.type + ' on ' + e;
  }
}

export interface AuthorStat { clientId: string; name: string; role: string; ops: number; entities: number; lastAt: number }

/** Per-author totals over the whole log, not the displayed slice: "who touched
 *  this the most" is a question about the session, not about the last screen. */
function authorStats(session: SessionState, nameOf: (clientId: string) => { name: string; role: string }): AuthorStat[] {
  const by = new Map<string, { ops: number; ents: Set<string>; lastAt: number }>();
  for (const op of session.ops || []) {
    const id = op.clientId || '?';
    const cur = by.get(id) || { ops: 0, ents: new Set<string>(), lastAt: 0 };
    cur.ops += 1;
    if (op.entityId) cur.ents.add(op.entityId);
    if (op.timestamp > cur.lastAt) cur.lastAt = op.timestamp;
    by.set(id, cur);
  }
  return Array.from(by.entries()).map(([clientId, v]) => {
    const who = nameOf(clientId);
    return { clientId, name: who.name, role: who.role, ops: v.ops, entities: v.ents.size, lastAt: v.lastAt };
  }).sort((a, b) => b.ops - a.ops);
}

module.exports = { activityFeed, authorStats, describeOp };
