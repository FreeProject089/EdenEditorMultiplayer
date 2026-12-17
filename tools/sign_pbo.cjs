#!/usr/bin/env node
// Sign and verify the EEM PBOs with the owner's OWN key, through BI's Arma 3 Tools (DSSignFile /
// DSCheckSignatures). No crypto is implemented here: the tools do it.
//
//   node tools/sign_pbo.cjs [modDir]            sign every addons/*.pbo of modDir (default build/@EEM), then verify
//   node tools/sign_pbo.cjs [modDir] --check    verify only (exit 1 on an unsigned, stale or wrong signature)
//   node tools/sign_pbo.cjs [modDir] --after-pack   used by tools/pack_pbo.py: sign when a key is configured,
//                                               otherwise only warn that the old signature is now stale
//
// Where the private key comes from (never from the repo, never printed; only its file NAME is shown):
//   1. EEM_SIGN_KEY = full path to <name>.biprivatekey
//   2. tools/signing.local.json  { "privateKey": "D:\\keys\\EEM.biprivatekey" }   (untracked: .gitignore)
//   3. %LOCALAPPDATA%\EEM\signing.json, same shape
// The public <name>.bikey is taken from beside the private key (DSCreateKey writes both), else from
// keys/<name>.bikey at the repository root (the tracked copy), and copied to <modDir>/keys/.
//
// Where the Arma 3 Tools are: EEM_DSSIGN_DIR (the folder holding DSSignFile.exe), else the Arma 3 Tools
// registry key (HKCU\Software\Bohemia Interactive\arma 3 tools, value "path") + \DSSignFile, else the
// default Steam library path.
//
// Why re-sign every time: a .bisign covers the PBO bytes; pack_pbo.py rewrites the PBO, so the old
// signature no longer matches. verify() therefore refuses a .bisign older than its PBO, and, when the
// tools are present, asks DSCheckSignatures -deep whether it really matches.
//
// tools/workshop.cjs and tests/launcher_workshop.test.ts require the exports.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const LOCAL_CONFIG = path.join(root, 'tools', 'signing.local.json');

function isFile(p) { try { return fs.statSync(p).isFile(); } catch (_) { return false; } }
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } }

/** The folder that holds DSSignFile.exe and DSCheckSignatures.exe, or ''. */
function findTools(env) {
  const e = env || process.env;
  const cands = [];
  if (e.EEM_DSSIGN_DIR) cands.push(e.EEM_DSSIGN_DIR);
  if (process.platform === 'win32' && !e.EEM_DSSIGN_NO_REG) {
    try {
      const r = spawnSync('reg', ['query', 'HKCU\\Software\\Bohemia Interactive\\arma 3 tools', '/v', 'path'], { encoding: 'utf8', timeout: 3000, windowsHide: true });
      const m = /path\s+REG_SZ\s+(.+)/i.exec(r.stdout || '');
      if (m) cands.push(path.join(m[1].trim(), 'DSSignFile'));
    } catch (_) { /* no registry */ }
    cands.push('C:\\Program Files (x86)\\Steam\\steamapps\\common\\Arma 3 Tools\\DSSignFile');
  }
  for (const c of cands) if (isFile(path.join(c, 'DSSignFile.exe'))) return c;
  return '';
}

/** { key, source } or { key:'', why }. The path is resolved, never printed. */
function findKey(env, configFiles) {
  const e = env || process.env;
  const files = configFiles || [LOCAL_CONFIG, e.LOCALAPPDATA ? path.join(e.LOCALAPPDATA, 'EEM', 'signing.json') : ''].filter(Boolean);
  let key = '';
  let source = '';
  if (e.EEM_SIGN_KEY) { key = e.EEM_SIGN_KEY; source = 'EEM_SIGN_KEY'; }
  else {
    for (const f of files) {
      try {
        const j = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (j && typeof j.privateKey === 'string' && j.privateKey) { key = j.privateKey; source = path.basename(f); break; }
      } catch (_) { /* absent or unreadable: next */ }
    }
  }
  if (!key) return { key: '', why: 'no private key configured: set EEM_SIGN_KEY to the full path of your .biprivatekey, or write tools/signing.local.json {"privateKey": "..."} (untracked). See docs/dev/release.md, "Signing".' };
  if (!/\.biprivatekey$/i.test(key)) return { key: '', why: 'the configured key (' + source + ') is not a .biprivatekey file' };
  if (!isFile(key)) return { key: '', why: 'the configured key file (' + source + ', ' + path.basename(key) + ') does not exist' };
  const repo = path.resolve(root).toLowerCase() + path.sep;
  if (path.resolve(key).toLowerCase().startsWith(repo)) {
    // A key inside the working tree is one `git add -A` (or one build copy) away from a leak: refused.
    return { key: '', why: 'the private key sits inside the repository: move it outside (e.g. %USERPROFILE%\\keys) and point EEM_SIGN_KEY at it' };
  }
  return { key: path.resolve(key), source };
}

const keyName = (keyPath) => path.basename(keyPath).replace(/\.biprivatekey$/i, '');

function defaultRun(exe, args) {
  const r = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true, timeout: 120000 });
  return { status: r.status === null ? -1 : r.status, out: String(r.stdout || '') + String(r.stderr || '') };
}

function pbosIn(modDir) {
  const a = path.join(modDir, 'addons');
  if (!isDir(a)) return [];
  return fs.readdirSync(a).filter((f) => /\.pbo$/i.test(f)).map((f) => path.join(a, f));
}

/**
 * Sign every PBO of modDir with the key; copy the .bikey into keys/; then verify().
 * opts: { key, tools, run(exe,args)->{status,out}, bikeySearch: [dirs] }
 */
function signMod(modDir, opts) {
  const o = opts || {};
  if (!o.key) throw new Error('signing needs a private key');
  if (!o.tools) throw new Error('Arma 3 Tools not found (DSSignFile.exe): install "Arma 3 Tools" from Steam, or set EEM_DSSIGN_DIR');
  const run = o.run || defaultRun;
  const name = keyName(o.key);
  const pbos = pbosIn(modDir);
  if (!pbos.length) throw new Error('no PBO in ' + path.join(modDir, 'addons'));
  for (const pbo of pbos) {
    // Old signatures (any key) go first: a stale one left beside a fresh one is still a wrong signature.
    const base = path.basename(pbo);
    for (const f of fs.readdirSync(path.dirname(pbo))) {
      if (f.toLowerCase().startsWith(base.toLowerCase() + '.') && /\.bisign$/i.test(f)) fs.rmSync(path.join(path.dirname(pbo), f), { force: true });
    }
    const r = run(path.join(o.tools, 'DSSignFile.exe'), [o.key, pbo]);
    const sig = pbo + '.' + name + '.bisign';
    if (r.status !== 0 || !isFile(sig)) throw new Error('DSSignFile failed for ' + base + ' (exit ' + r.status + '): ' + r.out.replace(/\s+/g, ' ').slice(0, 300));
  }
  // The public key, from beside the private key or from the repo's keys/ (tracked; build/ is not).
  const bikeyName = name + '.bikey';
  const search = (o.bikeySearch || [path.dirname(o.key), path.join(root, 'keys')]);
  const pub = search.map((d) => path.join(d, bikeyName)).find(isFile);
  if (!pub) throw new Error(bikeyName + ' not found next to the private key or in keys/: DSCreateKey writes it beside the .biprivatekey');
  fs.mkdirSync(path.join(modDir, 'keys'), { recursive: true });
  const dst = path.join(modDir, 'keys', bikeyName);
  if (path.resolve(pub).toLowerCase() !== path.resolve(dst).toLowerCase()) fs.copyFileSync(pub, dst);
  return verifyMod(modDir, o);
}

/**
 * Every PBO must carry a .bisign for a key in keys/, not older than the PBO, and (tools present)
 * accepted by DSCheckSignatures -deep. -> { ok, problems: string[], checked: boolean }
 */
function verifyMod(modDir, opts) {
  const o = opts || {};
  const run = o.run || defaultRun;
  const problems = [];
  const keysDir = path.join(modDir, 'keys');
  const keys = isDir(keysDir) ? fs.readdirSync(keysDir).filter((f) => /\.bikey$/i.test(f)).map((f) => f.replace(/\.bikey$/i, '').toLowerCase()) : [];
  if (isDir(keysDir) && fs.readdirSync(keysDir).some((f) => /\.biprivatekey$/i.test(f))) problems.push('keys/ holds a PRIVATE key: remove it, it must never ship');
  const pbos = pbosIn(modDir);
  if (!pbos.length) problems.push('no PBO in addons/');
  for (const pbo of pbos) {
    const base = path.basename(pbo);
    const sigs = fs.readdirSync(path.dirname(pbo)).filter((f) => f.toLowerCase().startsWith(base.toLowerCase() + '.') && /\.bisign$/i.test(f));
    if (!sigs.length) { problems.push(base + ' is not signed (no .bisign beside it)'); continue; }
    const pboTime = fs.statSync(pbo).mtimeMs;
    for (const s of sigs) {
      const kn = s.slice(base.length + 1).replace(/\.bisign$/i, '').toLowerCase();
      if (!keys.includes(kn)) problems.push(s + ': no matching ' + kn + '.bikey in keys/');
      if (fs.statSync(path.join(path.dirname(pbo), s)).mtimeMs + 1000 < pboTime) problems.push(s + ' is older than ' + base + ': the PBO was repacked after signing, re-sign it (node tools/sign_pbo.cjs)');
    }
  }
  let checked = false;
  if (o.tools && !problems.length) {
    const r = run(path.join(o.tools, 'DSCheckSignatures.exe'), ['-deep', path.join(modDir, 'addons'), keysDir]);
    checked = true;
    if (r.status !== 0) problems.push('DSCheckSignatures refused the signature (exit ' + r.status + '): ' + r.out.replace(/\s+/g, ' ').trim().slice(0, 300));
  }
  return { ok: problems.length === 0, problems, checked };
}

module.exports = { findTools, findKey, signMod, verifyMod, keyName, LOCAL_CONFIG };

if (require.main === module) {
  const a = process.argv.slice(2);
  const modDir = path.resolve(a.find((x) => !x.startsWith('--')) || path.join(root, 'build', '@EEM'));
  const tools = findTools();
  const say = (m) => console.log('[sign] ' + m);
  try {
    if (a.includes('--check')) {
      const v = verifyMod(modDir, { tools });
      if (!tools) say('Arma 3 Tools not found: checked file names and dates only (no DSCheckSignatures)');
      if (!v.ok) { for (const p of v.problems) console.error('[sign] ' + p); process.exit(1); }
      say('OK ' + modDir + (v.checked ? ' (DSCheckSignatures -deep)' : ''));
      process.exit(0);
    }
    const k = findKey();
    if (!k.key) {
      if (a.includes('--after-pack')) {
        const v = verifyMod(modDir, { tools });
        if (!v.ok && fs.readdirSync(path.join(modDir, 'addons')).some((f) => /\.bisign$/i.test(f))) {
          say('WARNING the PBO was repacked and its old signature no longer matches; the Workshop build will refuse it until you re-sign: ' + k.why);
        } else if (!v.ok) {
          // A build that is unsigned says so: it is fine in local Eden, refused by servers that check
          // signatures and by tools/workshop.cjs. Silence here once read as "signed".
          say('UNSIGNED: ' + k.why);
        }
        process.exit(0);
      }
      console.error('[sign] ' + k.why);
      process.exit(1);
    }
    const v = signMod(modDir, { key: k.key, tools });
    say('signed with ' + keyName(k.key) + ' (key from ' + k.source + ')');
    if (!v.ok) { for (const p of v.problems) console.error('[sign] ' + p); process.exit(1); }
    say('OK ' + modDir + (v.checked ? ' (DSCheckSignatures -deep)' : ''));
  } catch (e) { console.error('[sign] ' + (e && e.message ? e.message : String(e))); process.exit(1); }
}
