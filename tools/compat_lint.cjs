// Checks compatibility sheets: node tools/compat_lint.cjs [file.hpp|config.cpp|addon.json|folder ...]
// With no argument: every official addon in addons/ (the rules of tools/gen_compat.cjs).
// With files: the classes of their CfgEEMCompat (a mod author's or a bridge mod's sheet), or the
// file's single top-level class when it has no CfgEEMCompat. An addon.json, or a folder holding
// one, is checked against the addon.json rules (its id must be the folder's name). Exit 1 on any error.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const cfgtext = require('./lib/cfgtext.cjs');
const sheetLib = require('./lib/compat_sheet.cjs');
const gen = require('./gen_compat.cjs');

const ROOT = path.resolve(__dirname, '..');

function lintFile(file) {
  const errors = [];
  const warnings = [];
  const sheets = [];
  const src = fs.readFileSync(file, 'utf8');
  let tree;
  try {
    tree = cfgtext.parseConfig(src, file, (inc) => {
      const p = path.resolve(path.dirname(file), inc.replace(/\\/g, '/'));
      if (!fs.existsSync(p)) throw new Error(`#include ${inc}: not found next to the file`);
      return fs.readFileSync(p, 'utf8');
    });
  } catch (e) {
    return { errors: [`${file}: ${e.message}`], warnings, sheets };
  }
  const reviewed = gen.load(ROOT).reviewed;
  const root = tree.entries.find((e) => e.kind === 'class' && e.name.toLowerCase() === 'cfgeemcompat');
  if (tree.entries.some((e) => e.kind === 'class' && e.name.toLowerCase() === 'cfgeemcompatofficial')) {
    errors.push(`${file}: CfgEEMCompatOfficial belongs to EEM; a mod declares its sheet in CfgEEMCompat`);
  }
  const classes = root ? root.entries.filter((e) => e.kind === 'class') : tree.entries.filter((e) => e.kind === 'class');
  if (!root && classes.length !== 1) errors.push(`${file}: no CfgEEMCompat class and not a single sheet class`);
  for (const c of (root || classes.length === 1 ? classes : [])) {
    const r = sheetLib.check(c, { official: false, reviewed });
    for (const e of r.errors) errors.push(`${file}: ${c.name}: ${e}`);
    for (const w of r.warnings) warnings.push(`${file}: ${c.name}: ${w}`);
    if (r.sheet.carriesCode && !r.sheet.reviewed) warnings.push(`${file}: ${c.name}: calls ${r.sheet.functions.join(', ')}, not in EEM's reviewed list; a session with the default policy will not run them`);
    sheets.push(r.sheet);
  }
  return { errors, warnings, sheets };
}

function lintAddonJson(file) {
  const folder = path.basename(path.dirname(path.resolve(file)));
  let j;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return [`${file}: ${e.message}`]; }
  return sheetLib.checkAddonJson(j, folder).map((e) => `${file}: ${e}`);
}

function main(argv) {
  const files = argv.filter((a) => !a.startsWith('--'));
  let errors = [];
  let warnings = [];
  let n = 0;
  if (files.length === 0) {
    const r = gen.load();
    errors = r.errors;
    for (const a of r.addons) for (const w of a.warnings) warnings.push(`addons/${a.id}: ${w}`);
    n = r.addons.length;
  } else {
    for (let f of files) {
      if (fs.existsSync(f) && fs.statSync(f).isDirectory()) {
        const j = path.join(f, 'addon.json');
        if (!fs.existsSync(j)) { errors.push(`${f}: no addon.json`); continue; }
        const je = lintAddonJson(j);
        errors = errors.concat(je);
        n++;
        const sh = path.join(f, 'sheet.hpp');
        if (je.length || !fs.existsSync(sh)) continue;
        // An addon folder: the sheet takes its id, name, target... from addon.json, as in the build.
        const built = gen.withMeta(fs.readFileSync(sh, 'utf8').replace(/\r\n/g, '\n'), JSON.parse(fs.readFileSync(j, 'utf8')));
        if (!built) { errors.push(`${sh}: cannot find the class body`); continue; }
        let c;
        try { c = cfgtext.parseConfig(built.classText, sh).entries[0]; } catch (e) { errors.push(`${sh}: ${e.message}`); continue; }
        const r = sheetLib.check(c, { official: false, reviewed: gen.load(ROOT).reviewed });
        for (const e of r.errors) errors.push(`${sh}: ${e}`);
        for (const w of r.warnings) warnings.push(`${sh}: ${w}`);
        continue;
      } else if (path.basename(f).toLowerCase() === 'addon.json') {
        errors = errors.concat(lintAddonJson(f));
        n++;
        continue;
      }
      const r = lintFile(f);
      errors = errors.concat(r.errors);
      warnings = warnings.concat(r.warnings);
      n += r.sheets.length;
    }
  }
  for (const w of warnings) console.log('warning: ' + w);
  for (const e of errors) console.error('error: ' + e);
  if (errors.length) { console.error(`compat_lint: ${errors.length} error(s)`); return 1; }
  console.log(`compat_lint: ${n} sheet(s) OK`);
  return 0;
}

exports.lintFile = lintFile;
if (require.main === module) process.exitCode = main(process.argv.slice(2));
