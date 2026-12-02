'use strict';
// One hosting state per PC, shared by the app (launcher) and the game (extension): %LOCALAPPDATA%\EEM\hosting.json.
//
// Learned from a PC with two EEM servers at once: the game's "Host" on 8090 and the app's LAN mode on 8091, each with
// its own data, each UI pointing at the other's port. Now there is ONE server (and at most one tunnel) per PC:
//   - whoever starts the process owns it and writes the file (tmp + rename, under hosting.lock);
//   - the other side ATTACHES to it (reads the port, the addresses, the token FILE) instead of starting a second one;
//   - an owner whose pid is dead, or whose server no longer answers, is stale: the reader treats it as nothing running.
// Format and commands: extension/EEM_EXTENSION_SPEC.md ("Hosting"). The token itself is never in this file.
import type { Stats } from 'fs';

const fs: typeof import('fs') = require('fs');
const path: typeof import('path') = require('path');

type Owner = 'app' | 'game' | '';
type ServerState = 'stopped' | 'starting' | 'running';
type TunnelState = 'stopped' | 'starting' | 'up' | 'failed';
type Mode = 'lan' | 'tunnel' | 'shared' | '';
interface Hosting {
  v: 1;
  owner: Owner;
  pid: number;
  server: { state: ServerState; port: number; lanAddrs: string[]; tokenFile: string };
  tunnel: { state: TunnelState; url: string; error: string };
  shared: { url: string };
  mode: Mode;
  session: { id: string; code: string; title: string };
  updatedAt: number;
}

const FILE = 'hosting.json';
const LOCK = 'hosting.lock';
const LOCK_STALE_MS = 5000;
const TUNNEL_URL_RE = /^wss:\/\/(?:[a-z0-9]+-)+[a-z0-9]+\.trycloudflare\.com$/;

function empty(): Hosting {
  return {
    v: 1, owner: '', pid: 0,
    server: { state: 'stopped', port: 0, lanAddrs: [], tokenFile: '' },
    tunnel: { state: 'stopped', url: '', error: '' },
    shared: { url: '' }, mode: '', session: { id: '', code: '', title: '' }, updatedAt: 0
  };
}

const str = (x: unknown, max: number, re?: RegExp): string => (typeof x === 'string' && x.length <= max && (!re || re.test(x)) ? x : '');
/** ws:// or wss:// address without credentials, or ''. */
function cleanWsUrl(x: unknown): string {
  const s = str(x, 200);
  if (!s || /[\s\u0000-\u001f]/.test(s)) return '';
  try {
    const u = new URL(s);
    if ((u.protocol !== 'ws:' && u.protocol !== 'wss:') || u.username || u.password || !u.hostname) return '';
    return u.protocol + '//' + u.host + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''));
  } catch (_) { return ''; }
}

/** A file read from disk (written by the other side, or by hand): every field validated, unknown ones dropped. */
function sanitize(j: unknown): Hosting {
  const out = empty();
  if (!j || typeof j !== 'object') return out;
  const o = j as Record<string, unknown>;
  const s = (o.server || {}) as Record<string, unknown>;
  const t = (o.tunnel || {}) as Record<string, unknown>;
  const sh = (o.shared || {}) as Record<string, unknown>;
  const se = (o.session || {}) as Record<string, unknown>;
  out.owner = o.owner === 'app' || o.owner === 'game' ? o.owner : '';
  out.pid = Number.isInteger(o.pid) && (o.pid as number) > 0 ? o.pid as number : 0;
  out.server.state = s.state === 'starting' || s.state === 'running' ? s.state : 'stopped';
  out.server.port = Number.isInteger(s.port) && (s.port as number) >= 1 && (s.port as number) <= 65535 ? s.port as number : 0;
  out.server.lanAddrs = Array.isArray(s.lanAddrs) ? (s.lanAddrs as unknown[]).map((a) => str(a, 15, /^\d{1,3}(\.\d{1,3}){3}$/)).filter((a) => a && a.split('.').every((n) => Number(n) <= 255)).slice(0, 8) : [];
  out.server.tokenFile = str(s.tokenFile, 400);
  out.tunnel.state = t.state === 'starting' || t.state === 'up' || t.state === 'failed' ? t.state : 'stopped';
  out.tunnel.url = TUNNEL_URL_RE.test(String(t.url || '')) ? String(t.url) : '';
  out.tunnel.error = str(t.error, 40, /^[a-z0-9-]*$/);
  out.shared.url = cleanWsUrl(sh.url);
  out.mode = o.mode === 'lan' || o.mode === 'tunnel' || o.mode === 'shared' ? o.mode : '';
  out.session = { id: str(se.id, 64, /^[A-Za-z0-9_-]*$/), code: str(se.code, 16, /^[A-Za-z0-9]*$/), title: str(se.title, 80).replace(/[\u0000-\u001f]/g, ' ') };
  out.updatedAt = Number.isFinite(o.updatedAt) ? Number(o.updatedAt) : 0;
  return out;
}

/** The invite, built the same way as the extension's hosting.invite: tunnel, shared server, then each LAN address. */
function invite(h: Hosting): string[] {
  const out: string[] = [];
  if (h.tunnel.state === 'up' && h.tunnel.url) out.push(h.tunnel.url);
  if (h.shared.url) out.push(h.shared.url);
  if (h.server.state === 'running' && h.server.port) for (const a of h.server.lanAddrs) out.push('ws://' + a + ':' + h.server.port);
  return out.filter((x, i) => out.indexOf(x) === i);
}

interface StoreOpts {
  dir: string;
  /** Is this pid a live process? Production: process.kill(pid, 0). */
  alive?: (pid: number) => boolean;
  /** Does an EEM server answer on 127.0.0.1:port? Production: GET /health. */
  answers?: (port: number) => Promise<boolean>;
  now?: () => number;
}

function pidAlive(pid: number): boolean {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as { code?: string }).code === 'EPERM'; }
}

function create(o: StoreOpts): {
  file: string;
  read(): Hosting;
  live(): Promise<Hosting & { stale: boolean }>;
  update(fn: (h: Hosting) => void): Hosting;
  invite(h?: Hosting): string[];
} {
  const file = path.join(o.dir, FILE);
  const lock = path.join(o.dir, LOCK);
  const alive = o.alive || pidAlive;
  const now = o.now || Date.now;

  function read(): Hosting {
    try { return sanitize(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''))); } catch (_) { return empty(); }
  }

  /** Exclusive lock file; a lock older than LOCK_STALE_MS (a crashed writer) is taken over. Synchronous and short. */
  function withLock<T>(fn: () => T): T {
    fs.mkdirSync(o.dir, { recursive: true });
    let fd = -1;
    for (let i = 0; i < 50 && fd < 0; i++) {
      try { fd = fs.openSync(lock, 'wx'); } catch (_) {
        let st: Stats | null = null;
        try { st = fs.statSync(lock); } catch (_e) { /* gone meanwhile */ }
        if (st && now() - st.mtimeMs > LOCK_STALE_MS) { try { fs.rmSync(lock, { force: true }); } catch (_e) { /* raced */ } continue; }
        const t = Date.now() + 20; while (Date.now() < t) { /* short spin: the holder writes a few hundred bytes */ }
      }
    }
    try { return fn(); } finally { if (fd >= 0) { try { fs.closeSync(fd); } catch (_) { /* closed */ } try { fs.rmSync(lock, { force: true }); } catch (_) { /* gone */ } } }
  }

  function write(h: Hosting): void {
    const tmp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(h, null, 2));
    fs.renameSync(tmp, file);
  }

  /** Read, change, write: under the lock, so the app and the game never lose each other's fields. */
  function update(fn: (h: Hosting) => void): Hosting {
    return withLock(() => {
      const h = read();
      fn(h);
      h.v = 1;
      h.updatedAt = now();
      const clean = sanitize(h);
      write(clean);
      return clean;
    });
  }

  /** The file as it really is: an owner that is gone (pid dead, or its server silent) counts as nothing running. */
  async function live(): Promise<Hosting & { stale: boolean }> {
    const h = read();
    let stale = false;
    if (h.owner) {
      if (!alive(h.pid)) stale = true;
      else if (h.server.state === 'running' && o.answers && !(await o.answers(h.server.port))) stale = true;
    }
    if (stale) {
      h.owner = ''; h.pid = 0;
      h.server = { state: 'stopped', port: 0, lanAddrs: [], tokenFile: '' };
      h.tunnel = { state: 'stopped', url: '', error: '' };
    }
    return Object.assign(h, { stale });
  }

  return { file, read, live, update, invite: (h?: Hosting) => invite(h || read()) };
}

exports.create = create;
exports.sanitize = sanitize;
exports.invite = invite;
exports.empty = empty;
exports.cleanWsUrl = cleanWsUrl;
exports.pidAlive = pidAlive;
exports.TUNNEL_URL_RE = TUNNEL_URL_RE;
