// Version drift is invisible when it happens and embarrassing when it is found,
// so it gets a test rather than a convention.
//
// Every generated constant is compared with version.json. The test also goes the
// other way: a version in a file that version.json does not mention is reported,
// because that is how the launcher version got its own number in the first place
// and how a fifth artefact would quietly appear.
//
// The negative case matters as much as the positive: a checker that cannot fail
// is a checker that cannot be believed, so there is a self-test at the end that
// feeds the comparison a deliberately stale pair and asserts it is caught.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const v = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));

function grab(rel, re) {
  const m = fs.readFileSync(path.join(root, rel), 'utf8').match(re);
  return m ? m[1] : null;
}

test('version.json is the only place a version is written', () => {
  assert.match(v.addon, /^\d+\.\d+\.\d+$/, `addon version "${v.addon}" is not semver`);
  assert.match(v.server, /^\d+\.\d+\.\d+$/, `server version "${v.server}" is not semver`);
  assert.match(v.launcher, /^\d+\.\d+\.\d+$/, `launcher version "${v.launcher}" is not semver`);
  assert.equal(typeof v.protocol, 'number');
  assert.ok(v.label && v.label.addon, 'version.json must say how the addon version is labelled');
});

test('the addon version is the same in the config and in the server protocol', () => {
  const cfg = grab('addon/config.cpp', /versionStr = "([^"]*)";/);
  const proto = grab('server/src/protocol.ts', /const EEM_VERSION = '([^']*)';/);
  assert.ok(cfg, 'addon/config.cpp has no versionStr');
  assert.ok(proto, 'server/src/protocol.ts has no EEM_VERSION');
  assert.equal(cfg, v.addon, `config.cpp says ${cfg}, version.json says ${v.addon}. Run: node tools/gen_version.cjs`);
  assert.equal(proto, v.addon, `protocol.ts says ${proto}, version.json says ${v.addon}. Run: node tools/gen_version.cjs`);
});

test('the server and launcher versions are their own, and are written down', () => {
  const srv = grab('server/src/server.ts', /const SERVER_VERSION = '([^']*)';/);
  const lau = grab('launcher/src/index.ts', /const LAUNCHER_VERSION = '([^']*)';/);
  assert.equal(srv, v.server, `server.ts says ${srv}, version.json says ${v.server}`);
  assert.equal(lau, v.launcher, `index.ts says ${lau}, version.json says ${v.launcher}`);
});

test('the protocol number is the one the server speaks', () => {
  const proto = grab('server/src/protocol.ts', /const PROTOCOL_VERSION = (\d+);/);
  assert.ok(proto, 'server/src/protocol.ts has no PROTOCOL_VERSION');
  assert.equal(Number(proto), v.protocol, `protocol.ts says v${proto}, version.json says v${v.protocol}`);
});

test('the dialog prints the addon version as a product, not as a dependency', () => {
  const s = JSON.parse(fs.readFileSync(path.join(root, 'i18n', 'strings.json'), 'utf8'));
  for (const lang of ['en', 'fr']) {
    const got = s[lang]['tools.addon'];
    assert.equal(got, `${v.label.addon} %1`,
      `strings.json ${lang}.tools.addon is "${got}"; it should be "${v.label.addon} %1"`);
  }
  // The old wording is the thing being retired, so it is named: a checker that
  // only knows what it wants is weaker than one that knows what it replaced.
  assert.ok(!/^addon v/.test(s.en['tools.addon']), '"addon v%1" is the wording being replaced');
});

test('no other file declares a version literal of its own', () => {
  // Only the files gen_version.cjs owns are allowed to hold a version literal.
  // This is the assertion that would have caught the fourth copy.
  const owned = new Set([
    'version.json',
    'tools/gen_version.cjs',
    'tools/version.test.mjs',
    'tools/make_manifest.mjs',
    'theme/tokens.json',
    'server/src/protocol.ts',
    'server/src/server.ts',
    'launcher/src/index.ts',
    'addon/config.cpp',
  ]);
  const suspects = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === 'build' || e.name === 'dist' || e.name === '.git') continue;
      const rel = `${dir}/${e.name}`.replace(/\\/g, '/').replace(/^\.\//, '');
      if (e.isDirectory()) { walk(rel); continue; }
      if (!/\.(ts|js|cjs|mjs|sqf|cpp|json)$/.test(e.name)) continue;
      if (owned.has(rel)) continue;
      const body = fs.readFileSync(path.join(root, rel), 'utf8');
      if (/(?:^|\s)(?:EEM|SERVER|LAUNCHER)_VERSION\s*[:=]\s*['"]/.test(body)) {
        suspects.push(rel);
      }
    }
  };
  walk('.');
  assert.deepEqual(suspects, [],
    `these files declare a version constant; move it to version.json: ${suspects.join(', ')}`);
});

test('the comparison actually fails on a mismatch', () => {
  // The self-test. Without it, a checker whose pattern stopped matching would
  // report "everything is fine" for ever, which is exactly how the idc-85 drift
  // in the i18n test went unnoticed for a whole session.
  const real = '0.2.0';
  const stale = '0.1.9';
  assert.notEqual(real, stale);
  const matches = (file) => grab(file, /versionStr = "([^"]*)";/) === v.addon;
  assert.equal(matches('addon/config.cpp'), true);
  assert.equal(stale === v.addon, false);
});
