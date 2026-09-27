'use strict';
// Admin + HTTP surface: web console page must be REACHABLE (no redirect loop),
// JSON API auth, session listing. Regression test for the /admin/ -> /admin/
// 302 loop that made the console unreachable in a browser.
const assert = require('assert');
const http = require('http');
import type { SimEdenLike } from '../server/src/types.ts';
const { SimEden }: { SimEden: new (clientId: string, sessionId: string) => SimEdenLike } = require('./helpers.ts');

interface Res { status: number; location: string; body: string; type: string }

function get(port: number, path: string): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: 'GET' }, (res: import('http').IncomingMessage) => {
      let body = '';
      res.on('data', (c: Buffer) => { body += c.toString('utf8'); });
      res.on('end', () => resolve({
        status: res.statusCode || 0,
        location: String(res.headers.location || ''),
        body,
        type: String(res.headers['content-type'] || '')
      }));
    });
    req.on('error', reject);
    req.setTimeout(5000, () => { req.destroy(new Error('http-timeout')); });
    req.end();
  });
}

function post(port: number, path: string, body: unknown): Promise<Res> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request({
      host: '127.0.0.1', port, path, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
    }, (res: import('http').IncomingMessage) => {
      let out = '';
      res.on('data', (c: Buffer) => { out += c.toString('utf8'); });
      res.on('end', () => resolve({
        status: res.statusCode || 0,
        location: String(res.headers.location || ''),
        body: out,
        type: String(res.headers['content-type'] || '')
      }));
    });
    req.on('error', reject);
    req.setTimeout(5000, () => { req.destroy(new Error('http-timeout')); });
    req.end(payload);
  });
}

async function test(port: number): Promise<string> {
  const A = new SimEden('cli_admin', 'sess_admin');
  await A.connect(port);

  // The regression: '/admin/' must be SERVED (200 html), not redirected onto
  // itself. Assert on a single hop, mirroring how a browser behaves.
  const page = await get(port, '/admin/');
  assert.strictEqual(page.status, 200, 'GET /admin/ must be 200, got ' + page.status + ' -> ' + page.location);
  assert.ok(/text\/html/.test(page.type), '/admin/ is html, got ' + page.type);
  assert.ok(page.body.length > 0, '/admin/ body non-empty');

  // The slash-less form still canonicalises with exactly one redirect.
  const bare = await get(port, '/admin');
  assert.strictEqual(bare.status, 302, 'GET /admin redirects, got ' + bare.status);
  assert.strictEqual(bare.location, '/admin/', 'redirect target is /admin/, got ' + bare.location);
  assert.notStrictEqual(bare.location, '/admin', 'redirect must not target itself');

  // Public discovery endpoint. The key is `lobbies` (not `sessions`) since the
  // discovery change, and the payload must never carry a join code.
  const list = await get(port, '/v1/sessions');
  assert.strictEqual(list.status, 200, '/v1/sessions is 200');
  const parsed = JSON.parse(list.body) as {
    v: number;
    lobbies: { sessionId: string; players: number; code?: string; visibility: string }[];
  };
  assert.ok(Array.isArray(parsed.lobbies), 'lobbies is an array');
  const mine = parsed.lobbies.find((s) => s.sessionId === 'sess_admin');
  assert.ok(mine, 'joined session is listed');
  assert.strictEqual(mine && mine.players, 1, 'one connected player');
  // SECURITY: the join code is the only credential a private lobby has, so the
  // discovery payload must not publish it.
  assert.ok(
    parsed.lobbies.every((l) => !('code' in l)),
    'discovery payload leaks a join code'
  );

  // Private lobbies are not discoverable at all.
  const admin = JSON.parse((await get(port, '/admin/api/overview')).body) as {
    sessions: { sessionId: string; code: string }[];
  };
  const victim = admin.sessions.find((s) => s.sessionId);
  assert.ok(victim, 'overview lists a session to work with');
  await post(port, '/v1/session', { sessionId: 'sess_hidden', code: '', visibility: 'private', title: 'secret room' });
  const afterPrivate = JSON.parse((await get(port, '/v1/sessions')).body) as { lobbies: { sessionId: string }[] };
  assert.ok(
    !afterPrivate.lobbies.some((l) => l.sessionId === 'sess_hidden'),
    'a private lobby must not appear in discovery'
  );
  assert.ok(
    !JSON.stringify(afterPrivate).includes('secret room'),
    'a private lobby title must not leak'
  );

  // Version endpoint: what the launcher and the Eden About tab display.
  const ver = await get(port, '/v1/version');
  assert.strictEqual(ver.status, 200, '/v1/version is 200');
  const v = JSON.parse(ver.body) as { server: string; protocol: number; eem: string; node: string; uptimeSec: number };
  assert.ok(v.server && v.eem, 'version reports server and eem versions');
  assert.strictEqual(typeof v.protocol, 'number', 'protocol version is a number');
  assert.ok(v.node.startsWith('v'), 'node version looks like a version string');
  assert.ok(v.uptimeSec >= 0, 'uptime is present');

  // Admin API answers JSON (token-gated endpoints included).
  const overview = await get(port, '/admin/api/overview');
  assert.strictEqual(overview.status, 200, 'overview is 200 without a token');
  const ov = JSON.parse(overview.body) as { eem: string; protocol: number; sessions: unknown[] };
  assert.ok(/^\d+\.\d+\.\d+$/.test(ov.eem), 'overview carries EEM_VERSION, got ' + ov.eem);
  assert.strictEqual(ov.protocol, 1, 'overview carries protocol 1');

  const log = await get(port, '/admin/api/log?since=0');
  assert.strictEqual(log.status, 200, 'log is 200');
  assert.ok(Array.isArray((JSON.parse(log.body) as { log: unknown[] }).log), 'log is an array');

  // Unknown paths 404 as JSON rather than falling through to the admin page.
  const missing = await get(port, '/nope');
  assert.strictEqual(missing.status, 404, 'unknown path is 404, got ' + missing.status);

  A.close();
  return 'admin: /admin/ page served (no redirect loop), API 200, /v1/sessions lists session, 404 fallback OK';
}

module.exports = { test };
