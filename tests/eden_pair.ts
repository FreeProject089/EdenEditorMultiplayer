'use strict';
// EEM PAIR TEST — one real Arma 3 Eden instance + one real Node client.
//
// This is the missing half of the engine verification. The in-engine autotest
// (fn_autotest.sqf, AT1..AT16) drives remote ops SYNTHETICALLY through crafted
// snapshots, so it never proves that a genuine client, over a genuine socket,
// can change the engine's mission and have the engine accept it. AT17 closes
// that gap: this script acts as the second client, drives a real create, and
// reads the engine's verdict back over the mission-attribute channel.
//
//   node tests/eden_pair.ts --port 8090 --session sess_pair
//
// It prints PASS/FAIL and exits non-zero on failure, so it can be pasted into
// a PR as evidence. Requires a human to launch Arma (Eden) with @EEM loaded
// and the SAME session id — see docs/PAIR_TEST.md.
//
// UNVERIFIED in this environment: Arma 3 needs a display and a real Eden
// session, so the engine half of this test has not been executed here. The
// server/protocol half is exercised continuously by the rest of tests/.
const assert = require('assert');
import type { SimEdenLike, WsMessage } from '../server/src/types.ts';
const { SimEden, makeOp, newEntId, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  makeOp(opts: { clientId?: string; sessionId?: string; entityId: string; type: string; payload?: unknown; baseRevision?: number }): import('../server/src/types.ts').Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');

function arg(name: string, def: string): string {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

const PORT = parseInt(arg('--port', '8090'), 10);
const SESSION = arg('--session', 'sess_pair');
const WAIT_S = parseInt(arg('--wait', '90'), 10);

function t0(): number { return Date.now(); }
function el(): string { return ((Date.now() - t0()) / 1000).toFixed(1) + 's'; }
function say(msg: string): void { console.log('[' + el().padStart(6) + '] ' + msg); }

async function main(): Promise<void> {
  say('connecting as peer client to ws://127.0.0.1:' + PORT + ' session ' + SESSION);
  const peer = new SimEden('cli_pair_node', SESSION);
  try {
    await peer.connect(PORT);
  } catch (e) {
    say('FATAL: cannot reach the EEM server on :' + PORT + ' — is it running? (' + (e instanceof Error ? e.message : e) + ')');
    process.exit(2);
  }
  say('connected. lastApplied=' + peer.lastApplied);

  // ---- wait for the Eden instance to show up in the lobby ----
  say('waiting up to ' + WAIT_S + 's for a second client (Arma/Eden)…');
  let sawEden = false;
  const deadline = Date.now() + WAIT_S * 1000;
  while (Date.now() < deadline) {
    const st = peer.broadcasts.filter((b: WsMessage) => b.kind === 'lobby.state').pop() as { clients?: { clientId: string }[] } | undefined;
    if (st && st.clients && st.clients.length >= 2) { sawEden = true; break; }
    await sleep(500);
  }
  if (!sawEden) {
    say('FATAL: no second client appeared in the lobby within ' + WAIT_S + 's.');
    say('       Launch Arma 3 with -mod=@EEM, open Eden, and set the mission');
    say('       attribute EEM_session = ' + SESSION + ' (see docs/PAIR_TEST.md).');
    process.exit(2);
  }
  say('second client detected — driving the pair test');

  // ---- publish the command + the position the engine must end up with ----
  // Position is a plain map-relative offset: the engine compares against what
  // we send, and fn_atPos-style worldSize centring is not knowable from here.
  const uuid = newEntId();
  const pos = [4321, 1234, 77];
  const headBefore = peer.lastApplied;

  peer.local(makeOp({ sessionId: SESSION, entityId: 'mission', type: 'mission.attribute',
    payload: { section: 'Scenario', key: 'EEM_pair_cmd', value: uuid } }));
  peer.local(makeOp({ sessionId: SESSION, entityId: 'mission', type: 'mission.attribute',
    payload: { section: 'Scenario', key: 'EEM_pair_pos', value: pos.join(',') } }));
  say('published EEM_pair_cmd=' + uuid + ' pos=' + pos.join(','));

  // The real create, from a real client, through the real server.
  peer.local(makeOp({ sessionId: SESSION, entityId: uuid, type: 'entity.create',
    payload: { kind: 'Object', class: 'B_Soldier_F', position: pos } }));
  say('submitted entity.create for ' + uuid);

  // ---- read the engine's verdict back ----
  say('waiting for EEM_pair_result from the engine (up to 90s)…');
  let result = '';
  const rdeadline = Date.now() + 90 * 1000;
  while (Date.now() < rdeadline) {
    const m = peer.state.mission || {};
    const v = m['Scenario.EEM_pair_result'];
    if (typeof v === 'string' && v !== '') { result = v; break; }
    await sleep(400);
  }

  const headAfter = peer.lastApplied;
  say('peer lastApplied ' + headBefore + ' -> ' + headAfter);

  if (!result) {
    say('FATAL: the engine never answered on EEM_pair_result.');
    say('       Check the RPT for [EEM-AT] AT17 lines.');
    say('       If AT17 logged SKIP, the autotest had already finished before we');
    say('       connected — reopen Eden after this script is waiting.');
    process.exit(1);
  }

  say('engine verdict: ' + result);
  // Engine format: apply=<bool>,pos=<bool>,noEcho=<bool>|rev=<n>  (see AT17).
  const head = (result.split('|')[0] || '');
  const kv: Record<string, string> = {};
  for (const f of head.split(',')) { const i = f.indexOf('='); if (i > 0) kv[f.slice(0, i)] = f.slice(i + 1); }
  const truthy = (v: string | undefined): boolean => v === 'true' || v === '1';
  const applyOk = truthy(kv.apply);
  const posOk = truthy(kv.pos);
  const noEchoOk = truthy(kv.noEcho);

  // Independently verify the peer's own view: the op must be in our history
  // and the folded state must contain our object.
  const seen = peer.allOps.some((o) => o.entityId === uuid && o.type === 'entity.create');
  assert.ok(seen, 'peer: own create is in the applied history');
  const ent = (peer.state.entities || {})[uuid];
  assert.ok(ent && !ent.deleted, 'peer: folded state contains the created entity');
  assert.deepStrictEqual(ent.position, pos, 'peer: folded position matches what we sent');

  assert.ok(applyOk, 'engine: applied the peer\'s create (AT17.pairApply)');
  assert.ok(posOk, 'engine: position round-tripped (AT17.pairPos)');
  assert.ok(noEchoOk, 'engine: no echo back out (AT17.pairNoEcho)');

  say('PASS — real Eden client and real Node client converged through the server.');
  say('engine applied=' + applyOk + ' pos=' + posOk + ' noEcho=' + noEchoOk
    + ' | peer applied ' + (headAfter - headBefore) + ' op(s) (rev ' + headBefore + ' -> ' + headAfter + ')');
  peer.close();
  process.exit(0);
}

main().catch((e) => {
  say('FATAL: ' + (e instanceof Error ? (e.stack || e.message) : String(e)));
  process.exit(1);
});
