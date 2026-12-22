'use strict';
// Convergence digest, canonical form (docs/dev/protocol.md "Convergence digest").
//
// A real RPT showed every sync.verify answering `mismatch`, then a heal that found all ten
// entities divergent: the client wrote numbers with `str` (6 significant digits, 1e+006 from
// a million on) and the server hashed the create's class after a type change. This file
// pins the canonical form on both sides. The SQF side is modelled below in float32
// (Math.fround at every step), step for step with fn_fixed3 / fn_milliStr / fn_digestJson /
// fn_djb2hex / fn_healLine, and its output is compared with entityLine of tests/lib/model.ts, the
// line the Rust server writes too (server-rs snapshots::tests::digest_lines_read_numbers_like_node). The
// vectors in SQF_VECTORS are the ones fn_atDigest.sqf (AT123-AT126) checks inside Arma.
const assert = require('assert');
import type { MissionEntity, MissionState, Op, WsClientLike, WsMessage } from './lib/types.ts';
const S: {
  entityLine(id: string, e: MissionEntity, onlyAttrs?: string[], legacy?: boolean): string;
  effClass(e: MissionEntity): string;
  djb2(s: string): string;
  foldOps(ops: Op[], fromRevision?: number): MissionState;
  digestState(state: MissionState, onlyAttrs?: string[]): string;
  digestLegacyOps(ops: Op[]): string;
  asState(s: MissionState): MissionState;
} = require('./lib/model.ts');
const { WsClient, makeOp }: { WsClient: new () => WsClientLike; makeOp(o: Record<string, unknown>): Op } = require('./helpers.ts');

const f32 = Math.fround;

// ---- the SQF side, in float32 ----------------------------------------------

/** fn_fixed3: `x toFixed 3` of the float32 value, "-0.000" written as "0.000". toFixed on the
 *  exact binary value, as printf does; only an exact tie (an odd multiple of 1/16) could round
 *  differently in Arma, and the vectors below avoid those. */
function sqfFixed3(x: number): string {
  const f = f32(x);
  if (!Number.isFinite(f)) return 'null';
  const s = f.toFixed(3);
  return s === '-0.000' ? '0.000' : s;
}

/** fn_milliStr: the 3-decimal text with the sign and dot removed, leading zeros stripped. */
function sqfMilliStr(arr: number[]): string {
  const parts: string[] = [];
  for (const x of arr) {
    if (!Number.isFinite(f32(x))) return '';
    let s = sqfFixed3(x);
    const neg = s.charAt(0) === '-';
    s = s.split(/[-.]/).join('');
    let i = 0;
    while (i < s.length - 1 && s.charAt(i) === '0') i += 1;
    s = s.slice(i);
    if (neg && s !== '0') s = '-' + s;
    parts.push(s);
  }
  return parts.join(',');
}

/** fn_digestJson for a string: JSON.stringify's escapes, over code points (toArray). */
function sqfDigestJson(v: string): string {
  const hex = '0123456789abcdef';
  let out = '"';
  for (const ch of Array.from(v)) {
    const c = ch.codePointAt(0) as number;
    if (c === 34) out += '\\"';
    else if (c === 92) out += '\\\\';
    else if (c === 8) out += '\\b';
    else if (c === 12) out += '\\f';
    else if (c === 10) out += '\\n';
    else if (c === 13) out += '\\r';
    else if (c === 9) out += '\\t';
    else if (c < 32) out += '\\u00' + hex[Math.floor(c / 16)] + hex[c % 16];
    else out += ch;
  }
  return out + '"';
}

/** fn_djb2hex: two 16-bit limbs, every step rounded to float32 as the engine does. */
function sqfDjb2hex(s: string): string {
  let hi = 0, lo = 5381;
  for (const ch of Array.from(s)) {
    const t = f32(f32(lo * 33) + (ch.codePointAt(0) as number));
    const c = Math.floor(f32(t / 65536));
    lo = f32(t - f32(c * 65536));
    hi = f32(f32(f32(hi * 33) + c) % 65536);
  }
  const hex = '0123456789abcdef';
  let out = '';
  for (let i = 3; i >= 0; i--) out += hex[Math.floor(hi / Math.pow(16, i)) % 16];
  for (let i = 3; i >= 0; i--) out += hex[Math.floor(lo / Math.pow(16, i)) % 16];
  return out;
}

/** fn_healLine / fn_stateDigest: one entity line from what Eden reads back. */
function sqfLine(uuid: string, kind: string, cls: string, pos: number[], rot: number[], name?: string, desc?: string): string {
  const ap: string[] = [];
  if (desc !== undefined) ap.push('description=' + sqfDigestJson(desc));
  if (name !== undefined) ap.push('name=' + sqfDigestJson(name));
  ap.sort();
  return [uuid, kind, cls, sqfMilliStr(pos.map(f32)), sqfMilliStr(rot.map(f32)), ap.join(';')].join('|');
}

/** fn_vecToJson: what the server receives for a position or rotation. */
function wire(v: number[]): number[] {
  return JSON.parse('[' + v.map(sqfFixed3).join(',') + ']');
}

/** The server's number field: the position part of its own entityLine. */
function srvMilli(v: number[]): string {
  return S.entityLine('x', { entityId: 'x', kind: 'Object', class: 'c', position: v, rotation: [0, 0, 0], attrs: {} } as unknown as MissionEntity).split('|')[3];
}

/** C's %g with 6 digits, as SQF `str` wrote numbers before 0.5.0. */
function str6(x: number): number {
  return Number(f32(x).toPrecision(6));
}

let rev = 0;
function op(type: string, entityId: string, payload: Record<string, unknown>): Op {
  rev += 1;
  return { operationId: 'op_dc_' + rev, clientId: 'cli_dc', sessionId: 'sess_dc', revision: rev, entityId, baseRevision: rev - 1, type, payload, timestamp: 0 } as Op;
}

// Fixed vectors, mirrored in addon/functions/fn_atDigest.sqf. Nothing here is an exact tie.
const SQF_VECTORS = {
  fixed3: [[12345.67, '12345.670'], [30000.123, '30000.123'], [-1500.5, '-1500.500'], [1000000, '1000000.000'], [-0.0004, '0.000'], [0, '0.000'], [359.99, '359.990']] as [number, string][],
  milli: [[[12345.67, 23456.789, 5.5], '12345670,23456789,5500'], [[-0.0004, 0, 1000000], '0,0,1000000000'], [[30000.123, -1500.5, 0.25], '30000123,-1500500,250'], [[-0.012, 7.006, -12.5], '-12,7006,-12500']] as [number[], string][],
  line: 'ent_at123|Object|O_Soldier_F|12345670,23456789,5500|0,0,90500|description="say \\"hi\\"";name="Alpha"',
  lineHash: '',
  djb2Unicode: ''
};

async function canon(): Promise<string> {
  // 1. Fixed vectors: what the SQF code writes, and the integer the server derives from it.
  for (const [x, want] of SQF_VECTORS.fixed3) assert.strictEqual(sqfFixed3(x), want, `fixed3(${x})`);
  for (const [arr, want] of SQF_VECTORS.milli) {
    assert.strictEqual(sqfMilliStr(arr), want, `milliStr(${arr})`);
    assert.strictEqual(srvMilli(wire(arr)), want, `server milli of the wire form of ${arr}`);
    assert.strictEqual(wire(arr).map((n) => Math.round(n * 1000)).join(','), want, `and the pre-0.5.0 rule agrees on 3-decimal values`);
  }

  // 2. The old encoding could not match past 1 km: str(round(x * 1000)) in float32.
  const oldMilli = Number(f32(Math.round(f32(f32(12345.67) * 1000)))).toPrecision(6);
  assert.notStrictEqual(oldMilli, '12345670', 'str-style 6 significant digits lose the integer');
  assert.ok(/e\+?7/.test(oldMilli), 'and switch to an exponent: ' + oldMilli);

  // 3. A scenario with large coordinates, a type change and a quoted name: the sender's
  //    line, the server's line and a receiver's line are the same string.
  const id = 'ent_at123';
  const pos = [12345.67, 23456.789, 5.5], rot = [0, 0, 90.5];
  const ops = [
    op('entity.create', id, { kind: 'Object', class: 'B_Soldier_F', position: wire(pos), rotation: wire(rot), attrs: { name: 'Alpha', description: 'say "hi"', init: 'hint "x"', 'a.unitLoadout': [1, 2] } }),
    op('entity.type', id, { objectType: 'O_Soldier_F' })
  ];
  const st = S.foldOps(ops, 0);
  assert.strictEqual(st.entities[id].class, 'O_Soldier_F', 'the fold moves the class with the type');
  const srvLine = S.entityLine(id, st.entities[id], ['name', 'description']);
  const sender = sqfLine(id, 'Object', 'O_Soldier_F', pos, rot, 'Alpha', 'say "hi"');
  const receiver = sqfLine(id, 'Object', 'O_Soldier_F', (st.entities[id].position as number[]).map(f32), (st.entities[id].rotation as number[]).map(f32), 'Alpha', 'say "hi"');
  assert.strictEqual(srvLine, SQF_VECTORS.line, 'server line');
  assert.strictEqual(sender, srvLine, 'sender line == server line');
  assert.strictEqual(receiver, srvLine, 'receiver line == server line');
  SQF_VECTORS.lineHash = S.djb2(srvLine);
  assert.strictEqual(sqfDjb2hex(srvLine), SQF_VECTORS.lineHash, 'float32 djb2hex == server djb2');
  assert.strictEqual(SQF_VECTORS.lineHash, '2e6f9040', 'pinned in fn_atDigest.sqf');
  // A non-ASCII name: SQF hashes toArray (code points), the server charCodeAt; same below U+10000.
  SQF_VECTORS.djb2Unicode = S.djb2('Zoé|Ж');
  assert.strictEqual(sqfDjb2hex('Zoé|Ж'), SQF_VECTORS.djb2Unicode);
  assert.strictEqual(SQF_VECTORS.djb2Unicode, '0e9c6ec9', 'pinned in fn_atDigest.sqf');

  // sync.verify with attrs [name, description] digests what the client holds; without it
  // the old behaviour (every attribute but init / x. / a.) is kept for old clients.
  st.entities[id].attrs!.callsign = 'X';
  const clientDigest = sqfDjb2hex(sender + '#');
  assert.strictEqual(S.digestState(st, ['name', 'description']), clientDigest, 'verify with attrs matches the client');
  assert.notStrictEqual(S.digestState(st), clientDigest, 'verify without attrs still counts an extra key');
  delete st.entities[id].attrs!.callsign;
  assert.strictEqual(S.digestState(st), clientDigest, 'name/description only: both forms agree');

  // 4. Odd numbers, and a fuzz over every magnitude up to 100 km: sender, server and receiver
  //    derive the same integer. A receiver holds fround(server value).
  const odd = [-0.0004, -0.0006, 0, 1000000, 30000.123, 0.0625, 8191.9995, 16384.0005, 99999.999];
  for (const x of odd) {
    const s = sqfMilliStr([x]);
    const v = wire([x])[0];
    assert.strictEqual(srvMilli([v]), s, `server milli for ${x}`);
    assert.strictEqual(sqfMilliStr([f32(v)]), s, `receiver milli for ${x}`);
  }
  let seed = 12345;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 20000; i++) {
    const mag = Math.pow(10, rnd() * 5);
    const x = f32((rnd() < 0.5 ? -1 : 1) * mag);
    const s = sqfMilliStr([x]);
    const v = wire([x])[0];
    assert.strictEqual(srvMilli([v]), s, `fuzz server ${x}`);
    assert.strictEqual(sqfMilliStr([f32(v)]), s, `fuzz receiver ${x}`);
    // A value an old client stored with `str` (4-6 decimals): the server rounds the float32
    // a receiver holds, so they agree too (Math.round(v*1000) did not on ~11% of these).
    const old = str6(x);
    assert.strictEqual(srvMilli([old]), sqfMilliStr([f32(old)]), `fuzz legacy value ${old}`);
  }

  // 5. Logic and waypoint type rules (fn_applyType / fn_missingApply).
  const lg = S.foldOps([op('entity.create', 'ent_lg', { kind: 'Logic', class: 'ModuleA_F', position: [1, 2, 3] }), op('entity.type', 'ent_lg', { logicType: 'ModuleB_F' })], 0);
  assert.strictEqual(lg.entities.ent_lg.class, 'ModuleB_F', 'logicType moves a logic class');
  const wp = S.foldOps([op('entity.create', 'ent_wp', { kind: 'Waypoint', class: 'MOVE', position: [1, 2, 3] }), op('entity.type', 'ent_wp', { objectType: 'B_Soldier_F' })], 0);
  assert.strictEqual(wp.entities.ent_wp.class, 'MOVE', 'objectType does not touch a waypoint');
  const ob = S.foldOps([op('entity.create', 'ent_ob', { kind: 'Object', class: 'B_Soldier_F', position: [1, 2, 3] }), op('entity.type', 'ent_ob', { logicType: 'ModuleB_F' })], 0);
  assert.strictEqual(ob.entities.ent_ob.class, 'B_Soldier_F', 'logicType does not touch an object');

  // 6. Backward compatibility. A state folded by an older server (class left alone) reads
  //    with the new class, and an archive digested the old way is still recognised.
  const legacy = { entities: { [id]: Object.assign({}, st.entities[id], { class: 'B_Soldier_F' }) }, mission: {} } as unknown as MissionState;
  assert.strictEqual(S.entityLine(id, legacy.entities[id], ['name', 'description']), srvLine, 'entityLine uses the effective class');
  assert.strictEqual(S.asState(legacy).entities[id].class, 'O_Soldier_F', 'asState lifts the class');
  assert.strictEqual(legacy.entities[id].class, 'B_Soldier_F', 'asState did not mutate the stored state');
  const oldDigest = S.digestLegacyOps(ops);
  assert.notStrictEqual(oldDigest, S.digestState(st), 'the legacy digest is the old class rule');
  assert.ok(S.entityLine(id, legacy.entities[id], undefined, true).includes('|B_Soldier_F|'), 'legacy line keeps the raw class');

  return `digest canon: fixed vectors, float32 model == server (20000 fuzz), type/class rule, legacy archive OK (line hash ${SQF_VECTORS.lineHash})`;
}

/** 7. A restore over a type change replays the type, not a create that rebuilds the unit: the Rust
 *  server's own answer. Both directions, and a logic swaps back by logicType. */
async function revertOverType(port: number): Promise<string> {
  const sid = 'sess_dc_type';
  const ws = new WsClient();
  await ws.connect(port);
  ws.send({ v: 1, kind: 'session.create', sessionId: sid, clientId: 'dc_h', name: 'dc_h' } as WsMessage);
  await ws.nextKind('session.state', 8000);
  const submit = async (entityId: string, type: string, payload: Record<string, unknown>): Promise<void> => {
    ws.send({ v: 1, kind: 'op.submit', op: makeOp({ clientId: 'dc_h', sessionId: sid, entityId, type, payload }) } as WsMessage);
    const m = await ws.nextKind('op.ack', 5000);
    assert.strictEqual(m.kind, 'op.ack', type + ' acked');
  };
  const snap = async (label: string): Promise<string> => {
    ws.send({ v: 1, kind: 'snapshot.create', sessionId: sid, label } as WsMessage);
    return String((await ws.nextKind('snapshot.saved', 5000)).id);
  };
  /** The ops a restore sends to the session, as [type, payload] of the entity asked for. */
  const restore = async (id: string, ent: string): Promise<unknown[][]> => {
    (ws as unknown as { inbox: WsMessage[] }).inbox.length = 0;
    ws.send({ v: 1, kind: 'snapshot.restore', sessionId: sid, id, confirm: true } as WsMessage);
    await ws.nextKind('snapshot.restored', 5000);
    await new Promise((r) => setTimeout(r, 300));
    const inbox = (ws as unknown as { inbox: WsMessage[] }).inbox;
    return inbox.filter((m) => m.kind === 'op.broadcast' && (m.op as Op).entityId === ent).map((m) => [(m.op as Op).type, (m.op as Op).payload]);
  };
  await submit('ent_dc_u', 'entity.create', { kind: 'Object', class: 'B_Soldier_F', position: [1, 2, 3] });
  await submit('ent_dc_lg', 'entity.create', { kind: 'Logic', class: 'ModuleA_F', position: [1, 2, 3] });
  const before = await snap('before');
  await submit('ent_dc_u', 'entity.type', { objectType: 'O_Soldier_F' });
  await submit('ent_dc_lg', 'entity.type', { logicType: 'ModuleB_F' });
  const after = await snap('after');
  assert.deepStrictEqual(await restore(before, 'ent_dc_u'), [['entity.type', { objectType: 'B_Soldier_F' }]], 'backward: entity.type naming the old class');
  assert.deepStrictEqual(await restore(after, 'ent_dc_u'), [['entity.type', { objectType: 'O_Soldier_F' }]], 'forward: entity.type only');
  assert.deepStrictEqual(await restore(before, 'ent_dc_lg'), [['entity.type', { logicType: 'ModuleA_F' }]], 'a logic swaps back by logicType');
  ws.close();
  return 'restore over a type change replays entity.type both ways';
}

// The link heal (fn_healLinks): the client hashes its own links as the sorted connKey keys joined
// with ";" and compares that with the page's `links`; when they differ it walks part:"links" and
// repairs. This pins both halves against the real server: the hash the SQF side computes equals
// the server's, and the walk returns every row, in pages, in the order the hash uses.
function sqfConnKey(type: string, from: string, to: string): string {
  // fn_connKey: Sync is symmetric in Eden, so its two ends are sorted; others keep their direction.
  const [f, t] = type === 'Sync' ? [from, to].sort() : [from, to];
  return type + '|' + f + '|' + t;
}
async function linkPages(port: number): Promise<string> {
  // AT362's vector (fn_atDigest.sqf): three keys in sort order, the SQF hash and the server's agree.
  const vec = 'Group|ent_c|ent_a;Sync|ent_a|ent_b;TriggerOwner|ent_t|ent_a';
  assert.strictEqual(sqfDjb2hex(vec), 'ee7c492c', 'AT362 vector, SQF side');
  assert.strictEqual(S.djb2(vec), 'ee7c492c', 'AT362 vector, server model');
  const sid = 'sess_dc_links';
  const ws = new WsClient();
  await ws.connect(port);
  ws.send({ v: 1, kind: 'session.create', sessionId: sid, clientId: 'dc_l', name: 'dc_l' } as WsMessage);
  const st = await ws.nextKind('session.state', 8000);
  assert.ok(((st.features as string[]) || []).includes('linkDigests'), 'the server says it pages links');
  const submit = async (entityId: string, type: string, payload: Record<string, unknown>): Promise<void> => {
    ws.send({ v: 1, kind: 'op.submit', op: makeOp({ clientId: 'dc_l', sessionId: sid, entityId, type, payload }) } as WsMessage);
    assert.strictEqual((await ws.nextKind('op.ack', 5000)).kind, 'op.ack', type + ' acked');
  };
  for (const id of ['ent_dc_b', 'ent_dc_a', 'ent_dc_c', 'ent_dc_wp', 'ent_dc_t000', 'ent_dc_t001']) await submit(id, 'entity.create', { kind: 'Object', class: 'Land_Box_F', position: [1, 2, 3] });
  // What the game sends: Sync already in connKey order, the others in their direction. Two trigger
  // links more, and pages of 4 (the game asks for 500), make the walk take two pages.
  const sent: [string, string, string][] = [['Sync', 'ent_dc_a', 'ent_dc_b'], ['Group', 'ent_dc_c', 'ent_dc_a'], ['WaypointActivation', 'ent_dc_wp', 'ent_dc_c'], ['Sync', 'ent_dc_b', 'ent_dc_c']];
  for (let i = 0; i < 2; i++) sent.push(['TriggerOwner', 'ent_dc_t' + String(i).padStart(3, '0'), 'ent_dc_a']);
  for (const [t, f, to] of sent) await submit('connection', 'connection.add', { connection: t, from: f, to });
  const keys = sent.map(([t, f, to]) => sqfConnKey(t, f, to)).sort();
  const localHash = sqfDjb2hex(keys.join(';'));
  // An entity page carries the links hash and count (fn_healOnDigests keeps them as srvLinks).
  ws.send({ v: 1, kind: 'sync.digests', sessionId: sid, offset: 0, limit: 200 } as WsMessage);
  let pg = await ws.nextKind('sync.digests.page', 5000);
  assert.strictEqual(pg.links, localHash, 'the SQF links hash equals the server links digest');
  assert.strictEqual(pg.linksTotal, sent.length, 'linksTotal counts every link');
  // The walk: pages from offset 0 until done, as fn_healLinks "page" asks for them.
  const rows: string[] = [];
  const rev = pg.revision as number;
  let pages = 0;
  for (let off = 0; pages < 5; ) {
    ws.send({ v: 1, kind: 'sync.digests', sessionId: sid, part: 'links', revision: rev, offset: off, limit: 4 } as WsMessage);
    pg = await ws.nextKind('sync.digests.page', 5000);
    pages++;
    assert.strictEqual(pg.part, 'links', 'a links page');
    assert.strictEqual(pg.offset, off, 'pages follow on');
    assert.strictEqual(pg.links, localHash, 'every links page names the same hash');
    for (const e of (pg.entries as unknown[]) || []) rows.push((e as string[]).slice(0, 3).join('|'));
    off = rows.length;
    if (pg.done) break;
  }
  assert.strictEqual(pages, 2, '6 links come in two pages of 4');
  assert.deepStrictEqual(rows, keys, 'the walk returns every link, in the order of the hash');
  assert.strictEqual(sqfDjb2hex(rows.join(';')), localHash, 'and hashing what came back gives the same digest');
  // A second walk from offset 0 within the second: refused with the code fn_dispatchMsg clears on.
  ws.send({ v: 1, kind: 'sync.digests', sessionId: sid, part: 'links', revision: rev, offset: 0, limit: 500 } as WsMessage);
  const again = await ws.nextKind('error', 3000);
  assert.strictEqual(again.code, 'heal-rate-limited', 'one walk per second');
  ws.close();
  return `link heal: ${sent.length} links, hash ${localHash} on both sides, walk in ${pages} pages, second walk rate-limited`;
}

async function test(port: number): Promise<string> {
  return (await canon()) + ' | ' + (await revertOverType(port)) + ' | ' + (await linkPages(port));
}

module.exports = { test };
