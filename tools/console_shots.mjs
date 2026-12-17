// Screenshots of the server console against a real server (the Rust one, started by tests/server_target.ts) seeded by scripted members.
//   node tools/console_shots.mjs                 -> build/consoleshots/<screen>_<lang>_<theme>_<W>x<H>.png
//   node tools/console_shots.mjs --quick         -> 1440x900, light, English only
//   node tools/console_shots.mjs --only overview,logs
//   node tools/console_shots.mjs --phone         -> 390x844 only
// Needs a Chromium-family browser (tests/e2e/cdp.mjs finds it). Run by hand; nothing calls it.
// Prints every CSP violation, page exception and console error it sees, and exits 1 on any.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { launchBrowser } from '../tests/e2e/cdp.mjs';
import { Peer, newEntId, until, ROOT, sleep } from '../tests/e2e/harness.mjs';

const require = createRequire(import.meta.url);
const OUT = path.join(ROOT, 'build', 'consoleshots');
const TOKEN = 'console-shots-' + Math.random().toString(16).slice(2, 14);
const quick = process.argv.includes('--quick');
const optArg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const ONLY = (optArg('--only') || '').split(',').filter(Boolean);
const SIZES = process.argv.includes('--phone') ? [[390, 844]] : quick ? [[1440, 900]] : [[390, 844], [1440, 900], [3440, 1440]];
const THEMES = quick ? ['light'] : ['light', 'dark'];
const LANGS = quick ? ['en'] : ['en', 'fr'];

async function api(port, method, p, body) {
  const r = await fetch('http://127.0.0.1:' + port + p, {
    method, headers: Object.assign({ 'x-eem-admin': TOKEN }, body ? { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:' + port } : {}),
    body: body ? JSON.stringify(body) : undefined
  });
  return r.json().catch(() => ({}));
}

async function seed(port) {
  const sid = 'sess_northwind';
  const host = new Peer(port, 'cli_alpha_7f3a9c21', sid, 'Alpha');
  await host.connect();
  await host.join({ password: '', maxPlayers: 12, settings: { title: 'Operation Northwind', visibility: 'public', map: 'Altis' }, eemVersion: '0.7.0' }, 'session.create');
  const bravo = new Peer(port, 'cli_bravo_51e0d4aa', sid, 'Bravo');
  await bravo.connect(); await bravo.join();
  // A hostile display name: the console must show it as text.
  const charlie = new Peer(port, 'cli_charlie_0b9e6612', sid, '<img src=x onerror=alert(1)>Charlie');
  await charlie.connect(); await charlie.join();
  const ents = [];
  const mk = async (cls, x, name) => { const e = newEntId(); ents.push(e); host.submit(e, 'entity.create', { kind: 'Object', class: cls, position: [x, 100, 0], rotation: [0, 0, 0], attrs: name ? { name } : {} }); };
  await mk('B_Soldier_F', 100); await mk('Land_CargoBox_V1_F', 110);
  await until('first ops', () => host.lastRevision >= 2);
  host.send({ kind: 'snapshot.create', sessionId: sid, label: 'Baseline before convoy' });
  await host.waitFor('snapshot.saved').catch(() => null);
  for (let i = 0; i < 5; i += 1) await mk(i % 2 ? 'B_MRAP_01_F' : 'Land_HBarrier_5_F', 130 + i * 8, i % 2 ? 'convoy_' + i : '');
  await until('more ops', () => host.lastRevision >= 7);
  await api(port, 'POST', '/admin/api/branch', { sessionId: sid, action: 'create', name: 'night-variant', label: 'night-variant', from: 'main' });
  await api(port, 'POST', '/admin/api/branch', { sessionId: sid, action: 'switch', name: 'night-variant', clientId: bravo.clientId });
  await sleep(200);
  bravo.lastRevision = host.lastRevision;
  bravo.submit(ents[0], 'entity.transform', { position: [140, 160, 0] });
  bravo.submit(ents[1], 'entity.transform', { position: [150, 170, 0] });
  await sleep(250);
  host.submit(ents[0], 'entity.transform', { position: [90, 80, 0] });
  host.submit(ents[1], 'entity.transform', { position: [95, 85, 0] });
  await sleep(250);
  await api(port, 'POST', '/admin/api/snapshot', { sessionId: sid, label: 'Convoy staged' });

  const priv = new Peer(port, 'cli_delta_93ac0e57', 'sess_range', 'Delta');
  await priv.connect();
  await priv.join({ password: 'range-pass', maxPlayers: 4, settings: { title: 'Private range', visibility: 'private', map: 'Stratis' } }, 'session.create').catch(() => null);
  const echo = new Peer(port, 'cli_echo_1d2c3b4a', 'sess_training', 'Echo');
  await echo.connect();
  await echo.join({ password: '', maxPlayers: 8, settings: { title: 'Training ground', visibility: 'public', map: 'VR' } }, 'session.create').catch(() => null);
  echo.submit(newEntId(), 'entity.create', { kind: 'Object', class: 'Sign_Arrow_F', position: [1, 1, 0], rotation: [0, 0, 0] });
  await sleep(300);
  return { sid, peers: [host, bravo, charlie, priv, echo] };
}

// The page with a third, partial language (the pseudo-locale of tests/fixtures/i18n/qps.json), its policy hash recomputed.
function withQps(PAGE, HEADERS) {
  const crypto = require('crypto');
  const qps = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'i18n', 'qps.json'), 'utf8'));
  const strings = Object.fromEntries(Object.entries(qps).filter(([k]) => k.startsWith('console.')));
  const old = /<script>([\s\S]*?)<\/script>/.exec(PAGE)[1];
  const langs = /var CONSOLE_LANGS = (\[[^\n]*\]);/.exec(old);
  const next = old.split('var CONSOLE_STRINGS = {').join('var CONSOLE_STRINGS = {"qps": ' + JSON.stringify(strings) + ',')
    .split(langs[0]).join('var CONSOLE_LANGS = ' + JSON.stringify(JSON.parse(langs[1]).concat([{ code: 'qps', name: '[Pséüdö]', complete: 87 }])) + ';');
  const hash = (x) => "'sha256-" + crypto.createHash('sha256').update(x, 'utf8').digest('base64') + "'";
  const swap = (x) => x.split(hash(old)).join(hash(next));
  return { page: swap(PAGE).split(old).join(next), headers: Object.fromEntries(Object.entries(HEADERS).map(([k, v]) => [k, swap(v)])) };
}
// Some screens need answers a fresh server cannot give on cue (branchStats, mergeDryRun, diffAgainst), so they are
// shot against the scripted answers of tests/fixtures/console_api.json (`capable`), the contract the server answers to.
function fixtureServer(qpsToo) {
  const FX = require(path.join(ROOT, 'tests', 'fixtures', 'console_api.json'));
  // The page and headers the server serves, built by the same generator that writes server-rs/src/console_assets.rs.
  const built = require(path.join(ROOT, 'tools', 'gen_console.cjs')).build();
  const served = { PAGE: built.html, HEADERS: built.headers };
  const { page: PAGE, headers: HEADERS } = qpsToo ? withQps(served.PAGE, served.HEADERS) : { page: served.PAGE, headers: served.HEADERS };
  let previews = 0;
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const u = new URL(req.url || '/', 'http://x');
      let body = null;
      try { body = raw ? JSON.parse(raw) : null; } catch (_) { body = null; }
      const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
      if (u.pathname === '/admin/') { res.writeHead(200, HEADERS); res.end(PAGE); return; }
      if (u.pathname === '/v1/sessions') return send(200, { lobbies: [{ sessionId: 'sess_north', title: 'Operation North', map: 'Altis', visibility: 'public' }] });
      if (u.pathname === '/v1/health') return send(200, { ok: true, v: 1, sessions: 1, mode: 'lan', auth: true, serverVersion: '0.7.0' });
      if (req.headers['x-eem-admin'] !== TOKEN) return send(403, { error: 'admin-denied' });
      const p = u.pathname.slice('/admin/api/'.length);
      if (p === 'capabilities') return send(200, { features: FX.capable.features.filter((f) => f !== 'serverInfo') });
      if (p === 'overview' || p === 'clients' || p === 'activity' || p === 'log') return send(200, FX[p]);
      if (p === 'git') {
        const g = JSON.parse(JSON.stringify(FX.git));
        g.branches.forEach((b) => Object.assign(b, FX.capable.branches[b.name] || {}));
        return send(200, g);
      }
      if (p === 'snapshot/diff') return send(200, body && body.against !== undefined ? (typeof body.against === 'string' ? FX.capable.diffVersions : FX.capable.diffHead) : FX.diff);
      if (p === 'branch' && body && body.dryRun === true) { previews += 1; const pv = JSON.parse(JSON.stringify(FX.capable.mergePreview)); pv.data.targetRevision = 40 + previews; return send(200, pv); }
      if (p === 'branch') return send(200, FX.capable.mergeStale);
      return send(404, { error: 'not-found' });
    });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ port: srv.address().port, close: () => srv.close() })));
}

const SID = 'sess_northwind';
const FXSID = 'sess_north';
const PICK2 = `(async () => {
      const wait = async (f) => { for (let i = 0; i < 40 && !f(); i++) await new Promise(r => setTimeout(r, 100)); };
      await wait(() => document.querySelectorAll('main .tl-row.ver .tl-pick').length === 2);
      document.querySelectorAll('main .tl-row.ver .tl-pick')[0].click();
      await new Promise(r => setTimeout(r, 120));
      document.querySelectorAll('main .tl-row.ver .tl-pick')[1].click();
      await new Promise(r => setTimeout(r, 120));
    })()`;
// [name, hash, action run in the page after load (or null), 'fx' for the scripted capable server]
const SCREENS = [
  ['signin', '#overview', null],
  ['signinhelp', '#overview', `document.querySelector('#signin details').open = true`],
  ['signincode', '#overview', `document.querySelectorAll('#signin .seg button')[1].click()`],
  ['signincodeerr', '#overview', `(async () => {
      document.querySelectorAll('#signin .seg button')[1].click();
      await new Promise(r => setTimeout(r, 100));
      document.getElementById('codeIn').value = 'ZZZZ99';
      document.querySelector('#signin .btn.primary').click();
      for (let i = 0; i < 40 && !document.getElementById('signErr').textContent; i++) await new Promise(r => setTimeout(r, 100));
    })()`],
  ['codeview', `#sessions/${SID}/versions`, null],
  ['overview', '#overview', null],
  ['sessions', '#sessions', null],
  ['members', `#sessions/${SID}/members`, null],
  ['versions', `#sessions/${SID}/versions`, null],
  ['branches', `#sessions/${SID}/branches`, null],
  ['history', `#sessions/${SID}/branches`, `[...document.querySelectorAll('main tbody tr')].find(r => /night-variant/.test(r.textContent)).querySelector('a.name-link').click()`],
  ['compare', `#sessions/${SID}/versions`, `(async () => {
      const row = [...document.querySelectorAll('main tr')].find(r => /Baseline/.test(r.textContent));
      row.querySelectorAll('button')[0].click();
      for (let i = 0; i < 40 && !document.querySelector('.modal .diff, .modal .list'); i++) await new Promise(r => setTimeout(r, 100));
    })()`],
  ['activity', `#sessions/${SID}/activity`, null],
  ['files', `#sessions/${SID}/files`, null],
  ['sessionsettings', `#sessions/${SID}/settings`, null],
  ['clients', '#clients', null],
  ['logs', '#logs', null],
  ['settings', '#settings', null],
  ['kick', `#sessions/${SID}/members`, `[...document.querySelectorAll('main .btn.danger')].find(b => /Remove|Retirer/.test(b.textContent)).click()`],
  ['restore', `#sessions/${SID}/versions`, `(async () => {
      const row = [...document.querySelectorAll('main tr')].find(r => /Baseline/.test(r.textContent));
      [...row.querySelectorAll('button')].find(b => /Restore|Restaurer/.test(b.textContent)).click();
      await new Promise(r => setTimeout(r, 250));
      document.querySelector('.modal .btn.danger.solid').click();
      for (let i = 0; i < 40 && document.querySelectorAll('.modal .counts').length === 0; i++) await new Promise(r => setTimeout(r, 100));
    })()`],
  ['merge', `#sessions/${SID}/branches`, `(async () => {
      [...document.querySelectorAll('main button')].find(b => /^(Merge|Fusionner)$/.test(b.textContent.trim())).click();
      await new Promise(r => setTimeout(r, 250));
      document.querySelector('.modal .btn.primary').click();
      for (let i = 0; i < 40 && !document.querySelector('.modal .conflicts'); i++) await new Promise(r => setTimeout(r, 100));
      const b = document.querySelector('.modal .bulk .seg button'); if (b) b.click();
    })()`],
  ['branchesx', `#sessions/${FXSID}/branches`, PICK2, 'fx'],
  ['comparetwo', `#sessions/${FXSID}/branches`, `(async () => {
      await ${PICK2};
      [...document.querySelectorAll('main .cmpbar button')].find(b => /^(Compare|Comparer)$/.test(b.textContent.trim())).click();
      for (let i = 0; i < 40 && !document.querySelector('.modal .diff'); i++) await new Promise(r => setTimeout(r, 100));
    })()`, 'fx'],
  ['mergepreview', `#sessions/${FXSID}/branches`, `(async () => {
      [...document.querySelectorAll('main button')].find(b => /^(Merge|Fusionner)$/.test(b.textContent.trim())).click();
      for (let i = 0; i < 40 && !document.querySelector('.modal .conflicts'); i++) await new Promise(r => setTimeout(r, 100));
      const b = document.querySelector('.modal .bulk .seg button'); if (b) b.click();
    })()`, 'fx'],
  ['langmenu', `#sessions/${FXSID}/branches`, `(async () => {
      const b = window.innerWidth < 760 ? (document.getElementById('menuBtn').click(), document.querySelector('.side-acts .btn')) : document.getElementById('langBtn');
      await new Promise(r => setTimeout(r, 300));
      b.click();
    })()`, 'fxq'],
  ['mergestale', `#sessions/${FXSID}/branches`, `(async () => {
      [...document.querySelectorAll('main button')].find(b => /^(Merge|Fusionner)$/.test(b.textContent.trim())).click();
      for (let i = 0; i < 40 && !document.querySelector('.modal .conflicts'); i++) await new Promise(r => setTimeout(r, 100));
      document.querySelectorAll('.modal .bulk .seg').forEach(s => s.querySelector('button').click());
      await new Promise(r => setTimeout(r, 120));
      document.querySelector('.modal-foot .btn.primary').click();
      for (let i = 0; i < 40 && !document.querySelector('.modal .notice.warn[role=alert]'); i++) await new Promise(r => setTimeout(r, 100));
      await new Promise(r => setTimeout(r, 200));
    })()`, 'fx'],
  ['close', `#sessions/${SID}/members`, `[...document.querySelectorAll('main .page-head .btn.danger')][0].click()`],
  ['save', `#sessions/${SID}/versions`, `document.querySelector('main .page-head .btn.primary').click()`],
  ['nav', '#overview', `document.getElementById('menuBtn').click()`]
];

const problems = [];
let n2 = 0;
let CODE = '';
// On a phone every control the finger meets is at least 44 px tall (the topmost layer only).
const TARGETS = `(() => {
  const top = document.querySelector('.modal-backdrop:not(.closing)') || document;
  const out = [];
  top.querySelectorAll('button, a[href], select, input:not([type=checkbox]), summary').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || el.closest('[hidden]')) return;
    if (r.height < 43.5) out.push((el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 24) + ' ' + Math.round(r.height) + 'px [' + el.className + ']');
  });
  return Array.from(new Set(out)).slice(0, 8);
})()`;
// A surface from the other theme (a light card on a dark page, or the reverse). Controls that are meant to stand
// out (buttons, badges, the active tab, dots, skeletons) and the log box, dark by token in both themes, are left out.
const SURFACES = `((theme, probe) => {
  const lum = (c) => {
    let m = /rgba?\\(([\\d.]+),\\s*([\\d.]+),\\s*([\\d.]+)(?:,\\s*([\\d.]+))?/.exec(c);
    let r, g, b, a;
    if (m) { r = m[1] / 255; g = m[2] / 255; b = m[3] / 255; a = m[4] === undefined ? 1 : +m[4]; }
    else { m = /color\\(srgb ([\\d.e-]+) ([\\d.e-]+) ([\\d.e-]+)(?: \\/ ([\\d.]+))?/.exec(c); if (!m) return null; r = +m[1]; g = +m[2]; b = +m[3]; a = m[4] === undefined ? 1 : +m[4]; }
    if (a < 0.5) return null;
    const f = (v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const skip = 'button, .btn, .badge, .chip, .seg, .tgl, .tab-item, .tl-dot, .dot, .sk, .boot-bar, .logbox, input[type=checkbox], .toast, .counts .v, svg';
  const out = [];
  (probe ? [probe] : document.querySelectorAll('body *')).forEach((el) => {
    if (el.closest(skip)) return;
    const r = el.getBoundingClientRect();
    if (r.width * r.height < 600 || el.closest('[hidden]')) return;
    const L = lum(getComputedStyle(el).backgroundColor);
    if (L === null) return;
    if (theme === 'dark' ? L > 0.4 : L < 0.12) out.push((el.id ? '#' + el.id : el.tagName.toLowerCase()) + '.' + String(el.className).split(' ').join('.') + ' L=' + L.toFixed(2));
  });
  return Array.from(new Set(out)).slice(0, 6);
})`;
async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-consoleshots-'));
  const started = await require(path.join(ROOT, 'tests', 'server_target.ts')).startServer({ dataDir: path.join(tmp, 'data'), adminToken: TOKEN, logLevel: 'warn', maxConnectionsPerIp: 1000000 }, '127.0.0.1');
  const port = started.port;
  const base0 = 'http://127.0.0.1:' + port + '/admin/';
  const seeded = await seed(port);
  CODE = (await api(port, 'GET', '/admin/api/overview')).sessions.find((x) => x.sessionId === SID).code;
  const fxs = await fixtureServer();
  const fxBase = 'http://127.0.0.1:' + fxs.port + '/admin/';
  const fxq = await fixtureServer(true);
  const fxqBase = 'http://127.0.0.1:' + fxq.port + '/admin/';
  const browser = await launchBrowser();
  let n = 0;
  try {
    for (const [w, hgt] of SIZES) {
      const phone = w < 760;
      const page = await browser.newPage(w, hgt, phone ? 2 : 1);
      if (phone) await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: hgt, deviceScaleFactor: 2, mobile: true });
      await page.send('Log.enable');
      await page.send('Page.addScriptToEvaluateOnNewDocument', { source: "window.__csp=[];document.addEventListener('securitypolicyviolation',e=>window.__csp.push(e.violatedDirective+' '+e.blockedURI));" });
      page.on('Runtime.exceptionThrown', (p) => problems.push(`${w}: exception ${p.exceptionDetails && (p.exceptionDetails.exception ? p.exceptionDetails.exception.description : p.exceptionDetails.text)}`));
      page.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') problems.push(`${w}: console.error ${JSON.stringify(p.args.map((a) => a.value))}`); });
      page.on('Log.entryAdded', (p) => { if (p.entry.level === 'error' && !/favicon|Failed to load resource/.test(p.entry.text)) problems.push(`${w}: log ${p.entry.text}`); });
      for (const lang of LANGS) for (const theme of THEMES) {
        for (const [name, hash, action, where] of SCREENS) {
          if (ONLY.length && !ONLY.includes(name)) continue;
          if (name === 'nav' && !phone) continue;
          n2 += 1;
          const base = where === 'fx' ? fxBase : where === 'fxq' ? fxqBase : base0;
          await page.goto(base + '?a' + n2);
          // That page signs in with what the last screen left; let its answer land before the storage is cleared.
          await until('the previous sign-in settled', () => page.eval(`!document.getElementById('boot') || document.getElementById('boot').hidden`), 5000).catch(() => null);
          await sleep(150);
          const tok = name.startsWith('signin') || name === 'codeview' ? '' : TOKEN;
          const code = name === 'codeview' ? CODE : '';
          await page.eval(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('eem.console.lang', ${JSON.stringify(lang)}); localStorage.setItem('eem.console.theme', ${JSON.stringify(theme)}); ${tok ? `sessionStorage.setItem('eem.console.token', ${JSON.stringify(tok)});` : ''} ${code ? `sessionStorage.setItem('eem.console.code', ${JSON.stringify(code)});` : ''} true`);
          await page.goto(base + '?b' + n2 + hash);
          await until('console ready', () => page.eval(name.startsWith('signin') ? `!!document.querySelector('#signin:not([hidden]) .signin-card')` : `!document.getElementById('app').hidden && !document.querySelector('main .sk') && !!document.querySelector('main .page')`), 10000).catch(() => problems.push(`${name} ${lang} ${theme} ${w}: did not finish loading`));
          await sleep(350);
          if (action) {
            try { await page.eval(action); } catch (e) { problems.push(`${name} ${lang} ${theme} ${w}: action failed: ${e.message}`); }
            await sleep(450);
          }
          const csp = await page.eval('window.__csp || []');
          for (const c of csp) problems.push(`${name} ${w}: CSP violation ${c}`);
          const wide = await page.eval('document.documentElement.scrollWidth > window.innerWidth + 1');
          if (wide) problems.push(`${name} ${lang} ${theme} ${w}: the page scrolls sideways`);
          if (phone) for (const x of await page.eval(TARGETS)) problems.push(`${name} ${w}: small target ${x}`);
          for (const x of await page.eval(`${SURFACES}(${JSON.stringify(theme)}, null)`)) problems.push(`${name} ${lang} ${theme} ${w}: surface from the other theme ${x}`);
          if (name === 'overview') {
            const seen = await page.eval(`(() => { const d = document.createElement('div'); d.className = 'probe'; d.style.cssText = 'position:fixed;left:0;top:0;width:60px;height:60px;background:' + (${JSON.stringify(theme)} === 'dark' ? '#f4f4f4' : '#101010'); document.body.appendChild(d); const r = ${SURFACES}(${JSON.stringify(theme)}, d); d.remove(); return r.length; })()`);
            if (seen !== 1) problems.push(`${theme} ${w}: the surface audit does not see a planted card from the other theme`);
          }
          const file = path.join(OUT, `${name}_${lang}_${theme}_${w}x${hgt}.png`);
          await page.screenshot(file);
          n += 1;
        }
      }
      page.close();
    }
  } finally {
    await browser.close();
    for (const p of seeded.peers) p.close();
    fxs.close();
    fxq.close();
    await started.close();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* best effort */ }
  }
  console.log(`console_shots: ${n} screenshot(s) in ${path.relative(ROOT, OUT)}`);
  const uniq = [...new Set(problems)];
  for (const p of uniq.slice(0, 60)) console.log('  problem: ' + p);
  process.exit(uniq.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
