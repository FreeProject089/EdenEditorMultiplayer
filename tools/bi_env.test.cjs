// Unit test of the BetterInstaller rebuild environment. node tools/bi_env.test.cjs
const assert = require('node:assert/strict');
const b = require('./lib/bi_env.cjs');
let n = 0;
const t = (name, f) => { f(); n++; console.log('  ok  ' + name); };

t('low-memory env is set by default', () => {
  const e = b.cargoEnv({ PATH: 'x' }, 'i.ico');
  assert.equal(e.CARGO_BUILD_JOBS, '1');
  assert.equal(e.CARGO_PROFILE_RELEASE_LTO, 'false');
  assert.equal(e.CARGO_PROFILE_RELEASE_CODEGEN_UNITS, '16');
  assert.equal(e.BI_ICON, 'i.ico');
  assert.equal(e.PATH, 'x');
});
t('an explicit value in the environment wins', () => {
  assert.equal(b.cargoEnv({ CARGO_BUILD_JOBS: '4' }, 'i').CARGO_BUILD_JOBS, '4');
});
t('EEM_BI_FULL_BUILD keeps cargo defaults', () => {
  const e = b.cargoEnv({ EEM_BI_FULL_BUILD: '1' }, 'i');
  assert.equal(e.CARGO_BUILD_JOBS, undefined);
  assert.deepEqual(b.lowMemEnv({ EEM_BI_FULL_BUILD: '1' }), {});
});
const list = 'stable-x86_64-pc-windows-msvc (default)\n1.96.0-x86_64-pc-windows-msvc\n1.98.1-x86_64-pc-windows-msvc\n1.100.0-x86_64-pc-windows-msvc\nnightly-x86_64-pc-windows-msvc\n';
t('toolchains are sorted numerically, newest first', () => {
  assert.deepEqual(b.parseToolchains(list), ['1.100.0', '1.98.1', '1.96.0']);
});
t('the newest toolchain is picked', () => {
  assert.deepEqual(b.pickToolchain({}, list), ['+1.100.0']);
});
t('a toolchain that does not run is skipped', () => {
  assert.deepEqual(b.pickToolchain({}, list, (v) => v !== '1.100.0'), ['+1.98.1']);
});
t('EEM_BI_TOOLCHAIN wins, with or without the plus', () => {
  assert.deepEqual(b.pickToolchain({ EEM_BI_TOOLCHAIN: '1.96.0' }, list), ['+1.96.0']);
  assert.deepEqual(b.pickToolchain({ EEM_BI_TOOLCHAIN: '+1.96.0' }, list), ['+1.96.0']);
});
t('no numeric toolchain gives cargo\'s default', () => {
  assert.deepEqual(b.pickToolchain({}, 'stable-x86_64 (default)\n'), []);
  assert.deepEqual(b.pickToolchain({}, ''), []);
});
t('OOM and rustc crashes get a hint, ordinary errors do not', () => {
  assert.match(b.failureHint('memory allocation of 8388608 bytes failed'), /out of memory/);
  assert.match(b.failureHint('error: process didn\'t exit successfully: rustc (exit code: 0xc0000409, STATUS_STACK_BUFFER_OVERRUN)'), /EEM_BI_TOOLCHAIN/);
  assert.equal(b.failureHint('error[E0425]: cannot find value `x`'), '');
});
console.log('bi_env: ' + n + ' passed');
