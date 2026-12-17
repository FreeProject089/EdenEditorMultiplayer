'use strict';
// docs/PROJECTS.md section 13: single player is the same protocol with one member on a loopback server.
// /v1/health says bind "loopback"; the whole flow (commit, branch, merge, checkout) works alone; the
// server never lists itself, refuses handoff and host addresses, and reopens its projects after a
// restart by session id. SKIP until features["projects"].
const assert = require('assert');
const http = require('http');
import type { WsMessage } from './lib/types.ts';
const K: any = require('./projects_kit.ts');

function getJson(port: number, p: string): Promise<{ status: number; body: any }> {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: p, timeout: 3000 }, (res: any) => {
      let b = '';
      res.on('data', (d: Buffer) => { b += d; });
      res.on('end', () => { let j: any = null; try { j = JSON.parse(b); } catch (_) { /* not json */ } resolve({ status: res.statusCode, body: j }); });
    });
    req.on('error', () => resolve({ status: 0, body: null }));
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, body: null }); });
  });
}

async function test(port: number): Promise<string> {
  const skip = await K.skipReason(port, 'projects_loopback'); if (skip) return skip;
  const env = { EEM_LOOPBACK: '1', EEM_EMBEDDED: '1' };
  const dataDir = K.tmpDir('loopback');
  const servers: any[] = [];
  const SID = K.uniq('sess_pl');
  const A = new K.Member('plA', 'Solo');
  try {
    const S = await K.ownServer('loopback-1', { dataDir, env, commitMinGapMs: 0 });
    servers.push(S);
    const h = await K.health(S.port);
    assert.strictEqual(h.bind, 'loopback');
    assert.ok((h.features as string[]).includes('projects'));

    await A.create(S.port, SID);
    await A.add('pl_u', 1);
    const c0 = await A.commit('start');
    await A.branch('try');
    await A.switchTo('try');
    await A.move('pl_u', 5);
    await A.attr('pl_u', 'name', 'alone');
    await A.commit('tried');
    await A.switchTo('main');
    const merged = await A.merge('try', 'main');
    assert.strictEqual(merged.kind, 'branch.merged');
    assert.strictEqual(merged.base.commit, c0.id);
    A.send('commit.checkout', { id: c0.id, mode: 'local' });
    const local = await A.waitFor('snapshot.state', (m: WsMessage) => m.restore === true && m.mode === 'local', 5000);
    assert.ok(local.snapshot || local.data, 'checkout delivers the old state to this PC only');

    await A.refused('project.ready', { canHost: true, addrs: ['192.168.1.5'], port: 47200 }, 'loopback-only');
    await A.refused('project.handoff', {}, 'loopback-only');
    const listed = await getJson(S.port, '/v1/sessions');
    assert.ok(!listed.body || !JSON.stringify(listed.body).includes(SID), 'a loopback server lists nothing');
    const head = ((await A.join(S.port, SID)).project as Record<string, any>).head;
    A.close();

    await S.close();
    servers.length = 0;
    const S2 = await K.ownServer('loopback-2', { dataDir, env });
    servers.push(S2);
    const A2 = new K.Member('plA', 'Solo');
    A2.token = A.token;
    const st = await A2.join(S2.port, SID);
    assert.deepStrictEqual((st.project as Record<string, any>).head, head, 'the project reopens from disk by session id');
    const list = await A2.commits('main');
    assert.strictEqual(list[0].kind, 'merge');
    A2.close();
    return 'bind loopback, commit/branch/merge/checkout alone, ready and handoff refused (loopback-only), not listed, reopened after restart with the same head';
  } finally {
    A.close();
    for (const s of servers) await s.close();
  }
}

module.exports = { test };
