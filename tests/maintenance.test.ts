'use strict';
// Maintenance: snapshots (create/list/ring), sync.verify (ok + mismatch),
// presence fan-out with names. Real server over real sockets.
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

async function test(port: number): Promise<string> {
  const A = new SimEden('cli_A', 'sess_maint');
  await A.connect(port);
  const ent = newEntId();
  A.local(makeOp({ sessionId: 'sess_maint', entityId: ent, type: 'entity.create',
    payload: { kind: 'Object', class: 'B_Soldier_F', position: [1, 2, 3] } }));
  await A.waitForRevision(1);

  const raw = new WsClient();
  await raw.connect(port);
  raw.send({ v: 1, kind: 'session.join', sessionId: 'sess_maint', clientId: 'cli_raw', name: 'Raw', since: 0 });
  await raw.nextKind('session.state');

  // snapshot.create -> snapshot.saved broadcast with digest
  raw.send({ v: 1, kind: 'snapshot.create', sessionId: 'sess_maint', label: 'test-point' });
  const saved = await raw.nextKind('snapshot.saved', 5000) as WsMessage & { label: string; digest: string };
  assert.strictEqual(saved.label, 'test-point', 'snapshot label round-trips');
  assert.ok(/^[0-9a-f]{8}$/.test(saved.digest), 'digest is hex8, got ' + saved.digest);

  // snapshot.list shows the ring
  raw.send({ v: 1, kind: 'snapshot.list', sessionId: 'sess_maint' });
  const list = await raw.nextKind('snapshot.list', 5000) as WsMessage & { snapshots: { digest: string }[] };
  assert.ok(Array.isArray(list.snapshots) && list.snapshots.length >= 1, 'list non-empty');
  assert.strictEqual(list.snapshots[list.snapshots.length - 1].digest, saved.digest, 'list head matches');

  // sync.verify with the CORRECT digest (fold local state like the server)
  const { foldOps, digestState }: {
    foldOps(ops: Op[], fromRevision?: number): MissionState;
    digestState(state: MissionState): string;
  } = require('../server/src/snapshots.ts');
  const st = foldOps([{ revision: 1, entityId: ent, type: 'entity.create',
    payload: { kind: 'Object', class: 'B_Soldier_F', position: [1, 2, 3] } } as unknown as Op], 0);
  raw.send({ v: 1, kind: 'sync.verify', sessionId: 'sess_maint', revision: 1, digest: digestState(st) });
  const ok = await raw.nextKind('sync.ok', 5000);
  assert.strictEqual(ok.revision, 1, 'verify ok');

  // sync.verify with a WRONG digest -> mismatch (never silent)
  raw.send({ v: 1, kind: 'sync.verify', sessionId: 'sess_maint', revision: 1, digest: 'deadbeef' });
  const mm = await raw.nextKind('sync.mismatch', 5000) as WsMessage & { expected: string };
  assert.ok(/^[0-9a-f]{8}$/.test(mm.expected), 'mismatch carries expected digest');

  // presence fan-out carries display names
  A.presence([ent], [[10, 20, 30], 90]);
  const pres = await raw.nextKind('presence.state', 5000) as WsMessage & {
    clients: { clientId: string; name: string; selection: string[] }[];
  };
  const row = pres.clients.find((c) => c.clientId === 'cli_A');
  assert.ok(row, 'presence row present');
  assert.strictEqual(row && row.name, 'cli_A', 'presence carries name');
  assert.deepStrictEqual(row && row.selection, [ent], 'presence carries selection');

  raw.close(); A.close();
  return 'maintenance: snapshot create/list/digest, verify ok/mismatch, presence names OK';
}

module.exports = { test };
