#!/usr/bin/env node
// Tests for security/deps.mjs, the AGENTS.md rule 3 check. Both directions, as for every rule here: it fires on
// the breach and stays quiet on the fixed form. The manifests are fed in memory; the last case runs it on the
// repository itself.
//
//   node security/deps.test.mjs

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDeps, readManifest, lockPackages, agentsAllowList, APP_ALLOWED } from './deps.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const failures = [];
function t(name, fn) {
  try { fn(); passed += 1; console.log('  ok  ' + name); } catch (e) {
    failures.push(name + ': ' + (e && e.message ? e.message : String(e)));
    console.log('  FAIL ' + name + '\n       ' + (e && e.message ? e.message : String(e)));
  }
}

const SERVER = '[package]\nname = "eem-server"\nversion = "0.6.0"\n\n[[bin]]\nname = "eem"\npath = "src/bin/eem.rs"\n\n[dependencies]\n\n[profile.release]\nlto = true\n';
const SERVER_LOCK = 'version = 4\n\n[[package]]\nname = "eem-server"\nversion = "0.6.0"\n';
const COMMON = '[package]\nname = "eem-common"\nversion = "0.1.0"\n\n[dependencies]\n';
const APP = [
  '[package]', 'name = "eem-app"', 'build = "build.rs"', '',
  '[dependencies]',
  'eem-common = { path = "../eem-common" }',
  'eframe = { version = "0.38", default-features = false, features = ["glow"] }',
  'miniz_oxide = "0.8"', '',
  "[target.'cfg(windows)'.dependencies]",
  'windows-sys = { version = "0.59", features = [',
  '  "Win32_Foundation",', '  "Win32_UI_WindowsAndMessaging",', '] }', '',
  '[dev-dependencies]',
  'egui_kittest = { version = "0.38", features = ["wgpu"] }',
  'image = { version = "0.25", default-features = false }', '',
  '[profile.release]', 'lto = true', ''
].join('\n');
const AGENTS = '## 2. Four hard rules\n\n1. **No breaking change.** x\n2. **Never trust.** y\n3. **No runtime dependency.** Zero npm packages. The native app is the one exception: a\n   short list of crates compiled into the executable (`eframe`, `miniz_oxide`, `windows-sys`; see\n   `docs/dev/app.md`), and every crate added there ships.\n4. **No secrets.** z\n';

function repo(over) {
  const files = Object.assign({
    'server-rs/Cargo.toml': SERVER, 'server-rs/Cargo.lock': SERVER_LOCK,
    'eem-common/Cargo.toml': COMMON, 'eem-common/Cargo.lock': 'version = 4\n\n[[package]]\nname = "eem-common"\nversion = "0.1.0"\n',
    'app-native/Cargo.toml': APP, 'AGENTS.md': AGENTS
  }, over || {});
  return (rel) => (rel in files && files[rel] !== null ? files[rel] : null);
}
const titles = (r) => r.findings.map((x) => x.title).join(' | ');

console.log('dependency policy tests');

t('the readers: manifest tables (inline, target, multi-line), lock packages, the rule 3 list', () => {
  const m = readManifest(APP);
  assert.equal(m.name, 'eem-app');
  assert.deepEqual(m.deps.dependencies.map((d) => d.name).sort(), ['eem-common', 'eframe', 'miniz_oxide', 'windows-sys']);
  assert.equal(m.deps.dependencies.find((d) => d.name === 'eem-common').path, '../eem-common');
  assert.deepEqual(m.deps['dev-dependencies'].map((d) => d.name), ['egui_kittest', 'image']);
  assert.deepEqual(readManifest('[package]\nname = "x"\n[dependencies.serde]\nversion = "1"\n').deps.dependencies.map((d) => d.name), ['serde']);
  assert.deepEqual(lockPackages(SERVER_LOCK + '\n[[package]]\nname = "libc"\nversion = "0.2"\n'), ['eem-server', 'libc']);
  assert.deepEqual(agentsAllowList(AGENTS), ['eframe', 'miniz_oxide', 'windows-sys']);
});

t('the fixed form is clean: std-only server and shared crate, the allowed app crates, rule 3 in step', () => {
  const r = checkDeps('', repo());
  assert.deepEqual(r.findings, [], titles(r));
});

t('a crate in server-rs [dependencies] is a breach', () => {
  const r = checkDeps('', repo({ 'server-rs/Cargo.toml': SERVER.replace('[dependencies]\n', '[dependencies]\nserde = "1"\n') }));
  assert.match(titles(r), /server-rs: dependency serde/);
});

t('a crate only in server-rs/Cargo.lock (pulled in sideways) is a breach', () => {
  const r = checkDeps('', repo({ 'server-rs/Cargo.lock': SERVER_LOCK + '\n[[package]]\nname = "libc"\nversion = "0.2.150"\n' }));
  assert.match(titles(r), /server-rs: Cargo\.lock lists libc/);
});

t('server-rs build or dev dependencies are breaches too, and a missing lock file is one', () => {
  assert.match(titles(checkDeps('', repo({ 'server-rs/Cargo.toml': SERVER + '\n[build-dependencies]\ncc = "1"\n' }))), /dependency cc/);
  assert.match(titles(checkDeps('', repo({ 'server-rs/Cargo.toml': SERVER + '\n[dev-dependencies]\nproptest = "1"\n' }))), /dependency proptest/);
  assert.match(titles(checkDeps('', repo({ 'server-rs/Cargo.lock': null }))), /Cargo\.lock missing/);
});

t('eem-common with a dependency is a breach', () => {
  assert.match(titles(checkDeps('', repo({ 'eem-common/Cargo.toml': COMMON + 'serde_json = "1"\n' }))), /eem-common: dependency serde_json/);
});

t('a crate added to app-native, plain or per target, is a breach naming the rule', () => {
  const plain = checkDeps('', repo({ 'app-native/Cargo.toml': APP.replace('miniz_oxide = "0.8"', 'miniz_oxide = "0.8"\nreqwest = "0.12"') }));
  assert.match(titles(plain), /crate reqwest is not allowed/);
  assert.match(plain.findings[0].detail, /AGENTS\.md rule 3/);
  const target = checkDeps('', repo({ 'app-native/Cargo.toml': APP + "\n[target.'cfg(unix)'.dependencies]\nlibc = \"0.2\"\n" }));
  assert.match(titles(target), /crate libc is not allowed/);
  const build = checkDeps('', repo({ 'app-native/Cargo.toml': APP + '\n[build-dependencies]\nwinres = "0.1"\n' }));
  assert.match(titles(build), /crate winres is not allowed/);
});

t('eem-common from a registry instead of by path is a breach', () => {
  assert.match(titles(checkDeps('', repo({ 'app-native/Cargo.toml': APP.replace('eem-common = { path = "../eem-common" }', 'eem-common = "0.1"') }))), /eem-common from a registry/);
});

t('an unpinned test crate is a breach; the pinned ones are not', () => {
  assert.match(titles(checkDeps('', repo({ 'app-native/Cargo.toml': APP.replace('[dev-dependencies]\n', '[dev-dependencies]\ninsta = "1"\n') }))), /test crate insta is not pinned/);
});

t('rule 3 and the policy must name the same crates', () => {
  const r = checkDeps('', repo({ 'AGENTS.md': AGENTS.replace('`windows-sys`', '`windows-sys`, `serde`') }));
  assert.match(titles(r), /AGENTS\.md rule 3 and security\/deps\.mjs disagree/);
  assert.match(titles(checkDeps('', repo({ 'AGENTS.md': '# no rules here\n' }))), /crate list not found/);
});

t('an allowed crate the app no longer uses is reported, so the list stays real', () => {
  assert.match(titles(checkDeps('', repo({ 'app-native/Cargo.toml': APP.replace('miniz_oxide = "0.8"\n', '') }))), /miniz_oxide allowed but not used/);
});

t('this repository passes, and its AGENTS.md rule 3 names APP_ALLOWED', () => {
  const r = checkDeps(root);
  assert.deepEqual(r.findings, [], titles(r));
  assert.deepEqual(agentsAllowList(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8')), APP_ALLOWED.slice().sort());
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { for (const x of failures) console.log('  - ' + x); process.exit(1); }
