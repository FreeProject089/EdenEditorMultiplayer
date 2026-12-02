'use strict';
// One EEM server per PC, shared by the app and the game through hosting.json (launcher/src/hosting.ts).
// The reported failure: the game's Host on 8090 and the app's LAN mode on 8091 at the same time, each UI pointing at
// the other's port. Covered here, with a fake hosting dir and fake servers (nothing real is touched):
//   - the store: validation, invite order, lock, stale owner (dead pid / silent server);
//   - port busy by another EEM server (game's, from hosting.json; or unrecorded): the app ATTACHES, starts nothing;
//   - port busy by a foreign process: the next free port, said so, and that port is the one used everywhere;
//   - a stale hosting.json (owner pid dead): ignored and cleared, the app starts its own server and owns the file.
process.env.EEM_MOD_SOURCES = 'none';
import type { IncomingMessage, ServerResponse } from 'http';
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

type H = {
  v: 1; owner: string; pid: number;
  server: { state: string; port: number; lanAddrs: string[]; tokenFile: string };
  tunnel: { state: string; url: string; error: string };
  shared: { url: string }; mode: string; session: { id: string; code: string; title: string }; updatedAt: number;
};
const hosting: {
  create(o: { dir: string; alive?: (pid: number) => boolean; answers?: (port: number) => Promise<boolean> }): {
    file: string; read(): H; live(): Promise<H & { stale: boolean }>; update(fn: (h: H) => void): H; invite(h?: H): string[];
  };
  sanitize(j: unknown): H; invite(h: H): string[]; empty(): H;
} = require('../launcher/src/hosting.ts');
interface Opts {
  serverUrl?: string; dataDir?: string; armaPath?: string; rptDir?: string | null; hostingDir?: string;
  isPidAlive?: (pid: number) => boolean; portFree?: (port: number) => Promise<boolean>;
  netInterfaces?: () => Record<string, { address: string; family: string | number; internal: boolean }[] | undefined>;
  spawn?: (cmd: string, args: string[], o: Record<string, unknown>) => unknown;
  lanSettleMs?: number; lanReadyMs?: number; adminTokenDir?: string; isArmaRunning?: () => boolean; armaWatchMs?: number;
}
const { createLauncher }: { createLauncher(o?: Opts): { httpServer: import('http').Server } } = require('../launcher/src/index.ts');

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
    r.setTimeout(15000, () => { r.destroy(new Error('timeout')); });
    if (data !== undefined) r.write(data);
    r.end();
  });
}
function listen(s: import('http').Server, port = 0): Promise<number> {
  return new Promise((resolve, reject) => { s.once('error', reject); s.listen(port, '127.0.0.1', () => { const a = s.address(); resolve(typeof a === 'object' && a ? a.port : 0); }); });
}
const close = (s: import('http').Server): Promise<void> => new Promise<void>((r) => s.close(() => r()));
/** A stand-in EEM server: /health and /v1/info answer like the real one. */
function fakeEem(): import('http').Server {
  return http.createServer((rq: IncomingMessage, rs: ServerResponse) => {
    rs.setHeader('Content-Type', 'application/json');
    if (rq.url === '/health' || rq.url === '/v1/health') { rs.end('{"ok":true}'); return; }
    if (rq.url === '/v1/info') { rs.end('{"ok":true,"serverVersion":"0.6.0","auth":true,"requirePassword":true}'); return; }
    rs.statusCode = 404; rs.end('{}');
  });
}
async function freePort(): Promise<number> { const s = http.createServer(); const p = await listen(s); await close(s); return p; }
/** Really free on this machine (the injected checks only ADD a busy port; the others are the truth). */
function reallyFree(p: number): Promise<boolean> {
  const one = (host: string): Promise<boolean> => new Promise((resolve) => { const s = require('net').createServer(); s.once('error', () => resolve(false)); s.listen(p, host, () => s.close(() => resolve(true))); });
  return one('127.0.0.1').then((a) => (a ? one('0.0.0.0') : false));
}
const NICS = () => ({ eth: [{ address: '192.168.1.20', family: 'IPv4', internal: false }, { address: '127.0.0.1', family: 'IPv4', internal: true }] });

async function test(): Promise<string> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-hosting-'));
  const servers: import('http').Server[] = [];
  try {
    // ---- the store ------------------------------------------------------------------------------------------
    const s = hosting.sanitize({ owner: 'evil', pid: -3, server: { state: 'running', port: 99999, lanAddrs: ['10.0.0.2', 'not an ip', '1.2.3.4; rm', '999.1.1.1'] }, tunnel: { state: 'up', url: 'wss://evil.example.com' }, shared: { url: 'wss://user:pw@x.org' }, mode: 'boss', session: { code: 'AB-12' } });
    assert.deepStrictEqual([s.owner, s.pid, s.server.port, s.server.lanAddrs, s.tunnel.url, s.shared.url, s.mode, s.session.code], ['', 0, 0, ['10.0.0.2'], '', '', '', ''], 'every field is validated: ' + JSON.stringify(s));
    const inv = hosting.invite(Object.assign(hosting.empty(), {
      server: { state: 'running', port: 8090, lanAddrs: ['192.168.1.20', '10.0.0.5'], tokenFile: '' },
      tunnel: { state: 'up', url: 'wss://able-baker-charlie.trycloudflare.com', error: '' }, shared: { url: 'wss://eem.example.org' }
    }) as H);
    assert.deepStrictEqual(inv, ['wss://able-baker-charlie.trycloudflare.com', 'wss://eem.example.org', 'ws://192.168.1.20:8090', 'ws://10.0.0.5:8090'], 'invite order: tunnel, shared, LAN');
    const dir0 = path.join(root, 'store');
    let alivePids = new Set<number>([4242]);
    let answering = true;
    const st = hosting.create({ dir: dir0, alive: (p) => alivePids.has(p), answers: async () => answering });
    st.update((h) => { h.owner = 'game'; h.pid = 4242; h.server = { state: 'running', port: 8090, lanAddrs: ['192.168.1.20'], tokenFile: '' }; });
    st.update((h) => { h.session = { id: 'sess_1', code: 'ABC123', title: 'Op' }; });
    assert.strictEqual(st.read().server.port, 8090, 'a second writer keeps the first one\'s fields (read-modify-write under the lock)');
    assert.ok(!fs.existsSync(path.join(dir0, 'hosting.lock')), 'the lock is released');
    assert.ok(!fs.readdirSync(dir0).some((f: string) => f.endsWith('.tmp')), 'no temp file left (atomic rename)');
    assert.strictEqual((await st.live()).stale, false, 'live owner, answering server: not stale');
    answering = false;
    assert.strictEqual((await st.live()).stale, true, 'the owner is alive but its server is silent: stale');
    answering = true; alivePids = new Set();
    const dead = await st.live();
    assert.ok(dead.stale && dead.owner === '' && dead.server.state === 'stopped' && dead.session.code === 'ABC123', 'a dead owner: nothing running, the session fields kept: ' + JSON.stringify(dead));
    fs.writeFileSync(path.join(dir0, 'hosting.lock'), '1');
    fs.utimesSync(path.join(dir0, 'hosting.lock'), new Date(Date.now() - 60000), new Date(Date.now() - 60000));
    st.update((h) => { h.mode = 'lan'; });
    assert.strictEqual(st.read().mode, 'lan', 'a lock left by a crashed writer is taken over');
    fs.writeFileSync(st.file, '{not json');
    assert.strictEqual(st.read().owner, '', 'a corrupt file reads as empty');

    // ---- the launcher ---------------------------------------------------------------------------------------
    const mk = async (tag: string, extra: Partial<Opts>): Promise<{ port: number; csrf: string; l: { httpServer: import('http').Server }; hdir: string; spawned: string[][] }> => {
      const hdir = path.join(root, tag, 'h');
      fs.mkdirSync(hdir, { recursive: true });
      const spawned: string[][] = [];
      const l = createLauncher(Object.assign({
        serverUrl: 'http://127.0.0.1:9', dataDir: path.join(root, tag, 'data'), armaPath: '', rptDir: null, hostingDir: hdir,
        adminTokenDir: path.join(root, tag, 'home'), netInterfaces: NICS, lanSettleMs: 50, lanReadyMs: 4000, isArmaRunning: () => false, armaWatchMs: 0,
        spawn: (_c: string, args: string[]) => {
          spawned.push(args);
          // The managed server stand-in: listens on the port it was given, like server --lan --port N.
          const p = Number(args[args.indexOf('--port') + 1]);
          const srv = fakeEem(); servers.push(srv);
          const ee: { pid: number; kill(): void; on(ev: string, f: () => void): void; stdout: null; stderr: null; _exit?: () => void } = {
            pid: 777, stdout: null, stderr: null,
            kill() { srv.close(); if (ee._exit) ee._exit(); },
            on(ev: string, f: () => void) { if (ev === 'exit') ee._exit = f; }
          };
          srv.listen(p, '127.0.0.1');
          return ee;
        }
      }, extra));
      const port = await listen(l.httpServer);
      const page = await req(port, 'GET', '/');
      const m = /<meta name="eem-csrf" content="([0-9a-f]{32,})"/.exec(page.body);
      return { port, csrf: m ? m[1] : '', l, hdir, spawned };
    };
    const lanOn = async (x: { port: number; csrf: string }, lanPort: number): Promise<Record<string, unknown>> => {
      const s1 = await req(x.port, 'POST', '/api/settings', { netMode: 'lan', lanPort }, x.csrf);
      assert.strictEqual(s1.status, 200, 'lan mode set: ' + s1.body);
      const r = await req(x.port, 'POST', '/api/net/lan', { action: 'start' }, x.csrf);
      return Object.assign({ status: r.status }, JSON.parse(r.body)) as Record<string, unknown>;
    };

    // 1. The game's server runs (hosting.json, owner game, alive, answering): the app attaches, starts nothing.
    {
      const game = fakeEem(); servers.push(game);
      const gport = await listen(game);
      const want = await freePort();
      const x = await mk('attach', { isPidAlive: (p) => p === 31337 });
      const tok = path.join(root, 'attach', 'local-server.token');
      fs.writeFileSync(tok, 'a'.repeat(32));
      hosting.create({ dir: x.hdir }).update((h) => { h.owner = 'game'; h.pid = 31337; h.server = { state: 'running', port: gport, lanAddrs: ['192.168.1.20'], tokenFile: tok }; });
      try {
        const r = await lanOn(x, want);
        const net = r.net as { running: boolean; port: number; owner: string; serverUrl: string; share: string[] };
        assert.ok(r.ok === true, 'attached: ' + JSON.stringify(r));
        assert.deepStrictEqual(x.spawned, [], 'no second server is started');
        assert.ok(net.running && net.port === gport && net.owner === 'game', 'the app shows the game\'s server and its real port: ' + JSON.stringify(net));
        assert.strictEqual(net.serverUrl, 'http://127.0.0.1:' + gport, 'and talks to it (the intent and the health check use this URL)');
        assert.deepStrictEqual(net.share, ['http://192.168.1.20:' + gport], 'the address to share has the real port');
        const hv = JSON.parse((await req(x.port, 'GET', '/api/hosting')).body) as { hosting: H; invite: string[]; me: { attached: string } };
        assert.ok(hv.hosting.owner === 'game' && hv.me.attached === 'game' && hv.hosting.server.tokenFile === 'set', '/api/hosting reports the game as owner, the token file as set (never its path or content): ' + JSON.stringify(hv));
        assert.deepStrictEqual(hv.invite, ['ws://192.168.1.20:' + gport], 'the invite is the same as the extension\'s');
        const stop = await req(x.port, 'POST', '/api/net/lan', { action: 'stop' }, x.csrf);
        assert.strictEqual(stop.status, 200);
        assert.ok((await req(gport, 'GET', '/health')).status === 200, 'stopping in the app DETACHES: the game\'s server keeps running');
        const tn = await req(x.port, 'POST', '/api/tunnel/start', {}, x.csrf);
        assert.ok(tn.status === 409 && /not-owner|server-not-running|remote-mode|no-local-server/.test(tn.body), 'the app does not tunnel a server it does not own: ' + tn.body.slice(0, 200));
      } finally { await close(x.l.httpServer); }
    }

    // 2. An EEM server answers on the port but is in no hosting.json (left by a closed app, or an old version): attach.
    {
      const old = fakeEem(); servers.push(old);
      const oport = await listen(old);
      const x = await mk('other', { portFree: async (p) => p !== oport && reallyFree(p) });
      try {
        const r = await lanOn(x, oport);
        const net = r.net as { running: boolean; port: number; owner: string; portNote: string };
        assert.ok(r.ok === true && x.spawned.length === 0, 'reused, nothing spawned: ' + JSON.stringify(r));
        assert.ok(net.running && net.port === oport && net.owner === 'other', 'shown as running on its port: ' + JSON.stringify(net));
      } finally { await close(x.l.httpServer); }
    }

    // 3. A program that is not EEM holds the port: the next free one, said so, used everywhere, and published.
    {
      const busy = await freePort();
      const x = await mk('foreign', { portFree: async (p) => p !== busy && reallyFree(p) });
      try {
        const r = await lanOn(x, busy);
        const net = r.net as { running: boolean; port: number; owner: string; portNote: string; serverUrl: string; configuredPort: number };
        assert.ok(r.ok === true, 'started on another port: ' + JSON.stringify(r));
        assert.strictEqual(x.spawned.length, 1, 'one server spawned');
        const used = Number(x.spawned[0][x.spawned[0].indexOf('--port') + 1]);
        assert.ok(used > busy && used <= busy + 10, 'the next port after the busy one: ' + used);
        assert.ok(net.port === used && net.serverUrl === 'http://127.0.0.1:' + used && net.configuredPort === busy && net.portNote === 'moved:' + busy, 'the port actually bound is the one shown and used, and why: ' + JSON.stringify(net));
        const h = hosting.create({ dir: x.hdir }).read();
        assert.ok(h.owner === 'app' && h.pid === process.pid && h.server.state === 'running' && h.server.port === used && h.server.lanAddrs[0] === '192.168.1.20', 'hosting.json: the app owns it, real port: ' + JSON.stringify(h));
        const again = await req(x.port, 'POST', '/api/settings', { autoEden: false }, x.csrf);
        assert.strictEqual(again.status, 200);
        assert.strictEqual(x.spawned.length, 1, 'saving a setting does not restart the moved server');
        await req(x.port, 'POST', '/api/net/lan', { action: 'stop' }, x.csrf);
        const h2 = hosting.create({ dir: x.hdir }).read();
        assert.ok(h2.owner === '' && h2.server.state === 'stopped', 'stopped: the file says nothing runs: ' + JSON.stringify(h2));
      } finally { await close(x.l.httpServer); }
    }

    // 4. A stale hosting.json (the game that wrote it is gone): ignored, cleared, the app starts and owns its server.
    {
      const want = await freePort();
      const x = await mk('stale', { isPidAlive: () => false });
      hosting.create({ dir: x.hdir }).update((h) => { h.owner = 'game'; h.pid = 999999; h.server = { state: 'running', port: 1, lanAddrs: [], tokenFile: '' }; h.tunnel = { state: 'up', url: 'wss://old-dead-tunnel.trycloudflare.com', error: '' }; });
      try {
        const r = await lanOn(x, want);
        const net = r.net as { running: boolean; port: number; owner: string };
        assert.ok(r.ok === true && x.spawned.length === 1 && net.owner === 'app' && net.port === want, 'a dead owner is not attached to: ' + JSON.stringify(r));
        const h = hosting.create({ dir: x.hdir }).read();
        assert.ok(h.owner === 'app' && h.pid === process.pid && h.server.port === want && h.tunnel.state === 'stopped', 'the file is recovered: ' + JSON.stringify(h));
        const tv = JSON.parse((await req(x.port, 'GET', '/api/tunnel/status')).body) as { owner: string; state: string };
        assert.ok(tv.owner !== 'game', 'the dead game\'s tunnel is not shown as running: ' + JSON.stringify(tv));
        await req(x.port, 'POST', '/api/net/lan', { action: 'stop' }, x.csrf);
      } finally { await close(x.l.httpServer); }
    }

    // 5. The game runs a tunnel: the app shows it (its address) and does not stop it.
    {
      const game = fakeEem(); servers.push(game);
      const gport = await listen(game);
      const x = await mk('gtun', { isPidAlive: (p) => p === 4343 });
      hosting.create({ dir: x.hdir }).update((h) => { h.owner = 'game'; h.pid = 4343; h.server = { state: 'running', port: gport, lanAddrs: [], tokenFile: '' }; h.tunnel = { state: 'up', url: 'wss://quick-brown-fox.trycloudflare.com', error: '' }; });
      try {
        const tv = JSON.parse((await req(x.port, 'GET', '/api/tunnel/status')).body) as { owner: string; state: string; address: string };
        assert.ok(tv.owner === 'game' && tv.state === 'up' && tv.address === 'wss://quick-brown-fox.trycloudflare.com', 'the game\'s tunnel is shown in the app: ' + JSON.stringify(tv));
        const sp = await req(x.port, 'POST', '/api/tunnel/stop', {}, x.csrf);
        assert.ok(sp.status === 409 && /not-owner/.test(sp.body), 'and not stopped from the app: ' + sp.body.slice(0, 160));
      } finally { await close(x.l.httpServer); }
    }
  } finally {
    for (const sv of servers) { try { sv.close(); } catch (_) { /* closed */ } }
    fs.rmSync(root, { recursive: true, force: true });
  }
  return 'hosting: store (validation, invite order, lock, stale owner), attach to the game\'s server, reuse an unrecorded EEM, next port past a foreign program (shown, used, published), stale hosting.json recovered, game tunnel shown not stopped OK';
}

module.exports = { test };
