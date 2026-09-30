'use strict';
// Pluggable persistence. Default: in-memory + JSONL file log for crash recovery.
//
// Crash-safety rules (all measured against a torn write, see docs/TESTING.md):
//  - the op log is line-oriented: one bad/torn line is skipped, never the file;
//  - a log that needed repair is rewritten atomically (tmp + rename) after the
//    original is kept as `.bad-<ts>`, so the next append can never be glued onto
//    a half-written line and revisions are never reused;
//  - snapshots and the session meta are written tmp + rename, never in place.
const fs = require('fs');
const path = require('path');
import type { Op, Snapshot } from './types.ts';

function safeName(sessionId: string): string {
  return String(sessionId).replace(/[^a-zA-Z0-9_-]/g, '_');
}

class FileLogStore {
  dir: string;
  /** Number of lines skipped as unreadable by the last load() (test hook). */
  lastSkipped: number;

  constructor(dir?: string) {
    this.dir = dir || path.join(__dirname, '..', 'data');
    this.lastSkipped = 0;
  }

  fileFor(sessionId: string): string {
    return path.join(this.dir, `session-${safeName(sessionId)}.jsonl`);
  }

  metaFileFor(sessionId: string): string {
    return path.join(this.dir, `session-${safeName(sessionId)}.meta.json`);
  }

  append(sessionId: string, op: Op): void {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.appendFileSync(this.fileFor(sessionId), JSON.stringify(op) + '\n', 'utf8');
    } catch (_) { /* persistence is best-effort in M1 */ }
  }

  /** Atomic file write: a crash leaves either the old or the new content. */
  writeAtomic(file: string, text: string): void {
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
  }

  /** Read the op log. Unreadable lines are skipped individually; ops are
   *  de-duplicated by operationId and returned in revision order. When anything
   *  had to be skipped (or the last line was unterminated) the file is repaired. */
  load(sessionId: string): Op[] {
    this.lastSkipped = 0;
    let raw: string;
    try { raw = fs.readFileSync(this.fileFor(sessionId), 'utf8'); } catch (_) { return []; }
    const good: Op[] = [];
    const seen = new Set<string>();
    let skipped = 0;
    for (const line of raw.split('\n')) {
      if (!line) continue;
      let op: unknown;
      try { op = JSON.parse(line); } catch (_) { skipped += 1; continue; }
      const o = op as Op;
      if (!o || typeof o !== 'object' || typeof o.operationId !== 'string' || !o.operationId ||
          !Number.isInteger(o.revision) || o.revision < 1 || typeof o.entityId !== 'string' ||
          typeof o.type !== 'string') { skipped += 1; continue; }
      if (seen.has(o.operationId)) { skipped += 1; continue; }
      seen.add(o.operationId);
      good.push(o);
    }
    good.sort((a, b) => a.revision - b.revision);
    this.lastSkipped = skipped;
    if (skipped > 0 || (raw.length > 0 && !raw.endsWith('\n'))) {
      try {
        const file = this.fileFor(sessionId);
        fs.writeFileSync(file + '.bad-' + Date.now(), raw, 'utf8');
        this.writeAtomic(file, good.map((o) => JSON.stringify(o)).join('\n') + (good.length ? '\n' : ''));
      } catch (_) { /* repair is best-effort; the in-memory copy is already clean */ }
    }
    return good;
  }

  snapFileFor(sessionId: string): string {
    return path.join(this.dir, `snapshots-${safeName(sessionId)}.json`);
  }

  // Persist the snapshot ring (restore points / backups). Best-effort.
  saveSnapshots(sessionId: string, snapshots: Snapshot[]): void {
    try {
      const slim = (snapshots || []).map((s) => ({
        revision: s.revision, createdAt: s.createdAt, label: s.label,
        digest: s.digest, state: s.state,
        id: s.id, by: s.by, byName: s.byName
      }));
      this.writeAtomic(this.snapFileFor(sessionId), JSON.stringify(slim));
    } catch (_) {}
  }

  loadSnapshots(sessionId: string): Snapshot[] {
    try {
      const raw: string = fs.readFileSync(this.snapFileFor(sessionId), 'utf8');
      const arr: unknown = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr.filter((s): s is Snapshot => !!s && Number.isInteger((s as Snapshot).revision) && !!(s as Snapshot).state && typeof (s as Snapshot).state === 'object');
    } catch (_) { return []; }
  }

  /** Persist the durable non-op state of a session (settings, roles, branches). */
  saveMeta(sessionId: string, meta: Record<string, unknown>): void {
    try { this.writeAtomic(this.metaFileFor(sessionId), JSON.stringify(meta)); } catch (_) {}
  }

  loadMeta(sessionId: string): Record<string, unknown> | null {
    try {
      const m: unknown = JSON.parse(fs.readFileSync(this.metaFileFor(sessionId), 'utf8'));
      return m && typeof m === 'object' ? m as Record<string, unknown> : null;
    } catch (_) { return null; }
  }

  /** {sessionId, code} of every persisted session: lets a join-by-code find a
   *  session that is on disk but not yet loaded after a restart. */
  listMetas(): { sessionId: string; code: string }[] {
    const out: { sessionId: string; code: string }[] = [];
    try {
      for (const f of fs.readdirSync(this.dir) as string[]) {
        if (!f.endsWith('.meta.json')) continue;
        try {
          const m = JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8'));
          if (m && typeof m.sessionId === 'string') out.push({ sessionId: m.sessionId, code: typeof m.code === 'string' ? m.code : '' });
        } catch (_) {}
      }
    } catch (_) {}
    return out;
  }

  /** Forget a session on disk (host closed it): a reused sessionId must not
   *  resurrect the old mission for a stranger. */
  remove(sessionId: string): void {
    for (const f of [this.fileFor(sessionId), this.snapFileFor(sessionId), this.metaFileFor(sessionId)]) {
      try { fs.unlinkSync(f); } catch (_) {}
    }
  }
}

module.exports = { FileLogStore };
