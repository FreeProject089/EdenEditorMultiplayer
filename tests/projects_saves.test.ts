'use strict';
// docs/PROJECTS.md sections 2, 5, 6, 12: nothing a project saved is overwritten or lost. A second
// session.create on a project id already on disk is refused; mission.replace ends with a replace commit
// whose parent keeps the old tree; branch.delete keeps its commits; trees and file tables survive a
// server restart. SKIP until features["projects"].
const assert = require('assert');
import type { WsMessage } from './lib/types.ts';
const K: any = require('./projects_kit.ts');

async function test(port: number): Promise<string> {
  const skip = await K.skipReason(port, 'projects_saves'); if (skip) return skip;
  const servers: any[] = [];
  const SID = K.uniq('sess_ps');
  const A = new K.Member('psA', 'Alice');
  const dataDir = K.tmpDir('saves');
  try {
    const S1 = await K.ownServer('saves-1', { dataDir, commitMinGapMs: 0 });
    servers.push(S1);
    await A.create(S1.port, SID);
    const pid = ((A.state as WsMessage).project as Record<string, string>).id;
    A.send('mfile.mission', { name: 'Op Saves', world: 'Altis' });
    await A.waitFor('mfile.manifest', (m: WsMessage) => !!m.mission, 5000);
    const desc = Buffer.from('onLoadName = "Op Saves";\n');
    A.send('mfile.put', { path: 'notes.txt', sha256: K.sha(desc), size: desc.length, baseSha: '', enc: 'base64', i: 0, n: 1, data: desc.toString('base64') });
    await A.waitFor('mfile.ack', (m: WsMessage) => m.path === 'notes.txt', 5000);
    for (let i = 0; i < 3; i++) await A.add('ps_u' + i, i);
    const c1 = await A.commit('altis');

    // Somebody else's project with the same id is never overwritten.
    const X = new K.Member('psX', 'Xavier');
    await X.connect(S1.port);
    X.c.send({ v: 1, kind: 'session.create', sessionId: SID, clientId: 'psX', name: 'Xavier', world: 'Altis', caps: K.CAPS });
    assert.strictEqual((await X.c.nextKind('error', 5000)).code, 'session-exists');
    X.close();

    // Replace: a commit whose parent still holds the old tree.
    A.send('mission.replace', { world: 'Stratis', name: 'Op Stratis' });
    await A.c.nextKind('mission.replaced', 8000);
    const list = await A.commits('main');
    assert.strictEqual(list[0].kind, 'replace');
    assert.deepStrictEqual(list[0].parents, [c1.id]);
    const old = await A.tree(c1.id);
    assert.strictEqual(old.world, 'Altis', 'the replaced mission is still a commit away');
    assert.ok(Object.keys(old.entities || {}).length === 3);

    // branch.delete keeps the commits.
    await A.branch('side');
    await A.switchTo('side');
    await A.add('ps_side', 9);
    const cs = await A.commit('on side');
    await A.switchTo('main');
    A.send('branch.delete', { name: 'side' });
    await A.c.nextKind('branch.deleted', 5000);
    const all = await A.ask('commit.list', { all: true, limit: 200 }, 'commit.list.state');
    assert.ok((all.commits as Record<string, unknown>[]).some((c) => c.id === cs.id), 'a deleted branch keeps its commits');
    assert.ok((await A.tree(cs.id as string)).entities, 'and their trees');
    A.close();

    // Restart on the same folder: commits, trees, file tables, blobs.
    await S1.close();
    servers.length = 0;
    const S2 = await K.ownServer('saves-2', { dataDir });
    servers.push(S2);
    const A2 = new K.Member('psA', 'Alice');
    A2.token = A.token;
    const st = await A2.join(S2.port, SID, { world: 'Stratis' });
    assert.strictEqual((st.project as Record<string, unknown>).id, pid, 'same project after a restart');
    const files = await A2.waitForAsk('commit.get', { id: c1.id, part: 'files' }, 'commit.data', (f: WsMessage) => f.id === c1.id && f.part === 'files');
    const table = files.data as { files: Record<string, { sha256: string }> };
    const names = Object.keys(table.files || {});
    assert.ok(names.length > 0, 'the mission folder files are in the commit');
    const blob = await K.getObject(A2, table.files[names[0]].sha256);
    assert.strictEqual(K.sha(blob), table.files[names[0]].sha256);
    const tree = await K.getObject(A2, c1.tree as string);
    assert.strictEqual(K.sha(tree), c1.tree);
    A2.close();
    return 'session-exists, replace commit keeps the old tree as parent, deleted branch keeps commits (commit.list all), commits, trees, file tables and blobs survive a restart';
  } finally {
    A.close();
    for (const s of servers) await s.close();
  }
}

module.exports = { test };
