'use strict';
// CWE-290 / CWE-306: a tunnel (cloudflared) reaches the loopback server from 127.0.0.1. With no admin token,
// admin is granted only to a really local request: loopback socket AND loopback Host AND no proxy header.
// Per-client limiters key on the forwarded client IP behind a local tunnel.
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
import type { WsClientLike, WsMessage } from './lib/types.ts';
const { WsClient, tmpDir } = require('./helpers.ts') as { WsClient: new () => WsClientLike; tmpDir(tag: string): string };
const { startServer } = require('./server_target.ts') as {
  startServer(opts: Record<string, unknown>): Promise<{ port: number; close(): Promise<void> }>;
};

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
  const dir = tmpDir('tunnel');
  const srv = await startServer({ port: 0, dataDir: dir, adminToken: '' });
  const port = srv.port;
  try {
    // a private session so "?all=1" has something only an admin sees
    const ws = new WsClient();
    await ws.connect(port);
    ws.send({ v: 1, kind: 'session.create', sessionId: 'sess_tun_priv', visibility: 'private', name: 'TUN', clientId: 'cli_tun', since: 0 } as WsMessage);
    await ws.nextKind('session.state', 5000);

    const TUNNEL: Record<string, string>[] = [
      { 'cf-ray': '1-AMS', 'cf-connecting-ip': '203.0.113.7' },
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
    // a request with no Host header at all is not "really local" either
    const noHost: number = await new Promise((resolve, reject) => {
      const q = http.request({ host: '127.0.0.1', port, path: '/admin/api/overview', method: 'GET', setHost: false }, (res: import('http').IncomingMessage) => { res.resume(); res.on('end', () => resolve(res.statusCode || 0)); });
      q.on('error', reject);
      q.end();
    });
    assert.ok(noHost === 403 || noHost === 401 || noHost === 400, 'no Host header: admin refused, got ' + noHost);
    // and the local request to the join route is NOT admin-denied
    r = await call(port, 'POST', '/v1/client/join', undefined, { clientId: 'nobody', sessionId: 'sess_tun_priv' });
    assert.notStrictEqual(r.status, 403, 'a local /v1/client/join passes the admin gate, got ' + r.status);

    // 3. limiters: two forwarded clients do not share one bucket, a client cannot borrow another's
    const guess = (ip: string): Promise<{ status: number; body: string }> => call(port, 'POST', '/v1/join', { 'cf-ray': '1-AMS', 'cf-connecting-ip': ip }, { code: 'ZZZZZZ' });
    let a = 0;
    for (let i = 0; i < 40 && a !== 429; i++) a = (await guess('198.51.100.1')).status;
    assert.strictEqual(a, 429, 'the code-guess limiter locks the forwarded client 198.51.100.1 out');
    assert.notStrictEqual((await guess('198.51.100.2')).status, 429, 'a second forwarded client is not locked out with it');
    assert.notStrictEqual((await call(port, 'POST', '/v1/join', undefined, { code: 'ZZZZZZ' })).status, 429, 'nor is the local client');
    // 4. which bucket a tunnel-shaped request lands in, through the same limiter. The first
    // cf-connecting-ip value names the client; a value that is not an address, an over-long one and a
    // bare X-Forwarded-For all share one tun:unknown bucket. (A non-loopback socket never has its
    // headers believed: no socket here can show that, limits::tests::locality_needs_loopback_host_and_no_proxy does.)
    const lockOut = async (h: Record<string, string>, what: string): Promise<void> => {
      let s = 0;
      for (let i = 0; i < 40 && s !== 429; i++) s = (await call(port, 'POST', '/v1/join', h, { code: 'ZZZZZZ' })).status;
      assert.strictEqual(s, 429, what + ': locked out');
    };
    const isLocked = async (h: Record<string, string>): Promise<boolean> => (await call(port, 'POST', '/v1/join', h, { code: 'ZZZZZZ' })).status === 429;
    await lockOut({ 'cf-ray': '1-AMS', 'cf-connecting-ip': '203.0.113.9, 10.0.0.1' }, 'a listed cf-connecting-ip');
    assert.ok(await isLocked({ 'cf-ray': '1-AMS', 'cf-connecting-ip': '203.0.113.9' }), 'the first value is the key');
    assert.ok(!(await isLocked({ 'cf-ray': '1-AMS', 'cf-connecting-ip': '10.0.0.1' })), 'the second one is not');
    await lockOut({ 'cf-ray': '1-AMS', 'cf-connecting-ip': 'not an ip' }, 'a non-IP value');
    assert.ok(await isLocked({ 'cf-ray': '1-AMS', 'cf-connecting-ip': '1'.repeat(300) }), 'a long value is not trusted: same shared bucket');
    assert.ok(await isLocked({ 'x-forwarded-for': '203.0.113.50' }), 'only cf-connecting-ip names the client: X-Forwarded-For alone shares it too');
    assert.ok(!(await isLocked({})), 'the local client keeps its own bucket');
    ws.close();
  } finally {
    await srv.close();
    if (saved !== undefined) process.env.EEM_ADMIN_TOKEN = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return 'tunnel exposure: tokenless admin refused for 9 tunnel shapes on every admin route, local still works, limiters keyed per forwarded IP OK';
}

module.exports = { test };
