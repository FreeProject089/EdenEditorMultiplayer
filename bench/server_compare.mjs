// A server binary under a scripted load: N clients in one session, each submitting
// entity ops at a fixed rate; every op is timed from the sender's submit to its arrival at another
// member (fan-out latency). Server memory (resident set) is sampled while the load runs.
//
//   node bench/server_compare.mjs --rust server-rs/target/release/eem-server.exe
//   node bench/server_compare.mjs --rust BIN --clients 64 --rate 20 --seconds 15
//   node bench/server_compare.mjs --rust BIN --clients 128 --rate 10 --workers 8 --observers 1,43,85,127
//
// With one client thread (the default) a large run measures the client as much as the server:
// one Node thread parses every frame of every member. --workers N spreads the clients over N
// threads; the send time then travels in the operationId. --observers lists the members whose
// receive times are recorded (default 1): a server writes members one after the other in join order,
// so one early member alone shows its best case. To compare two builds, run it once per binary.
// (It was written to compare the retired Node server with the Rust one, hence its name.)
//
// Plain JavaScript with its own WebSocket client: it runs where Node cannot strip TypeScript.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (n, d) => { const i = process.argv.indexOf(n); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const CLIENTS = Number(arg('--clients', '32'));
const RATE = Number(arg('--rate', '10'));
const SECONDS = Number(arg('--seconds', '10'));
const RUST = arg('--rust', '');
const WORKERS = Math.max(1, Number(arg('--workers', '1')));
const OBSERVERS = arg('--observers', '1').split(',').map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < CLIENTS);
const absNow = () => performance.timeOrigin + performance.now();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((res, rej) => { const s = net.createServer(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
}

class Ws {
  constructor() { this.buf = Buffer.alloc(0); this.onMsg = () => {}; this.open = false; }
  connect(port) {
    return new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString('base64');
      this.s = net.createConnection({ host: '127.0.0.1', port }, () => {
        this.s.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
      });
      this.s.setNoDelay(true);
      this.s.on('error', reject);
      this.s.on('data', (c) => {
        this.buf = Buffer.concat([this.buf, c]);
        if (!this.open) {
          const i = this.buf.indexOf('\r\n\r\n');
          if (i < 0) return;
          if (!this.buf.slice(0, 12).toString().includes('101')) return reject(new Error('upgrade refused'));
          this.open = true; this.buf = this.buf.slice(i + 4); resolve();
        }
        this.drain();
      });
    });
  }
  drain() {
    for (;;) {
      if (this.buf.length < 2) return;
      let len = this.buf[1] & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      if (this.buf.length < off + len) return;
      const op = this.buf[0] & 0x0f;
      const data = this.buf.slice(off, off + len);
      this.buf = this.buf.slice(off + len);
      if (op === 0x9) this.raw(0xA, Buffer.alloc(0));
      else if (op === 0x1) { try { this.onMsg(JSON.parse(data.toString('utf8'))); } catch (_) { /* not JSON */ } }
    }
  }
  raw(opcode, payload) {
    const mask = crypto.randomBytes(4);
    const len = payload.length;
    const head = len < 126 ? Buffer.from([0x80 | opcode, 0x80 | len]) : len < 65536 ? Buffer.from([0x80 | opcode, 0x80 | 126, len >> 8, len & 255]) : null;
    const h = head || Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(len)); return b; })()]);
    const body = Buffer.alloc(len);
    for (let i = 0; i < len; i++) body[i] = payload[i] ^ mask[i % 4];
    this.s.write(Buffer.concat([h, mask, body]));
  }
  send(o) { this.raw(0x1, Buffer.from(JSON.stringify(o), 'utf8')); }
  close() { try { this.s.destroy(); } catch (_) { /* gone */ } }
}

function rssKb(pid) {
  try {
    if (process.platform === 'linux') {
      const m = /VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'));
      return m ? Number(m[1]) : 0;
    }
    if (process.platform === 'win32') {
      const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
      const f = out.trim().split('","');
      return f.length >= 5 ? Number(f[4].replace(/[^\d]/g, '')) || 0 : 0;
    }
  } catch (_) { /* gone */ }
  return 0;
}

async function startServer(label, cmd, args) {
  const port = await freePort();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-cmp-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-cmp-home-'));
  const env = { ...process.env, EEM_HOME: home, EEM_MAX_CONN_IP: '100000', EEM_MAX_PLAYERS: '256', EEM_LOG_LEVEL: 'warn' };
  const child = spawn(cmd, [...args, '--port', String(port), '--data', data, '--dedicated'], { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'ignore'] });
  for (let i = 0; i < 300; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/v1/health`); if (r.ok) break; } catch (_) { /* not yet */ }
    await sleep(50);
  }
  return { label, port, child, cleanup: () => { try { child.kill(); } catch (_) { /* gone */ } setTimeout(() => { for (const d of [data, home]) try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* busy */ } }, 500); } };
}

const pct = (a, p) => (a.length ? a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))] : 0);

async function run(srv) {
  const sid = `sess_cmp_${Date.now()}`;
  const r = await fetch(`http://127.0.0.1:${srv.port}/v1/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: sid, settings: { maxPlayers: Math.min(256, CLIENTS + 2), visibility: 'public', title: 'cmp' } }) });
  if (!r.ok) throw new Error(`${srv.label}: POST /v1/session ${r.status}`);
  const rssIdle = rssKb(srv.child.pid);
  const sentAt = new Map();
  const lat = [];
  const ack = [];
  const errors = {};
  let received = 0;
  const clients = [];
  for (let i = 0; i < CLIENTS; i++) {
    const ws = new Ws();
    await ws.connect(srv.port);
    const joined = new Promise((res, rej) => {
      ws.onMsg = (m) => {
        if (m.kind === 'session.state') res();
        else if (m.kind === 'error') rej(new Error('join: ' + m.code));
      };
    });
    ws.send({ v: 1, kind: 'session.join', sessionId: sid, clientId: `cli_${i}`, name: `cli_${i}`, since: 0, allowInit: true });
    await joined;
    // Client 1 observes: the time an op of any other client reaches it.
    ws.onMsg = (m) => {
      if (m.kind === 'op.ack' && i === 0 && sentAt.has(m.operationId)) ack.push(performance.now() - sentAt.get(m.operationId));
      else if (m.kind === 'op.broadcast' && OBSERVERS.includes(i) && m.op && sentAt.has(m.op.operationId) && m.op.clientId !== `cli_${i}`) {
        lat.push(performance.now() - sentAt.get(m.op.operationId)); received++;
      } else if (m.kind === 'error') errors[m.code] = (errors[m.code] || 0) + 1;
    };
    clients.push(ws);
  }
  const rssJoined = rssKb(srv.child.pid);
  let seq = 0;
  let rssPeak = rssJoined;
  const t0 = performance.now();
  const timers = clients.map((ws, i) => {
    const ent = `ent_cmp_${i}`;
    ws.send({ v: 1, kind: 'op.submit', op: { operationId: `op_cmp_${i}_c`, clientId: `cli_${i}`, sessionId: sid, revision: 0, baseRevision: 0, entityId: ent, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [i, 0, 0] }, timestamp: Date.now() } });
    return setInterval(() => {
      const id = `op_cmp_${i}_${++seq}`;
      sentAt.set(id, performance.now());
      ws.send({ v: 1, kind: 'op.submit', op: { operationId: id, clientId: `cli_${i}`, sessionId: sid, revision: 0, baseRevision: 0, entityId: ent, type: 'entity.transform', payload: { position: [i, seq % 1000, 0] }, timestamp: Date.now() } });
    }, 1000 / RATE);
  });
  const sampler = setInterval(() => { rssPeak = Math.max(rssPeak, rssKb(srv.child.pid)); }, 1000);
  await sleep(SECONDS * 1000);
  for (const t of timers) clearInterval(t);
  await sleep(1500);
  clearInterval(sampler);
  const secs = (performance.now() - t0) / 1000;
  for (const ws of clients) ws.close();
  lat.sort((a, b) => a - b);
  ack.sort((a, b) => a - b);
  const expected = OBSERVERS.reduce((a, o) => a + [...sentAt.keys()].filter((k) => !k.startsWith(`op_cmp_${o}_`)).length, 0);
  return {
    server: srv.label, clients: CLIENTS, ratePerClient: RATE, opsSent: sentAt.size, opsPerSec: Math.round(sentAt.size / secs),
    delivered: `${received}/${expected}`,
    latMs: { p50: +pct(lat, 50).toFixed(2), p95: +pct(lat, 95).toFixed(2), p99: +pct(lat, 99).toFixed(2), max: +(lat[lat.length - 1] || 0).toFixed(2) },
    ackMs: { p50: +pct(ack, 50).toFixed(2), p95: +pct(ack, 95).toFixed(2) },
    rssMB: { idle: +(rssIdle / 1024).toFixed(1), joined: +(rssJoined / 1024).toFixed(1), peak: +(rssPeak / 1024).toFixed(1) },
    errors
  };
}

async function clientWorker() {
  const { port, sid, ids, rate, seconds, observers } = workerData;
  const lat = [], ack = [], errors = {};
  const clients = [];
  for (const i of ids) {
    const ws = new Ws();
    await ws.connect(port);
    await new Promise((res, rej) => {
      ws.onMsg = (m) => { if (m.kind === 'session.state') res(); else if (m.kind === 'error') rej(new Error('join: ' + m.code)); };
      ws.send({ v: 1, kind: 'session.join', sessionId: sid, clientId: `cli_${i}`, name: `cli_${i}`, since: 0, allowInit: true });
    });
    const sentAt = (id) => { const m = /^op_cmp_(\d+)_\d+_([\d.]+)$/.exec(id || ''); return m ? [Number(m[1]), Number(m[2])] : null; };
    ws.onMsg = (m) => {
      if (m.kind === 'op.ack' && i === 0) { const s = sentAt(m.operationId); if (s) ack.push(absNow() - s[1]); }
      else if (m.kind === 'op.broadcast' && observers.includes(i) && m.op) { const s = sentAt(m.op.operationId); if (s && s[0] !== i) lat.push(absNow() - s[1]); }
      else if (m.kind === 'error') errors[m.code] = (errors[m.code] || 0) + 1;
    };
    clients.push([i, ws]);
  }
  parentPort.postMessage({ joined: true });
  await new Promise((r) => parentPort.once('message', r));
  let seq = 0, sent = 0;
  const sentBy = {};
  const timers = clients.map(([i, ws]) => {
    const ent = `ent_cmp_${i}`;
    ws.send({ v: 1, kind: 'op.submit', op: { operationId: `op_cmp_${i}_c`, clientId: `cli_${i}`, sessionId: sid, revision: 0, baseRevision: 0, entityId: ent, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [i, 0, 0] }, timestamp: Date.now() } });
    return setInterval(() => {
      ++seq; sent++; sentBy[i] = (sentBy[i] || 0) + 1;
      ws.send({ v: 1, kind: 'op.submit', op: { operationId: `op_cmp_${i}_${seq}_${absNow().toFixed(3)}`, clientId: `cli_${i}`, sessionId: sid, revision: 0, baseRevision: 0, entityId: ent, type: 'entity.transform', payload: { position: [i, seq % 1000, 0] }, timestamp: Date.now() } });
    }, 1000 / rate);
  });
  await sleep(seconds * 1000);
  for (const t of timers) clearInterval(t);
  await sleep(1500);
  parentPort.postMessage({ lat, ack, sent, sentBy, errors });
  for (const [, ws] of clients) ws.close();
}

async function runWorkers(srv) {
  const sid = `sess_cmp_${Date.now()}`;
  const r = await fetch(`http://127.0.0.1:${srv.port}/v1/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: sid, settings: { maxPlayers: Math.min(256, CLIENTS + 2), visibility: 'public', title: 'cmp' } }) });
  if (!r.ok) throw new Error(`${srv.label}: POST /v1/session ${r.status}`);
  const rssIdle = rssKb(srv.child.pid);
  const groups = Array.from({ length: Math.min(WORKERS, CLIENTS) }, () => []);
  for (let i = 0; i < CLIENTS; i++) groups[i % groups.length].push(i);
  const workers = [];
  for (const ids of groups) {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { port: srv.port, sid, ids, rate: RATE, seconds: SECONDS, observers: OBSERVERS } });
    await new Promise((res, rej) => { w.once('message', res); w.once('error', rej); });
    workers.push(w);
  }
  const rssJoined = rssKb(srv.child.pid);
  let rssPeak = rssJoined;
  const t0 = performance.now();
  const sampler = setInterval(() => { rssPeak = Math.max(rssPeak, rssKb(srv.child.pid)); }, 1000);
  const done = Promise.all(workers.map((w) => new Promise((res) => w.once('message', res))));
  for (const w of workers) w.postMessage('go');
  const parts = await done;
  clearInterval(sampler);
  const secs = (performance.now() - t0) / 1000;
  for (const w of workers) w.terminate();
  const lat = parts.flatMap((p) => p.lat).sort((a, b) => a - b);
  const ack = parts.flatMap((p) => p.ack).sort((a, b) => a - b);
  const sent = parts.reduce((a, p) => a + p.sent, 0);
  const errors = {};
  for (const p of parts) for (const [k, v] of Object.entries(p.errors)) errors[k] = (errors[k] || 0) + v;
  const sentBy = {};
  for (const p of parts) Object.assign(sentBy, p.sentBy);
  const expected = OBSERVERS.reduce((a, o) => a + sent - (sentBy[o] || 0), 0);
  return {
    server: srv.label, clients: CLIENTS, ratePerClient: RATE, workers: groups.length, opsSent: sent, opsPerSec: Math.round(sent / secs),
    delivered: `${lat.length}/${expected}`,
    latMs: { p50: +pct(lat, 50).toFixed(2), p95: +pct(lat, 95).toFixed(2), p99: +pct(lat, 99).toFixed(2), max: +(lat[lat.length - 1] || 0).toFixed(2) },
    ackMs: { p50: +pct(ack, 50).toFixed(2), p95: +pct(ack, 95).toFixed(2) },
    rssMB: { idle: +(rssIdle / 1024).toFixed(1), joined: +(rssJoined / 1024).toFixed(1), peak: +(rssPeak / 1024).toFixed(1) },
    errors
  };
}

async function main() {
  const targets = [];
  if (RUST) targets.push(['rust', path.resolve(RUST), []]);
  if (!targets.length) { console.error('nothing to run: pass --rust BIN'); process.exit(2); }
  const out = [];
  for (const [label, cmd, args] of targets) {
    const srv = await startServer(label, cmd, args);
    try { out.push(await (WORKERS > 1 ? runWorkers(srv) : run(srv))); } finally { srv.cleanup(); }
    await sleep(800);
  }
  console.log(JSON.stringify({ platform: `${process.platform} ${process.arch}`, cpus: os.cpus().length, results: out }, null, 2));
  process.exit(0);
}

if (isMainThread) main().catch((e) => { console.error(e); process.exit(1); });
else clientWorker().catch((e) => { console.error(e); process.exit(1); });
