'use strict';
// The admin API gate, route by route, on a server that has an admin token: no credential, a wrong
// token (same length and another length) and a session's join code never get a 2xx from any
// /admin/api route that acts, and the right token is never refused. Over HTTP only, against the
// server binary (tests/server_target.ts).
import type {} from 'node:fs';
const assert = require('assert');
const { startServer } = require('./server_target.ts') as { startServer(o: Record<string, unknown>): Promise<{ port: number; close(): Promise<void> }> };
const { tmpDir }: { tmpDir(tag: string): string } = require('./helpers.ts');

const TOKEN = 'adm-auth-0123456789abcdef';
// Every route the server answers (server-rs/src/admin.rs's routes, plus one that does not exist). A
// route missing here is not checked: add it here when you add it to the server.
const ROUTES = ['activity', 'branch', 'capabilities', 'clients', 'close', 'export', 'git', 'import', 'kick', 'log', 'mfile', 'mfiles',
  'overview', 'presence', 'role', 'server', 'session', 'session/settings', 'snapshot', 'snapshot/diff', 'snapshot/restore', 'unsynced', 'no-such-route'];
// Read-only views a session member may open with the join code of that session (admin.test.ts).
const MEMBER_READS = new Set(['git', 'export', 'activity', 'session', 'mfiles', 'mfile', 'presence', 'unsynced', 'capabilities']);

async function call(port: number, method: string, route: string, headers: Record<string, string>, sid = 'sess_auth'): Promise<number> {
  const body = method === 'POST' ? JSON.stringify({ sessionId: sid, clientId: 'x', name: 'x', confirm: true }) : undefined;
  const r = await fetch(`http://127.0.0.1:${port}/admin/api/${route}?sessionId=${sid}`, {
    method, headers: Object.assign({ 'content-type': 'application/json' }, headers), body
  });
  await r.arrayBuffer();
  return r.status;
}

async function test(_port: number): Promise<string> {
  const dir = tmpDir('admin-auth');
  const srv = await startServer({ dataDir: dir, adminToken: TOKEN });
  try {
    const port = srv.port;
    const mk = await fetch(`http://127.0.0.1:${port}/v1/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'sess_auth', settings: { title: 'auth', visibility: 'public' } }) });
    await fetch(`http://127.0.0.1:${port}/v1/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'sess_auth_tok', settings: { title: 'token pass', visibility: 'public' } }) });
    const code = String(((await mk.json()) as { code?: string }).code || '');
    assert.ok(code, 'the session under test has a join code');

    const refusedWithToken: string[] = [];
    for (const method of ['GET', 'POST']) {
      for (const route of ROUTES) {
        if (method === 'GET' && route === 'session') continue; // answers the session of a join code: no code, nothing to answer
        const s = await call(port, method, route, { 'x-eem-admin': TOKEN }, 'sess_auth_tok');
        if (s === 401 || s === 403) refusedWithToken.push(`${method} ${route} -> ${s}`);
      }
    }
    assert.deepStrictEqual(refusedWithToken, [], 'the right admin token is refused on');

    const opened: string[] = [];
    // The code is a real credential for its own reads (positive control), so a refusal below is the gate, not a missing session.
    assert.strictEqual(await call(port, 'GET', 'git', { 'x-eem-code': code }), 200, 'the join code opens the git view of its session');
    for (const method of ['GET', 'POST']) {
      for (const route of ROUTES) {
        if (method === 'GET' && MEMBER_READS.has(route)) continue;
        const s = await call(port, method, route, { 'x-eem-code': code });
        if (s >= 200 && s < 300) opened.push(`a join code: ${method} ${route} -> ${s}`);
      }
    }
    const bad: [string, Record<string, string>][] = [
      ['no credential', {}],
      ['a wrong token of the same length', { 'x-eem-admin': TOKEN.slice(0, -1) + 'X' }],
      ['a wrong token of another length', { 'x-eem-admin': 'short' }],
      ['an empty token', { 'x-eem-admin': '' }],
      ['the token in another header', { authorization: 'Bearer ' + TOKEN }]
    ];
    for (const [label, h] of bad) {
      for (const method of ['GET', 'POST']) {
        for (const route of ROUTES) {
          const s = await call(port, method, route, h);
          if (s >= 200 && s < 300) opened.push(`${label}: ${method} ${route} -> ${s}`);
        }
      }
    }
    assert.deepStrictEqual(opened, [], 'admin routes answered 2xx without the admin token');
    return `admin auth: ${ROUTES.length} routes x GET/POST, the token always opens, no credential / wrong tokens / a join code never get a 2xx`;
  } finally {
    await srv.close();
    require('fs').rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { test };
