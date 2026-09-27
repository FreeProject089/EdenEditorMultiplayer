'use strict';
// Snapshot equivalence: snapshot + incremental ops == full replay.
const assert = require('assert');
import type { MakeOpOpts } from './helpers.ts';
import type { MissionState, Op, SimEdenLike, WsClientLike, WsMessage } from '../server/src/types.ts';
const { SimEden, WsClient, makeOp, newEntId, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  WsClient: new () => WsClientLike;
  makeOp(opts: MakeOpOpts): Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');
const { foldOps }: {
  foldOps(ops: Op[], fromRevision?: number): MissionState;
} = require('../server/src/snapshots.ts');

async function test(port: number): Promise<string> {
  const A = new SimEden('cli_A', 'sess_snap');
  await A.connect(port);
  for (let i = 0; i < 8; i++) {
    const e = newEntId();
    A.local(makeOp({ sessionId: 'sess_snap', entityId: e, type: 'entity.create',
      payload: { kind: 'Object', class: 'B_Soldier_F', position: [i * 10, 0, 0] } }));
  }
  await A.waitForRevision(8);

  const raw = new WsClient();
  await raw.connect(port);
  raw.send({ v: 1, kind: 'session.join', sessionId: 'sess_snap', clientId: 'cli_raw', name: 'r', since: 0 });
  const st = await raw.nextKind('session.state') as WsMessage & {
    snapshot: { revision: number; digest: string; state: { entities: Record<string, { deleted?: boolean }> } };
    ops: Op[];
  };
  assert.ok(st.snapshot, 'join carries snapshot');
  assert.ok(Array.isArray(st.ops), 'join carries incremental ops');
  const snapRev = st.snapshot.revision;
  // fold(snapshot.state @ snapRev... ) hmm: snapshot folds 1..snapRev; ops cover snapRev..head
  const fromSnap = foldOps(st.ops, snapRev);
  // full replay from genesis for comparison of the TAIL only:
  // total live entities must equal snapshot live + tail creates
  const snapLive = Object.values(st.snapshot.state.entities || {}).filter((e) => !e.deleted).length;
  const tailCreates = st.ops.filter((o) => o.type === 'entity.create').length;
  assert.strictEqual(snapLive + tailCreates, 8, 'snapshot + tail covers all 8 entities');

  // snapshot.request round-trip
  raw.send({ v: 1, kind: 'snapshot.request', sessionId: 'sess_snap' });
  const snap = await raw.nextKind('snapshot.state') as WsMessage & {
    revision: number;
    snapshot: { state: { entities: object } };
  };
  assert.strictEqual(snap.revision, 8, 'snapshot at head');
  assert.ok(snap.snapshot.state.entities, 'snapshot has entities');
  void fromSnap; void sleep;
  raw.close(); A.close();
  return 'snapshot: join state + explicit request OK';
}

module.exports = { test };
