'use strict';
// Shared public server (docs/HOSTING.md): PORT env, --public refusal without an admin token, proxied
// requests never "local", EEM_TRUST_PROXY client key, and the launcher's publicServerUrl setting.
// Self-contained: spawns its own server processes and an in-process server / launcher on ephemeral ports.
process.env.EEM_MOD_SOURCES = 'none';
// Module boundary for tsc (see tests/dedicated.test.ts): without an import the top-level consts collide.
import type { IncomingMessage } from 'http';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const cfgMod = require('../server/src/config.ts');
const limits: { reallyLocal(r: unknown): boolean; clientKey(r: unknown): string } = require('../server/src/limits.ts');
const { createServer }: { createServer(opts?: { dataDir?: string; adminToken?: string }): { httpServer: import('http').Server; close(): Promise<void> } } = require('../server/src/server.ts');
interface LauncherLike { httpServer: import('http').Server }
const { createLauncher }: { createLauncher(opts?: Record<string, unknown>): LauncherLike } = require('../launcher/src/index.ts');

const ROOT = path.join(__dirname, '..');
const BASE = (Number(process.env.EEM_TEST_PORT) || 8097) + 20;
const TOKEN = 'tok_0123456789abcdef0123';

function tmp(tag: string): string { return fs.mkdtempSync(path.join(os.tmpdir(), 'eem-host-' + tag + '-')); }
function refused(fn: () => unknown, re: RegExp, what: string): void {
  let msg = '';
  try { fn(); } catch (e) { assert.ok(e instanceof cfgMod.ConfigError, what + ': a ConfigError, got ' + String(e)); msg = (e as Error).message; }
  assert.ok(re.test(msg), what + ': expected ' + re + ', got "' + msg + '"');
}

function testConfig(): void {
  // PORT: the platform's variable. EEM_PORT beats it, --port beats both, 8090 when nothing is set.
  assert.strictEqual(cfgMod.resolveDedicated([], {}, '/h').port, 8090, 'default port');
  assert.strictEqual(cfgMod.resolveDedicated([], { PORT: '10000' }, '/h').port, 10000, 'PORT is honoured');
  assert.strictEqual(cfgMod.resolveDedicated([], { PORT: '10000', EEM_PORT: '9100' }, '/h').port, 9100, 'EEM_PORT beats PORT');
  assert.strictEqual(cfgMod.resolveDedicated(['--port', '9200'], { PORT: '10000', EEM_PORT: '9100' }, '/h').port, 9200, '--port beats both');
  refused(() => cfgMod.resolveDedicated([], { PORT: 'abc' }, '/h'), /port must be from 1 to 65535/, 'a junk PORT is refused, not ignored');

  // Public mode: no token, no start, whatever the bind, and nothing is generated.
  const re = /public mode .* refuses to start without an admin token/;
  refused(() => cfgMod.resolveDedicated(['--public'], {}, '/h'), re, '--public without a token');
  refused(() => cfgMod.resolveDedicated([], { EEM_PUBLIC: '1' }, '/h'), re, 'EEM_PUBLIC=1 without a token');
  refused(() => cfgMod.resolveDedicated(['--public', '--bind', '127.0.0.1'], {}, '/h'), re, 'a loopback bind behind a proxy still needs the token');
  refused(() => cfgMod.resolveDedicated(['--public'], { EEM_ADMIN_TOKEN: 'short' }, '/h'), /too short/, 'a short token');
  const ok = cfgMod.resolveDedicated(['--public'], { EEM_ADMIN_TOKEN: TOKEN, PORT: '10001' }, '/h');
  assert.deepStrictEqual([ok.public, ok.bind, ok.mode, ok.port, ok.adminToken, ok.generatedToken], [true, '0.0.0.0', 'dedicated', 10001, TOKEN, false], 'public mode: 0.0.0.0, dedicated, PORT, the given token');
  const lo = cfgMod.resolveDedicated(['--public', '--bind', '127.0.0.1'], { EEM_ADMIN_TOKEN: TOKEN }, '/h');
  assert.strictEqual(lo.mode, 'dedicated', 'public on loopback is not "local" mode');
  assert.strictEqual(cfgMod.resolveDedicated([], { EEM_PUBLIC: '0' }, '/h').public, false, 'EEM_PUBLIC=0 is off');
  assert.strictEqual(cfgMod.resolveDedicated([], {}, '/h').mode, 'local', 'default unchanged');
}

function fake(addr: string, headers: Record<string, string>): { socket: { remoteAddress: string }; headers: Record<string, string> } {
  return { socket: { remoteAddress: addr }, headers };
}

function testLimits(): void {
  // Behind a proxy on the same box: a loopback socket, but the proxy header or the public Host says it is not the operator.
  assert.strictEqual(limits.reallyLocal(fake('127.0.0.1', { host: 'eem.example.org', 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https' })), false, 'Caddy-style proxy');
  assert.strictEqual(limits.reallyLocal(fake('127.0.0.1', { host: 'eem.example.org' })), false, 'public Host, no proxy header');
  assert.strictEqual(limits.reallyLocal(fake('172.17.0.1', { host: 'localhost' })), false, 'a container gateway is not loopback');
  process.env.EEM_TRUST_PROXY = '1';
  try {
    assert.strictEqual(limits.reallyLocal(fake('127.0.0.1', { host: 'localhost', 'x-forwarded-for': '203.0.113.9' })), false, 'trusting the proxy never makes a request local');
    assert.strictEqual(limits.clientKey(fake('172.17.0.1', { host: 'eem.example.org', 'x-forwarded-for': '6.6.6.6, 203.0.113.9' })), 'tun:203.0.113.9', 'the last X-Forwarded-For entry (the proxy\'s own) keys the limiter');
    assert.strictEqual(limits.clientKey(fake('172.17.0.1', { host: 'x', 'x-real-ip': '198.51.100.4' })), 'tun:unknown', 'X-Real-IP is not read unless EEM_PROXY_HEADER names it');
    // A client-chosen header that the proxy passes through must not pick the limiter key (EEM-S17).
    const keys = new Set<string>();
    for (let i = 0; i < 5; i++) keys.add(limits.clientKey(fake('172.17.0.1', { host: 'x', 'x-forwarded-for': '203.0.113.9', 'cf-connecting-ip': '9.9.9.' + i, 'x-real-ip': '8.8.8.' + i })));
    assert.deepStrictEqual([...keys], ['tun:203.0.113.9'], 'spoofed cf-connecting-ip / X-Real-IP do not change the key');
    process.env.EEM_PROXY_HEADER = 'X-Real-IP';
    try {
      assert.strictEqual(limits.clientKey(fake('172.17.0.1', { host: 'x', 'x-real-ip': '198.51.100.4', 'x-forwarded-for': '6.6.6.6' })), 'tun:198.51.100.4', 'EEM_PROXY_HEADER=X-Real-IP (nginx recipe)');
    } finally { delete process.env.EEM_PROXY_HEADER; }
    assert.strictEqual(limits.clientKey(fake('172.17.0.1', { host: 'x', 'x-forwarded-for': 'not-an-ip' })), 'tun:unknown', 'garbage is not an address');
    assert.strictEqual(limits.clientKey(fake('172.17.0.1', { host: 'x' })), '172.17.0.1', 'no proxy header: the socket');
  } finally { delete process.env.EEM_TRUST_PROXY; }
  assert.strictEqual(limits.clientKey(fake('172.17.0.1', { host: 'x', 'x-forwarded-for': '203.0.113.9' })), '172.17.0.1', 'untrusted: a header on a non-loopback socket is never believed');
  assert.strictEqual(limits.clientKey(fake('127.0.0.1', { host: 'x', 'x-forwarded-for': '203.0.113.9' })), 'tun:unknown', 'untrusted loopback proxy: one shared bucket, as before');
  assert.strictEqual(limits.clientKey(fake('127.0.0.1', { host: 'x', 'cf-connecting-ip': '203.0.113.9' })), 'tun:203.0.113.9', 'cloudflared: unchanged');
}

function call(port: number, p: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p, headers }, (r: IncomingMessage) => {
      let d = '';
      r.on('data', (c: Buffer) => { d += c; });
      r.on('end', () => resolve({ status: r.statusCode || 0, body: d }));
    }).on('error', reject);
  });
}

function listenOn(s: import('http').Server): Promise<number> {
  return new Promise((resolve) => s.listen(0, '127.0.0.1', () => { const a = s.address(); resolve(typeof a === 'object' && a ? a.port : 0); }));
}

async function testProxiedNotLocal(): Promise<void> {
  // A server with no token (local mode): the operator's own request is served, a proxied one is not.
  const dir = tmp('nolocal');
  const srv = createServer({ dataDir: dir });
  const port = await listenOn(srv.httpServer);
  assert.strictEqual((await call(port, '/admin/api/overview', { Host: '127.0.0.1:' + port })).status, 200, 'control: a really local request is the operator');
  for (const h of [{ 'X-Forwarded-For': '203.0.113.9' }, { 'X-Forwarded-Proto': 'https' }, { Forwarded: 'for=203.0.113.9' }, { 'X-Real-IP': '203.0.113.9' }, { 'CF-Connecting-IP': '203.0.113.9' }] as Array<Record<string, string>>) {
    const r = await call(port, '/admin/api/overview', Object.assign({ Host: 'localhost:' + port }, h));
    assert.ok(r.status === 401 || r.status === 403, 'proxied (' + Object.keys(h)[0] + ') is refused, got ' + r.status);
  }
  const pub = await call(port, '/admin/api/overview', { Host: 'eem.example.org' });
  assert.ok(pub.status === 401 || pub.status === 403, 'a public Host is refused, got ' + pub.status);
  await srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

function start(args: string[], env: Record<string, string>): { child: import('child_process').ChildProcess; out: () => string } {
  const child = spawn(process.execPath, ['server/src/index.ts'].concat(args), {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, { EEM_ADMIN_TOKEN: '', EEM_CONFIG: '', EEM_PORT: '', EEM_DATA: '', EEM_PUBLIC: '', PORT: '' }, env)
  });
  let buf = '';
  child.stdout.on('data', (c: Buffer) => { buf += c; });
  child.stderr.on('data', (c: Buffer) => { buf += c; });
  return { child, out: () => buf };
}

function exited(child: import('child_process').ChildProcess, ms: number): Promise<number | null> {
  return new Promise((resolve, reject) => {
    if (child.exitCode !== null) { resolve(child.exitCode); return; }
    const t = setTimeout(() => reject(new Error('process did not exit')), ms);
    child.once('exit', (c: number | null) => { clearTimeout(t); resolve(c); });
  });
}

async function waitUp(port: number, ms: number): Promise<void> {
  const end = Date.now() + ms;
  for (;;) {
    try { const r = await call(port, '/health', {}); if (r.status === 200) return; } catch (_) { /* not yet */ }
    if (Date.now() > end) throw new Error('server not up on ' + port);
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function testProcess(): Promise<void> {
  const dir = tmp('proc');
  // No token: exit 2, one clear line, nothing listening.
  const bad = start(['--public'], { EEM_DATA: dir, PORT: String(BASE) });
  assert.strictEqual(await exited(bad.child, 15000), 2, 'public mode without a token exits 2: ' + bad.out());
  assert.ok(/refuses to start without an admin token/.test(bad.out()) && /EEM_ADMIN_TOKEN/.test(bad.out()), 'and says why: ' + bad.out());
  assert.ok(!/listening on/.test(bad.out()), 'it never listened');
  // With a token, on the platform's PORT: listens there, token required for admin even with a loopback Host.
  const good = start([], { EEM_PUBLIC: '1', EEM_ADMIN_TOKEN: TOKEN, EEM_DATA: dir, PORT: String(BASE + 1) });
  try {
    await waitUp(BASE + 1, 15000);
    assert.ok(new RegExp('listening on 0\\.0\\.0\\.0:' + (BASE + 1)).test(good.out()), 'PORT and 0.0.0.0: ' + good.out());
    assert.ok(/public mode/.test(good.out()), 'it announces public mode');
    const noTok = await call(BASE + 1, '/admin/api/overview', { Host: '127.0.0.1:' + (BASE + 1) });
    assert.ok(noTok.status === 401 || noTok.status === 403, 'admin without the token is refused even for a loopback Host, got ' + noTok.status);
    const withTok = await call(BASE + 1, '/admin/api/overview', { Host: 'eem.example.org', 'x-eem-admin': TOKEN, 'X-Forwarded-For': '203.0.113.9' });
    assert.strictEqual(withTok.status, 200, 'with the token, through a proxy');
    assert.ok(good.out().indexOf(TOKEN) < 0, 'the token is never printed in full');
  } finally { good.child.kill(); await exited(good.child, 10000).catch(() => undefined); }
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---- launcher: publicServerUrl -----------------------------------------------------------------------
type Reply = { status: number; body: string };
function rawReq(port: number, method: string, route: string, body: string | undefined, headers: Record<string, string>): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const h: Record<string, string> = Object.assign({}, headers);
    if (body !== undefined) h['Content-Length'] = String(Buffer.byteLength(body));
    const r = http.request({ host: '127.0.0.1', port, path: route, method, headers: h }, (res: IncomingMessage) => {
      let raw = '';
      res.on('data', (c: Buffer) => { raw += c; });
      res.on('end', () => resolve({ status: res.statusCode || 0, body: raw }));
    });
    r.on('error', reject);
    if (body !== undefined) r.write(body);
    r.end();
  });
}
async function lreq(port: number, method: string, route: string, body?: unknown): Promise<Reply> {
  const h: Record<string, string> = {};
  if (method !== 'GET') {
    const page = await rawReq(port, 'GET', '/', undefined, {});
    const m = /<meta name="eem-csrf" content="([0-9a-f]{32,})"/.exec(page.body);
    assert.ok(m, 'the page carries a CSRF token');
    h['Content-Type'] = 'application/json';
    h['x-eem-csrf'] = m ? m[1] : '';
  }
  return rawReq(port, method, route, body === undefined ? (method === 'GET' ? undefined : '') : JSON.stringify(body), h);
}

async function testLauncher(): Promise<void> {
  const data = tmp('lch');
  const mk = (): LauncherLike => createLauncher({ serverUrl: 'http://127.0.0.1:9', armaPath: '', dataDir: data, modSources: { launcherDir: null }, spawn: () => ({ pid: 1, unref() { /* none */ } }) });
  let l = mk();
  let port = await listenOn(l.httpServer);
  const net = async (): Promise<Record<string, unknown>> => JSON.parse((await lreq(port, 'GET', '/api/net')).body);
  assert.strictEqual((await net()).publicServerUrl, '', 'empty by default: nothing changes');
  assert.strictEqual((await net()).publicActive, false);
  assert.strictEqual((await lreq(port, 'POST', '/api/servers', { action: 'select', id: '__public' })).status, 409, 'selecting an unset shared server is refused');

  for (const bad of ['http://eem.example.org', 'https://eem.example.org', 'ftp://x', 'eem.example.org', 'wss://user:pw@eem.example.org', 'wss://', 'wss://a b', 'wss://' + 'a'.repeat(300), 'wss://x.org/?t=1', 'javascript:alert(1)', 5]) {
    const r = await lreq(port, 'POST', '/api/settings', { publicServerUrl: bad });
    assert.strictEqual(r.status, 400, 'refused: ' + String(bad).slice(0, 40) + ' (got ' + r.status + ')');
    assert.strictEqual(JSON.parse(r.body).error, 'bad-public-url');
  }
  assert.strictEqual((await net()).publicServerUrl, '', 'a refused value is not stored');

  const okR = await lreq(port, 'POST', '/api/settings', { publicServerUrl: ' wss://Eem.Example.org/ ' });
  assert.strictEqual(okR.status, 200, 'wss accepted: ' + okR.body);
  assert.strictEqual((await net()).publicServerUrl, 'wss://eem.example.org', 'normalised');
  assert.strictEqual(JSON.parse((await lreq(port, 'GET', '/api/settings')).body).publicServerUrl, 'wss://eem.example.org', 'GET /api/settings reports it');
  assert.strictEqual((await net()).publicActive, false, 'saving the address does not switch to it');
  assert.strictEqual((await net()).mode, 'local', 'still on this PC');
  const file = JSON.parse(fs.readFileSync(path.join(data, 'launcher-settings.json'), 'utf8'));
  assert.strictEqual(file.publicServerUrl, 'wss://eem.example.org', 'persisted');

  // A new launcher on the same data dir reads it back; a hand-edited bad value is dropped on read.
  await new Promise<void>((r) => l.httpServer.close(() => r()));
  l = mk(); port = await listenOn(l.httpServer);
  assert.strictEqual((await net()).publicServerUrl, 'wss://eem.example.org', 'survives a restart');
  fs.writeFileSync(path.join(data, 'launcher-settings.json'), JSON.stringify(Object.assign(file, { publicServerUrl: 'http://evil.example' })));
  assert.strictEqual((await net()).publicServerUrl, '', 'a non-ws value in the file is ignored');
  fs.writeFileSync(path.join(data, 'launcher-settings.json'), JSON.stringify(Object.assign(file, { publicServerUrl: 'ws://127.0.0.1:8090' })));
  assert.strictEqual((await net()).publicServerUrl, 'ws://127.0.0.1:8090', 'ws:// is allowed too');

  // One click: use it. The launcher then talks to its http(s) form.
  const sel = await lreq(port, 'POST', '/api/servers', { action: 'select', id: '__public' });
  assert.strictEqual(sel.status, 200, sel.body);
  const n1 = await net();
  assert.deepStrictEqual([n1.mode, n1.publicActive, n1.remoteUrl, n1.serverUrl, n1.activeServer], ['remote', true, 'http://127.0.0.1:8090', 'http://127.0.0.1:8090', ''], 'selected: ' + JSON.stringify(n1));
  // Clearing it while in use goes back to this PC.
  assert.strictEqual((await lreq(port, 'POST', '/api/settings', { publicServerUrl: '' })).status, 200, 'cleared');
  const n2 = await net();
  assert.deepStrictEqual([n2.mode, n2.publicServerUrl, n2.publicActive], ['local', '', false], 'back to local when the shared address is removed');
  await new Promise<void>((r) => l.httpServer.close(() => r()));
  fs.rmSync(data, { recursive: true, force: true });
}

async function main(): Promise<void> {
  testConfig();
  testLimits();
  await testProxiedNotLocal();
  await testProcess();
  await testLauncher();
  console.log('hosting: PORT env, --public refusal (unit + exit 2), proxied requests never local, EEM_TRUST_PROXY key, launcher publicServerUrl OK');
}
main().then(() => process.exit(0), (e) => { console.error('FAIL:', e && e.stack || e); process.exit(1); });
