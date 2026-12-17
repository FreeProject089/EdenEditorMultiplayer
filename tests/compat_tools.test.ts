'use strict';
// Mod compatibility tooling (docs/dev/mod-compat.md): the PBO and raP readers, the sheet checker,
// the official-addon generator, compat_lint and compat_check, on synthetic inputs built here
// (no mod file is needed), plus the checks that keep tools/lib/compat_sheet.cjs in step with
// addon/functions/fn_compatScan.sqf.
import type { Stats } from 'fs';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const pbo = require('../tools/lib/pbo.cjs');
const rap = require('../tools/lib/rap.cjs');
const cfgtext = require('../tools/lib/cfgtext.cjs');
const sheetLib = require('../tools/lib/compat_sheet.cjs');
const gen = require('../tools/gen_compat.cjs');
const lint = require('../tools/compat_lint.cjs');
const chk = require('../tools/compat_check.cjs');

type Node = { kind: string; name: string; parent?: string; entries?: Node[]; value?: unknown };

/** Minimal raP writer (strings, integers, arrays, classes) for the reader test. */
function writeRap(root: Node): Buffer {
  const bytes: number[] = [];
  const z = (s: string) => { for (const b of Buffer.from(s, 'utf8')) bytes.push(b); bytes.push(0); };
  const cint = (n: number) => { do { let b = n & 0x7f; n = Math.floor(n / 128); if (n) b |= 0x80; bytes.push(b); } while (n); };
  const u32At = (at: number, v: number) => { bytes[at] = v & 255; bytes[at + 1] = (v >>> 8) & 255; bytes[at + 2] = (v >>> 16) & 255; bytes[at + 3] = (v >>> 24) & 255; };
  const i32 = (v: number) => { const b = Buffer.alloc(4); b.writeInt32LE(v); bytes.push(...b); };
  const arr = (a: unknown[]) => {
    cint(a.length);
    for (const e of a) {
      if (typeof e === 'string') { bytes.push(0); z(e); } else if (typeof e === 'number') { bytes.push(2); i32(e); } else { bytes.push(3); arr(e as unknown[]); }
    }
  };
  const body = (c: Node) => {
    z(c.parent || '');
    const es = c.entries || [];
    cint(es.length);
    const fix: [number, Node][] = [];
    for (const e of es) {
      if (e.kind === 'class') { bytes.push(0); z(e.name); fix.push([bytes.length, e]); bytes.push(0, 0, 0, 0); }
      else if (e.kind === 'value') { bytes.push(1); if (typeof e.value === 'string') { bytes.push(0); z(e.name); z(e.value); } else { bytes.push(2); z(e.name); i32(e.value as number); } }
      else if (e.kind === 'array') { bytes.push(2); z(e.name); arr(e.value as unknown[]); }
    }
    for (const [at, e] of fix) { u32At(at, bytes.length); body(e); }
  };
  bytes.push(0, 0x72, 0x61, 0x50, 0, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0);
  body(root);
  u32At(12, bytes.length);
  bytes.push(0, 0, 0, 0);
  return Buffer.from(bytes);
}

/** Minimal PBO writer: Vers block, entries, data, zero checksum. */
function writePbo(props: Record<string, string>, files: [string, Buffer, number?][]): Buffer {
  const parts: Buffer[] = [];
  const hdr = (name: string, packing: number, orig: number, size: number) => {
    const b = Buffer.alloc(20);
    b.writeUInt32LE(packing, 0); b.writeUInt32LE(orig, 4); b.writeUInt32LE(size, 16);
    parts.push(Buffer.from(name + '\0', 'latin1'), b);
  };
  hdr('', 0x56657273, 0, 0);
  for (const [k, v] of Object.entries(props)) parts.push(Buffer.from(k + '\0' + v + '\0', 'latin1'));
  parts.push(Buffer.from([0]));
  for (const [n, d, p] of files) hdr(n, p || 0, d.length, d.length);
  hdr('', 0, 0, 0);
  for (const [, d] of files) parts.push(d);
  parts.push(Buffer.alloc(21));
  return Buffer.concat(parts);
}

const C = (name: string, entries: Node[], parent = ''): Node => ({ kind: 'class', name, parent, entries });
const V = (name: string, value: unknown): Node => ({ kind: 'value', name, value });
const A = (name: string, value: unknown[]): Node => ({ kind: 'array', name, value });

async function test(): Promise<string> {
  // ---- raP reader: round trip of a small tree ----
  const cfg = C('', [
    C('CfgPatches', [C('TST_Mod', [V('name', 'Test mod'), V('is3DENMod', 1), A('requiredAddons', ['3DEN'])])]),
    C('Cfg3DEN', [
      C('Object', [C('AttributeCategories', [C('TST_Cat', [C('Attributes', [
        C('TST_Scale', [V('property', 'TST_Scale'), V('control', 'EditCodeShort'), V('typeName', 'NUMBER')]),
        C('TST_OnHit', [V('property', 'TST_OnHit'), V('control', 'EditCodeMulti5')]),
        C('TST_Note', [V('property', 'TST_unitInit'), V('control', 'Edit')]),
      ])])])]),
      C('Mission', [C('TST_Section', [C('AttributeCategories', [C('C', [C('Attributes', [C('TST_Data', [V('property', 'TST_Data')])])])])])]),
    ]),
  ]);
  const bin = writeRap(cfg);
  assert.ok(rap.isRap(bin));
  const tree = rap.parse(bin);
  const patches = tree.entries.find((e: Node) => e.name === 'CfgPatches');
  assert.strictEqual(patches.entries[0].entries.find((e: Node) => e.name === 'name').value, 'Test mod');
  assert.deepStrictEqual(patches.entries[0].entries.find((e: Node) => e.name === 'requiredAddons').value, ['3DEN']);
  assert.throws(() => rap.parse(Buffer.from('class X {};')), /not a binarized/);

  // ---- PBO reader: Vers block, plain entry, LZSS entry listed but not decoded ----
  const pboBuf = writePbo({ prefix: 'tst\\mod' }, [['config.bin', bin], ['data\\big.paa', Buffer.from('xxxx'), 0x43707273]]);
  const p = pbo.parse(pboBuf);
  assert.strictEqual(p.props.prefix, 'tst\\mod');
  assert.deepStrictEqual(p.entries.map((e: { name: string }) => e.name), ['config.bin', 'data/big.paa']);
  assert.ok(pbo.data(p, pbo.find(p, 'CONFIG.BIN')).equals(bin));
  assert.strictEqual(pbo.data(p, pbo.find(p, 'data/big.paa')), null, 'LZSS data is not decoded');
  assert.throws(() => pbo.parse(Buffer.from('short')), /truncated/);

  // ---- compat_check on that PBO ----
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-compat-test-'));
  try {
    const modDir = path.join(tmp, '@tst', 'addons');
    fs.mkdirSync(modDir, { recursive: true });
    fs.writeFileSync(path.join(modDir, 'tst.pbo'), pboBuf);
    const [res] = chk.check(path.join(tmp, '@tst'));
    assert.strictEqual(res.status, 'auto', 'attributes without a sheet: automatic');
    const by = (n: string) => res.attributes.find((a: { property: string }) => a.property === n);
    assert.strictEqual(by('TST_Scale').code, false, 'a code control with typeName NUMBER is data');
    assert.strictEqual(by('TST_OnHit').code, true, 'a code control is code');
    assert.strictEqual(by('TST_unitInit').code, true, 'a code-word name is code');
    assert.strictEqual(res.mission[0].property, 'TST_Data');
    assert.deepStrictEqual(res.lzss, ['data/big.paa']);
    assert.ok(chk.print([res]).includes('status: auto'));

    // ---- compat_lint on an author sheet and on a forbidden official root ----
    const good = path.join(tmp, 'good.cpp');
    fs.writeFileSync(good, 'class CfgEEMCompat { class TST_Mod { name = "Test"; role = "content"; attributes[] = {{"Object", "TST_Scale"}}; rules[] = {{"Object", "TST_Scale", "number"}}; refresh[] = {{"Object", "TST_Scale", "TST_fnc_apply", {"entity", "value", "attr:TST_Simple", 2}}}; }; };');
    const g = lint.lintFile(good);
    assert.deepStrictEqual(g.errors, []);
    assert.ok(g.warnings.some((w: string) => w.includes('not in EEM')), 'an unreviewed function is a warning for an author sheet');
    const bad = path.join(tmp, 'bad.cpp');
    fs.writeFileSync(bad, 'class CfgEEMCompatOfficial { class X { role = "content"; }; };');
    assert.ok(lint.lintFile(bad).errors.some((e: string) => e.includes('belongs to EEM')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // ---- sheet checker: refusals ----
  const parse1 = (src: string) => cfgtext.parseConfig(src, 't').entries[0];
  const bad = sheetLib.check(parse1('class Y { target = "Y"; role = "admin"; workshopId = "12a"; url = "javascript:x"; refresh[] = {{"Object", "p", "call compile", {"entity"}}, {"Object", "p", "TST_f", {"exec"}}}; bridgeExport = "TST_export"; rules[] = {{"Object", "p", "script"}}; attributes[] = {{"Mission", "NoDot"}}; };'), { official: false, reviewed: {} });
  for (const want of ['role', 'workshopId', 'url', 'not an identifier', 'argument token', 'both bridgeExport', 'rules entry', 'attributes entry']) {
    assert.ok(bad.errors.some((e: string) => e.includes(want)), 'refused: ' + want + ' in ' + JSON.stringify(bad.errors));
  }
  const off = sheetLib.check(parse1('class Z { name = "Z"; role = "editor"; refresh[] = {{"Object", "p", "Z_fnc_x", {}}}; };'), { official: true, reviewed: {} });
  assert.ok(off.errors.some((e: string) => e.includes('"reviewed" list')), 'an official sheet may only call reviewed functions');
  assert.ok(sheetLib.ident('3denEnhanced', 64, true) && !sheetLib.ident('3denEnhanced'), 'a target may start with a digit, a function may not');
  assert.strictEqual(chk.isCodeKey('unitInit'), true);
  assert.strictEqual(chk.isCodeKey('description'), false);
  assert.strictEqual(chk.isCodeKey('x.onActivation'), true);

  // ---- addon.json: accepted and refused ----
  const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'addons', 'deformer', 'addon.json'), 'utf8'));
  assert.deepStrictEqual(sheetLib.checkAddonJson(meta, 'deformer'), [], 'the Deformer addon.json is valid');
  assert.ok(sheetLib.checkAddonJson(meta, 'other').some((e: string) => e.includes('folder')), 'id must be the folder name');
  const badMeta = { ...meta, version: '1.0', url: 'http://steamcommunity.com/x', source: 'https://evil.example.com/x', workshopId: '12a', extra: 1 };
  const be = sheetLib.checkAddonJson(badMeta, 'deformer');
  for (const want of ['version', 'url', 'source', 'workshopId', 'unknown field']) assert.ok(be.some((e: string) => e.includes(want)), 'addon.json refused: ' + want + ' in ' + JSON.stringify(be));
  const noField = { ...meta }; delete noField.target;
  assert.ok(sheetLib.checkAddonJson(noField, 'deformer').some((e: string) => e.includes('target')), 'a required field is missing');
  assert.ok(!sheetLib.linkOk('https://user@github.com/x', ['github.com']) && sheetLib.linkOk('https://github.com/x', ['github.com']), 'no userinfo in a link');

  // ---- official addons: clean, committed outputs current ----
  const loaded = gen.load(ROOT);
  assert.deepStrictEqual(loaded.errors, [], 'official addons have no error');
  const cbaA = loaded.addons.find((a: { id: string }) => a.id === 'cba');
  assert.ok(sheetLib.checkAddonJson({ ...cbaA.meta, modSource: 'https://evil.example.com/x' }, 'cba').some((e: string) => e.includes('modSource')), 'modSource must be on github.com');
  assert.deepStrictEqual(sheetLib.checkAddonJson(cbaA.meta, 'cba'), [], 'the CBA addon.json is valid');
  const keyedNoBridge = cfgtext.parseConfig('class K { bridgeKeyed = 1; };', 'k').entries[0];
  assert.ok(sheetLib.check(keyedNoBridge, {}).errors.some((e: string) => e.includes('bridgeKeyed')), 'bridgeKeyed needs a bridge');
  const keyedBad = cfgtext.parseConfig('class K { bridgeExport = "A_fnc_x"; bridgeImport = "A_fnc_y"; bridgeKeyed = 2; };', 'k').entries[0];
  assert.ok(sheetLib.check(keyedBad, {}).errors.some((e: string) => e.includes('0 or 1')), 'bridgeKeyed is 0 or 1');
  for (const a of loaded.addons) assert.strictEqual(a.id, path.basename(a.dir), 'addon id is its folder');
  assert.strictEqual(fs.readFileSync(path.join(ROOT, 'addon', 'functions', 'fn_compatReviewed.sqf'), 'utf8').replace(/\r\n/g, '\n'), gen.reviewedSqf(loaded.reviewed, loaded.locals), 'fn_compatReviewed.sqf is current');
  assert.strictEqual(fs.readFileSync(path.join(ROOT, 'site', 'data', 'addons.json'), 'utf8').replace(/\r\n/g, '\n'), gen.indexJson(loaded.addons), 'site/data/addons.json is current (node tools/gen_compat.cjs)');
  // EEM's own config carries no addon: only the empty root the addon PBOs add to.
  const config = fs.readFileSync(path.join(ROOT, 'addon', 'config.cpp'), 'utf8');
  const root = cfgtext.parseConfig(config.replace(/^\uFEFF/, ''), 'config.cpp', () => '').entries.find((e: Node) => e.name === 'CfgEEMCompatOfficial');
  assert.ok(root, 'config.cpp declares CfgEEMCompatOfficial');
  assert.deepStrictEqual(root.entries, [], 'config.cpp has no official addon class left in it');
  assert.ok(!/class\s+CfgEEMCompat\s*\{/.test(config), 'EEM declares no CfgEEMCompat of its own');
  for (const a of loaded.addons) assert.ok(!config.includes('class ' + a.sheet.class + ' '), a.sheet.class + ' is not in config.cpp');
  // EEM loads without any mod: its own PBO requires no third-party patch. Only an addon PBO, skipped by
  // the game when its target is missing (checked on the staged PBOs below), may require one.
  const ownPatches = cfgtext.parseConfig(config.replace(/^﻿/, ''), 'config.cpp', () => '').entries.find((e: Node) => e.name === 'CfgPatches');
  const ownReq = (ownPatches.entries as Node[]).flatMap((c) => ((c.entries || []).find((e) => e.name === 'requiredAddons') || { value: [] }).value as string[]);
  const targetPatches = new Set(loaded.addons.map((a: { meta: { target: string } }) => a.meta.target.toLowerCase()));
  assert.deepStrictEqual(ownReq.filter((n) => /^cba_/i.test(n) || targetPatches.has(n.toLowerCase())), [], 'addon/config.cpp CfgPatches must not require CBA or a mod an official addon targets: EEM would not load without it; move that need into addons/<id>');
  // The index the site and the app read: key "mods", one entry per addon.
  const idx = JSON.parse(gen.indexJson(loaded.addons));
  for (const m of idx.mods) assert.ok(m.source.startsWith('https://github.com/') && m.steamUrl.startsWith('https://steamcommunity.com/'), m.id + ': index links go to Steam and the repo, got ' + m.steamUrl + ' / ' + m.source);
  // Each staged addon: its own CfgPatches that needs EEM and the target, skipped when the target is missing.
  const stg = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-addons-stage-'));
  try {
    gen.stage(loaded.addons, stg);
    for (const a of loaded.addons) {
      const d = path.join(stg, 'eem_addon_' + a.id);
      assert.strictEqual(fs.readFileSync(path.join(d, '$PBOPREFIX$'), 'utf8').trim(), 'eem_addon_' + a.id);
      const t = cfgtext.parseConfig(fs.readFileSync(path.join(d, 'config.cpp'), 'utf8'), a.id);
      const cp = t.entries.find((e: Node) => e.name === 'CfgPatches').entries[0];
      assert.strictEqual(cp.name, 'EEM_addon_' + a.id);
      const v = (n: string) => cp.entries.find((e: Node) => e.name === n).value;
      assert.deepStrictEqual(v('requiredAddons'), ['EEM', a.meta.target]);
      assert.strictEqual(v('skipWhenMissingDependencies'), 1);
      const off2 = t.entries.find((e: Node) => e.name === 'CfgEEMCompatOfficial');
      assert.strictEqual(off2.entries.length, 1, 'one sheet per addon PBO');
      const sh = sheetLib.check(off2.entries[0], { official: true, reviewed: loaded.reviewed });
      assert.deepStrictEqual(sh.errors, [], a.id + ' staged sheet is valid');
      assert.strictEqual(sh.sheet.id, a.id);
      for (const f of a.functions) assert.ok(fs.existsSync(path.join(d, 'functions', 'fn_' + f + '.sqf')), a.id + ' ships fn_' + f);
    }
    const dcfg = fs.readFileSync(path.join(stg, 'eem_addon_deformer', 'config.cpp'), 'utf8');
    assert.ok(dcfg.includes('file = "\\eem_addon_deformer\\functions";') && dcfg.includes('class import {};'), 'Deformer bridge functions are declared');
  } finally {
    fs.rmSync(stg, { recursive: true, force: true });
  }

  // ---- the JS checker and the SQF scanner accept the same vocabulary ----
  const scan = fs.readFileSync(path.join(ROOT, 'addon', 'functions', 'fn_compatScan.sqf'), 'utf8');
  assert.ok(scan.includes('["number", "bool", "string", "numlist", "idlist", "code"]'), 'rule shapes match tools/lib/compat_sheet.cjs');
  assert.ok(scan.includes('["entity", "value", "property", "true", "false"]'), 'refresh tokens match');
  assert.ok(scan.includes('"eem_addon_"') && scan.includes('"EEM_compatOff"'), 'official source rule and the per-addon switch');
  assert.ok(scan.includes('(getNumber (_cls >> "bridgeKeyed")) == 1') && scan.includes('["bridgeKeyed", _bkey]'), 'bridgeKeyed is read by the scanner as by tools/lib/compat_sheet.cjs');
  const bridgeSqf = fs.readFileSync(path.join(ROOT, 'addon', 'functions', 'fn_compatBridge.sqf'), 'utf8');
  assert.ok(bridgeSqf.includes('(_r getOrDefault ["bridgeKeyed", false]) isEqualTo true') && bridgeSqf.includes('"|k|"'), 'the bridge has the keyed mode');
  assert.ok(scan.includes('["Object", "Group", "Trigger", "Waypoint", "Logic", "Marker", "Mission"]'), 'kinds match');
  const rule = fs.readFileSync(path.join(ROOT, 'addon', 'functions', 'fn_compatRule.sqf'), 'utf8');
  for (const s of ['numlist', 'idlist', 'number', 'bool', 'string', 'code']) assert.ok(rule.includes('"' + s + '"'), 'fn_compatRule handles ' + s);
  for (const f of [...fs.readdirSync(path.join(ROOT, 'addon', 'functions')).filter((x: string) => x.endsWith('.sqf')), ...fs.readdirSync(path.join(ROOT, 'addon', 'functions', 'at')).map((x: string) => 'at/' + x)]) {
    const t = fs.readFileSync(path.join(ROOT, 'addon', 'functions', f), 'utf8');
    assert.ok(!/(^|[^\]\w] )call EEM_fnc_compatScan/m.test(t.replace(/\[\w*\] call EEM_fnc_compatScan/g, '')), f + ': fn_compatScan is called with an explicit argument array');
  }
  assert.ok(!/params \[\["_force"/.test(fs.readFileSync(path.join(ROOT, 'addon', 'functions', 'fn_compatScan.sqf'), 'utf8')),'fn_compatScan reads its argument without a typed params');
  return 'compat tools: raP + PBO readers, compat_check, compat_lint, sheet refusals, addon.json rules, official addons current and staged, SQF vocabulary in step';
}

module.exports = { test };
