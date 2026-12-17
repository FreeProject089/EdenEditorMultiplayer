// Generate the translation tables from i18n/ (strings.json and i18n/<code>.json).
//   node tools/gen_i18n.cjs                 write the outputs
//   node tools/gen_i18n.cjs --check         write nothing; exit 1 when a committed output differs
//   node tools/gen_i18n.cjs --no-geometry   skip the dock label length check
// SQF cannot read JSON, so one map keyed "<lang>.<key>" is emitted (fallback: English,
// then the key). Outputs (committed): addon/functions/fn_tr.sqf, fn_langList.sqf,
// app-native/src/gen/i18n.rs, console/i18n.js. addon/stringtable.xml comes from tools/gen_dock.cjs.
// Run by tools/build.bat and tools/release.bat; tools/check.bat runs the --check form.
// Everything inside the string arrays below is the generated code: edit it as code, not as comments.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT_SQF = path.join(ROOT, 'addon', 'functions', 'fn_tr.sqf');
const CHECK = process.argv.includes('--check');
// Every output goes through emit: written, or with --check compared with the committed file (line ends ignored).
const outputs = [];
function emit(file, text) {
  outputs.push([file, text]);
  if (CHECK) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

// Adding a language: its line in i18n/languages.json and its file i18n/<code>.json
// (node tools/i18n_new.cjs <code>); docs/dev/translating.md. tools/lib/langs.cjs loads both layouts,
// checks placeholders against English and fills a missing key with the English text.
const I18N = require('./lib/langs.cjs');
const loaded = I18N.assertClean(I18N.load(), 'gen_i18n');
const src = loaded.src;
const LANGS = loaded.langs;
const INFO = loaded.info;
for (const s of loaded.skipped) console.log(`gen_i18n: ${s.code} not shipped, ${s.complete}% translated (needs ${I18N.MIN_COMPLETE}%; EEM_I18N_DRAFT=1 ships it anyway)`);
const OUT_LIST = path.join(ROOT, 'addon', 'functions', 'fn_langList.sqf');

/** One language's [key, text] pairs in file order, minus the `$comment` style metadata keys. */
function collect(lang) {
  return Object.entries(src[lang] || {}).filter(([k]) => !k.startsWith('$'));
}

const tables = {};
for (const l of LANGS) tables[l] = collect(l);

// A language from its own file must fit the dock: the generator lists the labels that would clip
// (tools/dock_geometry.cjs measures them) instead of shipping them. en and fr (required) are dock_geometry's.
{
  const own = LANGS.filter((l) => !INFO[l].required);
  if (own.length && !process.argv.includes('--no-geometry')) {
    const geo = require('./dock_geometry.cjs');
    const long = geo.languageProblems(src, own);
    if (long.length) {
      console.error(`gen_i18n: ${long.length} dock label(s) too long, shorten them (or run node tools/i18n_check.cjs):\n  ` + long.join('\n  '));
      process.exit(1);
    }
  }
}

// fn_tr.sqf. One entry per line, a comma on all but the last: one syntax error kills the
// whole function. No `params`: an 11-element params left _lang unbound in the
// engine, so arguments are read from _this by index (AGENTS.md §4.7).
//
// Not in the SQF table: app.* and console.* (their own tables) and panel.* keys
// that no .sqf or config.cpp names literally. tools/i18n.test.mjs uses the same rule.
const sqfSources = [];
{
  const dirs = [path.join(ROOT, 'addon', 'functions'), path.join(ROOT, 'addon', 'functions', 'at'), path.join(ROOT, 'addon', 'scripts')];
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
  if (key.startsWith('app.') || key.startsWith('console.')) return false;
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
  '// Source: i18n/ (strings.json, <code>.json, languages.json)   Regenerate: node tools/gen_i18n.cjs',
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

emit(OUT_SQF, sqf);

// fn_langList.sqf: [code, native name, Arma game language, plural rule] per shipped language, English first.
const list = [
  '// GENERATED FILE - do not edit.',
  '// Source: i18n/languages.json, i18n/strings.json, i18n/<code>.json. Regenerate: node tools/gen_i18n.cjs',
  '//',
  '// The UI languages of EEM:  [] call EEM_fnc_langList  ->  [[code, name, gameLanguage, plural, complete], ...]',
  '// gameLanguage is what the `language` command returns; plural is "one" (singular for 1 only),',
  '// "fr" (singular for 0 and 1) or "none" (no plural form). Read by fn_langResolve and fn_trPlural.',
  '// complete: percent of the English keys translated; under 100 a picker marks the language partial.',
  '[',
  ...LANGS.map((l, i) => `    [${sqfString(l)}, ${sqfString(src['lang.' + l])}, ${sqfString(INFO[l].arma)}, ${sqfString(INFO[l].plural)}, ${INFO[l].complete}]${i < LANGS.length - 1 ? ',' : ''}`),
  ']',
  ''
].join('\n');
emit(OUT_LIST, list);


// app-native/src/gen/i18n.rs. The native app (app-native/) reads the app.* keys, one sorted table per language (binary search),
// and the "lang.xx" names. Lookup order: language -> English -> the key.
const OUT_RS = path.join(ROOT, 'app-native', 'src', 'gen', 'i18n.rs');
const rsStr = (s) => JSON.stringify(String(s)).replace(/\\u([0-9a-fA-F]{4})/g, '\\u{$1}');
const byKey = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
const rsTables = LANGS.map((l) => [l, tables[l].filter(([k]) => k.startsWith('app.')).sort(byKey)]);
const rsOut = [
  '// GENERATED FILE - do not edit.',
  '// Source: i18n/ (app.* keys)   Regenerate: node tools/gen_i18n.cjs',
  '',
  `pub const LANGS: &[&str] = &[${LANGS.map(rsStr).join(', ')}];`,
  `pub const LANG_NAMES: &[&str] = &[${LANGS.map((l) => rsStr(src['lang.' + l] || l)).join(', ')}];`,
  '/// Percent of the English keys translated, per language: under 100 the picker shows it as partial.',
  `pub const LANG_COMPLETE: &[u8] = &[${LANGS.map((l) => INFO[l].complete).join(', ')}];`,
  '/// ISO 15924 script per language: anything but Latn, Cyrl, Grek needs a system font (CJK: ui/style.rs).',
  `pub const LANG_SCRIPTS: &[&str] = &[${LANGS.map((l) => rsStr(INFO[l].script)).join(', ')}];`,
  '',
  ...rsTables.flatMap(([l, rows]) => [
    `pub const ${l.toUpperCase()}: &[(&str, &str)] = &[`,
    ...rows.map(([k, v]) => `    (${rsStr(k)}, ${rsStr(v)}),`),
    '];',
    ''
  ]),
  `pub const TABLES: &[&[(&str, &str)]] = &[${LANGS.map((l) => l.toUpperCase()).join(', ')}];`,
  ''
].join('\n');
emit(OUT_RS, rsOut);
if (!CHECK) console.log(`  -> ${path.relative(ROOT, OUT_RS)} (${rsTables[0][1].length} app.* keys)`);

// console/i18n.js. A classic script, not a module: tools/gen_console.cjs inlines it before console/console.js
// under a hashed CSP. U+2028/2029 are escaped because a raw one ends a line in older engines.
const OUT_CONSOLE = path.join(ROOT, 'console', 'i18n.js');
const consoleTables = Object.fromEntries(LANGS.map((l) => [l, Object.fromEntries(tables[l].filter(([k]) => k.startsWith('console.')).sort(byKey))]));
const consoleJs = [
  '// GENERATED FILE - do not edit.',
  '// Source: i18n/ (console.* keys)   Regenerate: node tools/gen_i18n.cjs, then node tools/gen_console.cjs',
  'var CONSOLE_STRINGS = ' + JSON.stringify(consoleTables, null, 1).replace(/[\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16)) + ';',
  '// The language picker: [{ code, name, complete }], English first; complete under 100 = partial.',
  'var CONSOLE_LANGS = ' + JSON.stringify(LANGS.map((l) => ({ code: l, name: src['lang.' + l], complete: INFO[l].complete }))).replace(/[\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16)) + ';',
  ''
].join('\n');
emit(OUT_CONSOLE, consoleJs);
if (!CHECK) console.log(`  -> ${path.relative(ROOT, OUT_CONSOLE)} (${Object.keys(consoleTables.en).length} console.* keys)`);

if (CHECK) {
  const norm = (t) => t.replace(/\r\n/g, '\n');
  const stale = outputs.filter(([f, t]) => !fs.existsSync(f) || norm(fs.readFileSync(f, 'utf8')) !== norm(t)).map(([f]) => path.relative(ROOT, f));
  if (stale.length) { console.error('gen_i18n: out of date, run node tools/gen_i18n.cjs: ' + stale.join(', ')); process.exit(1); }
  console.log('gen_i18n: ' + outputs.map(([f]) => path.relative(ROOT, f)).join(', ') + ' are up to date');
  process.exit(0);
}
console.log(`gen_i18n: ${tables.en.length} keys x ${LANGS.length} languages; ${entries.length} entries in the SQF table (app.*, console.* and page-only panel.* have their own tables)`);
console.log(`  -> ${path.relative(ROOT, OUT_SQF)}`);
