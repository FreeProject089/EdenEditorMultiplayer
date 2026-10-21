'use strict';
// Op-log appends are batched per event-loop turn (server/src/store.ts). The batching is
// invisible to every reader: load() and remove() flush first, and the file keeps one line
// per op in submission order. Found by bench/capacity.mjs: a sync mkdir + append per op was
// ~58% of the server's CPU at 192 editors.
import type { Op } from '../server/src/types.ts';
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { FileLogStore }: { FileLogStore: new (dir?: string) => any } = require('../server/src/store.ts');

function mk(i: number): Op {
  return { operationId: 'op_' + i, clientId: 'c', sessionId: 's', revision: i, entityId: 'e', baseRevision: 0, type: 'entity.attribute', payload: {}, timestamp: 1 } as unknown as Op;
}

async function test(): Promise<string> {
  let store: unknown = null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-store-'));
  try {
    const st = new FileLogStore(dir);
    store = st;
    for (let i = 1; i <= 50; i += 1) st.append('s', mk(i));
    // 1. nothing forced yet, but load() sees everything (it flushes first)
    const got = st.load('s');
    assert.strictEqual(got.length, 50, 'load() flushes the queue');
    assert.deepStrictEqual(got.map((o: { revision: number }) => o.revision), Array.from({ length: 50 }, (_, i) => i + 1), 'order kept');

    // 2. the end of the turn writes by itself, one line per op
    for (let i = 51; i <= 60; i += 1) st.append('s', mk(i));
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    const lines = fs.readFileSync(st.fileFor('s'), 'utf8').split('\n').filter(Boolean);
    assert.strictEqual(lines.length, 60, 'setImmediate flush wrote the rest');

    // 3. two sessions in the same turn go to their own files
    st.append('a', mk(1)); st.append('b', mk(1));
    st.flush();
    assert.ok(fs.existsSync(st.fileFor('a')) && fs.existsSync(st.fileFor('b')), 'per-session files');

    // 4. remove() drops what is still queued: a closed session must not come back
    st.append('gone', mk(1));
    st.remove('gone');
    await new Promise((r) => setImmediate(r));
    assert.ok(!fs.existsSync(st.fileFor('gone')), 'remove() discards the queue');

    // 5. load() after appends keeps working when a repair replaces the file
    st.append('r', mk(1)); st.flush();
    fs.appendFileSync(st.fileFor('r'), '{"torn', 'utf8');
    assert.strictEqual(st.load('r').length, 1, 'torn tail dropped');
    st.append('r', mk(2));
    assert.deepStrictEqual(st.load('r').map((o: { revision: number }) => o.revision), [1, 2], 'append after repair lands in the repaired file');

    // 6. the directory vanishing under the server is recovered once
    fs.rmSync(dir, { recursive: true, force: true });
    st.append('s2', mk(1));
    st.flush();
    assert.ok(fs.existsSync(st.fileFor('s2')), 'directory recreated');
  } finally {
    try { (store as { close(): void } | null)?.close(); } catch (_) { /* nothing open */ }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* gone */ }
  }
  return 'store: batched appends flush on load/turn end/remove';
}

module.exports = { test };
