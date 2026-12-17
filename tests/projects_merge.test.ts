'use strict';
// docs/PROJECTS.md section 7: base selection on the commit DAG, merge commits, fast-forward, key-level
// three-way merge, resolution order, dry run, delete against modify, back-merge, terrain guard.
// The second merge of a branch is the case the 0.6 fork-point base got wrong (one false conflict per
// entity the branch touched before the first merge). SKIP until features["projects"].
const assert = require('assert');
import type { WsMessage } from './lib/types.ts';
const K: any = require('./projects_kit.ts');

function headOf(list: Record<string, unknown>[]): Record<string, any> { return list[0] as Record<string, any>; }

async function test(port: number): Promise<string> {
  const skip = await K.skipReason(port, 'projects_merge'); if (skip) return skip;
  const SID = K.uniq('sess_pm');
  const A = new K.Member('pmA', 'Alice'), B = new K.Member('pmB', 'Bob');
  const ids = Array.from({ length: 10 }, (_, i) => 'pm_u' + i);
  try {
    await A.create(port, SID);
    await B.join(port, SID);
    for (let i = 0; i < 10; i++) await A.add(ids[i], 0);
    const c0 = await A.commit('ten soldiers');

    // 1. Branch, B moves everything, first merge: base = c0, fast-forward, still a merge commit.
    const bs = await A.branch('feat');
    assert.strictEqual(bs.head, c0.id, 'feat starts at c0');
    await B.switchTo('feat');
    for (const id of ids) await B.move(id, 5);
    const f1 = await B.commit('moved to 5');
    const m1 = await A.merge('feat', 'main');
    assert.strictEqual(m1.kind, 'branch.merged');
    assert.deepStrictEqual(m1.base, { kind: 'commit', commit: c0.id, candidates: [c0.id] }, 'first merge: base is the fork commit');
    assert.strictEqual(m1.fastForward, true, 'main did not move: fast-forward');
    assert.deepStrictEqual((m1.conflicts as unknown[]).length, 0);
    const main1 = headOf(await A.commits('main'));
    assert.strictEqual(main1.kind, 'merge');
    assert.deepStrictEqual(main1.parents, [c0.id, f1.id], 'merge commit parents: [into head, from head], also on a fast-forward');
    assert.strictEqual(m1.commit, main1.id, 'branch.merged names the merge commit');

    // 2. Second merge after both sides moved different entities: base = f1, no conflict.
    for (let i = 0; i < 5; i++) await A.move(ids[i], 7);
    for (let i = 5; i < 10; i++) await B.move(ids[i], 9);
    const m2 = await A.merge('feat', 'main');
    assert.strictEqual(m2.kind, 'branch.merged', 'second merge is clean: ' + JSON.stringify(m2.conflicts || []).slice(0, 300));
    assert.strictEqual((m2.base as Record<string, unknown>).commit, f1.id, 'second merge: base is the previous head of feat, not the fork point');
    assert.strictEqual((m2.conflicts as unknown[]).length, 0, 'no false conflict');
    const t2 = await A.tree(m2.commit as string);
    for (let i = 0; i < 10; i++) assert.deepStrictEqual(t2.entities[ids[i]].position, [i < 5 ? 7 : 9, 10, 0], 'merged position of ' + ids[i]);
    const auto = (await B.commits('feat')).filter((c: Record<string, unknown>) => c.message === 'before merge');
    assert.strictEqual(auto.length, 1, 'feat working ops were committed before the merge');

    // 3. Different attributes of one entity: clean. Same attribute: a conflict on that key only.
    await A.attr(ids[0], 'name', 'alpha');
    await B.attr(ids[0], 'description', 'beta');
    const m3 = await A.merge('feat', 'main');
    assert.strictEqual(m3.kind, 'branch.merged', 'two attributes of one entity do not conflict');
    const t3 = await A.tree(m3.commit as string);
    assert.deepStrictEqual(t3.entities[ids[0]].attrs, { name: 'alpha', description: 'beta' });
    await A.attr(ids[0], 'name', 'A2');
    await B.attr(ids[0], 'name', 'B2');
    await B.move(ids[5], 11);
    const before = (await A.commits('main')).length;
    const f3 = await A.merge('feat', 'main');
    assert.strictEqual(f3.kind, 'branch.mergeFailed', 'default strategy fail');
    const keys = (f3.conflicts as Record<string, unknown>[]).map((c) => c.key);
    assert.deepStrictEqual(keys, ['e:' + ids[0] + ':a:name'], 'one conflict, on the attribute key');
    const cf = (f3.conflicts as Record<string, any>[])[0];
    assert.deepStrictEqual([cf.base, cf.ours, cf.theirs, cf.resolution], [null, 'A2', 'B2', 'unresolved']);
    const afterFail = await A.commits('main');
    assert.strictEqual(afterFail.length, before + 1, 'a failed merge writes nothing but the "before merge" commit of main');

    // Dry run: the answer without writing.
    const dry = await A.merge('feat', 'main', { dryRun: true, strategy: 'theirs' });
    assert.strictEqual(dry.dryRun, true);
    assert.strictEqual((await A.commits('main')).length, afterFail.length, 'dry run writes nothing');

    // Resolution order: byKey over byId over byKind over strategy.
    const m4 = await A.merge('feat', 'main', { strategy: 'ours', resolve: { byKey: { ['e:' + ids[0] + ':a:name']: 'theirs' }, byId: { [ids[0]]: 'ours' } } });
    assert.strictEqual(m4.kind, 'branch.merged');
    const t4 = await A.tree(m4.commit as string);
    assert.strictEqual((t4.entities[ids[0]].attrs as Record<string, unknown>).name, 'B2', 'byKey theirs wins over byId ours');
    assert.deepStrictEqual(t4.entities[ids[5]].position, [11, 10, 0], 'the unconflicted move comes with it');

    // 4. Delete against modify: one conflict on the entity.
    await A.del(ids[2]);
    await B.move(ids[2], 12);
    const f5 = await A.merge('feat', 'main');
    assert.strictEqual(f5.kind, 'branch.mergeFailed');
    assert.deepStrictEqual((f5.conflicts as Record<string, unknown>[]).map((c) => c.key), ['e:' + ids[2]], 'delete-modify is one conflict on e:<id>');
    const m5 = await A.merge('feat', 'main', { resolve: { byKind: { Object: 'theirs' } } });
    const t5 = await A.tree(m5.commit as string);
    assert.deepStrictEqual(t5.entities[ids[2]].position, [12, 10, 0], 'kept with its change (theirs)');

    // 5. Back-merge main into feat, then feat into main: up to date or fast-forward, never a conflict.
    await A.add('pm_main_only', 30);
    const bm = await B.merge('main', 'feat');
    assert.strictEqual(bm.kind, 'branch.merged', 'main into feat');
    const fm = await A.merge('feat', 'main');
    assert.strictEqual(fm.kind, 'branch.merged');
    assert.strictEqual((fm.conflicts as unknown[]).length, 0, 'after a back-merge nothing conflicts');
    assert.ok(fm.fastForward === true || fm.upToDate === true, 'fast-forward or up to date');
    const up = await A.merge('feat', 'main');
    assert.strictEqual(up.upToDate, true, 'merging again changes nothing');

    // 6. Another terrain on a branch: merging it into main is refused.
    await A.branch('tanoa');
    await A.switchTo('tanoa');
    A.send('mission.replace', { world: 'Tanoa', name: 'Op Tanoa' });
    await A.c.nextKind('mission.replaced', 8000);
    await A.add('pm_tanoa', 1);
    const rep = await A.waitFor('commit.new', (m: WsMessage) => (m.commit as Record<string, unknown>).kind === 'replace');
    assert.strictEqual((rep.commit as Record<string, unknown>).world, 'Tanoa', 'a replace commit records the new terrain');
    await A.switchTo('main');
    await A.refused('branch.merge', { from: 'tanoa', into: 'main' }, 'merge-world-mismatch');
    return 'base = fork commit, then previous head (no false conflict), merge commits with two parents, key-level merge, resolution order, dry run, delete-modify, back-merge, terrain guard';
  } finally {
    A.close(); B.close();
  }
}

module.exports = { test };
