'use strict';
// Mods page and -mod= line: EEM once, duplicates once. Learned from a PC whose Mods page listed EEM twice as a
// local mod plus the 110 MB Workshop copy, with each copy a tickable row: ticking one put EEM on the command line
// a second time. Now:
//   - every copy of EEM found on disk (addons\eem.pbo) is flagged isEem, is not a mod row, and never reaches -mod=;
//     the line starts with the copy the caller chose (Steam first), once;
//   - two copies of the same mod (a Workshop CBA and a local @CBA_A3) are one row with copies = 2 and one -mod= entry;
//   - eemCopies lists where EEM was found, for the fixed "EEM (required)" row.
// Only a temp folder is read.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
import type { Stats } from 'fs';

type Row = { name: string; folder: string; workshopId: string; enabled: boolean; isEem: boolean; copies: number; dupOf: string };
const mods: {
  describe(dataDir: string, armaDir: string, eemFolder: string, more?: { steamRoots?: string[]; launcherDir?: string | null }): {
    modArg: string; onCommandLine: number; mods: Row[]; eemCopies: { origin: string; path: string }[]; discovered: { name: string; isEem: boolean }[];
  };
} = require('../launcher/src/mods.ts');

function mod(dir: string, pbo: string, cpp: string): void {
  fs.mkdirSync(path.join(dir, 'addons'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'addons', pbo), 'x');
  if (cpp) fs.writeFileSync(path.join(dir, 'meta.cpp'), cpp);
}

async function test(): Promise<string> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-mods-dedupe-'));
  try {
    const arma = path.join(tmp, 'Arma 3');
    const steam = path.join(tmp, 'Steam');
    const ws = path.join(steam, 'steamapps', 'workshop', 'content', '107410');
    const data = path.join(tmp, 'data');
    fs.mkdirSync(data, { recursive: true });
    mod(path.join(arma, '@EEM'), 'eem.pbo', 'name = "EEM";');
    mod(path.join(arma, '@EEM-TEST'), 'eem.pbo', '');
    mod(path.join(arma, '@CBA_A3'), 'cba_main.pbo', 'name = "CBA_A3";');
    mod(path.join(ws, '3591000001'), 'eem.pbo', 'publishedid = 3591000001;\nname = "EEM";');
    mod(path.join(ws, '450814997'), 'cba_main.pbo', 'publishedid = 450814997;\nname = "CBA_A3";');
    mod(path.join(ws, '463939057'), 'ace_main.pbo', 'publishedid = 463939057;\nname = "ace";');
    // Not duplicates: two different Workshop items with one title, and two names with no Latin letter.
    mod(path.join(ws, '9003'), 'a.pbo', 'publishedid = 9003;\nname = "Twin";');
    mod(path.join(ws, '9004'), 'b.pbo', 'publishedid = 9004;\nname = "Twin";');
    mod(path.join(ws, '9001'), 'c.pbo', 'publishedid = 9001;\nname = "Мод один";');
    mod(path.join(ws, '9002'), 'd.pbo', 'publishedid = 9002;\nname = "Мод два";');
    const chosen = path.join(ws, '3591000001');
    // Everything ticked, the way a user could on the old page.
    fs.writeFileSync(path.join(data, 'launcher-mods.json'), JSON.stringify({ v: 1, updatedAt: 1, extraArgs: [], mods: [
      { folder: '@EEM', name: 'EEM', workshopId: '', source: 'local', enabled: true },
      { folder: '@EEM-TEST', name: '@EEM-TEST', workshopId: '', source: 'local', enabled: true },
      { folder: '@CBA_A3', name: 'CBA_A3', workshopId: '', source: 'local', enabled: true },
      { folder: '', name: 'EEM', workshopId: '3591000001', source: 'steam', enabled: true },
      { folder: '', name: 'CBA_A3', workshopId: '450814997', source: 'steam', enabled: true },
      { folder: '', name: 'ace', workshopId: '463939057', source: 'steam', enabled: true },
      { folder: '', name: 'Twin', workshopId: '9003', source: 'steam', enabled: true },
      { folder: '', name: 'Twin', workshopId: '9004', source: 'steam', enabled: true },
      { folder: '', name: 'Мод один', workshopId: '9001', source: 'steam', enabled: true },
      { folder: '', name: 'Мод два', workshopId: '9002', source: 'steam', enabled: true }
    ] }));

    const d = mods.describe(data, arma, chosen, { steamRoots: [steam], launcherDir: null });
    const line = d.modArg.split(';');
    const isEemEntry = (x: string): boolean => x === chosen || /(^|[\\/])@eem(-test)?$/i.test(x) || x.endsWith('3591000001');
    assert.strictEqual(line[0], chosen, 'the chosen (Steam) copy is first: ' + d.modArg);
    assert.strictEqual(line.filter(isEemEntry).length, 1, 'EEM exactly once on -mod=: ' + d.modArg);
    assert.strictEqual(line.filter((x) => /cba/i.test(x) || x.endsWith('450814997')).length, 1, 'CBA once: ' + d.modArg);
    assert.ok(line.some((x) => x.endsWith('463939057')), 'ace kept: ' + d.modArg);
    for (const id of ['9003', '9004', '9001', '9002']) assert.ok(line.some((x) => x.endsWith(id)), 'kept (not a duplicate): ' + id + ' in ' + d.modArg);
    assert.strictEqual(line.length, 7, 'EEM, CBA, ace, both Twins, both Cyrillic mods and nothing else: ' + d.modArg);
    assert.strictEqual(d.onCommandLine, 6, 'six mods besides EEM');
    for (const r of d.mods.filter((m) => /twin|мод/i.test(m.name))) assert.ok(r.copies === 1 && !r.dupOf, 'not folded: ' + JSON.stringify(r));

    const eemRows = d.mods.filter((m) => m.isEem);
    assert.strictEqual(eemRows.length, 3, 'the three EEM copies are flagged (not mod rows): ' + JSON.stringify(d.mods.map((m) => [m.name, m.isEem])));
    assert.strictEqual(d.eemCopies.length, 3, 'eemCopies names every copy found (two local, one Workshop)');
    assert.ok(d.discovered.filter((x) => x.isEem).length === 3, 'discovery flags addons\\eem.pbo');
    const cba = d.mods.filter((m) => !m.isEem && /cba/i.test(m.name));
    assert.strictEqual(cba.length, 2, 'both CBA entries are in the payload');
    const shown = cba.filter((m) => !m.dupOf);
    assert.strictEqual(shown.length, 1, 'one CBA row is shown');
    assert.strictEqual(shown[0].copies, 2, 'it says 2 copies');
    const ace = d.mods.find((m) => m.name === 'ace') as Row;
    assert.ok(ace && ace.copies === 1 && !ace.dupOf, 'a single mod is a plain row');

    // The enabled copy is the one shown when only one copy is ticked.
    const st = JSON.parse(fs.readFileSync(path.join(data, 'launcher-mods.json'), 'utf8'));
    for (const m of st.mods) if (m.folder === '@CBA_A3') m.enabled = false;
    fs.writeFileSync(path.join(data, 'launcher-mods.json'), JSON.stringify(st));
    const d2 = mods.describe(data, arma, chosen, { steamRoots: [steam], launcherDir: null });
    const shown2 = d2.mods.filter((m) => !m.isEem && /cba/i.test(m.name) && !m.dupOf);
    assert.ok(shown2.length === 1 && shown2[0].enabled && shown2[0].copies === 2, 'the ticked copy is the visible row: ' + JSON.stringify(shown2));

    // A local EEM chosen (no Workshop copy): still exactly once.
    const d3 = mods.describe(data, arma, '@EEM', { steamRoots: [steam], launcherDir: null });
    assert.strictEqual(d3.modArg.split(';').filter(isEemEntry).length, 1, 'local copy chosen: EEM once: ' + d3.modArg);
    assert.strictEqual(d3.modArg.split(';')[0], '@EEM');
    return 'EEM once on -mod= (Steam-first copy, other copies flagged and skipped), duplicates one row with copies and one entry, the ticked copy shown';
  } finally {
    let st: Stats | null = null;
    try { st = fs.statSync(tmp); } catch (_) { /* gone */ }
    if (st) fs.rmSync(tmp, { recursive: true, force: true });
  }
}

module.exports = { test };
