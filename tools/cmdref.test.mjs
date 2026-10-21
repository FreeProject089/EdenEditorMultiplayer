// The launcher Console reference (components/cmdref.js): every example parses with the shared
// parser, every command id exists, every i18n key it uses exists in both languages, the
// terminal examples use eem.bat, and the card in index.html has the elements cmdline.js needs.
//   node tools/cmdref.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const ui = path.join(root, 'launcher', 'src', 'ui');
const CMD = require(path.join(ui, 'components', 'commands.js'));
const REF = require(path.join(ui, 'components', 'cmdref.js'));
const strings = JSON.parse(fs.readFileSync(path.join(root, 'i18n', 'strings.json'), 'utf8'));
const html = fs.readFileSync(path.join(ui, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(ui, 'launcher.css'), 'utf8');
const js = fs.readFileSync(path.join(ui, 'cmdline.js'), 'utf8');

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + e.message); }
}

t('four groups: Session, Branches, Versions, Info', () => {
  assert.deepEqual(REF.GROUPS.map((g) => g.id), ['session', 'branches', 'versions', 'info']);
});
t('every example parses, and to the command it documents', () => {
  for (const g of REF.GROUPS) for (const it of g.items) {
    const r = CMD.parse(it.ex);
    assert.ok(r.ok, `"${it.ex}" must parse: ${JSON.stringify(r.error)}`);
    assert.equal(r.cmd.id, it.id, `"${it.ex}" is documented as ${it.id}, parses as ${r.cmd.id}`);
    assert.ok(CMD.byId(it.id), `${it.id} exists in commands.js`);
  }
});
t('game-only badges match the command table', () => {
  for (const g of REF.GROUPS) for (const it of g.items) {
    const def = CMD.byId(it.id);
    assert.equal(!!it.game, def.where === 'game', `${it.id}: badge ${!!it.game} vs where=${def.where}`);
  }
});
t('every real command appears in the reference', () => {
  const shown = new Set(REF.GROUPS.flatMap((g) => g.items.map((i) => i.id)));
  const missing = CMD.COMMANDS.map((c) => c.id).filter((id) => !shown.has(id) && !['connect', 'disconnect'].includes(id));
  assert.deepEqual(missing, [], 'commands with no example: ' + missing.join(', '));
});
t('i18n keys exist in English and French', () => {
  const keys = [...REF.GROUPS.map((g) => 'launcher.cmd.g.' + g.id), 'launcher.cmd.termInteractive',
    'launcher.cmd.copy', 'launcher.cmd.copied', 'launcher.cmd.copyFail', 'launcher.cmd.copyEmpty', 'launcher.cmd.history', 'launcher.cmd.historyEmpty',
    'launcher.cmd.historyClear', 'launcher.cmd.refTitle', 'launcher.cmd.refHint', 'launcher.cmd.gameOnly', 'launcher.cmd.termTitle', 'launcher.cmd.termNote'];
  for (const lang of ['en', 'fr']) for (const k of keys) assert.equal(typeof strings[lang][k], 'string', `${lang}:${k}`);
});
t('terminal examples are eem.bat lines that parse', () => {
  for (const x of REF.TERMINAL) {
    assert.ok(/^eem\.bat( |$)/.test(x.line), x.line);
    const rest = x.line.replace(/^eem\.bat\s*/, '').replace(/\s+--yes$/, '');
    if (rest) assert.ok(CMD.parse(rest).ok, `"${rest}" parses`);
  }
});
t('the card has every element cmdline.js looks up, and the script is loaded', () => {
  for (const id of ['cmdLog', 'cmdHints', 'cmdForm', 'cmdIn', 'cmdRun', 'cmdHelp', 'cmdClear', 'cmdCopy', 'cmdHistBtn', 'cmdHistory', 'cmdGroups', 'cmdTermLines']) {
    assert.ok(html.includes(`id="${id}"`), 'index.html lacks #' + id);
    if (id !== 'cmdGroups' && id !== 'cmdTermLines') assert.ok(js.includes(`'#${id}'`), 'cmdline.js never uses #' + id);
  }
  assert.ok(html.indexOf('/components/cmdref.js') > html.indexOf('/components/commands.js'), 'cmdref.js loads after commands.js');
});
t('output colours exist in the stylesheet', () => {
  for (const k of ['ok', 'err', 'in', 'dim']) assert.ok(css.includes('.cmd__l--' + k), 'css .cmd__l--' + k);
});
t('history never stores a password', () => {
  assert.ok(/--password/.test(js) && /\*\*\*/.test(js), 'cmdline.js masks --password before it reaches the history');
});
t('cmdref.js is ES5 data, no network, no storage', () => {
  const src = fs.readFileSync(path.join(ui, 'components', 'cmdref.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const re of [/=>/, /\blet\s|\bconst\s/, /`/, /\bfetch\s*\(/, /localStorage/, /\beval\s*\(/]) assert.ok(!re.test(src), String(re));
});

console.log('\ncmdref: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
