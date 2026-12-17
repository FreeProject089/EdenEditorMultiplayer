'use strict';
// Dedicated server, from the outside: the config file, its precedence against the environment and
// the flags, every refusal (exit 2 and one clear line), /v1/info, retention of idle 0.6 sessions, and
// persistence across a real restart. Self-contained: every case is its own server process, on a
// port the system picks (EEM_SHUTDOWN_ON_STDIN=1 allows --port 0) or a free one, with its own data dir.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
import type { MakeOpOpts } from './helpers.ts';
import type { Op, SimEdenLike } from './lib/types.ts';
import type { Proc } from './lib/proc.ts';
const { SimEden, makeOp, newEntId, sleep, until }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  makeOp(opts: MakeOpOpts): Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
  until(what: string, fn: () => boolean, ms?: number): Promise<void>;
} = require('./helpers.ts');
const proc: {
  start(args: string[], env?: Record<string, string>): Proc;
  call(port: number, method: string, p: string, headers?: Record<string, string>, body?: unknown): Promise<{ status: number; body: string; json: Record<string, unknown> }>;
  refused(args: string[], env: Record<string, string> | undefined, re: RegExp, what: string): Promise<string>;
  tmp(tag: string): string;
  freePort(): Promise<number>;
} = require('./lib/proc.ts');

const TOKEN = 'tok_0123456789abcdef0123';
const CH = { EEM_SHUTDOWN_ON_STDIN: '1' };

/** Start, wait for the listening line, run `fn`, stop. */
async function running(args: string[], env: Record<string, string>, fn: (p: Proc, l: { bind: string; port: number; mode: string }) => Promise<void>): Promise<void> {
  const p = proc.start(args, Object.assign({}, CH, env));
  try { await fn(p, await p.listening()); } finally { await p.stop(); }
}

async function info(port: number): Promise<Record<string, unknown>> {
  const r = await proc.call(port, 'GET', '/v1/info');
  assert.strictEqual(r.status, 200, '/v1/info answers: ' + r.body);
  return r.json;
}
async function adminStatus(port: number, token: string): Promise<number> {
  return (await proc.call(port, 'GET', '/admin/api/overview', token ? { 'x-eem-admin': token } : {})).status;
}

async function testConfig(): Promise<void> {
  const dir = proc.tmp('ded-cfg');
  const data = path.join(dir, 'data');
  const f = path.join(dir, 'eem-server.json');
  const P = await proc.freePort();
  fs.writeFileSync(f, JSON.stringify({
    port: P, bind: '0.0.0.0', adminToken: TOKEN, dataDir: 'dat', maxSessions: 7, maxClients: 33,
    sessionPasswords: 'required', logLevel: 'warn', retentionDays: 5, typo: 1, _c: 'ignored'
  }));

  // The file's values are read; a relative dataDir is relative to the file; an unknown key warns and a
  // _comment does not; the token in the file works and none is minted.
  const home = path.join(dir, 'home');
  await running(['--config', f], { EEM_HOME: home }, async (p, l) => {
    assert.deepStrictEqual([l.bind, l.port, l.mode], ['0.0.0.0', P, 'dedicated'], 'bind, port and mode from the file: ' + p.out());
    const i = await info(l.port);
    assert.deepStrictEqual([i.maxSessions, i.maxClients, i.requirePassword, i.auth], [7, 33, true, true], 'caps and passwords from the file: ' + JSON.stringify(i));
    assert.ok(p.out().indexOf('data/log dir: ' + path.join(dir, 'dat')) >= 0, 'a relative dataDir is relative to the config file: ' + p.out());
    assert.ok(p.out().indexOf('config: unknown key "typo" ignored') >= 0, 'an unknown key warns: ' + p.out());
    assert.ok(!/unknown key "_c"/.test(p.out()), 'a _comment does not');
    assert.strictEqual(await adminStatus(l.port, TOKEN), 200, 'the file token opens /admin');
    assert.notStrictEqual(await adminStatus(l.port, ''), 200, 'and nothing else does');
    assert.ok(p.out().indexOf(TOKEN) < 0, 'the token is never printed in full');
  });
  assert.ok(!fs.existsSync(path.join(home, 'admin.token')), 'a config file is responsible for the token: no admin.token is made');

  // EEM_CONFIG works like --config; the environment beats the file.
  const P2 = await proc.freePort();
  await running([], { EEM_CONFIG: f, EEM_PORT: String(P2), EEM_MAX_CLIENTS: '40', EEM_DATA: data }, async (_p, l) => {
    assert.strictEqual(l.port, P2, 'EEM_PORT beats the file');
    assert.strictEqual((await info(l.port)).maxClients, 40, 'EEM_MAX_CLIENTS beats the file');
  });
  // A flag beats both.
  await running(['--config', f, '--port', '0', '--max-sessions', '9', '--bind', '127.0.0.1', '--admin-token', 'cli_token_value_123', '--data', data], { EEM_PORT: String(P2) }, async (_p, l) => {
    assert.ok(l.port !== P2 && l.port !== P, '--port beats EEM_PORT and the file');
    assert.deepStrictEqual([l.bind, l.mode], ['127.0.0.1', 'local'], '--bind beats the file');
    assert.strictEqual((await info(l.port)).maxSessions, 9, '--max-sessions beats the file');
    assert.strictEqual(await adminStatus(l.port, 'cli_token_value_123'), 200, '--admin-token beats the file');
    assert.notStrictEqual(await adminStatus(l.port, TOKEN), 200, 'and the file token no longer opens it');
  });

  // adminTokenFile, relative to the config file, trailing newline trimmed.
  fs.writeFileSync(path.join(dir, 'admin.token'), TOKEN + '\n');
  const g = path.join(dir, 'b.json');
  fs.writeFileSync(g, JSON.stringify({ bind: '0.0.0.0', adminTokenFile: 'admin.token', dataDir: 'data' }));
  await running(['--config', g, '--port', '0'], {}, async (_p, l) => {
    assert.strictEqual(l.mode, 'dedicated');
    assert.strictEqual(await adminStatus(l.port, TOKEN), 200, 'adminTokenFile is read and trimmed');
  });
  fs.writeFileSync(g, JSON.stringify({ bind: '0.0.0.0', adminTokenFile: 'missing.token', dataDir: 'data' }));
  await proc.refused(['--config', g, '--port', '0'], CH, /cannot read adminTokenFile/, 'missing token file');

  // Refusals.
  fs.writeFileSync(g, JSON.stringify({ bind: '0.0.0.0', dataDir: 'data' }));
  await proc.refused(['--config', g, '--port', '0'], CH, /refusing to bind 0\.0\.0\.0:\d+ without an admin token/, 'non-loopback, no token');
  await proc.refused(['--dedicated', '--bind', '0.0.0.0', '--port', '0', '--data', data], CH, /without an admin token/, '--dedicated, no token');
  await running(['--config', g, '--port', '0', '--admin-token', TOKEN], {}, async (_p, l) => {
    assert.strictEqual(await adminStatus(l.port, TOKEN), 200, 'a flag token satisfies the rule');
  });
  fs.writeFileSync(g, JSON.stringify({ bind: '127.0.0.1', dataDir: 'data' }));
  const home2 = path.join(dir, 'home2');
  await running(['--config', g, '--port', '0'], { EEM_HOME: home2 }, async (_p, l) => {
    assert.strictEqual((await info(l.port)).auth, false, 'loopback needs no token, and a config run gets none minted');
  });
  assert.ok(!fs.existsSync(path.join(home2, 'admin.token')), 'nor an admin.token file');
  fs.writeFileSync(g, JSON.stringify({ bind: '0.0.0.0', adminToken: 'short', dataDir: 'data' }));
  await proc.refused(['--config', g, '--port', '0'], CH, /too short/, 'short token');
  for (const [bad, re] of [[{ port: 0 }, /"port"/], [{ port: '80' }, /"port"/], [{ logLevel: 'loud' }, /logLevel/], [{ sessionPasswords: 'maybe' }, /sessionPasswords/], [{ maxClients: -1 }, /maxClients/], [{ bind: 5 }, /"bind" must be a string/]] as Array<[Record<string, unknown>, RegExp]>) {
    fs.writeFileSync(g, JSON.stringify(Object.assign({ dataDir: 'data' }, bad)));
    await proc.refused(['--config', g, '--port', '0'], CH, re, 'bad value ' + JSON.stringify(bad));
  }
  fs.writeFileSync(g, '{ not json');
  await proc.refused(['--config', g, '--port', '0'], CH, /not valid JSON/, 'broken JSON');
  await proc.refused(['--config', path.join(dir, 'nope.json'), '--port', '0'], CH, /cannot read/, 'missing file');
  await proc.refused(['--max-clients', 'x', '--port', '0', '--data', data], CH, /--max-clients must be a whole number/, 'a junk flag value');
  const P3 = await proc.freePort();
  fs.writeFileSync(g, '﻿' + JSON.stringify({ port: P3, dataDir: 'data' }));
  await running(['--config', g], {}, async (_p, l) => { assert.strictEqual(l.port, P3, 'a BOM is tolerated'); });

  // Without a config file a plain --bind beyond loopback still runs, with a token: the per-user
  // admin.token file (made on first start), not a printed one.
  const home3 = path.join(dir, 'home3');
  await running(['--bind', '0.0.0.0', '--port', '0', '--data', data], { EEM_HOME: home3 }, async (p, l) => {
    assert.strictEqual(l.mode, 'dedicated');
    assert.strictEqual((await info(l.port)).auth, true, 'auth is on');
    const t = fs.readFileSync(path.join(home3, 'admin.token'), 'utf8').trim();
    assert.ok(t.length >= 12 && p.out().indexOf(t) < 0, 'a saved token, never printed in full: ' + p.out());
    assert.strictEqual(await adminStatus(l.port, t), 200, 'and it is the one the server uses');
  });
  fs.rmSync(dir, { recursive: true, force: true });
}

async function testRetention(): Promise<void> {
  const dir = proc.tmp('ded-prune');
  const old = (Date.now() - 40 * 86400000) / 1000;
  const names = ['session-a.jsonl', 'session-a.meta.json', 'snapshots-a.json', 'session-b.jsonl', 'session-b.meta.json', 'launcher-settings.json'];
  const plant = (): void => {
    for (const n of names) fs.writeFileSync(path.join(dir, n), '{}');
    // b has a fresh op log: the session is alive, none of its files may go.
    for (const n of ['session-a.jsonl', 'session-a.meta.json', 'snapshots-a.json', 'session-b.meta.json', 'launcher-settings.json']) fs.utimesSync(path.join(dir, n), old, old);
  };
  plant();
  await running(['--retention-days', '0', '--port', '0', '--data', dir], {}, async (p) => {
    assert.ok(!/retention: removed/.test(p.out()), 'retention 0 keeps everything: ' + p.out());
  });
  for (const n of names) assert.ok(fs.existsSync(path.join(dir, n)), 'retention 0 kept ' + n);
  // 30 days, from the config file this time (retentionDays), so the file key is seen to work too.
  const cfg = path.join(proc.tmp('ded-prune-cfg'), 'eem-server.json');
  fs.writeFileSync(cfg, JSON.stringify({ bind: '127.0.0.1', dataDir: dir, retentionDays: 30 }));
  await running(['--config', cfg, '--port', '0'], {}, async (p) => {
    assert.ok(/retention: removed 1 0\.6 session\(s\) idle for more than 30 day\(s\)/.test(p.out()), 'one idle session removed at start: ' + p.out());
  });
  for (const n of ['session-a.jsonl', 'session-a.meta.json', 'snapshots-a.json']) assert.ok(!fs.existsSync(path.join(dir, n)), 'the idle session is gone: ' + n);
  for (const n of ['session-b.jsonl', 'session-b.meta.json', 'launcher-settings.json']) assert.ok(fs.existsSync(path.join(dir, n)), 'other files and the live session stay: ' + n);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(path.dirname(cfg), { recursive: true, force: true });
}

async function testProcess(): Promise<void> {
  // 1. The real process refuses an unsafe bind, with exit code 2 and a clear line.
  const dir = proc.tmp('ded-proc');
  const dataDir = path.join(dir, 'data');
  const cfgFile = path.join(dir, 'eem-server.json');
  const PORT = await proc.freePort();
  fs.writeFileSync(cfgFile, JSON.stringify({ port: PORT, bind: '0.0.0.0', dataDir, sessionPasswords: 'optional' }));
  await proc.refused(['--config', cfgFile], {}, /refusing to bind 0\.0\.0\.0:\d+ without an admin token/, 'the process refuses');

  // 2. With a token it runs; /v1/info answers and leaks nothing.
  fs.writeFileSync(path.join(dir, 'admin.token'), TOKEN + '\n');
  fs.writeFileSync(cfgFile, JSON.stringify({ port: PORT, bind: '127.0.0.1', adminTokenFile: 'admin.token', dataDir, maxSessions: 5, maxClients: 50 }));
  let srv = proc.start(['--config', cfgFile], CH);
  try {
    await srv.listening();
    let inf = await proc.call(PORT, 'GET', '/v1/info');
    assert.strictEqual(inf.status, 200, '/v1/info answers');
    for (const k of ['ok', 'serverVersion', 'uptimeSec', 'sessions', 'mode', 'auth']) assert.ok(k in inf.json, '/v1/info has ' + k + ': ' + inf.body);
    assert.ok(/^\d+\.\d+/.test(String(inf.json.serverVersion)), 'it reports the server version: ' + inf.body);
    assert.strictEqual(inf.json.auth, true, 'it says auth is on');
    assert.strictEqual(inf.json.maxSessions, 5, 'and the configured caps');
    assert.ok(inf.body.indexOf(TOKEN) < 0 && !/token|password"|dataDir|\\\\|\/tmp/i.test(inf.body.replace(/"auth"|"requirePassword"/g, '')), 'no secret or path in /v1/info: ' + inf.body);
    assert.strictEqual((await proc.call(PORT, 'GET', '/health')).status, 200, '/health is untouched');
    assert.strictEqual((await proc.call(PORT, 'GET', '/v1/nope')).status, 404, 'other routes still reach the server');

    // 3. State survives a restart.
    const sid = 'sess_ded';
    const A = new SimEden('cli_A', sid);
    await A.connect(PORT);
    const ent = newEntId();
    A.local(makeOp({ sessionId: sid, entityId: ent, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [1, 1, 0] } }));
    await A.waitForRevision(1, 5000);
    const head = A.lastApplied;
    A.close();
    inf = await proc.call(PORT, 'GET', '/v1/info');
    assert.ok(Number(inf.json.sessions) >= 1, 'the session is counted: ' + inf.body);
    // A session the admin closes must not come back with the restart.
    const gone = new SimEden('cli_G', 'sess_ded_closed');
    await gone.connect(PORT);
    gone.local(makeOp({ sessionId: 'sess_ded_closed', entityId: newEntId(), type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [2, 2, 0] } }));
    await gone.waitForRevision(1, 5000);
    gone.close();
    const cl = await proc.call(PORT, 'POST', '/admin/api/close', { 'x-eem-admin': TOKEN }, { sessionId: 'sess_ded_closed', confirm: true });
    assert.strictEqual(cl.status, 200, 'the admin closes it: ' + cl.body);

    if (process.platform !== 'win32') {
      srv.child.kill('SIGTERM');
      assert.strictEqual(await srv.exited(10000), 0, 'SIGTERM stops gracefully with exit 0: ' + srv.out());
      assert.ok(/shutting down/.test(srv.out()) && /stopped/.test(srv.out()), 'and logs it');
    } else {
      srv.child.kill(); // Windows cannot deliver SIGTERM to a child: ops are on disk already
      await srv.exited(10000);
    }
    await sleep(500);
    srv = proc.start(['--config', cfgFile], CH);
    await srv.listening();
    const B = new SimEden('cli_B', sid);
    await B.connect(PORT, 0);
    await B.waitForRevision(head, 8000);
    const rec = B.state.entities[ent];
    assert.ok(!!rec && !rec.deleted, 'the entity is back after the restart');
    const ov = await proc.call(PORT, 'GET', '/admin/api/overview', { 'x-eem-admin': TOKEN });
    assert.ok(ov.status === 200 && ov.body.indexOf('sess_ded_closed') < 0, 'a closed session does not come back: ' + ov.body.slice(0, 300));

    // 4. A torn last line (a crash mid-write) is dropped on load, and what is written after it lands
    // in a log that still reads back whole on the next start.
    const logs = (fs.readdirSync(dataDir, { recursive: true }) as string[]).map((f) => path.join(dataDir, f)).filter((f) => /\.jsonl$/.test(f) && fs.readFileSync(f, 'utf8').indexOf(ent) >= 0);
    assert.strictEqual(logs.length, 1, 'one op log holds the session: ' + logs.join(', '));
    B.close();
    await srv.stop();
    fs.appendFileSync(logs[0], '{"operationId":"op_torn","rev', 'utf8');
    srv = proc.start(['--config', cfgFile], CH);
    await srv.listening();
    const C = new SimEden('cli_C', sid);
    await C.connect(PORT, 0);
    await C.waitForRevision(head, 8000);
    const ent2 = newEntId();
    C.local(makeOp({ sessionId: sid, entityId: ent2, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [3, 3, 0] } }));
    const taken = (): boolean => C.broadcasts.some((m) => m.kind === 'op.ack' && (m as { revision?: number }).revision === head + 1);
    await until('the ack of the op after the repair', taken, 5000).catch(() => undefined);
    assert.ok(taken(), 'the op after the repair is taken: ' + srv.out().slice(-800));
    C.close();
    await srv.stop();
    srv = proc.start(['--config', cfgFile], CH);
    await srv.listening();
    const D = new SimEden('cli_D', sid);
    await D.connect(PORT, 0);
    await D.waitForRevision(head + 1, 8000);
    assert.ok(D.state.entities[ent] && D.state.entities[ent2], 'both ops, before and after the torn line, are back');
    D.close();
  } finally {
    await srv.stop();
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

async function main(): Promise<void> {
  await testConfig();
  await testRetention();
  await testProcess();
  console.log('dedicated: config file, precedence (file < env < flag), adminTokenFile, 13 refusals (exit 2), BOM, legacy bind token file, retention at start, /v1/info without secrets, persistence across restart, a closed session stays closed, a torn last line repaired OK');
}
main().then(() => process.exit(0), (e) => { console.error('FAIL:', e && e.stack || e); process.exit(1); });
