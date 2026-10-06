/* EEM panel application. Plain DOM, no dependency, no network.
 * Data in:  EEMP.call('info') (local state from SQF) and EEMP.query(view)
 *           (server data, contract ui.query / ui.result).
 * Actions:  EEMP.call('<name>', [args]); every name is checked again on the SQF
 *           side (fn_panelCall.sqf), so nothing here is a trust boundary.
 *           The K5 vocabulary (lobby.create, branch.merge, snapshot.diff ...)
 *           takes ONE object as its argument and answers {ok:true,data} or
 *           {ok:false,error,message}; the message is shown as it arrives.
 *
 * Every <button> carries data-act, and tools/panel_bridge.test.mjs clicks each
 * one in every view: go:<view> changes the view, call:<name> sends that CALL,
 * confirm:<name> opens the confirmation and then sends the CALL, local:<id> is
 * a purely local control the test knows by name. A button that does nothing
 * cannot be added without the test noticing.
 *
 * Refresh model: a view is a function of (info, data). The 6 s tick and the
 * server's "dirty" pushes only FETCH; the DOM is touched when the data really
 * changed, never while the user is typing, and the scroll position and the
 * focused control survive a redraw. The Sessions list is patched, never
 * rebuilt. */
(function () {
  'use strict';
  var DATA = window.EEM_DATA;
  var B = window.EEMP;
  var CP = window.EEM_CP;
  /* VIEWS is the numbering SQF knows (fn_panelCall "view", fn_menuTab); NAV is
     the order the rail shows them in. New views are appended to VIEWS. */
  var VIEWS = ['status', 'sessions', 'git', 'activity', 'you', 'docs', 'about', 'snapshots', 'people', 'content'];
  var NAV = ['status', 'sessions', 'git', 'snapshots', 'activity', 'people', 'content', 'you', 'docs', 'about'];
  var REPO = 'github.com/FreeProject089/EdenEditorMultiplayer';
  var SERVER_CMD = 'node server/src/index.ts';

  var S = {
    view: 'status',
    info: null,
    status: null,
    lang: 'en',
    docId: '',
    pick: null,           // colour draft on the You view, '#rrggbbaa'
    saved: null,          // {name, color} as last applied
    name: null,
    visibility: 'public',
    filter: '',
    lastCode: null,
    seen: {},             // per view: highest revision already drawn (row flash)
    colors: Object.create(null),           // author name -> colour, from the status and activity queries
    f: {},                // form values that must survive a redraw
    merge: null,          // {state: run|ok|err, data, msg}
    diff: null,           // {rev, state: run|ok|err, data, msg}
    data: {},             // last data drawn per view, for a redraw without a fetch
    prevSid: undefined,   // session id at the previous refresh (join / leave detection)
    feedRev: -1,          // highest activity revision already turned into a toast
    feedBuf: {},          // toast coalescing, per author and verb
    feedTimer: 0,
    hsel: []              // History: the uuids the Eden selection resolved to
  };

  /* ---- helpers ------------------------------------------------------ */
  function t(key) {
    var tab = DATA.i18n[S.lang] || DATA.i18n.en;
    var s = tab[key];
    if (s === undefined) s = DATA.i18n.en[key];
    if (s === undefined) s = key;
    for (var i = 1; i < arguments.length; i++) s = s.split('%' + i).join(String(arguments[i]));
    return s;
  }
  /** Plural: key.one / key.other; French counts 0 and 1 as singular. %1 is the count. */
  function tn(key, n) {
    var one = S.lang === 'fr' ? n < 2 : n === 1;
    return t(key + (one ? '.one' : '.other'), n);
  }
  /** Plural with a subject: %1 is `who`, %2 the count. */
  function tw(key, n, who) {
    var one = S.lang === 'fr' ? n < 2 : n === 1;
    return t(key + (one ? '.one' : '.other'), who, n);
  }
  function h(tag, attrs) {
    var n = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
        var v = attrs[k];
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = v;
        else if (k === 'html') n.innerHTML = v;
        else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
        else if (k === 'style') n.setAttribute('style', v);
        else n.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined || c === false) continue;
      if (Array.isArray(c)) { for (var j = 0; j < c.length; j++) if (c[j] != null && c[j] !== false) n.appendChild(typeof c[j] === 'object' ? c[j] : document.createTextNode(String(c[j]))); continue; }
      n.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
    }
    return n;
  }
  function $(sel) { return document.querySelector(sel); }
  function setCls(el, cls, on) {
    var cur = (el.className || '').split(/\s+/).filter(function (x) { return x && x !== cls; });
    if (on) cur.push(cls);
    el.className = cur.join(' ');
  }
  /** A button. `act` is the data-act contract the test reads (see the header). */
  function btn(label, cls, act, onclick, extra) {
    var a = { class: 'btn' + (cls ? ' ' + cls : ''), type: 'button', 'data-act': act, text: label, onclick: onclick };
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) a[k] = extra[k];
    return h('button', a);
  }
  function ago(ms) {
    if (!ms) return '';
    var s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return t('panel.ago.s', s);
    if (s < 3600) return t('panel.ago.m', Math.round(s / 60));
    if (s < 86400) return t('panel.ago.h', Math.round(s / 3600));
    return t('panel.ago.d', Math.round(s / 86400));
  }
  /** Any colour the game or the server may hand over -> '#rrggbb' or '#rrggbbaa' (lower case), else null.
      Arrays are [r,g,b(,a)] in 0..1 (the addon's storage of old) or 0..255. */
  function hexOf(c) {
    if (typeof c === 'string') {
      var m = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(c.trim());
      if (!m) return null;
      var d = m[1].toLowerCase();
      if (d.length === 3) d = d.charAt(0) + d.charAt(0) + d.charAt(1) + d.charAt(1) + d.charAt(2) + d.charAt(2);
      return '#' + d;
    }
    if (Array.isArray(c) && c.length >= 3) {
      var unit = true;
      for (var q = 0; q < Math.min(c.length, 4); q++) if (Number(c[q]) > 1) unit = false;
      var out = '#';
      for (var i = 0; i < Math.min(c.length, 4); i++) {
        var v = Math.max(0, Math.min(255, Math.round(Number(c[i]) * (unit ? 255 : 1))));
        if (isNaN(v)) return null;
        out += ('0' + v.toString(16)).slice(-2);
      }
      return out;
    }
    return null;
  }
  /** The colour in the form the picker and K6 use: '#rrggbbaa'. */
  function hex8Of(c) {
    var x = hexOf(c);
    if (!x) return null;
    return x.length === 7 ? x + 'ff' : x;
  }
  var ERR_CODES = {
    'offline': 'panel.err.offline',
    'not-implemented': 'panel.err.notImplemented',
    'unknown-method': 'panel.err.unknownMethod',
    'bad-request': 'panel.err.badRequest',
    'bad-name': 'panel.git.badName',
    'bad-color': 'panel.you.rejected',
    'world-mismatch': 'panel.err.world',
    'no-camera': 'panel.err.noCamera',
    'no-gesture': 'panel.err.noGesture',
    'no-session': 'panel.git.needSession',
    'unknown-session': 'panel.git.needSession',
    'forbidden': 'panel.err.forbidden',
    'bad-view': 'panel.hist.oldServer',
    'unknown-branch': 'panel.hist.noBranch'
  };
  /** The text for a failed call: the message SQF or the server wrote, else a phrase for the code. */
  function failText(r) {
    var m = r && (r.message || r.msg);
    if (m) return String(m);
    var c = r && r.error;
    if (c && ERR_CODES[c]) return t(ERR_CODES[c]);
    return c ? String(c) : t('panel.err.unknown');
  }
  function errText(e) {
    var m = String((e && e.message) || e || '');
    if (m.indexOf('timeout') === 0) return t('panel.err.timeout');
    if (m === 'noapi') return t('panel.err.noapi');
    if (ERR_CODES[m]) return t(ERR_CODES[m]);
    return m || t('panel.err.unknown');
  }
  /** A click the user really made: the SQF clipboard call refuses anything else. */
  function trusted(ev) { return !!(ev && ev.isTrusted === true); }
  function plain(list) { return Array.isArray(list) ? list : []; }
  function low(x) { return String(x == null ? '' : x).toLowerCase(); }

  /* ---- icons and the grease-pencil stroke ---------------------------------- */
  var ICONS = {
    refresh: '<path d="M13.5 8a5.5 5.5 0 1 1-1.7-4"/><path d="M13 2.5v3h-3"/>',
    close: '<path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/>',
    copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1"/><path d="M3 10.5v-7a.5.5 0 0 1 .5-.5h7"/>',
    tick: '<path d="M3 8.5l3.2 3L13 4.5"/>',
    warn: '<path d="M8 2l6.5 11.5h-13z"/><path d="M8 6.5v3M8 11.5v.1"/>',
    ring: '<circle cx="8" cy="8" r="6.2"/><path d="M5 8.3l2 2 4-4.4"/>',
    wait: '<circle cx="8" cy="8" r="6.2" stroke-dasharray="2.6 2.4"/>',
    lock: '<rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>',
    cam: '<circle cx="8" cy="8" r="2.4"/><path d="M1.5 8C3.2 4.6 5.4 3.2 8 3.2S12.8 4.6 14.5 8c-1.7 3.4-3.9 4.8-6.5 4.8S3.2 11.4 1.5 8z"/>'
  };
  function icon(name) {
    return h('span', { 'aria-hidden': 'true', class: 'ico', html: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + ICONS[name] + '</svg>' });
  }
  /** One shared displacement filter gives every stroke the same slightly uneven edge. */
  /* The logo: one path, filled with currentColor so the CSS picks amber / paper / ink. */
  function markIcon(cls) {
    var m = DATA.mark;
    return h('span', { 'aria-hidden': 'true', class: cls, html: '<svg viewBox="' + m.viewBox + '" fill="currentColor" focusable="false"><path d="' + m.d + '"/></svg>' });
  }
  /* The table texture: contour lines, tiled with an SVG pattern (the page may not use a CSS image reference). */
  function topoLayer() {
    var o = DATA.topo;
    return h('div', { class: 'topo', 'aria-hidden': 'true', html: '<svg width="100%" height="100%" focusable="false"><defs><pattern id="eem-topo" width="' + o.size + '" height="' + o.size + '" patternUnits="userSpaceOnUse">' + o.body + '</pattern></defs><rect width="100%" height="100%" fill="url(#eem-topo)"/></svg>' });
  }
  var WOBBLE = '<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><filter id="eem-wob" x="-10%" y="-60%" width="120%" height="220%"><feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves="2" seed="4" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="2" xChannelSelector="R" yChannelSelector="G"/></filter></svg>';
  /** The author lane: a pencil stroke in the person's colour, in place of a dot. */
  function pen(color, big) {
    var c = hexOf(color) || 'var(--ink-3)';
    return h('span', { class: 'pen-w', 'aria-hidden': 'true', html: '<svg class="pen' + (big ? ' big' : '') + '" viewBox="0 0 24 8"><path d="M2 4.7C6 2.4 9 6.6 13 4.3S20 3 22 4" fill="none" style="stroke:' + c + '" stroke-width="3" stroke-linecap="round" filter="url(#eem-wob)"/></svg>' });
  }
  function who(name, color) {
    var c = hexOf(color);
    return h('span', { class: 'who', style: c ? '--pc:' + c : null, text: name });
  }
  function colorOf(name) { return S.colors[name]; }
  function learnColors(list) {
    plain(list).forEach(function (c) { if (c && c.name && c.color) S.colors[c.name] = c.color; });
  }
  /** One shape per state: ring + tick (ok), dashed ring (waiting), red stamp (offline). */
  function stateMark(st) {
    if (st.cls === 'off') return h('span', { class: 'state off' }, h('span', { class: 'stamp', text: st.label }));
    return h('span', { class: 'state ' + st.cls }, icon(st.cls === 'on' ? 'ring' : 'wait'), st.label);
  }

  function toast(text, kind, color) {
    var box = $('#toasts');
    if (!box) return;
    var c = hexOf(color);
    var el = h('div', { class: 'toast ' + (kind || '') + (c ? ' by' : ''), role: 'status', style: c ? '--pc:' + c : null, text: text });
    box.appendChild(el);
    while (box.children.length > 4) box.removeChild(box.children[0]);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, kind === 'err' ? 7000 : 4500);
  }
  var openDlg = null;
  /** tone: 'danger' (default) paints the confirm button red; 'plain' leaves it neutral. */
  function confirmDlg(title, body, okLabel, tone) {
    return new Promise(function (resolve) {
      var done = function (v) { openDlg = null; if (veil.parentNode) veil.parentNode.removeChild(veil); resolve(v); };
      openDlg = done;
      var ok = btn(okLabel || t('panel.confirm.ok'), tone === 'plain' ? 'primary' : 'danger', 'local:dlg-ok', function () { done(true); });
      var veil = h('div', { class: 'veil', onclick: function (e) { if (e.target === veil) done(false); } },
        h('div', { class: 'dlg', role: 'alertdialog', 'data-tone': tone || 'danger' },
          h('h3', { text: title }), h('p', { text: body }),
          h('div', { class: 'row end', style: 'margin-top:1rem' },
            btn(t('panel.confirm.cancel'), '', 'local:dlg-cancel', function () { done(false); }), ok)));
      document.body.appendChild(veil);
      ok.focus();
    });
  }

  /** A plain call with a toast: connect, verify, copy ... (the K5 actions use run()). */
  function act(name, args, okMsg) {
    return B.call(name, args || []).then(function (r) {
      if (r && r.ok === false) { toast(failText(r), 'err'); return r; }
      if (okMsg) toast(okMsg, 'ok');
      settle();
      return r;
    }, function (e) { toast(errText(e), 'err'); return { ok: false }; });
  }
  /** Run a K5 action. o: {btn, msg, busy, ok (text | fn(r) -> text), onOk, onFail, noRefresh}.
      The button is disabled and marked busy until the answer, the message line shows
      progress, success or the error exactly as SQF or the server worded it. With no
      message line the outcome goes to a toast. */
  var reqSeq = 0;
  /** A correlation id for one request: the server echoes it on its reply or error (protocol: optional reqId). */
  function newReqId() { reqSeq += 1; return 'p' + reqSeq.toString(36) + Math.random().toString(36).slice(2, 8); }
  function run(name, args, o) {
    o = o || {};
    var rid = o.reqId || (o.pending && expects[o.pending] && expects[o.pending].reqId) || newReqId();
    var argv = Array.isArray(args) ? args.slice() : [args || {}];
    /* only the actions that make SQF send a frame to the server carry an id */
    if (/^(lobby|branch|snapshot)\./.test(name) && argv[0] && typeof argv[0] === 'object' && !Array.isArray(argv[0])) {
      var cp = {};
      Object.keys(argv[0]).forEach(function (k) { cp[k] = argv[0][k]; });
      cp.reqId = rid;
      argv[0] = cp;
    }
    var b = o.btn, m = o.msg;
    var say = function (kind, text) {
      if (!m) return;
      m.className = 'msg' + (kind ? ' ' + kind : '');
      m.textContent = text || '';
    };
    if (b) { b.disabled = true; b.setAttribute('aria-busy', 'true'); }
    if (!o.pending) say(o.busy ? 'busy' : '', o.busy || '');
    var finish = function () { if (b) { b.disabled = false; b.removeAttribute('aria-busy'); } };
    return B.call(name, argv).then(function (r) {
      var refused = !!(r && r.ok === false);
      /* o.pending: SQF only SENT the request; the button stays busy until the server's event (see expect()). */
      if (refused || !o.pending) finish();
      if (refused) {
        if (o.pending) unexpect(o.pending);
        var bad = failText(r);
        if (m) say('err', bad); else toast(bad, 'err');
        if (o.onFail) o.onFail(r);
        return r;
      }
      if (o.pending) {
        if (o.onOk) o.onOk(r, rid);
        /* nothing was sent (e.g. already on that branch): there is no event to wait for */
        if (!(r && r.data && r.data.requested === true)) settleExpect(o.pending, true);
        else if (!o.noRefresh) settle();
        return r || { ok: true };
      }
      var good = typeof o.ok === 'function' ? o.ok(r) : o.ok;
      say(good ? 'ok' : '', good || '');
      if (good) toast(good, 'ok');
      if (o.onOk) o.onOk(r, rid);
      if (!o.noRefresh) settle();
      return r || { ok: true };
    }, function (e) {
      finish();
      if (o.pending) unexpect(o.pending);
      var why = errText(e);
      if (m) say('err', why); else toast(why, 'err');
      if (o.onFail) o.onFail({ ok: false, error: 'rejected', message: why });
      return { ok: false, error: 'rejected', message: why };
    });
  }

  /** An action the server confirms with an event (branch create / switch / delete, snapshot
      save / restore). SQF answered "requested"; success is shown ONLY when the matching
      git.ack arrives (matched on name / label / revision), the server's refusal (server.error)
      is shown as it is, and 12 s of silence says so. Registered BEFORE the call so an event
      that beats the answer is not lost. spec: {key, match(m), busy, okText, msg, btn, onOk}. */
  var EXPECT_MS = 12000;
  var expects = {};
  function expect(spec) {
    unexpect(spec.key);
    if (!spec.reqId) spec.reqId = newReqId();
    if (spec.msg) { spec.msg.className = 'msg busy'; spec.msg.textContent = spec.busy || ''; }
    else if (spec.busy) toast(spec.busy, '');
    if (spec.btn) { spec.btn.disabled = true; spec.btn.setAttribute('aria-busy', 'true'); }
    spec.timer = setTimeout(function () { endExpect(spec, false, t('panel.git.noAnswer'), false); }, EXPECT_MS);
    expects[spec.key] = spec;
  }
  function releaseBtn(spec) { if (spec.btn) { spec.btn.disabled = false; spec.btn.removeAttribute('aria-busy'); } }
  /** Forget a pending action without a verdict (the call itself failed and said why). */
  function unexpect(key) {
    var sp = expects[key];
    if (!sp) return;
    clearTimeout(sp.timer); delete expects[key]; releaseBtn(sp);
  }
  function endExpect(spec, ok, text, quiet) {
    if (expects[spec.key] !== spec) return;
    clearTimeout(spec.timer); delete expects[spec.key]; releaseBtn(spec);
    if (spec.msg) { spec.msg.className = 'msg ' + (ok ? 'ok' : 'err'); spec.msg.textContent = text || ''; }
    if (!quiet) toast(text, ok ? 'ok' : 'err');
    if (ok && spec.onOk) spec.onOk();
    settle();
  }
  function settleExpect(key, ok) { var sp = expects[key]; if (sp) endExpect(sp, ok, ok ? sp.okText : '', false); }
  /** The server refused something: every pending action ends with its words (the toast is the caller's). */
  function failExpects(why, rid) {
    Object.keys(expects).forEach(function (k) {
      /* an error that names its request ends only that one; without a reqId (an old server) it cannot be told apart, so all end */
      if (rid && expects[k].reqId !== rid) return;
      endExpect(expects[k], false, why, true);
    });
  }
  function onAck(m) {
    if (!m) return;
    Object.keys(expects).forEach(function (k) {
      var sp = expects[k];
      if (sp && m.reqId && sp.reqId && m.reqId !== sp.reqId) return;
      if (sp && sp.match(m)) endExpect(sp, true, sp.okText, false);
    });
  }

  /** After a host/join request was SENT, wait for the server's word. Success is
      session.created / session.joined (pushed by SQF), failure is server.error or
      silence: the message line goes to an error with the same button as Retry. */
  var WAIT_MS = 8000;
  function awaitServer(msg, btnEl, busyText, rid) {
    if (S.wait && S.wait.timer) clearTimeout(S.wait.timer);
    var w = { msg: msg, btn: btnEl, timer: 0, reqId: rid || '' };
    S.wait = w;
    if (msg) { msg.className = 'msg busy'; msg.textContent = busyText; }
    if (btnEl) { btnEl.disabled = true; btnEl.setAttribute('aria-busy', 'true'); }
    w.timer = setTimeout(function () {
      if (S.wait !== w) return;
      S.wait = null;
      if (btnEl) { btnEl.disabled = false; btnEl.removeAttribute('aria-busy'); }
      if (msg) { msg.className = 'msg err'; msg.textContent = t('panel.sessions.noReply'); }
      toast(t('panel.sessions.noReply'), 'err');
    }, WAIT_MS);
  }
  function endWait(ok, text) {
    var w = S.wait;
    if (!w) return;
    clearTimeout(w.timer);
    S.wait = null;
    if (w.btn) { w.btn.disabled = false; w.btn.removeAttribute('aria-busy'); }
    if (w.msg) { w.msg.className = 'msg ' + (ok ? 'ok' : 'err'); w.msg.textContent = text || ''; }
  }

  /* ---- data ---------------------------------------------------------- */
  var refreshTimer = 0;
  function schedule(ms) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function () { show(false); }, ms || 300);
  }
  /** After a mutation: refresh now, and once more when the server's own event has had time to land. */
  var settleTimer = 0;
  function settle() {
    schedule(250);
    clearTimeout(settleTimer);
    settleTimer = setTimeout(function () { schedule(10); }, 1800);
  }
  function loadInfo() {
    return B.call('info').then(function (i) {
      S.info = i;
      if (i && i.lang && DATA.i18n[i.lang]) S.lang = i.lang;
      watchSession(i);
      return i;
    });
  }
  /** Joined / left detection: the server's word arrives as a change of session id. */
  function watchSession(i) {
    var now = (i && i.connected && i.sessionId) || '';
    if (S.prevSid !== undefined && now !== S.prevSid) {
      if (now) { toast(t('panel.sessions.joined', now), 'ok'); S.feedRev = -1; }
      else if (S.prevSid) toast(t('panel.left'), 'ok');
      S.merge = null; S.diff = null;
      S.f.hEntity = ''; S.f.hent = ''; S.f.hAuthor = ''; S.f.hBranch = ''; S.hsel = [];
    }
    S.prevSid = now;
  }
  function sid() { return (S.info && S.info.sessionId) || ''; }
  function inSession() { return !!(S.info && S.info.connected && sid()); }
  /** What a redraw depends on: the info without the camera numbers that change every frame. */
  function infoSig() {
    var i = S.info;
    if (!i) return null;
    var o = {};
    for (var k in i) if (Object.prototype.hasOwnProperty.call(i, k) && k !== 'peers') o[k] = i[k];
    o.peers = plain(i.peers).map(function (p) {
      return [p.clientId, p.name, p.color, p.editing, plain(p.selection).length, p.role];
    });
    return o;
  }

  /* ---- scale ---------------------------------------------------------- */
  /* The page is drawn inside a CT_WEBBROWSER whose pixel size follows the
     player's screen and UI size, so a fixed px size is either tiny on 1440p or
     huge on a small window. The root font size follows the control's own pixel
     HEIGHT: 16 px per 1000 px of height (about 15.5 px at 1080p), never below
     15 px (the smallest text is then 0.85rem = 12.75 px and the nav items 1rem),
     never above 32 px, in half-pixel steps so it does not shimmer. */
  function fontScale(heightPx) {
    var hgt = Number(heightPx);
    if (!(hgt > 0)) hgt = 1000;
    var px = Math.round(16 * hgt / 1000 * 2) / 2;
    return Math.max(15, Math.min(32, px));
  }
  function applyScale() {
    var px = fontScale(window.innerHeight);
    if (document.documentElement.style) document.documentElement.style.fontSize = px + 'px';
    placeIndicator(true);
    updateFade();
    return px;
  }

  /* ---- empty states ----------------------------------------------------- */
  /* Every view that has nothing to show says what it needs and offers the
     action. `actions` is a list of {label, primary, go | call, id}; a `go`
     switches view, a `call` runs a function. `cmd` is a command to run, drawn
     on ONE line with a Copy button. */
  function emptyState(kind, title, body, cmd, actions, lead) {
    var row = h('div', { class: 'row' });
    plain(actions).forEach(function (a) {
      row.appendChild(btn(a.label, a.primary ? 'primary' : '', a.go ? 'go:' + a.go : 'call:' + a.callName,
        function () { if (a.go) go(a.go); else if (a.run) a.run(); }, a.id ? { 'data-id': a.id } : null));
    });
    return h('section', { class: 'sheet es empty-state', 'data-state': kind || 'info' },
      h('h2', { text: title }), h('p', { text: body }), lead ? h('p', { class: 'lead', text: lead }) : null,
      cmd ? h('div', { class: 'cmd' }, h('code', { text: cmd }),
        btn(t('panel.copy'), 'sm', 'call:copy', function (ev) { act('copy', [cmd, trusted(ev)], t('panel.copied')); })) : null,
      row);
  }
  function needSessionState() {
    return emptyState('info', t('panel.empty.session.title'), t('panel.empty.session.body'), null,
      [{ label: t('panel.empty.session.cta'), primary: true, go: 'sessions' }]);
  }
  /** The game could not load the DLL (BattlEye, or EEM_x64.dll absent): not a server problem. */
  function extBroken() { var e = S.info && S.info.extState; return e === 'blocked' || e === 'missing'; }
  function serverDownState() {
    if (extBroken()) {
      return emptyState('err', t('panel.ext.title'), t('panel.ext.body'), null,
        [{ label: t('panel.retry'), primary: true, id: 'retry', callName: 'connect', run: function () { act('connect', [], t('panel.connecting')); } },
         { label: t('panel.empty.docs'), go: 'docs' }], t('panel.ext.how'));
    }
    return emptyState('err', t('panel.empty.offline.title'), t('panel.empty.offline.body'), SERVER_CMD,
      [{ label: t('panel.retry'), primary: true, id: 'retry', callName: 'connect', run: function () { act('connect', [], t('panel.connecting')); } },
       { label: t('panel.empty.docs'), go: 'docs' }], t('panel.empty.offline.how'));
  }
  /* Esc and the X button: a confirmation dialog is cancelled first, otherwise the
     panel asks SQF to close the window (CLOSE call, fn_panelCall "close"). */
  function closePanel() {
    if (openDlg) { openDlg(false); return 'dialog'; }
    B.call('close', []).then(null, function () {});
    return 'close';
  }

  /* ---- shell ---------------------------------------------------------- */
  function buildShell() {
    var nav = h('ul', { class: 'nav', role: 'tablist' });
    nav.appendChild(h('span', { class: 'nav-ind still', id: 'navInd', 'aria-hidden': 'true' }));
    NAV.forEach(function (v, i) {
      nav.appendChild(h('li', null, h('button', {
        type: 'button', 'data-view': v, 'data-act': 'go:' + v, role: 'tab', onclick: function () { go(v); }
      }, h('i', { text: (i < 9 ? '0' : '') + (i + 1) }), h('span', { 'data-l': 'nav.' + v }))));
    });
    /* ONE header, owned by the page. Its actions come LAST in the DOM (and are
       placed top right by CSS) so that Tab starts on the navigation. */
    var shell = [
      h('div', { class: 'app' },
        topoLayer(),
        h('header', { class: 'bar' },
          h('div', { class: 'brand' }, markIcon('mark'), h('b', { id: 'brandName' }), h('span', { id: 'brandVer' })),
          h('div', { class: 'conn', id: 'conn' })),
        h('div', { class: 'body' },
          h('nav', { class: 'rail', 'aria-label': 'EEM' }, nav,
            h('div', { class: 'esc' }, h('button', { id: 'escBtn', type: 'button', 'data-act': 'call:close', onclick: closePanel }, h('kbd', { text: 'Esc' }), h('span', { id: 'escHint' })))),
          h('main', { class: 'main' },
            h('div', { class: 'top' }, h('h1', { id: 'title' }), h('span', { class: 'chip', id: 'sub' })),
            h('div', { class: 'content', id: 'content' }))),
        h('div', { class: 'hdr-actions' },
          h('button', { class: 'icon-btn', id: 'refresh', type: 'button', 'data-act': 'call:info', onclick: function () { show(true); } }, icon('refresh')),
          h('button', { class: 'icon-btn close', id: 'closeBtn', type: 'button', 'data-act': 'call:close', onclick: closePanel }, icon('close')))),
      h('span', { 'aria-hidden': 'true', html: WOBBLE }),
      h('div', { class: 'toasts', id: 'toasts', 'aria-live': 'polite' })];
    /* appendChild takes ONE node: the old three-argument call dropped the filter span and the toast box, so no toast ever showed */
    shell.forEach(function (n) { document.body.appendChild(n); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closePanel();
    });
    window.addEventListener('resize', applyScale);
    $('#content').addEventListener('scroll', updateFade);
    applyScale();
  }
  var connSig = '';
  function relabel() {
    var labels = document.querySelectorAll('[data-l]');
    for (var i = 0; i < labels.length; i++) labels[i].textContent = t('panel.' + labels[i].getAttribute('data-l'));
    $('#refresh').setAttribute('title', t('panel.refresh'));
    $('#refresh').setAttribute('aria-label', t('panel.refresh'));
    $('#brandName').textContent = DATA.versions.label.addon;
    $('#brandVer').textContent = DATA.versions.addon;
    $('#closeBtn').setAttribute('title', t('panel.closeHint'));
    $('#closeBtn').setAttribute('aria-label', t('panel.close'));
    $('#escHint').textContent = t('panel.close');
    $('#escBtn').setAttribute('title', t('panel.closeHint'));
    document.documentElement.lang = S.lang;
    var btns = document.querySelectorAll('.nav button');
    for (var j = 0; j < btns.length; j++) {
      if (btns[j].getAttribute('data-view') === S.view) btns[j].setAttribute('aria-current', 'page');
      else btns[j].removeAttribute('aria-current');
    }
    placeIndicator(false);
    $('#title').textContent = t('panel.nav.' + S.view);
    var st = connState();
    var url = (S.info && S.info.url) || '';
    var sig = S.lang + '|' + st.cls + '|' + url;
    if (sig === connSig) return;      // keep the header still: no rebuild, no lost hover
    connSig = sig;
    var c = $('#conn');
    c.textContent = '';
    c.appendChild(stateMark(st));
    if (url) c.appendChild(h('span', { class: 'addr' }, h('span', { class: 'mono', text: url }),
      h('button', { class: 'icon-btn sm', type: 'button', 'data-act': 'call:copy', title: t('panel.copyAddress'), 'aria-label': t('panel.copyAddress'), onclick: function (ev) { act('copy', [url, trusted(ev)], t('panel.copied')); } }, icon('copy'))));
  }
  var indPlaced = false;
  function placeIndicator(force) {
    var ind = $('#navInd');
    var cur = $('.nav button[aria-current="page"]');
    if (!ind || !cur || !(cur.offsetHeight > 0)) return;
    if (force) ind.className = 'nav-ind still';
    ind.style.height = cur.offsetHeight + 'px';
    ind.style.transform = 'translateY(' + cur.offsetTop + 'px)';
    if (!indPlaced || force) { indPlaced = true; setTimeout(function () { ind.className = 'nav-ind'; }, 40); }
  }
  /** The bottom fade says "there is more below"; it is on only while there is. */
  function updateFade() {
    var c = $('#content');
    if (!c || !(c.clientHeight > 0)) return;
    setCls(c, 'more', c.scrollHeight - c.clientHeight - c.scrollTop > 6);
  }
  function connState() {
    var i = S.info;
    if (!i || !i.connected) return { cls: 'off', label: t('panel.state.offline') };
    if (!i.sessionId) return { cls: 'listen', label: t('panel.state.listening') };
    return { cls: 'on', label: t('panel.state.online') };
  }
  function go(v) {
    if (VIEWS.indexOf(v) < 0) return;
    S.view = v;
    delete S.seen[v];
    B.call('view', [VIEWS.indexOf(v)]).then(null, function () {});
    show(true);
  }

  /* ---- view helpers ---------------------------------------------------- */
  /** opts: {state: ok|err|info, cls, aux: node}. The rule on the left means state only. */
  function sheet(title, opts) {
    opts = opts || {};
    var s = h('section', { class: 'sheet ' + (opts.cls || ''), 'data-state': opts.state || null });
    if (title) s.appendChild(h('h2', null, h('span', { text: title }), opts.aux ? h('span', { class: 'aux' }, opts.aux) : null));
    for (var i = 2; i < arguments.length; i++) if (arguments[i]) s.appendChild(arguments[i]);
    return s;
  }
  function kv(rows) {
    var d = h('dl', { class: 'kv' });
    rows.forEach(function (r) { if (r) { d.appendChild(h('dt', { text: r[0] })); d.appendChild(h('dd', null, r[1] == null || r[1] === '' ? '-' : r[1])); } });
    return d;
  }
  function cols(widths) {
    return h('colgroup', null, widths.map(function (w) { return h('col', w ? { style: 'width:' + w } : null); }));
  }
  function loading() { return h('p', { class: 'dim', text: t('panel.loading') }); }
  function failBox(e) {
    var m = String((e && e.message) || e || '');
    if (m.indexOf('timeout') === 0 || m === 'offline') return serverDownState();
    return h('div', { class: 'banner' }, h('span', { class: 'sp', text: errText(e) }),
      btn(t('panel.retry'), 'sm', 'call:info', function () { show(true); }));
  }
  function setSub(text) { $('#sub').textContent = text || ''; }
  function maxRev(list, key) {
    var m = 0;
    plain(list).forEach(function (x) { var v = Number(x && x[key]); if (v > m) m = v; });
    return m;
  }
  function flash(el, on) { if (on) el.className = (el.className ? el.className + ' ' : '') + 'flash'; return el; }
  function tag(text, kind, ico) { return h('span', { class: 'tag ' + (kind || '') }, ico ? icon(ico) : null, text); }
  function sessionSub(rev, count) { return t('panel.git.sub', rev, tn('panel.plural.players', count)); }
  function label(text, forId) { return h('label', { class: 'f', for: forId || null, text: text }); }
  function msgLine() { return h('p', { class: 'msg', 'aria-live': 'polite' }); }
  /** A text or number input whose value survives a redraw (S.f[key]). */
  function field(key, attrs, fallback) {
    var a = { class: 'in', id: 'f-' + key, autocomplete: 'off' };
    for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) a[k] = attrs[k];
    var el = h('input', a);
    var secret = a.type === 'password';       // a password is never kept in the page state
    var v = S.f[key] !== undefined ? S.f[key] : fallback;
    if (v !== undefined && v !== null && !secret) el.value = String(v);
    if (!secret) {
      var keep = function () { S.f[key] = el.value; };
      el.addEventListener('input', keep);
      el.addEventListener('change', keep);
    }
    return el;
  }
  /** A <select> over `names`, value kept in S.f[key]. */
  function pick(key, names, fallback) {
    var sel = h('select', { class: 'in', id: 'f-' + key });
    names.forEach(function (n) { sel.appendChild(h('option', { value: n, text: n })); });
    var v = S.f[key] !== undefined && names.indexOf(S.f[key]) >= 0 ? S.f[key] : fallback;
    if (v !== undefined) sel.value = v;
    S.f[key] = sel.value;
    sel.addEventListener('change', function () { S.f[key] = sel.value; });
    return sel;
  }
  /** Buttons that choose one of several values: aria-pressed marks the choice. */
  function seg(opts, value, onpick, idBase) {
    var wrap = h('div', { class: 'seg', role: 'group' });
    var btns = opts.map(function (o) {
      return h('button', { type: 'button', 'data-act': 'local:' + idBase + '-' + o.v, 'aria-pressed': String(o.v === value), text: o.label,
        onclick: function () {
          btns.forEach(function (x, k) { x.setAttribute('aria-pressed', String(opts[k].v === o.v)); });
          onpick(o.v);
        } });
    });
    btns.forEach(function (b) { wrap.appendChild(b); });
    return wrap;
  }

  /* ---- activity model (K4): verbs, toasts, coalescing --------------------------- */
  var VERB = { moved: 'panel.verb.moved', created: 'panel.verb.created', deleted: 'panel.verb.deleted', edited: 'panel.verb.edited' };
  var TOAST = { moved: 'panel.toast.moved', created: 'panel.toast.created', deleted: 'panel.toast.deleted', edited: 'panel.toast.edited' };
  function verbOf(type) {
    var x = low(type);
    if (/transform|move/.test(x)) return 'moved';
    if (/create|add/.test(x)) return 'created';
    if (/delete|remove/.test(x)) return 'deleted';
    return 'edited';
  }
  function meName() { return (S.info && (S.info.displayName || S.info.profile)) || ''; }
  /** New entries -> a buffer, flushed 2 s after the first one as "Alice moved 3 objects". */
  function ingestActivity(d) {
    var entries = plain(d && d.entries);
    if (!entries.length) return;
    var top = maxRev(entries, 'revision');
    if (S.feedRev < 0) { S.feedRev = top; return; }       // the first look only sets the mark
    var fresh = entries.filter(function (e) { return Number(e.revision) > S.feedRev; });
    S.feedRev = Math.max(S.feedRev, top);
    fresh.forEach(function (e) {
      var author = e.author || '?';
      if (author === meName()) return;
      var v = verbOf(e.type);
      var key = author + '|' + v;
      var b = S.feedBuf[key] || (S.feedBuf[key] = { author: author, verb: v, ids: {}, n: 0 });
      b.ids[e.entityId || ('r' + e.revision)] = 1;
      b.n = Object.keys(b.ids).length;
    });
    if (fresh.length && !S.feedTimer) S.feedTimer = setTimeout(flushFeed, 2000);
  }
  function flushFeed() {
    var buf = S.feedBuf;
    S.feedBuf = {}; S.feedTimer = 0;
    Object.keys(buf).forEach(function (k) {
      var b = buf[k];
      toast(tw(TOAST[b.verb], b.n, b.author), '', colorOf(b.author));
    });
  }
  var pollAt = 0;
  /** Keep the toasts alive on views that do not load the feed themselves. */
  function pollFeed() {
    if (!inSession() || S.view === 'activity') return;
    var now = Date.now();
    if (now - pollAt < 1500) return;
    pollAt = now;
    B.query('activity', { sessionId: sid(), limit: 40 }).then(function (d) { learnColors(d && d.presence); ingestActivity(d); }, function () {});
  }

  /* ---- views ----------------------------------------------------------
     Each view is {load, draw, base?, static?, need?}.
       load()             -> Promise of the data the view needs, or null
       draw(page, data, fresh)  builds the DOM; may return {patch(data)}
       base()             -> string; while it is unchanged, `patch` is used
                             instead of a redraw (forms keep what was typed)
       static             redrawn only on navigation, never by the tick
       need               'connection' | 'session': the empty state to show
     `fresh(rev)` is true for a revision that arrived since the last draw. */

  /* status (overview) */
  function loadStatus() {
    if (!inSession()) return null;
    return B.query('status', { sessionId: sid() }).then(function (d) { S.status = d; learnColors(d && d.clients); return d; },
      function (e) { return { error: e }; });
  }
  function drawStatus(root, d) {
    var i = S.info || {};
    var on = !!i.connected, ins = inSession();
    var st = connState();
    var connBtns = on
      ? [btn(t('panel.reconnect'), '', 'call:reconnect', function () { act('reconnect', [], t('panel.connecting')); }),
         btn(t('panel.disconnect'), '', 'call:disconnect', function () { act('disconnect', [], t('panel.disconnected')); })]
      : [btn(t('panel.connect'), 'primary', 'call:connect', function () { act('connect', [], t('panel.connecting')); })];
    var conn = sheet(t('panel.status.connection'), { state: ins ? 'ok' : (on ? 'info' : 'err'), cls: 'c5', aux: stateMark(st) },
      on ? null : (extBroken()
        ? h('p', { class: 'muted' }, h('b', { text: t('panel.ext.title') }), ' ', t('panel.ext.body'), ' ', t('panel.ext.how'))
        : h('p', { class: 'muted' }, h('b', { text: t('panel.offline.title') }), ' ', t('panel.offline.body'))),
      i.eden === false ? h('p', { class: 'muted', text: t('panel.eden.banner') }) : null,
      kv([[t('panel.status.server'), i.url], [t('panel.status.client'), i.clientId], [t('panel.status.arma'), i.arma],
        [t('panel.status.terrain'), i.world], [t('panel.status.addon'), i.addon], [t('panel.status.profile'), i.profile]]),
      h('div', { class: 'row' }, connBtns));

    var sessBody;
    var leaveMsg = msgLine();
    if (!on) sessBody = h('p', { class: 'muted', text: t('panel.peers.offline') });
    else if (!ins) sessBody = h('div', null, h('p', { class: 'muted', text: t('panel.git.needSession') }),
      h('div', { class: 'row', style: 'margin-top:.8rem' }, btn(t('panel.empty.session.cta'), 'primary', 'go:sessions', function () { go('sessions'); })));
    else {
      var leaveBtn = btn(t('panel.leave'), '', 'call:lobby.leave', function () { run('lobby.leave', {}, { btn: leaveBtn, msg: leaveMsg, busy: t('panel.leaving'), ok: t('panel.left') }); });
      sessBody = h('div', null,
        kv([[t('panel.status.sessionId'), i.sessionId], [t('panel.status.revision'), i.revision], [t('panel.status.branch'), i.branch],
          [t('panel.status.mode'), i.listening ? t('panel.state.listening') : t('panel.state.online')]]),
        h('div', { class: 'row' },
          btn(t('panel.verify'), '', 'call:verify', function () { act('verify', [], t('panel.verifySent')); }), leaveBtn), leaveMsg,
        d && d.serverVersion ? h('p', { class: 'muted cap mono', style: 'margin-top:.8rem', text: t('panel.status.serverVer', d.serverVersion) }) : null);
    }
    var sess = sheet(t('panel.status.session'), { cls: 'c4' }, sessBody);

    var list = plain(d && d.clients);
    var peersBody = h('div');
    if (!on) peersBody.appendChild(h('p', { class: 'muted', text: t('panel.peers.offline') }));
    else if (!ins) peersBody.appendChild(h('p', { class: 'muted', text: t('panel.git.needSession') }));
    else if (d && d.error) peersBody.appendChild(h('p', { class: 'msg err', text: errText(d.error) }));
    else if (!list.length) peersBody.appendChild(h('p', { class: 'muted', text: t('panel.peers.none') }));
    list.forEach(function (c) {
      var nm = c.name || c.clientId;
      peersBody.appendChild(h('div', { class: 'peer' }, pen(c.color), who(nm, c.color),
        c.clientId === i.clientId ? tag(t('panel.you'), 'you') : null,
        h('span', { class: 'role', text: c.role || '' })));
    });
    var peers = sheet(t('panel.status.peers'), { cls: 'c3', aux: ins && list.length ? tag(String(list.length)) : null }, peersBody);

    var tools = sheet(t('panel.status.tools'), { cls: 'c12 strip' },
      btn(t('panel.copyInfo'), 'sm', 'call:copyInfo', function () { act('copyInfo', [], t('panel.copied')); }),
      on ? btn(t('panel.status.console'), 'sm', 'call:console.open', function () { act('console.open', [{ view: 'git' }]); }) : null,
      on ? h('p', { class: 'note', text: t('panel.status.consoleNote') }) : null);
    root.appendChild(h('div', { class: 'g12 eq' }, conn, sess, peers, tools));
    if (ins && !(d && d.error)) setSub(sessionSub(i.revision || 0, list.length));
  }

  /* sessions */
  function loadSessions() {
    if (!(S.info && S.info.connected)) return null;
    return B.query('sessions', {});
  }
  function modTags(mods, max) {
    var list = plain(mods).filter(function (m) { return m && m.mod; });
    var out = list.slice(0, max).map(function (m) { return h('span', { class: 'tag info', title: tn('panel.plural.classes', Number(m.classes) || 0), text: String(m.mod) }); });
    if (list.length > max) out.push(h('span', { class: 'tag', title: list.slice(max).map(function (m) { return m.mod; }).join(', '), text: '+' + (list.length - max) }));
    return out;
  }
  function drawSessions(root) {
    var i = S.info || {};
    var ins = inSession();
    var jcode = field('jcode', { maxlength: 32, placeholder: t('panel.sessions.codePh') });
    var jpass = field('jpass', { type: 'password', maxlength: 128 });
    var jmsg = msgLine();
    var joinBtn = btn(t('panel.sessions.join'), 'primary', 'call:lobby.join', function () {
      var code = jcode.value.trim();
      if (!code) { jmsg.className = 'msg err'; jmsg.textContent = t('panel.sessions.needCode'); return; }
      run('lobby.join', { code: code, password: jpass.value }, { btn: joinBtn, msg: jmsg, busy: t('panel.sessions.joining'), ok: t('panel.sessions.requested'), noRefresh: true, onOk: function (r, rid) { awaitServer(jmsg, joinBtn, t('panel.sessions.requested'), rid); } });
    });
    var joinCard = sheet(t('panel.sessions.joinTitle'), { cls: 'c5' },
      label(t('panel.sessions.code'), 'f-jcode'), jcode,
      label(t('panel.sessions.password'), 'f-jpass'), jpass, jmsg,
      h('div', { class: 'row', style: 'margin-top:1rem' }, joinBtn));

    var title = field('htitle', { maxlength: 48, placeholder: t('panel.sessions.hostTitlePh') });
    var maxp = field('hmax', { type: 'number', min: 1, max: 64 }, 8);
    var hpass = field('hpass', { type: 'password', maxlength: 128 });
    var vhint = h('p', { class: 'msg', text: t(S.visibility === 'public' ? 'panel.sessions.publicHint' : 'panel.sessions.privateHint') });
    var vis = seg([{ v: 'public', label: t('panel.sessions.public') }, { v: 'private', label: t('panel.sessions.private') }], S.visibility, function (v) {
      S.visibility = v; vhint.textContent = t(v === 'public' ? 'panel.sessions.publicHint' : 'panel.sessions.privateHint');
    }, 'vis');
    var codeBox = h('div');
    if (S.lastCode) codeBox.appendChild(h('p', { class: 'msg ok' }, t('panel.sessions.created'), ' ', h('b', { class: 'mono', text: S.lastCode })));
    var hmsg = msgLine();
    var hostBtn = btn(t('panel.sessions.host'), 'primary', 'call:lobby.create', function () {
      var mp = parseInt(maxp.value, 10); if (!(mp >= 1)) mp = 8; if (mp > 64) mp = 64;
      run('lobby.create', { title: title.value.trim(), visibility: S.visibility, password: hpass.value, maxPlayers: mp },
        { btn: hostBtn, msg: hmsg, busy: t('panel.sessions.hosting'), ok: t('panel.sessions.hostSent'), noRefresh: true, onOk: function (r, rid) { awaitServer(hmsg, hostBtn, t('panel.sessions.hostSent'), rid); } });
    });
    var auto = h('p', { class: 'auto' }, icon('tick'), h('span', { text: t('panel.sessions.auto', i.world || '?') }));
    var hostCard = sheet(t('panel.sessions.hostTitle'), { cls: 'c7' },
      label(t('panel.sessions.hostTitleLabel'), 'f-htitle'), title,
      label(t('panel.sessions.visibility')), vis, vhint,
      h('div', { class: 'two-col' },
        h('div', null, label(t('panel.sessions.max'), 'f-hmax'), maxp),
        h('div', null, label(t('panel.sessions.password'), 'f-hpass'), hpass)),
      auto, codeBox, hmsg,
      h('div', { class: 'row', style: 'margin-top:1rem' }, hostBtn));

    var here = null;
    if (ins) {
      var lmsg = msgLine();
      var lb = btn(t('panel.leave'), 'danger', 'call:lobby.leave', function () { run('lobby.leave', {}, { btn: lb, msg: lmsg, busy: t('panel.leaving'), ok: t('panel.left') }); });
      here = sheet(t('panel.sessions.current'), { cls: 'c12 strip', state: 'ok' },
        tag(i.sessionId, 'ok', 'ring'), tag(t('panel.status.branch') + ' ' + (i.branch || 'main')), tag('r' + (i.revision || 0)),
        h('span', { class: 'sp' }), lb, lmsg);
    }

    var listBox = h('div', null, loading());
    var lobbies = null;
    var search = h('input', { class: 'in', id: 'f-search', placeholder: t('panel.sessions.search'), 'aria-label': t('panel.sessions.search'), value: S.filter, oninput: function () { S.filter = search.value; drawList(); } });
    var drawList = function () {
      if (!lobbies) return;
      var me = (S.info && S.info.sessionId) || '';
      var mine = low(S.info && S.info.world);
      var f = S.filter.trim().toLowerCase();
      var rows = lobbies.filter(function (l) { return !f || (String(l.title) + ' ' + l.topic + ' ' + l.hostName + ' ' + l.sessionId + ' ' + (l.world || l.map || '')).toLowerCase().indexOf(f) >= 0; });
      listBox.replaceChildren();
      if (!rows.length) { listBox.appendChild(h('p', { class: 'empty', text: t(lobbies.length ? 'panel.sessions.none' : 'panel.sessions.empty') })); return; }
      var tb = h('tbody');
      rows.forEach(function (l) {
        var cell;
        var world = l.world || l.map || '';
        var wrong = !!(world && mine && low(world) !== mine);
        if (l.sessionId === me) cell = h('span', { class: 'cur' }, icon('tick'), t('panel.git.current'));
        else if (wrong) cell = h('span', { class: 'need', title: t('panel.sessions.needsWorldBody', world) }, icon('warn'), t('panel.sessions.needsWorld', world));
        else {
          var ppass = l.hasPassword ? h('input', { class: 'in mini', type: 'password', 'aria-label': t('panel.sessions.password'), placeholder: t('panel.sessions.password') }) : null;
          var rmsg = h('span', { class: 'rowmsg', role: 'status' });
          var jb = btn(t('panel.sessions.join'), 'sm primary', 'call:lobby.join', function () {
            run('lobby.join', { sessionId: l.sessionId, password: ppass ? ppass.value : '' }, { btn: jb, msg: rmsg, busy: t('panel.sessions.joining'), ok: t('panel.sessions.requested'), noRefresh: true, onOk: function (r, rid) { awaitServer(rmsg, jb, t('panel.sessions.requested'), rid); } });
          });
          cell = h('div', { class: 'acts' }, ppass, jb);
          cell.appendChild(rmsg);
        }
        var mods = modTags(l.requiredMods, 2);
        tb.appendChild(h('tr', { class: 'two' + (l.sessionId === me ? ' here' : '') },
          h('td', null, h('b', { text: l.title || l.sessionId }), l.hasPassword ? h('span', { class: 'lockmark', title: t('panel.sessions.locked') }, icon('lock')) : null,
            h('span', { class: 'sub', text: [l.hostName, world].filter(Boolean).join(' - ') })),
          h('td', { class: 'mods' }, mods.length ? mods : h('span', { class: 'muted cap', text: t('panel.sessions.vanilla') })),
          h('td', { class: 'num', text: l.players + '/' + l.maxPlayers }),
          h('td', { class: 'act' }, cell)));
      });
      listBox.appendChild(h('table', { class: 'lobbies' }, cols([null, '20rem', '5rem', '16rem']),
        h('thead', null, h('tr', null, h('th', { text: t('panel.sessions.colSession') }), h('th', { text: t('panel.sessions.colMods') }), h('th', { class: 'num', text: t('panel.sessions.colPlayers') }), h('th', { class: 'act' }))), tb));
    };
    var listCard = sheet(t('panel.sessions.listTitle'), { cls: 'c12', aux: h('span', { class: 'cap muted', text: t('panel.sessions.yourTerrain', i.world || '?') }) },
      search, h('div', { style: 'margin-top:.6rem' }, listBox));
    root.appendChild(h('div', { class: 'g12' }, here, listCard, joinCard, hostCard, savesSheet(!ins)));
    var patch = function (data) {
      lobbies = (data && (data.lobbies || data.sessions)) || [];
      drawList();
    };
    return { patch: patch };
  }

  /* git (branches) */
  function loadGit() {
    if (!inSession()) return null;
    return Promise.all([
      B.query('git', { sessionId: sid() }),
      B.query('status', { sessionId: sid() }).then(function (s) { S.status = s; learnColors(s && s.clients); return s; }, function () { return null; })
    ]).then(function (r) { return r[0]; });
  }
  var STRAT = [['fail', 'panel.git.stratFail'], ['ours', 'panel.git.stratOurs'], ['theirs', 'panel.git.stratTheirs']];
  var STRAT_HINT = { fail: 'panel.git.stratFailHint', ours: 'panel.git.stratOursHint', theirs: 'panel.git.stratTheirsHint' };
  function mergeReport(m, from, into) {
    var box = h('div', { class: 'report', 'data-state': m.state === 'ok' ? 'ok' : (m.state === 'err' ? 'err' : 'info') });
    if (m.state === 'run') { box.appendChild(h('p', { class: 'dim', text: t('panel.git.merging', from, into) })); return box; }
    var d = m.data || {};
    var conflicts = plain(d.conflicts);
    box.appendChild(h('p', { class: m.state === 'ok' ? 'msg ok' : 'msg err', text: m.state === 'ok' ? t('panel.git.mergedOk', from, into) : (m.msg || t('panel.err.unknown')) }));
    var facts = [];
    if (d.merged != null) facts.push(tag(tn('panel.plural.ops', Number(d.merged) || 0), 'ok'));
    if (d.strategy) facts.push(tag(t('panel.git.strategyIs', d.strategy)));
    facts.push(tag(tn('panel.plural.conflicts', conflicts.length), conflicts.length ? 'err' : 'ok'));
    box.appendChild(h('div', { class: 'row' }, facts));
    if (conflicts.length) {
      box.appendChild(h('h3', { text: t('panel.git.conflictReport') }));
      var ul = h('ul', { class: 'rows' });
      conflicts.slice(0, 40).forEach(function (c) {
        var id = typeof c === 'string' ? c : (c.entityId || c.id || '');
        var text = typeof c === 'string' ? '' : (c.text || c.attr || c.reason || '');
        ul.appendChild(h('li', null, tag(t('panel.activity.conflict'), 'err', 'warn'), id ? h('span', { class: 'mono', text: id }) : null, h('span', { class: 'sp', text: text })));
      });
      box.appendChild(ul);
      if (conflicts.length > 40) box.appendChild(h('p', { class: 'muted cap', text: t('panel.git.moreRows', conflicts.length - 40) }));
    }
    return box;
  }
  function drawGit(root, d, fresh) {
    var i = S.info || {};
    var cur = i.branch || 'main';
    var byBranch = (d && d.byBranch) || {};
    var branches = plain(d && d.branches);
    var names = branches.map(function (b) { return b.name; });
    if (names.indexOf(cur) < 0) names.unshift(cur);
    var bt = h('tbody');
    branches.forEach(function (b) {
      var here = b.name === cur;
      var isMain = b.name === 'main';
      var hereNames = plain(byBranch[b.name]);
      var crowd = hereNames.length
        ? h('span', { class: 'tag info', title: hereNames.join(', '), style: 'margin-left:.55rem' },
            hereNames.slice(0, 4).map(function (n) { return pen(colorOf(n)); }), hereNames.length + ' ' + t('panel.git.here'))
        : null;
      var acts;
      if (here) acts = h('span', { class: 'cur' }, icon('tick'), t('panel.git.current'));
      else {
        acts = h('div', { class: 'acts' },
          btn(t('panel.git.switch'), 'sm', 'confirm:branch.switch', function () {
            confirmDlg(t('panel.git.switchTitle'), t('panel.git.switchBody', b.name), t('panel.git.switch')).then(function (ok) {
              if (!ok) return;
              expect({ key: 'switch', busy: t('panel.git.switching', b.name), okText: t('panel.git.switchedOk', b.name),
                match: function (m) { return m.kind === 'branch.state' && m.switched === true && m.branch === b.name; } });
              run('branch.switch', { name: b.name }, { pending: 'switch', noRefresh: true });
            });
          }),
          isMain ? null : btn(t('panel.git.delete'), 'sm danger', 'confirm:branch.delete', function () {
            confirmDlg(t('panel.git.deleteTitle'), t('panel.git.deleteBody', b.name), t('panel.git.delete')).then(function (ok) {
              if (!ok) return;
              expect({ key: 'delete', busy: t('panel.git.deleting', b.name), okText: t('panel.git.deleted', b.name),
                match: function (m) { return m.kind === 'branch.deleted' && m.branch === b.name; } });
              run('branch.delete', { name: b.name }, { pending: 'delete', noRefresh: true });
            });
          }));
      }
      bt.appendChild(flash(h('tr', { class: here ? 'here' : '' },
        h('td', null, h('b', { text: b.name }), crowd),
        h('td', { class: 'num', text: b.base }), h('td', { class: 'num', text: b.head }), h('td', { class: 'num', text: b.commits }),
        h('td', { class: 'act' }, acts)), fresh(b.head)));
    });
    var curInfo = h('div', { class: 'curbranch' },
      h('span', { class: 'k', text: t('panel.git.currentIs') }), h('b', { class: 'mono big', text: cur }),
      h('span', { class: 'muted', text: t('panel.git.atRev', (d && d.revision) || i.revision || 0) }));
    var bsheet = sheet(t('panel.git.branches'), { cls: 'c12', aux: tag(String(branches.length)) }, curInfo,
      branches.length
        ? h('table', null, cols([null, '5rem', '5rem', '5rem', '15rem']),
            h('thead', null, h('tr', null, h('th', { text: t('panel.git.colName') }), h('th', { class: 'num', text: t('panel.git.colBase') }), h('th', { class: 'num', text: t('panel.git.colHead') }), h('th', { class: 'num', text: t('panel.git.colOps') }), h('th', { class: 'act' }))), bt)
        : h('p', { class: 'empty', text: t('panel.git.noBranch') }));

    /* create */
    var nb = field('bname', { maxlength: 48, placeholder: t('panel.git.newPh') });
    var from = pick('bfrom', names, cur);
    var cmsg = msgLine();
    var cbtn = btn(t('panel.git.create'), 'primary', 'call:branch.create', function () {
      var n = nb.value.trim();
      if (!/^[A-Za-z0-9._-]{1,48}$/.test(n)) { cmsg.className = 'msg err'; cmsg.textContent = t('panel.git.badName'); return; }
      expect({ key: 'create', btn: cbtn, msg: cmsg, busy: t('panel.git.creating'), okText: t('panel.git.created', n),
        match: function (m) { return m.kind === 'branch.state' && m.created === true && m.branch === n; },
        onOk: function () { S.f.bname = ''; nb.value = ''; } });
      run('branch.create', { name: n, from: from.value }, { btn: cbtn, msg: cmsg, pending: 'create', noRefresh: true });
    });
    var csheet = sheet(t('panel.git.newTitle'), { cls: 'c5' },
      label(t('panel.git.newName'), 'f-bname'), nb,
      label(t('panel.git.fromLabel'), 'f-bfrom'), from,
      h('p', { class: 'msg', text: t('panel.git.fromHint') }), cmsg,
      h('div', { class: 'row', style: 'margin-top:1rem' }, cbtn));

    /* merge */
    var other = names.filter(function (n) { return n !== cur; });
    var mfrom = pick('mfrom', names, other[0] || cur);
    var minto = pick('minto', names, cur);
    var strat = S.f.mstrat || 'fail';
    var shint = h('p', { class: 'msg', text: t(STRAT_HINT[strat]) });
    var sg = seg(STRAT.map(function (x) { return { v: x[0], label: t(x[1]) }; }), strat, function (v) { S.f.mstrat = v; shint.textContent = t(STRAT_HINT[v]); }, 'strat');
    var mmsg = msgLine();
    var mbtn = btn(t('panel.git.merge'), 'primary', 'confirm:branch.merge', function () {
      var a = mfrom.value, b = minto.value, s = S.f.mstrat || 'fail';
      if (!a || !b || a === b) { mmsg.className = 'msg err'; mmsg.textContent = t('panel.git.mergeSame'); return; }
      mmsg.className = 'msg'; mmsg.textContent = '';
      confirmDlg(t('panel.git.mergeTitle'), t('panel.git.mergeBody', a, b, t(STRAT[['fail', 'ours', 'theirs'].indexOf(s)][1])), t('panel.git.merge'), 'plain').then(function (ok) {
        if (!ok) return;
        var mrid = newReqId();
        S.merge = { state: 'run', from: a, into: b, reqId: mrid };
        repaint();
        run('branch.merge', { from: a, into: b, strategy: s }, {
          reqId: mrid,
          noRefresh: false,
          /* SQF only SENT the request: the outcome is branch.merged / branch.mergeFailed, pushed as merge.result. */
          onOk: function (r) {
            var d = (r && r.data) || {};
            if (d.requested) {
              pendStart('merge', function () { if (S.merge && S.merge.state === 'run') { S.merge = { state: 'err', data: {}, msg: t('panel.sessions.noReply'), from: a, into: b }; repaint(); } });
              return;
            }
            S.merge = { state: 'ok', data: d, from: a, into: b }; repaint();
          },
          onFail: function (r) { S.merge = { state: 'err', data: (r && r.data) || {}, msg: failText(r), from: a, into: b }; repaint(); }
        });
      });
    });
    var msheet = sheet(t('panel.git.mergeHead'), { cls: 'c7' },
      h('div', { class: 'two-col even' },
        h('div', null, label(t('panel.git.mergeFrom'), 'f-mfrom'), mfrom),
        h('div', null, label(t('panel.git.mergeInto'), 'f-minto'), minto)),
      label(t('panel.git.strategy')), sg, shint, mmsg,
      h('div', { class: 'row', style: 'margin-top:1rem' }, mbtn),
      S.merge ? mergeReport(S.merge, S.merge.from || mfrom.value, S.merge.into || minto.value) : null);
    root.appendChild(h('div', { class: 'g12' }, bsheet, csheet, msheet));
    setSub(sessionSub((d && d.revision) || 0, plain(d && d.players).length));
  }

  /* saves: copies on THIS PC (Eden save, local backups) and the server's export */
  function httpBase() {
    var u = String((S.info && S.info.url) || '');
    return u.replace(/^ws(s?):\/\//, 'http$1:\/\/').replace(/\/+$/, '');
  }
  function exportUrl(fmt) {
    var b = httpBase();
    if (!b || !sid()) return '';
    return b + '/admin/api/export?sessionId=' + encodeURIComponent(sid()) + '&format=' + fmt + (S.lastCode ? '&code=' + encodeURIComponent(S.lastCode) : '');
  }
  function savesSheet(canRestore) {
    var msg = msgLine();
    var box = h('div');
    var sqmBtn = btn(t('panel.save.sqm'), 'primary', 'call:save.sqm', function () {
      run('save.sqm', {}, { btn: sqmBtn, msg: msg, busy: t('panel.save.opening'), noRefresh: true,
        ok: function (r) { return t('panel.save.sqmOk', (r && r.data && r.data.name) || ''); } });
    });
    var bakBtn = btn(t('panel.save.backupNow'), '', 'call:save.backup', function () {
      run('save.backup', {}, { btn: bakBtn, msg: msg, busy: t('panel.save.backingUp'), noRefresh: true,
        ok: t('panel.save.backupOk'), onOk: function () { fillBackups(); } });
    });
    var jUrl = exportUrl('json'), qUrl = exportUrl('sqm');
    var row = h('div', { class: 'row' }, sqmBtn, bakBtn,
      jUrl ? btn(t('panel.save.copyJson'), 'sm', 'call:copy', function (ev) { act('copy', [jUrl, trusted(ev)], t('panel.copied')); }) : null,
      qUrl ? btn(t('panel.save.copySqm'), 'sm', 'call:copy', function (ev) { act('copy', [qUrl, trusted(ev)], t('panel.copied')); }) : null);
    /* inside a session a restore would edit it for everybody: the button is there but off, and says why */
    function restoreBtn(onclick) {
      var rb = btn(t('panel.save.restore'), 'sm', 'confirm:save.restore', onclick);
      if (!canRestore) { rb.disabled = true; rb.title = t('panel.save.inSession'); }
      return rb;
    }
    function fillBackups() {
      B.call('save.list', [{}]).then(function (r) {
        var d = (r && r.data) || {};
        var rows = plain(d.backups);
        box.textContent = '';
        if (!rows.length) { box.appendChild(h('p', { class: 'empty', text: t('panel.save.none') })); return; }
        var tb = h('tbody');
        rows.forEach(function (b) {
          tb.appendChild(h('tr', null,
            h('td', { class: 'num', text: String(b.at || '-') }),
            h('td', { text: String(b.session || '-') + ' / ' + String(b.branch || 'main') }),
            h('td', { class: 'num', text: 'r' + (b.revision || 0) }),
            h('td', { class: 'num', text: (b.count || 0) + (b.total > b.count ? '/' + b.total : '') }),
            h('td', { class: 'act' }, h('div', { class: 'acts' },
              restoreBtn(function () {
                confirmDlg(t('panel.save.restoreTitle'), t('panel.save.restoreBody', b.at), t('panel.save.restore')).then(function (ok) {
                  if (!ok) return;
                  run('save.restore', { id: b.id }, { msg: msg, busy: t('panel.save.restoring'), noRefresh: true,
                    ok: function (r2) { var q = (r2 && r2.data) || {}; return t('panel.save.restoredOk', q.created || 0, q.skipped || 0); } });
                });
              })))));
        });
        box.appendChild(h('table', null, cols(['9rem', null, '5rem', '6rem', '8rem']),
          h('thead', null, h('tr', null, h('th', { class: 'num', text: t('panel.save.colAt') }), h('th', { text: t('panel.save.colSession') }), h('th', { class: 'num', text: t('panel.git.colRev') }), h('th', { class: 'num', text: t('panel.save.colObjects') }), h('th', { class: 'act' }))), tb));
        if (d.folder) box.appendChild(h('p', { class: 'muted cap', text: t('panel.save.folder', d.folder) }));
      }, function (e) { box.textContent = ''; box.appendChild(h('p', { class: 'msg err', text: errText(e) })); });
    }
    fillBackups();
    return sheet(t('panel.save.title'), { cls: 'c12' }, h('p', { class: 'muted', text: t('panel.save.hint') }), row, msg, box);
  }

  /* snapshots */
  function diffItems(data) {
    var arr = Array.isArray(data) ? data : plain(data && (data.changes || data.entries || data.ops || data.items));
    var items = arr.map(function (x) {
      if (typeof x === 'string') return { verb: 'edited', id: '', text: x };
      return { verb: verbOf(x.type || x.op || x.kind || x.verb || x.change), id: x.entityId || x.id || '', cls: x.class || '', text: x.text || (Array.isArray(x.fields) ? x.fields.join(', ') : ''), author: x.author || '' };
    });
    var counts = { moved: 0, created: 0, deleted: 0, edited: 0 };
    items.forEach(function (x) { counts[x.verb] += 1; });
    return { items: items, counts: counts };
  }
  function diffBox(df, revLabel) {
    var box = h('div', { class: 'report', 'data-state': df.state === 'err' ? 'err' : (df.state === 'ok' ? 'ok' : 'info') });
    if (df.state === 'run') { box.appendChild(h('p', { class: 'dim', text: t('panel.snap.diffing', df.rev) })); return box; }
    if (df.state === 'err') { box.appendChild(h('p', { class: 'msg err', text: df.msg || t('panel.err.unknown') })); return box; }
    var m = diffItems(df.data);
    box.appendChild(h('h3', { text: t('panel.snap.diffTitle', df.rev) }));
    if (!m.items.length) { box.appendChild(h('p', { class: 'muted', text: t('panel.snap.diffNone') })); return box; }
    box.appendChild(h('div', { class: 'row' }, ['moved', 'created', 'deleted', 'edited'].filter(function (v) { return m.counts[v]; }).map(function (v) {
      return h('span', { class: 'pill ' + v, text: m.counts[v] + ' ' + t(VERB[v]) });
    })));
    var ul = h('ul', { class: 'rows' });
    m.items.slice(0, 60).forEach(function (x) {
      ul.appendChild(h('li', null, h('span', { class: 'pill ' + x.verb, text: t(VERB[x.verb]) }),
        x.id ? h('span', { class: 'mono', text: x.id }) : null, x.cls ? h('span', { text: x.cls }) : null,
        h('span', { class: 'sp muted', text: x.text }), x.author ? who(x.author, colorOf(x.author)) : null));
    });
    box.appendChild(ul);
    if (m.items.length > 60) box.appendChild(h('p', { class: 'muted cap', text: t('panel.git.moreRows', m.items.length - 60) }));
    return box;
  }
  function drawSnapshots(root, d, fresh) {
    var snaps = plain(d && d.snapshots).slice().reverse();
    var st = h('tbody');
    snaps.forEach(function (s) {
      var by = s.by || s.author || s.name || '';
      st.appendChild(flash(h('tr', { class: S.diff && S.diff.rev === s.revision ? 'here' : '' },
        h('td', { class: 'num', text: 'r' + s.revision }), h('td', { text: s.label || '-' }),
        h('td', null, by ? [pen(colorOf(by)), ' ', who(by, colorOf(by))] : h('span', { class: 'muted', text: '-' })),
        h('td', { class: 'num', text: ago(s.createdAt) }),
        h('td', { class: 'num mono', text: String(s.digest || '').slice(0, 8), title: s.digest || '' }),
        h('td', { class: 'act' }, h('div', { class: 'acts' },
          btn(t('panel.snap.diff'), 'sm', 'call:snapshot.diff', function () { doDiff(s.revision); }),
          btn(t('panel.git.restore'), 'sm danger', 'confirm:snapshot.restore', function () {
            confirmDlg(t('panel.git.restoreTitle'), t('panel.git.restoreBody', s.revision), t('panel.git.restore')).then(function (ok) {
              if (!ok) return;
              expect({ key: 'restore', busy: t('panel.git.restoring'), okText: t('panel.git.restoredOk', s.revision),
                match: function (m) { return m.kind === 'snapshot.restored' && Number(m.revision) === Number(s.revision); } });
              run('snapshot.restore', { rev: s.revision }, { pending: 'restore', noRefresh: true });
            });
          })))), fresh(s.revision)));
    });
    var lab = field('slabel', { maxlength: 64, placeholder: t('panel.snap.labelPh') });
    var smsg = msgLine();
    var sbtn = btn(t('panel.git.saveSnap'), 'primary', 'call:snapshot.save', function () {
      var want = lab.value.trim();
      /* an empty label is named by SQF: its answer says which, and the match follows it */
      var sp = { key: 'save', btn: sbtn, msg: smsg, busy: t('panel.snap.saving'), okText: t('panel.snap.savedOk', want), label: want || null,
        match: function (m) { return m.kind === 'snapshot.saved' && sp.label !== null && String(m.label) === sp.label; },
        onOk: function () { S.f.slabel = ''; lab.value = ''; } };
      expect(sp);
      run('snapshot.save', { label: want }, { btn: sbtn, msg: smsg, pending: 'save', noRefresh: true,
        onOk: function (r) {
          var l = r && r.data && r.data.label;
          if (l != null && expects.save === sp) { sp.label = String(l); sp.okText = t('panel.snap.savedOk', String(l)); }
        } });
    });
    var lmsg = msgLine();
    var lbtn = btn(t('panel.snap.refresh'), '', 'call:snapshot.list', function () {
      run('snapshot.list', {}, { btn: lbtn, msg: lmsg, busy: t('panel.loading'), ok: t('panel.snap.refreshed') });
    });
    var save = sheet(t('panel.snap.saveTitle'), { cls: 'c12 strip2' },
      h('div', { class: 'group' }, lab, sbtn), smsg);
    var list = sheet(t('panel.git.snapshots'), { cls: 'c12', aux: tag(String(snaps.length)) },
      snaps.length
        ? h('table', null, cols(['5rem', null, '10rem', '7rem', '6rem', '15rem']),
            h('thead', null, h('tr', null, h('th', { class: 'num', text: t('panel.git.colRev') }), h('th', { text: t('panel.git.colLabel') }), h('th', { text: t('panel.snap.colAuthor') }), h('th', { class: 'num', text: t('panel.git.colAge') }), h('th', { class: 'num', text: t('panel.git.colDigest') }), h('th', { class: 'act' }))), st)
        : h('p', { class: 'empty', text: t('panel.git.noSnaps') }),
      h('div', { class: 'row', style: 'margin-top:1rem' }, lbtn,
        btn(t('panel.verify'), '', 'call:verify', function () { act('verify', [], t('panel.verifySent')); })), lmsg);
    var kids = [save, list, savesSheet(false)];
    if (S.diff) kids.push(sheet(t('panel.snap.diffHead'), { cls: 'c12' }, diffBox(S.diff)));
    root.appendChild(h('div', { class: 'g12' }, kids));
    setSub(sessionSub((d && d.revision) || 0, plain(d && d.players).length));
  }
  /** Own timeouts for the answers that arrive as server events, so no state can stay "running". */
  var pendT = {};
  function pendStart(kind, onTimeout) {
    clearTimeout(pendT[kind]);
    pendT[kind] = setTimeout(function () { pendT[kind] = 0; onTimeout(); }, 12000);
  }
  function pendEnd(kind) { clearTimeout(pendT[kind]); pendT[kind] = 0; }
  function doDiff(rev) {
    var drid = newReqId();
    S.diff = { state: 'run', rev: rev, reqId: drid };
    repaint();
    run('snapshot.diff', { rev: rev }, {
      reqId: drid,
      noRefresh: true,
      /* pending: SQF asked the server (diff.get); the summary comes back as diff.state. */
      onOk: function (r) {
        var d = r && r.data;
        if (d && d.pending) {
          pendStart('diff', function () { if (S.diff && S.diff.state === 'run' && S.diff.rev === rev) { S.diff = { state: 'err', rev: rev, msg: t('panel.sessions.noReply') }; repaint(); } });
          return;
        }
        S.diff = { state: 'ok', rev: rev, data: d }; repaint();
      },
      onFail: function (r) { S.diff = { state: 'err', rev: rev, msg: failText(r) }; repaint(); }
    });
  }

  /* activity */
  function loadActivity() {
    if (!inSession()) return null;
    if (S.f.actMode === 'history') return loadHistory();
    return Promise.all([
      B.query('activity', { sessionId: sid(), limit: 60 }),
      B.query('status', { sessionId: sid() }).then(function (s) { S.status = s; learnColors(s && s.clients); return s; }, function () { return null; })
    ]).then(function (r) { learnColors(r[0] && r[0].presence); ingestActivity(r[0]); return r[0]; });
  }
  function drawActivity(root, d, fresh) {
    root.appendChild(h('div', { class: 'row hbar' }, modeSeg(d && d.mode === 'history' ? 'history' : 'feed')));
    if (d && d.mode === 'history') return drawHistory(root, d, fresh);
    var entries = plain(d && d.entries);
    var many = {};
    entries.forEach(function (e) { many[e.branch || 'main'] = 1; });
    var showBranch = Object.keys(many).length > 1;
    var ul = h('ul', { class: 'feed' });
    if (!entries.length) ul.appendChild(h('li', { class: 'empty', text: t('panel.activity.none') }));
    entries.forEach(function (e) {
      var c = hexOf(colorOf(e.author));
      var parts = String(e.text || '').split(/(ent_[0-9a-zA-Z]+)/).map(function (p) { return /^ent_/.test(p) ? h('span', { class: 'mono', text: p }) : p; });
      ul.appendChild(flash(h('li', { style: c ? '--pc:' + c : null, title: (e.type || '') + ' ' + (e.entityId || '') },
        h('span', { class: 'rev', text: 'r' + e.revision }),
        h('span', { class: 'what' }, pen(colorOf(e.author)), who(e.author, colorOf(e.author)), h('span', null, parts),
          showBranch ? tag(e.branch || 'main', 'info') : null,
          e.conflict ? tag(t('panel.activity.conflict'), 'err', 'warn') : null),
        h('span', { class: 'when', text: ago(e.at) })), fresh(e.revision)));
    });
    var authors = plain(d && d.authors);
    var wl = h('div');
    authors.forEach(function (a) {
      var n = a.name || a.author || a.clientId || '?';
      wl.appendChild(h('div', { class: 'peer' }, pen(colorOf(n)), who(n, colorOf(n)), h('span', { class: 'n', text: String(a.ops != null ? a.ops : (a.count != null ? a.count : (a.total != null ? a.total : ''))) })));
    });
    var live = h('span', { class: 'state on live' }, icon('ring'), t('panel.activity.live'));
    root.appendChild(h('div', { class: 'g12' },
      sheet(t('panel.activity.feed'), { cls: 'c8', aux: live }, ul),
      sheet(t('panel.activity.authors'), { cls: 'c4' }, authors.length ? wl : h('p', { class: 'muted', text: t('panel.activity.none') }),
        h('p', { class: 'muted cap', style: 'margin-top:.8rem', text: t('panel.activity.toastNote') }))));
    setSub(t('panel.activity.sub', tn('panel.plural.ops', (d && d.total) || 0)));
  }

  /* history: who changed what, per author, per kind and per object (the Activity view's second mode) */
  var HKINDS = ['all', 'create', 'move', 'edit', 'delete', 'other'];
  var HKIND_KEY = { all: 'panel.hist.kind.all', create: 'panel.hist.kind.create', move: 'panel.hist.kind.move', edit: 'panel.hist.kind.edit', delete: 'panel.hist.kind.delete', other: 'panel.hist.kind.other' };
  var ENT_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
  function kindGroup(k) { return k === 'create' || k === 'move' || k === 'edit' || k === 'delete' ? k : 'other'; }
  function modeSeg(cur) {
    return seg([{ v: 'feed', label: t('panel.activity.modeFeed') }, { v: 'history', label: t('panel.activity.modeHistory') }], cur, function (v) {
      S.f.actMode = v;
      show(true);
    }, 'act-mode');
  }
  function histParams(withEntity) {
    var p = { sessionId: sid(), limit: 100 };
    if (S.f.hBranch) p.branch = S.f.hBranch;
    if (withEntity && S.f.hEntity) p.entityId = S.f.hEntity;
    return p;
  }
  /** One query, one answer. A failure of the object lookup alone must not blank the timeline,
      and a server without the view (or a branch deleted meanwhile) falls back instead of sticking. */
  function loadHistory() {
    var done = function (d, entityErr) {
      learnColors(plain(d && d.authors).map(function (a) { return { name: a.name, color: a.color }; }));
      if (!S.f.hBranch) ingestActivity(d);
      return { mode: 'history', hist: d, entityErr: entityErr || '' };
    };
    return B.query('history', histParams(true)).then(function (d) { return done(d, ''); }, function (e) {
      var m = String((e && e.message) || '');
      if (m === 'unknown-branch' && S.f.hBranch) { S.f.hBranch = ''; toast(t('panel.hist.noBranch'), 'err'); return loadHistory(); }
      if (m === 'bad-request' && S.f.hEntity) return B.query('history', histParams(false)).then(function (d) { return done(d, errText(e)); });
      if (m === 'bad-view') { S.f.actMode = 'feed'; toast(t('panel.hist.oldServer'), 'err'); return loadActivity(); }
      throw e;
    });
  }
  function histRow(e, fresh, branchToo) {
    var c = hexOf(e.color || colorOf(e.author));
    var parts = String(e.text || '').split(/(ent_[0-9a-zA-Z]+)/).map(function (x) { return /^ent_/.test(x) ? h('span', { class: 'mono', text: x }) : x; });
    return flash(h('li', { style: c ? '--pc:' + c : null, title: (e.type || '') + ' ' + (e.entityId || '') },
      h('span', { class: 'rev', text: 'r' + e.revision }),
      h('span', { class: 'what' }, pen(c), who(e.author || '?', c), h('span', null, parts),
        tag(t(HKIND_KEY[kindGroup(e.kind)]), 'info'),
        branchToo ? tag(e.branch || 'main', 'info') : null,
        e.conflict ? tag(t('panel.activity.conflict'), 'err', 'warn') : null),
      h('span', { class: 'when', text: ago(e.at) })), fresh && fresh(e.revision));
  }
  function drawHistory(root, d, fresh) {
    var hd = (d && d.hist) || {};
    var entries = plain(hd.entries);
    var authors = plain(hd.authors);
    var fa = S.f.hAuthor || '';
    var fk = S.f.hKind || 'all';
    var shown = entries.filter(function (e) { return (!fa || e.clientId === fa) && (fk === 'all' || kindGroup(e.kind) === fk); });
    var ul = h('ul', { class: 'feed', id: 'hist-list' });
    if (!entries.length) ul.appendChild(h('li', { class: 'empty', text: t('panel.hist.empty') }));
    else if (!shown.length) ul.appendChild(h('li', { class: 'empty' }, h('span', { class: 'sp', text: t('panel.hist.noMatch') }),
      btn(t('panel.hist.clear'), 'sm', 'local:hist-clear', function () { S.f.hAuthor = ''; S.f.hKind = 'all'; repaint(); })));
    shown.forEach(function (e) { ul.appendChild(histRow(e, fresh, false)); });

    var names = plain(hd.branches);
    var bsel = null;
    if (names.length > 1) {
      bsel = h('select', { class: 'in', id: 'f-hbranch', 'aria-label': t('panel.hist.branch') });
      names.forEach(function (n) { bsel.appendChild(h('option', { value: n, text: n })); });
      bsel.value = hd.branch || 'main';
      bsel.addEventListener('change', function () { S.f.hBranch = bsel.value; show(true); });
    }
    var kinds = seg(HKINDS.map(function (k) { return { v: k, label: t(HKIND_KEY[k]) }; }), fk, function (v) { S.f.hKind = v; repaint(); }, 'hist-kind');

    var chips = h('div', { class: 'achips' });
    authors.forEach(function (a) {
      var c = hexOf(a.color || colorOf(a.name));
      chips.appendChild(h('button', { type: 'button', class: 'achip', 'data-act': 'local:hist-author', 'aria-pressed': String(fa === a.clientId), style: c ? '--pc:' + c : null, title: t('panel.hist.authorTip', a.name),
        onclick: function () { S.f.hAuthor = fa === a.clientId ? '' : a.clientId; repaint(); } },
        pen(c), h('span', { text: a.name }), h('span', { class: 'n', text: String(a.count) }), h('span', { class: 'when', text: ago(a.lastAt) })));
    });

    root.appendChild(h('div', { class: 'g12' },
      sheet(t('panel.hist.timeline'), { cls: 'c8', aux: bsel }, h('div', { class: 'hbar' }, kinds), ul,
        hd.total > hd.window ? h('p', { class: 'muted cap', style: 'margin-top:.6rem', text: t('panel.hist.capped', hd.window, hd.total) }) : null),
      h('div', { class: 'stack c4' },
        sheet(t('panel.hist.byAuthor'), null, authors.length ? chips : h('p', { class: 'muted', text: t('panel.activity.none') })),
        objectSheet(d, hd))));
    setSub(t('panel.hist.sub', tn('panel.plural.ops', hd.total || 0), hd.branch || 'main'));
  }
  /** Look the entity up: the input is validated here, the server validates again. */
  function lookupEntity(id, msg, input) {
    id = String(id || '').trim();
    var say = function (text) { msg.className = 'msg err'; msg.textContent = text; };
    if (!id) return say(t('panel.hist.needId'));
    if (!ENT_RE.test(id)) return say(t('panel.hist.badId'));
    if (input && input.blur) input.blur();
    msg.className = 'msg busy'; msg.textContent = t('panel.loading');
    S.f.hEntity = id; S.f.hent = id;
    show(false);
  }
  function objectSheet(d, hd) {
    var ent = S.f.hEntity || '';
    var msg = msgLine();
    var input = field('hent', { placeholder: t('panel.hist.entityPh'), 'aria-label': t('panel.hist.object'), maxlength: '64', spellcheck: 'false' }, ent);
    input.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') lookupEntity(input.value, msg, input); });
    var useSel = btn(t('panel.hist.useSel'), 'sm', 'call:selection', function (ev) {
      run('selection', [], { btn: ev.currentTarget, msg: msg, busy: t('panel.loading'), noRefresh: true, onOk: function (r) {
        var u = plain(r && r.data && r.data.uuids).filter(function (x) { return typeof x === 'string' && ENT_RE.test(x); });
        S.hsel = u;
        if (!u.length) { msg.className = 'msg'; msg.textContent = t('panel.hist.nothingSel'); return; }
        lookupEntity(u[0], msg, null);
      } });
    });
    var go = btn(t('panel.hist.lookup'), 'sm', 'local:hist-lookup', function () { lookupEntity(input.value, msg, input); });
    var forget = ent ? btn(t('panel.hist.clearEnt'), 'sm', 'local:hist-forget', function () { S.f.hEntity = ''; S.f.hent = ''; S.hsel = []; show(false); }) : null;
    var body;
    var eh = hd && hd.entity;
    if (!ent) body = h('p', { class: 'muted', text: t('panel.hist.objectHelp') });
    else if (d && d.entityErr) body = h('p', { class: 'msg err', text: t('panel.hist.entityFail', d.entityErr) });
    else if (!eh || !eh.total) body = h('p', { class: 'muted', text: t('panel.hist.noEntity', ent) });
    else {
      var ul = h('ul', { class: 'feed', id: 'hist-entity' });
      plain(eh.changes).forEach(function (e) { ul.appendChild(histRow(e, null, false)); });
      body = h('div', null, h('p', { class: 'muted cap' }, h('span', { class: 'mono', text: eh.entityId }), ' ', tn('panel.plural.ops', eh.total)), ul);
    }
    var many = S.hsel.length > 1 ? h('div', { class: 'stack' },
      h('p', { class: 'muted cap', text: t('panel.hist.selMany', S.hsel.length) }),
      h('div', { class: 'chips' }, S.hsel.slice(0, 8).map(function (u) { return btn(u, 'sm', 'local:hist-pick', function () { lookupEntity(u, msg, null); }); }))) : null;
    return sheet(t('panel.hist.object'), { cls: 'hobj' }, h('div', { class: 'row' }, input, go, useSel, forget), msg, many, body);
  }

  /* people */
  function loadPeople() {
    if (!inSession()) return null;
    return B.query('status', { sessionId: sid() }).then(function (s) { S.status = s; learnColors(s && s.clients); return s; }, function () { return null; });
  }
  function peerRows(d) {
    var by = {};
    var order = [];
    var put = function (c) {
      if (!c || !c.clientId) return;
      if (!by[c.clientId]) { by[c.clientId] = {}; order.push(c.clientId); }
      for (var k in c) if (Object.prototype.hasOwnProperty.call(c, k) && c[k] !== undefined && c[k] !== null && c[k] !== '') by[c.clientId][k] = c[k];
    };
    plain(d && d.clients).forEach(put);
    plain(S.info && S.info.peers).forEach(put);
    var me = (S.info && S.info.clientId) || '';
    var rows = order.map(function (id) { return by[id]; });
    rows.sort(function (a, b) { return (a.clientId === me ? -1 : 0) - (b.clientId === me ? -1 : 0) || low(a.name).localeCompare(low(b.name)); });
    return rows;
  }
  function drawPeople(root, d) {
    var i = S.info || {};
    var rows = peerRows(d);
    var box = h('div', { class: 'people' });
    if (!rows.length) box.appendChild(h('p', { class: 'empty', text: t('panel.peers.none') }));
    rows.forEach(function (c) {
      var mine = c.clientId === i.clientId;
      var nm = c.name || c.clientId;
      var sel = plain(c.selection).length;
      var doing;
      if (c.editing) doing = h('span', null, t('panel.people.editing'), ' ', h('span', { class: 'mono', text: c.editing }));
      else if (sel) doing = h('span', { text: tn('panel.people.selecting', sel) });
      else doing = h('span', { class: 'muted', text: t('panel.people.idle') });
      var action;
      if (mine) action = h('span', { class: 'muted cap', text: t('panel.people.thatsYou') });
      else {
        var gm = h('span', { class: 'rowmsg', role: 'status' });
        var gb = btn(t('panel.people.goto'), 'sm', 'call:camera.goto', function () {
          run('camera.goto', { clientId: c.clientId }, { btn: gb, msg: gm, busy: t('panel.people.going'), ok: t('panel.people.went', nm), noRefresh: true });
        }, { title: t('panel.people.gotoHint', nm) });
        action = h('div', { class: 'acts' }, gm, gb);
      }
      box.appendChild(h('div', { class: 'person' },
        pen(c.color, true),
        h('div', { class: 'who-col' }, h('span', { class: 'nm' }, who(nm, c.color), mine ? tag(t('panel.you'), 'you') : null, c.role ? tag(c.role) : null), h('span', { class: 'doing' }, doing)),
        action));
    });
    root.appendChild(h('div', { class: 'g12' },
      sheet(t('panel.people.title'), { cls: 'c8', aux: rows.length ? tag(String(rows.length)) : null }, box),
      sheet(t('panel.people.helpTitle'), { cls: 'c4' }, h('p', { text: t('panel.people.help') }), h('p', { class: 'muted cap', text: t('panel.people.help2') }))));
    setSub(tn('panel.plural.players', rows.length));
  }

  /* you */
  function drawYou(root) {
    var i = S.info || {};
    if (S.name === null) S.name = i.displayName || i.profile || '';
    if (S.pick === null) S.pick = hex8Of(i.color) || hex8Of(DATA.presets[0]);
    if (S.saved === null) S.saved = { name: S.name, color: S.pick };
    var name = h('input', { class: 'in', id: 'yname', maxlength: 32, value: S.name, autocomplete: 'off', oninput: function () { S.name = name.value; drawPrev(); } });
    var prev = h('div', { class: 'you-prev' });
    var msg = msgLine();
    var picker = null;
    var reset = null;
    var drawPrev = function () {
      var shown = String(S.name || '').trim() || i.profile || '-';
      prev.replaceChildren();
      prev.setAttribute('style', '--pc:' + hexOf(S.pick));
      prev.appendChild(pen(S.pick, true));
      prev.appendChild(h('span', null, who(shown, S.pick), h('br'), h('span', { class: 'muted cap', text: t('panel.you.previewOthers') })));
      prev.appendChild(h('span', { class: 'hexv mono muted', text: S.pick.toUpperCase() }));
      /* Reset is only offered when there is something to undo */
      if (reset) reset.disabled = (S.name === S.saved.name && String(S.pick).toLowerCase() === String(S.saved.color).toLowerCase());
    };
    var apply = btn(t('panel.you.apply'), 'primary', 'call:identity.set', function () {
      var n = String(S.name || '').trim();
      run('identity.set', { name: n, color: S.pick }, { btn: apply, msg: msg, busy: t('panel.you.saving'), ok: t('panel.you.saved'), onOk: function () { S.saved = { name: S.name, color: S.pick }; drawPrev(); } });
    });
    reset = btn(t('panel.you.reset'), '', 'local:you-reset', function () {
      S.name = S.saved.name; S.pick = S.saved.color;
      name.value = S.name;
      if (picker) picker.set(S.pick);
      drawPrev();
      msg.className = 'msg'; msg.textContent = '';
    });
    /* Live-view preferences: each toggle is a button whose aria-pressed is the
       current value; the addon (prefs.set) is the authority and answers with both. */
    var prefs = { showPeers: i.showPeers !== false, toasts: i.toasts !== false };
    var prefMsg = msgLine();
    var prefRow = function (key, title, help) {
      var b = null;
      var paint = function () { b.setAttribute('aria-pressed', String(!!prefs[key])); b.setAttribute('aria-checked', String(!!prefs[key])); b.textContent = prefs[key] ? t('panel.you.on') : t('panel.you.off'); };
      b = btn('', 'swt', 'call:prefs.set:' + key, function () {
        var a = {}; a[key] = !prefs[key];
        run('prefs.set', a, { btn: b, msg: prefMsg, noRefresh: true, onOk: function (r) {
          var d = (r && r.data) || {};
          if (typeof d.showPeers === 'boolean') prefs.showPeers = d.showPeers;
          if (typeof d.toasts === 'boolean') prefs.toasts = d.toasts;
          if (S.info) { S.info.showPeers = prefs.showPeers; S.info.toasts = prefs.toasts; }
          paint();
        } });
      }, { 'aria-pressed': 'true', role: 'switch', id: 'pref-' + key });
      paint();
      return h('div', { class: 'row', style: 'margin-top:.6rem;align-items:center' }, b, h('span', null, h('strong', { text: title }), h('br'), h('span', { class: 'muted cap', text: help })));
    };
    /* The server this game talks to (LAN host's address, or a dedicated server). */
    var srvMsg = msgLine();
    var srvIn = field('yserver', { maxlength: 200, placeholder: 'ws://127.0.0.1:8090', spellcheck: 'false' }, i.url || '');
    var srvBtn = btn(t('panel.you.serverSave'), '', 'call:server.set', function () {
      run('server.set', { url: srvIn.value.trim() }, { btn: srvBtn, msg: srvMsg, busy: t('panel.connecting'), ok: t('panel.you.serverSaved'), onOk: function (r) { var d = (r && r.data) || {}; if (d.url) srvIn.value = d.url; schedule(1200); } });
    });
    var host = h('div', { class: 'pickhost' });
    root.appendChild(h('div', { class: 'g12' },
      sheet(t('panel.you.identity'), { cls: 'c7' },
        prev,
        label(t('panel.you.name'), 'yname'), name,
        h('p', { class: 'msg', text: t('panel.you.nameHint', i.profile || '-') }),
        label(t('panel.you.color')), host,
        h('p', { class: 'msg', text: t('panel.you.help') }), msg,
        h('div', { class: 'row', style: 'margin-top:1rem' }, apply, reset)),
      sheet(t('panel.you.aboutTitle'), { cls: 'c5' }, h('p', { text: t('panel.you.about1') }), h('p', { class: 'muted', text: t('panel.you.about2') })),
      sheet(t('panel.you.liveTitle'), { cls: 'c7' },
        h('p', { class: 'msg', text: t('panel.you.liveHelp') }),
        prefRow('showPeers', t('panel.you.showPeers'), t('panel.you.showPeersHelp')),
        prefRow('toasts', t('panel.you.toasts'), t('panel.you.toastsHelp')), prefMsg),
      sheet(t('panel.you.serverTitle'), { cls: 'c12' },
        h('p', { class: 'msg', text: t('panel.you.serverHelp') }),
        label(t('panel.you.serverLabel'), 'f-yserver'), srvIn, srvMsg,
        h('div', { class: 'row', style: 'margin-top:1rem' }, srvBtn))));
    picker = CP.createColorPicker(host, {
      value: S.pick, presets: DATA.presets,
      labels: { hex: t('panel.you.hexLabel'), opacity: t('panel.you.opacity'), invalid: t('panel.you.hexInvalid'), hue: t('panel.you.hue'), alpha: t('panel.you.opacity'), preset: t('panel.you.preset') },
      onChange: function (v) { S.pick = String(v).toLowerCase(); drawPrev(); }
    });
    drawPrev();
  }

  /* content (K2) */
  function loadContent() {
    return B.call('content.missing', [{}]).then(function (r) {
      if (r && r.ok === false) return { error: r };
      return (r && r.data !== undefined ? r.data : r) || {};
    }, function (e) { return { error: { ok: false, message: errText(e) } }; });
  }
  /** -> {total, groups: [{mod, count, classes[]}]} from either shape the addon may return. */
  function missingGroups(data) {
    var groups = [];
    if (data && Array.isArray(data.groups)) {
      groups = data.groups.map(function (g) { return { mod: g.mod || '', count: Number(g.count != null ? g.count : plain(g.classes).length) || 0, classes: plain(g.classes).map(String) }; });
    } else {
      var recs = Array.isArray(data) ? data : plain(data && (data.items || data.missing || data.list));
      var by = {};
      recs.forEach(function (r) {
        var m = (r && r.mod) || '';
        var g = by[m] || (by[m] = { mod: m, count: 0, classes: [] });
        g.count += 1;
        if (r && r.class && g.classes.indexOf(r.class) < 0) g.classes.push(String(r.class));
      });
      groups = Object.keys(by).map(function (k) { return by[k]; });
    }
    groups.sort(function (a, b) { return b.count - a.count; });
    var total = 0;
    groups.forEach(function (g) { total += g.count; });
    if (data && data.total != null && Number(data.total) >= total) total = Number(data.total);
    return { total: total, groups: groups };
  }
  function drawContent(root, d) {
    if (d && d.error) {
      root.appendChild(h('div', { class: 'banner' }, h('span', { class: 'sp', text: failText(d.error) }),
        btn(t('panel.retry'), 'sm', 'call:content.missing', function () { show(true); })));
      return;
    }
    var m = missingGroups(d);
    var head;
    if (!m.total) head = sheet(t('panel.content.title'), { cls: 'c12', state: 'ok' }, h('p', { class: 'lead2', text: t('panel.content.none') }), h('p', { class: 'muted', text: t('panel.content.noneBody') }));
    else {
      var mods = m.groups.filter(function (g) { return g.mod; }).length;
      head = sheet(t('panel.content.title'), { cls: 'c12', state: 'err' },
        h('p', { class: 'lead2', text: tn('panel.content.summary', m.total) + (mods ? ' ' + tn('panel.content.fromMods', mods) : '') }),
        h('p', { class: 'muted', text: t('panel.content.explain') }));
    }
    var kids = [head];
    m.groups.forEach(function (g) {
      var shown = g.classes.slice(0, 12);
      kids.push(sheet(g.mod || t('panel.content.unknownMod'), { cls: 'c6 mod', aux: tag(tn('panel.plural.objects', g.count), g.mod ? 'err' : '') },
        g.mod ? null : h('p', { class: 'muted cap', text: t('panel.content.unknownModHint') }),
        h('div', { class: 'chips' }, shown.map(function (c) { return h('span', { class: 'chip2 mono', text: c }); }),
          g.classes.length > shown.length ? h('span', { class: 'muted cap', text: '+' + (g.classes.length - shown.length) }) : null)));
    });
    kids.push(h('div', { class: 'c12 row' }, btn(t('panel.content.rescan'), '', 'call:content.missing', function () { show(true); })));
    root.appendChild(h('div', { class: 'g12' }, kids));
    setSub(m.total ? tn('panel.content.summary', m.total) : '');
  }

  /* docs */
  function stripLinks(html) {
    /* Links cannot navigate inside the game: an in-page anchor keeps working,
       anything else is shown as text carrying its target in a tooltip. */
    return html.replace(/<a href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g, function (m, href, lbl) {
      return href.charAt(0) === '#' ? '<a href="' + href + '" class="anchor">' + lbl + '</a>' : '<span class="ext" title="' + href + '">' + lbl + '</span>';
    });
  }
  function docName(d) { return (d.names && (d.names[S.lang] || d.names.en)) || d.title; }
  function drawDocs(root) {
    var same = DATA.docs.filter(function (d) { return d.lang === S.lang; });
    var other = DATA.docs.filter(function (d) { return d.lang !== S.lang; });
    var known = DATA.docs.some(function (d) { return d.id === S.docId; });
    if (!known) S.docId = (same[0] || DATA.docs[0] || {}).id || '';
    var group = function (list) {
      return h('ul', null, list.map(function (d) {
        return h('li', null, h('button', { type: 'button', 'data-act': 'local:doc', 'data-doc': d.id, text: docName(d) + (d.lang !== S.lang ? ' (' + d.lang.toUpperCase() + ')' : ''), 'aria-current': d.id === S.docId ? 'true' : null, onclick: function () { S.docId = d.id; S.top = true; show(true); } }));
      }));
    };
    var otherLang = S.lang === 'fr' ? 'EN' : 'FR';
    var idx = h('nav', { class: 'idx', 'aria-label': t('panel.docs.index') }, group(same),
      other.length ? h('h3', { text: t('panel.docs.onlyIn', otherLang) }) : null, other.length ? group(other) : null);
    var art = h('article', { class: 'sheet md' });
    var doc = null;
    DATA.docs.forEach(function (d) { if (d.id === S.docId) doc = d; });
    if (doc) {
      var r = window.renderMarkdown(doc.md);
      art.innerHTML = stripLinks(r.html);
      var h1 = art.querySelector ? art.querySelector('h1') : null;
      if (h1) h1.textContent = docName(doc);   // the index's short name, without "(Phase 12)" and the like
      art.addEventListener('click', function (e) {
        var a = e.target.closest ? e.target.closest('a.anchor') : null;
        if (a) { e.preventDefault(); var el = art.querySelector('#' + a.getAttribute('href').slice(1).replace(/[^a-z0-9-]/gi, '')); if (el) el.scrollIntoView(); }
      });
    }
    root.appendChild(h('div', { class: 'docs' }, idx, art));
  }

  /* about */
  function drawAbout(root) {
    var v = DATA.versions;
    var srv = (S.status && S.status.serverVersion) || null;
    var srvCell = h('span', { text: srv || t('panel.about.unknown') });
    var on = !!(S.info && S.info.connected);
    root.appendChild(h('div', { class: 'g12' },
      sheet(null, { cls: 'c7 hero' },
        markIcon('mark mark-xl'),
        h('h2', { text: v.label.addon + ' ' + v.addon }), h('p', { class: 'muted', text: t('panel.about.tagline') }), h('span', { class: 'stamp', text: t('panel.about.stamp') }),
        h('h3', { text: t('panel.about.how') }), h('p', { text: t('panel.about.howBody') }), h('p', { class: 'muted', text: t('panel.about.credit') })),
      h('div', { class: 'stack c5' },
        sheet(t('panel.about.versions'), null, h('table', { class: 'vers' }, h('tbody', null,
          [[v.label.addon, v.addon], [t('panel.about.server'), srvCell], [t('panel.about.launcher'), v.launcher],
            [t('panel.about.protocol'), 'v' + v.protocol], [t('panel.status.arma'), (S.info && S.info.arma) || '-']].map(function (r) {
            return h('tr', null, h('th', { text: r[0] }), h('td', { class: 'mono' }, r[1]));
          })))),
        sheet(t('panel.about.links'), null,
          kv([[t('panel.about.repo'), h('span', { class: 'mono repo', text: REPO.slice(REPO.indexOf('/') + 1) })], [t('panel.about.docs'), 'docs/']]),
          h('div', { class: 'btnstack' },
            btn(t('panel.about.copyRepo'), 'sm', 'call:copy', function (ev) { act('copy', [REPO, trusted(ev)], t('panel.copied')); }),
            btn(t('panel.copyInfo'), 'sm', 'call:copyInfo', function () { act('copyInfo', [], t('panel.copied')); }),
            on ? btn(t('panel.about.console'), 'sm', 'call:console.open', function () { act('console.open', [{ view: 'git' }]); }) : null)))));
    if (!srv && S.info && S.info.connected && sid()) B.query('status', { sessionId: sid() }).then(function (d) { S.status = d; if (d && d.serverVersion) srvCell.textContent = d.serverVersion; }, function () {});
  }

  var V = {
    status: { load: loadStatus, draw: drawStatus },
    sessions: { load: loadSessions, draw: drawSessions, need: 'connection', base: function () { return String(!!(S.info && S.info.connected)) + '|' + S.lang + '|' + (S.lastCode || '') + '|' + sid() + '|' + ((S.info && S.info.world) || ''); } },
    git: { load: loadGit, draw: drawGit, need: 'session' },
    snapshots: { load: loadGit, draw: drawSnapshots, need: 'session' },
    activity: { load: loadActivity, draw: drawActivity, need: 'session' },
    people: { load: loadPeople, draw: drawPeople, need: 'session' },
    content: { load: loadContent, draw: drawContent },
    you: { draw: drawYou, static: true },
    docs: { draw: drawDocs, static: true },
    about: { draw: drawAbout, static: true }
  };

  /* ---- render loop ----------------------------------------------------- */
  var last = null;      // {view, sig, base, patch}
  var seq = 0;
  /** Typing into a field must never be cut short by a refresh. */
  function typing() {
    var a = document.activeElement;
    var c = $('#content');
    return !!(a && a.tagName && /^(INPUT|TEXTAREA|SELECT)$/i.test(a.tagName) && c && c.contains && c.contains(a));
  }
  function focusIndex() {
    var a = document.activeElement;
    var c = $('#content');
    if (!a || !c || !c.contains || !c.contains(a) || !c.querySelectorAll) return -1;
    var all = c.querySelectorAll('button,input,a,select');
    for (var i = 0; i < all.length; i++) if (all[i] === a) return i;
    return -1;
  }
  function paint(view, data) {
    var root = $('#content');
    var keep = root.scrollTop;
    var fi = focusIndex();
    var page = h('div', { class: 'page' });
    var prevSeen = S.seen[S.view];
    var fresh = function (rev) { return prevSeen !== undefined && Number(rev) > prevSeen; };
    var patch = null;
    setSub('');
    try {
      var r = view.draw(page, data, fresh);
      if (r && r.patch) { patch = r.patch; }
    } catch (e) { page.appendChild(failBox(e)); B.call('log', ['view ' + S.view + ' threw: ' + (e && e.message)]).then(null, function () {}); }
    root.replaceChildren(page);
    root.scrollTop = S.top ? 0 : keep;
    S.top = false;
    if (fi >= 0 && root.querySelectorAll) { var all = root.querySelectorAll('button,input,a,select'); if (all[fi] && all[fi].focus) all[fi].focus(); }
    return patch;
  }
  /** Draw the current view again from the data it last got, without a fetch. */
  function repaint() {
    var view = V[S.view];
    if (!last || last.view !== S.view || last.sig === undefined || String(last.sig).indexOf('pre|') === 0 || String(last.sig).indexOf('err|') === 0) return;
    var patch = paint(view, S.data[S.view]);
    if (patch) patch(S.data[S.view]);
    last.patch = patch;
    setTimeout(updateFade, 0);
  }
  function revOf(v, data) {
    if (!data) return undefined;
    if (v === 'git' || v === 'snapshots') return Math.max(maxRev(data.branches, 'head'), maxRev(data.snapshots, 'revision'), Number(data.revision) || 0);
    if (v === 'activity') return maxRev(data.mode === 'history' ? plain(data.hist && data.hist.entries) : data.entries, 'revision');
    return undefined;
  }
  /** Fetch, then draw only what changed. force = navigation or an explicit redraw. */
  /* One fetch in flight per view. A refresh that arrives while it runs does NOT
     replace it (that used to bump `seq`, so under steady presence traffic every
     answer arrived "stale" and was dropped: the view stayed on Loading... for
     good). It only sets `again`, and one more fetch runs when this one ends.
     The flight is also abandoned after FLIGHT_MS, so a lost reply cannot hold
     the view hostage: the queries have their own 8-10 s timeouts anyway. */
  var FLIGHT_MS = 14000;
  var flight = null;
  function show(force, skipInfo) {
    if (!force && flight && flight.name === S.view && Date.now() - flight.at < FLIGHT_MS) {
      flight.again = true;
      return flight.p;
    }
    var f = { name: S.view, at: Date.now(), again: false, p: null };
    flight = f;
    var p = showNow(force, skipInfo);
    f.p = p;
    var end = function () {
      if (flight === f) flight = null;
      if (f.again) schedule(60);
    };
    p.then(end, end);
    return p;
  }
  function showNow(force, skipInfo) {
    var my = ++seq;
    var view = V[S.view];
    var name = S.view;
    return (skipInfo ? Promise.resolve() : loadInfo()).then(function () {
      if (my !== seq) return null;
      relabel();
      var i = S.info || {};
      var root = $('#content');
      var visit = last && last.view === name;
      if (!visit || force) { last = null; }
      /* prerequisites: the empty states are drawn without any query */
      var pre = null;
      if (view.need) {
        if (!i.connected) pre = serverDownState();
        else if (view.need === 'session' && !inSession()) pre = needSessionState();
      }
      if (pre) {
        var sigp = 'pre|' + S.lang + '|' + (i.connected ? 1 : 0) + '|' + (inSession() ? 1 : 0) + '|' + ((i && i.extState) || '');
        if (!force && last && last.sig === sigp) return null;
        var pg = h('div', { class: 'page' }, pre);
        setSub('');
        root.replaceChildren(pg);
        last = { view: name, sig: sigp };
        S.top = false;
        setTimeout(updateFade, 0);
        return null;
      }
      pollFeed();
      var q = view.load ? view.load() : null;
      var p = q || Promise.resolve(null);
      if (q && (!last || last.view !== name)) {
        /* first paint of a data view: say so instead of leaving the old view up */
        root.replaceChildren(h('div', { class: 'page' }, loading()));
        last = null;
      }
      return p.then(function (data) {
        if (my !== seq) return;
        var bucket = Math.floor(Date.now() / 60000);
        var sig = JSON.stringify([S.lang, bucket, S.docId, infoSig(), data]);
        var same = last && last.view === name;
        if (!force && same && view.static) return;
        if (!force && same && last.sig === sig) return;
        S.data[name] = data;
        if (!force && same && view.base && last.patch && last.base === view.base()) {
          last.sig = sig; last.patch(data); return;
        }
        if (!force && same && typing()) return;      // try again on the next tick
        var patch = paint(view, data);
        if (patch) patch(data);
        last = { view: name, sig: sig, base: view.base ? view.base() : null, patch: patch };
        var rv = revOf(name, data);
        if (rv !== undefined) S.seen[name] = rv;
        setTimeout(updateFade, 0);
      }, function (e) {
        if (my !== seq) return;
        root.replaceChildren(h('div', { class: 'page' }, failBox(e)));
        last = { view: name, sig: 'err|' + String(e && e.message) };
        setTimeout(updateFade, 0);
      });
    }, function (e) {
      if (my !== seq) return;
      $('#content').replaceChildren(h('div', { class: 'page' }, failBox(e)));
    });
  }
  function render() { show(false); }

  /* ---- boot ----------------------------------------------------------- */
  /** Preview only (no A3API): panel.html#snapshots!diff, #git!merge ... opens a result so it can be looked at. */
  function previewHooks(hash) {
    var wait = function (fn) { setTimeout(fn, 60); };
    if (/!diff/.test(hash)) wait(function () { doDiff(60); });
    if (/!merge/.test(hash)) wait(function () {
      S.merge = { state: 'err', from: 'feature-roads', into: 'main', msg: t('panel.git.mergeConflictPreview'), data: { conflicts: [{ entityId: 'ent_7710', text: 'skill' }, { entityId: 'ent_44ab', text: 'position' }], strategy: 'fail', merged: 0 } };
      repaint();
    });
    if (/!dlg/.test(hash)) wait(function () { confirmDlg(t('panel.git.switchTitle'), t('panel.git.switchBody', 'feature-roads'), t('panel.git.switch')); });
    if (/!toast/.test(hash)) wait(function () { toast(tw(TOAST.moved, 3, 'Bravo'), '', '#4aa3e0'); toast(tw(TOAST.created, 1, 'Charlie'), '', '#e06a4a'); });
  }
  function start(info) {
    S.info = info;
    if (info) watchSession(info);
    /* Preview only (no A3API): panel.html#you, #git!offline ... picks the view. */
    var hash = (typeof location !== 'undefined' && location.hash) || '';
    var hv = /^#(\w+)/.exec(hash);
    if (hv && B.mode !== 'a3' && VIEWS.indexOf(hv[1]) >= 0) S.view = hv[1];
    if (info && info.lang && DATA.i18n[info.lang]) S.lang = info.lang;
    else if (/^fr/i.test(navigator.language || '') && !info) S.lang = 'fr';
    if (/!fr/.test(hash) && B.mode !== 'a3') S.lang = 'fr';
    if (/!history/.test(hash) && B.mode !== 'a3') S.f.actMode = 'history';
    if (/!obj/.test(hash) && B.mode !== 'a3') { S.f.hEntity = 'ent_44ab'; S.f.hent = 'ent_44ab'; }
    show(true, !!info);
    if (B.mode !== 'a3') previewHooks(hash);
  }
  buildShell();
  relabel();
  B.on('nav', function (n) { if (typeof n === 'number' && VIEWS[n]) { S.view = VIEWS[n]; show(true); } });
  B.on('dirty', function () {
    /* Coalesced on the SQF side; forms are not redrawn under the user's hands. */
    pollFeed();
    if (V[S.view].static) { loadInfo().then(relabel, function () {}); return; }
    schedule(350);
  });
  B.on('toast', function (m) { if (m && m.text) toast(String(m.text), m.kind || ''); });
  B.on('session.joined', function (m) {
    if (!m) return;
    var txt = t('panel.sessions.inSession', String(m.sessionId || '?'), String(m.branch || 'main'), String(m.peers == null ? 1 : m.peers));
    endWait(true, txt);
    toast(txt, 'ok');
    if (S.view === 'sessions') schedule(300);
  });
  B.on('session.created', function (m) { if (m && m.code) { S.lastCode = String(m.code); toast(t('panel.sessions.created') + ' ' + S.lastCode, 'ok'); if (S.view === 'sessions') show(true); } });
  B.on('server.error', function (m) {
    if (!m) return;
    var why = t('panel.err.server', m.code || '?') + (m.detail ? ' ' + m.detail : '');
    var erid = typeof m.reqId === 'string' ? m.reqId : '';
    /* with a reqId only the request it names ends; without one (old server) everything pending ends */
    if (!erid || (S.wait && S.wait.reqId === erid)) endWait(false, why);
    failExpects(why, erid);
    /* a refused merge / diff must end too, not wait for a result that will never come */
    if (S.merge && S.merge.state === 'run' && (!erid || S.merge.reqId === erid)) { pendEnd('merge'); S.merge = { state: 'err', data: {}, msg: why, from: S.merge.from, into: S.merge.into }; repaint(); }
    if (S.diff && S.diff.state === 'run' && (!erid || S.diff.reqId === erid)) { pendEnd('diff'); S.diff = { state: 'err', rev: S.diff.rev, msg: why }; repaint(); }
    toast(why, 'err');
    schedule(400);
  });
  B.on('git.ack', onAck);
  B.on('diff.state', function (m) {
    if (!S.diff || S.diff.state !== 'run') return;
    if (m && m.reqId && S.diff.reqId && m.reqId !== S.diff.reqId) return;
    if (m && m.from != null && Number(m.from) !== Number(S.diff.rev)) return;
    pendEnd('diff');
    S.diff = { state: 'ok', rev: S.diff.rev, data: m };
    repaint();
  });
  B.on('merge.result', function (m) {
    if (!m) return;
    if (S.merge && S.merge.state === 'run' && !(m.reqId && S.merge.reqId && m.reqId !== S.merge.reqId)) {
      pendEnd('merge');
      var n = plain(m.conflicts).length;
      S.merge = { state: m.ok ? 'ok' : 'err', data: m, msg: m.ok ? '' : t('panel.err.server', 'merge-conflict') + ' (' + n + ')', from: S.merge.from || m.from, into: S.merge.into || m.into };
      repaint();
    }
    schedule(300);
  });
  setInterval(function () { if (!document.hidden && !V[S.view].static) show(false); }, 6000);
  B.ready.then(function (info) { start(info); }, function () { start(null); });
  B.hello();
  window.EEM_APP = { state: S, render: render, go: go, show: show, fontScale: fontScale, applyScale: applyScale, closePanel: closePanel, VIEWS: VIEWS, NAV: NAV };
})();
