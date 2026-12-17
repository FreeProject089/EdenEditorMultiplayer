'use strict';
// session.created reply shape, same-machine twins, LAN launch config, /v1/health.
const assert = require('assert');
import type { WsClientLike, WsMessage } from './lib/types.ts';
const { WsClient }: { WsClient: new () => WsClientLike } = require('./helpers.ts');
import type { Proc } from './lib/proc.ts';
const fs = require('fs');
const path = require('path');
const proc: {
  start(args: string[], env?: Record<string, string>): Proc;
  call(port: number, method: string, p: string, headers?: Record<string, string>, body?: unknown): Promise<{ status: number; body: string; json: Record<string, unknown> }>;
  refused(args: string[], env: Record<string, string> | undefined, re: RegExp, what: string): Promise<string>;
  tmp(tag: string): string;
} = require('./lib/proc.ts');

// Timeouts are ceilings, not waits: a passing run returns at once. Kept generous for loaded
// Windows CI runners.
async function test(port: number): Promise<string> {
  // a listening client (no session) creates: reply must carry ok:true, then session.state
  const a = new WsClient();
  await a.connect(port);
  a.send({ v: 1, kind: 'session.create', clientId: 'cli_twinA', name: 'Same', since: 0 } as WsMessage);
  const created = await a.nextKind('session.created', 10000);
  assert.strictEqual(created.ok, true, 'session.created carries ok:true');
  assert.ok(created.sessionId && created.code, 'sessionId and code present');
  await a.nextKind('session.state', 10000);

  // second instance, same IP, same display name, distinct clientId: both live
  const b = new WsClient();
  await b.connect(port);
  b.send({ v: 1, kind: 'session.join', sessionId: created.sessionId, clientId: 'cli_twinB', name: 'Same', since: 0 } as WsMessage);
  const st = await b.nextKind('session.state', 10000);
  assert.strictEqual((st.you as { clientId: string }).clientId, 'cli_twinB');
  a.close(); b.close();

  // /v1/health
  const http = require('node:http');
  const body: string = await new Promise((res, rej) => {
    http.get({ host: '127.0.0.1', port, path: '/v1/health' }, (r: any) => {
      let d = ''; r.on('data', (c: Buffer) => { d += c; }); r.on('end', () => res(d));
    }).on('error', rej);
  });
  const h = JSON.parse(body);
  assert.strictEqual(h.ok, true); assert.ok('mode' in h && 'auth' in h);

  // launch config, as the real process takes it (its own servers, port picked by the system)
  const dir = proc.tmp('lan');
  try {
    const run = async (args: string[], env: Record<string, string>, fn: (p: Proc, l: { bind: string; port: number; mode: string }) => Promise<void>): Promise<void> => {
      const p = proc.start(args.concat(['--port', '0']), Object.assign({ EEM_SHUTDOWN_ON_STDIN: '1' }, env));
      try { await fn(p, await p.listening()); } finally { await p.stop(); }
    };
    const info = async (p: number): Promise<Record<string, unknown>> => (await proc.call(p, 'GET', '/v1/info')).json;
    // --host: every interface, lan mode, a token (the per-user admin.token), the per-user data dir.
    const home = path.join(dir, 'home');
    const local = path.join(dir, 'local');
    await run(['--host'], { EEM_HOME: home, LOCALAPPDATA: local }, async (p, l) => {
      assert.deepStrictEqual([l.bind, l.mode], ['0.0.0.0', 'lan'], '--host: ' + p.out());
      assert.strictEqual((await info(l.port)).auth, true, 'lan mode has a token');
      assert.ok(fs.statSync(path.join(home, 'admin.token')).size >= 12, 'kept in admin.token: ' + p.out());
      assert.ok(p.out().indexOf('data/log dir: ' + path.join(local, 'EEM', 'server')) >= 0, 'per-user data dir default: ' + p.out());
      for (const m of p.out().match(/share: \S+/g) || []) assert.ok(new RegExp('^share: ws://[0-9a-f.:]+:' + l.port + '$').test(m), 'a share address is ws://<this PC>:<port>: ' + m);
      assert.ok(new RegExp('open the firewall for TCP ' + l.port).test(p.out()), 'and it says which port to open');
    });
    // --lan with a given token: that one is used, none is made.
    const home2 = path.join(dir, 'home2');
    await run(['--lan', '--admin-token', 'lan_token_given_1', '--data', dir], { EEM_HOME: home2 }, async (_p, l) => {
      assert.strictEqual((await proc.call(l.port, 'GET', '/admin/api/overview', { 'x-eem-admin': 'lan_token_given_1' })).status, 200, 'the given token is the admin token');
    });
    assert.ok(!fs.existsSync(path.join(home2, 'admin.token')), 'a given token: no admin.token is made');
    await proc.refused(['--lan', '--admin-token', 'x1', '--port', '0', '--data', dir], { EEM_SHUTDOWN_ON_STDIN: '1' }, /too short/, 'a 2-character token');
    await run(['--bind', '127.0.0.1', '--data', dir], {}, async (_p, l) => { assert.strictEqual(l.mode, 'local'); });
    await run(['--data', dir], {}, async (_p, l) => { assert.deepStrictEqual([l.bind, l.mode], ['127.0.0.1', 'local'], 'default bind is loopback'); });
    await run(['--bind', '0.0.0.0', '--data', dir], {}, async (_p, l) => {
      assert.strictEqual(l.mode, 'dedicated');
      assert.strictEqual((await info(l.port)).auth, true, 'a non-loopback bind has a token');
    });
    await run(['--host', '--require-password', '--data', dir], {}, async (_p, l) => { assert.strictEqual((await info(l.port)).requirePassword, true); });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return 'lan: session.created ok, same-IP twins, health, launch config (host/lan/bind/default, token, data dir, share lines) OK';
}

module.exports = { test };
