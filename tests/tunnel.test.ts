'use strict';
// cloudflared tunnel + Windows Firewall helpers.
//
// No real binary is downloaded and no real tunnel is started: the downloader is a fake that writes bytes, the
// tunnel process is a tiny node script that prints a trycloudflare line. What is verified is everything the
// launcher decides: the pin, the hash checks (after the download AND before every spawn), the fixed argv, the
// refusals (no CSRF, foreign Origin), and that nothing a request carries reaches the downloader or the process.
process.env.EEM_MOD_SOURCES = 'none';
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const cp = require('child_process');
import type { IncomingMessage } from 'http';
const tunnelMod: {
  loadPin(files: string[]): { version: string; url: string; sha256: string; approxSizeMB: number } | null;
  hostAllowed(u: URL): boolean;
  TUNNEL_RE: RegExp;
} = require('../launcher/src/tunnel.ts');
const winfw: { judge(text: string, exe: string, port: number): string } = require('../launcher/src/winfw.ts');
interface Pin { version: string; url: string; sha256: string; approxSizeMB: number }
interface TunnelOpts { pin?: Pin | null; toolsDir?: string; extraDirs?: string[]; download?: (url: string, dest: string, maxBytes: number, onBytes: (n: number) => void) => Promise<void>; spawn?: (cmd: string, args: string[], o: Record<string, unknown>) => unknown; platform?: string; startTimeoutMs?: number }
const { createLauncher }: {
  createLauncher(opts?: { serverUrl?: string; armaPath?: string; dataDir?: string; eemHome?: string; modSources?: { launcherDir?: string | null }; tunnel?: TunnelOpts }): { httpServer: import('http').Server; csrfToken: string; stopTunnel(): boolean };
} = require('../launcher/src/index.ts');

type Reply = { status: number; body: string };
function rawReq(port: number, method: string, route: string, body: string | undefined, headers: Record<string, string>): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const h: Record<string, string> = Object.assign({}, headers);
    if (body !== undefined) h['Content-Length'] = String(Buffer.byteLength(body));
    const r = http.request({ host: '127.0.0.1', port, path: route, method, headers: h }, (res: IncomingMessage) => {
      let raw = '';
      res.on('data', (c: Buffer) => { raw += c.toString('utf8'); });
      res.on('end', () => resolve({ status: res.statusCode || 0, body: raw }));
    });
    r.on('error', reject);
    r.setTimeout(10000, () => { r.destroy(new Error('timeout')); });
    if (body !== undefined) r.write(body);
    r.end();
  });
}
const listen = (s: import('http').Server): Promise<number> => new Promise((resolve) => s.listen(0, '127.0.0.1', () => { const a = s.address(); resolve(typeof a === 'object' && a ? a.port : 0); }));
const close = (s: import('http').Server): Promise<void> => new Promise<void>((r) => s.close(() => r()));
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const sha = (b: Buffer): string => crypto.createHash('sha256').update(b).digest('hex');

async function test(): Promise<string> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-tun-'));
  const repo = path.resolve(__dirname, '..');

  // ---- the pin: ONE file, shared with the installer script ----------------------------------------------
  const real = tunnelMod.loadPin([path.join(repo, 'installer', 'bi', 'setup', 'cloudflared.json')]);
  assert.ok(real, 'the repository pin loads');
  assert.ok(real!.url === 'https://github.com/cloudflare/cloudflared/releases/download/' + real!.version + '/cloudflared-windows-amd64.exe', 'it is the official release URL for its version');
  assert.ok(/^[0-9a-f]{64}$/.test(real!.sha256), 'with a SHA-256');
  const ps1 = fs.readFileSync(path.join(repo, 'installer', 'bi', 'setup', 'get-cloudflared.ps1'), 'utf8');
  assert.ok(ps1.indexOf('cloudflared.json') >= 0 && !/[0-9a-f]{64}/i.test(ps1) && ps1.indexOf('releases/download/2') < 0, 'the installer script reads that file and pins nothing itself');
  const bad = path.join(root, 'bad.json');
  fs.writeFileSync(bad, JSON.stringify({ version: '1.2.3', url: 'https://evil.example/cloudflared.exe', sha256: 'a'.repeat(64) }));
  assert.strictEqual(tunnelMod.loadPin([bad]), null, 'a pin that is not an official release URL is refused');
  fs.writeFileSync(bad, JSON.stringify({ version: '1.2.3', url: 'https://github.com/cloudflare/cloudflared/releases/download/1.2.3/cloudflared-windows-amd64.exe', sha256: 'xyz' }));
  assert.strictEqual(tunnelMod.loadPin([bad]), null, 'nor one without a real SHA-256');

  // ---- redirects and the address regex ---------------------------------------------------------------------
  for (const u of ['https://github.com/x', 'https://objects.githubusercontent.com/x', 'https://release-assets.githubusercontent.com/x']) assert.ok(tunnelMod.hostAllowed(new URL(u)), 'allowed: ' + u);
  for (const u of ['http://github.com/x', 'https://github.com.evil.example/x', 'https://evilgithub.com/x', 'https://github.com:8443/x', 'https://user@github.com/x', 'https://raw.githubusercontent.com/x', 'https://127.0.0.1/x']) assert.ok(!tunnelMod.hostAllowed(new URL(u)), 'refused: ' + u);
  assert.ok(tunnelMod.TUNNEL_RE.test('|  https://quick-brown-fox.trycloudflare.com  |'), 'a quick-tunnel line matches');
  assert.ok(!tunnelMod.TUNNEL_RE.test('failed to request quick Tunnel: Post "https://api.trycloudflare.com/tunnel": dial'), 'the API host cloudflared mentions in errors does not');
  assert.ok(!tunnelMod.TUNNEL_RE.test('https://a-b.trycloudflare.com.evil.example'), 'nor a look-alike suffix');

  // ---- Windows Firewall: what the rule store says ----------------------------------------------------------
  const exe = 'C:\\Program Files\\EEM\\runtime\\node.exe';
  const rule = (kv: string): string => '    {A1B2C3}    REG_SZ    v2.31|' + kv + '|Name=EEM|\r\n';
  assert.strictEqual(winfw.judge(rule('Action=Allow|Active=TRUE|Dir=In|Protocol=6|Profile=Private|App=' + exe), exe, 8090), 'allowed', 'an inbound allow rule for the program');
  assert.strictEqual(winfw.judge(rule('Action=Block|Active=TRUE|Dir=In|Protocol=6|App=' + exe.toUpperCase()), exe, 8090), 'blocked', 'a block rule (after a Cancel), case-insensitive');
  assert.strictEqual(winfw.judge(rule('Action=Allow|Active=TRUE|Dir=In|Protocol=6|App=' + exe) + rule('Action=Block|Active=TRUE|Dir=In|Protocol=6|App=' + exe), exe, 8090), 'blocked', 'block wins');
  assert.strictEqual(winfw.judge(rule('Action=Allow|Active=TRUE|Dir=In|Protocol=6|App=C:\\other.exe'), exe, 8090), 'absent', 'a rule for another program is not ours');
  assert.strictEqual(winfw.judge(rule('Action=Block|Active=FALSE|Dir=In|Protocol=6|App=' + exe), exe, 8090), 'absent', 'a disabled rule does not count');
  assert.strictEqual(winfw.judge(rule('Action=Block|Active=TRUE|Dir=Out|Protocol=6|App=' + exe), exe, 8090), 'absent', 'an outbound rule does not count');
  assert.strictEqual(winfw.judge(rule('Action=Block|Active=TRUE|Dir=In|Protocol=17|App=' + exe), exe, 8090), 'absent', 'a UDP rule does not count');
  assert.strictEqual(winfw.judge(rule('Action=Allow|Active=TRUE|Dir=In|Protocol=6|LPort=8090'), exe, 8090), 'allowed', 'a port rule with no program counts');
  assert.strictEqual(winfw.judge('', exe, 8090), 'unknown', 'no output: unknown, never blocked');
  assert.strictEqual(winfw.judge('garbage', exe, 8090), 'unknown', 'unparsable output: unknown');

  // ---- the launcher end to end, with a fake downloader and a stub process ----------------------------------
  const good = Buffer.from('this is not cloudflared, it is a test file');
  const pin: Pin = { version: '2026.10.2', url: 'https://github.com/cloudflare/cloudflared/releases/download/2026.10.2/cloudflared-windows-amd64.exe', sha256: sha(good), approxSizeMB: 1 };
  let payload: Buffer = Buffer.from('tampered');
  const fetched: string[] = [];
  const download = async (url: string, dest: string, _max: number, onBytes: (n: number) => void): Promise<void> => { fetched.push(url); fs.writeFileSync(dest, payload); onBytes(payload.length); };

  const stub = path.join(root, 'stub-tunnel.cjs');
  fs.writeFileSync(stub, [
    "const mode = process.env.EEM_STUB_MODE || 'up';",
    "console.error('2026-11-11T00:00:00Z INF Requesting new quick Tunnel on trycloudflare.com...');",
    "console.error('2026-11-11T00:00:01Z ERR failed to dial https://api.trycloudflare.com/tunnel (retrying)');",
    "if (mode === 'crash') { console.error('ERR no route to the internet'); process.exit(1); }",
    "console.error('2026-11-11T00:00:02Z INF |  https://quick-brown-fox-demo.trycloudflare.com  |');",
    'setInterval(() => {}, 1000);'
  ].join('\n'));
  const spawns: { cmd: string; args: string[]; opts: Record<string, unknown> }[] = [];
  const kids: import('child_process').ChildProcess[] = [];
  let stubMode = 'up';
  const spawnStub = (cmd: string, args: string[], opts: Record<string, unknown>): unknown => {
    spawns.push({ cmd, args, opts });
    const c = cp.spawn(process.execPath, [stub], { stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, { EEM_STUB_MODE: stubMode }), windowsHide: true });
    kids.push(c);
    return c;
  };

  // a server that answers like EEM: /health, and /v1/info with requirePassword false
  let pwRequired = false;
  let authOn = true;
  const eem = http.createServer((req: IncomingMessage, res: import('http').ServerResponse) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/health') { res.end('{"ok":true}'); return; }
    if (req.url === '/v1/info') { res.end(JSON.stringify({ ok: true, v: 1, serverVersion: 'test', requirePassword: pwRequired, auth: authOn, sessions: 0, uptimeSec: 1, mode: 'lan' })); return; }
    res.statusCode = 404; res.end('{}');
  });
  const eemPort = await listen(eem);
  const toolsDir = path.join(root, 'tools');
  const l = createLauncher({ serverUrl: 'http://127.0.0.1:' + eemPort, armaPath: '', dataDir: path.join(root, 'data'), eemHome: root, modSources: { launcherDir: null },
    tunnel: { pin, toolsDir, extraDirs: [], download, spawn: spawnStub, platform: 'win32', startTimeoutMs: 8000 } });
  const port = await listen(l.httpServer);
  const csrf = l.csrfToken;
  const post = (route: string, body: unknown, extra?: Record<string, string>): Promise<Reply> =>
    rawReq(port, 'POST', route, JSON.stringify(body), Object.assign({ 'Content-Type': 'application/json', 'x-eem-csrf': csrf }, extra || {}));
  const status = async (): Promise<Record<string, unknown>> => JSON.parse((await rawReq(port, 'GET', '/api/tunnel/status', undefined, {})).body) as Record<string, unknown>;
  const settle = async (): Promise<Record<string, unknown>> => { for (let i = 0; i < 100; i++) { const s = await status(); if (!s.downloading) return s; await sleep(50); } throw new Error('download never settled'); };

  let st = await status();
  assert.strictEqual(st.supported, true, 'supported on Windows with a pin');
  assert.strictEqual(st.installed, 'none', 'nothing installed yet');
  assert.strictEqual(st.version, pin.version, 'the pinned version is shown');
  assert.ok(/official Cloudflare GitHub release/.test(String(st.source)), 'with its source');
  assert.strictEqual(st.state, 'stopped', 'and no tunnel');

  // refusals: no token, wrong origin, wrong content type
  for (const route of ['/api/tunnel/download', '/api/tunnel/start', '/api/tunnel/stop']) {
    const a = await rawReq(port, 'POST', route, '{}', { 'Content-Type': 'application/json' });
    assert.strictEqual(a.status, 403, route + ' needs the CSRF token, got ' + a.status);
    const b = await post(route, {}, { Origin: 'http://evil.example' });
    assert.strictEqual(b.status, 403, route + ' refuses a foreign Origin, got ' + b.status);
    const c = await rawReq(port, 'POST', route, '{}', { 'Content-Type': 'text/plain', 'x-eem-csrf': csrf });
    assert.ok(c.status === 415 || c.status === 403, route + ' refuses a non-JSON body, got ' + c.status);
    const d = await rawReq(port, 'GET', route, undefined, {});
    assert.ok(d.status === 404 || d.status === 405, route + ' is not a GET route, got ' + d.status);
  }
  assert.strictEqual(fetched.length, 0, 'nothing was downloaded by any refused request');
  assert.strictEqual(spawns.length, 0, 'nothing was started');

  // start before installing
  const early = await post('/api/tunnel/start', {});
  assert.ok(early.status === 502 && (JSON.parse(early.body) as { error: string }).error === 'not-installed', 'start without cloudflared says so: ' + early.body);

  // a download that does not hash to the pin is thrown away
  const dlBad = await post('/api/tunnel/download', {});
  assert.strictEqual(dlBad.status, 200, 'the download starts');
  st = await settle();
  assert.strictEqual(st.downloadError, 'hash-mismatch', 'a wrong hash is reported');
  assert.strictEqual(st.installed, 'none', 'and nothing is installed');
  assert.deepStrictEqual(fs.readdirSync(toolsDir), [], 'the temporary file is gone, no cloudflared.exe either');

  // the real download: the URL is the pin, never the request's
  payload = good;
  const dl = await post('/api/tunnel/download', { url: 'http://evil.example/x.exe', path: 'C:\\Windows\\evil.exe', sha256: 'a'.repeat(64) });
  assert.strictEqual(dl.status, 200, 'the download starts');
  st = await settle();
  assert.strictEqual(st.installed, 'ok', 'installed and verified, got ' + JSON.stringify(st));
  assert.strictEqual(st.installedVersion, pin.version, 'with its version');
  assert.deepStrictEqual(fetched, [pin.url, pin.url], 'both downloads used the pinned URL, ignoring the body');
  assert.deepStrictEqual(fs.readdirSync(toolsDir), ['cloudflared.exe'], 'atomically renamed into place, no .part left');

  // a token-less server is never put on the internet (a tunnel reaches it from 127.0.0.1: CWE-306)
  authOn = false;
  const noTok = await post('/api/tunnel/start', {});
  assert.strictEqual(noTok.status, 409, 'start is refused for a server with no admin token, got ' + noTok.status + ' ' + noTok.body);
  assert.strictEqual((JSON.parse(noTok.body) as { error: string }).error, 'server-no-admin-token', 'with its own error code');
  assert.strictEqual(spawns.length, 0, 'and nothing was started');
  authOn = true;

  // start: fixed argv, the port of the local server, no shell, no window
  const go = await post('/api/tunnel/start', { port: 1, args: ['--evil'], url: 'http://evil.example', exe: 'C:\\evil.exe' });
  assert.strictEqual(go.status, 200, 'the tunnel starts, got ' + go.body);
  assert.strictEqual(spawns.length, 1, 'one process');
  assert.strictEqual(spawns[0].cmd, path.join(toolsDir, 'cloudflared.exe'), 'it is the verified file');
  assert.deepStrictEqual(spawns[0].args, ['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:' + eemPort], 'the argv is fixed and the port is the local server\'s');
  assert.strictEqual(spawns[0].opts.shell, false, 'no shell');
  assert.strictEqual(spawns[0].opts.windowsHide, true, 'no window');
  const up = (JSON.parse(go.body) as { tunnel: Record<string, unknown> }).tunnel;
  assert.strictEqual(up.address, 'wss://quick-brown-fox-demo.trycloudflare.com', 'the wss address, not the API host');
  assert.strictEqual(up.state, 'up', 'up');
  assert.ok(Array.isArray(up.warnings) && (up.warnings as string[]).some((w) => /^no-password/.test(w)), 'a server that needs no session password is flagged');
  pwRequired = true;
  assert.deepStrictEqual((await status()).warnings, [], 'and the warning goes away when passwords are required');

  // one at a time
  const again = await post('/api/tunnel/start', {});
  assert.ok(again.status === 502 && (JSON.parse(again.body) as { error: string }).error === 'tunnel-running', 'a second start is refused');
  assert.strictEqual(spawns.length, 1, 'no second process');
  const dlWhile = await post('/api/tunnel/download', {});
  assert.strictEqual(dlWhile.status, 409, 'no download while the tunnel runs (the exe is in use)');

  // stop
  const stopped = JSON.parse((await post('/api/tunnel/stop', {})).body) as { tunnel: Record<string, unknown> };
  assert.strictEqual(stopped.tunnel.state, 'stopped', 'stopped');
  assert.strictEqual(stopped.tunnel.address, '', 'the address is forgotten');
  await sleep(300);
  assert.ok(kids[0].killed || kids[0].exitCode !== null || kids[0].signalCode !== null, 'the process was killed');

  // the hash is checked again before every spawn
  fs.writeFileSync(path.join(toolsDir, 'cloudflared.exe'), 'swapped after the download');
  const swapped = await post('/api/tunnel/start', {});
  assert.ok(swapped.status === 502 && (JSON.parse(swapped.body) as { error: string }).error === 'hash-mismatch', 'a swapped file is not run: ' + swapped.body);
  assert.strictEqual(spawns.length, 1, 'no process for it');
  assert.strictEqual((await status()).installed, 'mismatch', 'and the status says so');
  fs.writeFileSync(path.join(toolsDir, 'cloudflared.exe'), good);

  // a crash: back to stopped with the last stderr line
  stubMode = 'crash';
  const crash = await post('/api/tunnel/start', {});
  assert.strictEqual(crash.status, 502, 'a tunnel that dies at once is an error');
  const cb = JSON.parse(crash.body) as { error: string; detail: string; tunnel: { state: string; lastError: string } };
  assert.strictEqual(cb.error, 'tunnel-exited', 'reported as exited');
  assert.ok(/no route to the internet/.test(cb.detail), 'with its last line: ' + cb.detail);
  assert.strictEqual(cb.tunnel.state, 'stopped', 'status back to stopped');

  // quitting the launcher takes the tunnel along
  stubMode = 'up';
  assert.strictEqual((await post('/api/tunnel/start', {})).status, 200, 'started again');
  const last = kids[kids.length - 1];
  await close(l.httpServer);
  await sleep(300);
  assert.ok(last.killed || last.exitCode !== null || last.signalCode !== null, 'closing the launcher killed the tunnel');

  // not available off Windows, and refused without a pin
  const l2 = createLauncher({ serverUrl: 'http://127.0.0.1:' + eemPort, armaPath: '', dataDir: path.join(root, 'data2'), eemHome: root, modSources: { launcherDir: null },
    tunnel: { pin: null, toolsDir, extraDirs: [], download, spawn: spawnStub, platform: 'win32' } });
  const p2 = await listen(l2.httpServer);
  const s2 = JSON.parse((await rawReq(p2, 'GET', '/api/tunnel/status', undefined, {})).body) as { supported: boolean };
  assert.strictEqual(s2.supported, false, 'without a valid pin the tunnel is unavailable');
  const g2 = await rawReq(p2, 'POST', '/api/tunnel/start', '{}', { 'Content-Type': 'application/json', 'x-eem-csrf': l2.csrfToken });
  assert.strictEqual(g2.status, 502, 'and does not start');
  await close(l2.httpServer);

  for (const k of kids) { try { k.kill(); } catch (_) { /* gone */ } }
  await close(eem);
  fs.rmSync(root, { recursive: true, force: true });
  return 'tunnel: pin shared with the installer, hash checked after download and before every spawn, fixed argv, address parsed strictly, one at a time, CSRF/Origin gates, request bodies ignored, killed on quit; firewall rule judge OK';
}

module.exports = { test };
