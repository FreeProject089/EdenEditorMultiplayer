'use strict';
// The unsynced detector's fixed reason list (addon/functions/fn_unsyncedReasons.sqf): every reason
// has its why / what-to-do text in every shipped language, every reason has a caller that records
// it, every recording call names a reason of the list, and the new functions are wired.
// Module boundary: without an import statement tsc treats this file as a global script.
import type { Stats } from 'fs';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const fnDir = path.join(root, 'addon', 'functions');
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const read = (f: string): string => fs.readFileSync(path.join(fnDir, f), 'utf8');
// Every SQF file of the addon, the autotest folder (functions/at) included, as paths under fnDir.
const fnFiles: string[] = [...fs.readdirSync(fnDir).filter((f: string) => f.endsWith('.sqf')), ...fs.readdirSync(path.join(fnDir, 'at')).filter((f: string) => f.endsWith('.sqf')).map((f: string) => 'at/' + f)];

const table = strip(read('fn_unsyncedReasons.sqf'));
const rows = [...table.matchAll(/\["([a-z_]+)", \["(unsynced\.why\.[a-z_]+)", "(unsynced\.do\.[a-z_]+)", "([A-Za-z]+)", "(local|remote|info)"\]\]/g)];
assert.ok(rows.length >= 15, 'fn_unsyncedReasons.sqf: reason rows not found (' + rows.length + '); the pattern no longer matches the file');
const ids = rows.map((m) => m[1]);
assert.strictEqual(new Set(ids).size, ids.length, 'a reason id is listed twice');

// 1. Translated: both keys of every reason exist, non-empty, in every language of strings.json.
const strings = JSON.parse(fs.readFileSync(path.join(root, 'i18n', 'strings.json'), 'utf8'));
const langs = Object.keys(strings).filter((k) => !k.startsWith('$') && !k.startsWith('lang.'));
assert.ok(langs.includes('en') && langs.includes('fr'), 'strings.json has no en / fr table');
const untranslated: string[] = [];
for (const m of rows) {
  for (const key of [m[2], m[3]]) {
    for (const l of langs) {
      const v = strings[l][key];
      if (typeof v !== 'string' || v.trim() === '') untranslated.push(`${l}.${key}`);
      // BIS_fnc_3DENNotification draws structured text (fn_notify): no markup characters.
      else if (/[<&]/.test(v)) untranslated.push(`${l}.${key} (contains < or &)`);
    }
  }
}
assert.deepStrictEqual(untranslated, [], 'reason texts missing: ' + untranslated.join(', '));
for (const l of langs) assert.ok(typeof strings[l]['unsynced.note'] === 'string' && /%1/.test(strings[l]['unsynced.note']), `${l}.unsynced.note missing or without %1`);

// 2. Every reason has a caller: its id appears as a string literal in an SQF file other than the
//    table and the autotest. The sheet reasons are produced in fn_unsyncedSeen from fn_compatRule's text.
const others: string[] = [];
for (const f of fnFiles) {
  if (f === 'fn_unsyncedReasons.sqf' || f === 'at/fn_atUnsynced.sqf' || f === 'fn_tr.sqf') continue;
  others.push(strip(read(f)));
}
const blob = others.join('\n');
const noCaller = ids.filter((id) => !blob.includes(`"${id}"`));
assert.deepStrictEqual(noCaller, [], 'reasons nothing records: ' + noCaller.join(', '));

// 3. Every literal reason passed to fn_unsyncedNote / the "refused" mode of fn_unsyncedRemote is in the list.
const unknown: string[] = [];
// Line by line: a pattern spanning lines backtracks for minutes on the generated fn_tr.sqf.
for (const f of fnFiles) {
  if (f === 'at/fn_atUnsynced.sqf' || f === 'fn_tr.sqf') continue;
  for (const line of strip(read(f)).split(/\r?\n/)) {
    if (line.includes('call EEM_fnc_unsyncedNote')) {
      const m = /\[\s*[^,\[\]]+,\s*[^,\[\]]+,\s*"([a-z_]+)"/.exec(line);
      if (m && !ids.includes(m[1])) unknown.push(`${f}: ${m[1]}`);
    }
    if (line.includes('["refused",')) for (const m of line.matchAll(/"(remote_[a-z_]+)"/g)) if (!ids.includes(m[1])) unknown.push(`${f}: ${m[1]}`);
  }
}
assert.deepStrictEqual(unknown, [], 'reasons recorded but not in the list: ' + unknown.join(', '));

// 4. Wiring: the pump step, the read hooks, CfgFunctions and the autotest.
const pump = strip(read('fn_pump.sqf'));
assert.ok(pump.includes('call EEM_fnc_unsyncedTick;'), 'fn_pump.sqf does not call EEM_fnc_unsyncedTick');
assert.ok(strip(read('fn_genCapture.sqf')).includes('EEM_fnc_unsyncedSeen'), 'fn_genCapture.sqf does not feed the detector');
assert.ok(strip(read('fn_captureMission.sqf')).includes('EEM_fnc_unsyncedSeen'), 'fn_captureMission.sqf does not feed the detector');
assert.ok(strip(read('fn_genRead.sqf')).includes('"EEM_genDrops"'), 'fn_genRead.sqf no longer publishes what it holds back');
assert.ok(strip(read('fn_missionAttrSnap.sqf')).includes('"EEM_missionDrops"'), 'fn_missionAttrSnap.sqf no longer publishes what it holds back');
assert.ok(strip(read('at/fn_atCoverage.sqf')).includes('EEM_fnc_atUnsynced'), 'fn_atCoverage.sqf does not run the unsynced autotest');
const cfg = fs.readFileSync(path.join(root, 'addon', 'config.cpp'), 'utf8');
for (const f of fnFiles.filter((x: string) => /^fn_(unsynced\w+|atUnsynced)\.sqf$/.test(path.basename(x)))) {
  const n = path.basename(f).slice(3, -4);
  assert.ok(new RegExp(`class ${n} \\{\\};`).test(cfg), `config.cpp does not declare ${n}`);
}

// 5. The report line carries counts only (no names, values or paths).
const rp = strip(read('fn_reportProblem.sqf'));
assert.ok(/\["summary"\] call EEM_fnc_unsyncedList/.test(rp), 'fn_reportProblem.sqf does not add the unsynced summary');

console.log('PASS unsynced_reasons.test.ts: ' + ids.length + ' reasons translated in ' + langs.length + ' languages, each with a caller');
