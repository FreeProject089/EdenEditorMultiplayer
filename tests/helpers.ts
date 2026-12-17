'use strict';
// Test helpers: minimal WS client (real sockets), op factories, SimEden client
// that implements the exact fn_applyRemote.sqf rules (ordered apply, self-ack
// skip, gap buffer, duplicate suppression).
const net = require('net');
const crypto = require('crypto');
const { applyOpToState, emptyMissionState }: {
  applyOpToState(state: MissionState, op: Op): MissionState;
  emptyMissionState(): MissionState;
} = require('./lib/model.ts');
// Every wait below goes through the suite's one deadline policy (tests/lib/deadline.ts).
const { scaled }: { scaled(ms: number): number } = require('./lib/deadline.ts');
import type { MissionState, Op, WsMessage } from './lib/types.ts';

let opCounter = 0;
let entCounter = 0;
function newOpId(): string { opCounter += 1; return `op_test_${Date.now()}_${opCounter}`; }
function newEntId(): string { entCounter += 1; return `ent_test_${entCounter}`; }

export interface MakeOpOpts {
  clientId?: string;
  sessionId: string;
  entityId: string;
  type: string;
  payload?: Record<string, unknown> | unknown[];
  baseRevision?: number;
}

function makeOp({ clientId, sessionId, entityId, type, payload, baseRevision }: MakeOpOpts): Op {
  const op = {
    operationId: newOpId(), clientId, sessionId,
    revision: 0, entityId, baseRevision: baseRevision || 0,
    type, payload: payload || {}, timestamp: Date.now()
  };
  // clientId may be filled in by the caller (or defaulted server-side).
  return op as Op;
}

interface Waiter {
  resolve: (msg: WsMessage) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

// ---- Raw WebSocket client ----
class WsClient {
  socket: any;
  buf: Buffer;
  inbox: WsMessage[];
  waiters: Waiter[];
  connected: boolean;
  _seq: number;

  constructor() {
    this.socket = null; this.buf = Buffer.alloc(0);
    this.inbox = []; this.waiters = [];
    this.connected = false; this._seq = 0;
  }
  connect(port: number, path?: string): Promise<void> {
    path = path || '/';
    return new Promise<void>((resolve, reject) => {
      const key: string = crypto.randomBytes(16).toString('base64');
      this.socket = net.createConnection({ port, host: '127.0.0.1' }, () => {
        this.socket.write(
          `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n` +
          'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
          `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
        );
      });
      let header = '';
      const onData = (chunk: Buffer) => {
        if (!this.connected) {
          header += chunk.toString('utf8');
          if (header.includes('\r\n\r\n')) {
            if (!header.startsWith('HTTP/1.1 101')) { reject(new Error('WS upgrade failed: ' + header.slice(0, 80))); return; }
            this.connected = true;
            const idx = header.indexOf('\r\n\r\n');
            const rest = Buffer.from(header.slice(idx + 4), 'utf8');
            header = '';
            this.socket.on('data', (c: Buffer) => this._onData(c));
            if (rest.length) this._onData(rest);
            resolve();
          }
          return;
        }
      };
      this.socket.on('data', onData);
      this.socket.on('error', reject);
    });
  }
  _onData(chunk: Buffer): void {
    // Fast path: adopt the chunk when nothing is buffered (saves an alloc+copy).
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0], b1 = this.buf[1];
      const opcode = b0 & 0x0f;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      if (this.buf.length < off + len) return;
      const data = this.buf.slice(off, off + len);
      this.buf = this.buf.slice(off + len);
      if (opcode === 0x8) { this.close(); return; }
      if (opcode === 0x1) {
        let msg: WsMessage | null = null;
        try { msg = JSON.parse(data.toString('utf8')); } catch (_) {}
        if (msg) this._push(msg);
      }
    }
  }
  _push(msg: WsMessage): void {
    this._seq += 1;
    if (this.waiters.length) {
      const w = this.waiters.shift() as Waiter;
      clearTimeout(w.timer);
      w.resolve(msg);
    } else this.inbox.push(msg);
  }
  send(obj: WsMessage): void { this.sendText(JSON.stringify(obj)); }
  /** Send an already-serialised text frame (lets a test ship a hostile shape a
   *  client-side JSON.stringify could not build, e.g. a 30000-deep array). */
  sendText(text: string): void {
    const data = Buffer.from(text, 'utf8');
    const mask = crypto.randomBytes(4);
    const masked = Buffer.alloc(data.length);
    for (let i = 0; i < data.length; i++) masked[i] = data[i] ^ mask[i % 4];
    let header: Buffer;
    if (data.length < 126) { header = Buffer.alloc(2); header[0] = 0x81; header[1] = 0x80 | data.length; }
    else if (data.length < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 0x80 | 126; header.writeUInt16BE(data.length, 2); }
    else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(data.length), 2); }
    this.socket.write(Buffer.concat([header, mask, masked]));
  }
  /** The next frame, within `timeoutMs` (default 3000) as the deadline policy scales it. */
  next(timeoutMs?: number): Promise<WsMessage> { return this._next(scaled(timeoutMs || 3000)); }
  /** next() with a limit already scaled (the loops below share one deadline). */
  _next(timeoutMs: number): Promise<WsMessage> {
    if (this.inbox.length) return Promise.resolve(this.inbox.shift() as WsMessage);
    return new Promise<WsMessage>((resolve, reject) => {
      // A timed-out waiter leaves the list: left in it, it would take (and lose) the next frame.
      const w: Waiter = { resolve, reject, timer: setTimeout(() => {
        const i = this.waiters.indexOf(w);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error('timeout waiting for frame'));
      }, timeoutMs) };
      this.waiters.push(w);
    });
  }
  // Next frame of a given kind (skips others into inbox handling via predicate loop)
  async nextKind(kind: string, timeoutMs?: number): Promise<WsMessage> {
    const limit = scaled(timeoutMs || 5000);
    return this._nextKindBy(kind, Date.now() + limit, limit);
  }
  /** nextKind() against an absolute deadline already scaled; `limit` is only for the message. */
  async _nextKindBy(kind: string, deadline: number, limit: number): Promise<WsMessage> {
    // The error names what was awaited and what came instead: a bare "timeout waiting for frame"
    // from the inner next() said neither, and a dozen of them under load looked all alike.
    const timeout = (): Error => new Error(`timeout after ${limit} ms waiting for kind=${kind} (inbox: ${this.inbox.map((m) => m.kind).join(',') || 'empty'})`);
    for (;;) {
      for (let i = 0; i < this.inbox.length; i++) {
        if (this.inbox[i].kind === kind) return this.inbox.splice(i, 1)[0];
      }
      if (Date.now() >= deadline) throw timeout();
      const seq = this._seq || 0;
      let msg: WsMessage;
      try { msg = await this._next(Math.max(1, deadline - Date.now())); } catch (_) { throw timeout(); }
      if (msg.kind === kind) return msg;
      this.inbox.push(msg);
      if ((this._seq || 0) === seq) {
        // No new arrival: yield so socket I/O keeps flowing (a microtask livelock
        // would starve the in-process server).
        await new Promise((r) => setTimeout(r, 5));
      }
    }
  }
  close(): void {
    // Graceful FIN (not destroy): lets the server observe the departure
    // via 'end' and free capacity/presence deterministically.
    try { this.socket.end(); } catch (_) {}
  }
}

// ---- Simulated Eden endpoint (mirrors fn_applyRemote.sqf) ----
class SimEden {
  clientId: string;
  sessionId: string;
  ws: WsClient;
  state: MissionState;
  lastApplied: number;
  /** Per-branch gap-buffer watermark (dense `seq` of the last applied op). */
  lastSeq: number;
  pending: Map<string, Op>;
  seen: Set<string>;
  appliedRemote: number;
  appliedOwn: number;     // ordered (idempotent) applications of own broadcasts
  allOps: Op[];           // every op.broadcast received, in arrival order
  emitted: number;        // ops submitted via local() — loop-freedom means no growth from inbound
  broadcasts: WsMessage[];
  _pump: boolean;
  /** Secret issued by the server at first join; required to re-adopt this clientId. */
  resumeToken: string;
  /** Capabilities advertised on join (e.g. ['frag']). */
  caps: string[] | undefined;

  constructor(clientId: string, sessionId: string) {
    this.clientId = clientId; this.sessionId = sessionId;
    this.ws = new WsClient();
    this.state = emptyMissionState();
    this.lastApplied = 0;
    this.lastSeq = 0;
    this.pending = new Map();
    this.seen = new Set();
    this.appliedRemote = 0;
    this.appliedOwn = 0;
    this.allOps = [];
    this.emitted = 0;
    this.broadcasts = [];
    this._pump = true;
    this.resumeToken = '';
    this.caps = undefined;
  }
  async connect(port: number, since?: number): Promise<WsMessage> {
    await this.ws.connect(port);
    const join: WsMessage = { v: 1, kind: 'session.join', sessionId: this.sessionId, clientId: this.clientId, name: this.clientId, since: since === undefined ? this.lastApplied : since, allowInit: true };
    if (this.resumeToken) join.resumeToken = this.resumeToken;
    if (this.caps) join.caps = this.caps;
    this.ws.send(join);
    // Wait for session.state before the pump starts; an error frame fails fast.
    // Earlier frames are parked locally and put back afterwards: pushing them straight
    // back onto ws.inbox would make next() return the same frame forever (microtask livelock).
    let st: WsMessage | null = null;
    const parked: WsMessage[] = [];
    const deadline = Date.now() + scaled(8000);
    while (!st) {
      const m = await this.ws._next(Math.max(1, deadline - Date.now()));
      if (m.kind === 'session.state') st = m;
      else if (m.kind === 'error') throw new Error('join refused: ' + String(m.code) + (m.detail ? ' (' + String(m.detail) + ')' : ''));
      else parked.push(m);
    }
    if (parked.length) this.ws.inbox.unshift(...parked);
    const you = st && (st.you as { resumeToken?: string } | undefined);
    if (you && typeof you.resumeToken === 'string' && you.resumeToken) this.resumeToken = you.resumeToken;
    // pump inbound from here on
    const loop = async (): Promise<void> => {
      while (this._pump) {
        let msg: WsMessage;
        // A quiet socket is not a closed one: keep pumping until close() or the socket ends.
        try { msg = await this.ws.next(8000); } catch (_) { if (this.ws.socket.destroyed || !this.ws.socket.readable) return; continue; }
        this._onFrame(msg);
      }
    };
    loop();
    if (st) {
      const snap = st.snapshot as { state?: MissionState; revision?: number } | undefined;
      if (snap && snap.state) {
        // adopt snapshot as base
        this.state = JSON.parse(JSON.stringify(snap.state));
        this.lastApplied = snap.revision || 0;
      }
      for (const op of ((st.ops as Op[] | undefined) || [])) {
        // A catch-up replay is a contiguous run from `since`: with no watermark yet, the
        // first replayed op starts the run (otherwise seq 7..9 looks like a gap after 0).
        if (this.lastSeq === 0) {
          const b = op.branch || 'main';
          const fs = typeof op.seq === 'number' ? op.seq : op.revision;
          if (fs > 1) this.lastSeq = fs - 1;
        }
        this._onOp(op);
      }
    }
    return st;
  }
  _onFrame(msg: WsMessage): void {
    if (msg.kind === 'op.broadcast') this._onOp(msg.op as Op);
    else this.broadcasts.push(msg);
  }
  _onOp(op: Op | null | undefined): void {
    if (!op) return;
    const own = op.clientId === this.clientId;
    if (!own && this.seen.has(op.operationId)) return; // duplicate suppression
    this.seen.add(op.operationId);
    this.allOps.push(op);
    // `revision` is interleaved across branches, so the watermark is the per-branch
    // dense `seq`: stale check and gap buffer are keyed on (branch, seq).
    const b = op.branch || 'main';
    const s = typeof op.seq === 'number' ? op.seq : op.revision;
    const key = b + '#' + s;
    if (s <= this.lastSeq) return;                       // stale replay
    if (s > this.lastSeq + 1) { this.pending.set(key, op); return; } // gap buffer
    this._apply(op);
    this.lastSeq = s;
    let nxt = this.lastSeq + 1;
    let nkey = b + '#' + nxt;
    while (this.pending.has(nkey)) {
      const o = this.pending.get(nkey) as Op;
      this.pending.delete(nkey);
      this._apply(o);
      this.lastSeq = nxt;
      nxt = this.lastSeq + 1;
      nkey = b + '#' + nxt;
    }
  }
  _apply(op: Op): void {
    applyOpToState(this.state, op);
    this.lastApplied = op.revision;
    if (op.clientId === this.clientId) this.appliedOwn += 1;
    else this.appliedRemote += 1;
  }
  // Presence beacon (camera + selection), like EEM_fnc_presenceTick.
  presence(selection?: string[], camera?: unknown): void {
    this.ws.send({
      v: 1, kind: 'presence.update', clientId: this.clientId,
      selection: selection || [], camera: camera || null, editing: (selection && selection[0]) || null
    });
  }
  // Local user action: pre-apply locally, then submit (revision 0)
  local(op: Op): Op {
    op.clientId = this.clientId; op.sessionId = this.sessionId;
    op.baseRevision = this.lastApplied; op.revision = 0;
    // optimistic local apply, as Eden does (not counted as remote)
    const eff = Object.assign({}, op, { revision: this.lastApplied });
    applyOpToState(this.state, eff);
    this.seen.add(op.operationId);
    this.emitted += 1;
    this.ws.send({ v: 1, kind: 'op.submit', op });
    return op;
  }
  /** Take the oldest received frame of `kind`. SimEden's read loop routes every
   *  non-op frame into `this.broadcasts`, so `ws.inbox` / `ws.next()` never see replies. */
  async waitFor(kind: string, timeoutMs?: number): Promise<WsMessage> {
    const deadline = Date.now() + scaled(timeoutMs || 5000);
    for (;;) {
      for (let i = 0; i < this.broadcasts.length; i++) {
        if (this.broadcasts[i].kind === kind) return this.broadcasts.splice(i, 1)[0];
      }
      if (Date.now() >= deadline) {
        const seen = this.broadcasts.map((m) => m.kind).join(',') || 'none';
        throw new Error(`${this.clientId}: timeout waiting for kind=${kind} (saw: ${seen})`);
      }
      await new Promise((r) => setTimeout(r, 20));
    }
  }
  async waitForRevision(rev: number, timeoutMs?: number): Promise<boolean> {
    const deadline = Date.now() + scaled(timeoutMs || 5000);
    while (Date.now() < deadline) {
      if (this.lastApplied >= rev) return true;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`${this.clientId}: timeout waiting for revision ${rev} (at ${this.lastApplied})`);
  }
  stateKey(): string {
    // deterministic convergence digest: sorted live entities
    const ents = Object.values(this.state.entities || {}).filter((e) => !e.deleted)
      .map((e) => [e.entityId, e.class, (e.position || []).join(','), (e.rotation || []).join(','), JSON.stringify(e.attrs || {})].join('|'))
      .sort().join(';');
    // Links and mission settings are part of convergence too.
    const conns = (this.state.connections || []).map((c) => [c.connection, c.from, c.to].join('>')).sort().join(';');
    const mis = Object.keys(this.state.mission || {}).sort().map((k) => k + '=' + JSON.stringify((this.state.mission as Record<string, unknown>)[k])).join(';');
    return (conns || mis) ? ents + '#' + conns + '#' + mis : ents;
  }
  close(): void { this._pump = false; this.ws.close(); }
}

function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }

/** A fresh, private data folder under the OS temp folder. Never a fixed path: two runs at once would share it. */
function tmpDir(tag: string): string { return require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'eem-' + tag + '-')); }

/** Poll `fn` until it is true; the error names `what` and the time waited. */
async function until(what: string, fn: () => boolean, ms?: number): Promise<void> {
  const limit = scaled(ms || 5000);
  const deadline = Date.now() + limit;
  while (!fn()) {
    if (Date.now() > deadline) throw new Error('timeout after ' + limit + ' ms: ' + what);
    await sleep(15);
  }
}

module.exports = { WsClient, SimEden, makeOp, newOpId, newEntId, sleep, tmpDir, until, scaled };
