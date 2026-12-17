'use strict';
// The UI languages of EEM and the one loader of their translations, shared by tools/gen_i18n.cjs
// (fn_tr, fn_langList, launcher, native app, console), tools/gen_dock.cjs (addon/stringtable.xml),
// tools/dock_geometry.cjs and tools/i18n_check.cjs.
//
// Two layouts are read, and may be mixed:
//   i18n/strings.json     tables "en", "fr" and native names "lang.en", "lang.fr" (the original layout)
//   i18n/<code>.json      one language per file: { "key": "text" }; a value that is an array
//                         (["English text"], written by tools/i18n_new.cjs) is not translated yet
// English is the reference and must be complete. The language list itself is i18n/languages.json.
//
// Fallback, the same for every surface: a key a <code>.json file lacks is filled with the English
// text here, at generation time, so the stringtable, the native app and the run-time tables all
// show English for it. A language under MIN_COMPLETE percent is not shipped (EEM_I18N_DRAFT=1
// ships it anyway, for a translator testing a draft).
const fs = require('node:fs');
const path = require('node:path');

const REPO = path.resolve(__dirname, '..', '..');
// The stringtable columns Arma 3 reads: dta/languageList.bin of the game, in its order.
const ARMA_TAGS = ['English', 'Czech', 'French', 'German', 'Italian', 'Japanese', 'Korean', 'Polish', 'Portuguese', 'Russian', 'Spanish', 'Turkish',
  'Chinese', 'Chinesesimp', 'Hungarian', 'Bulgarian', 'Ukrainian', 'Slovak', 'Latin', 'Dutch', 'Finnish', 'Swedish', 'Norwegian', 'Danish'];
const PLURALS = ['one', 'fr', 'none'];
// Scripts the bundled or default fonts cover on every surface (Arma's UI fonts, egui's defaults, Segoe UI).
const BASIC_SCRIPTS = ['Latn', 'Cyrl', 'Grek'];
const MIN_COMPLETE = 80;
const CODE = /^[a-z]{2,3}$/;
// True only inside baseline(): load() then sees the required languages and nothing else.
let stringsOnly = false;

/** Runs fn with the required languages only (en, fr): the layout they alone give, the baseline a
 *  new language's labels are measured against (tools/dock_geometry.cjs). */
function baseline(fn) {
  const was = stringsOnly;
  stringsOnly = true;
  try { return fn(); } finally { stringsOnly = was; }
}

/** Placeholders of a string as a sorted set: %1..%9 and {name}. */
function placeholders(s) {
  return [...new Set(String(s).match(/%\d|\{[A-Za-z_][A-Za-z0-9_]*\}/g) || [])].sort();
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch (e) { throw new Error(`langs: ${path.relative(REPO, file) || file} is not valid JSON: ${e.message}`); }
}

/** i18n/languages.json, checked: unknown Arma column, bad code or plural rule, duplicates all refuse. */
function registry(root) {
  const file = path.join(root || REPO, 'i18n', 'languages.json');
  const list = readJson(fs.existsSync(file) ? file : path.join(REPO, 'i18n', 'languages.json')).languages;
  if (!Array.isArray(list)) throw new Error('langs: i18n/languages.json has no "languages" list');
  const out = new Map();
  for (const l of list) {
    const where = `i18n/languages.json ${JSON.stringify(l && l.code)}`;
    if (!l || !CODE.test(l.code || '')) throw new Error(`langs: ${where}: code must be 2 or 3 lowercase letters`);
    if (out.has(l.code)) throw new Error(`langs: ${where} is declared twice`);
    if (!ARMA_TAGS.includes(l.arma)) throw new Error(`langs: ${where}: arma "${l.arma}" is not an Arma stringtable language (${ARMA_TAGS.join(', ')})`);
    if (!PLURALS.includes(l.plural)) throw new Error(`langs: ${where}: plural must be one of ${PLURALS.join(', ')}`);
    for (const f of ['native', 'english', 'script']) if (typeof l[f] !== 'string' || !l[f]) throw new Error(`langs: ${where}: "${f}" is missing`);
    out.set(l.code, { code: l.code, native: l.native, english: l.english, arma: l.arma, game: l.game === true, plural: l.plural, script: l.script, required: l.required === true });
  }
  for (const [c, l] of out) if ([...out.values()].some((o) => o !== l && o.arma === l.arma)) throw new Error(`langs: ${c} and another code share the stringtable column ${l.arma}`);
  return out;
}

/** The per-language files of a root: { code: path } for every i18n/<code>.json. */
function splitFiles(root) {
  const dir = path.join(root || REPO, 'i18n');
  const out = {};
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).sort()) {
    const m = /^([a-z]{2,3})\.json$/.exec(f);
    if (m) out[m[1]] = path.join(dir, f);
  }
  return out;
}

/** The raw tables of both layouts, unchecked: { code: { key: text } }, English first. For readers that
 *  only look a key up (docs_check, tests); generators use load(). */
function readTables(root) {
  const r = root || REPO;
  const legacy = path.join(r, 'i18n', 'strings.json');
  const out = {};
  if (fs.existsSync(legacy)) {
    const s = readJson(legacy);
    for (const [k, v] of Object.entries(s)) if (CODE.test(k) && v && typeof v === 'object') out[k] = v;
  }
  for (const [code, file] of Object.entries(splitFiles(r))) {
    if (out[code]) continue;
    out[code] = Object.fromEntries(Object.entries(readJson(file)).filter(([k, v]) => !k.startsWith('$') && typeof v === 'string'));
  }
  return out;
}

/**
 * Every language with translations, checked against English.
 *   { src, langs, info, skipped, problems, registry }
 * src       strings.json's shape for every shipped language: src[code] (complete, English-filled)
 *           and src["lang." + code]
 * langs     shipped codes, English first, then strings.json order, then the files in registry order
 * info      code -> { native, english, arma, game, plural, script, file, complete (0..100),
 *           missing [keys], partial }
 * skipped   [{ code, complete }]: under MIN_COMPLETE, not shipped
 * problems  [{ code, key, msg }]: placeholder mismatch, key English has not, non-string value,
 *           undeclared language. A generator refuses to run while there is one.
 */
function load(opts) {
  const o = opts || {};
  const root = o.root || REPO;
  const draft = o.draft !== undefined ? !!o.draft : process.env.EEM_I18N_DRAFT === '1';
  const reg = registry(root);
  const legacyPath = path.join(root, 'i18n', 'strings.json');
  const src = fs.existsSync(legacyPath) ? readJson(legacyPath) : {};
  const problems = [];
  const info = {};
  const skipped = [];
  const declared = (code, where) => {
    if (reg.has(code)) return true;
    problems.push({ code, key: '', msg: `${where}: "${code}" is not declared in i18n/languages.json (one line: code, native, english, arma, plural, script)` });
    return false;
  };
  const legacy = Object.keys(src).filter((k) => CODE.test(k) && src[k] && typeof src[k] === 'object' && (!stringsOnly || (reg.has(k) && reg.get(k).required)));
  const files = Object.fromEntries(Object.entries(splitFiles(root)).filter(([c]) => !stringsOnly || (reg.has(c) && reg.get(c).required)));
  if (!legacy.includes('en') && files.en) { src.en = {}; }
  if (files.en) {
    if (legacy.includes('en')) problems.push({ code: 'en', key: '', msg: 'English is in both i18n/strings.json and i18n/en.json' });
    else Object.assign(src.en, Object.fromEntries(Object.entries(readJson(files.en)).filter(([k]) => !k.startsWith('$'))));
  }
  if (!src.en || typeof src.en !== 'object') throw new Error('langs: no English table (i18n/strings.json "en" or i18n/en.json)');
  const enKeys = Object.keys(src.en).filter((k) => !k.startsWith('$'));
  for (const k of enKeys) if (typeof src.en[k] !== 'string' || src.en[k] === '') problems.push({ code: 'en', key: k, msg: `en.${k} is empty or not a string` });
  const enPh = new Map(enKeys.map((k) => [k, placeholders(src.en[k]).join(',')]));

  /** Checks one table against English; returns the translated keys. */
  function audit(code, table) {
    const done = [];
    for (const [k, v] of Object.entries(table)) {
      if (k.startsWith('$')) continue;
      if (!enPh.has(k)) { problems.push({ code, key: k, msg: `${code}.${k} has no English counterpart (renamed or removed key?)` }); continue; }
      if (Array.isArray(v) || v === '') continue;
      if (typeof v !== 'string') { problems.push({ code, key: k, msg: `${code}.${k} is not a string` }); continue; }
      const got = placeholders(v).join(',');
      if (got !== enPh.get(k)) problems.push({ code, key: k, msg: `placeholder mismatch on ${k}: en has [${enPh.get(k)}] ${code} has [${got}]` });
      done.push(k);
    }
    return done;
  }
  const meta = (code, file, done) => {
    const have = new Set(done);
    const missing = enKeys.filter((k) => !have.has(k));
    const complete = enKeys.length ? Math.floor((100 * (enKeys.length - missing.length)) / enKeys.length) : 100;
    const r = reg.get(code) || { native: src['lang.' + code] || code, english: code, arma: '', game: false, plural: 'one', script: 'Latn' };
    return Object.assign({ code }, r, { native: (typeof src['lang.' + code] === 'string' && src['lang.' + code]) || r.native, file, complete, missing, partial: missing.length > 0 });
  };

  const langs = [];
  for (const code of legacy) {
    if (!declared(code, 'i18n/strings.json')) continue;
    if (code === 'en') { info.en = meta('en', 'i18n/strings.json', enKeys); continue; }
    const done = audit(code, src[code]);
    info[code] = meta(code, 'i18n/strings.json', done);
    // A table of strings.json stays strict, as before the split: a gap is an error, not English.
    for (const k of info[code].missing) problems.push({ code, key: k, msg: `${code} (i18n/strings.json) is missing ${k}` });
    if (files[code]) problems.push({ code, key: '', msg: `${code} is in both i18n/strings.json and i18n/${code}.json` });
  }
  if (files.en) info.en = meta('en', 'i18n/en.json', enKeys);
  langs.push('en');
  for (const code of legacy) if (code !== 'en' && info[code]) langs.push(code);
  const order = [...reg.keys()];
  const extra = Object.keys(files).filter((c) => c !== 'en' && !legacy.includes(c)).sort((a, b) => (order.indexOf(a) + 1 || 1e9) - (order.indexOf(b) + 1 || 1e9));
  for (const code of extra) {
    const rel = `i18n/${code}.json`;
    if (!declared(code, rel)) continue;
    const table = readJson(files[code]);
    const done = audit(code, table);
    info[code] = meta(code, rel, done);
    if (info[code].required) for (const k of info[code].missing) problems.push({ code, key: k, msg: `${code} (${rel}) is missing ${k}: a required language is complete` });
    if (info[code].complete < MIN_COMPLETE && !draft) { skipped.push({ code, complete: info[code].complete }); continue; }
    const filled = {};
    for (const k of enKeys) filled[k] = done.includes(k) ? table[k] : src.en[k];
    src[code] = filled;
    src['lang.' + code] = info[code].native;
    langs.push(code);
  }
  if (legacy[0] && legacy[0] !== 'en') problems.push({ code: 'en', key: '', msg: 'the English table must come first in i18n/strings.json' });
  for (const code of langs) if (typeof src['lang.' + code] !== 'string' || !src['lang.' + code]) src['lang.' + code] = info[code].native;
  return { src, langs, info, skipped, problems, registry: reg };
}

/** Throws with every problem listed, one per line. */
function assertClean(r, who) {
  if (!r.problems.length) return r;
  throw new Error(`${who || 'langs'}: ${r.problems.length} translation problem(s):\n  ` + r.problems.map((p) => p.msg).join('\n  '));
}

// code -> { game: stringtable column, plural } for every declared language (tools/gen_dock.cjs reads .game).
const ARMA = Object.fromEntries([...registry().values()].map((l) => [l.code, { game: l.arma, plural: l.plural }]));

/**
 * The shipped languages of a parsed i18n/strings.json, English first. The per-language files of the
 * same tree are merged into `src` in place (tables filled with English, "lang.xx" names), so a
 * caller that indexes src[code] sees every shipped language without reading the files itself.
 */
function shipped(src, opts) {
  const r = assertClean(load(opts), 'langs');
  for (const code of r.langs) {
    if (!src[code]) src[code] = r.src[code];
    if (typeof src['lang.' + code] !== 'string' || !src['lang.' + code]) src['lang.' + code] = r.src['lang.' + code];
  }
  for (const code of r.langs) if (!ARMA[code]) ARMA[code] = { game: r.info[code].arma, plural: r.info[code].plural };
  return r.langs;
}

module.exports = { ARMA, ARMA_TAGS, PLURALS, BASIC_SCRIPTS, MIN_COMPLETE, placeholders, registry, splitFiles, readTables, load, assertClean, shipped, baseline };
