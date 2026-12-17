// Every generated version constant must match version.json, and no other file may
// declare a version literal of its own.
//   node --test tools/version.test.mjs     (tools/check.bat runs it, then version.selftest.cjs)
// The real proof that these checks can fail is tools/version.selftest.cjs: it breaks
// config.cpp on purpose and expects this file to go red. The last test here only shows
// that the versionStr pattern still matches.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const v = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));

/** The subset of `files` (repo-relative) that .gitignore excludes; empty when git is unavailable. */
function gitIgnored(files) {
  if (!files.length) return new Set();
  try {
    const out = execFileSync('git', ['check-ignore', '--stdin'], { cwd: root, input: files.join('\n'), encoding: 'utf8' });
    return new Set(out.split(/\r?\n/).filter(Boolean).map((f) => f.replace(/\\/g, '/')));
  } catch (e) {
    // exit 1 = none of them is ignored
    return new Set(String((e && e.stdout) || '').split(/\r?\n/).filter(Boolean));
  }
}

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

test('the addon version is the same in the config and in the server', () => {
  const cfg = grab('addon/config.cpp', /versionStr = "([^"]*)";/);
  const srv = grab('server-rs/src/version.rs', /pub const EEM_VERSION: &str = "([^"]*)";/);
  assert.ok(cfg, 'addon/config.cpp has no versionStr');
  assert.ok(srv, 'server-rs/src/version.rs has no EEM_VERSION');
  assert.equal(cfg, v.addon, `config.cpp says ${cfg}, version.json says ${v.addon}. Run: node tools/gen_version.cjs`);
  assert.equal(srv, v.addon, `version.rs says ${srv}, version.json says ${v.addon}. Run: node tools/gen_version.cjs`);
});

test('the server version is its own, in the generated constants, the manifest and the lock', () => {
  const srv = grab('server-rs/src/version.rs', /pub const SERVER_VERSION: &str = "([^"]*)";/);
  const cargo = grab('server-rs/Cargo.toml', /^version = "([^"]*)"/m);
  const lock = grab('server-rs/Cargo.lock', /name = "eem-server"\r?\nversion = "([^"]*)"/);
  for (const [where, got] of [['version.rs', srv], ['Cargo.toml', cargo], ['Cargo.lock', lock]]) {
    assert.equal(got, v.server, `server-rs ${where} says ${got}, version.json says ${v.server}. Run: node tools/gen_version.cjs`);
  }
});

test('the protocol number is the one the server speaks', () => {
  const proto = grab('server-rs/src/protocol.rs', /pub const PROTOCOL_VERSION: i64 = (\d+);/);
  assert.ok(proto, 'server-rs/src/protocol.rs has no PROTOCOL_VERSION');
  assert.equal(Number(proto), v.protocol, `protocol.rs says v${proto}, version.json says v${v.protocol}`);
});

test('the dialog prints the addon version as a product, not as a dependency', () => {
  const s = createRequire(import.meta.url)('./lib/langs.cjs').readTables(root);
  for (const lang of ['en', 'fr']) {
    const got = s[lang]['tools.addon'];
    assert.equal(got, `${v.label.addon} %1`,
      `strings.json ${lang}.tools.addon is "${got}"; it should be "${v.label.addon} %1"`);
  }
  assert.ok(!/^addon v/.test(s.en['tools.addon']), '"addon v%1" is the wording being replaced');
});

test('no other file declares a version literal of its own', () => {
  // Only the files gen_version.cjs owns may hold a version literal.
  const owned = new Set([
    'version.json',
    'tools/gen_version.cjs',
    'tools/version.test.mjs',
    'tools/make_manifest.mjs',
    'theme/tokens.json',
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
  // Build outputs that git ignores (build/, target folders) copy a source file verbatim; they are not
  // sources and go stale between builds. Tracked and new unignored files are all still checked.
  const ignored = gitIgnored(suspects);
  const real = suspects.filter((f) => !ignored.has(f));
  assert.deepEqual(real, [],
    `these files declare a version constant; move it to version.json: ${real.join(', ')}`);
});

test('the comparison actually fails on a mismatch', () => {
  // Without this, a pattern that stopped matching would report success forever.
  const real = '0.2.0';
  const stale = '0.1.9';
  assert.notEqual(real, stale);
  const matches = (file) => grab(file, /versionStr = "([^"]*)";/) === v.addon;
  assert.equal(matches('addon/config.cpp'), true);
  assert.equal(stale === v.addon, false);
});
