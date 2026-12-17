'use strict';
// A trigger placed by hand in Eden, as the addon puts it on the wire (fn_hashEntity +
// fn_makeCreateOp): kind Trigger, class EmptyDetector, catIndex 2 through the kind, x.* area /
// activation / timeout / text, code keys left out while code sync is off.
// Root cause pinned here: Eden reads a trigger's rotation as a scalar (Cfg3DEN Trigger >>
// Rotation is an EditZ), the create carried it as-is and the server refused the whole create
// with op-bad-rotation, so no peer ever saw the trigger. The addon now widens it to [0,0,dir].
const assert = require('assert');
import type { MakeOpOpts } from './helpers.ts';
import type { Op, SimEdenLike, WsClientLike, WsMessage } from './lib/types.ts';
const { SimEden, WsClient, makeOp, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  WsClient: new () => WsClientLike;
  makeOp(opts: MakeOpOpts): Op;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');

const RUN = String(Date.now() % 100000);

async function until(what: string, fn: () => boolean, ms?: number): Promise<void> {
  const deadline = Date.now() + (ms || 5000);
  while (!fn()) {
    if (Date.now() > deadline) throw new Error('timeout: ' + what);
    await sleep(15);
  }
}

async function nextError(sim: SimEdenLike, ms: number): Promise<string> {
  const deadline = Date.now() + ms;
  for (;;) {
    for (let i = 0; i < sim.broadcasts.length; i++) {
      const m = sim.broadcasts[i];
      if (m.kind === 'error' || m.kind === 'op.rejected') { sim.broadcasts.splice(i, 1); return String(m.code); }
    }
    if (Date.now() > deadline) return '';
    await sleep(15);
  }
}

function triggerCreate(sid: string, id: string, rotation: unknown, attrs: Record<string, unknown>): Op {
  return makeOp({ sessionId: sid, entityId: id, type: 'entity.create', payload: { kind: 'Trigger', class: 'EmptyDetector', position: [1200.5, 3400.25, 0], rotation, attrs } as never });
}

// What fn_extRead returns for a default trigger (measured in AT63, r182549 RPT 11:51:48).
const DEFAULT_EXT = {
  'x.text': '', 'x.IsRectangle': false, 'x.TriggerType': 'NONE', 'x.ActivationBy': 'NONE', 'x.activationByOwner': 'VEHICLE',
  'x.activationType': 0, 'x.repeatable': false, 'x.triggerInterval': 0.5, 'x.interuptable': false, 'x.timeout': [0, 0, 0]
};

async function test(port: number): Promise<string> {
  const sid = 'sess_trg_' + RUN;
  const raw = new WsClient();
  await raw.connect(port);
  raw.send({ v: 1, kind: 'session.create', sessionId: sid, clientId: 'trg_a', name: 'trg_a', visibility: 'public' } as WsMessage);
  const created = await raw.nextKind('session.created');
  const A = new SimEden('trg_a', sid) as SimEdenLike & { resumeToken: string };
  A.resumeToken = created.resumeToken as string;
  await A.connect(port);
  raw.close();
  const B = new SimEden('trg_b', sid);
  await B.connect(port);
  const parts: string[] = [];
  try {
    // 1. The pre-fix wire form: scalar rotation. Refused as a whole.
    A.broadcasts.length = 0;
    const bad = 'ent_trg_scalar_' + RUN;
    A.ws.send({ v: 1, kind: 'op.submit', op: Object.assign(triggerCreate(sid, bad, 45, DEFAULT_EXT), { clientId: 'trg_a', sessionId: sid }) } as WsMessage);
    assert.strictEqual(await nextError(A, 3000), 'op-bad-rotation', 'a scalar rotation refuses the whole trigger create');
    await sleep(150);
    assert.ok(!B.state.entities[bad], 'the peer never sees it');
    parts.push('scalar rotation -> op-bad-rotation (the bug)');

    // 2. Default trigger as the fixed addon sends it.
    const t1 = 'ent_trg_default_' + RUN;
    A.local(triggerCreate(sid, t1, [0, 0, 45], DEFAULT_EXT));
    await until('default trigger on the peer', () => !!B.state.entities[t1]);
    assert.strictEqual(B.state.entities[t1].kind, 'Trigger');
    assert.strictEqual(B.state.entities[t1].class, 'EmptyDetector');

    // 3. Area, activation, timeout, text set; code keys absent (code sync off on a public session).
    const t2 = 'ent_trg_set_' + RUN;
    const setExt = Object.assign({}, DEFAULT_EXT, {
      'x.text': 'Ambush', 'x.size3': [120, 40, -1], 'x.IsRectangle': true, 'x.ActivationBy': 'WEST', 'x.activationType': 'PRESENT',
      'x.repeatable': true, 'x.timeout': [5, 10, 20], 'x.interuptable': true, 'a.isServerOnly': true, 'a.sound': '$NONE$'
    });
    A.local(triggerCreate(sid, t2, [0, 0, 0], setExt));
    await until('set trigger on the peer', () => !!B.state.entities[t2]);
    const attrs = (B.state.entities[t2].attrs || {}) as Record<string, unknown>;
    assert.deepStrictEqual([attrs['x.text'], attrs['x.size3'], attrs['x.ActivationBy'], attrs['x.timeout']], ['Ambush', [120, 40, -1], 'WEST', [5, 10, 20]], 'area, activation, timeout and text arrive');

    // 4. A condition while code sync is off: the whole create is refused (the addon leaves it out).
    const t3 = 'ent_trg_code_' + RUN;
    A.broadcasts.length = 0;
    A.ws.send({ v: 1, kind: 'op.submit', op: Object.assign(triggerCreate(sid, t3, [0, 0, 0], Object.assign({}, DEFAULT_EXT, { 'x.condition': 'this' })), { clientId: 'trg_a', sessionId: sid }) } as WsMessage);
    assert.strictEqual(await nextError(A, 3000), 'code-disabled', 'code in a create is refused while code sync is off');

    // 5. A later joiner holds both triggers.
    const C = new SimEden('trg_c', sid);
    await C.connect(port);
    await until('late joiner state', () => !!C.state.entities[t1] && !!C.state.entities[t2]);
    assert.ok(!C.state.entities[bad] && !C.state.entities[t3]);
    assert.deepStrictEqual(C.state.entities[t1].rotation, [0, 0, 45]);
    C.close();
    parts.push('default and configured triggers broadcast and in the late joiner state; code refused when off');
  } finally {
    A.close(); B.close();
  }
  return 'trigger sync (wire form of the addon): ' + parts.join(' | ');
}

module.exports = { test };
