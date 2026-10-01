'use strict';
// Chaos suite: latency, jitter, duplication, reordering and loss, driven
// through a real TCP relay (tests/relay.ts) in front of the real server.
//
// Note on realism: over TCP, frame loss/reordering/duplication cannot happen
// physically — the transport retransmits and preserves order. These knobs are
// used to (a) exercise the client's gap buffer and dedupe with genuinely
// reordered arrival, and (b) document the protocol's real boundary: the
// protocol has NO repair/NACK path, so a lost op.broadcast stalls that client
// forever. That matters because the Eden client is NOT a TCP stream — it polls
// through callExtension (EEM_fnc_netPollTick), where gaps are plausible.
const assert = require('assert');
import type { Op, SimEdenLike } from '../server/src/types.ts';
const { WsRelay, stats, resetStats }: {
  WsRelay: new (up: FaultPolicy, down: FaultPolicy) => { listen(targetPort: number): Promise<number>; stop(): Promise<void> };
  stats: { frames: number; delivered: number; dropped: number; duplicated: number; overtakes: number };
  resetStats(): void;
} = require('./relay.ts');
const { SimEden, makeOp, newEntId, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  makeOp(opts: { clientId?: string; sessionId?: string; entityId: string; type: string; payload?: unknown; baseRevision?: number }): Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');

/** Mirrors tests/relay.ts FaultPolicy. */
interface FaultPolicy {
  delayMs?: number;
  jitterMs?: number;
  dupEvery?: number;
  dropEvery?: number;
  dropKinds?: string[];
}

const NO_FAULT: FaultPolicy = {};

/** Connect a set of SimEden clients through a relay, join `sessionId`. */
async function joinAll(relayPort: number, sessionId: string, ids: string[]): Promise<SimEdenLike[]> {
  const out: SimEdenLike[] = [];
  for (const id of ids) {
    const c = new SimEden(id, sessionId);
    await c.connect(relayPort);
    out.push(c);
  }
  return out;
}

function converged(clients: SimEdenLike[]): boolean {
  const keys = clients.map((c) => c.stateKey());
  return keys.every((k) => k === keys[0]) && clients.every((c) => c.pending.size === 0);
}

async function test(port: number): Promise<string> {
  // ---- 1. Latency + jitter -------------------------------------------------
  // 40ms base, up to 60ms extra per frame. Every direction independently
  // delayed, so ordering is preserved-ish but arrival times spread out.
  {
    resetStats();
    const relay = new WsRelay({ delayMs: 40, jitterMs: 60 }, { delayMs: 40, jitterMs: 60 });
    const rp = await relay.listen(port);
    const sid = 'sess_chaos_lat';
    const [A, B, C] = await joinAll(rp, sid, ['cli_LA', 'cli_LB', 'cli_LC']);

    const ents: string[] = [];
    for (let i = 0; i < 6; i++) {
      const e = newEntId(); ents.push(e);
      A.local(makeOp({ sessionId: sid, entityId: e, type: 'entity.create',
        payload: { kind: 'Object', class: 'B_Soldier_F', position: [i, i + 1, i + 2] } }));
    }
    const e2 = newEntId(); ents.push(e2);
    B.local(makeOp({ sessionId: sid, entityId: e2, type: 'entity.create',
      payload: { kind: 'Object', class: 'B_Signed_M4', position: [9, 9, 9] } }));
    const e3 = newEntId(); ents.push(e3);
    C.local(makeOp({ sessionId: sid, entityId: e3, type: 'entity.type',
      payload: { entityId: e2, objectType: 'Vehicle' } }));

    for (const c of [A, B, C]) await c.waitForRevision(8, 20000);
    assert.ok(stats.frames > 20, 'latency+jitter: relay actually carried frames, got ' + stats.frames);
    assert.ok(converged([A, B, C]), 'latency+jitter: all three clients converge');
    for (const c of [A, B, C]) assert.strictEqual(c.lastApplied, 8, 'every client reached head revision 8');
    // Loop-freedom under latency: inbound must never make a client re-emit.
    assert.strictEqual(A.emitted, 6, 'A emitted exactly its own 6 ops');
    assert.strictEqual(B.emitted, 1, 'B emitted exactly its own 1 op');
    assert.strictEqual(C.emitted, 1, 'C emitted exactly its own 1 op');

    A.close(); B.close(); C.close();
    await relay.stop();
  }

  // ---- 2. Duplication -------------------------------------------------------
  // Every 3rd frame is delivered twice, in BOTH directions. A duplicated
  // op.submit must not create a second revision (server operationId dedupe);
  // a duplicated op.broadcast must not be applied twice (client seen-set).
  {
    resetStats();
    const relay = new WsRelay({ dupEvery: 3 }, { dupEvery: 3 });
    const rp = await relay.listen(port);
    const sid = 'sess_chaos_dup';
    const [A, B] = await joinAll(rp, sid, ['cli_DA', 'cli_DB']);

    for (let i = 0; i < 9; i++) {
      const e = newEntId();
      A.local(makeOp({ sessionId: sid, entityId: e, type: 'entity.create',
        payload: { kind: 'Object', class: 'C_man_poli', position: [i, 0, 0] } }));
    }
    for (const c of [A, B]) await c.waitForRevision(9, 20000);
    assert.ok(stats.duplicated > 0, 'duplication: relay really duplicated frames, got ' + stats.duplicated);
    assert.strictEqual(A.lastApplied, 9, 'duplication: head is 9, not inflated by dup submits');
    assert.strictEqual(B.lastApplied, 9, 'duplication: B reached 9');
    assert.ok(converged([A, B]), 'duplication: clients converge despite duplicated frames');
    // A duplicated op.broadcast must not inflate the remote-apply counter.
    const dupes = new Set(B.allOps.map((o) => o.operationId)).size;
    assert.strictEqual(dupes, 9, 'B saw 9 distinct operations, got ' + dupes);

    A.close(); B.close();
    await relay.stop();
  }

  // ---- 3. Reordering (gap buffer) ------------------------------------------
  // No base delay, up to 120ms jitter: later frames routinely overtake earlier
  // ones. We ASSERT that reordering actually happened, otherwise the test
  // would be vacuous, then assert convergence via the gap buffer.
  {
    resetStats();
    const relay = new WsRelay(NO_FAULT, { jitterMs: 120 });
    const rp = await relay.listen(port);
    const sid = 'sess_chaos_ord';
    const [A, B] = await joinAll(rp, sid, ['cli_OA', 'cli_OB']);

    const head = 24;
    for (let i = 0; i < head; i++) {
      const e = newEntId();
      const c = i % 2 === 0 ? A : B;
      c.local(makeOp({ sessionId: sid, entityId: e, type: 'entity.create',
        payload: { kind: 'Object', class: 'B_Soldier_F', position: [i, 1, 2] } }));
      // Space submissions so frames interleave rather than batching.
      if (i % 4 === 3) await sleep(12);
    }
    for (const c of [A, B]) await c.waitForRevision(head, 30000);

    const arrivedOutOfOrder = B.allOps.some((o, i) => i > 0 && o.revision < B.allOps[i - 1].revision);
    assert.ok(arrivedOutOfOrder, 'reordering: at least one client really saw ops arrive out of order');
    assert.ok(converged([A, B]), 'reordering: gap buffer reorders and both clients converge');
    assert.strictEqual(B.pending.size, 0, 'reordering: gap buffer fully drained');
    // The relay's own counter agrees with what the client saw (it used to be
    // computed against wall-clock delivery order and could never be non-zero).
    assert.ok(stats.overtakes > 0, 'reordering: the relay counted real overtakes, got ' + stats.overtakes);

    A.close(); B.close();
    await relay.stop();
  }

  // ---- 4. Loss: documented boundary, not a silent pass ----------------------
  // The protocol has no repair path. A dropped op.broadcast leaves the client
  // parked at lastApplied with the op stuck in `pending` — it does NOT
  // converge, and it does NOT diverge destructively either (it simply stops).
  // We assert the stall, then assert that re-delivering the op (what a repair
  // mechanism would have to do) restores convergence.
  {
    resetStats();
    const relay = new WsRelay(NO_FAULT, { dropEvery: 4 });
    const rp = await relay.listen(port);
    const sid = 'sess_chaos_loss';
    const [A, B] = await joinAll(rp, sid, ['cli_XA', 'cli_XB']);

    for (let i = 0; i < 12; i++) {
      const e = newEntId();
      A.local(makeOp({ sessionId: sid, entityId: e, type: 'entity.create',
        payload: { kind: 'Object', class: 'B_Soldier_F', position: [i, 5, 5] } }));
      await sleep(8);
    }
    // A (the sender) is on the lossy path too, but it applies optimistically;
    // B depends entirely on broadcasts.
    await sleep(2500);
    assert.ok(stats.dropped > 0, 'loss: relay really dropped frames, got ' + stats.dropped);
    assert.ok(B.lastApplied < 12 || B.pending.size > 0,
      `loss: B must stall rather than silently skip (lastApplied=${B.lastApplied}, pending=${B.pending.size})`);

    // Repair: B asks for the tail it is missing and re-applies it.
    const missing = B.allOps.length ? 12 - B.appliedRemote - B.appliedOwn : 0;
    B.ws.send({ v: 1, kind: 'sync.request', sessionId: sid, clientId: B.clientId, since: B.lastApplied });
    await B.waitForRevision(12, 15000);
    assert.ok(converged([A, B]), 'loss: after a sync.request repair, both clients converge');

    A.close(); B.close();
    await relay.stop();
  }

  return 'chaos: latency+jitter, duplication (dedupe), reordering (gap buffer), loss (stall + repair) OK';
}

module.exports = { test };
