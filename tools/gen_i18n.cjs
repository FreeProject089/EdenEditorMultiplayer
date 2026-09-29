// Generate the translation tables from i18n/strings.json: node tools/gen_i18n.cjs
// SQF cannot read JSON, so one map keyed "<lang>.<key>" is emitted (fallback: English,
// then the key). Outputs (committed): addon/functions/fn_tr.sqf, launcher/src/i18n.js.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'i18n', 'strings.json');
const OUT_SQF = path.join(ROOT, 'addon', 'functions', 'fn_tr.sqf');
const OUT_JS = path.join(ROOT, 'launcher', 'src', 'i18n.js');

const src = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const LANGS = ['en', 'fr'];

/** Placeholders in a string, sorted, so ["%1","%2"] and ["%2","%1"] compare equal. */
function placeholders(s) {
  return [...new Set((String(s).match(/%\d/g) || []))].sort();
}

/** Every key, in a stable order, for the languages the build ships. */
function collect(lang) {
  const out = [];
  for (const [k, v] of Object.entries(src[lang] || {})) {
    if (k.startsWith('$')) continue;
    if (typeof v !== 'string') throw new Error(`${lang}.${k} is not a string`);
    out.push([k, v]);
  }
  return out;
}

const tables = {};
for (const l of LANGS) tables[l] = collect(l);
const base = new Set(tables.en.map(([k]) => k));
for (const l of LANGS) {
  for (const [k] of tables[l]) {
    if (!base.has(k)) throw new Error(`${l}.${k} has no English counterpart`);
  }
}
// ...and the other direction: a key only English has would silently fall back.
for (const l of LANGS.filter((x) => x !== 'en')) {
  const have = new Set(tables[l].map(([k]) => k));
  const missing = [...base].filter((k) => !have.has(k));
  if (missing.length) {
    throw new Error(`${l} is missing ${missing.length} key(s) that English has: ${missing.join(', ')}`);
  }
}

// Placeholder parity: a mismatch is a runtime format error with no line number.
for (const [k, v] of tables.en) {
  const want = placeholders(v);
  for (const l of LANGS.filter((x) => x !== 'en')) {
    const got = placeholders(tables[l].find(([kk]) => kk === k)[1]);
    if (want.join(',') !== got.join(',')) {
      throw new Error(`placeholder mismatch on ${k}: en has [${want}] ${l} has [${got}]`);
    }
  }
}

// ------------------------------------------------------------------ SQF
// One entry per line, a comma on all but the last: one syntax error kills the
// whole function. No `params`: an 11-element params left _lang unbound in the
// engine, so arguments are read from _this by index (AGENTS.md §4.7).
//
// Not in the SQF table: launcher.* (only the browser reads it) and panel.* keys
// that no .sqf or config.cpp names literally. tools/i18n.test.mjs uses the same rule.
const sqfSources = [];
{
  const dirs = [path.join(ROOT, 'addon', 'functions'), path.join(ROOT, 'addon', 'scripts')];
  for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) {
      if (!f.endsWith('.sqf') || f === 'fn_tr.sqf') continue;
      sqfSources.push(fs.readFileSync(path.join(d, f), 'utf8'));
    }
  }
  sqfSources.push(fs.readFileSync(path.join(ROOT, 'addon', 'config.cpp'), 'utf8'));
}
const sqfBlob = sqfSources.join('\n');
function inSqfTable(key) {
  if (key.startsWith('launcher.')) return false;
  if (key.startsWith('panel.')) return sqfBlob.includes(JSON.stringify(key));
  return true;
}
const entries = [];
for (const l of LANGS) for (const [k, v] of tables[l]) if (inSqfTable(k)) entries.push([`${l}.${k}`, v]);

const sqf = [
  '// GENERATED FILE - do not edit.',
  '// Source: i18n/strings.json   Regenerate: node tools/gen_i18n.cjs',
  '//',
  '// One map for every language, keyed "<lang>.<key>". The lookup order is',
  '// active language -> English -> the key itself, so a missing translation is',
  '// visible in the UI instead of silently blank.',
  '//',
  '// Usage:',
  '//     private _s = ["tab.join"] call EEM_fnc_tr;',
  '//     private _s = ["msg.joining", _code] call EEM_fnc_tr;',
  '//',
  '// A trailing key argument forces a language, which is what the tests use:',
  '//     ["tab.join", "", "", "", "", "", "", "", "", "", "fr"] call EEM_fnc_tr;',
  '',
  'private _a = _this;',
  'if (count _a == 0) exitWith { "" };',
  'private _key = _a param [0, ""];',
  'if !(_key isEqualType "") then { _key = "" };',
  'if (_key == "") exitWith { "" };',
  '',
  'private _lang = _a param [10, ""];',
  'if !(_lang isEqualType "") then { _lang = "" };',
  'if (_lang == "") then { _lang = missionNamespace getVariable ["EEM_lang", "en"]; };',
  'if !(_lang isEqualType "") then { _lang = "en" };',
  '',
  '// The map is built ONCE and cached.',
  '//',
  '// createHashMapFromArray sat inside the function, so every single lookup',
  '// re-inserted all 200 entries. fn_menuLocalize calls this 46 times, so opening',
  '// the dialog performed 9200 hash insertions, and fn_menuShowYou and',
  '// fn_colorPick each add more. That is invisible in a log and obvious in a',
  '// profile, and it is the difference between a menu that opens and one that',
  '// makes the frame counter skip.',
  'private _t = missionNamespace getVariable ["EEM_trTable", nil];',
  'if (isNil "_t") then {',
  '    _t = createHashMapFromArray [',
  ...entries.map(([k, v], i) => `        [${JSON.stringify(k)}, ${JSON.stringify(v)}]${i < entries.length - 1 ? ',' : ''}`),
  '    ];',
  '    missionNamespace setVariable ["EEM_trTable", _t];',
  '    diag_log text format ["[EEM] tr: table built, %1 entries", count _t];',
  '};',
  '',
  'private _s = _t getOrDefault [_lang + "." + _key, ""];',
  'if (_s == "") then { _s = _t getOrDefault ["en." + _key, ""] };',
  'if (_s == "") exitWith { _key };',
  '',
  '// Substitution happens here rather than at each call site, so a caller cannot',
  '// forget it and cannot pass a different number of arguments than the string',
  '// has placeholders: format[] raises on a mismatch, and that would otherwise',
  '// surface inside a menu handler with no context. Nine slots is more than the',
  '// table uses, and format ignores extras.',
  'private _v = [_a param [1, ""], _a param [2, ""], _a param [3, ""], _a param [4, ""], _a param [5, ""], _a param [6, ""], _a param [7, ""], _a param [8, ""], _a param [9, ""]];',
  'format [_s, _v#0, _v#1, _v#2, _v#3, _v#4, _v#5, _v#6, _v#7, _v#8]',
  ''
].join('\n');

fs.mkdirSync(path.dirname(OUT_SQF), { recursive: true });
fs.writeFileSync(OUT_SQF, sqf, 'utf8');

// ------------------------------------------------------------------- JS
// The launcher gets the same table, so it never reads the filesystem at runtime.
const js = [
  '// GENERATED FILE - do not edit.',
  '// Source: i18n/strings.json   Regenerate: node tools/gen_i18n.cjs',
  '',
  `export const LANGS = ${JSON.stringify(LANGS)};`,
  '',
  `export const STRINGS = ${JSON.stringify(
    Object.fromEntries(LANGS.map((l) => [l, Object.fromEntries(tables[l])])),
    null,
    2
  )};`,
  '',
  '/** Current language, defaulting to the launcher locale then English. */',
  'let current = "en";',
  'export function setLang(l) {',
  '  if (LANGS.includes(l)) current = l;',
  '}',
  'export function getLang() { return current; }',
  '',
  '/**',
  ' * Look up a key and substitute %1..%9. An unknown key returns the key itself:',
  ' * a blank label is undebuggable, a key name is not.',
  ' */',
  'export function t(key, ...args) {',
  '  const s = STRINGS[current]?.[key] ?? STRINGS.en[key] ?? key;',
  '  if (!args.length) return s;',
  '  return s.replace(/%\\d/g, (m) => {',
  '    const i = Number(m.slice(1)) - 1;',
  '    return i < args.length && args[i] !== undefined ? String(args[i]) : "";',
  '  });',
  '}',
  ''
].join('\n');

fs.mkdirSync(path.dirname(OUT_JS), { recursive: true });
fs.writeFileSync(OUT_JS, js, 'utf8');

console.log(`gen_i18n: ${tables.en.length} keys x ${LANGS.length} languages; ${entries.length} entries in the SQF table (launcher.* and page-only panel.* stay in the JS table)`);
console.log(`  -> ${path.relative(ROOT, OUT_SQF)}`);
console.log(`  -> ${path.relative(ROOT, OUT_JS)}`);
