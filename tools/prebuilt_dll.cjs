#!/usr/bin/env node
// The one copy of the extension DLL that lives in git: prebuilt/EEM_x64.dll, with a stamp beside it.
//
//   node tools/prebuilt_dll.cjs            check: the stamp matches the DLL and the current extension source
//   node tools/prebuilt_dll.cjs --update   after extension\build.bat: copy build/dll/EEM_x64.dll here, rewrite the stamp
//   node tools/prebuilt_dll.cjs --selftest prove the check can fail (a changed source, a swapped DLL)
//
// Why it exists: build/ left git, and the DLL needs MSVC, which an SQF contributor or the Linux release
// job does not have. tools/pack_pbo.py ships this copy when no newer local build sits in build/dll.
//
// What the check proves, and what it does not: the stamp records the source hash at --update time and the
// DLL's own hash. A source edit without a rebuild fails here, and so does a DLL swapped by hand. It does
// NOT prove the DLL was compiled from that source (MSVC output is not reproducible byte for byte, so there
// is nothing to compare against). It catches the forgotten refresh, which is the mistake people make.
// tools/check.bat runs the check and the self-test.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const DLL = 'EEM_x64.dll';
// What the DLL is built from: the C++ and the compiler line in build.bat.
const SOURCES = ['extension/eem_extension.cpp', 'extension/cloudflared_pin.h', 'extension/build.bat'];

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
// Line endings depend on the checkout (.gitattributes, core.autocrlf), the code does not.
const sourceHash = (root) => sha(Buffer.concat(SOURCES.map((s) => Buffer.from(fs.readFileSync(path.join(root, s), 'utf8').replace(/\r\n?/g, '\n') + '\0' + s + '\0'))));
const paths = (root) => ({ dll: path.join(root, 'prebuilt', DLL), stamp: path.join(root, 'prebuilt', DLL + '.json'), built: path.join(root, 'build', 'dll', DLL) });

/** -> string[] of problems, empty when the prebuilt DLL and its stamp agree with the tree. */
function check(root) {
  const p = paths(root);
  if (!fs.existsSync(p.dll)) return ['prebuilt/' + DLL + ' is missing'];
  let st;
  try { st = JSON.parse(fs.readFileSync(p.stamp, 'utf8')); } catch (e) { return ['prebuilt/' + DLL + '.json is missing or unreadable']; }
  const out = [];
  if (st.dllSha256 !== sha(fs.readFileSync(p.dll))) out.push('prebuilt/' + DLL + ' is not the file its stamp describes (replaced by hand?): run extension\\build.bat, then node tools/prebuilt_dll.cjs --update');
  if (st.sourceSha256 !== sourceHash(root)) out.push(SOURCES.join(' or ') + ' changed since prebuilt/' + DLL + ' was built: run extension\\build.bat, then node tools/prebuilt_dll.cjs --update');
  return out;
}

function update(root) {
  const p = paths(root);
  if (!fs.existsSync(p.built)) throw new Error('build/dll/' + DLL + ' is missing: run extension\\build.bat first');
  // A DLL older than the source it claims to come from is the stale case this file exists to stop.
  const newest = Math.max(...SOURCES.map((s) => fs.statSync(path.join(root, s)).mtimeMs));
  if (fs.statSync(p.built).mtimeMs + 1000 < newest) throw new Error('build/dll/' + DLL + ' is older than the extension source: rebuild it with extension\\build.bat first');
  fs.mkdirSync(path.dirname(p.dll), { recursive: true });
  fs.copyFileSync(p.built, p.dll);
  const st = { dllSha256: sha(fs.readFileSync(p.dll)), sourceSha256: sourceHash(root), sources: SOURCES, bytes: fs.statSync(p.dll).size };
  fs.writeFileSync(p.stamp, JSON.stringify(st, null, 2) + '\n');
  return st;
}

/** A checker never seen failing is not believed: break a copy both ways and expect both refusals. */
function selftest() {
  const os = require('node:os');
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-prebuilt-'));
  try {
    for (const s of SOURCES) { fs.mkdirSync(path.dirname(path.join(t, s)), { recursive: true }); fs.writeFileSync(path.join(t, s), 'int x;\r\n'); }
    fs.mkdirSync(path.join(t, 'build', 'dll'), { recursive: true });
    fs.writeFileSync(path.join(t, 'build', 'dll', DLL), 'MZ fake');
    update(t);
    const fails = [];
    if (check(t).length) fails.push('a fresh stamp was refused: ' + check(t).join('; '));
    fs.writeFileSync(path.join(t, SOURCES[0]), 'int x;\n'); // same code, other line ending: still fine
    if (check(t).length) fails.push('a line-ending change was taken for a source change');
    fs.writeFileSync(path.join(t, SOURCES[0]), 'int y;\n');
    if (!check(t).some((m) => /changed since/.test(m))) fails.push('a source edit without a rebuild was not caught');
    update(t);
    fs.writeFileSync(paths(t).dll, 'MZ other');
    if (!check(t).some((m) => /not the file its stamp describes/.test(m))) fails.push('a DLL swapped by hand was not caught');
    return fails;
  } finally { fs.rmSync(t, { recursive: true, force: true }); }
}

module.exports = { check, update, selftest, sourceHash, SOURCES };

if (require.main === module) {
  const a = process.argv.slice(2);
  try {
    if (a.includes('--update')) {
      const st = update(ROOT);
      console.log('prebuilt_dll: prebuilt/' + DLL + ' updated (' + st.bytes + ' bytes); commit it with its .json stamp');
    } else if (a.includes('--selftest')) {
      const f = selftest();
      if (f.length) { for (const m of f) console.error('prebuilt_dll selftest: ' + m); process.exit(1); }
      console.log('prebuilt_dll selftest: OK (fresh stamp accepted, stale source and swapped DLL refused)');
    } else {
      const pr = check(ROOT);
      if (pr.length) { for (const m of pr) console.error('prebuilt_dll: ' + m); process.exit(1); }
      console.log('prebuilt_dll: OK, prebuilt/' + DLL + ' matches its stamp and the extension source');
    }
  } catch (e) { console.error('prebuilt_dll: ' + e.message); process.exit(1); }
}
