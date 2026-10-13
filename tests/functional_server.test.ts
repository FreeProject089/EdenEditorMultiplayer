'use strict';
// Functional server test: drives every K1-K5 server flow with 2-4 simulated Eden
// clients over real sockets and asserts the resulting state on EVERY client and
// on the server (sync.verify against each client's own digest).
//
//   K1  session metadata (title, visibility, password, maxPlayers, world,
//       requiredMods), terrain mismatch on join, leave
//   K2  op payload.mod is validated, relayed and folded into joiner state
//   K3  presence sanitising + relay + heartbeat + departure
//   K4  attribution on every op broadcast, coalesced activity ("Alice moved 3 objects")
//   K5  branches (create from any branch, switch, merge with 3 strategies and a
//       conflict report, delete authorisation), snapshots (save with label, list,
//       diff, server-side restore that every client applies)
//
// Everything here is server behaviour. What the SQF client does with these
// frames is not covered (that needs Arma).
const assert = require('assert');
const http = require('http');
import type { MakeOpOpts } from './helpers.ts';
import type { MissionState, Op, SimEdenLike, WsClientLike, WsMessage } from '../server/src/types.ts';
const { SimEden, WsClient, makeOp, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  WsClient: new () => WsClientLike;
  makeOp(opts: MakeOpOpts): Op;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');
const { digestState }: { digestState(s: MissionState): string } = require('../server/src/snapshots.ts');
const { coalesceActivity }: { coalesceActivity(e: unknown[], w?: number): { text: string; count: number; clientId: string }[] } = require('../server/src/activity.ts');

type Sim = SimEdenLike & { resumeToken: string };
const RUN = String(Date.now() % 100000);
let entN = 0;
const eid = (): string => `ent_fs_${RUN}_${++entN}`;

async function until(what: string, fn: () => boolean, ms?: number): Promise<void> {
  const deadline = Date.now() + (ms || 5000);
  while (!fn()) {
    if (Date.now() > deadline) throw new Error('timeout: ' + what);
    await sleep(15);
  }
}

function httpGet(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    http.get({ port, host: '127.0.0.1', path }, (res: import('http').IncomingMessage) => {
      let b = '';
      res.on('data', (c: Buffer) => { b += c.toString('utf8'); });
      res.on('end', () => resolve({ status: res.statusCode || 0, body: b }));
    }).on('error', reject);
  });
}

/** Create a session with metadata as `hostId`, then hand the host slot to a SimEden. */
async function createSession(port: number, sid: string, hostId: string, extra: Record<string, unknown>): Promise<{ host: Sim; created: WsMessage }> {
  const raw = new WsClient();
  await raw.connect(port);
  raw.send(Object.assign({ v: 1, kind: 'session.create', sessionId: sid, clientId: hostId, name: hostId }, extra) as WsMessage);
  const created = await raw.nextKind('session.created');
  const host = new SimEden(hostId, sid) as Sim;
  host.resumeToken = created.resumeToken as string;
  await host.connect(port); // re-adopts the slot with its token
  raw.close();
  return { host, created };
}

async function join(port: number, sid: string, id: string, name?: string): Promise<Sim> {
  const s = new SimEden(id, sid) as Sim;
  await s.connect(port);
  if (name) s.ws.send({ v: 1, kind: 'lobby.update', sessionId: sid, name });
  return s;
}

/** A raw client joined as viewer, for frame-level assertions (SimEden swallows op frames). */
async function observer(port: number, sid: string, id: string): Promise<{ ws: WsClientLike; st: WsMessage }> {
  const ws = new WsClient();
  await ws.connect(port);
  ws.send({ v: 1, kind: 'session.join', sessionId: sid, clientId: id, name: id, role: 'viewer', since: 0 });
  const st = await ws.nextKind('session.state');
  return { ws, st };
}

function send(sim: SimEdenLike, msg: Record<string, unknown>): void {
  sim.ws.send(Object.assign({ v: 1, sessionId: sim.sessionId }, msg) as unknown as WsMessage);
}

/** Send a request and take the first reply of `kind` (or fail on an error frame). */
async function ask(sim: SimEdenLike, msg: Record<string, unknown>, kind: string, ms?: number): Promise<WsMessage> {
  // Unsolicited frames of the same kind (a branch.list pushed after somebody
  // else's create) may already be queued: they are not the answer.
  for (let i = sim.broadcasts.length - 1; i >= 0; i--) if (sim.broadcasts[i].kind === kind) sim.broadcasts.splice(i, 1);
  send(sim, msg);
  const deadline = Date.now() + (ms || 5000);
  for (;;) {
    for (let i = 0; i < sim.broadcasts.length; i++) {
      const m = sim.broadcasts[i];
      if (m.kind === kind) return sim.broadcasts.splice(i, 1)[0];
      if (m.kind === 'error') { sim.broadcasts.splice(i, 1); throw new Error(`${sim.clientId}: ${msg.kind} -> error ${String(m.code)} ${String(m.detail || '')}`); }
    }
    if (Date.now() > deadline) throw new Error(`${sim.clientId}: no ${kind} after ${String(msg.kind)}`);
    await sleep(15);
  }
}

/** Send a request that must be REFUSED; returns the error code. */
async function askError(sim: SimEdenLike, msg: Record<string, unknown>): Promise<string> {
  send(sim, msg);
  const deadline = Date.now() + 4000;
  for (;;) {
    for (let i = 0; i < sim.broadcasts.length; i++) {
      if (sim.broadcasts[i].kind === 'error') return String(sim.broadcasts.splice(i, 1)[0].code);
    }
    if (Date.now() > deadline) throw new Error(`${sim.clientId}: ${String(msg.kind)} was not refused`);
    await sleep(15);
  }
}

/** Switch a SimEden to a branch and adopt the state the server hands back. */
async function switchTo(sim: SimEdenLike, name: string): Promise<WsMessage> {
  const f = await ask(sim, { kind: 'branch.switch', name }, 'branch.state');
  sim.state = JSON.parse(JSON.stringify(f.state));
  sim.lastSeq = Number(f.seq) || 0;
  sim.lastApplied = Number(f.revision) || 0;
  sim.pending.clear();
  return f;
}

function create(sim: SimEdenLike, id: string, cls: string, pos: number[], extra?: Record<string, unknown>): void {
  sim.local(makeOp({ sessionId: sim.sessionId, entityId: id, type: 'entity.create', payload: Object.assign({ kind: 'Object', class: cls, position: pos }, extra || {}) }));
}
function move(sim: SimEdenLike, id: string, pos: number[]): void {
  sim.local(makeOp({ sessionId: sim.sessionId, entityId: id, type: 'entity.transform', payload: { position: pos } }));
}
const posOf = (sim: SimEdenLike, id: string): string => JSON.stringify((sim.state.entities[id] || {}).position);

/** The server's fold of `sim`'s branch head must equal the client's own state. */
async function verify(sim: SimEdenLike): Promise<void> {
  send(sim, { kind: 'sync.verify', revision: sim.lastApplied, digest: digestState(sim.state) });
  const deadline = Date.now() + 4000;
  for (;;) {
    for (let i = 0; i < sim.broadcasts.length; i++) {
      const m = sim.broadcasts[i];
      if (m.kind === 'sync.ok') { sim.broadcasts.splice(i, 1); return; }
      if (m.kind === 'sync.mismatch') { sim.broadcasts.splice(i, 1); throw new Error(`${sim.clientId}: digest mismatch at rev ${sim.lastApplied} (server expected ${String(m.expected)})`); }
    }
    if (Date.now() > deadline) throw new Error(`${sim.clientId}: sync.verify unanswered`);
    await sleep(15);
  }
}

// ------------------------------------------------------------------ K1 lobby
async function k1Lobby(port: number, done: string[]): Promise<void> {
  const sid = 'sess_fs_lobby_' + RUN;
  const mods = [{ mod: '@RHSUSAF', classes: 12 }, { mod: '@CUP', classes: 3 }, { mod: '', classes: 9 }, { classes: 4 }];
  // The host stays a raw socket: SimEden cannot present a session password.
  const host = new WsClient();
  await host.connect(port);
  host.send({ v: 1, kind: 'session.create', sessionId: sid, clientId: 'fs_l_host', name: 'fs_l_host',
    title: 'Operation Test', visibility: 'private', password: 'sesame', maxPlayers: 2, world: 'Altis', requiredMods: mods } as WsMessage);
  const created = await host.nextKind('session.created');
  assert.strictEqual(created.world, 'Altis', 'session.created reports the world');
  const rm = created.requiredMods as { mod: string; classes: number }[];
  assert.deepStrictEqual(rm.map((m) => [m.mod, m.classes]), [['@RHSUSAF', 12], ['@CUP', 3]], 'requiredMods keep {mod, classes}; entries with no mod name are dropped');
  const settings = created.settings as { title: string; visibility: string; hasPassword: boolean; maxPlayers: number; world: string };
  assert.deepStrictEqual([settings.title, settings.visibility, settings.hasPassword, settings.maxPlayers, settings.world], ['Operation Test', 'private', true, 2, 'Altis'], 'top-level create fields were applied');
  assert.ok(!JSON.stringify(created).includes('sesame') && !JSON.stringify(created.settings).includes('salt'), 'no password material in the reply');

  // Private: not enumerable by a stranger, neither over WS nor over HTTP.
  const stranger = new WsClient();
  await stranger.connect(port);
  stranger.send({ v: 1, kind: 'session.list' });
  const list = await stranger.nextKind('session.list') as WsMessage & { sessions: { sessionId: string }[] };
  assert.ok(!list.sessions.some((s) => s.sessionId === sid), 'a private lobby is not listed');
  const pub = JSON.parse((await httpGet(port, '/v1/sessions')).body) as { lobbies: { sessionId: string }[] };
  assert.ok(!pub.lobbies.some((l) => l.sessionId === sid), 'nor in the HTTP lobby list');

  // Join gates, in order: password, terrain, then capacity.
  const j = (extra: Record<string, unknown>, id: string): void => stranger.send(Object.assign({ v: 1, kind: 'session.join', sessionId: sid, clientId: id, name: id }, extra) as WsMessage);
  j({ password: 'nope', world: 'Altis' }, 'fs_l_a');
  assert.strictEqual((await stranger.nextKind('error')).code, 'wrong-password', 'wrong password refused');
  j({ password: 'sesame', world: 'Stratis' }, 'fs_l_a');
  const wm = await stranger.nextKind('error') as WsMessage & { world: string; requiredMods: { mod: string }[]; detail: string };
  assert.strictEqual(wm.code, 'world-mismatch', 'a client on another terrain does not join');
  assert.strictEqual(wm.world, 'Altis', 'and is told which terrain is needed');
  assert.deepStrictEqual(wm.requiredMods.map((m) => m.mod), ['@RHSUSAF', '@CUP'], 'and which mods');
  assert.ok(/Altis/.test(wm.detail) && /Stratis/.test(wm.detail), 'the detail names both terrains: ' + wm.detail);
  j({ password: 'sesame', world: 'altis' }, 'fs_l_a'); // case-insensitive, like a config class name
  const st = await stranger.nextKind('session.state') as WsMessage & { world: string; requiredMods: unknown[]; you: { role: string } };
  assert.strictEqual(st.world, 'Altis', 'session.state carries the world');
  assert.strictEqual(st.requiredMods.length, 2, 'and requiredMods');
  assert.strictEqual(st.you.role, 'editor');
  const two = new WsClient();
  await two.connect(port);
  two.send({ v: 1, kind: 'session.join', sessionId: sid, clientId: 'fs_l_b', password: 'sesame', world: 'Altis' });
  assert.strictEqual((await two.nextKind('error')).code, 'session-full', 'maxPlayers 2 holds (host + one)');
  // A client that states no world is let through, as before K1 (old clients).
  // Leave frees the slot and is acknowledged.
  stranger.send({ v: 1, kind: 'session.leave' });
  const left = await stranger.nextKind('session.left');
  assert.strictEqual(left.sessionId, sid, 'session.leave is acknowledged');
  two.send({ v: 1, kind: 'session.join', sessionId: sid, clientId: 'fs_l_b', password: 'sesame' });
  assert.ok(await two.nextKind('session.state'), 'the slot is free after leave; a client with no world still joins');

  // Public sessions advertise world and requiredMods in both lists.
  const sid2 = 'sess_fs_pub_' + RUN;
  const pubHost = await createSession(port, sid2, 'fs_l_pubhost', { title: 'Open Game', visibility: 'public', world: 'Tanoa', requiredMods: [{ mod: '@RHSUSAF', classes: 5 }] });
  stranger.send({ v: 1, kind: 'session.list' });
  const list2 = await stranger.nextKind('session.list') as WsMessage & { sessions: { sessionId: string; world: string; title: string; requiredMods: { mod: string; classes: number }[] }[] };
  const row = list2.sessions.find((s) => s.sessionId === sid2);
  assert.ok(row, 'a public lobby is listed over WS');
  assert.deepStrictEqual([row!.world, row!.title, row!.requiredMods[0].mod, row!.requiredMods[0].classes], ['Tanoa', 'Open Game', '@RHSUSAF', 5]);
  const pub2 = JSON.parse((await httpGet(port, '/v1/sessions')).body) as { lobbies: { sessionId: string; world: string; requiredMods: { mod: string }[] }[] };
  const hl = pub2.lobbies.find((l) => l.sessionId === sid2);
  assert.ok(hl && hl.world === 'Tanoa' && hl.requiredMods[0].mod === '@RHSUSAF', 'and over HTTP');
  // The host can change them later; the joiner sees the new terrain requirement.
  send(pubHost.host, { kind: 'lobby.settings', settings: { world: 'Stratis' } });
  await until('lobby.state world', () => pubHost.host.broadcasts.some((m) => m.kind === 'lobby.state' && (m.settings as { world: string }).world === 'Stratis'));

  for (const c of [stranger, two]) c.close();
  host.close(); pubHost.host.close();
  done.push('K1 lobby metadata/join gates/world mismatch/leave');
}

// -------------------------------------------------------- K2 content passthrough
async function k2Content(port: number, done: string[]): Promise<void> {
  const sid = 'sess_fs_mod_' + RUN;
  const { host: H } = await createSession(port, sid, 'fs_m_host', { world: 'Altis' });
  const A = await join(port, sid, 'fs_m_a');
  const e1 = eid(), e2 = eid();
  create(H, e1, 'rhsusf_army_ocp_rifleman', [1, 2, 3], { mod: '@RHSUSAF' });
  create(H, e2, 'B_Soldier_F', [4, 5, 6], { mod: '' });
  await until('A applies', () => !!A.state.entities[e1] && !!A.state.entities[e2]);
  assert.strictEqual(A.state.entities[e1].mod, '@RHSUSAF', 'the peer receives the source mod');
  assert.strictEqual(A.state.entities[e2].mod, '', 'vanilla is the empty string');
  // Later ops on the same uuid still flow (the client parks them with the record).
  move(A, e1, [9, 9, 9]);
  await until('H sees the move', () => posOf(H, e1) === '[9,9,9]');
  // A joiner that arrives after the fact gets the mod in its starting state.
  const C = await join(port, sid, 'fs_m_c');
  await until('C has state', () => !!C.state.entities[e1]);
  assert.strictEqual(C.state.entities[e1].mod, '@RHSUSAF', 'a late joiner sees the mod too');
  // Validation.
  const bad = async (mod: unknown): Promise<string> => askError(A, { kind: 'op.submit', op: makeOp({ sessionId: sid, entityId: eid(), clientId: 'fs_m_a', type: 'entity.create', payload: { kind: 'Object', class: 'X', mod } }) });
  assert.strictEqual(await bad('x'.repeat(65)), 'op-bad-payload', 'an over-long mod is refused');
  assert.strictEqual(await bad('@a\u0007b'), 'op-bad-payload', 'control characters are refused');
  assert.strictEqual(await bad(42), 'op-bad-payload', 'a non-string is refused');
  // A revert/restore replays creates with their mod.
  await verify(H);
  for (const c of [H, A, C]) c.close();
  done.push('K2 payload.mod validated, relayed, folded');
}

// --------------------------------------------------------------------- K3 presence
async function k3Presence(port: number, done: string[]): Promise<void> {
  const sid = 'sess_fs_pres_' + RUN;
  const { host: H } = await createSession(port, sid, 'fs_p_host', {});
  const A = await join(port, sid, 'fs_p_a');
  const B = await join(port, sid, 'fs_p_b');
  const rowOf = async (obs: SimEdenLike, cid: string, pred: (r: Record<string, unknown>) => boolean): Promise<Record<string, unknown>> => {
    const deadline = Date.now() + 5000;
    for (;;) {
      const m = await obs.waitFor('presence.state', Math.max(50, deadline - Date.now())) as WsMessage & { clients: Record<string, unknown>[] };
      const r = m.clients.find((c) => c.clientId === cid);
      if (r && pred(r)) return r;
    }
  };
  const sel = Array.from({ length: 80 }, (_, i) => 'ent_sel_' + i);
  send(A, {
    kind: 'presence.update', camera: [[10, 20, 30], [0, 1, 0]], selection: sel.concat(['bad id with spaces', 5 as unknown as string]),
    editing: 'ent_sel_3', name: 'Alice\u0007' + 'x'.repeat(60), color: '#FF00AACC'
  });
  const r = await rowOf(B, 'fs_p_a', (x) => x.name !== 'fs_p_a');
  assert.ok((r.name as string).length <= 32 && !/[\u0000-\u001f]/.test(r.name as string) && (r.name as string).startsWith('Alice'), 'name bounded to 32 printable chars: ' + JSON.stringify(r.name));
  assert.strictEqual(r.color, '#ff00aacc', 'colour normalised, alpha kept');
  assert.deepStrictEqual(r.camera, [[10, 20, 30], [0, 1, 0]], 'camera relayed as [[x,y,z],[dx,dy,dz]]');
  assert.strictEqual((r.selection as string[]).length, 64, 'selection capped at 64 and junk ids dropped');
  assert.strictEqual(r.editing, 'ent_sel_3', 'editing relayed');
  assert.strictEqual(r.role, 'editor', 'role is attached by the server, not the client');
  assert.strictEqual(r.clientId, 'fs_p_a');
  // Garbage is neutralised, not relayed.
  send(A, { kind: 'presence.update', camera: { x: 1 }, selection: 'nope', editing: { a: 1 }, color: 'red', name: '   ' });
  const g = await rowOf(B, 'fs_p_a', (x) => x.camera === null);
  assert.strictEqual(g.color, '#ff00aacc', 'an invalid colour keeps the previous one');
  assert.strictEqual(g.editing, '', 'an invalid editing target becomes ""');
  assert.deepStrictEqual(g.selection, [], 'a non-array selection becomes []');
  assert.ok((g.name as string).startsWith('Alice'), 'a blank name changes nothing');
  // Only on change: an identical update is not fanned out again before the heartbeat.
  send(A, { kind: 'presence.update', camera: [[1, 1, 1], [1, 0, 0]], selection: [], editing: '' });
  await rowOf(B, 'fs_p_a', (x) => JSON.stringify(x.camera) === '[[1,1,1],[1,0,0]]');
  B.broadcasts.length = 0;
  for (let i = 0; i < 6; i++) { send(A, { kind: 'presence.update', camera: [[1, 1, 1], [1, 0, 0]], selection: [], editing: '' }); await sleep(40); }
  await sleep(300);
  assert.ok(B.broadcasts.filter((m) => m.kind === 'presence.state').length <= 1, 'six identical updates in 0.3 s produce at most one relay');
  // A joiner sees where everyone already is, without waiting for them to move.
  const Cc = await join(port, sid, 'fs_p_c');
  const seen = await Cc.waitFor('presence.state', 3000) as WsMessage & { clients: { clientId: string }[] };
  assert.ok(seen.clients.some((c) => c.clientId === 'fs_p_a'), 'a joiner receives the current presence');
  // Identity colour set through lobby.update shows up in presence.
  send(B, { kind: 'lobby.update', color: '#123456' });
  send(B, { kind: 'presence.update', camera: [[2, 2, 2], [0, 0, 1]] });
  const b = await rowOf(A, 'fs_p_b', (x) => x.color === '#123456');
  assert.strictEqual(b.color, '#123456');
  // Departure removes the marker for everybody.
  A.close();
  await rowOf(B, 'fs_p_b', () => true); // still there
  const deadline = Date.now() + 5000;
  let gone = false;
  while (!gone && Date.now() < deadline) {
    const m = await B.waitFor('presence.state', 3000) as WsMessage & { clients: { clientId: string }[] };
    gone = !m.clients.some((c) => c.clientId === 'fs_p_a');
  }
  assert.ok(gone, 'a departed client is removed from presence.state');
  for (const c of [H, B, Cc]) c.close();
  done.push('K3 presence sanitise/relay/heartbeat/departure');
}

// ------------------------------------------------------------- K4 attribution/activity
async function k4Activity(port: number, done: string[]): Promise<void> {
  const sid = 'sess_fs_act_' + RUN;
  const { host: H } = await createSession(port, sid, 'fs_a_host', {});
  const A = await join(port, sid, 'fs_a_alice', 'Alice');
  const B = await join(port, sid, 'fs_a_bob', 'Bob');
  send(A, { kind: 'lobby.update', color: '#336699' });
  const obs = await observer(port, sid, 'fs_a_obs');
  const ids = [eid(), eid(), eid()];
  for (const id of ids) create(H, id, 'B_Soldier_F', [0, 0, 0]);
  await until('all have 3', () => ids.every((id) => !!A.state.entities[id] && !!B.state.entities[id]));
  await sleep(150); // the lobby.update frames are processed before the ops below
  ids.forEach((id, i) => move(A, id, [i, i, 0]));
  move(B, ids[0], [7, 7, 7]);
  await until('all moves applied', () => ids.every((id, i) => posOf(H, id) === (i === 0 ? '[7,7,7]' : `[${i},${i},0]`)) || posOf(H, ids[0]) === '[7,7,7]');
  // Frame-level: every op.broadcast names its author, colour included.
  const by: Record<string, { name: string; color: string }> = {};
  const deadline = Date.now() + 5000;
  while (Object.keys(by).length < 3 && Date.now() < deadline) {
    const m = await obs.ws.nextKind('op.broadcast', 3000) as WsMessage & { op: Op; by: { clientId: string; name: string; color: string } };
    assert.strictEqual(m.by.clientId, m.op.clientId, 'by.clientId is the stamped author');
    by[m.by.clientId] = m.by;
  }
  assert.strictEqual(by.fs_a_alice.name, 'Alice', 'author name attached');
  assert.strictEqual(by.fs_a_alice.color, '#336699', 'author colour attached');
  assert.strictEqual(by.fs_a_bob.name, 'Bob');
  assert.ok(/^#[0-9a-f]{6}$/.test(by.fs_a_bob.color), 'a client that never chose a colour still has a stable default: ' + by.fs_a_bob.color);
  // Feed: entries carry author + colour, groups coalesce per author.
  const feed = JSON.parse((await httpGet(port, '/admin/api/activity?sessionId=' + sid + '&limit=100')).body) as {
    entries: { author: string; color: string; type: string }[]; groups: { text: string; count: number; clientId: string; author: string; color: string }[];
  };
  const mine = feed.entries.filter((e) => e.author === 'Alice');
  assert.ok(mine.length >= 3 && mine.every((e) => e.color === '#336699'), 'activity entries are attributed with colour');
  const alice = feed.groups.find((g) => g.clientId === 'fs_a_alice');
  assert.ok(alice, 'a coalesced group for Alice');
  assert.strictEqual(alice!.text, 'Alice moved 3 objects', 'coalesced toast text: ' + alice!.text);
  assert.strictEqual(alice!.color, '#336699');
  const bob = feed.groups.find((g) => g.clientId === 'fs_a_bob');
  assert.strictEqual(bob && bob.text, 'Bob moved 1 object', 'singular for one');
  const host = feed.groups.find((g) => g.clientId === 'fs_a_host');
  assert.ok(host && /^fs_a_host created 3 objects$/.test(host.text), 'creates coalesce too: ' + (host && host.text));

  // The 2 s window: same author, same effect, a gap over 2 s starts a new group.
  const e = (rev: number, at: number, cid: string, type: string, ent: string) => ({ revision: rev, at, clientId: cid, author: cid.toUpperCase(), entityId: ent, type });
  const groups = coalesceActivity([
    e(1, 1000, 'a', 'entity.transform', 'x1'), e(2, 1500, 'b', 'entity.transform', 'y1'), e(3, 2000, 'a', 'entity.transform', 'x2'),
    e(4, 3900, 'a', 'entity.transform', 'x3'), // 1.9 s after rev 3: same group
    e(5, 6200, 'a', 'entity.transform', 'x4'), // 2.3 s after: new group
    e(6, 6300, 'a', 'entity.delete', 'x4')     // different effect: new group
  ]);
  assert.deepStrictEqual(groups.filter((g) => g.clientId === 'a').map((g) => g.text).sort(),
    ['A deleted 1 object', 'A moved 1 object', 'A moved 3 objects'].sort(), 'window and effect split groups: ' + JSON.stringify(groups.map((g) => g.text)));
  assert.strictEqual(groups.filter((g) => g.clientId === 'b').length, 1, 'interleaved authors are grouped separately');
  await verify(H);
  obs.ws.close();
  for (const c of [H, A, B]) c.close();
  done.push('K4 op attribution + coalesced activity');
}

// ------------------------------------------------------------- history (who changed what)
async function k4History(port: number, done: string[]): Promise<void> {
  type HRow = { revision: number; clientId: string; author: string; color: string; type: string; kind: string; entityId: string; text: string; at: number; branch: string };
  type HData = { branch: string; branches: string[]; total: number; window: number; entries: HRow[]; authors: { clientId: string; name: string; color: string; count: number; lastAt: number; kinds: Record<string, number> }[]; entity: null | { entityId: string; total: number; changes: HRow[] } };
  const sid = 'sess_fs_hist_' + RUN;
  const { host: H } = await createSession(port, sid, 'fs_h_host', {});
  const A = await join(port, sid, 'fs_h_alice', 'Alice');
  send(A, { kind: 'lobby.update', color: '#336699' });
  await sleep(150);
  const [e1, e2] = [eid(), eid()];
  create(H, e1, 'B_Soldier_F', [0, 0, 0]);
  create(H, e2, 'B_Soldier_F', [1, 1, 1]);
  await until('both exist', () => !!A.state.entities[e1] && !!A.state.entities[e2]);
  move(A, e1, [5, 5, 0]); move(A, e1, [6, 6, 0]); move(A, e2, [9, 9, 9]);
  await until('moves applied', () => posOf(H, e1) === '[6,6,0]' && posOf(H, e2) === '[9,9,9]');
  const mem = await observer(port, sid, 'fs_h_member');
  const raw = new WsClient();
  await raw.connect(port);
  let rid = 100;
  const q = async (c: WsClientLike, params: Record<string, unknown>, view?: string): Promise<WsMessage> => {
    c.send({ v: 1, kind: 'ui.query', reqId: ++rid, view: view || 'history', params } as WsMessage);
    return c.nextKind('ui.result', 3000);
  };
  // A joined member (A) queries; the raw socket is a non-member of a public room.
  const r1 = await q(mem.ws, { sessionId: sid });
  assert.strictEqual(r1.ok, true, 'history answers a member: ' + String(r1.error));
  const d1 = r1.data as HData;
  assert.strictEqual(d1.branch, 'main');
  assert.ok(d1.branches.includes('main'));
  assert.strictEqual(d1.total, 5, 'five ops on main: ' + d1.total);
  assert.strictEqual(d1.window, 5);
  assert.deepStrictEqual(d1.entries.map((e) => e.kind), ['move', 'move', 'move', 'create', 'create'], 'newest first, kinds mapped');
  const al = d1.authors.find((a) => a.clientId === 'fs_h_alice');
  assert.ok(al && al.count === 3 && al.name === 'Alice' && al.color === '#336699' && al.kinds.move === 3, 'author summary: ' + JSON.stringify(al));
  const ho = d1.authors.find((a) => a.clientId === 'fs_h_host');
  assert.ok(ho && ho.count === 2 && ho.kinds.create === 2, 'host summary');
  assert.strictEqual(d1.entity, null, 'no entity unless asked');
  assert.ok(d1.entries.every((e) => e.entityId && e.text && e.at > 0 && /^#[0-9a-f]{6}/.test(e.color)), 'rows are complete');
  // The window bounds entries and authors, total stays whole.
  const r2 = await q(mem.ws, { sessionId: sid, limit: 2 });
  const d2 = r2.data as HData;
  assert.deepStrictEqual([d2.window, d2.total, d2.entries.length], [2, 5, 2]);
  assert.strictEqual(d2.authors.reduce((n, a) => n + a.count, 0), 2, 'authors cover the window only');
  assert.strictEqual(((await q(mem.ws, { sessionId: sid, limit: 100000 })).data as HData).window, 5, 'limit is clamped, not an error');
  // One entity: its own changes, newest first, with who and what.
  const d3 = (await q(mem.ws, { sessionId: sid, entityId: e1 })).data as HData;
  assert.ok(d3.entity && d3.entity.entityId === e1 && d3.entity.total === 3, 'entity total: ' + JSON.stringify(d3.entity));
  assert.deepStrictEqual(d3.entity!.changes.map((c) => [c.author, c.kind]), [['Alice', 'move'], ['Alice', 'move'], ['fs_h_host', 'create']]);
  const d4 = (await q(mem.ws, { sessionId: sid, entityId: 'ent_nobody' })).data as HData;
  assert.deepStrictEqual([d4.entity!.total, d4.entity!.changes.length], [0, 0], 'an unknown entity is an empty history, not an error');
  // Bad input is refused, never guessed.
  assert.strictEqual((await q(mem.ws, { sessionId: sid, entityId: 'x'.repeat(65) })).error, 'bad-request');
  assert.strictEqual((await q(mem.ws, { sessionId: sid, entityId: 'a b"c' })).error, 'bad-request');
  assert.strictEqual((await q(mem.ws, { sessionId: sid, entityId: 5 })).error, 'bad-request');
  assert.strictEqual((await q(mem.ws, { sessionId: sid, branch: 'nope' })).error, 'unknown-branch');
  assert.strictEqual((await q(mem.ws, { sessionId: sid, branch: { a: 1 } })).error, 'unknown-branch');
  assert.strictEqual((await q(mem.ws, { sessionId: 'nope_nope' })).error, 'unknown-session');
  // Branches are separate histories.
  await ask(A, { kind: 'branch.create', name: 'hist-b' }, 'branch.state');
  await switchTo(A, 'hist-b');
  move(A, e2, [3, 3, 3]);
  await until('branch op acked', () => A.lastSeq >= 1);
  await sleep(100);
  mem.ws.send({ v: 1, kind: 'branch.switch', sessionId: sid, name: 'hist-b' } as WsMessage);
  { const bs = await mem.ws.nextKind('branch.state', 3000).catch((e: Error) => { throw new Error('viewer branch.switch: ' + e.message); }); assert.ok(bs); }
  const onB = (await q(mem.ws, { sessionId: sid })).data as HData;
  assert.strictEqual(onB.branch, 'hist-b', 'defaults to the caller branch');
  assert.strictEqual(onB.total, 1);
  assert.strictEqual(onB.entries.length, 1);
  const onMain = (await q(mem.ws, { sessionId: sid, branch: 'main' })).data as HData;
  assert.strictEqual(onMain.total, 5, 'main is unaffected by the other branch');
  // Membership: a stranger reads a public room, but not a private one.
  assert.strictEqual((await q(raw, { sessionId: sid })).ok, true, 'public room is readable');
  const sid2 = 'sess_fs_hist_priv_' + RUN;
  const pr = await createSession(port, sid2, 'fs_h_priv', { visibility: 'private' });
  const denied = await q(raw, { sessionId: sid2 });
  assert.deepStrictEqual([denied.ok, denied.error], [false, 'forbidden'], 'a non-member cannot read a private session history');
  const prm = await observer(port, sid2, 'fs_h_privmem');
  assert.strictEqual((await q(prm.ws, { sessionId: sid2 })).ok, true, 'its member can');
  prm.ws.close();
  assert.ok(!('history' in (A.state as object)), 'the client state is untouched');
  raw.close(); mem.ws.close();
  for (const c of [H, A, pr.host]) c.close();
  done.push('history view (authors, kinds, entity, bounds, membership)');
}

// ---------------------------------------------------------------------- K5 branches
async function k5Branches(port: number, done: string[]): Promise<void> {
  const sid = 'sess_fs_br_' + RUN;
  const { host: H } = await createSession(port, sid, 'fs_b_host', {});
  const A = await join(port, sid, 'fs_b_a', 'Alice');
  const B = await join(port, sid, 'fs_b_b', 'Bob');
  const [e1, e2, e3] = [eid(), eid(), eid()];
  create(H, e1, 'B_Soldier_F', [0, 0, 0]); create(H, e2, 'B_Soldier_F', [1, 1, 1]); create(H, e3, 'B_Soldier_F', [2, 2, 2]);
  await until('main seeded', () => [A, B].every((s) => !!s.state.entities[e1] && !!s.state.entities[e2] && !!s.state.entities[e3]));

  // ---- create from any branch: main -> alpha -> alpha2, each isolated
  const cAlpha = await ask(A, { kind: 'branch.create', name: 'alpha' }, 'branch.state');
  assert.strictEqual(cAlpha.parent, 'main');
  await switchTo(A, 'alpha');
  move(A, e1, [100, 0, 0]);
  const e4 = eid();
  create(A, e4, 'B_Truck_01_F', [5, 5, 5]);
  await until('alpha ops acked', () => A.appliedOwn >= 2 || A.lastSeq >= 2);
  await sleep(100);
  assert.strictEqual(posOf(B, e1), '[0,0,0]', 'main is isolated from alpha');
  const cAlpha2 = await ask(A, { kind: 'branch.create', name: 'alpha2', from: 'alpha' }, 'branch.state') as WsMessage & { state: MissionState; parent: string };
  assert.strictEqual(cAlpha2.parent, 'alpha', 'a branch of a branch records its parent');
  assert.ok(cAlpha2.state.entities[e4] && JSON.stringify(cAlpha2.state.entities[e1].position) === '[100,0,0]', 'and starts from the parent branch state, not from main');
  const lst = await ask(B, { kind: 'branch.list' }, 'branch.list') as WsMessage & { branches: { name: string; parent: string }[]; current: string };
  assert.deepStrictEqual(lst.branches.map((b) => [b.name, b.parent]).sort(), [['alpha', 'main'], ['alpha2', 'alpha'], ['main', '']], 'branch.list carries parents');
  assert.strictEqual(lst.current, 'main');
  await switchTo(A, 'alpha2');
  move(A, e2, [200, 0, 0]); move(A, e4, [6, 6, 6]);
  await until('alpha2 edits acked', () => A.lastSeq >= 2);
  // A branch cannot be forked from a branch that does not exist.
  assert.strictEqual(await askError(A, { kind: 'branch.create', name: 'zeta', from: 'nope' }), 'unknown-branch');
  assert.strictEqual(await askError(A, { kind: 'branch.create', name: 'bad name!' }), 'bad-branch-name');
  assert.strictEqual(await askError(A, { kind: 'branch.create', name: 'alpha' }), 'branch-exists');
  await verify(A); // the server's fold of alpha2 (main@fork + alpha + own ops) is what A holds

  // ---- merge alpha2 -> alpha by the author of alpha (not host): allowed, ours/theirs disjoint
  assert.strictEqual(await askError(B, { kind: 'branch.merge', from: 'alpha2', into: 'alpha' }), 'role-denied', 'a non-author cannot merge into alpha');
  assert.strictEqual(await askError(A, { kind: 'branch.merge', from: 'alpha2', into: 'main' }), 'role-denied', 'merging into main is host/admin only');
  const m1 = await ask(A, { kind: 'branch.merge', from: 'alpha2', into: 'alpha', strategy: 'fail' }, 'branch.merged') as WsMessage & { applied: number; conflicts: unknown[]; into: string; from: string };
  assert.deepStrictEqual([m1.from, m1.into, m1.conflicts.length], ['alpha2', 'alpha', 0], 'clean merge, no conflicts');
  assert.ok(m1.applied >= 2, 'the alpha2 edits were replayed onto alpha as ops: ' + m1.applied);
  assert.strictEqual(await askError(A, { kind: 'branch.merge', from: 'alpha2', into: 'alpha' }), 'already-merged');
  const fa = await switchTo(A, 'alpha');
  assert.strictEqual(JSON.stringify((fa.state as MissionState).entities[e2].position), '[200,0,0]', 'alpha now has the alpha2 change');
  assert.strictEqual(posOf(A, e4), '[6,6,6]');
  await verify(A);

  // ---- delete rules: children block, non-author refused, author and host allowed, name stays reserved
  await ask(A, { kind: 'branch.create', name: 'alpha3', from: 'alpha' }, 'branch.state');
  assert.strictEqual(await askError(H, { kind: 'branch.delete', name: 'alpha' }), 'branch-has-children', 'a branch with children cannot be deleted');
  assert.strictEqual(await askError(B, { kind: 'branch.delete', name: 'alpha3' }), 'role-denied', 'an editor cannot delete someone else\'s branch');
  assert.strictEqual(await askError(H, { kind: 'branch.delete', name: 'main' }), 'cannot-delete-main');
  await switchTo(A, 'alpha3');
  send(A, { kind: 'branch.delete', name: 'alpha3' });
  const back = await A.waitFor('branch.state'); // the author sitting on it is moved to main
  assert.strictEqual(back.branch, 'main', 'clients on a deleted branch fall back to main');
  const del = await B.waitFor('branch.deleted') as WsMessage & { branch: string; byName: string };
  assert.deepStrictEqual([del.branch, del.byName], ['alpha3', 'Alice'], 'everybody is told who deleted what');
  assert.strictEqual(await askError(A, { kind: 'branch.create', name: 'alpha3' }), 'branch-exists', 'a deleted name stays reserved');
  await ask(H, { kind: 'branch.delete', name: 'alpha2' }, 'branch.list'); // host may delete any (alpha2 is merged and childless)

  // ---- three merge strategies into main, with a conflict report
  await switchTo(A, 'main');
  const merges: string[] = [];
  const conflictRound = async (name: string, ent: string, mainPos: number[], branchPos: number[]): Promise<void> => {
    await ask(A, { kind: 'branch.create', name }, 'branch.state');
    await switchTo(A, name);
    move(A, ent, branchPos);
    await until(name + ' edit acked', () => A.lastSeq >= 1 && posOf(A, ent) === JSON.stringify(branchPos));
    await sleep(100);
    move(H, ent, mainPos);                       // main moved the same entity: a conflict
    await until('main moved', () => posOf(B, ent) === JSON.stringify(mainPos));
    merges.push(name);
  };
  // fail: nothing changes, the report says what and why
  await conflictRound('cf', e1, [11, 11, 11], [22, 22, 22]);
  const revBefore = H.lastApplied;
  const failed = await ask(H, { kind: 'branch.merge', from: 'cf', into: 'main', strategy: 'fail' }, 'branch.mergeFailed') as WsMessage & { conflicts: { kind: string; id: string; text: string; fields: string[]; resolution: string }[]; report: string[]; summary: string };
  assert.strictEqual(failed.conflicts.length, 1);
  assert.deepStrictEqual([failed.conflicts[0].kind, failed.conflicts[0].id, failed.conflicts[0].fields, failed.conflicts[0].resolution], ['entity', e1, ['position'], 'unresolved']);
  assert.ok(/B_Soldier_F/.test(failed.conflicts[0].text) && /position/.test(failed.conflicts[0].text) && /unresolved/.test(failed.conflicts[0].text), 'a readable conflict line: ' + failed.conflicts[0].text);
  assert.deepStrictEqual(failed.report, [failed.conflicts[0].text], 'report is the list of lines');
  assert.ok(/1 conflict/.test(failed.summary), failed.summary);
  await sleep(150);
  assert.ok(posOf(H, e1) === '[11,11,11]' && posOf(B, e1) === '[11,11,11]' && H.lastApplied === revBefore, 'a failed merge leaves main untouched on every client');
  // theirs: the branch wins, on every client, and the server agrees
  const th = await ask(H, { kind: 'branch.merge', from: 'cf', into: 'main', strategy: 'theirs' }, 'branch.merged') as WsMessage & { conflicts: { resolution: string; text: string }[]; applied: number };
  assert.strictEqual(th.conflicts.length, 1);
  assert.strictEqual(th.conflicts[0].resolution, 'theirs');
  assert.ok(/kept theirs/.test(th.conflicts[0].text), th.conflicts[0].text);
  await until('theirs applied everywhere', () => posOf(H, e1) === '[22,22,22]' && posOf(B, e1) === '[22,22,22]');
  await verify(H); await verify(B);
  // ours: main wins, the branch content that did not conflict still lands
  await switchTo(A, 'main');
  await conflictRound('co', e2, [33, 33, 33], [44, 44, 44]);
  move(A, e3, [55, 55, 55]);                      // non-conflicting edit on the branch
  await until('co second edit', () => A.lastSeq >= 2);
  await sleep(100);
  const ou = await ask(H, { kind: 'branch.merge', from: 'co', into: 'main' }, 'branch.merged') as WsMessage & { strategy: string; conflicts: { resolution: string }[] };
  assert.deepStrictEqual([ou.strategy, ou.conflicts.length, ou.conflicts[0].resolution], ['ours', 1, 'ours'], 'default strategy is ours');
  await until('ours applied', () => posOf(B, e3) === '[55,55,55]');
  assert.strictEqual(posOf(H, e2), '[33,33,33]', 'ours keeps main\'s value for the conflicting entity');
  assert.strictEqual(posOf(B, e2), '[33,33,33]');
  assert.strictEqual(posOf(H, e3), '[55,55,55]', 'and takes the non-conflicting branch change');
  await verify(H); await verify(B);
  // The switcher back to main lands on exactly the converged state.
  await switchTo(A, 'main');
  assert.strictEqual(A.stateKey(), H.stateKey(), 'a client returning to main holds the merged state');
  assert.strictEqual(H.stateKey(), B.stateKey(), 'H and B converged');
  // Merge into a branch other than main by the host, into a private branch: parent/child siblings.
  await ask(H, { kind: 'branch.delete', name: 'cf' }, 'branch.list');
  for (const c of [H, A, B]) c.close();
  done.push('K5 branches: create from any branch, switch, merge x3 + report, delete rules');
}

// -------------------------------------------------------------------- K5 snapshots
async function k5Snapshots(port: number, done: string[]): Promise<void> {
  const sid = 'sess_fs_snap_' + RUN;
  const { host: H } = await createSession(port, sid, 'fs_s_host', {});
  const A = await join(port, sid, 'fs_s_a', 'Alice');
  const B = await join(port, sid, 'fs_s_b', 'Bob');
  const [e1, e2, e3, e5] = [eid(), eid(), eid(), eid()];
  create(H, e1, 'B_Soldier_F', [0, 0, 0], { mod: '' }); create(H, e2, 'rhs_truck', [1, 1, 1], { mod: '@RHSUSAF' }); create(H, e3, 'B_Soldier_F', [2, 2, 2]);
  H.local(makeOp({ sessionId: sid, entityId: e1, type: 'entity.attribute', payload: { key: 'name', value: 'Sgt' } }));
  await until('seeded', () => [A, B].every((s) => !!s.state.entities[e3]) && (A.state.entities[e1].attrs || {}).name === 'Sgt');
  const goodKey = H.stateKey();

  // ---- save with a label; everyone is told who saved it
  send(A, { kind: 'snapshot.create', label: 'before the attack' });
  const saved = await H.waitFor('snapshot.saved') as WsMessage & { id: string; label: string; byName: string; digest: string; revision: number };
  assert.deepStrictEqual([saved.label, saved.byName], ['before the attack', 'Alice'], 'label and author on snapshot.saved');
  assert.ok(/^snap_[0-9a-f]{8}$/.test(saved.id) && /^[0-9a-f]{8}$/.test(saved.digest), 'stable id and digest');
  await B.waitFor('snapshot.saved');
  const l1 = await ask(B, { kind: 'snapshot.list' }, 'snapshot.list') as WsMessage & { snapshots: { id: string; label: string; by: string; byName: string; digest: string; createdAt: number; revision: number }[] };
  const meta = l1.snapshots.find((s) => s.id === saved.id);
  assert.ok(meta, 'snapshot.list has it');
  assert.deepStrictEqual([meta!.label, meta!.by, meta!.byName, meta!.digest, meta!.revision], ['before the attack', 'fs_s_a', 'Alice', saved.digest, saved.revision]);
  assert.ok(meta!.createdAt > 0);

  // ---- damage: move, delete, create, attribute change
  move(B, e1, [500, 0, 0]);
  H.local(makeOp({ sessionId: sid, entityId: e3, type: 'entity.delete', payload: {} }));
  create(B, e5, 'B_Truck_01_F', [9, 9, 9], { mod: '' });
  H.local(makeOp({ sessionId: sid, entityId: e1, type: 'entity.attribute', payload: { key: 'name', value: 'Pvt' } }));
  await until('damage applied', () => [H, A, B].every((s) => !!s.state.entities[e5] && s.state.entities[e3].deleted === true && posOf(s, e1) === '[500,0,0]' && (s.state.entities[e1].attrs || {}).name === 'Pvt'));
  const badKey = H.stateKey();
  assert.notStrictEqual(badKey, goodKey);

  // ---- diff: snapshot -> head, structured + readable
  const d = await ask(A, { kind: 'snapshot.diff', id: saved.id }, 'snapshot.diffState') as WsMessage & { lines: string[]; counts: { created: number; deleted: number; modified: number }; identical: boolean; label: string; byName: string; diff: { entities: { entityId: string; change: string; fields: string[] }[] } };
  assert.deepStrictEqual(d.counts && [d.counts.created, d.counts.deleted, d.counts.modified], [1, 1, 1], 'one created, one deleted, one modified');
  assert.strictEqual(d.identical, false);
  assert.ok(d.lines.some((l) => l.startsWith('+ created B_Truck_01_F')), 'created line: ' + d.lines.join(' | '));
  assert.ok(d.lines.some((l) => l.startsWith('- deleted B_Soldier_F')), 'deleted line');
  assert.ok(d.lines.some((l) => l.startsWith('~ modified B_Soldier_F') && /position/.test(l) && /attrs/.test(l)), 'modified line names the fields: ' + d.lines.join(' | '));
  assert.deepStrictEqual([d.label, d.byName], ['before the attack', 'Alice']);
  assert.strictEqual(await askError(B, { kind: 'snapshot.diff', id: 'snap_nope' }), 'no-snapshot');

  // ---- restore: permission first
  assert.strictEqual(await askError(B, { kind: 'snapshot.restore', id: saved.id }), 'op-denied', 'an editor cannot restore (restore permission is off by default)');
  assert.strictEqual(await askError(H, { kind: 'snapshot.restore', id: 'snap_nope' }), 'no-snapshot');
  // ---- local mode: requester only, the server does not move
  const rev0 = H.lastApplied;
  const loc = await ask(H, { kind: 'snapshot.restore', id: saved.id, mode: 'local' }, 'snapshot.state') as WsMessage & { restore: boolean };
  assert.strictEqual(loc.restore, true);
  await sleep(150);
  assert.ok(A.stateKey() === badKey && H.lastApplied === rev0, 'mode:local changes nothing on the server or on the peers');
  // ---- the real restore: a shared operation every client applies
  send(H, { kind: 'snapshot.restore', id: saved.id });
  const restored = await A.waitFor('snapshot.restored') as WsMessage & { applied: number; verified: boolean; byName: string; label: string; id: string };
  assert.ok(restored.applied >= 4, 'ops were issued: ' + restored.applied);
  assert.deepStrictEqual([restored.id, restored.label, restored.byName], [saved.id, 'before the attack', 'fs_s_host']);
  assert.strictEqual(restored.verified, true, 'the server\'s own fold of main equals the snapshot digest');
  await until('everybody restored', () => [H, A, B].every((s) => s.stateKey() === goodKey));
  assert.strictEqual(A.state.entities[e2].mod, '@RHSUSAF', 'the restore keeps K2 mod info');
  assert.ok(!B.state.entities[e3].deleted, 'the deleted soldier is back on every client');
  await verify(H); await verify(A); await verify(B);
  // A client that joins now starts from the restored state (the restore is in the log).
  const C = await join(port, sid, 'fs_s_c');
  await until('late joiner state', () => Object.keys(C.state.entities).length >= 3);
  assert.strictEqual(C.stateKey(), goodKey, 'a late joiner holds the restored state');
  await verify(C);
  // The restore is itself undoable: a 'pre-restore' snapshot was taken first.
  const l2 = await ask(H, { kind: 'snapshot.list' }, 'snapshot.list') as WsMessage & { snapshots: { id: string; label: string; byName: string }[] };
  const pre = l2.snapshots.find((s) => s.label === 'pre-restore');
  assert.ok(pre && pre.byName === 'fs_s_host', 'a pre-restore snapshot was saved');
  send(H, { kind: 'snapshot.restore', id: pre!.id });
  await until('undo of the restore', () => [H, A, B, C].every((s) => s.stateKey() === badKey));
  await verify(A);
  // Persisted digest for the diff of the restored state: nothing differs from itself.
  const same = await ask(H, { kind: 'snapshot.diff', id: pre!.id }, 'snapshot.diffState') as WsMessage & { identical: boolean };
  assert.strictEqual(same.identical, true, 'diffing a snapshot against the head it was restored to is empty');
  for (const c of [H, A, B, C]) c.close();
  done.push('K5 snapshots: label/list/diff/restore (shared, undoable)');
}

// ------------------------------------------- admin HTTP routes (branch / snapshot / listing)
// The launcher console and the web panel change a session through HTTP. The routes
// run the SAME v:1 handlers as the websocket (server.ts runAs), so the role
// rules are the websocket's rules: this test checks the authorisation in front
// of them, the answers behind them, and that every client sees the result.
function httpJson(port: number, method: 'GET' | 'POST', path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; json: Record<string, any> }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const h: Record<string, string> = Object.assign({}, headers || {});
    if (method === 'POST') { h['Content-Type'] = 'application/json'; h['Content-Length'] = String(Buffer.byteLength(payload)); }
    const req = http.request({ host: '127.0.0.1', port, path, method, headers: h }, (res: import('http').IncomingMessage) => {
      let b = '';
      res.on('data', (c: Buffer) => { b += c.toString('utf8'); });
      res.on('end', () => { let j: Record<string, any> = {}; try { j = JSON.parse(b); } catch (_) { /* not json */ } resolve({ status: res.statusCode || 0, json: j }); });
    });
    req.on('error', reject);
    req.setTimeout(8000, () => { req.destroy(new Error('http-timeout')); });
    req.end(method === 'POST' ? payload : undefined);
  });
}

async function adminRoutes(done: string[]): Promise<void> {
  const fs = require('fs');
  const path = require('path');
  const { createServer }: { createServer(o: Record<string, unknown>): { httpServer: import('http').Server; close(): Promise<void> } } = require('../server/src/server.ts');
  const dir = path.join(__dirname, '.tmp-data-fs-admin');
  fs.rmSync(dir, { recursive: true, force: true });
  const TOK = 'tok-fs-admin';
  const adm = { 'x-eem-admin': TOK };
  const srv = createServer({ dataDir: dir, adminToken: TOK });
  await new Promise<void>((r) => srv.httpServer.listen(0, () => r()));
  const a0 = srv.httpServer.address();
  const port = typeof a0 === 'object' && a0 ? a0.port : 0;
  const sid = 'sess_fs_adm_' + RUN;
  const BR = '/admin/api/branch';
  const opened: { close(): void }[] = [];
  try {
    const { host: H, created } = await createSession(port, sid, 'fs_h_host', { world: 'Altis', requiredMods: [{ mod: '@CUP', classes: 2 }] });
    opened.push(H);
    const A = await join(port, sid, 'fs_h_a', 'Alice');
    const B = await join(port, sid, 'fs_h_b', 'Bob');
    opened.push(A, B);
    const V = await observer(port, sid, 'fs_h_v');
    opened.push(V.ws);
    const vTok = String((V.st.you as { resumeToken: string }).resumeToken);
    const as = (s: Sim): Record<string, unknown> => ({ clientId: s.clientId, resumeToken: s.resumeToken });

    // K1: session.state carries the terrain and mods, so a client can refuse itself.
    assert.strictEqual(V.st.world, 'Altis', 'session.state carries the world');
    assert.deepStrictEqual((V.st.requiredMods as { mod: string }[]).map((m) => m.mod), ['@CUP'], 'session.state carries requiredMods');
    const [e1, e2, e3] = [eid(), eid(), eid()];
    create(H, e1, 'B_Soldier_F', [0, 0, 0]); create(H, e2, 'B_Soldier_F', [1, 1, 1]); create(H, e3, 'B_Soldier_F', [2, 2, 2]);
    await until('seeded', () => [A, B].every((s) => !!s.state.entities[e1] && !!s.state.entities[e3]));

    // ---- authorisation, branch route
    assert.strictEqual((await httpJson(port, 'POST', BR, { sessionId: sid, action: 'create', name: 'x1' })).status, 403, 'no credential: refused');
    assert.strictEqual((await httpJson(port, 'POST', BR, { sessionId: sid, action: 'create', name: 'x1' }, { 'x-eem-admin': 'wrong' })).status, 403, 'wrong admin token: refused');
    assert.strictEqual((await httpJson(port, 'POST', BR, { sessionId: sid, action: 'create', name: 'x1', clientId: 'fs_h_a', resumeToken: 'nope' })).status, 403, 'a bad resume token is not a credential');
    assert.strictEqual((await httpJson(port, 'POST', BR, { sessionId: 'sess_nope', action: 'create', name: 'x1' })).status, 403, 'unknown session + no credential looks like a bad credential');
    const ghost = await httpJson(port, 'POST', BR, { sessionId: 'sess_nope', action: 'create', name: 'x1' }, adm);
    assert.strictEqual(ghost.json.error, 'unknown-session', 'the admin is told the session is unknown');
    const viewerTry = await httpJson(port, 'POST', BR, { sessionId: sid, action: 'create', name: 'x1', clientId: 'fs_h_v', resumeToken: vTok });
    assert.deepStrictEqual([viewerTry.status, viewerTry.json.ok, viewerTry.json.error], [200, false, 'op-denied'], 'a viewer has no branching right');
    assert.strictEqual((await httpJson(port, 'GET', '/admin/api/git?sessionId=' + sid, undefined, adm)).json.branches.length, 1, 'nothing was created by the refusals');

    // ---- create: member with edit right, then admin (from any branch)
    const cMember = await httpJson(port, 'POST', BR, Object.assign({ sessionId: sid, action: 'create', name: 'hb' }, as(A)));
    assert.deepStrictEqual([cMember.json.ok, cMember.json.data.branch, cMember.json.data.parent], [true, 'hb', 'main'], 'an editor creates a branch: ' + JSON.stringify(cMember.json));
    const cAdmin = await httpJson(port, 'POST', BR, { sessionId: sid, action: 'create', name: 'ha', from: 'hb' }, adm);
    assert.deepStrictEqual([cAdmin.json.ok, cAdmin.json.data.parent], [true, 'hb'], 'the admin forks from any branch');
    assert.strictEqual((await httpJson(port, 'POST', BR, { sessionId: sid, action: 'create', name: 'ha' }, adm)).json.error, 'branch-exists');
    assert.strictEqual((await httpJson(port, 'POST', BR, { sessionId: sid, action: 'create', name: 'bad name!' }, adm)).json.error, 'bad-branch-name');
    assert.strictEqual((await httpJson(port, 'POST', BR, { sessionId: sid, action: 'create', name: 'zz', from: 'nope' }, adm)).json.error, 'unknown-branch');
    assert.strictEqual((await httpJson(port, 'POST', BR, { sessionId: sid, action: 'explode' }, adm)).json.error, 'unknown-action');
    // every client hears about the new branches (branch.list is pushed to the others)
    await until('branch.list reached B', () => B.broadcasts.some((m) => m.kind === 'branch.list' && (m.branches as { name: string }[]).some((b) => b.name === 'ha')));

    // ---- switch: the admin moves a named client, and that client's socket gets the state
    const swA = await httpJson(port, 'POST', BR, { sessionId: sid, action: 'switch', name: 'hb', clientId: 'fs_h_a' }, adm);
    assert.deepStrictEqual([swA.json.ok, swA.json.data.branch], [true, 'hb']);
    const fwd = await A.waitFor('branch.state') as WsMessage & { branch: string; state: MissionState; seq: number; revision: number };
    assert.strictEqual(fwd.branch, 'hb', 'the moved client receives its branch.state over its own socket');
    assert.strictEqual((await httpJson(port, 'POST', BR, { sessionId: sid, action: 'switch', name: 'nope', clientId: 'fs_h_a' }, adm)).json.error, 'unknown-branch');
    await switchTo(A, 'main');

    // ---- delete authorisation
    const delDenied = await httpJson(port, 'POST', BR, Object.assign({ sessionId: sid, action: 'delete', name: 'ha' }, as(B)));
    assert.strictEqual(delDenied.json.error, 'role-denied', 'an editor cannot delete a branch the host authored');
    assert.strictEqual((await httpJson(port, 'POST', BR, { sessionId: sid, action: 'delete', name: 'hb' }, adm)).json.error, 'branch-has-children');
    assert.strictEqual((await httpJson(port, 'POST', BR, { sessionId: sid, action: 'delete', name: 'main' }, adm)).json.error, 'cannot-delete-main');
    const delOk = await httpJson(port, 'POST', BR, { sessionId: sid, action: 'delete', name: 'ha' }, adm);
    assert.deepStrictEqual([delOk.json.ok, delOk.json.data.branch], [true, 'ha']);
    await until('branch.deleted reached B', () => B.broadcasts.some((m) => m.kind === 'branch.deleted' && m.branch === 'ha'));
    assert.strictEqual((await httpJson(port, 'POST', BR, { sessionId: sid, action: 'create', name: 'ha' }, adm)).json.error, 'branch-exists', 'a deleted name stays reserved');
    assert.strictEqual((await httpJson(port, 'POST', BR, Object.assign({ sessionId: sid, action: 'delete', name: 'hb' }, as(A)))).json.ok, true, 'the author deletes their own branch');

    // ---- merge with a conflict report, then each strategy, over HTTP
    await httpJson(port, 'POST', BR, { sessionId: sid, action: 'create', name: 'cf' }, adm);
    await switchTo(A, 'cf');
    move(A, e1, [22, 22, 22]);
    await until('cf edit acked', () => A.lastSeq >= 1 && posOf(A, e1) === '[22,22,22]');
    await sleep(100);
    move(H, e1, [11, 11, 11]);
    await until('main moved', () => posOf(B, e1) === '[11,11,11]');
    const before = H.lastApplied;
    const mfail = await httpJson(port, 'POST', BR, { sessionId: sid, action: 'merge', from: 'cf', into: 'main', strategy: 'fail' }, adm);
    assert.deepStrictEqual([mfail.json.ok, mfail.json.error], [false, 'merge-conflict'], 'a conflict with strategy fail is reported, not applied');
    assert.strictEqual(mfail.json.data.report.length, 1, 'with its report');
    assert.ok(/1 conflict/.test(mfail.json.message) && /position/.test(mfail.json.data.report[0]), mfail.json.message);
    await sleep(120);
    assert.ok(H.lastApplied === before && posOf(B, e1) === '[11,11,11]', 'and main is untouched');
    assert.strictEqual((await httpJson(port, 'POST', BR, { sessionId: sid, action: 'merge', from: 'cf', into: 'main', strategy: 'sideways' }, adm)).json.error, 'bad-strategy');
    const mDenied = await httpJson(port, 'POST', BR, Object.assign({ sessionId: sid, action: 'merge', from: 'cf', into: 'main', strategy: 'theirs' }, as(B)));
    assert.strictEqual(mDenied.json.error, 'role-denied', 'an editor cannot merge into main');
    const mOk = await httpJson(port, 'POST', BR, Object.assign({ sessionId: sid, action: 'merge', from: 'cf', into: 'main', strategy: 'theirs' }, as(H)));
    assert.deepStrictEqual([mOk.json.ok, mOk.json.data.into, mOk.json.data.strategy, mOk.json.data.conflicts.length], [true, 'main', 'theirs', 1], 'the host merges with their own credentials: ' + JSON.stringify(mOk.json).slice(0, 200));
    await until('theirs applied everywhere', () => posOf(H, e1) === '[22,22,22]' && posOf(B, e1) === '[22,22,22]');
    await verify(H); await verify(B);
    assert.strictEqual((await httpJson(port, 'POST', BR, { sessionId: sid, action: 'merge', from: 'cf', into: 'main', strategy: 'theirs' }, adm)).json.error, 'already-merged');

    // ---- K5 into: merge into a branch that is not main
    await switchTo(A, 'main');
    await httpJson(port, 'POST', BR, { sessionId: sid, action: 'create', name: 'n1' }, adm);
    await httpJson(port, 'POST', BR, { sessionId: sid, action: 'create', name: 'n2', from: 'n1' }, adm);
    await switchTo(A, 'n2');
    const e9 = eid();
    create(A, e9, 'B_Truck_01_F', [9, 9, 9]);
    await until('n2 op acked', () => A.lastSeq >= 1 && !!A.state.entities[e9]);
    assert.strictEqual((await httpJson(port, 'POST', BR, { sessionId: sid, action: 'delete', name: 'n1' }, adm)).json.error, 'branch-has-children');
    assert.strictEqual((await httpJson(port, 'POST', BR, Object.assign({ sessionId: sid, action: 'merge', from: 'n2', into: 'n1' }, as(B)))).json.error, 'role-denied', 'into a branch: its author or host/admin only');
    const mInto = await httpJson(port, 'POST', BR, { sessionId: sid, action: 'merge', from: 'n2', into: 'n1', strategy: 'fail' }, adm);
    assert.deepStrictEqual([mInto.json.ok, mInto.json.data.from, mInto.json.data.into, mInto.json.data.applied], [true, 'n2', 'n1', 1], 'merge into n1, not main: ' + JSON.stringify(mInto.json).slice(0, 200));
    await switchTo(A, 'n1');
    assert.ok(A.state.entities[e9], 'n1 now holds what n2 added');
    await switchTo(A, 'main');
    assert.ok(!A.state.entities[e9], 'and main does not');
    assert.strictEqual((await httpJson(port, 'POST', BR, { sessionId: sid, action: 'merge', from: 'n2', into: 'n2' }, adm)).json.error, 'bad-merge');

    // ---- snapshots: save, diff, restore
    const SN = '/admin/api/snapshot';
    assert.strictEqual((await httpJson(port, 'POST', SN, { sessionId: sid })).status, 403, 'save: no credential');
    const sAdm = await httpJson(port, 'POST', SN, { sessionId: sid, label: 'by-admin' }, adm);
    assert.ok(sAdm.json.ok === true && Number.isInteger(sAdm.json.revision) && /./.test(sAdm.json.digest), 'the admin save answers with its revision');
    const sMem = await httpJson(port, 'POST', SN, Object.assign({ sessionId: sid, label: 'by-alice' }, as(A)));
    assert.ok(sMem.json.ok === true && Number.isInteger(sMem.json.revision), 'a member with the save right saves: ' + JSON.stringify(sMem.json).slice(0, 160));
    const sView = await httpJson(port, 'POST', SN, { sessionId: sid, clientId: 'fs_h_v', resumeToken: vTok });
    assert.strictEqual(sView.json.error, 'op-denied', 'a viewer cannot save');
    await sleep(100);
    const list = (await httpJson(port, 'GET', '/admin/api/git?sessionId=' + sid, undefined, adm)).json.snapshots as { label: string; revision: number }[];
    assert.ok(list.some((s) => s.label === 'by-admin') && list.some((s) => s.label === 'by-alice'), 'both saves are in the list');
    const snapRev = sAdm.json.revision as number;
    move(H, e2, [9, 9, 9]);
    await until('e2 moved', () => posOf(B, e2) === '[9,9,9]');
    const DF = '/admin/api/snapshot/diff';
    const RS = '/admin/api/snapshot/restore';
    assert.strictEqual((await httpJson(port, 'POST', DF, { sessionId: sid, revision: snapRev })).status, 403, 'diff: no credential');
    const dAdm = await httpJson(port, 'POST', DF, { sessionId: sid, revision: snapRev }, adm);
    assert.strictEqual(dAdm.json.ok, true);
    assert.strictEqual(dAdm.json.data.identical, false, 'the head moved since the snapshot');
    assert.ok(dAdm.json.data.counts && Array.isArray(dAdm.json.data.lines) && dAdm.json.data.lines.length > 0, 'the diff carries counts and readable lines');
    const dMem = await httpJson(port, 'POST', DF, Object.assign({ sessionId: sid, revision: snapRev }, as(B)));
    assert.strictEqual(dMem.json.ok, true, 'a member may read a diff');
    assert.strictEqual((await httpJson(port, 'POST', DF, { sessionId: sid, revision: 99999 }, adm)).json.error, 'no-snapshot');
    assert.strictEqual((await httpJson(port, 'POST', DF, { sessionId: sid }, adm)).json.error, 'bad-revision');
    assert.strictEqual((await httpJson(port, 'POST', RS, { sessionId: sid, revision: snapRev })).status, 403, 'restore: no credential');
    assert.strictEqual((await httpJson(port, 'POST', RS, Object.assign({ sessionId: sid, revision: snapRev }, as(B)))).json.error, 'op-denied', 'an editor lacks the restore right by default');
    const rs = await httpJson(port, 'POST', RS, { sessionId: sid, revision: snapRev }, adm);
    assert.ok(rs.json.ok === true && rs.json.data.applied >= 1, 'the admin restores: ' + JSON.stringify(rs.json).slice(0, 200));
    await until('restore applied everywhere', () => posOf(H, e2) === '[1,1,1]' && posOf(B, e2) === '[1,1,1]');
    await verify(H); await verify(B);

    // ---- session listing: private and empty sessions, admin and creator
    const mk = await httpJson(port, 'POST', '/v1/session', { sessionId: 'sess_fs_priv_' + RUN, visibility: 'private', title: 'hidden crew' });
    const ctok = String(mk.json.creatorToken);
    assert.ok(/^[0-9a-f]{64}$/.test(ctok), 'the server issues a creator token');
    const has = (r: { json: Record<string, any> }): boolean => (r.json.lobbies as { sessionId: string }[]).some((l) => l.sessionId === 'sess_fs_priv_' + RUN);
    assert.strictEqual(has(await httpJson(port, 'GET', '/v1/sessions')), false, 'anonymous: a private empty session is not listed');
    assert.strictEqual(has(await httpJson(port, 'GET', '/v1/sessions?all=1')), false, 'all=1 without the admin token changes nothing');
    assert.strictEqual(has(await httpJson(port, 'GET', '/v1/sessions?all=1', undefined, adm)), true, 'the admin token lists it');
    assert.strictEqual(has(await httpJson(port, 'GET', '/v1/sessions', undefined, { 'x-eem-creator': ctok })), true, 'its creator lists it');
    assert.strictEqual(has(await httpJson(port, 'GET', '/v1/sessions', undefined, { 'x-eem-creator': 'f'.repeat(64) })), false, 'a guessed creator token lists nothing');
    assert.strictEqual(has(await httpJson(port, 'GET', '/v1/sessions', undefined, { 'x-eem-creator': String(created.resumeToken) })), false, 'a resume token is not a creator token');
    const cr = await httpJson(port, 'GET', '/v1/sessions', undefined, { 'x-eem-creator': ctok });
    assert.ok(!JSON.stringify(cr.json).includes('"code"'), 'the listing never carries a join code');
    // and over the websocket, for a session created by a socket
    const raw = new WsClient();
    opened.push(raw);
    await raw.connect(port);
    raw.send({ v: 1, kind: 'session.create', sessionId: 'sess_fs_wspriv_' + RUN, clientId: 'fs_h_c', name: 'c', visibility: 'private' } as WsMessage);
    const wc = await raw.nextKind('session.created');
    assert.ok(/^[0-9a-f]{64}$/.test(String(wc.creatorToken)), 'session.created carries the creator token');
    const other = new WsClient();
    opened.push(other);
    await other.connect(port);
    other.send({ v: 1, kind: 'session.list' } as WsMessage);
    const l1 = await other.nextKind('session.list') as WsMessage & { sessions: { sessionId: string }[] };
    assert.ok(!l1.sessions.some((s) => s.sessionId === 'sess_fs_wspriv_' + RUN), 'a stranger does not see the private session');
    other.send({ v: 1, kind: 'session.list', creatorToken: wc.creatorToken } as WsMessage);
    const l2 = await other.nextKind('session.list') as WsMessage & { sessions: { sessionId: string }[] };
    assert.ok(l2.sessions.some((s) => s.sessionId === 'sess_fs_wspriv_' + RUN), 'the creator token lists it from any socket');

    done.push('admin routes: branch create/switch/delete/merge (into any branch, conflict report), snapshot save/diff/restore, admin + member authorisation, private/empty listing by admin and creator token');
  } finally {
    for (const c of opened) { try { c.close(); } catch (_) { /* already closed */ } }
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ------------------------------------------------ persistence across a server restart
async function persistence(done: string[]): Promise<void> {
  const fs = require('fs');
  const path = require('path');
  const { createServer }: { createServer(o: Record<string, unknown>): { httpServer: import('http').Server; close(): Promise<void> } } = require('../server/src/server.ts');
  const dir = path.join(__dirname, '.tmp-data-fs-persist');
  fs.rmSync(dir, { recursive: true, force: true });
  const start = async (): Promise<{ srv: { close(): Promise<void> }; port: number }> => {
    const srv = createServer({ dataDir: dir });
    await new Promise<void>((r) => srv.httpServer.listen(0, () => r()));
    const a = srv.httpServer.address();
    return { srv, port: typeof a === 'object' && a ? a.port : 0 };
  };
  const sid = 'sess_fs_persist_' + RUN;
  let { srv, port } = await start();
  const { host: H } = await createSession(port, sid, 'fs_r_host', { world: 'Malden', requiredMods: [{ mod: '@CUP', classes: 2 }] });
  const A = await join(port, sid, 'fs_r_a', 'Alice');
  send(A, { kind: 'lobby.update', color: '#336699' });
  const ent = eid();
  create(H, ent, 'B_Soldier_F', [1, 1, 1], { mod: '@CUP' });
  await until('seeded', () => !!A.state.entities[ent]);
  await ask(A, { kind: 'branch.create', name: 'p1' }, 'branch.state');
  await ask(A, { kind: 'branch.create', name: 'p2', from: 'p1' }, 'branch.state');
  send(H, { kind: 'snapshot.create', label: 'keep me' });
  await H.waitFor('snapshot.saved');
  await sleep(100);
  const token = H.resumeToken;
  for (const c of [H, A]) c.close();
  await srv.close();
  ({ srv, port } = await start());
  const raw = new WsClient();
  await raw.connect(port);
  raw.send({ v: 1, kind: 'session.join', sessionId: sid, clientId: 'fs_r_host', resumeToken: token, name: 'fs_r_host', since: 0 });
  const st = await raw.nextKind('session.state') as WsMessage & { world: string; requiredMods: { mod: string; classes: number }[]; clients: { clientId: string; color: string }[]; snapshot: { state: MissionState } };
  assert.strictEqual(st.world, 'Malden', 'world survives a restart');
  assert.deepStrictEqual(st.requiredMods.map((m) => [m.mod, m.classes]), [['@CUP', 2]], 'requiredMods survive a restart');
  assert.strictEqual(st.clients.find((c) => c.clientId === 'fs_r_a')!.color, '#336699', 'a chosen colour survives a restart');
  raw.send({ v: 1, kind: 'branch.list', sessionId: sid });
  const bl = await raw.nextKind('branch.list') as WsMessage & { branches: { name: string; parent: string }[] };
  assert.deepStrictEqual(bl.branches.map((b) => [b.name, b.parent]), [['main', ''], ['p1', 'main'], ['p2', 'p1']], 'branch parents survive a restart');
  raw.send({ v: 1, kind: 'snapshot.list', sessionId: sid });
  const sl = await raw.nextKind('snapshot.list') as WsMessage & { snapshots: { id: string; label: string; byName: string }[] };
  const keep = sl.snapshots.find((x) => x.label === 'keep me');
  assert.ok(keep && /^snap_/.test(keep.id) && keep.byName === 'fs_r_host', 'snapshot id/label/author survive a restart');
  raw.send({ v: 1, kind: 'snapshot.diff', sessionId: sid, id: keep!.id });
  const df = await raw.nextKind('snapshot.diffState') as WsMessage & { identical: boolean };
  assert.strictEqual(df.identical, true, 'and the reloaded snapshot still diffs cleanly against the reloaded log');
  raw.close();
  await srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
  done.push('restart keeps world/mods/colour/branch parents/snapshot ids');
}

// --------------------------------------------------------------------- K7 live edit stream
async function k7Live(port: number, done: string[]): Promise<void> {
  const fs = require('fs');
  const path = require('path');
  const sid = 'sess_fs_live_' + RUN;
  const { host: H } = await createSession(port, sid, 'fs_l_host', {});
  const A = await join(port, sid, 'fs_l_a');
  const B = await join(port, sid, 'fs_l_b');
  const V = await observer(port, sid, 'fs_l_v');
  const live = (ws: WsClientLike, extra: Record<string, unknown>): void => ws.send(Object.assign({ v: 1, kind: 'live.update', sessionId: sid, phase: 'drag' }, extra) as unknown as WsMessage);
  const item = (id: string, x: number): Record<string, unknown> => ({ entityId: id, pos: [x, 2, 3], rot: [0, 90, 0] });
  const lives = (s: SimEdenLike): WsMessage[] => s.broadcasts.filter((m) => m.kind === 'live.state');
  H.broadcasts.length = 0; B.broadcasts.length = 0; A.broadcasts.length = 0;
  live(A.ws, { items: [item('ent_l_1', 1), { entityId: 'bad id', pos: [1, 1, 1] }, { entityId: 'ent_l_2', pos: [NaN, 1, 1] }, { entityId: 'ent_l_3', pos: [1e9, 1, 1] }] });
  await until('B receives live.state', () => lives(B).length > 0);
  const m = lives(B)[0] as WsMessage & { items: { entityId: string }[] };
  assert.strictEqual(m.clientId, 'fs_l_a'); assert.strictEqual(m.phase, 'drag');
  assert.ok(typeof m.name === 'string' && typeof m.color === 'string', 'name and colour attached by the server');
  assert.deepStrictEqual(m.items.map((i) => i.entityId), ['ent_l_1'], 'invalid, non-finite and out-of-bounds items are dropped');
  await until('host receives it too', () => lives(H).length > 0);
  await sleep(100);
  assert.strictEqual(lives(A).length, 0, 'the sender does not get its own live.state');
  // Cap at 32 items.
  await sleep(120);
  B.broadcasts.length = 0;
  live(A.ws, { items: Array.from({ length: 50 }, (_, i) => item('ent_l_c' + i, i)) });
  await until('capped frame', () => lives(B).length > 0);
  assert.strictEqual((lives(B)[0].items as unknown[]).length, 32, 'at most 32 items');
  // Rate limit: 10 frames in a burst yield far fewer than 10 relays; end is never dropped.
  await sleep(120);
  B.broadcasts.length = 0;
  for (let i = 0; i < 10; i++) live(A.ws, { items: [item('ent_l_1', i)] });
  live(A.ws, { phase: 'end', items: [item('ent_l_1', 99)] });
  await until('end relayed', () => lives(B).some((x) => x.phase === 'end'));
  assert.ok(lives(B).filter((x) => x.phase === 'drag').length <= 2, 'burst is rate limited to ~10 Hz');
  // Alternating drag/end cannot bypass the limit.
  await sleep(120);
  B.broadcasts.length = 0;
  for (let i = 0; i < 10; i++) { live(A.ws, { items: [item('ent_l_1', i)] }); live(A.ws, { phase: 'end', items: [] }); }
  await sleep(150);
  assert.ok(lives(B).length <= 3, 'alternating drag/end is rate limited');
  // Viewer (no edit right) is refused and nothing is relayed.
  B.broadcasts.length = 0;
  live(V.ws, { items: [item('ent_l_1', 5)] });
  const den = await V.ws.nextKind('error') as WsMessage;
  assert.strictEqual(den.code, 'op-denied');
  await sleep(150);
  assert.strictEqual(lives(B).length, 0, 'a viewer frame is not relayed');
  // Non-member refused.
  const X = new WsClient(); await X.connect(port);
  X.send({ v: 1, kind: 'live.update', sessionId: sid, phase: 'drag', items: [item('ent_l_1', 5)] } as unknown as WsMessage);
  const nj = await X.nextKind('error') as WsMessage;
  assert.ok(nj.code === 'not-joined' || nj.code === 'op-denied', 'non-member refused: ' + nj.code);
  X.close();
  // Bad phase refused.
  A.broadcasts.length = 0;
  A.ws.send({ v: 1, kind: 'live.update', sessionId: sid, phase: 'wat', items: [item('ent_l_1', 5)] } as unknown as WsMessage);
  await until('bad phase error', () => A.broadcasts.some((x) => x.kind === 'error' && x.code === 'live-bad-phase'));
  // Not stored, no revision: the session log has no live frame and revision is unchanged.
  assert.strictEqual(H.broadcasts.filter((x) => x.kind === 'op.broadcast').length, 0, 'live frames never become ops');
  done.push('K7 live.update relays to others only, refuses viewers/non-members/bad phase, caps+bounds, rate-limits');
}

async function k7NotPersisted(done: string[]): Promise<void> {
  const fs = require('fs');
  const path = require('path');
  const { createServer }: { createServer(o: Record<string, unknown>): { httpServer: import('http').Server; close(): Promise<void> } } = require('../server/src/server.ts');
  const dir = path.join(__dirname, '.tmp-data-fs-live');
  fs.rmSync(dir, { recursive: true, force: true });
  const srv = createServer({ dataDir: dir });
  await new Promise<void>((r) => srv.httpServer.listen(0, () => r()));
  const a = srv.httpServer.address();
  const port = typeof a === 'object' && a ? a.port : 0;
  const sid = 'sess_fs_livep_' + RUN;
  const { host: H } = await createSession(port, sid, 'fs_lp_host', {});
  const B = await join(port, sid, 'fs_lp_b');
  const rev0 = H.lastApplied;
  for (let i = 0; i < 3; i++) { H.ws.send({ v: 1, kind: 'live.update', sessionId: sid, phase: 'drag', items: [{ entityId: 'ent_lp_1', pos: [i, 0, 0], rot: [0, 0, 0] }] } as unknown as WsMessage); await sleep(120); }
  H.ws.send({ v: 1, kind: 'live.update', sessionId: sid, phase: 'end', items: [] } as unknown as WsMessage);
  await sleep(200);
  H.local(makeOp({ sessionId: sid, entityId: eid(), type: 'entity.create', payload: { classname: 'B_Soldier_F', position: [1, 1, 1] } }));
  await until('first real op', () => H.lastApplied > rev0);
  assert.strictEqual(H.lastApplied, rev0 + 1, 'live frames consumed no revision');
  await srv.close();
  let text = '';
  for (const f of fs.readdirSync(dir)) { const fp = path.join(dir, f); if (fs.statSync(fp).isFile()) text += fs.readFileSync(fp, 'utf8'); }
  assert.ok(text.includes('ent_lp_1') === false && text.length > 0, 'the log is non-empty (the real op was stored)');
  assert.ok(!/live\./.test(text) && !text.includes('ent_lp_1'), 'nothing about live.update reaches the log or meta');
  void B;
  fs.rmSync(dir, { recursive: true, force: true });
  done.push('K7 frames are never stored nor revisioned');
}

async function kReqId(port: number, done: string[]): Promise<void> {
  const sid = 'sess_fs_rid_' + RUN;
  const { host: H } = await createSession(port, sid, 'fs_rid_host', {});
  void H;
  const { ws } = await observer(port, sid, 'fs_rid_obs');
  const take = async (kind: string): Promise<WsMessage> => ws.nextKind(kind);
  // success: a direct reply echoes the id
  ws.send({ v: 1, kind: 'branch.list', sessionId: sid, reqId: 'r-ok_1' } as unknown as WsMessage);
  const bl = await take('branch.list');
  assert.strictEqual(bl.reqId, 'r-ok_1', 'direct reply echoes reqId');
  ws.send({ v: 1, kind: 'ping', reqId: 'p1' } as unknown as WsMessage);
  assert.strictEqual((await take('pong')).reqId, 'p1', 'pong echoes reqId');
  // error: echoed on the error frame
  ws.send({ v: 1, kind: 'branch.delete', sessionId: sid, name: 'nope', reqId: 'r-err' } as unknown as WsMessage);
  const er = await take('error');
  assert.strictEqual(er.reqId, 'r-err', 'error echoes reqId');
  // absent when not sent
  ws.send({ v: 1, kind: 'branch.list', sessionId: sid } as unknown as WsMessage);
  const nb = await take('branch.list');
  assert.ok(!('reqId' in nb), 'no reqId when none was sent');
  // invalid values are dropped (too long, bad chars, wrong type)
  for (const bad of ['x'.repeat(33), 'a b', 'a"b', 7, {}, '']) {
    ws.send({ v: 1, kind: 'branch.list', sessionId: sid, reqId: bad } as unknown as WsMessage);
    const r = await take('branch.list');
    assert.ok(!('reqId' in r), 'invalid reqId dropped: ' + JSON.stringify(bad));
  }
  ws.send({ v: 1, kind: 'branch.delete', sessionId: sid, name: 'nope', reqId: 'a b' } as unknown as WsMessage);
  assert.ok(!('reqId' in (await take('error'))), 'invalid reqId dropped on error');
  ws.close();
  done.push('reqId echoed on replies and errors, dropped when invalid');
}

async function kLauncherHostJoinById(done: string[]): Promise<void> {
  // The launcher Host flow, then the addon's join by sessionId (real run
  // 2026-10-06: the join by id got no visible answer, the join by code did).
  // Every variant must be ANSWERED with session.state or an error frame.
  const fs = require('fs');
  const path = require('path');
  const { createServer }: { createServer(o: Record<string, unknown>): { httpServer: import('http').Server; close(): Promise<void> } } = require('../server/src/server.ts');
  const dir = path.join(__dirname, '.tmp-data-fs-hostjoin');
  fs.rmSync(dir, { recursive: true, force: true });
  const srv = createServer({ dataDir: dir });
  await new Promise<void>((r) => srv.httpServer.listen(0, () => r()));
  const a = srv.httpServer.address();
  const port = typeof a === 'object' && a ? a.port : 0;
  const post = (p: string, body: unknown): Promise<Record<string, unknown>> => new Promise((resolve, reject) => {
    const rq = http.request({ port, host: '127.0.0.1', path: p, method: 'POST', headers: { 'content-type': 'application/json' } }, (res: import('http').IncomingMessage) => {
      let b = ''; res.on('data', (c: Buffer) => { b += c.toString('utf8'); }); res.on('end', () => resolve(JSON.parse(b)));
    });
    rq.on('error', reject); rq.end(JSON.stringify(body));
  });
  const cid = 'ent_e4ab5fd244c4963e';
  const created = await post('/v1/session', { settings: { title: 'T', visibility: 'private', world: 'Altis', maxPlayers: 8 } });
  const sid = String(created.sessionId);
  assert.ok(sid && created.code, 'launcher Host created a session over HTTP');
  const frame = (extra: Record<string, unknown>): WsMessage => Object.assign({
    v: 1, kind: 'session.join', clientId: cid, name: 'FreeProject', eemVersion: '0.2.0', armaVersion: '0.0.0',
    caps: ['frag'], since: 0, world: 'Altis', reqId: 'r_join1'
  }, extra) as unknown as WsMessage;
  // 1. a listening client (connected, not joined), then the join by sessionId
  const ws = new WsClient();
  await ws.connect(port);
  ws.send({ v: 1, kind: 'session.list', clientId: cid, caps: ['frag'] } as unknown as WsMessage);
  await ws.nextKind('session.list');
  ws.send(frame({ sessionId: sid }));
  const st = await ws.nextKind('session.state');
  assert.strictEqual(st.sessionId, sid, 'join by sessionId answered with session.state');
  assert.strictEqual(st.reqId, 'r_join1', 'the answer echoes reqId');
  assert.strictEqual((st.you as { role: string }).role, 'host', 'first joiner of the Host-created session is host');
  // 2. the same client joins again by sessionId (retry): still answered
  ws.send(frame({ sessionId: sid, reqId: 'r_join2' }));
  assert.strictEqual((await ws.nextKind('session.state')).reqId, 'r_join2', 'retry by sessionId answered');
  ws.close();
  await sleep(100);
  // 3. unknown id, wrong terrain, bad id, empty ids: each one an error frame
  const w2 = new WsClient();
  await w2.connect(port);
  w2.send(frame({ sessionId: 'sess_nope0001', clientId: 'fs_hj_2', reqId: 'r_a' }));
  const first = await w2.next();
  assert.ok(first.kind === 'session.state' || first.kind === 'error', 'unknown id is answered');
  w2.send(frame({ sessionId: sid, clientId: 'fs_hj_3', world: 'Tanoa', reqId: 'r_b' }));
  assert.strictEqual((await w2.nextKind('error')).code, 'world-mismatch', 'wrong terrain refused with a frame');
  w2.send(frame({ sessionId: 'bad id!', clientId: 'fs_hj_4', reqId: 'r_c' }));
  assert.strictEqual((await w2.nextKind('error')).code, 'bad-session-id', 'malformed id refused with a frame');
  w2.send(frame({ clientId: 'fs_hj_5', reqId: 'r_d' }));
  assert.strictEqual((await w2.nextKind('error')).code, 'join-missing-ids', 'no id and no code refused with a frame');
  w2.close();
  await srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
  done.push('launcher Host then join by sessionId: always answered (state or error)');
}

async function kJourney(done: string[]): Promise<void> {
  // WP1: what the launcher needs from the server to open the right terrain, keep a
  // password out of the order file, show who is in, and clean up an empty session.
  const fs = require('fs');
  const path = require('path');
  const { createServer }: { createServer(o: Record<string, unknown>): { httpServer: import('http').Server; close(): Promise<void> } } = require('../server/src/server.ts');
  const dir = path.join(__dirname, '.tmp-data-fs-journey');
  fs.rmSync(dir, { recursive: true, force: true });
  const srv = createServer({ dataDir: dir });
  await new Promise<void>((r) => srv.httpServer.listen(0, () => r()));
  const a = srv.httpServer.address();
  const port = typeof a === 'object' && a ? a.port : 0;
  const call = (method: string, p: string, body?: unknown): Promise<{ status: number; j: Record<string, unknown> }> => new Promise((resolve, reject) => {
    const rq = http.request({ port, host: '127.0.0.1', path: p, method, headers: { 'content-type': 'application/json' } }, (res: import('http').IncomingMessage) => {
      let b = ''; res.on('data', (c: Buffer) => { b += c.toString('utf8'); }); res.on('end', () => resolve({ status: res.statusCode || 0, j: JSON.parse(b || '{}') }));
    });
    rq.on('error', reject); rq.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const joinFrame = (extra: Record<string, unknown>): WsMessage => Object.assign({ v: 1, kind: 'session.join', name: 'Alice', eemVersion: '0.3.0', armaVersion: '0.0.0', caps: ['frag'], since: 0, world: 'Altis' }, extra) as unknown as WsMessage;

  // 1. the create and the join answer carry world, requiredMods and hostPresent
  const c1 = await call('POST', '/v1/session', { settings: { title: 'T', visibility: 'private', world: 'Altis', requiredMods: [{ mod: '@CBA_A3', classes: 3 }] } });
  assert.deepStrictEqual([c1.j.world, c1.j.hostPresent, Array.isArray(c1.j.requiredMods)], ['Altis', false, true], 'create answers with the terrain: ' + JSON.stringify(c1.j));
  const sid = String(c1.j.sessionId);
  const code = String(c1.j.code);
  const j1 = await call('POST', '/v1/join', { code });
  assert.deepStrictEqual([j1.j.ok, j1.j.world, j1.j.hostPresent], [true, 'Altis', false], 'a private join by code returns the terrain: ' + JSON.stringify(j1.j));
  assert.strictEqual(((j1.j.requiredMods as { mod: string }[])[0] || { mod: '' }).mod, '@CBA_A3', 'and the required mods');

  // 2. members: names only; a private session answers to its code only; hostPresent turns true
  const m0 = await call('GET', '/v1/session/members?code=' + code);
  assert.deepStrictEqual([m0.j.ok, (m0.j.players as unknown[]).length, m0.j.hostPresent], [true, 0, false], 'empty at first');
  assert.strictEqual((await call('GET', '/v1/session/members?sessionId=' + sid)).j.error, 'forbidden', 'a private session does not answer to its id alone');
  assert.strictEqual((await call('GET', '/v1/session/members?code=ZZZZZZ')).j.error, 'unknown-session', 'unknown code');
  const ws = new WsClient();
  await ws.connect(port);
  ws.send(joinFrame({ sessionId: sid, clientId: 'jr_a' }));
  await ws.nextKind('session.state');
  const m1 = await call('GET', '/v1/session/members?code=' + code);
  const ps = m1.j.players as { name: string; role: string }[];
  assert.deepStrictEqual([ps.length, ps[0].name, ps[0].role, m1.j.hostPresent], [1, 'Alice', 'host', true], 'the player is listed, the host is present: ' + JSON.stringify(m1.j));
  assert.ok(JSON.stringify(m1.j).indexOf('jr_a') < 0 && JSON.stringify(m1.j).indexOf('resume') < 0, 'no client id or token in the answer');

  // 3. close-empty: needs the creator token, refuses a session with a member, works once it is empty
  assert.strictEqual((await call('POST', '/v1/session/close-empty', { sessionId: sid, creatorToken: 'nope' })).status, 403, 'a wrong creator token is refused');
  assert.strictEqual((await call('POST', '/v1/session/close-empty', { sessionId: sid, creatorToken: String(c1.j.creatorToken) })).j.error, 'not-empty', 'never closes a session with a live member');
  ws.close();
  await sleep(300);
  const ce = await call('POST', '/v1/session/close-empty', { sessionId: sid, creatorToken: String(c1.j.creatorToken) });
  assert.strictEqual(ce.j.ok, true, 'an empty session is closed by its creator: ' + JSON.stringify(ce.j));
  assert.strictEqual((await call('GET', '/v1/session/members?code=' + code)).j.error, 'unknown-session', 'and is gone');

  // 4. one-shot tickets stand in for the password
  const c2 = await call('POST', '/v1/session', { settings: { visibility: 'public', world: 'Stratis', password: 'secret' } });
  const sid2 = String(c2.j.sessionId);
  assert.strictEqual((await call('POST', '/v1/ticket', {})).status, 400, 'a ticket needs a password');
  const t1 = await call('POST', '/v1/ticket', { password: 'secret' });
  assert.ok(/^tkt_[0-9a-f]{24}$/.test(String(t1.j.ticket)), 'a ticket looks like tkt_<24 hex>: ' + JSON.stringify(t1.j));
  assert.ok(JSON.stringify(t1.j).indexOf('secret') < 0, 'and never echoes the password');
  const w1 = new WsClient();
  await w1.connect(port);
  w1.send(joinFrame({ sessionId: sid2, clientId: 'jr_b', password: t1.j.ticket, world: 'Stratis' }));
  assert.strictEqual((await w1.nextKind('session.state')).sessionId, sid2, 'a ticket opens the password-protected session');
  w1.close();
  await sleep(150);
  const w2 = new WsClient();
  await w2.connect(port);
  w2.send(joinFrame({ sessionId: sid2, clientId: 'jr_c', password: t1.j.ticket, world: 'Stratis' }));
  assert.strictEqual((await w2.nextKind('error')).code, 'wrong-password', 'a ticket works once');
  w2.close();
  assert.strictEqual((await call('POST', '/v1/join', { sessionId: sid2, password: String(t1.j.ticket) })).j.error, 'wrong-password', 'also over HTTP, a spent ticket is a wrong password');
  const t2 = await call('POST', '/v1/ticket', { password: 'secret' });
  assert.strictEqual((await call('POST', '/v1/join', { sessionId: sid2, password: String(t2.j.ticket) })).j.ok, true, 'a fresh ticket opens the HTTP join');
  assert.strictEqual((await call('POST', '/v1/join', { sessionId: sid2, password: 'tkt_000000000000000000000000' })).j.error, 'wrong-password', 'an invented ticket is a wrong password');
  // hosting through a ticket stores the REAL password
  const t3 = await call('POST', '/v1/ticket', { password: 'hostpw' });
  const hw = new WsClient();
  await hw.connect(port);
  hw.send(joinFrame({ kind: 'session.create', sessionId: 'sess_jr_host1', clientId: 'jr_h', settings: { password: t3.j.ticket, world: 'Altis' } }));
  await hw.nextKind('session.created');
  assert.strictEqual((await call('POST', '/v1/join', { sessionId: 'sess_jr_host1', password: 'hostpw' })).j.ok, true, 'a session created with a ticket is protected by the real password');
  hw.close();
  await srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
  done.push('journey: join/create answers carry world+requiredMods+hostPresent, members list (names only, private by code), close-empty by creator token, one-shot password tickets');
}

async function test(port: number): Promise<string> {
  const done: string[] = [];
  await k1Lobby(port, done);
  await k2Content(port, done);
  await k3Presence(port, done);
  await k7Live(port, done);
  await kReqId(port, done);
  await k4Activity(port, done);
  await k4History(port, done);
  await k5Branches(port, done);
  await k5Snapshots(port, done);
  await adminRoutes(done);
  await persistence(done);
  await k7NotPersisted(done);
  await kLauncherHostJoinById(done);
  await kJourney(done);
  return 'functional server: ' + done.join(' | ');
}

module.exports = { test };
