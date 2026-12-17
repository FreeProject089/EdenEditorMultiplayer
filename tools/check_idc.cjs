'use strict';
// Refuse two controls sharing one idc.
//
//   node tools/check_idc.cjs              check addon/config.cpp
//   node tools/check_idc.cjs --selftest   prove a duplicate is reported
//
// A duplicate idc is ambiguous in the engine: displayCtrl returns one of the two.
// Parsing: braces are counted (colour arrays contain `{}`), only a class's direct
// properties are read (a container holds its children's idcs), and a class with
// no `: Base` is still a control (AGENTS.md §4.13).
const fs = require('fs');
const path = require('path');

/** Map idc -> [class names], for the classes inside RscDisplayEEM. */
// The web window RscDisplayEEM is gone. indexOf is a prefix match, so the scan starts at the
// first RscDisplayEEM* dialog (Input, About, Main, Setup) and runs to the end of the file. The dock
// lives earlier, under display3DEN: tools/check_dialog.cjs checks its idcs for duplicates.
function owners(text) {
  const start = text.indexOf('class RscDisplayEEM');
  if (start < 0) throw new Error('RscDisplayEEM not found');
  const dlg = text.slice(start);
  const out = new Map();
  const re = /class\s+(\w+)\s*(?::\s*\w+)?\s*\{/g;
  let m;
  while ((m = re.exec(dlg)) !== null) {
    const open = dlg.indexOf('{', m.index);
    let depth = 0;
    let j = open;
    for (;;) {
      if (dlg[j] === '{') depth += 1;
      else if (dlg[j] === '}') { depth -= 1; if (depth === 0) break; }
      j += 1;
      if (j >= dlg.length) throw new Error(`unbalanced braces in class ${m[1]}`);
    }
    let direct = dlg.slice(open + 1, j);
    for (let k = 0; k < 6; k++) direct = direct.replace(/\{[^{}]*\}/g, '');
    const idc = /\bidc\s*=\s*(\d+)\s*;/.exec(direct);
    if (idc) {
      if (!out.has(idc[1])) out.set(idc[1], []);
      out.get(idc[1]).push(m[1]);
    }
  }
  return out;
}

function report(map) {
  const dupes = [...map.entries()].filter(([, names]) => names.length > 1);
  for (const [idc, names] of dupes) {
    console.log(`  idc ${idc} is declared ${names.length} times: ${names.join(', ')}`);
  }
  console.log(
    dupes.length
      ? `${dupes.length} duplicate idc(s). displayCtrl will return one of them and the other is unreachable.`
      : `idc uniqueness: ${map.size} ids, all distinct`
  );
  return dupes.length;
}

if (process.argv.includes('--selftest')) {
  const good = 'class RscDisplayEEM { class Controls { class A : RscText { idc = 1; colorBackground[] = {0,0,0,1}; }; class B { idc = 2; type = 106; }; }; };';
  const bad = good.replace('idc = 2', 'idc = 1');
  const g = owners(good);
  const b = owners(bad);
  const ok = g.size === 2 && [...b.values()].some((n) => n.length === 2);
  console.log(ok ? 'selftest: a base-less control is counted, and a duplicate is reported' : 'selftest: FAILED');
  process.exit(ok ? 0 : 1);
}

const root = path.join(__dirname, '..');
const text = fs.readFileSync(path.join(root, 'addon', 'config.cpp'), 'utf8');
process.exit(report(owners(text)) ? 1 : 0);
