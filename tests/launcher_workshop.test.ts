'use strict';
// The Workshop folder must ship SIGNED (tools/workshop.cjs + tools/sign_pbo.cjs). Real files on disk in a
// temp dir, and a FAKE signer standing in for DSSignFile / DSCheckSignatures (a sha256 of the PBO), so the
// policy is tested without Arma 3 Tools and without any real key: sign with a key, keep a valid existing
// signature, refuse an unsigned, stale (older than the PBO) or wrong .bisign, never ship a private key.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
import type { Stats } from 'fs';

type Run = (exe: string, args: string[]) => { status: number; out: string };
type Assembled = { out: string; files: { rel: string }[]; warnings: string[]; signed: string };
const ws: {
  assemble(o: Record<string, unknown>): Assembled;
  writeVdf(out: string, o: { id?: string; file?: string }): string;
  workshopItemId(): string;
  checkShippedVersions(out: string, v?: Record<string, unknown>): string[];
  exeVersionString(buf: Buffer, key: string): string;
} = require('../tools/workshop.cjs');
const VJ: { addon: string; server: string; launcher: string } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'version.json'), 'utf8'));
/** An exe-shaped file carrying a VERSIONINFO-like ProductVersion / FileVersion pair (UTF-16, as Windows stores it). */
function fakeExe(v: string): Buffer {
  const u = (s: string): Buffer => Buffer.from(s, 'utf16le');
  return Buffer.concat([Buffer.from('MZ fake'), u('ProductVersion\0'), Buffer.alloc(2), u(v + '\0'), u('FileVersion\0'), u(v + '\0')]);
}
const sign: {
  findKey(env: Record<string, string | undefined>, files?: string[]): { key: string; why?: string; source?: string };
  verifyMod(dir: string, o: { tools?: string; run?: Run }): { ok: boolean; problems: string[]; checked: boolean };
} = require('../tools/sign_pbo.cjs');

const sha = (f: string): string => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
function put(f: string, t: string | Buffer): void { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); }

/** DSSignFile: writes <pbo>.<keyname>.bisign = sha256(pbo). DSCheckSignatures: every bisign must equal the PBO hash. */
const calls: string[] = [];
const fakeRun: Run = (exe, args) => {
  const tool = path.basename(exe);
  calls.push(tool);
  if (tool === 'DSSignFile.exe') {
    const [key, pbo] = args;
    put(pbo + '.' + path.basename(key).replace(/\.biprivatekey$/i, '') + '.bisign', sha(pbo));
    return { status: 0, out: '' };
  }
  if (tool === 'DSCheckSignatures.exe') {
    const dir = args[1];
    for (const f of fs.readdirSync(dir).filter((x: string) => /\.bisign$/i.test(x))) {
      const pbo = path.join(dir, f.replace(/\.[^.]+\.bisign$/i, ''));
      if (fs.readFileSync(path.join(dir, f), 'utf8') !== sha(pbo)) return { status: 2, out: 'Signature ' + f + ' is wrong' };
    }
    return { status: 0, out: '' };
  }
  return { status: 9, out: 'unknown tool' };
};

async function test(): Promise<string> {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-ws-'));
  try {
    // A built mod and the app folder of tools/build_rust.cjs (dist/rust/windows), the two inputs of assemble().
    const src = path.join(t, 'build', '@EEM');
    for (const f of ['mod.cpp', 'EEM_x64.dll', 'logo.paa', 'logo_over.paa', 'logo_small.paa', 'picture.paa']) put(path.join(src, f), f);
    put(path.join(src, 'addons', 'eem.pbo'), 'PBO v1 versionStr = "' + VJ.addon + '";');
    const dist = path.join(t, 'dist');
    const app = path.join(dist, 'rust', 'windows');
    put(path.join(app, 'EEM.exe'), fakeExe(VJ.launcher));
    put(path.join(app, 'eem-server.exe'), 'MZ server');
    put(path.join(app, 'cli', 'eem.exe'), 'MZ cli');
    put(path.join(app, 'setup', 'cloudflared.json'), '{}');
    // The owner's key lives OUTSIDE the mod: <t>/keys/EEM.biprivatekey + EEM.bikey (DSCreateKey writes both).
    const key = path.join(t, 'keys', 'EEM.biprivatekey');
    put(key, 'PRIVATE');
    put(path.join(t, 'keys', 'EEM.bikey'), 'PUBLIC');
    const out = path.join(t, 'out');
    const base = { src, dist, out, tools: 'C:\\fake-tools', run: fakeRun, bikeySearch: [path.join(t, 'keys')] };

    // 0. An app folder without the server the extension starts is refused before anything is written.
    fs.renameSync(path.join(app, 'eem-server.exe'), path.join(app, 'eem-server.off'));
    assert.throws(() => ws.assemble(Object.assign({}, base, { key: '' })), /incomplete \(eem-server\.exe\).*build_rust\.cjs/s, 'a bin/ without eem-server.exe is refused');
    fs.renameSync(path.join(app, 'eem-server.off'), path.join(app, 'eem-server.exe'));

    // 1. No key and an unsigned PBO: refused, with the reason and the way out.
    assert.throws(() => ws.assemble(Object.assign({}, base, { key: '' })), /not validly signed.*not signed.*sign_pbo\.cjs/s, 'an unsigned build is refused');

    // 2. With the key: signed in the folder that ships, .bikey in keys/, verified, private key never copied.
    calls.length = 0;
    const r = ws.assemble(Object.assign({}, base, { key }));
    assert.strictEqual(r.signed, 'signed', 'signed with the key');
    assert.deepStrictEqual(calls, ['DSSignFile.exe', 'DSCheckSignatures.exe'], 'DSSignFile then DSCheckSignatures: ' + calls.join(','));
    const rels = r.files.map((f) => f.rel);
    assert.ok(rels.includes('addons/eem.pbo.EEM.bisign') && rels.includes('keys/EEM.bikey'), 'bisign beside the PBO and bikey in keys/: ' + rels.join(' '));
    assert.ok(!rels.some((x) => /biprivatekey|\.pem$/i.test(x)), 'no private key in the folder');
    assert.ok(!rels.some((x) => /^bin\/.*\.(pbo|bisign)$/i.test(x)), 'no PBO outside the root addons/ (Publisher rule)');
    for (const f of ['bin/EEM.exe', 'bin/eem-server.exe', 'bin/cli/eem.exe', 'bin/setup/cloudflared.json']) assert.ok(rels.includes(f), 'bin/ is the app folder: ' + f);
    assert.ok(!fs.existsSync(path.join(src, 'addons', 'eem.pbo.EEM.bisign')), 'the source build is not touched');
    // Signing twice gives one signature, not two.
    ws.assemble(Object.assign({}, base, { key }));
    assert.strictEqual(fs.readdirSync(path.join(out, 'addons')).filter((f: string) => /\.bisign$/.test(f)).length, 1, 're-signing replaces the old .bisign');

    // 3. No key, but the owner signed build/@EEM by hand and the signature is current: kept.
    put(path.join(src, 'addons', 'eem.pbo.EEM.bisign'), sha(path.join(src, 'addons', 'eem.pbo')));
    put(path.join(src, 'keys', 'EEM.bikey'), 'PUBLIC');
    const kept = ws.assemble(Object.assign({}, base, { key: '' }));
    assert.strictEqual(kept.signed, 'kept', 'a current, matching signature is kept');

    // 4. Repacked after signing (PBO newer than its .bisign): blocked, even if the date is the only clue.
    const sig = path.join(src, 'addons', 'eem.pbo.EEM.bisign');
    put(path.join(src, 'addons', 'eem.pbo'), 'PBO v2 versionStr = "' + VJ.addon + '";');
    const old = new Date(Date.now() - 60000);
    fs.utimesSync(sig, old, old);
    assert.throws(() => ws.assemble(Object.assign({}, base, { key: '' })), /older than eem\.pbo/, 'a stale .bisign blocks the build');

    // 5. Dates fine but the bytes changed under the signature: DSCheckSignatures refuses it.
    fs.utimesSync(sig, new Date(), new Date(Date.now() + 5000));
    assert.throws(() => ws.assemble(Object.assign({}, base, { key: '' })), /DSCheckSignatures refused/, 'a .bisign that does not match blocks the build');

    // 6. --allow-unsigned: produced, loudly marked.
    fs.rmSync(sig);
    const un = ws.assemble(Object.assign({}, base, { key: '', allowUnsigned: true }));
    assert.strictEqual(un.signed, 'unsigned', 'opt-in unsigned folder');
    assert.ok(un.warnings.some((w) => /do NOT upload/.test(w)), 'with a warning');

    // 6b. One version everywhere (A: "I have 0.6 and it shows 0.4.9 or 0.5"): the consistent folder passes,
    //     each stale artefact is named, docs are free to talk about history, and assemble() refuses a mix.
    assert.deepStrictEqual(ws.checkShippedVersions(out, VJ), [], 'the assembled folder carries version.json everywhere');
    assert.strictEqual(ws.exeVersionString(fakeExe('0.6.0'), 'ProductVersion'), '0.6.0', 'the exe version resource is read');
    const older = '0.4.9';
    put(path.join(out, 'bin', 'version.json'), JSON.stringify(Object.assign({}, VJ, { launcher: older })));
    put(path.join(out, 'bin', 'EEM.exe'), fakeExe(older));
    put(path.join(out, 'bin', 'launcher', 'src', 'ui', 'stale.js'), "const version = '" + older + "';");
    put(path.join(out, 'bin', 'docs', 'HISTORY.md'), 'version = "' + older + '" was the last 0.4');
    put(path.join(out, 'bin', 'docs', 'old.json'), '{"version": "' + older + '"}');
    const vp = ws.checkShippedVersions(out, VJ);
    assert.ok(vp.some((p) => /bin\/version\.json: launcher 0\.4\.9/.test(p)), 'a stale bin/version.json is named: ' + vp.join(' | '));
    assert.ok(vp.some((p) => /bin\/EEM\.exe: ProductVersion 0\.4\.9/.test(p)), 'an old EEM.exe is named');
    assert.ok(vp.some((p) => /stale\.js: .*earlier EEM release/.test(p)), 'an old version literal in shipped code is named');
    assert.ok(!vp.some((p) => /docs\//.test(p)), 'docs may mention earlier releases');
    put(path.join(app, 'EEM.exe'), fakeExe(older));
    assert.throws(() => ws.assemble(Object.assign({}, base, { key })), /version mismatch.*bin\/EEM\.exe: ProductVersion 0\.4\.9/s, 'a stale app blocks the Workshop build');
    put(path.join(app, 'EEM.exe'), fakeExe(VJ.launcher));

    // 7. A private key in keys/ is a hard failure.
    put(path.join(out, 'keys', 'EEM.biprivatekey'), 'x');
    assert.ok(sign.verifyMod(out, {}).problems.some((p) => /PRIVATE key/.test(p)), 'a private key in keys/ is reported');

    // 8. Where the key comes from: never printed, never accepted from the wrong place.
    assert.ok(/no private key configured/.test(sign.findKey({}, []).why || ''), 'no key: a clear sentence');
    assert.ok(/not a \.biprivatekey/.test(sign.findKey({ EEM_SIGN_KEY: path.join(t, 'keys', 'EEM.bikey') }, []).why || ''), 'a public key is refused');
    assert.ok(/does not exist/.test(sign.findKey({ EEM_SIGN_KEY: path.join(t, 'nope.biprivatekey') }, []).why || ''), 'a missing file is refused');
    assert.strictEqual(sign.findKey({ EEM_SIGN_KEY: key }, []).key, path.resolve(key), 'EEM_SIGN_KEY is honoured');
    const cfg = path.join(t, 'signing.json');
    put(cfg, JSON.stringify({ privateKey: key }));
    assert.strictEqual(sign.findKey({}, [cfg]).key, path.resolve(key), 'the local config file is honoured');
    const inRepo = path.join(__dirname, '..', 'never-created.biprivatekey');
    assert.ok(!fs.existsSync(inRepo), 'fixture: no key in the repo');

    // 9. The steamcmd item file: first publish = id 0, private.
    const vdf = ws.writeVdf(out, { id: '', file: path.join(t, 'item.vdf') });
    const v = fs.readFileSync(vdf, 'utf8');
    assert.ok(/"appid"\s+"107410"/.test(v) && /"publishedfileid"\s+"0"/.test(v) && /"visibility"\s+"2"/.test(v), 'first publish: new private item: ' + v);
    assert.ok(v.indexOf('"contentfolder"') > 0, 'content folder named');
    const v2 = fs.readFileSync(ws.writeVdf(out, { id: '3401234567', file: path.join(t, 'item2.vdf') }), 'utf8');
    assert.ok(/"publishedfileid"\s+"3401234567"/.test(v2) && !/visibility/.test(v2), 'an update keeps the item and its visibility');
    // The item is published: the default .vdf (no id passed) UPDATES item 3848662766, never creates one.
    assert.strictEqual(ws.workshopItemId(), '3848662766', 'item id read from app-native/src/core/game.rs');
    const v3 = fs.readFileSync(ws.writeVdf(out, { file: path.join(t, 'item3.vdf') }), 'utf8');
    assert.ok(/"publishedfileid"\s+"3848662766"/.test(v3) && !/visibility/.test(v3), 'the default steamcmd file updates the published item: ' + v3);
  } finally { fs.rmSync(t, { recursive: true, force: true }); }
  return 'workshop: one version in every shipped artefact (pbo, version.json, bundle, EEM.exe), refuses unsigned, signs with the key (DSSignFile+DSCheckSignatures), keeps a valid signature, blocks stale/wrong .bisign, no private key shipped, steamcmd vdf OK';
}

module.exports = { test };
