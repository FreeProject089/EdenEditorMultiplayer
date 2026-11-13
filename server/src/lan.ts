'use strict';
// Launch helpers: argument parsing, per-user data dir, shareable addresses.
// Pure functions (no listen), so tests can call them directly.
import type { LaunchConfig } from './types.ts';

const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

function argOf(argv: string[], name: string, def?: string): string | undefined {
  const i = argv.indexOf(name);
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
  return def;
}

/** %LOCALAPPDATA%/EEM/server on Windows, XDG/home elsewhere. */
function defaultDataDir(env: Record<string, string | undefined>, home: string): string {
  if (env.LOCALAPPDATA) return path.join(env.LOCALAPPDATA, 'EEM', 'server');
  if (env.XDG_DATA_HOME) return path.join(env.XDG_DATA_HOME, 'eem', 'server');
  return path.join(home, '.local', 'share', 'eem', 'server');
}

/** Non-internal IPv4 addresses of this machine, for "share this with your friends". */
function lanAddresses(ifaces?: Record<string, any[] | undefined>): string[] {
  const all = ifaces || os.networkInterfaces();
  const out: string[] = [];
  for (const name of Object.keys(all)) {
    for (const a of all[name] || []) {
      if (a && a.family === 'IPv4' && !a.internal) out.push(a.address);
    }
  }
  return out;
}

function parseLaunch(argv: string[], env: Record<string, string | undefined>, home: string): LaunchConfig {
  const lan = argv.includes('--host') || argv.includes('--lan');
  const port = parseInt(argOf(argv, '--port', env.EEM_PORT || env.PORT || '8090') || '8090', 10);
  const dataDir = argOf(argv, '--data', env.EEM_DATA) || defaultDataDir(env, home);
  const requirePassword = argv.includes('--require-password');
  // Loopback unless the operator opts out: --host/--lan exposes on 0.0.0.0, --bind picks an address.
  const bind = argOf(argv, '--bind') || (lan ? '0.0.0.0' : '127.0.0.1');
  const loopback = bind === '127.0.0.1' || bind === '::1';
  let adminToken = argOf(argv, '--admin-token', env.EEM_ADMIN_TOKEN || '') || '';
  let generatedToken = false;
  // Exposed beyond loopback (by --host OR by --bind): never open. Token minted if absent.
  if ((lan || !loopback) && !adminToken) { adminToken = crypto.randomBytes(12).toString('hex'); generatedToken = true; }
  const mode = lan ? 'lan' : (loopback ? 'local' : 'dedicated');
  return { port, dataDir, adminToken, generatedToken, bind, mode, requirePassword };
}

/** ws:// addresses a remote player can use. */
function shareAddresses(cfg: LaunchConfig, addrs: string[]): string[] {
  if (cfg.bind === '127.0.0.1' || cfg.bind === '::1') return ['ws://127.0.0.1:' + cfg.port];
  if (cfg.bind !== '0.0.0.0' && cfg.bind !== '::') return ['ws://' + cfg.bind + ':' + cfg.port];
  return addrs.map((a) => 'ws://' + a + ':' + cfg.port);
}

exports.argOf = argOf;
exports.defaultDataDir = defaultDataDir;
exports.lanAddresses = lanAddresses;
exports.parseLaunch = parseLaunch;
exports.shareAddresses = shareAddresses;
