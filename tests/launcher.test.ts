'use strict';
// Launcher test: real launcher HTTP server + real EEM session server behind it.
// Verifies the proxy surfaces, the create flow, code visibility, close gating
// (a token-less launcher must NOT be able to close — that is the security
// property) and path-traversal containment on the static file route.
const assert = require('assert');
const http = require('http');
import type { IncomingMessage, ServerResponse } from 'http';
const { createServer }: { createServer(opts?: { dataDir?: string; adminToken?: string }): { httpServer: import('http').Server } } = require('../server/src/server.ts');
const { createLauncher }: { createLauncher(opts?: { serverUrl?: string; armaPath?: string; modPath?: string; adminToken?: string; port?: number }): { httpServer: import('http').Server; config: { serverUrl: string } } } = require('../launcher/src/index.ts');

function req(port: number, method: string, route: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; body: string; type: string }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const h: Record<string, string> = Object.assign({}, headers || {});
    if (payload) { h['Content-Type'] = 'application/json'; h['Content-Length'] = String(payload.length); }
    const r = http.request({ host: '127.0.0.1', port, path: route, method, headers: h }, (res: IncomingMessage) => {
      let raw = '';
      res.on('data', (c: Buffer) => { raw += c.toString('utf8'); });
      res.on('end', () => resolve({ status: res.statusCode || 0, body: raw, type: String(res.headers['content-type'] || '') }));
    });
    r.on('error', reject);
    r.setTimeout(8000, () => { r.destroy(new Error('timeout')); });
    if (payload) r.write(payload);
    r.end();
  });
}

function listen(s: import('http').Server): Promise<number> {
  return new Promise((resolve) => s.listen(0, '127.0.0.1', () => {
    const a = s.address();
    resolve(typeof a === 'object' && a ? a.port : 0);
  }));
}

async function test(): Promise<string> {
  const dataDir = require('path').join(__dirname, '.tmp-launcher');
  require('fs').rmSync(dataDir, { recursive: true, force: true });

  // --- launcher WITHOUT an admin token: the unprivileged configuration ---
  const eem = createServer({ dataDir });
  const eemPort = await listen(eem.httpServer);
  const lch = createLauncher({ serverUrl: 'http://127.0.0.1:' + eemPort, armaPath: 'C:\\definitely\\not\\here.exe' });
  const lchPort = await listen(lch.httpServer);

  // UI shell + its assets are actually served.
  const page = await req(lchPort, 'GET', '/');
  assert.strictEqual(page.status, 200, 'launcher serves the UI, got ' + page.status);
  assert.ok(/text\/html/.test(page.type), 'UI is html');
  assert.ok(/Eden Editor Multiplayer/.test(page.body), 'UI contains the product name');
  for (const asset of ['/launcher.css', '/launcher.js']) {
    const a = await req(lchPort, 'GET', asset);
    assert.strictEqual(a.status, 200, 'asset ' + asset + ' served, got ' + a.status);
    assert.ok(a.body.length > 100, 'asset ' + asset + ' has content');
  }

  // Static route must not escape the ui directory.
  for (const evil of ['/../server/src/index.ts', '/..%2fserver%2fsrc%2findex.ts', '/../../package.json']) {
    const e = await req(lchPort, 'GET', evil);
    assert.ok(e.status === 404 || e.status === 400, 'traversal blocked for ' + evil + ', got ' + e.status);
    assert.ok(!/createServer/.test(e.body), 'no source leak for ' + evil);
  }

  // Config reflects reality (Arma is deliberately a bogus path here).
  const cfg = await req(lchPort, 'GET', '/api/config');
  const cfgJ = JSON.parse(cfg.body) as { armaExists: boolean; adminTokenSet: boolean };
  assert.strictEqual(cfgJ.armaExists, false, 'config reports the missing Arma path honestly');
  assert.strictEqual(cfgJ.adminTokenSet, false, 'config reports no admin token');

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

  await new Promise<void>((r) => lch.httpServer.close(() => r()));
  await new Promise<void>((r) => eem.httpServer.close(() => r()));

  // --- launcher WITH an admin token: privileged configuration ---
  const eem2 = createServer({ dataDir, adminToken: 'sekrit' });
  const eem2Port = await listen(eem2.httpServer);
  const lch2 = createLauncher({ serverUrl: 'http://127.0.0.1:' + eem2Port, adminToken: 'sekrit', armaPath: 'C:\\definitely\\not\\here.exe' });
  const lch2Port = await listen(lch2.httpServer);

  await req(lch2Port, 'POST', '/api/session', { sessionId: 'sess_priv', settings: { maxPlayers: 4 } });

  // Privileged launcher can read codes for sessions it did not create.
  const priv = JSON.parse((await req(lch2Port, 'GET', '/api/sessions')).body) as { privileged: boolean; codes: Record<string, string> };
  assert.strictEqual(priv.privileged, true, 'privileged launcher reads the admin overview');
  assert.ok(/^[A-Z2-9]{6}$/.test(priv.codes.sess_priv), 'privileged launcher sees the join code, got ' + priv.codes.sess_priv);

  // And can actually close.
  const closed = await req(lch2Port, 'POST', '/api/close', { sessionId: 'sess_priv' });
  assert.strictEqual(closed.status, 200, 'privileged close returns 200, got ' + closed.status);
  assert.strictEqual(JSON.parse(closed.body).ok, true, 'close succeeded');
  const after = JSON.parse((await req(lch2Port, 'GET', '/api/sessions')).body) as { sessions: unknown[] };
  assert.strictEqual(after.sessions.length, 0, 'session is gone from the list after close');

  // A wrong token must be refused by the EEM server itself.
  const lch3 = createLauncher({ serverUrl: 'http://127.0.0.1:' + eem2Port, adminToken: 'wrong', armaPath: 'C:\\x.exe' });
  const lch3Port = await listen(lch3.httpServer);
  const bad = await req(lch3Port, 'POST', '/api/close', { sessionId: 'nope' });
  assert.strictEqual(bad.status, 403, 'wrong admin token is 403, got ' + bad.status);

  for (const s of [lch2.httpServer, lch3.httpServer, eem2.httpServer]) {
    await new Promise<void>((r) => s.close(() => r()));
  }
  require('fs').rmSync(dataDir, { recursive: true, force: true });

  return 'launcher: UI+assets served, traversal blocked, create->code, health proxy, close gated by admin token, launch honest on missing Arma OK';
}

module.exports = { test };
