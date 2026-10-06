'use strict';
// Replays a big editing session (N entities created, then M of them moved)
// through a real server with two SimEden clients, and measures what a
// protocol-level run CAN measure: ops/s and submit-to-peer latency.
//
// Shared by tests/perf_session.test.ts (small, asserts convergence and a loose
// floor) and bench/session.mjs (1000 entities, budgets in bench/perf-budget.json).
//
// WHAT THIS IS NOT: Eden. SimEden does no 3DEN work, so these numbers say the
// SERVER and the protocol keep up; they say nothing about the cost of
// snapshotLocal / apply inside the engine. That is measured in the RPT by the
// "[EEM-PERF]" lines (fn_perfNote.sqf).
import type { Op, SimEdenLike } from '../server/src/types.ts';
import type { MakeOpOpts } from './helpers.ts';

const { SimEden, makeOp, newEntId, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  makeOp: (o: MakeOpOpts) => Op;
  newEntId: () => string;
  sleep: (ms: number) => Promise<void>;
} = require('./helpers.ts');

// The server drops messages past a token bucket (200 msg/s sustained, burst 1500,
// server.ts MSG_PER_SEC / MSG_BURST). A replay that ignores it measures the
// limiter, not the session: 229 of 2000 ops were dropped in the first version.
// So the replay paces itself like a well-behaved client: a burst, then a rate
// under the sustained limit.
interface ReplayOpts { entities: number; moves: number; sessionId?: string; burst?: number; ratePerSec?: number; timeoutMs?: number }
interface ReplayResult {
  entities: number; moves: number; opsTotal: number;
  submitMs: number; convergeMs: number; opsPerSec: number;
  latencyP50Ms: number; latencyP95Ms: number; latencyMaxMs: number;
  converged: boolean; peerApplied: number; rejected: number;
}

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

async function replaySession(port: number, o: ReplayOpts): Promise<ReplayResult> {
  const sid = o.sessionId || ('sess_perf_' + Date.now());
  const A = new SimEden('cli_perf_A', sid);
  const B = new SimEden('cli_perf_B', sid);
  await A.connect(port);
  await B.connect(port);

  // Arrival time of each op at the peer, keyed by operationId.
  const sentAt = new Map<string, number>();
  const lat: number[] = [];
  const peer = B as unknown as { _onOp(op: Op | null | undefined): void };
  const orig = peer._onOp.bind(B);
  peer._onOp = (op: Op | null | undefined): void => {
    if (op && sentAt.has(op.operationId)) {
      lat.push(performance.now() - (sentAt.get(op.operationId) as number));
      sentAt.delete(op.operationId);
    }
    orig(op);
  };

  const ids: string[] = [];
  const total = o.entities + o.moves;
  const burst = o.burst === undefined ? 1300 : o.burst;
  const rate = o.ratePerSec || 150;
  const t0 = performance.now();
  const submit = (op: Op): void => { sentAt.set(op.operationId, performance.now()); A.local(op); };
  const next = (i: number): Op => {
    if (i < o.entities) {
      const id = newEntId();
      ids.push(id);
      return makeOp({ sessionId: sid, entityId: id, type: 'entity.create',
        payload: { kind: 'Object', class: 'B_Soldier_F', position: [i, i % 97, 0], rotation: [0, 0, 0] } });
    }
    const m = i - o.entities;
    return makeOp({ sessionId: sid, entityId: ids[m % ids.length], type: 'entity.transform',
      payload: { position: [m * 2, m % 53, 0] } });
  };
  let sent = 0;
  while (sent < total) {
    const allowed = Math.min(total, Math.floor(burst + rate * ((performance.now() - t0) / 1000)));
    while (sent < allowed) { submit(next(sent)); sent += 1; }
    await sleep(10);
  }
  const t1 = performance.now();

  const deadline = Date.now() + (o.timeoutMs || 30000);
  while (Date.now() < deadline && (B.appliedRemote < total || A.appliedOwn < total)) await sleep(5);
  const t2 = performance.now();
  const converged = A.appliedOwn >= total && B.appliedRemote >= total && A.stateKey() === B.stateKey();
  const sorted = lat.slice().sort((a, b) => a - b);
  const res: ReplayResult = {
    entities: o.entities, moves: o.moves, opsTotal: total,
    submitMs: t1 - t0, convergeMs: t2 - t0,
    opsPerSec: total / ((t2 - t0) / 1000),
    latencyP50Ms: pct(sorted, 0.5), latencyP95Ms: pct(sorted, 0.95), latencyMaxMs: sorted.length ? sorted[sorted.length - 1] : 0,
    converged, peerApplied: B.appliedRemote, rejected: total - B.appliedRemote
  };
  A.close(); B.close();
  return res;
}

module.exports = { replaySession };
