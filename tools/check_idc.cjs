'use strict';
// Refuse two controls sharing one idc.
//
// A duplicate idc is invisible in a screenshot and ambiguous in the engine:
// displayCtrl 100 returns ONE of the two, so localising a label writes it into
// whichever control the engine picked, the other keeps the config default, and
// the two fight over the same handle for the life of the dialog.
//
// The repo had exactly this: EEM_Accent (the lime rule under the title) and
// EEM_AboutT100 (a line of the About tab) both claimed idc 100, and
// fn_menuLocalize writes about.tagline to idc 100. Nothing reported it.
//
// The accent is now 19, a decorative slot nothing else uses, and the accent is
// deliberately OUT of the localisation list - it is a background, and
// tools/i18n.test.mjs would otherwise ask for a label for it.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const text = fs.readFileSync(path.join(root, 'addon', 'config.cpp'), 'utf8');

// Brace counting, not a regex over class bodies: a class body contains `{...}`
// in every colorBackground[] line, so /class X : Y \{[^}]*\}/ stops at the first
// colour and reads the NEXT class's header as this one's idc. That is how this
// file first reported "no duplicate" while one existed.
const owners = new Map();
let i = 0;
while (true) {
  const m = /class\s+(\w+)\s*:\s*(\w+)\s*\{/.exec(text.slice(i));
  if (!m) break;
  const base = i + m.index;
  const open = text.indexOf('{', base);
  let depth = 0;
  let j = open;
  for (;;) {
    if (text[j] === '{') depth += 1;
    else if (text[j] === '}') { depth -= 1; if (depth === 0) break; }
    j += 1;
  }
  const body = text.slice(open, j);
  const idc = /\bidc\s*=\s*(\d+)\s*;/.exec(body);
  if (idc) {
    const name = m[1];
    if (!owners.has(idc[1])) owners.set(idc[1], []);
    owners.get(idc[1]).push(name);
  }
  i = j + 1;
}

const dupes = [...owners.entries()].filter(([, names]) => names.length > 1);
for (const [idc, names] of dupes) {
  console.log(`  idc ${idc} is declared ${names.length} times: ${names.join(', ')}`);
}
console.log(
  dupes.length
    ? `${dupes.length} duplicate idc(s). displayCtrl will return one of them and the other is unreachable.`
    : `idc uniqueness: ${owners.size} ids, all distinct`
);
process.exit(dupes.length ? 1 : 0);
