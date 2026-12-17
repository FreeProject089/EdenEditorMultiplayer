'use strict';
// Tests for tools/docs_check.cjs: a clean fixture tree passes, and each rule fails on its own broken case.
//   node tools/docs_check.test.cjs
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');
const { check } = require('./docs_check.cjs');

const NAV = `'use strict';
module.exports = { DOC_GROUPS: [
  ['Start', 'Démarrer', 'start', [['user-install', 'docs/user/install.md', 'docs/user/install.fr.md']]],
  ['Dev', 'Dev', 'dev', [['dev-tools', 'docs/dev/tools.md', 'docs/dev/tools.fr.md']]]
] };
`;
// The site navigation (MkDocs): the same pages as nav.cjs, English paths only (the French twins come from the suffix).
const MKDOCS = 'site_name: x\ndocs_dir: docs\nnav:\n  - Using:\n    - Install: user/install.md\n  - Building:\n    - Tools: dev/tools.md\nplugins:\n  - search\n';
const BASE = {
  'mkdocs.yml': MKDOCS,
  'version.json': JSON.stringify({ addon: '1.2.3' }),
  'i18n/strings.json': JSON.stringify({ en: { a: 'Start hosting', b: 'Auto-save: %1 min', c: '[X] Sync init and code' }, fr: { a: 'Lancer la session', b: 'Auto : %1 min', c: '[X] Synchro init et code' } }),
  'tools/site_docs/nav.cjs': NAV,
  'tools/build.cjs': '// options: --force --out\n',
  'addon/functions/fn_good.sqf': '',
  'docs/releases/v1.2.3.md': '# 1.2.3\n',
  'docs/releases/v1.2.3.fr.md': '# 1.2.3\n',
  'docs/user/install.md': '# Install\n<!-- ui-extra: Play -->\n\nThis guide is for EEM 1.2.3.\n\nPress **Start hosting**, set **Auto-save: 5 min** and **Sync init and code**, then **Play**.\n\n> **Note** See [the tools](../dev/tools.md#build-it).\n\n## Next steps\n\nBack to [the top](#next-steps).\n',
  'docs/user/install.fr.md': '# Installation\n<!-- ui-extra: Jouer -->\n\nCe guide correspond à EEM 1.2.3.\n\nAppuyez sur **Lancer la session**, puis **Jouer**.\n\n<a id="build"></a>\n\n## Étapes\n\nVoir [les outils](../dev/tools.fr.md#build).\n',
  'docs/dev/tools.md': '# Tools\n\n## Build it\n\n```bash\nnode tools/build.cjs --force\n```\n\n`EEM_fnc_good` lives in `addon/functions/fn_good.sqf`; files are `addon/functions/fn_*.sqf`. `--out` sets the folder.\n',
  'docs/dev/tools.fr.md': '# Outils\n\n<a id="build"></a>\n\n## Compiler\n\n`node tools/build.cjs --out x`\n'
};

function tree(changes) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-docs-check-'));
  const files = Object.assign({}, BASE, changes);
  for (const [rel, body] of Object.entries(files)) {
    if (body === null) continue;
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
  return root;
}
const edit = (rel, from, to) => ({ [rel]: BASE[rel].replace(from, to) });

const CASES = [
  ['a page in one language only', { 'docs/dev/tools.fr.md': null }, 'no French version'],
  ['a page missing from the navigation', { 'docs/dev/extra.md': '# Extra\n', 'docs/dev/extra.fr.md': '# Extra\n' }, 'not in the site navigation'],
  ['a dead relative link', edit('docs/user/install.md', '../dev/tools.md#build-it', '../dev/gone.md'), 'dead link ../dev/gone.md'],
  ['a dead anchor', edit('docs/user/install.md', '#build-it', '#build'), 'dead anchor ../dev/tools.md#build'],
  ['a dead in-page anchor', edit('docs/user/install.md', '(#next-steps)', '(#next)'), 'dead anchor #next'],
  ['a file that no longer exists', edit('docs/dev/tools.md', 'addon/functions/fn_good.sqf', 'addon/functions/fn_gone.sqf'), 'addon/functions/fn_gone.sqf, which does not exist'],
  ['a function that no longer exists', edit('docs/dev/tools.md', '`EEM_fnc_good`', '`EEM_fnc_gone`'), 'names EEM_fnc_gone'],
  ['a command whose script is gone', edit('docs/dev/tools.md', 'node tools/build.cjs --force', 'node tools/make.cjs'), 'runs tools/make.cjs'],
  ['a flag the script does not take', edit('docs/dev/tools.md', 'build.cjs --force', 'build.cjs --fast'), 'has no option --fast'],
  ['a bare flag found in no source', edit('docs/dev/tools.md', '`--out` sets', '`--outdir` sets'), 'option --outdir is found in no source'],
  ['a UI label that no longer exists', edit('docs/user/install.md', '**Start hosting**', '**Host session**'), 'bold "Host session" is not a en UI label'],
  ['an English label on a French page', edit('docs/user/install.fr.md', '**Lancer la session**', '**Start hosting**'), 'bold "Start hosting" is not a fr UI label'],
  ['a user page naming another version', edit('docs/user/install.md', 'then **Play**.', 'then **Play**. New in EEM 1.1.0.'), 'names version 1.1.0'],
  ['a stamp that differs from version.json', { 'version.json': JSON.stringify({ addon: '1.3.0' }), 'docs/releases/v1.3.0.md': '#\n', 'docs/releases/v1.3.0.fr.md': '#\n' }, 'no version stamp "EEM 1.3.0"'],
  ['a page missing from the mkdocs.yml nav', { 'mkdocs.yml': MKDOCS.replace('    - Tools: dev/tools.md\n', '') }, 'docs/dev/tools.md: not in the mkdocs.yml nav'],
  ['a page in mkdocs.yml the app does not list', { 'mkdocs.yml': MKDOCS.replace('dev/tools.md', 'dev/tools.md\n    - Extra: dev/extra.md'), 'docs/dev/extra.md': '# Extra\n', 'docs/dev/extra.fr.md': '# Extra\n' }, 'nav lists docs/dev/extra.md, which tools/site_docs/nav.cjs does not'],
  ['a mkdocs.yml nav entry with no file', { 'mkdocs.yml': MKDOCS.replace('dev/tools.md', 'dev/tool.md') }, 'nav lists docs/dev/tool.md, which does not exist'],
  ['a site-only box on a page the app shows', edit('docs/user/install.md', '> **Note** See', '!!! note\n    See'), 'MkDocs-only syntax'],
  ['a site-only diagram on a page the app shows', edit('docs/user/install.md', '## Next steps', '```mermaid\nflowchart LR\n  A --> B\n```\n\n## Next steps'), 'MkDocs-only syntax'],
  ['a dead anchor to an accented heading', edit('docs/user/install.fr.md', '## Étapes\n', '## Étapes\n\nVoir [en bas](#etapes).\n'), 'dead anchor #etapes'],
  ['missing release notes', { 'docs/releases/v1.2.3.fr.md': null }, 'v1.2.3.fr.md: release notes']
];

(async () => {
  let n = 0;
  const clean = await check(tree({}));
  assert.deepStrictEqual(clean, [], 'the clean fixture passes, got:\n' + clean.join('\n'));
  n++;
  for (const [name, changes, want] of CASES) {
    const problems = await check(tree(changes));
    assert.ok(problems.some((p) => p.includes(want)), name + ': expected a problem containing "' + want + '", got:\n' + (problems.join('\n') || '(none)'));
    n++;
  }
  // Code is not read as prose: a bold or a link inside code is not checked.
  const inCode = await check(tree(edit('docs/dev/tools.md', '## Build it', '## Build it\n\n`**Not a label**` and `[x](gone.md)`')));
  assert.deepStrictEqual(inCode, [], 'bold and links inside code spans are ignored, got:\n' + inCode.join('\n'));
  n++;
  // Anchors follow the site's slugs: an accented heading keeps its letters (#étapes), as MkDocs and the app write it.
  const accented = await check(tree(edit('docs/user/install.fr.md', '## Étapes\n', '## Étapes\n\nVoir [en bas](#étapes).\n')));
  assert.deepStrictEqual(accented, [], 'an anchor to an accented heading resolves, got:\n' + accented.join('\n'));
  n++;
  // A diagram on a developer page is fine: the app only embeds docs/user.
  const devDiagram = await check(tree(edit('docs/dev/tools.md', '## Build it', '```mermaid\nflowchart LR\n  A --> B\n```\n\n## Build it')));
  assert.deepStrictEqual(devDiagram, [], 'a diagram on a dev page passes, got:\n' + devDiagram.join('\n'));
  n++;
  // A path .gitignore covers is output a fresh clone does not have yet: named, not required. The same name with
  // the rule gone, or under a negated rule, is a dead path again.
  const outText = edit('docs/dev/tools.md', '## Build it', '## Build it\n\nThe pages land in `tools/out/index.html`.');
  const genOk = await check(tree(Object.assign({ '.gitignore': '# output\ntools/out/\n' }, outText)));
  assert.deepStrictEqual(genOk, [], 'a path under a .gitignore rule is not required, got:\n' + genOk.join('\n'));
  n++;
  const genGone = await check(tree(outText));
  assert.ok(genGone.some((p) => p.includes('tools/out/index.html, which does not exist')), 'without the rule the path is dead again, got:\n' + (genGone.join('\n') || '(none)'));
  n++;
  const genNeg = await check(tree(Object.assign({ '.gitignore': 'tools/out/\n!tools/out/index.html\n' }, outText)));
  assert.ok(genNeg.some((p) => p.includes('tools/out/index.html, which does not exist')), 'a negated rule makes the path required again, got:\n' + (genNeg.join('\n') || '(none)'));
  n++;
  // The real tree.
  const real = await check(path.join(__dirname, '..'));
  assert.deepStrictEqual(real, [], 'the repository docs pass, got:\n' + real.join('\n'));
  n++;
  console.log('docs_check.test: ' + n + ' checks passed');
})().catch((e) => { console.error(e.message || e); process.exit(1); });
