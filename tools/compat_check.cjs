// What EEM would detect in a mod: node tools/compat_check.cjs <mod folder | addon.pbo | unpacked addon folder> [--json]
// For mod authors and sheet reviewers. Reads the PBOs (never runs anything in them), parses the
// config (binarized config.bin natively, text config.cpp with includes resolved inside the
// addon), and reports per addon: the Eden attributes EEM syncs on its own (tier 1) and which
// of them fall under the code gate, mission attributes, the sheets that apply (the mod's own
// CfgEEMCompat, or an official one from addons/<id>) and their problems, and the resulting status.
// A text config that includes files outside the addon (\a3\...) cannot be followed here; when the
// Arma 3 Tools are installed, their CfgConvert is tried on it (set EEM_CFGCONVERT to its path to
// choose one). The Tools are never bundled with EEM.
// LZSS-compressed PBO entries are listed as unreadable; none of the mods checked so far used it.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const pbo = require('./lib/pbo.cjs');
const rap = require('./lib/rap.cjs');
const cfgtext = require('./lib/cfgtext.cjs');
const sheetLib = require('./lib/compat_sheet.cjs');

const ROOT = path.resolve(__dirname, '..');
const KINDS = ['Object', 'Group', 'Trigger', 'Waypoint', 'Logic', 'Marker'];
const CODE_WORDS = ['init', 'condition', 'statement', 'statements', 'script', 'scripts', 'expression', 'code', 'onplace', 'oncreate', 'onload', 'ontimer', 'oneach'];

/** Same split as fn_isCodeKey / server isCodeKey. */
function isCodeKey(name) {
  let n = String(name);
  if (/^[xa]\./.test(n)) n = n.slice(2);
  if (['onactivation', 'ondeactivation'].includes(n.toLowerCase())) return true;
  const words = n.replace(/([a-z0-9])([A-Z])/g, '$1_$2').split('_').filter(Boolean);
  return words.some((w) => CODE_WORDS.includes(w.toLowerCase()));
}

const child = (node, name) => node && node.entries && node.entries.find((e) => e.kind === 'class' && e.name.toLowerCase() === name.toLowerCase());
const classes = (node) => (node && node.entries ? node.entries.filter((e) => e.kind === 'class') : []);
const val = (node, name) => { const e = node && node.entries && node.entries.find((x) => (x.kind === 'value' || x.kind === 'array') && x.name.toLowerCase() === name.toLowerCase()); return e ? e.value : undefined; };
const at = (node, ...names) => names.reduce((n, k) => child(n, k), node);

/** An attribute class with the fields it inherits from a sibling class of the same Attributes list. */
function resolved(list, a, depth = 0) {
  if (!a || depth > 8 || !a.parent) return a;
  const p = child(list, a.parent);
  if (!p || p === a) return a;
  const base = resolved(list, p, depth + 1);
  const names = new Set(a.entries.filter((e) => e.name).map((e) => e.name.toLowerCase()));
  return { ...a, entries: [...a.entries, ...base.entries.filter((e) => e.name && !names.has(e.name.toLowerCase()) && e.kind !== 'class')] };
}

/** The expression compiles something taken from the value (not a literal {code} block). */
const COMPILES_VALUE = /\bcompile(?:Final)?\b\s*(?!\{)[(_A-Za-z]/;

function findCfgConvert() {
  const env = process.env.EEM_CFGCONVERT;
  if (env && fs.existsSync(env)) return env;
  const bases = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, 'C:/Program Files (x86)', 'C:/Program Files'].filter(Boolean);
  for (const b of bases) {
    const p = path.join(b, 'Steam', 'steamapps', 'common', 'Arma 3 Tools', 'CfgConvert', 'CfgConvert.exe');
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/** Text config through the Arma 3 Tools' CfgConvert, when present. Returns a tree or null. */
function viaCfgConvert(files, cfgName) {
  const exe = findCfgConvert();
  if (!exe) return { tree: null, note: 'CfgConvert (Arma 3 Tools) not found' };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-compat-'));
  try {
    for (const [name, buf] of files) {
      // Entry names come from the PBO: never let one write outside the temporary folder.
      if (!/\.(cpp|hpp|h|inc|sqf)$/i.test(name) || name.split('/').some((s) => s === '..' || s === '' || /[:]/.test(s))) continue;
      const p = path.join(dir, ...name.split('/'));
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, buf);
    }
    const out = path.join(dir, '__eem_out.bin');
    execFileSync(exe, ['-bin', '-dst', out, path.join(dir, ...cfgName.split('/'))], { stdio: 'pipe', timeout: 60000, windowsHide: true });
    return { tree: rap.parse(fs.readFileSync(out)), note: 'read through CfgConvert' };
  } catch (e) {
    return { tree: null, note: 'CfgConvert failed: ' + String(e.message || e).split('\n')[0] };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** One addon: Map name -> Buffer (null when unreadable). */
function readConfig(files, label) {
  const notes = [];
  const pick = (n) => [...files.keys()].find((k) => k.toLowerCase() === n);
  const bin = pick('config.bin');
  if (bin && files.get(bin)) {
    const b = files.get(bin);
    if (rap.isRap(b)) return { tree: rap.parse(b), notes: ['config.bin (binarized)'] };
  }
  const cpp = pick('config.cpp');
  if (!cpp) return { tree: null, notes: [bin ? 'config.bin unreadable (compressed)' : 'no config.cpp or config.bin'] };
  if (!files.get(cpp)) return { tree: null, notes: ['config.cpp unreadable (compressed)'] };
  try {
    const tree = cfgtext.parseConfig(files.get(cpp).toString('utf8'), label + '/config.cpp', (inc) => {
      const rel = inc.replace(/\\/g, '/').replace(/^\//, '');
      const k = [...files.keys()].find((x) => x.toLowerCase() === rel.toLowerCase() || x.toLowerCase().endsWith('/' + rel.toLowerCase()));
      if (!k || !files.get(k)) throw new Error('#include ' + inc + ' is outside the addon');
      return files.get(k).toString('utf8');
    });
    return { tree, notes: ['config.cpp (text)'] };
  } catch (e) {
    notes.push('config.cpp: ' + e.message);
    const r = viaCfgConvert([...files].filter(([, b]) => b), cpp);
    notes.push(r.note);
    return { tree: r.tree, notes };
  }
}

function loadOfficial() {
  try {
    const gen = require('./gen_compat.cjs');
    const r = gen.load(ROOT);
    const m = new Map();
    for (const a of r.addons) m.set(a.sheet.target.toLowerCase(), a);
    return { map: m, reviewed: r.reviewed };
  } catch (e) {
    return { map: new Map(), reviewed: {} };
  }
}

function analyse(tree, official, reviewed) {
  const out = { addons: [], attributes: [], mission: [], sheets: [], functions: 0 };
  for (const c of classes(child(tree, 'CfgPatches'))) {
    out.addons.push({ name: c.name, displayName: val(c, 'name') || '', is3DENMod: val(c, 'is3DENMod') === 1, requiredAddons: val(c, 'requiredAddons') || [] });
  }
  const attr = (kind, a0, list) => {
    const a = resolved(list, a0);
    const prop = val(a, 'property') || val(a, 'data') || '';
    const control = String(val(a, 'control') || '');
    const typeName = String(val(a, 'typeName') || '').toUpperCase();
    const typed = ['NUMBER', 'BOOL'].includes(typeName);
    const code = !typed && (control.toLowerCase().includes('code') || isCodeKey(prop));
    // A sub-category title row stores nothing (vanilla writes data = "AttributeSystemSubcategory").
    const header = prop === 'AttributeSystemSubcategory' || /subcategory/i.test(control);
    const expr = String(val(a, 'expression') || '');
    const compilesValue = !header && COMPILES_VALUE.test(expr);
    return { kind, class: a0.name, property: prop, control, typeName, code, header, compilesValue, defaultValue: val(a, 'defaultValue') };
  };
  for (const k of KINDS) {
    for (const cat of classes(at(tree, 'Cfg3DEN', k, 'AttributeCategories'))) {
      const list = child(cat, 'Attributes');
      for (const a of classes(list)) out.attributes.push(attr(k, a, list));
    }
  }
  // Layer attributes: EEM syncs a layer's path, not its attributes.
  out.layer = [];
  for (const cat of classes(at(tree, 'Cfg3DEN', 'Layer', 'AttributeCategories'))) {
    const list = child(cat, 'Attributes');
    for (const a of classes(list)) out.layer.push(attr('Layer', a, list));
  }
  // Custom connection types: synced like Eden's own links (fn_connKeys keeps any type).
  out.connections = classes(at(tree, 'Cfg3DEN', 'Connections')).map((c) => c.name);
  for (const sec of classes(at(tree, 'Cfg3DEN', 'Mission'))) {
    if (sec.name.toLowerCase() === 'preferences') continue;
    for (const cat of classes(child(sec, 'AttributeCategories'))) {
      const list = child(cat, 'Attributes');
      for (const a of classes(list)) {
        const r = attr('Mission', a, list);
        r.section = sec.name;
        out.mission.push(r);
      }
    }
  }
  for (const tag of classes(child(tree, 'CfgFunctions'))) for (const cat of classes(tag)) out.functions += classes(cat).length;
  for (const s of classes(child(tree, 'CfgEEMCompat'))) {
    const r = sheetLib.check(s, { official: false, reviewed });
    out.sheets.push({ source: 'author or bridge', ...r });
  }
  for (const a of out.addons) {
    const o = official.get(a.name.toLowerCase());
    if (o) out.sheets.push({ source: 'official', file: 'addons/' + o.id + ' (eem_addon_' + o.id + '.pbo)', sheet: o.sheet, errors: [], warnings: o.warnings });
  }
  const best = out.sheets.find((s) => s.source !== 'official' && !s.errors.length) || out.sheets.find((s) => s.source === 'official');
  // A value-compiling attribute is covered when the sheet in use gives it the "code" rule.
  const codeRules = new Set(((best && best.sheet.rules) || []).filter((r) => r[2] === 'code').map((r) => (r[0] + '|' + r[1]).toLowerCase()));
  for (const a of out.attributes) a.codeRule = codeRules.has((a.kind + '|' + a.property).toLowerCase());
  for (const a of out.mission) a.codeRule = codeRules.has(('Mission|' + a.section + '.' + a.property).toLowerCase());
  if (best) out.status = best.sheet.tier === 3 ? 'bridge' : 'sheet (' + best.source + ')';
  else if (out.attributes.length || out.mission.length) out.status = 'auto';
  else if (out.addons.some((a) => a.is3DENMod)) out.status = 'unsupported';
  else out.status = 'no Eden data';
  return out;
}

/** The inputs: [{label, files: Map}] */
function collect(input) {
  const st = fs.statSync(input);
  const units = [];
  const fromPbo = (file) => {
    const p = pbo.open(file);
    const files = new Map();
    const lzss = [];
    for (const e of p.entries) {
      const d = pbo.data(p, e);
      if (d === null) lzss.push(e.name);
      files.set(e.name, d);
    }
    units.push({ label: path.basename(file), prefix: p.props.prefix || '', files, lzss });
  };
  if (st.isFile()) { fromPbo(input); return units; }
  const addons = fs.existsSync(path.join(input, 'addons')) ? path.join(input, 'addons') : input;
  const pbos = fs.readdirSync(addons).filter((f) => f.toLowerCase().endsWith('.pbo')).sort();
  if (pbos.length) { for (const f of pbos) fromPbo(path.join(addons, f)); return units; }
  const files = new Map();
  const walk = (dir, rel) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? rel + '/' + f.name : f.name;
      if (f.isDirectory()) walk(path.join(dir, f.name), r);
      else if (/\.(cpp|hpp|h|inc|bin)$/i.test(f.name)) files.set(r, fs.readFileSync(path.join(dir, f.name)));
    }
  };
  walk(input, '');
  units.push({ label: path.basename(input), prefix: '', files, lzss: [] });
  return units;
}

function check(input) {
  const { map: official, reviewed } = loadOfficial();
  return collect(input).map((u) => {
    const cfg = readConfig(u.files, u.label);
    const r = cfg.tree ? analyse(cfg.tree, official, reviewed) : { addons: [], attributes: [], mission: [], layer: [], connections: [], sheets: [], functions: 0, status: 'config not readable' };
    return { pbo: u.label, prefix: u.prefix, config: cfg.notes, lzss: u.lzss, ...r };
  });
}

function print(results) {
  const lines = [];
  for (const r of results) {
    lines.push(`${r.pbo}${r.prefix ? '  (prefix ' + r.prefix + ')' : ''}`);
    lines.push(`  config: ${r.config.join('; ')}`);
    if (r.lzss.length) lines.push(`  ${r.lzss.length} compressed (LZSS) file(s) not read: ${r.lzss.slice(0, 5).join(', ')}${r.lzss.length > 5 ? ', ...' : ''}`);
    for (const a of r.addons) lines.push(`  addon ${a.name}${a.displayName ? ' "' + a.displayName + '"' : ''}${a.is3DENMod ? ' (is3DENMod)' : ''}`);
    const flags = (a) => `${a.code ? '  [code: only when the session allows init code]' : ''}${a.compilesValue && !a.code ? (a.codeRule ? '  [code rule of the sheet: only when the session allows init code]' : '  [WARNING: its expression compiles part of the value; a sheet "code" rule is needed]') : ''}`;
    const data = (l) => l.filter((a) => !a.header && a.property);
    if (r.attributes.length) {
      const d = data(r.attributes);
      const per = ['Object', 'Group', 'Trigger', 'Waypoint', 'Logic', 'Marker'].map((k) => [k, d.filter((a) => a.kind === k).length]).filter((x) => x[1]).map((x) => x[1] + ' ' + x[0]).join(', ');
      lines.push(`  Eden attributes, synced by EEM on their own (tier 1): ${d.length} (${per}); ${r.attributes.length - d.length} title row(s) or property-less override(s) store nothing`);
      for (const a of r.attributes) lines.push(`    ${a.kind} ${a.header ? '(title row: ' + a.class + ')' : (a.property || '(no property: ' + a.class + ' overrides an inherited attribute)')}  ${a.control}${a.typeName ? ' ' + a.typeName : ''}${flags(a)}`);
    }
    if (r.mission.length) {
      const d = data(r.mission);
      lines.push(`  Mission attributes (tier 1): ${d.length}; ${r.mission.length - d.length} title row(s)`);
      for (const a of r.mission) lines.push(`    ${a.section}.${a.header ? '(title row: ' + a.class + ')' : (a.property || a.class)}  ${a.control}${flags(a)}`);
    }
    if (r.layer && r.layer.length) {
      lines.push(`  Layer attributes, NOT synced (EEM syncs a layer's path only): ${r.layer.length}`);
      for (const a of r.layer) lines.push(`    Layer ${a.property || a.class}  ${a.control}`);
    }
    if (r.connections && r.connections.length) lines.push(`  Custom connection types, synced as links: ${r.connections.join(', ')}`);
    if (r.functions) lines.push(`  CfgFunctions: ${r.functions} function(s)`);
    for (const s of r.sheets) {
      lines.push(`  sheet ${s.sheet.class} (${s.source}${s.file ? ', ' + s.file : ''}) for ${s.sheet.target}: tier ${s.sheet.tier}, role ${s.sheet.role}, code ${s.sheet.carriesCode ? 'yes' : 'no'}, reviewed ${s.sheet.reviewed ? 'yes' : 'no'}`);
      for (const e of s.errors) lines.push(`    error: ${e}`);
      for (const w of s.warnings) lines.push(`    warning: ${w}`);
    }
    lines.push(`  status: ${r.status}`);
    lines.push('');
  }
  return lines.join('\n');
}

function main(argv) {
  const json = argv.includes('--json');
  const input = argv.find((a) => !a.startsWith('--'));
  if (!input) { console.error('usage: node tools/compat_check.cjs <mod folder | addon.pbo | unpacked addon folder> [--json]'); return 2; }
  if (!fs.existsSync(input)) { console.error('not found: ' + input); return 2; }
  const res = check(input);
  console.log(json ? JSON.stringify(res, null, 2) : print(res));
  return res.some((r) => r.sheets.some((s) => s.errors.length)) ? 1 : 0;
}

exports.check = check;
exports.collect = collect;
exports.readConfig = readConfig;
exports.resolved = resolved;
exports.isCodeKey = isCodeKey;
exports.print = print;
if (require.main === module) process.exitCode = main(process.argv.slice(2));
