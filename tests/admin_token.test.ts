'use strict';
// Where the admin token lives. Self-contained (child process): it spawns its OWN servers.
//   1. the .env parser and the precedence of the places a value can come from
//   2. the generated token file: location in each mode, permissions, reuse, never logged in full
//   3. a real server process: generates on first start, reads on the second, honours .env and
//      the environment, prints 4 characters only
//   4. the launcher: state / generate / copy / open-folder endpoints, and the token it hands to
//      the server it starts
process.env.EEM_MOD_SOURCES = 'none';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn } = require('child_process');
import type { IncomingMessage } from 'http';

const envfile: {
  parseEnv(t: string): Record<string, string>;
  appDir(env: Record<string, string | undefined>, home: string): string;
  tokenFilePath(env: Record<string, string | undefined>, home: string): string;
  maskToken(t: string): string;
  envFileCandidates(env: Record<string, string | undefined>, home: string, exeDir: string, serverDir: string): string[];
  loadEnvFiles(env: Record<string, string | undefined>, files: string[]): string[];
  ensureTokenFile(env: Record<string, string | undefined>, home: string): { token: string; source: string; file: string };
  readTokenFile(env: Record<string, string | undefined>, home: string): string;
  regenerateTokenFile(env: Record<string, string | undefined>, home: string): { token: string; source: string; file: string };
  prepareServerEnv(argv: string[], env: Record<string, string | undefined>, home: string, exeDir: string, serverDir: string): { files: string[]; given: boolean; token?: { token: string; source: string } };
} = require('../server/src/envfile.ts');
const { createLauncher }: {
  createLauncher(o: Record<string, unknown>): { httpServer: import('http').Server; config: { adminToken: string }; csrfToken: string };
} = require('../launcher/src/index.ts');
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
  const child = spawn(process.execPath, ['server/src/index.ts', '--port', String(port)].concat(args || []), { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: clean });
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
function lreq(port: number, csrf: string, method: string, route: string, body?: unknown): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? '' : JSON.stringify(body);
    const h: Record<string, string | number> = {};
    if (method !== 'GET') { h['Content-Type'] = 'application/json'; h['x-eem-csrf'] = csrf; h['Content-Length'] = Buffer.byteLength(data); }
    const r = http.request({ host: '127.0.0.1', port, path: route, method, headers: h }, (res: IncomingMessage) => {
      let raw = '';
      res.on('data', (c: Buffer) => { raw += c.toString('utf8'); });
      res.on('end', () => resolve({ status: res.statusCode || 0, body: raw }));
    });
    r.on('error', reject);
    if (method !== 'GET') r.write(data);
    r.end();
  });
}

function testParse(): void {
  const kv = envfile.parseEnv('\uFEFF# comment\r\nEEM_ADMIN_TOKEN=abc123abc123abc\r\n\r\nexport EEM_PORT = 9000\nEEM_A="quoted # not a comment"\nEEM_B=\'single\'\nEEM_C=plain # trailing comment\nBAD LINE\n=novalue\nEEM_EMPTY=\n');
  assert.strictEqual(kv.EEM_ADMIN_TOKEN, 'abc123abc123abc', 'BOM and CRLF are tolerated');
  assert.strictEqual(kv.EEM_PORT, '9000', 'export prefix and spaces around =');
  assert.strictEqual(kv.EEM_A, 'quoted # not a comment', 'double quotes keep the # inside');
  assert.strictEqual(kv.EEM_B, 'single', 'single quotes');
  assert.strictEqual(kv.EEM_C, 'plain', 'an inline comment after whitespace is dropped');
  assert.strictEqual(kv.EEM_EMPTY, '', 'an empty value is kept as empty');
  assert.ok(!('BAD LINE' in kv) && !('' in kv), 'garbage lines are ignored');
  assert.deepStrictEqual(envfile.parseEnv(''), {}, 'empty text');
}

function testPrecedence(): void {
  const d = tmp('prec');
  const f1 = path.join(d, 'one.env');
  const f2 = path.join(d, 'two.env');
  fs.writeFileSync(f1, 'EEM_ADMIN_TOKEN=from_first_file_1\nEEM_PORT=7001\nNOT_EEM=x\n');
  fs.writeFileSync(f2, 'EEM_ADMIN_TOKEN=from_second_file\nEEM_LOG_LEVEL=debug\nEEM_RETENTION_DAYS=\n');
  const env: Record<string, string | undefined> = { EEM_PORT: '9999' };
  const used = envfile.loadEnvFiles(env, [path.join(d, 'missing.env'), f1, f2]);
  assert.deepStrictEqual(used, [f1, f2], 'only the files that exist are read, in order');
  assert.strictEqual(env.EEM_PORT, '9999', 'a real environment variable beats a file');
  assert.strictEqual(env.EEM_ADMIN_TOKEN, 'from_first_file_1', 'an earlier file beats a later one');
  assert.strictEqual(env.EEM_LOG_LEVEL, 'debug', 'later files still fill the gaps');
  assert.ok(env.NOT_EEM === undefined, 'only EEM_* names are taken');
  assert.ok(env.EEM_RETENTION_DAYS === undefined, 'an empty value does not set anything');
  const c = envfile.envFileCandidates({ LOCALAPPDATA: 'C:\\U\\AppData\\Local' }, 'C:\\U', '/exe', '/repo/server/src');
  assert.ok(c.length >= 3 && new Set(c).size === c.length, 'candidates are distinct');
  assert.ok(c[0].endsWith('.env') && c[0].replace(/\\/g, '/').indexOf('/exe/') >= 0, 'next to the exe first');
  assert.ok(c.some((p) => /EEM[\\/]\.env$/.test(p)), 'and the EEM folder last');
  fs.rmSync(d, { recursive: true, force: true });
}

function testTokenFile(): void {
  // location in each mode
  assert.strictEqual(envfile.tokenFilePath({ LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }, 'C:\\Users\\me'), path.join('C:\\Users\\me\\AppData\\Local', 'EEM', 'admin.token'), 'Windows: %LOCALAPPDATA%\\EEM\\admin.token');
  assert.strictEqual(envfile.tokenFilePath({}, '/home/me'), path.join('/home/me', '.config', 'eem', 'admin.token'), 'Linux: ~/.config/eem/admin.token');
  assert.strictEqual(envfile.tokenFilePath({ XDG_CONFIG_HOME: '/x/cfg' }, '/home/me'), path.join('/x/cfg', 'eem', 'admin.token'), 'XDG_CONFIG_HOME is honoured');
  assert.strictEqual(envfile.tokenFilePath({ EEM_HOME: '/srv/eem', LOCALAPPDATA: 'C:\\L' }, '/h'), path.join('/srv/eem', 'admin.token'), 'EEM_HOME moves it');

  const home = tmp('file');
  const env = { EEM_HOME: path.join(home, 'nested', 'EEM') };
  assert.strictEqual(envfile.readTokenFile(env, home), '', 'nothing to read yet');
  const a = envfile.ensureTokenFile(env, home);
  assert.strictEqual(a.source, 'created', 'first call creates');
  assert.strictEqual(a.file, path.join(env.EEM_HOME, 'admin.token'), 'in the EEM folder');
  assert.ok(/^[0-9a-f]{48}$/.test(a.token), 'a random 48-hex token');
  assert.strictEqual(fs.readFileSync(a.file, 'utf8').trim(), a.token, 'the file holds it');
  if (!isWin) {
    assert.strictEqual(fs.statSync(a.file).mode & 0o777, 0o600, 'file mode 600');
    assert.strictEqual(fs.statSync(path.dirname(a.file)).mode & 0o777, 0o700, 'folder mode 700');
  }
  const b = envfile.ensureTokenFile(env, home);
  assert.deepStrictEqual([b.source, b.token], ['file', a.token], 'second call reuses the same token');
  fs.writeFileSync(a.file, 'short\n');
  const c = envfile.ensureTokenFile(env, home);
  assert.ok(c.source === 'created' && c.token !== a.token && c.token.length >= 12, 'a too-short file is replaced');
  const r = envfile.regenerateTokenFile(env, home);
  assert.ok(r.token !== c.token && envfile.readTokenFile(env, home) === r.token, 'regenerate writes a new token');
  if (!isWin) assert.strictEqual(fs.statSync(r.file).mode & 0o777, 0o600, 'regenerated file is still mode 600');

  assert.strictEqual(envfile.maskToken(r.token), r.token.slice(0, 4) + '\u2026', 'masked: 4 characters');
  assert.ok(envfile.maskToken(r.token).length === 5, 'and an ellipsis, nothing more');
  assert.strictEqual(envfile.maskToken(''), '(none)', 'masking nothing');

  // prepareServerEnv: who is responsible for the token
  const e1: Record<string, string | undefined> = { EEM_HOME: path.join(home, 'p1') };
  const p1 = envfile.prepareServerEnv([], e1, home, path.join(home, 'noexe'), path.join(home, 'noserver'));
  assert.ok(p1.token && p1.token.source === 'created' && e1.EEM_ADMIN_TOKEN === p1.token.token, 'nothing set: created and exported');
  const e2: Record<string, string | undefined> = { EEM_HOME: path.join(home, 'p2'), EEM_ADMIN_TOKEN: 'given_by_the_operator' };
  const p2 = envfile.prepareServerEnv([], e2, home, home, home);
  assert.ok(p2.given && !p2.token && !fs.existsSync(path.join(home, 'p2', 'admin.token')), 'EEM_ADMIN_TOKEN given: no file is made');
  const e3: Record<string, string | undefined> = { EEM_HOME: path.join(home, 'p3') };
  const p3 = envfile.prepareServerEnv(['--config', 'x.json'], e3, home, home, home);
  assert.ok(!p3.token && !fs.existsSync(path.join(home, 'p3')), 'a config file is responsible for the token: nothing generated');
  const e4: Record<string, string | undefined> = { EEM_HOME: path.join(home, 'p4') };
  assert.ok(!envfile.prepareServerEnv(['--admin-token', 'abcdefghijklmnop'], e4, home, home, home).token, '--admin-token given: nothing generated');
  fs.rmSync(home, { recursive: true, force: true });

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
  assert.ok(token.length >= 12, 'a usable token');
  const out1 = srv.out();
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
  assert.ok(!fs.existsSync(path.join(home3, 'admin.token')), 'a token from .env means no admin.token is created');
  assert.ok(srv.out().indexOf('settings read from ' + path.join(home3, '.env')) >= 0, 'it says which .env it read: ' + srv.out());
  assert.ok(srv.out().indexOf('admin token: ' + envToken.slice(0, 4)) >= 0 && srv.out().indexOf(envToken) < 0, 'prints 4 characters only: ' + srv.out());
  await stop(srv.child);

  // 4. the environment beats the .env
  const port4 = await freePort();
  const envWins = 'fromenvvar_' + 'k1j2h3g4f5d6';
  srv = startServer(port4, { EEM_HOME: home3, EEM_ADMIN_TOKEN: envWins }, ['--data', dataDir]);
  await waitListening(port4, 20000);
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

async function testLauncher(): Promise<void> {
  const home = tmp('lch');
  const tokDir = path.join(home, 'EEM');
  const opened: string[] = [];
  const copied: string[] = [];
  const spawned: { env: Record<string, string> }[] = [];
  const l = createLauncher({
    port: 0, serverUrl: 'http://127.0.0.1:1', dataDir: path.join(home, 'data'), adminTokenDir: tokDir,
    openPath: (t: string) => { opened.push(t); }, copyText: (t: string) => { copied.push(t); return true; }, lanReadyMs: 3000, lanSettleMs: 50,
    netInterfaces: () => ({}), isArmaRunning: () => false,
    spawn: (_c: string, _a: string[], o: { env: Record<string, string> }) => { spawned.push({ env: o.env }); return { pid: 1, unref() { /* recorder */ }, kill() { /* recorder */ }, on() { /* recorder */ } }; }
  });
  await new Promise<void>((r) => l.httpServer.listen(0, '127.0.0.1', () => r()));
  const port = (l.httpServer.address() as { port: number }).port;
  const csrf = l.csrfToken;
  try {
    const s0 = JSON.parse((await lreq(port, csrf, 'GET', '/api/admin-token')).body) as { set: boolean; preview: string; file: string; dir: string; source: string };
    assert.strictEqual(s0.set, false, 'no token yet');
    assert.strictEqual(s0.file, path.join(tokDir, 'admin.token'), 'it says where the token will live');
    assert.strictEqual(s0.dir, tokDir, 'and the folder');
    assert.strictEqual((await lreq(port, csrf, 'POST', '/api/admin-token/copy', {})).status, 404, 'nothing to copy');
    assert.strictEqual((await lreq(port, 'wrong', 'POST', '/api/admin-token/generate', {})).status, 403, 'generate needs the CSRF token');

    const g = await lreq(port, csrf, 'POST', '/api/admin-token/generate', {});
    assert.strictEqual(g.status, 200, 'generate: ' + g.body);
    const gj = JSON.parse(g.body) as { set: boolean; preview: string; source: string; generated: boolean };
    const file = path.join(tokDir, 'admin.token');
    const token = fs.readFileSync(file, 'utf8').trim();
    assert.ok(gj.set && gj.generated && gj.source === 'file' && gj.preview === token.slice(0, 4) + '\u2026', 'now set, 4 characters shown: ' + g.body);
    assert.ok(g.body.indexOf(token) < 0, 'the full token is not in the response');
    assert.strictEqual(l.config.adminToken, token, 'the launcher uses it');
    if (!isWin) assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600, 'token file mode 600');
    assert.ok((await lreq(port, csrf, 'GET', '/api/config')).body.indexOf('"adminTokenSet":true') >= 0, '/api/config says it is set');

    const cp = await lreq(port, csrf, 'POST', '/api/admin-token/copy', {});
    assert.strictEqual(cp.status, 200, 'copy ok');
    assert.deepStrictEqual(copied, [token], 'the launcher put the token on the clipboard');
    assert.ok(cp.body.indexOf(token) < 0, 'and did not send it to the page');

    const op = await lreq(port, csrf, 'POST', '/api/open', { target: 'admin' });
    assert.strictEqual(op.status, 200, 'open folder: ' + op.body);
    assert.deepStrictEqual(opened, [tokDir], 'opens the EEM folder');

    const g2 = JSON.parse((await lreq(port, csrf, 'POST', '/api/admin-token/generate', {})).body) as { preview: string };
    assert.notStrictEqual(fs.readFileSync(file, 'utf8').trim(), token, 'generating again replaces it');
    assert.ok(g2.preview.length === 5, 'still only a preview');

    // the server the launcher starts gets that token, in the environment and never on argv
    const tok2 = fs.readFileSync(file, 'utf8').trim();
    const lr = await lreq(port, csrf, 'POST', '/api/settings', { netMode: 'lan', lanPort: 8099 });
    void lr; // the fake child never listens: the start may report failure, the spawn is what counts
    assert.ok(spawned.length >= 1, 'the launcher started its server');
    const sp = spawned[spawned.length - 1];
    assert.strictEqual(sp.env.EEM_ADMIN_TOKEN, tok2, 'EEM_ADMIN_TOKEN in the child environment is the saved token');
  } finally {
    await new Promise<void>((r) => l.httpServer.close(() => r()));
  }

  // a launcher started with a token file already there reads it (and a .env next to it)
  const l2 = createLauncher({ port: 0, serverUrl: 'http://127.0.0.1:1', dataDir: path.join(home, 'data2'), adminTokenDir: tokDir });
  assert.strictEqual(l2.config.adminToken, fs.readFileSync(path.join(tokDir, 'admin.token'), 'utf8').trim(), 'a new launcher picks up admin.token');
  l2.httpServer.close();
  const tok3 = path.join(home, 'EEM3');
  fs.mkdirSync(tok3, { recursive: true });
  fs.writeFileSync(path.join(tok3, '.env'), 'EEM_ADMIN_TOKEN=launcher_dotenv_token_1\n');
  const l3 = createLauncher({ port: 0, serverUrl: 'http://127.0.0.1:1', dataDir: path.join(home, 'data3'), adminTokenDir: tok3 });
  assert.strictEqual(l3.config.adminToken, 'launcher_dotenv_token_1', 'and a .env in the EEM folder');
  l3.httpServer.close();
  const l4 = createLauncher({ port: 0, serverUrl: 'http://127.0.0.1:1', dataDir: path.join(home, 'data4'), adminTokenDir: path.join(home, 'none'), adminToken: 'explicit_option_token' });
  assert.strictEqual(l4.config.adminToken, 'explicit_option_token', 'an explicit option wins');
  l4.httpServer.close();
  fs.rmSync(home, { recursive: true, force: true });
}

async function main(): Promise<void> {
  testParse();
  testPrecedence();
  testTokenFile();
  await testServerProcess();
  await testLauncher();
  console.log('admin token: .env parser and precedence, admin.token location/permissions/reuse, 4-character logs, real server first/second start, launcher state/generate/copy/open and token handed to its server OK');
}
main().then(() => process.exit(0), (e) => { console.error('FAIL:', e && e.stack || e); process.exit(1); });
