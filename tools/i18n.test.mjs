import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import os from 'node:os';
import { createRequire } from 'node:module';

// Translations must match each other and the call sites: no key used but missing,
// none in English only, no dropped placeholder. Placeholders compare as sets, so a
// reordering passes and "%1 %1" does not.
//
//   node tools/i18n.test.mjs        (tools/check.bat runs it)
//
// It runs gen_i18n.cjs in the real tree (the outputs are snapshotted first and put back on exit)
// and the third-language case in a temporary copy of the tree, so the committed files end up
// as they were, pass or fail.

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

// Both layouts (i18n/strings.json and i18n/<code>.json) through the one loader the generators use.
const I18N = createRequire(import.meta.url)('./lib/langs.cjs');
const loaded = I18N.load();
const src = loaded.src;
const LANGS = loaded.langs;
const tables = Object.fromEntries(LANGS.map((l) => [l, src[l]]));
// Languages typed by a translator, not English-filled: checks on what was written apply to these.
const OWN = Object.fromEntries(LANGS.map((l) => [l, loaded.info[l].required ? src[l] : I18N.readTables(root)[l] || {}]));
// The SQF files of addon/functions, the autotest folder (at/) included, as paths under that folder.
const lsFn = (dir) => fs.readdirSync(dir).filter((x) => x.endsWith('.sqf')).concat(fs.existsSync(path.join(dir, 'at')) ? fs.readdirSync(path.join(dir, 'at')).filter((x) => x.endsWith('.sqf')).map((x) => 'at/' + x) : []);
const sqfPath = path.join(root, 'addon', 'functions', 'fn_tr.sqf');
const listPath = path.join(root, 'addon', 'functions', 'fn_langList.sqf');
const consolePath = path.join(root, 'console', 'i18n.js');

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

// The generated artefacts. Same snapshot discipline as theme.test.mjs: the generator writes both files, so
// reading the path afterwards would compare regenerated output against itself.
const SNAP = new Map([[sqfPath, fs.readFileSync(sqfPath, 'utf8')], [listPath, fs.readFileSync(listPath, 'utf8')], [consolePath, fs.readFileSync(consolePath, 'utf8')]]);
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

t('the SQF table contains every key SQF can ask for, and no app.* or console.* key', () => {
  // app.* and console.* have their own tables (app-native, the server console). A
  // panel.* key is in the SQF table only when an .sqf file / config.cpp names it
  // (the few left are the dock's action messages); every other key is there for every language.
  const sqf = SNAP.get(sqfPath);
  const blob = [];
  for (const d of ['functions', 'functions/at', 'scripts']) {
    const dir = path.join(root, 'addon', d);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sqf') && x !== 'fn_tr.sqf')) blob.push(fs.readFileSync(path.join(dir, f), 'utf8'));
  }
  blob.push(fs.readFileSync(path.join(root, 'addon', 'config.cpp'), 'utf8'));
  const text = blob.join('\n');
  for (const l of LANGS) {
    for (const k of Object.keys(tables[l]).filter((x) => !x.startsWith('$'))) {
      const want = !k.startsWith('app.') && !k.startsWith('console.') && (!k.startsWith('panel.') || text.includes(JSON.stringify(k)));
      assert(sqf.includes(JSON.stringify(`${l}.${k}`)) === want, `fn_tr.sqf ${want ? 'is missing' : 'must not carry'} ${l}.${k}`);
    }
  }
});

t('every key used in the addon exists in the table', () => {
  // A call to a missing key shows the raw key to the player.
  const dir = path.join(root, 'addon', 'functions');
  const missing = new Map();
  let used = 0;
  for (const f of lsFn(dir)) {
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
  for (const f of lsFn(dir)) {
    if (/atCheck|autotest/.test(f)) continue;
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of text.matchAll(/systemChat\s+(?:"\[EEM\][^"]*"|format\s+\["\[EEM\][^\]]*\])/g)) {
      hard.push(`${f}: ${m[0].slice(0, 60)}`);
    }
  }
  assert(hard.length === 0, `${hard.length} hardcoded string(s) left:\n         ${hard.slice(0, 5).join('\n         ')}`);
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
    // The native app (app-native/src, generated tables excluded) consumes the app.* keys.
    const rsWalk = (d) => {
      if (!fs.existsSync(d)) return;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { if (e.name !== 'gen') rsWalk(p); } else if (e.name.endsWith('.rs')) haystack.push(fs.readFileSync(p, 'utf8'));
      }
    };
    rsWalk(path.join(root, 'app-native', 'src'));
    // The server console consumes the console.* keys.
    for (const f of ['console.js', 'index.html']) haystack.push(fs.readFileSync(path.join(root, 'console', f), 'utf8'));
    // Keys consumed by another check: tools/version.test.mjs asserts tools.addon.
    const BY_TESTS = new Set(['tools.addon']);
    // Strings of the retired HTML window, still present in the shared i18n/strings.json.
    const RETIRED = (k) => k === 'action.close' || k === 'ui.title' || k === 'ui.tooltip' || k.startsWith('panel.fb.');
    const blob = haystack.join('\n');
    // Keys built at runtime, like the console's plural `tn('console.op.' + k, n)`: the literal prefix counts as the reference.
    const prefixes = [...blob.matchAll(/(?:\btn|t)\(\s*'([a-z]+(?:\.[A-Za-z]+)*\.)'\s*\+/g)].map((m) => m[1]);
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
  const writers = lsFn(path.join(root, 'addon', 'functions')).filter((x) => !/^(at\/)?fn_(langResolve|atUi)\.sqf$/.test(x) && /setVariable\s*\[\s*"EEM_lang"/.test(fn(x)));
  assert(writers.length === 0, 'EEM_lang is written outside fn_langResolve: ' + writers.join(', '));
  const list = fn('fn_langList.sqf');
  for (const l of LANGS) assert(list.includes(`["${l}", ${JSON.stringify(src['lang.' + l])}`), `fn_langList.sqf does not list ${l}`);
});

t('the Eden UI texts are translated, not copied from English', () => {
  // eden.* are the config texts of the generated UI (tools/gen_dock.cjs). Equal to English only
  // where the word is the same in both languages; a forgotten translation fails here.
  const SAME = new Set(['eden.EEM_Tab0', 'eden.EEM_Tab2', 'eden.EEM_Top.tip', 'eden.EEM_MSession', 'eden.EEM_MBranch', 'eden.EEM_POk', 'eden.EEM_ALine0', 'eden.EEM_ModName', 'eden.EEM_MMTitle', 'eden.EEM_MMWorldHead',
    // Section labels and credits lines that are the same word in French, and two product names.
    'eden.EEM_SecSession', 'eden.EEM_SecMission', 'eden.EEM_SecSaves', 'eden.EEM_ALine10', 'eden.EEM_MfTheirs', 'eden.EEM_ALinkWorkshop', 'eden.EEM_ALinkDiscord']);
  const eden = Object.keys(tables.en).filter((k) => k.startsWith('eden.'));
  assert(eden.length > 250, `only ${eden.length} eden.* keys: the generated UI texts are not in strings.json`);
  for (const l of LANGS.filter((x) => x !== 'en')) {
    const copied = eden.filter((k) => OWN[l][k] === tables.en[k] && !SAME.has(k));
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
  for (const f of lsFn(dir).filter((x) => x !== 'fn_tr.sqf')) {
    for (const m of fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/\[\s*"([^"]*)"\s*(?:,\s*\d+\s*)?\]\s*call\s+EEM_fnc_(?:notify|menuSay|dockNote)/g)) if (bad(m[1])) lit.push(`${f}: ${m[1].slice(0, 60)}`);
  }
  assert(lit.length === 0, `${lit.length} SQF literal(s) with < or & sent to a notification: ${lit.slice(0, 5).join('; ')}`);
});

t('every key the addon asks for exists, plural forms included', () => {
  const dir = path.join(root, 'addon', 'functions');
  const missing = [];
  for (const f of lsFn(dir).filter((x) => x !== 'fn_tr.sqf')) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of text.matchAll(/\["([a-z][A-Za-z]*(?:\.[A-Za-z0-9_]+)+)"[^\n]*?call\s+EEM_fnc_(trPlural|tr)\b/g)) {
      const keys = m[2] === 'trPlural' ? [m[1] + '.one', m[1] + '.other'] : [m[1]];
      for (const k of keys) if (!(k in tables.en)) missing.push(`${k} (${f})`);
    }
  }
  assert(missing.length === 0, `${missing.length} key(s) used but not defined: ${[...new Set(missing)].slice(0, 8).join(', ')}`);
});

// Languages: the registry, the loader and a third language. The loader on small trees: split files merge, English fills a gap, a bad file is refused.
const tmpTree = (files) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-i18n-'));
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
    fs.writeFileSync(path.join(d, rel), typeof body === 'string' ? body : JSON.stringify(body));
  }
  return d;
};
const REG = (extra) => ({ languages: [
  { code: 'en', native: 'English', english: 'English', arma: 'English', game: true, plural: 'one', script: 'Latn' },
  { code: 'fr', native: 'Français', english: 'French', arma: 'French', game: true, plural: 'fr', script: 'Latn' },
  { code: 'de', native: 'Deutsch', english: 'German', arma: 'German', game: true, plural: 'one', script: 'Latn' }].concat(extra || []) });
const BASE = { en: { a: 'Join %1', b: 'Host', c: 'Leave', d: 'Save', e: 'Load' }, fr: { a: 'Rejoindre %1', b: 'Héberger', c: 'Quitter', d: 'Sauver', e: 'Charger' }, 'lang.en': 'English', 'lang.fr': 'Français' };

t('the language registry refuses an unknown Arma column, a bad code and a duplicate column', () => {
  const bad = (l) => { try { I18N.registry(tmpTree({ 'i18n/languages.json': REG([l]) })); return ''; } catch (e) { return e.message; } };
  assert(/not an Arma stringtable language/.test(bad({ code: 'eo', native: 'Esperanto', english: 'Esperanto', arma: 'Esperanto', plural: 'one', script: 'Latn' })), 'an unknown column passed');
  assert(/2 or 3 lowercase/.test(bad({ code: 'pt-BR', native: 'Português', english: 'Portuguese', arma: 'Latin', plural: 'one', script: 'Latn' })), 'a region code passed (it cannot be an SQF class or Rust name)');
  assert(/share the stringtable column/.test(bad({ code: 'gsw', native: 'Schwiizertüütsch', english: 'Swiss German', arma: 'German', plural: 'one', script: 'Latn' })), 'two codes on one column passed');
  assert(bad({ code: 'la', native: 'Latina', english: 'Latin', arma: 'Latin', plural: 'one', script: 'Latn' }) === '', 'a valid line was refused');
  // Every declared column of the real registry is one the engine reads.
  for (const l of I18N.registry().values()) assert(I18N.ARMA_TAGS.includes(l.arma), l.code + ' maps to ' + l.arma);
});

t('a language file merges, falls back to English per key, and is held back under the threshold', () => {
  const d = tmpTree({ 'i18n/languages.json': REG(), 'i18n/strings.json': BASE, 'i18n/de.json': { $comment: ['x'], a: 'Beitreten %1', b: 'Hosten', c: 'Verlassen', d: ['Save'], e: 'Laden' } });
  const r = I18N.load({ root: d, draft: false });
  assert(r.problems.length === 0, 'problems: ' + r.problems.map((p) => p.msg).join('; '));
  assert(r.langs.join() === 'en,fr,de', 'shipped: ' + r.langs.join());
  assert(r.src.de.d === 'Save' && r.src.de.a === 'Beitreten %1', 'the untranslated ["Save"] falls back to English');
  assert(r.info.de.complete === 80 && r.info.de.partial && r.info.de.missing.join() === 'd', 'de is 80% and partial');
  assert(r.src['lang.de'] === 'Deutsch', 'the native name comes from the registry');
  fs.writeFileSync(path.join(d, 'i18n', 'de.json'), JSON.stringify({ a: 'Beitreten %1', b: 'Hosten' }));
  const low = I18N.load({ root: d, draft: false });
  assert(!low.langs.includes('de') && low.skipped[0].code === 'de' && low.skipped[0].complete === 40, 'a 40% language is not shipped');
  assert(I18N.load({ root: d, draft: true }).langs.includes('de'), 'EEM_I18N_DRAFT ships it');
});

t('a placeholder set unlike English, a key English lacks and an undeclared file are errors', () => {
  const d = tmpTree({ 'i18n/languages.json': REG(), 'i18n/strings.json': BASE, 'i18n/de.json': { a: 'Beitreten', b: 'Hosten {name}', zz: 'x', c: 'V', d: 'S', e: 'L' }, 'i18n/xx.json': { a: 'x %1' } });
  const msgs = I18N.load({ root: d }).problems.map((p) => p.msg).join('\n');
  assert(/placeholder mismatch on a: en has \[%1\] de has \[\]/.test(msgs), 'dropped %1 not reported');
  assert(/placeholder mismatch on b: en has \[\] de has \[\{name\}\]/.test(msgs), 'added {name} not reported');
  assert(/de\.zz has no English counterpart/.test(msgs), 'extra key not reported');
  assert(/"xx" is not declared/.test(msgs), 'undeclared language not reported');
  let threw = '';
  try { I18N.assertClean(I18N.load({ root: d })); } catch (e) { threw = e.message; }
  assert(/4 translation problem/.test(threw), 'assertClean does not refuse: ' + threw);
  // The original layout keeps its strict rule: a key French lacks is an error, not a fallback.
  const d2 = tmpTree({ 'i18n/languages.json': REG(), 'i18n/strings.json': Object.assign({}, BASE, { fr: { a: 'Rejoindre %1' } }) });
  assert(I18N.load({ root: d2 }).problems.some((p) => /fr \(i18n\/strings.json\) is missing b/.test(p.msg)), 'a gap in fr passed');
});

t('one file per language gives what strings.json gives, and the migration writes it', () => {
  const reg = { languages: REG().languages.map((l) => (l.code === 'en' || l.code === 'fr' ? Object.assign({}, l, { required: true }) : l)) };
  const d = tmpTree({ 'i18n/languages.json': reg, 'i18n/strings.json': BASE, 'i18n/de.json': { a: 'Beitreten %1', b: 'Hosten', c: 'Verlassen', d: ['Save'], e: 'Laden' } });
  const before = I18N.load({ root: d });
  const { migrate } = createRequire(import.meta.url)('./i18n_migrate.cjs');
  assert(migrate(d).join() === 'en,fr' && !fs.existsSync(path.join(d, 'i18n', 'strings.json')), 'migrate did not move en and fr');
  const after = I18N.load({ root: d });
  assert(after.problems.length === 0, 'problems after the move: ' + after.problems.map((p) => p.msg).join('; '));
  const pick = (r) => JSON.stringify([r.langs, r.src.en, r.src.fr, r.src.de, r.src['lang.fr'], r.info.fr.complete, r.info.de.complete]);
  assert(pick(after) === pick(before), 'the split layout loads differently:\n' + pick(before) + '\n' + pick(after));
  // fr stays required in its own file: a gap is an error, not an English fallback.
  fs.writeFileSync(path.join(d, 'i18n', 'fr.json'), JSON.stringify({ a: 'Rejoindre %1', b: 'Héberger', c: 'Quitter', d: 'Sauver' }));
  assert(I18N.load({ root: d }).problems.some((p) => /fr \(i18n\/fr\.json\) is missing e: a required language/.test(p.msg)), 'a gap in fr.json passed');
  // The baseline (required languages only) loads without strings.json too.
  assert(I18N.baseline(() => I18N.load({ root: d, draft: true }).langs.join()) === 'en,fr', 'baseline in the split layout');
});

/** Tag balance of an XML document (no parser in Node core): the first error, or ''. */
function xmlError(x) {
  if (!/^<\?xml [^>]*\?>/.test(x)) return 'no XML declaration';
  const stack = [];
  for (const m of x.replace(/^<\?xml[^>]*\?>/, '').replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(\/?)([A-Za-z_][\w.-]*)([^>]*?)(\/?)>|&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)|</gi)) {
    if (m[0] === '<') return 'a bare <';
    if (m[0] === '&') return 'a bare &';
    if (m[4]) continue;
    if (m[1]) { if (stack.pop() !== m[2]) return 'unbalanced </' + m[2] + '>'; } else stack.push(m[2]);
  }
  return stack.length ? 'unclosed <' + stack.pop() + '>' : '';
}
t('the XML check sees a broken stringtable', () => {
  assert(xmlError('<?xml version="1.0"?><Project><Key ID="a"><English>x</English></Key></Project>') === '', 'a good document fails');
  assert(xmlError('<?xml version="1.0"?><Project><Key ID="a"><English>x</Latin></Key></Project>') !== '', 'a crossed tag passes');
  assert(xmlError('<?xml version="1.0"?><Project><Key><English>a & b</English></Key></Project>') !== '', 'a bare & passes');
});

t('a third language (pseudo-locale qps) reaches every surface, with English for a removed key', () => {
  // A copy of the tree, so the generators write nowhere real. tests/fixtures/i18n/qps.json is the
  // language file; three keys are removed from it to prove the English fallback per surface.
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-qps-'));
  const skip = (p) => /__pycache__|node_modules|[\\/]target[\\/]?/.test(p);
  // version.json: gen_dock reads the addon version (tools/lib/modinfo.cjs).
  for (const rel of ['tools', 'i18n', 'theme', 'addon', 'console', 'assets/font', 'assets/logo/eem-mark.svg', 'assets/texture', 'app-native/src/gen', 'server-rs/src/console_assets.rs', 'version.json']) {
    fs.cpSync(path.join(root, rel), path.join(d, rel), { recursive: true, filter: (p) => !skip(p) });
  }
  const regFile = path.join(d, 'i18n', 'languages.json');
  const reg = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  reg.languages.push({ code: 'qps', native: '[Pséüdö]', english: 'Pseudo-locale', arma: 'Latin', game: false, plural: 'one', script: 'Latn' });
  fs.writeFileSync(regFile, JSON.stringify(reg));
  const en = I18N.readTables(root).en;
  // The fixture lags English: keys English dropped or whose placeholders changed are left out (the
  // loader would refuse them), new English keys simply fall back.
  const qps = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(root, 'tests', 'fixtures', 'i18n', 'qps.json'), 'utf8')))
    .filter(([k, v]) => typeof v === 'string' && k in en && I18N.placeholders(v).join() === I18N.placeholders(en[k]).join()));
  const pick = (prefix) => Object.keys(en).find((k) => k.startsWith(prefix) && !/%|\{/.test(en[k]) && k in qps && !/[<&"]/.test(en[k]));
  const gone = { eden: pick('eden.EEM_'), app: pick('app.'), console: pick('console.') };
  for (const k of Object.values(gone)) { assert(k, 'no key to remove'); delete qps[k]; }
  fs.writeFileSync(path.join(d, 'i18n', 'qps.json'), JSON.stringify(qps));
  const env = Object.assign({}, process.env, { EEM_I18N_DRAFT: '1' });
  const run = (script, ...a) => spawnSync(process.execPath, [path.join(d, 'tools', script), ...a], { cwd: d, env, encoding: 'utf8' });

  // A 40% longer language overflows the dock: the generator stops and names the keys.
  const g0 = run('gen_i18n.cjs');
  assert(g0.status === 1 && /dock label\(s\) too long/.test(g0.stderr) && /\[eden\.[A-Za-z0-9_.]+\]/.test(g0.stderr), 'long labels were not refused with their keys: ' + (g0.stderr || g0.stdout).slice(0, 300));
  const chk = run('i18n_check.cjs', 'qps');
  assert(chk.status === 1 && /ERROR dock: .*\[eden\./.test(chk.stdout) && /qps .* \d+%/.test(chk.stdout),'i18n_check does not report the long labels and the percentage: ' + chk.stdout.slice(0, 300));

  const g1 = run('gen_i18n.cjs', '--no-geometry');
  assert(g1.status === 0, 'gen_i18n failed: ' + g1.stderr);
  const rd = (rel) => fs.readFileSync(path.join(d, rel), 'utf8');
  const sqfQ = (k) => (new RegExp('\\["qps\\.' + k.replace(/\./g, '\\.') + '", "((?:[^"]|"")*)"\\]').exec(rd('addon/functions/fn_tr.sqf')) || [])[1];
  // SQF: listed, translated, English for the removed key.
  assert(/\["qps", "\[Pséüdö\]", "Latin", "one", \d+\]/.test(rd('addon/functions/fn_langList.sqf')), 'fn_langList does not list qps');
  const someDock = Object.keys(qps).find((k) => k.startsWith('dock.') && typeof qps[k] === 'string');
  assert(sqfQ(someDock) === qps[someDock].replace(/"/g, '""'), 'fn_tr.sqf lacks the qps text of ' + someDock);
  // Native app: listed, and it compiles on its own (no cargo: the file is plain constants).
  const rs = rd('app-native/src/gen/i18n.rs');
  assert(/pub const LANGS: &\[&str\] = &\["en", "fr", "qps"\];/.test(rs) && /pub const TABLES: &\[&\[\(&str, &str\)\]\] = &\[EN, FR, QPS\];/.test(rs), 'i18n.rs does not list qps');
  const appQ = new RegExp('\\("' + gone.app.replace(/\./g, '\\.') + '", ("(?:[^"\\\\]|\\\\.)*")\\)', 'g');
  const appRows = [...rs.matchAll(appQ)].map((m) => JSON.parse(m[1].replace(/\\u\{([0-9a-f]+)\}/gi, '\\u$1')));
  assert(appRows.length === 3 && appRows[2] === en[gone.app], 'the removed app key is not English in the qps table: ' + JSON.stringify(appRows));
  const rustc = spawnSync('rustc', ['--version'], { encoding: 'utf8' });
  if (rustc.status === 0) {
    const c = spawnSync('rustc', ['--crate-type', 'lib', '--edition', '2021', '--emit=metadata', '-A', 'dead_code', '-o', path.join(d, 'i18n.rmeta'), path.join(d, 'app-native', 'src', 'gen', 'i18n.rs')], { encoding: 'utf8' });
    assert(c.status === 0, 'the generated i18n.rs does not compile: ' + c.stderr.slice(0, 400));
  } else console.log('       (rustc not found: the Rust table was checked as text only)');
  // Console: picker data, table, and the fallback.
  const cj = rd('console/i18n.js');
  const consoleStrings = new Function(cj + '; return [CONSOLE_STRINGS, CONSOLE_LANGS];')();
  assert(consoleStrings[1].map((x) => x.code).join() === 'en,fr,qps', 'CONSOLE_LANGS: ' + JSON.stringify(consoleStrings[1]));
  assert(consoleStrings[0].qps[gone.console] === en[gone.console], 'the removed console key is not English');
  const gc = run('gen_console.cjs');
  assert(gc.status === 0 && (rd('server-rs/src/console_assets.rs').includes('\\"qps\\"') || rd('server-rs/src/console_assets.rs').includes('"qps"')), 'the console bundle did not regenerate with qps: ' + gc.stderr);
  // Arma stringtable (tools/gen_dock.cjs, unchanged, sees the file through tools/lib/langs.cjs).
  // gen_dock sizes the dock from the required languages only: a 40% longer language (refused above by
  // gen_i18n, shipped here as a draft) leaves the geometry exactly as en + fr give it.
  const gl = run('gen_dock.cjs');
  assert(gl.status === 0, 'gen_dock failed on a draft language: ' + gl.stderr.slice(0, 300));
  assert(rd('addon/functions/fn_dockGeom.sqf') === fs.readFileSync(path.join(root, 'addon', 'functions', 'fn_dockGeom.sqf'), 'utf8'), 'a long draft language changed the dock geometry (it must be sized from en and fr)');
  // The same language at English length (accents kept, padding off) passes the geometry and generates.
  for (const k of Object.keys(qps)) if (typeof qps[k] === 'string') qps[k] = qps[k].replace(/^\[/, '').replace(/ ~+\]$/, '');
  fs.writeFileSync(path.join(d, 'i18n', 'qps.json'), JSON.stringify(qps));
  const g2 = run('gen_i18n.cjs');
  assert(g2.status === 0, 'an English-length language was refused: ' + g2.stderr.slice(0, 300));
  const gd = run('gen_dock.cjs');
  assert(gd.status === 0, 'gen_dock failed: ' + gd.stderr.slice(0, 300));
  const stb = rd('addon/stringtable.xml');
  assert(xmlError(stb) === '', 'stringtable.xml is not well-formed: ' + xmlError(stb));
  const nKeys = (stb.match(/<Key /g) || []).length;
  assert(nKeys > 250 && (stb.match(/<Latin>/g) || []).length === nKeys, 'not one <Latin> per key: ' + nKeys);
  const row = new RegExp('<Key ID="STR_EEM_' + gone.eden.replace(/\./g, '_') + '">[\\s\\S]*?</Key>').exec(stb);
  const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  assert(row && row[0].includes('<Latin>' + xml(en[gone.eden]) + '</Latin>'), 'the removed eden key is not English in the Latin column: ' + (row ? row[0] : 'no row'));
  fs.rmSync(d, { recursive: true, force: true });
});

console.log(`\ni18n: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
