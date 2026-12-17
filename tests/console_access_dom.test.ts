'use strict';
import type {} from 'node:fs'; // makes this file a module for tsc (its top-level names stay local)
// Who may come in (0.7.0, features `lock` and `allowList`), in a real browser against the real server binary: a
// session's lock switched from its settings tab, a member put on its allow-list by the identity its game proved, an
// invite shown once and withdrawn, a person taken off after a confirmation, the server's own lock, and what a
// moderator is not offered (anything that lets someone in). Each step is checked on the server, not on the page.
// Without Edge or Chrome on the machine the test says so and passes.
const assert = require('assert');
const http = require('http');
const path = require('path');
const { pathToFileURL } = require('url');
const { WsClient, scaled } = require('./helpers.ts');
const target: { startServer(o: Record<string, unknown>): Promise<{ port: number; close(): Promise<void> }> } = require('./server_target.ts');

type Json = Record<string, any>;
// Built, not written out: a long literal next to "KEY" reads as a leaked credential to the secret scanner.
const KEY = 'console-acc-' + 'q'.repeat(24);

function api(port: number, method: string, p: string, cred: string, body?: unknown): Promise<{ status: number; data: Json }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const headers: Record<string, string | number> = { 'x-eem-admin': cred };
    if (body !== undefined) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(payload); }
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (res: import('http').IncomingMessage) => {
      let out = '';
      res.on('data', (c: Buffer) => { out += c.toString('utf8'); });
      res.on('end', () => { let d: Json = {}; try { d = out ? JSON.parse(out) : {}; } catch (_) { d = {}; } resolve({ status: res.statusCode || 0, data: d }); });
    });
    r.on('error', reject);
    r.end(payload);
  });
}

async function main(): Promise<void> {
  const cdp = await import(pathToFileURL(path.join(__dirname, 'e2e', 'cdp.mjs')).href);
  if (!cdp.findBrowser()) { console.log('console access dom: SKIP, no Edge/Chrome on this machine (EEM_E2E_BROWSER=<path> to point at one)'); return; }
  const srv = await target.startServer({ adminToken: KEY });
  const port = srv.port;
  const base = `http://127.0.0.1:${port}/admin/`;
  const sid = 'sess_acc';
  // The host, and Ann, whose game asks for an identity (idToken: "") and so can be listed.
  const host = new WsClient();
  await host.connect(port);
  host.send({ v: 1, kind: 'session.join', sessionId: sid, clientId: 'cli_host_acc', name: 'Host', idToken: '' });
  await host.nextKind('session.state', 10000);
  const ann = new WsClient();
  await ann.connect(port);
  ann.send({ v: 1, kind: 'session.join', sessionId: sid, clientId: 'cli_ann_acc', name: 'Ann', idToken: '' });
  await ann.nextKind('session.state', 10000);
  const list = async (): Promise<Json> => (await api(port, 'GET', '/admin/api/session/allow?sessionId=' + sid, KEY)).data;
  const browser = await cdp.launchBrowser();
  const errors: string[] = [];
  try {
    const page = await browser.newPage(1280, 900, 1);
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: "window.__csp=[];document.addEventListener('securitypolicyviolation',function(e){window.__csp.push(e.violatedDirective+' '+e.blockedURI)});" });
    page.on('Runtime.exceptionThrown', (p: Json) => errors.push('exception: ' + JSON.stringify(p.exceptionDetails && (p.exceptionDetails.exception ? p.exceptionDetails.exception.description : p.exceptionDetails.text))));
    const ev = (js: string): Promise<any> => page.eval(js);
    const wait = async (what: string, js: string, ms = 8000): Promise<any> => {
      const t0 = Date.now(), lim = scaled(ms);
      for (;;) {
        const v = await ev(js).catch(() => null);
        if (v) return v;
        if (Date.now() - t0 > lim) throw new Error('timed out waiting for ' + what + (errors.length ? '; page errors: ' + errors.join('; ') : '') + '; page shows: ' + String(await ev(`location.hash + ' | ' + (document.body.innerText || '')`).catch(() => '?')).slice(0, 600));
        await new Promise((r) => setTimeout(r, 60));
      }
    };
    const click = (js: string) => ev(`(function(){ var el = ${js}; if (!el) throw new Error('nothing to click: ' + ${JSON.stringify(js)}); el.click(); return true; })()`);
    const byText = (scope: string, re: string) => `[...document.querySelectorAll(${JSON.stringify(scope)})].find(function(b){ return ${re}.test(b.textContent.trim()); })`;
    const MODAL = '.modal-backdrop:not(.closing) .modal';
    const setVal = (sel: string, v: string) => ev(`(function(){ var e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input')); return true; })()`);
    const flash = (re: string) => `${re}.test((document.getElementById('flash') || {}).textContent || '')`;
    // The "Who may come in" group, and a button in it.
    const GROUP = `[...document.querySelectorAll('main .group')].find(function(g){ return /^Who may come in$/.test((g.querySelector('h3 > .grow') || {}).textContent || ''); })`;
    const inGroup = (re: string) => `(function(){ var g = ${GROUP}; return g ? [...g.querySelectorAll('.btn')].find(function(b){ return ${re}.test(b.textContent.trim()); }) : null; })()`;
    // The lock's own row: its switch button is the first in the group.
    const lockRow = `(function(){ var g = ${GROUP}; if (!g) return ''; var f = [...g.querySelectorAll('.field')].find(function(x){ return /^Lock/.test(x.textContent.trim()); }); return f ? f.textContent : ''; })()`;

    await page.goto(base);
    await wait('the sign-in card', `!!document.querySelector('#signin:not([hidden]) #tokIn')`);
    await setVal('#tokIn', KEY);
    await click(byText('#signin button', '/^Sign in$/'));
    await wait('the overview', `!document.getElementById('app').hidden && /Overview/.test(document.querySelector('main h1').textContent)`);

    // ---- the session's lock ---------------------------------------------------------------------------------
    await ev(`location.hash = '#sessions/${sid}/settings'`);
    await wait('the access group', `!!${GROUP} && /Nobody on the list/.test((${GROUP}).textContent)`);
    assert.strictEqual((await list()).locked, false);
    await click(`(function(){ var g = ${GROUP}; var f = [...g.querySelectorAll('.field')].find(function(x){ return /^Lock/.test(x.textContent.trim()); }); return f.querySelector('.btn'); })()`);
    await wait('the lock notice', flash('/Locked: nobody new comes in/'));
    assert.strictEqual((await list()).locked, true, 'locked on the server');
    await wait('the lock shown on', `/On/.test(${lockRow}) && /Turn off/.test(${lockRow})`);
    // ---- a member on the list, by the identity its game proved ------------------------------------------------
    await ev(`(function(){ var g = ${GROUP}; var s = g.querySelector('select'); s.value = 'cli_ann_acc'; return true; })()`);
    await click(inGroup('/^Add$/'));
    await wait('Ann on the list', `/Ann/.test((${GROUP}).querySelector('table') ? (${GROUP}).querySelector('table').textContent : '')`);
    const l1 = await list();
    assert.ok(l1.people.length === 1 && /^per_[0-9a-f]{16}$/.test(l1.people[0].personId) && l1.people[0].name === 'Ann', JSON.stringify(l1));

    // ---- an invite, shown once, then withdrawn -----------------------------------------------------------------
    await click(inGroup('/^New invite$/'));
    await wait('the invite dialog', `/^Invite$/.test((document.querySelector('${MODAL} h2') || {}).textContent || '')`);
    const inv: string = await ev(`document.querySelector('${MODAL} input[readonly]').value`);
    assert.ok(/^eeml_[0-9a-f]{64}$/.test(inv), 'an invite: ' + inv);
    assert.strictEqual((await list()).invites, 1, 'one live invite on the server');
    assert.ok(JSON.stringify(await list()).indexOf(inv) < 0, 'the list never shows an invite again');
    await click(byText(`${MODAL} .btn`, '/^I have kept it$/'));
    await wait('the withdraw button', `!!${inGroup('/^Withdraw 1 invite$/')}`);
    await click(inGroup('/^Withdraw 1 invite$/'));
    await wait('the withdraw confirmation', `/Withdraw every invite/.test((document.querySelector('${MODAL} h2') || {}).textContent || '')`);
    assert.strictEqual((await list()).invites, 1, 'nothing is withdrawn before the confirmation');
    await click(`document.querySelector('${MODAL} .btn.danger.solid')`);
    await wait('no invite left', `!${inGroup('/^Withdraw/')}`);
    assert.strictEqual((await list()).invites, 0, 'withdrawn on the server');

    // ---- taken off, after a confirmation ------------------------------------------------------------------------
    await click(`(${GROUP}).querySelector('table .btn.danger')`);
    await wait('the take-off confirmation', `/Take Ann off the list/.test((document.querySelector('${MODAL} h2') || {}).textContent || '')`);
    assert.strictEqual((await list()).people.length, 1, 'still listed before the confirmation');
    await click(`document.querySelector('${MODAL} .btn.danger.solid')`);
    await wait('the list empty again', `/Nobody on the list/.test((${GROUP}).textContent)`);
    assert.strictEqual((await list()).people.length, 0, 'taken off on the server');

    // The sessions list says it too: the row's `locked`, as a badge.
    await ev(`location.hash = '#sessions'`);
    await wait('the Locked badge in the sessions list', `[...document.querySelectorAll('main table .badge')].some(function(b){ return b.textContent === 'Locked'; })`, 12000);

    // ---- the server's lock --------------------------------------------------------------------------------------
    await ev(`location.hash = '#settings'`);
    const SGROUP = `[...document.querySelectorAll('main .group')].find(function(g){ return /^Who may come in to this server$/.test((g.querySelector('h3 > .grow') || {}).textContent || ''); })`;
    await wait('the server access group', `!!${SGROUP}`);
    await click(`(function(){ var g = ${SGROUP}; var f = [...g.querySelectorAll('.field')].find(function(x){ return /^Lock/.test(x.textContent.trim()); }); return f.querySelector('.btn'); })()`);
    await wait('the server lock notice', flash('/Locked: nobody new comes in/'));
    const live = (await api(port, 'GET', '/admin/api/server/settings', KEY)).data;
    assert.strictEqual(live.settings.locked, true, 'the server is locked');
    assert.ok(live.changed.indexOf('locked') >= 0, 'and says the console changed it');
    assert.strictEqual((await api(port, 'POST', '/admin/api/server/settings', KEY, { settings: { locked: false } })).status, 200);

    // ---- a moderator: closes doors, never opens one ----------------------------------------------------------------
    const acc = (await api(port, 'POST', '/admin/api/accounts', KEY, { action: 'create', name: 'Mona', role: 'moderator' })).data;
    const red = (await api(port, 'POST', '/admin/api/accounts/redeem', '', { invite: acc.invite })).data;
    await ev(`localStorage.clear(); sessionStorage.clear();`);
    await page.goto(base);
    await wait('the sign-in card again', `!!document.querySelector('#signin:not([hidden]) #tokIn')`);
    await setVal('#tokIn', red.token);
    await click(byText('#signin button', '/^Sign in$/'));
    await wait('the moderator overview', `!document.getElementById('app').hidden && /Overview/.test(document.querySelector('main h1').textContent)`);
    await ev(`location.hash = '#sessions/${sid}/settings'`);
    await wait('the access group for a moderator', `!!${GROUP}`);
    assert.ok(await ev(`!${inGroup('/^New invite$/')} && !${inGroup('/^Add$/')}`), 'no invite and no add for a moderator');
    assert.ok(await ev(`/Turn off/.test(${lockRow}) === false && /On/.test(${lockRow})`), 'the lock is on, and a moderator is offered no way to turn it off');
    assert.strictEqual((await api(port, 'POST', '/admin/api/session/settings', red.token, { sessionId: sid, settings: { locked: false } })).status, 403, 'and the server refuses it anyway');

    const csp: string[] = await ev('window.__csp');
    assert.deepStrictEqual(csp, [], 'no CSP violation: ' + csp.join(', '));
    assert.deepStrictEqual(errors, [], 'no page exception: ' + errors.join('; '));
    page.close();
  } finally {
    await browser.close();
    host.close();
    ann.close();
    await srv.close();
  }
  console.log('console access dom: session lock, a member listed by identity, an invite shown once and withdrawn after a confirmation, a person taken off after a confirmation, the server lock, a moderator offered no way in: OK');
}

main().then(() => process.exit(0), (e: Error) => { console.error('console access dom: FAIL ' + (e && e.stack || e)); process.exit(1); });
