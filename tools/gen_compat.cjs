// Official EEM addons: node tools/gen_compat.cjs [--check] [--stage <dir>]
// Inputs: addons/<id>/addon.json, addons/<id>/sheet.hpp, optional addons/<id>/functions/fn_*.sqf.
// Outputs:
//   addon/functions/fn_compatReviewed.sqf   the functions EEM's maintainers have read (the union of
//                                           the addons' "reviewed" lists), for the default policy
//   build/addons-index.json                 every official addon, for the app and the site
//   build/compat-index.json                 the same file under the name the site build and the
//                                           native app already read (tools/site_pages/build.cjs,
//                                           app-native/src/core/compat.rs); the list is "mods"
//   site/data/addons.json                   the same file, committed with the site
// --stage <dir> writes one folder per addon, eem_addon_<id>/ ($PBOPREFIX$, config.cpp,
// functions/), which tools/pack_pbo.py packs into eem_addon_<id>.pbo next to eem.pbo.
// --check writes nothing and fails when an addon has an error or a committed output is stale.
// Callers: tools/check.bat (--check), tools/pack_pbo.py (--stage, on every PBO build), and
// tools/compat_check.cjs / compat_lint.cjs / compat_manifest.cjs, which require load().
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const cfgtext = require('./lib/cfgtext.cjs');
const sheetLib = require('./lib/compat_sheet.cjs');

const ROOT = path.resolve(__dirname, '..');
const OUT_SQF = path.join(ROOT, 'addon', 'functions', 'fn_compatReviewed.sqf');
const OUT_INDEX = path.join(ROOT, 'build', 'addons-index.json');
const OUT_COMPAT = path.join(ROOT, 'build', 'compat-index.json');
const OUT_SITE = path.join(ROOT, 'site', 'data', 'addons.json');
// Fields an official sheet takes from addon.json; sheet.hpp must not set them.
const INJECTED = ['id', 'version', 'name', 'target', 'workshopId', 'url', 'role'];
// Engine version of EEM's own CfgPatches (addon/config.cpp).
const REQUIRED_VERSION = '2.22';

const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';

/** sheet.hpp text with the addon.json fields written at the top of its class, or null. */
function withMeta(src, meta) {
  const m = /^class\s+([A-Za-z0-9_]+)\s*\{/m.exec(src);
  const end = src.lastIndexOf('};');
  if (!m || end < m.index) return null;
  const head = src.slice(0, m.index).trimEnd();
  const body = src.slice(m.index + m[0].length, end).replace(/^\n+/, '').trimEnd();
  const inject = INJECTED.map((k) => `    ${k} = ${q(meta[k] === undefined ? '' : meta[k])};`).join('\n');
  return { name: m[1], classText: (head ? head + '\n' : '') + `class ${m[1]} {\n${inject}\n${body ? body + '\n' : ''}};` };
}

/** Reads and checks every official addon. Returns { addons: [...], errors: [] }. */
function load(root = ROOT) {
  const dir = path.join(root, 'addons');
  const errors = [];
  const addons = [];
  const ids = fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : [];
  const metas = [];
  for (const id of ids) {
    const where = 'addons/' + id;
    const jf = path.join(dir, id, 'addon.json');
    const sf = path.join(dir, id, 'sheet.hpp');
    if (!fs.existsSync(jf)) { errors.push(`${where}: no addon.json`); continue; }
    if (!fs.existsSync(sf)) { errors.push(`${where}: no sheet.hpp`); continue; }
    let meta;
    try { meta = JSON.parse(fs.readFileSync(jf, 'utf8')); } catch (e) { errors.push(`${where}/addon.json: ${e.message}`); continue; }
    for (const e of sheetLib.checkAddonJson(meta, id)) errors.push(`${where}/addon.json: ${e}`);
    metas.push({ id, meta, sf, dir: path.join(dir, id) });
  }
  const reviewed = sheetLib.reviewedMap(metas.map((m) => m.meta));
  const targets = new Map();
  const classes = new Map();
  for (const { id, meta, sf, dir: adir } of metas) {
    const where = 'addons/' + id;
    const src = fs.readFileSync(sf, 'utf8').replace(/\r\n/g, '\n');
    if (/^\s*#/m.test(src)) { errors.push(`${where}/sheet.hpp: preprocessor directives are not allowed`); continue; }
    if (src.includes('\\"')) errors.push(`${where}/sheet.hpp: \\" is not an escape in a config; write the quote twice`);
    let tree;
    try { tree = cfgtext.parseConfig(src, where + '/sheet.hpp', () => { throw new Error('#include'); }); } catch (e) { errors.push(`${where}/sheet.hpp: ${e.message}`); continue; }
    const top = tree.entries.filter((e) => e.kind === 'class');
    if (top.length !== 1 || tree.entries.length !== 1) { errors.push(`${where}/sheet.hpp: exactly one class`); continue; }
    for (const e of top[0].entries) if (e.name && INJECTED.includes(e.name)) errors.push(`${where}/sheet.hpp: "${e.name}" comes from addon.json, remove it here`);
    const built = withMeta(src, meta);
    if (!built) { errors.push(`${where}/sheet.hpp: cannot find the class body`); continue; }
    const classText = built.classText;
    const m = [null, built.name];
    const full = cfgtext.parseConfig(classText, where).entries[0];
    const r = sheetLib.check(full, { official: true, reviewed });
    for (const e of r.errors) errors.push(`${where}: ${e}`);
    // The addon's own SQF: functions/fn_<name>.sqf, called EEM_addon_<id>_fnc_<name>.
    const fdir = path.join(adir, 'functions');
    const fns = fs.existsSync(fdir) ? fs.readdirSync(fdir).sort() : [];
    const own = [];
    for (const f of fns) {
      const fm = /^fn_([A-Za-z][A-Za-z0-9_]{0,40})\.sqf$/.exec(f);
      if (!fm) { errors.push(`${where}/functions/${f}: only fn_<name>.sqf files belong here`); continue; }
      const txt = fs.readFileSync(path.join(fdir, f), 'utf8');
      if (txt.includes('\\"')) errors.push(`${where}/functions/${f}: \\" is not an escape in SQF`);
      if (/\bcompile\b|\bcall\s+compile|\bexecVM\b|\bpreprocessFile/.test(txt.replace(/\/\/.*$/gm, ''))) errors.push(`${where}/functions/${f}: an official addon never compiles or loads code`);
      own.push(fm[1]);
    }
    const prefix = `EEM_addon_${id}_fnc_`;
    for (const f of r.sheet.functions) {
      if (f.toLowerCase().startsWith('eem_addon_') && !(f.startsWith(prefix) && own.includes(f.slice(prefix.length)))) errors.push(`${where}: ${f} is not a function of this addon (functions/fn_${f.slice(prefix.length)}.sqf)`);
    }
    for (const n of own) if (!r.sheet.functions.includes(prefix + n) && !(meta.reviewed || []).includes(prefix + n)) errors.push(`${where}/functions/fn_${n}.sqf: not used by the sheet and not listed in "reviewed"`);
    if (r.sheet.target !== meta.target) errors.push(`${where}: target mismatch`);
    const tk = String(meta.target).toLowerCase();
    if (targets.has(tk)) errors.push(`${where}: a second official addon for ${meta.target} (${targets.get(tk)})`);
    targets.set(tk, id);
    if (classes.has(m[1].toLowerCase())) errors.push(`${where}: sheet class ${m[1]} already used by ${classes.get(m[1].toLowerCase())}`);
    classes.set(m[1].toLowerCase(), id);
    addons.push({ id, meta, classText, sheet: r.sheet, warnings: r.warnings, functions: own, dir: adir });
  }
  // Locals the mod code that official sheets call assigns (addons/<id>/manifest.json "assigns").
  const locals = new Set();
  for (const { id } of metas) {
    const mf = path.join(dir, id, 'manifest.json');
    if (!fs.existsSync(mf)) continue;
    let man;
    try { man = JSON.parse(fs.readFileSync(mf, 'utf8')); } catch (e) { errors.push(`addons/${id}/manifest.json: ${e.message}`); continue; }
    for (const n of man.assigns || []) {
      if (typeof n === 'string' && /^_[a-z0-9_]{1,63}$/.test(n)) locals.add(n); else errors.push(`addons/${id}/manifest.json: assigns entry ${JSON.stringify(n)} is not a local name`);
    }
  }
  if (locals.size > 2000) errors.push('more than 2000 mod locals to isolate');
  return { addons, errors, reviewed, locals: [...locals].sort() };
}

/** config.cpp of one addon PBO. */
function addonConfig(a) {
  const id = a.id;
  const m = a.meta;
  const lines = [
    `// GENERATED by tools/gen_compat.cjs from addons/${id}, do not edit by hand.`,
    'class CfgPatches {',
    `    class EEM_addon_${id} {`,
    `        name = ${q('EEM addon: ' + m.name)};`,
    `        author = ${q(m.authors.join(', '))};`,
    `        url = ${q(m.source)};`,
    `        requiredVersion = ${REQUIRED_VERSION};`,
    `        requiredAddons[] = {"EEM", ${q(m.target)}};`,
    // A missing requiredAddons entry skips this addon instead of failing the game's load
    // (the form 3den Enhanced ships for its optional ace_arsenal_shortcut addon).
    '        skipWhenMissingDependencies = 1;',
    '        units[] = {};',
    '        weapons[] = {};',
    `        versionStr = ${q(m.version)};`,
    '    };',
    '};',
  ];
  if (a.functions.length) {
    lines.push('class CfgFunctions {', `    class EEM_addon_${id} {`, '        class bridge {', `            file = "\\eem_addon_${id}\\functions";`);
    for (const f of a.functions) lines.push(`            class ${f} {};`);
    lines.push('        };', '    };', '};');
  }
  lines.push('class CfgEEMCompatOfficial {');
  for (const l of a.classText.split('\n')) lines.push(l.length ? '    ' + l : '');
  lines.push('};', '');
  return lines.join('\n');
}

/** Writes eem_addon_<id>/ folders under dir. Returns their paths. */
function stage(addons, dir) {
  const out = [];
  fs.mkdirSync(dir, { recursive: true });
  for (const a of addons) {
    const d = path.join(dir, 'eem_addon_' + a.id);
    fs.rmSync(d, { recursive: true, force: true });
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, '$PBOPREFIX$'), 'eem_addon_' + a.id + '\n');
    fs.writeFileSync(path.join(d, 'config.cpp'), addonConfig(a));
    if (a.functions.length) {
      fs.mkdirSync(path.join(d, 'functions'));
      for (const f of a.functions) fs.copyFileSync(path.join(a.dir, 'functions', 'fn_' + f + '.sqf'), path.join(d, 'functions', 'fn_' + f + '.sqf'));
    }
    out.push(d);
  }
  return out;
}

function reviewedSqf(reviewed, locals = []) {
  const keys = Object.keys(reviewed).filter((k) => reviewed[k].length).sort();
  const rows = keys.map((k) => `        ["${k}", [${reviewed[k].map((f) => `"${f.toLowerCase()}"`).join(', ')}]]`);
  const names = locals.map((n) => `"${n}"`);
  const nameRows = [];
  for (let i = 0; i < names.length; i += 12) nameRows.push('            ' + names.slice(i, i + 12).join(', '));
  return [
    '    // GENERATED from addons/*/addon.json ("reviewed") and addons/*/manifest.json ("assigns") by',
    '    // tools/gen_compat.cjs, do not edit by hand.',
    "    // Mod functions an EEM maintainer has read; the default mod-code policy (fn_compatAllowed)",
    '    // runs a sheet only when every function it names is listed here for its target.',
    '    //   call EEM_fnc_compatReviewed  ->  HashMap target(lower) -> [function(lower), ...]',
    '    // Side effect: EEM_compatIsolate, the code fn_compatCall calls mod code through:',
    '    //   [args, code] call EEM_compatIsolate. SQF "call" is dynamically scoped: a mod function',
    '    //   that assigns a local without "private" writes into the nearest calling scope that has',
    '    //   that name. Declaring every local the called mods assign private here stops it at this',
    "    //   scope, so no local of EEM's calling functions can be overwritten.",
    '    missionNamespace setVariable ["EEM_compatIsolate", {',
    ...(names.length ? ['        private [', nameRows.join(',\n'), '        ];'] :['        // no mod code is called by an official sheet']),
    '        (_this select 0) call (_this select 1)',
    '    }];',
    '    createHashMapFromArray [',
    rows.join(',\n'),
    '    ]',
    '',
  ].join('\n');
}

function indexJson(addons) {
  const mods = addons.map(({ id, meta, sheet }) => ({
    id, name: meta.name, version: meta.version, authors: meta.authors, target: meta.target,
    workshopId: meta.workshopId, steamUrl: meta.url, source: meta.source, ...(meta.modSource ? { modSource: meta.modSource } : {}), role: meta.role, tier: sheet.tier,
    status: meta.status || 'supported', notes: meta.notes || { en: '', fr: '' }, minEem: meta.minEem,
    carriesCode: sheet.carriesCode, pbo: 'eem_addon_' + id + '.pbo',
  }));
  return JSON.stringify({ format: 2, generator: 'tools/gen_compat.cjs', official: true, mods }, null, 2) + '\n';
}

function main(argv) {
  const check = argv.includes('--check');
  const si = argv.indexOf('--stage');
  const { addons, errors, reviewed, locals } = load();
  for (const a of addons) for (const w of a.warnings) console.log(`warning: addons/${a.id}: ${w}`);
  if (errors.length) { for (const e of errors) console.error('error: ' + e); return 1; }
  if (si >= 0) {
    const dir = argv[si + 1];
    if (!dir) { console.error('--stage needs a folder'); return 2; }
    const ds = stage(addons, path.resolve(dir));
    console.log(`gen_compat: staged ${ds.length} official addon(s) in ${dir}`);
    return 0;
  }
  const nextSqf = reviewedSqf(reviewed, locals);
  const nextIndex = indexJson(addons);
  const cfg = fs.readFileSync(path.join(ROOT, 'addon', 'config.cpp'), 'utf8');
  // EEM's own config only declares the class. Every official sheet arrives inside its own
  // eem_addon_<id>.pbo (addonConfig above), never typed into eem.pbo.
  const cfgOk = /^class CfgEEMCompatOfficial \{\};$/m.test(cfg) && !/class CfgEEMCompatOfficial\s*\{\s*class/.test(cfg);
  if (check) {
    const stale = [];
    if (!cfgOk) stale.push('addon/config.cpp must hold only an empty "class CfgEEMCompatOfficial {};"');
    if (!fs.existsSync(OUT_SQF) || fs.readFileSync(OUT_SQF, 'utf8').replace(/\r\n/g, '\n') !== nextSqf) stale.push('addon/functions/fn_compatReviewed.sqf');
    if (!fs.existsSync(OUT_SITE) || fs.readFileSync(OUT_SITE, 'utf8').replace(/\r\n/g, '\n') !== nextIndex) stale.push('site/data/addons.json');
    if (stale.length) { console.error('stale, run node tools/gen_compat.cjs: ' + stale.join(', ')); return 1; }
    console.log(`gen_compat --check: ${addons.length} official addon(s) up to date`);
    return 0;
  }
  if (!cfgOk) { console.error('addon/config.cpp must hold only an empty "class CfgEEMCompatOfficial {};"'); return 1; }
  fs.writeFileSync(OUT_SQF, nextSqf);
  for (const f of [OUT_INDEX, OUT_COMPAT, OUT_SITE]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, nextIndex); }
  console.log(`gen_compat: ${addons.length} official addon(s) -> fn_compatReviewed.sqf, build/addons-index.json, build/compat-index.json, site/data/addons.json`);
  return 0;
}

exports.load = load;
exports.withMeta = withMeta;
exports.INJECTED = INJECTED;
exports.addonConfig = addonConfig;
exports.stage = stage;
exports.reviewedSqf = reviewedSqf;
exports.indexJson = indexJson;
if (require.main === module) process.exitCode = main(process.argv.slice(2));
