'use strict';
// EEM server entry point:
//   node server/src/index.ts [--port 8090] [--data DIR] [--admin-token T]
//   node server/src/index.ts --host        LAN/p2p: binds 0.0.0.0, token mandatory, prints addresses
//   node server/src/index.ts --bind ADDR   explicit bind (default 127.0.0.1; a non-loopback bind mints an admin token)
//   --require-password                     refuse session.create without a password
//   --config FILE | EEM_CONFIG=FILE        dedicated server: JSON config (see docs/HOSTING.md);
//                                          a non-loopback bind without an admin token is REFUSED
//   --dedicated                            same refusal rule without a config file
//   --public | EEM_PUBLIC=1                shared public server (docs/HOSTING.md): binds 0.0.0.0 by default, an admin
//                                          token is mandatory whatever the bind (a TLS proxy reaches us over loopback);
//                                          the port comes from EEM_PORT, else the platform's PORT, else 8090
//   --max-clients N --max-sessions N --retention-days N   override the config file
// --data defaults to a per-user directory (%LOCALAPPDATA%/EEM/server) so logs persist.
const { createServer }: {
  createServer(opts?: ServerOpts): {
    httpServer: import('http').Server;
    sessions: { sessions: Map<string, unknown> };
    close(): Promise<void>;
  };
} = require('./server.ts');
const lan: {
  lanAddresses(): string[];
  shareAddresses(cfg: LaunchConfig, addrs: string[]): string[];
} = require('./lan.ts');
const dedicated: {
  ConfigError: new (m: string) => Error;
  resolveDedicated(argv: string[], env: Record<string, string | undefined>, home: string): DedicatedConfig;
  pruneSessions(dir: string, days: number, now: number, keep?: Set<string>): string[];
  installInfo(s: import('http').Server, getInfo: () => Record<string, unknown>): void;
} = require('./config.ts');
import type { ServerOpts } from './server.ts';
import type { LaunchConfig } from './types.ts';
import type { DedicatedConfig } from './config.ts';

const envfile: {
  prepareServerEnv(argv: string[], env: Record<string, string | undefined>, home: string, exeDir: string, serverDir: string): {
    files: string[]; given: boolean; token?: { token: string; source: string; file: string };
  };
  maskToken(t: string): string;
} = require('./envfile.ts');

// `.env` files and the per-user admin.token (see docs/HOSTING.md): before anything reads the environment.
function exeFolder(): string {
  // Next to EEM.exe only for a single executable; from source it would be the folder of node itself.
  try { if (require('node:sea').isSea() === true) return require('node:path').dirname(process.execPath); } catch (_) { /* not a single executable */ }
  return __dirname;
}
const prep = envfile.prepareServerEnv(process.argv.slice(2), process.env, require('node:os').homedir(), exeFolder(), __dirname);
let cfg: DedicatedConfig;
try {
  cfg = dedicated.resolveDedicated(process.argv.slice(2), process.env, require('node:os').homedir());
} catch (e) {
  if (e instanceof dedicated.ConfigError) {
    console.error('[EEM] ' + e.message);
    process.exit(2);
  }
  throw e;
}
// The server reads its log level from the environment when it starts.
if (cfg.logLevel) process.env.EEM_LOG_LEVEL = cfg.logLevel;

const startedAt = Date.now();
const opts: ServerOpts = { port: cfg.port, dataDir: cfg.dataDir, adminToken: cfg.adminToken, mode: cfg.mode, requirePassword: cfg.requirePassword, embedded: process.env.EEM_EMBEDDED === '1' };
if (cfg.maxClients > 0) opts.maxConnections = cfg.maxClients;
if (cfg.maxSessions > 0) opts.maxSessions = cfg.maxSessions;
if (cfg.maxPlayersPerSession > 0) opts.maxPlayersPerSession = Math.min(256, cfg.maxPlayersPerSession);
const srv = createServer(opts);
const httpServer = srv.httpServer;

// Reported by /v1/info. The server version is read once from its own /health.
let serverVersion = '';
dedicated.installInfo(httpServer, () => ({
  ok: true,
  v: 1,
  serverVersion: serverVersion || 'unknown',
  uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
  startedAt: new Date(startedAt).toISOString(),
  sessions: srv.sessions.sessions.size,
  mode: cfg.mode,
  auth: cfg.adminToken !== '',
  requirePassword: !!cfg.requirePassword,
  maxSessions: cfg.maxSessions || null,
  maxClients: cfg.maxClients || null
}));

function readServerVersion(): void {
  const http = require('node:http');
  const req = http.get({ host: cfg.bind === '0.0.0.0' || cfg.bind === '::' ? '127.0.0.1' : cfg.bind, port: cfg.port, path: '/health', timeout: 2000 }, (r: import('http').IncomingMessage) => {
    let d = '';
    r.on('data', (c: Buffer) => { d += c; });
    r.on('end', () => { try { const j = JSON.parse(d); if (typeof j.serverVersion === 'string') serverVersion = j.serverVersion; } catch (_) { /* keep unknown */ } });
  });
  req.on('error', () => { /* keep unknown */ });
  req.on('timeout', () => { req.destroy(); });
}

function prune(): void {
  if (!(cfg.retentionDays > 0)) return;
  const gone = dedicated.pruneSessions(cfg.dataDir, cfg.retentionDays, Date.now(), new Set(Array.from(srv.sessions.sessions.keys())));
  if (gone.length) console.log('[EEM] retention: removed ' + gone.length + ' session(s) idle for more than ' + cfg.retentionDays + ' day(s)');
}

httpServer.on('error', (e: NodeJS.ErrnoException) => {
  console.error('[EEM] cannot listen on ' + cfg.bind + ':' + cfg.port + ': ' + (e && e.code ? e.code + ' ' : '') + (e && e.message ? e.message : String(e)));
  process.exit(1);
});
httpServer.listen(cfg.port, cfg.bind, () => {
  console.log(`[EEM] listening on ${cfg.bind}:${cfg.port} mode=${cfg.mode} (ws + http fallback)`);
  console.log(`[EEM] data/log dir: ${cfg.dataDir}`);
  if (cfg.configPath) console.log('[EEM] config: ' + cfg.configPath);
  for (const w of cfg.warnings) console.warn('[EEM] ' + w);
  if (cfg.public) console.log('[EEM] public mode: put a TLS proxy in front (wss://your-host on 443); players join with that address. See docs/HOSTING.md');
  if (cfg.mode !== 'local') {
    for (const a of lan.shareAddresses(cfg, lan.lanAddresses())) console.log(`[EEM] share: ${a}`);
    console.log('[EEM] open the firewall for TCP ' + cfg.port + ' if players cannot connect');
    if (cfg.generatedToken) console.log(`[EEM] admin token (generated for this run only): ${envfile.maskToken(cfg.adminToken)}`);
  }
  for (const f of prep.files) console.log('[EEM] settings read from ' + f);
  if (prep.token) {
    console.log(`[EEM] admin token ${prep.token.source === 'created' ? 'created' : 'read'}: ${envfile.maskToken(prep.token.token)} in ${prep.token.file}`);
  } else if (cfg.adminToken) {
    console.log('[EEM] admin token: ' + envfile.maskToken(cfg.adminToken) + ' (environment, .env file or config)');
  }
  readServerVersion();
  prune();
  if (cfg.retentionDays > 0) { const t = setInterval(prune, 24 * 3600 * 1000); if (t.unref) t.unref(); }
});

// Graceful shutdown. Every accepted op is appended to the session log before it
// is acknowledged, so there is nothing left to flush: close() stops the sweep
// timers, drops peers and the listener. A hard timeout guards a stuck socket.
let stopping = false;
function shutdown(sig: string): void {
  if (stopping) return;
  stopping = true;
  console.log('[EEM] ' + sig + ': shutting down (' + srv.sessions.sessions.size + ' session(s) loaded; ops are already on disk)');
  const hard = setTimeout(() => { console.error('[EEM] shutdown timed out, exiting'); process.exit(1); }, 8000);
  if (hard.unref) hard.unref();
  srv.close().then(() => { console.log('[EEM] stopped'); process.exit(0); }, () => { process.exit(1); });
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
