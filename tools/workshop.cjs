// Assemble the Workshop-ready mod folders.
//
//   node tools/workshop.cjs [--full] [--lean] [--dist DIR]
//
//   build/@EEM-workshop/            LEAN (public upload): mod + bin/ = the complete EEM app
//   build/@EEM-workshop-full/       FULL: same contents (kept for compat)
//
// bin/ is the WHOLE portable app folder produced by tools/build_tauri.cjs (dist/tauri):
// EEM.exe, eem-launcher.js, version.json, runtime/node.exe, launcher/, setup/, docs/ and
// build/@EEM. Self-contained on purpose: the app refuses to start without runtime/node.exe
// and eem-launcher.js next to EEM.exe ("The EEM service files are missing..."), and the
// Workshop is the only download most players ever get. No separate eem-server.exe: the
// extension and the app run the server through `EEM.exe --eem-server`.
//
// SIGNING (docs/WORKSHOP.md, "Signing"). Arma only loads signed PBOs from the Workshop, so this build refuses
// to produce an unsigned folder:
//   - a private key is configured (EEM_SIGN_KEY or tools/signing.local.json, see tools/sign_pbo.cjs):
//     every PBO of the Workshop folder is re-signed with DSSignFile (a repack changes the bytes, so the
//     signature is always made from the bytes that ship), the .bikey goes to keys/, DSCheckSignatures -deep
//     verifies the result;
//   - no key: the signature already beside build/@EEM/addons/eem.pbo is kept ONLY if it is not older than
//     the PBO and DSCheckSignatures accepts it; a stale or wrong .bisign blocks the build;
//   - --allow-unsigned: a private test folder, loudly marked; never upload it.
// No key is created and nothing is uploaded. --vdf also writes build/workshop_item.vdf for
// `steamcmd +workshop_build_item`. The item is published (3848662766): its id comes from launcher/src/steam.ts
// WORKSHOP_ID, so the .vdf UPDATES that item (publishedfileid) and keeps its visibility. 0 only if the constant is emptied.
// Exports assemble() so tools/build_release.cjs can call it.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sign = require('./sign_pbo.cjs');

const root = path.resolve(__dirname, '..');
const FORBIDDEN = /\.(log|pem|biprivatekey|tmp|pfx|p12)$|^admin\.token$|^\.env$|^eem-server\.json$/i;
// Never ship a dev tree, a server data folder or a captured log inside the app.
const SKIP_DIRS = new Set(['node_modules', 'data', '.git']);
const SKIP_FILES = new Set(['admin.token', '.env']);

function copyTree(src, dst, onFile) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory() ? SKIP_DIRS.has(e.name) : (SKIP_FILES.has(e.name) || FORBIDDEN.test(e.name))) continue;
    if (e.isDirectory()) copyTree(s, d, onFile);
    else {
      fs.copyFileSync(s, d);
      // Keep the dates: the stale-signature check compares a .bisign's date with its PBO's.
      const st = fs.statSync(s);
      fs.utimesSync(d, st.atime, st.mtime);
      if (onFile) onFile(d);
    }
  }
}

function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((e) => (e.isDirectory() ? listFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

/** The portable app folder: dist/tauri (tools/build_tauri.cjs). Empty when it was never built. */
function appDir(dist) {
  const t = path.join(dist, 'tauri');
  return fs.existsSync(path.join(t, 'EEM.exe')) ? t : '';
}

/** Refuse a build whose app would fail at "Open EEM app" time. */
function checkApp(dir) {
  const need = ['EEM.exe', 'eem-launcher.js', path.join('runtime', 'node.exe')];
  const missing = need.filter((f) => !fs.existsSync(path.join(dir, f)));
  if (missing.length) {
    throw new Error('dist/tauri is incomplete (' + missing.join(', ') + '): run node tools/build_tauri.cjs first. '
      + 'A Workshop build without the full app shows "The EEM service files are missing" when the player opens EEM.');
  }
}

/** @returns {{ out: string, files: {rel:string,size:number,sha:string}[], bytes: number, warnings: string[] }} */
function assemble(opts) {
  const o = opts || {};
  const dist = path.resolve(o.dist || path.join(root, 'dist'));
  const out = path.resolve(o.out || path.join(root, 'build', o.full ? '@EEM-workshop-full' : '@EEM-workshop'));
  const src = path.resolve(o.src || path.join(root, 'build', '@EEM'));
  const warnings = [];
  for (const f of ['mod.cpp', 'addons/eem.pbo', 'EEM_x64.dll', 'logo.paa', 'logo_over.paa', 'logo_small.paa']) {
    if (!fs.existsSync(path.join(src, f))) throw new Error('build/@EEM/' + f + ' is missing: run python tools/pack_pbo.py first');
  }
  const app = appDir(dist);
  if (!app) {
    throw new Error('dist/tauri is missing: run node tools/build_tauri.cjs to build the complete app, then rebuild the Workshop folder');
  }
  checkApp(app);
  fs.rmSync(out, { recursive: true, force: true });
  copyTree(src, out);
  // bin/ = the portable app, flat, exactly as EEM.exe expects it next to itself.
  const bin = path.join(out, 'bin');
  copyTree(app, bin);
  fs.writeFileSync(path.join(bin, 'README.txt'), [
    'This folder is the complete EEM app: nothing else to download.',
    'EEM.exe: the EEM desktop app (opens in your browser engine, no install step).',
    'EEM.exe --eem-server: the same file runs the EEM session server (used by the mod and by "Host on this PC").',
    'runtime/node.exe + eem-launcher.js: the service files EEM.exe needs; keep them next to EEM.exe.',
    'Data and log: %LOCALAPPDATA%/EEM/   Admin token (never share): %LOCALAPPDATA%/EEM/admin.token',
    '',
    'These executables are NOT code-signed: Windows SmartScreen may warn.',
    'Windows Firewall may ask once to allow the local server on private networks. Arma 3 must run WITHOUT BattlEye (the DLL is unsigned).',
    ''].join(String.fromCharCode(10)));

  // Steam Workshop Publisher rejects PBOs outside the top-level addons/ folder. The bundled app
  // ships build/@EEM for self-contained installs, but the Workshop item already carries the mod at
  // root - keep only the root addons/ PBO+bisign.
  for (const f of listFiles(out)) {
    const rel = path.relative(out, f).split(path.sep).join('/');
    if (/^addons\//i.test(rel)) continue;
    if (/\.(pbo|bisign)$/i.test(rel)) fs.rmSync(f, { force: true });
  }

  // Signed, or refused (see the header). Done on the folder that ships, after every copy.
  const signed = signStep(out, o, warnings);

  // The one rule that matters for a public upload: nothing secret and no private signing key.
  const files = listFiles(out).map((f) => {
    const rel = path.relative(out, f).split(path.sep).join('/');
    const buf = fs.readFileSync(f);
    return { rel, size: buf.length, sha: crypto.createHash('sha256').update(buf).digest('hex') };
  });
  const bad = files.filter((f) => FORBIDDEN.test(path.basename(f.rel)));
  if (bad.length) throw new Error('forbidden files in the Workshop folder: ' + bad.map((b) => b.rel).join(', '));
  // One version everywhere: a stale app, bundle or version.json is refused, not shipped.
  if (!o.skipVersionCheck) {
    const vp = checkShippedVersions(out, o.version);
    if (vp.length) throw new Error('version mismatch in the Workshop folder (rebuild: node tools/gen_version.cjs, then node tools/build_tauri.cjs): ' + vp.join('; '));
  }
  const bytes = files.reduce((n, f) => n + f.size, 0);
  return { out, files, bytes, warnings, signed };
}

/** A version string resource of a Windows exe ("ProductVersion" / "FileVersion"), '' when absent. */
function exeVersionString(buf, key) {
  // The key also occurs outside the VERSIONINFO block (strings in the code): keep the first one whose value
  // reads as a version.
  const k = Buffer.from(key + '\0', 'utf16le');
  for (let at = buf.indexOf(k); at >= 0; at = buf.indexOf(k, at + 2)) {
    let i = at + k.length;
    while (i + 1 < buf.length && buf[i] === 0 && buf[i + 1] === 0) i += 2; // padding to the value
    let s = '';
    for (; i + 1 < buf.length && s.length < 40; i += 2) {
      const c = buf.readUInt16LE(i);
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    if (/^\s*\d+(\.\d+){1,3}\s*$/.test(s)) return s.trim();
  }
  return '';
}

/** The earlier EEM releases, from docs/releases/vX.Y.Z.md: what an old, stale file in a build would say. */
function earlierReleases(current) {
  const out = [];
  const cmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
  try {
    for (const f of fs.readdirSync(path.join(root, 'docs', 'releases'))) {
      const m = /^v(\d+\.\d+\.\d+)\.md$/.exec(f);
      if (m && cmp(m[1], current) < 0) out.push(m[1]);
    }
  } catch (_) { /* no release notes: only the equality checks run */ }
  return out;
}

/**
 * Every version a shipped artefact carries must be version.json's. A Workshop folder that mixes versions shows
 * "0.4.9" or "0.5" next to a 0.6 mod, and the app then calls itself or the mod outdated.
 *   addons/eem.pbo        versionStr                                   = addon
 *   bin/version.json      addon / server / launcher                    = version.json
 *   bin/eem-launcher.js   LAUNCHER_VERSION / SERVER_VERSION / EEM_VERSION = launcher / server / addon
 *   bin/EEM.exe           ProductVersion and FileVersion resources       = launcher (the shell versions with it)
 * and no shipped text file outside docs/ assigns an EARLIER release number to a version-like name.
 * @returns {string[]} problems; empty = consistent.
 */
function checkShippedVersions(out, v) {
  const ver = v || JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
  const problems = [];
  const read = (rel) => { try { return fs.readFileSync(path.join(out, rel)); } catch (_) { return null; } };
  const pbo = read('addons/eem.pbo');
  if (pbo) {
    const m = /versionStr\s*=\s*"([^"]{1,32})"/.exec(pbo.toString('latin1'));
    if (!m) problems.push('addons/eem.pbo: no versionStr');
    else if (m[1] !== ver.addon) problems.push('addons/eem.pbo: versionStr ' + m[1] + ', version.json addon ' + ver.addon);
  }
  const vj = read('bin/version.json');
  if (vj) {
    let j = null;
    try { j = JSON.parse(vj.toString('utf8')); } catch (_) { problems.push('bin/version.json: not JSON'); }
    if (j) for (const k of ['addon', 'server', 'launcher']) if (j[k] !== ver[k]) problems.push('bin/version.json: ' + k + ' ' + j[k] + ', version.json ' + ver[k]);
  }
  const js = read('bin/eem-launcher.js');
  if (js) {
    const t = js.toString('utf8');
    for (const [name, want] of [['LAUNCHER_VERSION', ver.launcher], ['SERVER_VERSION', ver.server], ['EEM_VERSION', ver.addon]]) {
      const m = new RegExp('const ' + name + " = '([^']*)'").exec(t);
      if (!m) problems.push('bin/eem-launcher.js: no ' + name);
      else if (m[1] !== want) problems.push('bin/eem-launcher.js: ' + name + ' ' + m[1] + ', version.json ' + want);
    }
  }
  const exe = read('bin/EEM.exe');
  if (exe) {
    for (const key of ['ProductVersion', 'FileVersion']) {
      const s = exeVersionString(exe, key);
      if (!s) problems.push('bin/EEM.exe: no ' + key + ' resource');
      else if (s.replace(/\.0$/, '') !== ver.launcher && s !== ver.launcher) problems.push('bin/EEM.exe: ' + key + ' ' + s + ', version.json launcher ' + ver.launcher);
    }
  }
  // Earlier release numbers assigned to a version-like name, in shipped text outside docs/.
  const old = earlierReleases(ver.addon);
  if (old.length) {
    const re = new RegExp('(?:version\\w*|versionStr|"(?:addon|server|launcher)")\\s*[:=]\\s*[\'"]v?(' + old.map((x) => x.replace(/\./g, '\\.')).join('|') + ')[\'"]', 'gi');
    for (const f of listFiles(out)) {
      const rel = path.relative(out, f).split(path.sep).join('/');
      if (/(^|\/)docs\//.test(rel) || !/\.(js|cjs|mjs|ts|json|html|css|cpp|txt)$/i.test(rel)) continue;
      const text = fs.readFileSync(f, 'utf8');
      let m;
      re.lastIndex = 0;
      while ((m = re.exec(text))) problems.push(rel + ': "' + m[0].slice(0, 60) + '" is an earlier EEM release than ' + ver.addon);
    }
  }
  return problems;
}

/** -> 'signed' | 'kept' | 'unsigned'. Throws when the folder would ship without a valid signature. */
function signStep(out, o, warnings) {
  const tools = o.tools !== undefined ? o.tools : sign.findTools();
  const k = o.key !== undefined ? (o.key ? { key: o.key, source: 'option' } : { key: '', why: 'no private key given' }) : sign.findKey();
  if (k.key) {
    const v = sign.signMod(out, { key: k.key, tools, run: o.run, bikeySearch: o.bikeySearch });
    if (!v.ok) throw new Error('signing did not verify: ' + v.problems.join('; '));
    if (!v.checked) warnings.push('signed, but DSCheckSignatures was not available to verify it');
    return 'signed';
  }
  const v = sign.verifyMod(out, { tools, run: o.run });
  if (v.ok) {
    if (!v.checked) warnings.push('kept the existing signature, checked by date only (Arma 3 Tools not found)');
    return 'kept';
  }
  if (o.allowUnsigned) {
    warnings.push('UNSIGNED (--allow-unsigned): ' + v.problems.join('; ') + '. Private testing only: do NOT upload this folder.');
    return 'unsigned';
  }
  throw new Error('Workshop build refused, the PBO is not validly signed: ' + v.problems.join('; ') + '. ' + (k.why || '')
    + ' Sign with: node tools/sign_pbo.cjs (needs your .biprivatekey), then rebuild.');
}

/** The published item id, from its one home (launcher/src/steam.ts). '' = not published yet. */
function workshopItemId() {
  try {
    const m = /const WORKSHOP_ID = '([0-9]*)';/.exec(fs.readFileSync(path.join(root, 'launcher', 'src', 'steam.ts'), 'utf8'));
    return m ? m[1] : '';
  } catch (_) { return ''; }
}

/** build/workshop_item.vdf for steamcmd. visibility 2 = private until the owner flips it on the Workshop page. */
function writeVdf(out, opts) {
  const o = opts || {};
  const ver = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8')).addon;
  const id = o.id !== undefined ? o.id : workshopItemId();
  const q = (v) => '"' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  const preview = path.join(root, 'build', 'workshop-preview.png');
  const lines = [
    '"workshopitem"', '{',
    '\t"appid"\t\t' + q('107410'),
    '\t"publishedfileid"\t' + q(id || '0'),
    '\t"contentfolder"\t' + q(path.resolve(out)),
    fs.existsSync(preview) ? '\t"previewfile"\t' + q(preview) : null,
    '\t"visibility"\t' + q(id ? '' : '2'),
    '\t"title"\t\t' + q('Eden Editor Multiplayer (EEM)'),
    '\t"changenote"\t' + q('EEM ' + ver),
    '}', ''
  ].filter((x) => x !== null && !/"visibility"\t""/.test(x));
  const file = o.file || path.join(root, 'build', 'workshop_item.vdf');
  fs.writeFileSync(file, lines.join('\n'));
  return file;
}

module.exports = { assemble, signStep, writeVdf, workshopItemId, checkShippedVersions, exeVersionString, earlierReleases };

if (require.main === module) {
  const a = process.argv.slice(2);
  const argOf = (n) => (a.includes(n) ? a[a.indexOf(n) + 1] : undefined);
  const modes = a.includes('--full') && !a.includes('--lean') ? [true] : a.includes('--lean') && !a.includes('--full') ? [false] : [false, true];
  try {
    for (const full of modes) {
      const r = assemble({ full, dist: argOf('--dist'), allowUnsigned: a.includes('--allow-unsigned') });
      for (const f of r.files) console.log('  ' + String(f.size).padStart(11) + '  ' + f.rel);
      for (const w of r.warnings) console.log('[workshop] WARNING ' + w);
      const how = r.signed === 'signed' ? 'signed now' : r.signed === 'kept' ? 'existing signature verified' : 'UNSIGNED, do not upload';
      console.log('[workshop] ' + r.out + '  ' + (r.bytes / 1048576).toFixed(1) + ' MB, ' + r.files.length + ' files (' + how + '; upload: docs/WORKSHOP.md "Publish")');
      if (!full && a.includes('--vdf') && r.signed !== 'unsigned') console.log('[workshop] steamcmd item file: ' + writeVdf(r.out));
    }
  } catch (e) { console.error('[workshop] ' + e.message); process.exit(1); }
}
