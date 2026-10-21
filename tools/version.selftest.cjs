'use strict';
// Negative check for tools/version.test.mjs, run by hand and by check.bat.
//
// A checker that has never failed is a checker nobody can trust, so this breaks
// the version on purpose, proves the test notices, and puts it back. If the
// restore fails half way the file is left on 0.1.9 and git status says so.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const target = path.join(root, 'addon', 'config.cpp');
const before = fs.readFileSync(target, 'utf8');
// Break whatever version is current, so a version bump never breaks the fixture.
const stale = before.replace(/versionStr = "[^"]+";/, 'versionStr = "0.0.0-stale";');

if (stale === before) {
  console.error('selftest: could not find a versionStr line to break. Fix the fixture.');
  process.exit(1);
}

const restore = () => fs.writeFileSync(target, before);

try {
  fs.writeFileSync(target, stale);
  let out = '';
  let code = 0;
  try {
    out = execFileSync(process.execPath, ['--test', path.join(root, 'tools', 'version.test.mjs')], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    out = `${e.stdout || ''}${e.stderr || ''}`;
    code = e.status || 1;
  }
  const caught = code !== 0 && /versionStr|config\.cpp says/.test(out);
  if (!caught) {
    console.error('selftest: FAILED - the version test passed on a deliberately stale file.');
    console.error('That means its pattern stopped matching, and it is now reporting nothing.');
    process.exit(1);
  }
  console.log('selftest: the version test does fail on a stale file. It can be believed.');
} finally {
  restore();
}
