'use strict';
// Fault-injecting WebSocket relay for the chaos, stress and scenario suites.
//
// Sits at the TCP level between a test client and the real server:
//
//   client  <--TCP-->  WsRelay  <--TCP-->  EEM server
//
// The HTTP upgrade is forwarded verbatim (same Sec-WebSocket-Key both ways, so
// the 101 response is byte-identical and needs no re-signing). After the
// handshake the relay splits each direction into whole WebSocket frames and
// schedules them independently, which is what makes it possible to add
// latency, jitter (=> genuine reordering), loss, duplication, bandwidth limits
// and hard disconnects.
//
// One relay = one link = one client. A scenario gives every simulated user its
// own relay and its own profile (see PROFILES), which is how mixed connection
// quality is expressed.
//
// Frames are forwarded as RAW BYTES: client->server frames stay masked (the
// server accepts any mask), server->client frames stay unmasked. The payload
// is only unmasked+JSON.parsed when a kind-aware drop rule needs the 'kind'.
import type { Server, Socket } from 'net';
const net: typeof import('net') = require('net');

/** Per-direction fault policy. */
interface FaultPolicy {
  /** Fixed one-way delay added to every data frame, in ms. */
  delayMs?: number;
  /** Uniform random extra delay in [0, jitterMs), per frame. This is what
   *  produces genuine out-of-order arrival: a frame with a small draw can
   *  overtake an earlier frame with a large one. */
  jitterMs?: number;
  /** Duplicate every Nth data frame (1-based; 3 => every 3rd). */
  dupEvery?: number;
  /** Drop every Nth data frame. Over TCP this cannot happen physically —
   *  it is here to prove the client is idempotent, and is labelled as
   *  synthetic in the test output. */
  dropEvery?: number;
  /** Drop data frames whose JSON 'kind' is in this list. */
  dropKinds?: string[];
  /** Randomly drop this percentage (0..100) of data frames. Synthetic, like
   *  dropEvery: TCP would retransmit. Draws come from the relay's seeded RNG so
   *  a failing run can be replayed with the same seed. */
  lossPct?: number;
  /** Randomly duplicate this percentage (0..100) of data frames. */
  dupPct?: number;
  /** Hold this percentage (0..100) of frames back by reorderMs so that a later
   *  frame overtakes them: reordering without needing a wide jitter. */
  reorderPct?: number;
  /** How long a held-back frame waits, ms (default 40). */
  reorderMs?: number;
  /** Serialise the direction through a pipe of this many KiB/s. Frames queue
   *  behind each other, so a burst builds a backlog exactly like a slow link. */
  bandwidthKBps?: number;
}

interface WsFrame {
  raw: Buffer;
  opcode: number;
  payload: Buffer;
}

const EMPTY = Buffer.alloc(0);

/** Observable relay counters, so a chaos test can prove the faults were
 *  actually applied instead of silently degenerating into a no-op. */
interface RelayStats {
  frames: number; delivered: number; dropped: number; duplicated: number;
  overtakes: number; bytes: number; cuts: number;
  lastDeliverAt: number; lastDeliverOrder: number;
}

function newStats(): RelayStats {
  return { frames: 0, delivered: 0, dropped: 0, duplicated: 0, overtakes: 0, bytes: 0, cuts: 0, lastDeliverAt: 0, lastDeliverOrder: 0 };
}

/** Process-wide counters (aggregate over every relay). chaos.test.ts reads
 *  these; a relay also has its own `stats`, which per-client scenarios read. */
const S: RelayStats = newStats();

/** Zero the relay counters (call before each scenario). */
function resetStats(): void {
  S.frames = 0; S.delivered = 0; S.dropped = 0; S.duplicated = 0; S.overtakes = 0;
  S.bytes = 0; S.cuts = 0; S.lastDeliverAt = 0; S.lastDeliverOrder = 0;
}

/** Small seeded PRNG (mulberry32). Reproducible chaos: the same seed gives the
 *  same drop/dup/reorder decisions for the same frame sequence. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function (): number {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Split as many complete frames as possible out of buf.
 *  Returns the frames plus whatever partial frame is left over. */
function splitFrames(buf: Buffer): { frames: WsFrame[]; rest: Buffer } {
  const frames: WsFrame[] = [];
  let off = 0;
  for (;;) {
    if (buf.length - off < 2) break;
    const b0 = buf[off], b1 = buf[off + 1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let hdr = 2;
    if (len === 126) {
      if (buf.length - off < 4) break;
      len = buf.readUInt16BE(off + 2); hdr = 4;
    } else if (len === 127) {
      if (buf.length - off < 10) break;
      len = Number(buf.readBigUInt64BE(off + 2)); hdr = 10;
    }
    const maskOff = off + hdr;
    const dataOff = maskOff + (masked ? 4 : 0);
    if (buf.length < dataOff + len) break;
    const payload = Buffer.from(buf.subarray(dataOff, dataOff + len));
    if (masked) {
      const m = buf.subarray(maskOff, maskOff + 4);
      for (let i = 0; i < payload.length; i++) payload[i] ^= m[i % 4];
    }
    frames.push({ raw: Buffer.from(buf.subarray(off, dataOff + len)), opcode, payload });
    off = dataOff + len;
  }
  return { frames, rest: buf.length - off ? buf.subarray(off) : EMPTY };
}

function kindOf(payload: Buffer): string {
  try {
    const o = JSON.parse(payload.toString('utf8')) as { kind?: unknown };
    return typeof o.kind === 'string' ? o.kind : '';
  } catch (_) { return ''; }
}

interface Pipe {
  src: Socket;
  dst: Socket;
  buf: Buffer;
  count: number;
  policy: FaultPolicy;
  timers: NodeJS.Timeout[];
  local: RelayStats;
  rng: () => number;
  /** Earliest time the (bandwidth-limited) link is free again. */
  freeAt: number;
  /** Latest scheduled delivery time so far: a frame landing earlier than this
   *  has genuinely overtaken a frame scheduled before it. */
  maxDeliverAt: number;
}

function startPipe(p: Pipe): void {
  p.src.on('data', (chunk: Buffer) => {
    p.buf = p.buf.length ? Buffer.concat([p.buf, chunk]) : chunk;
    const { frames, rest } = splitFrames(p.buf);
    p.buf = rest;
    for (const f of frames) {
      // Control frames bypass the scheduler: delaying a close/ping would
      // change teardown semantics rather than test data-path behaviour.
      if (f.opcode >= 0x8) { try { p.dst.write(f.raw); } catch (_) {} continue; }
      p.count += 1;
      const n = p.count;
      const pol = p.policy;
      S.frames += 1; p.local.frames += 1;

      if (pol.dropEvery && n % pol.dropEvery === 0) { S.dropped += 1; p.local.dropped += 1; continue; }
      if (pol.dropKinds && pol.dropKinds.length && pol.dropKinds.indexOf(kindOf(f.payload)) >= 0) { S.dropped += 1; p.local.dropped += 1; continue; }
      if (pol.lossPct && p.rng() * 100 < pol.lossPct) { S.dropped += 1; p.local.dropped += 1; continue; }

      const now = Date.now();
      const base = pol.delayMs || 0;
      const jit = pol.jitterMs ? Math.floor(p.rng() * pol.jitterMs) : 0;
      let at = now + base + jit;
      // Bandwidth: the frame cannot leave before the link has drained what is
      // ahead of it, and occupies the link for size/rate.
      if (pol.bandwidthKBps && pol.bandwidthKBps > 0) {
        const tx = (f.raw.length / (pol.bandwidthKBps * 1024)) * 1000;
        const start = Math.max(now, p.freeAt);
        p.freeAt = start + tx;
        at = Math.max(at, Math.ceil(p.freeAt) + base);
      }
      if (pol.reorderPct && p.rng() * 100 < pol.reorderPct) at += (pol.reorderMs || 40);
      if (at < p.maxDeliverAt) { S.overtakes += 1; p.local.overtakes += 1; }
      if (at > p.maxDeliverAt) p.maxDeliverAt = at;
      S.delivered += 1; p.local.delivered += 1;
      S.bytes += f.raw.length; p.local.bytes += f.raw.length;
      S.lastDeliverAt = at; S.lastDeliverOrder = at;
      const wait = at - now;
      const deliver = (): void => { try { p.dst.write(f.raw); } catch (_) {} };
      if (wait <= 0) deliver();
      else {
        const t = setTimeout(deliver, wait);
        if (t.unref) t.unref();
        p.timers.push(t);
      }
      const dupNow = (pol.dupEvery && n % pol.dupEvery === 0) || (pol.dupPct && p.rng() * 100 < pol.dupPct);
      if (dupNow) {
        S.duplicated += 1; p.local.duplicated += 1;
        const t2 = setTimeout(deliver, Math.max(0, wait) + 1);
        if (t2.unref) t2.unref();
        p.timers.push(t2);
      }
    }
  });
  p.src.on('error', () => { try { p.dst.destroy(); } catch (_) {} });
  p.dst.on('error', () => { try { p.src.destroy(); } catch (_) {} });
  p.src.on('close', () => { try { p.dst.end(); } catch (_) {} });
  p.dst.on('close', () => { try { p.src.end(); } catch (_) {} });
}

/** A TCP-level WebSocket relay that can delay/jitter/duplicate/drop/throttle
 *  frames and cut the connection. */
class WsRelay {
  server: Server;
  pipes: Pipe[];
  port: number = 0;
  _policies: { up: FaultPolicy; down: FaultPolicy };
  _sockets: Socket[];
  /** This relay's own counters (S is the aggregate over all relays). */
  stats: RelayStats;
  _rng: () => number;

  constructor(up: FaultPolicy, down: FaultPolicy, opts?: { seed?: number }) {
    // Copies: setPolicy() mutates them in place, and a shared PROFILES entry
    // must never be modified by one client's relay.
    this._policies = { up: Object.assign({}, up), down: Object.assign({}, down) };
    this.pipes = [];
    this._sockets = [];
    this.stats = newStats();
    this._rng = mulberry32(opts && typeof opts.seed === 'number' ? opts.seed : Math.floor(Math.random() * 4294967296));
    this.server = net.createServer((client) => this._onClient(client));
  }

  _onClient(client: Socket): void {
    this._sockets.push(client);
    client.setNoDelay(true);

    let head = Buffer.alloc(0);
    const onHead = (chunk: Buffer): void => {
      head = Buffer.concat([head, chunk]);
      const idx = head.indexOf('\r\n\r\n');
      if (idx < 0) return;
      client.removeListener('data', onHead);
      const reqText = head.subarray(0, idx).toString('latin1');
      const early = head.subarray(idx + 4);

      // Rebuild the upgrade request for the real server. Same path/headers, so
      // the same Sec-WebSocket-Key goes out and the 101 comes back valid.
      const line = reqText.split('\r\n')[0];
      const target = net.createConnection({ port: this.port, host: '127.0.0.1' }, () => {
        target.write(line + '\r\n');
        target.write(reqText.slice(line.length + 2) + '\r\n\r\n');
        if (early.length) target.write(early);
      });
      this._sockets.push(target);
      target.setNoDelay(true);

      let resp = Buffer.alloc(0);
      const onResp = (chunk: Buffer): void => {
        resp = Buffer.concat([resp, chunk]);
        const i = resp.indexOf('\r\n\r\n');
        if (i < 0) return;
        target.removeListener('data', onResp);
        const rest = resp.subarray(i + 4);
        client.write(resp.subarray(0, i + 4));
        if (rest.length) client.write(rest);
        const mk = (src: Socket, dst: Socket, policy: FaultPolicy): void => {
          const p: Pipe = { src, dst, buf: EMPTY, count: 0, policy, timers: [], local: this.stats, rng: this._rng, freeAt: 0, maxDeliverAt: 0 };
          this.pipes.push(p);
          startPipe(p);
        };
        mk(client, target, this._policies.up);
        mk(target, client, this._policies.down);
      };
      target.on('data', onResp);
      target.on('error', () => { try { client.destroy(); } catch (_) {} });
    };
    client.on('data', onHead);
    client.on('error', () => { try { client.destroy(); } catch (_) {} });
  }

  /** Start listening; resolves with the port to point clients at. */
  listen(targetPort: number): Promise<number> {
    this.port = targetPort;
    return new Promise((resolve, reject) => {
      this.server.on('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        const a = this.server.address();
        resolve(typeof a === 'object' && a ? a.port : 0);
      });
    });
  }

  /** Change the fault policy of both directions while connections are live
   *  ("the link recovers", "the link degrades"). The policy objects are shared
   *  with the running pipes, so the change applies from the next frame. */
  setPolicy(up: FaultPolicy, down: FaultPolicy): void {
    const pairs: [FaultPolicy, FaultPolicy][] = [[this._policies.up, up], [this._policies.down, down]];
    for (const [dst, src] of pairs) {
      for (const k of Object.keys(dst)) delete (dst as Record<string, unknown>)[k];
      Object.assign(dst, src);
    }
  }

  /** Hard-cut every live connection, keep listening: the client can reconnect
   *  through the same relay. Frames still in flight are discarded, which is
   *  what a real disconnect does. */
  cut(): void {
    this.stats.cuts += 1; S.cuts += 1;
    for (const p of this.pipes) for (const t of p.timers) clearTimeout(t);
    this.pipes = [];
    for (const s of this._sockets) { try { s.destroy(); } catch (_) {} }
    this._sockets = [];
  }

  /** Tear down every socket and stop listening. */
  stop(): Promise<void> {
    for (const p of this.pipes) for (const t of p.timers) clearTimeout(t);
    for (const s of this._sockets) { try { s.destroy(); } catch (_) {} }
    return new Promise((resolve) => { this.server.close(() => resolve()); });
  }
}

/**
 * Named link-quality tiers. One tier per CLIENT: a scenario assigns a tier to
 * each simulated user and gives each its own relay, which is how 'mixed'
 * connection quality is expressed. `lan` is null: no relay at all, the direct
 * connection every other tier is compared with.
 *
 * Numbers are one-way (RTT is about double) and typical consumer figures, not
 * measurements of a particular ISP.
 */
const PROFILES: Record<string, { up: FaultPolicy; down: FaultPolicy } | null> = {
  lan: null,
  good: { up: { delayMs: 5, jitterMs: 3 }, down: { delayMs: 5, jitterMs: 3 } },
  avg: { up: { delayMs: 40, jitterMs: 20, bandwidthKBps: 1024 }, down: { delayMs: 40, jitterMs: 20, bandwidthKBps: 2048 } },
  bad: { up: { delayMs: 150, jitterMs: 100, lossPct: 5, bandwidthKBps: 64 }, down: { delayMs: 150, jitterMs: 100, lossPct: 5, bandwidthKBps: 128 } },
  awful: { up: { delayMs: 300, jitterMs: 200, lossPct: 8, reorderPct: 10, dupPct: 2, bandwidthKBps: 32 }, down: { delayMs: 300, jitterMs: 200, lossPct: 8, reorderPct: 10, dupPct: 2, bandwidthKBps: 64 } }
};

module.exports = { WsRelay, splitFrames, stats: S, resetStats, mulberry32, PROFILES };
