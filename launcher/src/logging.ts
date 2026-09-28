'use strict';
// A log file for the launcher, which had none.
//
// The launcher was the only part of EEM that told the user nothing after the
// fact. A failed install, a rejected preset, a server that would not answer -
// all of it appeared as a toast that vanished with the window, and the next
// thing anyone could do was reproduce it and hope. The server has logged to disk
// for a while (server/src/logging.ts); this is the same discipline applied here,
// and deliberately the same shape so there is one thing to learn.
//
// WHAT IS AND IS NOT LOGGED
// Paths, sizes, counts, event names, status codes, error messages. The admin
// token, the session password and the join code are never passed in, and
// redact() is the guard against a future caller pasting one in by accident. A
// log file gets pasted into a forum, so it is treated as public.
//
// SIZE IS BOUNDED TWICE: the file rotates at 4 MiB keeping 2, and every caller
// truncates what it is about to write. An unbounded message - a whole HTML preset
// that failed to parse, say - is how a log becomes the problem.
//
// `export {}` at the bottom makes this a MODULE. Without it TypeScript treats a
// file with no import/export as a global script, and its top-level `fs` and
// `path` collide with every other such file in the project - which is how
// `server/src/logging.ts` avoids it, via `export type`.
const fs = require('node:fs');
const path = require('node:path');

type Level = 'debug' | 'info' | 'warn' | 'error';
type Fields = Record<string, unknown>;

const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const SECRET_KEYS = new Set(['password', 'passwd', 'pass', 'token', 'authorization', 'cookie', 'admintoken']);
const MAX_BYTES = 4 * 1024 * 1024;
const KEEP = 2;
/** Longest single message written. Beyond this it is cut and marked. */
const MAX_MSG = 2000;

let minLevel: number = LEVELS.info;
let logFile = '';
let dataDir = '';
let startedAt = Date.now();

function ensureDir(dir: string): void {
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* logging must never throw */ }
}

function levelOf(name: Level): Level {
  const fromEnv = String(process.env.EEM_LOG_LEVEL || '').toLowerCase();
  return fromEnv in LEVELS ? (fromEnv as Level) : name;
}

/** Point the logger at the launcher's data directory. Safe to call with ''. */
function init(dir: string): string {
  minLevel = LEVELS[levelOf('info')];
  dataDir = dir || '';
  if (!dataDir) return '';
  ensureDir(dataDir);
  logFile = path.join(dataDir, 'eem-launcher.log');
  return logFile;
}

function filePath(): string { return logFile; }
function dir(): string { return dataDir; }
function uptimeSec(): number { return Math.round((Date.now() - startedAt) / 1000); }

/** Truncate rather than refuse, and say that it did. */
function clip(s: unknown, n: number): string {
  const t = String(s);
  return t.length > n ? `${t.slice(0, n)}…[${t.length - n} more chars]` : t;
}

function redact(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[deep]';
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 40).map((v: unknown) => redact(v, depth + 1));
  const out: Fields = {};
  for (const [k, v] of Object.entries(value as Fields)) {
    out[k] = SECRET_KEYS.has(k.toLowerCase()) ? '[redacted]' : redact(v, depth + 1);
  }
  return out;
}

function rotate(): void {
  try {
    if (!logFile || !fs.existsSync(logFile)) return;
    if (fs.statSync(logFile).size < MAX_BYTES) return;
    const old = `${logFile}.${KEEP}`;
    if (fs.existsSync(old)) fs.rmSync(old, { force: true });
    fs.renameSync(logFile, old);
  } catch (_) { /* never let logging break the launcher */ }
}

function emit(level: Level, event: string, fields?: Fields): void {
  if (LEVELS[level] < minLevel) return;
  const rec: Fields = {
    ts: new Date().toISOString(),
    level,
    event: clip(event, 120),
    ...(fields ? (redact(fields) as Fields) : {})
  };
  const json = clip(JSON.stringify(rec), 64 * 1024);
  if (logFile) {
    try {
      rotate();
      fs.appendFileSync(logFile, json + '\n');
    } catch (_) { /* never let logging break the launcher */ }
  }
  // Console stays human and short. The file is the record; a window showing
  // thousands of JSON lines is a window nobody reads.
  const rest = Object.keys(rec)
    .filter((k) => k !== 'ts' && k !== 'level' && k !== 'event')
    .map((k) => `${k}=${clip(rec[k], 160)}`)
    .join(' ');
  const line = `[EEM launcher] ${level.toUpperCase().padEnd(5)} ${rec.event}${rest ? ' ' + rest : ''}\n`;
  if (level === 'error' || level === 'warn') process.stderr.write(line);
  else process.stdout.write(line);
}

const debug = (e: string, f?: Fields) => emit('debug', e, f);
const info = (e: string, f?: Fields) => emit('info', e, f);
const warn = (e: string, f?: Fields) => emit('warn', e, f);
const error = (e: string, f?: Fields) => emit('error', e, f);

/**
 * Record a failed HTTP request.
 *
 * Called from the routes that can fail, so a failure cannot be handled somewhere
 * that forgot to log. The admin token is never included even when the request
 * carried one: the redaction list would catch it by key name, but the whole
 * request is not logged, only the outcome.
 */
function httpFailure(method: string, pathname: string, status: number, detail?: string): void {
  const level: Level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'debug';
  emit(level, 'http.failed', {
    method,
    path: pathname,
    status,
    ...(detail ? { detail: clip(detail, 400) } : {})
  });
}

/**
 * Crash handlers.
 *
 * A launcher that dies silently leaves an empty window and no explanation, which
 * is the worst of both. The stack goes to the log and to stderr, and the process
 * exits non-zero so whatever started it can tell.
 */
let handlersInstalled = false;
function installCrashHandlers(): void {
  if (handlersInstalled) return;
  handlersInstalled = true;
  process.on('uncaughtException', (err: unknown) => {
    const msg = err && (err as Error).stack ? (err as Error).stack : String(err);
    emit('error', 'crash.uncaught_exception', { message: clip(msg, MAX_MSG) });
    process.exit(1);
  });
  process.on('unhandledRejection', (reason: unknown) => {
    emit('error', 'crash.unhandled_rejection', { reason: clip(String(reason), MAX_MSG) });
    process.exit(1);
  });
}

// MODULE, without becoming ESM
// ----------------------------
// This file needs to be a TypeScript MODULE so that its top-level `fs` and
// `path` do not collide with every other global script in the project - and the
// obvious way to do that, `export {}`, BREAKS IT AT RUN TIME:
//
//   ReferenceError: require is not defined in ES module scope
//
// `export {}` is a runtime export, so Node loads the file as ESM and there is
// no `require`. Only `export type` is safe here, because type stripping ERASES
// it and nothing is emitted. This is AGENTS section 3 exactly: `export const`,
// `export class` and `export {}` all turn a directly-executed file into a
// module the engine refuses to run, and `tsc --noEmit` accepts every one of
// them. The only difference between "compiles" and "runs" is this line.
export type LogLevel = Level;

module.exports = {
  KEEP, MAX_BYTES, MAX_MSG, SECRET_KEYS,
  clip, debug, dir, emit, error, filePath, httpFailure, info, init,
  installCrashHandlers, redact, rotate, uptimeSec, warn
};
