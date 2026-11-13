'use strict';
// Where the admin token comes from, with no dotenv dependency.
//
//   1. the environment (EEM_ADMIN_TOKEN) or --admin-token: always wins
//   2. a `.env` file: next to EEM.exe / the server, or in the per-user EEM folder
//   3. the per-user token file admin.token, created on first start when nothing else is set
//
// The per-user EEM folder is %LOCALAPPDATA%\EEM on Windows, ~/.config/eem elsewhere
// (EEM_HOME overrides it: tests, portable installs). Pure functions plus a few file
// writes, so tests call them directly. The full token is never logged: use maskToken().

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

type Env = Record<string, string | undefined>;

const MIN_TOKEN = 12;

/** Parse `KEY=value` lines. Comments (#), `export KEY=v`, quotes, BOM and CRLF are handled. */
function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2];
    if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) {
      v = v.slice(1, -1);
    } else {
      const hash = v.search(/\s#/); // inline comment, only after whitespace
      if (hash >= 0) v = v.slice(0, hash);
      v = v.trim();
    }
    out[m[1]] = v;
  }
  return out;
}

/** The per-user EEM folder: EEM_HOME, %LOCALAPPDATA%\EEM, or ~/.config/eem. */
function appDir(env: Env, home: string): string {
  if (env.EEM_HOME) return env.EEM_HOME;
  if (env.LOCALAPPDATA) return path.join(env.LOCALAPPDATA, 'EEM');
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'eem');
}

function tokenFilePath(env: Env, home: string): string {
  return path.join(appDir(env, home), 'admin.token');
}

/** First 4 characters then an ellipsis: enough to recognise a token, useless to use it. */
function maskToken(t: string): string {
  if (!t) return '(none)';
  return t.slice(0, 4) + '…';
}

function newToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

/** Places a `.env` is looked for, most specific first. `exeDir` is the folder of EEM.exe. */
function envFileCandidates(env: Env, home: string, exeDir: string, serverDir: string): string[] {
  const list = [
    path.join(exeDir, '.env'),
    path.join(serverDir, '.env'),
    path.join(serverDir, '..', '.env'),
    path.join(appDir(env, home), '.env')
  ];
  const seen = new Set<string>();
  return list.map((p) => path.resolve(p)).filter((p) => (seen.has(p) ? false : (seen.add(p), true)));
}

/**
 * Read the existing candidates into `env`, only for EEM_* names not already set (a real
 * environment variable always wins; an earlier file wins over a later one). Returns the
 * files that were read.
 */
function loadEnvFiles(env: Env, candidates: string[]): string[] {
  const used: string[] = [];
  for (const f of candidates) {
    let text: string;
    try { text = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
    used.push(f);
    const kv = parseEnv(text);
    for (const k of Object.keys(kv)) {
      if (k.startsWith('EEM_') && (env[k] === undefined || env[k] === '') && kv[k] !== '') env[k] = kv[k];
    }
  }
  return used;
}

export interface TokenResult {
  token: string;
  /** 'file' (existing admin.token) or 'created'. */
  source: string;
  file: string;
}

/**
 * Read the per-user admin.token, or create it (random 48 hex, file mode 600, folder 700).
 * A file shorter than the minimum is treated as absent and replaced.
 */
function ensureTokenFile(env: Env, home: string): TokenResult {
  const file = tokenFilePath(env, home);
  try {
    const t = String(fs.readFileSync(file, 'utf8')).trim();
    if (t.length >= MIN_TOKEN) return { token: t, source: 'file', file };
  } catch (_) { /* not there yet */ }
  const token = newToken();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, token + '\n', { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch (_) { /* Windows: the per-user folder ACL applies */ }
  return { token, source: 'created', file };
}

/** Read the token file without creating it. Empty when absent. */
function readTokenFile(env: Env, home: string): string {
  try {
    const t = String(fs.readFileSync(tokenFilePath(env, home), 'utf8')).trim();
    return t.length >= MIN_TOKEN ? t : '';
  } catch (_) { return ''; }
}

/** Replace the token file with a new random token. */
function regenerateTokenFile(env: Env, home: string): TokenResult {
  const file = tokenFilePath(env, home);
  try { fs.unlinkSync(file); } catch (_) { /* nothing to replace */ }
  return ensureTokenFile(env, home);
}

/**
 * Server start-up: load `.env` files, then make sure a token exists unless the operator
 * chose one (flag, env, or a config file that is responsible for it). Mutates `env`.
 */
function prepareServerEnv(argv: string[], env: Env, home: string, exeDir: string, serverDir: string): { files: string[]; token?: TokenResult; given: boolean } {
  const files = loadEnvFiles(env, envFileCandidates(env, home, exeDir, serverDir));
  const given = !!env.EEM_ADMIN_TOKEN || argv.includes('--admin-token');
  const managed = argv.includes('--config') || !!env.EEM_CONFIG || argv.includes('--dedicated')
    || argv.includes('--public') || /^(1|true|yes)$/i.test(String(env.EEM_PUBLIC || '')); // public: the operator chooses the token, none is minted
  if (given || managed) return { files, given };
  const token = ensureTokenFile(env, home);
  env.EEM_ADMIN_TOKEN = token.token;
  return { files, token, given: false };
}

exports.MIN_TOKEN = MIN_TOKEN;
exports.parseEnv = parseEnv;
exports.appDir = appDir;
exports.tokenFilePath = tokenFilePath;
exports.maskToken = maskToken;
exports.newToken = newToken;
exports.envFileCandidates = envFileCandidates;
exports.loadEnvFiles = loadEnvFiles;
exports.ensureTokenFile = ensureTokenFile;
exports.readTokenFile = readTokenFile;
exports.regenerateTokenFile = regenerateTokenFile;
exports.prepareServerEnv = prepareServerEnv;
