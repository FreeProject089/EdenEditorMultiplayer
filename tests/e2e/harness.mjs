// Shared plumbing for the e2e suites: a real EEM server, a real launcher on free
// ports with every side effect that would touch the machine replaced by a
// recorder, and a seeded session to click at.
//
// Nothing here touches a real Arma install, the real %APPDATA%, or port 8181/8090:
//   - the launcher gets a throw-away "Arma 3" folder (an exe stub + two fake mods)
//   - spawn / openUrl / openPath are recorders, so "Play" and "Open folder" are
//     observable without launching or opening anything
//   - every data dir is under os.tmpdir() and removed on close
import fs from 'node:fs';
import os from 'node:os';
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

const listen = (srv) => new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(srv.address().port)));

/** Real server + real launcher + throw-away Arma folder. */
export async function startStack({ launcher = true } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-e2e-'));
  const { createServer } = require(path.join(ROOT, 'server', 'src', 'server.ts'));
  const server = createServer({ dataDir: path.join(tmp, 'server'), maxConnectionsPerIp: 1000000 });
  const serverPort = await listen(server.httpServer);
  const stack = { tmp, server, serverPort, serverUrl: 'http://127.0.0.1:' + serverPort, spawned: [], opened: [], openedPaths: [], launcher: null, launcherPort: 0, launcherUrl: '', arma: null };

  if (launcher) {
    const armaRoot = path.join(tmp, 'Arma 3');
    fs.mkdirSync(armaRoot, { recursive: true });
    fs.writeFileSync(path.join(armaRoot, 'arma3_x64.exe'), 'MZ');
    // Fake mods so the Mods view has rows to toggle (a folder with an addons dir is a mod).
    for (const m of ['@CBA_A3', '@RHSUSAF', '@ace']) {
      fs.mkdirSync(path.join(armaRoot, m, 'addons'), { recursive: true });
      fs.writeFileSync(path.join(armaRoot, m, 'addons', 'x.pbo'), 'x');
      fs.writeFileSync(path.join(armaRoot, m, 'mod.cpp'), `name = "${m.slice(1)}";\n`);
    }
    // A second copy of CBA (same name: one row, "2 copies") and a leftover EEM copy (never a row, never on -mod=).
    fs.mkdirSync(path.join(armaRoot, '@CBA_A3 copy', 'addons'), { recursive: true });
    fs.writeFileSync(path.join(armaRoot, '@CBA_A3 copy', 'addons', 'x.pbo'), 'x');
    fs.writeFileSync(path.join(armaRoot, '@CBA_A3 copy', 'mod.cpp'), 'name = "CBA_A3";\n');
    fs.mkdirSync(path.join(armaRoot, '@EEM-old', 'addons'), { recursive: true });
    fs.writeFileSync(path.join(armaRoot, '@EEM-old', 'addons', 'eem.pbo'), 'x');
    stack.arma = { root: armaRoot, exe: path.join(armaRoot, 'arma3_x64.exe') };
    // Launch orders (intents) go to %LOCALAPPDATA%\EEM\intents: point it at the scratch folder so a test
    // Play never leaves an order in the real profile for the next real Arma start.
    stack.savedLocalAppData = process.env.LOCALAPPDATA;
    process.env.LOCALAPPDATA = path.join(tmp, 'localappdata');
    const { createLauncher } = require(path.join(ROOT, 'launcher', 'src', 'index.ts'));
    const lch = createLauncher({
      serverUrl: stack.serverUrl,
      armaPath: stack.arma.exe,
      modPath: '@EEM',
      dataDir: path.join(tmp, 'launcher'),
      adminTokenDir: path.join(tmp, 'eem-home'), // never the real %LOCALAPPDATA%\EEM
      spawn: (cmd, args) => { stack.spawned.push({ cmd, args }); return { pid: 0, unref() {} }; },
      openUrl: (u) => { stack.opened.push(u); },
      openPath: (p) => { stack.openedPaths.push(p); },
      uiPollMs: 1000,
      // No real Steam: the launch path and the EEM copy come from the fake Arma folder only.
      steam: { roots: [], running: false }
    });
    stack.launcher = lch;
    stack.launcherPort = await listen(lch.httpServer);
    stack.launcherUrl = 'http://127.0.0.1:' + stack.launcherPort;
    try { if (lch.uiPoll && lch.uiPoll.stop) lch.uiPoll.stop(); } catch (_) { /* optional */ }
  }

  stack.close = async () => {
    const shut = (s) => new Promise((r) => {
      try { s.closeAllConnections && s.closeAllConnections(); } catch (_) { /* gone */ }
      try { s.close(() => r()); } catch (_) { r(); }
      setTimeout(r, 1500);
    });
    if (stack.launcher) await shut(stack.launcher.httpServer);
    try { server.close && server.close(); } catch (_) { /* gone */ }
    await shut(server.httpServer);
    if (stack.launcher) { if (stack.savedLocalAppData === undefined) delete process.env.LOCALAPPDATA; else process.env.LOCALAPPDATA = stack.savedLocalAppData; }
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* best effort */ }
  };
  return stack;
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

/**
 * The state every screen is clicked against: a public session "Operation E2E"
 * with a host and a second editor, some objects, a branch and a snapshot, and a
 * private one behind a password. Returns handles so a suite can act on them.
 */
let seedCount = 0;
export async function seed(stack) {
  seedCount += 1;
  const sid = seedCount === 1 ? 'sess_e2e_main' : 'sess_e2e_main' + seedCount;
  const host = new Peer(stack.serverPort, 'cli_e2e_host', sid, 'Alpha');
  await host.connect();
  await host.join({ password: '', maxPlayers: 8, settings: { title: 'Operation E2E', visibility: 'public', map: 'Altis' }, eemVersion: '0.2.0' }, 'session.create');
  const bravo = new Peer(stack.serverPort, 'cli_e2e_bravo', sid, 'Bravo');
  await bravo.connect();
  await bravo.join();
  const ents = [newEntId(), newEntId(), newEntId()];
  host.submit(ents[0], 'entity.create', { kind: 'Object', class: 'B_Soldier_F', position: [100, 100, 0], rotation: [0, 0, 0] });
  host.submit(ents[1], 'entity.create', { kind: 'Object', class: 'Land_CargoBox_V1_F', position: [110, 100, 0], rotation: [0, 0, 0] });
  await until('ops applied', () => host.lastRevision >= 2);
  bravo.submit(ents[0], 'entity.transform', { position: [120, 100, 0] });
  host.send({ kind: 'snapshot.create', sessionId: sid, label: 'baseline' });
  await host.waitFor('snapshot.saved').catch(() => null);
  host.send({ kind: 'branch.create', sessionId: sid, name: 'feature-x', label: 'feature' });
  await host.waitFor('branch.created', null, 3000).catch(() => null);
  host.send({ kind: 'presence.update', sessionId: sid, clientId: host.clientId, name: 'Alpha', color: '#ffaa00', selection: [ents[0]], camera: [[100, 90, 30], [0, 1, -0.2]], editing: ents[0] });
  // A second, private, password-protected room.
  const sid2 = 'sess_e2e_private' + (seedCount === 1 ? '' : seedCount);
  const p = new Peer(stack.serverPort, 'cli_e2e_priv', sid2, 'Delta');
  await p.connect();
  await p.join({ password: 'secret', maxPlayers: 4, settings: { title: 'Private range', visibility: 'private', map: 'Stratis' }, password2: '' }, 'session.create').catch(() => null);
  await sleep(300);
  return { sid, sid2, host, bravo, priv: p, ents, close() { host.close(); bravo.close(); p.close(); } };
}

/** Recreate whatever a destructive click removed, so the next control sees the same world. */
export async function ensureSeed(stack, seeded) {
  const s = stack.server.sessions.get(seeded.sid);
  const healthy = s && s.clients && s.clients.size >= 2 && s.branches && s.branches.has && s.branches.has('feature-x') &&
    s.snapshots && (s.snapshots.length !== undefined ? s.snapshots.length : s.snapshots.size) > 0;
  if (healthy) return seeded;
  try { seeded.close(); } catch (_) { /* gone */ }
  return seed(stack);
}
