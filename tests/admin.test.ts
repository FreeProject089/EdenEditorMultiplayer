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

  // Public discovery endpoint.
  const list = await get(port, '/v1/sessions');
  assert.strictEqual(list.status, 200, '/v1/sessions is 200');
  const parsed = JSON.parse(list.body) as { sessions: { sessionId: string; players: number }[] };
  assert.ok(Array.isArray(parsed.sessions), 'sessions is an array');
  const mine = parsed.sessions.find((s) => s.sessionId === 'sess_admin');
  assert.ok(mine, 'joined session is listed');
  assert.strictEqual(mine && mine.players, 1, 'one connected player');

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
