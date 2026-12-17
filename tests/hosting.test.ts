'use strict';
// Shared public server (docs/user/hosting.md), from the outside: the PORT variable, --public refusing
// to start without an admin token, proxied requests never "local", and the limiter key behind a trusted
// proxy (EEM_TRUST_PROXY, EEM_PROXY_HEADER). Self-contained: spawns its own server processes.
// Module boundary for tsc (see tests/dedicated.test.ts): without an import the top-level consts collide.
import type { Proc } from './lib/proc.ts';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const target: {
  startServer(o: Record<string, unknown>): Promise<{ port: number; close(): Promise<void> }>;
} = require('./server_target.ts');
const proc: {
  start(args: string[], env?: Record<string, string>): Proc;
  call(port: number, method: string, p: string, headers?: Record<string, string>, body?: unknown): Promise<{ status: number; body: string; json: Record<string, unknown> }>;
  refused(args: string[], env: Record<string, string> | undefined, re: RegExp, what: string): Promise<string>;
  tmp(tag: string): string;
  freePort(): Promise<number>;
} = require('./lib/proc.ts');

const TOKEN = 'tok_0123456789abcdef0123';
const CH = { EEM_SHUTDOWN_ON_STDIN: '1' };
const call = (port: number, p: string, headers: Record<string, string>): Promise<{ status: number; body: string }> => proc.call(port, 'GET', p, headers);

async function testConfig(dir: string): Promise<void> {
  // PORT, the platform's variable: EEM_PORT beats it, --port beats both, 8090 when nothing is set. Read
  // from the refusal line of a loopback-less --dedicated start, so nothing has to bind those ports.
  const at = async (args: string[], env: Record<string, string>, port: number, what: string): Promise<void> => {
    await proc.refused(['--dedicated', '--bind', '0.0.0.0', '--data', dir].concat(args), env, new RegExp('refusing to bind 0\\.0\\.0\\.0:' + port + ' '), what);
  };
  await at([], {}, 8090, 'default port');
  await at([], { PORT: '10000' }, 10000, 'PORT is honoured');
  await at([], { PORT: '10000', EEM_PORT: '9100' }, 9100, 'EEM_PORT beats PORT');
  await at(['--port', '9200'], { PORT: '10000', EEM_PORT: '9100' }, 9200, '--port beats both');
  await proc.refused(['--data', dir], { PORT: 'abc' }, /port must be from 1 to 65535/, 'a junk PORT is refused, not ignored');

  // Public mode: no token, no start, whatever the bind, and nothing is generated.
  const re = /public mode .* refuses to start without an admin token/;
  const home = path.join(dir, 'pubhome');
  await proc.refused(['--public', '--data', dir], { EEM_HOME: home }, re, '--public without a token');
  await proc.refused(['--data', dir], { EEM_PUBLIC: '1', EEM_HOME: home }, re, 'EEM_PUBLIC=1 without a token');
  await proc.refused(['--public', '--bind', '127.0.0.1', '--data', dir], { EEM_HOME: home }, re, 'a loopback bind behind a proxy still needs the token');
  await proc.refused(['--public', '--data', dir], { EEM_ADMIN_TOKEN: 'short' }, /too short/, 'a short token');
  assert.ok(!fs.existsSync(path.join(home, 'admin.token')), 'public mode never mints an admin.token');

  // Public on loopback is not "local" mode: the admin token is needed even from this machine.
  const p = proc.start(['--public', '--bind', '127.0.0.1', '--port', '0', '--data', dir], Object.assign({ EEM_ADMIN_TOKEN: TOKEN }, CH));
  try {
    const l = await p.listening();
    assert.strictEqual(l.mode, 'dedicated', 'public on loopback is dedicated mode');
    const s = (await call(l.port, '/admin/api/overview', { Host: '127.0.0.1:' + l.port })).status;
    assert.ok(s === 401 || s === 403, 'no token, loopback Host: refused, got ' + s);
    assert.strictEqual((await call(l.port, '/admin/api/overview', { 'x-eem-admin': TOKEN })).status, 200, 'with the token');
  } finally { await p.stop(); }
  for (const [env, mode, what] of [[{ EEM_PUBLIC: '0' }, 'local', 'EEM_PUBLIC=0 is off'], [{}, 'local', 'default unchanged']] as Array<[Record<string, string>, string, string]>) {
    const q = proc.start(['--port', '0', '--data', dir, '--dedicated'], Object.assign({}, env, CH));
    try { assert.strictEqual((await q.listening()).mode, mode, what); } finally { await q.stop(); }
  }
}

// ---- the limiter key, seen through the code-guess limiter of POST /v1/join (429 once a key has
// missed enough codes). Every request here comes from 127.0.0.1: only the headers differ.
function guess(port: number, h: Record<string, string>): Promise<number> {
  return proc.call(port, 'POST', '/v1/join', h, { code: 'ZZZZZZ' }).then((r) => r.status);
}
async function lockOut(port: number, h: Record<string, string>, what: string): Promise<void> {
  let s = 0;
  for (let i = 0; i < 40 && s !== 429; i++) s = await guess(port, h);
  assert.strictEqual(s, 429, what + ': the limiter locks this key out');
}
async function locked(port: number, h: Record<string, string>): Promise<boolean> { return (await guess(port, h)) === 429; }

async function testLimits(dir: string): Promise<void> {
  // Trusted proxy (EEM_TRUST_PROXY=1): the LAST X-Forwarded-For entry, the one the proxy appended, keys.
  let srv = await target.startServer({ dataDir: path.join(dir, 'trust'), env: { EEM_TRUST_PROXY: '1' } });
  try {
    const port = srv.port;
    const s = (await call(port, '/admin/api/overview', { Host: 'localhost', 'x-forwarded-for': '203.0.113.9' })).status;
    assert.ok(s === 401 || s === 403, 'trusting the proxy never makes a request local, got ' + s);
    await lockOut(port, { 'x-forwarded-for': '6.6.6.6, 203.0.113.9' }, 'client 203.0.113.9 behind the proxy');
    assert.ok(await locked(port, { 'x-forwarded-for': '7.7.7.7, 203.0.113.9' }), 'the client-written first entry does not change the key');
    // A client-chosen header that the proxy passes through must not pick the limiter key (EEM-S17).
    for (let i = 0; i < 5; i++) {
      assert.ok(await locked(port, { 'x-forwarded-for': '203.0.113.9', 'cf-connecting-ip': '9.9.9.' + i, 'x-real-ip': '8.8.8.' + i }), 'spoofed cf-connecting-ip / X-Real-IP do not change the key (' + i + ')');
    }
    assert.ok(!(await locked(port, { 'x-forwarded-for': '203.0.113.10' })), 'another forwarded client has its own bucket');
    // Garbage is not an address, and X-Real-IP is not read unless EEM_PROXY_HEADER names it: both
    // land in the one shared tun:unknown bucket.
    await lockOut(port, { 'x-forwarded-for': 'not-an-ip' }, 'garbage in X-Forwarded-For');
    assert.ok(await locked(port, { 'x-real-ip': '198.51.100.4' }), 'X-Real-IP alone shares the unknown bucket');
    assert.ok(!(await locked(port, {})), 'no proxy header: the socket address, its own bucket');
  } finally { await srv.close(); }

  // EEM_PROXY_HEADER=X-Real-IP (the nginx recipe): that header keys, X-Forwarded-For is ignored.
  srv = await target.startServer({ dataDir: path.join(dir, 'realip'), env: { EEM_TRUST_PROXY: '1', EEM_PROXY_HEADER: 'X-Real-IP' } });
  try {
    const port = srv.port;
    await lockOut(port, { 'x-real-ip': '198.51.100.4', 'x-forwarded-for': '6.6.6.6' }, 'client 198.51.100.4 by X-Real-IP');
    assert.ok(await locked(port, { 'x-real-ip': '198.51.100.4', 'x-forwarded-for': '5.5.5.5' }), 'X-Forwarded-For does not change the key');
    assert.ok(!(await locked(port, { 'x-real-ip': '198.51.100.5', 'x-forwarded-for': '6.6.6.6' })), 'another X-Real-IP has its own bucket');
  } finally { await srv.close(); }

  // Not trusted: behind a proxy on loopback, X-Forwarded-For is never believed (one shared bucket), but
  // cloudflared's cf-connecting-ip still names the client.
  srv = await target.startServer({ dataDir: path.join(dir, 'untrusted') });
  try {
    const port = srv.port;
    await lockOut(port, { 'x-forwarded-for': '203.0.113.9' }, 'untrusted X-Forwarded-For');
    assert.ok(await locked(port, { 'x-forwarded-for': '203.0.113.77' }), 'an untrusted loopback proxy: one shared bucket');
    assert.ok(!(await locked(port, { 'cf-ray': '1-AMS', 'cf-connecting-ip': '203.0.113.9' })), 'cloudflared: keyed by cf-connecting-ip');
  } finally { await srv.close(); }
}

async function testProxiedNotLocal(dir: string): Promise<void> {
  // A server with no token (local mode): the operator's own request is served, a proxied one is not.
  const srv = await target.startServer({ dataDir: path.join(dir, 'nolocal') });
  const port = srv.port;
  try {
    assert.strictEqual((await call(port, '/admin/api/overview', { Host: '127.0.0.1:' + port })).status, 200, 'control: a really local request is the operator');
    for (const h of [{ 'X-Forwarded-For': '203.0.113.9' }, { 'X-Forwarded-Proto': 'https' }, { Forwarded: 'for=203.0.113.9' }, { 'X-Real-IP': '203.0.113.9' }, { 'CF-Connecting-IP': '203.0.113.9' }] as Array<Record<string, string>>) {
      const r = await call(port, '/admin/api/overview', Object.assign({ Host: 'localhost:' + port }, h));
      assert.ok(r.status === 401 || r.status === 403, 'proxied (' + Object.keys(h)[0] + ') is refused, got ' + r.status);
    }
    const pub = await call(port, '/admin/api/overview', { Host: 'eem.example.org' });
    assert.ok(pub.status === 401 || pub.status === 403, 'a public Host is refused, got ' + pub.status);
  } finally { await srv.close(); }
}

async function testProcess(dir: string): Promise<void> {
  // No token: exit 2, one clear line, nothing listening.
  const PORT = await proc.freePort();
  const out = await proc.refused(['--public'], { EEM_DATA: dir, PORT: String(PORT) }, /refuses to start without an admin token/, 'public mode without a token');
  assert.ok(/EEM_ADMIN_TOKEN/.test(out), 'and says how to fix it: ' + out);
  // With a token, on the platform's PORT: listens there on every interface, admin needs the token.
  const PORT2 = await proc.freePort();
  const good = proc.start([], Object.assign({ EEM_PUBLIC: '1', EEM_ADMIN_TOKEN: TOKEN, EEM_DATA: dir, PORT: String(PORT2) }, CH));
  try {
    const l = await good.listening();
    assert.deepStrictEqual([l.bind, l.port, l.mode], ['0.0.0.0', PORT2, 'dedicated'], 'PORT and 0.0.0.0: ' + good.out());
    assert.ok(/public mode/.test(good.out()), 'it announces public mode');
    const noTok = await call(PORT2, '/admin/api/overview', { Host: '127.0.0.1:' + PORT2 });
    assert.ok(noTok.status === 401 || noTok.status === 403, 'admin without the token is refused even for a loopback Host, got ' + noTok.status);
    const withTok = await call(PORT2, '/admin/api/overview', { Host: 'eem.example.org', 'x-eem-admin': TOKEN, 'X-Forwarded-For': '203.0.113.9' });
    assert.strictEqual(withTok.status, 200, 'with the token, through a proxy');
    assert.ok(good.out().indexOf(TOKEN) < 0, 'the token is never printed in full');
  } finally { await good.stop(); }
}

async function main(): Promise<void> {
  const dir = proc.tmp('host');
  try {
    await testConfig(dir);
    await testLimits(dir);
    await testProxiedNotLocal(dir);
    await testProcess(dir);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  console.log('hosting: PORT / EEM_PORT / --port precedence, --public refusals (exit 2), public on loopback needs the token, proxied requests never local, limiter keys behind trusted / named / untrusted proxies OK');
}
main().then(() => process.exit(0), (e) => { console.error('FAIL:', e && e.stack || e); process.exit(1); });
