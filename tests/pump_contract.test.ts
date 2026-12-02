'use strict';
// The frame pump is the only caller of the capture, poll and drain steps. Dropping one of those
// calls compiles, loads and silently stops the sync (0.4.9 lost captureTick that way), so the
// call list is pinned here, and every addon function must have at least one caller.
// Module boundary: without an import statement tsc treats this file as a global script.
import type { Stats } from 'fs';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'addon');
const fnDir = path.join(root, 'functions');
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const pump = strip(fs.readFileSync(path.join(fnDir, 'fn_pump.sqf'), 'utf8'));
const required = ['captureTick', 'missionPoll', 'netPollTick', 'drainInbox', 'syncWatch', 'liveTick', 'previewTick', 'launchWatch'];
for (const f of required) assert.ok(pump.includes('call EEM_fnc_' + f + ';'), 'fn_pump.sqf no longer calls EEM_fnc_' + f);
assert.ok(pump.indexOf('EEM_fnc_captureTick') < pump.indexOf('EEM_fnc_netPollTick'), 'capture must run before the poll');

// Callers are searched in every SQF file, config.cpp and the generators that write config blocks.
const names = fs.readdirSync(fnDir).filter((f: string) => /^fn_.+\.sqf$/.test(f)).map((f: string) => f.slice(3, -4));
const sources: string[] = [];
for (const f of fs.readdirSync(fnDir)) if (f.endsWith('.sqf')) sources.push(strip(fs.readFileSync(path.join(fnDir, f), 'utf8')).replace(new RegExp('EEM_fnc_' + f.slice(3, -4) + '\\b', 'g'), ''));
for (const f of fs.readdirSync(path.join(root, 'scripts'))) sources.push(strip(fs.readFileSync(path.join(root, 'scripts', f), 'utf8')));
sources.push(fs.readFileSync(path.join(root, 'config.cpp'), 'utf8').replace(/class \w+ \{\};/g, ''));
for (const f of fs.readdirSync(path.join(root, 'ui-src'))) if (/\.(js|sqf)$/.test(f)) sources.push(fs.readFileSync(path.join(root, 'ui-src', f), 'utf8'));
const all = sources.join('\n');

// Entry points the engine calls by name (CfgFunctions preInit / preStart flags).
const ENGINE = new Set(['preInit', 'preStart']);
// Callers outside the SQF: themeColor is the generated palette (tools/gen_theme.cjs) kept for dialogs;
// panelRecv / panelWheel are the page -> SQF bridge of addon/ui/panel.html, pinned by tools/panel_bridge.test.mjs.
const ALLOWED = new Set(['themeColor', 'panelRecv', 'panelWheel']);
const orphans = names.filter((n: string) => !ENGINE.has(n) && !ALLOWED.has(n) && !new RegExp('EEM_fnc_' + n + '\\b').test(all));
assert.deepStrictEqual(orphans, [], 'addon functions nobody calls: ' + orphans.join(', '));

// Two forms the engine refuses at load time, taking the whole file with it (seen in a real run:
// the generated translation table and the main-menu opener). Generated files are included.
const refused: string[] = [];
for (const f of fs.readdirSync(fnDir)) {
  if (!f.endsWith('.sqf')) continue;
  const src = strip(fs.readFileSync(path.join(fnDir, f), 'utf8'));
  // fn_atDigest holds the expected JSON text inside a single-quoted string, where \" is two plain characters.
  if (f !== 'fn_atDigest.sqf' && src.includes('\\"')) refused.push(f + ': backslash-quote in a string (write the quote twice)');
  if (/(^|[=({;,]|\bthen\b|\bdo\b)\s*createDisplay\s/m.test(src)) refused.push(f + ': createDisplay without a parent display');
}
assert.deepStrictEqual(refused, [], 'SQF forms the engine refuses: ' + refused.join('; '));

console.log('PASS pump_contract.test.ts: pump calls ' + required.length + ' steps, ' + names.length + ' functions all have a caller');
