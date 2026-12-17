'use strict';
// Server guards against mission loss and snapshot spam:
// - restoring a version much smaller than the mission needs `confirm: true`;
// - a create's attributes stay under the server's MAX_ATTRS (a contract with the addon).
const assert = require('assert');
import type { MakeOpOpts } from './helpers.ts';
import type { Op, SimEdenLike, WsClientLike, WsMessage } from './lib/types.ts';
const { SimEden, WsClient, makeOp, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  WsClient: new () => WsClientLike;
  makeOp(opts: MakeOpOpts): Op;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');

type Sim = SimEdenLike & { resumeToken: string };
const RUN = String(Date.now() % 100000);
let entN = 0;
const eid = (): string => `ent_dl_${RUN}_${++entN}`;

// The automatic-snapshot guards (none before the seed, no duplicate, rate limit, server-made ones capped at 10,
// named kept) are unit-tested on the server itself: server-rs snapshots::tests::auto_snapshot_guards_and_pruning.
// The bulk merge resolution (byId > byKind > strategy, bad sides dropped): server-rs
// gitops::tests::merge_and_resolve_match_node and merged_states_are_what_the_rules_say.

async function until(what: string, fn: () => boolean, ms?: number): Promise<void> {
  const deadline = Date.now() + (ms || 5000);
  while (!fn()) {
    if (Date.now() > deadline) throw new Error('timeout: ' + what);
    await sleep(15);
  }
}

async function nextOf(sim: SimEdenLike, kinds: string[], ms?: number): Promise<WsMessage> {
  const deadline = Date.now() + (ms || 5000);
  for (;;) {
    for (let i = 0; i < sim.broadcasts.length; i++) {
      if (kinds.includes(String(sim.broadcasts[i].kind))) return sim.broadcasts.splice(i, 1)[0];
    }
    if (Date.now() > deadline) throw new Error('no ' + kinds.join('/'));
    await sleep(15);
  }
}

async function restoreConfirm(port: number): Promise<string> {
  const sid = 'sess_dl_rs_' + RUN;
  const raw = new WsClient();
  await raw.connect(port);
  raw.send({ v: 1, kind: 'session.create', sessionId: sid, clientId: 'dl_host', name: 'dl_host' } as WsMessage);
  const created = await raw.nextKind('session.created');
  const H = new SimEden('dl_host', sid) as Sim;
  H.resumeToken = created.resumeToken as string;
  await H.connect(port);
  raw.close();
  const send = (msg: Record<string, unknown>): void => H.ws.send(Object.assign({ v: 1, sessionId: sid }, msg) as unknown as WsMessage);
  try {
    const first = eid();
    H.local(makeOp({ sessionId: sid, entityId: first, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [0, 0, 0] } }));
    await until('first entity', () => !!H.state.entities[first]);
    send({ kind: 'snapshot.create', label: 'one entity' });
    const small = await H.waitFor('snapshot.saved') as WsMessage & { id: string };
    const more: string[] = [];
    for (let i = 0; i < 5; i++) {
      const id = eid(); more.push(id);
      H.local(makeOp({ sessionId: sid, entityId: id, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [i + 1, 0, 0] } }));
    }
    await until('six entities', () => more.every((id) => !!H.state.entities[id]));
    H.broadcasts.length = 0;
    send({ kind: 'snapshot.restore', id: small.id });
    const refused = await nextOf(H, ['error', 'snapshot.restored']);
    assert.strictEqual(refused.kind, 'error', 'a restore to 1 entity from 6 is not applied without a confirmation');
    assert.strictEqual(refused.code, 'restore-shrinks');
    assert.deepStrictEqual([refused.current, refused.target, refused.snapshotId], [6, 1, small.id], 'the refusal carries both counts');
    assert.ok(more.every((id) => !H.state.entities[id].deleted), 'nothing was deleted by the refused restore');
    send({ kind: 'snapshot.restore', id: small.id, mode: 'local' });
    const refusedLocal = await nextOf(H, ['error', 'snapshot.state']);
    assert.deepStrictEqual([refusedLocal.kind, refusedLocal.code, refusedLocal.mode], ['error', 'restore-shrinks', 'local'], 'the requester-only rewind is gated the same way');
    send({ kind: 'snapshot.restore', id: small.id, mode: 'local', confirm: true });
    const localDone = await nextOf(H, ['error', 'snapshot.state', 'snapshot.restored']) as WsMessage & { restore?: boolean };
    assert.deepStrictEqual([localDone.kind, localDone.restore], ['snapshot.state', true], 'a confirmed local restore answers the requester with the old version');
    send({ kind: 'snapshot.restore', id: small.id });
    const stillSix = await nextOf(H, ['error', 'snapshot.restored']);
    assert.deepStrictEqual([stillSix.code, stillSix.current], ['restore-shrinks', 6], 'the confirmed local restore left the shared mission at 6 entities');
    send({ kind: 'snapshot.restore', id: small.id, confirm: true });
    const done = await nextOf(H, ['error', 'snapshot.restored']);
    assert.strictEqual(done.kind, 'snapshot.restored', 'with confirm: true the restore runs');
    await until('restored', () => more.every((id) => !H.state.entities[id] || H.state.entities[id].deleted === true));
  } finally {
    H.close();
  }
  return 'restore to a much smaller version: refused with counts, applied with confirm';
}

/** A create op carries name/description/init, the x.* extension attributes and at most N generic
 *  a.* ones (fn_genForCreate); together they must stay under the server's MAX_ATTRS, or the
 *  whole create is refused (op-bad-attrs). The engine-native names (unitLoadout...) are listed
 *  before any mod attribute in fn_attrSpec, so a mod adding many cannot push them out. */
function attrContract(): string {
  const fs = require('fs');
  const path = require('path');
  const root = path.join(__dirname, '..');
  const proto = fs.readFileSync(path.join(root, 'server-rs/src/protocol.rs'), 'utf8');
  const max = Number((/pub const MAX_ATTRS: usize = (\d+);/.exec(proto) || [])[1]);
  const gen = fs.readFileSync(path.join(root, 'addon/functions/fn_genForCreate.sqf'), 'utf8');
  // The cap is a literal or a variable read with a default (getVariable ["EEM_genCreateMaxKeys", 100]): the default is what ships.
  const capRef = (/\(count _kept\) < (\d+|_\w+)/.exec(gen) || [])[1] || '';
  const capDef = new RegExp(capRef + ' = [^\\n]*?getVariable \\["\\w+", (\\d+)\\]').exec(gen);
  const genCap = /^\d+$/.test(capRef) ? Number(capRef) : Number(capDef ? capDef[1] : NaN);
  const ext = fs.readFileSync(path.join(root, 'addon/functions/fn_extSpec.sqf'), 'utf8');
  const extNames = new Set((ext.match(/\["[A-Za-z0-9_]+", (?:true|false)\]/g) || []).map((x: string) => x));
  assert.ok(max > 0, 'pattern no longer matches server-rs/src/protocol.rs: MAX_ATTRS moved; update attrContract in this test');
  assert.ok(genCap > 0, 'pattern no longer matches addon/functions/fn_genForCreate.sqf: the per-create cap on generic attributes ("(count _kept) < N") moved; update attrContract in this test');
  assert.ok(genCap + 3 + extNames.size < max, `a create carries at most ${genCap} + 3 + ${extNames.size} attributes, the server accepts ${max}`);
  const spec = fs.readFileSync(path.join(root, 'addon/functions/fn_attrSpec.sqf'), 'utf8');
  const iExtra = spec.indexOf('forEach (missionNamespace getVariable ["EEM_attrExtra"');
  const iCfg = spec.indexOf('} forEach _cfgs;');
  assert.ok(iExtra > 0 && iCfg > 0 && iExtra < iCfg, 'fn_attrSpec lists EEM_attrExtra (unitLoadout...) before the config attributes');
  return `attrs: create <= ${genCap + 3 + extNames.size} < MAX_ATTRS ${max}, native names first`;
}

async function test(port: number): Promise<string> {
  const parts = [attrContract(), await restoreConfirm(port)];
  return 'data-loss guards: ' + parts.join(' | ');
}

module.exports = { test };
