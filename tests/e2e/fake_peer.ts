'use strict';
// FakePeer: a scripted second "Eden" for the live test with the real game.
//
// The real Eden hosts (or listens); this client joins the same session and, on a
// timer, does what a collaborator does: creates a crate, moves it, rotates it,
// deletes it; sends presence (an orbiting camera, a selection, an "editing"
// marker); and prints what it receives from the real Eden (its ops, its
// presence). The human then checks in the game that a peer named FakePeer, its
// camera, its selection and a crate appear, move and disappear.
//
//   node tests/e2e/fake_peer.ts --port 8090 --session default
//   node tests/e2e/fake_peer.ts --port 8090 --listen           (join the first public lobby that appears)
//   node tests/e2e/fake_peer.ts --port 8090 --session live1 --create --world Stratis
//
// Options: --name FakePeer  --color #ff8800  --center 4000,4000,60  --step 1500 (ms per script step)
//          --duration 0 (seconds, 0 = until Ctrl-C)  --wait 120 (seconds to wait for a lobby / the session)
//          --password X  --quiet  --drag 3000 (ms of scripted live drag, K7)
//
// Protocol use is v:1 only (session.join, op.submit, presence.update, live.update K7): nothing here
// is a new frame. Presence is capped at 4 Hz, as the contract (K3) says.
import type { Op, WsMessage } from '../lib/types.ts';
const http = require('node:http');
const { randomBytes } = require('node:crypto');
const { WsClient, makeOp } = require('../helpers.ts');
// helpers.newEntId is a per-process counter: two runs (or a peer and the game) would collide.
const newEntId = (): string => 'ent_' + randomBytes(4).toString('hex');

interface PeerOptions {
  port: number;
  session?: string;
  listen?: boolean;
  create?: boolean;
  world?: string;
  name?: string;
  color?: string;
  center?: [number, number, number];
  stepMs?: number;
  durationMs?: number;
  /** Run exactly this many cycles, then stop (tests); durationMs is ignored when set. */
  cycles?: number;
  waitMs?: number;
  /** Length of the scripted live drag (K7), ms. Default 3000. */
  dragMs?: number;
  password?: string;
  clientId?: string;
  log?: (line: string) => void;
}

interface PeerSummary {
  sessionId: string;
  clientId: string;
  sent: { creates: number; moves: number; rotates: number; deletes: number; presence: number; live: number; liveEnds: number };
  /** Ops received from someone else (the real Eden). */
  foreignOps: { type: string; entityId: string; by: string }[];
  /** Other clients seen in presence.state (name -> last row). */
  others: Record<string, { color: unknown; camera: unknown; selection: unknown; editing: unknown }>;
  errors: string[];
  /** live.state frames (K7) received from someone else: the real Eden dragging. */
  liveSeen: { name: string; phase: string; items: number }[];
}

interface LobbyRow { sessionId: string; title?: string; players?: number }

function getJson(port: number, route: string): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const r = http.get({ host: '127.0.0.1', port, path: route }, (res: import('http').IncomingMessage) => {
      let raw = '';
      res.on('data', (c: Buffer) => { raw += c; });
      res.on('end', () => { try { resolve({ status: res.statusCode || 0, body: JSON.parse(raw) }); } catch (e) { reject(e); } });
    });
    r.on('error', reject);
    r.setTimeout(4000, () => r.destroy(new Error('http timeout')));
  });
}

function postJson(port: number, route: string, body: unknown): Promise<number> {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, path: route, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, (res: import('http').IncomingMessage) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode || 0));
    });
    r.on('error', reject);
    r.end(data);
  });
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Poll the public lobby list until a session appears (the real Eden hosting). */
async function discover(port: number, waitMs: number, log: (l: string) => void): Promise<string> {
  const t0 = Date.now();
  let announced = false;
  while (Date.now() - t0 < waitMs) {
    try {
      const r = await getJson(port, '/v1/sessions');
      const rows = (r.body.lobbies as LobbyRow[]) || [];
      if (rows.length) { log(`lobby found: "${rows[0].title || ''}" (${rows[0].sessionId})`); return rows[0].sessionId; }
    } catch (_) { /* server not up yet */ }
    if (!announced) { log('waiting for a public lobby (host one in Eden: Tools > EEM > Sessions)...'); announced = true; }
    await sleep(1000);
  }
  throw new Error(`no public lobby appeared within ${Math.round(waitMs / 1000)} s`);
}

function normColor(c: string | undefined): string {
  return c && /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(c) ? c.toLowerCase() : '#ff8800';
}

/** Run the peer. Resolves with a summary when the duration ends or stop() is called. */
function startPeer(o: PeerOptions): { done: Promise<PeerSummary>; stop(): void; summary: PeerSummary } {
  const log = o.log || ((l: string): void => console.log(l));
  const name = o.name || 'FakePeer';
  const color = normColor(o.color);
  const center = o.center || [4000, 4000, 60];
  const stepMs = Math.max(200, o.stepMs || 1500);
  const clientId = o.clientId || 'cli_fakepeer_' + randomBytes(3).toString('hex');
  const summary: PeerSummary = {
    sessionId: '', clientId, sent: { creates: 0, moves: 0, rotates: 0, deletes: 0, presence: 0, live: 0, liveEnds: 0 },
    foreignOps: [], others: {}, errors: [], liveSeen: []
  };
  let stopped = false;
  let stopNow: () => void = () => { stopped = true; };
  const stop = (): void => stopNow();

  const done = (async (): Promise<PeerSummary> => {
    const sid = o.session || (o.listen ? await discover(o.port, o.waitMs || 120000, log) : 'default');
    summary.sessionId = sid;
    if (o.create) {
      const st = await postJson(o.port, '/v1/session', { sessionId: sid, settings: { title: 'Live test', visibility: 'public', world: o.world || '' } }).catch(() => 0);
      log(`create session ${sid}: HTTP ${st} (200 with session-exists is fine)`);
    }
    const ws = new WsClient();
    let lastRevision = 0;
    let joined: ((m: WsMessage) => void) | null = null;
    const names = new Map<string, string>();
    const onFrame = (m: WsMessage): void => {
      if (m.kind === 'session.state' || m.kind === 'error') { if (joined) { joined(m); } }
      if (m.kind === 'session.state' && typeof m.revision === 'number') lastRevision = Math.max(lastRevision, m.revision);
      if (m.kind === 'op.broadcast' && m.op) {
        const op = m.op as Op;
        if (op.revision > lastRevision) lastRevision = op.revision;
        const by = ((m as { by?: { name?: string } }).by || {}).name || op.clientId;
        if (op.clientId !== clientId) {
          summary.foreignOps.push({ type: op.type, entityId: op.entityId, by: String(by) });
          log(`  <- op ${op.type} ${op.entityId} by ${by} (rev ${op.revision})`);
        }
      } else if (m.kind === 'presence.state') {
        for (const c of ((m.clients as { clientId: string; name?: string; color?: unknown; camera?: unknown; selection?: unknown; editing?: unknown }[]) || [])) {
          if (c.clientId === clientId) continue;
          const nm = c.name || c.clientId;
          const prev = JSON.stringify(summary.others[nm] || null);
          summary.others[nm] = { color: c.color, camera: c.camera, selection: c.selection, editing: c.editing };
          if (prev !== JSON.stringify(summary.others[nm])) {
            names.set(c.clientId, nm);
            log(`  <- presence ${nm} color=${JSON.stringify(c.color)} camera=${JSON.stringify(c.camera)} selection=${JSON.stringify(c.selection)} editing=${JSON.stringify(c.editing || '')}`);
          }
        }
      } else if (m.kind === 'live.state') {
        const lm = m as { clientId?: string; name?: string; phase?: string; items?: { entityId: string; pos?: number[]; rot?: number[] }[] };
        if (lm.clientId !== clientId) {
          const who = lm.name || lm.clientId || '?';
          const its = lm.items || [];
          summary.liveSeen.push({ name: who, phase: String(lm.phase), items: its.length });
          log(`  <- live ${who} ${String(lm.phase)} ${its.map((i) => i.entityId + '@' + JSON.stringify(i.pos)).join(' ')}`);
        }
      } else if (m.kind === 'error') {
        summary.errors.push(String(m.code) + (m.detail ? ' (' + String(m.detail) + ')' : ''));
        log(`  <- ERROR ${String(m.code)} ${m.detail ? String(m.detail) : ''}`);
      } else if (m.kind === 'lobby.state') {
        log('  <- lobby.state ' + JSON.stringify(((m.clients as { name?: string; role?: string }[]) || []).map((c) => `${c.name}:${c.role}`)));
      }
    };
    ws._push = onFrame;

    // Join, retrying while the session does not exist yet (the human is still
    // opening Eden): the server answers an error, we wait and try again.
    const t0 = Date.now();
    for (;;) {
      if (stopped) return summary;
      try { await ws.connect(o.port); } catch (e) {
        if (Date.now() - t0 > (o.waitMs || 120000)) throw new Error('cannot reach the EEM server on :' + o.port);
        await sleep(1000); continue;
      }
      const answer = new Promise<WsMessage>((resolve) => { joined = resolve; });
      const join: WsMessage = { v: 1, kind: 'session.join', sessionId: sid, clientId, name, since: 0, caps: [] };
      if (o.password) join.password = o.password;
      if (o.world) join.world = o.world;
      ws.send(join);
      const r = await Promise.race([answer, sleep(6000).then(() => null)]);
      if (r && r.kind === 'session.state') break;
      const why = r ? `${String(r.code)}${r.detail ? ' ' + String(r.detail) : ''}` : 'no answer';
      if (r && r.code === 'world-mismatch') throw new Error('join refused: world-mismatch ' + String(r.detail || ''));
      if (Date.now() - t0 > (o.waitMs || 120000)) throw new Error('could not join ' + sid + ': ' + why);
      log(`join ${sid} refused (${why}), retrying...`);
      try { ws.socket.destroy(); } catch (_) { /* gone */ }
      ws.connected = false;
      await sleep(1500);
    }
    joined = null;
    log(`joined ${sid} as ${name} (${clientId}), revision ${lastRevision}`);

    const submit = (entityId: string, type: string, payload: Record<string, unknown>): void => {
      const op = makeOp({ clientId, sessionId: sid, entityId, type, payload, baseRevision: lastRevision });
      ws.send({ v: 1, kind: 'op.submit', op });
    };
    const P = (dx: number, dy: number, dz: number): [number, number, number] => [center[0] + dx, center[1] + dy, center[2] + dz];

    // ---- presence: <= 4 Hz and only on change ------------------------------
    let selection: string[] = [];
    let editing = '';
    let angle = 0;
    let lastSent = '';
    const presence = setInterval(() => {
      angle += 0.15;
      const cam: [number, number, number] = P(Math.cos(angle) * 40, Math.sin(angle) * 40, 25);
      const dir: [number, number, number] = [-Math.cos(angle), -Math.sin(angle), -0.4];
      const body = { camera: [cam.map((v) => Math.round(v * 10) / 10), dir.map((v) => Math.round(v * 100) / 100)], selection, editing, name, color };
      const key = JSON.stringify(body);
      if (key === lastSent) return;
      lastSent = key;
      ws.send(Object.assign({ v: 1, kind: 'presence.update', sessionId: sid, clientId }, body));
      summary.sent.presence += 1;
    }, 300);

    // ---- the script: one cycle = crate appears, moves, rotates, disappears --
    const cycle = async (n: number): Promise<void> => {
      const crate = newEntId();
      const soldier = newEntId();
      const off = (n % 4) * 6;
      submit(crate, 'entity.create', { kind: 'Object', class: 'Box_NATO_Ammo_F', position: P(15 + off, 0, 0), rotation: [0, 0, 0], mod: '' });
      summary.sent.creates += 1;
      log(`-> create crate ${crate} at ${JSON.stringify(P(15 + off, 0, 0))}`);
      selection = [crate]; editing = '';
      log(`-> select crate (presence selection, held for a few seconds)`);
      await sleep(stepMs);
      submit(soldier, 'entity.create', { kind: 'Object', class: 'B_Soldier_F', position: P(20 + off, 6, 0), rotation: [0, 0, 0], mod: '' });
      summary.sent.creates += 1;
      log(`-> create soldier ${soldier}`);
      selection = [crate, soldier];
      await sleep(stepMs);
      for (let i = 1; i <= 3; i += 1) {
        editing = crate;
        submit(crate, 'entity.transform', { position: P(15 + off + i * 4, i * 2, 0) });
        summary.sent.moves += 1;
        log(`-> move crate to ${JSON.stringify(P(15 + off + i * 4, i * 2, 0))}`);
        await sleep(Math.round(stepMs / 2));
      }
      // K7: a 3 s drag streamed at 10 Hz (phase 'drag'), then 'end', then the
      // committed transform through the normal op path.
      {
        const dragMs = o.dragMs === undefined ? 3000 : o.dragMs;
        const frames = Math.max(1, Math.round(dragMs / 100));
        const from = P(15 + off + 12, 6, 0);
        log(`-> drag crate: ${frames} live.update frames at 10 Hz`);
        selection = [crate]; editing = crate;
        for (let f = 1; f <= frames; f += 1) {
          const t = f / frames;
          const pos = [from[0] + Math.sin(t * Math.PI * 2) * 6, from[1] + t * 20, from[2]].map((v) => Math.round(v * 10) / 10);
          ws.send({ v: 1, kind: 'live.update', sessionId: sid, clientId, items: [{ entityId: crate, pos, rot: [0, 0, Math.round(t * 90)] }], phase: 'drag' });
          summary.sent.live += 1;
          await sleep(100);
        }
        const fin = P(15 + off + 12, 26, 0);
        ws.send({ v: 1, kind: 'live.update', sessionId: sid, clientId, items: [{ entityId: crate, pos: fin, rot: [0, 0, 90] }], phase: 'end' });
        summary.sent.liveEnds += 1;
        submit(crate, 'entity.transform', { position: fin, rotation: [0, 0, 90] });
        summary.sent.moves += 1;
        log(`-> drag released: live.update end + committed transform to ${JSON.stringify(fin)}`);
        await sleep(Math.round(stepMs / 2));
      }
      submit(crate, 'entity.transform', { rotation: [0, 0, 90] });
      summary.sent.rotates += 1;
      log('-> rotate crate to yaw 90');
      await sleep(stepMs);
      submit(soldier, 'entity.transform', { position: P(30 + off, 10, 0) });
      summary.sent.moves += 1;
      log('-> move soldier');
      await sleep(stepMs);
      editing = ''; selection = [];
      submit(crate, 'entity.delete', {});
      summary.sent.deletes += 1;
      log('-> delete crate');
      await sleep(stepMs);
      submit(soldier, 'entity.delete', {});
      summary.sent.deletes += 1;
      log('-> delete soldier');
      await sleep(stepMs);
    };

    const endAt = o.durationMs ? Date.now() + o.durationMs : Infinity;
    await new Promise<void>((resolve) => {
      stopNow = (): void => { stopped = true; resolve(); };
      (async (): Promise<void> => {
        let n = 0;
        // A cycle count, not a 1 ms duration, for "one cycle": endAt is taken after the join, so a
        // clock tick before the first check ran no cycle at all (every count 0 under load).
        const more = (): boolean => (o.cycles ? n < o.cycles : Date.now() < endAt);
        while (!stopped && more()) { await cycle(n); n += 1; }
        resolve();
      })().catch((e) => { summary.errors.push(String(e)); resolve(); });
    });
    clearInterval(presence);
    // A polite goodbye so the server (and the real Eden) sees the peer leave.
    try { ws.send({ v: 1, kind: 'session.leave', sessionId: sid, clientId }); } catch (_) { /* gone */ }
    await sleep(150);
    ws.close();
    return summary;
  })();
  return { done, stop, summary };
}

function arg(name: string, def: string): string {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : def;
}
const has = (n: string): boolean => process.argv.includes(n);

if (require.main === module) {
  const c = arg('--center', '4000,4000,60').split(',').map(Number);
  const opts: PeerOptions = {
    port: parseInt(arg('--port', '8090'), 10),
    session: has('--session') ? arg('--session', '') : undefined,
    listen: has('--listen'), create: has('--create'), world: has('--world') ? arg('--world', '') : undefined,
    name: arg('--name', 'FakePeer'), color: arg('--color', '#ff8800'),
    center: [c[0] || 4000, c[1] || 4000, Number.isFinite(c[2]) ? c[2] : 60],
    stepMs: parseInt(arg('--step', '1500'), 10), durationMs: parseInt(arg('--duration', '0'), 10) * 1000,
    waitMs: parseInt(arg('--wait', '120'), 10) * 1000, dragMs: parseInt(arg('--drag', '3000'), 10), password: has('--password') ? arg('--password', '') : undefined
  };
  if (!opts.session && !opts.listen) opts.session = 'default';
  const t0 = Date.now();
  opts.log = (l: string): void => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${l}`);
  const peer = startPeer(opts);
  process.on('SIGINT', () => peer.stop());
  peer.done.then((s) => {
    const seen = Object.keys(s.others);
    console.log(`\nFakePeer finished. sent creates=${s.sent.creates} moves=${s.sent.moves} rotates=${s.sent.rotates} deletes=${s.sent.deletes} presence=${s.sent.presence} live=${s.sent.live}`);
    console.log(`live.state received from others: ${s.liveSeen.length}`);
    console.log(`received from others: ${s.foreignOps.length} op(s); presence seen for: ${seen.length ? seen.join(', ') : '(nobody)'}`);
    if (s.errors.length) console.log('errors: ' + s.errors.join('; '));
    process.exit(s.errors.length ? 1 : 0);
  }).catch((e: unknown) => { console.error('FakePeer FAILED: ' + (e instanceof Error ? e.message : String(e))); process.exit(1); });
}

module.exports = { startPeer, discover };
