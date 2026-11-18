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
  /** Op lines waiting for the end of the current event-loop turn, per session. */
  private queued: Map<string, string[]>;
  private flushScheduled: boolean;
  private dirReady: boolean;
  /** Open append descriptors, one per session: open+close per flush was the next cost. */
  private fds: Map<string, number>;

  constructor(dir?: string) {
    this.dir = dir || path.join(__dirname, '..', 'data');
    this.lastSkipped = 0;
    this.queued = new Map();
    this.flushScheduled = false;
    this.dirReady = false;
    this.fds = new Map();
  }

  /** Flush, then release every descriptor (server shutdown). */
  close(): void {
    this.flush();
    for (const k of Array.from(this.fds.keys())) this.closeFd(k);
  }

  private closeFd(sessionId: string): void {
    const fd = this.fds.get(sessionId);
    if (fd === undefined) return;
    this.fds.delete(sessionId);
    try { fs.closeSync(fd); } catch (_) { /* already gone */ }
  }

  fileFor(sessionId: string): string {
    return path.join(this.dir, `session-${safeName(sessionId)}.jsonl`);
  }

  metaFileFor(sessionId: string): string {
    return path.join(this.dir, `session-${safeName(sessionId)}.meta.json`);
  }

  /**
   * Queue one op line. Written at the end of the current event-loop turn (setImmediate),
   * one appendFileSync per session per turn instead of one mkdir + one append per op.
   * Measured (bench/capacity.mjs): the per-op sync mkdir+append was ~58% of the server's
   * CPU at 192 editors. The loss window on a hard crash is the rest of one turn; load(),
   * remove(), server close and process exit all flush first.
   */
  append(sessionId: string, op: Op): void {
    try {
      const line = JSON.stringify(op) + '\n';
      const q = this.queued.get(sessionId);
      if (q) q.push(line); else this.queued.set(sessionId, [line]);
      if (!this.flushScheduled) { this.flushScheduled = true; setImmediate(() => this.flush()); }
    } catch (_) { /* persistence is best-effort in M1 */ }
  }

  /** Write every queued op line now (or just one session's). Safe to call at any time. */
  flush(sessionId?: string): void {
    if (sessionId === undefined) this.flushScheduled = false;
    const ids = sessionId === undefined ? Array.from(this.queued.keys()) : (this.queued.has(sessionId) ? [sessionId] : []);
    for (const id of ids) {
      const text = (this.queued.get(id) as string[]).join('');
      this.queued.delete(id);
      try {
        if (!this.dirReady) { fs.mkdirSync(this.dir, { recursive: true }); this.dirReady = true; }
        try {
          let fd = this.fds.get(id);
          if (fd === undefined) {
            if (this.fds.size >= 256) for (const k of Array.from(this.fds.keys())) this.closeFd(k);
            const opened: number = fs.openSync(this.fileFor(id), 'a');
            this.fds.set(id, opened); fd = opened;
          }
          fs.writeSync(fd as number, text);
        } catch (_) {
          // stale descriptor or directory removed under us: reopen once through the path
          this.closeFd(id);
          fs.mkdirSync(this.dir, { recursive: true });
          fs.appendFileSync(this.fileFor(id), text, 'utf8');
        }
      } catch (_) { /* best-effort */ }
    }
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
    this.flush(sessionId);
    this.closeFd(sessionId); // the repair below may replace the file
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
        id: s.id, by: s.by, byName: s.byName,
        // Mission files of main at that point (0.4.8): key -> {path, sha256}; the blobs stay pinned.
        files: s.files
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

  /** Mission files (0.4.8): `mfiles-<id>/index.json` + content-addressed `mfiles-<id>/blobs/<sha256>`.
   *  Kept out of the meta file, which is rewritten on every join and leave. */
  mfDirFor(sessionId: string): string {
    return path.join(this.dir, `mfiles-${safeName(sessionId)}`);
  }

  saveMfiles(sessionId: string, index: Record<string, unknown>): void {
    const d = this.mfDirFor(sessionId);
    fs.mkdirSync(d, { recursive: true });
    const file = path.join(d, 'index.json');
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(index), 'utf8');
    fs.renameSync(tmp, file);
  }

  loadMfiles(sessionId: string): Record<string, unknown> | null {
    try {
      const m: unknown = JSON.parse(fs.readFileSync(path.join(this.mfDirFor(sessionId), 'index.json'), 'utf8'));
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
    this.queued.delete(sessionId);
    this.closeFd(sessionId);
    for (const f of [this.fileFor(sessionId), this.snapFileFor(sessionId), this.metaFileFor(sessionId)]) {
      try { fs.unlinkSync(f); } catch (_) {}
    }
    try { fs.rmSync(this.mfDirFor(sessionId), { recursive: true, force: true }); } catch (_) {}
  }
}

module.exports = { FileLogStore };
