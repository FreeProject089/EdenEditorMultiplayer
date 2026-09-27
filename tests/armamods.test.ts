'use strict';
// Arma 3 mod preset: read the launcher's export, write one back, scan the
// game folder, build the -mod= line.
//
// The fixture is a REAL export from the Arma 3 launcher, trimmed to four rows.
// The user was explicit that the file NAME must not be trusted, so the tests
// assert content-based identification: same bytes, wrong name, still a preset;
// a launcher-looking file with a random name, still a preset; an HTML file that
// is not a preset, rejected.
import type { PresetMod } from '../server/src/armamods.ts';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  decodeEntities, workshopIdFromUrl, inspectModPreset, readModPreset,
  writeModPreset, scanLocalMods, buildModArgument, toModEntries, looksLikeArmaRoot
}: {
  decodeEntities(s: string): string;
  workshopIdFromUrl(url: string): string;
  inspectModPreset(content: string): { isPreset: boolean; title: string; generator: string; modCount: number; reject?: string };
  readModPreset(content: string): { mods: PresetMod[]; meta: { isPreset: boolean; modCount: number } };
  writeModPreset(mods: PresetMod[], opts?: { title?: string }): string;
  scanLocalMods(dir: string): { folder: string; name: string; usable: boolean; prefix: string; version: string; path: string }[];
  buildModArgument(mods: { folder?: string; name?: string }[], opts?: { includeEem?: boolean; eemFolder?: string }): string;
  toModEntries(mods: PresetMod[]): { name: string; version: string; workshopId: string }[];
  looksLikeArmaRoot(dir: string): boolean;
} = require('../server/src/armamods.ts');

// Real launcher markup, reduced to four rows. Kept byte-faithful where it
// matters: the meta markers, data-type attributes, and the badge spans.
const FIXTURE = `<?xml version="1.0" encoding="utf-8"?>
<html>
  <!--Created by Arma 3 Launcher: https://arma3.com-->
  <head>
    <meta name="arma:Type" content="list" />
    <meta name="generator" content="Arma 3 Launcher - https://arma3.com" />
    <title>Arma 3</title>
  </head>
  <body>
    <h1>Arma 3 Mods</h1>
    <div class="mod-list">
      <table>
        <tr data-type="ModContainer">
          <td data-type="DisplayName">[ANDIA] - FUBAR System (DEV)</td>
          <td>
            <span class="from-steam">Steam</span>
          </td>
          <td>
            <a href="https://steamcommunity.com/sharedfiles/filedetails/?id=3650593763" data-type="Link">https://steamcommunity.com/sharedfiles/filedetails/?id=3650593763</a>
          </td>
        </tr>
        <tr data-type="ModContainer">
          <td data-type="DisplayName">ace</td>
          <td>
            <span class="from-steam">Steam</span>
          </td>
          <td>
            <a href="https://steamcommunity.com/sharedfiles/filedetails/?id=463939057" data-type="Link">https://steamcommunity.com/sharedfiles/filedetails/?id=463939057</a>
          </td>
        </tr>
        <tr data-type="ModContainer">
          <td data-type="DisplayName">My Local Mod &amp; Friends</td>
          <td>
            <span class="from-local">Local</span>
          </td>
          <td>
            <span class="from-local">local mod</span>
          </td>
        </tr>
        <tr data-type="ModContainer">
          <td data-type="DisplayName">CBA_A3</td>
          <td>
            <span class="from-steam">Steam</span>
          </td>
          <td>
            <a href="https://steamcommunity.com/sharedfiles/filedetails/?id=450814997" data-type="Link">https://steamcommunity.com/sharedfiles/filedetails/?id=450814997</a>
          </td>
        </tr>
      </table>
    </div>
  </body>
</html>
`;

async function test(_port: number): Promise<string> {
  // ---- identification is by CONTENT, not by file name --------------------
  const meta = inspectModPreset(FIXTURE);
  assert.ok(meta.isPreset, 'a real launcher export is recognised');
  assert.strictEqual(meta.generator, 'Arma 3 Launcher - https://arma3.com', 'generator is read');
  assert.strictEqual(meta.title, 'Arma 3', 'title is read');
  assert.strictEqual(meta.modCount, 4, 'four rows counted');

  // A file that is NOT a preset is rejected, with a reason.
  const notPreset = inspectModPreset('<html><head><title>my notes</title></head><body>hello</body></html>');
  assert.ok(!notPreset.isPreset, 'plain HTML is not a preset');
  assert.ok(notPreset.reject, 'rejection carries a reason');

  // Wrong markers on a preset-shaped file must be rejected too, not guessed at.
  const fake = inspectModPreset(FIXTURE.replace('content="list"', 'content="profile"'));
  assert.ok(!fake.isPreset, 'a list-less launcher file is not treated as a mod preset');

  // The same bytes under any name/extension still parse. This is the explicit
  // requirement: never trust the file name.
  const weird = path.join(os.tmpdir(), 'not-a-preset.txt');
  fs.writeFileSync(weird, FIXTURE);
  const fromDisk = readModPreset(fs.readFileSync(weird, 'utf8'));
  fs.unlinkSync(weird);
  assert.strictEqual(fromDisk.mods.length, 4, 'a misnamed copy of a preset still parses');

  // ---- parsing ------------------------------------------------------------
  const { mods } = readModPreset(FIXTURE);
  assert.strictEqual(mods.length, 4, 'four mods parsed');
  assert.strictEqual(mods[0].name, '[ANDIA] - FUBAR System (DEV)', 'name is clean (no attribute leak)');
  assert.strictEqual(mods[0].workshopId, '3650593763', 'workshop id extracted');
  assert.strictEqual(mods[0].source, 'steam', 'steam source detected');
  assert.strictEqual(mods[1].name, 'ace', 'simple name parsed');
  assert.strictEqual(mods[2].source, 'local', 'local source detected');
  assert.strictEqual(mods[2].workshopId, '', 'a local mod has no workshop id');
  // Entity decoding: the fixture holds "&amp;" on purpose.
  assert.strictEqual(mods[2].name, 'My Local Mod & Friends', 'HTML entities are decoded');
  // No mod may carry markup or attribute text into a command line.
  for (const m of mods) {
    assert.ok(!/[<>]/.test(m.name), `name contains markup: ${m.name}`);
    assert.ok(!/data-type/.test(m.name), `name leaked an attribute: ${m.name}`);
  }

  // ---- workshop id parsing ----------------------------------------------
  assert.strictEqual(
    workshopIdFromUrl('https://steamcommunity.com/sharedfiles/filedetails/?id=463939057'),
    '463939057', 'id from the sharedfiles URL'
  );
  assert.strictEqual(workshopIdFromUrl('https://example.com/?id=42'), '42', 'id from any URL');
  assert.strictEqual(workshopIdFromUrl('https://example.com/nothing'), '', 'no id yields empty');

  // ---- write, then read back: the round trip must be lossless -----------
  const written = writeModPreset(mods, { title: 'EEM' });
  assert.ok(/<meta name="arma:Type" content="list" \/>/.test(written), 'export carries the arma:Type marker');
  assert.ok(/ModContainer/.test(written), 'export uses the row shape the launcher expects');
  const back = readModPreset(written);
  assert.ok(back.meta.isPreset, 'our own export is recognised as a preset by our reader');
  assert.strictEqual(back.mods.length, 4, 'round trip keeps every mod');
  for (let i = 0; i < mods.length; i += 1) {
    assert.strictEqual(back.mods[i].name, mods[i].name, `round trip name ${i}`);
    assert.strictEqual(back.mods[i].workshopId, mods[i].workshopId, `round trip id ${i}`);
  }
  // An ampersand must survive export (escaped) and import (decoded).
  assert.ok(written.includes('&amp;'), 'ampersand is escaped on export');
  assert.strictEqual(back.mods[2].name, 'My Local Mod & Friends', 'ampersand round trips');

  // ---- toModEntries (wire shape) -----------------------------------------
  const entries = toModEntries(mods);
  assert.strictEqual(entries.length, 4, 'entries produced');
  assert.strictEqual(entries[1].workshopId, '463939057', 'workshop id reaches the wire shape');
  assert.strictEqual(entries[2].workshopId, '', 'local mod has an empty id on the wire');

  // ---- the -mod= line ----------------------------------------------------
  assert.strictEqual(
    buildModArgument([{ name: 'ACE' }, { name: '@CBA' }]),
    '@EEM;@ACE;@CBA', 'EEM first, folders normalised'
  );
  // @EEM-TEST must be folded into @EEM: the same PBO twice would make Arma
  // initialise the addon twice.
  const both = buildModArgument([{ folder: '@EEM' }, { folder: '@EEM-TEST' }]);
  assert.strictEqual(both, '@EEM', 'the test variant is dropped, not doubled');
  assert.ok(!/@EEM-TEST/i.test(both), 'the test folder never reaches the command line');
  // Unless the caller really wants the test build.
  assert.strictEqual(
    buildModArgument([{ folder: '@EEM-TEST' }], { includeEem: false, eemFolder: '@EEM-TEST' }),
    '@EEM-TEST', 'includeEem:false lets the test build through'
  );
  // Hostile input must not reach the command line.
  const hostile = buildModArgument([
    { name: 'a;rm -rf /' },
    { name: 'has space' },
    { name: '../../etc' },
    { name: '' },
    { name: 'Good' }
  ]);
  assert.ok(!/rm -rf/.test(hostile), 'a shell metacharacter never reaches -mod');
  assert.ok(!/ /.test(hostile), 'spaces are rejected');
  assert.ok(!/\.\./.test(hostile), 'traversal is rejected');
  assert.ok(hostile.endsWith('@Good'), 'a legitimate mod still gets through');
  // Duplicates collapse.
  assert.strictEqual(buildModArgument([{ name: 'ACE' }, { name: 'ace' }]), '@EEM;@ACE', 'duplicates collapse case-insensitively');

  // ---- scanning the game folder ------------------------------------------
  assert.ok(!looksLikeArmaRoot(os.tmpdir()), 'a temp dir is not an Arma root');
  assert.deepStrictEqual(scanLocalMods(path.join(os.tmpdir(), 'eem-does-not-exist')), [], 'a missing dir yields []');

  // Build a fake Arma root: arma3_x64.exe plus two @mod folders.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-arma-'));
  try {
    fs.writeFileSync(path.join(root, 'arma3_x64.exe'), 'MZ');
    assert.ok(looksLikeArmaRoot(root), 'a dir with arma3_x64.exe is an Arma root');

    fs.mkdirSync(path.join(root, '@FakeMod', 'addons'), { recursive: true });
    fs.writeFileSync(path.join(root, '@FakeMod', 'addons', 'f.pbo'), 'x');
    fs.writeFileSync(path.join(root, '@FakeMod', 'mod.cpp'),
      'version = "1.2.3";\nname = "Fake Mod";\nauthor = "x";\n');
    fs.writeFileSync(path.join(root, '@FakeMod', '$PBOPREFIX$'), 'fakemod');

    // An @folder with no addons/ is not a mod and must be ignored.
    fs.mkdirSync(path.join(root, '@EmptyDir'), { recursive: true });
    // A stray file starting with @ is not a folder.
    fs.writeFileSync(path.join(root, '@notafolder'), 'x');

    const found = scanLocalMods(root);
    assert.strictEqual(found.length, 1, 'only the real mod folder is listed');
    assert.strictEqual(found[0].folder, '@FakeMod', 'folder name');
    assert.strictEqual(found[0].name, 'Fake Mod', 'name read from mod.cpp');
    assert.strictEqual(found[0].version, '1.2.3', 'version read from mod.cpp');
    assert.strictEqual(found[0].prefix, 'fakemod', '$PBOPREFIX$ read');
    assert.ok(found[0].usable, 'a mod with a PBO is usable');
    assert.strictEqual(buildModArgument(found), '@EEM;@FakeMod', 'scanned mods feed the -mod line');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }

  // ---- decoder ------------------------------------------------------------
  assert.strictEqual(decodeEntities('a &amp; b'), 'a & b', 'amp');
  assert.strictEqual(decodeEntities('&lt;x&gt;'), '<x>', 'angle brackets');
  assert.strictEqual(decodeEntities('&#65;&#66;'), 'AB', 'decimal entities');
  assert.strictEqual(decodeEntities('&#x41;'), 'A', 'hex entities');
  // Order matters: &amp; last, so "&amp;lt;" decodes to the literal "&lt;".
  assert.strictEqual(decodeEntities('&amp;lt;'), '&lt;', 'double-encoded text is not over-decoded');

  return 'armamods: content-based preset id, parse 4 mods + ids + local/steam, lossless export round-trip, -mod= hardening (no @EEM-TEST, no shell metachars), local folder scan';
}

module.exports = { test };
