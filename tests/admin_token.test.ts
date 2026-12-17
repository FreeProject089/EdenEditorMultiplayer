'use strict';
// Where the admin token lives, from the outside. Self-contained (child process): it spawns its own
// servers, each with a throwaway EEM_HOME.
//   1. tools/setup_env.cjs and the .env.example files an operator starts from
//   2. a real server process: generates on first start, reads on the second, honours .env and the
//      environment, prints 4 characters only
//   3. the .env parser as the server applies it, where admin.token goes (EEM_HOME, LOCALAPPDATA,
//      XDG_CONFIG_HOME, ~/.config), a too-short file replaced, nothing made when a token or a config
//      file is given
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { serverCommand } = require('./server_target.ts') as { serverCommand(): { cmd: string; args: string[] } };
const { spawn } = require('child_process');
import type { IncomingMessage } from 'http';

import type { Proc } from './lib/proc.ts';
const proc: {
  start(args: string[], env?: Record<string, string>, bin?: string): Proc;
  refused(args: string[], env: Record<string, string> | undefined, re: RegExp, what: string): Promise<string>;
  call(port: number, method: string, p: string, headers?: Record<string, string>, body?: unknown): Promise<{ status: number; body: string; json: Record<string, unknown> }>;
} = require('./lib/proc.ts');
const setup: { setupEnv(dir: string): { created: boolean; file: string; token: string } } = require('../tools/setup_env.cjs');

const ROOT = path.join(__dirname, '..');
const isWin = process.platform === 'win32';
const tmp = (tag: string): string => fs.mkdtempSync(path.join(os.tmpdir(), 'eem-tok-' + tag + '-'));

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
function waitListening(port: number, ms: number): Promise<void> {
  const deadline = Date.now() + ms;
  return new Promise((resolve, reject) => {
    const attempt = (): void => {
      const s = net.connect(port, '127.0.0.1');
      s.once('connect', () => { s.destroy(); resolve(); });
      s.once('error', () => { s.destroy(); if (Date.now() > deadline) reject(new Error('not listening on ' + port)); else setTimeout(attempt, 100); });
    };
    attempt();
  });
}
function exited(child: import('child_process').ChildProcess, ms: number): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null) { resolve(); return; }
    const t = setTimeout(resolve, ms);
    child.once('exit', () => { clearTimeout(t); resolve(); });
  });
}
function stop(child: import('child_process').ChildProcess): Promise<void> {
  try { child.kill(); } catch (_) { /* gone */ }
  return exited(child, 8000);
}
function startServer(port: number, env: Record<string, string>, args?: string[]): { child: import('child_process').ChildProcess; out: () => string } {
  const clean: Record<string, string | undefined> = Object.assign({}, process.env, { EEM_ADMIN_TOKEN: '', EEM_CONFIG: '', EEM_PORT: '', EEM_DATA: '', LOCALAPPDATA: '', XDG_CONFIG_HOME: '' }, env);
  const cmd = serverCommand();
  const child = spawn(cmd.cmd, cmd.args.concat(['--port', String(port)], args || []), { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: clean });
  let buf = '';
  child.stdout.on('data', (c: Buffer) => { buf += c; });
  child.stderr.on('data', (c: Buffer) => { buf += c; });
  return { child, out: () => buf };
}
function getJson(port: number, p: string): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p }, (r: IncomingMessage) => {
      let d = '';
      r.on('data', (c: Buffer) => { d += c; });
      r.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}
function testSetupEnv(): void {
  // tools/setup_env.cjs: creates from the example, never overwrites
  const sd = tmp('setup');
  fs.writeFileSync(path.join(sd, '.env.example'), '# x\nEEM_ADMIN_TOKEN=\nEEM_PORT=8090\n');
  const s1 = setup.setupEnv(sd);
  assert.ok(s1.created && /^[0-9a-f]{48}$/.test(s1.token), 'setup_env creates .env with a random token');
  const txt = fs.readFileSync(path.join(sd, '.env'), 'utf8');
  assert.ok(txt.indexOf('EEM_ADMIN_TOKEN=' + s1.token) >= 0 && txt.indexOf('EEM_PORT=8090') >= 0, 'rest of the example kept');
  const s2 = setup.setupEnv(sd);
  assert.ok(!s2.created && fs.readFileSync(path.join(sd, '.env'), 'utf8') === txt, 'an existing .env is never overwritten');
  fs.rmSync(sd, { recursive: true, force: true });
  const rootExample = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  assert.ok(/^EEM_ADMIN_TOKEN=$/m.test(rootExample), 'the root .env.example has an empty EEM_ADMIN_TOKEN= line to fill');
  assert.ok(/^EEM_ADMIN_TOKEN=$/m.test(fs.readFileSync(path.join(ROOT, 'deploy', '.env.example'), 'utf8')), 'and so has deploy/.env.example');
  const compose = fs.readFileSync(path.join(ROOT, 'deploy', 'docker-compose.yml'), 'utf8');
  assert.ok(/deploy\/\.env/.test(compose) && /EEM_ADMIN_TOKEN:\s*\$\{EEM_ADMIN_TOKEN:\?/.test(compose), 'compose takes the token from deploy/.env and refuses to start without it');
}

async function testServerProcess(): Promise<void> {
  const home = tmp('srv');
  const eemHome = path.join(home, 'EEM');
  const dataDir = path.join(home, 'data');
  const port = await freePort();

  // 1. first start: a token is generated, saved, and only 4 characters are printed
  let srv = startServer(port, { EEM_HOME: eemHome }, ['--data', dataDir]);
  await waitListening(port, 20000);
  const tokenFile = path.join(eemHome, 'admin.token');
  assert.ok(fs.existsSync(tokenFile), 'the server created ' + tokenFile);
  const token = fs.readFileSync(tokenFile, 'utf8').trim();
  assert.ok(/^[0-9a-f]{48}$/.test(token), 'a random 48-hex token');
  if (!isWin) {
    assert.strictEqual(fs.statSync(tokenFile).mode & 0o777, 0o600, 'file mode 600');
    assert.strictEqual(fs.statSync(eemHome).mode & 0o777, 0o700, 'folder mode 700');
  }
  // Listening comes before the console line reaches this process: wait for the line, not for luck.
  // The listening socket opens before the start lines are flushed to the pipe: under load a
  // single read of the output right after waitListening missed them. Wait for the line, 20 s.
  const outHas = async (re: RegExp): Promise<string> => { const end = Date.now() + 20000; while (!re.test(srv.out()) && Date.now() < end) await new Promise((r) => setTimeout(r, 50)); return srv.out(); };
  const out1 = await outHas(/admin token created: /);
  assert.ok(out1.indexOf('admin token created: ' + token.slice(0, 4)) >= 0, 'it says it created one, with 4 characters: ' + out1);
  assert.ok(out1.indexOf(tokenFile) >= 0, 'and where: ' + out1);
  assert.ok(out1.indexOf(token) < 0, 'the full token is NOT in the output');
  assert.strictEqual((await getJson(port, '/v1/info')).auth, true, '/v1/info says auth is on');
  await stop(srv.child);

  // 2. second start: the same token is read, not replaced
  const port2 = await freePort();
  srv = startServer(port2, { EEM_HOME: eemHome }, ['--data', dataDir]);
  await waitListening(port2, 20000);
  assert.strictEqual(fs.readFileSync(tokenFile, 'utf8').trim(), token, 'the file is untouched');
  await outHas(/admin token read: /);
  assert.ok(/admin token read: /.test(srv.out()) && srv.out().indexOf(token) < 0, 'second start reads it: ' + srv.out());
  await stop(srv.child);

  // 3. a .env in the EEM folder wins over the file; nothing new is generated
  const home3 = path.join(home, 'EEM3');
  fs.mkdirSync(home3, { recursive: true });
  const envToken = 'dotenvtoken_' + 'z9y8x7w6v5u4';
  fs.writeFileSync(path.join(home3, '.env'), '# test\nEEM_ADMIN_TOKEN=' + envToken + '\n');
  const port3 = await freePort();
  srv = startServer(port3, { EEM_HOME: home3 }, ['--data', dataDir]);
  await waitListening(port3, 20000);
  await outHas(/admin token: /);
  await outHas(/settings read from /);
  assert.ok(!fs.existsSync(path.join(home3, 'admin.token')), 'a token from .env means no admin.token is created');
  assert.ok(srv.out().indexOf('settings read from ' + path.join(home3, '.env')) >= 0, 'it says which .env it read: ' + srv.out());
  assert.ok(srv.out().indexOf('admin token: ' + envToken.slice(0, 4)) >= 0 && srv.out().indexOf(envToken) < 0, 'prints 4 characters only: ' + srv.out());
  await stop(srv.child);

  // 4. the environment beats the .env
  const port4 = await freePort();
  const envWins = 'fromenvvar_' + 'k1j2h3g4f5d6';
  srv = startServer(port4, { EEM_HOME: home3, EEM_ADMIN_TOKEN: envWins }, ['--data', dataDir]);
  await waitListening(port4, 20000);
  await outHas(/admin token: /);
  assert.ok(srv.out().indexOf('admin token: ' + envWins.slice(0, 4)) >= 0 && srv.out().indexOf(envWins) < 0, 'the variable wins and is masked: ' + srv.out());
  await stop(srv.child);

  // 5. a non-loopback bind prints no full token either
  const port5 = await freePort();
  srv = startServer(port5, { EEM_HOME: path.join(home, 'EEM5') }, ['--data', dataDir, '--bind', '127.0.0.2']);
  try {
    await waitListening(port5, 20000).catch(() => undefined);
    const o = srv.out();
    const t5 = fs.existsSync(path.join(home, 'EEM5', 'admin.token')) ? fs.readFileSync(path.join(home, 'EEM5', 'admin.token'), 'utf8').trim() : '';
    assert.ok(t5.length >= 12 && o.indexOf(t5) < 0, 'a bind beyond localhost: a saved token, never printed in full: ' + o);
  } finally { await stop(srv.child); }
  fs.rmSync(home, { recursive: true, force: true });
}

/** One start on a port the system picks; `fn` gets the process and its port. */
async function once(args: string[], env: Record<string, string>, fn: (p: Proc, port: number) => Promise<void>, bin?: string): Promise<void> {
  const p = proc.start(args.concat(['--port', '0']), Object.assign({ EEM_SHUTDOWN_ON_STDIN: '1' }, env), bin);
  try { await fn(p, (await p.listening()).port); } finally { await p.stop(); }
}
const opens = async (port: number, token: string): Promise<boolean> => (await proc.call(port, 'GET', '/admin/api/overview', { 'x-eem-admin': token })).status === 200;

async function testRules(): Promise<void> {
  const home = tmp('rules');
  const data = path.join(home, 'data');

  // The .env parser, as the server applies it: BOM, CRLF, comments, `export`, spaces around =, a
  // quoted value keeps its #, an unquoted one loses a trailing comment, junk lines are skipped and an
  // empty value sets nothing.
  const h1 = path.join(home, 'h1');
  fs.mkdirSync(h1, { recursive: true });
  fs.writeFileSync(path.join(h1, '.env'), '﻿# comment\r\nexport EEM_ADMIN_TOKEN = "dq token # kept_1"\r\n\r\nEEM_MAX_SESSIONS=7 # trailing comment\r\nBAD LINE\r\n=novalue\r\nEEM_MAX_CLIENTS=\r\n');
  await once(['--data', data], { EEM_HOME: h1 }, async (p, port) => {
    assert.ok(await opens(port, 'dq token # kept_1'), 'the double-quoted token, # and all: ' + p.out());
    const info = (await proc.call(port, 'GET', '/v1/info')).json;
    assert.strictEqual(info.maxSessions, 7, 'an inline comment after a value is dropped');
    assert.strictEqual(info.maxClients, null, 'an empty value sets nothing');
    assert.ok(!fs.existsSync(path.join(h1, 'admin.token')), 'a token from .env: no admin.token');
  });
  fs.writeFileSync(path.join(h1, '.env'), "EEM_ADMIN_TOKEN='single_quoted_1'\n");
  await once(['--data', data], { EEM_HOME: h1 }, async (_p, port) => { assert.ok(await opens(port, 'single_quoted_1'), 'single quotes'); });

  // Where admin.token goes when EEM_HOME is not set: %LOCALAPPDATA%\EEM, then $XDG_CONFIG_HOME/eem,
  // then ~/.config/eem.
  const places: Array<[Record<string, string>, string, string]> = [
    [{ LOCALAPPDATA: path.join(home, 'lad') }, path.join(home, 'lad', 'EEM', 'admin.token'), 'LOCALAPPDATA'],
    [{ XDG_CONFIG_HOME: path.join(home, 'xdg') }, path.join(home, 'xdg', 'eem', 'admin.token'), 'XDG_CONFIG_HOME'],
    [{ HOME: path.join(home, 'hm'), USERPROFILE: path.join(home, 'hm') }, path.join(home, 'hm', '.config', 'eem', 'admin.token'), '~/.config']
  ];
  for (const [env, file, what] of places) {
    await once(['--data', data], Object.assign({ EEM_HOME: '' }, env), async (p, port) => {
      assert.ok(fs.existsSync(file), what + ': ' + file + ': ' + p.out());
      assert.ok(await opens(port, fs.readFileSync(file, 'utf8').trim()), what + ': and the server uses it');
    });
  }

  // EEM_HOME beats LOCALAPPDATA.
  const h4 = path.join(home, 'h4');
  await once(['--data', data], { EEM_HOME: h4, LOCALAPPDATA: path.join(home, 'lad2') }, async () => { /* started */ });
  assert.ok(fs.existsSync(path.join(h4, 'admin.token')) && !fs.existsSync(path.join(home, 'lad2')), 'EEM_HOME beats LOCALAPPDATA');

  // Which .env wins: next to the executable, then the folder above it, then the EEM folder. Run on a
  // private copy of the binary, so no .env lands beside the one the other test files use.
  const binDir = path.join(home, 'kit', 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  const bin = path.join(binDir, path.basename(serverCommand().cmd));
  fs.copyFileSync(serverCommand().cmd, bin);
  const h5 = path.join(home, 'h5');
  fs.mkdirSync(h5, { recursive: true });
  fs.writeFileSync(path.join(binDir, '.env'), 'EEM_ADMIN_TOKEN=from_exe_dir_0001\n');
  fs.writeFileSync(path.join(home, 'kit', '.env'), 'EEM_ADMIN_TOKEN=from_parent_dir_01\nEEM_MAX_SESSIONS=11\n');
  fs.writeFileSync(path.join(h5, '.env'), 'EEM_ADMIN_TOKEN=from_eem_folder_01\nEEM_MAX_SESSIONS=22\nEEM_MAX_CLIENTS=33\n');
  await once(['--data', data], { EEM_HOME: h5 }, async (p, port) => {
    assert.ok(await opens(port, 'from_exe_dir_0001'), 'the .env next to the executable wins: ' + p.out());
    assert.ok(!(await opens(port, 'from_parent_dir_01')) && !(await opens(port, 'from_eem_folder_01')), 'the others do not');
    const info = (await proc.call(port, 'GET', '/v1/info')).json;
    assert.deepStrictEqual([info.maxSessions, info.maxClients], [11, 33], 'later files still fill the gaps, in order');
    for (const f of [path.join(binDir, '.env'), path.join(home, 'kit', '.env'), path.join(h5, '.env')]) assert.ok(p.out().indexOf('settings read from ' + f) >= 0, 'it names ' + f + ': ' + p.out());
  }, bin);
  // Only EEM_* names are taken from a .env: PORT there changes nothing (the refusal names the port).
  fs.writeFileSync(path.join(binDir, '.env'), 'PORT=10000\nEEM_ADMIN_TOKEN=\n');
  fs.rmSync(path.join(home, 'kit', '.env'));
  fs.writeFileSync(path.join(h5, '.env'), '# nothing\n');
  const rp = proc.start(['--dedicated', '--bind', '0.0.0.0', '--data', data], { EEM_HOME: h5 }, bin);
  assert.strictEqual(await rp.exited(15000), 2, 'refused without a token: ' + rp.out());
  assert.ok(/refusing to bind 0\.0\.0\.0:8090 /.test(rp.out()), 'PORT from a .env is not taken: ' + rp.out());

  // A file too short to be a token is replaced, not trusted.
  const h2 = path.join(home, 'h2');
  fs.mkdirSync(h2, { recursive: true });
  fs.writeFileSync(path.join(h2, 'admin.token'), 'short\n');
  await once(['--data', data], { EEM_HOME: h2 }, async (p, port) => {
    const t = fs.readFileSync(path.join(h2, 'admin.token'), 'utf8').trim();
    assert.ok(/^[0-9a-f]{48}$/.test(t) && /admin token created: /.test(p.out()), 'a too-short file is replaced: ' + p.out());
    assert.ok(!(await opens(port, 'short')) && await opens(port, t), 'and the new one is the token');
  });

  // Who is responsible for the token: a given one or a config file means none is made.
  const h3 = path.join(home, 'h3');
  await once(['--admin-token', 'abcdefghijklmnop', '--data', data], { EEM_HOME: h3 }, async (_p, port) => { assert.ok(await opens(port, 'abcdefghijklmnop'), '--admin-token'); });
  const cfg = path.join(home, 'x.json');
  fs.writeFileSync(cfg, JSON.stringify({ bind: '127.0.0.1', dataDir: 'data' }));
  await once(['--config', cfg], { EEM_HOME: h3 }, async () => { /* started */ });
  assert.ok(!fs.existsSync(h3), '--admin-token or a config file: nothing generated, not even the folder');
  fs.rmSync(home, { recursive: true, force: true });
}
async function main(): Promise<void> {
  testSetupEnv();
  await testServerProcess();
  await testRules();
  console.log('admin token: setup_env and .env.example, real server first/second start, .env and environment precedence, 4-character logs, .env parsing as applied, admin.token in each place, short file replaced, nothing made for a given token or config OK');
}
main().then(() => process.exit(0), (e) => { console.error('FAIL:', e && e.stack || e); process.exit(1); });
