// Capacity benchmark: "how many users at the same time on one server?"
//
//   node bench/capacity.mjs --quick          small ramp, ~2 min
//   node bench/capacity.mjs --full           full ramp (to 1024 users), ~15 min
//   node bench/capacity.mjs --shape A,B      only some shapes
//   node bench/capacity.mjs --steps 8,16,32  explicit steps
//   node bench/capacity.mjs --window 8       measurement window, seconds
//   node bench/capacity.mjs --presence-delta clients advertise caps:["presence-delta"]
//   node bench/capacity.mjs --out bench/results/capacity.json
//
// Three processes/threads families, so no one measures itself:
//   - the SERVER is the Rust binary (EEM_SERVER_BIN, else server-rs/target/release/eem-server), run by a small
//     Node process that reports the binary's CPU and RSS on request, read from the OS. The Rust server has no
//     event loop to lag, so the lag columns read 0 (the old Node server reported its own event-loop delay);
//   - the CLIENTS run in worker threads, driving real WebSockets with the real
//     v:1 protocol (session.join, op.submit, presence.update, live.update);
//   - this main thread only orchestrates and prints.
//
// Shapes
//   A  one session, N editors (server cap: default 128, ceiling 256)
//   B  many sessions of 6 editors each
//   C  sessions of 32 where 1 user in 8 edits and the rest only send presence
//
// Per editor: presence 2 Hz with a moving camera, ~3 ops/s (exponential gaps)
// plus a burst of 10 ops every ~20 s, and a 1.5 s drag (live.update at 10 Hz)
// every ~6 s.
//
// A step FAILS (and the ramp stops) when broadcast p95 > 250 ms, or any error appears (error frame, refused join,
// socket closed). If the client workers themselves saturate (tick drift p99 >
// 60 ms) the step is flagged "client-saturated" and the ramp stops: that number
// would be about the benchmark, not the server.
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fork, spawn, execFileSync } from 'node:child_process';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __file = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__file), '..');
const require = createRequire(import.meta.url);

const LIMITS = { fanoutP95Ms: 250, lagP99Ms: 100, clientDriftP99Ms: 60 };
const HB = 4000; // histogram buckets of 0.5 ms (0..2000 ms), last one = overflow

// ----------------------------------------------------------------- server role
if (process.argv.includes('--role-server')) {
  const dataDir = process.argv[process.argv.indexOf('--role-server') + 1];
  const bin = process.env.EEM_SERVER_BIN || path.join(ROOT, 'server-rs', 'target', 'release', 'eem-server' + (process.platform === 'win32' ? '.exe' : ''));
  if (!fs.existsSync(bin)) { console.error('capacity: no server binary at ' + bin + ' (cargo build --release in server-rs, or EEM_SERVER_BIN)'); process.exit(2); }
  const net = require('node:net');
  const probe = net.createServer().listen(0, '127.0.0.1', () => {
    const port = probe.address().port;
    probe.close(() => {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-cap-home-'));
      const srv = spawn(bin, ['--port', String(port), '--data', dataDir, '--dedicated'], { env: { ...process.env, EEM_HOME: home }, stdio: ['ignore', 'inherit', 'inherit'] });
      srv.on('exit', (c) => process.exit(c === null ? 1 : c));
      const ready = () => require('node:http').get({ host: '127.0.0.1', port, path: '/v1/health' }, (r) => { r.resume(); if (r.statusCode === 200) process.send({ ready: true, port }); else setTimeout(ready, 100); })
        .on('error', () => setTimeout(ready, 100));
      ready();
      // CPU (user + system, microseconds) and resident memory of the server process, from the OS.
      const usage = () => {
        try {
          if (process.platform === 'linux') {
            const st = fs.readFileSync(`/proc/${srv.pid}/stat`, 'utf8').split(') ')[1].split(' ');
            const tick = 100; // USER_HZ on every Linux the CI runs
            return { cpuUs: (Number(st[11]) + Number(st[12])) * 1e6 / tick, rss: Number(st[21]) * 4096 };
          }
          if (process.platform === 'win32') {
            const out = execFileSync('powershell', ['-NoProfile', '-Command', `$p = Get-Process -Id ${srv.pid}; "$($p.TotalProcessorTime.TotalMilliseconds) $($p.WorkingSet64)"`], { encoding: 'utf8' }).trim().split(/\s+/);
            return { cpuUs: Number(out[0]) * 1000, rss: Number(out[1]) };
          }
          const out = execFileSync('ps', ['-o', 'time=,rss=', '-p', String(srv.pid)], { encoding: 'utf8' }).trim().split(/\s+/);
          const t = out[0].split(/[:.-]/).map(Number);
          return { cpuUs: (t.length >= 3 ? t[t.length - 3] * 60 + t[t.length - 2] + t[t.length - 1] / 100 : 0) * 1e6, rss: Number(out[1]) * 1024 };
        } catch (_) { return { cpuUs: 0, rss: 0 }; }
      };
      process.on('message', (m) => {
        if (m.cmd === 'sample') {
          const u = usage();
          process.send({ sample: m.id, t: process.hrtime.bigint().toString(), cpuUs: u.cpuUs, rss: u.rss, lag: { p50: 0, p99: 0, max: 0 } });
        } else if (m.cmd === 'exit') { srv.kill(); process.exit(0); }
      });
    });
  });
} else if (!isMainThread) {
  runWorker();
} else {
  main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
}

// ----------------------------------------------------------------- worker role
function runWorker() {
  const { port, workerIdx } = workerData;
  const clients = [];
  const ackHist = new Uint32Array(HB);
  const fanHist = new Uint32Array(HB);
  const driftHist = new Uint32Array(HB);
  const stats = { opsSent: 0, presSent: 0, liveSent: 0, bytesOut: 0, bytesIn: 0, framesIn: 0, opsIn: 0, presIn: 0, liveIn: 0,
    errors: 0, errorCodes: {}, rejected: 0, closed: 0, joinFail: 0, joined: 0, ackLost: 0 };
  const bump = (h, ms) => { h[Math.min(HB - 1, Math.max(0, Math.floor(ms * 2)))] += 1; };
  const rnd = Math.random;
  const WS = globalThis.WebSocket;

  function send(c, obj) {
    if (c.ws.readyState !== 1) return;
    const s = JSON.stringify(obj);
    stats.bytesOut += s.length;
    c.ws.send(s);
  }
  function addClient(spec) {
    const c = { id: spec.id, sessionId: spec.sessionId, editor: spec.editor, ws: null, ready: false, lastRev: 0,
      pending: new Map(), entityId: 'ent_' + spec.id, created: false, seqOp: 0,
      nextPres: 0, nextEdit: 0, nextBurst: 0, nextDragStart: 0, dragUntil: 0, nextLive: 0, dragging: false,
      cam: [rnd() * 8000, rnd() * 8000, 50 + rnd() * 100], ph: rnd() * 6 };
    const ws = new WS(`ws://127.0.0.1:${port}/`);
    c.ws = ws;
    ws.onopen = () => {
      send(c, { v: 1, kind: 'session.join', sessionId: c.sessionId, clientId: c.id, name: c.id, since: 0, allowInit: true, ...(process.argv.includes('--presence-delta') ? { caps: ['presence-delta'] } : {}) });
    };
    ws.onmessage = (ev) => {
      const s = typeof ev.data === 'string' ? ev.data : String(ev.data);
      stats.bytesIn += s.length; stats.framesIn += 1;
      const k0 = s.indexOf('"kind":"');
      const kind = k0 < 0 ? '' : s.slice(k0 + 8, s.indexOf('"', k0 + 8));
      if (kind === 'op.broadcast') {
        stats.opsIn += 1;
        const m = JSON.parse(s);
        const op = m.op;
        if (op.revision > c.lastRev) c.lastRev = op.revision;
        if (op.clientId === c.id) {
          const t0 = c.pending.get(op.operationId);
          if (t0 !== undefined) { bump(ackHist, performance.now() - t0); c.pending.delete(op.operationId); }
        } else {
          bump(fanHist, Date.now() - op.timestamp);
        }
      } else if (kind === 'presence.state' || kind === 'presence.delta') stats.presIn += 1;
      else if (kind === 'live.state') stats.liveIn += 1;
      else if (kind === 'session.state') {
        if (!c.ready) {
          c.ready = true; stats.joined += 1;
          const now = performance.now();
          c.nextPres = now + rnd() * 500; c.nextEdit = now + rnd() * 600;
          c.nextBurst = now + 5000 + rnd() * 20000; c.nextDragStart = now + 1000 + rnd() * 6000;
        }
      } else if (kind === 'error') {
        const code = (/"code":"([^"]*)"/.exec(s) || [0, '?'])[1];
        if (!c.ready) stats.joinFail += 1;
        stats.errors += 1; stats.errorCodes[code] = (stats.errorCodes[code] || 0) + 1;
      } else if (kind === 'op.rejected' || kind === 'op.overridden') stats.rejected += 1;
    };
    ws.onerror = () => { stats.errors += 1; stats.errorCodes.socket = (stats.errorCodes.socket || 0) + 1; };
    ws.onclose = () => { if (!c.closing) { stats.closed += 1; stats.errors += 1; stats.errorCodes.closed = (stats.errorCodes.closed || 0) + 1; } c.ready = false; };
    clients.push(c);
  }

  function makeOp(c, type, payload, now) {
    c.seqOp += 1;
    const op = { operationId: `op_${c.id}_${c.seqOp}`, clientId: c.id, sessionId: c.sessionId, revision: 0,
      entityId: c.entityId, baseRevision: c.lastRev, type, payload, timestamp: Date.now() };
    c.pending.set(op.operationId, now);
    if (c.pending.size > 200) { c.pending.clear(); stats.ackLost += 1; }
    send(c, { v: 1, kind: 'op.submit', op });
    stats.opsSent += 1;
  }
  function editOp(c, now) {
    if (!c.created) {
      c.created = true;
      makeOp(c, 'entity.create', { kind: 'Object', class: 'B_Soldier_F', position: [c.cam[0], c.cam[1], 0], rotation: [0, 0, 0] }, now);
    } else {
      makeOp(c, 'entity.transform', { position: [c.cam[0] + rnd() * 20, c.cam[1] + rnd() * 20, 0] }, now);
    }
  }

  const TICK = 20;
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    bump(driftHist, Math.max(0, now - last - TICK));
    last = now;
    for (const c of clients) {
      if (!c.ready) continue;
      if (now >= c.nextPres) {
        c.nextPres = now + 500;
        c.ph += 0.2;
        c.cam[0] += Math.sin(c.ph) * 15; c.cam[1] += Math.cos(c.ph) * 15;
        send(c, { v: 1, kind: 'presence.update', sessionId: c.sessionId, camera: [c.cam.slice(), [Math.sin(c.ph), Math.cos(c.ph), 0]],
          selection: c.created ? [c.entityId] : [], editing: c.dragging ? c.entityId : '' });
        stats.presSent += 1;
      }
      if (!c.editor) continue;
      if (now >= c.nextEdit) {
        editOp(c, now);
        c.nextEdit = now - Math.log(1 - rnd()) * (1000 / 3);
      }
      if (now >= c.nextBurst) {
        for (let i = 0; i < 10; i += 1) editOp(c, now);
        c.nextBurst = now + 15000 + rnd() * 10000;
      }
      if (!c.dragging && now >= c.nextDragStart && c.created) { c.dragging = true; c.dragUntil = now + 1500; c.nextLive = now; }
      if (c.dragging) {
        if (now >= c.dragUntil) {
          c.dragging = false; c.nextDragStart = now + 4500 + rnd() * 3000;
          send(c, { v: 1, kind: 'live.update', sessionId: c.sessionId, phase: 'end', items: [] });
        } else if (now >= c.nextLive) {
          c.nextLive = now + 100;
          send(c, { v: 1, kind: 'live.update', sessionId: c.sessionId, phase: 'drag',
            items: [{ entityId: c.entityId, pos: [c.cam[0] + rnd() * 5, c.cam[1] + rnd() * 5, 0], rot: [0, 0, rnd() * 6] }] });
          stats.liveSent += 1;
        }
      }
    }
  }, TICK);

  const pct = (h, p) => { let tot = 0; for (let i = 0; i < HB; i += 1) tot += h[i]; if (!tot) return null; let acc = 0; const want = tot * p; for (let i = 0; i < HB; i += 1) { acc += h[i]; if (acc >= want) return (i + 1) / 2; } return HB / 2; };
  void pct;
  parentPort.on('message', (m) => {
    if (m.cmd === 'add') {
      let i = 0;
      const t = setInterval(() => {
        // 4 joins per 10 ms: fast, but never a thundering herd on one tick.
        for (let k = 0; k < 4 && i < m.clients.length; k += 1, i += 1) addClient(m.clients[i]);
        if (i >= m.clients.length) { clearInterval(t); parentPort.postMessage({ added: m.id }); }
      }, 10);
    } else if (m.cmd === 'reset') {
      ackHist.fill(0); fanHist.fill(0); driftHist.fill(0);
      const keep = { joined: stats.joined };
      for (const k of Object.keys(stats)) stats[k] = typeof stats[k] === 'object' ? {} : 0;
      stats.joined = keep.joined;
      parentPort.postMessage({ reset: m.id });
    } else if (m.cmd === 'collect') {
      parentPort.postMessage({ collect: m.id, stats: JSON.parse(JSON.stringify(stats)), ack: ackHist.slice(), fan: fanHist.slice(), drift: driftHist.slice(),
        ready: clients.filter((c) => c.ready).length, total: clients.length });
    } else if (m.cmd === 'stop') {
      for (const c of clients) { c.closing = true; try { c.ws.close(); } catch (_) { /* gone */ } }
      parentPort.postMessage({ stopped: m.id });
    }
  });
  void workerIdx;
}

// ----------------------------------------------------------------- main role
function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : def;
}
function histPct(h, p) {
  let tot = 0; for (let i = 0; i < h.length; i += 1) tot += h[i];
  if (!tot) return null;
  let acc = 0; const want = tot * p;
  for (let i = 0; i < h.length; i += 1) { acc += h[i]; if (acc >= want) return (i + 1) / 2; }
  return h.length / 2;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const full = process.argv.includes('--full');
  const quick = !full;
  const windowS = Number(arg('--window', quick ? 5 : 10));
  const warmS = quick ? 2 : 4;
  const shapes = arg('--shape', 'A,B,C').split(',').map((s) => s.trim().toUpperCase());
  const stepsArg = arg('--steps', null);
  const defSteps = quick ? [4, 8, 16, 32, 64, 128, 192] : [4, 8, 16, 32, 64, 128, 256, 384, 512, 768, 1024];
  const steps = stepsArg ? stepsArg.split(',').map(Number) : defSteps;
  const out = path.resolve(ROOT, arg('--out', 'bench/results/capacity.json'));
  const nWorkers = Math.max(2, Math.min(Number(arg('--workers', 8)), os.cpus().length - 4));

  const cpu = os.cpus()[0].model.trim();
  const env = { cpu, cores: os.cpus().length, node: process.version, platform: `${os.platform()} ${os.release()}`, mem: Math.round(os.totalmem() / 2 ** 30) + ' GB',
    clientWorkers: nWorkers, quick, windowS, takenAt: new Date().toISOString() };
  console.log(`\nCAPACITY BENCH (${quick ? 'quick' : 'full'}) - ${cpu}, ${env.cores} logical cores, node ${process.version}`);
  console.log(`server in its own process; ${nWorkers} client worker threads; window ${windowS}s after ${warmS}s warm-up`);
  console.log(`limits: fan-out p95 <= ${LIMITS.fanoutP95Ms} ms, server loop-lag p99 <= ${LIMITS.lagP99Ms} ms, zero errors\n`);

  const results = { env, limits: LIMITS, shapes: {} };
  for (const shape of shapes) results.shapes[shape] = await runShape(shape, steps, { nWorkers, windowS, warmS });

  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(results, null, 2));
  console.log('\nSUMMARY (max N meeting the target)');
  for (const [s, r] of Object.entries(results.shapes)) {
    console.log(`  shape ${s}: ${r.maxN} users${r.stoppedBy ? ` (stopped by: ${r.stoppedBy} at ${r.stoppedAt})` : ' (ramp ended without breaching)'}`);
  }
  console.log(`\nwritten: ${path.relative(ROOT, out)}\n`);
}

function layout(shape, n) {
  // returns [{sessionIdx, editor}] for n users
  const list = [];
  if (shape === 'A') for (let i = 0; i < n; i += 1) list.push({ s: 0, editor: true });
  else if (shape === 'B') for (let i = 0; i < n; i += 1) list.push({ s: Math.floor(i / 6), editor: true });
  else for (let i = 0; i < n; i += 1) list.push({ s: Math.floor(i / 32), editor: i % 8 === 0 });
  return list;
}
const capOf = (shape) => (shape === 'A' ? 256 : shape === 'B' ? 6 : 32);

async function runShape(shape, steps, o) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-cap-'));
  const profDir = arg('--prof', null);
  if (profDir) console.log('capacity: --prof profiled the Node server; the Rust server is profiled with the OS tools (perf, WPR)');
  const child = fork(__file, ['--role-server', dataDir], {
    env: { ...process.env, EEM_MAX_CONN: '20000', EEM_MAX_CONN_IP: '20000', EEM_MAX_SESSIONS: '5000', EEM_LOG_LEVEL: 'warn' }, stdio: ['ignore', 'inherit', 'inherit', 'ipc']
  });
  const waiters = new Map();
  const port = await new Promise((resolve, reject) => {
    child.on('message', (m) => {
      if (m.ready) resolve(m.port);
      if (m.sample !== undefined && waiters.has(m.sample)) { waiters.get(m.sample)(m); waiters.delete(m.sample); }
    });
    child.on('exit', (c) => reject(new Error('server exited ' + c)));
  });
  let sid = 0;
  const sample = () => new Promise((r) => { sid += 1; waiters.set(sid, r); child.send({ cmd: 'sample', id: sid }); });

  const workers = [];
  const wwait = new Map();
  for (let i = 0; i < o.nWorkers; i += 1) {
    const w = new Worker(__file, { workerData: { port, workerIdx: i } });
    w.on('message', (m) => { const k = (m.added ?? m.reset ?? m.collect ?? m.stopped) + ':' + i; if (wwait.has(k)) { wwait.get(k)(m); wwait.delete(k); } });
    w.on('error', (e) => console.error('worker error', e));
    workers.push(w);
  }
  let cmdId = 0;
  const callAll = (cmd, extra) => { cmdId += 1; const id = cmdId; return Promise.all(workers.map((w, i) => new Promise((r) => { wwait.set(id + ':' + i, r); w.postMessage({ cmd, id, ...(extra ? extra(i) : {}) }); }))); };

  // Idle floor: monitorEventLoopDelay on Windows has ~15 ms of timer granularity.
  await sleep(500); await sample(); await sleep(1500);
  const floor = (await sample()).lag.p99;
  const rows = [];
  let cur = 0;
  const sessions = new Set();
  let maxN = 0; let stoppedBy = null; let stoppedAt = null;
  const runTag = crypto.randomBytes(3).toString('hex');
  console.log(`--- shape ${shape} ${shape === 'A' ? '(one session, N editors)' : shape === 'B' ? '(sessions of 6 editors)' : '(sessions of 32, 1 in 8 edits, rest presence only)'}`);
  console.log('    N    sess  ack p50/p95/p99    fanout p50/p95/p99   lag p99  cpu%   rssMB   in KB/s   out KB/s  ops/s  err  verdict');

  for (const target of steps) {
    if (shape === 'A' && target > capOf('A')) { console.log(`    ${String(target).padStart(4)}  (skipped: server caps a session at 256 players)`); break; }
    const full = layout(shape, target);
    const add = full.slice(cur);
    const need = [...new Set(add.map((x) => x.s))].filter((s) => !sessions.has(s));
    for (const s of need) {
      const r = await fetch(`http://127.0.0.1:${port}/v1/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: `sess_cap_${runTag}_${shape}_${s}`, settings: { maxPlayers: capOf(shape), visibility: 'public', title: 'cap' } }) });
      if (!r.ok) { stoppedBy = `session create HTTP ${r.status}`; stoppedAt = target; break; }
      sessions.add(s);
    }
    if (stoppedBy) break;
    const per = workers.map(() => []);
    add.forEach((x, k) => per[(cur + k) % workers.length].push({ id: `c${cur + k}`, sessionId: `sess_cap_${runTag}_${shape}_${x.s}`, editor: x.editor }));
    cur = target;
    await callAll('add', (i) => ({ clients: per[i] }));
    await sleep(o.warmS * 1000);
    await callAll('reset');
    const s0 = await sample();
    await sleep(o.windowS * 1000);
    const s1 = await sample();
    const res = await callAll('collect');
    const ack = new Uint32Array(HB), fan = new Uint32Array(HB), drift = new Uint32Array(HB);
    const st = { opsSent: 0, bytesOut: 0, bytesIn: 0, errors: 0, rejected: 0, closed: 0, joinFail: 0, opsIn: 0, presIn: 0, liveIn: 0, presSent: 0, liveSent: 0, ackLost: 0, errorCodes: {} };
    let ready = 0;
    for (const r of res) {
      for (let i = 0; i < HB; i += 1) { ack[i] += r.ack[i]; fan[i] += r.fan[i]; drift[i] += r.drift[i]; }
      for (const k of Object.keys(st)) if (k !== 'errorCodes') st[k] += r.stats[k];
      for (const [c, n] of Object.entries(r.stats.errorCodes)) st.errorCodes[c] = (st.errorCodes[c] || 0) + n;
      ready += r.ready;
    }
    const wall = Number(BigInt(s1.t) - BigInt(s0.t)) / 1e9;
    const row = {
      n: target, sessions: sessions.size, ready,
      ackMs: { p50: histPct(ack, 0.5), p95: histPct(ack, 0.95), p99: histPct(ack, 0.99) },
      fanoutMs: { p50: histPct(fan, 0.5), p95: histPct(fan, 0.95), p99: histPct(fan, 0.99) },
      lagFloorMs: floor, lagRawP99Ms: s1.lag.p99, lagP99Ms: Math.max(0, s1.lag.p99 - floor), lagMaxMs: s1.lag.max,
      cpuPct: ((s1.cpuUs - s0.cpuUs) / 1e6 / wall) * 100, rssMB: s1.rss / 2 ** 20,
      inKBs: st.bytesOut / wall / 1024, outKBs: st.bytesIn / wall / 1024, // server in = client out
      opsPerSec: st.opsSent / wall, presInPerSec: st.presIn / wall, liveInPerSec: st.liveIn / wall,
      errors: st.errors + (target - ready > 0 ? target - ready : 0), errorCodes: st.errorCodes, rejected: st.rejected, ackLost: st.ackLost,
      clientDriftP99Ms: histPct(drift, 0.99)
    };
    const why = [];
    if (row.ready < target) why.push(`only ${row.ready}/${target} joined`);
    if (row.fanoutMs.p95 !== null && row.fanoutMs.p95 > LIMITS.fanoutP95Ms) why.push('fanout p95');
    if (row.lagP99Ms > LIMITS.lagP99Ms) why.push('loop lag p99');
    if (row.errors > 0) why.push('errors ' + JSON.stringify(row.errorCodes));
    const sat = row.clientDriftP99Ms > LIMITS.clientDriftP99Ms;
    row.clientSaturated = sat;
    row.verdict = sat ? 'CLIENT-SATURATED' : why.length ? 'FAIL ' + why.join(', ') : 'ok';
    rows.push(row);
    const f = (v) => (v === null ? '-' : v.toFixed(0));
    console.log(`  ${String(target).padStart(5)} ${String(row.sessions).padStart(5)}  ${(f(row.ackMs.p50) + '/' + f(row.ackMs.p95) + '/' + f(row.ackMs.p99)).padEnd(16)} ${(f(row.fanoutMs.p50) + '/' + f(row.fanoutMs.p95) + '/' + f(row.fanoutMs.p99)).padEnd(19)} ${row.lagP99Ms.toFixed(1).padStart(7)} ${row.cpuPct.toFixed(0).padStart(5)} ${row.rssMB.toFixed(0).padStart(7)} ${row.inKBs.toFixed(0).padStart(9)} ${row.outKBs.toFixed(0).padStart(10)} ${row.opsPerSec.toFixed(0).padStart(6)} ${String(row.errors).padStart(4)}  ${row.verdict}`);
    if (sat) { stoppedBy = 'client saturation (result not about the server)'; stoppedAt = target; break; }
    if (why.length) { stoppedBy = why.join(', '); stoppedAt = target; break; }
    maxN = target;
  }

  await callAll('stop');
  child.send({ cmd: 'exit' });
  for (const w of workers) w.terminate();
  await sleep(300);
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_) { /* best effort */ }
  console.log(`    => shape ${shape}: max ${maxN}${stoppedBy ? `, stopped by ${stoppedBy} at ${stoppedAt}` : ''}\n`);
  return { maxN, stoppedBy, stoppedAt, rows };
}
