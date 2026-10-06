// Effect probe + control sweep.
//
// The question this answers, for every visible control of a page: "if a user
// clicks it, does ANYTHING observable happen?" A control that renders and does
// nothing (the "Close button that does nothing" class of bug, AGENTS 4.11) is
// DEAD, and the run fails.
//
// What counts as an effect (all recorded inside the page by an injected probe,
// plus the node-side hooks a scope provides):
//   req      a fetch / XHR was started (with the response status, so a 5xx is a
//            finding of its own)
//   call     (panel) an A3API.SendAlert CALL frame reached the SQF shim
//   dom      the DOM changed in a way that is NOT idle background churn (a quiet
//            period is measured per scope first and its mutations are ignored)
//   dialog   alert / confirm / prompt / <dialog> / file chooser
//   nav      an anchor was followed, window.open was called, the hash changed
//   clip     the clipboard was written
//   storage  localStorage was written
//   state    a checkbox / radio / select changed its own state
//
// Every control is clicked in a FRESH page load so that one control's effect
// (a modal left open, a session closed) cannot hide another control's failure.
// Controls that appear as a RESULT of a click (a dialog's buttons) are found by
// diffing the listing and are clicked too, replaying the parent click first.
import { Page } from './cdp.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STEP_MS = Number(process.env.EEM_E2E_STEP_MS) || 30000;

/** Injected before any page script runs. */
export const PROBE_SOURCE = `(() => {
  if (window.__probe) return;
  const P = window.__probe = { ev: [], err: [] };
  const rec = (k, d) => { try { P.ev.push({ k, d: String(d).slice(0, 200), t: performance.now() }); } catch (_) {} };
  P.rec = rec;
  const sel = (n) => {
    if (!n) return '?';
    if (n.nodeType === 3) n = n.parentNode;
    if (!n || !n.tagName) return '?';
    let s = n.tagName.toLowerCase();
    if (n.id) s += '#' + n.id;
    else if (n.className && typeof n.className === 'string') s += '.' + n.className.trim().split(/\\s+/).slice(0, 2).join('.');
    return s;
  };
  const of = window.fetch;
  window.fetch = function (u, o) {
    const m = ((o && o.method) || (u && u.method) || 'GET').toUpperCase();
    const url = typeof u === 'string' ? u : (u && u.url) || String(u);
    rec('req', m + ' ' + url);
    const p = of.apply(this, arguments);
    p.then((r) => rec('res', r.status + ' ' + m + ' ' + url), (e) => rec('res', 'FAIL ' + m + ' ' + url + ' ' + e));
    return p;
  };
  const xo = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, u) { rec('req', String(m).toUpperCase() + ' ' + u); return xo.apply(this, arguments); };
  window.open = function (u) { rec('nav', 'window.open ' + u); return null; };
  window.alert = function (m) { rec('dialog', 'alert ' + m); };
  window.confirm = function (m) { rec('dialog', 'confirm ' + m); return false; };
  window.prompt = function (m) { rec('dialog', 'prompt ' + m); return null; };
  if (window.HTMLDialogElement) {
    const sm = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function () { rec('dialog', 'showModal ' + sel(this)); return sm.apply(this, arguments); };
  }
  try {
    if (navigator.clipboard) navigator.clipboard.writeText = function (s) { rec('clip', s); return Promise.resolve(); };
  } catch (_) {}
  const ec = document.execCommand ? document.execCommand.bind(document) : null;
  document.execCommand = function (c) { if (c === 'copy') rec('clip', 'execCommand'); return ec ? ec.apply(document, arguments) : false; };
  try {
    const si = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k) { rec('storage', k); return si.apply(this, arguments); };
  } catch (_) {}
  window.addEventListener('hashchange', () => rec('nav', 'hash ' + location.hash));
  window.addEventListener('error', (e) => { P.err.push('error: ' + e.message); });
  window.addEventListener('unhandledrejection', (e) => { P.err.push('rejection: ' + (e.reason && e.reason.message || e.reason)); });
  document.addEventListener('click', (e) => {
    const a = e.target && e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    const href = a.getAttribute('href') || '';
    rec('nav', 'anchor ' + a.href + (a.hasAttribute('download') ? ' [download]' : ''));
    // A followed link would unload the page under the probe: record it, do not follow it.
    if (href.charAt(0) !== '#') e.preventDefault();
  }, true);
  document.addEventListener('focusin', (e) => rec('focus', sel(e.target)), true);
  document.addEventListener('change', (e) => rec('state', 'change ' + sel(e.target)), true);
  const start = () => {
    new MutationObserver((rs) => {
      for (const r of rs) {
        if (r.type === 'attributes' && r.attributeName === 'data-e2e') continue;
        rec('dom', r.type + ' ' + sel(r.target) + (r.attributeName ? ' @' + r.attributeName : ''));
      }
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  };
  if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded', start);

  // ---- listing --------------------------------------------------------------
  const SEL = 'button, a[href], input, select, textarea, summary, [role=button], [role=tab], [role=radio], [role=switch], [role=checkbox], [role=menuitem], [onclick], [data-act]';
  const describe = (el) => {
    let t = el.getAttribute('aria-label') || el.getAttribute('title') || '';
    if (!t) t = (el.textContent || '').replace(/\\s+/g, ' ').trim();
    if (!t) t = el.value || el.getAttribute('placeholder') || '';
    return String(t).slice(0, 40);
  };
  window.__eemList = (roots) => {
    const els = [];
    const seen = new Set();
    for (const rs of roots) for (const r of document.querySelectorAll(rs)) {
      for (const el of [r].concat(Array.from(r.querySelectorAll(SEL)))) {
        if (!el.matches || !el.matches(SEL) || seen.has(el)) continue;
        seen.add(el);
        els.push(el);
      }
    }
    const counts = {};
    const out = [];
    const list = [];
    for (const el of els) {
      if (el.type === 'hidden') continue;
      const cs = getComputedStyle(el);
      const b = el.getBoundingClientRect();
      if (cs.visibility === 'hidden' || cs.display === 'none' || b.width < 1 || b.height < 1) continue;
      if (el.closest('[hidden], [aria-hidden="true"], [inert]')) continue;
      // Inside a closed <details> only its <summary> is reachable: the rest
      // appears (as children of the summary click) once a person opens it.
      const dt = el.closest('details:not([open])');
      if (dt && !(el.tagName === 'SUMMARY' && el.parentElement === dt)) continue;
      const base = el.tagName.toLowerCase() + (el.type && el.tagName === 'INPUT' ? ':' + el.type : '') + '#' + (el.id || '') + '|' + describe(el);
      counts[base] = (counts[base] || 0) + 1;
      const key = base + '|' + counts[base];
      const selected = el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-checked') === 'true' ||
        el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-current') === 'true' || el.getAttribute('aria-current') === 'page';
      out.push({
        key, tag: el.tagName.toLowerCase(), type: el.type || '', id: el.id || '', role: el.getAttribute('role') || '',
        label: describe(el), dataAct: el.getAttribute('data-act') || '', disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true', selected,
        href: el.tagName === 'A' ? el.href : '', download: el.hasAttribute('download')
      });
      list.push(el);
    }
    window.__eemLast = list;
    return out;
  };
  window.__eemPick = (roots, key) => {
    const l = window.__eemList(roots);
    const i = l.findIndex((c) => c.key === key);
    if (i < 0) return null;
    const el = window.__eemLast[i];
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const b = el.getBoundingClientRect();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    const top = document.elementFromPoint(x, y);
    const hit = !!top && (top === el || el.contains(top) || top.contains(el) || (el.tagName === 'INPUT' && el.labels && Array.from(el.labels).some((lb) => lb.contains(top))));
    // Only ONE element is the target: a parent clicked during replay would
    // otherwise still carry the marker, and the effect would be read from it.
    for (const o of document.querySelectorAll('[data-e2e=target]')) o.removeAttribute('data-e2e');
    el.setAttribute('data-e2e', 'target');
    return { x, y, hit, desc: l[i], top: top ? top.tagName.toLowerCase() + '.' + String(top.className).slice(0, 40) : null };
  };
  window.__eemSiblings = (roots, key) => {
    const l = window.__eemList(roots);
    const i = l.findIndex((c) => c.key === key);
    if (i < 0) return [];
    const el = window.__eemLast[i];
    const p = el.parentElement;
    if (!p) return [];
    return l.map((c, j) => ({ c, el: window.__eemLast[j] })).filter((x) => x.el !== el && x.el.parentElement === p && x.el.tagName === el.tagName && !x.c.selected && !x.c.disabled).map((x) => x.c.key);
  };
})();`;

/** Attach probe + listeners to a page. Returns the per-page recorder. */
export async function armPage(page) {
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: PROBE_SOURCE });
  const node = { chooser: [], jsErrors: [] };
  page.on('Page.fileChooserOpened', (p) => { node.chooser.push(p); });
  // A native dialog (beforeunload, alert opened before the probe was injected)
  // blocks the renderer and with it every later CDP input: answer it, and say so.
  node.dialogs = [];
  page.on('Page.javascriptDialogOpening', (p) => {
    node.dialogs.push(p.type + ': ' + String(p.message).slice(0, 120));
    page.send('Page.handleJavaScriptDialog', { accept: p.type === 'beforeunload' }).catch(() => {});
  });
  page.on('Runtime.exceptionThrown', (p) => {
    const d = p.exceptionDetails;
    node.jsErrors.push((d.exception && (d.exception.description || d.exception.value)) || d.text);
  });
  page.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') node.jsErrors.push('console.error: ' + (p.args || []).map((a) => a.value || a.description || '').join(' ').slice(0, 300));
  });
  try { await page.send('Page.setInterceptFileChooserDialog', { enabled: true }); } catch (_) { /* older browsers: the click simply opens nothing in headless */ }
  return node;
}

const isTextLike = (c) => c.tag === 'textarea' || (c.tag === 'input' && ['text', 'search', 'password', 'number', 'email', 'url', 'tel', ''].includes(c.type));

/**
 * @typedef {object} Scope
 * @property {string} name
 * @property {string[]} roots                CSS selectors whose subtrees hold the controls
 * @property {(page: Page) => Promise<void>} enter   load the page and select this scope's view
 * @property {() => number} [mark]           node-side effect counter (e.g. SQF calls)
 * @property {(n: number) => string[]} [since]      node-side effects since mark
 * @property {(c: object) => string|null} [skip]  reason to skip a control, or null
 * @property {(c: object) => string} [dedupe]  identity for "already tested" (default: scope + key)
 * @property {(n: number) => string[]} [problems]  node-side errors since mark
 */

export async function sweep({ page, node, scopes, log, settleMs = 650, seenKeys = new Set(), only, maxDepth = 2 }) {
  const results = [];

  async function idleNoise(scope) {
    const n0 = await page.eval('window.__probe.ev.length');
    await sleep(1400);
    const evs = await page.eval(`window.__probe.ev.slice(${n0}).filter(e => e.k === 'dom').map(e => e.d)`);
    return new Set(evs);
  }

  async function listing(scope) {
    return page.eval(`window.__eemList(${JSON.stringify(scope.roots)})`);
  }

  /** Replays a chain of parent clicks (no assertion) inside a fresh page. */
  async function replay(scope, chain) {
    for (const step of chain) {
      const pick = await page.eval(`window.__eemPick(${JSON.stringify(scope.roots)}, ${JSON.stringify(step)})`);
      if (!pick) throw new Error('replay: parent control vanished: ' + step);
      await page.clickAt(pick.x, pick.y);
      // A parent click can change the app state (Retry connects, and the view
      // then redraws when the connection answers): let that finish before the
      // control under test is used, or its typed text is wiped by the redraw.
      await sleep(900);
    }
  }

  async function test(scope, ctl, chain, noise) {
    await scope.enter(page);
    await sleep(250);
    try { await replay(scope, chain); } catch (e) { return { status: 'SKIP', note: String(e.message) }; }
    // A selected radio / tab is a no-op by design: select a sibling first so the
    // click under test really changes something.
    let prelude = '';
    if (ctl.selected) {
      const sibs = await page.eval(`window.__eemSiblings(${JSON.stringify(scope.roots)}, ${JSON.stringify(ctl.key)})`);
      if (!sibs.length) return { status: 'SKIP', note: 'already-selected control with no sibling to switch away from' };
      const sp = await page.eval(`window.__eemPick(${JSON.stringify(scope.roots)}, ${JSON.stringify(sibs[0])})`);
      await page.clickAt(sp.x, sp.y);
      await sleep(350);
      prelude = ' (after selecting ' + sibs[0].split('|')[1] + ')';
    }
    const pick = await page.eval(`window.__eemPick(${JSON.stringify(scope.roots)}, ${JSON.stringify(ctl.key)})`);
    if (!pick) return { status: 'SKIP', note: 'control not present in a fresh page (state-dependent)' + prelude };
    const beforeKeys = await page.eval(`window.__eemList(${JSON.stringify(scope.roots)}).map((c) => c.key)`);
    const before = await page.eval('({ n: window.__probe.ev.length, t: performance.now(), l: location.href })');
    const m0 = scope.mark ? scope.mark() : 0;
    const jsE0 = node.jsErrors.length;
    const dlg0 = node.dialogs.length;
    const ch0 = node.chooser.length;
    let how = 'click';
    let typed = false;
    await page.eval('window.__eemMarker = 1');
    if (ctl.tag === 'select') {
      how = 'select next option';
      await page.eval(`(() => { const el = document.querySelector('[data-e2e=target]'); const n = el.options.length; if (n < 2) return; el.selectedIndex = (el.selectedIndex + 1) % n; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    } else if (isTextLike(ctl)) {
      how = 'type';
      typed = true;
      await page.clickAt(pick.x, pick.y);
      await page.typeText(ctl.type === 'number' ? '5' : 'e');
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    } else if (ctl.tag === 'input' && ctl.type === 'file') {
      how = 'file input';
    } else if (pick.hit) {
      await page.clickAt(pick.x, pick.y);
    } else {
      how = 'synthetic click (obscured by ' + pick.top + ')';
      await page.eval(`document.querySelector('[data-e2e=target]').click()`);
    }
    await sleep(settleMs);
    // A click that reloads the page (the language button) wipes the probe: that
    // is an effect, and the only one this recorder cannot see from inside.
    let reloaded = false;
    for (let i = 0; i < 40; i += 1) {
      try { reloaded = !(await page.eval('window.__eemMarker === 1')); break; } catch (_) { await sleep(100); }
    }
    if (reloaded) {
      await sleep(400);
      return { status: 'ok', how: how + prelude, effects: ['nav page reload'], errors: [], anchors: [], kids: [] };
    }
    const evs = await page.eval(`window.__probe.ev.slice(${before.n}).filter(e => e.t >= ${before.t})`);
    // The target node can be replaced by a redraw (the panel redraws a view when its
    // data arrives): fall back to the same id, then to the focused element.
    const after = await page.eval(`(() => { const t = document.querySelector('[data-e2e=target]') || (${JSON.stringify(ctl.id)} && document.getElementById(${JSON.stringify(ctl.id)})) || document.activeElement || {}; return { l: location.href, val: t.value, chk: t.checked }; })()`);
    const effects = [];
    const errors = [];
    let dom = 0;
    for (const e of evs) {
      if (e.k === 'dom') { if (!noise.has(e.d)) dom += 1; }
      else if (e.k === 'req') effects.push('req ' + e.d);
      else if (e.k === 'res') { effects.push('res ' + e.d); if (/^(FAIL|5\d\d) /.test(e.d) && !(scope.tolerate && scope.tolerate(e.d.replace(/^(\d+ \w+) \S*?(\/api\/\S*)$/, '$1 $2')))) errors.push('request failed: ' + e.d); }
      else if (e.k === 'focus') { if (isTextLike(ctl)) effects.push('focus'); }
      else effects.push(e.k + ' ' + e.d);
    }
    if (dom) effects.push('dom x' + dom);
    if (node.chooser.length > ch0) effects.push('dialog file chooser');
    if (after.l !== before.l) effects.push('nav ' + after.l);
    if (ctl.tag === 'input' && (ctl.type === 'checkbox' || ctl.type === 'radio')) effects.push('state checked=' + after.chk);
    if (typed && after.val) effects.push('state value typed');
    const sideEffects = scope.since ? scope.since(m0) : [];
    for (const s of sideEffects) effects.push(s);
    for (const je of node.jsErrors.slice(jsE0)) errors.push('js: ' + je);
    if (node.dialogs.length > dlg0) errors.push('native dialog blocked the page: ' + node.dialogs.slice(dlg0).join(' | '));
    if (scope.problems) for (const pr of scope.problems(m0)) errors.push(pr);
    // A control that DECLARES what it does (data-act="call:NAME") must do that.
    const declared = /^call:(.+)$/.exec(ctl.dataAct || '');
    // A form button that refuses an EMPTY form and says so on screen (a DOM change)
    // has done its job; the flows assert the CALL with a filled form.
    if (declared && scope.since && !sideEffects.some((s) => s.startsWith('call ' + declared[1] + '(')) && !(dom > 0 && ctl.tag === 'button' && !ctl.dataAct.includes('close'))) {
      errors.push('data-act says call:' + declared[1] + ' but no such CALL reached SQF (saw: ' + (sideEffects.map((s) => s.split('(')[0]).join(', ') || 'none') + ')');
    }
    // Anchors: the probe recorded the click and prevented the navigation; the
    // effect is real only if the target exists.
    const anchors = evs.filter((e) => e.k === 'nav' && e.d.startsWith('anchor '));
    // A typed character in a plain form field is not an "effect" of a control
    // meant to filter: filters are search inputs; data fields only need to accept text.
    const dataField = typed && !/search|filter/i.test(ctl.type + ctl.id + ctl.label);
    const meaningful = effects.filter((x) => !(dataField && x === 'state value typed') && x !== 'focus');
    const alive = dataField ? (effects.includes('state value typed') || meaningful.length > 0) : meaningful.length > 0 || (typed && effects.includes('state value typed') && dom > 0);
    const afterList = await page.eval(`window.__eemList(${JSON.stringify(scope.roots)})`).catch(() => []);
    const known = new Set(beforeKeys);
    const kids = afterList.filter((c) => !known.has(c.key));
    return { status: alive ? 'ok' : 'DEAD', how: how + prelude, effects, errors, anchors: anchors.map((a) => a.d.slice(7)), kids };
  }

  async function run(scope, ctl, chain, noise, depth) {
    const dk = scope.dedupe ? scope.dedupe(ctl) : scope.name + '::' + ctl.key;
    if (seenKeys.has(dk)) return;
    seenKeys.add(dk);
    const rec = { scope: scope.name, key: ctl.key, label: ctl.label || ctl.id || ctl.tag, tag: ctl.tag + (ctl.type ? ':' + ctl.type : ''), chain: chain.length };
    if (only && !only.test(rec.key + ' ' + scope.name)) return;
    if (ctl.disabled) { results.push(Object.assign(rec, { status: 'SKIP', note: 'disabled in this state' })); return; }
    const skipWhy = scope.skip ? scope.skip(ctl) : null;
    if (skipWhy) { results.push(Object.assign(rec, { status: 'SKIP', note: skipWhy })); return; }
    // A renderer that stops answering (CDP timeout) is retried once from a fresh
    // page load: Edge stalls now and then under load, and that is not the control's
    // fault. A control that fails twice is reported.
    let r = null;
    for (let attempt = 1; attempt <= 2 && !r; attempt += 1) {
      let timer = null;
      try {
        r = await Promise.race([
          test(scope, ctl, chain, noise),
          new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('control step exceeded ' + STEP_MS + ' ms')), STEP_MS); })
        ]);
      } catch (e) {
        if (attempt === 2) r = { status: 'ok', how: 'click', effects: [], errors: ['step failed twice: ' + String(e.message)], anchors: [], kids: [] };
        else if (log) log({ scope: scope.name, label: ctl.label, status: 'retry (' + String(e.message).slice(0, 60) + ')' });
      } finally { clearTimeout(timer); }
    }
    const kids = r.kids || [];
    delete r.kids;
    Object.assign(rec, r);
    results.push(rec);
    if (log) log(rec);
    // Children: controls that exist now and did not before the click (dialogs).
    if (depth < maxDepth && r.status === 'ok') {
      for (const k of kids.filter((c) => !seenKeys.has(scope.dedupe ? scope.dedupe(c) : scope.name + '::' + c.key))) await run(scope, k, chain.concat([ctl.key]), noise, depth + 1);
    }
  }

  for (const scope of scopes) {
    await scope.enter(page);
    await sleep(400);
    if (scope.available && !(await scope.available(page))) { if (log) log({ scope: scope.name, header: true, count: 0, unavailable: true }); continue; }
    const noise = await idleNoise(scope);
    const ctls = await listing(scope);
    if (log) log({ scope: scope.name, header: true, count: ctls.length });
    for (const ctl of ctls) await run(scope, ctl, [], noise, 0);
  }
  return results;
}
