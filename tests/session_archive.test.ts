'use strict';
// Three server fixes the panel and the app lean on, seen from a client:
// - an op stamped with the game's uptime (diag_tickTime in ms) comes back stamped with the server's
//   clock, so history no longer reads "20,000 days ago";
// - the heal's digest pages say what the links hash to, and `part: "links"` lists them, so a link two
//   editors disagree on can be found and repaired;
// - an export read in parts goes back in with session.import: inspected first, then imported as a new
//   session, and "replace" is refused without its flag.
// The server tests in server-rs/tests/dates.rs, links.rs and imports.rs cover the rest (old data on
// disk, another machine, the host's replace with members connected, the code and terrain rules).
const assert = require('assert');
const crypto = require('node:crypto');
import type { WsMessage } from './lib/types.ts';
const { WsClient } = require('./helpers.ts');

type Frame = WsMessage & Record<string, any>;

function djb2(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) + s.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, '0');
}

async function test(port: number): Promise<string> {
  const RUN = String(Date.now() % 100000);
  const SID = 'sess_archive_' + RUN;
  const open: { close(): void }[] = [];
  const client = async () => { const c = new WsClient(); open.push(c); await c.connect(port); return c; };
  const ask = async (c: any, m: object, kind: string): Promise<Frame> => { c.send(m as WsMessage); return await c.nextKind(kind) as Frame; };
  try {
    const host = await client();
    host.send({ v: 1, kind: 'session.create', sessionId: SID, clientId: 'ar_host_' + RUN, name: 'host', world: 'Altis' } as WsMessage);
    const made = await host.nextKind('session.created') as Frame;
    assert.ok(made.features.includes('linkDigests') && made.features.includes('sessionImport'), 'the server lists both features: ' + JSON.stringify(made.features));
    await host.nextKind('session.state');
    const sid = String(made.sessionId);
    const op = (id: string, ent: string, type: string, payload: object) => ({
      v: 1, kind: 'op.submit',
      op: { operationId: id + '_' + RUN, clientId: 'ar_host_' + RUN, sessionId: sid, revision: 0, baseRevision: 0, entityId: ent, type, payload, timestamp: 754321 }
    });

    // Dates: the game's uptime goes in, the server's clock comes out.
    const t0 = Date.now();
    host.send(op('a1', 'ent_a', 'entity.create', { kind: 'Object', class: 'Land_CamoBox', position: [1, 0, 0], rotation: [0, 0, 0] }) as WsMessage);
    const b1 = await host.nextKind('op.broadcast') as Frame;
    assert.ok(b1.op.timestamp >= t0 - 5000 && b1.op.timestamp <= Date.now() + 5000, 'the op carries the server time, not 754321: ' + b1.op.timestamp);
    host.send(op('a2', 'ent_b', 'entity.create', { kind: 'Object', class: 'Land_CamoBox', position: [2, 0, 0], rotation: [0, 0, 0] }) as WsMessage);
    await host.nextKind('op.broadcast');
    host.send(op('a3', 'connection', 'connection.add', { connection: 'Sync', from: 'ent_a', to: 'ent_b' }) as WsMessage);
    await host.nextKind('op.broadcast');
    const act = await ask(host, { v: 1, kind: 'ui.query', reqId: 9, view: 'activity', params: { sessionId: sid } }, 'ui.result');
    assert.ok(act.data.entries.every((e: { at: number }) => e.at >= t0 - 5000), 'the activity rows carry real times');

    // Links: the page's `links` is the digest of the text after '#', the link pages list them.
    const page = await ask(host, { v: 1, kind: 'sync.digests', sessionId: sid, revision: 3 }, 'sync.digests.page');
    assert.strictEqual(page.links, djb2('Sync|ent_a|ent_b'), 'links: ' + JSON.stringify(page));
    assert.strictEqual(page.linksTotal, 1);
    const lp = await ask(host, { v: 1, kind: 'sync.digests', sessionId: sid, revision: 3, part: 'links' }, 'sync.digests.page');
    assert.deepStrictEqual(lp.entries, [['Sync', 'ent_a', 'ent_b']]);
    assert.strictEqual(lp.part, 'links');

    // Export in parts, then back in as a new session.
    const x0 = await ask(host, { v: 1, kind: 'session.export', sessionId: sid, part: 0 }, 'session.exported');
    assert.strictEqual(x0.ok, true, JSON.stringify(x0));
    let text = String(x0.data);
    for (let i = 1; i < x0.parts; i++) text += String((await ask(host, { v: 1, kind: 'session.export', sessionId: sid, part: i }, 'session.exported')).data);
    assert.strictEqual(crypto.createHash('sha256').update(text, 'utf8').digest('hex'), x0.sha256, 'the parts add up to the export');
    const size = Buffer.byteLength(text, 'utf8');
    const sha = crypto.createHash('sha256').update(text, 'utf8').digest('hex');
    const ins = await ask(host, { v: 1, kind: 'session.import', action: 'put', i: 0, n: 1, size, sha256: sha, data: text, reqId: 'up1' }, 'session.import.inspect');
    assert.strictEqual(ins.ok, true, JSON.stringify(ins));
    assert.strictEqual(ins.reqId, 'up1');
    assert.strictEqual(ins.entities, 2);
    assert.strictEqual(ins.world, 'Altis');
    assert.ok(ins.lastAt >= t0 - 5000, 'the last change has a real date');
    const refused = await ask(host, { v: 1, kind: 'session.import', action: 'commit', mode: 'replace' }, 'session.imported');
    assert.strictEqual(refused.error, 'replace-needs-flag', 'never a replace without its flag');
    const done = await ask(host, { v: 1, kind: 'session.import', action: 'commit', mode: 'new' }, 'session.imported');
    assert.strictEqual(done.ok, true, JSON.stringify(done));
    assert.ok(done.sessionId !== sid && typeof done.code === 'string' && typeof done.creatorToken === 'string', 'a new session, its code and the creator token');
    const back = await client();
    back.send({ v: 1, kind: 'session.join', code: done.code, clientId: 'ar_back_' + RUN, name: 'back', world: 'Altis' } as WsMessage);
    const st = await back.nextKind('session.state') as Frame;
    assert.ok(JSON.stringify(st).includes('ent_b'), 'the imported session holds the content');
  } finally {
    for (const c of open) { try { c.close(); } catch (_) { /* already closed */ } }
  }
  return 'session archive: ops carry the server time, digest pages carry the links and list them, an export in parts is inspected and imported as a new session, replace needs its flag';
}

module.exports = { test };
