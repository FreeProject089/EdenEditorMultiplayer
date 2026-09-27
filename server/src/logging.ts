// Structured logging and crash capture for the EEM server. Zero dependencies.
//
// WHY NOT console.log
// ------------------
// A server that only writes human text to stdout cannot answer the three
// questions that matter when something breaks at 2am: what happened, in what
// order, and with which session/client attached. So every record is a single
// JSON object on one line, with a level, a timestamp, and a stable `event` name
// you can grep for.
//
// Three sinks, all optional and all off-switchable:
//   - console   (human line, unless EEM_LOG_JSON=1)
//   - file      (one JSON per line, appended; rotate at 8 MiB, keep 3)
//   - crash dir (a full dump per crash, see dumpCrash)
//
// PRIVACY: session and client ids are recorded because they are the only way
// to correlate a crash with a session. Password material is never passed here,
// and `redact()` is the belt-and-braces guard against a future caller pasting
// one in by accident.

// Loaded via CJS require, so VALUES must be require, never import. Only
// `import type` is allowed in an executable module (AGENTS.md section 3):
// `import fs from 'node:fs'` makes Node treat the file as ESM and the require
// from server.ts throws "Cannot use import statement outside a module".
const fs = require('node:fs');
const path = require('node:path');
// `import os = require('node:os')` is forbidden for the same reason.
const os = require('node:os');

export type Level = 'debug' | 'info' | 'warn' | 'error';

const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/** Fields that must never reach a log line, at any nesting depth. */
const SECRET_KEYS = new Set(['password', 'passwd', 'pass', 'hash', 'salt', 'token', 'authorization']);

const MAX_BYTES = 8 * 1024 * 1024;
const KEEP = 3;

let minLevel: Level = (process.env.EEM_LOG_LEVEL as Level) || 'info';
let logFile = '';
let crashDir = '';
let startedAt = Date.now();

function ensureDir(dir: string): void {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (_) {
    /* logging must never throw */
  }
}

/**
 * Point the logger at a data directory. Called once at boot; safe to call with
 * '' to keep console-only behaviour.
 */
function init(opts: { dataDir?: string } = {}): void {
  if (process.env.EEM_LOG_LEVEL && process.env.EEM_LOG_LEVEL in LEVELS) {
    minLevel = process.env.EEM_LOG_LEVEL as Level;
  }
  const dir = opts.dataDir || process.env.EEM_DATA || '';
  if (!dir) return;
  crashDir = path.join(dir, 'crash');
  logFile = path.join(dir, 'eem-server.log');
  ensureDir(dir);
  ensureDir(crashDir);
}

function setLevel(l: Level): void {
  if (l in LEVELS) minLevel = l;
}

function getLevel(): Level {
  return minLevel;
}

function filePath(): string {
  return logFile;
}

function crashPath(): string {
  return crashDir;
}

/** Uptime in seconds, for /v1/version and crash dumps. */
function uptimeSec(): number {
  return Math.round((Date.now() - startedAt) / 1000);
}

/**
 * Recursively strip secret-looking keys. Depth-limited so a hostile or buggy
 * payload cannot make logging cost more than the operation being logged.
 */
function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[deep]';
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SECRET_KEYS.has(k.toLowerCase()) ? '[redacted]' : redact(v, depth + 1);
  }
  return out;
}

function rotate(): void {
  try {
    if (!logFile || !fs.existsSync(logFile)) return;
    if (fs.statSync(logFile).size < MAX_BYTES) return;
    for (let i = KEEP - 1; i >= 1; i -= 1) {
      const from = `${logFile}.${i}`;
      const to = `${logFile}.${i + 1}`;
      if (fs.existsSync(from)) fs.renameSync(from, to);
    }
    fs.renameSync(logFile, `${logFile}.1`);
  } catch (_) {
    /* never let logging break the server */
  }
}

function writeFile(line: string): void {
  if (!logFile) return;
  try {
    rotate();
    fs.appendFileSync(logFile, line + '\n');
  } catch (_) {
    /* never let logging break the server */
  }
}

/** Emit one record. `event` must be a stable snake_case name. */
function log(level: Level, event: string, fields: Record<string, unknown> = {}): void {
  if (LEVELS[level] < LEVELS[minLevel]) return;
  const rec = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(fields ? (redact(fields) as Record<string, unknown>) : {})
  };
  const json = JSON.stringify(rec);
  if (process.env.EEM_LOG_JSON === '1') {
    process.stdout.write(json + '\n');
  } else {
    // Human line keeps the same information, greppable by event name.
    const rest = Object.keys(rec)
      .filter((k) => k !== 'ts' && k !== 'level' && k !== 'event')
      .map((k) => `${k}=${JSON.stringify((rec as Record<string, unknown>)[k])}`)
      .join(' ');
    process.stdout.write(`${rec.ts} ${level.toUpperCase().padEnd(5)} ${event}${rest ? ' ' + rest : ''}\n`);
  }
  writeFile(json);
}

const debug = (e: string, f?: Record<string, unknown>): void => log('debug', e, f);
const info = (e: string, f?: Record<string, unknown>): void => log('info', e, f);
const warn = (e: string, f?: Record<string, unknown>): void => log('warn', e, f);
const error = (e: string, f?: Record<string, unknown>): void => log('error', e, f);

function stackOf(err: unknown): string {
  if (err instanceof Error && typeof err.stack === 'string') return err.stack;
  try {
    return JSON.stringify(err);
  } catch (_) {
    return String(err);
  }
}

/**
 * Write a full crash dump and return its path.
 *
 * A dump is a JSON file containing the error, its stack, the process/host
 * identity, uptime, and whatever context the caller attaches (session id, last
 * op, request, ...). One file per crash, named by timestamp, so a series of
 * crashes is a series of files rather than one overwritten blob.
 */
function dumpCrash(err: unknown, context: Record<string, unknown> = {}): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const body = {
    kind: 'eem-crash-dump',
    v: 1,
    ts: new Date().toISOString(),
    uptimeSec: uptimeSec(),
    pid: process.pid,
    node: process.version,
    platform: `${os.platform()} ${os.release()} ${process.arch}`,
    host: os.hostname(),
    error: {
      name: err instanceof Error ? err.name : typeof err,
      message: err instanceof Error ? err.message : String(err),
      stack: stackOf(err)
    },
    context: redact(context) as Record<string, unknown>
  };
  const json = JSON.stringify(body, null, 2);
  // Always emit on stderr: a crash must be visible even with no data dir.
  process.stderr.write(json + '\n');
  if (!crashDir) return '';
  const file = path.join(crashDir, `crash-${stamp}.json`);
  try {
    fs.writeFileSync(file, json);
  } catch (_) {
    return '';
  }
  log('error', 'crash.dump_written', { file });
  return file;
}

let handlersInstalled = false;

/**
 * Install process-level crash handlers. Idempotent.
 *
 * `uncaughtException` and `unhandledRejection` are not recoverable in a
 * server that owns a linear op log: continuing after an unknown throw risks
 * applying ops out of order. So this logs, dumps, and exits non-zero, and says
 * so, rather than pretending to keep running.
 */
function installCrashHandlers(getContext?: () => Record<string, unknown>): void {
  if (handlersInstalled) return;
  handlersInstalled = true;

  process.on('uncaughtException', (err) => {
    const ctx = { phase: 'uncaughtException', ...safe(getContext) };
    log('error', 'crash.uncaught_exception', { message: String(err && (err as Error).message) });
    dumpCrash(err, ctx);
    process.exit(1);
  });

  process.on('unhandledRejection', (reason) => {
    const ctx = { phase: 'unhandledRejection', ...safe(getContext) };
    log('error', 'crash.unhandled_rejection', { reason: String(reason) });
    dumpCrash(reason, ctx);
    process.exit(1);
  });

  // A client disconnecting mid-write is routine, not a crash: that path is
  // handled where it happens (socket 'error' / write-after-destroy), not here.
  // Deliberately NO second uncaughtException handler: registering a second one
  // here would be dead code that looks like a safety net.
}

function safe(fn?: () => Record<string, unknown>): Record<string, unknown> {
  try {
    return fn ? fn() : {};
  } catch (_) {
    return {};
  }
}

/** HTTP-ish access record, used by server.ts for every request it serves. */
function access(method: string, pathname: string, status: number, ms: number, extra: Record<string, unknown> = {}): void {
  log(status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info', 'http.access', {
    method,
    path: pathname,
    status,
    ms,
    ...extra
  });
}

const internals = { MAX_BYTES, KEEP, SECRET_KEYS };

module.exports = {
  KEEP,
  MAX_BYTES,
  SECRET_KEYS,
  access,
  crashPath,
  debug,
  dumpCrash,
  ensureDir,
  error,
  filePath,
  fs,
  getLevel,
  info,
  init,
  installCrashHandlers,
  internals,
  log,
  os,
  path,
  redact,
  rotate,
  safe,
  setLevel,
  stackOf,
  uptimeSec,
  warn,
  writeFile,
};
