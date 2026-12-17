'use strict';
import type {} from 'node:fs'; // makes this file a module for tsc (its top-level names stay local)
// The server console in a real browser against a scripted admin API (tests/fixtures/console_api.json):
// sign-in, hostile names shown as text, kick, a named version, export, the two-step restore, a merge with
// bulk conflict choices, logs (masking, filter, pause), an expired token, a lost server and a frame. The page
// is the one the server binary serves at GET /admin/, with its headers, and it must raise no CSP violation.
// Without Edge or Chrome on the machine the test says so and passes.
const assert = require('assert');
const http = require('http');
const path = require('path');
const { pathToFileURL } = require('url');

type Json = Record<string, any>;
const FX: Json = require('./fixtures/console_api.json');
// The page and its headers, read from the server binary at start (main) and served by the mock below.
let PAGE = '';
let HEADERS: Record<string, string> = {};
async function realPage(): Promise<void> {
  const target: { startServer(o: Record<string, unknown>): Promise<{ port: number; close(): Promise<void> }> } = require('./server_target.ts');
  const s = await target.startServer({});
  try {
    await new Promise<void>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: s.port, path: '/admin/' }, (res: import('http').IncomingMessage) => {
        let b = '';
        res.on('data', (c: Buffer) => { b += c.toString('utf8'); });
        res.on('end', () => {
          PAGE = b;
          for (const [k, v] of Object.entries(res.headers)) if (typeof v === 'string' && !/^(content-length|date|connection|keep-alive|transfer-encoding)$/i.test(k)) HEADERS[k] = v;
          resolve();
        });
      }).on('error', reject);
    });
  } finally { await s.close(); }
  assert.ok(PAGE.includes('<script>') && HEADERS['content-security-policy'], 'the server binary serves the console with its policy');
}

/** The page as a build with a third, partial language would serve it: the pseudo-locale of tests/fixtures/i18n/qps.json
 * (its console.* keys) added to the inline tables, and the policy hash of the changed script recomputed. */
function pageWithQps(complete: number): { page: string; headers: Record<string, string> } {
  const crypto = require('crypto');
  const qps: Json = JSON.parse(require('fs').readFileSync(path.join(__dirname, 'fixtures', 'i18n', 'qps.json'), 'utf8'));
  const strings: Json = {};
  for (const k of Object.keys(qps)) if (k.startsWith('console.')) strings[k] = qps[k];
  const old = (/<script>([\s\S]*?)<\/script>/.exec(PAGE) as RegExpExecArray)[1];
  const langs = /var CONSOLE_LANGS = (\[[^\n]*\]);/.exec(old) as RegExpExecArray;
  assert.ok(langs && old.includes('var CONSOLE_STRINGS = {'), 'the page carries its language tables');
  const next = old.split('var CONSOLE_STRINGS = {').join('var CONSOLE_STRINGS = {"qps": ' + JSON.stringify(strings) + ',')
    .split(langs[0]).join('var CONSOLE_LANGS = ' + JSON.stringify(JSON.parse(langs[1]).concat([{ code: 'qps', name: '[Pséüdö]', complete }])) + ';');
  const hash = (x: string) => "'sha256-" + crypto.createHash('sha256').update(x, 'utf8').digest('base64') + "'";
  const swap = (x: string) => x.split(hash(old)).join(hash(next));
  const headers: Record<string, string> = {};
  for (const k of Object.keys(HEADERS)) headers[k] = swap(HEADERS[k]);
  return { page: swap(PAGE).split(old).join(next), headers };
}
let QPS: { page: string; headers: Record<string, string> } = { page: '', headers: {} };
const TOKEN = 'good-token-0123456789';

interface Seen { method: string; url: string; headers: Record<string, string | string[] | undefined>; body: Json | null }

function mockServer() {
  // `capable`: the server announces branchStats, mergeDryRun and diffAgainst and answers with FX.capable.
  const st = { seen: [] as Seen[], expired: false, down: false, logReads: 0, capable: false, previews: 0, merges: 0, qps: false, trashGone: false, reclaimed: false, unbanned: false };
  const srv = http.createServer((req: import('http').IncomingMessage, res: import('http').ServerResponse) => {
    let raw = '';
    req.on('data', (c: Buffer) => { raw += c.toString('utf8'); });
    req.on('end', () => {
      const u = new URL(req.url || '/', 'http://x');
      let body: Json | null = null;
      try { body = raw ? JSON.parse(raw) : null; } catch (_) { body = null; }
      if (u.pathname.startsWith('/admin/api/')) st.seen.push({ method: req.method || '', url: req.url || '', headers: req.headers, body });
      const send = (code: number, obj: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
      if (st.down && u.pathname.startsWith('/admin/api/')) { req.socket.destroy(); return; }
      if (u.pathname === '/admin/' && req.method === 'GET') { res.writeHead(200, st.qps ? QPS.headers : HEADERS); res.end(st.qps ? QPS.page : PAGE); return; }
      // The page without its frame headers, and a page that frames it: the script's own guard is all that is left.
      if (u.pathname === '/admin/unframed') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(PAGE); return; }
      if (u.pathname === '/host') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<!doctype html><iframe id="f" src="/admin/unframed" width="800" height="600"></iframe>'); return; }
      if (u.pathname === '/v1/sessions') return send(200, { lobbies: [{ sessionId: 'sess_north', title: 'Operation <i>North</i>', map: 'Altis', visibility: 'public' }] });
      if (u.pathname === '/v1/health') return send(200, { ok: true, v: 1, sessions: 2, mode: 'lan', auth: true, serverVersion: '0.7.0' });
      if (!u.pathname.startsWith('/admin/api/')) return send(404, { error: 'not-found' });
      if (st.expired || req.headers['x-eem-admin'] !== TOKEN) return send(403, { error: 'admin-denied' });
      const p = u.pathname.slice('/admin/api/'.length);
      if (p === 'overview') {
        if (!st.capable) return send(200, FX.overview);
        // A capable server adds the details beside the rows and the data cap's figures; a reclaim unfreezes.
        const o = JSON.parse(JSON.stringify(FX.overview));
        o.details = JSON.parse(JSON.stringify(FX.capable.details));
        if (st.reclaimed) Object.assign(o.details.sess_range.project, { epoch: 3, frozen: false });
        if (st.unbanned) o.details.sess_north.bans = [];
        o.disk = FX.capable.disk;
        return send(200, o);
      }
      if (st.capable && p === 'metrics') return send(200, FX.capable.metrics);
      if (st.capable && p === 'trash') return send(200, st.trashGone ? { ok: true, bytes: 0, items: [] } : FX.capable.trash);
      if (st.capable && p === 'trash/restore') { st.trashGone = true; return send(200, { ok: true, sessionId: 'sess_old', projectId: 'prj_0123456789abcdef', opened: true }); }
      if (st.capable && p === 'unban') { st.unbanned = true; return send(200, { ok: true }); }
      if (st.capable && p === 'project/reclaim') { st.reclaimed = true; return send(200, { ok: true, sessionId: 'sess_range', epoch: 3, claimant: 'cli_alpha_7f3a9c21' }); }
      if (p === 'clients') return send(200, FX.clients);
      if (p === 'capabilities') return st.capable ? send(200, { features: FX.capable.features }) : send(404, { error: 'not-found' });
      if (p === 'git') {
        if (!st.capable) return send(200, FX.git);
        const g = JSON.parse(JSON.stringify(FX.git));
        g.branches.forEach((b: Json) => Object.assign(b, FX.capable.branches[b.name] || {}));
        return send(200, g);
      }
      if (p === 'activity') return send(200, FX.activity);
      if (p === 'log') { st.logReads += 1; return send(200, Number(u.searchParams.get('since')) > 0 ? { log: [] } : FX.log); }
      if (p === 'kick') return send(200, { ok: true });
      if (p === 'export') { res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="EEM_sess_north.json"', 'Cache-Control': 'no-store' }); res.end('{"objects":[]}'); return; }
      if (p === 'snapshot') return send(200, FX.snapshot);
      if (p === 'snapshot/diff') {
        if (!body || body.against === undefined) return send(200, FX.diff);
        return send(200, typeof body.against === 'string' ? FX.capable.diffVersions : FX.capable.diffHead);
      }
      if (p === 'snapshot/restore') return send(200, body && body.confirm === true ? FX.restore : FX.restoreShrinks);
      if (p === 'branch' && st.capable && body && body.dryRun === true) {
        st.previews += 1;
        const pv = JSON.parse(JSON.stringify(FX.capable.mergePreview));
        pv.data.targetRevision = 40 + st.previews;
        return send(200, pv);
      }
      if (p === 'branch' && st.capable) { st.merges += 1; return send(200, st.merges === 1 ? FX.capable.mergeStale : { ok: true, data: { into: 'main', applied: 4 } }); }
      if (p === 'branch') return send(200, body && body.resolve ? { ok: true, data: { into: 'main' } } : FX.merge);
      return send(404, { error: 'not-found' });
    });
  });
  return { srv, st };
}

async function main(): Promise<void> {
  const cdp = await import(pathToFileURL(path.join(__dirname, 'e2e', 'cdp.mjs')).href);
  if (!cdp.findBrowser()) { console.log('console dom: SKIP, no Edge/Chrome on this machine (EEM_E2E_BROWSER=<path> to point at one)'); return; }
  await realPage();
  QPS = pageWithQps(87);
  const { srv, st } = mockServer();
  const port: number = await new Promise((r) => srv.listen(0, '127.0.0.1', () => r((srv.address() as { port: number }).port)));
  const base = `http://127.0.0.1:${port}/admin/`;
  const browser = await cdp.launchBrowser();
  const errors: string[] = [];
  try {
    const page = await browser.newPage(1280, 900, 1);
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: "window.__csp=[];document.addEventListener('securitypolicyviolation',function(e){window.__csp.push(e.violatedDirective+' '+e.blockedURI)});" });
    page.on('Runtime.exceptionThrown', (p: Json) => errors.push('exception: ' + JSON.stringify(p.exceptionDetails && (p.exceptionDetails.exception ? p.exceptionDetails.exception.description : p.exceptionDetails.text))));
    const ev = (js: string): Promise<any> => page.eval(js);
    const wait = async (what: string, js: string, ms = 6000): Promise<any> => {
      const t0 = Date.now();
      for (;;) {
        const v = await ev(js).catch(() => null);
        if (v) return v;
        if (Date.now() - t0 > ms) throw new Error('timed out waiting for ' + what + (errors.length ? '; page errors: ' + errors.join('; ') : '') + '; main shows: ' + String(await ev(`location.hash + ' | ' + ((document.querySelector('main') || {}).textContent || '')`).catch(() => '?')).slice(0, 300));
        await new Promise((r) => setTimeout(r, 60));
      }
    };
    const text = (sel: string) => ev(`(document.querySelector(${JSON.stringify(sel)}) || {}).textContent || ''`);
    const click = (js: string) => ev(`(function(){ var el = ${js}; if (!el) throw new Error('nothing to click: ' + ${JSON.stringify(js)}); el.click(); return true; })()`);
    const btnByText = (scope: string, re: string) => `[...document.querySelectorAll(${JSON.stringify(scope)})].find(function(b){ return ${re}.test(b.textContent.trim()); })`;
    const type = async (sel: string, v: string) => { await ev(`document.querySelector(${JSON.stringify(sel)}).focus()`); await page.typeText(v); };

    // ---- sign-in ---------------------------------------------------------
    await page.goto(base);
    await wait('the sign-in card', `!!document.querySelector('#signin:not([hidden]) #tokIn')`);
    assert.strictEqual(await ev(`document.title.indexOf('EEM') >= 0`), true, 'the page has a title');
    // A join code that opens nothing: the answer stays on the sign-in card, beside the field.
    await click(btnByText('#signin [role=tab]', '/^Join code$/'));
    await wait('the code field', `!!document.getElementById('codeIn')`);
    await type('#codeIn', 'ZZZZ99');
    await click(btnByText('#signin button', '/^Open the session$/'));
    await wait('the code refusal', `/No session matches/.test((document.getElementById('signErr') || {}).textContent || '')`);
    assert.ok(await ev(`document.getElementById('signErr').parentNode.contains(document.getElementById('codeIn')) && document.getElementById('codeIn').getAttribute('aria-invalid') === 'true'`), 'the refusal sits by the code field and marks it');
    assert.ok(await ev(`!document.querySelector('.toast') && document.querySelector('#signin [role=tab][aria-selected=true]').textContent === 'Join code' && document.getElementById('app').hidden`), 'no toast, the code tab stays, nothing behind it opens');
    await click(btnByText('#signin [role=tab]', '/^Admin token$/'));
    await wait('the token field', `!!document.getElementById('tokIn')`);
    await type('#tokIn', 'wrong-token-000000');
    await click(btnByText('#signin button', '/^Sign in$/'));
    await wait('a refusal', `/refused/.test(document.querySelector('#signin .err-text').textContent)`);
    assert.strictEqual(await ev(`sessionStorage.getItem('eem.console.token') || localStorage.getItem('eem.console.token')`), null, 'a refused token is not kept');
    await ev(`document.getElementById('tokIn').value = ''`);
    await type('#tokIn', TOKEN);
    await click(btnByText('#signin button', '/^Sign in$/'));
    await wait('the overview', `!document.getElementById('app').hidden && /Overview/.test(document.querySelector('main h1').textContent) && !!document.querySelector('main table')`);
    assert.strictEqual(await ev(`sessionStorage.getItem('eem.console.token')`), TOKEN, 'the token is kept for the tab');
    assert.strictEqual(await ev(`localStorage.getItem('eem.console.token')`), null, 'and not beyond it without the box');
    assert.ok(st.seen.every((s) => !s.url.includes(TOKEN)), 'the token never goes in a URL');
    assert.ok(st.seen.filter((s) => s.headers['x-eem-admin'] === TOKEN).length > 0, 'it goes in the x-eem-admin header');
    assert.ok(await ev(`/Operation <i>North<\\/i>/.test(document.querySelector('main table').textContent)`), 'a session title from the server is shown as text');

    assert.deepStrictEqual(await ev(`[...document.querySelectorAll('.side-links a')].map(function(a){ return [a.getAttribute('href'), a.target, a.rel]; })`),
      [['https://edeneditor-multiplayer.netlify.app/', '_blank', 'noopener noreferrer'], ['https://ko-fi.com/freeproject', '_blank', 'noopener noreferrer']], 'docs and Ko-fi open apart from the console');
    await ev(`location.hash = '#sessions'`);
    await wait('the sessions table', `document.querySelectorAll('main table tbody tr').length > 0 && !!document.querySelector('main .toolbar select')`);
    await ev(`(function(){ var s = document.querySelector('main .toolbar select'); s.value = 'name'; s.dispatchEvent(new Event('change')); })()`);
    assert.strictEqual(await ev(`document.querySelector('main .toolbar select').value`), 'name', 'the sort survives the redraw');

    // ---- members: hostile name, kick ------------------------------------
    await ev(`location.hash = '#sessions/sess_north/members'`);
    await wait('the members table', `/Mallory/.test((document.querySelector('main table') || {}).textContent || '')`);
    assert.strictEqual(await ev(`document.querySelectorAll('main img, main [onerror]').length`), 0, 'a name with markup creates no element');
    await wait('the last change of Alpha', `[...document.querySelectorAll('main tr')].some(function(r){ return /Alpha/.test(r.textContent) && r.querySelector('td[title]') && /38 changes/.test(r.querySelector('td[title]').title); })`);
    assert.ok(await ev(`[...document.querySelectorAll('main td.name')].some(function(td){ return td.textContent.indexOf('<img src=x onerror=alert(1)>Mallory') === 0; })`), 'the name is shown as typed');
    await click(`[...document.querySelectorAll('main tr')].find(function(r){ return /Mallory/.test(r.textContent); }).querySelector('.btn.danger')`);
    await wait('the kick dialog', `!!document.querySelector('.modal-backdrop:not(.closing) .modal')`);
    assert.ok(/Mallory/.test(await text('.modal-backdrop:not(.closing) .modal h2')), 'the kick dialog names the member');
    const kicks0 = st.seen.filter((s) => s.url === '/admin/api/kick').length;
    assert.strictEqual(kicks0, 0, 'nothing is sent before the confirmation');
    await click(`document.querySelector('.modal-backdrop:not(.closing) .modal .btn.danger.solid')`);
    await wait('the kick result', `/removed/.test((document.getElementById('flash') || {}).textContent || '')`);
    const kick = st.seen.find((s) => s.url === '/admin/api/kick');
    assert.deepStrictEqual(kick && kick.body, { sessionId: 'sess_north', clientId: 'cli_evil_0b9e6612' }, 'the kick names the session and the member');

    // ---- a named version ---------------------------------------------------
    await ev(`location.hash = '#sessions/sess_north/versions'`);
    await wait('the versions table', `/Baseline/.test((document.querySelector('main table') || {}).textContent || '')`);
    assert.ok(await ev(`/Baseline <b>bold<\\/b>/.test(document.querySelector('main table').textContent) && !document.querySelector('main table b')`), 'a version label with markup stays text');
    await click(`document.querySelector('main .page-head .btn.primary')`);
    await wait('the save dialog', `!!document.querySelector('.modal-backdrop:not(.closing) .modal input')`);
    await click(`document.querySelector('.modal-backdrop:not(.closing) .modal .btn.primary')`);
    assert.ok(/name/i.test(await text('.modal-backdrop:not(.closing) .modal .err-text')), 'an empty name is refused in place');
    await type('.modal-backdrop:not(.closing) .modal input', 'Before the convoy');
    await click(`document.querySelector('.modal-backdrop:not(.closing) .modal .btn.primary')`);
    await wait('the saved notice', `/saved at revision 41/.test((document.getElementById('flash') || {}).textContent || '')`);
    const snap = st.seen.find((s) => s.url === '/admin/api/snapshot');
    assert.deepStrictEqual(snap && snap.body, { sessionId: 'sess_north', label: 'Before the convoy' });

    // ---- export --------------------------------------------------------------
    await click(btnByText('main .page-head button', '/^Export$/'));
    await wait('the export dialog', `!!document.querySelector('.modal-backdrop:not(.closing) .modal .li button')`);
    await click(`document.querySelector('.modal-backdrop:not(.closing) .modal .li button')`);
    await wait('the export notice', `/EEM_sess_north\\.json/.test((document.getElementById('flash') || {}).textContent || '')`);
    const exp = st.seen.find((s) => s.url.startsWith('/admin/api/export'));
    assert.ok(exp && exp.url === '/admin/api/export?sessionId=sess_north&format=json', 'the export asks for the session as JSON');
    assert.strictEqual(exp && exp.headers['x-eem-admin'], TOKEN, 'with the token in the header, not the URL');

    // ---- compare a version with now: grouped by change and kind, with names ---------
    await click(`[...document.querySelectorAll('main tr')].find(function(r){ return /Baseline/.test(r.textContent); }).querySelectorAll('button')[0]`);
    await wait('the compare dialog', `!!document.querySelector('.modal-backdrop:not(.closing) .modal .diff')`);
    const groups = await ev(`[...document.querySelectorAll('.modal-backdrop:not(.closing) .modal .dgroup')].map(function(g){ return g.className.replace('dgroup ', '') + ':' + [...g.querySelectorAll('.dk')].map(function(k){ return k.textContent; }).join('|'); })`);
    assert.deepStrictEqual(groups, ['created:Objects (1)|Waypoints (1)', 'deleted:Objects (1)', 'modified:Objects (1)', 'modified:'], 'added, removed, changed, then mission settings');
    assert.ok(await ev(`/convoy_lead B_MRAP_01_F/.test(document.querySelector('.modal-backdrop:not(.closing) .modal .dgroup.created').textContent)`), 'an entity reads by its Eden name, then its class');
    assert.ok(await ev(`/<img src=x onerror=alert\\(2\\)>Box/.test(document.querySelector('.modal-backdrop:not(.closing) .modal .dgroup.deleted').textContent) && !document.querySelector('.modal img')`), 'a class with markup stays text');
    assert.ok(await ev(`/position/.test(document.querySelectorAll('.modal-backdrop:not(.closing) .modal .dgroup.modified')[0].textContent) && /Intel\\.timeOfChanges · 1800 → 3600/.test(document.querySelectorAll('.modal-backdrop:not(.closing) .modal .dgroup.modified')[1].textContent)`), 'changed fields and mission values are named');
    assert.ok(await ev(`!!${btnByText('.modal-backdrop:not(.closing) .modal-foot button', '/^Restore$/')}`), 'the restore is one click from the comparison');
    await click(btnByText('.modal-backdrop:not(.closing) .modal-foot button', '/^Close$/'));
    await wait('the compare dialog closed', `!document.querySelector('.modal-backdrop:not(.closing)')`);

    // ---- restore that shrinks: two confirmations, the counts shown ------------
    await click(`[...document.querySelectorAll('main tr')].find(function(r){ return /Baseline/.test(r.textContent); }).querySelectorAll('button')[1]`);
    await wait('the restore dialog', `!!document.querySelector('.modal-backdrop:not(.closing) .modal .btn.danger.solid')`);
    await click(`document.querySelector('.modal-backdrop:not(.closing) .modal .btn.danger.solid')`);
    await wait('the shrink dialog', `!!document.querySelector('.modal-backdrop:not(.closing) .modal .counts')`);
    assert.deepStrictEqual(await ev(`[...document.querySelectorAll('.modal-backdrop:not(.closing) .modal .counts .v')].map(function(e){ return e.textContent; })`), ['7', '2'], 'objects now, objects after');
    await click(`document.querySelector('.modal-backdrop:not(.closing) .modal .btn.danger.solid')`);
    await wait('the restored notice', `/Restored/.test((document.getElementById('flash') || {}).textContent || '')`);
    const restores = st.seen.filter((s) => s.url === '/admin/api/snapshot/restore').map((s) => s.body);
    assert.deepStrictEqual(restores, [{ sessionId: 'sess_north', id: 'snap_base0001' }, { sessionId: 'sess_north', confirm: true, id: 'snap_base0001' }], 'asked once, then confirmed');

    // ---- merge with conflicts --------------------------------------------
    await ev(`location.hash = '#sessions/sess_north/branches'`);
    await wait('the branches table', `/night/.test((document.querySelector('main table') || {}).textContent || '')`);
    await wait('the history', `/History of main/.test(document.querySelector('main').textContent) && document.querySelectorAll('main .tl-row').length > 0`);
    assert.ok(await ev(`document.querySelectorAll('main .tl-row.ver').length === 2`), 'the versions mark the history of main');
    // Revision 2 carries an older server's stamp, the game's uptime (754321 ms): it shows with no
    // time at all, not as 1970 or "20,000 days ago".
    const oldStep = await ev(`[...document.querySelectorAll('main .tl-row .tl-meta')].map(function(m){ return m.textContent; }).find(function(t){ return /(^|\\s)r2$/.test(t); }) || ''`);
    assert.strictEqual(oldStep, 'r2', 'an uptime stamp shows no date, only its revision');
    const mainText = String(await ev(`document.querySelector('main').textContent`));
    // (Cells run together in textContent, so only the year is a safe thing to look for.)
    assert.ok(!/1970/.test(mainText), 'no 1970 anywhere in the history: ' + (/.{0,40}1970.{0,40}/.exec(mainText) || [''])[0]);
    const night = await ev(`[...[...document.querySelectorAll('main tbody tr')].find(function(r){ return /night/.test(r.textContent); }).cells].map(function(c){ return c.textContent; })`);
    assert.strictEqual(night[2], '3', 'ahead: the changes made on the branch');
    assert.strictEqual(night[3], '4', 'behind: the changes on main since revision 30');
    await click(`[...document.querySelectorAll('main tbody tr')].find(function(r){ return /night/.test(r.textContent); }).querySelector('a.name-link')`);
    await wait('the history of night', `/History of night/.test(document.querySelector('main').textContent)`);
    assert.deepStrictEqual(await ev(`[...document.querySelectorAll('main .tl-row')].map(function(r){ return r.querySelector('.tl-line').textContent; })`), ['Bravo 2 added, 1 edited'], 'one step by Bravo, counted by kind of change');
    await click(btnByText('main button', '/^Merge$/'));
    await wait('the merge dialog', `!!document.querySelector('.modal-backdrop:not(.closing) .modal select')`);
    assert.deepStrictEqual(await ev(`[...document.querySelectorAll('.modal-backdrop:not(.closing) .modal .preview .counts .v')].map(function(e){ return e.textContent; })`), ['3', '4'], 'the merge says what the branch brings and what it missed');
    assert.ok(/no trial merge/.test(await text('.modal-backdrop:not(.closing) .modal .notice')), 'and that a clean merge applies at once');
    await click(`document.querySelector('.modal-backdrop:not(.closing) .modal .btn.primary')`);
    await wait('the conflicts', `document.querySelectorAll('.modal-backdrop:not(.closing) .modal .conflict').length === 2`);
    assert.strictEqual(await ev(`document.querySelector('.modal-backdrop:not(.closing) .modal-foot .btn.primary').disabled`), true, 'nothing is merged while a conflict has no side');
    await click(`[...document.querySelectorAll('.modal-backdrop:not(.closing) .modal .bulk')].find(function(b){ return /Objects/.test(b.textContent); }).querySelectorAll('button')[1]`);
    assert.strictEqual(await ev(`document.querySelector('.modal-backdrop:not(.closing) .modal-foot .btn.primary').disabled`), true, 'the mission conflict still has no side');
    await click(`[...document.querySelectorAll('.modal-backdrop:not(.closing) .modal .conflict')].find(function(c){ return /mission attribute/.test(c.textContent); }).querySelectorAll('button')[0]`);
    assert.strictEqual(await ev(`document.querySelector('.modal-backdrop:not(.closing) .modal-foot .btn.primary').disabled`), false, 'every conflict has a side');
    await click(`document.querySelector('.modal-backdrop:not(.closing) .modal-foot .btn.primary')`);
    await wait('the merged notice', `/merged into main/.test((document.getElementById('flash') || {}).textContent || '')`);
    const merges = st.seen.filter((s) => s.url === '/admin/api/branch').map((s) => s.body as Json);
    assert.strictEqual(merges.length, 2, 'a first try, then the merge with choices');
    assert.deepStrictEqual(merges[1].resolve, { byId: { 'mission:Intel.timeOfChanges': 'ours' }, byKind: { Object: 'theirs' } }, 'bulk by kind, one by id with the mission prefix');
    assert.strictEqual(merges[1].strategy, 'fail', 'an unlisted conflict still fails rather than picking a side');
    assert.ok(st.seen.every((s) => !s.body || (s.body.dryRun === undefined && s.body.against === undefined && s.body.expect === undefined)),
      'a server that announces nothing gets no trial merge, no second point and no expectation (an older server would merge for real)');
    assert.ok(await ev(`!document.querySelector('main .cmpbar') && !document.querySelector('main .tl-pick')`), 'and no point to pick');

    // ---- logs: masked, filtered, paused -------------------------------------
    await ev(`location.hash = '#logs'`);
    await wait('the log lines', `document.querySelectorAll('.logline').length === 3`);
    const logText: string = await text('.logbox');
    assert.ok(!/K7Q2MX/.test(logText) && !/abcdef0123456789abcdef/.test(logText), 'join codes and tokens are masked');
    assert.ok(/<img src=x onerror=alert\(1\)>Mallory/.test(logText) && await ev(`!document.querySelector('.logbox img')`), 'a log line is text');
    await click(btnByText('main .chip', '/^Errors$/'));
    await wait('the error filter', `document.querySelectorAll('.logline').length === 1 && /admin-denied/.test(document.querySelector('.logline').textContent)`);
    await click(btnByText('main .tgl', '/Pause/'));
    await new Promise((r) => setTimeout(r, 300));
    const reads = st.logReads;
    await new Promise((r) => setTimeout(r, 2600));
    assert.strictEqual(st.logReads, reads, 'a paused log reads nothing');
    await click(btnByText('main .tgl', '/Resume/'));
    await wait('the log read again', `true`);
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(st.logReads > reads, 'resuming reads again');

    // ---- the server stops answering, then comes back ----------------------------
    await ev(`location.hash = '#overview'`);
    st.down = true;
    await wait('the network banner', `!document.getElementById('netBanner').hidden`, 9000);
    st.down = false;
    await click(`document.querySelector('#netBanner button')`);
    await wait('the banner gone', `document.getElementById('netBanner').hidden`, 9000);

    // ---- the token is revoked ----------------------------------------------
    st.expired = true;
    await wait('the sign-in again', `!document.getElementById('signin').hidden && /ended/.test(document.querySelector('#signin .err-text').textContent)`, 9000);
    assert.strictEqual(await ev(`sessionStorage.getItem('eem.console.token')`), null, 'a refused token is forgotten');

    // ---- "Remember" keeps it beyond the tab ----------------------------------
    st.expired = false;
    await ev(`document.getElementById('tokIn').value = ''`);
    await type('#tokIn', TOKEN);
    await click(`document.getElementById('remember')`);
    await click(btnByText('#signin button', '/^Sign in$/'));
    await wait('the app', `!document.getElementById('app').hidden`);
    assert.strictEqual(await ev(`localStorage.getItem('eem.console.token')`), TOKEN, 'ticked: kept in the browser');

    // ---- a server that announces branchStats, mergeDryRun and diffAgainst ------------
    st.capable = true;
    await page.goto(base + '?capable#sessions/sess_north/branches'); // a new query, so a real reload and a new capability read
    await wait('the branches from a capable server', `!document.getElementById('app').hidden && /night/.test((document.querySelector('main table') || {}).textContent || '') && !!document.querySelector('main .cmpbar')`);
    const nightX = await ev(`[...[...document.querySelectorAll('main tbody tr')].find(function(r){ return /night/.test(r.textContent); }).cells].map(function(c){ return c.textContent; })`);
    assert.strictEqual(nightX[3], '6', 'behind is the server count, not the estimate from the feed (4)');
    assert.ok(!/^-$/.test(nightX[4]) && /main at revision 30/.test(nightX[1]), 'the last change and the fork point come from the server');

    // Two points: a version on main, then night as it is now; swapped, the answer is read the other way round.
    await wait('the versions to pick', `document.querySelectorAll('main .tl-row.ver .tl-pick').length === 2`);
    await click(`[...document.querySelectorAll('main .tl-row.ver')].find(function(r){ return /Baseline/.test(r.textContent); }).querySelector('.tl-pick')`);
    await click(`[...document.querySelectorAll('main tbody tr')].find(function(r){ return /night/.test(r.textContent); }).querySelector('a.name-link')`);
    await wait('the history of night', `/History of night/.test(document.querySelector('main').textContent) && !!document.querySelector('main .tl-row.now .tl-pick')`);
    await click(`document.querySelector('main .tl-row.now .tl-pick')`);
    assert.strictEqual(await text('main .cmpbar .fromto'), 'Baseline <b>bold</b> (r12) → night now (r35)', 'from the older point to the newer one');
    await click(btnByText('main .cmpbar button', '/^Compare$/'));
    await wait('the two-point comparison', `!!document.querySelector('.modal-backdrop:not(.closing) .modal .diff')`);
    assert.ok(/From Baseline <b>bold<\/b> \(r12\) → to night now \(r35\)/.test(await text('.modal-backdrop:not(.closing) .modal .fromto')), 'a from → to header');
    const g1 = await ev(`[...document.querySelectorAll('.modal-backdrop:not(.closing) .modal .dgroup')].map(function(g){ return g.className.replace('dgroup ', '') + ':' + g.textContent.slice(0, 40); })`);
    assert.ok(/^created:Added \(1\)Objects \(1\)convoy_lead/.test(g1[0]) && /^deleted:Removed \(1\)/.test(g1[1]), 'added then removed, by name: ' + JSON.stringify(g1));
    assert.ok(await ev(`!!${btnByText('.modal-backdrop:not(.closing) .modal-foot button', '/^Restore$/')} === false`), 'night is not the branch the server compared on, so no restore from here');
    await click(btnByText('.modal-backdrop:not(.closing) .modal-foot button', '/^Close$/'));
    await wait('the comparison closed', `!document.querySelector('.modal-backdrop:not(.closing)')`);
    await click(btnByText('main .cmpbar button', '/^Swap$/'));
    assert.strictEqual(await text('main .cmpbar .fromto'), 'night now (r35) → Baseline <b>bold</b> (r12)', 'swapped');
    await click(btnByText('main .cmpbar button', '/^Compare$/'));
    await wait('the swapped comparison', `!!document.querySelector('.modal-backdrop:not(.closing) .modal .diff')`);
    const g2 = await ev(`[...document.querySelectorAll('.modal-backdrop:not(.closing) .modal .dgroup')].map(function(g){ return g.className.replace('dgroup ', '') + ':' + g.querySelector('h4').textContent; })`);
    assert.deepStrictEqual(g2, ['created:Added (1)', 'deleted:Removed (1)'], 'read the other way round');
    assert.ok(/convoy_lead/.test(await text('.modal-backdrop:not(.closing) .modal .dgroup.deleted')), 'what night added is what going back to Baseline removes');
    const diffs = st.seen.filter((s) => s.url === '/admin/api/snapshot/diff' && s.body && s.body.against !== undefined).map((s) => s.body);
    assert.deepStrictEqual(diffs, [{ sessionId: 'sess_north', id: 'snap_base0001', against: { branch: 'night' } }, { sessionId: 'sess_north', id: 'snap_base0001', against: { branch: 'night' } }], 'a branch head is always the far side of the request');
    await click(btnByText('.modal-backdrop:not(.closing) .modal-foot button', '/^Close$/'));
    await wait('the comparison closed', `!document.querySelector('.modal-backdrop:not(.closing)')`);

    // Two versions, and a server that sends only part of a long list.
    await click(btnByText('main .cmpbar button', '/^Clear$/'));
    await click(`[...document.querySelectorAll('main tbody tr')].find(function(r){ return /main/.test(r.cells[0].textContent); }).querySelector('a.name-link')`);
    await wait('the history of main', `/History of main/.test(document.querySelector('main').textContent) && document.querySelectorAll('main .tl-row.ver .tl-pick').length === 2`);
    await click(`document.querySelectorAll('main .tl-row.ver .tl-pick')[0]`);
    await click(`document.querySelectorAll('main .tl-row.ver .tl-pick')[1]`);
    await click(btnByText('main .cmpbar button', '/^Compare$/'));
    await wait('the version comparison', `!!document.querySelector('.modal-backdrop:not(.closing) .modal .diff')`);
    assert.ok(/listed 3 of the 152 changed objects/.test(await text('.modal-backdrop:not(.closing) .modal .notice')), 'a cut list says so');
    assert.ok(/^Added \(140\)/.test(await text('.modal-backdrop:not(.closing) .modal .dgroup.created h4')), 'and its headings carry the full totals');
    assert.ok(/hq_tent Land_MedicalTent_01_F/.test(await text('.modal-backdrop:not(.closing) .modal .dgroup.created')) && /squad_lead/.test(await text('.modal-backdrop:not(.closing) .modal .dgroup.modified')), 'names from the server');
    const lastDiff = st.seen.filter((s) => s.url === '/admin/api/snapshot/diff').pop();
    assert.deepStrictEqual(lastDiff && lastDiff.body, { sessionId: 'sess_north', id: 'snap_base0001', against: 'snap_auto0002' }, 'the older version against the newer');
    await click(btnByText('.modal-backdrop:not(.closing) .modal-foot button', '/^Close$/'));
    await wait('the comparison closed', `!document.querySelector('.modal-backdrop:not(.closing)')`);

    // Merge: a trial first, choices on named rows, then the merge tied to what the trial saw.
    const seen0 = st.seen.length;
    await click(btnByText('main button', '/^Merge$/'));
    await wait('the merge preview', `!!document.querySelector('.modal-backdrop:not(.closing) .modal .preview .diff') && document.querySelectorAll('.modal-backdrop:not(.closing) .modal .conflict').length === 2`);
    assert.ok(await ev(`!/no trial merge|Counted from the/.test(document.querySelector('.modal-backdrop:not(.closing) .modal').textContent)`), 'no warning about a missing trial merge, nothing counted from part of the feed');
    assert.deepStrictEqual(await ev(`[...document.querySelectorAll('.modal-backdrop:not(.closing) .modal .counts .v')].map(function(e){ return e.textContent; })`), ['3', '6'], 'ahead and behind as the server counts them');
    assert.deepStrictEqual(await ev(`[...document.querySelectorAll('.modal-backdrop:not(.closing) .modal .preview .dgroup')].map(function(g){ return g.className.replace('dgroup ', '') + ':' + [...g.querySelectorAll('.dk')].map(function(k){ return k.textContent; }).join('|'); })`), ['created:Objects (1)|Waypoints (1)'], 'what will change, by kind');
    assert.ok(await ev(`!/squad_lead|Intel/.test(document.querySelector('.modal-backdrop:not(.closing) .modal .preview .diff').textContent)`), 'a conflict waiting for a side is not shown as removed');
    assert.ok(/squad_lead B_Soldier_F/.test(await text('.modal-backdrop:not(.closing) .modal .conflicts')) && /main: 1800 · night: 3600/.test(await text('.modal-backdrop:not(.closing) .modal .conflicts')), 'conflicts by name, mission values side by side');
    assert.strictEqual(await ev(`document.querySelector('.modal-backdrop:not(.closing) .modal-foot .btn.primary').disabled`), true, 'nothing to merge while a conflict has no side');
    await click(`[...document.querySelectorAll('.modal-backdrop:not(.closing) .modal .bulk')].find(function(b){ return /Objects/.test(b.textContent); }).querySelectorAll('button')[1]`);
    await click(`[...document.querySelectorAll('.modal-backdrop:not(.closing) .modal .conflict')].find(function(c){ return /Intel/.test(c.textContent); }).querySelectorAll('button')[0]`);
    assert.strictEqual(await ev(`document.querySelector('.modal-backdrop:not(.closing) .modal-foot .btn.primary').disabled`), false, 'every conflict has a side');
    await click(`document.querySelector('.modal-backdrop:not(.closing) .modal-foot .btn.primary')`);
    await wait('the moved notice', `/changed since the preview/.test((document.querySelector('.modal-backdrop:not(.closing) .modal .notice.warn') || {}).textContent || '') && !!document.querySelector('.modal-backdrop:not(.closing) .modal .preview .diff')`);
    assert.strictEqual(await ev(`document.querySelector('.modal-backdrop:not(.closing) .modal-foot .btn.primary').disabled`), false, 'the choices survive a new preview with the same conflicts');
    await click(`document.querySelector('.modal-backdrop:not(.closing) .modal-foot .btn.primary')`);
    await wait('the merged notice', `/merged into main/.test((document.getElementById('flash') || {}).textContent || '')`);
    const calls = st.seen.slice(seen0).filter((s) => s.url === '/admin/api/branch').map((s) => s.body as Json);
    assert.deepStrictEqual(calls.map((b) => (b.dryRun ? 'trial' : 'merge') + ':' + (b.expect ? b.expect.baseRevision + '-' + b.expect.targetRevision : '')), ['trial:', 'merge:35-41', 'trial:', 'merge:35-42'],
      'trial, merge refused as stale, a new trial, the merge with the new revisions');
    assert.deepStrictEqual(calls[3].resolve, { byId: { 'mission:Intel.timeOfChanges': 'ours' }, byKind: { Object: 'theirs' } }, 'with the choices');
    assert.strictEqual(calls[3].strategy, 'fail', 'and still failing on anything unlisted');

    // ---- health, the data cap, a frozen project taken back, the trash (0.7.0) -----------------------
    await ev(`location.hash = '#overview'`);
    await wait('the health and data groups', `/Refusals since start/.test(document.querySelector('main').textContent) && !!document.querySelector('main meter')`);
    const health = await text('main');
    assert.ok(/rate-limited\s*7/.test(health) && /bad-password\s*2/.test(health) && !/op-denied/.test(health), 'refusals by code, the ones at zero left out');
    assert.ok(/88% of the cap is used/.test(health) && /Sessions idle 30 days go to the trash/.test(health) && /1 project\(s\), 3 MB/.test(health), 'the cap, retention and the trash');
    assert.ok(!/data cap is reached/.test(health), 'under the cap, no alarm');
    assert.ok(await ev(`!!document.querySelector('#sidebar a[href="#trash"]') && !document.querySelector('#tabbar a[href="#trash"]')`), 'the trash is in the side menu, not in the phone tab bar');
    await ev(`location.hash = '#sessions'`);
    await wait('the size column', `/Size/.test((document.querySelector('main thead') || {}).textContent || '') && /5 MB/.test(document.querySelector('main tbody').textContent)`);
    assert.ok(/Code shared/.test(await text('main tbody')) && /Frozen/.test(await text('main tbody')), 'code sharing and a frozen project at a glance');

    // A frozen project: the notice, a confirmation, and success only on the server's answer.
    await ev(`location.hash = '#sessions/sess_range/members'`);
    await wait('the frozen notice', `/moved to another server/.test(document.querySelector('main').textContent)`);
    await click(btnByText('main .notice button', '/^Take it back$/'));
    await wait('the reclaim dialog', `!!document.querySelector('.modal-backdrop:not(.closing) .modal .btn.danger.solid')`);
    assert.strictEqual(st.seen.filter((s) => s.url === '/admin/api/project/reclaim').length, 0, 'nothing is sent before the confirmation');
    await click(`document.querySelector('.modal-backdrop:not(.closing) .modal .btn.danger.solid')`);
    await wait('the reclaim result', `/taken back \\(epoch 3\\)/.test((document.getElementById('flash') || {}).textContent || '')`);
    assert.deepStrictEqual((st.seen.find((s) => s.url === '/admin/api/project/reclaim') || {}).body, { sessionId: 'sess_range' }, 'the reclaim names the session');
    await wait('the notice gone after the next read', `!/moved to another server/.test(document.querySelector('main').textContent)`);

    // The trash: an entry, its restore confirmed, and the list read again from the server.
    await ev(`location.hash = '#trash'`);
    await wait('the trash list', `/Old <b>op<\\/b>/.test((document.querySelector('main table') || {}).textContent || '')`);
    assert.ok(await ev(`!document.querySelector('main table b')`), 'a title with markup stays text');
    await click(btnByText('main table button', '/^Restore$/'));
    await wait('the restore dialog', `/Restore Old <b>op<\\/b>\\?/.test((document.querySelector('.modal-backdrop:not(.closing) .modal h2') || {}).textContent || '')`);
    assert.strictEqual(st.seen.filter((s) => s.url === '/admin/api/trash/restore').length, 0, 'nothing is sent before the confirmation');
    await click(`document.querySelector('.modal-backdrop:not(.closing) .modal .btn.primary')`);
    await wait('the empty trash', `/is back/.test((document.getElementById('flash') || {}).textContent || '') && /The trash is empty/.test(document.querySelector('main').textContent)`);
    assert.deepStrictEqual((st.seen.find((s) => s.url === '/admin/api/trash/restore') || {}).body, { name: 'prj_0123456789abcdef-1796700000000' }, 'the restore names the entry');

    // Someone a kick keeps out: listed under the members with the address, let back in on a
    // confirmation, gone from the list when the server's next answer says so.
    await ev(`location.hash = '#sessions/sess_north/members'`);
    await wait('the kept-out list', `/Kept out/.test(document.querySelector('main').textContent) && /tun:203\.0\.113\.9/.test(document.querySelector('main').textContent)`);
    assert.ok(/Gamma/.test(await text('main')), 'by name');
    await click(btnByText('main table button', '/^Let back in$/'));
    await wait('the unban dialog', `/Let Gamma back in\?/.test((document.querySelector('.modal-backdrop:not(.closing) .modal h2') || {}).textContent || '')`);
    assert.strictEqual(st.seen.filter((s) => s.url === '/admin/api/unban').length, 0, 'nothing is sent before the confirmation');
    await click(`document.querySelector('.modal-backdrop:not(.closing) .modal .btn.primary')`);
    await wait('the unban result', `/Gamma may come back/.test((document.getElementById('flash') || {}).textContent || '')`);
    assert.deepStrictEqual((st.seen.find((s) => s.url === '/admin/api/unban') || {}).body, { sessionId: 'sess_north', clientId: 'cli_gamma_0b1d2e3f' }, 'the unban names the session and the client');
    await wait('the list gone after the next read', `!/Kept out/.test(document.querySelector('main').textContent)`);

    // ---- three languages, one partial: a menu; the language gone again: back to English -----------
    st.qps = true;
    await page.goto(base + '?qps#overview');
    await wait('the page with three languages', `!document.getElementById('app').hidden && document.getElementById('langBtn').getAttribute('aria-haspopup') === 'menu'`);
    await click(`document.getElementById('langBtn')`);
    await wait('the language menu', `document.querySelectorAll('.menu [role=menuitemradio]').length === 3`);
    assert.deepStrictEqual(await ev(`[...document.querySelectorAll('.menu [role=menuitemradio]')].map(function(b){ return b.getAttribute('lang') + ':' + b.getAttribute('aria-checked') + ':' + b.textContent; })`),
      ['en:true:English', 'fr:false:Français', 'qps:false:[Pséüdö]87% translated'], 'every language by its own name, the partial one marked');
    assert.strictEqual(await ev(`document.activeElement.getAttribute('lang')`), 'en', 'the current language has the focus');
    await ev(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    assert.ok(await ev(`!document.querySelector('.menu') && document.activeElement === document.getElementById('langBtn') && document.getElementById('langBtn').getAttribute('aria-expanded') === 'false'`), 'Escape closes it and gives the focus back');
    await click(`document.getElementById('langBtn')`);
    await click(`document.querySelector('.menu [lang=qps]')`);
    await wait('the pseudo-locale', `document.documentElement.lang === 'qps' && /Ö|é/.test(document.querySelector('main h1').textContent)`);
    assert.strictEqual(await ev(`localStorage.getItem('eem.console.lang')`), 'qps', 'the choice is kept');
    await ev(`location.hash = '#settings'`);
    await wait('the settings in the pseudo-locale', `!!document.querySelector('main select[aria-label]') && document.querySelector('main select[aria-label]').options.length === 3`);
    assert.strictEqual(await ev(`document.querySelector('main select[aria-label]').selectedOptions[0].textContent`), '[Pséüdö] (87% translated)', 'the setting is a list that says the language is partial');
    assert.ok(/\[Pséüdö\] is 87% translated: what is missing shows in English/.test(await text('main')), 'a key the language lacks shows in English');
    st.qps = false;
    await page.goto(base + '?gone#overview');
    await wait('the page with two languages', `!document.getElementById('app').hidden && /Overview/.test(document.querySelector('main h1').textContent)`);
    assert.ok(await ev(`document.documentElement.lang === 'en' && localStorage.getItem('eem.console.lang') === null`), 'a stored language the page no longer carries falls back to English and is forgotten');
    assert.ok(await ev(`!document.getElementById('langBtn').hasAttribute('aria-haspopup') && document.getElementById('langText').textContent === 'FR'`), 'with two languages the button is a switch again');
    await click(`document.getElementById('langBtn')`);
    await wait('French', `document.documentElement.lang === 'fr' && !document.querySelector('.menu')`);
    await click(`document.getElementById('langBtn')`);
    await wait('English again', `document.documentElement.lang === 'en'`);

    const csp: string[] = await ev('window.__csp');
    assert.deepStrictEqual(csp, [], 'no CSP violation: ' + csp.join(', '));
    assert.deepStrictEqual(errors, [], 'no page exception: ' + errors.join('; '));

    // ---- framed by another page: inert ---------------------------------------
    const before = st.seen.length;
    await page.goto(`http://127.0.0.1:${port}/host`);
    await wait('the framed notice', `(function(){ var d = document.getElementById('f').contentDocument; return !!(d && d.querySelector('.framed')); })()`);
    await new Promise((r) => setTimeout(r, 400));
    assert.strictEqual(await ev(`document.getElementById('f').contentDocument.querySelectorAll('button, input').length`), 0, 'nothing to click in a frame');
    assert.strictEqual(st.seen.length, before, 'a framed console calls no admin API');
    page.close();
  } finally {
    await browser.close();
    srv.close();
  }
  console.log('console dom: sign-in (token, wrong code inline), footer links, session sort, hostile text, last change, kick, named version, export, grouped compare, two-step restore, branch history (ahead, behind, timeline), merge preview, bulk merge, logs, lost server, expired token, remember, server counts, two-point compare (swap, cut list), trial merge with a stale retry, language menu (pseudo-locale, partial, gone), frame guard: OK');
}

main().then(() => process.exit(0), (e: Error) => { console.error('console dom: FAIL ' + (e && e.stack || e)); process.exit(1); });
