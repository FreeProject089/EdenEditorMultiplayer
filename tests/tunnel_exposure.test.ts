'use strict';
// CWE-290 / CWE-306 (2026-11-11): a tunnel (cloudflared) to the loopback server reaches it from 127.0.0.1, so a
// server with NO admin token treated every internet client as its operator ("no token: already fully open").
// With no token, admin is now granted only to a request that is really local: loopback socket AND loopback Host
// AND no proxy header. Per-client limiters key on the forwarded client IP behind a local tunnel.
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
import type { WsClientLike, WsMessage } from '../server/src/types.ts';
const { WsClient } = require('./helpers.ts') as { WsClient: new () => WsClientLike };
const { createServer } = require('../server/src/server.ts') as {
  createServer(opts?: Record<string, unknown>): { httpServer: import('http').Server; close(): Promise<void> };
};
const { reallyLocal, clientKey } = require('../server/src/limits.ts') as { reallyLocal(r: unknown): boolean; clientKey(r: unknown): string };

function call(port: number, method: string, p: string, headers?: Record<string, string>, body?: unknown): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: Object.assign({ 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }, headers || {}) },
      (res: import('http').IncomingMessage) => {
        let out = '';
        res.on('data', (c: Buffer) => { out += c.toString('utf8'); });
        res.on('end', () => resolve({ status: res.statusCode || 0, body: out }));
      });
    req.on('error', reject);
    req.setTimeout(6000, () => req.destroy(new Error('timeout')));
    req.end(payload);
  });
}

async function test(_port: number): Promise<string> {
  const saved = process.env.EEM_ADMIN_TOKEN;
  delete process.env.EEM_ADMIN_TOKEN;
  const dir = path.join(__dirname, '.tmp-data-tunnel');
  fs.rmSync(dir, { recursive: true, force: true });
  const srv = createServer({ port: 0, dataDir: dir, adminToken: '' });
  await new Promise<void>((r) => srv.httpServer.listen(0, '127.0.0.1', () => r()));
  const port = (srv.httpServer.address() as { port: number }).port;
  try {
    // a private session so "?all=1" has something only an admin sees
    const ws = new WsClient();
    await ws.connect(port);
    ws.send({ v: 1, kind: 'session.create', sessionId: 'sess_tun_priv', visibility: 'private', name: 'TUN', clientId: 'cli_tun', since: 0 } as WsMessage);
    await ws.nextKind('session.state', 5000);

    const TUNNEL: Record<string, string>[] = [
      { 'cf-connecting-ip': '203.0.113.7' },
      { 'x-forwarded-for': '203.0.113.7' },
      { forwarded: 'for=203.0.113.7' },
      { 'x-real-ip': '203.0.113.7' },
      { 'cf-ray': 'abc123-CDG' },
      { 'x-forwarded-host': 'x.trycloudflare.com' },
      { host: 'quiet-fox-lake.trycloudflare.com' },       // what cloudflared forwards when it does not rewrite Host
      { host: '203.0.113.7:8090' },
      { host: 'localhost.evil.example' }
    ];
    const adminGets = ['/admin/api/overview', '/admin/api/clients', '/admin/api/session?sessionId=sess_tun_priv', '/admin/api/log?sessionId=sess_tun_priv', '/admin/api/export?sessionId=sess_tun_priv', '/admin/api/activity?sessionId=sess_tun_priv', '/admin/api/presence?sessionId=sess_tun_priv', '/admin/api/git?sessionId=sess_tun_priv'];

    // 1. a plain loopback request still works (what the launcher sends)
    for (const p of ['/admin/api/overview', '/admin/api/clients']) {
      const r = await call(port, 'GET', p);
      assert.strictEqual(r.status, 200, 'local ' + p + ' works with no token, got ' + r.status + ' ' + r.body.slice(0, 80));
    }
    let r = await call(port, 'GET', '/v1/sessions?all=1');
    assert.ok(r.body.indexOf('sess_tun_priv') >= 0, 'a local ?all=1 lists the private session');

    // 2. every tunnel-shaped request is refused on every admin route
    for (const h of TUNNEL) {
      for (const p of adminGets) {
        r = await call(port, 'GET', p, h);
        assert.ok(r.status === 403 || r.status === 401, JSON.stringify(h) + ' ' + p + ' must be refused, got ' + r.status + ' ' + r.body.slice(0, 60));
      }
      for (const p of ['/admin/api/snapshot', '/admin/api/close', '/admin/api/kick', '/admin/api/import', '/admin/api/branch', '/admin/api/snapshot/diff', '/admin/api/snapshot/restore']) {
        r = await call(port, 'POST', p, h, { sessionId: 'sess_tun_priv', clientId: 'cli_tun' });
        assert.ok(r.status === 403 || r.status === 401 || r.status === 404, JSON.stringify(h) + ' POST ' + p + ' must be refused, got ' + r.status + ' ' + r.body.slice(0, 60));
        assert.ok(r.body.indexOf('"ok":true') < 0, 'and must not succeed');
      }
      r = await call(port, 'POST', '/v1/client/join', h, { clientId: 'cli_tun', sessionId: 'sess_tun_priv' });
      assert.strictEqual(r.status, 403, JSON.stringify(h) + ' /v1/client/join is admin-denied, got ' + r.status);
      r = await call(port, 'GET', '/v1/sessions?all=1', h);
      assert.ok(r.body.indexOf('sess_tun_priv') < 0, JSON.stringify(h) + ' ?all=1 does not list a private session');
    }
    // and the local request to the join route is NOT admin-denied
    r = await call(port, 'POST', '/v1/client/join', undefined, { clientId: 'nobody', sessionId: 'sess_tun_priv' });
    assert.notStrictEqual(r.status, 403, 'a local /v1/client/join passes the admin gate, got ' + r.status);

    // 3. limiters: two forwarded clients do not share one bucket, a client cannot borrow another's
    const guess = (ip: string): Promise<{ status: number; body: string }> => call(port, 'POST', '/v1/join', { 'cf-connecting-ip': ip }, { code: 'ZZZZZZ' });
    let a = 0;
    for (let i = 0; i < 40 && a !== 429; i++) a = (await guess('198.51.100.1')).status;
    assert.strictEqual(a, 429, 'the code-guess limiter locks the forwarded client 198.51.100.1 out');
    assert.notStrictEqual((await guess('198.51.100.2')).status, 429, 'a second forwarded client is not locked out with it');
    assert.notStrictEqual((await call(port, 'POST', '/v1/join', undefined, { code: 'ZZZZZZ' })).status, 429, 'nor is the local client');
    ws.close();

    // 4. unit: the helpers
    const fake = (addr: string, headers: Record<string, string>): unknown => ({ socket: { remoteAddress: addr }, headers });
    assert.strictEqual(reallyLocal(fake('127.0.0.1', { host: '127.0.0.1:8090' })), true);
    assert.strictEqual(reallyLocal(fake('::1', { host: '[::1]:8090' })), true);
    assert.strictEqual(reallyLocal(fake('::ffff:127.0.0.1', { host: 'localhost' })), true);
    assert.strictEqual(reallyLocal(fake('127.0.0.1', { host: 'localhost:8090', 'cf-connecting-ip': '1.2.3.4' })), false, 'a proxy header');
    assert.strictEqual(reallyLocal(fake('127.0.0.1', { host: 'a.trycloudflare.com' })), false, 'a foreign Host');
    assert.strictEqual(reallyLocal(fake('127.0.0.1', {})), false, 'no Host');
    assert.strictEqual(reallyLocal(fake('192.168.1.5', { host: '127.0.0.1' })), false, 'a non-loopback socket');
    assert.strictEqual(clientKey(fake('127.0.0.1', { host: '127.0.0.1' })), '127.0.0.1');
    assert.strictEqual(clientKey(fake('127.0.0.1', { 'cf-connecting-ip': '203.0.113.9' })), 'tun:203.0.113.9');
    assert.strictEqual(clientKey(fake('127.0.0.1', { 'cf-connecting-ip': '203.0.113.9, 10.0.0.1' })), 'tun:203.0.113.9', 'the first value');
    assert.strictEqual(clientKey(fake('127.0.0.1', { 'cf-connecting-ip': 'not an ip' })), 'tun:unknown', 'a non-IP value shares the proxied bucket');
    assert.strictEqual(clientKey(fake('127.0.0.1', { 'cf-connecting-ip': '1'.repeat(300) })), 'tun:unknown', 'a long value is not trusted');
    assert.strictEqual(clientKey(fake('127.0.0.1', { 'x-forwarded-for': '203.0.113.9' })), 'tun:unknown', 'only cf-connecting-ip names the client');
    assert.strictEqual(clientKey(fake('198.51.100.20', { 'cf-connecting-ip': '203.0.113.9' })), '198.51.100.20', 'never believed on a non-loopback socket');
  } finally {
    await srv.close();
    if (saved !== undefined) process.env.EEM_ADMIN_TOKEN = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return 'tunnel exposure: tokenless admin refused for 9 tunnel shapes on every admin route, local still works, limiters keyed per forwarded IP OK';
}

module.exports = { test };
