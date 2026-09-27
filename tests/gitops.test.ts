'use strict';
// Phase 12: git-like history — diff, revert, branches, 3-way merge.
// Real server, real sockets. Covers:
//  - diff.get between two revisions
//  - session.revert (state-diff revert, not op inversion)
//  - branch isolation: a branch's ops never reach main's clients
//  - branch.switch hands over that branch's whole folded state
//  - clean merge replays onto main and both sides converge
//  - conflicting merge is reported, and 'fail' leaves main untouched
//  - branch name validation, delete rules, role gating
const assert = require('assert');
import type { MissionState, Op, SimEdenLike, WsClientLike, WsMessage } from '../server/src/types.ts';
const { SimEden, WsClient, makeOp, newEntId, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  WsClient: new () => WsClientLike;
  makeOp(opts: { clientId?: string; sessionId?: string; entityId: string; type: string; payload?: unknown; baseRevision?: number }): Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');

/**
 * Wait for a non-op frame in a SimEden client's archive.
 *
 * SimEden runs a background pump that already consumes the socket, so polling
 * ws.next() here would race with it. Control-plane frames land in
 * `cli.broadcasts`; op frames are applied by the pump into `state`.
 */
async function waitBroadcast(cli: SimEdenLike, kind: string, pred?: (m: WsMessage) => boolean, ms?: number): Promise<WsMessage> {
  const deadline = Date.now() + (ms || 8000);
  for (;;) {
    for (let i = 0; i < cli.broadcasts.length; i++) {
      const m = cli.broadcasts[i];
      if (m.kind === kind && (!pred || pred(m))) return m;
    }
    if (Date.now() >= deadline) {
      const seen = cli.broadcasts.map((b) => b.kind + (b.code ? '(' + b.code + ')' : '')).join(', ');
      throw new Error('timeout waiting for broadcast ' + kind + '; saw: ' + seen);
    }
    await sleep(50);
  }
}

/** Wait for an error frame (control plane) on a client. */
async function waitErr(cli: SimEdenLike, code: string, ms?: number): Promise<WsMessage> {
  return waitBroadcast(cli, 'error', (m) => m.code === code, ms);
}

/** Adopt a branch.state handover the way a real client does: take the folded
 *  state and calibrate the per-branch gap-buffer watermark from `seq`. */
function adopt(cli: SimEdenLike, frame: WsMessage & { state: MissionState; revision: number; seq?: number }): void {
  cli.state = JSON.parse(JSON.stringify(frame.state));
  cli.lastApplied = frame.revision;
  cli.lastSeq = typeof frame.seq === 'number' ? frame.seq : frame.revision;
  cli.pending.clear();
  cli.seen.clear();
}

/**
 * Start SimEden's inbound pump without going through SimEden.connect().
 * Needed when the join is customised (e.g. role: 'viewer'), because
 * connect() would join as an editor and would start the pump itself.
 */
function startPump(cli: SimEdenLike): void {
  void (async () => {
    for (;;) {
      let m: WsMessage;
      try { m = await cli.ws.next(8000); } catch (_) { return; }
      const sink = cli as unknown as { _onFrame(msg: WsMessage): void };
      sink._onFrame(m);
    }
  })();
}

async function test(port: number): Promise<string> {
  // =====================================================================
  // A. diff.get + session.revert on a plain single-branch session
  // =====================================================================
  {
    const sid = 'sess_git_a';
    const A = new SimEden('cli_gA', sid);
    await A.connect(port);

    const e1 = newEntId();
    A.local(makeOp({ sessionId: sid, entityId: e1, type: 'entity.create',
      payload: { kind: 'Object', class: 'B_Soldier_F', position: [0, 0, 0] } }));
    await A.waitForRevision(A.lastApplied + 1, 8000);
    // Revision numbers are session-relative: never hardcode them (a reloaded
    // FileLog resumes the counter above 1).
    const R1 = A.lastApplied;

    A.local(makeOp({ sessionId: sid, entityId: e1, type: 'entity.transform',
      payload: { position: [100, 0, 0] } }));
    await A.waitForRevision(R1 + 1, 8000);

    A.local(makeOp({ sessionId: sid, entityId: e1, type: 'entity.attribute',
      payload: { key: 'name', value: 'bravo' } }));
    await A.waitForRevision(R1 + 2, 8000);

    const e2 = newEntId();
    A.local(makeOp({ sessionId: sid, entityId: e2, type: 'entity.create',
      payload: { kind: 'Object', class: 'B_Signed_M4', position: [50, 0, 0] } }));
    await A.waitForRevision(R1 + 3, 8000);
    const headBeforeRevert = A.lastApplied;

    // diff from the post-create revision to head
    A.ws.send({ v: 1, kind: 'diff.get', sessionId: sid, from: R1, to: headBeforeRevert });
    const d = await waitBroadcast(A, 'diff.state', (m) => m.from === R1) as WsMessage & {
      diff: { entities: { entityId: string; change: string; fields: string[] }[]; counts: { modified: number; created: number } };
    };
    assert.strictEqual(d.diff.counts.created, 1, 'diff: one entity created between 1 and 4');
    assert.strictEqual(d.diff.counts.modified, 1, 'diff: one entity modified');
    const mod = d.diff.entities.find((e) => e.change === 'modified');
    assert.strictEqual(mod && mod.entityId, e1, 'diff: the modified entity is the soldier');
    assert.ok(mod && mod.fields.indexOf('position') >= 0, 'diff: position listed as changed');
    assert.ok(mod && mod.fields.indexOf('attrs') >= 0, 'diff: attrs listed as changed');
    const created = d.diff.entities.find((e) => e.change === 'created');
    assert.strictEqual(created && created.entityId, e2, 'diff: created entity reported');

    // revert to revision 1 => soldier back at origin, no attrs, second one gone.
    // The server synthesises these ops, so the requester is included in the
    // fan-out and converges without a manual catch-up.
    A.ws.send({ v: 1, kind: 'session.revert', sessionId: sid, to: R1, clientId: 'cli_gA' });
    const rev = await waitBroadcast(A, 'revert.done', (m) => m.to === R1) as WsMessage & { applied: number };
    assert.ok(rev.applied > 0, 'revert: applied at least one op, got ' + rev.applied);
    await A.waitForRevision(headBeforeRevert + rev.applied, 8000);

    const soldier = A.state.entities[e1];
    assert.ok(soldier && !soldier.deleted, 'revert: soldier still exists');
    assert.deepStrictEqual(soldier.position, [0, 0, 0], 'revert: soldier is back at the origin');
    assert.ok(!(soldier.attrs && (soldier.attrs as Record<string, unknown>).name), 'revert: the name attribute is gone');
    const gone = A.state.entities[e2];
    assert.ok(!gone || gone.deleted === true, 'revert: the entity created after rev 1 is gone');

    // Strongest check: the reverted state must equal the state at R1,
    // computed independently by folding only that client's ops up to R1.
    const { foldOps, digestState, canonicalState }: {
      foldOps(ops: Op[], from?: number): MissionState;
      digestState(state: MissionState): string;
      canonicalState(state: MissionState): string;
    } = require('../server/src/snapshots.ts');
    const rev1Ops: Op[] = A.allOps.filter((o) => o.revision <= R1);
    const want = foldOps(rev1Ops, 0);
    assert.ok(rev1Ops.length > 0, 'sanity: the client saw the ops up to R1');
    assert.strictEqual(digestState(A.state), digestState(want),
      'revert: the reverted state digest equals the state at R1'
      + '\n  got : ' + canonicalState(A.state)
      + '\n  want: ' + canonicalState(want));

    A.close();
  }

  // =====================================================================
  // B. branches: isolation, switch, clean merge
  // =====================================================================
  {
    const sid = 'sess_git_b';
    const host = new SimEden('cli_gH', sid);
    await host.connect(port);
    const alice = new SimEden('cli_gAlice', sid);
    await alice.connect(port);

    // Shared history on main.
    const shared = newEntId();
    host.local(makeOp({ sessionId: sid, entityId: shared, type: 'entity.create',
      payload: { kind: 'Object', class: 'B_Soldier_F', position: [10, 10, 10] } }));
    await host.waitForRevision(host.lastApplied + 1, 8000);
    const forkRev = host.lastApplied;

    // Host creates a branch; alice switches onto it.
    host.ws.send({ v: 1, kind: 'branch.create', sessionId: sid, name: 'night-op', label: 'night' });
    const bcreated = await waitBroadcast(host, 'branch.state', (m) => m.branch === 'night-op') as WsMessage & { base: number; revision: number };
    assert.strictEqual(bcreated.base, forkRev, 'branch forked from main head');
    assert.strictEqual(bcreated.revision, forkRev, 'branch head starts at the fork point');

    alice.ws.send({ v: 1, kind: 'branch.switch', sessionId: sid, name: 'night-op' });
    const sw = await waitBroadcast(alice, 'branch.state', (m) => m.branch === 'night-op' && m.switched === true) as WsMessage & {
      state: MissionState; revision: number;
    };
    assert.ok(sw.state && sw.state.entities[shared], 'switch: alice received the branch state including shared history');
    adopt(alice, sw);

    // Alice edits ON THE BRANCH. The host (on main) must NOT see it — which
    // means the host's lastApplied must NOT advance either, because revisions
    // are global but delivery is branch-scoped.
    const branchOnly = newEntId();
    const hostRevBefore = host.lastApplied;
    alice.local(makeOp({ sessionId: sid, entityId: branchOnly, type: 'entity.create',
      payload: { kind: 'Object', class: 'C_man_poli', position: [200, 0, 0] } }));
    await alice.waitForRevision(hostRevBefore + 1, 8000);
    await sleep(600); // let any leak arrive before asserting its absence

    assert.strictEqual(host.lastApplied, hostRevBefore,
      'branch isolation: the host did not advance past the branch revision');
    assert.strictEqual(host.state.entities[branchOnly], undefined, 'branch isolation: host state has no branch entity');
    assert.ok(!host.broadcasts.some((b) => b.kind === 'op.broadcast' &&
      ((b as WsMessage & { op: Op }).op.entityId === branchOnly)),
      'branch isolation: the host never received the branch op');

    // Meanwhile the host edits main. Alice must not see it.
    const mainOnly = newEntId();
    const aliceRevBefore = alice.lastApplied;
    host.local(makeOp({ sessionId: sid, entityId: mainOnly, type: 'entity.create',
      payload: { kind: 'Object', class: 'B_Signed_M4', position: [300, 0, 0] } }));
    await host.waitForRevision(hostRevBefore + 2, 8000);
    await sleep(600);

    assert.strictEqual(alice.lastApplied, aliceRevBefore,
      'branch isolation: alice did not advance past the main revision');
    assert.strictEqual(alice.state.entities[mainOnly], undefined, 'branch isolation: alice has no main-only entity');
    assert.ok(!alice.broadcasts.some((b) => b.kind === 'op.broadcast' &&
      ((b as WsMessage & { op: Op }).op.entityId === mainOnly)),
      'branch isolation: alice never received the main op');

    // Clean merge: the branch only added an entity, main only added one.
    host.ws.send({ v: 1, kind: 'branch.merge', sessionId: sid, name: 'night-op' });
    const merged = await waitBroadcast(host, 'branch.merged', (m) => m.branch === 'night-op') as WsMessage & {
      applied: number; conflicts: unknown[]; conflictedEntities: string[];
    };
    assert.strictEqual(merged.conflicts.length, 0, 'clean merge: no conflicts reported');
    assert.ok(merged.applied > 0, 'clean merge: replayed ops onto main');
    assert.strictEqual(merged.conflictedEntities.indexOf(shared), -1, 'clean merge: untouched entity is not a conflict');

    // The host (on main) must now have BOTH entities.
    await host.waitForRevision(hostRevBefore + 2 + merged.applied, 8000);
    assert.ok(host.state.entities[branchOnly] && !host.state.entities[branchOnly].deleted,
      'after merge: the host has the branch entity');
    assert.ok(host.state.entities[mainOnly] && !host.state.entities[mainOnly].deleted,
      'after merge: the host still has its own entity');
    assert.ok(host.state.entities[shared], 'after merge: shared history intact');

    // The branch is marked merged, and merging again is refused.
    host.ws.send({ v: 1, kind: 'branch.merge', sessionId: sid, name: 'night-op' });
    const again = await waitErr(host, 'already-merged');
    assert.strictEqual(again.code, 'already-merged', 're-merge is refused');

    host.close(); alice.close();
  }

  // =====================================================================
  // C. conflicting merge: reported, and 'fail' leaves main untouched
  // =====================================================================
  {
    const sid = 'sess_git_c';
    const host = new SimEden('cli_gC', sid);
    await host.connect(port);

    // One entity, then fork.
    const contested = newEntId();
    host.local(makeOp({ sessionId: sid, entityId: contested, type: 'entity.create',
      payload: { kind: 'Object', class: 'B_Soldier_F', position: [0, 0, 0] } }));
    await host.waitForRevision(host.lastApplied + 1, 8000);
    const R0 = host.lastApplied;

    host.ws.send({ v: 1, kind: 'branch.create', sessionId: sid, name: 'exp' });
    await waitBroadcast(host, 'branch.state', (m) => m.branch === 'exp');

    // Move it on main, then move it differently on the branch.
    host.local(makeOp({ sessionId: sid, entityId: contested, type: 'entity.transform',
      payload: { position: [1000, 0, 0] } }));
    await host.waitForRevision(R0 + 1, 8000);
    host.ws.send({ v: 1, kind: 'branch.switch', sessionId: sid, name: 'exp' });
    const st = await waitBroadcast(host, 'branch.state', (m) => m.branch === 'exp' && m.switched === true) as WsMessage & { state: MissionState; revision: number; seq: number };
    adopt(host, st);
    host.local(makeOp({ sessionId: sid, entityId: contested, type: 'entity.transform',
      payload: { position: [2000, 0, 0] } }));
    await host.waitForRevision(R0 + 2, 8000);

    // Back to main, then try a strict merge: it must fail and change nothing.
    host.ws.send({ v: 1, kind: 'branch.switch', sessionId: sid, name: 'main' });
    const back = await waitBroadcast(host, 'branch.state', (m) => m.branch === 'main' && m.switched === true) as WsMessage & { state: MissionState; revision: number };
    adopt(host, back);
    const mainPosBefore = (host.state.entities[contested].position || []).slice();

    host.ws.send({ v: 1, kind: 'branch.merge', sessionId: sid, name: 'exp', strategy: 'fail' });
    const failed = await waitBroadcast(host, 'branch.mergeFailed', (m) => m.branch === 'exp') as WsMessage & {
      conflicts: { kind: string; id: string }[]; conflictedEntities: string[];
    };
    assert.ok(failed.conflicts.length > 0, 'strict merge: conflicts reported');
    assert.ok(failed.conflictedEntities.indexOf(contested) >= 0,
      'strict merge: the contested entity is named, got ' + JSON.stringify(failed.conflictedEntities));
    await sleep(500);
    assert.deepStrictEqual((host.state.entities[contested].position || []).slice(), mainPosBefore,
      'strict merge: main was left untouched');
    assert.strictEqual(host.lastApplied, back.revision, 'strict merge: no new revisions were stamped');

    // A real merge with the default strategy resolves to OURS and succeeds.
    host.broadcasts.length = 0; // only frames from the merge onwards
    host.ws.send({ v: 1, kind: 'branch.merge', sessionId: sid, name: 'exp' });
    const okMerge = await waitBroadcast(host, 'branch.merged', (m) => m.branch === 'exp') as WsMessage & { conflicts: unknown[] };
    assert.ok(okMerge.conflicts.length > 0, 'default merge: still REPORTS the conflict it resolved');
    // Resolving to OURS means the merged content equals main: no state change
    // is replayed, so the client must simply not have moved.
    await sleep(800);
    assert.deepStrictEqual((host.state.entities[contested].position || []).slice(), mainPosBefore,
      "default merge: 'ours' strategy keeps main's position");

    host.close();
  }

  // =====================================================================
  // D. branch housekeeping: names, delete rules, role gating
  // =====================================================================
  {
    const sid = 'sess_git_d';
    const host = new SimEden('cli_gD', sid);
    await host.connect(port);
    const viewer = new SimEden('cli_gV', sid);
    // Join as a viewer: refused edits is what branch creation/merge needs.
    // SimEden.connect() would join as an editor, so drive the socket by hand.
    await viewer.ws.connect(port);
    startPump(viewer);
    viewer.ws.send({ v: 1, kind: 'session.join', sessionId: sid, clientId: 'cli_gV', name: 'V', role: 'viewer', since: 0 });
    await waitBroadcast(viewer, 'session.state', () => true, 8000);

    // Reserved and malformed names.
    for (const bad of ['main', 'has space', 'x'.repeat(41), '']) {
      host.ws.send({ v: 1, kind: 'branch.create', sessionId: sid, name: bad });
      const e = await waitBroadcast(host, 'error', (m) => m.code === 'bad-branch-name');
      assert.ok(e.code === 'bad-branch-name', 'rejects branch name ' + JSON.stringify(bad));
    }

    // Duplicate name.
    host.ws.send({ v: 1, kind: 'branch.create', sessionId: sid, name: 'dup' });
    await waitBroadcast(host, 'branch.state', (m) => m.branch === 'dup');
    host.ws.send({ v: 1, kind: 'branch.create', sessionId: sid, name: 'dup' });
    await waitErr(host, 'branch-exists');

    // A viewer may not create or merge.
    viewer.ws.send({ v: 1, kind: 'branch.create', sessionId: sid, name: 'viewer-branch' });
    await waitErr(viewer, 'op-denied');
    viewer.ws.send({ v: 1, kind: 'branch.merge', sessionId: sid, name: 'dup' });
    await waitErr(viewer, 'role-denied');

    // main is undeletable; unknown branch is reported.
    host.ws.send({ v: 1, kind: 'branch.delete', sessionId: sid, name: 'main' });
    await waitErr(host, 'cannot-delete-main');
    host.ws.send({ v: 1, kind: 'branch.delete', sessionId: sid, name: 'ghost' });
    await waitErr(host, 'unknown-branch');

    // Deleting a real branch removes it from branch.list.
    host.ws.send({ v: 1, kind: 'branch.delete', sessionId: sid, name: 'dup' });
    await sleep(400);
    host.ws.send({ v: 1, kind: 'branch.list', sessionId: sid });
    const bl = await waitBroadcast(host, 'branch.list', () => true) as WsMessage & { branches: { name: string }[]; current: string };
    assert.ok(bl.branches.length >= 1, 'branch.list still answers after a delete');
    assert.strictEqual(bl.branches.filter((b) => b.name === 'dup').length, 0, 'deleted branch is gone');
    assert.ok(bl.branches.some((b) => b.name === 'main'), 'main is always listed');
    assert.strictEqual(bl.current, 'main', 'branch.list reports the caller current branch');

    viewer.close(); host.close();
  }

  return 'git: diff fields, state-diff revert, branch isolation+switch, clean merge, conflict report + fail/ours, name/role/delete rules OK';
}

module.exports = { test };
