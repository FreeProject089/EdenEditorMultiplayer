'use strict';
// The mod's presentation in Arma comes from one source (tools/lib/modinfo.cjs, written out by
// tools/gen_dock.cjs): tools/mod.cpp, the CfgMods block of addon/config.cpp and the
// STR_EEM_mod_* stringtable entries. This pins that they carry the same version, links and
// images, and that the images exist at the sizes the window is laid out for.
// Module boundary: without an import statement tsc treats this file as a global script.
import type { Stats } from 'fs';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const M = require(path.join(root, 'tools', 'lib', 'modinfo.cjs'));
const read = (p: string): string => fs.readFileSync(path.join(root, p), 'utf8');

const version: string = JSON.parse(read('version.json')).addon;
const modCpp = read('tools/mod.cpp');
const config = read('addon/config.cpp');
const stb = read('addon/stringtable.xml');
const unxml = (s: string): string => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

const field = (src: string, k: string): string => {
  const m = new RegExp('^\\s*' + k + '\\s*=\\s*"((?:[^"]|"")*)";', 'm').exec(src);
  assert.ok(m, k + ' is missing');
  return (m as RegExpExecArray)[1].replace(/""/g, '"');
};

// 1. Both files are exactly what the generator writes (gen_dock --check says the same; this
//    names the file).
const SRC = JSON.parse(read('i18n/strings.json'));
assert.strictEqual(modCpp, M.modCpp(SRC), 'tools/mod.cpp is stale: run node tools/gen_dock.cjs');
const a = config.indexOf(M.BEGIN);
const b = config.indexOf(M.END);
assert.ok(a >= 0 && b > a, 'the CfgMods markers are missing from addon/config.cpp');
const cfg = config.slice(a, b + M.END.length);
assert.strictEqual(cfg, M.cfgMods(), 'the CfgMods block is stale: run node tools/gen_dock.cjs');
assert.strictEqual((config.match(/^class CfgMods\b/gm) || []).length, 1, 'one CfgMods class in addon/config.cpp');

// 2. Version: from version.json, in the mod.cpp texts, CfgPatches and every stringtable language.
assert.ok(field(modCpp, 'tooltip').endsWith(' ' + version), 'mod.cpp tooltip does not end with ' + version);
assert.ok(field(modCpp, 'overview').includes(version), 'mod.cpp overview does not show ' + version);
assert.strictEqual(field(config, 'versionStr'), version, 'CfgPatches versionStr differs from version.json');
const entry = (id: string): string[] => {
  const m = new RegExp('<Key ID="' + id + '">([\\s\\S]*?)</Key>').exec(stb);
  assert.ok(m, id + ' is missing from addon/stringtable.xml');
  return [...(m as RegExpExecArray)[1].matchAll(/<(\w+)>([^<]*)<\/\1>/g)].map((x: string[]) => unxml(x[2]));
};
for (const t of entry('STR_EEM_mod_tooltip')) assert.ok(t.endsWith(' ' + version), 'a stringtable tooltip lacks ' + version + ': ' + t);
const overviews = entry('STR_EEM_mod_overview');
assert.ok(overviews.length >= 2, 'the overview has no translation');

// 3. Links: every one in both overviews (as a link), the action identical in both files, and the
//    addresses the Eden credits copy (fn_dockAct copyLink) and the Workshop id of the app.
const linked = (s: string, u: string): boolean => s.includes(`<a href='${u}'>`);
for (const [k, u] of Object.entries(M.LINKS) as [string, string][]) {
  assert.ok(linked(field(modCpp, 'overview'), u), 'mod.cpp overview has no link to ' + k);
  for (const o of overviews) assert.ok(linked(o, u), 'a stringtable overview has no link to ' + k);
}
assert.strictEqual(field(modCpp, 'action'), M.ACTION, 'mod.cpp action');
assert.strictEqual(field(cfg, 'action'), M.ACTION, 'CfgMods action');
assert.ok(M.ACTION.startsWith(M.LINKS.website + '/'), 'the action button opens a page of the website');
const act = read('addon/functions/fn_dockAct.sqf');
for (const [k, u] of Object.entries(M.LINKS) as [string, string][]) {
  assert.ok(act.includes(`if (_arg == "${k}") then { _t = "${u}"; };`), 'fn_dockAct copyLink ' + k + ' does not copy ' + u);
}
// The app's item id lives in app-native/src/core/game.rs; tools/workshop.cjs reads it from there ('' on a miss).
const wid: string = require(path.join(root, 'tools', 'workshop.cjs')).workshopItemId();
assert.ok(/^\d+$/.test(wid), 'no Workshop item id found in app-native/src/core/game.rs');
assert.ok(M.LINKS.workshop.endsWith('?id=' + wid), 'the Workshop link is not the item in app-native/src/core/game.rs');

// 4. Only <br/>, <t color> and <a href='...'> in the overview (single quotes: the text sits in a
//    double-quoted config string), and balanced.
for (const o of overviews.concat([field(modCpp, 'overview')])) {
  const tags = [...o.matchAll(/<[^>]*>/g)].map((x: string[]) => x[0]);
  const bad = tags.filter((t: string) => !/^<br\/>$|^<t color='#[0-9a-f]{6}'>$|^<\/t>$|^<a href='https:\/\/[^'"]+'>$|^<\/a>$/.test(t));
  assert.deepStrictEqual(bad, [], 'tags the overview must not carry');
  assert.strictEqual(tags.filter((t: string) => t.startsWith('<t ')).length, tags.filter((t: string) => t === '</t>').length, 'unbalanced <t>');
  assert.strictEqual(tags.filter((t: string) => t.startsWith('<a ')).length, tags.filter((t: string) => t === '</a>').length, 'unbalanced <a>');
}

// 5. Images: what mod.cpp names sits in assets/arma (pack_pbo copies it next to mod.cpp), what
//    CfgMods names sits in addon/data, both DXT5 PAA of the size modinfo declares.
const paaSize = (p: string): number[] => {
  const buf = fs.readFileSync(p);
  assert.strictEqual(buf.readUInt16LE(0), 0xff05, p + ' is not DXT5');
  let o = 2;
  while (buf.toString('latin1', o, o + 4) === 'GGAT') o += 12 + buf.readUInt32LE(o + 8);
  o += 2 + buf.readUInt16LE(o) * 3;
  return [buf.readUInt16LE(o) & 0x7fff, buf.readUInt16LE(o + 2)];
};
for (const [k, img] of Object.entries(M.IMAGES) as [string, { file: string; pbo: string; w: number; h: number }][]) {
  assert.strictEqual(field(modCpp, k), img.file, 'mod.cpp ' + k);
  assert.strictEqual(field(cfg, k), img.pbo, 'CfgMods ' + k);
  const loose = path.join(root, 'assets', 'arma', img.file);
  const packed = path.join(root, 'addon', img.pbo.replace(/^\\eem\\/, '').replace(/\\/g, '/'));
  for (const p of [loose, packed]) {
    assert.ok(fs.existsSync(p), p + ' is missing: run python tools/gen_logo.py');
    assert.deepStrictEqual(paaSize(p), [img.w, img.h], p + ' size');
  }
}
assert.ok(!fs.existsSync(path.join(root, 'tools', 'meta.cpp')) && !fs.existsSync(path.join(root, 'addon', 'meta.cpp')), 'meta.cpp is written by Steam, not shipped');

console.log('modinfo: mod.cpp, CfgMods and the stringtable agree on version ' + version + ', ' + Object.keys(M.LINKS).length + ' links and ' + Object.keys(M.IMAGES).length + ' images');
