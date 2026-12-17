'use strict';
// The server console as the server binary serves it: one page, its policy and headers, the generated
// file in step with console/, and the answers tests/console_dom.test.ts fakes kept to the real shapes.
const assert = require('assert');
const http = require('http');
const crypto = require('crypto');
const path = require('path');
const { execFileSync } = require('child_process');
import type { Op, SimEdenLike } from './lib/types.ts';
const { SimEden, makeOp }: { SimEden: new (clientId: string, sessionId: string) => SimEdenLike; makeOp(o: unknown): Op } = require('./helpers.ts');

type Json = Record<string, any>;
interface Res { status: number; headers: Record<string, string | string[] | undefined>; body: string }

function req(port: number, method: string, p: string, body?: unknown): Promise<Res> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const headers: Record<string, string | number> = body === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) };
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (res: import('http').IncomingMessage) => {
      let out = '';
      res.on('data', (c: Buffer) => { out += c.toString('utf8'); });
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: out }));
    });
    r.on('error', reject);
    r.setTimeout(5000, () => r.destroy(new Error('http-timeout')));
    r.end(payload);
  });
}

/** Keys of `fake` missing from `real`, walked through objects and first array items. */
function extraKeys(fake: unknown, real: unknown, at: string, out: string[]): string[] {
  if (Array.isArray(fake)) {
    if (fake.length && Array.isArray(real) && real.length) extraKeys(fake[0], real[0], at + '[0]', out);
    return out;
  }
  if (!fake || typeof fake !== 'object' || !real || typeof real !== 'object') return out;
  if (/\.(byBranch|attrs|refusals|refusalsTotal)$/.test(at)) return out; // keyed by branch name, Eden attribute or error code, not a fixed shape
  for (const k of Object.keys(fake as Json)) {
    if (k.startsWith('$')) continue;
    if (!(k in (real as Json))) out.push(at + '.' + k);
    else extraKeys((fake as Json)[k], (real as Json)[k], at + '.' + k, out);
  }
  return out;
}

async function test(port: number): Promise<string> {
  // ---- the page and its policy -----------------------------------------------
  const page = await req(port, 'GET', '/admin/');
  assert.strictEqual(page.status, 200, '/admin/ answers 200');
  assert.ok(/^text\/html/.test(String(page.headers['content-type'])), 'as HTML');
  assert.ok(/no-store/.test(String(page.headers['cache-control'])), 'never cached');
  assert.strictEqual(page.headers['x-content-type-options'], 'nosniff', 'nosniff');
  const html = page.body;
  const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html);
  assert.ok(meta, 'the page carries its own policy');
  assert.ok(html.indexOf(meta![0]) < html.indexOf('<style>') && html.indexOf(meta![0]) < html.indexOf('<script>'), 'the policy comes before any style or script');
  const policy = meta![1];
  assert.ok(/default-src 'none'/.test(policy) && /connect-src 'self'/.test(policy) && /base-uri 'none'/.test(policy) && /form-action 'none'/.test(policy), 'a closed default policy: ' + policy);
  assert.ok(!/unsafe-inline|unsafe-eval|\*/.test(policy), 'no unsafe-inline, unsafe-eval or wildcard');
  assert.strictEqual((html.match(/<script\b/g) || []).length, 1, 'one script');
  assert.strictEqual((html.match(/<style\b/g) || []).length, 1, 'one stylesheet');
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
  const style = /<style>([\s\S]*?)<\/style>/.exec(html)![1];
  const hash = (s: string) => "'sha256-" + crypto.createHash('sha256').update(s, 'utf8').digest('base64') + "'";
  assert.ok(policy.includes('script-src ' + hash(script)), 'the script is allowed by its hash');
  assert.ok(policy.includes('style-src ' + hash(style)), 'the stylesheet is allowed by its hash');
  assert.ok(!/\sstyle\s*=/i.test(html.replace(script, '')), 'no style attribute (the policy would block it)');
  assert.ok(!/\son[a-z]+\s*=\s*["']/i.test(html.replace(script, '')), 'no inline event handler');
  assert.ok(!/(src|href)\s*=\s*["']?(https?:)?\/\//i.test(html), 'nothing from another origin');
  const urls = Array.from(new Set(html.match(/https?:\/\/[a-z0-9./_-]+/gi) || [])).sort();
  assert.deepStrictEqual(urls, ['http://www.w3.org/2000/svg', 'https://edeneditor-multiplayer.netlify.app/', 'https://ko-fi.com/freeproject'],
    'the only outside addresses are the SVG namespace and the two footer links');
  assert.ok(/window\.top !== window\.self/.test(script), 'framed, the page stays inert');
  assert.ok(!/\.innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=|document\.write|\beval\(|new Function\(/.test(script), 'no HTML or code built from strings');
  assert.ok(!/[?&]token=/.test(script), 'the token never goes in a URL');

  // The full header set the server sends with the page.
  const H = (k: string): string => String(page.headers[k] || '');
  assert.ok(H('content-security-policy').startsWith(policy) && /frame-ancestors 'none'/.test(H('content-security-policy')), 'the header policy adds frame-ancestors');
  assert.strictEqual(H('x-frame-options'), 'DENY');
  assert.strictEqual(H('cache-control'), 'no-store');
  assert.strictEqual(H('referrer-policy'), 'no-referrer');
  // console/ and the copy embedded in the server agree.
  execFileSync(process.execPath, [path.join(__dirname, '..', 'tools', 'gen_console.cjs'), '--check'], { stdio: 'pipe' });

  // ---- the faked answers have the real shapes ------------------------------------
  const sid = 'sess_console_shape';
  const A = new SimEden('cli_console_a', sid);
  await A.connect(port);
  A.local(makeOp({ clientId: 'cli_console_a', sessionId: sid, entityId: 'ent_console_1', type: 'entity.create', payload: { class: 'Land_CamoBox', position: [1, 0, 1] } }));
  await A.waitForRevision(1, 5000);
  const FX: Json = require('./fixtures/console_api.json');
  const real: Json = {};
  const j = async (m: string, p: string, b?: unknown) => JSON.parse((await req(port, m, p, b)).body);
  real.snapshot = await j('POST', '/admin/api/snapshot', { sessionId: sid, label: 'shape check' });
  A.local(makeOp({ clientId: 'cli_console_a', sessionId: sid, entityId: 'ent_console_2', type: 'entity.create', payload: { class: 'Land_CamoBox', position: [2, 0, 1] } }));
  await A.waitForRevision(2, 5000);
  real.overview = await j('GET', '/admin/api/overview');
  real.overview.sessions = real.overview.sessions.filter((s: Json) => s.sessionId === sid);
  real.clients = await j('GET', '/admin/api/clients');
  real.git = await j('GET', '/admin/api/git?sessionId=' + sid);
  real.activity = await j('GET', '/admin/api/activity?sessionId=' + sid + '&limit=80');
  real.log = await j('GET', '/admin/api/log?since=0');
  const snapId = (real.git.snapshots.find((s: Json) => s.label === 'shape check') || {}).id;
  assert.ok(snapId, 'the named version is listed');
  real.diff = await j('POST', '/admin/api/snapshot/diff', { sessionId: sid, id: snapId });
  // More than half of the mission would go: the server asks for a confirmation, in the console's wording.
  A.local(makeOp({ clientId: 'cli_console_a', sessionId: sid, entityId: 'ent_console_3', type: 'entity.create', payload: { class: 'Land_CamoBox', position: [3, 0, 1] } }));
  await A.waitForRevision(3, 5000);
  const shrink = await j('POST', '/admin/api/snapshot/restore', { sessionId: sid, id: snapId });
  real.restore = await j('POST', '/admin/api/snapshot/restore', { sessionId: sid, id: snapId, confirm: true });
  for (const k of ['overview', 'clients', 'git', 'activity', 'log', 'snapshot', 'diff', 'restore']) {
    const extra = extraKeys(FX[k], real[k], k, []);
    assert.deepStrictEqual(extra, [], 'the console fixture has fields the server does not send: ' + extra.join(', '));
  }
  // What the console reads must be there: the other direction, on the rows it draws.
  const must: [string, Json, Json][] = [
    ['overview.sessions[0]', FX.overview.sessions[0], real.overview.sessions[0]],
    ['overview.sessions[0].players[0]', FX.overview.sessions[0].players[0], real.overview.sessions[0].players[0]],
    ['git.snapshots[0]', FX.git.snapshots[0], real.git.snapshots[0]],
    ['git.branches[0]', FX.git.branches[0], real.git.branches[0]],
    ['git.players[0]', FX.git.players[0], real.git.players[0]],
    ['log.log[0]', FX.log.log[0], real.log.log[real.log.log.length - 1]],
    ['clients.clients[0]', FX.clients.clients[0], real.clients.clients[0]]
  ];
  for (const [at, fake, r] of must) {
    const missing = extraKeys(r, fake, at, []);
    assert.deepStrictEqual(missing, [], 'the server sends fields the console fixture lacks: ' + missing.join(', '));
  }
  // A refused restore names its error the way the console parses it.
  assert.ok(/this version has (\d+) entities, the mission has (\d+)/.test(FX.restoreShrinks.message), 'the fixture message is the server wording');
  const words = JSON.stringify(shrink);
  assert.ok(/this version has 1 entities, the mission has 3/.test(words), 'the server words a shrinking restore the way the console reads it, got ' + JSON.stringify(shrink));
  // The 0.7.0 additions (FX.capable): details beside the rows and the disk figures, both ways; metrics and a
  // trash entry, everything the fixture has.
  const C: Json = FX.capable;
  const feats: string[] = ((await req(port, 'GET', '/admin/api/capabilities')).status === 200 ? (await j('GET', '/admin/api/capabilities')).features : []) || [];
  if (!feats.includes('sessionDetails')) { A.close(); return 'console page: one page, hashed policy, headers exported, generated copies in step, fixtures match the real API (no 0.7.0 details on this server)'; }
  const both = (at: string, fake: Json, r: Json) => {
    assert.deepStrictEqual(extraKeys(fake, r, at, []), [], at + ': the fixture has fields the server does not send');
    assert.deepStrictEqual(extraKeys(r, fake, at, []), [], at + ': the server sends fields the fixture lacks');
  };
  both('details', C.details.sess_north, real.overview.details[sid]);
  both('disk', C.disk, real.overview.disk);
  const metrics = await j('GET', '/admin/api/metrics');
  { const mx = extraKeys(C.metrics, metrics, 'metrics', []); assert.deepStrictEqual(mx, [], 'metrics: the fixture has fields the server does not send: ' + mx.join(', ')); }
  A.close();
  await j('POST', '/admin/api/close', { sessionId: sid });
  const trash = await j('GET', '/admin/api/trash');
  assert.ok(trash.items.some((i: Json) => i.sessionId === sid), 'the closed session is in the trash');
  both('trash', C.trash, Object.assign({}, trash, { items: trash.items.filter((i: Json) => i.sessionId === sid) }));
  return 'console page: one page, hashed policy, headers exported, generated copies in step, fixtures match the real API';
}

module.exports = { test };
