'use strict';
// Small, dependency-free abuse-control primitives: constant-time comparison,
// resume tokens, a per-key failure limiter (password guessing) and a token
// bucket (message rate). Kept apart from server.ts so they can be unit tested
// without sockets.
const nodeCrypto = require('crypto');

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

module.exports = { safeEqual, newToken, hashToken, tokenMatches, FailLimiter, TokenBucket };
