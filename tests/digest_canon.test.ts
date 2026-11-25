'use strict';
// Convergence digest, canonical form (docs/PROTOCOL.md "Convergence digest").
//
// A real RPT showed every sync.verify answering `mismatch`, then a heal that found all ten
// entities divergent: the client wrote numbers with `str` (6 significant digits, 1e+006 from
// a million on) and the server hashed the create's class after a type change. This file
// pins the canonical form on both sides. The SQF side is modelled below in float32
// (Math.fround at every step), step for step with fn_fixed3 / fn_milliStr / fn_digestJson /
// fn_djb2hex / fn_healLine, and its output is compared with the server's entityLine. The
// vectors in SQF_VECTORS are the ones fn_atDigest.sqf (AT123-AT126) checks inside Arma.
const assert = require('assert');
import type { MissionEntity, MissionState, Op } from '../server/src/types.ts';
const S: {
  entityLine(id: string, e: MissionEntity, onlyAttrs?: string[], legacy?: boolean): string;
  effClass(e: MissionEntity): string;
  djb2(s: string): string;
  foldOps(ops: Op[], fromRevision?: number): MissionState;
  digestState(state: MissionState, onlyAttrs?: string[]): string;
  digestLegacyOps(ops: Op[]): string;
  asState(s: MissionState): MissionState;
} = require('../server/src/snapshots.ts');
const G: { revertOps(from: MissionState, to: MissionState, entityId?: string): Op[] } = require('../server/src/gitops.ts');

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

async function test(): Promise<string> {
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

  // 7. A branch switch over a type change replays the type, not a create that rebuilds the unit.
  //    Both directions: a restore to before the swap names the old class in the type op.
  const before = S.foldOps([ops[0]], 0);
  const fwdOps = G.revertOps(before, st);
  assert.deepStrictEqual(fwdOps.map((o) => [o.type, o.payload]), [['entity.type', { objectType: 'O_Soldier_F' }]], 'forward: entity.type only');
  const fwd = S.foldOps([ops[0], Object.assign({}, fwdOps[0], { revision: 99 })], 0);
  assert.strictEqual(S.digestState(fwd), S.digestState(st), 'forward replay lands on the same digest');
  const backOps = G.revertOps(st, before);
  assert.deepStrictEqual(backOps.map((o) => [o.type, o.payload]), [['entity.type', { objectType: 'B_Soldier_F' }]], 'backward: entity.type naming the old class');
  const back = S.foldOps([...ops, Object.assign({}, backOps[0], { revision: 99 })], 0);
  assert.strictEqual(S.digestState(back), S.digestState(before), 'backward replay lands on the old digest');
  const lgBack = G.revertOps(lg, S.foldOps([op('entity.create', 'ent_lg', { kind: 'Logic', class: 'ModuleA_F', position: [1, 2, 3] })], 0));
  assert.deepStrictEqual(lgBack.map((o) => [o.type, o.payload]), [['entity.type', { logicType: 'ModuleA_F' }]], 'a logic swaps back by logicType');

  return `digest canon: fixed vectors, float32 model == server (20000 fuzz), type/class rule, legacy archive, gitops replay OK (line hash ${SQF_VECTORS.lineHash})`;
}

module.exports = { test };
