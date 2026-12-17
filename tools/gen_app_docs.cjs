'use strict';
// The user guides inside the EEM app: app-native/src/gen/docs.rs, from the nav of mkdocs.yml.
// Every docs/user page the site lists, in the site's order and under the site's section titles, the French
// titles taken from nav_translations. The pages themselves are include_str!, so the text in the app is the
// site's text, read at build time.
//
//   node tools/gen_app_docs.cjs           write the file
//   node tools/gen_app_docs.cjs --check   exit 1 when the file is not what mkdocs.yml and docs/user say
//
// Tolerant on purpose, because the guides change while the app does not: a nav entry whose file is missing is
// left out, a page without its .fr.md shows the English text in French, and pages on disk that the nav does
// not list are not embedded (the site does not show them either). No YAML library: the nav is read by
// indentation, which is how mkdocs.yml is written.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'app-native', 'src', 'gen', 'docs.rs');
const CHECK = process.argv.includes('--check');

const unquote = (s) => s.trim().replace(/^(['"])(.*)\1$/, '$2');
// "key: value", where the key may be quoted and then hold a colon of its own ("Troubleshooting: editing").
const KEY = /^(\s*)(-\s+)?(?:"([^"]*)"|'([^']*)'|([^:]+?)):\s*(.*)$/;
const keyOf = (m) => (m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : m[5].trim());

/** [{ title, pages: [{ name, title }] }] for every docs/user page of the nav, grouped by the section that holds it. */
function readNav(yml) {
  const lines = yml.split(/\r?\n/);
  const start = lines.findIndex((l) => /^nav:\s*$/.test(l));
  if (start < 0) throw new Error('mkdocs.yml: no nav');
  const groups = [];
  const stack = []; // [{ indent, title }]
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) break; // the next top-level key
    const m = KEY.exec(line);
    if (!m || !m[2]) continue;
    const indent = m[1].length;
    const title = keyOf(m);
    const target = unquote(m[6]);
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    if (!target) {
      stack.push({ indent, title });
      continue;
    }
    const pm = /^user\/([A-Za-z0-9_-]+)\.md$/.exec(target);
    if (!pm || !stack.length) continue;
    const section = stack[stack.length - 1].title;
    let g = groups[groups.length - 1];
    if (!g || g.title !== section) groups.push((g = { title: section, pages: [] }));
    g.pages.push({ name: pm[1], title });
  }
  return groups;
}

/** The French nav titles: the nav_translations map of the fr locale. */
function readFrench(yml) {
  const lines = yml.split(/\r?\n/);
  const out = {};
  const at = lines.findIndex((l) => /^\s*nav_translations:\s*$/.test(l));
  if (at < 0) return out;
  const base = /^(\s*)/.exec(lines[at])[1].length;
  for (let i = at + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (/^(\s*)/.exec(line)[1].length <= base) break;
    const m = KEY.exec(line);
    if (m && !m[2] && m[6]) out[keyOf(m)] = unquote(m[6]);
  }
  return out;
}

const rs = (s) => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

function generate() {
  const yml = fs.readFileSync(path.join(ROOT, 'mkdocs.yml'), 'utf8');
  const fr = readFrench(yml);
  const frOf = (t) => fr[t] || t;
  const out = [
    '// GENERATED FILE - do not edit.',
    '// Source: the nav of mkdocs.yml and docs/user   Regenerate: node tools/gen_app_docs.cjs',
    'use crate::core::docs::Page;',
    '',
    'pub const GROUPS: &[(&str, &str, &[Page])] = &[',
  ];
  let count = 0;
  for (const g of readNav(yml)) {
    const pages = g.pages.filter((p) => fs.existsSync(path.join(ROOT, 'docs', 'user', p.name + '.md')));
    if (!pages.length) continue;
    out.push('    (' + rs(g.title) + ', ' + rs(frOf(g.title)) + ', &[');
    for (const p of pages) {
      const en = '../../../docs/user/' + p.name + '.md';
      const hasFr = fs.existsSync(path.join(ROOT, 'docs', 'user', p.name + '.fr.md'));
      const frFile = hasFr ? '../../../docs/user/' + p.name + '.fr.md' : en;
      out.push('        Page { name: ' + rs(p.name) + ', title: [' + rs(p.title) + ', ' + rs(frOf(p.title)) + '], text: [include_str!(' + rs(en) + '), include_str!(' + rs(frFile) + ')] },');
      count++;
    }
    out.push('    ]),');
  }
  out.push('];', '');
  if (!count) throw new Error('mkdocs.yml: the nav lists no docs/user page');
  return { text: out.join('\n'), count };
}

const { text, count } = generate();
const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n') : '';
if (CHECK) {
  if (now !== text) {
    console.error('gen_app_docs: ' + path.relative(ROOT, OUT) + ' is out of date with mkdocs.yml or docs/user. Run: node tools/gen_app_docs.cjs');
    process.exit(1);
  }
  console.log('gen_app_docs: up to date (' + count + ' pages)');
} else {
  fs.writeFileSync(OUT, text);
  console.log('gen_app_docs: ' + count + ' pages -> ' + path.relative(ROOT, OUT));
}
