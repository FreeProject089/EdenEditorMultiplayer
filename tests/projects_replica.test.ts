'use strict';
// docs/PROJECTS.md sections 4, 9: the two replica streams in pages (each page continues the copy and its
// chain is recomputed from the bytes), meta parts, objects; refusals (wrong chain, past the head, not a
// member, detached); replica.tick; and the copy on disk: an exact copy opens as a server by adopt, a
// copy with one byte changed is refused before the server listens. SKIP until features["projects"].
const assert = require('assert');
const fs = require('fs');
const path = require('path');
import type { WsMessage } from './lib/types.ts';
const K: any = require('./projects_kit.ts');

async function test(port: number): Promise<string> {
  const skip = await K.skipReason(port, 'projects_replica'); if (skip) return skip;
  const SID = K.uniq('sess_pr');
  const A = new K.Member('prA', 'Alice'), B = new K.Member('prB', 'Bob'), D = new K.Member('prD', 'Dee');
  const servers: any[] = [];
  try {
    await A.create(port, SID);
    const pid = ((A.state as WsMessage).project as Record<string, string>).id;
    await B.join(port, SID);
    // Enough bytes for several 128 KiB pages.
    const pad = 'x'.repeat(900);
    for (let i = 0; i < 400; i++) await A.add('pr_u' + i, i, { description: pad });
    const c1 = await A.commit('many');
    A.send('mfile.mission', { name: 'Op Replica', world: 'Altis' });
    await A.waitFor('mfile.manifest', (m: WsMessage) => !!m.mission, 5000);

    const ops = await K.pullStream(B, 'ops', K.genesis(pid));
    assert.ok(ops.pages >= 3, 'several pages: ' + ops.pages);
    assert.strictEqual(ops.lines.length, 400);
    for (let i = 0; i < ops.lines.length; i++) assert.strictEqual(JSON.parse(ops.lines[i]).revision, i + 1, 'lines in revision order');
    const cs = await K.pullStream(B, 'commits', K.commitsGenesis(pid));
    assert.strictEqual(cs.lines.length, 1);
    const line = JSON.parse(cs.lines[0]);
    assert.strictEqual(line.id, c1.id);
    assert.strictEqual(cs.lines[0], K.cjson(line), 'a commit line is the canonical JSON of the commit with its id');
    const st = await B.join(port, SID);
    const pj = st.project as Record<string, any>;
    assert.deepStrictEqual(pj.head, { revision: 400, chain: ops.chain }, 'the copy ends on the server\'s head chain');
    assert.strictEqual(pj.cchain, cs.chain, 'commit chain matches');
    await A.add('pr_tick', 1);
    const tick = await B.waitFor('replica.tick', (m: WsMessage) => m.head === 401, 4000);
    const next = await K.pull(B, { stream: 'ops', since: 400, chain: ops.chain });
    assert.deepStrictEqual([next.kind, next.count, next.chain], ['replica.page', 1, tick.chain], 'replica.tick names the chain the next page ends on');
    const head = { revision: 401, chain: String(tick.chain) };

    // Refusals.
    const r1 = await K.pull(B, { stream: 'ops', since: 200, chain: 'a'.repeat(64) });
    assert.deepStrictEqual([r1.kind, r1.stream, r1.reason, r1.head], ['replica.reset', 'ops', 'chain-mismatch', 401]);
    assert.strictEqual((await K.pull(B, { stream: 'ops', since: 9999, chain: head.chain })).reason, 'unknown-rev');
    assert.strictEqual((await K.pull(B, { stream: 'commits', since: 1, chain: 'a'.repeat(64) })).reason, 'chain-mismatch', 'the commit stream is chained too');
    const up = await K.pull(B, { stream: 'ops', since: 401, chain: head.chain });
    assert.deepStrictEqual([up.kind, up.count, up.more, up.chain], ['replica.page', 0, false, head.chain], 'an up-to-date pull is an empty page');
    await D.connect(port);
    D.sid = SID;
    await D.refused('replica.pull', { stream: 'ops', since: 0, chain: K.genesis(pid) }, 'not-joined');
    await D.join(port, SID, { detached: true, world: 'Tanoa' });
    await D.refused('replica.pull', { stream: 'ops', since: 0, chain: K.genesis(pid) }, 'detached');
    await D.refused('object.get', { sha256: c1.tree, i: 0 }, 'detached');
    await B.refused('object.get', { sha256: 'a'.repeat(64), i: 0 }, 'unknown-object');

    // The copy on disk: exact copy adopts, a changed byte is refused (exit before listening).
    const rootOk = K.tmpDir('replica-ok');
    const rep = await K.writeReplica(B, rootOk, pid);
    assert.deepStrictEqual([rep.revision, rep.chain], [head.revision, head.chain]);
    const adoptEnv = (r: { revision: number; chain: string }): Record<string, string> => ({
      EEM_PROJECT_ID: pid, EEM_EMBEDDED: '1', EEM_ADOPT_EPOCH: '2', EEM_ADOPT_CLAIMANT: 'prB', EEM_ADOPT_RANK: '0', EEM_ADOPT_AGREED: r.revision + ':' + r.chain
    });
    const S2 = await K.ownServer('replica-adopt', { dataDir: rootOk, env: adoptEnv(rep) });
    servers.push(S2);
    const B2 = new K.Member('prB', 'Bob');
    B2.token = B.token;
    const st2 = await B2.join(S2.port, SID);
    const p2 = st2.project as Record<string, any>;
    assert.deepStrictEqual([p2.id, p2.epoch, p2.claimant, p2.head.chain], [pid, 2, 'prB', head.chain], 'adopted as epoch 2 with the same chain');
    assert.strictEqual(((st2.you as Record<string, unknown>).role), 'host', 'the claimant hosts');
    B2.close();

    const rootBad = K.tmpDir('replica-bad');
    const rep2 = await K.writeReplica(B, rootBad, pid);
    const logFile = path.join(rep2.dir, 'log.jsonl');
    const raw = fs.readFileSync(logFile, 'utf8');
    const at = raw.indexOf('"pr_u200"');
    fs.writeFileSync(logFile, raw.slice(0, at) + '"pr_u2O0"' + raw.slice(at + 9));
    let refused = '';
    try { servers.push(await K.ownServer('replica-bad', { dataDir: rootBad, env: adoptEnv(rep2) })); } catch (e) { refused = String(e instanceof Error ? e.message : e); }
    assert.ok(/exited before it listened/.test(refused), 'a tampered copy is refused before listening: ' + refused.slice(0, 200));
    const objFile = K.objectPath(rep.dir, c1.tree);
    const rootObj = K.tmpDir('replica-obj');
    const rep3 = await K.writeReplica(B, rootObj, pid);
    const of3 = K.objectPath(rep3.dir, c1.tree);
    fs.writeFileSync(of3, fs.readFileSync(objFile, 'utf8').replace('"pr_u1"', '"pr_uX"'));
    let refused3 = '';
    try { servers.push(await K.ownServer('replica-obj', { dataDir: rootObj, env: adoptEnv(rep3) })); } catch (e) { refused3 = String(e instanceof Error ? e.message : e); }
    assert.ok(/exited before it listened/.test(refused3), 'an object whose bytes do not hash is refused');
    return `ops in ${ops.pages} pages, commits stream, chains match head and tick, refusals (chain, past head, commit chain, non-member, detached, unknown object), exact copy adopts as epoch 2, tampered log and tampered object refused`;
  } finally {
    A.close(); B.close(); D.close();
    for (const s of servers) await s.close();
  }
}

module.exports = { test };
