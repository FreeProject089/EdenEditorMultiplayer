'use strict';
// Small, dependency-free abuse-control primitives: constant-time comparison,
// resume tokens, a per-key failure limiter (password guessing) and a token
// bucket (message rate). Kept apart from server.ts so they can be unit tested
// without sockets.
const nodeCrypto = require('crypto');
const nodeNet = require('net');

/** Constant-time string equality. Both sides are digested first, so neither
 *  the content nor the LENGTH of the secret leaks through timing. */
function safeEqual(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ha: Buffer = nodeCrypto.createHash('sha256').update(a).digest();
  const hb: Buffer = nodeCrypto.createHash('sha256').update(b).digest();
  return nodeCrypto.timingSafeEqual(ha, hb);
}

/** A fresh secret resume token (256 bits, hex). */
function newToken(): string {
  return nodeCrypto.randomBytes(32).toString('hex');
}

/** What is stored server-side for a token: never the token itself. */
function hashToken(token: string): string {
  return nodeCrypto.createHash('sha256').update('eem-resume::' + token).digest('hex');
}

/** True when `token` is the secret whose hash is `tokenHash`. */
function tokenMatches(token: unknown, tokenHash: string | undefined): boolean {
  if (typeof token !== 'string' || token.length === 0 || token.length > 256 || !tokenHash) return false;
  return safeEqual(hashToken(token), tokenHash);
}

/** Fixed-window failure counter: `max` failures per `windowMs` per key lock the
 *  key out until the window rolls over. Used for password / code guessing. */
class FailLimiter {
  max: number;
  windowMs: number;
  hits: Map<string, { n: number; start: number }>;

  constructor(max: number, windowMs: number) {
    this.max = max;
    this.windowMs = windowMs;
    this.hits = new Map();
  }
  /** May this key try again right now? */
  allowed(key: string, now?: number): boolean {
    now = now === undefined ? Date.now() : now;
    const h = this.hits.get(key);
    if (!h) return true;
    if (now - h.start >= this.windowMs) { this.hits.delete(key); return true; }
    return h.n < this.max;
  }
  fail(key: string, now?: number): void {
    now = now === undefined ? Date.now() : now;
    const h = this.hits.get(key);
    if (!h || now - h.start >= this.windowMs) this.hits.set(key, { n: 1, start: now });
    else h.n += 1;
    // Bounded: a spray of distinct keys must not grow the map without limit.
    if (this.hits.size > 4096) {
      for (const [k, v] of this.hits) if (now - v.start >= this.windowMs) this.hits.delete(k);
      if (this.hits.size > 4096) this.hits.clear();
    }
  }
  reset(key: string): void { this.hits.delete(key); }
}

/** Classic token bucket: `burst` capacity, `perSec` refill. */
class TokenBucket {
  perSec: number;
  burst: number;
  tokens: number;
  last: number;

  constructor(perSec: number, burst: number) {
    this.perSec = perSec;
    this.burst = burst;
    this.tokens = burst;
    this.last = Date.now();
  }
  /** Take one token. False when the bucket is empty (caller drops the message). */
  take(now?: number): boolean {
    now = now === undefined ? Date.now() : now;
    const dt = Math.max(0, now - this.last) / 1000;
    this.last = now;
    this.tokens = Math.min(this.burst, this.tokens + dt * this.perSec);
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

// ---- "really local" request test (CWE-290 / CWE-306) ----------------------------------------------------
// A reverse tunnel (cloudflared, ngrok, a proxy on the same machine) connects to the loopback server from
// 127.0.0.1, so "the peer is loopback" does not mean "the person is at this PC". A request is really
// local only when the socket is loopback AND the Host header names loopback AND no proxy header is
// present. A tunnel adds those headers
// itself and cannot be told to drop them, and a browser page on another site cannot forge the Host.
const PROXY_HEADERS = ['cf-connecting-ip', 'cf-ray', 'cf-visitor', 'cf-ipcountry', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded', 'x-real-ip', 'true-client-ip'];
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
function isLoopbackAddr(a: unknown): boolean {
  if (typeof a !== 'string') return false;
  const x = a.toLowerCase();
  return x === '::1' || x === '127.0.0.1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(x) || /^::ffff:127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(x);
}
function hostnameOf(h: unknown): string {
  const v = Array.isArray(h) ? h[0] : h;
  if (typeof v !== 'string') return '';
  const s = v.trim().toLowerCase();
  if (s.startsWith('[')) { const e = s.indexOf(']'); return e > 0 ? s.slice(1, e) : ''; }
  return s.replace(/:\d+$/, '');
}
interface ReqLike { socket?: { remoteAddress?: string }; headers: Record<string, string | string[] | undefined> }
function hasProxyHeader(req: ReqLike): boolean {
  for (const h of PROXY_HEADERS) if (req.headers[h] !== undefined) return true;
  return false;
}
function reallyLocal(req: ReqLike): boolean {
  if (!req || !req.socket || !isLoopbackAddr(req.socket.remoteAddress)) return false;
  if (!LOCAL_HOSTS.has(hostnameOf(req.headers.host))) return false;
  return !hasProxyHeader(req);
}
/** Key for per-client limiters. The socket address, except behind a tunnel on this machine (loopback
 *  socket + proxy headers): then the first cf-connecting-ip value if it is an IP literal, else one shared
 *  "proxied" bucket. The headers are never believed on a non-loopback socket. */
function clientKey(req: ReqLike): string {
  const ra = (req && req.socket && req.socket.remoteAddress) || '?';
  // EEM_TRUST_PROXY=1: the operator states that ONLY a reverse proxy can reach this port (a container behind
  // Caddy / the platform edge sees the proxy at a non-loopback address). Then the client address the proxy
  // reports is used for the per-client limiters, from any socket. It never makes a request "local".
  const trusted = process.env.EEM_TRUST_PROXY === '1' && hasProxyHeader(req);
  if (!trusted && (!isLoopbackAddr(ra) || !hasProxyHeader(req))) return ra;
  const first = (name: string): string => { const h = req.headers[name]; const v = Array.isArray(h) ? h[0] : h; return typeof v === 'string' ? v.trim() : ''; };
  let c = '';
  if (trusted) {
    // Only the ONE header the operator's proxy sets (EEM_PROXY_HEADER, default X-Forwarded-For): a proxy
    // passes any other header through as the client wrote it, so reading several lets a client pick its
    // own limiter key (EEM-S17). X-Forwarded-For: the LAST entry is the one the proxy appended.
    const named = String(process.env.EEM_PROXY_HEADER || 'x-forwarded-for').trim().toLowerCase();
    const v = first(named).split(',');
    c = (named === 'x-forwarded-for' ? v[v.length - 1] : v[0]) || '';
    c = c.trim();
  } else {
    c = first('cf-connecting-ip').split(',')[0].trim();
  }
  if (c && c.length <= 45 && nodeNet.isIP(c) !== 0) return 'tun:' + c.toLowerCase();
  return 'tun:unknown';
}

module.exports = { safeEqual, newToken, hashToken, tokenMatches, FailLimiter, TokenBucket, isLoopbackAddr, reallyLocal, clientKey, hasProxyHeader };
