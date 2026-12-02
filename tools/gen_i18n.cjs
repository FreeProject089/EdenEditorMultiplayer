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
// Adding a language: its table in i18n/strings.json and its native name "lang.xx" there; the
// languages are the tables of strings.json (tools/lib/langs.cjs says how Arma names each one and
// how it counts). The app lists it in its language switch by itself (name from Intl.DisplayNames);
// plurals, numbers and dates follow Intl. In the game, fn_langList (written here) lists it.
const { ARMA, shipped } = require('./lib/langs.cjs');
const LANGS = shipped(src);
const OUT_LIST = path.join(ROOT, 'addon', 'functions', 'fn_langList.sqf');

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

// SQF has no backslash escapes: a quote is written twice (AGENTS.md 4.3). JSON.stringify would emit
// \" and the engine then refuses the whole file. Control characters cannot be written in a literal.
function sqfString(s) {
  const v = String(s);
  if (/[\u0000-\u001f]/.test(v)) throw new Error('gen_i18n: control character in a string that goes to SQF: ' + JSON.stringify(v));
  return '"' + v.replace(/"/g, '""') + '"';
}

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
  ...entries.map(([k, v], i) => `        [${sqfString(k)}, ${sqfString(v)}]${i < entries.length - 1 ? ',' : ''}`),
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

// ------------------------------------------------------------------ language list
// [code, native name, Arma game language, plural rule] per shipped language, English first.
const list = [
  '// GENERATED FILE - do not edit.',
  '// Source: i18n/strings.json (tables and "lang.xx" names), tools/lib/langs.cjs. Regenerate: node tools/gen_i18n.cjs',
  '//',
  '// The UI languages of EEM:  [] call EEM_fnc_langList  ->  [[code, name, gameLanguage, plural], ...]',
  '// gameLanguage is what the `language` command returns; plural is "one" (singular for 1 only),',
  '// "fr" (singular for 0 and 1) or "none" (no plural form). Read by fn_langResolve and fn_trPlural.',
  '[',
  ...LANGS.map((l, i) => `    [${sqfString(l)}, ${sqfString(src['lang.' + l])}, ${sqfString(ARMA[l].game)}, ${sqfString(ARMA[l].plural)}]${i < LANGS.length - 1 ? ',' : ''}`),
  ']',
  ''
].join('\n');
fs.writeFileSync(OUT_LIST, list, 'utf8');

// ------------------------------------------------------------------- JS
// The launcher gets the same table, so it never reads the filesystem at runtime.
const js = [
  '// GENERATED FILE - do not edit.',
  '// Source: i18n/strings.json   Regenerate: node tools/gen_i18n.cjs',
  '',
  `export const LANGS = ${JSON.stringify(LANGS)};`,
  '',
  `export const STRINGS = ${JSON.stringify(
    // eden.* are the texts of the Eden UI only (config / stringtable), not the app's.
    Object.fromEntries(LANGS.map((l) => [l, Object.fromEntries(tables[l].filter(([k]) => !k.startsWith('eden.')))])),
    null,
    2
  )};`,
  '',
  '/** Current language: English until the user picks one (the app never reads the system locale). */',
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
  '',
  '/**',
  ' * A count: %1 is n. The plural form comes from Intl.PluralRules of the current language:',
  ' * the key `<key>.<category>` (`.one`, `.few`, ...) when the table has it, else `<key>` itself',
  ' * (the "other" form). French counts 0 and 1 as "one", English only 1: the rules say so, not code.',
  ' */',
  'export function tn(key, n, ...rest) {',
  '  let cat = "other";',
  '  try { cat = new Intl.PluralRules(current).select(Number(n) || 0); } catch (_) { /* old engine: other */ }',
  '  const k = key + "." + cat;',
  '  const has = (STRINGS[current] && STRINGS[current][k] !== undefined) || STRINGS.en[k] !== undefined;',
  '  return t(has ? k : key, fmtNum(n), ...rest);',
  '}',
  '/** A number in the current language (1,234 / 1 234). */',
  'export function fmtNum(n) {',
  '  if (typeof n !== "number" || !isFinite(n)) return String(n);',
  '  try { return new Intl.NumberFormat(current).format(n); } catch (_) { return String(n); }',
  '}',
  '/** A date and time in the current language. */',
  'export function fmtDate(ms, opts) {',
  '  if (!ms) return "";',
  '  try { return new Intl.DateTimeFormat(current, opts || { dateStyle: "medium", timeStyle: "short" }).format(new Date(ms)); } catch (_) { return new Date(ms).toISOString(); }',
  '}',
  '/** A language in its own name (English, Français), for the language lists. */',
  'export function langName(code) {',
  '  try { const n = new Intl.DisplayNames([code], { type: "language" }).of(code); return n ? n.charAt(0).toUpperCase() + n.slice(1) : code; } catch (_) { return code; }',
  '}',
  ''
].join('\n');

fs.mkdirSync(path.dirname(OUT_JS), { recursive: true });
fs.writeFileSync(OUT_JS, js, 'utf8');

console.log(`gen_i18n: ${tables.en.length} keys x ${LANGS.length} languages; ${entries.length} entries in the SQF table (launcher.* and page-only panel.* stay in the JS table)`);
console.log(`  -> ${path.relative(ROOT, OUT_SQF)}`);
console.log(`  -> ${path.relative(ROOT, OUT_JS)}`);
