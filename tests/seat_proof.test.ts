'use strict';
// A member back through another address (docs/dev/protocol.md, `seat.prove`), with a real server: before
// a game sends its resume token to an address that did not give it, the server there shows that it knows
// the seat and that this address is its own. The game's side is played here as the extension does it
// (tests/fixtures/seat_proof.json holds both to the same bytes): the check is made with the address dialled.
//   * a relay at its own address, honest or rewriting what passes, gets no usable proof, so no token;
//   * a tunnel's address counts once whoever runs the server named it, until it is replaced or removed;
//   * only the owner's key, from this machine, names one;
//   * a project's copies never hold what a proof is made from: an editor cannot sign for the others.
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
import type { Socket } from 'net';
import type { WsMessage } from './lib/types.ts';
const { WsClient, tmpDir }: { WsClient: new () => any; tmpDir(tag: string): string } = require('./helpers.ts');
const { startServer } = require('./server_target.ts');
const K: any = require('./projects_kit.ts');

type Frame = WsMessage & Record<string, any>;
const ADMIN = 'k'.repeat(48);
const sha = (s: string): string => crypto.createHash('sha256').update(s).digest('hex');

function sign(key: string, url: string, sid: string, cid: string, nonce: string, serverNonce: string): string {
  const text = 'eem-seat-proof-v1\n' + [url, sid, cid, nonce, serverNonce].map((f) => Buffer.byteLength(f) + ':' + f + '\n').join('');
  return crypto.createHmac('sha256', key).update(text).digest('hex');
}
const keyOf = (token: string): string => sha('eem-seat-proof::' + token);

/** What the game does at `dialled`: ask, check, and join with the token only when the seat is proven. */
async function comeBack(port: number, dialled: string, who: { sid: string; cid: string; token: string }, extra: Record<string, unknown> = {}): Promise<{ proven: boolean; ws: any; answer: Frame }> {
  const ws = new WsClient();
  await ws.connect(port);
  const nonce = crypto.randomBytes(32).toString('hex');
  ws.send({ v: 1, kind: 'seat.prove', reqId: 'q1', sessionId: who.sid, clientId: who.cid, url: dialled, nonce });
  const answer: Frame = await ws.nextKind('seat.proof', 5000);
  const proven = answer.nonce === nonce && answer.proof === sign(keyOf(who.token), dialled, who.sid, who.cid, nonce, answer.serverNonce);
  ws.send(Object.assign({ v: 1, kind: 'session.join', sessionId: who.sid, clientId: who.cid, name: 'Ann' }, proven ? { resumeToken: who.token } : {}, extra));
  return { proven, ws, answer };
}

/** A relay at a port of its own in front of `target`. `edit` may rewrite each client message. Keeps all it saw. */
async function relay(target: number, edit: (text: string) => string): Promise<{ port: number; seen: () => string; close(): void }> {
  let seen = '';
  const socks: Socket[] = [];
  const srv = net.createServer((c: Socket) => {
    const up: Socket = net.connect(target, '127.0.0.1');
    socks.push(c, up);
    c.on('error', () => up.destroy()); up.on('error', () => c.destroy());
    c.on('close', () => up.destroy()); up.on('close', () => c.destroy());
    up.on('data', (d: Buffer) => { seen += d.toString('latin1'); c.write(d); });
    let buf = Buffer.alloc(0), open = false;
    c.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      if (!open) {
        const i = buf.indexOf('\r\n\r\n');
        if (i < 0) return;
        up.write(buf.subarray(0, i + 4)); buf = buf.subarray(i + 4); open = true;
      }
      while (buf.length >= 6) {
        let n = buf[1] & 0x7f, off = 2;
        if (n === 126) { n = buf.readUInt16BE(2); off = 4; } else if (n === 127) throw new Error('a frame this test never sends');
        if (buf.length < off + 4 + n) return;
        const mask = buf.subarray(off, off + 4);
        const text = Buffer.from(buf.subarray(off + 4, off + 4 + n).map((b, i) => b ^ mask[i % 4]));
        const op = buf[0];
        buf = buf.subarray(off + 4 + n);
        seen += text.toString('latin1');
        const out = op === 0x81 ? Buffer.from(edit(text.toString('utf8'))) : text;
        const head = out.length < 126 ? Buffer.from([op, 0x80 | out.length]) : Buffer.from([op, 0xfe, out.length >> 8, out.length & 255]);
        up.write(Buffer.concat([head, Buffer.alloc(4), out]));   // masked with zeroes
      }
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  return { port: srv.address().port, seen: () => seen, close: () => { socks.forEach((s) => s.destroy()); srv.close(); } };
}

function address(port: number, body: unknown, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/admin/api/address', method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, headers) },
      (res: import('http').IncomingMessage) => { res.resume(); res.on('end', () => resolve(res.statusCode || 0)); });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

function read(port: number, p: string, headers: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p, headers }, (res: import('http').IncomingMessage) => {
      let out = '';
      res.on('data', (c: Buffer) => { out += c.toString('utf8'); });
      res.on('end', () => (res.statusCode === 200 ? resolve(out) : reject(new Error(p + ' answered ' + res.statusCode))));
    }).on('error', reject);
  });
}

/** The first of these a join is answered with. */
async function outcome(ws: any): Promise<Frame> {
  for (;;) { const m: Frame = await ws.next(8000); if (m.kind === 'session.state' || m.kind === 'error') return m; }
}

async function test(_port: number): Promise<string> {
  for (const v of JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'seat_proof.json'), 'utf8')).vectors) {
    assert.strictEqual(sign(keyOf(v.token), v.url, v.sessionId, v.clientId, v.nonce, v.serverNonce), v.proof, 'this file signs like the fixture');
  }
  const dir = tmpDir('seat');
  let srv = await startServer({ port: 0, dataDir: dir, adminToken: ADMIN });
  let port: number = srv.port;
  const opened: { close(): void }[] = [];
  try {
    // ---- a seat, and its member back at the server's own address --------------------------------------------------
    const sid = K.uniq('sess_seat');
    const host = new K.Member('seat_host', 'Host'), ann = new K.Member('seat_ann', 'Ann'), eve = new K.Member('seat_eve', 'Eve');
    await host.create(port, sid);
    assert.ok((host.state.features || []).includes('seatProof'), 'the feature is announced');
    await ann.join(port, sid);
    await eve.join(port, sid);
    const me = { sid, cid: 'seat_ann', token: String(ann.token) };
    const real = 'ws://127.0.0.1:' + port;
    const direct = await comeBack(port, real, me);
    opened.push(direct.ws);
    assert.ok(direct.proven, 'the address of the socket itself is the server\'s own');
    const st = await outcome(direct.ws);
    assert.strictEqual(st.kind, 'session.state', JSON.stringify(st).slice(0, 200));
    me.token = String(st.you.resumeToken || me.token);

    // ---- the relay: at its own address, first passing everything on, then rewriting it to the real one -----------------
    for (const [what, edit] of [
      ['passing on', (t: string) => t],
      ['rewriting', (t: string) => t.replace(/"url":"[^"]*"/, '"url":"' + real + '"')]
    ] as [string, (t: string) => string][]) {
      const r = await relay(port, edit);
      opened.push(r);
      const got = await comeBack(r.port, 'ws://127.0.0.1:' + r.port, me);
      opened.push(got.ws);
      const joined = await outcome(got.ws);
      assert.deepStrictEqual([joined.kind, joined.code], ['error', 'clientid-in-use'], what + ': and no seat either');
      assert.strictEqual(got.proven, false, what + ': nothing proven at the relay\'s address');
      assert.ok(r.seen().includes('seat.proof') && r.seen().includes('session.join'), what + ': the relay did carry the exchange');
      assert.ok(!r.seen().includes(me.token), what + ': the relay never sees the token');
      if (what === 'rewriting') {
        // Proof that the server did sign, for its own address: only the address dialled stood in the way.
        const a = got.answer;
        assert.strictEqual(a.proof, sign(keyOf(me.token), real, sid, me.cid, a.nonce, a.serverNonce), 'the rewritten question was answered for real');
      }
    }

    // The same through the honest relay once Ann is gone: her slot still wants the token nobody gave.
    direct.ws.close();
    await K.sleep(300);
    const late = await relay(port, (t: string) => t);
    opened.push(late);
    const gone = await comeBack(late.port, 'ws://127.0.0.1:' + late.port, me);
    opened.push(gone.ws);
    assert.strictEqual((await outcome(gone.ws)).code, 'resume-token-required', 'the empty slot is not given away');

    // ---- refusals name the request, so the game knows its question was refused (a server without the kind too) ------
    const odd = new WsClient();
    await odd.connect(port);
    opened.push(odd);
    for (const [frame, code] of [[{ kind: 'seat.unheard-of' }, 'unknown-kind'], [{ kind: 'seat.prove', sessionId: sid }, 'bad-request']] as [object, string][]) {
      odd.send(Object.assign({ v: 1, reqId: 'q9' }, frame));
      const e: Frame = await odd.nextKind('error', 5000);
      assert.deepStrictEqual([e.code, e.reqId], [code, 'q9']);
    }

    // ---- a tunnel's address: named, replaced, removed ------------------------------------------------------------------
    const T1 = 'wss://one-two.trycloudflare.com', T2 = 'wss://three-four.trycloudflare.com';
    const proven = async (url: string): Promise<boolean> => { const r = await comeBack(port, url, me); r.ws.close(); return r.proven; };
    assert.strictEqual(await proven(T1), false, 'an address nobody named');
    const key = { 'x-eem-admin': ADMIN };
    assert.notStrictEqual(await address(port, { slot: 'tunnel', url: T1 }, {}), 200, 'no key');
    assert.notStrictEqual(await address(port, { slot: 'tunnel', url: T1 }, Object.assign({ 'cf-connecting-ip': '198.51.100.7', 'cf-ray': '1-AMS' }, key)), 200, 'the key, but through the tunnel');
    assert.strictEqual(await proven(T1), false, 'neither named it');
    assert.strictEqual(await address(port, { slot: 'tunnel', url: 'https://One-Two.trycloudflare.com/' }, key), 200);
    assert.strictEqual(await proven(T1), true, 'named by the owner, however it is spelt');
    assert.strictEqual(await address(port, { slot: 'tunnel', url: T2 }, key), 200);
    assert.deepStrictEqual([await proven(T1), await proven(T2)], [false, true], 'a new tunnel takes the place of the old one, whose name may be somebody else\'s tomorrow');
    assert.strictEqual(await address(port, { slot: 'tunnel', url: '' }, key), 200);
    assert.strictEqual(await proven(T2), false, 'removed');

    // ---- a listed session: the proven seat comes in, a new identity takes nothing from the person who had it ------------
    await ann.join(port, sid, { idToken: '' }).catch(() => null);
    host.send('lobby.settings', { settings: { allowList: true } });
    await host.waitFor('lobby.state', (m: Frame) => m.settings && m.settings.allowList === true);
    const listed = await comeBack(port, 'ws://127.0.0.1:' + port, me, { idToken: '' });
    opened.push(listed.ws);
    assert.strictEqual((await outcome(listed.ws)).kind, 'session.state', 'the seat passes the list, whoever holds the identity');
    const stranger = await comeBack(port, 'ws://127.0.0.1:' + port, { sid, cid: 'seat_new', token: me.token }, { idToken: '' });
    opened.push(stranger.ws);
    assert.strictEqual((await outcome(stranger.ws)).code, 'not-listed', 'another client id gets no proof and no way in');

    // ---- an editor's copy of the project holds nothing a proof can be made from --------------------------------------------
    const copy = (await K.metaPart(eve, 'session')).toString('utf8');
    const stored = fs.readFileSync(findMeta(dir, sid), 'utf8');
    assert.ok(stored.includes(keyOf(me.token)), 'the server does keep the seat key (or the next line proves nothing)');
    assert.ok(copy.includes('seat_ann') && !copy.includes(keyOf(me.token)) && !/seatKey/.test(copy), 'and no copy carries it');
    for (const p of ['/admin/api/export?sessionId=' + sid, '/admin/api/overview', '/admin/api/clients?sessionId=' + sid, '/admin/api/git?sessionId=' + sid]) {
      const text = await read(port, p, key);
      assert.ok(text.length > 2 && !text.includes(keyOf(me.token)) && !/seatKey/.test(text), 'nor does ' + p);
    }

    // ---- a restart: the seats are proven from disk, for the address of EEM_PUBLIC_URL too ----------------------------------------
    for (const m of [host, ann, eve]) m.c.close();
    for (const o of opened.splice(0)) o.close();
    await srv.close();
    srv = await startServer({ port: 0, dataDir: dir, adminToken: ADMIN, env: { EEM_PUBLIC_URL: 'https://eem.example.org, not an address' } });
    port = srv.port;
    assert.deepStrictEqual([await proven('wss://eem.example.org'), await proven('ws://127.0.0.1:' + port), await proven(T2)], [true, true, false]);
    return 'seat.prove: own address and a named tunnel prove the seat, a replaced or removed one does not; a relay, honest or rewriting, gets no token; the route wants the owner\'s key from this machine; no seat key in a project copy; proven from disk and for EEM_PUBLIC_URL after a restart';
  } finally {
    for (const o of opened) { try { o.close(); } catch (_) { /* closed */ } }
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The stored record of a session, wherever the server keeps it. */
function findMeta(dir: string, sid: string): string {
  const hit = (fs.readdirSync(dir, { recursive: true }) as string[]).map((f) => path.join(dir, String(f)))
    .find((f) => f.endsWith('.json') && fs.statSync(f).isFile() && fs.readFileSync(f, 'utf8').includes('"seat_ann"') && fs.readFileSync(f, 'utf8').includes('tokenHash'));
  assert.ok(hit, 'the stored record of ' + sid);
  return hit as string;
}

module.exports = { test };
