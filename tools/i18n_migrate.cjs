'use strict';
// One-shot move from i18n/strings.json to one file per language: node tools/i18n_migrate.cjs [--write]
//
// Without --write it only reports. With --write it writes i18n/en.json, i18n/fr.json (every table of
// strings.json, in the same key order) and deletes i18n/strings.json, then regenerates nothing: run
// node tools/gen_i18n.cjs and node tools/gen_dock.cjs --check afterwards, both must report no change.
//
// It refuses to write while a file outside tools/lib/langs.cjs still opens strings.json itself (that
// reader would break), while strings.json has uncommitted changes (someone is editing it), or while a
// "lang.xx" name differs from i18n/languages.json. Run it when no one else is editing i18n/.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const I18N = require('./lib/langs.cjs');

/** Writes i18n/<code>.json for every table of root/i18n/strings.json, then deletes strings.json. No checks. */
function migrate(root) {
  const file = path.join(root, 'i18n', 'strings.json');
  const src = JSON.parse(fs.readFileSync(file, 'utf8'));
  const reg = I18N.registry(root);
  const tables = Object.keys(src).filter((k) => /^[a-z]{2,3}$/.test(k) && src[k] && typeof src[k] === 'object');
  for (const c of tables) {
    const entries = Object.entries(src[c]).filter(([k]) => !k.startsWith('$'));
    const head = c === 'en'
      ? ['English, the reference: every other language is checked against this file. Guide: docs/dev/translating.md.']
      : [`${reg.get(c).english} (${reg.get(c).native}) translation of EEM. Guide: docs/dev/translating.md.`];
    const body = ['{', `  "$comment": ${JSON.stringify(head)},`].concat(entries.map(([k, v], i) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}${i < entries.length - 1 ? ',' : ''}`), ['}', '']);
    fs.writeFileSync(path.join(root, 'i18n', c + '.json'), body.join('\n'), 'utf8');
  }
  fs.unlinkSync(file);
  return tables;
}
module.exports = { migrate };
if (require.main !== module) return;

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'i18n', 'strings.json');
const write = process.argv.includes('--write');
const say = (m) => console.log('i18n_migrate: ' + m);
if (!fs.existsSync(SRC)) { say('i18n/strings.json is gone already, nothing to do'); process.exit(0); }

const blockers = [];
// 1. Direct readers. Generated, vendored and shipped copies are not sources.
const SKIP = /(^|[\\/])(node_modules|target|dist|build|stage|\.git)([\\/]|$)/;
const walk = (d, out) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (SKIP.test(e.name)) continue;
    if (e.isDirectory()) walk(p, out);
    else if (/\.(c?js|mjs|ts|py|rs)$/.test(e.name)) out.push(p);
  }
  return out;
};
const self = [path.join(ROOT, 'tools', 'lib', 'langs.cjs'), __filename];
for (const dir of ['tools', 'tests', 'server-rs/src', 'app-native/src']) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) continue;
  for (const f of walk(abs, [])) {
    if (self.includes(f)) continue;
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    lines.forEach((l, i) => {
      // A path built to the file and opened. A comment, a message or a test fixture naming it does not count.
      if (/join\([^)]*['"]strings\.json['"]|(?:readFileSync|readIf|read|open|require)\(\s*['"][^'"]*i18n\/strings\.json/.test(l) && !/^\s*(\/\/|#|\*)/.test(l)) blockers.push(`${path.relative(ROOT, f).replace(/\\/g, '/')}:${i + 1} reads i18n/strings.json itself; switch it to tools/lib/langs.cjs (load() or readTables())`);
    });
  }
}
// 2. Edits in progress.
try {
  const st = execFileSync('git', ['status', '--porcelain', '--', 'i18n'], { cwd: ROOT, encoding: 'utf8' }).trim();
  if (st) blockers.push('uncommitted changes under i18n/ (commit or wait for them first):\n      ' + st.split('\n').join('\n      '));
} catch (e) { blockers.push('git status failed: ' + e.message); }
// 3. Names.
const src = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const reg = I18N.registry();
const tables = Object.keys(src).filter((k) => /^[a-z]{2,3}$/.test(k) && src[k] && typeof src[k] === 'object');
for (const c of tables) {
  if (!reg.has(c)) blockers.push(`${c} is not declared in i18n/languages.json`);
  else if (src['lang.' + c] && src['lang.' + c] !== reg.get(c).native) blockers.push(`lang.${c} is "${src['lang.' + c]}" but i18n/languages.json says "${reg.get(c).native}"`);
  if (fs.existsSync(path.join(ROOT, 'i18n', c + '.json'))) blockers.push(`i18n/${c}.json exists already`);
}
const other = Object.keys(src).filter((k) => !tables.includes(k) && !/^lang\./.test(k) && k !== '$comment');
if (other.length) blockers.push('top-level entries that are neither a table nor a language name: ' + other.join(', '));

say(`${tables.length} table(s) to move: ${tables.map((c) => `${c} (${Object.keys(src[c]).length} keys) -> i18n/${c}.json`).join(', ')}; then i18n/strings.json is deleted`);
if (blockers.length) {
  say(`${blockers.length} blocker(s):`);
  for (const b of blockers) console.log('    ' + b);
}
if (!write) { say(blockers.length ? 'dry run; fix the blockers, then run with --write' : 'dry run; run with --write to do it'); process.exit(blockers.length ? 1 : 0); }
if (blockers.length) { say('nothing written'); process.exit(1); }

migrate(ROOT);
say('done. Now: node tools/gen_i18n.cjs && node tools/gen_dock.cjs --check && node tools/i18n.test.mjs (no generated file may change)');
