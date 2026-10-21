// In-game panel (addon/ui/panel.html) for ui.e2e.mjs.
//
// The page runs in real headless Edge/Chrome with a fake A3API; every SendAlert
// frame is answered by SqfShim (tests/e2e/sqf_shim.mjs), which talks to the real
// EEM server. Three states are swept, because what a panel offers depends on
// them: not connected, connected but in no room, and inside a room.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, sleep, until } from './harness.mjs';
import { SqfShim } from './sqf_shim.mjs';

const PANEL_URL = pathToFileURL(path.join(ROOT, 'addon', 'ui', 'panel.html')).href;
const NAV = ['status', 'sessions', 'git', 'content', 'you', 'docs', 'about'];

async function prepare(shim, state, sid) {
  shim.reset();
  if (state === 'lobby' || state === 'session') await shim.connect();
  if (state === 'session') await shim.joinSession(sid);
}

async function loadPanel(page, view) {
  await page.goto(PANEL_URL);
  for (let i = 0; i < 60; i += 1) {
    const ok = await page.eval(`!!(window.EEMP && window.EEMP._debug().acked && document.querySelector('[role=tab][data-view]'))`).catch(() => false);
    if (ok) break;
    await sleep(100);
  }
  if (view) await page.eval(`(() => { const t = document.querySelector('[role=tab][data-view="${view}"]'); if (t) t.click(); else if (window.EEM_APP) window.EEM_APP.go(${JSON.stringify(view)}); })()`);
  await sleep(600);
}

export async function panelScopes({ stack, page, seeded }) {
  const shim = new SqfShim({ serverPort: stack.serverPort, serverUrl: stack.serverUrl, sessions: stack.server.sessions });
  await shim.attach(page);
  const plan = [
    ['offline', ['status', 'you', 'docs', 'about']],
    ['lobby', ['status', 'sessions', 'you']],
    ['session', NAV.filter((v) => v !== 'docs' && v !== 'about')]
  ];
  // The rail and the header exist in every view: they are swept once.
  const shared = (c) => c.role === 'tab' || /#(refresh|closeBtn|escBtn)\|/.test(c.key) || /#\|(Move your Eden camera|\+\d)/.test(c.key);
  const scopes = [];
  for (const [state, views] of plan) {
    for (const v of views) {
      scopes.push({
        name: `${state}/${v}`,
        roots: ['body'],
        enter: async () => { await prepare(shim, state, seeded.sid); await loadPanel(page, v); },
        available: async (pg) => pg.eval(`!!document.querySelector('[role=tab][data-view="${v}"]')`),
        mark: () => shim.mark(),
        since: (n) => shim.since(n),
        problems: (n) => shim.problems(n),
        dedupe: (c) => (shared(c) ? 'shared::' + c.key : `${state}/${v}::` + c.key)
      });
    }
  }
  return { shim, scopes };
}

const need = (cond, msg) => { if (!cond) throw new Error(msg); };
/** The branches drawer of Versions holds the new-branch form and the table of branches. */
async function openBranches(page) {
  for (let i = 0; i < 60 && !(await page.eval("!!document.querySelector('[data-act=\"local:v-branches\"]')")); i += 1) await sleep(100);
  if (!(await page.eval("!!document.querySelector('#f-bname')"))) {
    const p = await page.eval("(() => { const e = document.querySelector('[data-act=\"local:v-branches\"]'); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()");
    if (p) await page.clickAt(p.x, p.y);
  }
  for (let i = 0; i < 60 && !(await page.eval("!!document.querySelector('#f-bname')")); i += 1) await sleep(100);
}

// The quick-action bar (#qa) repeats some data-act values (call:lobby.create opens a dialog,
// call:snapshot.save saves with no label). A flow means the control of the VIEW, so #qa is skipped.
async function clickSel(page, sel) {
  const p = await page.eval(`(() => { const e = Array.from(document.querySelectorAll(${JSON.stringify(sel)})).find((x) => !x.closest('#qa')) || null; if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
  need(p, 'no element for ' + sel);
  await page.clickAt(p.x, p.y);
}
async function setField(page, sel, v) {
  await page.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('no field ${sel}'); e.focus(); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
}
const textOf = (page) => page.eval('document.body.innerText');

/** [name, async (ctx) => void]. EEM_E2E_FLOW=<regex> runs only the matching flows (debugging a single one). */
const allPanelFlows = [
  ['Connect (offline) opens the server link', async ({ page, shim }) => {
    await prepare(shim, 'offline', '');
    await loadPanel(page, 'status');
    await clickSel(page, '[data-act="call:connect"]');
    for (let i = 0; i < 30 && !shim.state.connected; i += 1) await sleep(100);
    need(shim.state.connected, 'Connect did not connect the shim to the server');
    need(shim.log.some((c) => c.name === 'connect'), 'no CALL connect was sent');
  }],

  ['Sessions: hosting creates a room on the server and the page shows its code', async ({ page, shim, stack }) => {
    await prepare(shim, 'lobby', '');
    await loadPanel(page, 'sessions');
    const before = stack.server.sessions.sessions.size;
    const title = 'Panel room ' + Math.random().toString(16).slice(2, 6);
    await setField(page, '#f-htitle', title);
    await clickSel(page, '[data-act="call:lobby.create"]');
    let found = null;
    for (let i = 0; i < 50 && !found; i += 1) {
      await sleep(100);
      for (const s of stack.server.sessions.sessions.values()) if ((s.settings && s.settings.title) === title || s.title === title) found = s;
    }
    need(found, 'the server has no session titled "' + title + '" (' + before + ' -> ' + stack.server.sessions.sessions.size + ' sessions); calls: ' + shim.log.map((c) => c.name).join(','));
    const call = shim.log.find((c) => c.name === 'lobby.create');
    need(call, 'the page sent no lobby.create CALL');
    need(call.answer && call.answer.ok === true, 'lobby.create answered ' + JSON.stringify(call.answer));
    await sleep(700);
    need(found.code && (await textOf(page)).includes(found.code), 'the page does not show the new room code (' + found.code + ')');
  }],

  ['Sessions: joining a listed room puts the client in it', async ({ page, shim, seeded }) => {
    await prepare(shim, 'lobby', '');
    await loadPanel(page, 'sessions');
    await until('the seeded public room is listed', () => page.eval(`Array.from(document.querySelectorAll('table.lobbies tr')).some((r) => /Operation E2E/.test(r.textContent))`), 8000);
    const where = () => page.eval(`(() => { const r = Array.from(document.querySelectorAll('table.lobbies tr')).find((x) => /Operation E2E/.test(x.textContent)); const b = r && r.querySelector('[data-act="call:lobby.join"]'); if (!b) return null; b.scrollIntoView({ block: 'center' }); const q = b.getBoundingClientRect(); return { x: Math.round(q.x + q.width / 2), y: Math.round(q.y + q.height / 2) }; })()`);
    // The list redraws when its data arrives: click only once the button holds still.
    let p = await where(); let prev = '';
    for (let i = 0; i < 30 && (!p || JSON.stringify(p) !== prev); i += 1) { prev = JSON.stringify(p); await sleep(200); p = await where(); }
    need(p, 'the listed room "Operation E2E" has no Join button');
    await page.clickAt(p.x, p.y);
    for (let i = 0; i < 50 && !shim.state.sessionId; i += 1) await sleep(100);
    need(shim.state.sessionId === seeded.sid, 'after Join the client is in "' + shim.state.sessionId + '", expected ' + seeded.sid + '; calls: ' + JSON.stringify(shim.log.filter((c) => c.name === 'lobby.join').slice(-1).map((c) => [c.args, c.answer])) + ' server errors: ' + shim.serverErrors.slice(-4).join(' | ') + ' | sent: ' + JSON.stringify(shim.sent.slice(-2)).slice(0, 400) + ' | frames: ' + (shim.peer ? shim.peer.frames.slice(-6).map((f) => f.kind + (f.code ? ':' + f.code : '')).join(',') : 'no peer') + ' | ws: ' + (shim.peer && shim.peer.ws && shim.peer.ws.readyState));
  }],

  ['Git: creating a branch adds it on the server', async ({ page, shim, stack, seeded }) => {
    await prepare(shim, 'session', seeded.sid);
    await loadPanel(page, 'git');
    await openBranches(page);
    const name = 'panel-b-' + Math.random().toString(16).slice(2, 6);
    // Diagnose before failing: what does the view show, and what does the shim think?
    const here = await page.eval(`!!document.querySelector('#f-bname')`);
    need(here, 'the Git view has no branch-name field; shim state=' + JSON.stringify({ c: shim.state.connected, s: shim.state.sessionId }) + ' expected ' + seeded.sid + '; server has it: ' + !!stack.server.sessions.get(seeded.sid) + '; page says: ' + String(await textOf(page)).replace(/\s+/g, ' ').slice(200, 700));
    await setField(page, '#f-bname', name);
    await clickSel(page, '[data-act="call:branch.create"]');
    const s = stack.server.sessions.get(seeded.sid);
    let ok = false;
    for (let i = 0; i < 40 && !ok; i += 1) { await sleep(100); ok = !!(s.branches && (s.branches.get ? s.branches.get(name) : s.branches[name])); }
    need(ok, 'branch "' + name + '" does not exist on the server; calls: ' + shim.log.map((c) => c.name + ':' + (c.answer && c.answer.ok)).join(','));
  }],

  ['Git: saving a snapshot adds one on the server', async ({ page, shim, stack, seeded }) => {
    await prepare(shim, 'session', seeded.sid);
    await loadPanel(page, 'git');
    const s = stack.server.sessions.get(seeded.sid);
    // The server keeps the last 10 snapshots, so a full list does not grow: compare the newest one instead of the count.
    const newest = () => { const l = s.snapshots ? (Array.isArray(s.snapshots) ? s.snapshots : Array.from(s.snapshots.values())) : []; const x = l[l.length - 1]; return x ? x.revision + '|' + x.label + '|' + l.length : 'none'; };
    const before = newest();
    await clickSel(page, '[data-act="call:snapshot.save"]');
    for (let i = 0; i < 40 && newest() === before; i += 1) await sleep(100);
    need(newest() !== before, 'the server snapshot list did not change (newest: ' + before + ')');
  }],

  ['You: applying a name and colour reaches the server presence list', async ({ page, shim, stack, seeded }) => {
    await prepare(shim, 'session', seeded.sid);
    await loadPanel(page, 'you');
    const nameSel = await page.eval(`(() => { const i = Array.from(document.querySelectorAll('input[type=text],input:not([type])')).find((x) => /name|nom|pseudo/i.test(x.id + x.placeholder + x.name)) || document.querySelector('input[type=text]'); if (!i) return ''; i.setAttribute('data-e2e-n', '1'); return '[data-e2e-n]'; })()`);
    need(nameSel, 'no name field on the You view');
    await setField(page, nameSel, 'E2E Pilot');
    const hexSel = await page.eval(`(() => { const i = Array.from(document.querySelectorAll('input')).find((x) => /hex|colou?r|#/i.test(x.id + x.placeholder + x.name + x.className)); if (!i) return ''; i.setAttribute('data-e2e-h', '1'); return '[data-e2e-h]'; })()`);
    if (hexSel) await setField(page, hexSel, '#12ab34');
    const btn = await page.eval(`(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => /identity\\.set|setName|setColor|apply|appliquer/i.test(x.getAttribute('data-act') + x.textContent)); if (!b) return ''; b.setAttribute('data-e2e-ap', '1'); return '[data-e2e-ap]'; })()`);
    need(btn, 'no Apply button on the You view');
    await clickSel(page, btn);
    const s = stack.server.sessions.get(seeded.sid);
    let rec = null;
    for (let i = 0; i < 40; i += 1) {
      await sleep(100);
      rec = s.clients.get(shim.clientId);
      if (rec && rec.name === 'E2E Pilot') break;
    }
    need(rec && rec.name === 'E2E Pilot', 'the server still knows this client as "' + (rec && rec.name) + '"');
    if (hexSel) need(/12ab34/i.test(JSON.stringify(rec) + JSON.stringify(s.presence ? Array.from(s.presence.values ? s.presence.values() : []) : [])), 'the colour #12ab34 did not reach the server');
  }],

  // Regression: every action ENDS and its view shows the result WITHOUT reconnecting.
  // The game answers a CALL at once ("requested") and the data arrives later, over a
  // path with real latency, while other players' presence stamps the panel dirty at
  // 2 Hz. The shim reproduces that (latency + noise + the 0.5 s pump); the first
  // version of the panel never repainted under that traffic.
  ...lagFlows(),
  ...historyFlows()
];

export const panelFlows = process.env.EEM_E2E_FLOW ? allPanelFlows.filter((f) => new RegExp(process.env.EEM_E2E_FLOW, 'i').test(f[0])) : allPanelFlows;

const LOADING = 'Loading\\.\\.\\.|Chargement\\.\\.\\.';
const END_MS = 14000;

/** Real-game conditions: replies take 900 ms, a peer's presence stamps the panel every 300 ms. */
async function lagged(shim, fn) {
  shim.latency = 900; shim.noise(300);
  try { return await fn(); } finally { shim.noise(0); shim.latency = 0; }
}
const mark = (page) => page.eval('window.__eemKeep = 1; 0');
const kept = (page) => page.eval('window.__eemKeep === 1');
const noReconnect = (shim, n, what) => {
  const bad = shim.log.slice(n).filter((c) => ['connect', 'reconnect', 'disconnect'].includes(c.name));
  need(!bad.length, what + ': the test reconnected (' + bad.map((c) => c.name).join(',') + '), which would hide the bug');
};
/** No busy button and no "Loading..." anywhere in the page. */
const idle = (page) => page.eval(`(() => !document.querySelector('[aria-busy="true"]') && !/${LOADING}/.test(document.body.innerText))()`);
const rowOf = (text) => `Array.from(document.querySelectorAll('table tr, #hist-list li')).find((r) => r.textContent.includes(${JSON.stringify(text)}))`;
const have = (page, sel) => until('the view shows ' + sel, () => page.eval(`Array.from(document.querySelectorAll(${JSON.stringify(sel)})).some((x) => !x.closest('#qa'))`), END_MS);
const rid = () => Math.random().toString(16).slice(2, 6);
/** Records every text the page ever shows (messages, toasts), so a success that flashes and goes is still seen. */
const watch = (page) => page.eval(`(() => { window.__seen = []; if (window.__mo) window.__mo.disconnect(); const inBox = (n) => { const e = n && (n.nodeType === 1 ? n : n.parentElement); return !!(e && e.closest && e.closest('#toasts, .msg')); }; window.__mo = new MutationObserver((ms) => { ms.forEach((m) => { if (!inBox(m.target)) return; if (m.type === 'characterData') window.__seen.push(m.target.textContent || ''); else m.addedNodes.forEach((n) => window.__seen.push(n.textContent || '')); }); }); window.__mo.observe(document.body, { childList: true, subtree: true, characterData: true }); return 0; })()`);
const seen = (page) => page.eval(`window.__seen.join(' | ')`);
const sawNot = async (page, re, what) => { const x = await seen(page); need(!re.test(x), what + ' was shown although the server did not confirm it: ' + x.slice(0, 300)); };
const sawYes = (page, re, what, ms = END_MS) => until(what, async () => re.test(await seen(page)), ms).catch(async (e) => { throw new Error(e.message + '; the page showed: ' + (await seen(page)).slice(-400) + ' | toasts: ' + await page.eval("(document.getElementById('toasts') || {outerHTML: 'NONE'}).outerHTML.slice(0, 300)")); });
/** Tag the button `act` in the row that contains `who`, then click it and confirm. */
const rowAct = async (page, who, act) => {
  // A refresh may replace the row between the press and the release of the click (the page redraws
  // when the server's event lands): look again and click again, as a person would.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await until('the ' + act + ' button of ' + who, () => page.eval(`(() => { document.querySelectorAll('[data-e2e-x]').forEach((e) => e.removeAttribute('data-e2e-x')); const r = ${rowOf(who)}; const b = r && r.querySelector('[data-act="${act}"]'); if (!b) { const m = r && r.querySelector('[data-act="local:menu"]'); if (m && m.getAttribute('aria-expanded') !== 'true') m.click(); return false; } b.setAttribute('data-e2e-x', '1'); return true; })()`), END_MS);
    await clickSel(page, '[data-e2e-x]');
    for (let i = 0; i < 8 && !(await page.eval(`!!document.querySelector('.dlg')`)); i += 1) await sleep(100);
    if (await page.eval(`!!document.querySelector('.dlg')`)) break;
  }
  try { await clickSel(page, '[data-act="local:dlg-ok"]'); } catch (e) {
    throw new Error(e.message + '; after ' + act + ' on ' + who + ' the page shows: ' + String(await page.eval(`document.getElementById('content').innerText.slice(0, 700) + ' || menus: ' + document.querySelectorAll('.menu').length + ' || toasts: ' + document.getElementById('toasts').innerText + ' || err: ' + window.__eemErr`)));
  }
};
const createVia = async (page, name) => {
  await openBranches(page);
  await have(page, '#f-bname');
  await setField(page, '#f-bname', name);
  await clickSel(page, '[data-act="call:branch.create"]');
  await until('the branch ' + name + ' is listed', () => page.eval(`!!(${rowOf(name)})`), END_MS);
  await until('idle', () => idle(page), END_MS);
};

function lagFlows() {
  const t = (name, fn) => [name, async (ctx) => { await prepare(ctx.shim, 'session', ctx.seeded.sid); return lagged(ctx.shim, () => fn(ctx)); }];
  const dump = async (page) => String(await textOf(page)).replace(/\s+/g, ' ').slice(0, 400);
  return [
    t('Lag: creating a branch ends and the new branch is listed without reconnecting', async ({ page, shim }) => {
      await loadPanel(page, 'git'); await openBranches(page); await mark(page);
      const n0 = shim.mark();
      const name = 'lag-b-' + rid();
      await have(page, '#f-bname');
      await setField(page, '#f-bname', name);
      await clickSel(page, '[data-act="call:branch.create"]');
      await until('the branch row (' + name + ') is in the page', () => page.eval(`!!(${rowOf(name)})`), END_MS).catch(async (e) => { throw new Error(e.message + '; page: ' + await dump(page)); });
      await until('nothing is busy or loading', () => idle(page), END_MS);
      need(await kept(page), 'the page was reloaded');
      noReconnect(shim, n0, 'branch.create');
    }),
    t('Lag: saving a snapshot ends and the snapshot is listed without reconnecting', async ({ page, shim }) => {
      await loadPanel(page, 'git'); await mark(page);
      await have(page, '[data-act="call:snapshot.save"]');
      const n0 = shim.mark();
      const label = 'lag-s-' + rid();
      await page.eval(`(() => { const i = document.querySelector('#f-slabel') || document.querySelector('input[type=text]'); i.focus(); i.value = ${JSON.stringify(label)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await clickSel(page, '[data-act="call:snapshot.save"]');
      await until('the snapshot "' + label + '" is in the page', () => page.eval(`document.body.innerText.includes(${JSON.stringify(label)})`), END_MS).catch(async (e) => { throw new Error(e.message + '; page: ' + await dump(page)); });
      await until('nothing is busy or loading', () => idle(page), END_MS);
      need(await kept(page), 'the page was reloaded');
      noReconnect(shim, n0, 'snapshot.save');
    }),
    t('Lag: a snapshot diff ends with its result, not with "pending"', async ({ page }) => {
      await loadPanel(page, 'git');
      await until('a Diff button', () => page.eval(`!!document.querySelector('[data-act="call:snapshot.diff"]')`), END_MS);
      await clickSel(page, '[data-act="call:snapshot.diff"]');
      await until('the diff report is final, not "Comparing..."', () => page.eval(`(() => { const r = document.querySelector('.report'); return !!r && !/Comparing|Comparaison/.test(r.textContent) && r.textContent.trim().length > 0; })()`), END_MS)
        .catch(async (e) => { throw new Error(e.message + '; report: ' + await page.eval(`(document.querySelector('.report') || {}).textContent || '(none)'`)); });
      const txt = await page.eval(`document.querySelector('.report').textContent`);
      need(!/pending/i.test(txt), 'diff report shows "pending": ' + txt.slice(0, 200));
    }),
    t('Lag: a merge ends with the server verdict', async ({ page, shim }) => {
      await loadPanel(page, 'git'); await openBranches(page);
      const src = 'lag-m-' + rid();
      await have(page, '#f-bname');
      await setField(page, '#f-bname', src);
      await clickSel(page, '[data-act="call:branch.create"]');
      await until('the source branch is listed', () => page.eval(`!!(${rowOf(src)})`), END_MS);
      await until('idle', () => idle(page), END_MS);
      await clickSel(page, '[data-act="local:v-merge"]');
      await have(page, '#f-mfrom');
      await page.eval(`(() => { const s = document.querySelector('#f-mfrom'); s.value = ${JSON.stringify(src)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await clickSel(page, '[data-act="confirm:branch.merge"]');
      await clickSel(page, '[data-act="local:dlg-ok"]');
      await until('the merge report is final (merged or refused), not "Merging..."', () => page.eval(`(() => { const r = Array.from(document.querySelectorAll('.report')).pop(); return !!r && !/Merging|Fusion de/.test(r.textContent) && r.textContent.trim().length > 0; })()`), END_MS)
        .catch(async (e) => { throw new Error(e.message + '; page: ' + await dump(page) + ' errors: ' + shim.serverErrors.join('|')); });
      await until('nothing is busy', () => idle(page), END_MS);
    }),
    t('Lag: switching to a branch and deleting it update the table', async ({ page }) => {
      await loadPanel(page, 'git'); await openBranches(page); await watch(page);
      const name = 'lag-w-' + rid();
      await have(page, '#f-bname');
      await setField(page, '#f-bname', name);
      await clickSel(page, '[data-act="call:branch.create"]');
      await until('the branch is listed', () => page.eval(`!!(${rowOf(name)})`), END_MS);
      await until('idle', () => idle(page), END_MS);
      const tag = (who, act) => page.eval(`(() => { document.querySelectorAll('[data-e2e-x]').forEach((e) => e.removeAttribute('data-e2e-x')); const r = ${rowOf(who)}; const b = r && r.querySelector('[data-act="${act}"]'); if (!b) { const m = r && r.querySelector('[data-act="local:menu"]'); if (m && m.getAttribute('aria-expanded') !== 'true') m.click(); return false; } b.setAttribute('data-e2e-x', '1'); return true; })()`);
      const isHere = (who) => page.eval(`(() => { const r = ${rowOf(who)}; return !!r && r.classList.contains('here'); })()`);
      await until('Switch button', () => tag(name, 'confirm:branch.switch'), END_MS);
      await clickSel(page, '[data-e2e-x]');
      await clickSel(page, '[data-act="local:dlg-ok"]');
      await until('the row of ' + name + ' is the current one', () => isHere(name), END_MS);
      await sawYes(page, /You are now working on/, 'the switch confirmation');
      await until('idle', () => idle(page), END_MS);
      await until('Switch button on main', () => tag('main', 'confirm:branch.switch'), END_MS);
      await clickSel(page, '[data-e2e-x]');
      await clickSel(page, '[data-act="local:dlg-ok"]');
      await until('main is current again', () => isHere('main'), END_MS);
      await until('Delete button', () => tag(name, 'confirm:branch.delete'), END_MS);
      await clickSel(page, '[data-e2e-x]');
      await clickSel(page, '[data-act="local:dlg-ok"]');
      await until('the branch row is gone', () => page.eval(`!(${rowOf(name)})`), END_MS);
      await sawYes(page, new RegExp('Copy ' + name + ' deleted'), 'the delete confirmation');
      await until('idle', () => idle(page), END_MS);
    }),
    t('Lag: a created branch shows success only on the server confirmation', async ({ page, shim }) => {
      await loadPanel(page, 'git'); await openBranches(page); await watch(page);
      const name = 'lag-c-' + rid();
      await createVia(page, name);
      await sawYes(page, new RegExp('Copy ' + name + ' made'), 'the success message');
      await sawYes(page, /Making the copy/, 'the pending message');
    }),
    t('Lag: creating an existing branch is refused and never says created', async ({ page }) => {
      await loadPanel(page, 'git'); await openBranches(page);
      const name = 'lag-x-' + rid();
      await createVia(page, name);
      await watch(page);
      await setField(page, '#f-bname', name);
      await clickSel(page, '[data-act="call:branch.create"]');
      await sawYes(page, /branch-exists/, 'the server refusal');
      await until('nothing is busy', () => idle(page), END_MS);
      await sawNot(page, new RegExp('Copy ' + name + ' made'), 'Copy made');
    }),
    t('Lag: a silent server ends creation with "no answer", not success', async ({ page, shim }) => {
      await loadPanel(page, 'git'); await openBranches(page);
      shim.mute = (k) => k === 'branch.state';
      try {
        await have(page, '#f-bname');
        await watch(page);
        const name = 'lag-n-' + rid();
        await setField(page, '#f-bname', name);
        await clickSel(page, '[data-act="call:branch.create"]');
        await sawYes(page, /No answer from the server/, 'the page says the server did not answer', 17000);
        await until('nothing is busy', () => idle(page), END_MS);
        await sawNot(page, new RegExp('Copy ' + name + ' made'), 'Copy made');
      } finally { shim.mute = null; }
    }),
    t('Lag: a saved snapshot shows success only on the server confirmation', async ({ page }) => {
      await loadPanel(page, 'git'); await watch(page);
      await have(page, '[data-act="call:snapshot.save"]');
      const label = 'lag-ss-' + rid();
      await setField(page, '#f-slabel', label);
      await clickSel(page, '[data-act="call:snapshot.save"]');
      await sawYes(page, new RegExp('Version saved: ' + label), 'the success message');
      await until('the snapshot row', () => page.eval(`!!(${rowOf(label)})`), END_MS);
    }),
    t('Lag: a refused snapshot save never says saved', async ({ page, shim }) => {
      await loadPanel(page, 'git');
      shim.rewrite = (m) => (m.kind === 'snapshot.create' ? Object.assign({}, m, { sessionId: 'sess_nope' }) : m);
      try {
        await have(page, '[data-act="call:snapshot.save"]'); await watch(page);
        await setField(page, '#f-slabel', 'lag-sr-' + rid());
        await clickSel(page, '[data-act="call:snapshot.save"]');
        await sawYes(page, /unknown-session/, 'the server refusal');
        await until('nothing is busy', () => idle(page), END_MS);
        await sawNot(page, /Version saved/, 'Version saved');
      } finally { shim.rewrite = null; }
    }),
    t('Lag: restoring a snapshot shows success on confirmation, a refusal shows none', async ({ page, shim, seeded }) => {
      // An editor may not restore (the server says op-denied: that IS a refusal, asserted first).
      await loadPanel(page, 'git');
      await have(page, '[data-act="call:snapshot.save"]');
      const lab0 = 'lag-sd-' + rid();
      await setField(page, '#f-slabel', lab0);
      await clickSel(page, '[data-act="call:snapshot.save"]');
      await until('the snapshot row', () => page.eval(`!!(${rowOf(lab0)})`), END_MS);
      await until('idle', () => idle(page), END_MS);
      await watch(page);
      await rowAct(page, lab0, 'confirm:snapshot.restore');
      await sawYes(page, /op-denied/, 'the op-denied refusal for an editor');
      await until('idle', () => idle(page), END_MS);
      await sawNot(page, /Back at version/, 'Back at version');
      // Now allowed: the host makes the client an admin.
      seeded.host.send({ kind: 'lobby.role', sessionId: seeded.sid, clientId: shim.clientId, role: 'admin' });
      await sleep(400);
      try {
        await restoreFlow();
      } finally { seeded.host.send({ kind: 'lobby.role', sessionId: seeded.sid, clientId: shim.clientId, role: 'editor' }); }
      async function restoreFlow() {
      await have(page, '[data-act="call:snapshot.save"]');
      const label = 'lag-sx-' + rid();
      await setField(page, '#f-slabel', label);
      await clickSel(page, '[data-act="call:snapshot.save"]');
      await until('the snapshot row', () => page.eval(`!!(${rowOf(label)})`), END_MS);
      await until('idle', () => idle(page), END_MS);
      await watch(page);
      await rowAct(page, label, 'confirm:snapshot.restore');
      await sawYes(page, /Back at version/, 'the restore success (or a refusal: ' + shim.serverErrors.slice(-2).join('|') + ')');
      await until('idle', () => idle(page), END_MS);
      shim.rewrite = (m) => (m.kind === 'snapshot.restore' ? Object.assign({}, m, { revision: 987654 }) : m);
      try {
        await watch(page);
        await rowAct(page, label, 'confirm:snapshot.restore');
        await sawYes(page, /no-snapshot/, 'the server refusal');
        await until('idle', () => idle(page), END_MS);
        await sawNot(page, /Back at version/, 'Back at version');
      } finally { shim.rewrite = null; }
      }
    }),
    t('Lag: a refused switch never says "now on"', async ({ page, shim }) => {
      await loadPanel(page, 'git'); await openBranches(page);
      const name = 'lag-sw-' + rid();
      await createVia(page, name);
      shim.rewrite = (m) => (m.kind === 'branch.switch' ? Object.assign({}, m, { name: 'no-such-' + rid() }) : m);
      try {
        await watch(page);
        await rowAct(page, name, 'confirm:branch.switch');
        await sawYes(page, /unknown-branch/, 'the server refusal');
        await until('idle', () => idle(page), END_MS);
        await sawNot(page, /You are now working on/, 'You are now working on');
      } finally { shim.rewrite = null; }
    }),
    t('Lag: a refused delete (branch with children) never says deleted', async ({ page, shim }) => {
      await loadPanel(page, 'git'); await openBranches(page);
      const parent = 'lag-dp-' + rid(); const child = 'lag-dc-' + rid();
      await createVia(page, parent);
      shim.sendServer({ kind: 'branch.create', sessionId: shim.state.sessionId, name: child, from: parent });
      await until('the child branch is listed', () => page.eval(`!!(${rowOf(child)})`), END_MS);
      await until('idle', () => idle(page), END_MS);
      await watch(page);
      await rowAct(page, parent, 'confirm:branch.delete');
      await sawYes(page, /branch-has-children/, 'the server refusal');
      await until('idle', () => idle(page), END_MS);
      await sawNot(page, new RegExp('Copy ' + parent + ' deleted'), 'Copy deleted');
      need(await page.eval(`!!(${rowOf(parent)})`), 'the refused branch vanished from the table');
    }),
    t('Lag: two actions in flight, only one refused -> the other still ends with success', async ({ page, shim }) => {
      await loadPanel(page, 'git'); await openBranches(page);
      const other = 'lag-rq-' + rid();
      await createVia(page, other);
      const name = 'lag-rn-' + rid();
      // the switch is refused by the server (rewritten to an unknown branch); the create is not
      shim.rewrite = (m) => (m.kind === 'branch.switch' ? Object.assign({}, m, { name: 'no-such-' + rid() }) : m);
      try {
        await have(page, '#f-bname');
        await watch(page);
        await setField(page, '#f-bname', name);
        await clickSel(page, '[data-act="call:branch.create"]');
        await rowAct(page, other, 'confirm:branch.switch');
        await sawYes(page, /unknown-branch/, 'the refusal of the switch');
        await sawYes(page, new RegExp('Copy ' + name + ' made'), 'the create ends with success although another action was refused');
        await until('idle', () => idle(page), END_MS);
        await sawNot(page, /You are now working on/, 'You are now working on');
        need(shim.sent.some((m) => m.kind === 'branch.create' && typeof m.reqId === 'string'), 'the create carried no reqId');
      } finally { shim.rewrite = null; }
    }),
    t('Lag: identity, server address and leaving all end', async ({ page, shim }) => {
      await loadPanel(page, 'you');
      await have(page, '[data-act="call:identity.set"]');
      await clickSel(page, '[data-act="call:identity.set"]');
      await until('identity answered', () => idle(page), END_MS);
      await clickSel(page, '[data-act="call:server.set"]');
      await until('server.set answered', () => idle(page), END_MS);
      need(shim.log.some((c) => c.name === 'server.set'), 'no server.set CALL');
      await loadPanel(page, 'sessions');
      await have(page, '[data-act="confirm:lobby.leave"]');
      await clickSel(page, '[data-act="confirm:lobby.leave"]');
      need(!shim.log.some((c) => c.name === 'lobby.leave'), 'Leave was sent before the confirmation');
      await clickSel(page, '[data-act="local:dlg-ok"]');
      await until('the room is left and the page shows it', () => page.eval(`!document.querySelector('[data-act="confirm:lobby.leave"]')`), END_MS);
      await until('idle', () => idle(page), END_MS);
      need(!shim.state.sessionId, 'still in a session');
    })
  ];
}

/** History ("who changed what"): everything the page shows is checked against the server's own op log. */
function historyFlows() {
  const t = (name, fn) => [name, async (ctx) => { await prepare(ctx.shim, 'session', ctx.seeded.sid); return lagged(ctx.shim, () => fn(ctx)); }];
  const opsOf = (stack, sid) => (stack.server.sessions.get(sid).ops || []).filter((o) => (o.branch || 'main') === 'main');
  const openHistory = async (page) => {
    await loadPanel(page, 'git');
    await have(page, '#hist-list li');
    await until('nothing is busy or loading', () => idle(page), END_MS);
  };
  const rowsText = (page) => page.eval(`Array.from(document.querySelectorAll('#hist-list li:not(.snapm):not(.nowm):not(.empty)')).map((li) => li.textContent.replace(/\\s+/g, ' ').trim())`);
  return [
    t('Lag: History lists the real authors and ops, filters by author and kind, and ends', async ({ page, shim, stack, seeded }) => {
      seeded.bravo.submit(seeded.ents[1], 'entity.transform', { position: [130, 100, 0] });
      await until('the server has the extra op', () => opsOf(stack, seeded.sid).length >= 4, END_MS);
      const n0 = shim.mark();
      await openHistory(page); await mark(page);
      const ops = opsOf(stack, seeded.sid);
      const authors = new Set(ops.map((o) => o.clientId));
      const chips = await page.eval(`Array.from(document.querySelectorAll('[data-act="local:hist-author"]')).map((b) => ({ txt: b.getAttribute('title') || '', pc: b.getAttribute('style') || '' }))`);
      need(chips.length === authors.size, 'the page shows ' + chips.length + ' author chips, the log has ' + authors.size + ' authors: ' + JSON.stringify(chips));
      need(chips.every((c) => /--pc:#[0-9a-f]{6}/.test(c.pc)), 'an author chip has no colour: ' + JSON.stringify(chips));
      const rows = await rowsText(page);
      need(rows.length === ops.length, 'the timeline has ' + rows.length + ' rows, the log ' + ops.length);
      need(shim.sent.some((m) => m.kind === 'ui.query' && m.view === 'history'), 'no history ui.query was sent');
      // filter by the first chip: only that author remains
      const nm = chips[0].txt.replace(/^.* of /, '');
      await clickSel(page, '[data-act="local:hist-author"]');
      const onlyHim = await rowsText(page);
      need(onlyHim.length > 0 && onlyHim.length < rows.length, 'author filter: ' + onlyHim.length + ' of ' + rows.length + ' rows');
      need(onlyHim.every((r) => r.includes(nm)), 'author filter kept a row of someone else: ' + JSON.stringify(onlyHim));
      // kind filter: unpress the author, then show the creations only
      await clickSel(page, '[data-act="local:hist-author"][aria-pressed="true"]');
      await clickSel(page, '[data-act="local:hist-kind-create"]');
      const made = await rowsText(page);
      need(made.length === ops.filter((o) => o.type === 'entity.create').length, 'the Created filter shows ' + made.length + ' rows');
      need(made.every((r) => /Added/.test(r)), 'the Added filter kept a row that is not a creation');
      await until('idle', () => idle(page), END_MS);
      need(await kept(page), 'the page was reloaded');
      noReconnect(shim, n0, 'history');
    }),
    t('Lag: History object lookup from the Eden selection shows who changed it, and says so when there is nothing', async ({ page, shim, stack, seeded }) => {
      await openHistory(page);
      const target = seeded.ents[0];
      const expect = opsOf(stack, seeded.sid).filter((o) => o.entityId === target);
      need(expect.length >= 2, 'the seed has no history for the entity');
      // nothing selected: the call is read-only, answers, and the page says so (no entity query is sent)
      shim.selection = [];
      await clickSel(page, '[data-act="local:hist-obj"]');
      await have(page, '[data-act="call:selection"]');
      await clickSel(page, '[data-act="call:selection"]');
      await until('the empty selection is explained', async () => /Nothing is selected/.test(await textOf(page)), END_MS);
      await until('idle', () => idle(page), END_MS);
      need(shim.sent.filter((m) => m.kind === 'ui.query' && m.params && m.params.entityId).length === 0, 'an empty selection still queried an entity');
      // one selected object: its changes arrive, newest first, with the author of each
      shim.selection = [target];
      await clickSel(page, '[data-act="call:selection"]');
      await have(page, '#hist-entity li');
      await until('idle', () => idle(page), END_MS);
      const rows = await page.eval(`Array.from(document.querySelectorAll('#hist-entity li')).map((li) => li.textContent.replace(/\\s+/g, ' ').trim())`);
      need(rows.length === expect.length, 'the object history has ' + rows.length + ' rows, the log ' + expect.length);
      need(rows[0].includes('#' + expect[expect.length - 1].revision), 'the newest change is not first: ' + rows[0]);
      need(/Bravo/.test(rows[0]) && /Moved/.test(rows[0]), 'the last change of the object was Bravo moving it: ' + rows[0]);
      need(shim.log.some((c) => c.name === 'selection'), 'no selection CALL');
      // an id the server never saw is an empty history, not an error
      await setField(page, '#f-hent', 'ent_never_seen');
      await clickSel(page, '[data-act="local:hist-lookup"]');
      await until('the unknown object is explained', async () => /No recorded change for ent_never_seen/.test(await textOf(page)), END_MS);
      await until('idle', () => idle(page), END_MS);
      // a malformed id never leaves the page
      const sent0 = shim.sent.length;
      await setField(page, '#f-hent', 'bad id"');
      await clickSel(page, '[data-act="local:hist-lookup"]');
      await until('the bad id is refused', async () => /not an object id/.test(await textOf(page)), END_MS);
      need(shim.sent.length === sent0, 'a malformed object id was sent to the server');
    }),
    t('Lag: History refused by an old server falls back to the feed instead of sticking', async ({ page, shim }) => {
      shim.rewrite = (m) => (m.kind === 'ui.query' && m.view === 'history' ? Object.assign({}, m, { view: 'nonsense' }) : m);
      try {
        await loadPanel(page, 'git');
        await until('the fallback notice', async () => /too old for History/.test(await page.eval(`document.getElementById('toasts').innerText`)), END_MS);
        await have(page, '#hist-list li');
        need((await page.eval(`document.querySelectorAll('[data-act="local:hist-author"]').length`)) === 0, 'the feed fallback shows author chips it cannot know');
        await until('idle', () => idle(page), END_MS);
      } finally { shim.rewrite = null; }
    })
  ];
}
