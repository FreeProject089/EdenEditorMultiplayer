'use strict';
// Versions shown by the app, and the Arma it follows. Learned from a Steam install that said "outdated, v0.5.0"
// while the game loaded the 0.6.0 Workshop copy (a leftover <Arma>/@EEM was described instead, by file date):
//   - versions.ts compares versions, never dates, and "unknown" is neither older nor newer;
//   - /api/install/status describes the copy the game LOADS; "outdated" only with a strictly newer known version,
//     named with its source;
//   - chooseEem recognises the Workshop item reached through a junction (Arma 3\!Workshop\@...);
//   - /api/arma/watch: seen running then gone twice = one close (seq), and the restoreOnArmaExit setting.
// Nothing real is read: EEM_MOD_SOURCES=none, Steam and the Arma process are injected.
process.env.EEM_MOD_SOURCES = 'none';
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
import type { IncomingMessage } from 'http';

type Newer = { version: string; source: string; path: string };
type View = { kind: string; dir: string; version: string; installed: boolean; outdated: boolean; newer: Newer | null; differs: boolean; unused: { dir: string; version: string } | null };
const ver: {
  parseVersion(v: unknown): number[] | null;
  cmpVersion(a: unknown, b: unknown): number | null;
  isNewer(a: unknown, b: unknown): boolean;
  modView(o: Record<string, unknown>): View;
} = require('../launcher/src/versions.ts');
const steam: {
  chooseEem(o: { steamRoots: string[]; armaDir: string; eemFolder: string; bundledPbo: string; id?: string }): { chosen: { kind: string; dir: string; version: string } | null; reason: string; copies: { kind: string; dir: string }[]; mismatch: string };
} = require('../launcher/src/steam.ts');
interface Opts {
  serverUrl?: string; armaPath?: string; dataDir?: string; rptDir?: string | null;
  modSources?: { steamRoots?: string[]; launcherDir?: string | null };
  steam?: { roots?: string[]; exe?: string; running?: () => boolean; workshopId?: string };
  isArmaRunning?: () => boolean; focusArma?: (pid: number) => void; armaWatchMs?: number;
  spawn?: (cmd: string, args: string[], o: Record<string, unknown>) => { pid?: number; unref(): void };
}
const { createLauncher }: { createLauncher(o?: Opts): { httpServer: import('http').Server } } = require('../launcher/src/index.ts');

const WS_ID = '3401234599';
function put(file: string, text: string): void { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
function modAt(dir: string, version: string): void {
  put(path.join(dir, 'addons', 'eem.pbo'), '\u0000sreV\u0000prefix\u0000eem\u0000\u0000class CfgPatches { class EEM { versionStr = "' + version + '"; }; };');
  put(path.join(dir, 'EEM_x64.dll'), 'MZ-dll');
  put(path.join(dir, 'mod.cpp'), 'name = "EEM";');
}
function fakeSteam(tag: string, wsVersion: string, localVersion: string): { root: string; steamRoot: string; armaDir: string; wsDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-ver-' + tag + '-'));
  const steamRoot = path.join(root, 'Steam');
  put(path.join(steamRoot, 'steam.exe'), 'MZ');
  put(path.join(steamRoot, 'steamapps', 'libraryfolders.vdf'), '"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"' + steamRoot.replace(/\\/g, '\\\\') + '"\n\t}\n}\n');
  const armaDir = path.join(steamRoot, 'steamapps', 'common', 'Arma 3');
  put(path.join(armaDir, 'arma3_x64.exe'), 'MZ');
  const wsDir = path.join(steamRoot, 'steamapps', 'workshop', 'content', '107410', WS_ID);
  if (wsVersion) modAt(wsDir, wsVersion);
  if (localVersion) modAt(path.join(armaDir, '@EEM'), localVersion);
  return { root, steamRoot, armaDir, wsDir };
}
function req(port: number, method: string, route: string, body?: unknown, csrf?: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const h: Record<string, string> = {};
    if (method !== 'GET') { h['Content-Type'] = 'application/json'; if (csrf) h['x-eem-csrf'] = csrf; }
    if (data !== undefined) h['Content-Length'] = String(Buffer.byteLength(data));
    const r = http.request({ host: '127.0.0.1', port, path: route, method, headers: h }, (res: IncomingMessage) => {
      let raw = '';
      res.on('data', (c: Buffer) => { raw += c.toString('utf8'); });
      res.on('end', () => resolve({ status: res.statusCode || 0, body: raw }));
    });
    r.on('error', reject);
    r.setTimeout(8000, () => { r.destroy(new Error('timeout')); });
    if (data !== undefined) r.write(data);
    r.end();
  });
}
function listen(s: import('http').Server): Promise<number> {
  return new Promise((resolve) => s.listen(0, '127.0.0.1', () => { const a = s.address(); resolve(typeof a === 'object' && a ? a.port : 0); }));
}
const close = (s: import('http').Server): Promise<void> => new Promise<void>((r) => s.close(() => r()));
const wait = (ms: number): Promise<void> => new Promise<void>((r) => setTimeout(r, ms));
type Status = { mod: { version: string | null; outdated: boolean; installed: boolean; extensionOutdated: boolean; loaded: { kind: string; dir: string } | null; newer: Newer | null; unused: { dir: string; version: string } | null } };

async function test(): Promise<string> {
  // ---- versions.ts: a comparison of versions, never of dates ------------------------------------
  assert.deepStrictEqual(ver.parseVersion('v0.6.0'), [0, 6, 0, 0], 'v-prefix parsed');
  assert.deepStrictEqual(ver.parseVersion('0.6.0-rc1'), [0, 6, 0, 0], 'a suffix is ignored');
  assert.strictEqual(ver.parseVersion('six'), null, 'not a version: null');
  assert.strictEqual(ver.cmpVersion('0.6.0', '0.5.0'), 1);
  assert.strictEqual(ver.cmpVersion('0.5.0', '0.6.0'), -1);
  assert.strictEqual(ver.cmpVersion('0.10.0', '0.9.9'), 1, 'numeric, not lexical');
  assert.strictEqual(ver.cmpVersion('0.6', '0.6.0'), 0, 'missing parts are zero');
  assert.strictEqual(ver.cmpVersion('', '0.6.0'), null, 'unknown is not older');
  assert.strictEqual(ver.isNewer('0.6.0', '0.6.0'), false, 'equal is not newer');
  assert.strictEqual(ver.isNewer('?', '0.1.0'), false, 'unknown is not newer');

  const local = (installed: boolean, outdated: boolean) => ({ installed, outdated, pboInstalled: installed, extensionInstalled: installed, extensionOutdated: outdated });
  // The reported case: Workshop 0.6.0 loaded, a 0.5.0 @EEM left in the game folder, the app's build 0.6.0.
  const ws = { kind: 'workshop', dir: 'W:\\107410\\1', version: '0.6.0', hasDll: true };
  const v1 = ver.modView({ choice: { chosen: ws, copies: [ws] }, local: local(true, true), localDir: 'A:\\Arma 3\\@EEM', localVersion: '0.5.0', buildPbo: 'B:\\eem.pbo', buildVersion: '0.6.0' });
  assert.strictEqual(v1.kind, 'workshop', 'the loaded copy is described');
  assert.strictEqual(v1.version, '0.6.0', 'its version, not the leftover one');
  assert.strictEqual(v1.outdated, false, 'nothing strictly newer is known: not outdated (the bug said "obsolete")');
  assert.deepStrictEqual(v1.unused, { dir: 'A:\\Arma 3\\@EEM', version: '0.5.0' }, 'the leftover @EEM is named as unused');
  // A strictly newer build is known: outdated, and the view says which version and from where.
  const v2 = ver.modView({ choice: { chosen: ws, copies: [ws] }, local: local(false, false), localDir: '', localVersion: '', buildPbo: 'B:\\eem.pbo', buildVersion: '0.6.1' });
  assert.ok(v2.outdated && v2.newer && v2.newer.version === '0.6.1' && v2.newer.source === 'build' && v2.newer.path === 'B:\\eem.pbo', 'newer names version and source: ' + JSON.stringify(v2.newer));
  // Local copy loaded; the build is newer -> outdated; same version different bytes -> differs, not outdated.
  const v3 = ver.modView({ choice: null, local: local(true, true), localDir: 'A:\\@EEM', localVersion: '0.5.0', buildPbo: 'B', buildVersion: '0.6.0' });
  assert.ok(v3.kind === 'local' && v3.outdated && v3.newer && v3.newer.version === '0.6.0', 'local older than the build: outdated');
  const v4 = ver.modView({ choice: null, local: local(true, true), localDir: 'A:\\@EEM', localVersion: '0.6.0', buildPbo: 'B', buildVersion: '0.6.0' });
  assert.ok(!v4.outdated && v4.differs && v4.newer === null, 'same version, other bytes: differs, never "outdated"');
  // An older build never makes a newer local copy "outdated" (the old mtime rule did).
  const v5 = ver.modView({ choice: null, local: local(true, true), localDir: 'A:\\@EEM', localVersion: '0.6.0', buildPbo: 'B', buildVersion: '0.5.0' });
  assert.strictEqual(v5.outdated, false, 'an older build is not a newer version');

  // ---- chooseEem: the !Workshop junction is the Workshop copy, not a second "bundled" one ---------
  const j = fakeSteam('junc', '0.6.0', '');
  const link = path.join(j.armaDir, '!Workshop', '@@EEM');
  fs.mkdirSync(path.dirname(link), { recursive: true });
  let linked = false;
  try { fs.symlinkSync(j.wsDir, link, 'junction'); linked = true; } catch (_) { /* no junctions here: skipped */ }
  if (linked) {
    const c = steam.chooseEem({ steamRoots: [j.steamRoot], armaDir: j.armaDir, eemFolder: '@EEM', bundledPbo: path.join(link, 'addons', 'eem.pbo'), id: WS_ID });
    assert.ok(c.chosen && c.chosen.kind === 'workshop', 'the Workshop copy is chosen: ' + c.reason);
    assert.strictEqual(c.copies.length, 1, 'found once through the junction: ' + JSON.stringify(c.copies));
    assert.strictEqual(c.mismatch, '', 'and no mismatch warning against itself');
  }

  // ---- /api/install/status: the copy the game loads ------------------------------------------------
  const a = fakeSteam('st', '99.0.0', '0.5.0');
  let running = false;
  const l = createLauncher({
    serverUrl: 'http://127.0.0.1:9', armaPath: path.join(a.armaDir, 'arma3_x64.exe'), dataDir: path.join(a.root, 'data'), rptDir: null,
    modSources: { steamRoots: [], launcherDir: null },
    steam: { roots: [a.steamRoot], running: () => true, workshopId: WS_ID },
    isArmaRunning: () => running, focusArma: () => { /* none */ }, armaWatchMs: 25,
    spawn: () => ({ pid: 1, unref() { /* recorder */ } })
  });
  const port = await listen(l.httpServer);
  const page = await req(port, 'GET', '/');
  const m = /<meta name="eem-csrf" content="([0-9a-f]{32,})"/.exec(page.body);
  const csrf = m ? m[1] : '';
  try {
    const st = JSON.parse((await req(port, 'GET', '/api/install/status')).body) as Status;
    assert.ok(st.mod.loaded && st.mod.loaded.kind === 'workshop', 'the loaded copy is the Workshop one: ' + JSON.stringify(st.mod.loaded));
    assert.strictEqual(st.mod.version, '99.0.0', 'the version shown is the Workshop PBO\'s');
    assert.strictEqual(st.mod.outdated, false, 'not outdated: nothing newer is known');
    assert.strictEqual(st.mod.newer, null, 'no newer version');
    assert.strictEqual(st.mod.extensionOutdated, false, 'the unused game-folder DLL is not reported as outdated');
    assert.ok(st.mod.unused && st.mod.unused.version === '0.5.0', 'the leftover @EEM is named, unused: ' + JSON.stringify(st.mod.unused));

    // ---- the Arma this app follows ------------------------------------------------------------
    const w0 = JSON.parse((await req(port, 'GET', '/api/arma/watch')).body) as { running: boolean; following: boolean; seq: number; restore: boolean; closedAt: number | null };
    assert.deepStrictEqual([w0.running, w0.following, w0.seq, w0.restore], [false, false, 0, true], 'idle, nothing followed, restore on by default: ' + JSON.stringify(w0));
    await wait(120);
    assert.strictEqual((JSON.parse((await req(port, 'GET', '/api/arma/watch')).body) as { seq: number }).seq, 0, 'never seen running: no "closed"');
    running = true;
    await wait(150);
    const w1 = JSON.parse((await req(port, 'GET', '/api/arma/watch')).body) as { running: boolean; following: boolean; seq: number };
    assert.ok(w1.running && w1.following && w1.seq === 0, 'Arma seen and followed: ' + JSON.stringify(w1));
    running = false;
    await wait(200);
    const w2 = JSON.parse((await req(port, 'GET', '/api/arma/watch')).body) as { running: boolean; following: boolean; seq: number; closedAt: number | null };
    assert.ok(!w2.running && !w2.following && w2.seq === 1 && typeof w2.closedAt === 'number', 'gone twice in a row = one close: ' + JSON.stringify(w2));
    await wait(150);
    assert.strictEqual((JSON.parse((await req(port, 'GET', '/api/arma/watch')).body) as { seq: number }).seq, 1, 'a close is counted once');

    // ---- the setting ----------------------------------------------------------------------------
    assert.strictEqual((await req(port, 'POST', '/api/settings', { restoreOnArmaExit: 'yes' }, csrf)).status, 400, 'a non-boolean is refused');
    assert.strictEqual((await req(port, 'POST', '/api/settings', { restoreOnArmaExit: false }, csrf)).status, 200, 'false is accepted');
    const s = JSON.parse((await req(port, 'GET', '/api/settings')).body) as { restoreOnArmaExit: boolean };
    assert.strictEqual(s.restoreOnArmaExit, false, 'persisted and reported');
    assert.strictEqual((JSON.parse((await req(port, 'GET', '/api/arma/watch')).body) as { restore: boolean }).restore, false, 'the watch carries the setting the shell obeys');
  } finally { await close(l.httpServer); }

  // A Workshop copy older than the app's own build: outdated, and the build is named as the source.
  const idx = fs.readFileSync(path.join(__dirname, '..', 'launcher', 'src', 'index.ts'), 'utf8');
  const buildPbo = path.join(__dirname, '..', 'build', '@EEM', 'addons', 'eem.pbo');
  const bm = fs.existsSync(buildPbo) ? /versionStr\s*=\s*"([0-9.]+)"/.exec(fs.readFileSync(buildPbo).toString('latin1')) : null;
  let olderChecked = false;
  if (bm && ver.isNewer(bm[1], '0.0.1')) {
    const b = fakeSteam('old', '0.0.1', '');
    const l2 = createLauncher({
      serverUrl: 'http://127.0.0.1:9', armaPath: path.join(b.armaDir, 'arma3_x64.exe'), dataDir: path.join(b.root, 'data'), rptDir: null,
      modSources: { steamRoots: [], launcherDir: null }, steam: { roots: [b.steamRoot], running: () => true, workshopId: WS_ID },
      isArmaRunning: () => false, armaWatchMs: 0
    });
    const p2 = await listen(l2.httpServer);
    try {
      const st = JSON.parse((await req(p2, 'GET', '/api/install/status')).body) as Status;
      assert.ok(st.mod.outdated && st.mod.newer && st.mod.newer.version === bm[1] && st.mod.newer.source === 'build', 'an older Workshop copy: outdated, newer named: ' + JSON.stringify(st.mod.newer));
      olderChecked = true;
    } finally { await close(l2.httpServer); }
    fs.rmSync(b.root, { recursive: true, force: true });
  }

  // main(): a running launcher of the same or a NEWER version is reused; only an older one is replaced.
  assert.ok(/rel === 1 \|\| rel === 0/.test(idx), 'main() reuses a same-or-newer launcher');

  for (const r of [j.root, a.root]) fs.rmSync(r, { recursive: true, force: true });
  return 'versions: compare by version (not date), loaded-copy status, unused @EEM, newer named with source' + (olderChecked ? ' (build)' : '') +
    (linked ? ', !Workshop junction = Workshop copy' : '') + ', arma watch close counted once, restoreOnArmaExit setting OK';
}

module.exports = { test };
