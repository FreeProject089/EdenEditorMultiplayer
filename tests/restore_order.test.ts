'use strict';
// Going back to a version, reverting and merging a mission that holds what 0.7.0 brought back wrong
// (report of 2026-12-18): groups with routes, a crewed vehicle, links to waypoints, an addon's
// attributes, a scaled object, a unit with more attributes than one create carries, and the state of
// a bridged mod cut in chunks (Deformer's ground).
//  1. an editor may restore by default; where the host switched it off, the refusal names the permission;
//  2. a delete leaves no phantom link: the member who lost a grouped unit still verifies;
//  3. restore: the mission equals the version, whole, and the ops come in the order Eden needs;
//  4. two restores without a pause: the second is judged on what the first left, and wins;
//  5. a version from before the bridged mod's first save takes its state away;
//  6. revert to a revision;
//  7. merge: the chunks of one bridged state come from one side;
//  8. a heal page carries what a create needs (a waypoint's group and rank).
const assert = require('assert');
import type { MissionState, Op, WsClientLike, WsMessage } from './lib/types.ts';
const { WsClient, makeOp, until }: {
  WsClient: new () => WsClientLike;
  makeOp(o: import('./helpers.ts').MakeOpOpts): Op;
  until(what: string, fn: () => boolean, ms?: number): Promise<void>;
} = require('./helpers.ts');
const { applyOpToState, emptyMissionState, digestState }: {
  applyOpToState(s: MissionState, op: Op): MissionState;
  emptyMissionState(): MissionState;
  digestState(s: MissionState, only?: string[]): string;
} = require('./lib/model.ts');

type M = WsMessage & Record<string, any>;
const SID = 'sess_restore_order';

/** A member that folds what it receives, in the order it receives it. */
class Member {
  ws = new WsClient(); id: string; state = emptyMissionState(); rev = 0; ops: Op[] = []; frames: M[] = []; run = true;
  constructor(id: string) { this.id = id; }
  async join(port: number, create: boolean): Promise<void> {
    await this.ws.connect(port);
    this.ws.send((create
      ? { v: 1, kind: 'session.create', sessionId: SID, clientId: this.id, name: this.id, world: 'Altis', settings: { world: 'Altis' } }
      : { v: 1, kind: 'session.join', sessionId: SID, clientId: this.id, name: this.id, world: 'Altis' }) as WsMessage);
    const st = await this.ws.nextKind('session.state', 8000) as M;
    if (st.snapshot && st.snapshot.state) { this.state = JSON.parse(JSON.stringify(st.snapshot.state)); this.rev = st.snapshot.revision; }
    for (const op of st.ops as Op[]) if (op.revision > this.rev) this.take(op);
    (async () => { while (this.run) { let m: M; try { m = await this.ws.next(60000) as M; } catch (_) { continue; } if (m.kind === 'op.broadcast') this.take(m.op as Op); else this.frames.push(m); } })();
  }
  take(op: Op): void { applyOpToState(this.state, op); this.rev = op.revision; this.ops.push(op); }
  send(m: Record<string, unknown>): void { this.ws.send({ v: 1, sessionId: SID, ...m } as unknown as WsMessage); }
  op(entityId: string, type: string, payload: Record<string, unknown>): void { this.send({ kind: 'op.submit', op: makeOp({ clientId: this.id, sessionId: SID, entityId, type, payload }) }); }
  async ask(m: Record<string, unknown>, ...kinds: string[]): Promise<M> {
    const n = this.frames.length;
    this.send(m);
    let got: M | undefined;
    await until(kinds.join('/') + ' for ' + String(m.kind), () => !!(got = this.frames.slice(n).find((f) => kinds.includes(f.kind))));
    return got!;
  }
}

/** The whole mission, spelled out: what a digest leaves out (group, rank, scale, attributes) included. */
function whole(s: MissionState): string {
  const live = (id: string): boolean => !!s.entities[id] && !s.entities[id].deleted;
  const ents = Object.keys(s.entities).filter(live).sort().map((id) => {
    const e = s.entities[id] as unknown as Record<string, any>;
    return [id, e.kind, e.class, e.position, e.rotation, e.group ?? '', e.wpIndex ?? '', e.scale ?? 1, e.mod ?? '', Object.keys(e.attrs || {}).sort().map((k) => [k, e.attrs[k]])];
  });
  const links = (s.connections || []).filter((c) => live(c.from) && live(c.to)).map((c) => `${c.connection}|${c.from}|${c.to}`).sort();
  return JSON.stringify({ ents, links, mission: Object.keys(s.mission).sort().map((k) => [k, (s.mission as Record<string, unknown>)[k]]) });
}

const link = (connection: string, from: string, to: string) => ({ connection, from, to });

async function test(port: number): Promise<string> {
  const H = new Member('ro_host'); await H.join(port, true);
  const E = new Member('ro_edit'); await E.join(port, false);
  const settle = async (): Promise<void> => {
    const p = await H.ask({ kind: 'sync.verify', revision: H.rev, digest: digestState(H.state) }, 'sync.ok', 'sync.mismatch');
    const head = (p.head ?? p.revision) as number;
    await until('both members at the head', () => E.rev >= head && H.rev >= head);
  };
  const verify = async (m: Member, what: string): Promise<void> => {
    const r = await m.ask({ kind: 'sync.verify', revision: m.rev, digest: digestState(m.state) }, 'sync.ok', 'sync.mismatch');
    assert.strictEqual(r.kind, 'sync.ok', what);
  };
  const save = async (label: string): Promise<string> => (await H.ask({ kind: 'snapshot.create', label }, 'snapshot.saved')).id as string;
  const acks = async (n: number, from: number): Promise<void> => until('acks', () => H.frames.slice(from).filter((f) => f.kind === 'op.ack').length >= n);
  // As fn_compatBridge sends it: the chunks, "" over what an earlier and longer state left, the header.
  const ground = async (parts: string[], blank = 0): Promise<void> => {
    const n = H.frames.length;
    const all = parts.concat(Array(blank).fill(''));
    all.forEach((p, i) => H.op('mission', 'mission.attribute', { section: 'EEMCompat', key: `deformer|${i}`, value: p }));
    H.op('mission', 'mission.attribute', { section: 'EEMCompat', key: 'deformer|h', value: [1, parts.join(''), parts.length, 9, parts] });
    await acks(all.length + 1, n);
  };
  const groundOf = (s: MissionState): string[] => Object.keys(s.mission).filter((k) => k.startsWith('EEMCompat.deformer|')).sort();

  // ---- the mission. Ids sort against the order Eden needs (waypoints first, groups last).
  let n = H.frames.length;
  const attrs: Record<string, unknown> = {};
  for (let i = 0; i < 100; i++) attrs[`a.k${String(i).padStart(3, '0')}`] = i;
  H.op('zz_grp', 'entity.create', { kind: 'Group', class: 'WEST', position: [0, 0, 0] });
  H.op('m_unit', 'entity.create', { kind: 'Object', class: 'B_Soldier_F', position: [10, 0, 1], attrs, mod: '@CBA_A3' });
  for (let i = 100; i < 140; i++) H.op('m_unit', 'entity.attribute', { key: `a.k${i}`, value: i });
  H.op('b_unit', 'entity.create', { kind: 'Object', class: 'B_Soldier_F', position: [12, 0, 1], attrs: { 'x.crew': ['z_car', 'driver', -1, ''] } });
  H.op('z_car', 'entity.create', { kind: 'Object', class: 'B_MRAP_01_F', position: [20, 0, 2], attrs: { 'a.enh_mass': 5 } });
  H.op('z_car', 'entity.transform', { scale: 2.5 });
  for (const u of ['m_unit', 'b_unit']) H.op('connection', 'connection.add', link('Group', u, 'zz_grp'));
  for (let i = 0; i < 3; i++) H.op(`a_wp${i}`, 'entity.create', { kind: 'Waypoint', class: 'Move', position: [30 + i, 0, 0], group: 'zz_grp', wpIndex: i });
  H.op('connection', 'connection.add', link('Sync', 'a_wp1', 'z_car'));
  H.op('mission', 'mission.attribute', { section: 'Intel', key: 'overcast', value: 0.4 });
  await acks(52, n);
  const bare = await save('before the ground was shaped');
  await ground(['AAA', 'BBB', 'CCC']);
  await settle();
  const v1 = await save('the castle');
  const V1 = whole(H.state); const rev1 = H.rev;

  // ---- 2: units, a waypoint and the car go, without a word about their links.
  n = H.frames.length;
  for (const id of ['b_unit', 'a_wp1', 'z_car']) H.op(id, 'entity.delete', {});
  await acks(3, n);
  await settle();
  await verify(E, 'links of deleted entities are nobody\'s desync');
  n = H.frames.length;
  H.op('a_wp2', 'entity.transform', { wpIndex: 0 });
  H.op('m_unit', 'entity.type', { objectType: 'B_medic_F' });
  H.op('m_unit', 'entity.transform', { position: [500, 0, 9], rotation: [0, 0, 90] });
  H.op('mission', 'mission.attribute', { section: 'Intel', key: 'overcast', value: 1 });
  for (let i = 0; i < 6; i++) H.op(`c_new${i}`, 'entity.create', { kind: 'Object', class: 'Land_Castle_01_F', position: [i, 5, 0] });
  await acks(10, n);
  await ground(['XXX'], 2);
  await settle();
  const v2 = await save('later');
  const V2 = whole(H.state);
  assert.notStrictEqual(V2, V1);

  // ---- 1 + 3: the editor restores. No setting was touched.
  const mark = E.ops.length;
  let r = await E.ask({ kind: 'snapshot.restore', id: v1 }, 'snapshot.restored', 'error');
  assert.strictEqual(r.kind, 'snapshot.restored', 'an editor restores by default: ' + String(r.code));
  assert.strictEqual(r.verified, true, 'the server\'s own state equals the version');
  await settle();
  assert.strictEqual(whole(E.state), V1, 'and so does the whole mission of a member: groups, ranks, scale, links, 140 attributes');
  await verify(H, 'first verify after the restore');
  const seq = E.ops.slice(mark).map((o) => ({ t: o.type, id: o.entityId, p: o.payload as Record<string, any> }));
  const at = (what: string, f: (x: { t: string; id: string; p: Record<string, any> }) => boolean): number => { const i = seq.findIndex(f); assert.ok(i >= 0, what + ' missing from the restore'); return i; };
  const made = (id: string) => at('create ' + id, (x) => x.t === 'entity.create' && x.id === id);
  const linked = (from: string) => at('link of ' + from, (x) => x.t === 'connection.add' && x.p.from === from);
  assert.strictEqual(linked('b_unit'), made('b_unit') + 1, 'a unit is put in its group at once: nobody deleted that link, the delete took it');
  assert.ok(made('z_car') < made('b_unit') && made('b_unit') < made('a_wp1') && made('a_wp1') < linked('a_wp1'));
  assert.ok(at('ground header', (x) => x.p.key === 'deformer|h') < made('z_car'), 'the ground is shaped before anything is put on it');

  // ---- 4: two restores without waiting for the first.
  const f0 = H.frames.length;
  H.send({ kind: 'snapshot.restore', id: v2 });
  H.send({ kind: 'snapshot.restore', id: v1 });
  await until('both restores answered', () => H.frames.slice(f0).filter((f) => f.kind === 'snapshot.restored' || f.kind === 'error').length >= 2);
  assert.deepStrictEqual(H.frames.slice(f0).filter((f) => f.kind === 'snapshot.restored' || f.kind === 'error').map((f) => [f.kind, f.id, f.verified]),
    [['snapshot.restored', v2, true], ['snapshot.restored', v1, true]], 'the second is judged on the mission the first left');
  await settle();
  assert.strictEqual(whole(E.state), V1);

  // ---- 5: a version from before the mod ever saved.
  r = await E.ask({ kind: 'snapshot.restore', id: bare }, 'snapshot.restored', 'error');
  assert.strictEqual(r.verified, true);
  await settle();
  assert.deepStrictEqual(groundOf(E.state), [], 'no ground in that version: the session holds none either');
  const last = E.ops.filter((o) => (o.payload as M).key === 'deformer|h').pop()!;
  assert.strictEqual('value' in (last.payload as object), false, 'the members are told it is gone (a removal has no value)');

  // ---- 6: revert to the revision of version 1.
  r = await E.ask({ kind: 'session.revert', to: rev1 }, 'revert.done', 'error');
  assert.strictEqual(r.kind, 'revert.done');
  await settle();
  assert.strictEqual(whole(H.state), V1, 'a revert lands on the same mission');

  // ---- 7: both sides shape the ground, in a different number of chunks; ours keeps chunk 1 as it was.
  await H.ask({ kind: 'branch.create', name: 'hills' }, 'branch.state');
  await ground(['A2', 'BBB', 'C2']);
  const sw = await H.ask({ kind: 'branch.switch', name: 'hills' }, 'branch.state');
  assert.strictEqual(sw.branch, 'hills');
  await ground(['T0'], 2);
  await H.ask({ kind: 'branch.switch', name: 'main' }, 'branch.state');
  const failed = await H.ask({ kind: 'branch.merge', from: 'hills', into: 'main', strategy: 'fail' }, 'branch.merged', 'branch.mergeFailed');
  assert.deepStrictEqual([failed.kind, (failed.conflicts as M[]).map((c) => c.id)], ['branch.mergeFailed', ['EEMCompat.deformer|h']], 'one conflict for the ground, not one per chunk');
  const merged = await H.ask({ kind: 'branch.merge', from: 'hills', into: 'main', strategy: 'theirs' }, 'branch.merged', 'branch.mergeFailed', 'error');
  assert.strictEqual(merged.kind, 'branch.merged');
  await until('the editor has the merge', () => E.rev >= merged.revision);
  assert.deepStrictEqual(groundOf(E.state).map((k) => (E.state.mission as M)[k]), ['T0', '', '', [1, 'T0', 1, 9, ['T0']]], 'theirs is one chunk: none of ours is left beside it');

  // ---- 8: what a heal sends back for an entity a member lost.
  const page = await E.ask({ kind: 'sync.entities', revision: E.rev, ids: ['a_wp1', 'z_car', 'm_unit'] }, 'sync.entities.page', 'error');
  const row = (id: string): M => (page.entities as M[]).find((x) => x.entityId === id)!;
  assert.deepStrictEqual([row('a_wp1').group, row('a_wp1').wpIndex, row('z_car').scale, row('m_unit').mod], ['zz_grp', 1, 2.5, '@CBA_A3']);

  // ---- 1: switched off, and the refusal says what is missing.
  await H.ask({ kind: 'lobby.settings', settings: { permissions: { restore: false } } }, 'lobby.state');
  for (const m of [{ kind: 'snapshot.restore', id: v1 }, { kind: 'session.revert', to: rev1 }]) {
    const d = await E.ask(m, 'error', 'snapshot.restored', 'revert.done');
    assert.deepStrictEqual([d.code, d.permission], ['op-denied', 'restore'], String(m.kind));
  }
  await H.ask({ kind: 'lobby.settings', settings: { permissions: { edit: false } } }, 'lobby.state');
  const no = E.frames.length;
  E.op('m_unit', 'entity.transform', { position: [1, 1, 1] });
  await until('the edit is refused', () => E.frames.slice(no).some((f) => f.kind === 'error'));
  const d = E.frames.slice(no).find((f) => f.kind === 'error')!;
  assert.deepStrictEqual([d.code, d.permission, d.entityId], ['op-denied', 'edit', 'm_unit'], 'a refused edit names the entity, a refused restore does not');
  for (const m of [H, E]) { m.run = false; m.ws.close(); }
  return 'restore / revert / merge: whole mission back, in Eden\'s order, for an editor too; bridged chunks from one side; removals told; heal pages complete';
}

module.exports = { name: 'restore order', test };
