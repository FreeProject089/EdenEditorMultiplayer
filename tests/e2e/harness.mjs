// Shared plumbing for scripts that drive a real EEM server from the outside: a frame-level
// WebSocket peer, a polling wait, and the repo root. tools/console_shots.mjs seeds its
// screenshots with it.
//
// The 0.6 launcher click suites (launcher.e2e.mjs, ui.e2e.mjs) and the stack they started
// (startStack, seed, ensureSeed) went with launcher/. What is left talks to any server over
// the wire, so the Rust one is fine.
import path from 'node:path';
import net from 'node:net';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const helpers = require(path.join(ROOT, 'tests', 'helpers.ts'));
export const { makeOp, newEntId, SimEden } = helpers;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Wait until fn() is truthy (or throw with `what` after timeoutMs). */
export async function until(what, fn, timeoutMs = 8000, stepMs = 25) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) throw new Error('timeout waiting for ' + what);
    await sleep(stepMs);
  }
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

/** A frame-level WebSocket client on Node's built-in WebSocket. */
export class Peer {
  constructor(port, clientId, sessionId, name) {
    this.port = port; this.clientId = clientId; this.sessionId = sessionId; this.name = name || clientId;
    this.frames = []; this.onFrame = null; this.ws = null; this.resumeToken = ''; this.lastRevision = 0;
  }
  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket('ws://127.0.0.1:' + this.port + '/');
      this.ws = ws;
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', () => reject(new Error('ws error')));
      ws.addEventListener('message', (ev) => {
        let m; try { m = JSON.parse(String(ev.data)); } catch (_) { return; }
        if (m.kind === 'session.state' && m.you && m.you.resumeToken) this.resumeToken = m.you.resumeToken;
        if (m.kind === 'op.broadcast' && m.op && m.op.revision > this.lastRevision) this.lastRevision = m.op.revision;
        this.frames.push(m);
        if (this.onFrame) { try { this.onFrame(m); } catch (_) { /* a listener must not kill the socket */ } }
      });
    });
  }
  send(o) { this.ws.send(JSON.stringify(Object.assign({ v: 1 }, o))); }
  waitFor(kind, pred, timeoutMs = 5000) {
    return until(`${this.clientId} frame ${kind}`, () => {
      const i = this.frames.findIndex((f) => f.kind === kind && (!pred || pred(f)));
      return i >= 0 ? this.frames.splice(i, 1)[0] : null;
    }, timeoutMs);
  }
  /** session.join / session.create, resolved on session.state. */
  async join(extra = {}, kind = 'session.join') {
    this.send(Object.assign({ kind, sessionId: this.sessionId, clientId: this.clientId, name: this.name, since: 0, caps: [] }, extra));
    const st = await until(kind + ' answer', () => this.frames.find((f) => f.kind === 'session.state' || f.kind === 'session.created' || f.kind === 'error'), 6000);
    if (st.kind === 'error') throw new Error('join refused: ' + st.code);
    return st;
  }
  submit(entityId, type, payload) {
    const op = makeOp({ clientId: this.clientId, sessionId: this.sessionId, entityId, type, payload, baseRevision: this.lastRevision });
    this.send({ kind: 'op.submit', op });
    return op;
  }
  close() { try { this.ws.close(); } catch (_) { /* gone */ } }
}
