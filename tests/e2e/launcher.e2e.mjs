// Launcher screens for ui.e2e.mjs: the scopes swept control by control, and the
// named flows that assert the SERVER (or the launcher's own state) changed.
import path from 'node:path';
import fs from 'node:fs';

const VIEWS = ['play', 'sessions', 'console', 'mods', 'setup', 'logs', 'docs', 'about'];

export function launcherScopes({ stack, page, ensure }) {
  const load = async (view) => {
    await ensure();
    await resetLauncher(stack);
    await page.goto(stack.launcherUrl + '/');
    for (let i = 0; i < 60; i += 1) {
      const ready = await page.eval(`!!document.querySelector('#tab-play') && document.readyState === 'complete'`).catch(() => false);
      if (ready) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    if (view && view !== 'chrome') {
      await page.eval(`document.querySelector('#tab-${view}').click()`);
    }
    // Let the first poll of this view land before the control is clicked.
    await new Promise((r) => setTimeout(r, 500));
  };
  const scopes = [{ name: 'chrome', roots: ['.rail', '.ticker'], enter: () => load('chrome') }];
  for (const v of VIEWS) {
    scopes.push({
      name: v,
      roots: ['#view-' + v],
      enter: () => load(v),
      // The "Uninstall" and "Install" buttons are clicked: the launcher was built
      // against a throw-away Arma folder, and confirm() is answered "cancel" by the probe.
      skip: () => null,
      // "Host (LAN)" asks the launcher to start a LAN server; spawn is a recorder
      // here, so that server never exists and the launcher answers 502 to the
      // calls it would proxy. That is its documented answer, not a broken control.
      tolerate: (d) => /^502 (POST \/api\/settings|GET \/api\/sessions)/.test(d),
      // The docs view is a list of ~60 near-identical entries (every heading of
      // every document). Sweeping each costs a page load; four samples are swept
      // and the flow 'every docs entry opens its document' clicks them all.
      // The Mods view lists every mod of the machine (dozens of identical rows):
      // three rows are swept, the flows toggle and enable/disable all of them.
      dedupe: v === 'mods' ? (c) => {
        const row = /^input:checkbox#\|on\|(\d+)$/.exec(c.key);
        return row ? 'mods::row' + Math.min(Number(row[1]), 4) : 'mods::' + c.key;
      } : v === 'docs' ? (c) => ((c.tag === 'button' || c.tag === 'a') && !c.id ? 'docs::entry' + (c.label.length % 4) : 'docs::' + c.key) : undefined
    });
  }
  return scopes;
}

const post = async (stack, route, body) => {
  const page = await fetch(stack.launcherUrl + '/');
  const html = await page.text();
  const m = /<meta name="eem-csrf" content="([0-9a-f]+)"/.exec(html);
  const r = await fetch(stack.launcherUrl + route, { method: 'POST', headers: { 'content-type': 'application/json', 'x-eem-csrf': m ? m[1] : '' }, body: JSON.stringify(body || {}) });
  return { status: r.status, json: await r.json().catch(() => null) };
};

/** The sweep clicks the network-mode buttons, and the launcher persists them: put it back to the default (local). */
export async function resetLauncher(stack) {
  try {
    const cur = await (await fetch(stack.launcherUrl + '/api/settings')).json();
    if (cur && cur.netMode && cur.netMode !== 'local') await post(stack, '/api/settings', { netMode: 'local' });
  } catch (_) { /* the launcher is gone: the flow will say so */ }
}

const need = (cond, msg) => { if (!cond) throw new Error(msg); };

/** [name, async (ctx) => void] - throw to fail. */
export const launcherFlows = [
  ['every tab switches the visible view', async ({ page, stack }) => {
    await page.goto(stack.launcherUrl + '/');
    await new Promise((r) => setTimeout(r, 600));
    for (const v of ['sessions', 'console', 'mods', 'setup', 'logs', 'docs', 'about', 'play']) {
      const pick = await page.eval(`(() => { const t = document.querySelector('#tab-${v}'); const b = t.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
      await page.clickAt(pick.x, pick.y);
      await new Promise((r) => setTimeout(r, 250));
      const vis = await page.eval(`Array.from(document.querySelectorAll('.view')).filter((s) => !s.hidden).map((s) => s.id)`);
      need(vis.length === 1 && vis[0] === 'view-' + v, `tab ${v}: visible views are ${JSON.stringify(vis)}`);
    }
  }],

  ['every docs entry opens its document', async ({ page, stack, sleep }) => {
    await page.goto(stack.launcherUrl + '/');
    await sleep(600);
    await page.eval(`document.querySelector('#tab-docs').click()`);
    await sleep(800);
    const n = await page.eval(`document.querySelectorAll('#docList > li button, #docList > li a, #docList button').length`);
    need(n >= 3, 'the docs list has ' + n + ' entries');
    let last = await page.eval(`document.querySelector('#docBody').innerText.slice(0, 200)`);
    let changed = 0;
    for (let i = 0; i < n; i += 1) {
      await page.eval(`document.querySelectorAll('#docList > li button, #docList > li a, #docList button')[${i}].click()`);
      await sleep(350);
      const now = await page.eval(`document.querySelector('#docBody').innerText.slice(0, 200)`);
      need(now.trim().length > 20, 'docs entry ' + i + ' rendered an empty document');
      if (now !== last) changed += 1;
      last = now;
    }
    need(changed >= Math.min(3, n - 1), 'clicking through ' + n + ' docs entries changed the document only ' + changed + ' time(s)');
  }],

  ['language button switches the UI language', async ({ page, stack }) => {
    await page.goto(stack.launcherUrl + '/');
    await new Promise((r) => setTimeout(r, 600));
    const before = await page.eval(`document.querySelector('#tab-play').textContent.trim() + '|' + document.documentElement.lang`);
    const p = await page.eval(`(() => { const b = document.querySelector('#btnLang').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
    await page.clickAt(p.x, p.y);
    // The click reloads the page: an evaluate issued mid-navigation never answers, so retry briefly.
    let after = before;
    for (let i = 0; i < 40 && after === before; i += 1) {
      await new Promise((r) => setTimeout(r, 250));
      after = await Promise.race([page.eval(`document.querySelector('#tab-play').textContent.trim() + '|' + document.documentElement.lang`), new Promise((r) => setTimeout(() => r(before), 1500))]).catch(() => before);
    }
    need(before !== after, `language did not change: ${before} -> ${after}`);
  }],

  ['host form creates a session on the server', async ({ page, stack, sleep }) => {
    await page.goto(stack.launcherUrl + '/');
    await sleep(600);
    // The host form is a card on Play now: touching it makes Host the mode of the one big button.
    await page.eval(`document.querySelector('#modeHost').click()`);
    await sleep(400);
    const setVal = (sel, v) => page.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await setVal('#hostTitle', 'E2E hosted room');
    await page.eval(`document.querySelector('.seg__b[data-visibility="private"]').click()`);
    await setVal('#hostMax', '5');
    await setVal('#hostPassword', 'pw-e2e');
    await page.eval(`(() => { const c = document.querySelector('#hostLaunch'); if (c && c.checked) c.click(); })()`);
    const before = stack.spawned.length;
    const p = await page.eval(`(() => { const e = document.querySelector('#btnPlay'); e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
    await page.clickAt(p.x, p.y);
    let found = null;
    for (let i = 0; i < 100 && !found; i += 1) {
      await sleep(100);
      for (const s of stack.server.sessions.sessions.values()) {
        const st = s.settings || {};
        if ((st.title || s.title) === 'E2E hosted room') found = s;
      }
    }
    need(found, 'no session titled "E2E hosted room" reached the server; page status: ' + await page.eval(`(document.querySelector('#hostStatus')||{}).textContent + ' / ' + (document.querySelector('#playStatus')||{}).textContent`));
    const st = found.settings || {};
    need(st.maxPlayers === 5 || found.maxPlayers === 5, 'maxPlayers 5 was not applied: ' + JSON.stringify({ a: st.maxPlayers, b: found.maxPlayers }));
    need(st.visibility === 'private' || found.visibility === 'private', 'visibility private was not applied');
    need(stack.spawned.length === before, 'Arma was launched although "then launch Arma" was unchecked');
  }],

  ['Play button stays in view on small windows (1024x768, 960x600, FR, first-run and launch cards shown)', async ({ page, stack, sleep }) => {
    // The reported bug: at 1024x768 the Play button sat below the fold. The worst case is forced: French
    // (longer strings) and both optional cards of the Play view shown. No scrolling is done before measuring.
    const sizes = [[1024, 768], [960, 600], [1280, 700]];
    try {
      for (const [w, h] of sizes) {
        await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
        await page.goto(stack.launcherUrl + '/');
        await page.eval(`(() => { try { localStorage.setItem('eem.lang', 'fr'); } catch (_) {} })()`);
        await page.goto(stack.launcherUrl + '/');
        await sleep(800);
        await page.eval(`(() => { document.querySelector('#tab-play').click(); for (const id of ['firstRun', 'launchCard']) { const e = document.getElementById(id); if (e) e.hidden = false; } const s = document.querySelector('#playSub'); if (s && document.querySelector('#btnPlay').dataset.mode === 'solo') s.textContent = '-mod=' + 'c:\\\\program files (x86)\\\\steam\\\\steamapps\\\\workshop\\\\content\\\\107410\\\\1537745369;'.repeat(60); window.scrollTo(0, 0); })()`);
        // ^ the worst case seen in a real run: every Workshop mod enabled, the -mod= line under the button is ~5000 characters.
        await sleep(300);
        const m = await page.eval(`(() => { const b = document.querySelector('#btnPlay'); const r = b.getBoundingClientRect(); const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); const act = b.closest('.go__act'); const cs = act ? getComputedStyle(act) : null; return { lang: document.documentElement.lang, top: r.top, bottom: r.bottom, w: r.width, vh: window.innerHeight, vw: window.innerWidth, hit: !!at && (at === b || b.contains(at)), why: { mq: matchMedia('(max-width:1180px),(max-height:820px)').matches, pos: cs && cs.position, act: act && [Math.round(act.getBoundingClientRect().top), Math.round(act.getBoundingClientRect().bottom)], text: b.innerText.replace(/\\s+/g, ' ').slice(0, 120), view: (document.querySelector('.table') || {}).dataset } }; })()`);
        need(m.lang === 'fr', 'the page is not in French: ' + m.lang);
        need(m.w > 0 && m.top >= 0 && m.bottom <= m.vh, `${w}x${h}: #btnPlay is not fully in view (top ${Math.round(m.top)}, bottom ${Math.round(m.bottom)}, viewport ${m.vw}x${m.vh}; ${JSON.stringify(m.why)})`);
        need(m.hit, `${w}x${h}: #btnPlay is in view but covered by another element`);
      }
    } finally {
      await page.eval(`(() => { try { localStorage.removeItem('eem.lang'); } catch (_) {} })()`).catch(() => null);
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }).catch(() => null);
    }
  }],

  ['Play launches Arma with the EEM mod line (recorded, never really spawned)', async ({ page, stack, sleep }) => {
    await page.goto(stack.launcherUrl + '/');
    await sleep(700);
    const before = stack.spawned.length;
    const p = await page.eval(`(() => { const e = document.querySelector('#btnPlay'); e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
    await page.clickAt(p.x, p.y);
    // With EEM not installed in the throw-away Arma folder the big button installs first, then starts the game.
    for (let i = 0; i < 100 && stack.spawned.length === before; i += 1) await sleep(100);
    need(stack.spawned.length > before, 'Play spawned nothing; status: ' + await page.eval(`(document.querySelector('#playStatus')||{}).textContent`));
    const last = stack.spawned[stack.spawned.length - 1];
    need(/-mod=.*@EEM/i.test(JSON.stringify(last.args)), 'the launch line has no -mod=@EEM: ' + JSON.stringify(last.args));
  }],

  ['mods: "disable all" reaches the launcher and the -mod= line', async ({ page, stack, sleep, until }) => {
    await page.goto(stack.launcherUrl + '/');
    await sleep(600);
    await page.eval(`document.querySelector('#tab-mods').click()`);
    await sleep(900);
    const rows = await page.eval(`document.querySelectorAll('#view-mods input[type=checkbox]').length`);
    need(rows > 0, 'the Mods view lists no mod although the fake Arma folder has three');
    const p = await page.eval(`(() => { const e = document.querySelector('#btnModsAll'); e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
    await page.clickAt(p.x, p.y);
    const readLine = () => page.eval(`document.querySelector('#tkArg') ? document.querySelector('#tkArg').textContent : ''`);
    await until('the enabled mods on the -mod= line', async () => /CBA_A3/i.test(await readLine()), 5000).catch(() => null);
    const line = await readLine();
    need(/CBA_A3/i.test(line), '"enable all" did not put the fake mods in the -mod= line: ' + line);
    const q = await page.eval(`(() => { const e = document.querySelector('#btnModsNone'); e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
    await page.clickAt(q.x, q.y);
    await until('the mods off the -mod= line', async () => !/CBA_A3/i.test(await readLine()), 5000).catch(() => null);
    const line2 = await readLine();
    need(!/CBA_A3/i.test(line2), '"disable all" left CBA_A3 in the -mod= line: ' + line2);
  }],

  ['mods: one line per row from 1024 px to ultra-wide, EEM once as a fixed row, duplicates folded', async ({ page, stack, sleep, until }) => {
    try {
      await page.goto(stack.launcherUrl + '/');
      await sleep(600);
      await page.eval(`document.querySelector('#tab-mods').click()`);
      await sleep(900);
      const p = await page.eval(`(() => { const e = document.querySelector('#btnModsAll'); e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
      await page.clickAt(p.x, p.y);
      const readLine = () => page.eval(`document.querySelector('#tkArg') ? document.querySelector('#tkArg').textContent : ''`);
      await until('the enabled mods on the -mod= line', async () => /CBA_A3/i.test(await readLine()), 5000).catch(() => null);
      const line = (await readLine()).replace(/^.*-mod=/, '').split(';');
      need(line.filter((x) => /eem/i.test(x)).length === 1, 'EEM is not exactly once on the -mod= line: ' + line.join(';'));
      need(line.filter((x) => /cba/i.test(x)).length === 1, 'CBA is not exactly once on the -mod= line: ' + line.join(';'));
      for (const [w, h] of [[1024, 768], [1920, 1000], [3440, 1300]]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
        await sleep(400);
        const r = await page.eval(`(() => {
          const rows = [...document.querySelectorAll('#modList .mod, #modListOff .mod')];
          const bad = [];
          for (const row of rows) {
            const rb = row.getBoundingClientRect();
            if (rb.height > 60) bad.push((row.textContent || '').slice(0, 40) + ' h=' + Math.round(rb.height));
            for (const c of row.children) {
              const cb = c.getBoundingClientRect();
              if (cb.width && (cb.top < rb.top - 1 || cb.bottom > rb.bottom + 1 || cb.right > rb.right + 1)) bad.push((row.textContent || '').slice(0, 40) + ' child ' + c.className);
            }
          }
          const first = document.querySelector('#modList').firstElementChild;
          const names = rows.map((x) => (x.querySelector('.mod__name') || {}).textContent || '');
          return { n: rows.length, bad, fixed: document.querySelectorAll('.mod--fixed').length, firstFixed: !!(first && first.classList.contains('mod--fixed')),
            eemRows: names.filter((x) => /eem/i.test(x)).length, cba: names.filter((x) => /cba/i.test(x)).length,
            copies: [...document.querySelectorAll('.mod__tag--copies')].map((x) => x.textContent) };
        })()`);
        need(r.n > 0, w + 'px: no mod rows');
        need(!r.bad.length, w + 'px: a row wraps or overflows: ' + r.bad.slice(0, 4).join(' | '));
        need(r.fixed === 1 && r.firstFixed, w + 'px: EEM is not one fixed first row: ' + JSON.stringify(r));
        need(r.eemRows === 1, w + 'px: EEM listed ' + r.eemRows + ' times: ' + JSON.stringify(r));
        need(r.cba === 1 && r.copies.some((x) => /2/.test(x)), w + 'px: the two CBA copies are not one row with "2 copies": ' + JSON.stringify(r));
      }
    } finally {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }).catch(() => null);
      const q = await page.eval(`(() => { const e = document.querySelector('#btnModsNone'); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`).catch(() => null);
      if (q) await page.clickAt(q.x, q.y).catch(() => null);
      await sleep(500);
    }
  }],

  ['console: choosing a session shows its branches from the server', async ({ page, stack, seeded, sleep }) => {
    await page.goto(stack.launcherUrl + '/');
    await sleep(600);
    await page.eval(`document.querySelector('#tab-console').click()`);
    await sleep(500);
    await page.eval(`(() => { const s = document.querySelector('#gitSession'); const o = Array.from(s.options).find((x) => x.value === ${JSON.stringify(seeded.sid)}); if (!o) throw new Error('seeded session not offered: ' + Array.from(s.options).map((x) => x.value).join(',')); s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(600);
    // Without the admin token the console reads a session with its JOIN CODE
    // (the lobby list never publishes it): the user types it.
    const code = stack.server.sessions.get(seeded.sid).code;
    await page.eval(`(() => { const e = document.querySelector('#conCode'); e.value = ${JSON.stringify(code)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(1800);
    const txt = await page.eval(`document.querySelector('#view-console').innerText`);
    need(/feature-x/.test(txt), 'the branch created on the server ("feature-x") is not on screen; console shows: ' + txt.replace(/\s+/g, ' ').slice(0, 300) + ' | server branches: ' + JSON.stringify([...(((stack.server.sessions.get(seeded.sid) || {}).branches) || new Map()).keys()]));
    need(/baseline/.test(txt), 'the snapshot created on the server ("baseline") is not on screen');
  }],
];
