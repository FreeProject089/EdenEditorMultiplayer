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
  /** K6: the author's colour, '#rrggbb[aa]'. */
  color?: string;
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
function activityFeed(session: SessionState, limit: number, nameOf: (clientId: string) => { name: string; role: string; color?: string }): ActivityEntry[] {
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
      color: who.color,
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

/** One toast-sized group of ops by the same author (K4). */
export interface ActivityGroup {
  clientId: string;
  author: string;
  color?: string;
  /** Present-tense verb for the whole group: created, moved, deleted, edited... */
  verb: string;
  /** Distinct entities touched (ops for non-entity kinds count each op). */
  count: number;
  ops: number;
  firstAt: number;
  lastAt: number;
  firstRevision: number;
  lastRevision: number;
  /** "Alice moved 3 objects" */
  text: string;
}

/** Verb and noun a whole group of ops is summarised with. */
function groupWords(type: string): { verb: string; noun: string; entity: boolean } {
  switch (type) {
    case 'entity.create': return { verb: 'created', noun: 'object', entity: true };
    case 'entity.delete': return { verb: 'deleted', noun: 'object', entity: true };
    case 'entity.transform': return { verb: 'moved', noun: 'object', entity: true };
    case 'entity.attribute': return { verb: 'edited', noun: 'object', entity: true };
    case 'entity.type': return { verb: 'retyped', noun: 'object', entity: true };
    case 'connection.add': return { verb: 'connected', noun: 'link', entity: false };
    case 'connection.remove': return { verb: 'disconnected', noun: 'link', entity: false };
    case 'mission.attribute': return { verb: 'changed', noun: 'mission setting', entity: false };
    case 'undo.inverse': return { verb: 'undid', noun: 'change', entity: false };
    default: return { verb: 'changed', noun: 'thing', entity: false };
  }
}

/**
 * Coalesce ops into "Alice moved 3 objects" groups: consecutive ops of ONE
 * author with the same effect, each within `windowMs` of the previous one, are
 * one line. Authors interleave freely; each keeps its own open group.
 *
 * `ops` may be in any order (the feed is newest first); they are grouped
 * chronologically and returned newest group first. Pure: it reads the entries
 * and builds strings.
 */
function coalesceActivity(entries: ActivityEntry[], windowMs?: number): ActivityGroup[] {
  const win = windowMs === undefined ? 2000 : windowMs;
  const chrono = entries.slice().sort((a, b) => a.revision - b.revision);
  const open = new Map<string, { g: ActivityGroup; type: string; ents: Set<string> }>();
  const done: ActivityGroup[] = [];
  const finish = (o: { g: ActivityGroup; type: string; ents: Set<string> }): void => {
    const w = groupWords(o.type);
    o.g.count = w.entity ? o.ents.size : o.g.ops;
    o.g.verb = w.verb;
    const noun = o.g.count === 1 ? w.noun : (w.noun === 'mission setting' ? 'mission settings' : w.noun === 'thing' ? 'things' : w.noun + 's');
    o.g.text = `${o.g.author} ${w.verb} ${o.g.count} ${noun}`;
    done.push(o.g);
  };
  for (const e of chrono) {
    const cur = open.get(e.clientId);
    if (cur && cur.type === e.type && e.at - cur.g.lastAt <= win && e.at - cur.g.lastAt >= -win) {
      cur.g.ops += 1;
      cur.g.lastAt = Math.max(cur.g.lastAt, e.at);
      cur.g.lastRevision = e.revision;
      cur.ents.add(e.entityId);
      continue;
    }
    if (cur) finish(cur);
    const g: ActivityGroup = {
      clientId: e.clientId, author: e.author, color: e.color, verb: '', count: 0, ops: 1,
      firstAt: e.at, lastAt: e.at, firstRevision: e.revision, lastRevision: e.revision, text: ''
    };
    open.set(e.clientId, { g, type: e.type, ents: new Set([e.entityId]) });
  }
  for (const o of open.values()) finish(o);
  return done.sort((a, b) => b.lastRevision - a.lastRevision);
}

/** The coarse kind a history row is filtered by. Unknown types are 'other'. */
function opKind(type: string): string {
  switch (type) {
    case 'entity.create': return 'create';
    case 'entity.delete': return 'delete';
    case 'entity.transform': return 'move';
    case 'entity.attribute': case 'entity.type': return 'edit';
    case 'connection.add': case 'connection.remove': return 'link';
    case 'mission.attribute': return 'mission';
    case 'undo.inverse': return 'undo';
    default: return 'other';
  }
}

export interface HistoryEntry {
  revision: number; seq?: number; branch: string; clientId: string; author: string; color?: string;
  type: string; kind: string; entityId: string; text: string; at: number; conflict?: number;
}
export interface HistoryAuthor { clientId: string; name: string; color?: string; role: string; count: number; lastAt: number; kinds: Record<string, number> }
export interface HistoryResult {
  branch: string; total: number; window: number; entries: HistoryEntry[]; authors: HistoryAuthor[];
  entity: null | { entityId: string; total: number; changes: HistoryEntry[] };
}

const HISTORY_SCAN_CAP = 50000;
const ENTITY_CHANGES = 20;

/**
 * "Who changed what", per branch. Read-only, bounded on every axis:
 *  - `entries` / `authors` cover the last `limit` ops of the branch only;
 *  - `entity` (when asked) holds at most ENTITY_CHANGES rows, found by walking the
 *    branch log backwards, never more than HISTORY_SCAN_CAP ops.
 * An op belongs to the branch it was stamped with (absent == main).
 */
function historyView(session: SessionState, branch: string, limit: number, entityId: string,
  nameOf: (clientId: string) => { name: string; role: string; color?: string }): HistoryResult {
  const all = session.ops || [];
  const cap = Math.max(1, Math.min(Math.floor(limit) || 1, 200));
  const row = (op: Op): HistoryEntry => {
    const who = nameOf(op.clientId || '');
    return {
      revision: op.revision, seq: op.seq, branch: op.branch || 'main', clientId: op.clientId || '',
      author: who.name, color: who.color, type: op.type, kind: opKind(op.type),
      entityId: op.entityId || '', text: describeOp(op), at: op.timestamp,
      conflict: op.conflict ? op.conflict.withRevision : undefined
    };
  };
  const mine = (op: Op): boolean => (op.branch || 'main') === branch;
  const entries: HistoryEntry[] = [];
  let total = 0;
  for (const op of all) if (mine(op)) total += 1;
  const by = new Map<string, HistoryAuthor>();
  let scanned = 0;
  for (let i = all.length - 1; i >= 0 && entries.length < cap && scanned < HISTORY_SCAN_CAP; i--, scanned++) {
    const op = all[i];
    if (!mine(op)) continue;
    const e = row(op);
    entries.push(e);
    const a = by.get(e.clientId) || { clientId: e.clientId, name: e.author, color: e.color, role: nameOf(e.clientId).role, count: 0, lastAt: 0, kinds: {} };
    a.count += 1;
    if (e.at > a.lastAt) a.lastAt = e.at;
    a.kinds[e.kind] = (a.kinds[e.kind] || 0) + 1;
    by.set(e.clientId, a);
  }
  let entity: HistoryResult['entity'] = null;
  if (entityId) {
    const changes: HistoryEntry[] = [];
    let n = 0;
    let seen = 0;
    for (let i = all.length - 1; i >= 0 && seen < HISTORY_SCAN_CAP; i--, seen++) {
      const op = all[i];
      if (op.entityId !== entityId || !mine(op)) continue;
      n += 1;
      if (changes.length < ENTITY_CHANGES) changes.push(row(op));
    }
    entity = { entityId, total: n, changes };
  }
  return {
    branch, total, window: entries.length, entries, entity,
    authors: Array.from(by.values()).sort((x, y) => y.count - x.count || y.lastAt - x.lastAt)
  };
}

module.exports = { activityFeed, authorStats, describeOp, coalesceActivity, historyView, opKind };
