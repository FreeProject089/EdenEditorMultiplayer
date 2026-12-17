'use strict';
// docs/PROJECTS.md, the parts that need no server: canonical JSON, the op and commit chains, tree, file
// table and commit ids, base selection on the commit DAG and the key-level three-way merge. The vectors
// in tests/fixtures/projects_vectors.json are what a server must reproduce byte for byte; this file
// checks that the reference model in projects_kit.ts still produces them. It also pins why the base is
// the best common ancestor: on the second merge of a branch the 0.6 fork-point rule reports a conflict
// for every entity the branch touched before the first merge, the commit-DAG base reports none.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
import type { Tree } from './projects_kit.ts';
const K: any = require('./projects_kit.ts');

async function test(): Promise<string> {
  const V = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'projects_vectors.json'), 'utf8'));
  assert.strictEqual(K.genesis(V.projectId), V.genesis, 'genesis = sha256("eem-project-v2|" + projectId)');
  assert.strictEqual(K.commitsGenesis(V.projectId), V.commitsGenesis, 'commits genesis');
  assert.strictEqual(K.chainNext(V.genesis, V.lines[0]), V.chain[0], 'chain(1)');
  assert.strictEqual(K.chainOver(V.genesis, V.lines), V.chain[1], 'chain(2)');
  assert.strictEqual(K.cjson(V.tree), V.treeCjson, 'canonical JSON of a tree: sorted keys, no whitespace');
  assert.ok(V.treeCjson.startsWith('{"connections":[["Group","u1","g1"]],"entities":{"g1":'), 'key order is UTF-16 order');
  assert.strictEqual(K.treeId(V.tree), V.treeId, 'tree id');
  assert.strictEqual(K.sha(K.cjson(V.files)), V.filesId, 'file table id');
  assert.strictEqual(K.commitId(V.commit), V.commitId, 'commit id');
  assert.strictEqual(K.commitId(Object.assign({ id: 'ignored' }, V.commit)), V.commitId, 'the id field is not hashed');
  assert.notStrictEqual(K.commitId(Object.assign({}, V.commit, { author: 'cB' })), V.commitId, 'the author is part of the id');
  assert.strictEqual(V.commit.chain, V.chain[1], 'a commit carries chain(revision) of the log');

  let bases = 0;
  for (const d of V.dags) {
    const got = K.mergeBases(d.commits, d.a, d.b);
    assert.deepStrictEqual(got, d.want, 'base of ' + d.name);
    assert.deepStrictEqual(K.mergeBases(d.commits, d.b, d.a).candidates, d.want.candidates, 'base is symmetric: ' + d.name);
    assert.strictEqual(K.forkPointBase(d.commits, d.a, d.b), d.fork, 'fork point of ' + d.name);
    bases += 1;
  }
  const second = V.dags.find((d: { name: string }) => d.name === 'second-merge');
  assert.notStrictEqual(second.want.commit, second.fork, 'after a merge the fork point is not the base');

  let merges = 0;
  for (const m of V.merges) {
    const got = K.mergeRef(m.base, m.ours, m.theirs, m.strategy);
    assert.deepStrictEqual(got.conflicts.map((c: { key: string }) => c.key), m.conflicts, 'conflicts of ' + m.name);
    merges += 1;
  }
  const lca = V.merges.find((m: { name: string }) => m.name === 'second-merge-lca');
  const fork = V.merges.find((m: { name: string }) => m.name === 'second-merge-forkpoint');
  assert.strictEqual(lca.conflicts.length, 0, 'second merge, best common ancestor: no conflict');
  assert.strictEqual(fork.conflicts.length, 10, 'second merge, fork point: a false conflict per entity');

  // Resolution order: byKey, then byId, then byKind, then the strategy.
  const sa = V.merges.find((m: { name: string }) => m.name === 'same-attr');
  const r1 = K.mergeRef(sa.base, sa.ours, sa.theirs, 'fail', { byKey: { 'e:u:a:name': 'theirs' }, byId: { u: 'ours' } });
  assert.strictEqual(r1.conflicts[0].resolution, 'theirs', 'byKey wins over byId');
  assert.strictEqual(r1.keys.get('e:u:a:name'), '"c"', 'theirs value taken');
  const r2 = K.mergeRef(sa.base, sa.ours, sa.theirs, 'theirs', { byKind: { Object: 'ours' } });
  assert.strictEqual(r2.conflicts[0].resolution, 'ours', 'byKind wins over the strategy');
  const dm = V.merges.find((m: { name: string }) => m.name === 'delete-modify');
  assert.ok(!K.mergeRef(dm.base, dm.ours, dm.theirs, 'ours').keys.has('e:u'), 'delete-modify resolved ours: deleted');
  assert.strictEqual(K.mergeRef(dm.base, dm.ours, dm.theirs, 'theirs').keys.get('e:u:position'), '[4,10,0]', 'delete-modify resolved theirs: kept with its change');
  return `vectors: chains, ids, canonical JSON; ${bases} base cases; ${merges} merge cases (second merge: 0 conflicts with the commit-DAG base, 10 with the fork point)`;
}

module.exports = { test };
