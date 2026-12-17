'use strict';
// Which server the suite talks to. Default: the Rust server, the binary in EEM_SERVER_BIN, else
// server-rs/target/release/eem-server(.exe) (`node tests/run.ts` builds it when it is missing and hands
// every file a copy through EEM_SERVER_BIN). Each start runs that binary (EEM_SERVER_ARGS: extra leading
// arguments, split on spaces) on a free port, with its own data folder and its own EEM_HOME.
// What only the inside of the server can show is unit-tested in server-rs, not here.
//
// ServerOpts that have no command-line flag or environment variable go to the binary as JSON in
// EEM_SERVER_OPTS (test knobs: msgPerSec, msgBurst, pingMs, lockTtlMs, lockIdleMs, healMinMs,
// slowSocketBytes). With EEM_SHUTDOWN_ON_STDIN=1 the binary reads its stdin as a control channel:
// EOF asks for a graceful stop (a Windows child cannot be sent SIGTERM), and a `sweep` line runs the
// housekeeping at once and answers `[EEM] swept <n>`, which is what `sweep()` waits for.
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const http = require('http');
const childProcess = require('child_process');
const { scaled }: { scaled(ms: number): number } = require('./lib/deadline.ts');

const ROOT = path.resolve(__dirname, '..');
/** The default binary: what `cargo build --release` in server-rs writes. */
const DEFAULT_BIN = path.join(ROOT, 'server-rs', 'target', 'release', 'eem-server' + (process.platform === 'win32' ? '.exe' : ''));

/** The server binary, checked at first use so a file that never starts a server does not need it. */
function serverBin(): string {
  const bin = process.env.EEM_SERVER_BIN || DEFAULT_BIN;
  if (!fs.existsSync(bin)) {
    throw new Error('no server binary at ' + bin + ': run the suite through `node tests/run.ts` (it builds server-rs when the binary '
      + 'is missing), or `cargo build --release` in server-rs, or set EEM_SERVER_BIN');
  }
  return bin;
}

/** Leading arguments that run the server command line. */
function serverCommand(): { cmd: string; args: string[] } {
  return { cmd: serverBin(), args: (process.env.EEM_SERVER_ARGS || '').split(' ').filter(Boolean) };
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      const p = typeof a === 'object' && a ? a.port : 0;
      s.close(() => resolve(p));
    });
  });
}

function healthOk(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/v1/health', timeout: 1000 }, (res: import('http').IncomingMessage) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode === 200));
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

export interface Started {
  port: number;
  dataDir: string;
  /** Housekeeping now: the binary's `sweep` stdin command. */
  sweep(): Promise<void>;
  close(): Promise<void>;
  /** Console output of the binary so far. */
  out(): string;
}

const ENV_OPTS: Record<string, string> = {
  maxConnections: 'EEM_MAX_CONN', maxConnectionsPerIp: 'EEM_MAX_CONN_IP', maxSessions: 'EEM_MAX_SESSIONS',
  maxPlayersPerSession: 'EEM_MAX_PLAYERS', idleSessionMs: 'EEM_IDLE_MS'
};
const KNOBS = ['msgPerSec', 'msgBurst', 'pingMs', 'lockTtlMs', 'lockIdleMs', 'healMinMs', 'slowSocketBytes', 'moveDeadlineMs', 'sweepMs', 'commitMinGapMs', 'checkpointGapMs', 'checkpointEveryOps'];

/** Start a server with these ServerOpts. The binary always binds loopback. */
async function startServer(o: Record<string, any>): Promise<Started> {
  o = Object.assign({}, o || {});
  // No port asked for: port 0, and the port is the one the binary prints in its listening line. A
  // port picked here and bound later by the child could be taken in between by another file's
  // server, whose /v1/health would then answer for this one (tests/run.ts runs files in parallel).
  let port: number = o.port || 0;
  const dataDir = o.dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'eem-bin-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-bin-home-'));
  const { cmd, args } = serverCommand();
  const argv = args.concat(['--port', String(port), '--data', dataDir]);
  const env: Record<string, string | undefined> = Object.assign({}, process.env, { EEM_HOME: home, EEM_SHUTDOWN_ON_STDIN: '1' });
  for (const k of Object.keys(env)) if (/^EEM_/.test(k) && k !== 'EEM_HOME' && k !== 'EEM_SHUTDOWN_ON_STDIN' && k !== 'EEM_SERVER_BIN' && k !== 'EEM_SERVER_ARGS' && k !== 'EEM_LOG_LEVEL') delete env[k];
  // The suites play the tunnel the app starts: cf-* headers are believed only when the server was
  // told a cloudflared tunnel runs (EEM_TUNNEL). A test of the opposite passes env: { EEM_TUNNEL: '' }.
  env.EEM_TUNNEL = 'cloudflared';
  if (o.adminToken) env.EEM_ADMIN_TOKEN = o.adminToken;
  else argv.push('--dedicated'); // operator-managed and loopback: no admin.token is minted, /admin is loopback-only
  if (o.requirePassword) argv.push('--require-password');
  if (o.embedded) env.EEM_EMBEDDED = '1';
  // Extra environment for one start (docs/PROJECTS.md: EEM_LOOPBACK, EEM_PROJECT_ID, EEM_ADOPT_*).
  if (o.env && typeof o.env === 'object') for (const k of Object.keys(o.env)) env[k] = String(o.env[k]);
  for (const k of Object.keys(ENV_OPTS)) if (o[k] !== undefined) env[ENV_OPTS[k]] = String(o[k]);
  const knobs: Record<string, unknown> = {};
  for (const k of KNOBS) if (o[k] !== undefined) knobs[k] = o[k];
  env.EEM_SERVER_OPTS = JSON.stringify(knobs);
  const child = childProcess.spawn(cmd, argv, { cwd: ROOT, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d: Buffer) => { out += d.toString('utf8'); });
  child.stderr.on('data', (d: Buffer) => { out += d.toString('utf8'); });
  let exited = false;
  let swept = 0;
  const gone = new Promise<void>((r) => child.on('exit', () => { exited = true; r(); }));
  const t0 = Date.now();
  const startLimit = scaled(15000);
  const fail = (why: string): never => { try { child.kill(); } catch (_) { /* gone */ } throw new Error(why + ' (after ' + (Date.now() - t0) + ' ms): ' + out.slice(-2000)); };
  // The listening line comes once the child holds its port, so a fixed port another program holds
  // (the child exits on the bind error) is never mistaken for ours either.
  for (;;) {
    const m = /\[EEM\] listening on (\S+)/.exec(out);
    if (m) {
      const got = Number(m[1].slice(m[1].lastIndexOf(':') + 1)) || 0;
      if (port && got !== port) fail('server binary listens on ' + got + ', not on ' + port);
      port = got;
      break;
    }
    if (exited) fail('server binary exited before it listened');
    if (Date.now() - t0 > startLimit) fail('server binary printed no listening line');
    await new Promise((r) => setTimeout(r, 20));
  }
  while (!(await healthOk(port)) || exited) {
    if (exited) fail('server binary exited before it answered /v1/health on port ' + port);
    if (Date.now() - t0 > startLimit) fail('server binary did not answer /v1/health on port ' + port);
    await new Promise((r) => setTimeout(r, 50));
  }
  return {
    port, dataDir,
    sweep: () => new Promise<void>((resolve, reject) => {
      swept += 1;
      const want = '[EEM] swept ' + swept + '\n';
      const t0 = Date.now();
      const poll = () => {
        if (out.includes(want)) return resolve();
        if (exited || Date.now() - t0 > scaled(5000)) return reject(new Error('server binary did not answer a sweep: ' + out.slice(-500)));
        setTimeout(poll, 10);
      };
      child.stdin.write('sweep\n');
      poll();
    }),
    close: async () => {
      if (exited) return;
      try { child.stdin.end(); } catch (_) { /* closed */ }
      const hard = setTimeout(() => { try { child.kill(); } catch (_) { /* gone */ } }, scaled(5000));
      await gone;
      clearTimeout(hard);
      try { fs.rmSync(home, { recursive: true, force: true }); } catch (_) { /* busy */ }
    },
    out: () => out
  };
}

module.exports = { serverCommand, startServer, freePort, DEFAULT_BIN };
