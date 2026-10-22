'use strict';
// Three clients, one session, the shapes the game really sends (2026-10-22, after a real
// multiplayer test where the host saw the others but the others saw neither the host nor
// each other, and equipment / skins did not arrive).
//
// Asserted through the real server on real sockets:
//   * presence: every client receives the presence entries of the OTHER two, host
//     included, with the session created by session.create and the joiners on the code,
//     the way the addon does it (caps:["frag"], name, #rrggbbaa colour, camera, selection);
//   * attributes: a.unitLoadout and a.ObjectTextureCustom* sent by a NON-host member are
//     relayed to the host and to the other member; the same from the host to both;
//   * code (init and other SQF fields): relayed to every member while allowInit is on,
//     refused with `code-disabled` when it is off, and a create that carries an init is
//     refused as a whole when it is off (which is why the addon must not put the init in
//     a create op while the gate is closed - see fn_makeCreateOp);
//   * the default role of a joiner can edit.
const assert = require('assert');
import type { MakeOpOpts } from './helpers.ts';
import type { Op, WsClientLike, WsMessage } from '../server/src/types.ts';
const { WsClient, makeOp, newEntId, sleep }: {
  WsClient: new () => WsClientLike;
  makeOp(opts: MakeOpOpts): Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');

/** A client that keeps every frame it receives, in order. */
interface Member { id: string; ws: WsClientLike; frames: WsMessage[]; stop: boolean; token: string }

async function open(port: number, id: string, msg: Record<string, unknown>): Promise<Member> {
  const ws = new WsClient();
  await ws.connect(port);
  const m: Member = { id, ws, frames: [], stop: false, token: '' };
  ws.send(Object.assign({ v: 1, name: 'P_' + id, since: 0, caps: ['frag'], clientId: id, world: 'Altis', eemVersion: '0.4.1' }, msg) as unknown as WsMessage);
  void (async () => {
    // Drain the inbox by polling: WsClient.next() leaves a dead waiter behind when it times out,
    // and that waiter would swallow the next frame.
    while (!m.stop) {
      while (ws.inbox.length) m.frames.push(ws.inbox.shift() as WsMessage);
      await sleep(10);
    }
  })();
  return m;
}

async function until<T>(what: string, f: () => T | undefined | null | false, ms?: number): Promise<T> {
  const deadline = Date.now() + (ms || 6000);
  for (;;) {
    const v = f();
    if (v) return v as T;
    if (Date.now() > deadline) throw new Error('timeout: ' + what);
    await sleep(25);
  }
}

type PClient = { clientId: string; name: string; color: string; branch?: string; camera?: unknown; role?: string };
const presenceFor = (m: Member, ofId: string): PClient | undefined => {
  for (let i = m.frames.length - 1; i >= 0; i--) {
    const f = m.frames[i];
    if (f.kind !== 'presence.state') continue;
    const c = (f.clients as PClient[]).find((p) => p.clientId === ofId);
    if (c) return c;
  }
  return undefined;
};

async function submit(m: Member, sid: string, o: Partial<MakeOpOpts> & { type: string; entityId: string }): Promise<WsMessage> {
  const op = makeOp(Object.assign({ sessionId: sid, clientId: m.id }, o) as MakeOpOpts);
  const from = m.frames.length;
  m.ws.send({ v: 1, kind: 'op.submit', op } as WsMessage);
  return until('answer to ' + o.type, () => m.frames.slice(from).find((f) =>
    (f.kind === 'op.ack' || f.kind === 'op.rejected' || f.kind === 'error') &&
    (f.operationId === op.operationId || f.kind === 'error' || (f.op as Op | undefined)?.operationId === op.operationId)));
}

const gotAttr = (m: Member, ent: string, key: string): Op | undefined => {
  for (const f of m.frames) {
    if (f.kind !== 'op.broadcast') continue;
    const op = f.op as Op;
    const p = op.payload as { key?: string };
    if (op.entityId === ent && op.type === 'entity.attribute' && p.key === key) return op;
  }
  return undefined;
};
const gotCreate = (m: Member, ent: string): Op | undefined => {
  for (const f of m.frames) {
    if (f.kind === 'op.broadcast' && (f.op as Op).entityId === ent && (f.op as Op).type === 'entity.create') return f.op as Op;
  }
  return undefined;
};

async function room(port: number, tag: string, visibility: 'public' | 'private'): Promise<{ sid: string; H: Member; A: Member; B: Member; all: Member[] }> {
  const sid = 'sess_sm_' + tag;
  const H = await open(port, 'ent_' + tag + '0host000000000'.slice(0, 11), { kind: 'session.create', sessionId: sid, visibility, name: 'Host' });
  const created = await until('session.created', () => H.frames.find((f) => f.kind === 'session.created')) as WsMessage & { code: string };
  const code = created.code;
  const A = await open(port, 'ent_' + tag + '1aaaa000000000'.slice(0, 11), { kind: 'session.join', code, name: 'Alice' });
  await until('A session.state', () => A.frames.find((f) => f.kind === 'session.state'));
  const B = await open(port, 'ent_' + tag + '2bbbb000000000'.slice(0, 11), { kind: 'session.join', code, name: 'Bob' });
  await until('B session.state', () => B.frames.find((f) => f.kind === 'session.state'));
  return { sid, H, A, B, all: [H, A, B] };
}

function presFrame(i: number, sel: string[], editing: string): WsMessage {
  return {
    v: 1, kind: 'presence.update',
    selection: sel, editing,
    camera: [[14500 + i * 10.25, 16800 - i, 120 + i], [0.6, 0.8, -0.05]],
    color: ['#33ccff', '#ff8800aa', '#88ff44'][i % 3], name: ['Host', 'Alice', 'Bob'][i % 3]
  } as WsMessage;
}

async function test(port: number): Promise<string> {
  // ---------------- presence, both visibilities ----------------
  for (const vis of ['public', 'private'] as const) {
    const { sid, H, A, B, all } = await room(port, vis === 'public' ? 'pu' : 'pr', vis);
    void sid;
    all.forEach((m, i) => m.ws.send(presFrame(i, [], '')));
    for (const m of all) {
      for (const o of all) {
        if (o === m) continue;
        const p = await until(`${vis}: ${m.id} sees ${o.id}`, () => presenceFor(m, o.id));
        assert.ok(p.camera, `${vis}: ${m.id} gets the camera of ${o.id}`);
        assert.strictEqual(p.branch, 'main', `${vis}: branch is named`);
      }
    }
    // The host is visible to the others, not only the other way round.
    assert.ok(presenceFor(A, H.id) && presenceFor(B, H.id), `${vis}: the HOST is seen by both joiners`);
    assert.strictEqual((presenceFor(A, H.id) as PClient).name, 'Host');
    // They keep seeing each other while idle: heartbeats (unchanged frames) keep arriving.
    const seen0 = A.frames.filter((f) => f.kind === 'presence.state').length;
    for (let k = 0; k < 4; k++) { all.forEach((m, i) => m.ws.send(presFrame(i, [], ''))); await sleep(700); }
    const seen1 = A.frames.filter((f) => f.kind === 'presence.state').length;
    assert.ok(seen1 > seen0, `${vis}: an idle collaborator keeps being refreshed (${seen0} -> ${seen1} frames)`);
    // A heavy selection (the case that makes a frame big enough to be fragmented).
    const sel = Array.from({ length: 64 }, () => newEntId());
    all.forEach((m, i) => m.ws.send(presFrame(i, sel, sel[0])));
    await until(`${vis}: heavy presence reaches B from H`, () => {
      const p = presenceFor(B, H.id) as (PClient & { selection?: string[] }) | undefined;
      return p && p.selection && p.selection.length === 64;
    });
    all.forEach((m) => { m.stop = true; m.ws.close(); });
  }

  // ---------------- attributes from a NON-host member, public (code gate off) ----------------
  {
    const { sid, H, A, B } = await room(port, 'at', 'public');
    const ent = newEntId();
    let r = await submit(H, sid, { entityId: ent, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [1, 2, 3], rotation: [0, 0, 0], attrs: { 'a.skill': 0.6 } } });
    assert.strictEqual(r.kind, 'op.ack', 'host creates a soldier: ' + JSON.stringify(r));
    await until('create reaches A and B', () => gotCreate(A, ent) && gotCreate(B, ent));

    const loadout = [[['arifle_MX_F', '', '', '', ['30Rnd_65x39_caseless_mag', 30], [], ''], [], [], ['U_B_CombatUniform_mcam', [['FirstAidKit', 1]]], [], [], 'H_HelmetB', '', [], ['ItemMap', '', '', 'ItemCompass', 'ItemWatch', '']], []];
    // member -> host and member
    r = await submit(A, sid, { entityId: ent, type: 'entity.attribute', payload: { key: 'a.unitLoadout', value: loadout } });
    assert.strictEqual(r.kind, 'op.ack', 'a member (not the host) may set a loadout: ' + JSON.stringify(r));
    r = await submit(A, sid, { entityId: ent, type: 'entity.attribute', payload: { key: 'a.ObjectTextureCustom0', value: '\\a3\\characters_f\\blufor\\data\\b_soldier_01_co.paa' } });
    assert.strictEqual(r.kind, 'op.ack', 'a member may set a skin texture: ' + JSON.stringify(r));
    r = await submit(A, sid, { entityId: ent, type: 'entity.attribute', payload: { key: 'a.ObjectTextureCustom1', value: '#(argb,8,8,3)color(0.2,0.3,0.1,1)' } });
    assert.strictEqual(r.kind, 'op.ack', 'a procedural texture is accepted: ' + JSON.stringify(r));
    for (const [who, m] of [['host', H], ['other member', B]] as [string, Member][]) {
      const lo = await until(`${who} receives a.unitLoadout from a member`, () => gotAttr(m, ent, 'a.unitLoadout'));
      assert.deepStrictEqual((lo.payload as { value: unknown }).value, loadout, `${who}: the loadout arrives intact`);
      assert.ok(await until(`${who} receives the texture`, () => gotAttr(m, ent, 'a.ObjectTextureCustom0')), `${who}: skin texture arrives`);
      assert.ok(await until(`${who} receives the procedural texture`, () => gotAttr(m, ent, 'a.ObjectTextureCustom1')), `${who}: procedural texture arrives`);
      assert.strictEqual((lo.clientId), A.id, `${who}: the op names its author`);
    }
    // host -> both members
    r = await submit(H, sid, { entityId: ent, type: 'entity.attribute', payload: { key: 'a.unitLoadout', value: [[], [], [], [], [], []] } });
    assert.strictEqual(r.kind, 'op.ack');
    r = await submit(H, sid, { entityId: ent, type: 'entity.attribute', payload: { key: 'a.ObjectTextureCustom2', value: 'skin.paa' } });
    for (const m of [A, B]) {
      assert.ok(await until(`${m.id} receives the host's texture`, () => gotAttr(m, ent, 'a.ObjectTextureCustom2')), 'host skin reaches ' + m.id);
    }

    // ---- code: refused with a reason while the gate is off ----
    for (const [k, v] of [['init', 'this setDamage 0.5'], ['x.condition', 'this'], ['a.onActivation', 'hint "x"']] as [string, string][]) {
      r = await submit(A, sid, { entityId: ent, type: 'entity.attribute', payload: { key: k, value: v } });
      assert.strictEqual(r.kind, 'op.rejected', `code field ${k} is refused while the gate is off`);
      assert.strictEqual(r.code, 'code-disabled');
    }
    // The create of a unit that HAS an init is refused as a whole, not stripped: the addon must not send it.
    r = await submit(H, sid, { entityId: newEntId(), type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', attrs: { init: 'hint 1', 'a.skill': 1 } } });
    assert.strictEqual(r.code, 'code-disabled', 'a create carrying an init is refused whole while the gate is off');
    // ...and the same create without it passes.
    r = await submit(H, sid, { entityId: newEntId(), type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', attrs: { 'a.skill': 1 } } });
    assert.strictEqual(r.kind, 'op.ack');
    [H, A, B].forEach((m) => { m.stop = true; m.ws.close(); });
  }

  // ---------------- code on a private session: relayed to everybody ----------------
  {
    const { sid, H, A, B } = await room(port, 'cd', 'private');
    const ent = newEntId();
    let r = await submit(H, sid, { entityId: ent, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [0, 0, 0], rotation: [0, 0, 0], attrs: { init: 'this setSkill 1' } } });
    assert.strictEqual(r.kind, 'op.ack', 'private session: a create with an init is accepted: ' + JSON.stringify(r));
    const c = await until('B receives the create', () => gotCreate(B, ent));
    assert.strictEqual(((c.payload as { attrs: Record<string, unknown> }).attrs).init, 'this setSkill 1');
    for (const [k, v] of [['init', 'this setSkill 0.2'], ['x.condition', 'triggerActivated t1'], ['x.onActivation', 'hint "go"'], ['a.expression', 'true']] as [string, string][]) {
      r = await submit(A, sid, { entityId: ent, type: 'entity.attribute', payload: { key: k, value: v } });
      assert.strictEqual(r.kind, 'op.ack', `member code ${k} accepted on a private session`);
      for (const m of [H, B]) assert.ok(await until(`${m.id} receives ${k}`, () => gotAttr(m, ent, k)), `${k} reaches ${m.id}`);
    }
    // Switched off by the host mid-session: members are told, new code is refused.
    H.ws.send({ v: 1, kind: 'lobby.settings', sessionId: sid, settings: { allowInit: false } } as WsMessage);
    await until('A learns allowInit=false', () => A.frames.find((f) => f.kind === 'lobby.state' && (f.settings as { allowInit?: boolean }).allowInit === false));
    r = await submit(A, sid, { entityId: ent, type: 'entity.attribute', payload: { key: 'init', value: 'this setSkill 0' } });
    assert.strictEqual(r.code, 'code-disabled');
    [H, A, B].forEach((m) => { m.stop = true; m.ws.close(); });
  }
  return 'multi-client sync: presence reaches every member (host included), a.unitLoadout / skins relayed from members, code gate behaves';
}

module.exports = { test };
