'use strict';
// Every version that has notes has both languages with the same section structure, and the version in
// version.json has notes (AGENTS.md §8). Also exercises the scaffold's keyword grouping.
//   node tools/release_notes.test.cjs
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert');
const { classify } = require('./new_release_notes.cjs');
const dir = path.join(__dirname, '..', 'docs', 'releases');
const ver = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'version.json'), 'utf8')).addon;
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const files = fs.readdirSync(dir);
const versions = files.map((f) => /^v(\d+\.\d+\.\d+)\.md$/.exec(f)).filter(Boolean).map((m) => m[1]);
ok(versions.includes(ver), 'docs/releases/v' + ver + '.md is missing (every version bump needs EN + FR notes)');
for (const v of versions) {
  ok(files.includes('v' + v + '.fr.md'), 'v' + v + '.fr.md is missing');
  const en = fs.readFileSync(path.join(dir, 'v' + v + '.md'), 'utf8'), fr = fs.readFileSync(path.join(dir, 'v' + v + '.fr.md'), 'utf8');
  for (const [t, name] of [[en, 'EN'], [fr, 'FR']]) {
    ok(/<!-- eem-release: version=\d+\.\d+\.\d+ date=\d{4}-\d\d-\d\d status=\w+ -->/.test(t), 'v' + v + ' ' + name + ': eem-release comment');
    ok(t.includes('version=' + v + ' '), 'v' + v + ' ' + name + ': version in the comment matches the file');
    ok(/^> .+/m.test(t), 'v' + v + ' ' + name + ': summary line');
    ok(!/X\.Y\.Z|YYYY-MM-DD/.test(t), 'v' + v + ' ' + name + ': template placeholders left');
  }
  const h = (t) => (t.match(/^## /gm) || []).length;
  ok(h(en) === h(fr) && h(en) >= 9, 'v' + v + ': EN and FR have the same ' + h(en) + ' sections');
}
ok(classify('Fix the crash on join') === 'Fixed', 'fix');
ok(classify('Harden the server: bind identity') === 'Security', 'security');
ok(classify('Add a thing') === 'New', 'new');
ok(classify('Site: slow crossfade') === 'skip', 'site');
ok(classify('Rework the panel') === 'Improved', 'improved');
console.log('release notes: ' + n + ' checks passed (' + versions.length + ' versions)');
