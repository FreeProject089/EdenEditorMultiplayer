'use strict';
// Each official addon only names what its mod defines. addons/<id>/manifest.json is the recorded
// list of the mod's CfgPatches, Eden attributes and functions (node tools/compat_manifest.cjs);
// this test needs no mod installed. A mod update that renames something fails here once the
// manifest is refreshed, instead of failing silently in Eden.
// Module boundary (see tests/run.ts): without an import tsc treats the file as a global script.
import type { Stats } from 'fs';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const gen = require('../tools/gen_compat.cjs');
const man = require('../tools/compat_manifest.cjs');

async function test(): Promise<string> {
  const { addons, errors } = gen.load(ROOT);
  assert.deepStrictEqual(errors, [], 'official addons load');
  let names = 0;
  for (const a of addons) {
    const file = man.manifestPath(a.id);
    assert.ok(fs.existsSync(file), a.id + ': addons/' + a.id + '/manifest.json exists (node tools/compat_manifest.cjs ' + a.id + ')');
    const m = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(String(m.workshopId), String(a.meta.workshopId), a.id + ': manifest is for the Workshop item addon.json names');
    assert.ok(Array.isArray(m.pbos) && m.pbos.length > 0, a.id + ': manifest lists the mod PBOs');
    assert.ok(typeof m.modVersion === 'string' && m.modVersion.length > 0, a.id + ': manifest records the mod version');
    const errs = man.verify(a, m);
    assert.deepStrictEqual(errs, [], a.id + ': sheet names only what the mod defines');
    names += a.sheet.attributes.length + a.sheet.rules.length + a.sheet.refresh.length + a.sheet.neverSend.length + a.sheet.functions.length;
  }
  assert.ok(names > 0, 'the sheets name something to check');

  // Negative cases: the check fires on a renamed attribute, a renamed function and a wrong target.
  const enh = addons.find((a: { id: string }) => a.id === '3den_enhanced');
  const enhM = JSON.parse(fs.readFileSync(man.manifestPath('3den_enhanced'), 'utf8'));
  const renamed = { ...enh, sheet: { ...enh.sheet, rules: [...enh.sheet.rules, ['Object', 'ENH_NoSuchAttribute', 'number']] } };
  assert.ok(man.verify(renamed, enhM).some((e: string) => e.includes('ENH_NoSuchAttribute')), 'an attribute the mod lacks is reported');
  const badTarget = { ...enh, sheet: { ...enh.sheet, target: 'NotAPatch' } };
  assert.ok(man.verify(badTarget, enhM).some((e: string) => e.includes('NotAPatch')), 'a target outside CfgPatches is reported');
  const sc = addons.find((a: { id: string }) => a.id === 'mp_object_scaler');
  const scM = JSON.parse(fs.readFileSync(man.manifestPath('mp_object_scaler'), 'utf8'));
  assert.ok(scM.functions.includes('PHEN_MP_ObjectScaler_fnc_Rescale3DEN'), 'globals assigned in a CBA init are found (tag with underscores)');
  const noFn = { ...scM, functions: scM.functions.filter((f: string) => f !== 'PHEN_MP_ObjectScaler_fnc_Rescale3DEN') };
  if (sc.sheet.functions.includes('PHEN_MP_ObjectScaler_fnc_Rescale3DEN')) {
    assert.ok(man.verify(sc, noFn).some((e: string) => e.includes('Rescale3DEN')), 'a function the mod lacks is reported');
  }
  const fakeFn = { ...sc, sheet: { ...sc.sheet, functions: [...sc.sheet.functions, 'PHEN_MP_ObjectScaler_fnc_Gone'] } };
  assert.ok(man.verify(fakeFn, scM).some((e: string) => e.includes('fnc_Gone')), 'a sheet function the mod lacks is reported');
  // Every local the called mods assign is declared private in the isolation wrapper (fn_compatCall).
  const loaded = gen.load(ROOT);
  const reviewedSqf = fs.readFileSync(path.join(ROOT, 'addon', 'functions', 'fn_compatReviewed.sqf'), 'utf8');
  const priv = new Set([...reviewedSqf.slice(reviewedSqf.indexOf('private ['), reviewedSqf.indexOf('];')).matchAll(/"(_[a-z0-9_]+)"/g)].map((m: RegExpMatchArray) => m[1]));
  for (const a of addons) {
    const m = JSON.parse(fs.readFileSync(man.manifestPath(a.id), 'utf8'));
    for (const n of m.assigns || []) assert.ok(priv.has(n), a.id + ': ' + n + ' is isolated');
  }
  for (const n of ['_mode', '_source', '_scale']) assert.ok(priv.has(n), n + ' (assigned without private by Deformer or Object Scaler) is isolated');
  assert.deepStrictEqual([...priv].sort(), loaded.locals, 'the wrapper lists exactly the names of the manifests');
  const asg = man.assignedLocals('private _a = 1; _b = 2; if (x) then { _c=3 }; _d == 4; // _e = 5\n_x = 1; s = "_f = 6";');
  assert.deepStrictEqual([...asg].sort(), ['_a', '_b', '_c'], 'assigned locals: comments, strings, comparisons, _x skipped');
  return 'compat manifest: ' + addons.length + ' official addon(s) name only recorded mod attributes and functions; renames are caught';
}

module.exports = { test };
