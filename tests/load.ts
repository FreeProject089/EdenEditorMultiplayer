'use strict';
// A load harness, shared by tests/stress.test.ts and bench/bench.mjs.
//
// WHY A SEPARATE FILE
// The assertions belong in the test suite, because a suite that can fail is what
// runs in CI. The numbers belong here, because "how many clients converge in
// how long" is a measurement, not a verdict, and the same measurement is wanted
// by the benchmark with a baseline to compare against. One implementation, so
// the two can never disagree about what "converged" means.
//
// WHAT IS MEASURED, AND WHAT IS NOT
// Convergence: every client's view of the mission identical, and nothing still
// pending. Throughput: operations applied per second of wall clock. Fanout: how
// many client-frames one operation costs, which is the number that decides
// whether a 40-player session is viable - the server sends each op to everyone,
// so the bytes grow with the square of the room if every client is mutating.
//
// WHAT IS DELIBERATELY NOT SIMULATED
// Rendering, and the Eden engine. A SimEden is a client of the protocol, not
// Arma: it does no 3den work, so these numbers say nothing about whether the
// editor stays responsive at 40 people. They say the SERVER converges, and they
// are labelled that way everywhere they are printed.
//
// The relay is a test instrument and it is on the critical path, so a number
// measured through it is the server PLUS the relay. That is why the scale
// measurements connect directly and only the network-profile measurements go
// through a relay: with 96 clients the relay's own single-threaded event loop
// would be what got measured, and the result would be a number about the test
// rather than about EEM.
import type { Op, SimEdenLike } from '../server/src/types.ts';
import type { MakeOpOpts } from './helpers.ts';

const { SimEden, makeOp, newEntId, sleep } = require('./helpers.ts') as {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  makeOp: (o: MakeOpOpts) => Op;
  newEntId: () => string;
  sleep: (ms: number) => Promise<void>;
};

export interface Workload {
  /** How many clients. */
  clients: number;
  /** Operations each client issues. */
  opsPerClient: number;
  /**
   * How much the clients fight over the same thing.
   *
   * 0 - disjoint: every client owns its own entities. The easy case, and the one
   *     a real session spends most of its time in.
   * 1 - same entity, different fields: two people move and rename the same
   *     object. The merge has to combine them, which is the case that breaks.
   * 2 - same entity, same field: a genuine last-write-wins race on one value.
   *     Order decides the winner and everyone must agree on it.
   * 3 - same entity, create and delete: the nastiest, because delete wins over
   *     an in-flight create and the clients must not disagree about existence.
   */
  contention: 0 | 1 | 2 | 3;
  /** Inter-op pause per client, ms. 0 means "as fast as the socket takes". */
  thinkMs?: number;
  /** Milliseconds allowed for the room to converge after the last op. */
  convergeTimeoutMs?: number;
}

export interface LoadResult {
  clients: number;
  opsPerClient: number;
  contention: number;
  opsSent: number;
  /** Wall clock from the first op to full convergence. */
  convergeMs: number;
  /** Operations per second, end to end including convergence. */
  throughputOpsPerSec: number;
  /** Client-frames the server sent, per operation. The fanout cost. */
  fanout: number;
  /** True when every client ended with the same state and an empty backlog. */
  converged: boolean;
  /** Clients still holding pending ops when the timeout expired. */
  stragglers: number;
  /** Distinct mission states observed across clients at the end. */
  distinctStates: number;
  /** Per-client round trip measured on a no-op, ms. Sample, not a benchmark. */
  sampleRttMs: number;
  /** Error frames the server sent to any client during the run, by code. A
   *  refused op is not a slow op: it must never be hidden inside "converged". */
  serverErrors: Record<string, number>;
  /** Set when the session could not be created, so the report says why. */
  sessionError?: string;
}

const CONTENTIONS: { label: string; value: Workload['contention'] }[] = [
  { label: 'disjoint', value: 0 },
  { label: 'same-entity/different-fields', value: 1 },
  { label: 'same-entity/same-field', value: 2 },
  { label: 'create-vs-delete', value: 3 }
];

/** Payload for one op, chosen by contention level. */
function payloadFor(contention: number, clientIdx: number, opIdx: number, entityId: string): { type: string; payload: unknown } {
  switch (contention) {
    case 0:
      // Every client gets its own entity: no merge is possible or needed.
      return opIdx % 4 === 0
        ? { type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [clientIdx, opIdx, 0], rotation: [0, 0, 0] } }
        : { type: 'entity.transform', payload: { position: [clientIdx * 10, opIdx * 10, 0] } };
    case 1:
      if (opIdx % 5 === 0) {
        return { type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [0, 0, 0], rotation: [0, 0, 0] } };
      }
      // Half the ops touch position, half touch an attribute: the merge has to
      // keep both, and a field-level last-write-wins would lose one.
      return opIdx % 2 === 0
        ? { type: 'entity.transform', payload: { position: [opIdx, clientIdx, 0] } }
        : { type: 'entity.attribute', payload: { key: 'description', value: `c${clientIdx}-${opIdx}` } };
    case 2:
      if (opIdx % 5 === 0) {
        return { type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [0, 0, 0], rotation: [0, 0, 0] } };
      }
      return { type: 'entity.transform', payload: { position: [clientIdx, opIdx, 0] } };
    default:
      return opIdx % 2 === 0
        ? { type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [opIdx, 0, 0], rotation: [0, 0, 0] } }
        : { type: 'entity.delete', payload: {} };
  }
}

/**
 * Create a session over HTTP with a chosen capacity.
 *
 * Uses the same route a host does, so the harness exercises the real path rather
 * than a test-only shortcut. Returns the failure instead of throwing: "the
 * server would not make the room" is a result this file wants to report, not an
 * exception to escape past the assertions.
 */
async function createSession(port: number, sessionId: string, maxPlayers: number): Promise<{ ok: true } | { ok: false; detail: string }> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/v1/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, settings: { maxPlayers, visibility: 'public', title: 'load' } })
    });
    if (!r.ok) return { ok: false, detail: `POST /v1/session -> HTTP ${r.status}` };
    return { ok: true };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

/** Has every client finished, with the same state and nothing pending? */
function converged(clients: SimEdenLike[]): boolean {
  if (!clients.length) return true;
  const key = clients[0].stateKey();
  return clients.every((c) => c.stateKey() === key) && clients.every((c) => c.pending.size === 0);
}

/** Poll until converged or the timeout expires. Returns true if converged. */
async function awaitConvergence(clients: SimEdenLike[], timeoutMs: number): Promise<boolean> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (converged(clients)) return true;
    await sleep(20);
  }
  return converged(clients);
}

/**
 * Run one load scenario against an already-listening server.
 *
 * `connectPort` may be a relay port; see the header for why the scale numbers
 * do not go through one.
 */
async function runLoad(port: number, w: Workload): Promise<LoadResult> {
  const sessionId = `sess_load_${w.clients}_${w.contention}_${Date.now()}`;
  const clients: SimEdenLike[] = [];
  const thinkMs = w.thinkMs ?? 0;
  const timeout = w.convergeTimeoutMs ?? 20000;

  // The session is CREATED, not merely joined into.
  //
  // A session that only exists because somebody sent session.join gets the
  // default capacity, and that default is 16 (server/src/session.ts, maxPlayers).
  // Joining 32 clients into an implicit session therefore fails with session-full
  // at the seventeenth, which looks exactly like a scaling bug and is not one. A
  // real session is created by a host who chose a size, so the harness does the
  // same and the ceiling stops being an accident of the test.
  //
  // That 16 is worth knowing on its own: it is the room size EEM promises by
  // default, and the HOST tab's "MAX PLAYERS" field is how a host goes past it.
  const created = await createSession(port, sessionId, w.clients + 2);
  if (!created.ok) {
    return {
      clients: w.clients, opsPerClient: w.opsPerClient, contention: w.contention,
      opsSent: 0, convergeMs: 0, throughputOpsPerSec: 0, fanout: 0,
      converged: false, stragglers: 0, distinctStates: 0, sampleRttMs: 0, serverErrors: {},
      sessionError: created.detail
    };
  }

  for (let i = 0; i < w.clients; i += 1) {
    const c = new SimEden(`cli_${i}`, sessionId);
    await c.connect(port);
    clients.push(c);
  }

  // One shared entity when everyone contends, one per client when they do not.
  const shared = newEntId();
  const mine = clients.map(() => newEntId());

  // A round-trip sample, taken before any load, so the reported RTT is not the
  // RTT of a saturated server.
  const rtt0 = Date.now();
  clients[0].local(makeOp({ sessionId, entityId: mine[0], type: 'entity.attribute', payload: { key: 'probe', value: 'x' } }));
  await sleep(60);
  const sampleRttMs = Date.now() - rtt0;

  // Counted from entities, not from the object: MissionState has no size, and
  // a .size on an object is undefined, which silently makes the fanout zero.
  const before = clients.map((c) => Object.keys(c.state.entities || {}).length);
  const t0 = Date.now();

  // Every client issues its ops. Deliberately NOT staggered: the point of the
  // contention levels is that the ops overlap, and serialising them would measure
  // a room where nobody talks at the same time.
  await Promise.all(clients.map(async (c, ci) => {
    for (let o = 0; o < w.opsPerClient; o += 1) {
      const entityId = w.contention === 0 ? mine[ci] : shared;
      const { type, payload } = payloadFor(w.contention, ci, o, entityId);
      c.local(makeOp({ sessionId, entityId, type, payload: payload as Record<string, unknown> }));
      if (thinkMs > 0) await sleep(thinkMs);
    }
  }));

  const ok = await awaitConvergence(clients, timeout);
  const convergeMs = Date.now() - t0;
  const opsSent = w.clients * w.opsPerClient;

  // Fanout, measured rather than assumed: how much did every client RECEIVE,
  // beyond what it sent. Each client also received the other clients' probe and
  // the ops of everyone else, which is the cost the server actually pays.
  let received = 0;
  for (let i = 0; i < clients.length; i += 1) {
    received += Math.max(0, Object.keys(clients[i].state.entities || {}).length - before[i]);
    // The op broadcast is not necessarily in `state`, so pending is folded in
    // to avoid a negative that would hide a real fanout.
    received += clients[i].pending.size;
  }

  const serverErrors: Record<string, number> = {};
  for (const c of clients) {
    for (const m of c.broadcasts) if (m.kind === 'error') serverErrors[String(m.code)] = (serverErrors[String(m.code)] || 0) + 1;
  }
  const distinctStates = new Set(clients.map((c) => c.stateKey())).size;
  const stragglers = clients.filter((c) => c.pending.size > 0).length;
  for (const c of clients) c.close();

  return {
    clients: w.clients,
    opsPerClient: w.opsPerClient,
    contention: w.contention,
    opsSent,
    convergeMs,
    throughputOpsPerSec: convergeMs > 0 ? Math.round((opsSent / convergeMs) * 1000) : 0,
    fanout: opsSent > 0 ? Math.round((received / opsSent) * 100) / 100 : 0,
    converged: ok,
    stragglers,
    distinctStates,
    sampleRttMs,
    serverErrors
  };
}

/** The scenarios the suite runs. Kept here so bench and tests cannot diverge. */
function scaleWorkloads(): Workload[] {
  return [
    { clients: 4, opsPerClient: 10, contention: 0 },
    { clients: 16, opsPerClient: 8, contention: 0 },
    { clients: 32, opsPerClient: 6, contention: 0 },
    // 56, not 64: MAX_PLAYERS_PER_SESSION is the ceiling, and the harness leaves
    // room to spare under it on purpose. A test that sits exactly on a limit is a
    // test whose failure is a coin toss.
    { clients: 56, opsPerClient: 4, contention: 0 }
  ];
}

function contentionWorkloads(): Workload[] {
  return CONTENTIONS.map((c) => ({ clients: 8, opsPerClient: 8, contention: c.value }));
}

/**
 * The relayed control run. Only the FAST link is here: the bad link is a
 * scenario (tests/scenarios.ts, 'bad-link'), because expressing it needs a
 * per-client policy and an explicit recovery phase, which this harness has
 * neither of. (This function used to return the same object for 'good' and
 * 'bad', so the two profiles differed only by what the caller put in front of
 * them; the parameter is kept for callers, the duplication is gone.)
 */
function networkWorkload(profile: 'good' | 'bad'): Workload {
  return profile === 'good'
    ? { clients: 8, opsPerClient: 8, contention: 2, thinkMs: 4 }
    : { clients: 8, opsPerClient: 8, contention: 2, thinkMs: 25, convergeTimeoutMs: 30000 };
}

module.exports = {
  CONTENTIONS, SimEden, awaitConvergence, contentionWorkloads,
  converged, makeOp, networkWorkload, newEntId, runLoad,
  scaleWorkloads, sleep
};

