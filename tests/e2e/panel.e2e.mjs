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
const NAV = ['status', 'sessions', 'git', 'snapshots', 'activity', 'people', 'content', 'you', 'docs', 'about'];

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
  if (view) await page.eval(`(() => { const t = document.querySelector('[role=tab][data-view="${view}"]'); if (t) t.click(); })()`);
  await sleep(600);
}

export async function panelScopes({ stack, page, seeded }) {
  const shim = new SqfShim({ serverPort: stack.serverPort, serverUrl: stack.serverUrl, sessions: stack.server.sessions });
  await shim.attach(page);
  const plan = [
    ['offline', ['status', 'you', 'docs', 'about']],
    ['lobby', ['status', 'sessions', 'people', 'you']],
    ['session', NAV.filter((v) => v !== 'docs' && v !== 'about')]
  ];
  // The rail and the header exist in every view: they are swept once.
  const shared = (c) => c.role === 'tab' || /#(refresh|closeBtn|escBtn)\|/.test(c.key);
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

async function clickSel(page, sel) {
  const p = await page.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
  need(p, 'no element for ' + sel);
  await page.clickAt(p.x, p.y);
}
async function setField(page, sel, v) {
  await page.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('no field ${sel}'); e.focus(); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
}
const textOf = (page) => page.eval('document.body.innerText');

/** [name, async (ctx) => void] */
export const panelFlows = [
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
    await loadPanel(page, 'snapshots');
    const s = stack.server.sessions.get(seeded.sid);
    const count = () => (s.snapshots ? (s.snapshots.length !== undefined ? s.snapshots.length : s.snapshots.size) : 0);
    const before = count();
    await clickSel(page, '[data-act="call:snapshot.save"]');
    for (let i = 0; i < 40 && count() <= before; i += 1) await sleep(100);
    need(count() > before, 'the server snapshot count stayed at ' + before);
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
  ...lagFlows()
];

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
const rowOf = (text) => `Array.from(document.querySelectorAll('table tr')).find((r) => r.textContent.includes(${JSON.stringify(text)}))`;
const have = (page, sel) => until('the view shows ' + sel, () => page.eval(`!!document.querySelector(${JSON.stringify(sel)})`), END_MS);
const rid = () => Math.random().toString(16).slice(2, 6);

function lagFlows() {
  const t = (name, fn) => [name, async (ctx) => { await prepare(ctx.shim, 'session', ctx.seeded.sid); return lagged(ctx.shim, () => fn(ctx)); }];
  const dump = async (page) => String(await textOf(page)).replace(/\s+/g, ' ').slice(0, 400);
  return [
    t('Lag: creating a branch ends and the new branch is listed without reconnecting', async ({ page, shim }) => {
      await loadPanel(page, 'git'); await mark(page);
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
      await loadPanel(page, 'snapshots'); await mark(page);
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
    t('Lag: the snapshot list button ends', async ({ page, shim }) => {
      await loadPanel(page, 'snapshots');
      await have(page, '[data-act="call:snapshot.list"]');
      await clickSel(page, '[data-act="call:snapshot.list"]');
      await until('nothing is busy or loading', () => idle(page), END_MS);
      need(shim.log.some((c) => c.name === 'snapshot.list'), 'no snapshot.list CALL');
    }),
    t('Lag: a snapshot diff ends with its result, not with "pending"', async ({ page }) => {
      await loadPanel(page, 'snapshots');
      await until('a Diff button', () => page.eval(`!!document.querySelector('[data-act="call:snapshot.diff"]')`), END_MS);
      await clickSel(page, '[data-act="call:snapshot.diff"]');
      await until('the diff report is final, not "Comparing..."', () => page.eval(`(() => { const r = document.querySelector('.report'); return !!r && !/Comparing|Comparaison/.test(r.textContent) && r.textContent.trim().length > 0; })()`), END_MS)
        .catch(async (e) => { throw new Error(e.message + '; report: ' + await page.eval(`(document.querySelector('.report') || {}).textContent || '(none)'`)); });
      const txt = await page.eval(`document.querySelector('.report').textContent`);
      need(!/pending/i.test(txt), 'diff report shows "pending": ' + txt.slice(0, 200));
    }),
    t('Lag: a merge ends with the server verdict', async ({ page, shim }) => {
      await loadPanel(page, 'git');
      const src = 'lag-m-' + rid();
      await have(page, '#f-bname');
      await setField(page, '#f-bname', src);
      await clickSel(page, '[data-act="call:branch.create"]');
      await until('the source branch is listed', () => page.eval(`!!(${rowOf(src)})`), END_MS);
      await until('idle', () => idle(page), END_MS);
      await page.eval(`(() => { const s = document.querySelector('#f-mfrom'); s.value = ${JSON.stringify(src)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await clickSel(page, '[data-act="confirm:branch.merge"]');
      await clickSel(page, '[data-act="local:dlg-ok"]');
      await until('the merge report is final (merged or refused), not "Merging..."', () => page.eval(`(() => { const r = Array.from(document.querySelectorAll('.report')).pop(); return !!r && !/Merging|Fusion de/.test(r.textContent) && r.textContent.trim().length > 0; })()`), END_MS)
        .catch(async (e) => { throw new Error(e.message + '; page: ' + await dump(page) + ' errors: ' + shim.serverErrors.join('|')); });
      await until('nothing is busy', () => idle(page), END_MS);
    }),
    t('Lag: switching to a branch and deleting it update the table', async ({ page }) => {
      await loadPanel(page, 'git');
      const name = 'lag-w-' + rid();
      await have(page, '#f-bname');
      await setField(page, '#f-bname', name);
      await clickSel(page, '[data-act="call:branch.create"]');
      await until('the branch is listed', () => page.eval(`!!(${rowOf(name)})`), END_MS);
      await until('idle', () => idle(page), END_MS);
      const tag = (who, act) => page.eval(`(() => { document.querySelectorAll('[data-e2e-x]').forEach((e) => e.removeAttribute('data-e2e-x')); const r = ${rowOf(who)}; const b = r && r.querySelector('[data-act="${act}"]'); if (!b) return false; b.setAttribute('data-e2e-x', '1'); return true; })()`);
      const isHere = (who) => page.eval(`(() => { const r = ${rowOf(who)}; return !!r && r.classList.contains('here'); })()`);
      await until('Switch button', () => tag(name, 'confirm:branch.switch'), END_MS);
      await clickSel(page, '[data-e2e-x]');
      await clickSel(page, '[data-act="local:dlg-ok"]');
      await until('the row of ' + name + ' is the current one', () => isHere(name), END_MS);
      await until('idle', () => idle(page), END_MS);
      await until('Switch button on main', () => tag('main', 'confirm:branch.switch'), END_MS);
      await clickSel(page, '[data-e2e-x]');
      await clickSel(page, '[data-act="local:dlg-ok"]');
      await until('main is current again', () => isHere('main'), END_MS);
      await until('Delete button', () => tag(name, 'confirm:branch.delete'), END_MS);
      await clickSel(page, '[data-e2e-x]');
      await clickSel(page, '[data-act="local:dlg-ok"]');
      await until('the branch row is gone', () => page.eval(`!(${rowOf(name)})`), END_MS);
      await until('idle', () => idle(page), END_MS);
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
      await have(page, '[data-act="call:lobby.leave"]');
      await clickSel(page, '[data-act="call:lobby.leave"]');
      await until('the room is left and the page shows it', () => page.eval(`!document.querySelector('[data-act="call:lobby.leave"]')`), END_MS);
      await until('idle', () => idle(page), END_MS);
      need(!shim.state.sessionId, 'still in a session');
    })
  ];
}
