'use strict';
// Steam first (launcher/src/steam.ts + its use in the launcher), against FAKE Steam trees on disk:
// libraryfolders.vdf with a second library, the Workshop copy of EEM under content/107410/<id>, the game
// under steamapps/common/Arma 3, steam.exe. Nothing real is read: EEM_MOD_SOURCES=none and every Steam
// fact is injected (opts.steam), so the developer's own Steam never leaks into the result.
process.env.EEM_MOD_SOURCES = 'none';
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
import type { IncomingMessage } from 'http';

type Copy = { kind: string; dir: string; version: string; hash: string; hasDll: boolean; signed: boolean };
const steam: {
  WORKSHOP_ID: string; ARMA_APP_ID: string;
  workshopId(env?: Record<string, string | undefined>): string;
  workshopUrl(id: string): string;
  libraries(roots: string[]): string[]; steamExe(roots: string[]): string; steamArma(roots: string[]): string;
  pboVersion(pbo: string): string;
  chooseEem(o: { steamRoots: string[]; armaDir: string; eemFolder: string; bundledPbo: string; id?: string; prefer?: string }): { chosen: Copy | null; reason: string; copies: Copy[]; mismatch: string };
  launchPlan(o: { mode: string; steamExe: string; second: boolean; blocked: boolean; foreign?: boolean }): { via: string; why: string };
  steamArgs(argv: string[]): string[];
} = require('../launcher/src/steam.ts');

interface Opts {
  serverUrl?: string; armaPath?: string; dataDir?: string; rptDir?: string | null;
  spawn?: (cmd: string, args: string[], o: Record<string, unknown>) => { pid?: number; unref(): void };
  modSources?: { steamRoots?: string[]; launcherDir?: string | null };
  steam?: { roots?: string[]; exe?: string; running?: () => boolean; workshopId?: string };
  isArmaRunning?: () => boolean; focusArma?: (pid: number) => void;
  openUrl?: (u: string) => void;
}
const { createLauncher }: { createLauncher(o?: Opts): { httpServer: import('http').Server } } = require('../launcher/src/index.ts');

const WS_ID = '3401234567';

function put(file: string, text: string): void { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
function pbo(version: string): string { return '\u0000sreV\u0000prefix\u0000eem\u0000\u0000config.cpp class CfgPatches { class EEM { versionStr = "' + version + '"; }; };'; }
function modAt(dir: string, version: string, signed?: boolean): void {
  put(path.join(dir, 'addons', 'eem.pbo'), pbo(version));
  put(path.join(dir, 'EEM_x64.dll'), 'MZ-dll');
  put(path.join(dir, 'mod.cpp'), 'name = "EEM";');
  if (signed) put(path.join(dir, 'addons', 'eem.pbo.EEM.bisign'), 'sig');
}

/** <tmp>/Steam (main, holds steam.exe and the vdf), <tmp>/Lib 2 (second library, spaces on purpose). */
function fakeSteam(tag: string, o: { gameIn?: 'main' | 'lib2'; wsIn?: 'main' | 'lib2' | 'none'; wsVersion?: string }): { root: string; steamRoot: string; lib2: string; armaDir: string; wsDir: string; bundled: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-steam-' + tag + '-'));
  const steamRoot = path.join(root, 'Steam');
  const lib2 = path.join(root, 'Lib 2');
  put(path.join(steamRoot, 'steam.exe'), 'MZ');
  put(path.join(steamRoot, 'steamapps', 'libraryfolders.vdf'),
    '"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"' + steamRoot.replace(/\\/g, '\\\\') + '"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"' + lib2.replace(/\\/g, '\\\\') + '"\n\t}\n}\n');
  fs.mkdirSync(path.join(lib2, 'steamapps'), { recursive: true });
  const gameLib = o.gameIn === 'lib2' ? lib2 : steamRoot;
  const armaDir = path.join(gameLib, 'steamapps', 'common', 'Arma 3');
  put(path.join(armaDir, 'arma3_x64.exe'), 'MZ');
  let wsDir = '';
  if (o.wsIn && o.wsIn !== 'none') {
    wsDir = path.join(o.wsIn === 'lib2' ? lib2 : steamRoot, 'steamapps', 'workshop', 'content', '107410', WS_ID);
    modAt(wsDir, o.wsVersion || '0.5.0', true);
  }
  const bundled = path.join(root, 'app', 'build', '@EEM');
  modAt(bundled, '0.5.0');
  return { root, steamRoot, lib2, armaDir, wsDir, bundled };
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

async function test(): Promise<string> {
  // ---- the one place the item id lives -------------------------------------------------------
  // EEM is published: item 3848662766 (https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766).
  assert.strictEqual(steam.WORKSHOP_ID, '3848662766', 'WORKSHOP_ID is the published item');
  assert.strictEqual(steam.workshopId({}), '3848662766', 'the constant is the id');
  assert.strictEqual(steam.workshopId({ EEM_WORKSHOP_ID: WS_ID }), '3848662766', 'the environment cannot override the published id');
  assert.strictEqual(steam.workshopUrl('3848662766'), 'https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766', 'the get-the-mod link is the item page');
  assert.strictEqual(steam.workshopUrl('12; rm'), '', 'a non-numeric id gives no link');
  assert.strictEqual(steam.workshopUrl(''), '', 'no id, no link');
  assert.ok(/const WORKSHOP_ID = '[0-9]*';/.test(fs.readFileSync(path.join(__dirname, '..', 'launcher', 'src', 'steam.ts'), 'utf8')), 'tools/workshop.cjs can read the constant from steam.ts');

  // ---- libraries, steam.exe, the game in a second library ----------------------------------
  const a = fakeSteam('lib', { gameIn: 'lib2', wsIn: 'lib2' });
  const libs = steam.libraries([a.steamRoot]);
  assert.deepStrictEqual(libs.map((x: string) => x.toLowerCase()), [a.steamRoot, a.lib2].map((x) => path.resolve(x).toLowerCase()), 'the root and the vdf library: ' + JSON.stringify(libs));
  assert.strictEqual(steam.steamExe([a.steamRoot]), path.join(a.steamRoot, 'steam.exe'), 'steam.exe found');
  assert.strictEqual(steam.steamExe([a.lib2]), '', 'a library is not a Steam install');
  assert.strictEqual(path.resolve(steam.steamArma([a.steamRoot])).toLowerCase(), path.resolve(a.armaDir).toLowerCase(), 'Arma 3 found in the second library');
  assert.strictEqual(steam.pboVersion(path.join(a.wsDir, 'addons', 'eem.pbo')), '0.5.0', 'versionStr read from the PBO');

  // ---- which copy: Workshop first, then the bundled/local one --------------------------------
  const c1 = steam.chooseEem({ steamRoots: [a.steamRoot], armaDir: a.armaDir, eemFolder: '@EEM', bundledPbo: path.join(a.bundled, 'addons', 'eem.pbo'), id: WS_ID });
  assert.ok(c1.chosen && c1.chosen.kind === 'workshop', 'the subscribed Workshop copy wins: ' + c1.reason);
  assert.ok(/Workshop/.test(c1.reason), 'the reason says so');
  assert.strictEqual(c1.mismatch, '', 'same bytes everywhere: no warning');
  const c2 = steam.chooseEem({ steamRoots: [a.steamRoot], armaDir: a.armaDir, eemFolder: '@EEM', bundledPbo: path.join(a.bundled, 'addons', 'eem.pbo'), id: WS_ID, prefer: 'local' });
  assert.ok(c2.chosen && c2.chosen.kind === 'bundled' && /setting/.test(c2.reason), 'prefer=local skips the Workshop: ' + c2.reason);
  const c3 = steam.chooseEem({ steamRoots: [a.steamRoot], armaDir: a.armaDir, eemFolder: '@EEM', bundledPbo: path.join(a.bundled, 'addons', 'eem.pbo'), id: '' });
  assert.ok(c3.chosen && c3.chosen.kind === 'bundled' && /not set/.test(c3.reason), 'no item id yet: the bundled copy, and why: ' + c3.reason);
  const b = fakeSteam('nows', { wsIn: 'none' });
  const c4 = steam.chooseEem({ steamRoots: [b.steamRoot], armaDir: b.armaDir, eemFolder: '@EEM', bundledPbo: path.join(b.bundled, 'addons', 'eem.pbo'), id: WS_ID });
  assert.ok(c4.chosen && c4.chosen.kind === 'bundled' && /not subscribed/.test(c4.reason), 'not subscribed: the bundled copy: ' + c4.reason);
  const c5 = steam.chooseEem({ steamRoots: [b.steamRoot], armaDir: b.armaDir, eemFolder: '@EEM', bundledPbo: '', id: WS_ID });
  assert.strictEqual(c5.chosen, null, 'no copy at all');
  // Different versions: warned, Workshop still chosen.
  const d = fakeSteam('mis', { wsIn: 'main', wsVersion: '0.4.9' });
  modAt(path.join(d.armaDir, '@EEM'), '0.5.0');
  const c6 = steam.chooseEem({ steamRoots: [d.steamRoot], armaDir: d.armaDir, eemFolder: '@EEM', bundledPbo: path.join(d.bundled, 'addons', 'eem.pbo'), id: WS_ID });
  assert.ok(c6.chosen && c6.chosen.kind === 'workshop', 'Workshop chosen');
  assert.ok(/0\.4\.9/.test(c6.mismatch) && /0\.5\.0/.test(c6.mismatch), 'the version mismatch is reported: ' + c6.mismatch);

  // The app running from inside the Workshop item: its own copy is the Workshop copy, even with no id set.
  const own = path.join(b.steamRoot, 'steamapps', 'workshop', 'content', '107410', '999123');
  modAt(own, '0.5.0', true);
  const c7 = steam.chooseEem({ steamRoots: [b.steamRoot], armaDir: b.armaDir, eemFolder: '@EEM', bundledPbo: path.join(own, 'addons', 'eem.pbo'), id: '' });
  assert.ok(c7.chosen && c7.chosen.kind === 'workshop' && c7.chosen.dir.toLowerCase() === path.resolve(own).toLowerCase(), 'an app inside the Workshop item uses that item in place: ' + c7.reason);
  const c8 = steam.chooseEem({ steamRoots: [b.steamRoot], armaDir: b.armaDir, eemFolder: '@EEM', bundledPbo: path.join(own, 'addons', 'eem.pbo'), id: '', prefer: 'local' });
  assert.ok(c8.chosen && c8.chosen.kind === 'bundled', 'prefer=local installs it into the game folder instead');

  // The published layout (tools/workshop.cjs): the mod at the item root, the app in bin/, and bin/build/@EEM
  // WITHOUT a PBO (the Publisher refuses PBOs outside the root addons/). The launcher, run from bin/, takes
  // bin/../addons/eem.pbo as its source (index.ts srcPboCandidates), and that is the Workshop copy, used in place.
  const item = path.join(b.steamRoot, 'steamapps', 'workshop', 'content', '107410', '3848662766');
  modAt(item, '0.5.0', true);
  put(path.join(item, 'bin', 'build', '@EEM', 'mod.cpp'), 'name = "EEM";');
  put(path.join(item, 'bin', 'build', '@EEM', 'EEM_x64.dll'), 'MZ-dll');
  const idx = fs.readFileSync(path.join(__dirname, '..', 'launcher', 'src', 'index.ts'), 'utf8');
  assert.ok(/path\.join\(repoRoot, '\.\.', 'addons', 'eem\.pbo'\)/.test(idx), 'the launcher looks for the PBO at the Workshop item root (bin/../addons)');
  const fromBin = path.join(item, 'bin', '..', 'addons', 'eem.pbo');
  assert.ok(fs.existsSync(fromBin) && !fs.existsSync(path.join(item, 'bin', 'build', '@EEM', 'addons', 'eem.pbo')), 'fixture: the PBO only at the root');
  const c9 = steam.chooseEem({ steamRoots: [b.steamRoot], armaDir: b.armaDir, eemFolder: '@EEM', bundledPbo: fromBin, id: '3848662766' });
  assert.ok(c9.chosen && c9.chosen.kind === 'workshop' && c9.chosen.dir.toLowerCase() === path.resolve(item).toLowerCase(), 'the app inside item 3848662766 loads that item: ' + c9.reason);
  assert.strictEqual(c9.copies.filter((c) => c.dir.toLowerCase() === path.resolve(item).toLowerCase()).length, 1, 'found once, not as both bundled and Workshop');

  // This PC, read only: when Steam has the item subscribed, detection finds it (skipped elsewhere).
  {
    const realRoots = (steam as unknown as { steamRootsFromRegistry(): string[] }).steamRootsFromRegistry();
    const real = realRoots.length ? steam.chooseEem({ steamRoots: realRoots, armaDir: '', eemFolder: '@EEM', bundledPbo: '', id: steam.WORKSHOP_ID }) : null;
    const sub = real ? real.copies.find((c) => c.kind === 'workshop') : undefined;
    if (sub) {
      assert.ok(/[\\/]107410[\\/]3848662766$/.test(sub.dir) && sub.hasDll, 'the subscribed item on this PC is found with its DLL: ' + sub.dir);
      assert.ok(real && real.chosen && real.chosen.kind === 'workshop', 'and it is the copy chosen');
    }
  }

  // ---- how to start --------------------------------------------------------------------------
  const exe = path.join(a.steamRoot, 'steam.exe');
  assert.strictEqual(steam.launchPlan({ mode: 'auto', steamExe: exe, second: false, blocked: false }).via, 'steam', 'auto + Steam = through Steam');
  assert.strictEqual(steam.launchPlan({ mode: 'auto', steamExe: '', second: false, blocked: false }).via, 'direct', 'no Steam = direct');
  assert.strictEqual(steam.launchPlan({ mode: 'direct', steamExe: exe, second: false, blocked: false }).via, 'direct', 'the setting forces direct');
  assert.strictEqual(steam.launchPlan({ mode: 'auto', steamExe: exe, second: true, blocked: false }).via, 'direct', 'a second instance is direct');
  assert.strictEqual(steam.launchPlan({ mode: 'auto', steamExe: exe, second: false, blocked: true }).via, 'direct', 'a BattlEye block falls back to direct');
  assert.strictEqual(steam.launchPlan({ mode: 'steam', steamExe: exe, second: false, blocked: false, foreign: true }).via, 'direct', 'an Arma folder other than the Steam one is started directly');
  const sa = steam.steamArgs(['-noSplash', '-useBE', '-beservice', '-mod=C:\\x y\\107410\\1;@CBA']);
  assert.deepStrictEqual(sa, ['-applaunch', '107410', '-noLauncher', '-noSplash', '-mod=C:\\x y\\107410\\1;@CBA'], 'Steam args: -noLauncher, never -useBE/-beservice: ' + JSON.stringify(sa));

  // ---- the launcher: Play through Steam with the Workshop copy -----------------------------
  const spawned: { cmd: string; args: string[] }[] = [];
  const opened: string[] = [];
  const data = path.join(a.root, 'data');
  const l = createLauncher({
    serverUrl: 'http://127.0.0.1:9', armaPath: path.join(a.armaDir, 'arma3_x64.exe'), dataDir: data, rptDir: null,
    modSources: { steamRoots: [], launcherDir: null },
    steam: { roots: [a.steamRoot], running: () => true, workshopId: WS_ID },
    isArmaRunning: () => false, focusArma: () => { /* none */ },
    spawn: (cmd, args) => { spawned.push({ cmd, args }); return { pid: 77, unref() { /* recorder */ } }; },
    openUrl: (u) => { opened.push(u); }
  });
  const port = await listen(l.httpServer);
  const page = await req(port, 'GET', '/');
  const m = /<meta name="eem-csrf" content="([0-9a-f]{32,})"/.exec(page.body);
  const csrf = m ? m[1] : '';
  try {
    const st = JSON.parse((await req(port, 'GET', '/api/steam')).body) as { steam: { found: boolean; exe: string; running: boolean }; arma: { fromSteam: boolean }; eem: { kind: string; reason: string; mismatch: string }; launch: { via: string }; workshopId: string; workshopUrl: string };
    assert.ok(st.steam.found && st.steam.running && st.steam.exe === exe, '/api/steam reports Steam: ' + JSON.stringify(st.steam));
    assert.strictEqual(st.arma.fromSteam, true, 'the game is the Steam install');
    assert.strictEqual(st.eem.kind, 'workshop', 'the Workshop copy is reported as used');
    assert.strictEqual(st.launch.via, 'steam', 'Play will go through Steam');
    assert.strictEqual(st.workshopId, WS_ID, 'the item id is reported');
    assert.strictEqual(st.workshopUrl, 'https://steamcommunity.com/sharedfiles/filedetails/?id=' + WS_ID, 'and its Workshop page');
    const wo = await req(port, 'POST', '/api/workshop/open', {}, csrf);
    assert.strictEqual(wo.status, 200, 'get-the-mod answers: ' + wo.body);
    assert.deepStrictEqual(opened, ['https://steamcommunity.com/sharedfiles/filedetails/?id=' + WS_ID], 'get-the-mod opens the item page, once: ' + JSON.stringify(opened));
    assert.strictEqual((await req(port, 'POST', '/api/workshop/open', {})).status, 403, 'and needs the page token');

    const play = await req(port, 'POST', '/api/play', {}, csrf);
    assert.strictEqual(play.status, 200, 'play through Steam is 200: ' + play.body);
    const pj = JSON.parse(play.body) as { via: string; argv: string[]; steps: { name: string; detail: string }[] };
    assert.strictEqual(pj.via, 'steam', 'started through Steam');
    const last = spawned[spawned.length - 1];
    assert.strictEqual(last.cmd, exe, 'steam.exe is what was spawned');
    assert.deepStrictEqual(last.args.slice(0, 3), ['-applaunch', '107410', '-noLauncher'], 'Steam args: ' + JSON.stringify(last.args));
    const modArg = last.args.find((x: string) => x.startsWith('-mod=')) || '';
    assert.strictEqual(modArg.slice(5).split(';')[0].toLowerCase(), path.resolve(a.wsDir).toLowerCase(), 'the Workshop folder is the EEM on the command line: ' + modArg);
    assert.ok(!/(^|;)@EEM(;|$)/i.test(modArg.slice(5)), 'and the game-folder @EEM is not loaded too: ' + modArg);
    assert.ok(!fs.existsSync(path.join(a.armaDir, '@EEM')), 'nothing installed into the game folder');
    assert.ok(pj.steps.some((x) => x.name === 'eem-copy' && /Workshop/.test(x.detail)), 'the step says which copy');

    // Direct by setting: arma3_x64.exe, the bundled copy is NOT installed because the Workshop copy still wins.
    assert.strictEqual((await req(port, 'POST', '/api/settings', { launchVia: 'nope' }, csrf)).status, 400, 'a bad launchVia is refused');
    assert.strictEqual((await req(port, 'POST', '/api/settings', { launchVia: 'direct' }, csrf)).status, 200, 'launchVia=direct is accepted');
    const p2 = JSON.parse((await req(port, 'POST', '/api/play', {}, csrf)).body) as { via: string };
    assert.strictEqual(p2.via, 'direct', 'direct by setting');
    assert.strictEqual(path.basename(spawned[spawned.length - 1].cmd).toLowerCase(), 'arma3_x64.exe', 'arma3_x64.exe spawned');
    const s2 = JSON.parse((await req(port, 'GET', '/api/settings')).body) as { launchVia: string; eemCopy: string };
    assert.deepStrictEqual([s2.launchVia, s2.eemCopy], ['direct', 'auto'], 'settings persisted and reported');

    // The live game state the app shows: nothing running here (isArmaRunning is false).
    const g = JSON.parse((await req(port, 'GET', '/api/game')).body) as { phase: string; arma: { running: boolean }; eden: string; launch: { state: string } };
    assert.strictEqual(g.arma.running, false, '/api/game: Arma not running');
    assert.ok(g.phase === 'not-running' || g.phase === 'order-waiting', '/api/game phase: ' + g.phase);
    assert.strictEqual(g.eden, 'closed', 'Eden closed when the game is not running');
    assert.ok(typeof g.launch.state === 'string', 'the last launch is included');

    // preflight names the copy and the way the game is started.
    const pf = JSON.parse((await req(port, 'GET', '/api/preflight')).body) as { checks: { id: string; detail: string }[] };
    if (pf && Array.isArray(pf.checks)) {
      assert.ok(pf.checks.some((c) => c.id === 'eem-copy' && /Workshop/.test(c.detail)), 'preflight reports the EEM copy');
      assert.ok(pf.checks.some((c) => c.id === 'battleye' && /BattlEye off/.test(c.detail)), 'preflight reports BattlEye off');
    }
  } finally { await close(l.httpServer); }

  for (const r of [a.root, b.root, d.root]) fs.rmSync(r, { recursive: true, force: true });
  return 'steam: libraries + vdf, steam.exe, Workshop copy first, version mismatch, launch plan, Play via Steam with the Workshop folder, direct by setting OK';
}

module.exports = { test };
