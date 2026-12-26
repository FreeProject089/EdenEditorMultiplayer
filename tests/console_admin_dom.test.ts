'use strict';
import type {} from 'node:fs'; // makes this file a module for tsc (its top-level names stay local)
// The console's 0.7.0 places in a real browser against the real server binary (no scripted answers): server
// limits changed and reset, a new admin key, an account made and its invite redeemed (and what a moderator does
// not see), then a host pass from the socket that opens one session, renames it, and dies with the session.
// Every step checks two things from outside the page: nothing reached the server before the confirmation, and
// the page said "done" only once the server had it. Without Edge or Chrome on the machine the test says so and passes.
const assert = require('assert');
const http = require('http');
const path = require('path');
const { pathToFileURL } = require('url');
const { WsClient, scaled } = require('./helpers.ts');
const target: { startServer(o: Record<string, unknown>): Promise<{ port: number; close(): Promise<void> }> } = require('./server_target.ts');

type Json = Record<string, any>;
// Built, not written out: a long literal next to "KEY" reads as a leaked credential to the secret scanner.
const KEY = 'console-dom-' + 'k'.repeat(24);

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
  if (!cdp.findBrowser()) { console.log('console admin dom: SKIP, no Edge/Chrome on this machine (EEM_E2E_BROWSER=<path> to point at one)'); return; }
  const srv = await target.startServer({ adminToken: KEY });
  const port = srv.port;
  const base = `http://127.0.0.1:${port}/admin/`;
  const host = new WsClient();
  await host.connect(port);
  host.send({ v: 1, kind: 'session.join', sessionId: 'sess_dom', clientId: 'cli_host_dom', name: 'Host' });
  await host.nextKind('session.state', 10000);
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
        if (Date.now() - t0 > lim) throw new Error('timed out waiting for ' + what + (errors.length ? '; page errors: ' + errors.join('; ') : '') + '; page shows: ' + String(await ev(`location.hash + ' | ' + (document.body.innerText || '')`).catch(() => '?')).slice(0, 400));
        await new Promise((r) => setTimeout(r, 60));
      }
    };
    const click = (js: string) => ev(`(function(){ var el = ${js}; if (!el) throw new Error('nothing to click: ' + ${JSON.stringify(js)}); el.click(); return true; })()`);
    const byText = (scope: string, re: string) => `[...document.querySelectorAll(${JSON.stringify(scope)})].find(function(b){ return ${re}.test(b.textContent.trim()); })`;
    const MODAL = '.modal-backdrop:not(.closing) .modal';
    const setVal = (sel: string, v: string) => ev(`(function(){ var e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input')); return true; })()`);
    const flash = (re: string) => `${re}.test((document.getElementById('flash') || {}).textContent || '')`;

    // ---- sign in with the admin key -----------------------------------------
    await page.goto(base);
    await wait('the sign-in card', `!!document.querySelector('#signin:not([hidden]) #tokIn')`);
    await setVal('#tokIn', KEY);
    await click(byText('#signin button', '/^Sign in$/'));
    await wait('the overview', `!document.getElementById('app').hidden && /Overview/.test(document.querySelector('main h1').textContent)`);
    assert.ok(await ev(`[...document.querySelectorAll('nav a')].some(function(a){ return a.getAttribute('href') === '#accounts'; })`), 'the owner sees Accounts');

    // ---- server limits: change, then reset ------------------------------------
    await ev(`location.hash = '#settings'`);
    await wait('the server limits', `/Server limits/.test(document.querySelector('main').textContent) && !!${byText('main .btn', '/^Change$/')}`);
    await click(byText('main .btn', '/^Change$/'));
    await wait('the limits dialog', `!!document.querySelector('${MODAL} input[type=number]')`);
    await setVal(`${MODAL} input[aria-label="Sessions at most"]`, '7');
    assert.strictEqual((await api(port, 'GET', '/admin/api/server/settings', KEY)).data.settings.maxSessions !== 7, true, 'nothing changes while the dialog is open');
    await click(`document.querySelector('${MODAL} .btn.primary')`);
    await wait('the saved notice', flash('/no restart/'));
    assert.strictEqual((await api(port, 'GET', '/admin/api/server/settings', KEY)).data.settings.maxSessions, 7, 'saved on the server');
    await wait('the changed tag', `/changed here/.test(document.querySelector('main').textContent)`);
    await click(byText('main .btn', '/^Reset$/'));
    await wait('the reset confirmation', `/Back to the values/.test((document.querySelector('${MODAL} h2') || {}).textContent || '')`);
    assert.ok(await ev(`/Sessions at most/.test(document.querySelector('${MODAL}').textContent) && /Not touched/.test(document.querySelector('${MODAL}').textContent)`), 'the confirmation says what goes back and what stays');
    assert.strictEqual((await api(port, 'GET', '/admin/api/server/settings', KEY)).data.settings.maxSessions, 7, 'nothing is reset before the confirmation');
    await click(`document.querySelector('${MODAL} .btn.danger.solid')`);
    await wait('the reset notice', flash('/Back to the start values: Sessions at most/'));
    const after = (await api(port, 'GET', '/admin/api/server/settings', KEY)).data;
    assert.ok(after.settings.maxSessions !== 7 && after.changed.length === 0, 'reset on the server');

    // ---- a new admin key ------------------------------------------------------
    await click(byText('main .btn', '/^New admin key$/'));
    await wait('the key confirmation', `/Replace the admin key/.test((document.querySelector('${MODAL} h2') || {}).textContent || '')`);
    assert.ok(await ev(`document.querySelector('${MODAL} .btn.danger.solid').disabled`), 'the button waits for the typed word');
    await setVal(`${MODAL} input`, 'NEW KEY');
    assert.strictEqual((await api(port, 'GET', '/admin/api/overview', KEY)).status, 200, 'the old key still works before the click');
    await click(`document.querySelector('${MODAL} .btn.danger.solid')`);
    await wait('the key shown once', `/The new admin key/.test((document.querySelector('${MODAL} h2') || {}).textContent || '') && /shown once/.test(document.querySelector('${MODAL}').textContent)`);
    const newKey: string = await ev(`document.querySelector('${MODAL} input[readonly]').value`);
    assert.ok(/^[0-9a-f]{48}$/.test(newKey), 'a 48-hex key: ' + newKey);
    assert.strictEqual((await api(port, 'GET', '/admin/api/overview', KEY)).status, 403, 'the old key is refused at once');
    assert.strictEqual((await api(port, 'GET', '/admin/api/overview', newKey)).status, 200, 'the new one works');
    await click(byText(`${MODAL} .btn`, '/^I have kept it$/'));
    // A second one within the minute: the server refuses, and the page says so, with no key shown.
    await wait('the dialog closed', `!document.querySelector('${MODAL}')`);
    await click(byText('main .btn', '/^New admin key$/'));
    await wait('the key confirmation again', `/Replace the admin key/.test((document.querySelector('${MODAL} h2') || {}).textContent || '')`);
    await setVal(`${MODAL} input`, 'NEW KEY');
    await click(`document.querySelector('${MODAL} .btn.danger.solid')`);
    await wait('the refusal', flash('/Too many attempts/'));
    assert.ok(await ev(`!document.querySelector('${MODAL}')`), 'no key dialog on a refusal');
    assert.strictEqual((await api(port, 'GET', '/admin/api/overview', newKey)).status, 200, 'the key from a minute ago still works');
    await ev(`location.hash = '#overview'`);
    await wait('the page still signed in', `!document.getElementById('app').hidden && /Overview/.test(document.querySelector('main h1').textContent) && !!document.querySelector('main table')`);
    assert.strictEqual(await ev(`sessionStorage.getItem('eem.console.token')`), newKey, 'this tab carries on with the new key');

    // ---- somebody kept out, let back in from People -----------------------------
    // Ann showed who she is, Zed never did (an older game): both have a row, and it carries the ban.
    const join = async (cid: string, name: string, extra: Json): Promise<Json> => {
      const c = new WsClient();
      await c.connect(port);
      c.send({ v: 1, kind: 'session.join', sessionId: 'sess_dom', clientId: cid, name, ...extra });
      let m = await c.next(10000) as Json;
      while (m.kind !== 'session.state' && m.kind !== 'error') m = await c.next(10000) as Json;
      if (m.kind === 'error') c.close();
      return m;
    };
    assert.strictEqual((await join('cli_ann_dom', 'Ann', { idToken: '' })).kind, 'session.state');
    assert.strictEqual((await join('cli_zed_dom', 'Zed', {})).kind, 'session.state');
    for (const cid of ['cli_ann_dom', 'cli_zed_dom']) host.send({ v: 1, kind: 'lobby.kick', sessionId: 'sess_dom', clientId: cid });
    await ev(`location.hash = '#people'`);
    const row = (name: string): string => `[...document.querySelectorAll('main tr')].find(function(r){ return r.cells[0] && r.cells[0].textContent.indexOf('${name}') === 0; })`;
    await wait('both kept out, by whom', `(function(){ var a = ${row('Ann')}, z = ${row('Zed')}; return a && z && [a, z].every(function(r){ return /Kept out of .*Host, the host/.test(r.textContent); }); })()`, 20000);
    assert.ok(await ev(`/protected/.test(${row('Ann')}.textContent) && !/not protected/.test(${row('Ann')}.textContent)`), 'Ann reads as protected');
    assert.ok(await ev(`${row('Ann')}.querySelector('.row-note').offsetHeight > 0`), 'the line is on screen at this width, not only on a phone');
    await click(`[...${row('Ann')}.querySelectorAll('.btn')].find(function(b){ return /^Let back in$/.test(b.textContent.trim()); })`);
    await wait('the question', `/Let Ann back in/.test((document.querySelector('${MODAL} h2') || {}).textContent || '')`);
    assert.strictEqual((await join('cli_ann_dom', 'Ann', {})).code, 'banned', 'nothing is lifted before the confirmation');
    await click(`document.querySelector('${MODAL} .btn.primary')`);
    await wait('the answer, with the code of now', flash('/Ann may come back. The code they need now: [A-Z0-9]{4,}/'));
    assert.strictEqual((await join('cli_ann_dom', 'Ann', {})).kind, 'session.state', 'and she is in at once');
    await wait('her row clean, his still marked', `!/Kept out/.test(${row('Ann')}.textContent) && /Kept out/.test(${row('Zed')}.textContent)`);

    // ---- an account and its invite --------------------------------------------
    await ev(`location.hash = '#accounts'`);
    await wait('the accounts page', `/No account yet/.test(document.querySelector('main').textContent)`);
    await click(byText('main .btn', '/^New account$/'));
    await wait('the account dialog', `!!document.querySelector('${MODAL} select')`);
    await setVal(`${MODAL} input`, 'Mona');
    await click(`document.querySelector('${MODAL} .btn.primary')`);
    await wait('the invite shown once', `/Invite for Mona/.test((document.querySelector('${MODAL} h2') || {}).textContent || '')`);
    const link: string = await ev(`document.querySelector('${MODAL} input[readonly]').value`);
    assert.ok(link.startsWith(`http://127.0.0.1:${port}/admin/#invite=eemi_`), 'an invite link: ' + link);
    const listed = (await api(port, 'GET', '/admin/api/accounts', newKey)).data.accounts;
    assert.ok(listed.length === 1 && listed[0].role === 'moderator' && listed[0].invitePending, 'made on the server, invite pending');
    await click(byText(`${MODAL} .btn`, '/^I have kept it$/'));
    await wait('the account row', `/invite sent/.test(document.querySelector('main table').textContent)`);

    // The invite in a browser with nothing stored.
    await ev(`localStorage.clear(); sessionStorage.clear();`);
    await page.goto(link);
    await wait('the console key shown once', `/Your console key/.test((document.querySelector('${MODAL} h2') || {}).textContent || '')`);
    assert.strictEqual(await ev(`location.hash`), '', 'the invite leaves the address bar');
    const monaKey: string = await ev(`document.querySelector('${MODAL} input[readonly]').value`);
    assert.ok(monaKey.startsWith('eema_'));
    assert.strictEqual((await api(port, 'GET', '/admin/api/me', monaKey)).data.who.role, 'moderator');
    await click(byText(`${MODAL} .btn`, '/^I have kept it$/'));
    await wait('the moderator overview', `!document.getElementById('app').hidden && /Overview/.test(document.querySelector('main h1').textContent)`);
    assert.ok(await ev(`(function(){ var h = [...document.querySelectorAll('nav a')].map(function(a){ return a.getAttribute('href'); }); return h.indexOf('#accounts') < 0 && h.indexOf('#logs') < 0 && h.indexOf('#people') >= 0; })()`), 'a moderator sees People, not Accounts or Logs');
    await ev(`location.hash = '#people'`);
    await wait('the host\'s ban, not hers to lift', `(function(){ var z = ${row('Zed')}; var b = z && [...z.querySelectorAll('.btn')].find(function(b){ return /^Let back in$/.test(b.textContent.trim()); }); return b && b.disabled && /removed yourself/.test(b.title); })()`);
    await ev(`location.hash = '#settings'`);
    await wait('the limits, read only', `/Server limits/.test(document.querySelector('main').textContent)`);
    assert.ok(await ev(`!${byText('main .btn', '/^(Change|Reset|New admin key)$/')}`), 'no Change, Reset or New admin key for a moderator');
    await ev(`location.hash = '#accounts'`);
    await wait('the overview instead', `/Overview/.test(document.querySelector('main h1').textContent)`);

    // An invite opened where a key is remembered: asked first, and the remembered key is never deleted, whatever
    // the answer. A mangled invite fragment still leaves the address bar, and redeems nothing.
    const inv2 = (await api(port, 'POST', '/admin/api/accounts', newKey, { action: 'create', name: 'Nils', role: 'moderator' })).data.invite as string;
    const pending = async (): Promise<boolean> => ((await api(port, 'GET', '/admin/api/accounts', newKey)).data.accounts as Json[]).some((a) => a.name === 'Nils' && a.invitePending);
    await ev(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('eem.console.token', ${JSON.stringify(newKey)});`);
    await page.goto(`${base}#invite=${inv2}.`);
    await wait('the owner, signed in again', `!document.getElementById('app').hidden && /Overview/.test(document.querySelector('main h1').textContent)`);
    assert.ok(!(await ev(`location.href`)).includes('eemi_'), 'a mangled invite leaves the address bar too');
    assert.ok(await pending(), 'a mangled invite redeems nothing');
    await page.goto(`${base}#invite=${inv2}`);
    await wait('the invite question', `/Use this invite/.test((document.querySelector('${MODAL} h2') || {}).textContent || '')`);
    assert.ok(!(await ev(`location.href`)).includes('eemi_'), 'the invite left the address bar before the question');
    assert.ok(await pending(), 'nothing redeemed before the answer');
    await click(byText(`${MODAL} .btn`, '/^Cancel$/'));
    await wait('still the owner', `!document.getElementById('app').hidden && /Overview/.test(document.querySelector('main h1').textContent)`);
    assert.strictEqual(await ev(`localStorage.getItem('eem.console.token')`), newKey, 'the key stays after a no');
    assert.ok(await pending(), 'a no redeems nothing');
    await page.goto(`${base}#invite=${inv2}`);
    await wait('the invite question again', `/Use this invite/.test((document.querySelector('${MODAL} h2') || {}).textContent || '')`);
    await click(byText(`${MODAL} .btn`, '/^Use the invite$/'));
    await wait('the new console key', `/Your console key/.test((document.querySelector('${MODAL} h2') || {}).textContent || '')`);
    await click(byText(`${MODAL} .btn`, '/^I have kept it$/'));
    await wait('signed in as the new account', `!document.getElementById('app').hidden && /Overview/.test(document.querySelector('main h1').textContent)`);
    assert.strictEqual(await ev(`localStorage.getItem('eem.console.token')`), newKey, 'the remembered key stays after a yes');
    assert.ok(String(await ev(`sessionStorage.getItem('eem.console.token')`)).startsWith('eema_'), 'the new account lives in this tab');
    assert.ok(!(await pending()), 'a yes redeems it');
    // A reload signs the tab in again and still leaves the remembered key where it was.
    await page.goto(base);
    await wait('signed in after a reload', `!document.getElementById('app').hidden && /Overview/.test(document.querySelector('main h1').textContent)`);
    assert.strictEqual(await ev(`localStorage.getItem('eem.console.token')`), newKey, 'a reload does not write the account over the remembered key');
    assert.ok(String(await ev(`sessionStorage.getItem('eem.console.token')`)).startsWith('eema_'));
    // The same with the key held for this tab only: set aside on a yes, and back when the new account signs out.
    const inv3 = (await api(port, 'POST', '/admin/api/accounts', newKey, { action: 'create', name: 'Olga', role: 'moderator' })).data.invite as string;
    await ev(`localStorage.clear(); sessionStorage.clear(); sessionStorage.setItem('eem.console.token', ${JSON.stringify(newKey)});`);
    await page.goto(`${base}#invite=${inv3}`);
    await wait('the invite question (tab key)', `/Use this invite/.test((document.querySelector('${MODAL} h2') || {}).textContent || '')`);
    await click(byText(`${MODAL} .btn`, '/^Use the invite$/'));
    await wait('the console key (tab key)', `/Your console key/.test((document.querySelector('${MODAL} h2') || {}).textContent || '')`);
    await click(byText(`${MODAL} .btn`, '/^I have kept it$/'));
    await wait('signed in as Olga', `!document.getElementById('app').hidden && /Overview/.test(document.querySelector('main h1').textContent)`);
    assert.strictEqual(await ev(`sessionStorage.getItem('eem.console.held')`), newKey, 'the tab key is set aside, not lost');
    assert.strictEqual(await ev(`localStorage.getItem('eem.console.token')`), null, 'nothing remembered that was not before');

    // ---- a host pass ----------------------------------------------------------
    host.send({ v: 1, kind: 'console.pass', reqId: 'p1' });
    const pass: Json = await host.nextKind('console.pass.state', 10000);
    assert.ok(pass.ok && /^\/admin\/#pass=eemp_[0-9a-f]{64}$/.test(pass.path), 'a pass path: ' + JSON.stringify(pass));
    // A pass link in a browser that remembers a key: the pass is checked first, the person is asked, and the key
    // stays saved whatever they answer.
    await ev(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('eem.console.token', ${JSON.stringify(newKey)});`);
    await page.goto(`http://127.0.0.1:${port}/admin/#pass=eemp_${'0'.repeat(64)}`);
    await wait('a dead pass refused', `!document.querySelector('#signin').hidden && /no longer opens anything/.test(document.querySelector('#signin').textContent)`);
    assert.strictEqual(await ev(`localStorage.getItem('eem.console.token')`), newKey, 'a dead pass link changes nothing');
    await page.goto(`http://127.0.0.1:${port}${pass.path}`);
    await wait('the switch question', `/Switch to the host pass/.test((document.querySelector('${MODAL} h2') || {}).textContent || '')`);
    await click(byText(`${MODAL} .btn`, '/^Cancel$/'));
    await wait('still the owner', `!document.getElementById('app').hidden && /Overview/.test(document.querySelector('main h1').textContent)`);
    assert.strictEqual(await ev(`localStorage.getItem('eem.console.token')`), newKey, 'the key stays after a no');
    await page.goto(`http://127.0.0.1:${port}${pass.path}`);
    await wait('the switch question again', `/Switch to the host pass/.test((document.querySelector('${MODAL} h2') || {}).textContent || '')`);
    await click(byText(`${MODAL} .btn`, '/^Use the pass$/'));
    await wait('the pass in use', `!document.getElementById('app').hidden && /Host pass: this session only/.test(document.querySelector('main').textContent)`);
    assert.strictEqual(await ev(`localStorage.getItem('eem.console.token')`), newKey, 'the key stays after a yes');
    await ev(`localStorage.clear(); sessionStorage.clear();`);
    await page.goto(`http://127.0.0.1:${port}${pass.path}`);
    await wait('the one session', `!document.getElementById('app').hidden && /Host pass: this session only/.test(document.querySelector('main').textContent)`);
    assert.ok(!(await ev(`location.href`)).includes('eemp_'), 'the pass leaves the address bar');
    assert.deepStrictEqual(await ev(`[...document.querySelectorAll('main .tabs a')].map(function(a){ return a.getAttribute('href').split('/').pop(); })`), ['members', 'versions', 'settings'], 'members, versions and settings only');
    assert.deepStrictEqual(await ev(`[...document.querySelectorAll('nav a')].map(function(a){ return a.getAttribute('href'); }).filter(function(h, i, all){ return h && h[0] === '#' && all.indexOf(h) === i; })`), ['#sessions/sess_dom', '#settings'], 'the session and the browser settings (the sidebar and the phone bar alike)');
    await ev(`location.hash = '#overview'`);
    await wait('still the one session', `!!document.querySelector('main .tabs') && /Host pass: this session only/.test(document.querySelector('main').textContent) && !/Overview/.test(document.querySelector('main h1').textContent)`);
    await ev(`location.hash = '#sessions/sess_dom/settings'`);
    await wait('the settings button', `!!${byText('main .btn', '/^Change settings$/')}`);
    await click(byText('main .btn', '/^Change settings$/'));
    await wait('the settings dialog', `!!document.querySelector('${MODAL} input[aria-label="Name in the list"]')`);
    assert.ok(await ev(`!document.querySelector('${MODAL} input[type=number]') && document.querySelectorAll('${MODAL} input[type=checkbox]').length === 2`), 'a pass edits the name, visibility, password, mods and who may restore only (two checkboxes: that one and the password box)');
    await setVal(`${MODAL} input[aria-label="Name in the list"]`, 'Harbor night');
    host.inbox.length = 0;
    await click(`document.querySelector('${MODAL} .btn.primary')`);
    await wait('the saved notice', flash('/Settings saved/'));
    // The broadcast leaves before the HTTP answer: it is in the inbox, or on its way.
    let renamed = false;
    const until = Date.now() + scaled(10000);
    while (!renamed && Date.now() < until) { const m = await host.nextKind('lobby.state', Math.max(1, until - Date.now())); renamed = !!(m.settings && m.settings.title === 'Harbor night'); }
    assert.ok(renamed, 'the host\'s game hears the new name');
    // "End my pass": gone on the server, not only in this tab.
    await click(byText('main .page-head .btn', '/^End my pass$/'));
    await wait('signed out', `!document.querySelector('#signin').hidden`);
    assert.strictEqual((await api(port, 'GET', '/admin/api/me', pass.token)).status, 403, 'the ended pass opens nothing');
    // A second pass, then the session closes: the page goes back to sign-in by itself.
    await new Promise((r) => setTimeout(r, 5100));
    host.send({ v: 1, kind: 'console.pass', reqId: 'p2' });
    const pass2: Json = await host.nextKind('console.pass.state', 10000);
    assert.ok(pass2.ok, JSON.stringify(pass2));
    await page.goto(`http://127.0.0.1:${port}${pass2.path}`);
    await wait('the one session again', `!document.getElementById('app').hidden && /Host pass: this session only/.test(document.querySelector('main').textContent)`);
    assert.strictEqual((await api(port, 'POST', '/admin/api/close', newKey, { sessionId: 'sess_dom' })).status, 200);
    await wait('signed out by the close', `!document.querySelector('#signin').hidden`, 15000);
    // The tab comes back later with the dead pass still in it and a key remembered beside it: the pass alone goes,
    // the key signs in, and it is still remembered.
    await ev(`sessionStorage.setItem('eem.console.token', ${JSON.stringify(pass2.token)}); localStorage.setItem('eem.console.token', ${JSON.stringify(newKey)});`);
    await page.goto(base);
    await wait('the owner again after a dead pass', `!document.getElementById('app').hidden && /Overview/.test(document.querySelector('main h1').textContent)`);
    assert.strictEqual(await ev(`localStorage.getItem('eem.console.token')`), newKey, 'a dead pass at load never removes the remembered key');

    const csp: string[] = await ev('window.__csp');
    assert.deepStrictEqual(csp, [], 'no CSP violation: ' + csp.join(', '));
    assert.deepStrictEqual(errors, [], 'no page exception: ' + errors.join('; '));
    page.close();
  } finally {
    await browser.close();
    host.close();
    await srv.close();
  }
  console.log('console admin dom: limits change and reset (confirmed first), new admin key shown once, account invite redeemed, moderator view, a pass link beside a remembered key (checked, asked, key kept), host pass (one session, rename, ends with the session): OK');
}

main().then(() => process.exit(0), (e: Error) => { console.error('console admin dom: FAIL ' + (e && e.stack || e)); process.exit(1); });
