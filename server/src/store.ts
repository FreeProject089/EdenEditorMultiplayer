'use strict';
// Pluggable persistence. Default: in-memory + JSONL file log for crash recovery.
const fs = require('fs');
const path = require('path');
import type { Op, Snapshot } from './types.ts';

class FileLogStore {
  dir: string;

  constructor(dir?: string) {
    this.dir = dir || path.join(__dirname, '..', 'data');
  }

  fileFor(sessionId: string): string {
    const safe = String(sessionId).replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.dir, `session-${safe}.jsonl`);
  }

  append(sessionId: string, op: Op): void {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.appendFileSync(this.fileFor(sessionId), JSON.stringify(op) + '\n', 'utf8');
    } catch (_) { /* persistence is best-effort in M1 */ }
  }

  load(sessionId: string): Op[] {
    try {
      const raw: string = fs.readFileSync(this.fileFor(sessionId), 'utf8');
      return raw.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Op);
    } catch (_) { return []; }
  }

  snapFileFor(sessionId: string): string {
    const safe = String(sessionId).replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.dir, `snapshots-${safe}.json`);
  }

  // Persist the snapshot ring (restore points / backups). Best-effort.
  saveSnapshots(sessionId: string, snapshots: Snapshot[]): void {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const slim = (snapshots || []).map((s) => ({
        revision: s.revision, createdAt: s.createdAt, label: s.label,
        digest: s.digest, state: s.state
      }));
      fs.writeFileSync(this.snapFileFor(sessionId), JSON.stringify(slim), 'utf8');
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
}

module.exports = { FileLogStore };
