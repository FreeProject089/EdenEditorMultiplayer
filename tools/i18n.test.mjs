import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

// The translations must not drift from the strings, from each other, or from the
// call sites. Three ways that goes wrong, all of them silent:
//
//   * a key is used in SQF but absent from the table -> the player sees the raw
//     key, or nothing;
//   * a key exists in English and not in French -> the same, for one language
//     only, so it is invisible unless you happen to be French;
//   * a translation reorders or drops a %1 -> format[] raises, or worse, prints
//     the wrong value into the right slot.
//
// The placeholder check compares SETS, so "%1 %2" and "%2 %1" compare equal and
// reordering is allowed, while a missing placeholder is not. Comparing the raw
// strings would have rejected a perfectly good reordering; comparing only the
// count would have accepted "%1 %1".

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
  // "%2 %1" is fine and idiomatic in French. "%1" alone is a bug. Checking only
  // the count would let a dropped-and-doubled pair through; comparing sets does
  // not, because a repeat is not in the set twice.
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
const SNAP = new Map([[sqfPath, fs.readFileSync(sqfPath, 'utf8')], [jsPath, fs.readFileSync(jsPath, 'utf8')]]);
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
  // The worklist, mechanically. A call to a key that does not exist renders the
  // key itself to the player, which looks like a bug in the localisation rather
  // than a missing entry, so this is the check that keeps them honest.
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
  // The autotest's own EEM-AT lines are excluded on purpose: they are read out
  // of a log by whoever debugs the engine, and translating them would make the
  // log harder to grep.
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
    if (k.startsWith('$')) continue;
    assert(js.includes(JSON.stringify(v).slice(1, -1).slice(0, 12)), `i18n.js does not carry ${k}`);
  }
});

const addonDir = path.join(root, 'addon');

t('no key in the table is dead', () => {
  // A key nothing reads is not free: it is a second place to update when the
  // wording changes, and it inflates a coverage number as if it were live. The
  // dialog redesign removed the developer-tool buttons and left 32 of them
  // behind, describing controls that no longer exist.
  const haystack = [];
  for (const d of fs.readdirSync(addonDir)) {
    const p = path.join(addonDir, d);
    if (!fs.statSync(p).isDirectory()) continue;
    for (const f of fs.readdirSync(p).filter((x) => x.endsWith('.sqf') && x !== 'fn_tr.sqf')) {
      haystack.push(fs.readFileSync(path.join(p, f), 'utf8'));
    }
  }
    haystack.push(fs.readFileSync(path.join(addonDir, 'config.cpp'), 'utf8'));
    // The launcher reads its launcher.* keys from the browser, so its UI sources
    // are consumers too. Without them every launcher key reads as dead.
    const uiDir = path.join(root, 'launcher', 'src', 'ui');
    for (const f of fs.readdirSync(uiDir).filter((x) => /\.(js|html)$/.test(x))) {
      haystack.push(fs.readFileSync(path.join(uiDir, f), 'utf8'));
    }
    // Keys consumed by another CHECK rather than by the addon. tools.addon is
    // the version label and tools/version.test.mjs asserts its exact wording, so
    // deleting it fails that test while this one calls it dead. Two checks
    // disagreeing about a key is a hole in both, so the consumer is named here
    // instead of the key being deleted to satisfy the cheaper one.
    const BY_TESTS = new Set(['tools.addon']);
    const blob = haystack.join('\n');
    // Keys built at runtime, `t('launcher.doc.' + n)`: the literal prefix is the
    // reference. Derived from the sources, not listed, so a removed call site
    // makes its keys dead again.
    const prefixes = [...blob.matchAll(/t\(\s*'([a-z]+(?:\.[A-Za-z]+)*\.)'\s*\+/g)].map((m) => m[1]);
    const dead = Object.keys(tables.en).filter((k) => !k.startsWith('$') && !BY_TESTS.has(k) && !blob.includes(k)
      && !prefixes.some((p) => k.startsWith(p)));
    assert(dead.length === 0, `${dead.length} key(s) defined but never referenced: ${dead.slice(0, 10).join(', ')}`);
});

t('every idc in fn_menuLocalize exists in the config', () => {
  // Same shape as the dead-key check, for the other direction. fn_menuLocalize
  // listed 14 ids whose controls had been removed during the redesign; each one
  // resolved to null and each one wrote a line to the log on every dialog open.
  const loc = fs.readFileSync(path.join(root, 'addon', 'functions', 'fn_menuLocalize.sqf'), 'utf8');
  const cfg = fs.readFileSync(path.join(addonDir, 'config.cpp'), 'utf8');
  const defined = new Set([...cfg.matchAll(/idc\s*=\s*(\d+);/g)].map((m) => m[1]));
  const refs = [...loc.matchAll(/\[\s*(\d+)\s*,\s*"/g)].map((m) => m[1]);
  // The floor was `> 20`, written when the dialog had five panels and the table
  // held 74 entries. The dialog is now one screen, so three is the correct
  // number and a floor of 21 fails a correct file - a stale assertion is as
  // wrong as a stale idc, and it is the same kind of thing: a number somebody
  // typed rather than a fact somebody derived.
  //
  // The meaningful floor is one, and the real check is the one below: every idc
  // in the table must exist, and every key it names must be in strings.json.
  assert(refs.length >= 1, `the label table is empty - the dialog would render in English only: ${refs.length} entries`);
  const missing = [...new Set(refs)].filter((r) => !defined.has(r));
  assert(missing.length === 0, `fn_menuLocalize targets idc(s) config.cpp does not define: ${missing.join(', ')}`);
});

t('fn_tr is registered so the engine can resolve it', () => {
  const cfg = fs.readFileSync(path.join(root, 'addon', 'config.cpp'), 'utf8');
  assert(/class\s+tr\s*\{\s*\};/.test(cfg), 'addon/config.cpp does not declare `class tr {};`, so EEM_fnc_tr will not resolve');
});

t('the language default reads Arma and cannot miss every key', () => {
  // `language` returns an ISO code, and a table lookup is case sensitive: "FR"
  // would miss every string and fall back to English without any visible error.
  const pre = fs.readFileSync(path.join(root, 'addon', 'functions', 'fn_preInit.sqf'), 'utf8');
  assert(/toLower/.test(pre), 'fn_preInit.sqf does not lowercase the language code it reads from `language`');
  assert(/"EEM_lang"/.test(pre), 'fn_preInit.sqf never sets EEM_lang');
});

console.log(`\ni18n: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
