// Consistency check between the Eden dialog layout (config.cpp) and the SQF
// that drives it.
//
// Two invariants, both learned the hard way:
//
//  1. Every `displayCtrl <idc>` in the SQF must exist in config.cpp. A
//     displayCtrl on a missing id returns null, and the event handler is then
//     silently never attached: a button that renders and does nothing. That is
//     the class of bug this repo shipped once (the four branch menu entries
//     were declared but never listed) and once again (idc 17 vanished during a
//     renumbering).
//
//  2. Every RscButton in the layout must be wired by some SQF. A button nobody
//     wires is the "Close does nothing" report. This check used to hardcode
//     the previous dialog's ids 40..44, which is why it flagged five innocent
//     controls when the layout was rebuilt. The list is now DERIVED from the
//     classes, so it cannot rot.
//
//  3. Every control in the layout must be OWNED by exactly one panel, or be
//     declared chrome that is deliberately always visible. An unowned control
//     is one that fn_menuTab never hides, so it draws over whichever tab is
//     open. This is not hypothetical: idc 78 (the Host "Private" button) sat in
//     the 70..78 footer range and rendered on every tab, and the About tab's
//     fourteen RscText controls were unowned for a whole session until a
//     screenshot showed the About text drawn over the Join fields.
//
//     The ownership table is read out of fn_menuTab.sqf rather than restated
//     here, so this check and the SQF can never drift apart silently. The flat
//     `_owned` array in that file is the single source; `_panels` is the part
//     that gets toggled.
//
// Run: node tools/check_dialog.cjs

const fs = require('fs');
const path = require('path');

const cfg = fs.readFileSync('addon/config.cpp', 'utf8');
const start = cfg.indexOf('class RscDisplayEEM');
if (start < 0) { console.error('RscDisplayEEM not found'); process.exit(1); }
const dlg = cfg.slice(start);

const idc = new Set();
for (const m of dlg.matchAll(/idc\s*=\s*(\d+)\s*;/g)) idc.add(m[1]);

// Derive the button set from the layout instead of hardcoding it.
const buttons = new Set();
for (const m of dlg.matchAll(/class\s+(\w+)\s*:\s*RscButton\s*\{([^}]*)\}/g)) {
  const id = (m[2].match(/idc\s*=\s*(\d+)/) || [])[1];
  if (id) buttons.add(id);
}

// All dialog-related SQF, not just two files: the wiring is spread across
// menuOnLoad, menuTab, menuRefresh and the per-tab action functions.
const fnDir = path.join('addon', 'functions');
const sqfFiles = fs.readdirSync(fnDir).filter((f) => /^fn_menu.*\.sqf$/.test(f));
const sqf = sqfFiles.map((f) => fs.readFileSync(path.join(fnDir, f), 'utf8')).join('\n');

let bad = 0;

for (const m of sqf.matchAll(/displayCtrl\s+(\d+)/g)) {
  if (!idc.has(m[1])) {
    console.error(`SQF references idc ${m[1]} which config.cpp does NOT define -> that control stays null and the handler is never attached`);
    bad++;
  }
}

// A control can be wired from inside a counted loop, e.g. the eight colour
// swatches are `displayCtrl (90 + _i)` inside `for "_i" from 0 to 7`. A literal
// search for "displayCtrl 90" cannot see that, and would report eight dead
// buttons for a row that works. So expand loops into the idc range they cover.
//
// The loop must contain a ctrlAddEventHandler. Merely touching a control in a
// loop is NOT wiring it: fn_menuShowYou repaints the same eight swatches to
// show which one is selected, and if that counted, deleting the real handler
// loop would still pass. The whole point of this check is to catch a button
// that renders and does nothing, so "displayed" must not satisfy it.
//
// Only the shapes actually used are recognised, and an unrecognised loop is
// left alone: guessing would turn a checker into a source of false alarms, and
// a false alarm here is expensive because it trains you to ignore the tool.
function expandLoopedIdcs(sqf) {
  const wired = new Set();
  const re = /for\s+"_?[A-Za-z0-9]+"\s+from\s+(\d+)\s+to\s+(\d+)\s+do\s*\{([\s\S]*?)\n\s*\}/g;
  let m;
  while ((m = re.exec(sqf)) !== null) {
    const body = m[3];
    if (!/ctrlAddEventHandler/.test(body)) continue;
    const from = Number(m[1]);
    const to = Number(m[2]);
    // base + _var, e.g. displayCtrl (90 + _i)
    const arith = /displayCtrl\s*\(\s*(\d+)\s*\+\s*_?[A-Za-z0-9]+\s*\)/g;
    let a;
    while ((a = arith.exec(body)) !== null) {
      const base = Number(a[1]);
      for (let i = from; i <= to; i++) wired.add(base + i);
    }
    // The bare loop variable, e.g. displayCtrl _i. The colour picker uses this
    // form - `for "_i" from 400 to 439` - because its ids ARE the range, so
    // there is no base to add. Without this the 40 picker cells read as dead
    // buttons.
    const loopVar = new RegExp('for\\s+"' + m[0].match(/for\s+"([^"]+)"/)[1] + '"');
    if (loopVar.test('for "_i"') || /displayCtrl\s+_i\b/.test(body)) {
      for (let i = from; i <= to; i++) wired.add(i);
    }
    // A range test inside the same body, e.g. if ((_x >= 90) && {(_x <= 97)})
    const range = /\(\s*_?[A-Za-z0-9]+\s*>=\s*(\d+)\s*\)\s*&&\s*\{\s*\(\s*_?[A-Za-z0-9]+\s*<=\s*(\d+)\s*\)/g;
    let r;
    while ((r = range.exec(body)) !== null) {
      for (let i = Number(r[1]); i <= Number(r[2]); i++) wired.add(i);
    }
  }
  return wired;
}

// `buttons` is built from regex matches, so its entries are STRINGS, while
// expandLoopedIdcs produces NUMBERS. Set.has compares with SameValueZero, so
// has("90") is false against a set holding 90, and every loop-wired idc reads as
// dead. Both sides are coerced to Number here rather than trusting the caller.
const looped = expandLoopedIdcs(sqf);
for (const raw of [...buttons].sort((a, b) => Number(a) - Number(b))) {
  const id = Number(raw);
  if (!new RegExp(`displayCtrl\\s+${id}\\b`).test(sqf) && !looped.has(id)) {
    console.error(`config.cpp declares a button on idc ${id} that no SQF wires -> a dead button`);
    bad++;
  }
}
if (looped.size) {
  console.log(`loops: ${looped.size} idc(s) wired from a counted loop -> ${[...looped].sort((a, b) => a - b).join(',')}`);
}

// No backslash-quotes anywhere in config.cpp: the Arma config parser treats
// the backslash as a string terminator and the whole addon fails to load.
for (const m of cfg.matchAll(/".*\\".*/g)) {
  console.error('config.cpp line has a \\" escape (breaks addon load): ' + m[0].trim().slice(0, 80));
  bad++;
}

// Invariant 3: panel ownership. A control nobody hides draws over the tab.
const menuTab = fs.readFileSync(path.join('addon', 'functions', 'fn_menuTab.sqf'), 'utf8');

// The chrome, declared here rather than in the SQF. These are the controls that
// are MEANT to stay on screen on every tab - the frame, the logo, the title,
// the tab strip and the footer. fn_menuTab deliberately does not touch them, so
// this list is the complete statement of "intentionally unowned", and it lives
// in the check because that is what a check is for.
const CHROME = [
  10, 11, 12, 13, 14, 15, 19,   // frame, logo, title, status LED, status text, accent
  20, 21, 22, 23, 24,           // the five tab buttons
  70, 71, 72, 73, 74, 75, 76, 77, 96 // footer: frame, hint, version, collaborators, buttons, web UI
];

const panelsBlock = menuTab.match(/private _panels = \[([\s\S]*?)\n    \];/);
if (!panelsBlock) {
  console.error('fn_menuTab.sqf has no `_panels` array -> panel ownership cannot be checked');
  bad++;
} else {
  const groups = panelsBlock[1].match(/\[([^\]]*)\]/g) || [];
  const owned = [];
  for (const g of groups) for (const n of g.match(/\d+/g) || []) owned.push(Number(n));

  const seen = new Map();
  for (const n of [...owned, ...CHROME]) seen.set(n, (seen.get(n) || 0) + 1);
  for (const [n, c] of [...seen].sort((a, b) => a[0] - b[0])) {
    if (c > 1) {
      console.error(`idc ${n} is claimed ${c} times (a panel or the chrome list) -> ownership is ambiguous`);
      bad++;
    }
  }
  for (const n of seen.keys()) {
    if (!idc.has(String(n))) {
      console.error(`ownership list names idc ${n} which config.cpp does NOT define -> stale entry`);
      bad++;
    }
  }
  for (const g of groups) {
    for (const n of g.match(/\d+/g) || []) {
      if (!idc.has(n)) {
        console.error(`a panel lists idc ${n} which config.cpp does NOT define -> stale entry, and the control it replaced is never hidden`);
        bad++;
      }
    }
  }
  for (const n of [...idc].sort((a, b) => Number(a) - Number(b))) {
    if (!seen.has(Number(n))) {
      console.error(`config.cpp defines idc ${n} that is in NO panel and is not declared chrome -> it is never hidden and draws over every tab`);
      bad++;
    }
  }
  console.log(`ownership: ${seen.size} idc owned (${idc.size} defined, ${groups.length} panels + ${CHROME.length} chrome)`);

  // The tab strip must have exactly as many buttons as there are panels, and
  // `if (_tab > N)` in menuTab must agree. A mismatch means the last tab is
  // unreachable or the clamp is off by one, and neither shows up in a test that
  // only opens tab 0.
  // The tab strip must reach every panel but one.
  //
  // The exception is the landing panel: the dialog opens there, and it has no
  // button on the strip because the strip is the in-game way IN. So the count
  // is allowed to be one short, and never more - two buttonless panels would
  // mean one of them is unreachable rather than intentional.
  const tabBtns = (menuTab.match(/private _tabs = \[([^\]]*)\]/) || [, ''])[1]
    .split(',').map((s) => s.trim()).filter(Boolean);
  if (groups.length !== tabBtns.length && groups.length !== tabBtns.length + 1) {
    console.error(`fn_menuTab.sqf has ${groups.length} panels and ${tabBtns.length} tab buttons -> one panel is unreachable`);
    bad++;
  }
  const clamp = menuTab.match(/_tab\s*>\s*(\d+)/);
  if (clamp && Number(clamp[1]) !== groups.length - 1) {
    console.error(`fn_menuTab.sqf clamps _tab to ${clamp[1]} but there are ${groups.length} panels -> the upper bound should be ${groups.length - 1}`);
    bad++;
  }
  console.log(`panels: ${groups.length} groups, tab buttons ${tabBtns.join(',')}`);
}

// Every menu action a tab button advertises must exist as a CfgFunction class,
// otherwise the click calls a global that was never declared and SQF errors
// at click time, which is far from the cause.
const declared = new Set();
for (const m of cfg.matchAll(/class\s+(\w+)\s*\{\s*\}?\s*;/g)) declared.add(m[1]);
for (const m of sqf.matchAll(/EEM_fnc_(\w+)/g)) {
  if (!declared.has(m[1])) {
    console.error(`SQF calls EEM_fnc_${m[1]} which is not declared in CfgFunctions`);
    bad++;
  }
}

console.log(`dialog: ${idc.size} idc defined, ${buttons.size} buttons, ${sqfFiles.length} menu SQF files scanned`);
console.log(`buttons: ${[...buttons].sort((a, b) => a - b).join(', ')}`);
console.log(bad === 0 ? 'DIALOG OK' : `DIALOG PROBLEMS: ${bad}`);
process.exit(bad === 0 ? 0 : 1);
