'use strict';
// Harness self-test for the Eden pair script (tests/eden_pair.ts).
//
// eden_pair.ts drives a REAL Arma/Eden client, which cannot run here. This
// test proves the harness half is correct by standing in a protocol-level
// stand-in for the engine: it answers EEM_pair_cmd / EEM_pair_pos with an
// EEM_pair_result exactly the way fn_autotest.sqf AT17 does. If the harness
// or the channel contract is wrong, this fails.
//
// This does NOT verify the engine. It verifies the wiring we control.
const assert = require('assert');
import type { MissionState, Op, SimEdenLike } from '../server/src/types.ts';
const { SimEden, makeOp, newEntId, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  makeOp(opts: { clientId?: string; sessionId?: string; entityId: string; type: string; payload?: unknown; baseRevision?: number }): Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');

async function test(port: number): Promise<string> {
  // The stand-in engine: a second SimEden that watches the mission-attribute
  // channel and mirrors AT17's contract.
  const engine = new SimEden('cli_engine_sim', 'sess_pairsim');
  await engine.connect(port);

  let answered = false;
  const pump = async (): Promise<void> => {
    for (;;) {
      await sleep(60);
      if (answered) return;
      const m = engine.state.mission || {};
      const cmd = m['Scenario.EEM_pair_cmd'];
      const posRaw = m['Scenario.EEM_pair_pos'];
      if (typeof cmd !== 'string' || cmd === '' || typeof posRaw !== 'string' || posRaw === '') continue;
      const parts = posRaw.split(',').map(Number);
      assert.strictEqual(parts.length, 3, 'stand-in: peer published a 3-component position, got ' + posRaw);

      // Mirror what the real engine does: create the entity, then report.
      engine.local(makeOp({ sessionId: 'sess_pairsim', entityId: cmd, type: 'entity.create',
        payload: { kind: 'Object', class: 'B_Soldier_F', position: parts } }));
      await engine.waitForRevision(engine.lastApplied + 1, 8000);
      const ent = (engine.state.entities || {})[cmd];
      const applied = !!(ent && !ent.deleted);
      const posOk = applied && !!(ent.position || []).length && Math.abs((ent.position as number[])[0] - parts[0]) < 1;
      const noEcho = engine.emitted === 1; // exactly the create, nothing echoed

      engine.local(makeOp({ sessionId: 'sess_pairsim', entityId: 'mission', type: 'mission.attribute',
        payload: { section: 'Scenario', key: 'EEM_pair_result',
          value: 'apply=' + applied + ',pos=' + posOk + ',noEcho=' + noEcho + '|rev=' + engine.lastApplied } }));
      answered = true;
      return;
    }
  };
  const p = pump();

  // The peer, doing exactly what eden_pair.ts does.
  const peer = new SimEden('cli_pair_node', 'sess_pairsim');
  await peer.connect(port);
  const uuid = newEntId();
  const pos = [4321, 1234, 77];
  const headBefore = peer.lastApplied;

  peer.local(makeOp({ sessionId: 'sess_pairsim', entityId: 'mission', type: 'mission.attribute',
    payload: { section: 'Scenario', key: 'EEM_pair_cmd', value: uuid } }));
  peer.local(makeOp({ sessionId: 'sess_pairsim', entityId: 'mission', type: 'mission.attribute',
    payload: { section: 'Scenario', key: 'EEM_pair_pos', value: pos.join(',') } }));
  peer.local(makeOp({ sessionId: 'sess_pairsim', entityId: uuid, type: 'entity.create',
    payload: { kind: 'Object', class: 'B_Soldier_F', position: pos } }));

  // The three assertions eden_pair.ts makes, reproduced here.
  let result = '';
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const v = (peer.state.mission || {})['Scenario.EEM_pair_result'];
    if (typeof v === 'string' && v !== '') { result = v; break; }
    await sleep(100);
  }
  assert.ok(result, 'stand-in: the engine answered on EEM_pair_result');

  const flags = (result.split('|')[0] || '').split(',');
  const kv: Record<string, string> = {};
  for (const f of flags) { const i = f.indexOf('='); if (i > 0) kv[f.slice(0, i)] = f.slice(i + 1); }
  assert.strictEqual(kv.apply, 'true', 'channel: apply flag parses true, got ' + result);
  assert.strictEqual(kv.pos, 'true', 'channel: pos flag parses true, got ' + result);
  assert.strictEqual(kv.noEcho, 'true', 'channel: noEcho flag parses true, got ' + result);

  const seen = peer.allOps.some((o) => o.entityId === uuid && o.type === 'entity.create');
  assert.ok(seen, "peer: own create is in the applied history");
  const ent = (peer.state.entities || {})[uuid];
  assert.ok(ent && !ent.deleted, 'peer: folded state contains the created entity');
  assert.deepStrictEqual(ent.position, pos, 'peer: folded position matches what we sent');
  assert.ok(peer.lastApplied > headBefore, 'peer: revisions advanced');

  await p;
  peer.close(); engine.close();
  return 'pair harness: EEM_pair_cmd/pos/result channel round-trips, peer assertions hold against a stand-in engine';
}

module.exports = { test };
