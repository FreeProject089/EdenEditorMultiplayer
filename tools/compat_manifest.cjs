// Manifest of a mod an official addon is written for: node tools/compat_manifest.cjs [id ...] [--mod <folder>] [--check]
// Reads the installed mod's PBOs (never runs anything in them) and writes addons/<id>/manifest.json:
// the mod version, its CfgPatches classes, every Eden attribute name it defines, and every function
// name it defines (CfgFunctions as TAG_fnc_name, and the TAG_fnc_name globals its scripts assign,
// for mods that define functions in a CBA XEH init). tests/compat_manifest.test.ts checks without
// the mod that each sheet only names what the manifest lists, so a mod update that renames an
// attribute or a function shows up as a failing test once the manifest is refreshed.
//   no id: every addon under addons/. The mod folder defaults to the Steam Workshop copy
//   (EEM_WORKSHOP, else C:/Program Files (x86)/Steam/steamapps/workshop/content/107410/<workshopId>).
//   --check: writes nothing; fails when the installed mod no longer matches the stored manifest
//   (an addon whose mod is not installed is skipped with a line).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const chk = require('./compat_check.cjs');
const gen = require('./gen_compat.cjs');

const ROOT = path.resolve(__dirname, '..');
const KINDS = ['Object', 'Group', 'Trigger', 'Waypoint', 'Logic', 'Marker'];
const FN_GLOBAL = /^[ \t]*([A-Za-z][A-Za-z0-9_]*?_fnc_[A-Za-z0-9_]+)[ \t]*=[ \t]*(?:compileFinal[ \t]*)?\{/gm;

const child = (node, name) => node && node.entries && node.entries.find((e) => e.kind === 'class' && e.name.toLowerCase() === name.toLowerCase());
const classes = (node) => (node && node.entries ? node.entries.filter((e) => e.kind === 'class') : []);
const val = (node, name) => { const e = node && node.entries && node.entries.find((x) => (x.kind === 'value' || x.kind === 'array') && x.name.toLowerCase() === name.toLowerCase()); return e ? e.value : undefined; };
const at = (node, ...names) => names.reduce((n, k) => child(n, k), node);

/** Local names a script assigns ("_name = ..."), private or not: an over-approximation of the
 *  names it could write into its caller's scope (SQF "call" is dynamically scoped). Comments and
 *  string literals are removed first; _x and _this are never assigned by a caller. */
function assignedLocals(text) {
  const t = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/"(?:[^"]|"")*"/g, '""').replace(/'[^']*'/g, "''");
  const out = new Set();
  for (const m of t.matchAll(/(?:^|[;{}(\s])(_[A-Za-z0-9_]+)\s*=(?!=)/g)) {
    const n = m[1].toLowerCase();
    if (n !== '_x' && n !== '_this' && n.length <= 64) out.add(n);
  }
  return out;
}

/** True when the addon's sheet or reviewed list calls code of the mod (not only its own). */
function callsModCode(meta) {
  const own = 'eem_addon_' + String(meta.id).toLowerCase() + '_fnc_';
  return (meta.reviewed || []).some((f) => !String(f).toLowerCase().startsWith(own));
}

/** Functions a CBA-style XEH_PREP.hpp compiles: PREP(name) in a PBO whose prefix is
 *  <dir>/<mod>/addons/<component> defines <mod>_<component>_fnc_<name> (CBA's FUNC macro). */
function prepFunctions(prefix, text) {
  const parts = String(prefix || '').split(/[\\/]/).filter(Boolean);
  if (parts.length < 3 || parts[parts.length - 2].toLowerCase() !== 'addons') return [];
  const tag = parts[parts.length - 3] + '_' + parts[parts.length - 1];
  const t = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  return [...t.matchAll(/\bPREP\(\s*([A-Za-z0-9_]+)\s*\)/g)].map((m) => tag + '_fnc_' + m[1]);
}

function workshopDir(id) {
  const base = process.env.EEM_WORKSHOP || 'C:/Program Files (x86)/Steam/steamapps/workshop/content/107410';
  return path.join(base, String(id));
}

function modVersion(dir) {
  const vt = path.join(dir, 'version.txt');
  if (fs.existsSync(vt)) return fs.readFileSync(vt, 'utf8').trim().slice(0, 40);
  const meta = path.join(dir, 'meta.cpp');
  if (fs.existsSync(meta)) {
    const m = /timestamp\s*=\s*(\d+)/.exec(fs.readFileSync(meta, 'utf8'));
    if (m) return 'workshop timestamp ' + m[1];
  }
  return 'unknown';
}

/** Name of an attribute as EEM reads it: property, else data, else the class name. */
function attrName(list, a) {
  const r = chk.resolved(list, a);
  const p = val(r, 'property') || val(r, 'data') || '';
  const header = p === 'AttributeSystemSubcategory' || /subcategory/i.test(String(val(r, 'control') || ''));
  return header ? '' : (p || '');
}

/** Builds the manifest object of a mod folder. */
function build(dir, meta) {
  const units = chk.collect(dir);
  const attributes = {};
  const functions = new Set();
  const cfgPatches = [];
  const pbos = [];
  const assigns = new Set();
  const wantAssigns = callsModCode(meta);
  const add = (k, n) => { if (!n) return; (attributes[k] = attributes[k] || new Set()).add(n); };
  for (const u of units) {
    const cfg = chk.readConfig(u.files, u.label);
    const bin = [...u.files.keys()].find((k) => k.toLowerCase() === 'config.bin');
    pbos.push({ file: u.label, prefix: u.prefix, config: bin && u.files.get(bin) ? crypto.createHash('sha256').update(u.files.get(bin)).digest('hex').slice(0, 16) : '' });
    for (const [name, buf] of u.files) {
      if (buf && /(^|[\\/])XEH_PREP\.hpp$/i.test(name)) for (const f of prepFunctions(u.prefix, buf.toString('utf8'))) functions.add(f);
      if (!buf || !/\.sqf$/i.test(name)) continue;
      for (const m of buf.toString('utf8').matchAll(FN_GLOBAL)) functions.add(m[1]);
      if (wantAssigns) for (const n of assignedLocals(buf.toString('utf8'))) assigns.add(n);
    }
    const tree = cfg.tree;
    if (!tree) continue;
    for (const c of classes(child(tree, 'CfgPatches'))) cfgPatches.push(c.name);
    for (const k of KINDS) {
      for (const cat of classes(at(tree, 'Cfg3DEN', k, 'AttributeCategories'))) {
        const list = child(cat, 'Attributes');
        for (const a of classes(list)) add(k, attrName(list, a));
      }
    }
    for (const sec of classes(at(tree, 'Cfg3DEN', 'Mission'))) {
      if (sec.name.toLowerCase() === 'preferences') continue;
      for (const cat of classes(child(sec, 'AttributeCategories'))) {
        const list = child(cat, 'Attributes');
        for (const a of classes(list)) add('Mission', attrName(list, a) ? sec.name + '.' + attrName(list, a) : '');
      }
    }
    // Modules with old-style Arguments: Eden shows each as the Logic attribute <Class>_<argument>.
    for (const v of classes(child(tree, 'CfgVehicles'))) for (const arg of classes(child(v, 'Arguments'))) add('Logic', v.name + '_' + arg.name);
    for (const tag of classes(child(tree, 'CfgFunctions'))) {
      const t = String(val(tag, 'tag') || tag.name);
      for (const cat of classes(tag)) for (const f of classes(cat)) functions.add(t + '_fnc_' + f.name);
    }
  }
  const out = {};
  for (const k of Object.keys(attributes).sort()) out[k] = [...attributes[k]].sort((a, b) => a.localeCompare(b));
  return {
    format: 1,
    generator: 'tools/compat_manifest.cjs',
    mod: meta.name,
    workshopId: meta.workshopId,
    modVersion: modVersion(dir),
    pbos: pbos.sort((a, b) => a.file.localeCompare(b.file)),
    cfgPatches: cfgPatches.sort(),
    attributes: out,
    functions: [...functions].sort((a, b) => a.localeCompare(b)),
    // Only for a mod whose code EEM calls: fn_compatCall declares these private around the call.
    assigns: [...assigns].sort(),
  };
}

/** What an addon names that its manifest does not list. Returns error strings. */
function verify(addon, manifest) {
  const errors = [];
  const sheet = addon.sheet;
  const lc = (s) => String(s).toLowerCase();
  const have = new Set();
  for (const k of Object.keys(manifest.attributes || {})) for (const n of manifest.attributes[k]) have.add(lc(k + '|' + n));
  const fns = new Set((manifest.functions || []).map(lc));
  const patches = new Set((manifest.cfgPatches || []).map(lc));
  if (!patches.has(lc(sheet.target))) errors.push(`target ${sheet.target} is not a CfgPatches class of the mod`);
  const named = [];
  for (const a of sheet.attributes) named.push(['attributes', a[0], a[1]]);
  for (const a of sheet.neverSend) named.push(['neverSend', a[0], a[1]]);
  for (const r of sheet.rules) named.push(['rules', r[0], r[1]]);
  for (const r of sheet.refresh) named.push(['refresh', r[0], r[1]]);
  const watch = new Set((sheet.missionWatch || []).map((w) => lc('Mission|' + w[0] + '.' + w[1])));
  for (const [field, k, p] of named) {
    const key = lc(k + '|' + p);
    if (!have.has(key) && !watch.has(key)) errors.push(`${field}: ${k} ${p} is not an attribute of the mod (manifest ${manifest.modVersion})`);
  }
  const own = 'eem_addon_' + lc(addon.id) + '_fnc_';
  const called = new Set(sheet.functions);
  for (const f of (addon.meta.reviewed || [])) called.add(f);
  // Mod functions the addon's own SQF calls by name.
  for (const f of addon.functions || []) {
    const txt = fs.readFileSync(path.join(addon.dir, 'functions', 'fn_' + f + '.sqf'), 'utf8').replace(/\/\/.*$/gm, '');
    for (const m of txt.matchAll(/"([A-Za-z][A-Za-z0-9_]*?_fnc_[A-Za-z0-9_]+)"/g)) if (!/^EEM_fnc_/i.test(m[1])) called.add(m[1]);
  }
  for (const f of called) {
    if (lc(f).startsWith(own)) continue;
    if (!fns.has(lc(f))) errors.push(`function ${f} is not defined by the mod (manifest ${manifest.modVersion})`);
  }
  return errors;
}

function manifestPath(id) { return path.join(ROOT, 'addons', id, 'manifest.json'); }

function main(argv) {
  const check = argv.includes('--check');
  const mi = argv.indexOf('--mod');
  const modArg = mi >= 0 ? argv[mi + 1] : null;
  const ids = argv.filter((a, i) => !a.startsWith('--') && !(mi >= 0 && i === mi + 1));
  const { addons, errors } = gen.load(ROOT);
  if (errors.length) { for (const e of errors) console.error('error: ' + e); return 1; }
  const pick = ids.length ? addons.filter((a) => ids.includes(a.id)) : addons;
  if (ids.length && pick.length !== ids.length) { console.error('unknown addon id among: ' + ids.join(', ')); return 2; }
  if (modArg && pick.length !== 1) { console.error('--mod needs exactly one addon id'); return 2; }
  let bad = 0;
  for (const a of pick) {
    const dir = modArg || workshopDir(a.meta.workshopId);
    if (!fs.existsSync(dir)) { console.log(`${a.id}: mod not installed at ${dir}, skipped`); continue; }
    const m = build(dir, a.meta);
    const text = JSON.stringify(m, null, 1) + '\n';
    const errs = verify(a, m);
    for (const e of errs) console.error(`${a.id}: ${e}`);
    if (errs.length) bad += 1;
    if (check) {
      const cur = fs.existsSync(manifestPath(a.id)) ? fs.readFileSync(manifestPath(a.id), 'utf8').replace(/\r\n/g, '\n') : '';
      if (cur !== text) { console.error(`${a.id}: the installed mod (${m.modVersion}) differs from addons/${a.id}/manifest.json; run node tools/compat_manifest.cjs ${a.id} and review the sheet`); bad += 1; }
      else console.log(`${a.id}: manifest current (${m.modVersion})`);
    } else {
      fs.writeFileSync(manifestPath(a.id), text);
      console.log(`${a.id}: addons/${a.id}/manifest.json written (${m.modVersion}, ${Object.values(m.attributes).reduce((n, l) => n + l.length, 0)} attribute(s), ${m.functions.length} function(s))`);
    }
  }
  return bad ? 1 : 0;
}

exports.build = build;
exports.verify = verify;
exports.manifestPath = manifestPath;
exports.assignedLocals = assignedLocals;
exports.prepFunctions = prepFunctions;
if (require.main === module) process.exitCode = main(process.argv.slice(2));
