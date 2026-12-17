'use strict';
// Multi-client scenario engine: N simulated Eden clients, each on its own network link
// and tier (PROFILES in relay.ts, mixed freely, unlike load.ts), edit one session against
// the real server. verdict() asserts convergence on the server's digest, no lost op, no
// duplicate op, and settling within budgetMs. Server convergence only, not Eden rendering.
//
// The relay drops frames synthetically (TCP never does) to model the extension poll. With
// `repair`, the harness plays EEM_fnc_netPollTick after recovery: it resubmits unacked ops
// (idempotent by operationId) and asks for the tail with sync.request. A scenario that
// needs repair and does not get it fails; a stall is never hidden behind a longer timeout.
import type { MissionState, Op, SimEdenLike, WsClientLike, WsMessage } from './lib/types.ts';
import type { MakeOpOpts } from './helpers.ts';

/** Mirrors tests/relay.ts FaultPolicy. */
interface FaultPolicy {
  delayMs?: number; jitterMs?: number; dupEvery?: number; dropEvery?: number;
  dropKinds?: string[]; lossPct?: number; dupPct?: number; reorderPct?: number;
  reorderMs?: number; bandwidthKBps?: number;
}
interface Tier { up: FaultPolicy; down: FaultPolicy }
/** A profile name (see PROFILES) or an inline tier. 'lan' = no relay at all. */
type TierSpec = string | Tier;

interface RelayLike {
  listen(targetPort: number): Promise<number>;
  stop(): Promise<void>;
  cut(): void;
  setPolicy(up: FaultPolicy, down: FaultPolicy): void;
  stats: { frames: number; dropped: number; duplicated: number; overtakes: number; bytes: number; cuts: number };
}

const { SimEden, WsClient, makeOp, newEntId, sleep } = require('./helpers.ts') as {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  WsClient: new () => SimEdenLike['ws'];
  makeOp(o: MakeOpOpts): Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
};
const { WsRelay, PROFILES, mulberry32 } = require('./relay.ts') as {
  WsRelay: new (up: FaultPolicy, down: FaultPolicy, opts?: { seed?: number }) => RelayLike;
  PROFILES: Record<string, Tier | null>;
  mulberry32(seed: number): () => number;
};
const { applyOpToState, emptyMissionState } = require('./lib/model.ts') as {
  applyOpToState(state: MissionState, op: Op): MissionState;
  emptyMissionState(): MissionState;
};

export interface ScenarioSpec {
  name: string;
  /** One entry per client. */
  tiers: TierSpec[];
  opsPerClient: number;
  /** Mean pause between a client's ops (randomised 0.5x..1.5x), ms. */
  thinkMs: number;
  /**
   * disjoint          each client edits its own entity
   * shared            everybody transforms/annotates one entity (LWW race)
   * delete-vs-modify  one client deletes the shared entity while the others keep
   *                   modifying it
   * create-delete     create and delete of the same entity racing
   */
  workload: 'disjoint' | 'shared' | 'delete-vs-modify' | 'create-delete';
  seed: number;
  /** Cut these clients' links repeatedly during the drive phase. */
  flap?: { clients: number[]; everyMs: number; downMs: number };
  /** After the drive phase: links recover and the harness repairs (see header). */
  repair: boolean;
  /** Milliseconds allowed for convergence after the last op. */
  timeoutMs: number;
  /** Total wall-clock bound (drive + convergence) that the verdict asserts. */
  budgetMs: number;
}

export interface ScenarioResult {
  name: string;
  clients: number;
  opsSent: number;
  ok: boolean;
  failures: string[];
  driveMs: number;
  /** First op to full convergence. */
  convergeMs: number;
  /** Recovery start to full convergence (0 when no repair phase). */
  recoveryMs: number;
  opsPerSec: number;
  applyP50Ms: number; applyP95Ms: number; applyP99Ms: number;
  commitP50Ms: number; commitP95Ms: number; commitP99Ms: number;
  bytesIn: number; bytesOut: number;
  serverOps: number; lostOps: number; duplicateOpsOnServer: number; duplicateApplies: number;
  distinctStates: number; digestMismatch: number; stragglers: number;
  reconnects: number; resyncs: number; resubmitted: number;
  /** error frames the server sent, by code (e.g. "op-bad-attrs": 3). */
  serverErrors: Record<string, number>;
  relayDropped: number; relayDuplicated: number; relayOvertakes: number; relayCuts: number;
}

/** Server handle the scenarios need: a port and, per session, the server's op log as an observer sees it
 *  (`base`: the snapshot the server answered the observer's join with, if any; `ops`: every op after it). */
export interface ScenarioEnv {
  port: number;
  sessions: { get(id: string): { ops: Op[]; base?: MissionState; ready?: Promise<void> } | undefined };
}

interface Internals {
  _apply(op: Op): void;
  ws: { send(o: WsMessage): void; _onData(c: Buffer): void; socket: { destroy(): void } };
}

interface Node {
  idx: number;
  id: string;
  eden: SimEdenLike;
  tier: Tier | null;
  relay: RelayLike | null;
  port: number;
  sent: Op[];
  acked: Set<string>;
  ackScan: number;
  errors: Map<string, number>;
  applyAt: Map<string, number>;
  applyCount: Map<string, number>;
  bytesIn: number;
  bytesOut: number;
  dupApplies: number;
  reconnects: number;
  resyncs: number;
  resubmitted: number;
  /** True from the moment a cold rejoin starts until session.state is handled. */
  joining: boolean;
}

const LOSSLESS: FaultPolicy = {};

function resolveTier(t: TierSpec): Tier | null {
  if (typeof t === 'string') {
    if (!(t in PROFILES)) throw new Error(`unknown tier "${t}" (known: ${Object.keys(PROFILES).join(', ')})`);
    return PROFILES[t];
  }
  return t;
}

/** The same tier with everything that loses, duplicates or reorders removed:
 *  latency and bandwidth stay (a recovered link is still a slow link). */
function recovered(p: FaultPolicy): FaultPolicy {
  const q: FaultPolicy = Object.assign({}, p);
  delete q.lossPct; delete q.dupPct; delete q.reorderPct; delete q.reorderMs;
  delete q.dropEvery; delete q.dupEvery; delete q.dropKinds;
  return q;
}

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}

function pickOp(spec: ScenarioSpec, ci: number, oi: number, rng: () => number, mine: string, shared: string): { entityId: string; type: string; payload: Record<string, unknown> } {
  const shape = (entityId: string): { entityId: string; type: string; payload: Record<string, unknown> } => {
    const r = rng();
    if (r < 0.5) return { entityId, type: 'entity.transform', payload: { position: [ci * 10 + oi, oi, 0] } };
    return { entityId, type: 'entity.attribute', payload: { key: 'description', value: `c${ci}-${oi}` } };
  };
  const create = (entityId: string): { entityId: string; type: string; payload: Record<string, unknown> } =>
    ({ entityId, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [ci, oi, 0], rotation: [0, 0, 0] } });
  switch (spec.workload) {
    case 'disjoint':
      return oi === 0 ? create(mine) : shape(mine);
    case 'shared':
      return oi === 0 ? create(shared) : shape(shared);
    case 'delete-vs-modify':
      // Client 1 deletes on its 3rd op; everyone else keeps modifying.
      if (ci === 1 && oi === 2) return { entityId: shared, type: 'entity.delete', payload: {} };
      return oi === 0 && ci === 0 ? create(shared) : shape(shared);
    default:
      return oi % 2 === 0 ? create(shared) : { entityId: shared, type: 'entity.delete', payload: {} };
  }
}

async function createSession(port: number, sessionId: string, maxPlayers: number): Promise<string | null> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/v1/session`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, settings: { maxPlayers, visibility: 'public', title: 'scenario' } })
    });
    if (!r.ok) return `POST /v1/session -> HTTP ${r.status}`;
    return null;
  } catch (e) { return e instanceof Error ? e.message : String(e); }
}

/** Count bytes on this client's current WebSocket and pre-arm it. */
function armWs(n: Node): void {
  const ws = n.eden.ws as unknown as Internals['ws'];
  const origData = ws._onData.bind(ws);
  ws._onData = (c: Buffer): void => { n.bytesIn += c.length; origData(c); };
  const origSend = ws.send.bind(ws);
  ws.send = (o: WsMessage): void => {
    // An op.submit on a socket that has not finished session.join is refused by
    // the server ("not-joined"): a real client queues, it does not send. The op
    // stays unacked and resubmitUnacked() sends it once the join is done.
    if (n.joining && o.kind === 'op.submit') return;
    try { n.bytesOut += Buffer.byteLength(JSON.stringify(o), 'utf8') + 6; origSend(o); } catch (_) { /* socket gone: the op stays unacked */ }
  };
}

function armEden(n: Node): void {
  const e = n.eden as unknown as Internals;
  const orig = e._apply.bind(e);
  e._apply = (op: Op): void => {
    orig(op);
    // First application only: a cold rejoin re-applies history, and that is not
    // the latency of the op.
    if (!n.applyAt.has(op.operationId)) n.applyAt.set(op.operationId, Date.now());
    n.applyCount.set(op.operationId, (n.applyCount.get(op.operationId) || 0) + 1);
  };
}

/** Fold this node's received op.ack frames into `acked`. */
function scanAcks(n: Node): void {
  const b = n.eden.broadcasts;
  for (; n.ackScan < b.length; n.ackScan += 1) {
    const m = b[n.ackScan];
    if (m.kind === 'op.ack' && typeof m.operationId === 'string') n.acked.add(m.operationId);
    // A server refusal is never silent here: an op the server rejects is not
    // "lost", it is a harness or product defect and is reported with its code.
    else if (m.kind === 'error') n.errors.set(String(m.code), (n.errors.get(String(m.code)) || 0) + 1);
  }
}

function resubmitUnacked(n: Node): void {
  scanAcks(n);
  const ws = n.eden.ws as unknown as Internals['ws'];
  for (const op of n.sent) {
    if (n.acked.has(op.operationId)) continue;
    n.resubmitted += 1;
    ws.send({ v: 1, kind: 'op.submit', op });
  }
}

/** (Re)connect a node from scratch: fresh client state, since=0. A real client does
 *  this after a long gap, and SimEden's warm reconnect does not reset its gap-buffer
 *  watermark. */
async function coldConnect(n: Node): Promise<void> {
  const e = n.eden as unknown as SimEdenLike & { _pump: boolean; _onOp(op: Op): void };
  e.ws = new WsClient();
  e.state = emptyMissionState();
  e.lastApplied = 0; e.lastSeq = 0;
  e.pending.clear(); e.seen.clear();
  // A new connection epoch: history is legitimately re-applied after a cold
  // rejoin, so the duplicate-apply count restarts.
  for (const [id, c] of n.applyCount) if (c > 1) n.dupApplies += c - 1;
  n.applyCount.clear();
  e._pump = true;
  armWs(n);
  // Joining over a lossy link would just test the join timeout, which is not the
  // subject: join cleanly, then let the link misbehave.
  if (n.relay && n.tier) n.relay.setPolicy(recovered(n.tier.up), recovered(n.tier.down));
  n.joining = true;
  try { await n.eden.connect(n.port, 0); } finally { n.joining = false; }
  // Main-branch-only workloads: seq == revision, so after a snapshot bootstrap
  // the watermark is the applied revision.
  e.lastSeq = Math.max(e.lastSeq, e.lastApplied);
  // SimEden.connect starts its pump before this line, while lastSeq may still be 0:
  // a live op already in the inbox is then parked as a gap and nothing would drain it.
  // A real client re-checks its gap buffer on every frame; re-feed the parked ops once here.
  if (e.pending.size > 0) {
    const parked = [...e.pending.values()].sort((a, b) => (typeof a.seq === 'number' ? a.seq : a.revision) - (typeof b.seq === 'number' ? b.seq : b.revision));
    e.pending.clear();
    for (const op of parked) { e.seen.delete(op.operationId); e._onOp(op); }
  }
  if (n.relay && n.tier) n.relay.setPolicy(n.tier.up, n.tier.down);
}

/** Replay the server's own log into the state every client must end up with. */
function serverDigest(ops: Op[], base?: MissionState): string {
  const ref = new SimEden('ref', 'ref');
  ref.state = base ? JSON.parse(JSON.stringify(base)) : emptyMissionState();
  const ordered = ops.slice().sort((a, b) => a.revision - b.revision);
  for (const op of ordered) applyOpToState(ref.state, op);
  return ref.stateKey();
}

async function runScenario(env: ScenarioEnv, spec: ScenarioSpec): Promise<ScenarioResult> {
  const failures: string[] = [];
  const sessionId = `sess_sc_${spec.name.replace(/[^a-z0-9]+/gi, '_')}_${Date.now().toString(36)}`;
  const n = spec.tiers.length;
  const rng = mulberry32(spec.seed);
  const sentAt = new Map<string, number>();
  const zero: ScenarioResult = {
    name: spec.name, clients: n, opsSent: 0, ok: false, failures, driveMs: 0, convergeMs: 0, recoveryMs: 0, opsPerSec: 0,
    applyP50Ms: 0, applyP95Ms: 0, applyP99Ms: 0, commitP50Ms: 0, commitP95Ms: 0, commitP99Ms: 0,
    bytesIn: 0, bytesOut: 0, serverOps: 0, lostOps: 0, duplicateOpsOnServer: 0, duplicateApplies: 0,
    distinctStates: 0, digestMismatch: 0, stragglers: 0, reconnects: 0, resyncs: 0, resubmitted: 0, serverErrors: {},
    relayDropped: 0, relayDuplicated: 0, relayOvertakes: 0, relayCuts: 0
  };

  const err = await createSession(env.port, sessionId, n + 4);
  if (err) { failures.push('session: ' + err); return zero; }

  const nodes: Node[] = [];
  const relays: RelayLike[] = [];
  try {
    // ---- connect: every client on its own link -----------------------------
    for (let i = 0; i < n; i += 1) {
      const tier = resolveTier(spec.tiers[i]);
      const eden = new SimEden(`cli_${i}`, sessionId);
      const node: Node = {
        idx: i, id: `cli_${i}`, eden, tier, relay: null, port: env.port, sent: [], acked: new Set(), ackScan: 0, errors: new Map(),
        applyAt: new Map(), applyCount: new Map(), bytesIn: 0, bytesOut: 0, dupApplies: 0, reconnects: 0, resyncs: 0, resubmitted: 0, joining: false
      };
      if (tier) {
        const r = new WsRelay(recovered(tier.up), recovered(tier.down), { seed: spec.seed * 7919 + i });
        node.port = await r.listen(env.port);
        node.relay = r; relays.push(r);
      }
      armEden(node);
      armWs(node);
      try { await eden.connect(node.port, 0); }
      catch (e) { failures.push(`client ${i} could not join: ${e instanceof Error ? e.message : e}`); return finish(); }
      nodes.push(node);
    }
    for (const nd of nodes) if (nd.relay && nd.tier) nd.relay.setPolicy(nd.tier.up, nd.tier.down);
    // The observer joins before the first op, so it sees every op the server commits, by id.
    const watch = env.sessions.get(sessionId);
    if (watch && watch.ready) await watch.ready;

    // ---- drive --------------------------------------------------------------
    const shared = newEntId();
    const mine = nodes.map(() => newEntId());
    let driving = true;
    const t0 = Date.now();

    const flappers: Promise<void>[] = [];
    if (spec.flap) {
      for (const ci of spec.flap.clients) {
        const nd = nodes[ci];
        if (!nd || !nd.relay) continue;
        flappers.push((async (): Promise<void> => {
          const fr = mulberry32(spec.seed * 31 + ci);
          while (driving) {
            await sleep(Math.round(spec.flap!.everyMs * (0.5 + fr())));
            if (!driving) break;
            nd.relay!.cut();
            await sleep(spec.flap!.downMs);
            nd.reconnects += 1;
            try { await coldConnect(nd); resubmitUnacked(nd); } catch (_) { /* the repair phase reconnects again */ }
          }
        })());
      }
    }

    await Promise.all(nodes.map(async (nd, ci) => {
      const cr = mulberry32(spec.seed * 104729 + ci);
      for (let o = 0; o < spec.opsPerClient; o += 1) {
        const p = pickOp(spec, ci, o, cr, mine[ci], shared);
        const op = makeOp({ sessionId, entityId: p.entityId, type: p.type, payload: p.payload });
        // local() stamps clientId/sessionId/baseRevision and mutates `op`, so the
        // same object is what a later resubmit sends.
        sentAt.set(op.operationId, Date.now());
        nd.sent.push(op);
        try { nd.eden.local(op); } catch (_) { /* link down: unacked, resubmitted later */ }
        if (spec.thinkMs > 0) await sleep(Math.max(1, Math.round(spec.thinkMs * (0.5 + cr()))));
      }
    }));
    driving = false;
    await Promise.all(flappers);
    const driveMs = Date.now() - t0;

    // ---- converge (and repair) ---------------------------------------------
    let recoveryStart = 0;
    if (spec.repair) {
      recoveryStart = Date.now();
      for (const nd of nodes) if (nd.relay && nd.tier) nd.relay.setPolicy(recovered(nd.tier.up), recovered(nd.tier.down));
    }
    const session = env.sessions.get(sessionId);
    if (!session) { failures.push('session vanished'); return finish(); }
    const deadline = t0 + Math.max(driveMs, 0) + spec.timeoutMs;
    let lastLen = -1; let serverKey = '';
    const settled = (): boolean => {
      if (session.ops.length !== lastLen) { lastLen = session.ops.length; serverKey = serverDigest(session.ops, session.base); }
      const have = new Set(session.ops.map((o) => o.operationId));
      for (const nd of nodes) for (const op of nd.sent) if (!have.has(op.operationId)) return false;
      for (const nd of nodes) if (nd.eden.pending.size > 0 || nd.eden.stateKey() !== serverKey) return false;
      return true;
    };
    let nextRepair = Date.now() + 150;
    let ok = settled();
    while (!ok && Date.now() < deadline) {
      await sleep(25);
      if (spec.repair && Date.now() >= nextRepair) {
        nextRepair = Date.now() + 250;
        for (const nd of nodes) {
          // A link that is still cut (or a socket the peer closed) is
          // re-established first, exactly as a client's reconnect loop would.
          const sock = (nd.eden.ws as unknown as { socket: { destroyed?: boolean } | null }).socket;
          if (!sock || sock.destroyed) {
            nd.reconnects += 1;
            try { await coldConnect(nd); } catch (_) { continue; }
          }
          resubmitUnacked(nd);
          // The poll: ask for whatever this client is missing.
          (nd.eden.ws as unknown as Internals['ws']).send({ v: 1, kind: 'sync.request', sessionId, since: nd.eden.lastApplied });
          const b = nd.eden.broadcasts;
          const i = b.findIndex((m) => m.kind === 'resync.required');
          if (i >= 0) {
            b.splice(0, b.length);
            nd.ackScan = 0;
            nd.eden.ws.close();
            nd.resyncs += 1;
            try { await coldConnect(nd); resubmitUnacked(nd); } catch (_) { /* next tick */ }
          }
          // The broadcast list only feeds ack scanning here: keep it bounded.
          scanAcks(nd);
          if (nd.eden.broadcasts.length > 2000) { nd.eden.broadcasts.splice(0, 1000); nd.ackScan = Math.max(0, nd.ackScan - 1000); }
        }
      }
      ok = settled();
    }
    const convergeMs = Date.now() - t0;
    return finish(driveMs, convergeMs, recoveryStart ? Date.now() - recoveryStart : 0, ok);
  } finally {
    for (const nd of nodes) { try { nd.eden.close(); } catch (_) {} }
    for (const r of relays) { try { await r.stop(); } catch (_) {} }
  }

  /** Verdict and metrics. Runs once, on every exit path. */
  function finish(driveMs?: number, convergeMs?: number, recoveryMs?: number, settledOk?: boolean): ScenarioResult {
    const res: ScenarioResult = Object.assign({}, zero, { failures });
    if (convergeMs === undefined) return res;
    const session = env.sessions.get(sessionId);
    const serverOps = session ? session.ops : [];
    const key = serverDigest(serverOps, session && session.base);
    const ids = serverOps.map((o) => o.operationId);
    const have = new Set(ids);
    const allSent = ([] as Op[]).concat(...nodes.map((x) => x.sent));
    const applyMs: number[] = []; const commitMs: number[] = [];
    let dupApplies = 0; let mism = 0;
    for (const nd of nodes) {
      if (nd.eden.stateKey() !== key) mism += 1;
      dupApplies += nd.dupApplies;
      for (const c of nd.applyCount.values()) if (c > 1) dupApplies += c - 1;
      for (const [id, t] of nd.applyAt) {
        const s = sentAt.get(id);
        if (s === undefined) continue;
        const own = nd.sent.some((o) => o.operationId === id);
        (own ? commitMs : applyMs).push(t - s);
      }
    }
    applyMs.sort((a, b) => a - b); commitMs.sort((a, b) => a - b);
    const lost = allSent.filter((o) => !have.has(o.operationId)).length;
    const dupServer = ids.length - have.size;
    let rs = { dropped: 0, duplicated: 0, overtakes: 0, cuts: 0 };
    for (const r of relays) {
      rs = { dropped: rs.dropped + r.stats.dropped, duplicated: rs.duplicated + r.stats.duplicated, overtakes: rs.overtakes + r.stats.overtakes, cuts: rs.cuts + r.stats.cuts };
    }
    Object.assign(res, {
      opsSent: allSent.length, driveMs: driveMs || 0, convergeMs, recoveryMs: recoveryMs || 0,
      opsPerSec: convergeMs > 0 ? Math.round((have.size / convergeMs) * 1000) : 0,
      applyP50Ms: pct(applyMs, 50), applyP95Ms: pct(applyMs, 95), applyP99Ms: pct(applyMs, 99),
      commitP50Ms: pct(commitMs, 50), commitP95Ms: pct(commitMs, 95), commitP99Ms: pct(commitMs, 99),
      bytesIn: nodes.reduce((a, x) => a + x.bytesIn, 0), bytesOut: nodes.reduce((a, x) => a + x.bytesOut, 0),
      serverOps: serverOps.length, lostOps: lost, duplicateOpsOnServer: dupServer, duplicateApplies: dupApplies,
      distinctStates: new Set(nodes.map((x) => x.eden.stateKey())).size, digestMismatch: mism,
      stragglers: nodes.filter((x) => x.eden.pending.size > 0).length,
      reconnects: nodes.reduce((a, x) => a + x.reconnects, 0), resyncs: nodes.reduce((a, x) => a + x.resyncs, 0),
      resubmitted: nodes.reduce((a, x) => a + x.resubmitted, 0),
      relayDropped: rs.dropped, relayDuplicated: rs.duplicated, relayOvertakes: rs.overtakes, relayCuts: rs.cuts
    });
    for (const nd of nodes) { scanAcks(nd); for (const [c, k] of nd.errors) res.serverErrors[c] = (res.serverErrors[c] || 0) + k; }
    const errTotal = Object.keys(res.serverErrors).reduce((a, k) => a + res.serverErrors[k], 0);
    if (errTotal) failures.push('server refused ops: ' + JSON.stringify(res.serverErrors));
    if (!settledOk) {
      // Per-client evidence, so a stall is diagnosable from the failure text alone.
      const head = serverOps.reduce((a, o) => Math.max(a, o.revision), 0);
      const who = nodes.map((x) => {
        const sock = (x.eden.ws as unknown as { socket: { destroyed?: boolean } | null }).socket;
        return `#${x.idx}[applied=${x.eden.lastApplied} seq=${x.eden.lastSeq} pending=${[...x.eden.pending.keys()].join(',') || '-'} ${sock && !sock.destroyed ? 'up' : 'down'}${x.eden.stateKey() !== key ? ' DIFF' : ''}]`;
      }).join(' ');
      failures.push(`stall detail: server head=${head} ops=${serverOps.length}; ${who}`);
    }
    if (!settledOk) failures.push(`did not converge in ${convergeMs}ms (${res.stragglers} client(s) with a backlog, ${res.digestMismatch} differ from the server digest, ${lost} op(s) missing on the server)`);
    if (res.digestMismatch) failures.push(`${res.digestMismatch} client(s) end with a state different from the server's`);
    if (lost) failures.push(`${lost} op(s) sent by a client are missing from the server log`);
    if (dupServer) failures.push(`${dupServer} duplicate operationId(s) in the server log`);
    if (dupApplies) failures.push(`${dupApplies} op(s) applied twice by a client`);
    if (convergeMs > spec.budgetMs) failures.push(`converged in ${convergeMs}ms, budget ${spec.budgetMs}ms`);
    res.ok = failures.length === 0;
    return res;
  }
}

/**
 * The named scenarios. `quick` is the size the fast suite runs; `full` is what
 * the benchmark and the slow suite run: same shapes, different room sizes.
 */
function buildScenarios(size: 'quick' | 'full'): ScenarioSpec[] {
  const q = size === 'quick';
  const rep = <T>(x: T, k: number): T[] => Array.from({ length: k }, () => x);
  const awfulish: Tier = { up: { delayMs: 300, jitterMs: 100, lossPct: 5 }, down: { delayMs: 300, jitterMs: 100, lossPct: 5 } };
  return [
    {
      name: 'many-users-good', tiers: rep('lan', q ? 16 : 50), opsPerClient: q ? 4 : 6, thinkMs: q ? 15 : 25,
      workload: 'disjoint', seed: 11, repair: false, timeoutMs: 15000, budgetMs: q ? 8000 : 20000
    },
    {
      name: 'bad-link', tiers: rep(awfulish, q ? 3 : 4), opsPerClient: q ? 6 : 10, thinkMs: 60,
      workload: 'shared', seed: 22, repair: true, timeoutMs: 20000, budgetMs: 25000
    },
    {
      name: 'mixed',
      tiers: (q ? ['good', 'good', 'avg', 'avg', 'bad', 'awful'] : ['lan', 'lan', 'lan', 'good', 'good', 'good', 'avg', 'avg', 'avg', 'bad', 'bad', 'awful']) as TierSpec[],
      opsPerClient: q ? 5 : 8, thinkMs: 40, workload: 'shared', seed: 33, repair: true, timeoutMs: 25000, budgetMs: 30000
    },
    {
      name: 'flappy', tiers: rep('good', q ? 4 : 6), opsPerClient: q ? 8 : 14, thinkMs: 40,
      workload: 'disjoint', seed: 44, flap: { clients: q ? [0, 1] : [0, 1, 2, 3], everyMs: 250, downMs: 80 },
      repair: true, timeoutMs: 20000, budgetMs: 25000
    }
  ];
}

/** Start the server under test (tests/server_target.ts) and hand back what scenarios need. The server's
 *  log is read by an observer: a plain member on a loopback socket with no relay in between, joined from
 *  revision 0, that records every op the server commits (the join's catch-up, then each op.broadcast). */
async function startEnv(dataDir?: string): Promise<ScenarioEnv & { close(): Promise<void> }> {
  const target = require('./server_target.ts') as { startServer(o: Record<string, unknown>): Promise<{ port: number; close(): Promise<void> }> };
  const fs = require('fs') as typeof import('fs');
  const dir = dataDir || fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'eem-scn-'));
  const srv = await target.startServer({ dataDir: dir, maxConnectionsPerIp: 1000000 });
  type Log = { ops: Op[]; base?: MissionState; ws: WsClientLike; ready?: Promise<void> };
  const logs = new Map<string, Log>();
  const observe = (sessionId: string): Log => {
    const known = logs.get(sessionId);
    if (known) return known;
    const ws = new WsClient();
    let joined: () => void = () => {};
    const log: Log = { ops: [], ws, ready: new Promise<void>((r) => { joined = r; }) };
    logs.set(sessionId, log);
    const seen = new Set<string>();
    const take = (op: Op | undefined): void => { if (op && !seen.has(op.operationId)) { seen.add(op.operationId); log.ops.push(op); } };
    (async () => {
      await ws.connect(srv.port);
      ws.send({ v: 1, kind: 'session.join', sessionId, clientId: 'scn_observer', name: 'observer', since: 0 } as WsMessage);
      for (;;) {
        let m: WsMessage;
        try { m = await ws.next(60000); } catch (_) { const sk = (ws as unknown as { socket: { destroyed?: boolean } }).socket; if (!sk || sk.destroyed) return; continue; }
        if (m.kind === 'session.state') {
          const snap = m.snapshot as { state?: MissionState } | undefined;
          if (snap && snap.state) log.base = snap.state;
          for (const op of ((m.ops as Op[] | undefined) || [])) take(op);
          joined();
        } else if (m.kind === 'op.broadcast') take(m.op as Op);
      }
    })().catch(() => { /* the server went away: the log keeps what it had */ });
    return log;
  };
  return {
    port: srv.port,
    sessions: { get: (id: string) => observe(id) },
    close: async () => {
      for (const l of logs.values()) { try { l.ws.close(); } catch (_) {} }
      await srv.close();
      if (!dataDir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} }
    }
  };
}

module.exports = { runScenario, buildScenarios, serverDigest, recovered, startEnv };
