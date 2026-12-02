'use strict';
// Branch merge journey, judged with the ordering rule the SQF client really uses
// (fn_applyRemoteOp / fn_applyOrdered), not the seq rule of tests/helpers.ts SimEden.
//
// Real report (0.5.0): "merging branches doesn't work". Two causes found:
//  1. Revisions are global across branches, so a member's own line has holes where other
//     branches wrote. The addon applied only lastApplied+1 and parked the rest for good:
//     after the first op on another branch, every op of a merge result (and every later op)
//     sat in the gap buffer. The server now stamps `prev` (the previous revision on the same
//     branch) and the addon applies an op once prev <= lastApplied.
//  2. Merge / revert / restore replays are stamped with the requester's clientId. The addon
//     skipped them as its own echo (transform / attribute), so the host who merged never saw
//     the merged positions. The server now marks them `synth: true` and the addon applies them.
// Also covered: a create answer (branch.state created, not switched) must not move a member.
const assert = require('assert');
import type { MissionState, Op, WsMessage } from '../server/src/types.ts';
const { WsClient, makeOp, newEntId, sleep }: {
  WsClient: new () => { connect(port: number): Promise<void>; send(m: WsMessage): void; next(ms?: number): Promise<WsMessage>; close(): void };
  makeOp(opts: { clientId?: string; sessionId: string; entityId: string; type: string; payload?: Record<string, unknown> }): Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');
const { applyOpToState, emptyMissionState, digestState }: {
  applyOpToState(s: MissionState, op: Op): MissionState;
  emptyMissionState(): MissionState;
  digestState(s: MissionState, only?: string[]): string;
} = require('../server/src/snapshots.ts');

/** A scripted member that orders ops exactly like the addon. `oldRule` keeps the 0.5.0 rule. */
class SqfMember {
  id: string; sid: string; ws: InstanceType<typeof WsClient>;
  state: MissionState = emptyMissionState();
  last = 0;
  branch = 'main';
  pending = new Map<number, Op>();
  seen = new Set<string>();
  frames: WsMessage[] = [];
  oldRule: boolean;
  run = true;
  constructor(id: string, sid: string, oldRule?: boolean) { this.id = id; this.sid = sid; this.oldRule = !!oldRule; this.ws = new WsClient(); }
  async join(port: number): Promise<void> {
    await this.ws.connect(port);
    this.ws.send({ v: 1, kind: 'session.join', sessionId: this.sid, clientId: this.id, name: this.id, since: 0, allowInit: true });
    let st: WsMessage | null = null;
    const parked: WsMessage[] = [];
    while (!st) {
      const m = await this.ws.next(8000);
      if (m.kind === 'session.state') st = m;
      else if (m.kind === 'error') throw new Error(this.id + ' join refused: ' + String(m.code));
      else parked.push(m);
    }
    // fn_onSessionState: adopt the snapshot when the tail alone cannot bring this member up.
    const ops = ((st.ops as Op[]) || []);
    const snap = st.snapshot as { state?: MissionState; revision?: number } | null | undefined;
    if (snap && snap.state && (snap.revision || 0) > this.last && (ops.length === 0 || ops[0].revision > this.last + 1)) {
      this.state = JSON.parse(JSON.stringify(snap.state));
      this.last = snap.revision || 0;
    }
    for (const op of ops) this.onOp(op);
    for (const m of parked) this.onFrame(m);
    (async () => { while (this.run) { let m: WsMessage; try { m = await this.ws.next(60000); } catch (_) { if (!this.run) return; continue; } this.onFrame(m); } })();
  }
  onFrame(m: WsMessage): void {
    if (m.kind === 'op.broadcast') { this.onOp(m.op as Op); return; }
    // fn_dispatchMsg: only a switch hand-over rebuilds the scene; a create answer does not.
    if (m.kind === 'branch.state' && m.switched === true) {
      this.state = JSON.parse(JSON.stringify(m.state));
      this.last = m.revision as number;
      this.branch = m.branch as string;
      this.pending.clear();
    }
    this.frames.push(m);
  }
  ready(op: Op): boolean {
    if (this.oldRule || typeof op.prev !== 'number') return op.revision === this.last + 1;
    return op.prev <= this.last;
  }
  onOp(op: Op): void {
    const own = op.clientId === this.id && op.synth !== true;
    if (!own && this.seen.has(op.operationId)) return;
    if (op.revision <= this.last) return;
    if (!this.ready(op)) { this.pending.set(op.revision, op); return; }
    this.apply(op);
    for (const r of [...this.pending.keys()].sort((a, b) => a - b)) {
      const p = this.pending.get(r) as Op;
      if (r <= this.last) { this.pending.delete(r); continue; }
      if (!this.ready(p)) break;
      this.pending.delete(r);
      this.apply(p);
    }
  }
  apply(op: Op): void {
    const own = op.clientId === this.id && op.synth !== true;
    // fn_applyOrdered: an own transform / attribute echo is not re-applied (Eden already has it).
    const skip = own && (op.type === 'entity.transform' || op.type === 'entity.attribute');
    if (!skip) applyOpToState(this.state, op);
    if (!own) this.seen.add(op.operationId);
    this.last = op.revision;
  }
  local(type: string, entityId: string, payload: Record<string, unknown>): void {
    const op = makeOp({ clientId: this.id, sessionId: this.sid, entityId, type, payload });
    op.baseRevision = this.last;
    op.branch = this.branch;
    applyOpToState(this.state, Object.assign({}, op, { revision: this.last }));
    this.seen.add(op.operationId);
    this.ws.send({ v: 1, kind: 'op.submit', op });
  }
  frame(kind: string, pred?: (m: WsMessage) => boolean, from?: number): WsMessage | undefined {
    for (let i = from || 0; i < this.frames.length; i++) if (this.frames[i].kind === kind && (!pred || pred(this.frames[i]))) return this.frames[i];
    return undefined;
  }
  pos(ent: string): number | null {
    const e = this.state.entities[ent];
    return e && !e.deleted && e.position ? Number(e.position[0]) : null;
  }
  close(): void { this.run = false; this.ws.close(); }
}

async function until(label: string, fn: () => boolean, ms?: number): Promise<void> {
  const end = Date.now() + (ms || 8000);
  while (!fn()) {
    if (Date.now() > end) throw new Error('timeout: ' + label);
    await sleep(30);
  }
}

async function frameAfter(c: SqfMember, kind: string, from: number, pred?: (m: WsMessage) => boolean): Promise<WsMessage> {
  let got: WsMessage | undefined;
  await until(c.id + ' ' + kind, () => { got = c.frame(kind, pred, from); return !!got; });
  return got as WsMessage;
}

async function switchTo(c: SqfMember, name: string): Promise<void> {
  const n = c.frames.length;
  c.ws.send({ v: 1, kind: 'branch.switch', sessionId: c.sid, name });
  await frameAfter(c, 'branch.state', n, (m) => m.branch === name && m.switched === true);
}

/** The server's verdict on this member's scene: sync.verify against its own branch. */
async function verify(c: SqfMember): Promise<string> {
  const n = c.frames.length;
  c.ws.send({ v: 1, kind: 'sync.verify', sessionId: c.sid, revision: c.last, digest: digestState(c.state) });
  const m = await frameAfter(c, 'sync.ok', n, () => true).catch(() => null);
  if (!m) {
    const mm = c.frame('sync.mismatch', undefined, n);
    throw new Error(c.id + ' diverged from the server at rev ' + c.last + ' (' + (mm ? 'mismatch' : 'no answer') + ', pending ' + c.pending.size + ')');
  }
  return digestState(c.state);
}

const create = (c: SqfMember, ent: string, x: number): void => c.local('entity.create', ent, { kind: 'Object', class: 'C_man_1', position: [x, 0, 0], rotation: [0, 0, 0] });
const move = (c: SqfMember, ent: string, x: number): void => c.local('entity.transform', ent, { position: [x, 0, 0], rotation: [0, 0, 0] });

async function test(port: number): Promise<string> {
  const sid = 'sess_merge_journey';
  const H = new SqfMember('cli_mjH', sid);          // host, stays on main, merges
  await H.join(port);
  const E = new SqfMember('cli_mjE', sid);          // editor, works on branches
  await E.join(port);
  const O = new SqfMember('cli_mjO', sid, true);    // 0.5.0 ordering rule, on main: the regression witness
  await O.join(port);

  // ---- shared history on main ----------------------------------------------------------
  const A = newEntId(); const B = newEntId();
  create(H, A, 10); create(H, B, 20);
  await until('E and O see the base', () => E.pos(A) === 10 && E.pos(B) === 20 && O.pos(B) === 20);

  // ---- a create answer does not move its author ----------------------------------------
  let n = E.frames.length;
  E.ws.send({ v: 1, kind: 'branch.create', sessionId: sid, name: 'e-wip' });
  await frameAfter(E, 'branch.state', n, (m) => m.branch === 'e-wip' && m.created === true);
  assert.strictEqual(E.branch, 'main', 'branch.create alone leaves the author on main (server and client agree)');
  move(H, B, 21);
  await until('E, still on main, gets main ops after creating a branch', () => E.pos(B) === 21);

  // ---- clean merge -----------------------------------------------------------------------
  await switchTo(E, 'e-wip');
  const C = newEntId(); const D = newEntId();
  move(E, A, 50); create(E, C, 30);          // on e-wip
  create(H, D, 40);                           // on main, meanwhile: main's line now has holes
  await until('H sees its own create of D', () => H.pos(D) === 40);
  await until('O applies D (revision gap from e-wip ops)', () => O.pos(D) === 40, 1500).catch(() => { /* the old rule may already stall here */ });
  await sleep(200);
  n = H.frames.length;
  H.ws.send({ v: 1, kind: 'branch.merge', sessionId: sid, from: 'e-wip', into: 'main', strategy: 'fail' });
  const merged = await frameAfter(H, 'branch.merged', n);
  assert.strictEqual((merged.conflicts as unknown[]).length, 0, 'clean merge: no conflict');
  assert.ok((merged.applied as number) >= 2, 'clean merge replays the branch edits');
  await until('H (who merged, on main) applies the synthesised merge ops', () => H.pos(A) === 50 && H.pos(C) === 30 && H.pos(D) === 40);
  assert.strictEqual(H.pending.size, 0, 'nothing left parked on H');
  // The 0.5.0 rule stalls: the merge ops follow the e-wip revisions, which main never delivers.
  await sleep(300);
  assert.ok(O.pos(C) === null && O.pending.size > 0, 'the 0.5.0 rule parks the merge result for good (regression witness)');
  await switchTo(E, 'main');
  await until('E back on main has the merged scene', () => E.pos(A) === 50 && E.pos(C) === 30 && E.pos(D) === 40);
  const d1 = await verify(H); const d2 = await verify(E);
  assert.strictEqual(d1, d2, 'clean merge: both members converge to the same digest');

  // ---- conflicting merge, refused then resolved with "theirs" -----------------------------
  n = E.frames.length;
  E.ws.send({ v: 1, kind: 'branch.create', sessionId: sid, name: 'e2' });
  await frameAfter(E, 'branch.state', n, (m) => m.branch === 'e2' && m.created === true);
  await switchTo(E, 'e2');
  move(E, A, 70);
  move(H, A, 80);
  await until('both edits landed', () => H.pos(A) === 80 && E.pos(A) === 70);
  await sleep(150);
  n = H.frames.length;
  H.ws.send({ v: 1, kind: 'branch.merge', sessionId: sid, from: 'e2', into: 'main', strategy: 'fail' });
  const failed = await frameAfter(H, 'branch.mergeFailed', n);
  assert.ok((failed.conflicts as unknown[]).length >= 1, 'the conflicting merge is refused with its conflicts');
  assert.strictEqual(H.pos(A), 80, 'a refused merge changes nothing');
  n = H.frames.length;
  H.ws.send({ v: 1, kind: 'branch.merge', sessionId: sid, from: 'e2', into: 'main', strategy: 'theirs' });
  await frameAfter(H, 'branch.merged', n, (m) => m.from === 'e2');
  await until('theirs: the branch version wins on H', () => H.pos(A) === 70);
  await switchTo(E, 'main');
  await until('E on main sees the theirs result', () => E.pos(A) === 70);
  assert.strictEqual(await verify(H), await verify(E), 'theirs merge: same digest on both members');

  // ---- conflicting merge resolved with "ours" ---------------------------------------------
  n = E.frames.length;
  E.ws.send({ v: 1, kind: 'branch.create', sessionId: sid, name: 'e3' });
  await frameAfter(E, 'branch.state', n, (m) => m.branch === 'e3' && m.created === true);
  await switchTo(E, 'e3');
  const F = newEntId();
  move(E, A, 90); create(E, F, 60);
  move(H, A, 95);
  await until('both edits landed (ours)', () => H.pos(A) === 95 && E.pos(A) === 90 && E.pos(F) === 60);
  await sleep(150);
  n = H.frames.length;
  H.ws.send({ v: 1, kind: 'branch.merge', sessionId: sid, from: 'e3', into: 'main', strategy: 'ours' });
  await frameAfter(H, 'branch.merged', n, (m) => m.from === 'e3');
  await until('ours: main keeps its version, the non-conflicting create arrives', () => H.pos(F) === 60);
  assert.strictEqual(H.pos(A), 95, 'ours keeps the target version of the conflicting entity');
  await switchTo(E, 'main');
  await until('E on main sees the ours result', () => E.pos(A) === 95 && E.pos(F) === 60);
  assert.strictEqual(await verify(H), await verify(E), 'ours merge: same digest on both members');

  // ---- a late joiner on main gets the same scene through the join tail --------------------
  const L = new SqfMember('cli_mjL', sid);
  await L.join(port);
  await until('late joiner caught up', () => L.pos(A) === 95 && L.pos(F) === 60 && L.pos(C) === 30);
  assert.strictEqual(await verify(L), await verify(H), 'late joiner converges through the gapped join tail');

  // ---- an editor may not merge into main; the refusal is an error frame ---------------------
  n = E.frames.length;
  E.ws.send({ v: 1, kind: 'branch.create', sessionId: sid, name: 'e4' });
  await frameAfter(E, 'branch.state', n, (m) => m.branch === 'e4');
  n = E.frames.length;
  E.ws.send({ v: 1, kind: 'branch.merge', sessionId: sid, from: 'e4', into: 'main', strategy: 'fail' });
  const denied = await frameAfter(E, 'error', n);
  assert.strictEqual(denied.code, 'role-denied', 'an editor merging into main is refused with role-denied');

  [H, E, O, L].forEach((c) => c.close());
  return 'branch merge journey (addon ordering rule): clean, refused, theirs, ours, late joiner all converge; 0.5.0 rule shown to stall; create does not move its author';
}

module.exports = { test };
