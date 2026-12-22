// EEM server console. One page, served at /admin/ by the Node and the Rust server alike (tools/gen_console.cjs).
// Every string from the server (session titles, member names, log lines) is hostile input: it reaches the DOM
// through textContent only. Nothing here writes innerHTML, a style attribute or an inline handler, so the
// page runs under a CSP with no 'unsafe-inline'.
(function () {
  'use strict';

  // i18n.js (generated) defines CONSOLE_STRINGS and CONSOLE_LANGS just before this file; gen_console inlines both
  // into one script. Without it the page still runs, showing raw keys.
  var STR = (typeof CONSOLE_STRINGS === 'object' && CONSOLE_STRINGS) ? CONSOLE_STRINGS : { en: {} };
  var LS = store('localStorage');
  var SS = store('sessionStorage');
  var K_TOKEN = 'eem.console.token';
  var K_CODE = 'eem.console.code';
  // A key kept for this tab only, put aside while a host pass is in use, and back when the pass ends.
  var K_HELD = 'eem.console.held';
  var K_THEME = 'eem.console.theme';
  var K_LANG = 'eem.console.lang';

  // Touching storage can throw (a privacy mode, a sandboxed frame). A store that keeps nothing stands in, and the
  // only cost is that the token and the choices are not remembered.
  function store(name) {
    try { var s = window[name]; s.getItem('x'); return s; } catch (_) {
      return { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} };
    }
  }

  // Theme and language, set before the first paint.
  var root = document.documentElement;
  // The languages this page carries, English first; `complete` under 100 is shown as partial.
  var LANGS = (typeof CONSOLE_LANGS === 'object' && CONSOLE_LANGS && CONSOLE_LANGS.length ? CONSOLE_LANGS : [{ code: 'en', name: 'English', complete: 100 }])
    .filter(function (l) { return l && typeof l.code === 'string' && STR[l.code]; })
    .map(function (l) { return { code: l.code, name: String(l.name || l.code), complete: typeof l.complete === 'number' ? l.complete : 100 }; });
  if (!LANGS.some(function (l) { return l.code === 'en'; })) LANGS.unshift({ code: 'en', name: 'English', complete: 100 });
  var LANG = LS.getItem(K_LANG) || 'en';
  // A stored language this build no longer ships is forgotten, so the page and the storage agree on English.
  if (!LANGS.some(function (l) { return l.code === LANG; })) { LANG = 'en'; LS.removeItem(K_LANG); }
  root.lang = LANG;
  (function () {
    var th = LS.getItem(K_THEME);
    if (th !== 'light' && th !== 'dark') th = (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    root.setAttribute('data-theme', th);
  })();

  // Strings and formats.
  // %1 to %9 are filled from the arguments, one digit each: a tenth argument cannot be reached.
  function t(key) {
    var s = (STR[LANG] && STR[LANG][key]) || (STR.en && STR.en[key]) || key;
    var args = arguments;
    return s.replace(/%(\d)/g, function (m, d) { var v = args[Number(d)]; return v === undefined ? '' : String(v); });
  }
  function has(key) { return !!(STR.en && STR.en[key]); }
  // Plural keys end in the Intl.PluralRules category (.one, .few, .other...); a category English lacks reads .other.
  function tn(key, n) {
    var cat = 'other';
    try { cat = new Intl.PluralRules(LANG).select(Number(n) || 0); } catch (_) {}
    var k = key + '.' + cat;
    return t(has(k) ? k : key + '.other', fmtNum(n));
  }
  function fmtNum(n) {
    if (typeof n !== 'number' || !isFinite(n)) return String(n);
    try { return new Intl.NumberFormat(LANG, { maximumFractionDigits: 1 }).format(n); } catch (_) { return String(n); }
  }
  function fmtBytes(b) {
    if (typeof b !== 'number' || !isFinite(b) || b < 0) return '';
    var u = ['B', 'KB', 'MB', 'GB', 'TB'], i = 0;
    while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
    return fmtNum(i ? Math.round(b * 10) / 10 : b) + ' ' + u[i];
  }
  function fmtDur(sec) {
    sec = Math.max(0, Math.floor(Number(sec) || 0));
    var d = Math.floor(sec / 86400), hh = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
    if (d) return t('console.dur.dh', d, hh);
    if (hh) return t('console.dur.hm', hh, m);
    if (m) return t('console.dur.m', m);
    return t('console.dur.s', sec);
  }
  // A time before 2001 is not one: older servers stored the game's uptime as an op's time, and an
  // uptime of twelve minutes read as 1970, "20,000 days ago". Such a time shows as nothing.
  function realMs(ms) { return typeof ms === 'number' && isFinite(ms) && ms >= 978307200000; }
  function fmtTime(ms, withDate) {
    if (!realMs(ms)) return '';
    try {
      var o = withDate ? { dateStyle: 'medium', timeStyle: 'short' } : { hour: '2-digit', minute: '2-digit', second: '2-digit' };
      return new Intl.DateTimeFormat(LANG, o).format(new Date(ms));
    } catch (_) { return new Date(ms).toISOString(); }
  }
  /** Relative under a week, the date past it. `past` reads a time that has happened: a few minutes
   *  ahead is another PC's clock and reads "now". The until form (trash expiry, a ban) counts down. */
  function relTime(ms, past) {
    if (!realMs(ms)) return '';
    var s = Math.round((ms - Date.now()) / 1000);
    // A past time a little ahead is two clocks apart: now. Far ahead, the plain date says more
    // than "in 3 hours" about something that has already happened.
    if (past && s > 0) { if (s >= 300) return fmtTime(ms, true); s = 0; }
    if (!past && s < 0) s = 0;
    var a = Math.abs(s);
    if (a >= 7 * 86400) return fmtTime(ms, true);
    try {
      var rtf = new Intl.RelativeTimeFormat(LANG, { numeric: 'auto' });
      if (a < 60) return rtf.format(past ? 0 : s, 'second');
      if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
      if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
      return rtf.format(Math.round(s / 86400), 'day');
    } catch (_) { return fmtTime(ms, true); }
  }
  function fmtAgo(ms) { return relTime(ms, true); }
  function fmtUntil(ms) { return relTime(ms, false); }
  /** "5 minutes ago · 14 Dec 2026, 10:02 · r12", leaving out the parts there is no time for. */
  function metaLine(ms, tail) {
    var out = [], a = fmtAgo(ms), w = fmtTime(ms, true);
    if (a) out.push(a, ' · ');
    if (w) out.push(w, ' · ');
    out.push(tail);
    return out;
  }
  function shortId(id) { id = String(id || ''); return id.length > 14 ? id.slice(0, 6) + '...' + id.slice(-4) : id; }

  // DOM.
  var $ = function (id) { return document.getElementById(id); };
  var SVGNS = 'http://www.w3.org/2000/svg';
  // The only addresses outside the page; h() refuses any other href that is not in-page.
  var DOCS_URL = 'https://edeneditor-multiplayer.netlify.app/';
  var KOFI_URL = 'https://ko-fi.com/freeproject';
  var OUT_LINKS = [DOCS_URL, KOFI_URL];
  // h(tag, attrs, kids) builds nearly every element here (icon() and download() make their own). It throws on a
  // style attribute or an on* handler, which the CSP would drop without a word, and on innerHTML and an outside
  // href, which are this file's own rules.
  function h(tag, a, kids) {
    var el = document.createElement(tag);
    if (a) for (var k in a) {
      if (!Object.prototype.hasOwnProperty.call(a, k)) continue;
      var v = a[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'on') { for (var ev in v) el.addEventListener(ev, v[ev]); }
      else if (k === 'style' || /^on/i.test(k) || k === 'innerHTML') throw new Error('h: refused attribute ' + k);
      else if (k === 'href' && OUT_LINKS.indexOf(String(v)) < 0 && !/^#[A-Za-z0-9_\/-]*$/.test(String(v))) throw new Error('h: only in-page links');
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    add(el, kids);
    return el;
  }
  function add(el, kids) {
    if (kids === null || kids === undefined || kids === false) return el;
    if (!Array.isArray(kids)) kids = [kids];
    for (var i = 0; i < kids.length; i++) {
      var c = kids[i];
      if (c === null || c === undefined || c === false) continue;
      if (Array.isArray(c)) add(el, c);
      else if (typeof c === 'object' && c.nodeType) el.appendChild(c);
      else el.appendChild(document.createTextNode(String(c)));
    }
    return el;
  }
  function fill(el, kids) { while (el.firstChild) el.removeChild(el.firstChild); return add(el, kids); }
  function icon(name) {
    var s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('class', 'ico'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('focusable', 'false');
    var u = document.createElementNS(SVGNS, 'use');
    u.setAttribute('href', '#i-' + name);
    s.appendChild(u);
    return s;
  }
  function logo() { var s = icon('logo'); s.setAttribute('class', 'logo'); return s; }
  function btn(label, o, fn) {
    o = o || {};
    var b = h('button', { class: 'btn' + (o.cls ? ' ' + o.cls : ''), type: 'button', 'aria-label': o.aria || null, title: o.title || null, disabled: o.disabled || null },
      [o.icon ? icon(o.icon) : null, label ? h('span', { text: label }) : null]);
    if (fn) b.addEventListener('click', function (e) { fn(e, b); });
    return b;
  }
  function badge(text, color) { return h('span', { class: 'badge' + (color ? ' ' + color : ''), text: text }); }
  function empty(title, text, action) {
    return h('div', { class: 'empty' }, [h('b', { text: title }), text ? h('div', { text: text }) : null, action || null]);
  }
  function field(k, v, why, cls) {
    return h('div', { class: 'field' + (cls ? ' ' + cls : '') }, [h('span', { class: 'k', text: k }), h('span', { class: 'v' }, v), why ? h('span', { class: 'why', text: why }) : null]);
  }
  function group(title, kids, tools) {
    return h('section', { class: 'group' }, [h('h3', null, [h('span', { class: 'grow', text: title }), tools || null]), kids]);
  }
  function skeleton() { return h('div', { class: 'group' }, [h('div', { class: 'group-body' }, [h('span', { class: 'sk w60' }), h('span', { class: 'sk w80' }), h('span', { class: 'sk w40' })])]); }
  function leave(el, cls) {
    if (!el || el.classList.contains(cls || 'out')) return;
    el.classList.add(cls || 'out');
    var gone = false;
    var done = function () { if (!gone) { gone = true; if (el.parentNode) el.parentNode.removeChild(el); } };
    el.addEventListener('animationend', function (e) { if (e.target === el) done(); });
    // animationend may never come (a background tab, no animation at all). 260 ms is just past the longest exit
    // animation in console.css (toast-out, .22s).
    setTimeout(done, 260);
  }
  function toast(text, kind) {
    var el = h('div', { class: 'toast' + (kind ? ' ' + kind : ''), role: 'status', text: text });
    $('toasts').appendChild(el);
    setTimeout(function () { leave(el); }, 4200);
  }
  function translateStatic(scope) {
    var els = (scope || document).querySelectorAll('[data-t]');
    for (var i = 0; i < els.length; i++) els[i].textContent = t(els[i].getAttribute('data-t'));
    var ls = (scope || document).querySelectorAll('[data-t-label]');
    for (var j = 0; j < ls.length; j++) { var lab = t(ls[j].getAttribute('data-t-label')); ls[j].setAttribute('aria-label', lab); ls[j].setAttribute('title', lab); }
  }

  // Secrets out of sight.
  /** Log lines may carry a join code ("code K7Q2MX via HTTP") or a token: masked before display or copy. */
  function mask(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/\b(code)(\s*[:=]?\s*)([A-Z0-9]{4,12})\b/gi, function (m, a, b) { return a + b + '******'; })
      .replace(/\b(password|passwd|token|resumeToken|adminToken|creatorToken|ticket|secret)(["'\s]*[:=]\s*["']?)([^\s"',;}]+)/gi, function (m, a, b) { return a + b + '******'; })
      .replace(/\b[0-9a-f]{24,}\b/gi, '******');
  }

  // State. `auth` is how this page got in: token (the admin token), open (a local server with no token set),
  // proxy (opened through the EEM app, which holds the credential) or code (a join code: one session, read-only).
  var S = {
    auth: '',
    token: '', code: '', memberSid: '',
    caps: {},
    ov: null, clients: null, lobbies: {}, health: null, server: null, trash: null, metrics: null,
    sess: {}, rates: {},
    log: [], logSeq: 0, logPaused: false, logLevel: 'all', logFilter: '', logLoaded: false,
    route: { view: 'overview' },
    who: null, live: null, accounts: null, audit: null, people: null, bans: null,
    online: true, flash: null, modals: [], verFilter: 'all', sessFilter: '', sessSort: 'online', branchSel: {}, cmp: {}
  };
  // False when the EEM app re-serves the page under /admin-console/: the /v1/* routes there are the app's, not the server's.
  var onServerOrigin = location.pathname.indexOf('/admin/') === 0;

  // Routes. tests/admin.test.ts cuts route() out between the fences and runs it alone, so it may use nothing outside
  // itself. #git, #activity and #status are hashes the addon opens: they must keep landing on a real page.
  /*ROUTE-BEGIN*/
  function route(hash) {
    var VIEWS = ['overview', 'sessions', 'clients', 'logs', 'trash', 'settings', 'accounts', 'people'];
    var TABS = ['members', 'versions', 'branches', 'activity', 'files', 'settings'];
    var raw = String(hash || '').replace(/^#/, '');
    var parts = raw.split('/');
    var v = parts[0];
    if (v === 'git' || v === 'activity') return { view: 'session', sid: '', tab: v === 'git' ? 'versions' : 'activity' };
    if (v === 'status') return { view: 'overview' };
    if (v === 'sessions' && parts.length > 1 && parts[1]) {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(parts[1])) return { view: 'sessions' };
      return { view: 'session', sid: parts[1], tab: TABS.indexOf(parts[2]) >= 0 ? parts[2] : 'members' };
    }
    if (VIEWS.indexOf(v) >= 0) return { view: v };
    return { view: 'overview' };
  }
  /*ROUTE-END*/

  // Server calls.
  function headers(json) {
    var o = { Accept: 'application/json' };
    if (S.token) o['x-eem-admin'] = S.token;
    if (S.code) o['x-eem-code'] = S.code;
    if (json) o['Content-Type'] = 'application/json';
    return o;
  }
  // The credential travels in the x-eem-admin or x-eem-code header only: no cookie, and a redirect is an error
  // rather than a chance to carry that header to another address.
  function call(method, path, body) {
    return fetch(path, {
      method: method, headers: headers(body !== undefined), body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer'
    }).then(function (r) {
      return r.text().then(function (txt) {
        var d = null;
        try { d = txt ? JSON.parse(txt) : null; } catch (_) { d = null; }
        netState(true);
        return { status: r.status, data: (d && typeof d === 'object') ? d : {} };
      });
    }, function () { netState(false); throw { code: 'net' }; });
  }
  /** An admin call. A refused credential sends the person back to sign-in, whatever page they are on. */
  function api(method, path, body) {
    return call(method, path, body).then(function (r) {
      if (r.status === 403 && r.data.error === 'admin-denied') { expired(); throw { code: 'denied' }; }
      if (r.status === 429) throw { code: 'rate-limited' };
      return r;
    });
  }
  /** { ok, code, message, data } from an action answer: the admin API answers 200 with ok:false on refusal. */
  function outcome(r) {
    var d = r.data || {};
    if (r.status >= 200 && r.status < 300 && d.ok !== false && !d.error) return { ok: true, data: d.data || d, raw: d };
    return { ok: false, code: String(d.error || ('http-' + r.status)), message: String(d.message || d.detail || ''), data: d.data || null, raw: d };
  }
  function errText(e) {
    var code = (e && e.code) || 'unknown';
    if (has('console.err.' + code)) return t('console.err.' + code);
    var m = e && e.message ? mask(e.message) : '';
    return m ? t('console.err.withCode', m, code) : t('console.err.unknown', code);
  }
  function netState(ok) {
    if (ok === S.online) return;
    S.online = ok;
    drawNet();
  }
  function drawNet() {
    var b = $('netBanner');
    if (!b) return;
    if (S.online) { b.hidden = true; fill(b, null); drawLive(); return; }
    b.hidden = false;
    b.className = 'notice bad banner';
    b.setAttribute('role', 'alert');
    fill(b, [icon('alert'), h('span', { class: 'grow', text: t('console.net.down') }), btn(t('console.net.retry'), { cls: 'sm' }, function () { tick(true); })]);
    drawLive();
  }

  /** One request in flight per key; a refresh asked meanwhile runs once after it (AGENTS.md 4.23). */
  var inflight = {};
  function once(key, fn) {
    var st = inflight[key];
    if (st) { st.again = true; return st.p; }
    st = inflight[key] = { again: false, p: null };
    st.p = Promise.resolve().then(fn).then(function (v) { return v; }, function (e) { return Promise.reject(e); });
    var end = function () { var again = st.again; delete inflight[key]; if (again) once(key, fn); };
    st.p.then(end, end);
    return st.p;
  }

  // Data.
  function isAdmin() { return S.auth === 'token' || S.auth === 'open' || S.auth === 'proxy'; }
  // A host pass (#pass=...): one session's members and settings, nothing else. The server checks every route
  // itself (consoleh.rs); these only keep buttons the server would refuse off the page.
  function canManage() { return isAdmin() || S.auth === 'pass'; }
  // A session's data (export, versions saved or restored, branches, close, trash): the admin role and up. A moderator
  // runs members and names, as a session admin does in the game.
  function dataOk() { return rank() >= 2; }
  // Held to the four settings and to roles below host: a pass, and a moderator account.
  function narrow() { return S.auth === 'pass' || (S.auth === 'token' && rank() === 1); }
  function scoped() { return S.auth === 'code' || S.auth === 'pass'; }
  /** 3 owner (the admin key, or a server with none on this machine), 2 admin, 1 moderator, 0 anything else. */
  function rank() {
    if (S.auth === 'open' || S.auth === 'proxy') return 3;
    if (S.auth !== 'token') return 0;
    var r = S.who && S.who.role;
    return r === 'owner' ? 3 : r === 'admin' ? 2 : r === 'moderator' ? 1 : 3;
  }
  /** A pass's console reads its one session from /admin/api/me, not from the overview it may not open. */
  function loadMe() {
    return once('me', function () {
      return api('GET', '/admin/api/me').then(function (r) {
        if (r.status !== 200) return;
        var d = r.data;
        S.who = d.who || S.who;
        S.me = d;
        if (d.session && d.session.sessionId) {
          var det = {}; det[d.session.sessionId] = d.detail || null;
          S.ov = { sessions: [d.session], details: det, protocol: 1 };
          if (d.lobby) S.lobbies[d.session.sessionId] = d.lobby;
        }
      });
    });
  }
  function loadServerAllow() {
    if (!S.caps.allowList) return Promise.resolve();
    return api('GET', '/admin/api/server/allow').then(function (r) { if (r.status === 200 && r.data.ok) S.serverAllow = r.data; }, function () {});
  }
  function loadLive() {
    if (rank() < 1) return Promise.resolve();
    return once('live', function () { return api('GET', '/admin/api/server/settings').then(function (r) { if (r.status === 200 && r.data.ok) S.live = r.data; }); });
  }
  function loadAccounts() {
    return once('acc', function () {
      var jobs = [];
      if (rank() >= 3) jobs.push(api('GET', '/admin/api/accounts').then(function (r) { if (r.status === 200) S.accounts = r.data.accounts || []; }));
      if (rank() >= 2) jobs.push(api('GET', '/admin/api/audit').then(function (r) { if (r.status === 200) S.audit = { own: r.data.audit || [], pass: r.data.passAudit || [] }; }));
      return Promise.all(jobs);
    });
  }
  function loadPeople() {
    return once('people', function () { return Promise.all([
      api('GET', '/admin/api/people').then(function (r) { if (r.status === 200) S.people = r.data.people || []; }),
      // Who is kept out of a session, loaded or not. Without it the page still lists the people.
      api('GET', '/admin/api/bans').then(function (r) { S.bans = r.status === 200 ? r.data.bans || [] : []; }, function () { S.bans = []; })
    ]); });
  }
  function loadOverview() {
    return once('ov', function () {
      return Promise.all([
        api('GET', '/admin/api/overview'),
        api('GET', '/admin/api/clients').catch(function () { return null; })
      ]).then(function (rs) {
        if (rs[0].status !== 200) throw { code: 'http-' + rs[0].status };
        S.ov = rs[0].data;
        S.clients = rs[1] && rs[1].status === 200 ? (rs[1].data.clients || []) : S.clients;
        // Revision samples for the ops-per-minute figure: about five minutes of them per session, never fewer than two.
        var now = Date.now();
        (S.ov.sessions || []).forEach(function (s) {
          var r = S.rates[s.sessionId] = (S.rates[s.sessionId] || []);
          r.push({ t: now, rev: Number(s.revision) || 0 });
          while (r.length > 2 && now - r[0].t > 300000) r.shift();
        });
        return Promise.all([loadLobbies(), loadServerInfo(), S.route.view === 'overview' ? loadMetrics() : null, S.trash ? null : loadTrash()]);
      });
    });
  }
  // Refusals by code and this minute's traffic, for the overview's health group. Only what it draws is kept, so a
  // poll that changes nothing else does not redraw the page for a per-client figure nobody sees.
  function loadMetrics() {
    if (!S.caps.metrics) return Promise.resolve();
    return api('GET', '/admin/api/metrics').then(function (r) {
      if (r.status !== 200 || !r.data.ok) return;
      var c = r.data.current || {};
      S.metrics = { clients: r.data.clients, refusals: r.data.refusalsTotal || {},
        now: { opsIn: c.opsIn, bytesIn: c.bytesIn, bytesOut: c.bytesOut, avgOpMs: c.avgOpMs, maxOpMs: c.maxOpMs } };
    }, function () {});
  }
  function loadTrash() {
    if (!S.caps.trash || !dataOk()) return Promise.resolve();
    return once('trash', function () {
      return api('GET', '/admin/api/trash').then(function (r) { if (r.status === 200 && r.data.ok) S.trash = r.data; });
    });
  }
  function loadLobbies() {
    // /v1/* is the server's own: behind the EEM app's proxy it is the app's, so it is only read on the server origin.
    if (!onServerOrigin || S.auth === 'proxy') return Promise.resolve();
    return Promise.all([
      call('GET', '/v1/sessions?all=1').catch(function () { return null; }),
      S.health ? Promise.resolve(null) : call('GET', '/v1/health').catch(function () { return null; })
    ]).then(function (rs) {
      if (rs[0] && rs[0].status === 200 && Array.isArray(rs[0].data.lobbies)) {
        var m = {};
        rs[0].data.lobbies.forEach(function (l) { if (l && l.sessionId) m[l.sessionId] = l; });
        S.lobbies = m;
      }
      if (rs[1] && rs[1].status === 200 && rs[1].data.ok) S.health = rs[1].data;
    });
  }
  function loadServerInfo() {
    if (!S.caps.serverInfo) return Promise.resolve();
    return api('GET', '/admin/api/server').then(function (r) { if (r.status === 200) S.server = r.data; }, function () {});
  }
  function loadCaps() {
    return call('GET', '/admin/api/capabilities').then(function (r) {
      var c = {};
      if (r.status === 200 && Array.isArray(r.data.features)) r.data.features.forEach(function (f) { if (typeof f === 'string') c[f] = true; });
      S.caps = c;
    }, function () { S.caps = {}; });
  }
  function sessOf(sid) { return S.sess[sid] || (S.sess[sid] = { git: null, act: null, settings: null, files: null, err: '' }); }
  function loadSession(sid, tab) {
    return once('s:' + sid + ':' + tab, function () {
      var q = '?sessionId=' + encodeURIComponent(sid);
      var x = sessOf(sid);
      var pass = S.auth === 'pass';
      // A pass reads its members and versions list from /me: the git view, activity and files are not its to open.
      var jobs = [pass ? loadMe().then(function () {
        var m = S.me;
        if (!m || !m.who || m.who.sessionId !== sid) return;
        x.git = { players: m.players || [], snapshots: m.snapshots || [], branches: [], revision: m.revision || 0 }; x.err = '';
      }) : api('GET', '/admin/api/git' + q).then(function (r) {
        if (r.data.error === 'unknown-session') { x.err = 'unknown-session'; return; }
        if (r.status === 200) { x.git = r.data; x.err = ''; }
      })];
      if (isAdmin()) jobs.push(loadOverview());
      // Each row: one member of this session, by client id (the person's own id is `id`).
      if (tab === 'members' && canManage()) jobs.push(api('GET', '/admin/api/people' + q).then(function (r) {
        if (r.status !== 200 || !r.data.people) return;
        var m = {}; r.data.people.forEach(function (p) { if (p && p.clientId) m[p.clientId] = p; }); x.people = m;
      }));
      if (!pass && tab !== 'files' && tab !== 'settings') jobs.push(api('GET', '/admin/api/activity' + q + '&limit=' + (tab === 'branches' || tab === 'versions' ? 500 : 80)).then(function (r) { if (r.status === 200 && !r.data.error) x.act = r.data; }));
      if (tab === 'settings' && S.caps.sessionSettings && canManage()) jobs.push(api('GET', '/admin/api/session/settings' + q).then(function (r) { if (r.status === 200 && !r.data.error) x.settings = r.data.settings || null; }));
      if (tab === 'settings' && S.caps.allowList && canManage()) jobs.push(api('GET', '/admin/api/session/allow' + q).then(function (r) { if (r.status === 200 && r.data.ok) x.allow = r.data; }));
      if (!pass && tab === 'files' && S.caps.mfiles) jobs.push(api('GET', '/admin/api/mfiles' + q).then(function (r) { if (r.status === 200 && !r.data.error) x.files = r.data; }));
      return Promise.all(jobs);
    });
  }
  function loadLog() {
    return once('log', function () {
      return api('GET', '/admin/api/log?since=' + S.logSeq).then(function (r) {
        if (r.status !== 200) return;
        var add2 = Array.isArray(r.data.log) ? r.data.log : [];
        for (var i = 0; i < add2.length; i++) {
          var e = add2[i];
          if (!e || typeof e.seq !== 'number' || e.seq <= S.logSeq) continue;
          S.log.push(e); S.logSeq = e.seq;
        }
        if (S.log.length > 1000) S.log.splice(0, S.log.length - 1000);
        S.logLoaded = true;
      });
    });
  }

  function sessionById(sid) {
    var list = (S.ov && S.ov.sessions) || [];
    for (var i = 0; i < list.length; i++) if (list[i].sessionId === sid) return list[i];
    return null;
  }
  function titleOf(sid) {
    var l = S.lobbies[sid];
    var st = S.sess[sid] && S.sess[sid].settings;
    return (st && st.title) || (l && l.title) || '';
  }
  function online(s) { return (s.players || []).filter(function (p) { return p.connected; }).length; }
  function rateOf(sid) {
    var r = S.rates[sid];
    if (!r || r.length < 2) return null;
    var a = r[0], b = r[r.length - 1], min = (b.t - a.t) / 60000;
    // Under 20 seconds of samples the rate is noise: show a dash instead.
    if (min < 0.33) return null;
    return Math.max(0, (b.rev - a.rev) / min);
  }
  function rateText(sid) { var v = rateOf(sid); return v === null ? '-' : fmtNum(Math.round(v * 10) / 10); }
  function isAutoLabel(l) { l = l || 'auto'; return l === 'auto' || l === 'pre-restore' || l.indexOf('pre-replace') === 0 || l === 'test-autosave' || l === 'test-start'; }
  // A log entry without a level gets one guessed from its kind and message.
  function levelOf(e) {
    if (e.level === 'error' || e.level === 'warn' || e.level === 'info') return e.level;
    var k = String(e.kind || '');
    if (/denied|rejected|fail|error|refused/.test(k)) return 'error';
    if (/\b(FAILED|refused|denied)\b/.test(String(e.msg || ''))) return 'warn';
    if (/kick|close|left|override|restore|revert|rotated|noreply|detached|replace|import|move/.test(k)) return 'warn';
    return 'info';
  }

  // Actions.
  function busy(b, p) {
    if (!b) return p;
    b.disabled = true;
    var sp = h('span', { class: 'spinner', 'aria-hidden': 'true' });
    b.insertBefore(sp, b.firstChild);
    var end = function () { b.disabled = false; if (sp.parentNode) sp.parentNode.removeChild(sp); };
    p.then(end, end);
    return p;
  }
  /** The result of an action, shown where it was asked: the notice under the page title. */
  function report(kind, text) {
    S.flash = { kind: kind, text: text, at: Date.now(), key: location.hash };
    var el = $('flash');
    if (el) drawFlash(el);
  }
  function drawFlash(el) {
    var f = S.flash;
    if (!f || f.key !== location.hash) { el.hidden = true; fill(el, null); return; }
    el.hidden = false;
    el.className = 'notice ' + f.kind;
    el.setAttribute('role', f.kind === 'bad' ? 'alert' : 'status');
    fill(el, [icon(f.kind === 'ok' ? 'check' : 'alert'), h('span', { class: 'grow', text: f.text }),
      btn('', { cls: 'ghost sm icon', icon: 'x', aria: t('console.dismiss') }, function () { S.flash = null; drawFlash(el); })]);
  }
  // Success is reported on the server's answer, never on the click (AGENTS.md 4.23).
  function act(b, method, path, body, okText) {
    return busy(b, api(method, path, body).then(function (r) {
      var o = outcome(r);
      if (o.ok) { report('ok', typeof okText === 'function' ? okText(o) : okText); tick(true); }
      else report('bad', errText(o));
      return o;
    }, function (e) { if (e && e.code !== 'denied') report('bad', errText(e)); return { ok: false, code: e && e.code }; }));
  }
  // The clipboard API needs a secure context, and the console is often opened over plain http on a LAN: the old
  // execCommand route covers that case.
  function copyText(text) {
    var done = function (ok) { toast(ok ? t('console.copied') : t('console.copyFailed'), ok ? 'ok' : 'err'); return ok; };
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(function () { return done(true); }, function () { return done(legacyCopy(text)); });
    return Promise.resolve(done(legacyCopy(text)));
  }
  function legacyCopy(text) {
    var ta = h('textarea', { 'aria-hidden': 'true', readonly: true, class: 'sr' });
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
  /** A download that needs the admin header: fetched, then handed to the browser as a blob. */
  function download(b, path, fallback) {
    return busy(b, fetch(path, { headers: headers(false), cache: 'no-store', credentials: 'omit', redirect: 'error' }).then(function (r) {
      var ct = r.headers.get('content-type') || '';
      if (r.status === 403) { expired(); throw { code: 'denied' }; }
      // JSON that is not sent as an attachment is the API's error answer, not the file.
      if (!r.ok || (ct.indexOf('application/json') === 0 && !/attachment/.test(r.headers.get('content-disposition') || ''))) {
        return r.json().catch(function () { return {}; }).then(function (d) { throw { code: d.error || ('http-' + r.status), message: d.message || '' }; });
      }
      var cd = r.headers.get('content-disposition') || '';
      var m = /filename="?([A-Za-z0-9._-]{1,120})"?/.exec(cd);
      var name = m ? m[1] : fallback;
      return r.blob().then(function (blob) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = name; a.rel = 'noopener';
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        // Not revoked at once: the browser may start reading the blob after click() returns.
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        report('ok', t('console.download.done', name));
      });
    }, function () { netState(false); throw { code: 'net' }; }).catch(function (e) { if (e && e.code !== 'denied') report('bad', errText(e)); }));
  }

  // Dialogs.
  var modalSeq = 0;
  function modal(o) {
    var id = 'mh' + (++modalSeq);
    var prev = document.activeElement;
    var body = h('div', { class: 'modal-body' });
    var err = h('span', { class: 'err-text', role: 'alert' });
    var foot = h('div', { class: 'modal-foot' });
    var closeB = btn('', { cls: 'ghost sm icon', icon: 'x', aria: t('console.close') });
    var box = h('div', { class: 'modal' + (o.wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': id },
      [h('div', { class: 'modal-head' }, [h('h2', { id: id, text: o.title }), closeB]), body, foot]);
    var back = h('div', { class: 'modal-backdrop' }, [box]);
    var m = {
      back: back, box: box, body: body, foot: foot, closed: false,
      close: function () {
        if (m.closed) return;
        m.closed = true;
        S.modals = S.modals.filter(function (x) { return x !== m; });
        leave(back, 'closing');
        if (o.onClose) o.onClose();
        if (prev && prev.focus && document.contains(prev)) { try { prev.focus({ preventScroll: true }); } catch (_) {} }
      },
      setBody: function (k) { fill(body, k); },
      setFoot: function (k) { fill(foot, [err, k]); },
      error: function (text) { err.textContent = text || ''; }
    };
    closeB.addEventListener('click', m.close);
    // mousedown, not click: a text selection that starts in the dialog and ends on the backdrop would fire a click
    // there and close it.
    back.addEventListener('mousedown', function (e) { if (e.target === back) m.close(); });
    box.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab') return;
      var f = box.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea, a[href], [tabindex="0"]');
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    m.setBody(o.body || null);
    m.setFoot(o.foot || null);
    document.body.appendChild(back);
    S.modals.push(m);
    // On a touch screen, focusing a field pops the keyboard over the sheet: focus goes to the close button there.
    var want = box.querySelector('input:not([type=checkbox]), select, textarea, .btn.primary, .btn.danger.solid') || closeB;
    if (window.matchMedia && matchMedia('(hover: hover)').matches) want.focus(); else closeB.focus({ preventScroll: true });
    return m;
  }
  /** A destructive action names its object; with `word`, it is typed to confirm. */
  function confirmBox(o) {
    return new Promise(function (resolve) {
      var v = false;
      var input = o.word ? h('input', { type: 'text', class: 'mono', autocomplete: 'off', spellcheck: 'false', 'aria-label': t('console.confirm.typeLabel', o.word) }) : null;
      var ok = btn(o.ok, { cls: o.danger ? 'danger solid' : 'primary', disabled: !!o.word });
      var m = modal({
        title: o.title,
        body: [].concat(o.body.filter(function (p) { return p; }).map(function (p) { return typeof p === 'string' ? h('p', { text: p }) : h('div', { class: 'para' }, p); }),
          input ? [h('div', { class: 'form' }, [h('div', null, [h('label', { class: 'k', text: t('console.confirm.type', o.word) }), input])])] : []),
        foot: [btn(t('console.cancel'), {}, function () { m.close(); }), ok],
        onClose: function () { resolve(v); }
      });
      if (input) {
        input.addEventListener('input', function () { ok.disabled = input.value.trim() !== o.word; });
        input.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !ok.disabled) ok.click(); });
        input.focus();
      }
      ok.addEventListener('click', function () { v = true; m.close(); });
    });
  }

  // Shell.
  function navItems() {
    if (scoped()) return [{ v: 'session', href: '#sessions/' + S.memberSid, ic: 'list', k: 'console.nav.session' }, { v: 'settings', href: '#settings', ic: 'gear', k: 'console.nav.settings' }];
    var ns = S.ov ? (S.ov.sessions || []).length : null;
    var nc = S.clients ? S.clients.length : null;
    return [
      { v: 'overview', href: '#overview', ic: 'home', k: 'console.nav.overview' },
      { v: 'sessions', href: '#sessions', ic: 'list', k: 'console.nav.sessions', n: ns },
      { v: 'clients', href: '#clients', ic: 'plug', k: 'console.nav.clients', n: nc },
      rank() >= 2 ? { v: 'logs', href: '#logs', ic: 'log', k: 'console.nav.logs' } : null,
      rank() >= 1 ? { v: 'people', href: '#people', ic: 'plug', k: 'console.nav.people', side: true } : null,
      rank() >= 2 ? { v: 'accounts', href: '#accounts', ic: 'lock', k: 'console.nav.accounts', side: true } : null,
      // The phone's tab bar keeps five places; there the trash is one tap away from the overview's data group.
      S.caps.trash && dataOk() ? { v: 'trash', href: '#trash', ic: 'trash', k: 'console.nav.trash', n: S.trash ? (S.trash.items || []).length : null, side: true } : null,
      { v: 'settings', href: '#settings', ic: 'gear', k: 'console.nav.settings' }
    ].filter(Boolean);
  }
  function outLink(url, label) {
    return h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer', 'aria-label': t('console.foot.newTab', label), text: label });
  }
  function drawNav() {
    var cur = S.route.view === 'session' ? (scoped() ? 'session' : 'sessions') : S.route.view;
    var items = navItems();
    fill($('sidebar'), [h('div', { class: 'side-head', text: t('console.nav.head') })].concat(items.map(function (it) {
      return h('a', { class: 'nav-item' + (it.v === cur ? ' active' : ''), href: it.href, 'aria-current': it.v === cur ? 'page' : null },
        [icon(it.ic), h('span', { class: 'lbl', text: t(it.k) }), typeof it.n === 'number' ? h('span', { class: 'cnt', text: fmtNum(it.n) }) : null]);
    })).concat([h('div', { class: 'side-foot' }, [
      h('span', { text: S.auth === 'code' ? t('console.access.code') : S.auth === 'open' ? t('console.access.open') : S.auth === 'proxy' ? t('console.access.proxy') : S.auth === 'pass' ? t('console.access.pass') : S.who && S.who.kind === 'account' ? t('console.access.account', S.who.name || '', roleText(S.who.role)) : t('console.access.token') })
    ]), h('div', { class: 'side-links' }, [outLink(DOCS_URL, t('console.foot.docs')), outLink(KOFI_URL, t('console.foot.kofi'))]), h('div', { class: 'side-acts' }, [
      langButton(false),
      S.auth === 'token' || S.auth === 'code' ? btn(t('console.signout'), { cls: 'ghost sm', icon: 'out' }, function () { signOut(); }) : null
    ])]));
    fill($('tabbar'), items.filter(function (it) { return !it.side; }).map(function (it) {
      return h('a', { class: 'tab-item' + (it.v === cur ? ' on' : ''), href: it.href, 'aria-label': t(it.k), 'aria-current': it.v === cur ? 'page' : null }, [icon(it.ic), h('span', { text: t(it.k) })]);
    }));
  }
  function drawLive() {
    var dot = $('liveDot'), txt = $('liveText');
    if (!dot) return;
    dot.className = 'dot ' + (S.online ? 'on' : 'off');
    var v = S.ov ? t('console.live.version', S.ov.eem || '?') : '';
    txt.textContent = S.online ? (v || t('console.live.on')) : t('console.live.off');
  }
  function drawTop(title) {
    $('topTitle').textContent = title || '';
    document.title = (title ? title + ' - ' : '') + t('console.brand');
    $('langText').textContent = langButtonText(true);
    var th = root.getAttribute('data-theme');
    fill($('themeBtn'), icon(th === 'dark' ? 'sun' : 'moon'));
    $('signOutBtn').hidden = S.auth === 'proxy' || S.auth === 'open';
  }
  // theme-fade is on for the swap only (see console.css); the 320 ms covers its .3s transitions.
  function setTheme(th) {
    root.classList.add('theme-fade');
    root.setAttribute('data-theme', th);
    LS.setItem(K_THEME, th);
    clearTimeout(setTheme.timer);
    setTheme.timer = setTimeout(function () { root.classList.remove('theme-fade'); }, 320);
    drawTop($('topTitle').textContent);
  }
  function langOf(code) { return LANGS.filter(function (l) { return l.code === code; })[0] || LANGS[0]; }
  function langName(l) { return l.complete < 100 ? t('console.lang.partialName', l.name, fmtNum(l.complete)) : l.name; }
  /** The language control: with two languages a switch to the other one, with more a menu under the button. */
  function langControl(anchor) {
    if (LANGS.length <= 2) { var o = LANGS.filter(function (l) { return l.code !== LANG; })[0]; if (o) setLang(o.code); return; }
    langMenu(anchor);
  }
  function langButtonText(short) {
    if (LANGS.length > 2) return short ? LANG.toUpperCase() : langOf(LANG).name;
    var o = LANGS.filter(function (l) { return l.code !== LANG; })[0] || langOf(LANG);
    return short ? o.code.toUpperCase() : o.name;
  }
  var openMenu = null;
  function closeMenu(refocus) {
    if (!openMenu) return;
    var m = openMenu;
    openMenu = null;
    document.removeEventListener('mousedown', m.outside, true);
    if (m.el.parentNode) m.el.parentNode.removeChild(m.el);
    m.host.classList.remove('menu-host');
    m.anchor.setAttribute('aria-expanded', 'false');
    if (refocus && document.contains(m.anchor)) m.anchor.focus();
  }
  function langMenu(anchor) {
    var again = openMenu && openMenu.anchor === anchor;
    closeMenu(false);
    if (again) return;
    var items = LANGS.map(function (l) {
      return h('button', { type: 'button', role: 'menuitemradio', class: 'menu-item' + (l.code === LANG ? ' on' : ''), 'aria-checked': String(l.code === LANG), lang: l.code,
        on: { click: function () { closeMenu(true); setLang(l.code); } } },
        [h('span', { class: 'grow', text: l.name }), l.complete < 100 ? h('span', { class: 'badge', text: t('console.lang.partial', fmtNum(l.complete)) }) : null]);
    });
    var r = anchor.getBoundingClientRect();
    var el = h('div', { class: 'menu' + (r.top > window.innerHeight / 2 ? ' up' : ''), role: 'menu', 'aria-label': t('console.settings.language') }, items);
    el.addEventListener('keydown', function (e) {
      var i = items.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      else if (e.key === 'Tab') closeMenu(false);
    });
    var host = anchor.parentNode;
    host.classList.add('menu-host');
    host.insertBefore(el, anchor.nextSibling);
    anchor.setAttribute('aria-expanded', 'true');
    var m = { el: el, host: host, anchor: anchor, outside: function (e) { if (!el.contains(e.target) && !anchor.contains(e.target)) closeMenu(false); } };
    openMenu = m;
    document.addEventListener('mousedown', m.outside, true);
    (items.filter(function (b) { return b.classList.contains('on'); })[0] || items[0]).focus();
  }
  function langButton(short, extra) {
    var b = btn(langButtonText(short), Object.assign({ cls: 'ghost sm', icon: 'lang', aria: short ? t('console.lang.switch') : null }, extra || {}), function (e, x) { langControl(x); });
    if (LANGS.length > 2) { b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false'); }
    return b;
  }
  function langSelect() {
    var sel = h('select', { 'aria-label': t('console.settings.language') }, LANGS.map(function (l) { return h('option', { value: l.code, lang: l.code, text: langName(l), selected: l.code === LANG ? true : null }); }));
    sel.addEventListener('change', function () { setLang(sel.value); });
    return sel;
  }
  function setLang(l) {
    if (!STR[l] || !LANGS.some(function (x) { return x.code === l; })) return;
    closeMenu(false);
    LANG = l; root.lang = l; LS.setItem(K_LANG, l);
    translateStatic();
    if (S.auth) { drawNav(); drawLive(); render(); } else showSignin();
  }
  function back() {
    if (S.modals.length) { S.modals[S.modals.length - 1].close(); return true; }
    if (document.body.classList.contains('nav-open')) { document.body.classList.remove('nav-open'); return true; }
    return false;
  }
  // Closes the top dialog, else the phone menu, and says whether it closed anything. Escape uses it; it is also
  // put on window, where nothing in this repository calls it today.
  window.eemConsoleBack = back;

  // Sign-in.
  function showSignin(msg) {
    S.auth = '';
    $('app').hidden = true;
    $('boot').hidden = true;
    var box = $('signin');
    box.hidden = false;
    var mode = S.signMode || 'token';
    var err = h('div', { class: 'err-text', id: 'signErr', role: 'alert', text: msg || '' });
    var tokIn = h('input', { type: 'password', id: 'tokIn', class: 'mono', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', maxlength: '256' });
    var remember = h('input', { type: 'checkbox', id: 'remember' });
    var codeIn = h('input', { type: 'text', id: 'codeIn', class: 'mono', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'characters', maxlength: '12' });
    var seg = h('div', { class: 'seg', role: 'tablist' }, [
      h('button', { type: 'button', role: 'tab', 'aria-selected': String(mode === 'token'), class: mode === 'token' ? 'on' : '', text: t('console.signin.tabToken'), on: { click: function () { S.signMode = 'token'; showSignin(); } } }),
      h('button', { type: 'button', role: 'tab', 'aria-selected': String(mode === 'code'), class: mode === 'code' ? 'on' : '', text: t('console.signin.tabCode'), on: { click: function () { S.signMode = 'code'; showSignin(); } } })
    ]);
    var go = btn(mode === 'token' ? t('console.signin.go') : t('console.signin.open'), { cls: 'primary' });
    var form = mode === 'token'
      ? h('div', { class: 'form' }, [
        h('div', null, [h('label', { class: 'k', for: 'tokIn', text: t('console.signin.token') }), tokIn, mode === 'token' ? err : null]),
        h('label', { class: 'check', for: 'remember' }, [remember, h('span', { text: t('console.signin.remember') })]),
        h('div', { class: 'note', text: t('console.signin.tokenNote') }), go,
        h('details', null, [h('summary', { text: t('console.signin.where') }), h('ul', null, [
          h('li', { text: t('console.signin.where1') }),
          h('li', null, [t('console.signin.whereWin') + ' ', h('span', { class: 'mono', text: '%LOCALAPPDATA%\\EEM\\admin.token' })]),
          h('li', null, [t('console.signin.whereLinux') + ' ', h('span', { class: 'mono', text: '~/.config/eem/admin.token' })]),
          h('li', { text: t('console.signin.where2') }),
          h('li', { text: t('console.signin.where3') })
        ])])
      ])
      : h('div', { class: 'form' }, [
        h('div', null, [h('label', { class: 'k', for: 'codeIn', text: t('console.signin.code') }), codeIn, err]),
        h('div', { class: 'note', text: t('console.signin.codeNote') }), go
      ]);
    var mark = function (inp) { inp.setAttribute('aria-describedby', 'signErr'); if (err.textContent) inp.setAttribute('aria-invalid', 'true'); else inp.removeAttribute('aria-invalid'); };
    var submit = function () {
      err.textContent = '';
      if (mode === 'token') {
        var tk = tokIn.value.trim();
        if (!tk) { err.textContent = t('console.signin.empty'); tokIn.focus(); return; }
        busy(go, signInToken(tk, remember.checked).then(function (res) { if (res !== true) { err.textContent = res; tokIn.focus(); tokIn.select(); } }));
      } else {
        var c = codeIn.value.trim().toUpperCase();
        if (!/^[A-Z0-9]{4,12}$/.test(c)) { err.textContent = t('console.signin.badCode'); codeIn.focus(); return; }
        busy(go, signInCode(c).then(function (res) { if (res !== true) { err.textContent = res; codeIn.focus(); } }));
      }
    };
    go.addEventListener('click', submit);
    // Whatever writes the error text, the field's aria-invalid follows it.
    new MutationObserver(function () { mark(mode === 'token' ? tokIn : codeIn); }).observe(err, { childList: true, characterData: true, subtree: true });
    mark(mode === 'token' ? tokIn : codeIn);
    [tokIn, codeIn].forEach(function (i) { i.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); }); });
    var th = root.getAttribute('data-theme');
    fill(box, h('div', { class: 'signin-card enter' }, [
      h('div', { class: 'signin-tools' }, [
        langButton(true),
        btn('', { cls: 'ghost sm icon', icon: th === 'dark' ? 'sun' : 'moon', aria: t('console.theme.switch') }, function () { setTheme(th === 'dark' ? 'light' : 'dark'); showSignin(err.textContent); })
      ]),
      h('h1', { class: 'brand-line' }, [logo(), h('span', { class: 'bn', text: 'EEM' }), h('span', { class: 'bt', text: t('console.brandSub') })]),
      h('p', { class: 'sub', text: t('console.signin.sub') }),
      seg, form
    ]));
    document.title = t('console.signin.title') + ' - ' + t('console.brand');
    if (window.matchMedia && matchMedia('(hover: hover)').matches) (mode === 'token' ? tokIn : codeIn).focus();
  }
  // The admin key, an account's console key and a host pass all go in the same field: /admin/api/me says which.
  // `where`: absent, the sign-in form (the Remember box says where the key goes); 'tab', an invite just redeemed,
  // written to this tab only; 'stay', a key read back from storage at start, which is left exactly where it was.
  // Either way a key this browser already remembers is never overwritten or removed.
  function signInToken(tk, remember, where) {
    S.token = tk; S.code = '';
    return call('GET', '/admin/api/me').then(function (r) {
      // A server from before accounts has no /me: the overview answers for the admin key, as it always did.
      return r.status === 404 ? call('GET', '/admin/api/overview').then(function (o) { return o.status === 200 ? { status: 200, data: { who: { kind: 'owner', role: 'owner' } } } : o; }) : r;
    }).then(function (r) {
      if (r.status === 200 && r.data.who && r.data.who.kind && r.data.who.kind !== 'none') {
        // Remembered: localStorage. Otherwise sessionStorage, gone with the tab. Never both. A pass is never
        // remembered past the tab (short-lived, one session), and never pushes out a key remembered here.
        if (where === 'stay') { /* already stored where it belongs */ }
        else if (r.data.who.kind === 'pass' || where === 'tab') SS.setItem(K_TOKEN, tk);
        else {
          (remember ? LS : SS).setItem(K_TOKEN, tk);
          (remember ? SS : LS).removeItem(K_TOKEN);
        }
        S.who = r.data.who;
        if (S.who.kind === 'pass') { S.auth = 'pass'; S.memberSid = String(S.who.sessionId || ''); }
        else S.auth = 'token';
        return started().then(function () { return true; });
      }
      S.token = '';
      if (r.status === 429) return t('console.err.rate-limited');
      return t('console.signin.refused');
    }, function () { S.token = ''; return t('console.net.down'); });
  }
  function signInCode(c) {
    S.code = c; S.token = '';
    return call('GET', '/admin/api/session').then(function (r) {
      if (r.status === 200 && r.data.session && r.data.session.sessionId) {
        SS.setItem(K_CODE, c);
        S.auth = 'code'; S.memberSid = String(r.data.session.sessionId);
        return started().then(function () { return true; });
      }
      S.code = '';
      if (r.status === 429) return t('console.err.rate-limited');
      return t('console.signin.codeRefused');
    }, function () { S.code = ''; return t('console.net.down'); });
  }
  // `dead`: the key that failed, when S.token no longer holds it (a stored key refused at start).
  function signOut(msg, dead) {
    // A pass ending signs out the pass, not the key this browser remembers (or held for this tab) beside it.
    // Any other key goes from where it is stored, and only it: an invite's account signing out leaves the
    // owner's remembered key alone, and a key held aside for this tab comes back.
    var gone = S.token || dead || '';
    var held = SS.getItem(K_HELD);
    SS.removeItem(K_HELD);
    if (S.auth === 'pass') {
      if (held) SS.setItem(K_TOKEN, held); else SS.removeItem(K_TOKEN);
    } else {
      if (gone && LS.getItem(K_TOKEN) === gone) LS.removeItem(K_TOKEN);
      if (gone && SS.getItem(K_TOKEN) === gone) SS.removeItem(K_TOKEN);
      if (held && !SS.getItem(K_TOKEN)) SS.setItem(K_TOKEN, held);
    }
    SS.removeItem(K_CODE);
    S.token = ''; S.code = ''; S.auth = ''; S.who = null; S.me = null; S.live = null; S.accounts = null; S.audit = null; S.people = null; S.serverAllow = null; S.ov = null; S.clients = null; S.sess = {}; S.log = []; S.logSeq = 0; S.server = null; S.caps = {};
    while (S.modals.length) S.modals[0].close();
    showSignin(msg);
  }
  // Several polls in flight can all come back admin-denied at once: the latch lets the first one sign out and
  // swallows the rest.
  var expiring = false;
  function expired() {
    if (expiring || !S.auth) return;
    expiring = true;
    setTimeout(function () { expiring = false; }, 500);
    signOut(S.auth === 'code' ? t('console.signin.codeExpired') : t('console.signin.expired'));
  }
  function started() {
    $('signin').hidden = true;
    $('boot').hidden = true;
    $('app').hidden = false;
    var p = isAdmin() ? loadCaps().then(loadOverview) : S.auth === 'pass' ? loadCaps().then(loadMe) : Promise.resolve();
    return p.then(function () { onRoute(); }, function () { onRoute(); });
  }
  /** `#pass=...` (a host pass from the game or the app) and `#invite=...` (an account's invite) ride after `#`, so no
   *  server log holds them; they leave the address bar before anything else happens. */
  function takeFragment() {
    var hash = location.hash || '';
    // Any #pass= or #invite=, well formed or mangled, leaves the address bar and the history first: a cut or
    // padded secret is still most of a secret.
    if (!/^#(pass|invite)=/.test(hash)) return null;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (_) { location.hash = ''; }
    var m = /^#(pass|invite)=([A-Za-z0-9_]{8,128})$/.exec(hash);
    return m ? { kind: m[1], value: m[2] } : null;
  }
  /** An invite opened in a browser that already holds a key asks first, as a pass does (takePass): redeeming
   *  spends the invite and signs this tab in as the new account. The key held here is never deleted. */
  function takeInvite(code) {
    var held = SS.getItem(K_TOKEN) || LS.getItem(K_TOKEN) || '';
    if (!held) { redeemInvite(code); return; }
    confirmBox({ title: t('console.invite.switchTitle'), body: [t('console.invite.switchBody')], ok: t('console.invite.switch') }).then(function (yes) {
      if (!yes) { boot(); return; }
      // A key held for this tab only is set aside, as for a pass, and comes back when the new account signs out.
      var tabKey = SS.getItem(K_TOKEN) || '';
      if (tabKey && tabKey.indexOf('eemp_') !== 0 && tabKey !== LS.getItem(K_TOKEN)) SS.setItem(K_HELD, tabKey);
      redeemInvite(code);
    });
  }
  function redeemInvite(code) {
    return call('POST', '/admin/api/accounts/redeem', { invite: code }).then(function (r) {
      var o = outcome(r);
      if (!o.ok) { showSignin(r.status === 429 ? t('console.err.rate-limited') : t('console.invite.refused')); return; }
      var tk = String(o.raw.token || '');
      return signInToken(tk, false, 'tab').then(function (res) {
        if (res !== true) { showSignin(res); return; }
        showKeyOnce(t('console.invite.title'), [t('console.invite.body', String((o.raw.account || {}).name || ''), roleText((o.raw.account || {}).role))], tk, function (keep) {
          if (keep) { LS.setItem(K_TOKEN, tk); SS.removeItem(K_TOKEN); }
        });
      });
    }, function () { showSignin(t('console.net.down')); });
  }
  /** A secret the server shows once: copy button, and a plain word that it will not be shown again. */
  function showKeyOnce(title, paras, key, done) {
    var keep = h('input', { type: 'checkbox' });
    var box = h('input', { type: 'text', class: 'mono grow', readonly: true, value: key, 'aria-label': title, spellcheck: 'false' });
    var m = modal({ title: title, body: h('div', { class: 'form' }, paras.map(function (p) { return h('p', { text: p }); }).concat([
      h('div', null, [h('label', { class: 'k', text: t('console.key.label') }), h('div', { class: 'toolbar' }, [box, btn(t('console.key.copy'), { icon: 'copy' }, function () { copyText(key); })])]),
      h('div', { class: 'notice warn' }, [icon('alert'), h('span', { class: 'grow', text: t('console.key.once') })]),
      done ? h('label', { class: 'check' }, [keep, h('span', { text: t('console.key.remember') })]) : null
    ])), foot: [btn(t('console.key.done'), { cls: 'primary' }, function () { m.close(); })], onClose: function () { if (done) done(keep.checked); } });
    return m;
  }
  /** Who a credential is, asked without signing in with it: the pass in a link is checked before anything changes. */
  function whoIs(tk) {
    var keep = S.token;
    S.token = tk;
    var p = call('GET', '/admin/api/me');
    S.token = keep;
    return p.then(function (r) { return r.status === 200 && r.data.who ? r.data.who : null; }, function () { return null; });
  }
  /** A `#pass=` link. A pass that does not open anything changes nothing. With a key already signed in on this
   *  browser, the person chooses: the key stays either way (remembered, or held for this tab until the pass ends). */
  function takePass(pass, done) {
    var held = SS.getItem(K_TOKEN) || LS.getItem(K_TOKEN) || '';
    if (held === pass) { done(); return; }
    whoIs(pass).then(function (w) {
      if (!w || w.kind !== 'pass') { showSignin(t('console.pass.refused')); return; }
      var use = function () {
        // Held for this tab only when it is not already remembered here: the remembered one stays where it is.
        var tabKey = SS.getItem(K_TOKEN) || '';
        if (tabKey && tabKey.indexOf('eemp_') !== 0 && tabKey !== LS.getItem(K_TOKEN)) SS.setItem(K_HELD, tabKey);
        SS.setItem(K_TOKEN, pass);
        done();
      };
      if (!held || held.indexOf('eemp_') === 0) { use(); return; }
      whoIs(held).then(function (hw) {
        if (!hw || hw.kind === 'pass') { use(); return; }
        confirmBox({ title: t('console.pass.switchTitle'), body: [t('console.pass.switchBody', String(w.sessionId || ''))], ok: t('console.pass.switch') }).then(function (yes) {
          if (yes) use(); else done();
        });
      });
    });
  }
  function boot() {
    var frag = takeFragment();
    if (frag && frag.kind === 'invite') { takeInvite(frag.value); return; }
    if (frag && frag.kind === 'pass') { takePass(frag.value, boot); return; }
    var tk = SS.getItem(K_TOKEN) || LS.getItem(K_TOKEN) || '';
    var code = SS.getItem(K_CODE) || '';
    var attempt = function () {
      if (tk) return signInToken(tk, false, 'stay').then(function (r) {
        if (r === true) return;
        // A pass that died while the tab was away: it alone goes, and a key kept beside it signs in again.
        if (tk.indexOf('eemp_') === 0) {
          S.auth = 'pass';
          signOut(t('console.pass.ended'));
          if (SS.getItem(K_TOKEN) || LS.getItem(K_TOKEN)) boot();
          return;
        }
        signOut(t('console.signin.expired'), tk);
      });
      // No stored token: a server with none configured (loopback only), or the EEM app's proxy, answers anyway.
      return call('GET', '/admin/api/overview').then(function (r) {
        if (r.status === 200) { S.auth = onServerOrigin ? 'open' : 'proxy'; return started(); }
        if (code) return signInCode(code).then(function (res) { if (res !== true) { SS.removeItem(K_CODE); S.signMode = 'code'; showSignin(res); } });
        showSignin();
      }, function () { showSignin(t('console.net.down')); });
    };
    attempt();
  }

  // Rendering.
  function page(title, sub, acts, kids, crumb) {
    var flash = h('div', { id: 'flash', hidden: true });
    var el = h('div', { class: 'page' }, [
      h('div', { class: 'page-head' }, [
        h('div', { class: 'titles' }, [crumb || null, h('h1', { text: title }), sub ? h('div', { class: 'sub' }, sub) : null]),
        acts && acts.length ? h('div', { class: 'acts' }, acts) : null
      ]),
      flash,
      h('div', { class: 'stack cascade' }, kids)
    ]);
    drawFlash(flash);
    drawTop(title);
    return el;
  }
  // A poll redraws only when what the views read has changed: the signature is that state as JSON. The sort order,
  // the picked branch and the compare points are not in it; the clicks that change them call render(true).
  var lastSig = '';
  function render(force) {
    if (!S.auth) return;
    var r = S.route;
    var sig = JSON.stringify([r, LANG, S.who, S.live, S.accounts, S.audit, S.people, S.bans, S.ov, S.clients, r.sid ? S.sess[r.sid] : null, S.lobbies, S.server, S.trash, r.view === 'overview' ? S.metrics : 0, r.view === 'logs' ? [S.log.length, S.logLevel, S.logFilter, S.logPaused] : 0, S.verFilter, S.sessFilter, S.caps]);
    if (!force && sig === lastSig) return;
    var main = $('main');
    var a = document.activeElement;
    // A poll does not redraw under somebody typing or choosing, nor behind an open dialog.
    if (!force && a && main.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return;
    if (!force && S.modals.length) return;
    lastSig = sig;
    var keep = force ? 0 : main.scrollTop;
    var node;
    if (r.view === 'overview') node = viewOverview();
    else if (r.view === 'sessions') node = viewSessions();
    else if (r.view === 'session') node = viewSession(r.sid, r.tab);
    else if (r.view === 'clients') node = viewClients();
    else if (r.view === 'logs') node = viewLogs();
    else if (r.view === 'trash') node = viewTrash();
    else if (r.view === 'accounts') node = viewAccounts();
    else if (r.view === 'people') node = viewPeople();
    else node = viewSettings();
    // A poll's redraw keeps still: without this the page would replay its entrance every five seconds.
    if (!force) { var c = node.querySelector('.cascade'); if (c) c.classList.remove('cascade'); node.classList.add('still'); }
    fill(main, node);
    main.scrollTop = keep;
    drawNav();
    drawLive();
  }
  function onRoute() {
    var r = route(location.hash);
    // A join-code member sees one session and the settings page. Any other hash lands on their session, and the
    // session's settings tab (admin only) falls back to members.
    if (scoped() && !(r.view === 'session' || r.view === 'settings')) r = { view: 'session', sid: S.memberSid, tab: r.tab || (S.auth === 'pass' ? 'members' : 'versions') };
    if (r.view === 'session' && !r.sid) {
      var sid = scoped() ? S.memberSid : pickSession();
      if (!sid) { location.replace('#sessions'); return; }
      location.replace('#sessions/' + sid + '/' + r.tab);
      return;
    }
    if (scoped() && r.view === 'session' && r.sid !== S.memberSid) r.sid = S.memberSid;
    if (r.view === 'session' && S.auth === 'code' && r.tab === 'settings') r.tab = 'members';
    if (r.view === 'session' && S.auth === 'pass' && PASS_TABS.indexOf(r.tab) < 0) r.tab = 'members';
    // Places this account's role does not open land on the overview (the server would refuse them anyway).
    if ((r.view === 'accounts' && rank() < 2) || (r.view === 'people' && rank() < 1) || (r.view === 'logs' && rank() < 2 && isAdmin())) r = { view: 'overview' };
    S.route = r;
    document.body.classList.remove('nav-open');
    render(true);
    tick(true);
  }
  var PASS_TABS = ['members', 'versions', 'settings'];
  function pickSession() {
    var list = (S.ov && S.ov.sessions) || [];
    if (!list.length) return '';
    var best = list[0];
    list.forEach(function (s) { if (online(s) > online(best)) best = s; });
    return best.sessionId;
  }

  // Polling: every 2 s on the logs, 5 s elsewhere, 4 s while the server is unreachable. A hidden tab keeps the
  // timer but skips the fetch.
  var timer = null;
  function tick(now) {
    clearTimeout(timer);
    if (!S.auth) return;
    var r = S.route;
    var ms = r.view === 'logs' ? 2000 : 5000;
    if (!S.online) ms = 4000;
    var job;
    if (document.hidden && !now) job = Promise.resolve();
    else if (r.view === 'session') job = loadSession(r.sid, r.tab);
    else if (r.view === 'logs') job = S.logPaused && !now ? Promise.resolve() : loadLog();
    else if (r.view === 'trash') job = Promise.all([loadTrash(), S.ov ? null : loadOverview()]);
    else if (r.view === 'accounts') job = loadAccounts();
    else if (r.view === 'people') job = loadPeople();
    else if (r.view === 'settings' && isAdmin()) job = Promise.all([loadLive(), loadOverview(), loadServerAllow()]);
    else if (isAdmin()) job = loadOverview();
    else job = Promise.resolve();
    job.then(function () { render(); }, function () { render(); });
    timer = setTimeout(function () { tick(false); }, ms);
  }

  // Overview.
  function viewOverview() {
    if (!S.ov) return page(t('console.overview.title'), null, null, [skeleton(), skeleton()]);
    var ov = S.ov, list = ov.sessions || [];
    var members = list.reduce(function (n, s) { return n + online(s); }, 0);
    var srv = S.server || {};
    var serverVer = srv.serverVersion || (S.health && S.health.serverVersion) || '';
    var sub = [t('console.overview.sub', ov.eem || '?', ov.protocol, fmtDur(ov.uptime))];
    var warn = S.auth === 'open' ? h('div', { class: 'notice warn' }, [icon('alert'), h('span', { class: 'grow', text: t('console.overview.openWarn') })]) : null;
    var stats = h('div', { class: 'stats' }, [
      stat(fmtNum(list.length), t('console.stat.sessions')),
      stat(fmtNum(members), t('console.stat.members')),
      stat(S.clients ? fmtNum(S.clients.length) : '-', t('console.stat.clients')),
      stat(fmtDur(ov.uptime), t('console.stat.uptime'))
    ]);
    var addrs = shareRows(srv);
    var share = group(t('console.share.title'), h('div', null, addrs.length ? addrs : [h('div', { class: 'group-body note', text: t('console.share.unknown') })]));
    var unavailable = h('span', { class: 'dim', text: t('console.unavailable') });
    var server = group(t('console.server.title'), h('div', { class: 'fields' }, [
      field(t('console.server.eem'), h('span', { class: 'mono', text: ov.eem || '?' })),
      field(t('console.server.protocol'), h('span', { class: 'mono', text: String(ov.protocol) })),
      field(t('console.server.build'), serverVer ? h('span', { class: 'mono', text: serverVer }) : unavailable.cloneNode(true)),
      field(t('console.server.mode'), modeText()),
      field(t('console.server.token'), tokenBadge()),
      field(t('console.server.memory'), srv.memory && typeof srv.memory.rss === 'number' ? h('span', { class: 'num', text: fmtBytes(srv.memory.rss) }) : unavailable.cloneNode(true)),
      field(t('console.server.data'), srv.data && typeof srv.data.bytes === 'number' ? h('span', { class: 'num', text: fmtBytes(srv.data.bytes) }) : unavailable.cloneNode(true))
    ]));
    var top = list.slice().sort(function (a, b) { return online(b) - online(a) || b.revision - a.revision; }).slice(0, 8);
    var disk = ov.disk || srv.disk || null;
    var full = disk && typeof disk.capBytes === 'number' && disk.usedBytes >= disk.capBytes;
    var fullWarn = full ? h('div', { class: 'notice bad', role: 'alert' }, [icon('alert'), h('span', { class: 'grow', text: t('console.data.full') })]) : null;
    var sessions = group(t('console.overview.sessions'), top.length ? sessionTable(top) : empty(t('console.sessions.none'), t('console.sessions.noneHint')),
      h('a', { href: '#sessions', class: 'btn ghost sm', text: t('console.overview.all') }));
    var lower = [healthGroup(), dataGroup(disk)].filter(Boolean);
    return page(t('console.overview.title'), sub, null, [warn, fullWarn, stats, h('div', { class: 'split' }, [share, server]), lower.length ? h('div', { class: 'split' }, lower) : null, sessions]);
  }
  /** Connections, this minute's traffic and every refusal since start, by code: what an admin checks first when
   * players say they cannot get in. */
  function healthGroup() {
    var m = S.metrics;
    if (!m) return null;
    var lim = (S.server && S.server.limits) || {};
    var codes = Object.keys(m.refusals).filter(function (k) { return m.refusals[k] > 0; }).sort(function (a, b) { return m.refusals[b] - m.refusals[a] || a.localeCompare(b); });
    var limited = codes.filter(function (k) { return /rate-limited|slow|flood|too-many/.test(k); }).reduce(function (n, k) { return n + m.refusals[k]; }, 0);
    var list = codes.length ? h('ul', { class: 'refusals' }, codes.slice(0, 12).map(function (k) {
      return h('li', null, [h('span', { class: 'mono', text: k }), h('span', { class: 'num', text: fmtNum(m.refusals[k]) })]);
    })) : h('span', { class: 'dim', text: t('console.health.noRefusals') });
    var n = m.now || {};
    return group(t('console.health.title'), h('div', { class: 'fields' }, [
      field(t('console.health.connections'), h('span', { class: 'num', text: fmtNum(m.clients) + (typeof lim.maxClients === 'number' ? ' / ' + fmtNum(lim.maxClients) : '') })),
      field(t('console.health.traffic'), h('span', { text: t('console.health.trafficVal', fmtNum(n.opsIn || 0), fmtBytes(n.bytesIn || 0), fmtBytes(n.bytesOut || 0)) })),
      field(t('console.health.opTime'), h('span', { text: t('console.health.opTimeVal', fmtNum(n.avgOpMs || 0), fmtNum(n.maxOpMs || 0)) })),
      field(t('console.health.rateLimited'), limited ? badge(fmtNum(limited), 'amber') : h('span', { class: 'num', text: '0' })),
      field(t('console.health.refusals'), list)
    ]));
  }
  /** The data cap against what the projects take, retention, and the trash. */
  function dataGroup(disk) {
    if (!disk) return null;
    var capped = typeof disk.capBytes === 'number' && disk.capBytes > 0;
    var used = Number(disk.usedBytes) || 0;
    var bar = capped ? h('meter', { min: '0', max: String(disk.capBytes), value: String(Math.min(used, disk.capBytes)), low: String(disk.capBytes * 0.75), high: String(disk.capBytes * 0.9), optimum: '0',
      'aria-label': t('console.data.near', fmtNum(Math.round(used / disk.capBytes * 100))) }) : null;
    var tr = S.trash;
    var trashText = tr ? t('console.data.trashSum', fmtNum((tr.items || []).length), fmtBytes(tr.bytes || 0)) : t('console.unavailable');
    return group(t('console.data.title'), h('div', { class: 'fields' }, [
      field(t('console.data.used'), [h('span', { class: 'num', text: fmtBytes(used) }), capped ? h('span', { class: 'dim', text: ' / ' + fmtBytes(disk.capBytes) }) : null, bar]),
      field(t('console.data.cap'), capped ? h('span', { text: t('console.data.near', fmtNum(Math.round(used / disk.capBytes * 100))) }) : h('span', { class: 'dim', text: t('console.data.noCap') }), t('console.data.capWhy')),
      field(t('console.data.retention'), h('span', { text: disk.retentionDays > 0 ? t('console.data.retentionOn', fmtNum(disk.retentionDays)) : t('console.data.retentionOff') })),
      S.caps.trash ? field(t('console.data.trash'), [h('span', { text: trashText }), h('a', { href: '#trash', class: 'btn ghost sm', text: t('console.data.trashOpen') })]) : null
    ]), null);
  }
  function stat(v, k, unit) { return h('div', null, [h('div', { class: 'v' }, [v, unit ? h('small', { text: unit }) : null]), h('div', { class: 'k', text: k })]); }
  function modeText() {
    var m = (S.server && S.server.mode) || (S.health && S.health.mode) || '';
    if (!m) return h('span', { class: 'dim', text: t('console.unavailable') });
    return h('span', { text: has('console.mode.' + m) ? t('console.mode.' + m) : m });
  }
  function tokenBadge() {
    if (S.auth === 'open') return badge(t('console.token.none'), 'amber');
    if (S.auth === 'proxy') return badge(t('console.token.app'), 'green');
    return badge(t('console.token.set'), 'green');
  }
  function shareRows(srv) {
    var rows = [];
    var push = function (what, url) {
      rows.push(h('div', { class: 'addr' }, [h('span', { class: 'what', text: what }), h('span', { class: 'mono', text: url }),
        btn('', { cls: 'ghost sm icon', icon: 'copy', aria: t('console.copyThis', url) }, function () { copyText(url); })]));
    };
    var a = srv.addresses || {};
    if (a.public) push(t('console.share.public'), String(a.public));
    if (a.tunnel) push(t('console.share.tunnel'), String(a.tunnel));
    (Array.isArray(a.lan) ? a.lan : []).forEach(function (u) { push(t('console.share.lan'), String(u)); });
    if (!rows.length && onServerOrigin && S.auth !== 'proxy') {
      var secure = location.protocol === 'https:';
      push(secure ? t('console.share.thisSecure') : t('console.share.this'), (secure ? 'wss://' : 'ws://') + location.host + '/');
    }
    if (onServerOrigin && S.auth !== 'proxy') push(t('console.share.health'), location.protocol + '//' + location.host + '/v1/health');
    return rows;
  }

  // Sessions.
  function sessionTable(list) {
    var rows = list.map(function (s) {
      var l = S.lobbies[s.sessionId] || {};
      var d = detailOf(s.sessionId);
      var title = titleOf(s.sessionId);
      var href = '#sessions/' + s.sessionId;
      var tr = h('tr', { class: 'row-link' }, [
        h('td', { class: 'name' }, [h('a', { class: 'name-link', href: href, text: title || s.sessionId }),
          title ? h('div', { class: 'mono dim', text: s.sessionId }) : null,
          h('div', { class: 'row-sub', text: t('console.sessions.rowSub', online(s), s.maxPlayers, fmtNum(s.revision)) }),
          d ? h('div', { class: 'row-sub', text: t('console.sessions.rowSub2', fmtBytes(d.diskBytes), fmtAgo(d.lastAt)) }) : null]),
        h('td', { class: 'num', text: online(s) + ' / ' + s.maxPlayers }),
        h('td', { class: 'num', text: fmtNum(s.revision) }),
        h('td', { class: 'num', text: rateText(s.sessionId) }),
        h('td', { class: 'num', text: typeof l.branches === 'number' ? fmtNum(l.branches) : '-' }),
        h('td', null, accessBadges(s, l)),
        h('td', { class: 'dim', text: l.hostName || '' }),
        h('td', { class: 'dim', text: l.map || '' }),
        h('td', { class: 'num', text: d ? fmtBytes(d.diskBytes) : '-' }),
        h('td', { class: 'dim', text: d ? fmtAgo(d.lastAt) : '' }),
        h('td', { class: 'dim', text: fmtAgo(s.createdAt) })
      ]);
      tr.addEventListener('click', function (e) { if (!e.target.closest('a,button')) location.hash = href; });
      return tr;
    });
    return h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, [
      h('thead', null, h('tr', null, [th(t('console.col.session')), th(t('console.col.online'), 'num'), th(t('console.col.revision'), 'num'),
        th(t('console.col.opsRate'), 'num'), th(t('console.col.branches'), 'num'), th(t('console.col.access')), th(t('console.col.host')), th(t('console.col.terrain')), th(t('console.col.size'), 'num'), th(t('console.col.lastActive')), th(t('console.col.created'))])),
      h('tbody', null, rows)
    ]));
  }
  function th(text, cls) { return h('th', { scope: 'col', class: cls || null, text: text }); }
  function accessBadges(s, l) {
    var out = [];
    if (l && l.visibility) out.push(badge(l.visibility === 'public' ? t('console.vis.public') : t('console.vis.private'), l.visibility === 'public' ? 'blue' : null));
    out.push(s.hasPassword ? badge(t('console.access.password'), 'green') : badge(t('console.access.noPassword')));
    var d = detailOf(s.sessionId);
    // Shared code runs on every member's PC: worth seeing at a glance, so it is the coloured one.
    if (d && typeof d.codeShared === 'boolean') out.push(d.codeShared ? badge(t('console.access.codeOn'), 'amber') : badge(t('console.access.codeOff')));
    if (d && d.project && d.project.frozen) out.push(badge(t('console.access.frozen'), 'red'));
    if (s.locked) out.push(badge(t('console.access.locked'), 'red'));
    if (s.allowList) out.push(badge(t('console.access.listed'), 'amber'));
    return h('span', { class: 'chips' }, out);
  }
  function detailOf(sid) { return (S.ov && S.ov.details && S.ov.details[sid]) || null; }
  function viewSessions() {
    if (!S.ov) return page(t('console.sessions.title'), null, null, [skeleton()]);
    var all = S.ov.sessions || [];
    var q = S.sessFilter.toLowerCase();
    var list = all.filter(function (s) {
      if (!q) return true;
      var l = S.lobbies[s.sessionId] || {};
      return (s.sessionId + ' ' + (s.code || '') + ' ' + titleOf(s.sessionId) + ' ' + (l.map || '') + ' ' + (l.hostName || '')).toLowerCase().indexOf(q) >= 0;
    });
    var SORTS = {
      online: function (a, b) { return online(b) - online(a) || (rateOf(b.sessionId) || 0) - (rateOf(a.sessionId) || 0); },
      rate: function (a, b) { return (rateOf(b.sessionId) || 0) - (rateOf(a.sessionId) || 0) || online(b) - online(a); },
      revision: function (a, b) { return b.revision - a.revision; },
      active: function (a, b) { return ((detailOf(b.sessionId) || {}).lastAt || 0) - ((detailOf(a.sessionId) || {}).lastAt || 0); },
      size: function (a, b) { return ((detailOf(b.sessionId) || {}).diskBytes || 0) - ((detailOf(a.sessionId) || {}).diskBytes || 0); },
      newest: function (a, b) { return b.createdAt - a.createdAt; },
      oldest: function (a, b) { return a.createdAt - b.createdAt; },
      name: function (a, b) { return (titleOf(a.sessionId) || a.sessionId).localeCompare(titleOf(b.sessionId) || b.sessionId); }
    };
    list = list.slice().sort(SORTS[S.sessSort] || SORTS.online);
    var sort = h('select', { 'aria-label': t('console.sessions.sort') }, Object.keys(SORTS).map(function (k) {
      return h('option', { value: k, text: t('console.sort.' + k), selected: S.sessSort === k ? true : null });
    }));
    sort.addEventListener('change', function () { S.sessSort = sort.value; render(true); });
    var search = h('input', { type: 'search', class: 'grow', placeholder: t('console.sessions.search'), 'aria-label': t('console.sessions.search'), value: S.sessFilter });
    // render(true) rebuilds the page, this input included: focus and caret are put back on the new one.
    search.addEventListener('input', function () { S.sessFilter = search.value; clearTimeout(search.tm); search.tm = setTimeout(function () { render(true); var s2 = document.querySelector('main input[type=search]'); if (s2) { s2.focus(); s2.setSelectionRange(s2.value.length, s2.value.length); } }, 160); });
    var body = all.length === 0 ? h('div', { class: 'table-wrap' }, empty(t('console.sessions.none'), t('console.sessions.noneHint')))
      : list.length === 0 ? h('div', { class: 'table-wrap' }, empty(t('console.sessions.noMatch'), t('console.sessions.noMatchHint')))
        : sessionTable(list);
    return page(t('console.sessions.title'), [tn('console.sessions.count', all.length)], null, [h('div', { class: 'toolbar' }, [search, sort]), body]);
  }

  function viewSession(sid, tab) {
    var x = sessOf(sid);
    var s = sessionById(sid);
    var git = x.git;
    var code = scoped();
    var pass = S.auth === 'pass';
    var crumb = code ? null : h('a', { class: 'crumb', href: '#sessions', text: t('console.sessions.title') });
    if (x.err === 'unknown-session' || (S.ov && !s && !code && git === null && x.err)) {
      return page(sid, null, null, [h('div', { class: 'table-wrap' }, empty(t('console.session.gone'), t('console.session.goneHint'), h('a', { class: 'btn', href: '#sessions', text: t('console.sessions.title') })))], crumb);
    }
    if (!git) return page(titleOf(sid) || sid, null, null, [skeleton(), skeleton()], crumb);
    var l = S.lobbies[sid] || {};
    var title = titleOf(sid) || sid;
    var players = git.players || [];
    var on = players.filter(function (p) { return p.connected; }).length;
    var snaps = git.snapshots || [];
    var branches = git.branches || [];
    var subBits = [h('span', { class: 'mono', text: sid })];
    if (s && s.code && !code) subBits.push(' · ', t('console.session.code') + ' ', h('span', { class: 'mono', text: s.code }));
    if (l.map) subBits.push(' · ', l.map);
    var acts = [];
    if (!code && dataOk()) {
      acts.push(btn(t('console.versions.save'), { cls: 'primary', icon: 'check' }, function (e, b) { saveVersion(sid, b); }));
      acts.push(btn(t('console.export.button'), { icon: 'down' }, function () { exportDialog(sid); }));
      acts.push(btn(t('console.session.close'), { cls: 'danger' }, function (e, b) { closeSession(sid, title, b); }));
    } else if (S.auth === 'code') {
      acts.push(btn(t('console.export.button'), { icon: 'down' }, function () { exportDialog(sid); }));
    }
    // Ended on the server, then here: the link stops working for anyone who has it.
    if (pass) acts.push(btn(t('console.pass.end'), { cls: 'ghost' }, function (e, b) {
      busy(b, api('POST', '/admin/api/me', { action: 'end' }).then(function (r) {
        if (outcome(r).ok) signOut(t('console.pass.ended')); else report('bad', errText(outcome(r)));
      }, function (e2) { if (e2 && e2.code !== 'denied') report('bad', errText(e2)); }));
    }));
    var stats = h('div', { class: 'stats' }, [
      stat(on + (s ? ' / ' + s.maxPlayers : ''), t('console.stat.online')),
      stat(fmtNum(git.revision), t('console.stat.revision')),
      stat(rateText(sid), t('console.stat.opsRate'), t('console.unit.perMin')),
      stat(fmtNum(branches.length), t('console.stat.branches')),
      stat(fmtNum(snaps.length), t('console.stat.versions'))
    ]);
    var TABS = [['members', players.length], ['versions', snaps.length], ['branches', branches.length], ['activity', null], ['files', null], ['settings', null]]
      .filter(function (x2) { return pass ? PASS_TABS.indexOf(x2[0]) >= 0 : !(code && x2[0] === 'settings'); });
    var tabs = h('div', { class: 'tabs', role: 'tablist' }, TABS.map(function (x2) {
      return h('a', { class: 'tab' + (tab === x2[0] ? ' active' : ''), role: 'tab', 'aria-selected': String(tab === x2[0]), href: '#sessions/' + sid + '/' + x2[0] },
        [t('console.tab.' + x2[0]), typeof x2[1] === 'number' ? h('span', { class: 'n', text: fmtNum(x2[1]) }) : null]);
    }));
    var body;
    if (tab === 'versions') body = tabVersions(sid, git);
    else if (tab === 'branches') body = tabBranches(sid, git, x);
    else if (tab === 'activity') body = tabActivity(sid, x);
    else if (tab === 'files') body = tabFiles(sid, x);
    else if (tab === 'settings') body = tabSettings(sid, s, l, x);
    else body = tabMembers(sid, git, x);
    var readOnly = pass ? h('div', { class: 'notice' }, [icon('lock'), h('span', { class: 'grow', text: t('console.pass.notice', fmtUntil(S.who && S.who.expiresAt)) })])
      : code ? h('div', { class: 'notice' }, [icon('lock'), h('span', { class: 'grow', text: t('console.session.readOnly') })]) : null;
    var d = detailOf(sid);
    if (d) {
      stats.appendChild(stat(fmtBytes(d.diskBytes), t('console.stat.disk')));
      stats.appendChild(stat(fmtAgo(d.lastAt), t('console.stat.lastActive')));
    }
    // Another server took the project: this one takes no edit until the host takes it back.
    var frozen = !code && dataOk() && d && d.project && d.project.frozen && S.caps.reclaim ? h('div', { class: 'notice bad', role: 'alert' }, [icon('alert'),
      h('div', { class: 'grow' }, [h('strong', { text: t('console.frozen.title') }), h('div', { text: t('console.frozen.body') })]),
      btn(t('console.frozen.reclaim'), { cls: 'danger', icon: 'undo' }, function (e, b) { reclaim(sid, title, b); })]) : null;
    return page(title, subBits, acts, [readOnly, frozen, stats, h('div', null, [tabs, body])], crumb);
  }
  function reclaim(sid, title, b) {
    confirmBox({ title: t('console.frozen.confirm', title), body: [t('console.frozen.confirmBody')], ok: t('console.frozen.reclaim'), danger: true }).then(function (yes) {
      if (yes) act(b, 'POST', '/admin/api/project/reclaim', { sessionId: sid }, function (o) { return t('console.frozen.done', title, fmtNum(o.raw.epoch)); });
    });
  }

  // Trash.
  function viewTrash() {
    var tr = S.trash;
    if (!S.caps.trash) return page(t('console.trash.title'), null, null, [h('div', { class: 'table-wrap' }, empty(t('console.unavailable'), ''))]);
    if (!tr) return page(t('console.trash.title'), null, null, [skeleton()]);
    var items = tr.items || [];
    var body = !items.length ? h('div', { class: 'table-wrap' }, empty(t('console.trash.none'), t('console.trash.noneHint'))) : h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, [
      h('thead', null, h('tr', null, [th(t('console.col.session')), th(t('console.col.terrain')), th(t('console.col.size'), 'num'), th(t('console.col.trashed')), th(t('console.col.expires')), th('')])),
      h('tbody', null, items.map(function (it) {
        var name = it.title || it.sessionId || it.projectId;
        return h('tr', null, [
          h('td', { class: 'name' }, [name, h('div', { class: 'mono dim', text: it.sessionId || it.projectId }),
            h('div', { class: 'row-sub', text: t('console.trash.rowSub', fmtBytes(it.bytes), fmtUntil(it.expiresAt)) })]),
          h('td', { class: 'dim', text: it.world || '' }),
          h('td', { class: 'num', text: fmtBytes(it.bytes) }),
          h('td', { class: 'dim', text: fmtAgo(it.trashedAt) }),
          h('td', { class: 'dim', text: fmtUntil(it.expiresAt) }),
          h('td', { class: 'acts' }, btn(t('console.trash.restore'), { icon: 'undo' }, function (e, b) { restoreTrash(it, name, b); }))
        ]);
      }))
    ]));
    return page(t('console.trash.title'), [t('console.trash.sub')], null, [body]);
  }
  function restoreTrash(it, name, b) {
    confirmBox({ title: t('console.trash.restoreTitle', name), body: [t('console.trash.restoreBody')], ok: t('console.trash.restore') }).then(function (yes) {
      if (!yes) return;
      act(b, 'POST', '/admin/api/trash/restore', { name: it.name }, t('console.trash.restored', name)).then(function (o) {
        // Done on the server's answer: the list is read again rather than edited here.
        if (o.ok) { S.trash = null; loadTrash().then(function () { render(true); }); }
      });
    });
  }

  function tabMembers(sid, git, x) {
    var byAuthor = {};
    ((x && x.act && x.act.authors) || []).forEach(function (a) { if (a && a.clientId) byAuthor[a.clientId] = a; });
    var players = (git.players || []).slice().sort(function (a, b) { return (b.connected ? 1 : 0) - (a.connected ? 1 : 0) || String(a.name).localeCompare(String(b.name)); });
    var admin = canManage();
    var known = (x && x.people) || {};
    if (!players.length) return h('div', { class: 'stack' }, [h('div', { class: 'table-wrap' }, empty(t('console.members.none'), t('console.members.noneHint'))), admin ? bansGroup(sid) : null]);
    var rows = players.map(function (p) {
      var name = p.name && p.name !== p.clientId ? p.name : shortId(p.clientId);
      var actions = [];
      // A moderator gives roles up to editor and leaves the host and session admins alone (a session
      // admin opens doors a moderator may not; the server refuses the rest anyway).
      var mod = S.auth === 'token' && rank() === 1;
      var hands = admin && !(mod && (p.role === 'host' || p.role === 'admin'));
      if (hands && S.caps.role) {
        var sel = h('select', { 'aria-label': t('console.members.roleOf', name) }, (mod ? ['editor', 'viewer'] : ['host', 'admin', 'editor', 'viewer']).map(function (r) {
          return h('option', { value: r, selected: p.role === r ? true : null, text: t('console.role.' + r) });
        }));
        sel.addEventListener('change', function () { changeRole(sid, p, name, sel); });
        actions.push(sel);
      }
      var au = byAuthor[p.clientId];
      if (hands) actions.push(btn(t('console.members.kick'), { cls: 'danger sm' }, function (e, b) { kick(sid, p.clientId, name, b, p.role === 'host'); }));
      var who = known[p.clientId];
      if (admin && who && who.id) actions.push(btn(t('console.people.note'), { cls: 'sm' }, function () { noteDialog(who, name); }));
      return h('tr', null, [
        h('td', { class: 'name' }, [name, who ? personBadge(who.status) : null,
          who && who.protected === false && who.status === 'new' ? personBadge('unprotected') : null,
          h('div', { class: 'row-sub', text: roleText(p.role) + ' · ' + (p.branch || 'main') + ' · ' + (p.connected ? t('console.state.online') : t('console.state.offline')) }),
          who && who.note ? h('div', { class: 'row-sub', text: t('console.people.noteShown', who.note) }) : null]),
        h('td', { class: 'dim' }, badge(roleText(p.role), p.role === 'host' ? 'blue' : null)),
        h('td', { class: 'dim' }, h('span', { class: 'mono', text: p.branch || 'main' })),
        h('td', { class: 'dim' }, p.connected ? badge(t('console.state.online'), 'green') : badge(t('console.state.offline'))),
        h('td', { class: 'dim', title: au ? tn('console.members.changes', au.ops) : null, text: au && au.lastAt ? fmtAgo(au.lastAt) : '-' }),
        h('td', { class: 'id', text: shortId(p.clientId) }),
        admin ? h('td', { class: 'acts' }, actions) : null
      ]);
    });
    var note = admin && !S.caps.role ? h('div', { class: 'note', text: t('console.members.roleRo') }) : null;
    return h('div', { class: 'stack' }, [h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, [
      h('thead', null, h('tr', null, [th(t('console.col.name')), th(t('console.col.role')), th(t('console.col.branch')), th(t('console.col.state')), th(t('console.col.lastChange')), th(t('console.col.client')), admin ? th('') : null])),
      h('tbody', null, rows)
    ])), note, admin ? bansGroup(sid) : null]);
  }
  // Who a kick keeps out (the overview's details), with the way to let each one back.
  function bansGroup(sid) {
    var d = detailOf(sid);
    var bans = (S.caps.bans && d && d.bans) || [];
    if (!bans.length) return null;
    return group(t('console.bans.title'), [
      h('div', { class: 'note', text: t('console.bans.sub') }),
      h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, [
        h('thead', null, h('tr', null, [th(t('console.col.name')), th(t('console.col.client')), th(t('console.col.address')), th(t('console.col.until')), th('')])),
        h('tbody', null, bans.map(function (bn) {
          var name = bn.name || shortId(bn.clientId);
          return h('tr', null, [
            h('td', { class: 'name' }, [name, h('div', { class: 'row-note', text: t('console.bans.rowSub', fmtUntil(bn.until), banMaker(bn)) })]),
            h('td', { class: 'id', text: shortId(bn.clientId) }),
            h('td', { class: bn.addr ? 'mono dim' : 'dim', text: bn.addr || t('console.bans.noAddr') }),
            h('td', { class: 'dim', text: fmtUntil(bn.until) }),
            h('td', { class: 'acts' }, liftBtn(sid, bn, name))
          ]);
        }))
      ]))
    ]);
  }
  // Who made a ban. One from before 0.7.1 kept an id only, "admin" for the console.
  function banMaker(bn) {
    if (bn.byRole === 'owner') return t('console.bans.by.owner');
    if (bn.byRole && bn.byName && has('console.bans.by.' + bn.byRole)) return t('console.bans.by.' + bn.byRole, bn.byName);
    return bn.by === 'admin' ? t('console.bans.byServer') : shortId(bn.by || '');
  }
  // The server says whose ban this caller may lift (`canLift`: a moderator, their own only); a
  // button it would refuse is shown off, with the reason.
  function liftBtn(sid, bn, name) {
    var off = bn.canLift === false;
    return btn(t('console.bans.lift'), { cls: 'sm', icon: 'undo', disabled: off, title: off ? t('console.bans.notYours') : null }, function (e, b) { liftBan(sid, bn.clientId, name, b); });
  }
  function liftBan(sid, cid, name, b) {
    confirmBox({ title: t('console.bans.liftTitle', name), ok: t('console.bans.lift'), body: [t('console.bans.liftBody', name)] }).then(function (yes) {
      if (yes) act(b, 'POST', '/admin/api/unban', { sessionId: sid, clientId: cid }, function (o) {
        // The kick retired the code they hold: the one to send them now is worth more than "done".
        return o.raw.code ? t('console.bans.liftedCode', name, o.raw.code) : t('console.bans.lifted', name);
      });
    });
  }
  function roleText(r) { var k = 'console.role.' + r; return has(k) ? t(k) : String(r || ''); }
  // Who a member is to this server: new, known, verified (showed the secret this server gave them) or unverified (a
  // known id without that secret: maybe someone else). Unverified is the one worth a look.
  function personBadge(st) {
    if (!st) return null;
    var c = st === 'unverified' ? 'red' : st === 'verified' ? 'green' : st === 'new' ? 'blue' : null;
    return h('span', { title: t('console.people.status.' + st + 'Why') }, [' ', badge(t('console.people.status.' + st), c)]);
  }
  function noteDialog(p, name) {
    var inp = h('input', { type: 'text', maxlength: '200', value: p.note || '', 'aria-label': t('console.people.note') });
    var ok = btn(t('console.set.save'), { cls: 'primary' });
    var m = modal({ title: t('console.people.noteTitle', name), body: h('div', { class: 'form' }, [h('div', null, [h('label', { class: 'k', text: t('console.people.note') }), inp]), h('div', { class: 'note', text: t('console.people.noteWhy') })]),
      foot: [btn(t('console.cancel'), {}, function () { m.close(); }), ok] });
    ok.addEventListener('click', function () {
      var body = { action: 'note', id: p.id, note: inp.value };
      if (S.auth === 'pass') body.sessionId = S.memberSid;
      busy(ok, api('POST', '/admin/api/people', body).then(function (r) {
        var o = outcome(r);
        if (!o.ok) { m.error(errText(o)); return; }
        m.close(); report('ok', t('console.people.noted', name)); S.people = null; tick(true);
      }, function (e) { m.error(errText(e)); }));
    });
  }

  function tabVersions(sid, git) {
    var admin = dataOk();
    // Comparing reads the mission: the admin role, or a member's own code (never a pass or a moderator).
    var compare = admin || S.auth === 'code';
    var all = (git.snapshots || []).slice().sort(function (a, b) { return b.createdAt - a.createdAt; });
    var list = all.filter(function (v) { return S.verFilter === 'all' || (S.verFilter === 'auto') === isAutoLabel(v.label); });
    var pol = (S.server && S.server.snapshotPolicy) || null;
    var policy = h('div', { class: 'note' }, pol && typeof pol.autoGapMs === 'number'
      ? t('console.versions.policyLive', fmtDur(pol.autoGapMs / 1000), pol.autoKeep)
      : t('console.versions.policy'));
    var chips = h('div', { class: 'chips', role: 'group', 'aria-label': t('console.versions.filter') }, [['all', 'console.versions.all'], ['named', 'console.versions.named'], ['auto', 'console.versions.auto']].map(function (c) {
      return h('button', { type: 'button', class: 'chip' + (S.verFilter === c[0] ? ' on' : ''), 'aria-pressed': String(S.verFilter === c[0]), text: t(c[1]), on: { click: function () { S.verFilter = c[0]; render(true); } } });
    }));
    var tools = h('div', { class: 'toolbar' }, [chips, h('span', { class: 'grow' })]);
    if (!all.length) return h('div', { class: 'stack' }, [tools, h('div', { class: 'table-wrap' }, empty(t('console.versions.none'), t('console.versions.noneHint'))), policy]);
    var rows = list.map(function (v) {
      var auto = isAutoLabel(v.label);
      var label = auto ? t('console.versions.autoLabel') : v.label;
      var by = v.byName || (v.by ? shortId(v.by) : '');
      var acts2 = compare ? [btn(t('console.versions.compare'), { cls: 'sm' }, function (e, b) { compareVersion(sid, v, label, b); })] : [];
      if (admin) acts2.push(btn(t('console.versions.restore'), { cls: 'sm' }, function (e, b) { restoreVersion(sid, v, label, b); }));
      return h('tr', null, [
        h('td', { class: 'name' }, [label, ' ', auto ? badge(v.label && v.label !== 'auto' ? v.label : t('console.versions.autoBadge')) : badge(t('console.versions.namedBadge'), 'blue'),
          h('div', { class: 'row-sub', text: t('console.versions.rowSub', fmtNum(v.revision), fmtTime(v.createdAt, true)) })]),
        h('td', { class: 'num', text: fmtNum(v.revision) }),
        h('td', { class: 'dim', text: fmtTime(v.createdAt, true) }),
        h('td', { class: 'dim', text: by }),
        h('td', { class: 'acts' }, acts2)
      ]);
    });
    var table = list.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, [
      h('thead', null, h('tr', null, [th(t('console.col.version')), th(t('console.col.revision'), 'num'), th(t('console.col.saved')), th(t('console.col.by')), th('')])),
      h('tbody', null, rows)
    ])) : h('div', { class: 'table-wrap' }, empty(t('console.versions.noneFiltered'), ''));
    return h('div', { class: 'stack' }, [tools, table, policy]);
  }

  // History, built from the activity feed.
  /** Activity entries (newest first) and whether they reach back to revision `rev`. */
  function feedOf(x) {
    var a = x && x.act;
    var e = a && Array.isArray(a.entries) ? a.entries : [];
    var oldest = e.length ? e[e.length - 1].revision : Infinity;
    return { entries: e, total: a && typeof a.total === 'number' ? a.total : e.length, loaded: !!a, reaches: function (rev) { return e.length >= (a ? a.total : 0) || oldest <= rev + 1; } };
  }
  function opClass(type) {
    var s = String(type || '');
    if (s === 'entity.create') return 'created';
    if (s === 'entity.delete') return 'deleted';
    if (s === 'entity.transform') return 'moved';
    if (s.indexOf('entity.') === 0) return 'changed';
    if (s.indexOf('connection.') === 0) return 'connections';
    if (s.indexOf('mission.') === 0) return 'mission';
    return 'other';
  }
  var OP_CLASSES = ['created', 'moved', 'changed', 'deleted', 'connections', 'mission', 'other'];
  function classCounts(entries) {
    var c = {};
    entries.forEach(function (e) { var k = opClass(e.type); c[k] = (c[k] || 0) + 1; });
    return c;
  }
  function countsText(c) {
    return OP_CLASSES.filter(function (k) { return c[k]; }).map(function (k) { return tn('console.op.' + k, c[k]); }).join(', ');
  }
  /** Consecutive changes by one author, less than two minutes apart, read as one step; a step never spans a saved version. */
  function steps(entries, cuts) {
    var out = [];
    entries.forEach(function (e) {
      var cur = out[out.length - 1];
      var crosses = cur && (cuts || []).some(function (c) { return e.revision <= c && c < cur.first; });
      if (cur && !crosses && cur.clientId === e.clientId && (cur.from - e.at <= 120000 || (!realMs(cur.from) && !realMs(e.at)))) { cur.items.push(e); cur.from = e.at; cur.first = e.revision; return; }
      out.push({ clientId: e.clientId, author: e.author || shortId(e.clientId), to: e.at, from: e.at, last: e.revision, first: e.revision, items: [e] });
    });
    return out;
  }
  /** Ahead, behind, last change and fork point: the server's own counts when it announces them, else read from the activity feed. */
  function branchFacts(b, list, f) {
    var own = f.entries.filter(function (e) { return (e.branch || 'main') === b.name; });
    var ff = b.forkedFrom && typeof b.forkedFrom.branch === 'string' ? b.forkedFrom : null;
    var from = { branch: ff ? ff.branch : (b.parent || 'main'), revision: ff && typeof ff.revision === 'number' ? ff.revision : b.base };
    if (S.caps.branchStats) {
      return { own: own, exact: true, from: from, ahead: typeof b.ahead === 'number' ? b.ahead : (b.commits || 0),
        behind: b.name === 'main' ? null : (typeof b.behind === 'number' ? b.behind : 0), last: typeof b.lastAt === 'number' ? b.lastAt : 0 };
    }
    var behind = null;
    if (b.name !== 'main' && !b.merged && f.loaded && f.reaches(from.revision)) {
      behind = f.entries.filter(function (e) { return (e.branch || 'main') === from.branch && e.revision > from.revision; }).length;
    }
    return { own: own, exact: false, from: from, ahead: b.commits || 0, behind: behind, last: own.length ? own[0].at : 0 };
  }

  function tabBranches(sid, git, x) {
    var admin = dataOk();
    var list = git.branches || [];
    var on = git.byBranch || {};
    var f = feedOf(x);
    var tools = admin ? h('div', { class: 'toolbar' }, [h('span', { class: 'grow' }), btn(t('console.branches.new'), { icon: 'check' }, function (e, b) { newBranch(sid, list, b); })]) : null;
    if (!list.length) return h('div', { class: 'stack' }, [tools, h('div', { class: 'table-wrap' }, empty(t('console.branches.none'), ''))]);
    var sel = S.branchSel[sid];
    if (!list.some(function (b) { return b.name === sel; })) sel = 'main';
    var rows = list.map(function (b) {
      var who = on[b.name] || [];
      var fx = branchFacts(b, list, f);
      var acts2 = [];
      if (admin && b.name !== 'main' && !b.merged) acts2.push(btn(t('console.branches.merge'), { cls: 'sm' }, function () { mergeDialog(sid, b.name, list, x); }));
      if (admin && b.name !== 'main') acts2.push(btn(t('console.branches.delete'), { cls: 'danger sm' }, function (e, xb) { deleteBranch(sid, b.name, xb); }));
      var pick = function () { S.branchSel[sid] = b.name; render(true); };
      var tr = h('tr', { class: 'row-link' + (b.name === sel ? ' picked' : ''), 'aria-selected': String(b.name === sel) }, [
        h('td', { class: 'name' }, [h('a', { class: 'name-link mono', href: '#sessions/' + sid + '/branches', text: b.name, on: { click: function (e) { e.preventDefault(); pick(); } } }), ' ',
          b.merged ? badge(t('console.branches.merged'), 'blue') : null,
          b.label && b.label !== b.name && b.label !== 'main line' ? h('div', { class: 'dim', text: b.label }) : null,
          h('div', { class: 'row-sub', text: t('console.branches.rowSub2', fmtNum(fx.ahead), fx.behind === null ? '-' : fmtNum(fx.behind), fx.last ? fmtAgo(fx.last) : '-') })]),
        h('td', { class: 'dim', text: b.name === 'main' ? '' : t('console.branches.from', fx.from.branch, fmtNum(fx.from.revision)) }),
        h('td', { class: 'num', text: b.name === 'main' ? '' : fmtNum(fx.ahead) }),
        h('td', { class: 'num', text: b.name === 'main' ? '' : fx.behind === null ? '-' : fmtNum(fx.behind) }),
        h('td', { class: 'dim', text: fx.last ? fmtAgo(fx.last) : '-' }),
        h('td', { class: 'dim', text: who.join(', ') }),
        admin ? h('td', { class: 'acts' }, acts2) : null
      ]);
      tr.addEventListener('click', function (e) { if (!e.target.closest('a,button')) pick(); });
      return tr;
    });
    var table = h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, [
      h('thead', null, h('tr', null, [th(t('console.col.branch')), th(t('console.col.from')), th(t('console.col.ahead'), 'num'), th(t('console.col.behind'), 'num'),
        th(t('console.col.lastChange')), th(t('console.col.people')), admin ? th('') : null])),
      h('tbody', null, rows)
    ]));
    var b0 = list.filter(function (b) { return b.name === sel; })[0];
    return h('div', { class: 'stack' }, [tools, table, h('div', { class: 'note', text: t('console.branches.aheadWhy') }),
      S.caps.diffAgainst ? compareBar(sid, git) : null, timeline(sid, git, f, b0)]);
  }

  // Compare two points (only when the server announces diffAgainst).
  function pointKey(p) { return p.head ? 'head:' + p.head : 'ver:' + p.id; }
  function pointText(p) { return p.head ? t('console.cmp.head', p.head, fmtNum(p.rev)) : t('console.cmp.version', p.label, fmtNum(p.rev)); }
  function picked(sid) { return S.cmp[sid] || (S.cmp[sid] = []); }
  function togglePoint(sid, p) {
    var a = picked(sid);
    var i = a.map(pointKey).indexOf(pointKey(p));
    if (i >= 0) a.splice(i, 1);
    else {
      if (a.length >= 2) a.shift();
      a.push(p);
      if (a.length === 2 && a[0].rev > a[1].rev) a.reverse();
    }
    render(true);
  }
  function pickBtn(sid, p) {
    var on = picked(sid).some(function (q) { return pointKey(q) === pointKey(p); });
    return h('button', { type: 'button', class: 'chip sm tl-pick' + (on ? ' on' : ''), 'aria-pressed': String(on), 'aria-label': t('console.cmp.pickThis', pointText(p)),
      text: on ? t('console.cmp.picked') : t('console.cmp.pick'), on: { click: function () { togglePoint(sid, p); } } });
  }
  function compareBar(sid, git) {
    var a = picked(sid).filter(function (p) {
      return p.head ? (git.branches || []).some(function (b) { return b.name === p.head; }) : (git.snapshots || []).some(function (v) { return v.id === p.id; });
    });
    S.cmp[sid] = a;
    if (!a.length) return h('div', { class: 'cmpbar' }, h('span', { class: 'dim', text: t('console.cmp.hint') }));
    var fromTo = h('span', { class: 'fromto' }, [h('b', { text: pointText(a[0]) }), h('span', { class: 'arrow', 'aria-hidden': 'true', text: ' → ' }),
      a[1] ? h('b', { text: pointText(a[1]) }) : h('span', { class: 'dim', text: t('console.cmp.second') })]);
    var both = a.length === 2 && !(a[0].head && a[1].head);
    return h('div', { class: 'cmpbar' }, [h('span', { class: 'sr', text: t('console.cmp.label') }), fromTo, h('span', { class: 'grow' }),
      a.length === 2 && a[0].head && a[1].head ? h('span', { class: 'note', text: t('console.cmp.twoHeads') }) : null,
      a.length === 2 ? btn(t('console.cmp.swap'), { cls: 'sm' }, function () { a.reverse(); render(true); }) : null,
      btn(t('console.cmp.clear'), { cls: 'ghost sm' }, function () { S.cmp[sid] = []; render(true); }),
      both ? btn(t('console.cmp.go'), { cls: 'primary sm' }, function (e, b) { comparePoints(sid, a[0], a[1], b); }) : null]);
  }
  /** The same diff read the other way round: what `to` would need to become `from`. */
  function invertDiff(d) {
    var flip = { created: 'deleted', deleted: 'created', added: 'removed', removed: 'added' };
    var sw = function (c) { if (!c) return c; var o = Object.assign({}, c); ['created', 'deleted', 'added', 'removed'].forEach(function (k) { if (flip[k] in c) o[k] = c[flip[k]]; }); delete o.byKind; return o; };
    var D = d.diff || {};
    return Object.assign({}, d, { counts: sw(d.counts), diff: {
      entities: (D.entities || []).map(function (e) { return Object.assign({}, e, { change: flip[e.change] || e.change, before: e.after, after: e.before }); }),
      connections: (D.connections || []).map(function (c) { return Object.assign({}, c, { change: flip[c.change] || c.change }); }),
      mission: (D.mission || []).map(function (m) { var o = { key: m.key }; if ('after' in m) o.before = m.after; if ('before' in m) o.after = m.before; return o; }),
      counts: sw(D.counts) } });
  }
  function comparePoints(sid, from, to, b) {
    // The server diffs from a version (`id`) to `against`, so a branch head can only be the far side: asked the other way, the answer is turned round.
    var turn = !!from.head;
    var ver = turn ? to : from, other = turn ? from : to;
    var against = other.head ? { branch: other.head } : other.id;
    busy(b, api('POST', '/admin/api/snapshot/diff', { sessionId: sid, id: ver.id, against: against }).then(function (r) {
      var o = outcome(r);
      if (!o.ok) { report('bad', errText(o)); return; }
      var d = o.data || {};
      var echo = d.against;
      var same = typeof against === 'string' ? echo === against : !!(echo && (echo === against.branch || echo.branch === against.branch));
      if (!same) { report('bad', t('console.cmp.mismatch')); return; }
      if (turn) d = invertDiff(d);
      var foot = [btn(t('console.close'), {}, function () { m.close(); })];
      if (dataOk() && !d.identical && !from.head && to.head && to.head === (d.branch || 'main')) {
        foot.push(btn(t('console.versions.restore'), { cls: 'danger' }, function (e, rb) { m.close(); restoreVersion(sid, { id: from.id, revision: from.rev }, from.label, rb); }));
      }
      var m = modal({ title: t('console.cmp.title'), wide: true, body: [
        h('p', { class: 'fromto' }, [h('span', { class: 'k', text: t('console.cmp.from') }), ' ', h('b', { text: pointText(from) }), h('span', { class: 'arrow', 'aria-hidden': 'true', text: ' → ' }),
          h('span', { class: 'k', text: t('console.cmp.to') }), ' ', h('b', { text: pointText(to) })]),
        d.identical ? h('p', { text: t('console.cmp.identical') }) : diffCounts(d),
        d.identical ? null : truncNote(d),
        d.identical ? null : diffView(d, true)
      ], foot: foot });
    }, function (e) { if (e.code !== 'denied') report('bad', errText(e)); }));
  }
  // Counts are whole even when the server cuts the rows (`truncated`).
  var DIFF_COUNTS = ['created', 'deleted', 'modified', 'connections', 'mission'];
  function diffCounts(d) {
    var c = d.counts || {};
    var keys = DIFF_COUNTS.filter(function (k) { return typeof c[k] === 'number'; });
    return keys.length ? h('div', { class: 'counts' }, keys.map(function (k) { return h('div', null, [h('span', { class: 'v', text: fmtNum(c[k]) }), h('span', { class: 'k', text: t('console.diff.' + k) })]); })) : null;
  }
  function truncNote(d) {
    if (!d.truncated) return null;
    var tt = d.counts || {};
    var total = ['created', 'deleted', 'modified'].reduce(function (s, k) { return s + (typeof tt[k] === 'number' ? tt[k] : 0); }, 0);
    var shown = d.diff && Array.isArray(d.diff.entities) ? d.diff.entities.length : 0;
    return h('div', { class: 'notice' }, [icon('alert'), h('span', { class: 'grow', text: t('console.diffv.truncated', fmtNum(shown), fmtNum(total)) })]);
  }

  function timeline(sid, git, f, b) {
    var title = t('console.history.title', b.name);
    if (!f.loaded) return group(title, h('div', { class: 'group-body' }, [h('span', { class: 'sk w60' }), h('span', { class: 'sk w80' })]));
    var own = f.entries.filter(function (e) { return (e.branch || 'main') === b.name; });
    var cuts = b.name === 'main' ? (git.snapshots || []).map(function (v) { return v.revision; }) : [];
    var cmp = !!S.caps.diffAgainst;
    var head = { head: b.name, rev: typeof b.head === 'number' ? b.head : (git.revision || 0) };
    var rows = cmp && !b.merged ? [{ rev: Infinity, el: h('div', { class: 'tl-row now' }, [
      h('span', { class: 'tl-dot' }),
      h('div', { class: 'tl-body' }, [h('div', { class: 'tl-line' }, h('b', { text: t('console.cmp.nowOn', b.name) })),
        h('div', { class: 'tl-meta' }, h('span', { class: 'mono', text: 'r' + head.rev }))]),
      pickBtn(sid, head)
    ]) }] : [];
    rows = rows.concat(steps(own, cuts).map(function (st) {
      return { rev: st.last, el: h('div', { class: 'tl-row' }, [
        h('span', { class: 'tl-dot' }),
        h('div', { class: 'tl-body' }, [
          h('div', { class: 'tl-line' }, [h('b', { text: st.author }), ' ', h('span', { text: countsText(classCounts(st.items)) })]),
          h('div', { class: 'tl-meta' }, metaLine(st.to, h('span', { class: 'mono', text: st.first === st.last ? 'r' + st.last : 'r' + st.first + '-r' + st.last })))
        ])
      ]) };
    }));
    // Versions are taken of main (the server folds main's line), so they mark main's timeline only.
    if (b.name === 'main') {
      (git.snapshots || []).forEach(function (v) {
        var auto = isAutoLabel(v.label);
        var label = auto ? t('console.versions.autoLabel') : String(v.label);
        rows.push({ rev: v.revision, ver: true, el: h('div', { class: 'tl-row ver' }, [
          h('span', { class: 'tl-dot' }),
          h('div', { class: 'tl-body' }, [
            h('div', { class: 'tl-line' }, [auto ? badge(t('console.versions.autoBadge')) : badge(t('console.versions.namedBadge'), 'blue'), ' ',
              h('b', { text: label }), v.byName ? h('span', { class: 'dim', text: ' · ' + v.byName }) : null]),
            h('div', { class: 'tl-meta' }, metaLine(v.createdAt, h('span', { class: 'mono', text: 'r' + v.revision })))
          ]),
          cmp && v.id ? pickBtn(sid, { id: v.id, rev: v.revision, label: label }) : null
        ]) });
      });
    }
    rows.sort(function (p, q) { return q.rev - p.rev || (q.ver ? 1 : 0) - (p.ver ? 1 : 0); });
    var notes = [];
    if (f.entries.length < f.total && !f.reaches(b.name === 'main' ? 0 : b.base)) notes.push(h('div', { class: 'note', text: t('console.history.window', fmtNum(f.entries.length), fmtNum(f.total)) }));
    if (b.name !== 'main') notes.push(h('div', { class: 'note', text: t('console.history.forked', b.parent || 'main', fmtNum(b.base)) }));
    var body = rows.length ? h('div', { class: 'timeline' }, rows.slice(0, 120).map(function (r) { return r.el; }))
      : empty(t('console.history.none', b.name), '');
    return group(title, h('div', null, [body].concat(notes.length ? [h('div', { class: 'group-body tl-notes' }, notes)] : [])));
  }

  function tabActivity(sid, x) {
    if (!x.act) return skeleton();
    var g = Array.isArray(x.act.groups) ? x.act.groups : [];
    if (!g.length) return h('div', { class: 'list' }, empty(t('console.activity.none'), t('console.activity.noneHint')));
    return h('div', { class: 'stack' }, [h('div', { class: 'list' }, g.slice(0, 80).map(function (e) {
      return h('div', { class: 'li' }, [h('span', { class: 'when', text: fmtTime(e.lastAt || e.at, false) }), h('span', { class: 'what', text: String(e.text || '') }),
        h('span', { class: 'dim mono', text: 'r' + (e.lastRevision || e.revision || '') })]);
    })), h('div', { class: 'note', text: tn('console.activity.total', x.act.total || 0) })]);
  }

  function tabFiles(sid, x) {
    if (!S.caps.mfiles) return h('div', { class: 'table-wrap' }, empty(t('console.files.unavailable'), t('console.files.unavailableHint')));
    if (!x.files) return skeleton();
    var files = Array.isArray(x.files.files) ? x.files.files : [];
    if (!files.length) return h('div', { class: 'table-wrap' }, empty(t('console.files.none'), t('console.files.noneHint')));
    var rows = files.map(function (f) {
      var p = String(f.path || '');
      return h('tr', null, [
        h('td', { class: 'name' }, [h('span', { class: 'mono', text: p }), h('div', { class: 'row-sub', text: fmtBytes(f.size) })]),
        h('td', { class: 'num', text: fmtBytes(f.size) }),
        h('td', { class: 'num', text: f.rev !== undefined ? fmtNum(f.rev) : '' }),
        h('td', { class: 'dim', text: f.byName || '' }),
        // A file's text is the session's data: the admin role, or a member's own join code (a moderator lists, no more).
        h('td', { class: 'acts' }, dataOk() || S.auth === 'code' ? btn(t('console.files.download'), { cls: 'sm', icon: 'down' }, function (e, b) {
          download(b, '/admin/api/mfile?sessionId=' + encodeURIComponent(sid) + '&path=' + encodeURIComponent(p), p.split('/').pop() || 'file');
        }) : null)
      ]);
    });
    return h('div', { class: 'stack' }, [h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, [
      h('thead', null, h('tr', null, [th(t('console.col.file')), th(t('console.col.size'), 'num'), th(t('console.col.version'), 'num'), th(t('console.col.by')), th('')])),
      h('tbody', null, rows)
    ])), typeof x.files.totalBytes === 'number' ? h('div', { class: 'note', text: t('console.files.total', fmtBytes(x.files.totalBytes)) }) : null]);
  }

  function tabSettings(sid, s, l, x) {
    var st = x.settings || {};
    var edit = !!(S.caps.sessionSettings && canManage() && x.settings);
    var vis = st.visibility || l.visibility || '';
    var pw = typeof st.hasPassword === 'boolean' ? st.hasPassword : (s ? !!s.hasPassword : false);
    var mods = Array.isArray(st.requiredMods) ? st.requiredMods : (Array.isArray(l.requiredMods) ? l.requiredMods : []);
    var unk = function () { return h('span', { class: 'dim', text: t('console.unavailable') }); };
    var yesNo = function (v) { return typeof v === 'boolean' ? badge(v ? t('console.on') : t('console.off'), v ? 'green' : null) : unk(); };
    var codeV = s && s.code ? [h('span', { class: 'mono', text: s.code }), btn('', { cls: 'ghost sm icon', icon: 'copy', aria: t('console.copyThis', s.code) }, function () { copyText(s.code); })] : unk();
    var rows = [
      field(t('console.set.title'), st.title ? h('span', { text: st.title }) : h('span', { class: 'dim', text: t('console.set.titleNone') })),
      field(t('console.set.visibility'), vis ? h('span', { text: vis === 'public' ? t('console.vis.public') : t('console.vis.private') }) : unk(), t('console.set.visibilityWhy')),
      field(t('console.set.password'), badge(pw ? t('console.access.password') : t('console.access.noPassword'), pw ? 'green' : null), t('console.set.passwordWhy')),
      field(t('console.set.code'), codeV, t('console.set.codeWhy')),
      field(t('console.set.max'), h('span', { class: 'num', text: s ? String(s.maxPlayers) : '' }), t('console.set.maxWhy')),
      field(t('console.set.allowInit'), yesNo(st.allowInit), t('console.set.allowInitWhy')),
      field(t('console.set.compat'), st.compatCode ? h('span', { text: compatText(st.compatCode) }) : unk(), t('console.set.compatWhy')),
      field(t('console.set.strictLocks'), yesNo(st.strictLocks), t('console.set.strictLocksWhy')),
      field(t('console.set.restore'), yesNo((st.permissions || {}).restore), t('console.set.restoreWhy')),
      field(t('console.set.terrain'), l.map || st.map ? h('span', { text: l.map || st.map }) : unk(), t('console.set.terrainWhy')),
      field(t('console.set.mods'), mods.length ? h('span', null, mods.map(function (m, i) { return [i ? ', ' : '', String((m && (m.name || m.id)) || m)]; })) : h('span', { class: 'dim', text: t('console.set.modsNone') }),
        (l.enforceMods || st.enforceMods) ? t('console.set.modsEnforced') : t('console.set.modsWhy'))
    ];
    var foot = edit ? h('div', { class: 'toolbar' }, [h('span', { class: 'grow' }), btn(t('console.set.edit'), { cls: 'primary' }, function () { editSettings(sid, st, s); })])
      : h('div', { class: 'note', text: t('console.set.readOnly') });
    return h('div', { class: 'stack' }, [group(t('console.tab.settings'), h('div', { class: 'fields' }, rows)), foot, x.allow ? accessGroup(sid, x) : null]);
  }

  // Who may come in (access.rs): the lock, the allow-list and its invites, for one session (sid) or the whole server
  // (sid null). A list names people proven by their game's identity secret, never names. A moderator only closes
  // doors (switch on, take off, withdraw): the buttons that open one are not drawn for it, and the server refuses them.
  function accessGroup(sid, x) {
    var A = sid ? x.allow : S.serverAllow;
    if (!A) return skeleton();
    // The server's switches are live settings: what the settings group saved last is the truth.
    if (!sid && S.live && S.live.settings && typeof S.live.settings.locked === 'boolean') { A.locked = S.live.settings.locked; A.allowList = !!S.live.settings.allowList; }
    var mod = S.auth === 'token' && rank() === 1;
    var change = sid ? true : rank() >= 2;
    var route = sid ? '/admin/api/session/allow' : '/admin/api/server/allow';
    var redraw = function (data) { if (sid) x.allow = data; else S.serverAllow = data; render(true); };
    var post = function (b, body, done) {
      if (sid) body.sessionId = sid;
      return busy(b, api('POST', route, body).then(function (r) {
        var o = outcome(r);
        if (!o.ok) { report('bad', errText(o)); return; }
        redraw(o.raw);
        if (done) done(o.raw);
      }, function (e) { if (e && e.code !== 'denied') report('bad', errText(e)); }));
    };
    // The two switches are settings: the session's through its settings route, the server's through the live ones.
    var flip = function (b, key, on) {
      var body = {}; body[key] = on;
      var req = sid ? api('POST', '/admin/api/session/settings', { sessionId: sid, settings: body }) : api('POST', '/admin/api/server/settings', { settings: body });
      return busy(b, req.then(function (r) {
        var o = outcome(r);
        if (!o.ok) { report('bad', errText(o)); return; }
        if (!sid) S.live = o.raw;
        A[key] = on; report('ok', t(on ? 'console.allow.' + key + 'On' : 'console.allow.' + key + 'Off')); render(true);
      }, function (e) { if (e && e.code !== 'denied') report('bad', errText(e)); }));
    };
    var sw = function (key) {
      var on = !!A[key];
      var b = !change || (on && mod) ? null : btn(t(on ? 'console.allow.turnOff' : 'console.allow.turnOn'), { cls: 'sm' + (on ? '' : ' primary') }, function (e, bb) { flip(bb, key, !on); });
      return field(t('console.allow.' + key), [badge(on ? t('console.on') : t('console.off'), on ? 'amber' : null), b ? ' ' : null, b], t('console.allow.' + key + (sid ? 'Why' : 'ServerWhy')));
    };
    var people = Array.isArray(A.people) ? A.people : [];
    var list = !people.length ? h('div', { class: 'table-wrap' }, empty(t('console.allow.none'), t('console.allow.noneHint'))) : h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, [
      h('thead', null, h('tr', null, [th(t('console.col.name')), th(t('console.allow.added')), th(t('console.allow.by')), th('')])),
      h('tbody', null, people.map(function (p) {
        return h('tr', null, [
          h('td', { class: 'name' }, [p.name || t('console.allow.noName'), h('div', { class: 'row-sub mono', text: p.personId })]),
          h('td', { class: 'dim', text: p.addedAt ? fmtTime(p.addedAt, true) : '' }),
          h('td', { class: 'dim', text: p.by || '' }),
          h('td', { class: 'acts' }, change ? btn(t('console.allow.remove'), { cls: 'danger sm' }, function (e, b) {
            confirmBox({ title: t('console.allow.removeTitle', p.name || p.personId), danger: true, ok: t('console.allow.remove'), body: [t('console.allow.removeBody')] }).then(function (yes) { if (yes) post(b, { action: 'remove', personId: p.personId }); });
          }) : null)
        ]);
      }))
    ]));
    var tools = [];
    if (change && !mod) tools.push(btn(t('console.allow.invite'), { cls: 'sm primary', icon: 'plus' }, function (e, b) { post(b, { action: 'invite' }, showInvite); }));
    if (change && A.invites > 0) tools.push(btn(tn('console.allow.revoke', A.invites), { cls: 'sm danger' }, function (e, b) {
      confirmBox({ title: t('console.allow.revokeTitle'), danger: true, ok: t('console.allow.revokeGo'), body: [t('console.allow.revokeBody')] }).then(function (yes) { if (yes) post(b, { action: 'revoke' }); });
    }));
    // A member is added by the identity its game proved: picked from the session's members, never typed.
    var add = null;
    if (sid && change && !mod) {
      var members = ((x.git && x.git.players) || []).filter(function (p) { return p && p.clientId; });
      if (members.length) {
        var pick = h('select', { 'aria-label': t('console.allow.addWho') }, members.map(function (p) { return h('option', { value: p.clientId, text: p.name || p.clientId }); }));
        add = h('div', { class: 'toolbar' }, [pick, btn(t('console.allow.add'), { cls: 'sm' }, function (e, b) { post(b, { action: 'add', clientId: pick.value }); })]);
      }
    } else if (!sid && change) {
      var pid = h('input', { type: 'text', maxlength: '20', class: 'mono', placeholder: 'per_…', 'aria-label': t('console.allow.addPerson') });
      add = h('div', { class: 'toolbar' }, [pid, btn(t('console.allow.add'), { cls: 'sm' }, function (e, b) { post(b, { action: 'add', personId: pid.value.trim() }); })]);
    }
    return group(t(sid ? 'console.allow.title' : 'console.allow.serverTitle'), [
      h('div', { class: 'fields' }, [sw('locked'), sw('allowList')]),
      h('div', { class: 'note', text: t('console.allow.how') }),
      list, add,
      A.invites > 0 ? h('div', { class: 'note', text: tn('console.allow.live', A.invites) }) : null
    ], tools);
  }
  // An invite is shown once: the server keeps its hash only.
  function showInvite(d) {
    if (!d || !d.invite) return;
    var code = h('input', { type: 'text', readonly: 'readonly', class: 'mono', value: d.invite, 'aria-label': t('console.allow.inviteLabel') });
    var m = modal({ title: t('console.allow.inviteTitle'), body: [
      h('p', { text: t('console.allow.inviteText') }),
      h('div', { class: 'toolbar' }, [code, btn(t('console.key.copy'), { icon: 'copy' }, function () { copyText(d.invite); })]),
      h('div', { class: 'note', text: t('console.allow.inviteUntil', fmtTime(d.expiresAt, true)) }),
      h('div', { class: 'note', text: t('console.key.once') })
    ], foot: [btn(t('console.key.done'), { cls: 'primary' }, function () { m.close(); })] });
  }

  // Session actions.
  function saveVersion(sid, b) {
    var input = h('input', { type: 'text', maxlength: '80', placeholder: t('console.versions.labelPh'), 'aria-label': t('console.versions.label') });
    var ok = btn(t('console.versions.saveGo'), { cls: 'primary' });
    var m = modal({ title: t('console.versions.saveTitle'), body: [h('p', { text: t('console.versions.saveText') }), h('div', { class: 'form' }, [h('div', null, [h('label', { class: 'k', text: t('console.versions.label') }), input])])],
      foot: [btn(t('console.cancel'), {}, function () { m.close(); }), ok] });
    var go = function () {
      var label = input.value.trim();
      if (!label) { m.error(t('console.versions.labelNeeded')); input.focus(); return; }
      busy(ok, api('POST', '/admin/api/snapshot', { sessionId: sid, label: label }).then(function (r) {
        var o = outcome(r);
        if (!o.ok) { m.error(errText(o)); return; }
        m.close();
        report('ok', t('console.versions.saved', label, fmtNum(o.raw.revision)));
        tick(true);
      }, function (e) { m.error(errText(e)); }));
    };
    ok.addEventListener('click', go);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
  }
  function compareVersion(sid, v, label, b) {
    busy(b, api('POST', '/admin/api/snapshot/diff', { sessionId: sid, id: v.id || undefined, revision: v.id ? undefined : v.revision }).then(function (r) {
      var o = outcome(r);
      if (!o.ok) { report('bad', errText(o)); return; }
      var d = o.data || {};
      var foot = [btn(t('console.close'), {}, function () { m.close(); })];
      if (dataOk() && !d.identical) foot.push(btn(t('console.versions.restore'), { cls: 'danger' }, function (e, rb) { m.close(); restoreVersion(sid, v, label, rb); }));
      var m = modal({ title: t('console.versions.compareTitle', label), wide: true, body: [
        h('p', { text: d.identical ? t('console.versions.identical') : t('console.versions.compareText', fmtNum(v.revision), d.branch || 'main', fmtNum(d.head || 0)) }),
        d.identical ? null : diffCounts(d),
        d.identical ? null : truncNote(d),
        d.identical ? null : diffView(d)
      ], foot: foot });
    }, function (e) { if (e.code !== 'denied') report('bad', errText(e)); }));
  }
  /** An entity as a person reads it: its Eden name when the mission gives one, else its class, then a short id. */
  function entityText(e, id, given) {
    var a = (e && e.attrs) || {};
    var nm = typeof given === 'string' ? given.trim() : '';
    if (!nm) ['name', 'Name', 'description', 'text'].some(function (k) { if (typeof a[k] === 'string' && a[k].trim()) { nm = a[k].trim(); return true; } return false; });
    var raw = String((e && e.class) || '');
    var cls = raw.slice(raw.lastIndexOf('\\') + 1);
    if (nm === raw || nm === cls || nm === String((e && e.kind) || '')) nm = ''; // the server's name falls back to the class, then the kind
    return { name: nm || cls || String((e && e.kind) || ''), sub: nm && cls ? cls : '', id: shortId(id) };
  }
  function kindLabel(k) { return has('console.kind.' + k) ? t('console.kind.' + k) : String(k || '?'); }
  function fieldLabel(fl) { return has('console.field.' + fl) ? t('console.field.' + fl) : String(fl); }
  /** `neutral`: headings that do not say "since this version" (two points, or a merge preview). */
  function diffView(d, neutral) {
    var D = d.diff;
    if (!D || !Array.isArray(D.entities)) {
      var lines = Array.isArray(d.lines) ? d.lines.slice(0, 60) : [];
      return lines.length ? h('div', { class: 'list' }, lines.map(function (ln) { return h('div', { class: 'li' }, h('span', { class: 'what mono', text: String(ln) })); })) : null;
    }
    var totals = d.truncated && d.counts ? d.counts : null;
    var blocks = [];
    [['created', 'console.diffv.created', 'console.diffv.createdN'], ['deleted', 'console.diffv.deleted', 'console.diffv.deletedN'], ['modified', 'console.diffv.modified', 'console.diffv.modifiedN']].forEach(function (pair) {
      var items = D.entities.filter(function (e) { return e.change === pair[0]; });
      if (!items.length) return;
      var byKind = {};
      items.forEach(function (e) { var en = e.after || e.before || {}; var k = String(en.kind || 'Object'); (byKind[k] = byKind[k] || []).push(e); });
      var n = totals && typeof totals[pair[0]] === 'number' ? totals[pair[0]] : items.length;
      blocks.push(h('div', { class: 'dgroup ' + pair[0] }, [h('h4', { text: t(pair[neutral ? 2 : 1], fmtNum(n)) })].concat(Object.keys(byKind).sort().map(function (k) {
        var rows = byKind[k];
        return h('div', { class: 'dkind' }, [h('div', { class: 'dk', text: kindLabel(k) + ' (' + rows.length + ')' }),
          h('ul', { class: 'dlist' }, rows.slice(0, 80).map(function (e) {
            var et = entityText(e.after || e.before, e.entityId, e.name);
            return h('li', null, [h('span', { class: 'dn', text: et.name }), et.sub ? h('span', { class: 'dim', text: ' ' + et.sub }) : null,
              h('span', { class: 'id', text: ' ' + et.id }),
              e.change === 'modified' && e.fields && e.fields.length ? h('span', { class: 'dim', text: ' · ' + e.fields.map(fieldLabel).join(', ') }) : null]);
          }).concat(rows.length > 80 ? [h('li', { class: 'dim', text: t('console.diffv.more', fmtNum(rows.length - 80)) })] : []))]);
      }))));
    });
    if (Array.isArray(D.mission) && D.mission.length) {
      blocks.push(h('div', { class: 'dgroup modified' }, [h('h4', { text: t('console.diffv.mission', fmtNum(D.mission.length)) }),
        h('ul', { class: 'dlist' }, D.mission.slice(0, 60).map(function (mm) {
          return h('li', null, [h('span', { class: 'mono', text: String(mm.key) }), h('span', { class: 'dim', text: ' · ' + shortVal(mm.before) + ' → ' + shortVal(mm.after) })]);
        }))]));
    }
    if (Array.isArray(D.connections) && D.connections.length) {
      blocks.push(h('div', { class: 'dgroup modified' }, [h('h4', { text: t('console.diffv.links', fmtNum(D.connections.length)) }),
        h('ul', { class: 'dlist' }, D.connections.slice(0, 60).map(function (cn) {
          return h('li', null, [cn.change === 'added' ? t('console.diffv.linkAdded') : t('console.diffv.linkRemoved'), ' ', h('span', { class: 'mono', text: String(cn.connection || '') }),
            h('span', { class: 'id', text: ' ' + shortId(cn.from) + ' → ' + shortId(cn.to) })]);
        }))]));
    }
    return h('div', { class: 'diff' }, blocks);
  }
  function shortVal(v) {
    if (v === undefined || v === null) return t('console.diffv.unset');
    var s = typeof v === 'string' ? v : JSON.stringify(v);
    return s.length > 40 ? s.slice(0, 39) + '…' : s;
  }
  function restoreVersion(sid, v, label, b) {
    var ref = v.id ? { id: v.id } : { revision: v.revision };
    confirmBox({ title: t('console.restore.title', label), ok: t('console.restore.go'), danger: true,
      body: [t('console.restore.text', label, fmtNum(v.revision)), t('console.restore.safety')] }).then(function (yes) {
      if (!yes) return;
      busy(b, api('POST', '/admin/api/snapshot/restore', Object.assign({ sessionId: sid }, ref)).then(function (r) {
        var o = outcome(r);
        if (o.ok) { report('ok', t('console.restore.done', label)); tick(true); return; }
        if (o.code !== 'restore-shrinks') { report('bad', errText(o)); return; }
        var n = shrinkCounts(o);
        return confirmBox({ title: t('console.restore.shrinkTitle'), ok: t('console.restore.anyway'), danger: true, body: [
          t('console.restore.shrinkText', label),
          h('div', { class: 'counts' }, [
            h('div', null, [h('span', { class: 'v', text: n.current === null ? '?' : fmtNum(n.current) }), h('span', { class: 'k', text: t('console.restore.now') })]),
            h('div', null, [h('span', { class: 'v', text: n.target === null ? '?' : fmtNum(n.target) }), h('span', { class: 'k', text: t('console.restore.after') })])
          ]),
          t('console.restore.shrinkWarn')
        ] }).then(function (sure) {
          if (!sure) { report('ok', t('console.restore.kept')); return; }
          return act(b, 'POST', '/admin/api/snapshot/restore', Object.assign({ sessionId: sid, confirm: true }, ref), t('console.restore.done', label));
        });
      }, function (e) { if (e.code !== 'denied') report('bad', errText(e)); }));
    });
  }
  /** Entity counts of a refused restore: the structured fields when the server sends them, else read from its message. */
  function shrinkCounts(o) {
    var d = o.data || o.raw || {};
    var cur = typeof d.current === 'number' ? d.current : null, tgt = typeof d.target === 'number' ? d.target : null;
    if (cur === null || tgt === null) {
      // This reads the server's English detail word for word (server/src/server.ts, server-rs/src/handlers2.rs).
      // Reword it there and the counts show as ?.
      var m = /has (\d+) entities, the mission has (\d+)/.exec(o.message || '');
      if (m) { tgt = Number(m[1]); cur = Number(m[2]); }
    }
    return { current: cur, target: tgt };
  }
  function kick(sid, cid, name, b, isHost) {
    confirmBox({ title: t('console.kick.title', name), ok: t('console.members.kick'), danger: true, body: [t('console.kick.text', name, titleOf(sid) || sid), isHost ? t('console.kick.host', name) : null].filter(Boolean) }).then(function (yes) {
      if (yes) act(b, 'POST', '/admin/api/kick', { sessionId: sid, clientId: cid }, t('console.kick.done', name));
    });
  }
  function changeRole(sid, p, name, sel) {
    var want = sel.value;
    confirmBox({ title: t('console.role.title', name), ok: t('console.role.go'), body: [t('console.role.text', name, roleText(p.role), roleText(want))] }).then(function (yes) {
      if (!yes) { sel.value = p.role; return; }
      act(null, 'POST', '/admin/api/role', { sessionId: sid, clientId: p.clientId, role: want }, t('console.role.done', name, roleText(want))).then(function (o) { if (!o.ok) sel.value = p.role; });
    });
  }
  function closeSession(sid, title, b) {
    var s = sessionById(sid);
    var n = s ? online(s) : 0;
    var archive = onServerOrigin && S.auth !== 'proxy'
      ? btn(t('console.close.archiveFirst'), { icon: 'down' }, function (e, x) { download(x, '/v1/session/' + encodeURIComponent(sid) + '/export?format=json', 'EEM_' + sid + '.json'); })
      : null;
    confirmBox({ title: t('console.close.title', title), ok: t('console.close.go'), danger: true, word: sid, body: [
      h('p', { class: 'strong', text: tn('console.close.people', n) }),
      t('console.close.text'),
      archive
    ] }).then(function (yes) {
      if (!yes) return;
      // The notice is keyed to #sessions, the page the person lands on, since this session's page is gone.
      act(b, 'POST', '/admin/api/close', { sessionId: sid }, t('console.close.done', title)).then(function (o) {
        if (o.ok) { S.flash = { kind: 'ok', text: t('console.close.done', title), key: '#sessions' }; delete S.sess[sid]; location.hash = '#sessions'; }
      });
    });
  }
  function exportDialog(sid) {
    var choices = [
      ['json', t('console.export.json'), t('console.export.jsonWhy'), '/admin/api/export?sessionId=' + encodeURIComponent(sid) + '&format=json'],
      ['sqm', t('console.export.sqm'), t('console.export.sqmWhy'), '/admin/api/export?sessionId=' + encodeURIComponent(sid) + '&format=sqm']
    ];
    if (onServerOrigin && dataOk() && S.auth !== 'proxy') choices.push(['archive', t('console.export.archive'), t('console.export.archiveWhy'), '/v1/session/' + encodeURIComponent(sid) + '/export?format=json']);
    var m = modal({ title: t('console.export.title'), body: h('div', { class: 'list' }, choices.map(function (c) {
      return h('div', { class: 'li' }, [h('span', { class: 'what' }, [h('b', { text: c[1] }), h('div', { class: 'dim', text: c[2] })]),
        btn(t('console.export.go'), { cls: 'sm', icon: 'down' }, function (e, b) { download(b, c[3], 'EEM_' + sid + '.' + (c[0] === 'sqm' ? 'sqm.txt' : 'json')).then(function () { m.close(); }); })]);
    })), foot: [btn(t('console.close'), {}, function () { m.close(); })] });
  }
  function newBranch(sid, list, b) {
    var name = h('input', { type: 'text', class: 'mono', maxlength: '40', placeholder: 'night-variant', 'aria-label': t('console.branches.name') });
    var from = h('select', { 'aria-label': t('console.branches.fromLabel') }, list.filter(function (x) { return !x.merged; }).map(function (x) { return h('option', { value: x.name, text: x.name }); }));
    var ok = btn(t('console.branches.create'), { cls: 'primary' });
    var m = modal({ title: t('console.branches.newTitle'), body: [h('div', { class: 'form' }, [
      h('div', null, [h('label', { class: 'k', text: t('console.branches.name') }), name]),
      h('div', null, [h('label', { class: 'k', text: t('console.branches.fromLabel') }), from]),
      h('div', { class: 'note', text: t('console.branches.nameRule') })
    ])], foot: [btn(t('console.cancel'), {}, function () { m.close(); }), ok] });
    ok.addEventListener('click', function () {
      var n = name.value.trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(n) || n.toLowerCase() === 'main') { m.error(t('console.branches.nameRule')); name.focus(); return; }
      busy(ok, api('POST', '/admin/api/branch', { sessionId: sid, action: 'create', name: n, label: n, from: from.value || 'main' }).then(function (r) {
        var o = outcome(r);
        if (!o.ok) { m.error(errText(o)); return; }
        m.close(); report('ok', t('console.branches.created', n)); tick(true);
      }, function (e) { m.error(errText(e)); }));
    });
  }
  function deleteBranch(sid, name, b) {
    confirmBox({ title: t('console.branches.deleteTitle', name), ok: t('console.branches.delete'), danger: true, body: [t('console.branches.deleteText', name)] }).then(function (yes) {
      if (yes) act(b, 'POST', '/admin/api/branch', { sessionId: sid, action: 'delete', name: name }, t('console.branches.deleted', name));
    });
  }
  function conflictKey(c) { return c.kind === 'mission' ? 'mission:' + c.id : String(c.id); }
  function conflictKind(c) { return c.kind === 'mission' ? 'mission' : String(c.ekind || 'Object'); }
  /** Side choices for a list of conflicts: one switch per kind, one per row. `named` rows read by name instead of the server's sentence. */
  function conflictPicker(conflicts, picks, from, target, named, changed) {
    var kinds = {};
    conflicts.forEach(function (c) { var k = conflictKind(c); kinds[k] = (kinds[k] || 0) + 1; });
    var sideOf = function (c) { return picks.byId[conflictKey(c)] || picks.byKind[conflictKind(c)] || ''; };
    var segs = [];
    var refresh = function () { segs.forEach(function (sg) { sg.update(); }); changed(); };
    var seg = function (get, set, labelled) {
      var mk = function (side, text) { return h('button', { type: 'button', text: text, 'aria-pressed': 'false', on: { click: function () { set(get() === side ? '' : side); refresh(); } } }); };
      var a = mk('ours', t('console.merge.ours', target)), b2 = mk('theirs', t('console.merge.theirs', from));
      var el = h('div', { class: 'seg', role: 'group', 'aria-label': labelled }, [a, b2]);
      segs.push({ update: function () { var v = get(); a.className = v === 'ours' ? 'on' : ''; b2.className = v === 'theirs' ? 'on' : ''; a.setAttribute('aria-pressed', String(v === 'ours')); b2.setAttribute('aria-pressed', String(v === 'theirs')); } });
      return el;
    };
    var bulk = Object.keys(kinds).map(function (k) {
      var kl = kindLabel(k);
      return h('div', { class: 'bulk' }, [h('span', { class: 'k', text: kl + ' (' + kinds[k] + ')' }),
        seg(function () { return picks.byKind[k] || ''; }, function (v) { if (v) picks.byKind[k] = v; else delete picks.byKind[k]; }, t('console.merge.allOf', kl))]);
    });
    var rows = conflicts.map(function (c) {
      var what, label;
      if (!named) { label = String(c.text || (c.kind + ' ' + c.id)); what = h('span', { class: 'what', text: label }); }
      else if (c.kind === 'mission') {
        label = String(c.name || c.id);
        what = h('span', { class: 'what' }, [h('span', { class: 'mono', text: label }),
          h('div', { class: 'dim', text: t('console.merge.sides', target, shortVal(c.ours), from, shortVal(c.theirs)) })]);
      } else {
        var et = entityText(c.ours || c.theirs || c.base, c.id, c.name);
        label = et.name;
        var why = Array.isArray(c.fields) && c.fields.length ? c.fields.map(fieldLabel).join(', ') : (c.text ? String(c.text) : '');
        what = h('span', { class: 'what' }, [h('span', { class: 'dn', text: et.name }), et.sub ? h('span', { class: 'dim', text: ' ' + et.sub }) : null, h('span', { class: 'id', text: ' ' + et.id }),
          h('div', { class: 'dim', text: kindLabel(conflictKind(c)) + (why ? ' · ' + why : '') })]);
      }
      return h('div', { class: 'conflict' }, [what,
        seg(function () { return sideOf(c); }, function (v) { if (v) picks.byId[conflictKey(c)] = v; else delete picks.byId[conflictKey(c)]; }, label)]);
    });
    return { bulk: bulk, rows: rows, refresh: refresh, left: function () { return conflicts.filter(function (c) { return !sideOf(c); }).length; } };
  }
  function resolveOf(picks) { return { byId: Object.assign({}, picks.byId), byKind: Object.assign({}, picks.byKind) }; }
  /** What a merge would change, read from the server's trial merge, then the merge itself tied to the revisions that trial saw. */
  function mergePreviewDialog(sid, from, list, x) {
    var targets = list.filter(function (y) { return y.name !== from && !y.merged; });
    var into = h('select', { 'aria-label': t('console.merge.into') }, targets.map(function (y) { return h('option', { value: y.name, text: y.name, selected: y.name === 'main' ? true : null }); }));
    var me = list.filter(function (y) { return y.name === from; })[0] || { name: from, base: 0, commits: 0 };
    var fx = branchFacts(me, list, feedOf(x));
    var go = btn(t('console.merge.go'), { cls: 'primary', disabled: true });
    var moved = h('div');
    var area = h('div', { class: 'preview', 'aria-live': 'polite' });
    var m = modal({ title: t('console.merge.title', from), wide: true, body: [
      h('p', { text: t('console.merge.text', from) }),
      h('div', { class: 'form' }, [h('div', null, [h('label', { class: 'k', text: t('console.merge.into') }), into])]),
      h('div', { class: 'counts' }, [
        h('div', null, [h('span', { class: 'v', text: fmtNum(fx.ahead) }), h('span', { class: 'k', text: t('console.merge.ahead', from) })]),
        h('div', null, [h('span', { class: 'v', text: fx.behind === null ? '-' : fmtNum(fx.behind) }), h('span', { class: 'k', text: t('console.merge.behind', fx.from.branch, fmtNum(fx.from.revision)) })])
      ]),
      moved, area
    ], foot: [btn(t('console.cancel'), {}, function () { m.close(); }), go] });
    var picks = { byId: {}, byKind: {} };
    // seq drops the answer of a preview that a newer one replaced. That is the pattern AGENTS.md 4.23 warns about,
    // and it holds here because nothing fires load() in a burst: only a change of target or a refused merge does,
    // so the newest answer always lands, as a preview or as an error.
    var seq = 0, last = null, picker = null, merging = false;
    var status = h('p', { class: 'note' });
    var sync = function () {
      var left = picker ? picker.left() : 0;
      if (picker) status.textContent = left ? tn('console.merge.left', left) : t('console.merge.allSet');
      go.disabled = merging || !last || left > 0;
    };
    var load = function (why) {
      var my = ++seq;
      last = null; picker = null; sync();
      fill(moved, why ? h('div', { class: 'notice warn', role: 'alert' }, [icon('alert'), h('span', { class: 'grow', text: why })]) : null);
      fill(area, [h('p', { class: 'dim', text: t('console.merge.previewing') }), h('span', { class: 'sk w60' }), h('span', { class: 'sk w80' })]);
      var target = into.value || 'main';
      api('POST', '/admin/api/branch', { sessionId: sid, action: 'merge', from: from, into: target, strategy: 'fail', dryRun: true }).then(function (r) {
        if (my !== seq || m.closed) return;
        var o = outcome(r);
        var d = o.data || {};
        // A server that ignores dryRun merges for real: its answer then carries what it applied.
        if (o.ok && ('applied' in d)) { m.close(); report('bad', t('console.merge.notPreview', from, target)); tick(true); return; }
        if (!o.ok && !(o.code === 'merge-conflict' && Array.isArray(d.conflicts))) { fill(area, h('div', { class: 'notice bad' }, [icon('alert'), h('span', { class: 'grow', text: errText(o) })])); return; }
        last = d;
        show(d, target);
      }, function (e) { if (my === seq && !m.closed) fill(area, h('div', { class: 'notice bad' }, [icon('alert'), h('span', { class: 'grow', text: errText(e) })])); });
    };
    var show = function (d, target) {
      var conflicts = Array.isArray(d.conflicts) ? d.conflicts : [];
      var keys = {};
      conflicts.forEach(function (c) { keys[conflictKey(c)] = true; });
      Object.keys(picks.byId).forEach(function (k) { if (!keys[k]) delete picks.byId[k]; });
      Object.keys(picks.byKind).forEach(function (k) { if (!conflicts.some(function (c) { return conflictKind(c) === k; })) delete picks.byKind[k]; });
      var parts = [h('h4', { text: t('console.merge.willChange', target) })];
      var changes = previewChanges(d, keys);
      parts.push(changes || h('p', { class: 'dim', text: conflicts.length ? t('console.merge.onlyConflicts') : t('console.merge.nothing', from, target) }), truncNote(d));
      if (conflicts.length) {
        picker = conflictPicker(conflicts, picks, from, target, true, sync);
        parts.push(h('div', { class: 'notice warn' }, [icon('alert'), h('span', { class: 'grow', text: tn('console.merge.conflicts', conflicts.length) })]),
          h('p', { text: t('console.merge.bulk') }), h('div', null, picker.bulk), h('div', { class: 'conflicts' }, picker.rows), status);
        picker.refresh();
      }
      fill(area, parts);
      sync();
    };
    into.addEventListener('change', function () { load(''); });
    go.addEventListener('click', function () {
      if (!last) return;
      var target = into.value || 'main';
      var body = { sessionId: sid, action: 'merge', from: from, into: target, strategy: 'fail' };
      if (picker) body.resolve = resolveOf(picks);
      // With expect, the server refuses with merge-stale if either branch moved since the preview the person read
      // (server-rs/src/handlers.rs; mergeDryRun, and so this dialog, is only announced by the Rust server today).
      if (typeof last.baseRevision === 'number' && typeof last.targetRevision === 'number') body.expect = { baseRevision: last.baseRevision, targetRevision: last.targetRevision };
      merging = true; sync();
      api('POST', '/admin/api/branch', body).then(function (r) {
        merging = false;
        var o = outcome(r);
        if (o.ok) { m.close(); report('ok', t('console.merge.done', from, target)); tick(true); return; }
        m.error('');
        if (o.code === 'merge-stale') { load(t('console.merge.stale', from, target)); return; }
        if (o.code === 'merge-conflict') { load(t('console.merge.newConflicts')); return; }
        sync(); m.error(errText(o));
      }, function (e) { merging = false; sync(); m.error(errText(e)); });
    });
    load('');
  }
  /** The changes a merge would make, conflicts left out: until it has a side, a conflicted row is not in the merged state. */
  function previewChanges(d, conflicted) {
    var D = d.diff;
    if (D && Array.isArray(D.entities)) {
      var keep = {
        entities: D.entities.filter(function (e) { return !conflicted[String(e.entityId)]; }),
        mission: (D.mission || []).filter(function (mm) { return !conflicted['mission:' + mm.key]; }),
        connections: D.connections || []
      };
      if (!keep.entities.length && !keep.mission.length && !keep.connections.length) return null;
      return diffView({ diff: keep }, true);
    }
    var lines = Array.isArray(d.lines) ? d.lines.slice(0, 60) : [];
    return lines.length ? h('div', { class: 'list' }, lines.map(function (ln) { return h('div', { class: 'li' }, h('span', { class: 'what mono', text: String(ln) })); })) : null;
  }
  function mergeDialog(sid, from, list, x) {
    // A server without mergeDryRun gets the older dialog: counts read from the activity feed, and conflicts only
    // once a real merge attempt is refused.
    if (S.caps.mergeDryRun) return mergePreviewDialog(sid, from, list, x);
    var into = h('select', { 'aria-label': t('console.merge.into') }, list.filter(function (y) { return y.name !== from && !y.merged; }).map(function (y) {
      return h('option', { value: y.name, text: y.name, selected: y.name === 'main' ? true : null });
    }));
    var go = btn(t('console.merge.go'), { cls: 'primary' });
    var f = feedOf(x);
    var me = list.filter(function (y) { return y.name === from; })[0] || { name: from, base: 0, commits: 0 };
    var fx = branchFacts(me, list, f);
    var byWho = {};
    fx.own.forEach(function (e) { var k = e.author || shortId(e.clientId); byWho[k] = (byWho[k] || 0) + 1; });
    var seen = f.loaded && fx.own.length;
    var preview = h('div', { class: 'preview' }, [
      h('div', { class: 'counts' }, [
        h('div', null, [h('span', { class: 'v', text: fmtNum(me.commits || 0) }), h('span', { class: 'k', text: t('console.merge.ahead', from) })]),
        h('div', null, [h('span', { class: 'v', text: fx.behind === null ? '-' : fmtNum(fx.behind) }), h('span', { class: 'k', text: t('console.merge.behind', fx.from.branch, fmtNum(fx.from.revision)) })])
      ]),
      seen ? h('p', { text: t('console.merge.what', countsText(classCounts(fx.own))) }) : null,
      seen ? h('p', { class: 'dim', text: t('console.merge.who', Object.keys(byWho).map(function (k) { return k + ' (' + byWho[k] + ')'; }).join(', ')) }) : null,
      f.loaded && fx.own.length < (me.commits || 0) ? h('div', { class: 'note', text: t('console.merge.partial', fmtNum(fx.own.length), fmtNum(me.commits)) }) : null
    ]);
    var m = modal({ title: t('console.merge.title', from), wide: true, body: [
      h('p', { text: t('console.merge.text', from) }),
      preview,
      h('div', { class: 'form' }, [h('div', null, [h('label', { class: 'k', text: t('console.merge.into') }), into])]),
      h('div', { class: 'notice' }, [icon('alert'), h('span', { class: 'grow', text: t('console.merge.noDry') })])
    ], foot: [btn(t('console.cancel'), {}, function () { m.close(); }), go] });
    var picks = { byId: {}, byKind: {} };
    var run = function (b, resolve) {
      var body = { sessionId: sid, action: 'merge', from: from, into: into.value || 'main', strategy: 'fail' };
      if (resolve) body.resolve = resolve;
      return busy(b, api('POST', '/admin/api/branch', body).then(function (r) {
        var o = outcome(r);
        if (o.ok) { m.close(); report('ok', t('console.merge.done', from, body.into)); tick(true); return; }
        if (o.code === 'merge-conflict' && o.data && Array.isArray(o.data.conflicts)) { conflictsView(o.data.conflicts, body.into); return; }
        m.error(errText(o));
      }, function (e) { m.error(errText(e)); }));
    };
    go.addEventListener('click', function () { run(go, null); });
    function conflictsView(conflicts, target) {
      var apply = btn(t('console.merge.apply'), { cls: 'primary' });
      var count = h('span', { class: 'note' });
      var p = conflictPicker(conflicts, picks, from, target, false, function () {
        var left = p ? p.left() : conflicts.length;
        count.textContent = left ? tn('console.merge.left', left) : t('console.merge.allSet');
        apply.disabled = left > 0;
      });
      m.setBody([
        h('div', { class: 'notice warn' }, [icon('alert'), h('span', { class: 'grow', text: tn('console.merge.conflicts', conflicts.length) })]),
        h('p', { text: t('console.merge.bulk') }), h('div', null, p.bulk),
        h('div', { class: 'conflicts' }, p.rows), h('p', null, count)
      ]);
      m.setFoot([btn(t('console.cancel'), {}, function () { m.close(); }), apply]);
      apply.addEventListener('click', function () { run(apply, resolveOf(picks)); });
      p.refresh();
    }
  }
  function compatText(v) { return has('console.compat.' + v) ? t('console.compat.' + v) : String(v); }
  function editSettings(sid, st, s) {
    var vis = h('select', { 'aria-label': t('console.set.visibility') }, [h('option', { value: 'public', text: t('console.vis.public'), selected: st.visibility === 'public' ? true : null }), h('option', { value: 'private', text: t('console.vis.private'), selected: st.visibility !== 'public' ? true : null })]);
    var max = h('input', { type: 'number', min: '1', max: '256', value: String((s && s.maxPlayers) || st.maxPlayers || 16), 'aria-label': t('console.set.max') });
    var strict = h('input', { type: 'checkbox', checked: st.strictLocks ? true : null });
    var cs = h('input', { type: 'checkbox', checked: st.allowInit ? true : null });
    // Only from a server that lists its permissions; not a moderator's to change (S.auth 'token', rank 1).
    var perms = st.permissions && typeof st.permissions.restore === 'boolean' && !(narrow() && S.auth !== 'pass') ? st.permissions : null;
    var restore = h('input', { type: 'checkbox', checked: perms && perms.restore ? true : null });
    var compat = h('select', { 'aria-label': t('console.set.compat') }, ['off', 'reviewed', 'all'].map(function (v) {
      return h('option', { value: v, text: compatText(v), selected: (st.compatCode || 'reviewed') === v ? true : null });
    }));
    var pw = h('input', { type: 'password', autocomplete: 'new-password', maxlength: '128', placeholder: t('console.set.pwKeep'), 'aria-label': t('console.set.password') });
    var clear = h('input', { type: 'checkbox' });
    // A pass and a moderator change the name, visibility, password and required mods; the rest is the game's or an admin's.
    var pass = narrow();
    var title = h('input', { type: 'text', maxlength: '64', value: st.title || '', placeholder: t('console.set.titleNone'), 'aria-label': t('console.set.title') });
    var modsText = (Array.isArray(st.requiredMods) ? st.requiredMods : []).map(function (md) { return md.workshopId ? md.name + ' | ' + md.workshopId : md.name; }).join('\n');
    var mods = h('textarea', { rows: '4', class: 'mono', spellcheck: 'false', 'aria-label': t('console.set.mods') });
    mods.value = modsText;
    var ok = btn(t('console.set.save'), { cls: 'primary' });
    var m = modal({ title: t('console.set.editTitle'), body: h('div', { class: 'form' }, [
      h('div', null, [h('label', { class: 'k', text: t('console.set.title') }), title]),
      h('div', null, [h('label', { class: 'k', text: t('console.set.visibility') }), vis]),
      // A host pass changes what its holder could change from the game for anyone: the rest stays with the host there.
      pass ? null : h('div', null, [h('label', { class: 'k', text: t('console.set.max') }), max]),
      pass ? null : h('div', null, [h('label', { class: 'k', text: t('console.set.compat') }), compat]),
      pass ? null : h('label', { class: 'check' }, [strict, h('span', { text: t('console.set.strictLocksLabel') })]),
      pass ? null : h('label', { class: 'check' }, [cs, h('span', { text: t('console.set.allowInitLabel') })]),
      perms ? h('label', { class: 'check' }, [restore, h('span', { text: t('console.set.restoreLabel') })]) : null,
      h('div', null, [h('label', { class: 'k', text: t('console.set.password') }), pw]),
      h('label', { class: 'check' }, [clear, h('span', { text: t('console.set.pwClear') })]),
      h('div', null, [h('label', { class: 'k', text: t('console.set.mods') }), mods, h('div', { class: 'note', text: t('console.set.modsHint') })]),
      pass ? null : h('div', { class: 'note', text: t('console.set.allowInitWarn') })
    ]), foot: [btn(t('console.cancel'), {}, function () { m.close(); }), ok] });
    ok.addEventListener('click', function () {
      var body = { title: title.value.trim(), visibility: vis.value, maxPlayers: Math.max(1, Math.min(256, parseInt(max.value, 10) || 1)), strictLocks: strict.checked, allowInit: cs.checked, compatCode: compat.value };
      if (pass) body = { title: body.title, visibility: body.visibility };
      if (perms && restore.checked !== perms.restore) body.permissions = { restore: restore.checked };
      // Sent only when changed: the game's own list carries versions and class counts the box does not show.
      if (mods.value !== modsText) body.requiredMods = mods.value.split('\n').map(function (ln) { return ln.trim(); }).filter(Boolean).slice(0, 128).map(function (ln) {
        var i = ln.lastIndexOf('|');
        return i > 0 ? { name: ln.slice(0, i).trim(), workshopId: ln.slice(i + 1).trim() } : { name: ln };
      });
      // An empty password field keeps the current password; only the box removes it.
      if (clear.checked) body.password = '';
      else if (pw.value) body.password = pw.value;
      busy(ok, api('POST', '/admin/api/session/settings', { sessionId: sid, settings: body }).then(function (r) {
        var o = outcome(r);
        if (!o.ok) { m.error(errText(o)); return; }
        m.close(); report('ok', t('console.set.saved')); tick(true);
      }, function (e) { m.error(errText(e)); }));
    });
  }

  // Clients.
  function viewClients() {
    if (!S.clients) return page(t('console.clients.title'), null, null, [skeleton()]);
    var names = {};
    ((S.ov && S.ov.sessions) || []).forEach(function (s) { (s.players || []).forEach(function (p) { names[s.sessionId + '|' + p.clientId] = p.name; }); });
    var list = S.clients.slice().sort(function (a, b) { return (a.listening ? 1 : 0) - (b.listening ? 1 : 0) || String(a.sessionId).localeCompare(String(b.sessionId)); });
    var body = !list.length ? h('div', { class: 'table-wrap' }, empty(t('console.clients.none'), t('console.clients.noneHint'))) : h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, [
      h('thead', null, h('tr', null, [th(t('console.col.name')), th(t('console.col.session')), th(t('console.col.state')), th(t('console.col.client')), th('')])),
      h('tbody', null, list.map(function (c) {
        var nm = names[c.sessionId + '|' + c.clientId];
        var name = nm && nm !== c.clientId ? nm : shortId(c.clientId);
        var st = c.listening ? badge(t('console.clients.waiting')) : badge(t('console.clients.inSession'), 'green');
        return h('tr', null, [
          h('td', { class: 'name' }, [name, h('div', { class: 'row-sub', text: c.sessionId ? t('console.clients.subIn', titleOf(c.sessionId) || c.sessionId) : t('console.clients.waiting') })]),
          h('td', { class: 'dim' }, c.sessionId ? h('a', { href: '#sessions/' + c.sessionId, text: titleOf(c.sessionId) || c.sessionId }) : ''),
          h('td', { class: 'dim' }, st),
          h('td', { class: 'id', text: shortId(c.clientId) }),
          h('td', { class: 'acts' }, c.sessionId ? btn(t('console.members.kick'), { cls: 'danger sm' }, function (e, b) { kick(c.sessionId, c.clientId, name, b); }) : null)
        ]);
      }))
    ]));
    return page(t('console.clients.title'), [t('console.clients.sub')], null, [body]);
  }

  // Logs.
  function viewLogs() {
    var lv = S.logLevel, q = S.logFilter.toLowerCase();
    var shown = S.log.filter(function (e) {
      if (lv !== 'all' && levelOf(e) !== lv) return false;
      if (q && (String(e.kind) + ' ' + mask(e.msg) + ' ' + String(e.sessionId || '')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).slice(-500).reverse();
    var chips = h('div', { class: 'chips', role: 'group', 'aria-label': t('console.logs.level') }, [['all', 'console.logs.all'], ['error', 'console.logs.errors'], ['warn', 'console.logs.warnings'], ['info', 'console.logs.info']].map(function (c) {
      return h('button', { type: 'button', class: 'chip' + (lv === c[0] ? ' on' : ''), 'aria-pressed': String(lv === c[0]), text: t(c[1]), on: { click: function () { S.logLevel = c[0]; render(true); } } });
    }));
    var search = h('input', { type: 'search', class: 'grow', placeholder: t('console.logs.search'), 'aria-label': t('console.logs.search'), value: S.logFilter });
    // Same rebuild as the sessions search: focus and caret go back on the new input.
    search.addEventListener('input', function () { S.logFilter = search.value; clearTimeout(search.tm); search.tm = setTimeout(function () { render(true); var s2 = document.querySelector('main input[type=search]'); if (s2) { s2.focus(); s2.setSelectionRange(s2.value.length, s2.value.length); } }, 200); });
    var pause = h('button', { type: 'button', class: 'tgl' + (S.logPaused ? ' on' : ''), 'aria-pressed': String(S.logPaused), on: { click: function () { S.logPaused = !S.logPaused; render(true); if (!S.logPaused) tick(true); } } },
      [icon(S.logPaused ? 'play' : 'pause'), h('span', { text: S.logPaused ? t('console.logs.resume') : t('console.logs.pause') })]);
    var copy = btn(t('console.logs.copy'), { icon: 'copy', disabled: !shown.length }, function () {
      copyText(shown.slice().reverse().map(function (e) { return new Date(e.t).toISOString() + ' ' + levelOf(e) + ' ' + e.kind + ' ' + mask(e.msg) + (e.sessionId ? ' [' + e.sessionId + ']' : ''); }).join('\n'));
    });
    var body;
    if (!S.logLoaded) body = skeleton();
    else if (!shown.length) body = h('div', { class: 'logbox' }, empty(S.log.length ? t('console.logs.noMatch') : t('console.logs.none'), S.log.length ? '' : t('console.logs.noneHint')));
    else body = h('div', { class: 'logbox', role: 'log', 'aria-live': S.logPaused ? 'off' : 'polite' }, shown.map(function (e) {
      var l = levelOf(e);
      return h('div', { class: 'logline' }, [h('span', { class: 't', text: fmtTime(e.t, false) }),
        h('span', { class: 'lv' }, badge(t('console.level.' + l), l === 'error' ? 'red' : l === 'warn' ? 'amber' : null)),
        h('span', { class: 'kd', text: String(e.kind || '') }),
        h('span', { class: 'm' }, [mask(e.msg), e.sessionId ? h('span', { class: 's', text: '  ' + e.sessionId }) : null])]);
    }));
    var p = page(t('console.logs.title'), [S.logPaused ? t('console.logs.paused') : t('console.logs.sub')], null, [h('div', { class: 'toolbar' }, [chips, search, pause, copy]), body, h('div', { class: 'note', text: t('console.logs.masked') })]);
    p.classList.add('wide');
    return p;
  }

  // Settings.
  function viewSettings() {
    var srv = S.server || {};
    var lim = srv.limits || {};
    var unk = function () { return h('span', { class: 'dim', text: t('console.unavailable') }); };
    var pol = srv.snapshotPolicy;
    var server = isAdmin() ? group(t('console.settings.server'), h('div', { class: 'fields' }, [
      field(t('console.server.token'), tokenBadge(), t('console.settings.tokenWhy')),
      field(t('console.server.mode'), modeText(), t('console.settings.modeWhy')),
      field(t('console.settings.requirePw'), typeof srv.requirePassword === 'boolean' ? badge(srv.requirePassword ? t('console.on') : t('console.off'), srv.requirePassword ? 'green' : null) : unk(), t('console.settings.requirePwWhy')),
      field(t('console.settings.maxSessions'), typeof lim.maxSessions === 'number' ? h('span', { class: 'num', text: fmtNum(lim.maxSessions) }) : unk(), t('console.settings.maxSessionsWhy')),
      field(t('console.settings.maxMembers'), typeof lim.maxClients === 'number' ? h('span', { class: 'num', text: fmtNum(lim.maxClients) }) : unk(), t('console.settings.maxMembersWhy')),
      field(t('console.settings.autoVersions'), h('span', { text: pol && typeof pol.autoGapMs === 'number' ? t('console.settings.autoVersionsLive', fmtDur(pol.autoGapMs / 1000), pol.autoKeep) : t('console.settings.autoVersionsDefault') }), t('console.settings.autoVersionsWhy')),
      field(t('console.server.protocol'), h('span', { class: 'mono', text: S.ov ? String(S.ov.protocol) : '1' }), t('console.settings.protocolWhy'))
    ])) : null;
    var where = isAdmin() ? h('div', { class: 'note', text: t('console.settings.where') }) : null;
    var live = isAdmin() && rank() >= 1 ? liveGroup() : null;
    var me = S.auth === 'token' && S.who ? h('div', { class: 'note', text: t('console.settings.signedInAs', S.who.name || '', roleText(S.who.role)) }) : null;
    var th = root.getAttribute('data-theme');
    var segOf = function (opts, cur, set, label) {
      return h('div', { class: 'seg', role: 'group', 'aria-label': label }, opts.map(function (o) {
        return h('button', { type: 'button', class: cur === o[0] ? 'on' : '', 'aria-pressed': String(cur === o[0]), text: o[1], on: { click: function () { set(o[0]); } } });
      }));
    };
    // Forget moves the token to sessionStorage rather than dropping it, so this tab stays signed in.
    var remembered = !!LS.getItem(K_TOKEN);
    var browser = group(t('console.settings.browser'), h('div', { class: 'fields' }, [
      field(t('console.settings.language'), LANGS.length <= 2 ? segOf(LANGS.map(function (l) { return [l.code, langName(l)]; }), LANG, setLang, t('console.settings.language')) : langSelect(),
        langOf(LANG).complete < 100 ? t('console.lang.partialWhy', langOf(LANG).name, fmtNum(langOf(LANG).complete)) : null),
      field(t('console.settings.theme'), segOf([['light', t('console.settings.light')], ['dark', t('console.settings.dark')]], th, function (v) { setTheme(v); render(true); }, t('console.settings.theme'))),
      S.auth === 'token' ? field(t('console.settings.tokenStore'), [h('span', { text: remembered ? t('console.settings.remembered') : t('console.settings.tabOnly') }),
        remembered ? btn(t('console.settings.forget'), { cls: 'sm' }, function () { SS.setItem(K_TOKEN, S.token); LS.removeItem(K_TOKEN); report('ok', t('console.settings.forgotten')); render(true); }) : null], t('console.settings.tokenStoreWhy')) : null
    ]));
    var gate = live && S.caps.allowList ? accessGroup(null, null) : null;
    return page(t('console.settings.title'), [t('console.settings.sub')], null, [me, server, live, gate, where, browser]);
  }
  // What the console changes while the server runs (server-settings.json in the data folder), the reset back to the
  // values the server started with, and a new admin key. The rest is read at start: listed, with the restart hint.
  function liveGroup() {
    var L = S.live;
    if (!L) return skeleton();
    var cur = L.settings || {}, def = L.defaults || {}, changed = L.changed || [];
    var row = function (k, v) {
      var tag = changed.indexOf(k) >= 0 ? badge(t('console.live.changed'), 'amber') : null;
      return field(t('console.live.' + k), [h('span', { class: 'num', text: v }), tag ? ' ' : null, tag], t('console.live.' + k + 'Why'));
    };
    var mb = function (n) { return n ? fmtBytes(n * 1048576) : t('console.live.noCap'); };
    var used = typeof L.dataBytes === 'number' ? L.dataBytes : null;
    var tools = [];
    if (rank() >= 2) tools.push(btn(t('console.live.edit'), { cls: 'sm' }, function () { editLive(cur); }));
    if (rank() >= 3) tools.push(btn(t('console.live.reset'), { cls: 'sm danger' }, function (e, b) { resetLive(b, changed); }));
    var keyRow = rank() >= 3 && S.auth !== 'proxy' ? field(t('console.key.title'), btn(t('console.key.new'), { cls: 'sm danger' }, function (e, b) { newAdminKey(b); }), t('console.key.why')) : null;
    return group(t('console.live.title'), [h('div', { class: 'fields' }, [
      row('requirePassword', cur.requirePassword ? t('console.on') : t('console.off')),
      row('maxSessions', fmtNum(cur.maxSessions)),
      row('maxPlayers', fmtNum(cur.maxPlayers)),
      row('maxDataMb', mb(cur.maxDataMb) + (used !== null ? ' · ' + t('console.live.used', fmtBytes(used)) : '')),
      typeof cur.locked === 'boolean' ? row('locked', cur.locked ? t('console.on') : t('console.off')) : null,
      typeof cur.allowList === 'boolean' ? row('allowList', cur.allowList ? t('console.on') : t('console.off')) : null,
      keyRow
    ]), h('div', { class: 'note', text: t('console.live.defaults', def.requirePassword ? t('console.on') : t('console.off'), fmtNum(def.maxSessions), fmtNum(def.maxPlayers), mb(def.maxDataMb)) }),
      h('div', { class: 'note', text: t('console.live.restartOnly', (L.restartOnly || []).join(', ')) })], tools);
  }
  function editLive(cur) {
    var rp = h('input', { type: 'checkbox', checked: cur.requirePassword ? true : null });
    var lk = h('input', { type: 'checkbox', checked: cur.locked ? true : null });
    var al = h('input', { type: 'checkbox', checked: cur.allowList ? true : null });
    var gates = typeof cur.locked === 'boolean';
    var num = function (k, v, min, max) { return h('input', { type: 'number', min: String(min), max: String(max), value: String(v), 'aria-label': t('console.live.' + k) }); };
    var ms = num('maxSessions', cur.maxSessions, 1, 100000), mp = num('maxPlayers', cur.maxPlayers, 1, 256), md = num('maxDataMb', cur.maxDataMb || 0, 0, 10000000);
    var ok = btn(t('console.set.save'), { cls: 'primary' });
    var m = modal({ title: t('console.live.editTitle'), body: h('div', { class: 'form' }, [
      h('label', { class: 'check' }, [rp, h('span', { text: t('console.live.requirePassword') })]),
      gates ? h('label', { class: 'check' }, [lk, h('span', { text: t('console.live.locked') })]) : null,
      gates ? h('label', { class: 'check' }, [al, h('span', { text: t('console.live.allowList') })]) : null,
      h('div', null, [h('label', { class: 'k', text: t('console.live.maxSessions') }), ms]),
      h('div', null, [h('label', { class: 'k', text: t('console.live.maxPlayers') }), mp]),
      h('div', null, [h('label', { class: 'k', text: t('console.live.maxDataMb') }), md]),
      h('div', { class: 'note', text: t('console.live.editNote') })
    ]), foot: [btn(t('console.cancel'), {}, function () { m.close(); }), ok] });
    ok.addEventListener('click', function () {
      var all = { requirePassword: rp.checked, maxSessions: parseInt(ms.value, 10) || 1, maxPlayers: parseInt(mp.value, 10) || 1, maxDataMb: parseInt(md.value, 10) || 0 };
      if (gates) { all.locked = lk.checked; all.allowList = al.checked; }
      // Only what was changed: a value left alone keeps following the server's start value.
      var body = {};
      Object.keys(all).forEach(function (k) { if (all[k] !== (k === 'maxDataMb' ? cur[k] || 0 : cur[k])) body[k] = all[k]; });
      if (!Object.keys(body).length) { m.close(); return; }
      busy(ok, api('POST', '/admin/api/server/settings', { settings: body }).then(function (r) {
        var o = outcome(r);
        if (!o.ok) { m.error(errText(o)); return; }
        S.live = o.raw; m.close(); report('ok', t('console.live.saved')); render(true);
      }, function (e) { m.error(errText(e)); }));
    });
  }
  function resetLive(b, changed) {
    confirmBox({ title: t('console.live.resetTitle'), danger: true, ok: t('console.live.reset'), body: [
      changed.length ? t('console.live.resetWhat', changed.map(function (k) { return t('console.live.' + k); }).join(', ')) : t('console.live.resetNothing'),
      t('console.live.resetKept'), t('console.live.resetBackup')
    ] }).then(function (yes) {
      if (!yes) return;
      busy(b, api('POST', '/admin/api/server/reset', { confirm: true }).then(function (r) {
        var o = outcome(r);
        if (!o.ok) { report('bad', errText(o)); return; }
        S.live = o.raw;
        var names = (o.raw.reset || []).map(function (k) { return t('console.live.' + k); }).join(', ');
        report('ok', names ? t('console.live.resetDone', names) : t('console.live.resetNone'));
        render(true);
      }, function (e) { if (e && e.code !== 'denied') report('bad', errText(e)); }));
    });
  }
  function newAdminKey(b) {
    confirmBox({ title: t('console.key.confirmTitle'), danger: true, word: 'NEW KEY', ok: t('console.key.new'), body: [t('console.key.confirmBody'), t('console.key.confirmFiles')] }).then(function (yes) {
      if (!yes) return;
      busy(b, api('POST', '/admin/api/admin-key', { confirm: true }).then(function (r) {
        var o = outcome(r);
        if (!o.ok) { report('bad', errText(o)); return; }
        var key = String(o.raw.adminKey || '');
        // This page signed in with the old key: it carries on with the new one, kept where the old one was.
        if (S.auth === 'token' && S.who && S.who.kind === 'owner') {
          var kept = !!LS.getItem(K_TOKEN);
          S.token = key; (kept ? LS : SS).setItem(K_TOKEN, key);
        }
        var files = o.raw.files || [];
        showKeyOnce(t('console.key.shownTitle'), [
          files.length ? t('console.key.files', files.join(', ')) : t('console.key.noFiles'),
          o.raw.survivesRestart ? t('console.key.survives') : t('console.key.notSurvives')
        ], key, null);
        report('ok', t('console.key.replaced'));
      }, function (e) { if (e && e.code !== 'denied') report('bad', errText(e)); }));
    });
  }

  // Accounts (the owner) and the audit list (admins): who may open this console besides the admin key.
  function viewAccounts() {
    var kids = [];
    if (rank() >= 3) {
      var acc = S.accounts;
      kids.push(group(t('console.acc.title'), !acc ? skeleton() : !acc.length ? empty(t('console.acc.none'), t('console.acc.noneHint')) : h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, [
        h('thead', null, h('tr', null, [th(t('console.col.name')), th(t('console.col.role')), th(t('console.col.state')), th(t('console.acc.lastUsed')), th('')])),
        h('tbody', null, acc.map(function (a) {
          var st = a.disabled ? badge(t('console.acc.disabled'), 'red') : a.active ? badge(t('console.acc.active'), 'green') : a.invitePending ? badge(t('console.acc.invited'), 'blue') : badge(t('console.acc.noKey'));
          var acts = [
            a.disabled ? btn(t('console.acc.enable'), { cls: 'sm' }, function (e, b) { accAct(b, a, 'enable'); }) : btn(t('console.acc.disable'), { cls: 'sm' }, function (e, b) { accAct(b, a, 'disable'); }),
            btn(t('console.acc.reissue'), { cls: 'sm' }, function (e, b) { accAct(b, a, 'reissue'); }),
            btn(t('console.acc.delete'), { cls: 'sm danger' }, function (e, b) { accAct(b, a, 'delete'); })
          ];
          return h('tr', null, [
            h('td', { class: 'name' }, [a.name, h('div', { class: 'row-sub', text: t('console.acc.created', fmtAgo(a.createdAt), a.createdBy || '') })]),
            h('td', { class: 'dim', text: roleText(a.role) }),
            h('td', { class: 'dim' }, st),
            h('td', { class: 'dim', text: a.lastUsedAt ? fmtAgo(a.lastUsedAt) : '-' }),
            h('td', { class: 'acts' }, acts)
          ]);
        }))
      ])), [btn(t('console.acc.create'), { cls: 'sm primary' }, function () { createAccount(); })]));
      kids.push(h('div', { class: 'note', text: t('console.acc.roles') }));
    }
    // Two lists: what the owner and the accounts did, and what hosts' passes did. One merged list
    // let a busy pass push every account line out of view.
    var auditBox = function (list) {
      return !list.length ? empty(t('console.audit.none'), '') : h('div', { class: 'logbox' }, list.map(function (e) {
        return h('div', { class: 'logline' }, [h('span', { class: 't', text: fmtTime(e.t, true) }), h('span', { class: 'kd', text: String(e.action || '') }), h('span', { class: 'm', text: String(e.who || '') + (e.target ? ' · ' + mask(e.target) : '') })]);
      }));
    };
    var au = S.audit;
    kids.push(group(t('console.audit.title'), !au ? skeleton() : auditBox(au.own || [])));
    kids.push(group(t('console.audit.passTitle'), !au ? skeleton() : auditBox(au.pass || [])));
    return page(t('console.acc.page'), [t('console.acc.sub')], null, kids);
  }
  function inviteLink(code) { return location.origin + '/admin/#invite=' + code; }
  function createAccount() {
    var name = h('input', { type: 'text', maxlength: '48', 'aria-label': t('console.col.name') });
    var role = h('select', { 'aria-label': t('console.col.role') }, ['moderator', 'admin'].map(function (r) { return h('option', { value: r, text: roleText(r) }); }));
    var ok = btn(t('console.acc.create'), { cls: 'primary' });
    var m = modal({ title: t('console.acc.createTitle'), body: h('div', { class: 'form' }, [
      h('div', null, [h('label', { class: 'k', text: t('console.col.name') }), name]),
      h('div', null, [h('label', { class: 'k', text: t('console.col.role') }), role]),
      h('div', { class: 'note', text: t('console.acc.roles') })
    ]), foot: [btn(t('console.cancel'), {}, function () { m.close(); }), ok] });
    ok.addEventListener('click', function () {
      var nm = name.value.trim();
      busy(ok, api('POST', '/admin/api/accounts', { action: 'create', name: nm, role: role.value }).then(function (r) {
        var o = outcome(r);
        if (!o.ok) { m.error(errText(o)); return; }
        m.close(); S.accounts = null; loadAccounts().then(function () { render(true); });
        showKeyOnce(t('console.acc.inviteTitle', nm), [t('console.acc.inviteBody', fmtUntil(o.raw.inviteExpiresAt))], inviteLink(o.raw.invite), null);
      }, function (e) { m.error(errText(e)); }));
    });
  }
  function accAct(b, a, action) {
    var go = function () {
      busy(b, api('POST', '/admin/api/accounts', { action: action, id: a.id }).then(function (r) {
        var o = outcome(r);
        if (!o.ok) { report('bad', errText(o)); return; }
        report('ok', t('console.acc.done.' + action, a.name));
        if (o.raw.invite) showKeyOnce(t('console.acc.inviteTitle', a.name), [t('console.acc.inviteBody', fmtUntil(o.raw.inviteExpiresAt))], inviteLink(o.raw.invite), null);
        S.accounts = null; loadAccounts().then(function () { render(true); });
      }, function (e) { if (e && e.code !== 'denied') report('bad', errText(e)); }));
    };
    if (action === 'enable') { go(); return; }
    confirmBox({ title: t('console.acc.confirm.' + action, a.name), danger: action !== 'reissue', ok: t('console.acc.' + action), body: [t('console.acc.confirmBody.' + action, a.name)] }).then(function (yes) { if (yes) go(); });
  }

  // People this server has seen: names they used, when, and whether their id is protected by a secret it gave them.
  function viewPeople() {
    var ps = S.people;
    // Each ban on the row of the person it keeps out. One line per session: a kick ends every seat
    // of a person, and leaves a ban for each. Those of somebody no record matches (they never
    // proved who they are, or were forgotten) are listed above, or nobody could let them back.
    var left = (S.bans || []).slice();
    var bansOn = function (p) {
      var seen = {};
      return left.filter(function (bn) { return bn.person ? bn.person === p.id : (p.clientIds || []).indexOf(bn.clientId) >= 0; }).filter(function (bn) {
        var again = seen[bn.sessionId];
        seen[bn.sessionId] = true;
        left.splice(left.indexOf(bn), 1);
        return !again;
      });
    };
    var where = function (bn) { return bn.title || shortId(bn.sessionId); };
    var body = !ps ? skeleton() : !ps.length ? h('div', { class: 'table-wrap' }, empty(t('console.people.none'), t('console.people.noneHint'))) : h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, [
      h('thead', null, h('tr', null, [th(t('console.col.name')), th(t('console.people.seen')), th(t('console.people.visits'), 'num'), th(t('console.col.client')), th('')])),
      h('tbody', null, ps.map(function (p) {
        var name = (p.names && p.names[0]) || shortId(p.id);
        var out = bansOn(p);
        var acts = [btn(t('console.people.note'), { cls: 'sm' }, function () { noteDialog(p, name); })];
        if (rank() >= 2) acts.push(btn(t('console.people.forget'), { cls: 'sm danger' }, function (e, b) { forgetPerson(b, p, name); }));
        return h('tr', null, [
          h('td', { class: 'name' }, [name, personBadge(p.protected ? 'protected' : 'unprotected'),
            out.length ? h('span', { title: t('console.bans.outWhy') }, [' ', badge(t('console.bans.out'), 'red')]) : null,
            (p.names || []).length > 1 ? h('div', { class: 'row-sub', text: t('console.people.alsoNamed', p.names.slice(1).join(', ')) }) : null,
            p.note ? h('div', { class: 'row-sub', text: t('console.people.noteShown', p.note) }) : null,
            out.map(function (bn) { return h('div', { class: 'row-note' }, [t('console.bans.outOf', where(bn), fmtUntil(bn.until), banMaker(bn)), ' ', liftBtn(bn.sessionId, bn, name)]); })]),
          h('td', { class: 'dim', text: t('console.people.seenRange', fmtTime(p.firstSeen, true), fmtAgo(p.lastSeen)) }),
          h('td', { class: 'num', text: fmtNum(p.visits) }),
          // The client ids this person came with (a game run may change it; the person stays one row).
          h('td', { class: 'id', title: (p.clientIds || []).join(', ') || null, text: (p.clientIds && p.clientIds.length ? p.clientIds : [p.id]).slice(-2).map(shortId).join(', ') }),
          h('td', { class: 'acts' }, acts)
        ]);
      }))
    ]));
    var others = !ps || !left.length ? null : group(t('console.bans.title'), [
      h('div', { class: 'note', text: t('console.bans.listSub') }),
      h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, [
        h('thead', null, h('tr', null, [th(t('console.col.name')), th(t('console.col.client')), th('')])),
        h('tbody', null, left.map(function (bn) {
          var name = bn.name || shortId(bn.clientId);
          return h('tr', null, [
            h('td', { class: 'name' }, [name, h('div', { class: 'row-note', text: t('console.bans.outOf', where(bn), fmtUntil(bn.until), banMaker(bn)) })]),
            h('td', { class: 'id', text: shortId(bn.clientId) }),
            h('td', { class: 'acts' }, liftBtn(bn.sessionId, bn, name))
          ]);
        }))
      ]))
    ]);
    return page(t('console.people.title'), [t('console.people.sub')], null, [others, body]);
  }
  function forgetPerson(b, p, name) {
    confirmBox({ title: t('console.people.forgetTitle', name), danger: true, ok: t('console.people.forget'), body: [t('console.people.forgetBody')] }).then(function (yes) {
      if (!yes) return;
      busy(b, api('POST', '/admin/api/people', { action: 'forget', id: p.id }).then(function (r) {
        var o = outcome(r);
        if (!o.ok) { report('bad', errText(o)); return; }
        report('ok', t('console.people.forgotten', name)); S.people = null; loadPeople().then(function () { render(true); });
      }, function (e) { if (e && e.code !== 'denied') report('bad', errText(e)); }));
    });
  }

  // Start.
  function wire() {
    translateStatic();
    $('menuBtn').addEventListener('click', function () { document.body.classList.toggle('nav-open'); });
    $('navScrim').addEventListener('click', function () { document.body.classList.remove('nav-open'); });
    $('themeBtn').addEventListener('click', function () { setTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'); if (S.route.view === 'settings') render(true); });
    $('langBtn').addEventListener('click', function () { langControl($('langBtn')); });
    if (LANGS.length > 2) { $('langBtn').setAttribute('aria-haspopup', 'menu'); $('langBtn').setAttribute('aria-expanded', 'false'); }
    $('signOutBtn').addEventListener('click', function () { signOut(); });
    // An invite or a pass pasted into a tab already open on the console: the page starts over with it.
    window.addEventListener('hashchange', function () { if (/^#(pass|invite)=/.test(location.hash)) { location.reload(); return; } if (S.auth) onRoute(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') back(); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden && S.auth) tick(true); });
    $('sidebar').addEventListener('click', function (e) { if (e.target.closest('a')) document.body.classList.remove('nav-open'); });
    boot();
  }
  document.addEventListener('DOMContentLoaded', function () {
    // Shown inside another page, the console stays inert: clickjacking needs working buttons.
    if (window.top !== window.self) {
      document.body.textContent = '';
      document.body.appendChild(h('p', { class: 'framed', text: t('console.framed') }));
      return;
    }
    wire();
  });
  // Like eemConsoleBack, nothing in this repository reads this; it is a handle to reach from outside the closure.
  window.eemConsole = { route: route, mask: mask, state: S };
})();
