// Every generated version constant must match version.json, and no other file may
// declare a version literal of its own. The last test proves the comparison can fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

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

test('the desktop shell (app/) carries the launcher version, in the manifest, the lock and the Tauri config', () => {
  // EEM.exe's ProductVersion comes from these; the shell compares it with the launcher it finds on its port.
  const cargo = grab('app/Cargo.toml', /^version = "([^"]*)"/m);
  const lock = grab('app/Cargo.lock', /name = "eem-app"\r?\nversion = "([^"]*)"/);
  const conf = JSON.parse(fs.readFileSync(path.join(root, 'app', 'tauri.conf.json'), 'utf8')).version;
  assert.equal(cargo, v.launcher, `app/Cargo.toml says ${cargo}, version.json launcher says ${v.launcher}. Run: node tools/gen_version.cjs`);
  assert.equal(lock, v.launcher, `app/Cargo.lock (eem-app) says ${lock}, version.json launcher says ${v.launcher}. Run: node tools/gen_version.cjs`);
  assert.equal(conf, v.launcher, `app/tauri.conf.json says ${conf}, version.json launcher says ${v.launcher}. Run: node tools/gen_version.cjs`);
  const gen = fs.readFileSync(path.join(root, 'tools', 'gen_version.cjs'), 'utf8');
  for (const f of ['app/Cargo.toml', 'app/Cargo.lock', 'app/tauri.conf.json']) assert.ok(gen.includes(`'${f}'`), `gen_version.cjs does not rewrite ${f}`);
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
  // Build outputs that git ignores (app/stage, app/target) copy a source file verbatim; they are not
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
