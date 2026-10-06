'use strict';
// Dedicated server: config parsing / precedence / refusal, /v1/info, retention,
// persistence across a real restart. Self-contained: spawns its OWN servers on
// EEM_TEST_PORT (+1), each with its own data dir.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
import type { MakeOpOpts } from './helpers.ts';
import type { Op, SimEdenLike } from '../server/src/types.ts';
const { SimEden, makeOp, newEntId, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  makeOp(opts: MakeOpOpts): Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');
const cfgMod = require('../server/src/config.ts');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.EEM_TEST_PORT) || 8097;
const TOKEN = 'tok_0123456789abcdef0123';

function tmp(): string { return fs.mkdtempSync(path.join(os.tmpdir(), 'eem-ded-')); }

function expectRefused(fn: () => unknown, re: RegExp, what: string): void {
  let msg = '';
  try { fn(); } catch (e) {
    assert.ok(e instanceof cfgMod.ConfigError, what + ': a ConfigError, got ' + String(e));
    msg = (e as Error).message;
  }
  assert.ok(re.test(msg), what + ': expected ' + re + ', got "' + msg + '"');
}

function testConfig(): void {
  const dir = tmp();
  const f = path.join(dir, 'eem-server.json');
  fs.writeFileSync(f, JSON.stringify({
    port: 9123, bind: '0.0.0.0', adminToken: TOKEN, dataDir: 'dat', maxSessions: 7, maxClients: 33,
    sessionPasswords: 'required', logLevel: 'warn', retentionDays: 5, typo: 1, _c: 'ignored'
  }));
  const c = cfgMod.resolveDedicated(['--config', f], {}, '/h');
  assert.deepStrictEqual([c.port, c.bind, c.adminToken, c.maxSessions, c.maxClients, c.requirePassword, c.logLevel, c.retentionDays, c.mode],
    [9123, '0.0.0.0', TOKEN, 7, 33, true, 'warn', 5, 'dedicated'], 'file values are read: ' + JSON.stringify(c));
  assert.strictEqual(c.dataDir, path.join(dir, 'dat'), 'a relative dataDir is relative to the config file');
  assert.deepStrictEqual(c.warnings, ['config: unknown key "typo" ignored'], 'an unknown key warns, a _comment does not');
  assert.strictEqual(c.generatedToken, false, 'no token is minted');

  // EEM_CONFIG works like --config; env then CLI override the file.
  const e = cfgMod.resolveDedicated([], { EEM_CONFIG: f, EEM_PORT: '9200', EEM_MAX_CLIENTS: '40' }, '/h');
  assert.deepStrictEqual([e.port, e.maxClients], [9200, 40], 'env overrides the file');
  const o = cfgMod.resolveDedicated(['--config', f, '--port', '9300', '--max-sessions', '9', '--bind', '127.0.0.1', '--admin-token', 'cli_token_value_123'], { EEM_PORT: '9200' }, '/h');
  assert.deepStrictEqual([o.port, o.maxSessions, o.bind, o.adminToken, o.mode], [9300, 9, '127.0.0.1', 'cli_token_value_123', 'local'], 'CLI overrides env and file');

  // adminTokenFile, relative to the config file; trailing newline trimmed.
  fs.writeFileSync(path.join(dir, 'admin.token'), TOKEN + '\n');
  const g = path.join(dir, 'b.json');
  fs.writeFileSync(g, JSON.stringify({ bind: '0.0.0.0', adminTokenFile: 'admin.token' }));
  assert.strictEqual(cfgMod.resolveDedicated(['--config', g], {}, '/h').adminToken, TOKEN, 'adminTokenFile is read and trimmed');
  fs.writeFileSync(g, JSON.stringify({ bind: '0.0.0.0', adminTokenFile: 'missing.token' }));
  expectRefused(() => cfgMod.resolveDedicated(['--config', g], {}, '/h'), /cannot read adminTokenFile/, 'missing token file');

  // Refusals.
  fs.writeFileSync(g, JSON.stringify({ bind: '0.0.0.0' }));
  expectRefused(() => cfgMod.resolveDedicated(['--config', g], {}, '/h'), /refusing to bind 0\.0\.0\.0:8090 without an admin token/, 'non-loopback, no token');
  expectRefused(() => cfgMod.resolveDedicated(['--dedicated', '--bind', '0.0.0.0'], {}, '/h'), /without an admin token/, '--dedicated, no token');
  assert.strictEqual(cfgMod.resolveDedicated(['--config', g, '--admin-token', TOKEN], {}, '/h').adminToken, TOKEN, 'a CLI token satisfies the rule');
  fs.writeFileSync(g, JSON.stringify({ bind: '127.0.0.1' }));
  assert.strictEqual(cfgMod.resolveDedicated(['--config', g], {}, '/h').adminToken, '', 'loopback needs no token');
  fs.writeFileSync(g, JSON.stringify({ bind: '0.0.0.0', adminToken: 'short' }));
  expectRefused(() => cfgMod.resolveDedicated(['--config', g], {}, '/h'), /too short/, 'short token');
  for (const [bad, re] of [[{ port: 0 }, /"port"/], [{ port: '80' }, /"port"/], [{ logLevel: 'loud' }, /logLevel/], [{ sessionPasswords: 'maybe' }, /sessionPasswords/], [{ maxClients: -1 }, /maxClients/], [{ bind: 5 }, /"bind" must be a string/]] as Array<[Record<string, unknown>, RegExp]>) {
    fs.writeFileSync(g, JSON.stringify(bad));
    expectRefused(() => cfgMod.resolveDedicated(['--config', g], {}, '/h'), re, 'bad value ' + JSON.stringify(bad));
  }
  fs.writeFileSync(g, '{ not json');
  expectRefused(() => cfgMod.resolveDedicated(['--config', g], {}, '/h'), /not valid JSON/, 'broken JSON');
  expectRefused(() => cfgMod.resolveDedicated(['--config', path.join(dir, 'nope.json')], {}, '/h'), /cannot read/, 'missing file');
  fs.writeFileSync(g, '﻿' + JSON.stringify({ port: 9001 }));
  assert.strictEqual(cfgMod.resolveDedicated(['--config', g], {}, '/h').port, 9001, 'a BOM is tolerated');

  // Without a config file the legacy behaviour is untouched.
  const legacy = cfgMod.resolveDedicated(['--bind', '0.0.0.0'], {}, '/h');
  assert.ok(legacy.generatedToken && legacy.adminToken.length >= 16, 'legacy --bind still mints a token');
  fs.rmSync(dir, { recursive: true, force: true });
}

function testPrune(): void {
  const dir = tmp();
  const old = (Date.now() - 40 * 86400000) / 1000;
  for (const n of ['session-a.jsonl', 'session-a.meta.json', 'snapshots-a.json', 'session-b.jsonl', 'session-b.meta.json', 'eem-server.log', 'launcher-settings.json']) fs.writeFileSync(path.join(dir, n), '{}');
  for (const n of ['session-a.jsonl', 'session-a.meta.json', 'snapshots-a.json', 'session-b.meta.json', 'eem-server.log']) fs.utimesSync(path.join(dir, n), old, old);
  // b has a fresh jsonl: the session is alive, none of its files may go.
  assert.deepStrictEqual(cfgMod.pruneSessions(dir, 0, Date.now()), [], 'retention 0 keeps everything');
  assert.deepStrictEqual(cfgMod.pruneSessions(dir, 30, Date.now()), ['a'], 'only the idle session is removed');
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['eem-server.log', 'launcher-settings.json', 'session-b.jsonl', 'session-b.meta.json'], 'other files and the live session stay');
  fs.rmSync(dir, { recursive: true, force: true });
}

function getJson(port: number, p: string): Promise<{ status: number; body: string; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p }, (r: import('http').IncomingMessage) => {
      let d = '';
      r.on('data', (c: Buffer) => { d += c; });
      r.on('end', () => { let j: Record<string, unknown> = {}; try { j = JSON.parse(d); } catch (_) { /* not json */ } resolve({ status: r.statusCode || 0, body: d, json: j }); });
    }).on('error', reject);
  });
}

function waitListening(port: number, ms: number): Promise<void> {
  const net = require('node:net');
  const deadline = Date.now() + ms;
  return new Promise((resolve, reject) => {
    const attempt = (): void => {
      const s = net.connect(port, '127.0.0.1');
      s.once('connect', () => { s.destroy(); resolve(); });
      s.once('error', () => {
        s.destroy();
        if (Date.now() > deadline) reject(new Error('server not listening on ' + port));
        else setTimeout(attempt, 100);
      });
    };
    attempt();
  });
}

function start(args: string[], env?: Record<string, string>): { child: import('child_process').ChildProcess; out: () => string } {
  const child = spawn(process.execPath, ['server/src/index.ts'].concat(args), {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, { EEM_ADMIN_TOKEN: '', EEM_CONFIG: '', EEM_PORT: '', EEM_DATA: '' }, env || {})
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
    child.once('exit', (code: number | null) => { clearTimeout(t); resolve(code); });
  });
}

async function main(): Promise<void> {
  testConfig();
  testPrune();

  // 1. The real process refuses an unsafe bind, with exit code 2 and a clear line.
  const dir = tmp();
  const dataDir = path.join(dir, 'data');
  const cfgFile = path.join(dir, 'eem-server.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ port: PORT, bind: '0.0.0.0', dataDir, sessionPasswords: 'optional' }));
  const refused = start(['--config', cfgFile]);
  assert.strictEqual(await exited(refused.child, 15000), 2, 'the process exits with 2 when it refuses');
  assert.ok(/refusing to bind 0\.0\.0\.0:\d+ without an admin token/.test(refused.out()), 'and says why: ' + refused.out());

  // 2. With a token it runs; /v1/info answers and leaks nothing.
  fs.writeFileSync(path.join(dir, 'admin.token'), TOKEN + '\n');
  fs.writeFileSync(cfgFile, JSON.stringify({ port: PORT, bind: '127.0.0.1', adminTokenFile: 'admin.token', dataDir, maxSessions: 5, maxClients: 50 }));
  let srv = start(['--config', cfgFile]);
  await waitListening(PORT, 15000);
  await sleep(300);
  let info = await getJson(PORT, '/v1/info');
  assert.strictEqual(info.status, 200, '/v1/info answers');
  for (const k of ['ok', 'serverVersion', 'uptimeSec', 'sessions', 'mode', 'auth']) assert.ok(k in info.json, '/v1/info has ' + k + ': ' + info.body);
  assert.ok(/^\d+\.\d+/.test(String(info.json.serverVersion)), 'it reports the server version: ' + info.body);
  assert.strictEqual(info.json.auth, true, 'it says auth is on');
  assert.strictEqual(info.json.maxSessions, 5, 'and the configured caps');
  assert.ok(info.body.indexOf(TOKEN) < 0 && !/token|password"|dataDir|\\\\|\/tmp/i.test(info.body.replace(/"auth"|"requirePassword"/g, '')), 'no secret or path in /v1/info: ' + info.body);
  assert.strictEqual((await getJson(PORT, '/health')).status, 200, '/health is untouched');
  assert.strictEqual((await getJson(PORT, '/v1/nope')).status, 404, 'other routes still reach the server');

  // 3. State survives a restart.
  const sid = 'sess_ded';
  const A = new SimEden('cli_A', sid);
  await A.connect(PORT);
  const ent = newEntId();
  A.local(makeOp({ sessionId: sid, entityId: ent, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [1, 1, 0] } }));
  await A.waitForRevision(1, 5000);
  const head = A.lastApplied;
  A.close();
  info = await getJson(PORT, '/v1/info');
  assert.ok(Number(info.json.sessions) >= 1, 'the session is counted: ' + info.body);

  if (process.platform !== 'win32') {
    srv.child.kill('SIGTERM');
    assert.strictEqual(await exited(srv.child, 10000), 0, 'SIGTERM stops gracefully with exit 0: ' + srv.out());
    assert.ok(/shutting down/.test(srv.out()) && /stopped/.test(srv.out()), 'and logs it');
  } else {
    srv.child.kill(); // Windows cannot deliver SIGTERM to a child: ops are on disk already
    await exited(srv.child, 10000);
  }
  await sleep(500);
  srv = start(['--config', cfgFile]);
  await waitListening(PORT, 15000);
  const B = new SimEden('cli_B', sid);
  await B.connect(PORT, 0);
  await B.waitForRevision(head, 8000);
  const rec = B.state.entities[ent];
  assert.ok(!!rec && !rec.deleted, 'the entity is back after the restart');
  B.close();
  srv.child.kill();
  await exited(srv.child, 10000);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('dedicated: config precedence, refusal (unit + process exit 2), /v1/info without secrets, retention, persistence across restart OK');
}
main().then(() => process.exit(0), (e) => { console.error('FAIL:', e && e.stack || e); process.exit(1); });
