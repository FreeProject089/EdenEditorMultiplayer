// Self-test of the RPT watcher used by tools\test_game.bat. It launches nothing:
// it runs the watcher with --no-launch against a fabricated RPT, and proves each
// exit code can actually be produced (a verdict tool that can only say "ok" is
// not one).
//
//   node tools/rpt_wait.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'rpt_wait.cjs');
const { judge, launchArgs } = require('./rpt_wait.cjs');

let passed = 0;
const failures = [];
async function t(name, fn) {
  try { await fn(); passed += 1; console.log('  ok  ' + name); }
  catch (e) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
}

/** Run the watcher against a dir, writing `rptText` into it shortly AFTER start. */
function run(rptText, extra = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-rpt-'));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, '--no-launch', '--rpt-dir', dir, ...extra], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    if (rptText !== null) setTimeout(() => fs.writeFileSync(path.join(dir, 'arma3_x64_test.rpt'), rptText), 400);
    child.on('close', (code) => { fs.rmSync(dir, { recursive: true, force: true }); resolve({ code, out }); });
  });
}

console.log('\nrpt_wait self-test\n');

await t('judge: parses the DONE line with counts and the failed list', () => {
  const v = judge('x\n[EEM-AT] DONE pass=31 fail=1 skip=3 failed=["AT13.menuContent"]\n');
  assert.deepEqual([v.done.pass, v.done.fail, v.done.skip], [31, 1, 3]);
  assert.equal(v.done.failed, '["AT13.menuContent"]');
});
await t('judge: engine errors are collected, plain log lines are not', () => {
  const v = judge('ok line\nError in expression <x>\n21:38 XML parsing error: empty attribute name\nfine\n');
  assert.equal(v.errors.length, 2);
  assert.equal(judge('nothing here').done, null);
});
await t('launch args: goes straight to Eden, keeps the RPT, loads the test mod', () => {
  const a = launchArgs({ mod: '@EEM-TEST', args: [] });
  for (const f of ['-mod=@EEM-TEST', '-noSplash', '-skipIntro', '-world=empty', '-editor']) assert.ok(a.includes(f), 'missing ' + f);
  assert.ok(!a.includes('-noLogs'), '-noLogs would suppress the RPT the verdict is read from');
});
await t('exit 0: DONE fail=0 and no engine error', async () => {
  const r = await run('boot\n[EEM-AT] DONE pass=31 fail=0 skip=3 failed=[]\n', ['--timeout', '10']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /DONE pass=31 fail=0 skip=3/);
});
await t('exit 1: DONE with a failing check', async () => {
  const r = await run('[EEM-AT] DONE pass=30 fail=1 skip=3 failed=["AT12.x"]\n', ['--timeout', '10']);
  assert.equal(r.code, 1, r.out);
});
await t('exit 1: DONE fail=0 but an engine error in the RPT (a stale-PBO style false pass)', async () => {
  const r = await run('Error in expression <lbAdd>\n[EEM-AT] DONE pass=31 fail=0 skip=3 failed=[]\n', ['--timeout', '10']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /engine errors/);
});
await t('--allow-errors turns that last case into a pass', async () => {
  const r = await run('Error in expression <lbAdd>\n[EEM-AT] DONE pass=31 fail=0 skip=3 failed=[]\n', ['--timeout', '10', '--allow-errors']);
  assert.equal(r.code, 0, r.out);
});
await t('exit 2: no DONE line before the timeout', async () => {
  const r = await run('[EEM] preInit: defaults ready\n', ['--timeout', '3']);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /TIMEOUT/);
});
await t('exit 4 on a missing --exe, and --dry-run launches nothing', () => {
  const a = spawnSync(process.execPath, [SCRIPT, '--exe', 'C:\\definitely\\not\\here.exe'], { encoding: 'utf8' });
  assert.equal(a.status, 4);
  const b = spawnSync(process.execPath, [SCRIPT, '--dry-run', '--exe', 'C:\\x\\arma3_x64.exe'], { encoding: 'utf8' });
  assert.equal(b.status, 0);
  assert.match(b.stdout, /would run:.*-editor/);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
