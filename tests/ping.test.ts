'use strict';
// ping.add / ping.state: a temporary "look here" mark.
//   * relayed to the members of the sender's branch only (sender included), never stored;
//   * identity and colour come from the connection, not from the frame;
//   * bounded position, known sub-kind, 1 per second, at most 5 active per member.
const assert = require('assert');
import type { SimEdenLike, WsMessage } from '../server/src/types.ts';
const { SimEden, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');

const pings = (c: SimEdenLike): WsMessage[] => c.broadcasts.filter((b) => b.kind === 'ping.state');
const errs = (c: SimEdenLike, code: string): WsMessage[] => c.broadcasts.filter((b) => b.kind === 'error' && b.code === code);
async function until(f: () => boolean, ms?: number): Promise<void> {
  const end = Date.now() + (ms || 4000);
  while (!f()) { if (Date.now() > end) throw new Error('timeout'); await sleep(30); }
}

async function test(port: number): Promise<string> {
  const sid = 'sess_ping';
  const A = new SimEden('cli_pA', sid); await A.connect(port);
  const B = new SimEden('cli_pB', sid); await B.connect(port);
  const C = new SimEden('cli_pC', sid); await C.connect(port);
  A.ws.send({ v: 1, kind: 'lobby.update', name: 'Alice', color: '#ff8800' });
  await sleep(150);
  C.ws.send({ v: 1, kind: 'branch.create', sessionId: sid, name: 'pingwip' });
  await until(() => C.broadcasts.some((b) => b.kind === 'branch.state' && b.branch === 'pingwip'));
  C.ws.send({ v: 1, kind: 'branch.switch', sessionId: sid, name: 'pingwip' });
  await until(() => C.broadcasts.some((b) => b.kind === 'branch.state' && b.branch === 'pingwip' && b.switched === true));

  const ping = (c: SimEdenLike, o: Record<string, unknown>): void =>
    c.ws.send(Object.assign({ v: 1, kind: 'ping.add', sessionId: sid, pos: [100, 200, 5] }, o) as unknown as WsMessage);

  // relay: same branch, with the server's identity and colour, sender included
  ping(A, { clientId: 'cli_spoof', name: 'Mallory', color: '#000000' });
  await until(() => pings(B).length === 1 && pings(A).length === 1);
  const m = pings(B)[0] as WsMessage & { pos: number[] };
  assert.strictEqual(m.clientId, 'cli_pA', 'the sender id is the connection, not the frame');
  assert.strictEqual(m.name, 'Alice');
  assert.strictEqual(String(m.color).toLowerCase(), '#ff8800', 'the colour is the sender\'s');
  assert.deepStrictEqual(m.pos, [100, 200, 5]);
  assert.strictEqual(m.pingKind, 'attention');
  assert.strictEqual(m.ttl, 8000);
  assert.strictEqual(m.branch, 'main');
  await sleep(300);
  assert.strictEqual(pings(C).length, 0, 'a member of another branch receives nothing');

  // rate: a second ping within 1 s is refused, one a second later is accepted
  ping(A, {});
  await until(() => errs(A, 'ping-rate-limited').length === 1);
  assert.strictEqual(pings(B).length, 1, 'the rate-limited ping was not relayed');

  // bounds and kind
  await sleep(1050);
  ping(A, { pos: [1e9, 0, 0] }); await until(() => errs(A, 'ping-bad-pos').length === 1);
  ping(A, { pos: [1, 2] }); await until(() => errs(A, 'ping-bad-pos').length === 2);
  ping(A, { pos: [1, 2, 'x'] }); await until(() => errs(A, 'ping-bad-pos').length === 3);
  ping(A, { pingKind: 'evil' }); await until(() => errs(A, 'ping-bad-kind').length === 1);
  assert.strictEqual(pings(B).length, 1, 'invalid pings are never relayed');
  ping(A, { pingKind: 'danger' });
  await until(() => pings(B).length === 2);
  assert.strictEqual((pings(B)[1] as WsMessage).pingKind, 'danger');

  // cap: at most 5 active per member (pings at ~1.05 s apart stay within 8 s)
  for (let i = 0; i < 3; i++) { await sleep(1050); ping(A, {}); await until(() => pings(B).length === 3 + i); }
  assert.strictEqual(pings(B).length, 5);
  await sleep(1050);
  ping(A, {});
  await until(() => errs(A, 'ping-too-many').length === 1);
  assert.strictEqual(pings(B).length, 5, 'the sixth active ping is refused');

  // another branch: C pings, only C sees it
  ping(C, {});
  await until(() => pings(C).length === 1);
  await sleep(300);
  assert.strictEqual(pings(A).length, 5, 'a ping on pingwip does not reach main');
  assert.strictEqual((pings(C)[0] as WsMessage).branch, 'pingwip');

  [A, B, C].forEach((c) => c.close());
  return 'ping.add: relays to the sender\'s branch with the connection\'s identity and colour, 1/s, max 5 active, bounded pos, known kind, nothing stored';
}

module.exports = { test };
