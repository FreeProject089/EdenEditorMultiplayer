'use strict';
// Fault-injecting WebSocket relay for the chaos suite.
//
// Sits at the TCP level between a test client and the real server:
//
//   client  <--TCP-->  WsRelay  <--TCP-->  EEM server
//
// The HTTP upgrade is forwarded verbatim (same Sec-WebSocket-Key both ways, so
// the 101 response is byte-identical and needs no re-signing). After the
// handshake the relay splits each direction into whole WebSocket frames and
// schedules them independently, which is what makes it possible to add
// latency, jitter (=> genuine reordering), duplication and drops.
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
}

interface WsFrame {
  raw: Buffer;
  opcode: number;
  payload: Buffer;
}

const EMPTY = Buffer.alloc(0);

/** Observable relay counters, so a chaos test can prove the faults were
 *  actually applied instead of silently degenerating into a no-op. */
const S = { frames: 0, delivered: 0, dropped: 0, duplicated: 0, overtakes: 0, lastDeliverAt: 0, lastDeliverOrder: 0 };

/** Zero the relay counters (call before each scenario). */
function resetStats(): void {
  S.frames = 0; S.delivered = 0; S.dropped = 0; S.duplicated = 0; S.overtakes = 0;
  S.lastDeliverAt = 0; S.lastDeliverOrder = 0;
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
      S.frames += 1;

      if (pol.dropEvery && n % pol.dropEvery === 0) { S.dropped += 1; continue; }
      if (pol.dropKinds && pol.dropKinds.length && pol.dropKinds.indexOf(kindOf(f.payload)) >= 0) { S.dropped += 1; continue; }

      const base = pol.delayMs || 0;
      const jit = pol.jitterMs ? Math.floor(Math.random() * pol.jitterMs) : 0;
      const wait = base + jit;
      S.delivered += 1;
      // Order check: a frame scheduled now that lands after a later-scheduled
      // frame has genuinely overtaken it. Recorded in DELIVERY order.
      S.lastDeliverAt = Date.now();
      if (S.lastDeliverOrder > 0 && S.lastDeliverAt < S.lastDeliverOrder) S.overtakes += 1;
      S.lastDeliverOrder = S.lastDeliverAt;
      const deliver = (): void => { try { p.dst.write(f.raw); } catch (_) {} };
      if (wait <= 0) deliver();
      else {
        const t = setTimeout(deliver, wait);
        if (t.unref) t.unref();
        p.timers.push(t);
      }
      if (pol.dupEvery && n % pol.dupEvery === 0) {
        S.duplicated += 1;
        const t2 = setTimeout(deliver, wait + 1);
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

/** A TCP-level WebSocket relay that can delay/jitter/duplicate/drop frames. */
class WsRelay {
  server: Server;
  pipes: Pipe[];
  port: number = 0;
  _policies: { up: FaultPolicy; down: FaultPolicy };
  _sockets: Socket[];

  constructor(up: FaultPolicy, down: FaultPolicy) {
    this._policies = { up, down };
    this.pipes = [];
    this._sockets = [];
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
        startPipe({ src: client, dst: target, buf: EMPTY, count: 0, policy: this._policies.up, timers: [] });
        startPipe({ src: target, dst: client, buf: EMPTY, count: 0, policy: this._policies.down, timers: [] });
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

  /** Tear down every socket and stop listening. */
  stop(): Promise<void> {
    for (const p of this.pipes) for (const t of p.timers) clearTimeout(t);
    for (const s of this._sockets) { try { s.destroy(); } catch (_) {} }
    return new Promise((resolve) => { this.server.close(() => resolve()); });
  }
}

module.exports = { WsRelay, splitFrames, stats: S, resetStats };
