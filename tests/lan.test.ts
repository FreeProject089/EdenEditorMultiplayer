'use strict';
// session.created reply shape, same-machine twins, LAN launch config, /v1/health.
const assert = require('assert');
import type { WsClientLike, WsMessage } from '../server/src/types.ts';
const { WsClient }: { WsClient: new () => WsClientLike } = require('./helpers.ts');
const lan = require('../server/src/lan.ts');

// Timeouts are ceilings, not waits: a passing run returns at once. 3 s was hit once on a loaded
// windows-latest runner (performance run 38496483771) while the same test passed on Linux.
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

  // launch config
  const cfg = lan.parseLaunch(['--host', '--port', '9000'], { LOCALAPPDATA: 'C:\L' }, '/h');
  assert.strictEqual(cfg.mode, 'lan'); assert.strictEqual(cfg.bind, '0.0.0.0');
  assert.ok(cfg.adminToken.length >= 16 && cfg.generatedToken, 'lan mode mints a token');
  assert.ok(/EEM/.test(cfg.dataDir) && /server/.test(cfg.dataDir), 'per-user data dir default');
  const keep = lan.parseLaunch(['--lan', '--admin-token', 'x1'], {}, '/h');
  assert.strictEqual(keep.adminToken, 'x1'); assert.ok(!keep.generatedToken);
  const share = lan.shareAddresses(cfg, ['192.168.1.5']);
  assert.deepStrictEqual(share, ['ws://192.168.1.5:9000']);
  const loc = lan.parseLaunch(['--bind', '127.0.0.1'], {}, '/h');
  assert.strictEqual(loc.mode, 'local');
  const def = lan.parseLaunch([], {}, '/h');
  assert.strictEqual(def.bind, '127.0.0.1', 'default bind is loopback'); assert.strictEqual(def.mode, 'local');
  const ded = lan.parseLaunch(['--bind', '0.0.0.0'], {}, '/h');
  assert.strictEqual(ded.mode, 'dedicated'); assert.ok(ded.adminToken.length >= 16 && ded.generatedToken, 'non-loopback bind mints a token');
  assert.strictEqual(lan.parseLaunch(['--host', '--require-password'], {}, '/h').requirePassword, true);
  return 'lan: session.created ok, same-IP twins, health, launch config OK';
}

module.exports = { test };
