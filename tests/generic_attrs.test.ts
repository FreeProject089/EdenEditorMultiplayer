'use strict';
// Generic attribute sync ("a." keys), the code gate (allowInit) and its default,
// through the real server on real sockets. Additive protocol: v:1 unchanged.
const assert = require('assert');
import type { MakeOpOpts } from './helpers.ts';
import type { Op, WsClientLike, WsMessage } from './lib/types.ts';
const { WsClient, makeOp, newEntId }: {
  WsClient: new () => WsClientLike;
  makeOp(opts: MakeOpOpts): Op;
  newEntId(): string;
} = require('./helpers.ts');
const { digestState, emptyMissionState, applyOpToState }: {
  digestState(s: unknown): string;
  emptyMissionState(): unknown;
  applyOpToState(s: unknown, op: Op): unknown;
} = require('./lib/model.ts');

async function open(port: number, clientId: string, join: Record<string, unknown>): Promise<WsClientLike> {
  const ws = new WsClient();
  await ws.connect(port);
  ws.send(Object.assign({ v: 1, kind: 'session.join', name: clientId, since: 0 }, join, { clientId }) as WsMessage);
  return ws;
}

/** Submit one op and return the first of ack / rejected / error. */
async function submit(ws: WsClientLike, sid: string, o: Partial<MakeOpOpts> & { type: string; entityId: string }): Promise<WsMessage> {
  const op = makeOp(Object.assign({ sessionId: sid }, o) as MakeOpOpts);
  ws.send({ v: 1, kind: 'op.submit', op } as WsMessage);
  const deadline = Date.now() + 5000;
  for (;;) {
    const remain = deadline - Date.now();
    if (remain <= 0) throw new Error('no answer to op ' + o.type);
    const m = await ws.next(remain);
    if (m.kind === 'op.ack' || m.kind === 'op.rejected' || m.kind === 'error') return m;
  }
}

/** Consume lobby.state frames until allowInit has the wanted value (older broadcasts park first). */
async function lobbyAllow(ws: WsClientLike, want: boolean): Promise<boolean> {
  for (let i = 0; i < 20; i++) {
    const m = await ws.nextKind('lobby.state', 5000) as WsMessage & { settings: { allowInit: boolean } };
    if (m.settings.allowInit === want) return true;
  }
  return false;
}

async function test(port: number): Promise<string> {
  // ---- a private session defaults to code sync ON, a public one to OFF ----
  const priv = await open(port, 'cli_ph', { kind: 'session.create', sessionId: 'sess_gen_priv', visibility: 'private', name: 'PH' });
  const pst = await priv.nextKind('session.state', 5000) as WsMessage & { session: { settings: { allowInit: boolean } } };
  assert.strictEqual(pst.session.settings.allowInit, true, 'private session: allowInit defaults on');
  const pub = await open(port, 'cli_uh', { kind: 'session.create', sessionId: 'sess_gen_pub', visibility: 'public', name: 'UH' });
  const ust = await pub.nextKind('session.state', 5000) as WsMessage & { session: { settings: { allowInit: boolean } } };
  assert.strictEqual(ust.session.settings.allowInit, false, 'public session: allowInit defaults off');
  const expl = await open(port, 'cli_xh', { kind: 'session.create', sessionId: 'sess_gen_expl', visibility: 'private', allowInit: false, name: 'XH' });
  const xst = await expl.nextKind('session.state', 5000) as WsMessage & { session: { settings: { allowInit: boolean } } };
  assert.strictEqual(xst.session.settings.allowInit, false, 'an explicit allowInit:false wins over the private default');
  expl.close();

  // ---- generic attributes: accepted, folded, relayed ----
  const sid = 'sess_gen_priv';
  const unit = newEntId();
  const loadout = [[['arifle_MX_F', '', '', '', ['30Rnd_65x39_caseless_mag', 30], [], ''], [], [], ['U_B_CombatUniform_mcam', [['FirstAidKit', 1]]], [], [], 'H_HelmetB', '', [], ['ItemMap', '', '', 'ItemCompass', 'ItemWatch', '']], []];
  let r = await submit(priv, sid, { entityId: unit, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [1, 2, 3], rotation: [0, 0, 0], attrs: { 'a.unitLoadout': loadout, 'a.ammoBox': '[]', 'a.skill': 0.8, 'a.hideObject': false } } });
  assert.strictEqual(r.kind, 'op.ack', 'create with generic attrs accepted: ' + JSON.stringify(r));
  r = await submit(priv, sid, { entityId: unit, type: 'entity.attribute', payload: { key: 'a.VehicleCustomization', value: [['Camo_01', 1], ['Hide_Door', 0]] } });
  assert.strictEqual(r.kind, 'op.ack', 'nested array attribute accepted');
  r = await submit(priv, sid, { entityId: unit, type: 'entity.attribute', payload: { key: 'a._layer', value: 'Blufor/Convoy' } });
  assert.strictEqual(r.kind, 'op.ack', 'layer path attribute accepted');

  // A late joiner receives them in the tail.
  const joiner = await open(port, 'cli_late', { sessionId: sid, name: 'Late' });
  const js = await joiner.nextKind('session.state', 5000) as WsMessage & { ops?: Op[]; snapshot?: { state: unknown } };
  let st = (js.snapshot && js.snapshot.state) ? js.snapshot.state : emptyMissionState();
  for (const op of (js.ops || [])) st = applyOpToState(st, op);
  const folded = (st as { entities: Record<string, { attrs: Record<string, unknown> }> }).entities[unit];
  assert.ok(folded, 'unit present in the late joiner tail');
  assert.deepStrictEqual(folded.attrs['a.unitLoadout'], loadout, 'loadout travels intact');
  assert.deepStrictEqual(folded.attrs['a.VehicleCustomization'], [['Camo_01', 1], ['Hide_Door', 0]], 'customisation travels intact');
  assert.strictEqual(folded.attrs['a._layer'], 'Blufor/Convoy', 'layer path travels intact');

  // ---- refused shapes ----
  const bad: [string, unknown][] = [
    ['a.has space', 1], ['a.', 1], ['a.' + 'x'.repeat(70), 1], ['a.obj', { nested: 1 }], ['a.nul', null],
    ['a.deep', [[[[[[[[1]]]]]]]]], ['a.long', 'y'.repeat(20001)], ['a.inf', [1e13]]
  ];
  for (const [k, v] of bad) {
    r = await submit(priv, sid, { entityId: unit, type: 'entity.attribute', payload: { key: k, value: v } });
    assert.strictEqual(r.kind, 'error', `refused: ${k}`);
    assert.strictEqual(r.code, 'op-bad-attrs', `code for ${k}`);
  }
  r = await submit(priv, sid, { entityId: newEntId(), type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', attrs: { 'a.fine': 1, 'a.bad': { x: 1 } } } });
  assert.strictEqual(r.code, 'op-bad-attrs', 'a bad generic value inside a create is refused');

  // ---- bounds: a full modded loadout fits, a hostile one does not ----
  const stacks = (n: number): unknown[] => Array.from({ length: n }, (_, i) => ['ACE_item_' + i, 3]);
  r = await submit(priv, sid, { entityId: unit, type: 'entity.attribute', payload: { key: 'a.unitLoadout', value: [[], [], [], ['U_B', stacks(900)], ['V_B', stacks(400)], ['B_Bag', stacks(500)]] } });
  assert.strictEqual(r.kind, 'op.ack', 'an ACE-sized loadout (about 5400 values, 60 KB) is accepted: ' + JSON.stringify(r));
  r = await submit(priv, sid, { entityId: unit, type: 'entity.attribute', payload: { key: 'a.unitLoadout', value: stacks(2100) } });
  assert.strictEqual(r.code, 'op-bad-attrs', 'more than 6000 values is still refused');

  // ---- digest excludes generic attributes (a peer that skipped one still agrees) ----
  const base = makeOp({ sessionId: 's', entityId: 'ent_d', type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [1, 1, 1], rotation: [0, 0, 0] } });
  const withA = makeOp({ sessionId: 's', entityId: 'ent_d', type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [1, 1, 1], rotation: [0, 0, 0], attrs: { 'a.unitLoadout': loadout } } });
  base.revision = 1; withA.revision = 1;
  assert.strictEqual(digestState(applyOpToState(emptyMissionState(), base)), digestState(applyOpToState(emptyMissionState(), withA)), 'a.* keys are not part of the digest');

  // ---- code gate ----
  for (const [k, v] of [['init', 'this setVariable ["a",1]'], ['x.condition', 'true'], ['a.onActivation', 'hint "x"']] as [string, string][]) {
    r = await submit(priv, sid, { entityId: unit, type: 'entity.attribute', payload: { key: k, value: v } });
    assert.strictEqual(r.kind, 'op.ack', 'code accepted while allowInit is on: ' + k);
  }
  priv.send({ v: 1, kind: 'lobby.settings', sessionId: sid, settings: { allowInit: false } } as WsMessage);
  assert.ok(await lobbyAllow(priv, false), 'toggle broadcast to the host');
  assert.ok(await lobbyAllow(joiner, false), 'members see the new value');
  for (const [k, v] of [['init', 'hint "x"'], ['x.onActivation', 'hint "x"'], ['a.condition', 'true']] as [string, string][]) {
    r = await submit(priv, sid, { entityId: unit, type: 'entity.attribute', payload: { key: k, value: v } });
    assert.strictEqual(r.kind, 'op.rejected', 'code refused while allowInit is off: ' + k);
    assert.strictEqual(r.code, 'code-disabled');
  }
  r = await submit(priv, sid, { entityId: newEntId(), type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', attrs: { init: 'hint 1' } } });
  assert.strictEqual(r.code, 'code-disabled', 'code inside a create is refused too');
  r = await submit(priv, sid, { entityId: unit, type: 'entity.attribute', payload: { key: 'a.codeLength', value: 5 } });
  assert.strictEqual(r.kind, 'op.ack', 'only text can be code: a number passes');
  r = await submit(priv, sid, { entityId: unit, type: 'entity.attribute', payload: { key: 'init', value: '' } });
  assert.strictEqual(r.kind, 'op.ack', 'clearing code is always allowed');

  joiner.send({ v: 1, kind: 'lobby.settings', sessionId: sid, settings: { allowInit: true } } as WsMessage);
  const den = await joiner.nextKind('error', 5000);
  assert.strictEqual(den.code, 'lobby-denied', 'allowInit is host only');

  priv.close(); pub.close(); joiner.close();

  // A text holding "<execute" is a diary link that runs SQF when clicked. The Node server does not
  // filter it (the Rust server does: server-rs/tests/wire.rs code_off_refuses_execute_links...), so the
  // client gate is the only one: the three SQF readers must keep treating it as code while code is off.
  const fs = require('fs');
  const path = require('path');
  for (const f of ['fn_attrAllowed', 'fn_compatRule', 'fn_genRead']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'addon', 'functions', f + '.sqf'), 'utf8');
    assert.ok(src.includes('"<execute"'), `addon/functions/${f}.sqf no longer treats a diary "<execute" link as code: with code off, a briefing link would run SQF on every client`);
  }
  return 'generic attrs: a.* accepted/folded/refused, digest-neutral, code gate + private default + host-only toggle, <execute> links are code in the SQF readers OK';
}

module.exports = { test };
