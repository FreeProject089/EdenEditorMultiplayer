'use strict';
// Dedicated-server configuration: an optional JSON file, overridden by the
// environment, overridden by CLI flags. Pure functions (no listen), so tests
// call them directly. Without a config file and without --dedicated, the
// behaviour of lan.parseLaunch is unchanged.
//
//   node server/src/index.ts --config /etc/eem/eem-server.json
//   EEM_CONFIG=/etc/eem/eem-server.json node server/src/index.ts
//
// Precedence, highest first: CLI flag, environment, config file, default.
// A non-loopback bind WITHOUT an admin token is refused here (no minted token):
// a dedicated server is operated, so its token must be chosen by the operator.
import type { LaunchConfig } from './types.ts';

const fs = require('node:fs');
const path = require('node:path');
const lan: {
  argOf(argv: string[], name: string, def?: string): string | undefined;
  defaultDataDir(env: Record<string, string | undefined>, home: string): string;
  parseLaunch(argv: string[], env: Record<string, string | undefined>, home: string): LaunchConfig;
} = require('./lan.ts');

export interface DedicatedConfig extends LaunchConfig {
  /** Connection cap (config "maxClients"); 0 = server default. */
  maxClients: number;
  /** Session cap (config "maxSessions"); 0 = server default. */
  maxSessions: number;
  /** Members per session (config "maxPlayersPerSession", 1..256); 0 = server default (128). */
  maxPlayersPerSession: number;
  logLevel: string;
  /** Session files untouched for this many days are deleted at start and daily. 0 = keep forever. */
  retentionDays: number;
  /** Public mode (--public / EEM_PUBLIC=1): meant to sit on a public host or behind a TLS proxy. Admin token mandatory. */
  public: boolean;
  /** Path of the config file that was read, '' when none. */
  configPath: string;
  warnings: string[];
}

const LEVELS = ['debug', 'info', 'warn', 'error'];
const KNOWN = ['port', 'bind', 'adminToken', 'adminTokenFile', 'dataDir', 'maxSessions', 'maxClients', 'maxPlayersPerSession',
  'sessionPasswords', 'requirePassword', 'logLevel', 'retentionDays'];

class ConfigError extends Error {}

function isLoopback(bind: string): boolean {
  return bind === '127.0.0.1' || bind === '::1' || bind === 'localhost';
}

function intIn(v: unknown, name: string, lo: number, hi: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) {
    throw new ConfigError('config: "' + name + '" must be an integer from ' + lo + ' to ' + hi);
  }
  return v;
}

/** Read and validate the JSON file. Throws ConfigError with a message fit for the console. */
function loadConfigFile(file: string): { values: Record<string, unknown>; warnings: string[] } {
  let raw: string;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    throw new ConfigError('config: cannot read ' + file + ': ' + (e instanceof Error ? e.message : String(e)));
  }
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1); // Notepad writes a BOM
  let j: unknown;
  try { j = JSON.parse(raw); } catch (e) {
    throw new ConfigError('config: ' + file + ' is not valid JSON: ' + (e instanceof Error ? e.message : String(e)));
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new ConfigError('config: ' + file + ' must hold a JSON object');
  const values = j as Record<string, unknown>;
  const warnings: string[] = [];
  for (const k of Object.keys(values)) {
    if (k.startsWith('$') || k.startsWith('_')) continue; // comments
    if (KNOWN.indexOf(k) < 0) warnings.push('config: unknown key "' + k + '" ignored');
  }
  if ('port' in values) intIn(values.port, 'port', 1, 65535);
  if ('maxSessions' in values) intIn(values.maxSessions, 'maxSessions', 1, 100000);
  if ('maxPlayersPerSession' in values) intIn(values.maxPlayersPerSession, 'maxPlayersPerSession', 1, 256);
  if ('maxClients' in values) intIn(values.maxClients, 'maxClients', 1, 100000);
  if ('retentionDays' in values) intIn(values.retentionDays, 'retentionDays', 0, 36500);
  for (const k of ['bind', 'adminToken', 'adminTokenFile', 'dataDir']) {
    if (k in values && typeof values[k] !== 'string') throw new ConfigError('config: "' + k + '" must be a string');
  }
  if ('logLevel' in values && (typeof values.logLevel !== 'string' || LEVELS.indexOf(values.logLevel) < 0)) {
    throw new ConfigError('config: "logLevel" must be one of ' + LEVELS.join(', '));
  }
  if ('sessionPasswords' in values && values.sessionPasswords !== 'required' && values.sessionPasswords !== 'optional') {
    throw new ConfigError('config: "sessionPasswords" must be "required" or "optional"');
  }
  if ('requirePassword' in values && typeof values.requirePassword !== 'boolean') {
    throw new ConfigError('config: "requirePassword" must be true or false');
  }
  return { values, warnings };
}

function readTokenFile(file: string, baseDir: string): string {
  const p = path.isAbsolute(file) ? file : path.join(baseDir, file);
  let t: string;
  try { t = fs.readFileSync(p, 'utf8'); } catch (e) {
    throw new ConfigError('config: cannot read adminTokenFile ' + p + ': ' + (e instanceof Error ? e.message : String(e)));
  }
  return t.trim();
}

function numArg(v: string | undefined, name: string): number | undefined {
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new ConfigError(name + ' must be a whole number');
  return n;
}

/**
 * Resolve the full launch configuration. Throws ConfigError on a bad file or an
 * unsafe combination (non-loopback bind without an admin token, config mode).
 */
function resolveDedicated(argv: string[], env: Record<string, string | undefined>, home: string): DedicatedConfig {
  const cfgArg = lan.argOf(argv, '--config');
  if (argv.includes('--config') && !cfgArg) throw new ConfigError('--config needs a file path');
  const configPath = cfgArg || env.EEM_CONFIG || '';
  const dedicatedFlag = argv.includes('--dedicated');
  let file: Record<string, unknown> = {};
  let warnings: string[] = [];
  if (configPath) {
    const r = loadConfigFile(configPath);
    file = r.values; warnings = r.warnings;
  }
  const base = lan.parseLaunch(argv, env, home);
  // Public mode: a server reachable from the internet, directly or through a TLS-terminating proxy.
  // The proxy usually reaches it over loopback, so "bound to loopback" proves nothing here: the admin
  // token is mandatory whatever the bind, and the bind defaults to 0.0.0.0 (a container has no loopback exposure).
  const has = (f: string): boolean => argv.includes(f);
  const publicFlag = has('--public') || /^(1|true|yes)$/i.test(String(env.EEM_PUBLIC || ''));
  const strict = !!configPath || dedicatedFlag || publicFlag; // operator-managed: never mint a token
  const fstr = (k: string): string => (typeof file[k] === 'string' ? file[k] as string : '');
  const cfgDir = configPath ? path.dirname(path.resolve(configPath)) : process.cwd();

  const port = (has('--port') || env.EEM_PORT || env.PORT) ? base.port : (typeof file.port === 'number' ? file.port : base.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ConfigError('port must be from 1 to 65535');
  const dataDir = (has('--data') || env.EEM_DATA) ? base.dataDir : (fstr('dataDir') ? path.resolve(cfgDir, fstr('dataDir')) : base.dataDir);
  const lanFlag = has('--host') || has('--lan');
  const bind = lan.argOf(argv, '--bind') || (lanFlag ? '0.0.0.0' : (fstr('bind') || (publicFlag ? '0.0.0.0' : '127.0.0.1')));

  // Token: CLI > env > adminToken > adminTokenFile. base.adminToken already
  // folds CLI and env; a value minted by parseLaunch is discarded here.
  let adminToken = base.generatedToken ? '' : base.adminToken;
  if (!adminToken && fstr('adminToken')) adminToken = fstr('adminToken');
  if (!adminToken && fstr('adminTokenFile')) adminToken = readTokenFile(fstr('adminTokenFile'), cfgDir);
  if (adminToken && adminToken.length < 12) throw new ConfigError('admin token is too short: use at least 12 characters (for example: openssl rand -hex 24)');

  const loop = isLoopback(bind);
  let generatedToken = false;
  if (publicFlag && !adminToken) {
    throw new ConfigError('public mode (--public / EEM_PUBLIC=1) refuses to start without an admin token: set EEM_ADMIN_TOKEN (12+ characters, for example: openssl rand -hex 24). No default token is generated on purpose.');
  }
  if (!loop && !adminToken) {
    if (strict) {
      throw new ConfigError('refusing to bind ' + bind + ':' + port + ' without an admin token: set "adminToken" or "adminTokenFile" in the config, EEM_ADMIN_TOKEN, or --admin-token');
    }
    adminToken = base.adminToken; generatedToken = true; // legacy --host / --bind behaviour
  }

  const requirePassword = has('--require-password') || file.sessionPasswords === 'required' || file.requirePassword === true;
  const level = (env.EEM_LOG_LEVEL && LEVELS.indexOf(env.EEM_LOG_LEVEL) >= 0) ? env.EEM_LOG_LEVEL : (typeof file.logLevel === 'string' ? file.logLevel : 'info');
  const fnum = (k: string): number => (typeof file[k] === 'number' ? file[k] as number : 0);
  const maxClients = numArg(lan.argOf(argv, '--max-clients', env.EEM_MAX_CLIENTS), '--max-clients') ?? fnum('maxClients');
  const maxSessions = numArg(lan.argOf(argv, '--max-sessions', env.EEM_MAX_SESSIONS), '--max-sessions') ?? fnum('maxSessions');
  const retentionDays = numArg(lan.argOf(argv, '--retention-days', env.EEM_RETENTION_DAYS), '--retention-days') ?? fnum('retentionDays');

  const mode = lanFlag ? 'lan' : ((loop && !publicFlag) ? 'local' : 'dedicated');
  const maxPlayersPerSession = numArg(lan.argOf(argv, '--max-players', env.EEM_MAX_PLAYERS), '--max-players') ?? fnum('maxPlayersPerSession');
  return { port, dataDir, adminToken, generatedToken, bind, mode, requirePassword, maxClients, maxSessions, maxPlayersPerSession, logLevel: level, retentionDays, public: publicFlag, configPath, warnings };
}

/**
 * Delete session files whose newest member is older than `days`. Returns the
 * session keys removed. Files of one session: session-K.jsonl, session-K.meta.json,
 * snapshots-K.json. Nothing else in the directory is touched.
 */
function pruneSessions(dir: string, days: number, now: number, keep?: Set<string>): string[] {
  if (!days || days <= 0) return [];
  const groups = new Map<string, { files: string[]; newest: number }>();
  let names: string[] = [];
  try { names = fs.readdirSync(dir); } catch (_) { return []; }
  for (const f of names) {
    const m = /^(?:session-(.+?)(?:\.meta\.json|\.jsonl)|snapshots-(.+)\.json)$/.exec(f);
    if (!m) continue;
    const key = m[1] || m[2];
    let t = 0;
    try { t = fs.statSync(path.join(dir, f)).mtimeMs; } catch (_) { continue; }
    const g = groups.get(key) || { files: [], newest: 0 };
    g.files.push(f); g.newest = Math.max(g.newest, t);
    groups.set(key, g);
  }
  const cutoff = now - days * 86400000;
  const removed: string[] = [];
  for (const [key, g] of groups) {
    if (g.newest >= cutoff) continue;
    if (keep && keep.has(key)) continue; // loaded in memory: never delete under a live session
    for (const f of g.files) { try { fs.unlinkSync(path.join(dir, f)); } catch (_) { /* best effort */ } }
    removed.push(key);
  }
  return removed;
}

/**
 * Answer GET /v1/info in front of the server's own request handler, without
 * touching it. Public like /health, so it carries no secret: no token, no
 * session ids, no paths.
 */
function installInfo(httpServer: import('http').Server, getInfo: () => Record<string, unknown>): void {
  const orig = httpServer.listeners('request') as Array<(req: import('http').IncomingMessage, res: import('http').ServerResponse) => void>;
  httpServer.removeAllListeners('request');
  httpServer.on('request', (req, res) => {
    let p = '';
    try { p = new URL(req.url || '/', 'http://localhost').pathname; } catch (_) { /* fall through */ }
    if (p === '/v1/info' && (req.method === 'GET' || req.method === 'HEAD')) {
      const body = JSON.stringify(getInfo());
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    for (const l of orig) l.call(httpServer, req, res);
  });
}

exports.ConfigError = ConfigError;
exports.isLoopback = isLoopback;
exports.loadConfigFile = loadConfigFile;
exports.resolveDedicated = resolveDedicated;
exports.pruneSessions = pruneSessions;
exports.installInfo = installInfo;
