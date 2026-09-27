// Consistency check: every displayCtrl / idc referenced by the dialog SQF must
// exist in config.cpp's RscDisplayEEM, and every button there must be wired in
// fn_menuOnLoad. Cheap guard against the layout refactor drifting.
const fs = require('fs');

const cfg = fs.readFileSync('addon/config.cpp', 'utf8');
const start = cfg.indexOf('class RscDisplayEEM');
if (start < 0) { console.error('RscDisplayEEM not found'); process.exit(1); }
const dlg = cfg.slice(start);

const idc = new Set();
for (const m of dlg.matchAll(/idc\s*=\s*(\d+)\s*;/g)) idc.add(m[1]);

const sqf = ['fn_menuRefresh.sqf', 'fn_menuOnLoad.sqf']
  .map((f) => fs.readFileSync('addon/functions/' + f, 'utf8')).join('\n');

let bad = 0;
for (const m of sqf.matchAll(/displayCtrl\s+(\d+)/g)) {
  if (!idc.has(m[1])) { console.error('SQF references idc ' + m[1] + ' which config.cpp does NOT define'); bad++; }
}
for (const m of dlg.matchAll(/idc\s*=\s*(4[0-4])\s*;/g)) {
  if (!sqf.includes('displayCtrl ' + m[1])) { console.error('config.cpp defines button idc ' + m[1] + ' but no SQF wires it'); bad++; }
}

// No backslash-quotes anywhere in config.cpp: the Arma config parser treats
// the backslash as a string terminator and the whole addon fails to load.
for (const m of cfg.matchAll(/".*\\".*/g)) {
  console.error('config.cpp line has a \\" escape (breaks addon load): ' + m[0].trim().slice(0, 80));
  bad++;
}

console.log('dialog idc defined: ' + [...idc].sort((a, b) => a - b).join(', '));
console.log(bad === 0 ? 'DIALOG OK' : 'DIALOG PROBLEMS: ' + bad);
process.exit(bad === 0 ? 0 : 1);
