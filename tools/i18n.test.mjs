import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

// Translations must match each other and the call sites: no key used but missing,
// none in English only, no dropped placeholder. Placeholders compare as sets, so a
// reordering passes and "%1 %1" does not.

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

let pass = 0;
let fail = 0;
function t(name, fn) {
  try {
    fn();
    console.log(`  ok  ${name}`);
    pass += 1;
  } catch (e) {
    console.log(`  FAIL ${name}\n       ${e.message}`);
    fail += 1;
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const SRC = path.join(root, 'i18n', 'strings.json');
const src = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const LANGS = Object.keys(src).filter((k) => !k.startsWith('$') && !k.startsWith('lang.') && typeof src[k] === 'object');
const tables = Object.fromEntries(LANGS.map((l) => [l, src[l]]));
const sqfPath = path.join(root, 'addon', 'functions', 'fn_tr.sqf');
const jsPath = path.join(root, 'launcher', 'src', 'i18n.js');
const listPath = path.join(root, 'addon', 'functions', 'fn_langList.sqf');

console.log('i18n: one table, generated artefacts, call sites must agree\n');

const ph = (s) => [...new Set((String(s).match(/%\d/g) || []))].sort().join(',');

t('every language has the same keys as English', () => {
  const en = Object.keys(tables.en).filter((k) => !k.startsWith('$'));
  assert(en.length > 0, 'the English table is empty');
  for (const l of LANGS.filter((x) => x !== 'en')) {
    const have = Object.keys(tables[l]).filter((k) => !k.startsWith('$'));
    const missing = en.filter((k) => !(k in tables[l]));
    const extra = have.filter((k) => !en.includes(k));
    assert(missing.length === 0, `${l} is missing ${missing.length} key(s): ${missing.slice(0, 6).join(', ')}`);
    assert(extra.length === 0, `${l} has ${extra.length} key(s) English does not: ${extra.slice(0, 6).join(', ')}`);
  }
});

t('placeholders match across languages', () => {
  const bad = [];
  for (const [k, v] of Object.entries(tables.en)) {
    if (k.startsWith('$')) continue;
    for (const l of LANGS.filter((x) => x !== 'en')) {
      const got = tables[l][k];
      if (got === undefined) continue;
      if (ph(v) !== ph(got)) bad.push(`${k}: en [${ph(v)}] vs ${l} [${ph(got)}]`);
    }
  }
  assert(bad.length === 0, `${bad.length} placeholder mismatch(es):\n         ${bad.slice(0, 5).join('\n         ')}`);
});

t('a translation may reorder placeholders but not drop one', () => {
  // Sets, not counts: a reordering is fine, a dropped-and-doubled pair is not.
  const fr = tables.fr || {};
  for (const [k, v] of Object.entries(tables.en)) {
    if (k.startsWith('$')) continue;
    const got = fr[k];
    if (got === undefined) continue;
    assert(ph(v) === ph(got), `${k} placeholder set differs: en "${v}" / fr "${got}"`);
  }
});

t('no string is empty in any language', () => {
  for (const l of LANGS) {
    for (const [k, v] of Object.entries(tables[l])) {
      if (k.startsWith('$')) continue;
      assert(typeof v === 'string' && v.trim() !== '', `${l}.${k} is empty or not a string`);
    }
  }
});

// --------------------------------------------------------------- artefacts
// Same snapshot discipline as theme.test.mjs: the generator writes both files, so
// reading the path afterwards would compare regenerated output against itself.
const SNAP = new Map([[sqfPath, fs.readFileSync(sqfPath, 'utf8')], [jsPath, fs.readFileSync(jsPath, 'utf8')], [listPath, fs.readFileSync(listPath, 'utf8')]]);
process.on('exit', () => {
  for (const [p, c] of SNAP) if (fs.existsSync(p) && fs.readFileSync(p, 'utf8') !== c) fs.writeFileSync(p, c, 'utf8');
});

t('the generated artefacts are in sync with the table', () => {
  execFileSync(process.execPath, [path.join(root, 'tools', 'gen_i18n.cjs')], { cwd: root, stdio: 'pipe' });
  for (const [p, before] of SNAP) {
    const after = fs.readFileSync(p, 'utf8');
    assert(after === before, `${path.basename(p)} is stale or hand-edited: run node tools/gen_i18n.cjs`);
  }
});

t('the SQF table contains every key SQF can ask for, and no launcher.* key', () => {
  // launcher.* belongs to the browser table (launcher/src/i18n.js) alone. A
  // panel.* key is in the SQF table only when an .sqf file / config.cpp names it
  // (the page has its own table); every other key is there for every language.
  const sqf = SNAP.get(sqfPath);
  const blob = [];
  for (const d of ['functions', 'scripts']) {
    const dir = path.join(root, 'addon', d);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sqf') && x !== 'fn_tr.sqf')) blob.push(fs.readFileSync(path.join(dir, f), 'utf8'));
  }
  blob.push(fs.readFileSync(path.join(root, 'addon', 'config.cpp'), 'utf8'));
  const text = blob.join('\n');
  for (const l of LANGS) {
    for (const k of Object.keys(tables[l]).filter((x) => !x.startsWith('$'))) {
      const want = !k.startsWith('launcher.') && (!k.startsWith('panel.') || text.includes(JSON.stringify(k)));
      assert(sqf.includes(JSON.stringify(`${l}.${k}`)) === want, `fn_tr.sqf ${want ? 'is missing' : 'must not carry'} ${l}.${k}`);
    }
  }
});

t('every key used in the addon exists in the table', () => {
  // A call to a missing key shows the raw key to the player.
  const dir = path.join(root, 'addon', 'functions');
  const missing = new Map();
  let used = 0;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sqf'))) {
    if (f === 'fn_tr.sqf') continue;
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of text.matchAll(/\["((?:msg|tab|join|host|about|you|action|err|brand|lang)\.[A-Za-z0-9_.]+)"\s*(?:,|\])/g)) {
      used += 1;
      if (!(m[1] in tables.en)) {
        if (!missing.has(m[1])) missing.set(m[1], []);
        missing.get(m[1]).push(f);
      }
    }
  }
  assert(used > 0, 'no translation call found in addon/functions; the scan is not looking at the real files');
  assert(missing.size === 0,
    `${missing.size} key(s) used but not defined:\n         ${[...missing].map(([k, v]) => `${k} (${[...new Set(v)].join(', ')})`).join('\n         ')}`);
});

t('no user-visible string is still hardcoded in systemChat', () => {
  // EEM-AT lines are excluded: they stay English so the log can be grepped.
  const dir = path.join(root, 'addon', 'functions');
  const hard = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sqf'))) {
    if (/atCheck|autotest/.test(f)) continue;
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of text.matchAll(/systemChat\s+(?:"\[EEM\][^"]*"|format\s+\["\[EEM\][^\]]*\])/g)) {
      hard.push(`${f}: ${m[0].slice(0, 60)}`);
    }
  }
  assert(hard.length === 0, `${hard.length} hardcoded string(s) left:\n         ${hard.slice(0, 5).join('\n         ')}`);
});

t('the launcher table matches the addon table', () => {
  const js = SNAP.get(jsPath);
  for (const l of LANGS) {
    assert(js.includes(`"${l}": {`), `i18n.js is missing the ${l} table`);
  }
  for (const [k, v] of Object.entries(tables.en)) {
    if (k.startsWith('$') || k.startsWith('eden.')) continue;
    assert(js.includes(JSON.stringify(v).slice(1, -1).slice(0, 12)), `i18n.js does not carry ${k}`);
  }
});

const addonDir = path.join(root, 'addon');

t('no key in the table is dead', () => {
  // A key nothing reads is a second place to update when the wording changes.
  const haystack = [];
  for (const d of fs.readdirSync(addonDir)) {
    const p = path.join(addonDir, d);
    if (!fs.statSync(p).isDirectory()) continue;
    for (const f of fs.readdirSync(p).filter((x) => x.endsWith('.sqf') && x !== 'fn_tr.sqf')) {
      haystack.push(fs.readFileSync(path.join(p, f), 'utf8'));
    }
  }
    haystack.push(fs.readFileSync(path.join(addonDir, 'config.cpp'), 'utf8'));
    // The launcher UI sources consume the launcher.* keys.
    const uiDir = path.join(root, 'launcher', 'src', 'ui');
    for (const f of fs.readdirSync(uiDir).filter((x) => /\.(js|html)$/.test(x))) {
      haystack.push(fs.readFileSync(path.join(uiDir, f), 'utf8'));
    }
    // Keys consumed by another check: tools/version.test.mjs asserts tools.addon.
    const BY_TESTS = new Set(['tools.addon']);
    // Strings of the retired HTML window, still present in the shared i18n/strings.json.
    const RETIRED = (k) => k === 'action.close' || k === 'ui.title' || k === 'ui.tooltip' || k.startsWith('panel.fb.');
    const blob = haystack.join('\n');
    // Keys built at runtime, `t('launcher.doc.' + n)`: the literal prefix counts as the reference.
    const prefixes = [...blob.matchAll(/t\(\s*'([a-z]+(?:\.[A-Za-z]+)*\.)'\s*\+/g)].map((m) => m[1]);
    // A plural form <key>.one / .other / .few ... is read through its base key (tn() in the app,
    // EEM_fnc_trPlural in the addon), so the quoted base key counts as the reference.
    const plural = (k) => { const m = /^(.+)\.(zero|one|two|few|many|other)$/.exec(k); return m && (blob.includes(`'${m[1]}'`) || blob.includes(`"${m[1]}"`)); };
    const dead = Object.keys(tables.en).filter((k) => !k.startsWith('$') && !BY_TESTS.has(k) && !RETIRED(k) && !blob.includes(k)
      && !prefixes.some((p) => k.startsWith(p)) && !plural(k)
      // eden.* texts are read by config.cpp as $STR_EEM_... (stringtable.xml, tools/gen_dock.cjs).
      && !(k.startsWith('eden.') && blob.includes('STR_EEM_' + k.replace(/\./g, '_'))));
    assert(dead.length === 0, `${dead.length} key(s) defined but never referenced: ${dead.slice(0, 10).join(', ')}`);
});

t('the retired HTML window left no localisation helper behind', () => {
  // The native UI has its labels in config.cpp; the old idc-based helper must stay gone.
  assert(!fs.existsSync(path.join(root, 'addon', 'functions', 'fn_menuLocalize.sqf')), 'fn_menuLocalize.sqf is back');
  const cfg = fs.readFileSync(path.join(addonDir, 'config.cpp'), 'utf8');
  assert(!/class\s+menuLocalize\b/.test(cfg), 'config.cpp still declares menuLocalize');
});

t('fn_tr is registered so the engine can resolve it', () => {
  const cfg = fs.readFileSync(path.join(root, 'addon', 'config.cpp'), 'utf8');
  assert(/class\s+tr\s*\{\s*\};/.test(cfg), 'addon/config.cpp does not declare `class tr {};`, so EEM_fnc_tr will not resolve');
});

t('the language is resolved in one place, from the preference, the intent and the game', () => {
  // `language` returns a name ("French"); fn_langPick compares it lowercased with fn_langList, and
  // fn_langResolve is the only writer of EEM_lang, called by preInit (no inline copy left there).
  const fn = (n) => fs.readFileSync(path.join(root, 'addon', 'functions', n), 'utf8');
  const pre = fn('fn_preInit.sqf');
  assert(/EEM_fnc_langResolve/.test(pre), 'fn_preInit.sqf does not call EEM_fnc_langResolve');
  assert(!/setVariable \["EEM_lang"/.test(pre), 'fn_preInit.sqf sets EEM_lang itself again');
  assert(/toLower/.test(fn('fn_langPick.sqf')), 'fn_langPick.sqf does not lowercase the game language');
  const res = fn('fn_langResolve.sqf');
  assert(/setVariable \["EEM_lang"/.test(res) && /EEM_langPref/.test(res) && /"lang"/.test(res), 'fn_langResolve.sqf must read EEM_langPref and the intent "lang" and set EEM_lang');
  const writers = fs.readdirSync(path.join(root, 'addon', 'functions')).filter((x) => x.endsWith('.sqf') && !/^fn_(langResolve|atUi)\.sqf$/.test(x) && /setVariable\s*\[\s*"EEM_lang"/.test(fn(x)));
  assert(writers.length === 0, 'EEM_lang is written outside fn_langResolve: ' + writers.join(', '));
  const list = fn('fn_langList.sqf');
  for (const l of LANGS) assert(list.includes(`["${l}", ${JSON.stringify(src['lang.' + l])}`), `fn_langList.sqf does not list ${l}`);
});

t('the Eden UI texts are translated, not copied from English', () => {
  // eden.* are the config texts of the generated UI (tools/gen_dock.cjs). Equal to English only
  // where the word is the same in both languages; a forgotten translation fails here.
  const SAME = new Set(['eden.EEM_Tab0', 'eden.EEM_Tab2', 'eden.EEM_Top.tip', 'eden.EEM_MSession', 'eden.EEM_MBranch', 'eden.EEM_POk', 'eden.EEM_ALine0', 'eden.EEM_MMTitle', 'eden.EEM_MMWorldHead',
    // Section labels and credits lines that are the same word in French, and two product names.
    'eden.EEM_SecSession', 'eden.EEM_SecMission', 'eden.EEM_SecSaves', 'eden.EEM_ALine10', 'eden.EEM_ALinkWorkshop', 'eden.EEM_ALinkDiscord']);
  const eden = Object.keys(tables.en).filter((k) => k.startsWith('eden.'));
  assert(eden.length > 250, `only ${eden.length} eden.* keys: the generated UI texts are not in strings.json`);
  for (const l of LANGS.filter((x) => x !== 'en')) {
    const copied = eden.filter((k) => tables[l][k] === tables.en[k] && !SAME.has(k));
    assert(copied.length === 0, `${l} repeats the English text for ${copied.length} key(s): ${copied.slice(0, 6).join(', ')}`);
  }
});

t('the dock, main screen and prompts pass no English literal to the screen', () => {
  // In the UI files every visible text goes through EEM_fnc_tr: a literal handed to ctrlSetText,
  // ctrlSetTooltip, dockNote, dockPrompt or as the busy text of dockCall would stay English.
  const dir = path.join(root, 'addon', 'functions');
  const files = fs.readdirSync(dir).filter((x) => /^fn_(dock|main|lang|ui|edenStartLabel)/.test(x) && x.endsWith('.sqf') && x !== 'fn_uiStrings.sqf');
  const word = /[A-Za-z]{2}/;
  const hits = [];
  const scan = (src) => {
    const out = [];
    for (const raw of src.split('\n')) {
      // "// i18n-keep" marks a deliberate literal (a product name, a keyword a parser reads).
      if (/\/\/\s*i18n-keep/.test(raw)) continue;
      const line = raw.replace(/\/\/.*$/, '');
      if (/diag_log/.test(line)) continue;
      for (const m of line.matchAll(/ctrlSet(?:Text|Tooltip)\s+"([^"]*)"/g)) if (word.test(m[1]) && !m[1].startsWith('\\')) out.push(m[0]);
      for (const m of line.matchAll(/\[\s*"([^"]*)"\s*(?:,\s*\d+\s*)?\]\s*call\s+EEM_fnc_dockNote/g)) if (word.test(m[1])) out.push(m[0]);
      for (const m of line.matchAll(/\[\s*"([^"]*)"\s*,[^\]]*\]\s*call\s+EEM_fnc_dockPrompt/g)) if (word.test(m[1])) out.push(m[0]);
      for (const m of line.matchAll(/,\s*"([^"]*)"\s*\]\s*call\s+EEM_fnc_dockCall/g)) if (word.test(m[1])) out.push(m[0]);
      for (const m of line.matchAll(/format\s*\[\s*"([^"]*)"/g)) if (!m[1].startsWith('EEM_') && /[A-Za-z]{3,}/.test(m[1].replace(/%\d/g, ''))) out.push(m[0]);
      for (const m of line.matchAll(/_t\s*=\s*"([^"]*)"\s*;/g)) if (/[A-Za-z]{3,} [A-Za-z]/.test(m[1])) out.push(m[0]);
    }
    return out;
  };
  for (const f of files) for (const h of scan(fs.readFileSync(path.join(dir, f), 'utf8'))) hits.push(`${f}: ${h.slice(0, 70)}`);
  assert(hits.length === 0, `${hits.length} English literal(s) on screen:\n         ${hits.slice(0, 8).join('\n         ')}`);
  // Negative case: the scan must see the forms it is meant to catch.
  const neg = scan('["Select a session first", 1] call EEM_fnc_dockNote;\n_c ctrlSetText "Hello there";\n_t = format ["Joining %1 now", _k];');
  assert(neg.length === 3, `the literal scan misses its own examples (${neg.length} of 3)`);
});

t('no markup character in a string that can reach a structured-text control', () => {
  // Eden notifications (fn_notify -> BIS_fnc_3DENNotification) and structured-text controls parse
  // "<" as a tag and "&" as an entity: the 0.6.0 run 4 logged "XML parsing error" for cmd.help's
  // "join <code or invite>" (AGENTS.md 4.12). Tooltips (eden.*.tip) are plain text and the web
  // panel (panel.*) escapes its text, so only those may keep them.
  const allowed = (k) => /^eden\..*\.tip$/.test(k) || k.startsWith('panel.');
  const bad = (v) => /[<&]/.test(v);
  const hits = [];
  for (const lang of Object.keys(tables)) for (const [k, v] of Object.entries(tables[lang])) {
    if (typeof v === 'string' && bad(v) && !allowed(k)) hits.push(`${lang}.${k}: ${v.slice(0, 60)}`);
  }
  assert(hits.length === 0, `${hits.length} string(s) with < or & outside tooltips / panel:\n         ${hits.slice(0, 8).join('\n         ')}`);
  // Negative case: the rule fires on the run 4 string and stays quiet on its fixed form and a tooltip.
  assert(bad('join <code or invite>') && !bad('join CODE|INVITE') && allowed('eden.EEM_CmdEdit.tip') && !allowed('cmd.help'), 'the markup rule does not see its own examples');
  // SQF literals sent to the notification / dock note must follow the same rule.
  const dir = path.join(root, 'addon', 'functions');
  const lit = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sqf') && x !== 'fn_tr.sqf')) {
    for (const m of fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/\[\s*"([^"]*)"\s*(?:,\s*\d+\s*)?\]\s*call\s+EEM_fnc_(?:notify|menuSay|dockNote)/g)) if (bad(m[1])) lit.push(`${f}: ${m[1].slice(0, 60)}`);
  }
  assert(lit.length === 0, `${lit.length} SQF literal(s) with < or & sent to a notification: ${lit.slice(0, 5).join('; ')}`);
});

t('every key the addon asks for exists, plural forms included', () => {
  const dir = path.join(root, 'addon', 'functions');
  const missing = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sqf') && x !== 'fn_tr.sqf')) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of text.matchAll(/\["([a-z][A-Za-z]*(?:\.[A-Za-z0-9_]+)+)"[^\n]*?call\s+EEM_fnc_(trPlural|tr)\b/g)) {
      const keys = m[2] === 'trPlural' ? [m[1] + '.one', m[1] + '.other'] : [m[1]];
      for (const k of keys) if (!(k in tables.en)) missing.push(`${k} (${f})`);
    }
  }
  assert(missing.length === 0, `${missing.length} key(s) used but not defined: ${[...new Set(missing)].slice(0, 8).join(', ')}`);
});

console.log(`\ni18n: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
