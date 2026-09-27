'use strict';
// Pluggable persistence. Default: in-memory + JSONL file log for crash recovery.
const fs = require('fs');
const path = require('path');

class FileLogStore {
  constructor(dir) {
    this.dir = dir || path.join(__dirname, '..', 'data');
  }

  fileFor(sessionId) {
    const safe = String(sessionId).replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.dir, `session-${safe}.jsonl`);
  }

  append(sessionId, op) {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.appendFileSync(this.fileFor(sessionId), JSON.stringify(op) + '\n', 'utf8');
    } catch (_) { /* persistence is best-effort in M1 */ }
  }

  load(sessionId) {
    try {
      const raw = fs.readFileSync(this.fileFor(sessionId), 'utf8');
      return raw.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    } catch (_) { return []; }
  }

  snapFileFor(sessionId) {
    const safe = String(sessionId).replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.dir, `snapshots-${safe}.json`);
  }

  // Persist the snapshot ring (restore points / backups). Best-effort.
  saveSnapshots(sessionId, snapshots) {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const slim = (snapshots || []).map((s) => ({
        revision: s.revision, createdAt: s.createdAt, label: s.label,
        digest: s.digest, state: s.state
      }));
      fs.writeFileSync(this.snapFileFor(sessionId), JSON.stringify(slim), 'utf8');
    } catch (_) {}
  }

  loadSnapshots(sessionId) {
    try {
      const raw = fs.readFileSync(this.snapFileFor(sessionId), 'utf8');
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr.filter((s) => s && Number.isInteger(s.revision) && s.state && typeof s.state === 'object');
    } catch (_) { return []; }
  }
}

module.exports = { FileLogStore };
