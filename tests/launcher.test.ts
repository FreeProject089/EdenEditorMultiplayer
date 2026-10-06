'use strict';
// Launcher test: real launcher HTTP server + real EEM session server behind it.
// Verifies the proxy surfaces, the create flow, code visibility, close gating
// (a token-less launcher must NOT be able to close — that is the security
// property), path-traversal containment, and the hardening added for the
// browser-facing surface: CSRF, Host allowlist, Origin / Sec-Fetch-Site,
// content-type, body cap, server-side path resolution, the Eden-button poll and
// port propagation.
process.env.EEM_MOD_SOURCES = 'none';
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
import type { IncomingMessage } from 'http';
const { createServer }: { createServer(opts?: { dataDir?: string; adminToken?: string }): { httpServer: import('http').Server } } = require('../server/src/server.ts');
interface UiPoller { start(): void; stop(): void; tick(): Promise<{ opened: number; cursor: number | null }>; cursor(): number | null }
interface LauncherOpts {
  serverUrl?: string; armaPath?: string; modPath?: string; adminToken?: string; port?: number; dataDir?: string;
  spawn?: (cmd: string, args: string[], o: Record<string, unknown>) => { pid?: number; unref(): void; kill?(): void; on?(ev: string, cb: () => void): void };
  openUrl?: (url: string) => void; openPath?: (target: string) => void; uiPollMs?: number;
  modSources?: { steamRoots?: string[]; launcherDir?: string | null }; rptDir?: string | null; lanReadyMs?: number; lanSettleMs?: number;
  isArmaRunning?: () => boolean; netInterfaces?: () => Record<string, { address: string; family: string | number; internal: boolean }[] | undefined>;
}
const { createLauncher }: { createLauncher(opts?: LauncherOpts): { httpServer: import('http').Server; config: { serverUrl: string; port: number; armaPath: string }; uiPoll: UiPoller; csrfToken: string } } = require('../launcher/src/index.ts');

type Reply = { status: number; body: string; type: string; headers: Record<string, string | string[] | undefined> };

/** No helper magic: exactly the headers given. */
function rawReq(port: number, method: string, route: string, body: string | undefined, headers: Record<string, string>): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const h: Record<string, string> = Object.assign({}, headers);
    if (body !== undefined) h['Content-Length'] = String(Buffer.byteLength(body));
    const r = http.request({ host: '127.0.0.1', port, path: route, method, headers: h }, (res: IncomingMessage) => {
      let raw = '';
      res.on('data', (c: Buffer) => { raw += c.toString('utf8'); });
      res.on('end', () => resolve({ status: res.statusCode || 0, body: raw, type: String(res.headers['content-type'] || ''), headers: res.headers }));
    });
    r.on('error', reject);
    r.setTimeout(8000, () => { r.destroy(new Error('timeout')); });
    if (body !== undefined) r.write(body);
    r.end();
  });
}

const tokens = new Map<number, string>();

/** The per-process CSRF token, read from the page exactly as the browser does. */
async function csrfFor(port: number): Promise<string> {
  const known = tokens.get(port);
  if (known) return known;
  const page = await rawReq(port, 'GET', '/', undefined, {});
  const m = /<meta name="eem-csrf" content="([0-9a-f]{32,})"/.exec(page.body);
  assert.ok(m, 'the served page carries a CSRF token');
  const tok = m ? m[1] : '';
  tokens.set(port, tok);
  return tok;
}

/** A same-origin browser call: JSON body and CSRF token, unless a test overrides them. */
async function req(port: number, method: string, route: string, body?: unknown, headers?: Record<string, string>): Promise<Reply> {
  const h: Record<string, string> = {};
  if (method !== 'GET') {
    h['Content-Type'] = 'application/json';
    h['x-eem-csrf'] = await csrfFor(port);
  }
  Object.assign(h, headers || {});
  return rawReq(port, method, route, body === undefined ? (method === 'GET' ? undefined : '') : JSON.stringify(body), h);
}

function listen(s: import('http').Server): Promise<number> {
  return new Promise((resolve) => s.listen(0, '127.0.0.1', () => {
    const a = s.address();
    resolve(typeof a === 'object' && a ? a.port : 0);
  }));
}
const close = (s: import('http').Server): Promise<void> => new Promise<void>((r) => s.close(() => r()));

/** A fake "Arma 3" folder: just an exe file, which is all the launcher checks. */
function fakeArma(tag: string): { root: string; dir: string; exe: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-lch-' + tag + '-'));
  const dir = path.join(root, 'Arma 3');
  fs.mkdirSync(dir, { recursive: true });
  const exe = path.join(dir, 'arma3_x64.exe');
  fs.writeFileSync(exe, 'MZ');
  return { root, dir, exe };
}

async function test(): Promise<string> {
  const dataDir = path.join(__dirname, '.tmp-launcher');
  fs.rmSync(dataDir, { recursive: true, force: true });

  // --- launcher WITHOUT an admin token: the unprivileged configuration ---
  const eem = createServer({ dataDir });
  const eemPort = await listen(eem.httpServer);
  const lch = createLauncher({ serverUrl: 'http://127.0.0.1:' + eemPort, armaPath: 'C:\\definitely\\not\\here.exe', dataDir: path.join(dataDir, 'launcher') });
  const lchPort = await listen(lch.httpServer);

  // UI shell + its assets are actually served.
  const page = await req(lchPort, 'GET', '/');
  assert.strictEqual(page.status, 200, 'launcher serves the UI, got ' + page.status);
  assert.ok(/text\/html/.test(page.type), 'UI is html');
  assert.ok(/Eden Editor Multiplayer/.test(page.body), 'UI contains the product name');
  assert.ok(!/__EEM_CSRF__/.test(page.body), 'the CSRF placeholder was substituted');
  assert.ok(String(page.headers['content-security-policy'] || '').indexOf("default-src 'self'") === 0, 'the page is served with a CSP');
  for (const asset of ['/launcher.css', '/launcher.js', '/markdown.js', '/i18n.js', '/theme.css']) {
    const a = await req(lchPort, 'GET', asset);
    assert.strictEqual(a.status, 200, 'asset ' + asset + ' served, got ' + a.status);
    assert.ok(a.body.length > 100, 'asset ' + asset + ' has content');
  }
  assert.ok(/javascript/.test((await req(lchPort, 'GET', '/i18n.js')).type), 'i18n.js is served as javascript');
  assert.ok(/export function t\(/.test((await req(lchPort, 'GET', '/i18n.js')).body), 'the browser copy of t() is what is served');

  // Static route must not escape the ui directory.
  for (const evil of ['/../server/src/index.ts', '/..%2fserver%2fsrc%2findex.ts', '/../../package.json', '/%2e%2e/%2e%2e/package.json', '/..%5c..%5cpackage.json', '/%00']) {
    const e = await req(lchPort, 'GET', evil);
    assert.ok(e.status === 404 || e.status === 400, 'traversal blocked for ' + evil + ', got ' + e.status);
    assert.ok(!/createServer/.test(e.body), 'no source leak for ' + evil);
  }

  // Config reflects reality (Arma is deliberately a bogus path here).
  const cfg = await req(lchPort, 'GET', '/api/config');
  const cfgJ = JSON.parse(cfg.body) as { armaExists: boolean; adminTokenSet: boolean; port: number };
  assert.strictEqual(cfgJ.armaExists, false, 'config reports the missing Arma path honestly');
  assert.strictEqual(cfgJ.adminTokenSet, false, 'config reports no admin token');
  assert.strictEqual(cfgJ.port, lchPort, 'config reports the port the launcher is REALLY bound to');

  // Health proxy reaches the real EEM server.
  const health = await req(lchPort, 'GET', '/api/health');
  const hj = JSON.parse(health.body) as { ok: boolean };
  assert.strictEqual(hj.ok, true, 'health proxy reaches the EEM server');

  // Empty browser.
  const list0 = JSON.parse((await req(lchPort, 'GET', '/api/sessions')).body) as { sessions: unknown[]; privileged: boolean };
  assert.deepStrictEqual(list0.sessions, [], 'no sessions yet');
  assert.strictEqual(list0.privileged, false, 'unprivileged launcher sees no codes');

  // Create flow returns a real, well-formed join code.
  const created = await req(lchPort, 'POST', '/api/session', { sessionId: 'sess_launcher', settings: { maxPlayers: 8, permissions: { edit: true, undo: true, save: true, restore: false, test: true, lock: true } } });
  assert.strictEqual(created.status, 200, 'create returns 200, got ' + created.status);
  const cj = JSON.parse(created.body) as { sessionId: string; code: string };
  assert.strictEqual(cj.sessionId, 'sess_launcher', 'session id round-trips');
  assert.ok(/^[A-Z2-9]{6}$/.test(cj.code), 'join code is 6 unambiguous chars, got ' + cj.code);

  // The new session really exists in the EEM server.
  const list1 = JSON.parse((await req(lchPort, 'GET', '/api/sessions')).body) as { sessions: { sessionId: string; maxPlayers: number }[] };
  assert.strictEqual(list1.sessions.length, 1, 'created session is listed');
  assert.strictEqual(list1.sessions[0].maxPlayers, 8, 'settings were applied (maxPlayers=8)');

  // SECURITY: a launcher without an admin token must NOT be able to close.
  const denied = await req(lchPort, 'POST', '/api/close', { sessionId: 'sess_launcher' });
  assert.strictEqual(denied.status, 409, 'token-less close is refused, got ' + denied.status);
  assert.strictEqual(JSON.parse(denied.body).error, 'no-admin-token', 'refusal names the reason');
  const stillThere = JSON.parse((await req(lchPort, 'GET', '/api/sessions')).body) as { sessions: unknown[] };
  assert.strictEqual(stillThere.sessions.length, 1, 'session survived the refused close');

  // Launching a non-existent Arma is an honest 400, not a fake success.
  const noArma = await req(lchPort, 'POST', '/api/launch', { args: ['-mod=@EEM'] });
  assert.strictEqual(noArma.status, 400, 'launch with missing Arma is 400, got ' + noArma.status);
  assert.strictEqual(JSON.parse(noArma.body).error, 'arma-not-found', 'launch names the reason');
  const noPlay = await req(lchPort, 'POST', '/api/play', {});
  assert.strictEqual(noPlay.status, 400, 'play with missing Arma is 400, got ' + noPlay.status);
  assert.ok(JSON.parse(noPlay.body).steps.some((s: { name: string; ok: boolean }) => s.name === 'arma' && !s.ok), 'play reports the failed arma step');

  // =====================================================================
  // CSRF / Origin / Host / content-type: nothing cross-site gets through
  // =====================================================================
  const beforeSessions = JSON.parse((await req(lchPort, 'GET', '/api/sessions')).body).sessions.length;
  const tok = await csrfFor(lchPort);
  const okHeaders = { 'Content-Type': 'application/json', 'x-eem-csrf': tok };

  // A cross-site text/plain POST is what a hostile page can send without a preflight.
  const simple = await rawReq(lchPort, 'POST', '/api/session', JSON.stringify({ sessionId: 'evil1' }), { 'Content-Type': 'text/plain', Origin: 'http://evil.example' });
  assert.ok(simple.status === 403 || simple.status === 415, 'cross-site text/plain POST refused, got ' + simple.status);
  const noTok = await rawReq(lchPort, 'POST', '/api/session', JSON.stringify({ sessionId: 'evil2' }), { 'Content-Type': 'application/json' });
  assert.strictEqual(noTok.status, 403, 'a POST without the CSRF token is 403, got ' + noTok.status);
  assert.strictEqual(JSON.parse(noTok.body).error, 'csrf-token-required', 'the refusal names the token');
  const badTok = await rawReq(lchPort, 'POST', '/api/session', JSON.stringify({ sessionId: 'evil3' }), { 'Content-Type': 'application/json', 'x-eem-csrf': 'deadbeef' + tok.slice(8) });
  assert.strictEqual(badTok.status, 403, 'a wrong CSRF token is 403, got ' + badTok.status);
  const shortTok = await rawReq(lchPort, 'POST', '/api/session', JSON.stringify({ sessionId: 'evil3b' }), { 'Content-Type': 'application/json', 'x-eem-csrf': 'x' });
  assert.strictEqual(shortTok.status, 403, 'a token of the wrong length is 403, got ' + shortTok.status);
  const plain = await rawReq(lchPort, 'POST', '/api/session', JSON.stringify({ sessionId: 'evil4' }), { 'Content-Type': 'text/plain', 'x-eem-csrf': tok });
  assert.strictEqual(plain.status, 415, 'a valid token with text/plain is 415, got ' + plain.status);
  const noType = await rawReq(lchPort, 'POST', '/api/session', JSON.stringify({ sessionId: 'evil5' }), { 'x-eem-csrf': tok });
  assert.strictEqual(noType.status, 415, 'no content-type is 415, got ' + noType.status);
  const foreign = await rawReq(lchPort, 'POST', '/api/session', JSON.stringify({ sessionId: 'evil6' }), Object.assign({ Origin: 'http://evil.example' }, okHeaders));
  assert.strictEqual(foreign.status, 403, 'a foreign Origin is refused even with a token, got ' + foreign.status);
  const nullOrigin = await rawReq(lchPort, 'POST', '/api/session', JSON.stringify({ sessionId: 'evil6b' }), Object.assign({ Origin: 'null' }, okHeaders));
  assert.strictEqual(nullOrigin.status, 403, 'Origin: null is refused, got ' + nullOrigin.status);
  const crossSite = await rawReq(lchPort, 'POST', '/api/session', JSON.stringify({ sessionId: 'evil7' }), Object.assign({ 'Sec-Fetch-Site': 'cross-site' }, okHeaders));
  assert.strictEqual(crossSite.status, 403, 'Sec-Fetch-Site: cross-site is refused, got ' + crossSite.status);
  const sameOrigin = await rawReq(lchPort, 'POST', '/api/session', JSON.stringify({ sessionId: 'good1' }), Object.assign({ Origin: 'http://127.0.0.1:' + lchPort, 'Sec-Fetch-Site': 'same-origin' }, okHeaders));
  assert.strictEqual(sameOrigin.status, 200, 'a same-origin request with the token is served, got ' + sameOrigin.status);
  const sitesGet = await rawReq(lchPort, 'GET', '/api/sessions', undefined, { 'Sec-Fetch-Site': 'cross-site' });
  assert.strictEqual(sitesGet.status, 403, 'a cross-site read of /api is refused, got ' + sitesGet.status);
  const afterSessions = JSON.parse((await req(lchPort, 'GET', '/api/sessions')).body).sessions.length;
  assert.strictEqual(afterSessions, beforeSessions + 1, 'only the legitimate request created a session (' + beforeSessions + ' -> ' + afterSessions + ')');

  // Host allowlist: DNS rebinding arrives with the attacker's name in Host.
  for (const badHost of ['evil.example:' + lchPort, 'evil.example', '127.0.0.1:1', 'localhost:' + (lchPort + 1), '127.0.0.1.evil.example:' + lchPort]) {
    const r = await rawReq(lchPort, 'GET', '/api/config', undefined, { Host: badHost });
    assert.strictEqual(r.status, 403, 'Host "' + badHost + '" is refused, got ' + r.status);
    const rp = await rawReq(lchPort, 'GET', '/', undefined, { Host: badHost });
    assert.strictEqual(rp.status, 403, 'the page is not served to Host "' + badHost + '", got ' + rp.status);
  }
  for (const goodHost of ['127.0.0.1:' + lchPort, 'localhost:' + lchPort]) {
    const r = await rawReq(lchPort, 'GET', '/api/config', undefined, { Host: goodHost });
    assert.strictEqual(r.status, 200, 'Host "' + goodHost + '" is accepted, got ' + r.status);
  }

  // Body cap: 413, not a silent {}.
  const huge = await req(lchPort, 'POST', '/api/session', { sessionId: 'big', settings: { title: 'x'.repeat(100 * 1024) } });
  assert.strictEqual(huge.status, 413, 'a 100 KiB body on a small route is 413, got ' + huge.status);
  const badJson = await rawReq(lchPort, 'POST', '/api/session', '{not json', okHeaders);
  assert.strictEqual(badJson.status, 400, 'malformed JSON is 400, got ' + badJson.status);

  await close(lch.httpServer);
  await close(eem.httpServer);

  // =====================================================================
  // Installer routes: paths are resolved server-side and confined
  // =====================================================================
  {
    const a = fakeArma('inst');
    const victim = path.join(a.root, 'victim');
    fs.mkdirSync(victim, { recursive: true });
    fs.writeFileSync(path.join(victim, 'precious.txt'), 'keep');
    const sibling = path.join(a.dir, 'not-a-mod');
    fs.mkdirSync(sibling, { recursive: true });
    fs.writeFileSync(path.join(sibling, 'x.txt'), 'keep');
    const other = path.join(a.dir, '@CBA_A3');
    fs.mkdirSync(path.join(other, 'addons'), { recursive: true });
    fs.writeFileSync(path.join(other, 'addons', 'cba.pbo'), 'x');
    const eemDir = path.join(a.dir, '@EEM');
    fs.mkdirSync(path.join(eemDir, 'addons'), { recursive: true });
    fs.writeFileSync(path.join(eemDir, 'addons', 'eem.pbo'), 'PBO');

    const opened: string[] = [];
    const l = createLauncher({ serverUrl: 'http://127.0.0.1:9', armaPath: a.exe, dataDir: path.join(a.root, 'data'), openPath: (p) => { opened.push(p); } });
    const port = await listen(l.httpServer);

    for (const evil of ['..', '../victim', '..\\victim', '@..\\..\\victim', '../../victim', '/etc', 'C:\\Windows', '.', '@', '@/../victim', 'not-a-mod', '@a b', '@' + 'x'.repeat(80)]) {
      const r = await req(port, 'POST', '/api/install', { action: 'uninstall', modName: evil, armaPath: path.join(a.root) });
      assert.strictEqual(r.status, 400, 'uninstall of "' + evil.slice(0, 20) + '" is refused with 400, got ' + r.status + ' ' + r.body.slice(0, 80));
      const ri = await req(port, 'POST', '/api/install', { action: 'install-mod', modName: evil });
      assert.strictEqual(ri.status, 400, 'install of "' + evil.slice(0, 20) + '" is refused with 400, got ' + ri.status);
    }
    assert.ok(fs.existsSync(path.join(victim, 'precious.txt')), 'the sibling directory survived every traversal attempt');
    assert.ok(fs.existsSync(path.join(sibling, 'x.txt')), 'a non-@ folder in the Arma dir survived');
    assert.ok(fs.existsSync(a.exe), 'the game folder survived');

    // The armaPath in the body is ignored: a hostile one cannot redirect the delete.
    const redirect = await req(port, 'POST', '/api/install', { action: 'uninstall', modName: '@victim', armaPath: a.root });
    assert.ok(fs.existsSync(victim), 'an armaPath in the request body does not redirect anything');
    assert.ok(redirect.status === 200 || redirect.status === 409, 'a valid absent @Folder is harmless, got ' + redirect.status);

    // A valid name that is somebody else's mod is not an EEM install: refused.
    const cba = await req(port, 'POST', '/api/install', { action: 'uninstall', modName: '@CBA_A3' });
    assert.strictEqual(cba.status, 409, 'uninstall refuses a mod folder that is not an EEM install, got ' + cba.status);
    assert.ok(fs.existsSync(path.join(other, 'addons', 'cba.pbo')), 'the other mod is untouched');

    // The real thing works.
    const good = await req(port, 'POST', '/api/install', { action: 'uninstall' });
    assert.strictEqual(good.status, 200, 'uninstalling @EEM works, got ' + good.status + ' ' + good.body);
    assert.ok(!fs.existsSync(eemDir), '@EEM is gone');

    // Status is read-only and resolved here.
    const status = JSON.parse((await req(port, 'GET', '/api/install/status')).body) as { arma: string; mod: { installed: boolean } };
    assert.strictEqual(path.resolve(status.arma), path.resolve(a.dir), 'status reports the resolved Arma folder');
    assert.strictEqual(status.mod.installed, false, 'status reflects the uninstall');

    // "Open the folder" opens the GAME folder, resolved server-side.
    const openG = await req(port, 'POST', '/api/open', { target: 'game' });
    assert.strictEqual(openG.status, 200, 'open game folder is 200, got ' + openG.status);
    assert.strictEqual(path.resolve(opened[opened.length - 1]), path.resolve(a.dir), 'the folder opened is the Arma folder');
    const openBad = await req(port, 'POST', '/api/open', { target: 'C:\\Windows' });
    assert.strictEqual(openBad.status, 400, 'a path as a target is refused, got ' + openBad.status);
    assert.strictEqual(opened.length, 1, 'nothing else was opened');

    // Docs: only files that sit directly in docs/.
    for (const evil of ['../README', '..%2fREADME', '../../package', '..\\..\\package', '%2e%2e%2f%2e%2e%2fpackage', 'LAUNCHER/../../package', 'a&calc', 'LAUNCHER.md%00.txt', '']) {
      if (evil === '') continue;
      const d = await req(port, 'GET', '/api/docs?doc=' + evil);
      assert.strictEqual(d.status, 404, 'docs read of "' + evil + '" is 404, got ' + d.status);
      const o = await req(port, 'POST', '/api/docs/open', { doc: decodeURIComponent(evil) });
      assert.strictEqual(o.status, 404, 'docs open of "' + evil + '" is 404, got ' + o.status);
    }
    const docs = JSON.parse((await req(port, 'GET', '/api/docs')).body) as { docs: string[] };
    assert.ok(docs.docs.indexOf('LAUNCHER.md') >= 0, 'the docs index lists LAUNCHER.md');
    const doc = await req(port, 'GET', '/api/docs?doc=LAUNCHER');
    assert.strictEqual(doc.status, 200, 'a real doc is served, got ' + doc.status);
    assert.ok(doc.body.length > 200, 'the doc has content');
    const before = opened.length;
    const docOpen = await req(port, 'POST', '/api/docs/open', { doc: 'LAUNCHER' });
    assert.strictEqual(docOpen.status, 200, 'a real doc opens, got ' + docOpen.status);
    assert.strictEqual(path.basename(opened[before]), 'LAUNCHER.md', 'the shell is handed docs/LAUNCHER.md');

    await close(l.httpServer);
    fs.rmSync(a.root, { recursive: true, force: true });
  }

  // =====================================================================
  // Mods from every source reach the API, can be enabled, and reach -mod=
  // =====================================================================
  {
    const a = fakeArma('srcs');
    const base = path.dirname(a.root);
    const spawned: { cmd: string; args: string[] }[] = [];
    const ws = path.join(a.root, 'wsroot', 'steamapps', 'workshop', 'content', '107410', '5551');
    fs.mkdirSync(path.join(ws, 'addons'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'addons', 'm.pbo'), 'x'.repeat(2048));
    fs.writeFileSync(path.join(ws, 'meta.cpp'), 'publishedid = 5551;\nname = "Workshop Thing";\n');
    fs.mkdirSync(path.join(a.dir, '@Local One', 'addons'), { recursive: true });
    const l = createLauncher({
      serverUrl: 'http://127.0.0.1:9', armaPath: a.exe, dataDir: path.join(a.root, 'data'),
      modSources: { steamRoots: [path.join(a.root, 'wsroot')], launcherDir: null },
      spawn: (cmd, args) => { spawned.push({ cmd, args }); return { pid: 1, unref() { /* recorder */ } }; }
    });
    const port = await listen(l.httpServer);
    type M = { workshopId: string; folder: string; name: string; source: string; enabled: boolean; sizeBytes: number; origin: string; onDisk: boolean };
    const list = JSON.parse((await req(port, 'GET', '/api/mods')).body) as { mods: M[]; discovered: unknown[] };
    const w = list.mods.find((m) => m.workshopId === '5551');
    assert.ok(w, 'a Steam library Workshop mod is listed: ' + JSON.stringify(list.mods.map((m) => m.name)));
    assert.ok(w && w.name === 'Workshop Thing' && w.source === 'steam' && w.sizeBytes >= 2048 && w.onDisk === true, 'with name, source, size: ' + JSON.stringify(w));
    assert.ok(list.mods.some((m) => m.name === '@Local One' || m.name === 'Local One' || m.folder === '@Local One'), 'a game-folder mod with a space in its name is listed');
    const en = await req(port, 'POST', '/api/mods', { key: '5551', enable: true });
    assert.strictEqual(en.status, 200, 'a Workshop mod can be enabled, got ' + en.status + ' ' + en.body);
    const loc = await req(port, 'POST', '/api/mods', { key: '@Local One', enable: true });
    assert.strictEqual(loc.status, 200, 'a spaced local mod can be enabled, got ' + loc.status);
    const after = JSON.parse((await req(port, 'GET', '/api/mods')).body) as { modArg: string; onCommandLine: number; needsPreset: number };
    assert.ok(after.modArg.split(';').indexOf(ws) >= 0, 'the Workshop mod goes on the -mod= line by its path: ' + after.modArg);
    assert.ok(after.modArg.split(';').indexOf('@Local One') >= 0, 'the local mod goes on the -mod= line by its folder: ' + after.modArg);
    assert.strictEqual(after.onCommandLine, 2, 'both counted on the command line');
    assert.strictEqual(after.needsPreset, 0, 'none needs the preset');
    // A path can never be injected by a request: an unknown key is a 404, not a command line.
    const inj = await req(port, 'POST', '/api/mods', { key: 'C:\\evil;..\\x', enable: true });
    assert.strictEqual(inj.status, 404, 'an unknown key is refused, got ' + inj.status);
    assert.ok(!JSON.parse((await req(port, 'GET', '/api/mods')).body).modArg.includes('evil'), 'and never reaches -mod=');
    void base;
    await close(l.httpServer);
    fs.rmSync(a.root, { recursive: true, force: true });
  }

  // =====================================================================
  // Settings (Arma folder, no restart), launch allowlist, play, sets
  // =====================================================================
  {
    const a = fakeArma('play');
    const spawned: { cmd: string; args: string[] }[] = [];
    const data = path.join(a.root, 'data');
    const l = createLauncher({
      serverUrl: 'http://127.0.0.1:9', armaPath: 'C:\\definitely\\not\\here.exe', dataDir: data,
      spawn: (cmd, args) => { spawned.push({ cmd, args }); return { pid: 4242, unref() { /* recorder */ } }; }
    });
    const port = await listen(l.httpServer);
    assert.strictEqual(JSON.parse((await req(port, 'GET', '/api/config')).body).armaExists, false, 'starts with a missing Arma');

    // The Arma folder is settable from the UI, validated, persisted, effective at once.
    for (const bad of ['', 'relative/path', path.join(a.root, 'nope'), a.root, 'x'.repeat(500)]) {
      const r = await req(port, 'POST', '/api/settings', { armaDir: bad });
      assert.strictEqual(r.status, 400, 'settings refuses "' + bad.slice(0, 30) + '", got ' + r.status);
    }
    const set = await req(port, 'POST', '/api/settings', { armaDir: a.dir });
    assert.strictEqual(set.status, 200, 'a valid Arma folder is accepted, got ' + set.status + ' ' + set.body);
    assert.strictEqual(JSON.parse((await req(port, 'GET', '/api/config')).body).armaExists, true, 'the change is effective without a restart');
    assert.ok(fs.existsSync(path.join(data, 'launcher-settings.json')), 'the choice is persisted in the launcher data dir');
    assert.strictEqual(l.config.armaPath, a.exe, 'config.armaPath follows the setting');

    // Launch: flags come from an allowlist, -mod= only from discovered folders.
    fs.mkdirSync(path.join(a.dir, '@CBA_A3', 'addons'), { recursive: true });
    const launched = await req(port, 'POST', '/api/launch', {
      args: ['-noSplash', '-world=Altis', '-mod=@CBA_A3;@Evil;..\\..\\x;C:\\hack', '-init=call{}', '-par=C:\\evil.txt', '-config=C:\\x.cfg', '-profiles=C:\\p', '-filePatching', '-world=..\\x']
    });
    assert.strictEqual(launched.status, 200, 'launch with a valid Arma is 200, got ' + launched.status + ' ' + launched.body);
    const lj = JSON.parse(launched.body) as { argv: string[]; dropped: string[] };
    assert.deepStrictEqual(lj.argv, ['-noSplash', '-world=Altis', '-mod=@CBA_A3'], 'only allowlisted flags and discovered mods reach argv, got ' + JSON.stringify(lj.argv));
    assert.ok(lj.dropped.length >= 6, 'everything else is reported as dropped: ' + JSON.stringify(lj.dropped));
    assert.strictEqual(spawned[spawned.length - 1].cmd, a.exe, 'the executable is the configured one');
    assert.deepStrictEqual(spawned[spawned.length - 1].args, lj.argv, 'the spawned argv is exactly the filtered one');

    // Play: install check -> -mod= from the enabled set -> spawn -> steps.
    const noMod = await req(port, 'POST', '/api/play', {});
    const nm = JSON.parse(noMod.body) as { ok: boolean; steps: { name: string; ok: boolean }[] };
    if (!fs.existsSync(path.join(__dirname, '..', 'build', '@EEM', 'addons', 'eem.pbo'))) {
      assert.strictEqual(noMod.status, 409, 'play without an installed mod and no build is 409, got ' + noMod.status);
      assert.ok(nm.steps.some((s) => s.name === 'install' && !s.ok), 'the failing install step is reported');
    }
    fs.mkdirSync(path.join(a.dir, '@EEM', 'addons'), { recursive: true });
    fs.writeFileSync(path.join(a.dir, '@EEM', 'addons', 'eem.pbo'), 'PBO');
    await req(port, 'POST', '/api/mods', { key: '@CBA_A3', enable: true });
    const spawnedBefore = spawned.length;
    const play = await req(port, 'POST', '/api/play', {});
    assert.strictEqual(play.status, 200, 'play is 200 once the mod is installed, got ' + play.status + ' ' + play.body);
    const pj = JSON.parse(play.body) as { ok: boolean; launched: boolean; via: string; argv: string[]; steps: { name: string; ok: boolean }[] };
    assert.strictEqual(pj.launched, true, 'play launched the game');
    assert.strictEqual(pj.via, 'direct', 'a game not under steamapps is started directly');
    for (const n of ['arma', 'install', 'mods', 'launch']) assert.ok(pj.steps.some((s) => s.name === n || s.name.indexOf(n + '.') === 0), 'play reports step ' + n);
    assert.ok(pj.argv.indexOf('-mod=@EEM;@CBA_A3') >= 0, 'argv carries the enabled set: ' + JSON.stringify(pj.argv));
    assert.ok(pj.argv.indexOf('-editor') >= 0, 'play goes straight to Eden');
    assert.strictEqual(spawned.length, spawnedBefore + 1, 'play spawned exactly once');

    // BattlEye: the game is started DIRECTLY and never with -beservice/-noLauncher;
    // an unsigned extension cannot load under BattlEye.
    const lastSpawn = spawned[spawned.length - 1];
    assert.strictEqual(path.basename(lastSpawn.cmd).toLowerCase(), 'arma3_x64.exe', 'play starts arma3_x64.exe itself, got ' + lastSpawn.cmd);
    assert.ok(!/steam|battleye|launcher/i.test(path.basename(lastSpawn.cmd)), 'never steam.exe / arma3battleye.exe / the BI launcher');
    assert.ok(!lastSpawn.args.some((x) => /^-(beservice|nolauncher|applaunch)/i.test(x)), 'no -beservice / -noLauncher: ' + JSON.stringify(lastSpawn.args));
    const bad = await req(port, 'POST', '/api/launch', { args: ['-beservice', '-noLauncher', '-noSplash'] });
    const badJ = JSON.parse(bad.body) as { argv: string[] };
    assert.deepStrictEqual(badJ.argv, ['-noSplash'], '/api/launch drops -beservice and -noLauncher, got ' + JSON.stringify(badJ.argv));

    // The extension travelled INSIDE the mod, and nothing went to the Arma root.
    assert.ok(fs.existsSync(path.join(a.dir, '@EEM', 'EEM_x64.dll')), 'play installed EEM_x64.dll into @EEM');
    assert.ok(!fs.existsSync(path.join(a.dir, 'EEM_x64.dll')), 'nothing written to the Arma root');
    assert.ok(pj.steps.some((x) => x.name === 'install.extension' || x.name === 'install'), 'play reports the extension/install step');
    const stat = JSON.parse((await req(port, 'GET', '/api/install/status')).body) as { mod: { installed: boolean; extensionInstalled: boolean; staleRootDll: string | null }; sourceDllExists: boolean };
    assert.strictEqual(stat.mod.extensionInstalled, true, 'install status reports the extension');
    assert.strictEqual(stat.mod.staleRootDll, null, 'no stale root DLL');

    // Pre-flight: each item has a verdict and a fix.
    const pf1 = JSON.parse((await req(port, 'GET', '/api/preflight')).body) as { ok: boolean; checks: { id: string; level: string; detail: string; fix: string }[] };
    const pfc = (id: string) => pf1.checks.find((c) => c.id === id);
    for (const id of ['arma', 'mod', 'extension', 'battleye', 'server']) assert.ok(pfc(id), 'pre-flight has ' + id);
    assert.strictEqual((pfc('extension') as { level: string }).level, 'ok', 'extension present -> ok');
    assert.strictEqual((pfc('battleye') as { level: string }).level, 'ok', 'BattlEye will be off -> ok');
    const srv = pfc('server') as { level: string; fix: string };
    assert.strictEqual(srv.level, 'fail', 'an unreachable server fails the pre-flight');
    assert.ok(/Start the EEM server/.test(srv.fix), 'and says how to fix it');
    assert.strictEqual(pf1.ok, false, 'a failed item makes the whole pre-flight not ok');
    // A DLL that vanished from the mod is a FAIL with a fix.
    fs.rmSync(path.join(a.dir, '@EEM', 'EEM_x64.dll'));
    const pf2 = JSON.parse((await req(port, 'GET', '/api/preflight')).body) as { checks: { id: string; level: string; fix: string }[] };
    const ex2 = pf2.checks.find((c) => c.id === 'extension');
    assert.ok(ex2 && ex2.level === 'fail' && /Install/.test(ex2.fix), 'a missing extension fails with a fix: ' + JSON.stringify(ex2));
    // A stale root DLL is reported as a warning, never deleted.
    fs.writeFileSync(path.join(a.dir, 'EEM_x64.dll'), 'old');
    const pf3 = JSON.parse((await req(port, 'GET', '/api/preflight')).body) as { checks: { id: string; level: string }[] };
    assert.ok(pf3.checks.some((c) => c.id === 'rootDll' && c.level === 'warn'), 'a stale root DLL is a warning');
    assert.ok(fs.existsSync(path.join(a.dir, 'EEM_x64.dll')), 'and is not deleted');
    fs.rmSync(path.join(a.dir, 'EEM_x64.dll'));

    // Activation sets: a delete really deletes.
    await req(port, 'POST', '/api/mods', { saveSet: 'coop' });
    await req(port, 'POST', '/api/mods', { saveSet: 'solo' });
    let sets = (JSON.parse((await req(port, 'GET', '/api/mods')).body) as { activationSets: { name: string }[] }).activationSets.map((s) => s.name);
    assert.deepStrictEqual(sets.slice().sort(), ['coop', 'solo'], 'both sets exist');
    const del = await req(port, 'POST', '/api/mods', { deleteSet: 'coop' });
    assert.strictEqual(del.status, 200, 'delete answers 200, got ' + del.status + ' ' + del.body);
    sets = (JSON.parse((await req(port, 'GET', '/api/mods')).body) as { activationSets: { name: string }[] }).activationSets.map((s) => s.name);
    assert.deepStrictEqual(sets, ['solo'], 'the deleted set is gone and the other one stays, got ' + JSON.stringify(sets));
    const again = await req(port, 'POST', '/api/mods', { deleteSet: 'coop' });
    assert.strictEqual(again.status, 404, 'deleting a set twice is 404, got ' + again.status);
    const cbaOn = (JSON.parse((await req(port, 'GET', '/api/mods')).body) as { mods: { folder: string; enabled: boolean }[] }).mods.find((m) => m.folder === '@CBA_A3');
    assert.ok(cbaOn && cbaOn.enabled, 'deleting a set left the mod flags alone');

    // The choice survives a restart of the launcher (same data dir, no explicit path).
    await close(l.httpServer);
    const l2 = createLauncher({ serverUrl: 'http://127.0.0.1:9', dataDir: data, spawn: () => ({ unref() { /* recorder */ } }) });
    assert.strictEqual(l2.config.armaPath, a.exe, 'the persisted Arma folder is used after a restart');
    fs.rmSync(a.root, { recursive: true, force: true });
  }

  // =====================================================================
  // The Eden button: the launcher polls /v1/ui and opens the browser
  // =====================================================================
  {
    // A stand-in EEM server with a controllable queue: what matters is the launcher.
    let events: { seq: number; view: string; sessionId: string }[] = [{ seq: 1, view: 'git', sessionId: 'old' }, { seq: 2, view: 'git', sessionId: 'old' }];
    const asked: string[] = [];
    let down = false;
    const fake = http.createServer((rq: IncomingMessage, rs: import('http').ServerResponse) => {
      asked.push(String(rq.url));
      if (down) { rq.socket.destroy(); return; }
      const u = new URL(String(rq.url), 'http://x');
      if (u.pathname === '/v1/ui') {
        const since = parseInt(u.searchParams.get('since') || '0', 10) || 0;
        rs.writeHead(200, { 'Content-Type': 'application/json' });
        rs.end(JSON.stringify({ events: events.filter((e) => e.seq > since) }));
        return;
      }
      rs.writeHead(404); rs.end('{}');
    });
    const fakePort = await listen(fake);
    const urls: string[] = [];
    const l = createLauncher({ serverUrl: 'http://127.0.0.1:' + fakePort, dataDir: path.join(dataDir, 'ui'), openUrl: (u) => { urls.push(u); }, port: 8199 });
    const port = await listen(l.httpServer);

    assert.strictEqual(l.config.port, 8199, 'the port passed to createLauncher lands in config.port');
    assert.strictEqual(l.uiPoll.cursor(), null, 'the cursor is not set before the first poll');

    // First contact: events that were already queued must NOT be replayed.
    const t0 = await l.uiPoll.tick();
    assert.strictEqual(t0.opened, 0, 'old events are not replayed on start');
    assert.strictEqual(l.uiPoll.cursor(), 2, 'the cursor starts at the current maximum');
    assert.strictEqual(urls.length, 0, 'no browser was opened for old events');

    // Nothing new: nothing opens, however often it polls.
    await l.uiPoll.tick(); await l.uiPoll.tick();
    assert.strictEqual(urls.length, 0, 'polling an idle queue opens nothing');
    assert.ok(asked.indexOf('/v1/ui?since=2') >= 0, 'it asks /v1/ui?since=<cursor>: ' + JSON.stringify(asked.slice(-3)));

    // One click -> one browser, on the launcher's REAL port, with the view hash.
    events = events.concat([{ seq: 3, view: 'activity', sessionId: 's' }]);
    const t1 = await l.uiPoll.tick();
    assert.strictEqual(t1.opened, 1, 'one new event opens one browser');
    assert.deepStrictEqual(urls, ['http://127.0.0.1:' + port + '/#activity'], 'the URL uses the port the launcher is really bound to (not 8199), got ' + JSON.stringify(urls));
    await l.uiPoll.tick(); await l.uiPoll.tick();
    assert.strictEqual(urls.length, 1, 'the same event is never opened twice');

    // A view name that is not [a-z0-9_-]+ cannot smuggle anything into the URL.
    events = events.concat([{ seq: 4, view: 'a b"><script>', sessionId: 's' }]);
    await l.uiPoll.tick();
    assert.strictEqual(urls[1], 'http://127.0.0.1:' + port + '/#git', 'an unsafe view falls back to git, got ' + urls[1]);

    // Two clicks between two polls on the same view: one window, not two.
    events = events.concat([{ seq: 5, view: 'git', sessionId: 's' }, { seq: 6, view: 'git', sessionId: 's' }]);
    await l.uiPoll.tick();
    assert.strictEqual(urls.length, 3, 'two identical clicks in one poll open one window, got ' + urls.length);

    // /api/ui is READ-ONLY: it reports, it never opens.
    const ui = await req(port, 'GET', '/api/ui?since=0');
    assert.strictEqual(ui.status, 200, '/api/ui answers, got ' + ui.status);
    assert.ok(JSON.parse(ui.body).events.length >= 6, '/api/ui lists the queued events');
    assert.strictEqual(urls.length, 3, 'GET /api/ui opened nothing');
    assert.strictEqual(l.uiPoll.cursor(), 6, 'GET /api/ui did not move the poll cursor');

    // Server goes away and comes back (possibly restarted, counter reset): no replay.
    down = true;
    const tDown = await l.uiPoll.tick();
    assert.strictEqual(tDown.opened, 0, 'an unreachable server opens nothing');
    assert.strictEqual(l.uiPoll.cursor(), null, 'the cursor is dropped when the server disappears');
    down = false;
    events = [{ seq: 1, view: 'git', sessionId: 'after-restart' }];
    const tBack = await l.uiPoll.tick();
    assert.strictEqual(tBack.opened, 0, 'a restarted server does not replay its queue either');
    assert.strictEqual(l.uiPoll.cursor(), 1, 'and the cursor follows its new counter');
    events = events.concat([{ seq: 2, view: 'git', sessionId: 'x' }]);
    await l.uiPoll.tick();
    assert.strictEqual(urls.length, 4, 'a click after the restart is opened, got ' + urls.length);

    // start() polls on a timer and stop() stops it.
    l.uiPoll.stop();
    await close(l.httpServer);
    await close(fake);
  }

  // =====================================================================
  // Admin token travels in x-eem-admin only; a refused placement never
  // falls through to launching a second Arma
  // =====================================================================
  {
    const a = fakeArma('place');
    const seen: { url: string; hdr: string }[] = [];
    let accept = false;
    const fake = http.createServer((rq: IncomingMessage, rs: import('http').ServerResponse) => {
      const hdr = String(rq.headers['x-eem-admin'] || '');
      seen.push({ url: String(rq.url), hdr });
      rs.writeHead(rq.url && rq.url.indexOf('/v1/join') === 0 ? 200 : 200, { 'Content-Type': 'application/json' });
      if (rq.url === '/v1/join') { rs.end(JSON.stringify({ sessionId: 's1', code: 'ABC' })); return; }
      if (rq.url === '/admin/api/clients') { rs.end(JSON.stringify({ clients: [{ clientId: 'c1', listening: true }] })); return; }
      if (String(rq.url).indexOf('/v1/client/join') === 0) {
        // Stand-in for a server that authorizes by header only.
        if (hdr !== 'tok' || !accept) { rs.statusCode = 403; rs.end(JSON.stringify({ error: 'admin-denied' })); return; }
        rs.end(JSON.stringify({ ok: true })); return;
      }
      rs.end('{}');
    });
    const fakePort = await listen(fake);
    const spawned: string[] = [];
    const l = createLauncher({
      serverUrl: 'http://127.0.0.1:' + fakePort, armaPath: a.exe, adminToken: 'tok', dataDir: path.join(a.root, 'data'),
      spawn: (cmd) => { spawned.push(cmd); return { pid: 1, unref() { /* recorder */ } }; }
    });
    const port = await listen(l.httpServer);
    fs.mkdirSync(path.join(a.dir, '@EEM', 'addons'), { recursive: true });
    fs.writeFileSync(path.join(a.dir, '@EEM', 'addons', 'eem.pbo'), 'PBO');

    // Refused: an error result, and no second Arma.
    const denied = await req(port, 'POST', '/api/play', { sessionId: 's1' });
    assert.strictEqual(denied.status, 403, 'admin-denied on placement is 403, got ' + denied.status + ' ' + denied.body);
    assert.strictEqual(JSON.parse(denied.body).error, 'admin-denied', 'the refusal names the reason');
    assert.strictEqual(spawned.length, 0, 'nothing was launched after a refused placement');

    // Accepted: placed, still nothing launched.
    accept = true;
    const ok = await req(port, 'POST', '/api/play', { sessionId: 's1' });
    assert.strictEqual(JSON.parse(ok.body).placed, true, 'a header-authorized placement succeeds, got ' + ok.body);
    assert.strictEqual(spawned.length, 0, 'placing a running Eden launches nothing');

    for (const s of seen) assert.ok(s.url.indexOf('token') < 0, 'the token never appears in a URL: ' + s.url);
    assert.ok(seen.some((s) => s.url.indexOf('/v1/client/join') === 0 && s.hdr === 'tok'), 'the token went in x-eem-admin');

    await close(l.httpServer);
    await close(fake);
    fs.rmSync(a.root, { recursive: true, force: true });
  }

  // =====================================================================
  // Host / Join straight into Eden: argv, launch intent, network modes
  // =====================================================================
  {
    const a = fakeArma('intent');
    const fake = http.createServer((rq: IncomingMessage, rs: import('http').ServerResponse) => {
      rs.setHeader('content-type', 'application/json');
      if (rq.url === '/health') { rs.end('{"ok":true}'); return; }
      if (rq.url === '/v1/join') { rs.end(JSON.stringify({ sessionId: 's1', code: 'ABC123' })); return; }
      if (String(rq.url).indexOf('/v1/sessions') === 0) { rs.end(JSON.stringify({ lobbies: [{ sessionId: 's1', world: 'Stratis', requiredMods: [] }] })); return; }
      rs.end('{}');
    });
    const fakePort = await listen(fake);
    const spawned: { cmd: string; args: string[]; opts: Record<string, unknown> }[] = [];
    const killed: number[] = [];
    let running = false;
    let failSpawn = false;
    const l = createLauncher({
      serverUrl: 'http://127.0.0.1:' + fakePort, armaPath: a.exe, dataDir: path.join(a.root, 'data'), lanReadyMs: 3000,
      isArmaRunning: () => running,
      netInterfaces: () => ({ Ethernet: [{ address: '192.168.1.20', family: 'IPv4', internal: false }, { address: '127.0.0.1', family: 'IPv4', internal: true }] }),
      spawn: (cmd, args, opts) => {
        if (failSpawn) throw new Error('boom');
        spawned.push({ cmd, args, opts });
        const n = spawned.length;
        return { pid: 100 + n, unref() { /* recorder */ }, kill() { killed.push(100 + n); }, on() { /* recorder */ } };
      }
    });
    const port = await listen(l.httpServer);
    fs.mkdirSync(path.join(a.dir, '@EEM', 'addons'), { recursive: true });
    fs.writeFileSync(path.join(a.dir, '@EEM', 'addons', 'eem.pbo'), 'PBO');
    // The intent lives in %LOCALAPPDATA%/EEM/intents/<profile>.json (default.json without -name).
    const laSaved = process.env.LOCALAPPDATA;
    process.env.LOCALAPPDATA = path.join(a.root, 'localappdata');
    const intentsDir = path.join(a.root, 'localappdata', 'EEM', 'intents');
    const intentFile = path.join(intentsDir, 'default.json');
    await req(port, 'POST', '/api/identity', { name: 'Alice', color: '#aabbcc' });

    // Join: Eden on the session's terrain, and the order written for the game.
    const j = await req(port, 'POST', '/api/play', { sessionId: 's1', password: 'pw' });
    assert.strictEqual(j.status, 200, 'join launches, got ' + j.status + ' ' + j.body);
    const jj = JSON.parse(j.body) as { argv: string[]; world: string; autoEden: boolean };
    for (const f of ['-noSplash', '-skipIntro', '-editor', '-world=Stratis']) assert.ok(jj.argv.indexOf(f) >= 0, 'join argv has ' + f + ': ' + JSON.stringify(jj.argv));
    assert.ok(jj.argv.some((x) => /^-mod=@EEM/.test(x)), 'join argv carries -mod=@EEM');
    assert.ok(!spawned[0].args.some((x) => /beservice/i.test(x)), 'no BattlEye');
    assert.strictEqual(spawned[0].cmd, a.exe, 'arma3_x64.exe is started directly');
    const intent = JSON.parse(fs.readFileSync(intentFile, 'utf8')) as Record<string, unknown>;
    assert.deepStrictEqual([intent.v, intent.serverUrl, intent.sessionId, intent.code, intent.password, intent.name, intent.color, intent.autoEden, intent.world],
      [1, 'ws://127.0.0.1:' + fakePort, 's1', 'ABC123', 'pw', 'Alice', '#aabbcc', true, 'Stratis'], 'the intent has the agreed shape: ' + JSON.stringify(intent));
    assert.ok(typeof intent.createdAt === 'number', 'the intent is dated');
    assert.ok(typeof intent.expiresAt === 'number' && (intent.expiresAt as number) > (intent.createdAt as number), 'and expires, so a stale order is ignorable');
    assert.ok(!fs.existsSync(intentFile + '.tmp'), 'written atomically: no temp file left');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(intentFile).mode & 0o077, 0, 'the intent file is private to the user');

    // A second instance writes its OWN file (no race with default.json), and is refused
    // only while ITS order is unread.
    const secFile = path.join(intentsDir, 'EEM_B.json');
    const sec = await req(port, 'POST', '/api/play', { sessionId: 's1', secondInstance: true, profile: 'EEM_B' });
    assert.strictEqual(sec.status, 200, 'second instance launches next to an unread default order, got ' + sec.body);
    assert.ok((JSON.parse(sec.body) as { argv: string[] }).argv.indexOf('-name=EEM_B') >= 0, 'with its own -name= profile');
    assert.ok(fs.existsSync(intentFile) && fs.existsSync(secFile), 'one file per profile: default.json and EEM_B.json');
    assert.strictEqual((JSON.parse(fs.readFileSync(secFile, 'utf8')) as { instance: string }).instance, 'second', 'the intent says which instance');
    const pend = await req(port, 'POST', '/api/play', { sessionId: 's1', secondInstance: true, profile: 'EEM_B' });
    assert.strictEqual(pend.status, 409, 'second instance with an unread intent of the same profile is refused');
    assert.strictEqual(JSON.parse(pend.body).error, 'intent-pending', 'and says why');
    fs.unlinkSync(secFile);
    fs.unlinkSync(intentFile); // the addon read them

    // Arma already running: refused unless confirmed.
    running = true;
    const n0 = spawned.length;
    const ref = await req(port, 'POST', '/api/play', { sessionId: 's1' });
    assert.strictEqual(ref.status, 409, 'a running Arma refuses the launch');
    assert.strictEqual(JSON.parse(ref.body).error, 'arma-running', 'with the reason');
    assert.strictEqual(spawned.length, n0, 'nothing was spawned');
    assert.ok(!fs.existsSync(intentFile), 'and no intent was left behind');
    const conf = await req(port, 'POST', '/api/play', { sessionId: 's1', confirmRunning: true });
    assert.strictEqual(conf.status, 200, 'confirmed, it launches');
    fs.unlinkSync(intentFile);
    running = false;

    // Setting off: no -editor/-world, but the order is still written.
    assert.strictEqual((await req(port, 'POST', '/api/settings', { autoEden: false })).status, 200, 'autoEden can be turned off');
    const off = JSON.parse((await req(port, 'POST', '/api/play', { sessionId: 's1' })).body) as { argv: string[]; autoEden: boolean };
    assert.ok(off.argv.indexOf('-editor') < 0 && !off.argv.some((x) => /^-world=/.test(x)), 'autoEden off: the game opens on its menu: ' + JSON.stringify(off.argv));
    assert.strictEqual((JSON.parse(fs.readFileSync(intentFile, 'utf8')) as { autoEden: boolean }).autoEden, false, 'the intent carries autoEden=false');
    fs.unlinkSync(intentFile);
    await req(port, 'POST', '/api/settings', { autoEden: true });
    assert.strictEqual((await req(port, 'POST', '/api/settings', { autoEden: 'yes' })).status, 400, 'a non-boolean setting is refused');

    // A spawn failure leaves no order for the next start to obey.
    failSpawn = true;
    const sf = await req(port, 'POST', '/api/play', { sessionId: 's1' });
    assert.strictEqual(sf.status, 500, 'spawn failure is reported');
    assert.ok(!fs.existsSync(intentFile), 'and the intent is removed');
    failSpawn = false;

    // Remote server: probe, validation, and the URL follows into the intent.
    const pr = JSON.parse((await req(port, 'POST', '/api/net/probe', { url: 'http://127.0.0.1:' + fakePort })).body) as { ok: boolean; status: number };
    assert.deepStrictEqual([pr.ok, pr.status], [true, 200], 'the probe reaches a healthy server');
    const dead = JSON.parse((await req(port, 'POST', '/api/net/probe', { url: 'http://127.0.0.1:9' })).body) as { ok: boolean; detail: string };
    assert.strictEqual(dead.ok, false, 'the probe reports a dead server with a reason: ' + dead.detail);
    for (const bad of ['file:///etc/passwd', 'http://user:pw@127.0.0.1:1', 'javascript:alert(1)', '']) assert.strictEqual((await req(port, 'POST', '/api/net/probe', { url: bad })).status, 400, 'probe refuses ' + bad);
    assert.strictEqual((await req(port, 'POST', '/api/settings', { netMode: 'remote' })).status, 400, 'remote needs a URL');
    const rm = await req(port, 'POST', '/api/settings', { netMode: 'remote', remoteUrl: '127.0.0.1:' + fakePort });
    assert.strictEqual(rm.status, 200, 'remote mode saved, got ' + rm.body);
    assert.strictEqual(l.config.serverUrl, 'http://127.0.0.1:' + fakePort, 'the launcher follows the chosen URL');
    await req(port, 'POST', '/api/play', { sessionId: 's1' });
    assert.strictEqual((JSON.parse(fs.readFileSync(intentFile, 'utf8')) as { serverUrl: string }).serverUrl, 'ws://127.0.0.1:' + fakePort, 'the intent carries the chosen server URL');
    // A wss:// address pasted from a tunnel is kept (stored as https for the
    // launcher's own calls) and reaches the game as wss://.
    const ws1 = await req(port, 'POST', '/api/settings', { netMode: 'remote', remoteUrl: 'wss://abc.trycloudflare.com' });
    assert.strictEqual(ws1.status, 200, 'a wss:// remote address is accepted, got ' + ws1.body);
    assert.strictEqual(l.config.serverUrl, 'https://abc.trycloudflare.com', 'wss:// is stored as https://');
    await req(port, 'POST', '/api/settings', { netMode: 'remote', remoteUrl: '127.0.0.1:' + fakePort });
    fs.unlinkSync(intentFile);

    // Saved servers: add / validate / persist / probe (by id only) / select drives Play.
    {
      const info = http.createServer((rq: IncomingMessage, rs: import('http').ServerResponse) => {
        rs.setHeader('content-type', 'application/json');
        if (rq.url === '/v1/info') { rs.end(JSON.stringify({ ok: true, serverVersion: '9.9.9', sessions: 3, uptimeSec: 42, mode: 'dedicated', auth: true })); return; }
        if (rq.url === '/v1/join') { rs.end(JSON.stringify({ sessionId: 's1', code: 'ABC123' })); return; }
        rs.statusCode = 404; rs.end('{"error":"not-found"}');
      });
      const infoPort = await listen(info);
      const old = http.createServer((rq: IncomingMessage, rs: import('http').ServerResponse) => {
        rs.setHeader('content-type', 'application/json');
        if (rq.url === '/health') { rs.end('{"ok":true,"mode":"local"}'); return; }
        rs.statusCode = 404; rs.end('{}');
      });
      const oldPort = await listen(old);
      const add = async (name: string, url: string): Promise<Reply> => req(port, 'POST', '/api/servers', { action: 'add', name, url });
      for (const bad of ['', 'file:///x', 'ftp://h', 'ws://u:p@h:1', 'javascript:alert(1)', 'x'.repeat(300)]) assert.strictEqual((await add('n', bad)).status, 400, 'a favourite refuses url ' + bad.slice(0, 20));
      assert.strictEqual((await add('', 'ws://127.0.0.1:1')).status, 400, 'a favourite needs a name');
      const a1 = JSON.parse((await add('Dead', 'ws://127.0.0.1:9')).body) as { id: string };
      const a2 = JSON.parse((await add('Info', 'ws://127.0.0.1:' + infoPort)).body) as { id: string };
      const a3 = JSON.parse((await add('Health', 'http://127.0.0.1:' + oldPort)).body) as { id: string };
      assert.ok(/^srv_[a-f0-9]{8}$/.test(a1.id), 'ids are opaque: ' + a1.id);
      assert.strictEqual((await add('Again', 'ws://127.0.0.1:9')).status, 409, 'the same URL is not saved twice');
      const saved = JSON.parse(fs.readFileSync(path.join(a.root, 'data', 'launcher-settings.json'), 'utf8')) as { servers: { name: string; url: string }[] };
      assert.deepStrictEqual(saved.servers.map((s) => s.name), ['Dead', 'Info', 'Health'], 'the list is persisted in the launcher settings file');
      assert.strictEqual(saved.servers[1].url, 'ws://127.0.0.1:' + infoPort, 'the scheme the user typed is kept');
      const pr2 = JSON.parse((await req(port, 'POST', '/api/servers/probe', {})).body) as { results: { id: string; ok: boolean; ms: number; serverVersion?: string; sessions?: number; source?: string; detail: string }[] };
      const by = (id: string) => pr2.results.filter((x) => x.id === id)[0];
      assert.strictEqual(by(a1.id).ok, false, 'a dead server is reported down with a reason: ' + by(a1.id).detail);
      assert.deepStrictEqual([by(a2.id).ok, by(a2.id).serverVersion, by(a2.id).sessions, by(a2.id).source], [true, '9.9.9', 3, 'info'], 'ws:// is probed over http and /v1/info is read');
      assert.ok(by(a2.id).ms >= 0, 'with a latency');
      assert.strictEqual(by(a3.id).source, 'health', 'an older server falls back to /health');
      assert.strictEqual((await req(port, 'POST', '/api/servers/probe', { id: 'srv_00000000' })).status, 404, 'probing an unknown id is refused');
      assert.strictEqual((await req(port, 'POST', '/api/servers/probe', { id: a2.id, url: 'http://169.254.169.254' })).status, 200, 'a url in the body is ignored');
      assert.strictEqual((await req(port, 'POST', '/api/servers', { action: 'select', id: 'nope' })).status, 404, 'selecting an unknown id is refused');
      const sel = await req(port, 'POST', '/api/servers', { action: 'select', id: a2.id });
      assert.strictEqual(sel.status, 200, 'select works, got ' + sel.body);
      assert.strictEqual(l.config.serverUrl, 'http://127.0.0.1:' + infoPort, 'the active favourite becomes the launcher server (ws -> http)');
      assert.strictEqual((JSON.parse((await req(port, 'GET', '/api/servers')).body) as { active: string }).active, a2.id, 'and is listed as active');
      await req(port, 'POST', '/api/play', { sessionId: 's1' });
      assert.strictEqual((JSON.parse(fs.readFileSync(intentFile, 'utf8')) as { serverUrl: string }).serverUrl, 'ws://127.0.0.1:' + infoPort, 'Play carries the favourite URL in the intent');
      fs.unlinkSync(intentFile);
      await req(port, 'POST', '/api/settings', { remoteUrl: '127.0.0.1:' + fakePort });
      assert.strictEqual((JSON.parse((await req(port, 'GET', '/api/servers')).body) as { active: string }).active, '', 'typing a URL by hand detaches the favourite');
      await req(port, 'POST', '/api/servers', { action: 'select', id: a2.id });
      const rmv = await req(port, 'POST', '/api/servers', { action: 'remove', id: a2.id });
      assert.strictEqual((JSON.parse(rmv.body) as { active: string }).active, '', 'removing the active favourite clears it');
      assert.strictEqual((await req(port, 'POST', '/api/servers', { action: 'bogus' })).status, 400, 'unknown action refused');
      const back = await req(port, 'POST', '/api/servers', { action: 'select', id: '' });
      assert.strictEqual(back.status, 200, 'select "" returns to local');
      assert.ok(/^http:\/\/127\.0\.0\.1:/.test(l.config.serverUrl) && l.config.serverUrl !== 'http://127.0.0.1:' + infoPort, 'the base server is restored');
      await new Promise<void>((r) => { info.close(() => r()); });
      await new Promise<void>((r) => { old.close(() => r()); });
      await req(port, 'POST', '/api/settings', { netMode: 'remote', remoteUrl: '127.0.0.1:' + fakePort });
    }

    // LAN host: the bundled server is a managed child on the chosen port.
    const nSpawn = spawned.length;
    const lan = await req(port, 'POST', '/api/settings', { netMode: 'lan', lanPort: fakePort });
    assert.strictEqual(lan.status, 200, 'LAN mode starts the managed server, got ' + lan.body);
    const ls = JSON.parse(lan.body) as { net: { running: boolean; port: number; share: string[]; firewall: string } };
    assert.strictEqual(spawned.length, nSpawn + 1, 'exactly one server process was started');
    const sp = spawned[spawned.length - 1];
    assert.strictEqual(sp.cmd, process.execPath, 'the server runs on this node');
    assert.ok(/server[\\/]src[\\/]index\.ts$/.test(sp.args[0]) && sp.args.indexOf('--lan') >= 0 && sp.args[sp.args.indexOf('--port') + 1] === String(fakePort), 'with --lan and the chosen port: ' + JSON.stringify(sp.args));
    assert.ok(!sp.args.some((x) => /admin|token/i.test(x)), 'the admin token is not on the command line');
    assert.ok(typeof (sp.opts.env as Record<string, string>).EEM_ADMIN_TOKEN === 'string', 'it travels in the environment');
    assert.ok(ls.net.running && ls.net.share.indexOf('http://192.168.1.20:' + fakePort) >= 0, 'the address to share is shown: ' + JSON.stringify(ls.net));
    assert.ok(/netsh/.test(ls.net.firewall) && ls.net.firewall.indexOf(String(fakePort)) >= 0, 'with a firewall hint');
    assert.strictEqual(l.config.serverUrl, 'http://127.0.0.1:' + fakePort, 'the launcher talks to its own server');
    await req(port, 'POST', '/api/net/lan', { action: 'start' });
    assert.strictEqual(spawned.length, nSpawn + 1, 'start is idempotent');
    const st = await req(port, 'POST', '/api/net/lan', { action: 'stop' });
    assert.strictEqual(JSON.parse(st.body).net.running, false, 'stop is reported');
    assert.strictEqual(killed.length, 1, 'the child was killed');
    await req(port, 'POST', '/api/net/lan', { action: 'start' });
    await req(port, 'POST', '/api/settings', { netMode: 'local' });
    assert.strictEqual(killed.length, 2, 'leaving LAN mode stops the server');
    assert.strictEqual(l.config.serverUrl, 'http://127.0.0.1:' + fakePort, 'local mode restores the base URL');
    await req(port, 'POST', '/api/settings', { netMode: 'lan', lanPort: fakePort });
    await close(l.httpServer);
    assert.strictEqual(killed.length, 3, 'closing the launcher stops the managed server');
    assert.ok((ls.net as unknown as { warnings: string[] }).warnings.some((w) => /^lan-open/.test(w)), 'LAN mode warns that the server is open');
    await close(fake);
    if (laSaved === undefined) delete process.env.LOCALAPPDATA; else process.env.LOCALAPPDATA = laSaved;
    fs.rmSync(a.root, { recursive: true, force: true });
  }

  // A port already owned by another server: the probe answers, our child dies.
  {
    const a = fakeArma('lanbusy');
    const other = http.createServer((_rq: IncomingMessage, rs: import('http').ServerResponse) => { rs.setHeader('content-type', 'application/json'); rs.end('{"ok":true}'); });
    const busyPort = await listen(other);
    const l = createLauncher({
      serverUrl: 'http://127.0.0.1:' + busyPort, armaPath: a.exe, dataDir: path.join(a.root, 'data'), lanReadyMs: 3000, lanSettleMs: 300,
      spawn: () => ({ pid: 1, unref() { /* recorder */ }, kill() { /* recorder */ }, on(ev: string, cb: () => void) { if (ev === 'exit') setTimeout(cb, 50); } })
    });
    const port = await listen(l.httpServer);
    const r = await req(port, 'POST', '/api/settings', { netMode: 'lan', lanPort: busyPort });
    assert.ok(r.status !== 200 || JSON.parse(r.body).net.running === false, 'a dead child is not reported as running: ' + r.body);
    await close(l.httpServer);
    await close(other);
    fs.rmSync(a.root, { recursive: true, force: true });
  }

  // =====================================================================
  // Standalone process: --port is honoured, and only loopback answers
  // =====================================================================
  {
    const probe = net.createServer();
    const free: number = await new Promise((resolve) => probe.listen(0, '127.0.0.1', () => { const a = probe.address(); resolve(typeof a === 'object' && a ? a.port : 0); }));
    await new Promise<void>((r) => probe.close(() => r()));
    const dd = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-lch-proc-'));
    const child = require('child_process').spawn(process.execPath, [path.join(__dirname, '..', 'launcher', 'src', 'index.ts'), '--port', String(free), '--server', 'http://127.0.0.1:9'], {
      env: Object.assign({}, process.env, { EEM_DATA: dd }), stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    child.stdout.on('data', (c: Buffer) => { out += c.toString('utf8'); });
    child.stderr.on('data', (c: Buffer) => { out += c.toString('utf8'); });
    try {
      const t0 = Date.now();
      while (!/\[EEM launcher\] UI/.test(out) && Date.now() - t0 < 15000) await new Promise((r) => setTimeout(r, 100));
      assert.ok(new RegExp('UI\\s+http://127\\.0\\.0\\.1:' + free).test(out), 'the standalone launcher listens on the --port it was given: ' + out.slice(0, 300));
      const c = await rawReq(free, 'GET', '/api/config', undefined, {});
      assert.strictEqual(c.status, 200, 'the standalone launcher answers on loopback, got ' + c.status);
      assert.strictEqual(JSON.parse(c.body).port, free, 'and reports that port');
      // Not reachable through a LAN address: it must bind 127.0.0.1 only.
      const lan = ([] as { address: string; family: string | number; internal: boolean }[]).concat(...Object.values(os.networkInterfaces() as Record<string, { address: string; family: string | number; internal: boolean }[]>))
        .filter((i) => (i.family === 'IPv4' || i.family === 4) && !i.internal)[0];
      if (lan) {
        const refused: boolean = await new Promise((resolve) => {
          const s = net.connect({ host: lan.address, port: free }, () => { s.destroy(); resolve(false); });
          s.on('error', () => resolve(true));
          s.setTimeout(3000, () => { s.destroy(); resolve(true); });
        });
        assert.ok(refused, 'the launcher is NOT reachable on ' + lan.address + ' (loopback only)');
      }
    } finally {
      child.kill();
      await new Promise((r) => setTimeout(r, 200));
      try { fs.rmSync(dd, { recursive: true, force: true }); } catch (_) { /* log file may still be closing */ }
    }
  }

  // =====================================================================
  // The browser code: what the HTTP tests cannot see
  // =====================================================================
  {
    const ui = path.join(__dirname, '..', 'launcher', 'src', 'ui');
    const js = fs.readFileSync(path.join(ui, 'launcher.js'), 'utf8');
    const html = fs.readFileSync(path.join(ui, 'index.html'), 'utf8');
    // The markdown renderer must be imported: it was called and never imported.
    assert.ok(/import\s*\{[^}]*renderMarkdown[^}]*\}\s*from\s*'\.\/markdown\.js'/.test(js), 'launcher.js imports renderMarkdown');
    assert.ok(/import\s*\{[^}]*\bt\b[^}]*\}\s*from\s*'\.\/i18n\.js'/.test(js), 'launcher.js imports t() from i18n.js');
    // Every #id the script reaches for exists in the markup (a dead button is a missing id).
    const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    const wanted = new Set([...js.matchAll(/\$\('#([A-Za-z0-9_-]+)'/g)].map((m) => m[1]));
    const created = new Set([...js.matchAll(/id\s*=\s*'([A-Za-z0-9_-]+)'/g)].map((m) => m[1]));
    const missingIds = [...wanted].filter((i) => !ids.has(i) && !created.has(i));
    assert.deepStrictEqual(missingIds, [], 'launcher.js refers to ids that index.html lacks: ' + missingIds.join(', '));
    // The declarations init() touches sit above the init() call (TDZ hazard).
    const initCall = js.lastIndexOf('else init();');
    for (const decl of ['const state =', 'const VIEWS =', 'const RECENT_KEY =']) {
      const at = js.indexOf(decl);
      assert.ok(at >= 0 && at < initCall, decl + ' is declared before init() runs');
    }
    // The activation-set delete button uses the real route and not a save.
    assert.ok(/deleteSet:\s*s\.name/.test(js), 'the set delete button posts deleteSet');
    // The install failure path reads the steps of the error body.
    assert.ok(/e\.body\.steps/.test(js), 'install errors show their steps');
    // Snapshot table headers match the columns rendered.
    assert.ok(/thDigest/.test(html) && /thAge/.test(html) && !/>cr&eacute;&eacute;</.test(html), 'snapshot headers are rev / label / digest / age');
    // A control that looks clickable and does nothing is a defect: every <button>,
    // [data-action], role=button/radio and every <a> without a real target in
    // index.html must be wired by launcher.js / console.js / identity.js.
    {
      const src = ['launcher.js', 'console.js', 'identity.js'].map((f) => fs.readFileSync(path.join(ui, f), 'utf8')).join('\n');
      const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, (c) => '\\' + c);
      const R = String.raw;
      const wiredId = (id: string): boolean =>
        new RegExp(R`\$\('#` + esc(id) + R`'\)\s*\.(addEventListener|onclick)`).test(src) ||
        new RegExp(R`getElementById\('` + esc(id) + R`'\)\s*\.(addEventListener|onclick)`).test(src) ||
        // `const b = $('#id'); ... b.addEventListener(`
        new RegExp(R`(?:const|let)\s+(\w+)\s*=\s*\$\('#` + esc(id) + R`'\)[\s\S]{0,400}?\b\1\.(addEventListener|onclick)`).test(src);
      const wiredData = (attr: string): boolean =>
        new RegExp(R`querySelectorAll\('[^']*\[` + esc(attr) + R`(?:=[^\]]*)?\]'\)[\s\S]{0,300}?addEventListener`).test(src) ||
        (new RegExp(R`dataset\.` + attr.replace(/^data-/, '').replace(/-(\w)/g, (_m, c: string) => c.toUpperCase())).test(src) && /addEventListener/.test(src));
      const tags = [...html.matchAll(/<(button|a)\b([^>]*)>/g)].map((m) => ({ tag: m[1], attrs: m[2] }))
        .concat([...html.matchAll(/<(?!button|a\b)(\w+)\b([^>]*\bdata-action=[^>]*)>/g)].map((m) => ({ tag: m[1], attrs: m[2] })));
      const dead: string[] = [];
      for (const { tag, attrs } of tags) {
        const href = /\bhref="([^"]*)"/.exec(attrs);
        if (tag === 'a' && href && href[1] && href[1] !== '#') continue; // a real link (docs, external)
        const id = /\bid="([^"]+)"/.exec(attrs);
        const dataKeys = [...attrs.matchAll(/\b(data-(?!i18n)[a-z-]+)=/g)].map((m) => m[1]);
        const cls = /\bclass="([^"]*)"/.exec(attrs);
        let ok = false;
        if (id && wiredId(id[1])) ok = true;
        // An <a href="#"> whose real target is assigned from script is a link, not a dead control.
        if (tag === 'a' && id && src.includes("$('#" + id[1] + "')") && /\.href\s*=/.test(src)) ok = true;
        for (const k of dataKeys) if (wiredData(k)) ok = true;
        if (cls && /\btab\b/.test(cls[1]) && /querySelectorAll\('\.tab'\)[\s\S]{0,120}addEventListener/.test(src)) ok = true;
        if (!ok) dead.push('<' + tag + (id ? ' #' + id[1] : ' ' + attrs.trim().slice(0, 50)) + '>');
      }
      assert.deepStrictEqual(dead, [], 'dead controls in index.html (looks clickable, no handler): ' + dead.join(', '));
      assert.ok(tags.length > 40, 'the dead-control check actually saw the buttons (' + tags.length + ')');
      // Buttons made in script always go through button(label, cls, onClick) or get a listener.
      for (const m of src.matchAll(/(?<![\w.])button\(/g)) {
        const start = m.index as number;
        let depth = 1;
        let commas = 0;
        for (let at = start + m[0].length; at < src.length && depth > 0; at++) {
          const c = src[at];
          if (c === "'") at = src.indexOf("'", at + 1);
          else if (c === '(' || c === '[' || c === '{') depth++;
          else if (c === ')' || c === ']' || c === '}') depth--;
          else if (c === ',' && depth === 1) commas++;
        }
        assert.ok(commas >= 2, 'button() is given a handler: ' + src.slice(start, start + 60));
      }
    }

    // The view hash is read.
    assert.ok(/location\.hash/.test(js), 'launcher.js reads location.hash');

    // i18n: every launcher.* key the UI uses exists in BOTH languages with the same placeholders.
    const strings = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'i18n', 'strings.json'), 'utf8')) as Record<string, Record<string, string>>;
    const used = new Set<string>();
    for (const m of (js + '\n' + html).matchAll(/'(launcher\.[A-Za-z0-9_.]*[A-Za-z0-9_])'/g)) used.add(m[1]);
    for (const m of html.matchAll(/data-i18n(?:-ph|-title|-aria)?="(launcher\.[A-Za-z0-9_.]+)"/g)) used.add(m[1]);
    for (const g of ['start', 'sync', 'dev']) used.add('launcher.docs.group.' + g);
    for (const d of ['GUIDE', 'LOBBY', 'LAUNCHER', 'SYNC', 'PROTOCOL', 'PAIR_TEST', 'REFERENCE', 'CONTRIBUTING_GUIDE']) used.add('launcher.doc.' + d);
    for (const w of ['launcher', 'server', 'rpt']) used.add('launcher.log.' + w);
    const ph = (s: string): string => Array.from(new Set(s.match(/%\d/g) || [])).sort().join(',');
    const lacking: string[] = [];
    for (const k of used) {
      if (k.endsWith('.')) continue;
      for (const lang of ['en', 'fr']) if (typeof strings[lang][k] !== 'string') lacking.push(lang + ':' + k);
      if (strings.en[k] && strings.fr[k] && ph(strings.en[k]) !== ph(strings.fr[k])) lacking.push('placeholders:' + k);
    }
    assert.deepStrictEqual(lacking, [], 'launcher keys missing from i18n/strings.json: ' + lacking.slice(0, 8).join(', '));
    assert.ok(used.size > 150, 'the launcher UI is wired to t() (' + used.size + ' keys)');
  }

  fs.rmSync(dataDir, { recursive: true, force: true });

  // --- launcher WITH an admin token: privileged configuration ---
  const eem2 = createServer({ dataDir: path.join(dataDir, 'e2'), adminToken: 'sekrit' });
  const eem2Port = await listen(eem2.httpServer);
  const lch2 = createLauncher({ serverUrl: 'http://127.0.0.1:' + eem2Port, adminToken: 'sekrit', armaPath: 'C:\\definitely\\not\\here.exe', dataDir: path.join(dataDir, 'l2') });
  const lch2Port = await listen(lch2.httpServer);

  await req(lch2Port, 'POST', '/api/session', { sessionId: 'sess_priv', settings: { maxPlayers: 4 } });

  // Privileged launcher can read codes for sessions it did not create.
  const priv = JSON.parse((await req(lch2Port, 'GET', '/api/sessions')).body) as { privileged: boolean; codes: Record<string, string> };
  assert.strictEqual(priv.privileged, true, 'privileged launcher reads the admin overview');
  assert.ok(/^[A-Z2-9]{6}$/.test(priv.codes.sess_priv), 'privileged launcher sees the join code, got ' + priv.codes.sess_priv);

  // A private lobby made from the launcher is listed in the launcher's own Sessions
  // (discovery hides it), and leaves the list when it is closed.
  await req(lch2Port, 'POST', '/api/session', { sessionId: 'sess_mine', settings: { visibility: 'private', title: 'My private op', world: 'Altis' } });
  const withMine = JSON.parse((await req(lch2Port, 'GET', '/api/sessions')).body) as { sessions: { sessionId: string; title: string; world: string; local?: boolean }[]; codes: Record<string, string> };
  const mine = withMine.sessions.find((x) => x.sessionId === 'sess_mine');
  assert.ok(mine && mine.title === 'My private op' && mine.world === 'Altis' && mine.local === true, 'a lobby created here is listed even though discovery hides it');
  assert.ok(!!withMine.codes.sess_mine, 'and its join code is at hand');
  await req(lch2Port, 'POST', '/api/close', { sessionId: 'sess_mine' });
  const afterMine = JSON.parse((await req(lch2Port, 'GET', '/api/sessions')).body) as { sessions: { sessionId: string }[] };
  assert.ok(!afterMine.sessions.some((x) => x.sessionId === 'sess_mine'), 'closed: gone from the list');

  // And can actually close.
  const closed = await req(lch2Port, 'POST', '/api/close', { sessionId: 'sess_priv' });
  assert.strictEqual(closed.status, 200, 'privileged close returns 200, got ' + closed.status);
  assert.strictEqual(JSON.parse(closed.body).ok, true, 'close succeeded');
  const after = JSON.parse((await req(lch2Port, 'GET', '/api/sessions')).body) as { sessions: unknown[] };
  assert.strictEqual(after.sessions.length, 0, 'session is gone from the list after close');

  // --- console against the REAL server: the launcher must never show a live control the server cannot honour ---
  {
    const uiDir = path.join(__dirname, '..', 'launcher', 'src', 'ui');
    await req(lch2Port, 'POST', '/api/session', { sessionId: 'sess_con', settings: { maxPlayers: 4 } });
    const cc = async (b: Record<string, unknown>): Promise<Record<string, unknown>> => JSON.parse((await req(lch2Port, 'POST', '/api/console', Object.assign({ sessionId: 'sess_con' }, b))).body);
    const rc = JSON.parse((await req(lch2Port, 'GET', '/api/console/caps')).body) as { caps: Record<string, boolean | null>; tokenSet: boolean };
    assert.strictEqual(rc.tokenSet, true, 'real server: the token is set');
    assert.strictEqual(rc.caps.snapshot, true, 'real server: snapshot.save route exists');
    const savedReal = await cc({ action: 'snapshot.save', label: 'real' });
    assert.strictEqual(savedReal.ok, true, 'real server: snapshot.save works end to end');
    assert.strictEqual(typeof (savedReal.data as Record<string, unknown>).revision, 'number', 'real server: the revision reaches the UI');
    // For each route the advertised capability and the real behaviour must agree:
    // missing route -> caps false AND not-supported (the UI disables the control);
    // present route -> caps true AND the action does not answer not-supported.
    const routeProbes: [string, string, Record<string, unknown>][] = [
      ['branch', 'branch.create', { name: 'plan-b' }],
      ['snapshotDiff', 'snapshot.diff', { rev: 0 }],
      ['snapshotRestore', 'snapshot.restore', { rev: 0 }]
    ];
    for (const [cap, action, extra] of routeProbes) {
      const r = await cc(Object.assign({ action }, extra));
      const unsupported = r.ok === false && r.error === 'not-supported';
      assert.strictEqual(rc.caps[cap] === false, unsupported, 'real server: capability "' + cap + '" (' + rc.caps[cap] + ') agrees with what ' + action + ' really does (' + JSON.stringify(r.error || 'ok') + ')');
      if (unsupported) assert.ok(String(r.message).length > 10, 'real server: ' + action + ' is refused with a sentence, not swallowed');
    }
    // Private lobbies: the list says what it covers unless the admin overview made it complete.
    assert.ok(/id="lobbyScopeNote"[^>]*hidden/.test(fs.readFileSync(path.join(uiDir, 'index.html'), 'utf8')), 'the Sessions list explains that private lobbies are only those created here');
    assert.ok(/scope\.hidden = !!r\.privileged/.test(fs.readFileSync(path.join(uiDir, 'launcher.js'), 'utf8')), 'and hides that note when the admin overview makes the list complete');
    const lchPlain = createLauncher({ serverUrl: 'http://127.0.0.1:' + eem2Port, armaPath: 'C:\\x.exe', dataDir: path.join(dataDir, 'lp') });
    const lchPlainPort = await listen(lchPlain.httpServer);
    const plainList = JSON.parse((await req(lchPlainPort, 'GET', '/api/sessions')).body) as { privileged: boolean };
    await close(lchPlain.httpServer);
    assert.strictEqual(plainList.privileged, false, 'a token-less launcher reports privileged:false, so the UI shows the note');
    await req(lch2Port, 'POST', '/api/close', { sessionId: 'sess_con' });
  }

  // A wrong token must be refused by the EEM server itself.
  const lch3 = createLauncher({ serverUrl: 'http://127.0.0.1:' + eem2Port, adminToken: 'wrong', armaPath: 'C:\\x.exe', dataDir: path.join(dataDir, 'l3') });
  const lch3Port = await listen(lch3.httpServer);
  const bad = await req(lch3Port, 'POST', '/api/close', { sessionId: 'nope' });
  assert.strictEqual(bad.status, 403, 'wrong admin token is 403, got ' + bad.status);

  // --- session console: every action maps to the server's admin route, and every refusal is text ---
  {
    const seen: { url: string; admin: string; body: Record<string, unknown> }[] = [];
    const stub = http.createServer((rq: IncomingMessage, rs: import('http').ServerResponse) => {
      let raw = '';
      rq.on('data', (c: Buffer) => { raw += c.toString(); });
      rq.on('end', () => {
        const body = raw ? JSON.parse(raw) : {};
        seen.push({ url: String(rq.url), admin: String(rq.headers['x-eem-admin'] || ''), body });
        rs.setHeader('Content-Type', 'application/json');
        if (rq.url === '/admin/api/snapshot' && body.label === 'norev') { rs.end('{"ok":true}'); return; }
        if (rq.url === '/admin/api/snapshot' && body.sessionId !== '__eem_probe__') { rs.end(JSON.stringify({ ok: true, revision: 4, digest: 'abc' })); return; }
        if (rq.url === '/admin/api/snapshot/restore') { rs.statusCode = 404; rs.end('{"error":"not-found"}'); return; }
        if (rq.url === '/admin/api/branch' && body.action === 'merge') { rs.end(JSON.stringify({ ok: false, error: 'merge-conflict', message: '2 conflicts', data: { conflicts: [{ entityId: 'e1' }] } })); return; }
        rs.end(JSON.stringify({ ok: true, data: { echoed: body } }));
      });
    });
    const stubPort = await listen(stub);
    const cl = createLauncher({ serverUrl: 'http://127.0.0.1:' + stubPort, adminToken: 'tok', armaPath: 'C:\\x.exe', dataDir: path.join(dataDir, 'lc') });
    const clPort = await listen(cl.httpServer);
    const call = async (b: Record<string, unknown>): Promise<Record<string, unknown>> => JSON.parse((await req(clPort, 'POST', '/api/console', Object.assign({ sessionId: 's1' }, b))).body);

    const made = await call({ action: 'branch.create', name: 'plan-b', from: 'main' });
    assert.strictEqual(made.ok, true, 'branch.create relayed');
    const last = seen[seen.length - 1];
    assert.strictEqual(last.url, '/admin/api/branch', 'branch.create hits the branch route');
    assert.strictEqual(last.admin, 'tok', 'the admin token travels as x-eem-admin');
    assert.deepStrictEqual([last.body.action, last.body.name, last.body.from, last.body.sessionId], ['create', 'plan-b', 'main', 's1'], 'branch.create payload');

    await call({ action: 'branch.switch', name: 'plan-b' });
    assert.strictEqual(seen[seen.length - 1].body.action, 'switch', 'branch.switch');
    await call({ action: 'branch.delete', name: 'plan-b' });
    assert.strictEqual(seen[seen.length - 1].body.action, 'delete', 'branch.delete');
    await call({ action: 'snapshot.save', label: 'before the bridge' });
    assert.strictEqual(seen[seen.length - 1].url, '/admin/api/snapshot', 'snapshot.save route');
    assert.strictEqual(seen[seen.length - 1].body.label, 'before the bridge', 'snapshot.save label');
    await call({ action: 'snapshot.diff', rev: 7 });
    assert.strictEqual(seen[seen.length - 1].url, '/admin/api/snapshot/diff', 'snapshot.diff route');
    assert.strictEqual(seen[seen.length - 1].body.rev, 7, 'snapshot.diff revision');

    const conflict = await call({ action: 'branch.merge', from: 'plan-b', into: 'main', strategy: 'fail' });
    assert.strictEqual(conflict.ok, false, 'a merge conflict is a failure, not a success');
    assert.strictEqual(conflict.error, 'merge-conflict', 'the server error code reaches the UI');
    assert.ok(/2 conflicts/.test(String(conflict.message)) && !!conflict.data, 'the conflict message and report reach the UI');

    const noRoute = await call({ action: 'snapshot.restore', rev: 3 });
    assert.strictEqual(noRoute.ok, false, 'a missing server route is reported');
    assert.strictEqual(noRoute.error, 'not-supported', 'as not-supported, not as a crash');
    assert.ok(String(noRoute.message).length > 10, 'with a human sentence');

    // A snapshot only counts if the server names its revision.
    const saved = await call({ action: 'snapshot.save', label: 'ok' });
    assert.strictEqual(saved.ok, true, 'snapshot.save with a revision succeeds');
    assert.strictEqual((saved.data as Record<string, unknown>).revision, 4, 'the revision reaches the UI');
    const noRev = await call({ action: 'snapshot.save', label: 'norev' });
    assert.strictEqual(noRev.ok, false, 'a body without a revision is not a saved snapshot');
    assert.strictEqual(noRev.error, 'bad-answer', 'and says so');

    // Which routes the server has: a 404 route is reported so the UI can disable its buttons.
    const caps = JSON.parse((await req(clPort, 'GET', '/api/console/caps')).body) as { caps: Record<string, boolean | null> };
    assert.strictEqual(caps.caps.snapshotRestore, false, 'restore route missing is reported false');
    assert.strictEqual(caps.caps.branch, true, 'branch route present is reported true');
    assert.strictEqual(caps.caps.snapshotDiff, true, 'diff route present is reported true');
    const probes = seen.filter((x) => x.body.sessionId === '__eem_probe__');
    assert.ok(probes.length >= 4 && probes.every((x) => x.body.action === 'probe'), 'the probe names no real session and no real action');

    // Nothing malformed reaches the server.
    const before = seen.length;
    for (const bad of [{ action: 'branch.create', name: '../x' }, { action: 'branch.merge', from: 'a', into: 'main', strategy: 'rm -rf' }, { action: 'snapshot.diff', rev: -1 }, { action: 'nope' }]) {
      const r = await call(bad);
      assert.strictEqual(r.ok, false, 'refused before the server: ' + JSON.stringify(bad));
      assert.ok(typeof r.message === 'string' && r.message.length > 0, 'the refusal says why');
    }
    assert.strictEqual(seen.length, before, 'invalid console requests never reach the server');
    const none = JSON.parse((await req(clPort, 'POST', '/api/console', { action: 'branch.create', name: 'x' })).body) as Record<string, unknown>;
    assert.strictEqual(none.error, 'sessionId-required', 'a console call needs a session');
    // No CSRF token, no console.
    const naked = await rawReq(clPort, 'POST', '/api/console', JSON.stringify({ sessionId: 's1', action: 'snapshot.save' }), { 'Content-Type': 'application/json' });
    assert.strictEqual(naked.status, 403, 'console POST without CSRF is refused, got ' + naked.status);

    // A launcher without a token cannot mutate, and says so.
    const cn = createLauncher({ serverUrl: 'http://127.0.0.1:' + stubPort, adminToken: '', armaPath: 'C:\\x.exe', dataDir: path.join(dataDir, 'ln') });
    const cnPort = await listen(cn.httpServer);
    const denied = JSON.parse((await req(cnPort, 'POST', '/api/console', { sessionId: 's1', action: 'snapshot.save' })).body) as Record<string, unknown>;
    assert.strictEqual(denied.error, 'admin-token-required', 'no token: the console says so');
    const capsNoTok = JSON.parse((await req(cnPort, 'GET', '/api/console/caps')).body) as { caps: Record<string, boolean | null>; tokenSet: boolean };
    assert.deepStrictEqual([capsNoTok.tokenSet, capsNoTok.caps.branch], [false, null], 'no token: capabilities are unknown, not "missing"');
    await close(cn.httpServer); await close(cl.httpServer); await close(stub);

    // --- the browser modules, run in a vm against a tiny DOM: outcomes, not handlers ---
    {
      const vm = require('node:vm') as typeof import('node:vm');
      const ui = path.join(__dirname, '..', 'launcher', 'src', 'ui');
      const slice = (src: string, from: string, to: string): string => {
        const a = src.indexOf(from); const b = src.indexOf(to, a);
        assert.ok(a >= 0 && b > a, 'found ' + from);
        return src.slice(a, b);
      };
      // console.js: capability-aware controls.
      const csrc = fs.readFileSync(path.join(ui, 'console.js'), 'utf8');
      const mkBtn = (cap: string | undefined) => ({ disabled: false, title: '', dataset: cap ? { cap } : {}, getAttribute: () => null });
      const btns = { sw: mkBtn('branch'), diff: mkBtn('snapshotDiff'), rest: mkBtn('snapshotRestore'), save: mkBtn('snapshot'), plain: mkBtn(undefined) };
      const els: Record<string, Record<string, unknown>> = {
        '#conMutNote': { hidden: true }, '#conOldNote': { hidden: true, textContent: '' },
        '#brMerge': { disabled: false }, '#brMergeFrom': { value: 'plan-b' }, '#brWho': { disabled: false }
      };
      let capsAnswer: Record<string, boolean | null> = { branch: true, snapshot: true, snapshotDiff: true, snapshotRestore: false };
      const ctx: Record<string, unknown> = {
        con: { caps: {}, mutable: false, getConfig: () => ({ adminTokenSet: true }) },
        t: (k: string, ...a: unknown[]) => k + (a.length ? ':' + a.join('|') : ''),
        $: (q: string) => els[q],
        document: { querySelectorAll: () => Object.values(btns) },
        api: async () => ({ caps: capsAnswer }),
        playersOf: () => ['p1']
      };
      vm.createContext(ctx);
      vm.runInContext(slice(csrc, 'const CAP_LABEL', '/* ── git view') + '\n;globalThis.loadCaps = loadCaps; globalThis.syncMutable = syncMutable;', ctx);
      const g = ctx as unknown as { loadCaps(): Promise<void>; syncMutable(): void };
      g.syncMutable();
      assert.strictEqual(btns.rest.disabled, false, 'before the probe answers, nothing is disabled on a guess');
      await g.loadCaps();
      assert.strictEqual(btns.rest.disabled, true, 'restore is disabled when the server has no restore route');
      assert.strictEqual(btns.rest.title, 'launcher.con.oldServerAct', 'and says why');
      assert.strictEqual(btns.sw.disabled, false, 'branch controls stay live when the server has the route');
      assert.strictEqual(btns.plain.disabled, false, 'a control with no capability is untouched');
      assert.strictEqual(els['#conOldNote'].hidden, false, 'the "server too old" note is shown');
      assert.ok(/oldServerRestore/.test(String(els['#conOldNote'].textContent)), 'and names what is missing');
      capsAnswer = { branch: false, snapshot: false, snapshotDiff: false, snapshotRestore: false };
      await g.loadCaps();
      assert.deepStrictEqual([btns.sw.disabled, btns.diff.disabled, btns.save.disabled, els['#brMerge'].disabled, els['#brWho'].disabled], [true, true, true, true, true], 'an old server disables every mutation control');
      capsAnswer = { branch: null, snapshot: null, snapshotDiff: null, snapshotRestore: null };
      await g.loadCaps();
      assert.deepStrictEqual([btns.sw.disabled, els['#conOldNote'].hidden], [false, true], 'unknown capability is not treated as missing');

      // launcher.js: the K1 join checks (world mismatch, missing mods, mods to activate).
      const lsrc = fs.readFileSync(path.join(ui, 'launcher.js'), 'utf8');
      const state: Record<string, unknown> = { terrains: [], mods: [], terrainsLoaded: true, modsLoaded: true };
      const lctx: Record<string, unknown> = { state };
      vm.createContext(lctx);
      vm.runInContext(slice(lsrc, 'const norm =', '/** Enable the installed-but-off mods') + '\n;globalThis.checkLobby = checkLobby;', lctx);
      const check = (lctx as unknown as { checkLobby(l: unknown): Record<string, unknown> }).checkLobby;
      state.terrains = [{ world: 'Altis', source: 'official' }, { world: 'Chernarus_Winter', source: 'mod', mod: '@CUP_Terrains' }];
      state.mods = [{ folder: '@CUP_Terrains', name: 'CUP Terrains', enabled: false }, { folder: '@CBA_A3', name: 'CBA_A3', enabled: true }];
      let c = check({ world: 'Tanoa', requiredMods: [] });
      assert.deepStrictEqual([c.worldState, c.ready], ['missing', false], 'K1: a terrain this machine lacks blocks the join');
      c = check({ world: 'Altis', requiredMods: [{ mod: '@CBA_A3', classes: 3 }] });
      assert.deepStrictEqual([c.worldState, c.ready], ['ok', true], 'K1: official terrain plus an enabled mod is ready');
      c = check({ world: 'Altis', requiredMods: [{ mod: '@RHSUSAF', classes: 12 }] });
      assert.deepStrictEqual([c.ready, JSON.stringify(c.missing)], [false, '["@RHSUSAF"]'], 'K1: a required mod that is not installed is named');
      c = check({ world: 'Chernarus_Winter', requiredMods: [] });
      assert.strictEqual(c.worldState, 'off', 'K1: a terrain whose mod is installed but off is "off"');
      assert.strictEqual((c.activate as unknown[]).length, 1, 'and offers exactly that mod to activate');
      assert.strictEqual(c.ready, false, 'and is not ready until activated');
      state.terrainsLoaded = false; state.modsLoaded = false;
      c = check({ world: 'Tanoa', requiredMods: [{ mod: '@X', classes: 1 }] });
      assert.deepStrictEqual([c.worldState, c.ready], ['unknown', true], 'before the scans answer nothing is guessed');
    }
  }

  // People: one colorFor, a name wherever a name exists.
  {
    const vm = require('node:vm') as typeof import('node:vm');
    const uiDir = path.join(__dirname, '..', 'launcher', 'src', 'ui');
    const ksrc = fs.readFileSync(path.join(uiDir, 'kit.js'), 'utf8');
    const from = ksrc.indexOf('export const peerColors');
    const to = ksrc.indexOf('/* ── feedback patterns');
    assert.ok(from > 0 && to > from, 'kit.js still has the colours section');
    const kctx: Record<string, unknown> = {};
    vm.createContext(kctx);
    vm.runInContext(ksrc.slice(from, to).replace(/export /g, '') + ';globalThis.k = { colorFor, displayName, rememberPerson, shortId };', kctx);
    const k = (kctx as unknown as { k: Record<string, (...a: unknown[]) => string> }).k;
    k.rememberPerson({ name: 'Alice', clientId: 'cid_alice_0001', color: '#4aa3e0' });
    assert.strictEqual(k.colorFor('Alice'), '#4aa3e0', 'a person keeps the colour they chose, found by name');
    assert.strictEqual(k.colorFor({ clientId: 'cid_alice_0001' }), '#4aa3e0', 'and by id');
    assert.strictEqual(k.colorFor({ name: 'Alice', color: [1, 0, 0] }), '#ff0000', 'presence colour wins, whatever form it arrives in');
    const bob = k.colorFor('Bob');
    assert.ok(/^var\(--peer-[0-7]\)$/.test(bob) && bob === k.colorFor({ author: 'Bob' }), 'with no choice, a stable peer-palette pick');
    assert.strictEqual(k.displayName({ name: 'Alice', clientId: 'cid_alice_0001' }), 'Alice', 'the name is shown');
    assert.strictEqual(k.displayName({ clientId: 'cid_alice_0001' }), k.shortId('cid_alice_0001'), 'no name: a short id');
    assert.notStrictEqual(k.displayName({ name: 'cid_alice_0001', clientId: 'cid_alice_0001' }), 'cid_alice_0001', 'a name that is just the id is not a name');
    // Static: no second colour source, no raw id rendered where a name exists.
    const csrc = fs.readFileSync(path.join(uiDir, 'console.js'), 'utf8');
    const lsrc2 = fs.readFileSync(path.join(uiDir, 'launcher.js'), 'utf8');
    for (const [n, src] of [['console.js', csrc], ['launcher.js', lsrc2]] as [string, string][]) {
      assert.ok(!/authorColor|charCodeAt\(|--peer-' *\+|hsl\(/.test(src), n + ' derives no colour of its own');
    }
    assert.ok(!/peerColors/.test(csrc), 'console.js reads colours only through colorFor');
    assert.ok(!/el\('b'[^;]*\.clientId\)/.test(csrc) && !/\.by \|\|/.test(csrc.replace(/colorFor\(b\.by \|\| b\.name\)/, '')), 'console.js renders no raw client id or branch author id');
    assert.ok(/displayName\(row\)/.test(csrc) && /displayName\(a\)/.test(csrc) && /byName\(b\.by\)/.test(csrc), 'feed, authors and branch authors go through displayName');
  }

  for (const s of [lch2.httpServer, lch3.httpServer, eem2.httpServer]) await close(s);
  fs.rmSync(dataDir, { recursive: true, force: true });

  return 'launcher: UI+CSP+CSRF, Host/Origin/content-type gates, traversal blocked (static, docs, uninstall), settings persisted, launch allowlist, play pipeline, set delete, Eden-button poll (no replay, real port), loopback bind, browser wiring, i18n coverage, create->code, close gated by admin token OK';
}

module.exports = { test };
