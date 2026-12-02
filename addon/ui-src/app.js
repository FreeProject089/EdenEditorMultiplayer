/* EEM panel application. Plain DOM, no dependency, no network.
 * Data in:  EEMP.call('info') (local state from SQF) and EEMP.query(view)
 *           (server data, contract ui.query / ui.result).
 * Actions:  EEMP.call('<name>', [args]); every name is checked again on the SQF
 *           side (fn_panelCall.sqf), so nothing here is a trust boundary.
 *           The K5 vocabulary (lobby.create, branch.merge, snapshot.diff ...)
 *           takes ONE object as its argument and answers {ok:true,data} or
 *           {ok:false,error,message}; the message is shown as it arrives.
 *
 * Structure: a persistent header (who is
 * here, branch, revision, status), then four places and a footer.
 *   Now       who is here, what changed lately, invite, diagnostics (folded)
 *   Sessions  browse, join, host; in a session only "your session" + invite
 *   Versions  ONE timeline: changes, snapshots as markers, branches, merge,
 *             safety copies. Restore / delete / leave always ask first.
 *   Content   only while objects are missing (rail badge + banner on Now)
 *   footer    You, Help, About
 * The old Activity / Snapshots / People views are aliases (ALIAS): the numbering
 * SQF knows (VIEWS) did not change, so Eden menu entries still land correctly.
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
  var CMDX = window.EEM_CMD;   // the shared command parser (launcher/src/ui/components/commands.js)
  /* VIEWS is the numbering SQF knows (fn_panelCall "view", fn_menuTab, fn_menuOpen);
     NAV lists every view, PRIMARY / FOOT are what the rail shows, ALIAS maps a
     retired view to the one that replaced it. New views are appended to VIEWS. */
  var VIEWS = ['status', 'sessions', 'git', 'activity', 'you', 'docs', 'about', 'snapshots', 'people', 'content'];
  var NAV = ['status', 'sessions', 'git', 'content', 'you', 'docs', 'about', 'activity', 'snapshots', 'people'];
  var PRIMARY = ['status', 'sessions', 'git', 'content'];
  var FOOT = ['you', 'docs', 'about'];
  var ALIAS = { activity: 'git', snapshots: 'git', people: 'status' };
  var USER_DOCS = ['GUIDE', 'TROUBLESHOOTING', 'BRANCHES', 'CONFLICTS'];
  var REPO = 'github.com/FreeProject089/EdenEditorMultiplayer';
  var SERVER_CMD = 'node server/src/index.ts';

  var S = {
    view: 'status',
    info: null,
    infoAt: 0,            // when the last info answer arrived (offline "last check")
    status: null,
    lang: 'en',
    docId: '',
    pick: null,           // colour draft on the You view, '#rrggbbaa'
    saved: null,          // {name, color} as last applied
    name: null,
    visibility: 'public',
    filter: '',
    lastCode: null,
  lastServerUrl: '',
    seen: {},             // per view: highest revision already drawn (row flash)
    colors: Object.create(null),           // author name -> colour, from the status and activity queries
    classes: Object.create(null),          // entity id -> class name, learnt from create rows and diffs
    f: {},                // form values that must survive a redraw
    msgs: {},             // persistent message lines, by key (see msgLine)
    live: true,           // Versions: false freezes the timeline
    sizeAdj: 1,           // text size factor chosen in You (1, 1.15, 1.3)
    sound: true,          // play a short sound on toasts/notifications
    missing: 0,           // objects missing from this game (rail badge, banner)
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

  /* ---- people marks: the person's colour AND an initial (colour alone is not enough) ---- */
  function initial(name) {
    var s = String(name == null ? '' : name).trim();
    return (s.charAt(0) || '?').toUpperCase();
  }
  /** Black or white, whichever reads better on this colour (always >= 4.5:1). */
  function inkOn(c) {
    var x = hexOf(c) || '#888888';
    var lin = function (v) { v = v / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    var L = 0.2126 * lin(parseInt(x.slice(1, 3), 16)) + 0.7152 * lin(parseInt(x.slice(3, 5), 16)) + 0.0722 * lin(parseInt(x.slice(5, 7), 16));
    return L > 0.179 ? '#000000' : '#ffffff';
  }
  function av(name, color, cls) {
    var c = hexOf(color) || '#8b949b';
    return h('span', { class: 'av' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true', style: '--pc:' + c.slice(0, 7) + ';--on:' + inkOn(c), text: initial(name) });
  }
  /** A friendlier name for an object id: its class when the page has seen it created or diffed. */
  function niceId(id) {
    var c = S.classes[id];
    return c ? c : String(id || '');
  }
  function noteClasses(entries) {
    plain(entries).forEach(function (e) {
      if (!e || !e.entityId) return;
      var m = /created\s+([A-Za-z0-9_]+)\s+ent_/.exec(String(e.text || ''));
      if (m) S.classes[e.entityId] = m[1];
    });
  }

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
    pin: '<path d="M6 2h4l-.6 4.2L12 9H4l2.6-2.8z"/><path d="M8 9v5"/>',
    more: '<circle cx="3.5" cy="8" r="1.1"/><circle cx="8" cy="8" r="1.1"/><circle cx="12.5" cy="8" r="1.1"/>',
    save: '<path d="M3 2.5h8l2.5 2.5v8.5h-10.5z"/><path d="M5.5 2.5v3.5h4.5v-3.5M5.5 13.5v-4h5v4"/>',
    undo: '<path d="M5.5 3.5l-3 3 3 3"/><path d="M2.5 6.5h6a4 4 0 0 1 0 8h-2"/>',
    redo: '<path d="M10.5 3.5l3 3-3 3"/><path d="M13.5 6.5h-6a4 4 0 0 0 0 8h2"/>',
    restore: '<path d="M2.5 8a5.5 5.5 0 1 0 1.7-4"/><path d="M3 2.5v3h3"/><path d="M8 5v3.2l2 1.3"/>',
    plus: '<path d="M8 3v10M3 8h10"/>',
    join: '<path d="M7 3.5h5.5v9H7"/><path d="M2.5 8h7M7 5.5L9.5 8 7 10.5"/>',
    list: '<path d="M5.5 4h8M5.5 8h8M5.5 12h8"/><circle cx="2.8" cy="4" r=".6"/><circle cx="2.8" cy="8" r=".6"/><circle cx="2.8" cy="12" r=".6"/>',
    plug: '<path d="M6 2.5v3M10 2.5v3M4.5 5.5h7v2.5a3.5 3.5 0 0 1-7 0z"/><path d="M8 11.5v2"/>',
    term: '<path d="M2.5 4.5l4 3.5-4 3.5"/><path d="M8 12h5.5"/>',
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

  var beep = function (kind) {
    if (S.sound === false) return;
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      var ctx = beep.ctx || (beep.ctx = new Ctx());
      if (ctx.state === 'suspended') ctx.resume();
      var o = ctx.createOscillator();
      var g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = kind === 'err' ? 220 : 660;
      g.gain.value = 0.03;
      o.connect(g); g.connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + 0.08);
    } catch (_) { /* no audio available */ }
  };
  function toast(text, kind, color) {
    var box = $('#toasts');
    if (!box) return;
    var c = hexOf(color);
    var el = h('div', { class: 'toast ' + (kind || '') + (c ? ' by' : ''), role: 'status', style: c ? '--pc:' + c : null, text: text });
    box.appendChild(el);
    beep(kind);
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
    var say = function (kind, text) { setMsg(m, kind, text); };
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
    if (spec.msg) setMsg(spec.msg, 'busy', spec.busy || '');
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
    if (spec.msg) setMsg(spec.msg, ok ? 'ok' : 'err', text || '');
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
    if (msg) setMsg(msg, 'busy', busyText);
    if (btnEl) { btnEl.disabled = true; btnEl.setAttribute('aria-busy', 'true'); }
    w.timer = setTimeout(function () {
      if (S.wait !== w) return;
      S.wait = null;
      if (btnEl) { btnEl.disabled = false; btnEl.removeAttribute('aria-busy'); }
      if (msg) setMsg(msg, 'err', t('panel.sessions.noReply'));
      toast(t('panel.sessions.noReply'), 'err');
    }, WAIT_MS);
  }
  function endWait(ok, text) {
    var w = S.wait;
    if (!w) return;
    clearTimeout(w.timer);
    S.wait = null;
    if (w.btn) { w.btn.disabled = false; w.btn.removeAttribute('aria-busy'); }
    if (w.msg) setMsg(w.msg, ok ? 'ok' : 'err', text || '');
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
      S.infoAt = Date.now();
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
      S.merge = null; S.diff = null; S.status = null; S.msgs = {}; S.oldWarned = false; S.live = true;
      S.f.hEntity = ''; S.f.hent = ''; S.f.hAuthor = ''; S.f.hBranch = ''; S.f.hKind = 'all'; S.f.hLimit = 0; S.f.vPanel = ''; S.f.menu = ''; S.hsel = [];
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
    if (S.sizeAdj !== 1) px = Math.min(32, Math.round(px * S.sizeAdj * 2) / 2);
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
  /** The repository command is for developers: it sits behind a toggle, never in the way of a player. */
  function devBlock() {
    var open = !!S.f.dev;
    var tg = btn(t('panel.dev.title'), 'sm ghost-ink', 'local:dev', function () { S.f.dev = !S.f.dev; show(true); }, { 'aria-expanded': String(open) });
    var box = h('div', { class: 'dev' }, tg);
    if (open) {
      box.appendChild(h('p', { class: 'muted cap', text: t('panel.empty.offline.how') }));
      box.appendChild(h('div', { class: 'cmd' }, h('code', { text: SERVER_CMD }),
        btn(t('panel.copy'), 'sm', 'call:copy', function (ev) { act('copy', [SERVER_CMD, trusted(ev)], t('panel.copied')); })));
    }
    return box;
  }
  /** Offline: say what to DO (open the launcher), when the panel last looked, and offer Retry. */
  function serverDownState() {
    var sec;
    if (extBroken()) {
      sec = emptyState('err', t('panel.ext.title'), t('panel.ext.body'), null,
        [{ label: t('panel.retry'), primary: true, id: 'retry', callName: 'connect', run: function () { act('connect', [], t('panel.connecting')); } },
         { label: t('panel.empty.docs'), go: 'docs' }], t('panel.ext.how'));
      return sec;
    }
    var lead = S.infoAt ? t('panel.offline.checked', ago(S.infoAt)) : t('panel.offline.checking');
    sec = emptyState('err', t('panel.empty.offline.title'), t('panel.empty.offline.body'), null,
      [{ label: t('panel.retry'), primary: true, id: 'retry', callName: 'connect', run: function () { act('connect', [], t('panel.connecting')); } },
       { label: t('panel.empty.docs'), go: 'docs' }], lead);
    sec.appendChild(devBlock());
    return sec;
  }
  /* Esc and the X button: a confirmation dialog is cancelled first, then an open
     menu, otherwise the panel asks SQF to close the window (CLOSE call, fn_panelCall "close"). */
  function closePanel() {
    if (openDlg) { openDlg(false); return 'dialog'; }
    if (S.cli && S.cli.open) { cliToggle(false); return 'console'; }
    if (S.f.menu) { S.f.menu = ''; repaint(); return 'menu'; }
    B.call('close', []).then(null, function () {});
    return 'close';
  }

  /* ---- shell ---------------------------------------------------------- */
  function canon(v) { return ALIAS[v] || v; }
  function tabShown(v) { return v !== 'content' || S.missing > 0 || S.view === 'content'; }
  function visibleTabs() { return PRIMARY.concat(FOOT).filter(tabShown); }
  /** Roving tabindex: one stop in the rail, the arrows move inside it (WAI-ARIA tabs). */
  function focusTab(v) {
    var all = document.querySelectorAll('.nav button');
    for (var j = 0; j < all.length; j++) all[j].setAttribute('tabindex', all[j].getAttribute('data-view') === v ? '0' : '-1');
    S.railFocus = true;
    var el = $('#tab-' + v);
    if (el && el.focus) el.focus();
  }
  function tabKey(e, v) {
    var k = e && e.key;
    if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'].indexOf(k) < 0) return;
    var list = visibleTabs();
    var i = list.indexOf(v);
    if (i < 0) return;
    var n = k === 'Home' ? 0 : (k === 'End' ? list.length - 1 : ((k === 'ArrowDown' || k === 'ArrowRight') ? (i + 1) % list.length : (i - 1 + list.length) % list.length));
    if (e.preventDefault) e.preventDefault();
    focusTab(list[n]);
  }
  function tabBtn(v) {
    return h('button', {
      type: 'button', id: 'tab-' + v, 'data-view': v, 'data-act': 'go:' + v, role: 'tab', 'aria-selected': 'false', tabindex: '-1',
      onclick: function () { S.railFocus = false; go(v); }, onkeydown: function (e) { tabKey(e, v); }
    }, h('span', { 'data-l': 'nav.' + v }), v === 'content' ? h('b', { class: 'badge', id: 'missBadge' }) : null);
  }
  /** Is the focus in a text field? Esc then leaves the field instead of closing the panel. */
  function inField() {
    var a = document.activeElement;
    return !!(a && a.tagName && /^(INPUT|TEXTAREA|SELECT)$/i.test(a.tagName));
  }
  function buildShell() {
    var nav = h('ul', { class: 'nav', role: 'tablist', 'aria-orientation': 'vertical', 'aria-label': 'EEM' });
    nav.appendChild(h('span', { class: 'nav-ind still', id: 'navInd', 'aria-hidden': 'true' }));
    PRIMARY.forEach(function (v) { nav.appendChild(h('li', { id: 'li-' + v }, tabBtn(v))); });
    nav.appendChild(h('li', { class: 'gap', 'aria-hidden': 'true' }));
    FOOT.forEach(function (v) { nav.appendChild(h('li', { class: 'foot', id: 'li-' + v }, tabBtn(v))); });
    /* ONE header, owned by the page, on every view: who is here, where, and how it is going.
       Its actions come LAST in the DOM (and are placed top right by CSS) so that Tab starts on the navigation. */
    var shell = [
      h('div', { class: 'app' },
        topoLayer(),
        h('header', { class: 'bar' },
          h('div', { class: 'brand' }, markIcon('mark'), h('b', { id: 'brandName' })),
          h('div', { class: 'who-stack', id: 'who' }),
          h('span', { class: 'bchip', id: 'bchip' }),
          h('div', { class: 'conn', id: 'conn' })),
        h('div', { class: 'body' },
          h('nav', { class: 'rail', 'aria-label': 'EEM' }, nav,
            h('div', { class: 'esc' }, h('button', { id: 'escBtn', type: 'button', 'data-act': 'call:close', onclick: closePanel }, h('kbd', { text: 'Esc' }), h('span', { id: 'escHint' })))),
          h('main', { class: 'main' },
            h('div', { class: 'top' }, h('h1', { id: 'title' }), h('span', { class: 'chip', id: 'sub' })),
            h('div', { class: 'qa', id: 'qa', role: 'toolbar' }),
            h('div', { class: 'content', id: 'content', role: 'tabpanel' }),
            h('div', { class: 'cli-host', id: 'cliHost' }),
            h('div', { class: 'cue', id: 'cue', 'aria-hidden': 'true' }, h('span', { id: 'cueTxt', onclick: function () { scrollPage(1); } })))),
        h('div', { class: 'hdr-actions' },
          h('button', { class: 'icon-btn', id: 'refresh', type: 'button', 'data-act': 'call:info', onclick: function () { show(true); } }, icon('refresh')),
          h('button', { class: 'icon-btn close', id: 'closeBtn', type: 'button', 'data-act': 'call:close', onclick: closePanel }, icon('close')))),
      h('span', { 'aria-hidden': 'true', html: WOBBLE }),
      h('div', { class: 'toasts', id: 'toasts', 'aria-live': 'polite' })];
    /* appendChild takes ONE node: the old three-argument call dropped the filter span and the toast box, so no toast ever showed */
    shell.forEach(function (n) { document.body.appendChild(n); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        /* in a field, Esc leaves the field first (a second Esc closes) */
        if (inField() && !openDlg) { var a = document.activeElement; if (a && a.blur) a.blur(); return; }
        closePanel();
      } else if (e.key === '/' && !inField() && !openDlg) {
        var s = $('#content [data-search]');
        if (s) { if (e.preventDefault) e.preventDefault(); if (s.focus) s.focus(); }
      } else if (e.key === ':' && !inField() && !openDlg) {
        /* the command line: ':' as in a text editor (no Shift needed on a French keyboard) */
        if (e.preventDefault) e.preventDefault();
        cliToggle(true);
      }
    });
    document.addEventListener('click', function (e) {
      if (!S.f.menu) return;
      var n = e && e.target;
      while (n) { if (n.className && String(n.className).split(/\s+/).indexOf('ovf') >= 0) return; n = n.parentNode; }
      S.f.menu = ''; repaint();
    });
    installPointer();
    window.addEventListener('resize', applyScale);
    $('#content').addEventListener('scroll', updateFade);
    applyScale();
  }
  var hdrSig = '';
  function meRole() {
    var me = (S.info && S.info.clientId) || '';
    var r = '';
    peerRows(S.status).forEach(function (p) { if (p.clientId === me && p.role) r = p.role; });
    return r;
  }
  function setHidden(el, on) { if (!el) return; if (on) el.setAttribute('hidden', ''); else el.removeAttribute('hidden'); }
  /** The persistent header: avatar stack (click = Go to), branch and revision, status. */
  function avatarBtn(c, mine) {
    var nm = c.name || c.clientId;
    if (mine) return h('span', { class: 'av-b me', title: t('panel.hdr.you', nm) }, av(nm, c.color));
    var tip = t('panel.people.gotoHint', nm);
    if (c.branch && c.branch !== ((S.info && S.info.branch) || 'main')) tip += ' - ' + t('panel.people.onBranchTip', nm, c.branch);
    return h('button', { type: 'button', class: 'av-b', 'data-act': 'call:camera.goto', title: tip, 'aria-label': tip,
      onclick: function () { run('camera.goto', { clientId: c.clientId }, { noRefresh: true, ok: t('panel.people.went', nm) }); } }, av(nm, c.color));
  }
  function drawHeader() {
    var i = S.info || {};
    var st = connState();
    var ins = inSession();
    var rows = ins ? peerRows(S.status) : [];
    var role = meRole();
    var sig = JSON.stringify([S.lang, st.cls, ins, role, i.branch || 'main', rows.map(function (p) { return [p.clientId, p.name, hexOf(p.color), p.branch || '']; })]);
    if (sig !== hdrSig) {
      hdrSig = sig;
      var c = $('#conn');
      c.textContent = '';
      c.appendChild(stateMark(st));
      var w = $('#who');
      w.textContent = '';
      if (rows.length) {
        rows.slice(0, 4).forEach(function (p) { w.appendChild(avatarBtn(p, p.clientId === i.clientId)); });
        if (rows.length > 4) {
          var rest = rows.slice(4).map(function (p) { return p.name || p.clientId; }).join(', ');
          w.appendChild(h('button', { type: 'button', class: 'av-b more', 'data-act': 'go:status', title: rest, 'aria-label': rest, onclick: function () { go('status'); } }, '+' + (rows.length - 4)));
        }
      }
      if (ins && role === 'viewer') w.appendChild(h('span', { class: 'tag ro', title: t('panel.role.viewerWhy'), text: t('panel.role.viewer') }));
    }
    var bc = $('#bchip');
    bc.textContent = ins ? (i.branch || 'main') + ' · #' + (i.revision || 0) : '';
    drawQuick();
  }
  function relabel() {
    var labels = document.querySelectorAll('[data-l]');
    for (var i = 0; i < labels.length; i++) labels[i].textContent = t('panel.' + labels[i].getAttribute('data-l'));
    $('#refresh').setAttribute('title', t('panel.refresh'));
    $('#refresh').setAttribute('aria-label', t('panel.refresh'));
    $('#brandName').textContent = DATA.versions.label.addon;
    $('#closeBtn').setAttribute('title', t('panel.closeHint'));
    $('#closeBtn').setAttribute('aria-label', t('panel.close'));
    $('#escHint').textContent = t('panel.close');
    $('#escBtn').setAttribute('title', t('panel.closeHint'));
    document.documentElement.lang = S.lang;
    var btns = document.querySelectorAll('.nav button');
    for (var j = 0; j < btns.length; j++) {
      var v = btns[j].getAttribute('data-view');
      var here = v === S.view;
      if (here) { btns[j].setAttribute('aria-current', 'page'); btns[j].setAttribute('aria-selected', 'true'); }
      else { btns[j].removeAttribute('aria-current'); btns[j].setAttribute('aria-selected', 'false'); }
      /* roving tabindex follows the current view unless the user is arrowing through the rail */
      if (!S.railFocus) btns[j].setAttribute('tabindex', here ? '0' : '-1');
      var li = $('#li-' + v);
      if (li) setHidden(li, !tabShown(v));
    }
    var badge = $('#missBadge');
    if (badge) badge.textContent = S.missing > 0 ? String(S.missing) : '';
    placeIndicator(false);
    $('#title').textContent = t('panel.nav.' + S.view);
    drawHeader();
    $('#cueTxt').textContent = t('panel.cue');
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
  /** "There is more below" is a cue at the bottom edge, never a mask over the content. */
  function updateFade() {
    var c = $('#content');
    if (!c || !(c.clientHeight > 0)) return;
    var cue = $('#cue');
    if (cue) setCls(cue, 'on', c.scrollHeight - c.clientHeight - c.scrollTop > 6);
  }
  function connState() {
    var i = S.info;
    if (!i || !i.connected) return { cls: 'off', label: t('panel.state.offline') };
    if (!i.sessionId) return { cls: 'listen', label: t('panel.state.listening') };
    return { cls: 'on', label: t('panel.state.online') };
  }
  function go(v) {
    if (VIEWS.indexOf(v) < 0) return;
    var cv = canon(v);
    S.railFocus = false;
    S.view = cv;
    S.f.menu = '';
    S.msgs = {};
    delete S.seen[cv];
    B.call('view', [VIEWS.indexOf(cv)]).then(null, function () {});
    show(true);
  }

  /* ---- view helpers ---------------------------------------------------- */
  /** opts: {state: ok|err|info, cls, aux: node}. The rule on the left means state only. */
  function sheet(title, opts) {
    opts = opts || {};
    var s = h('section', { class: 'sheet ' + (opts.cls || ''), 'data-state': opts.state || null });
    if (title) s.appendChild(h('h2', null, h('span', { text: title }), opts.aux ? h('span', { class: 'aux' }, opts.aux) : null));
    for (var i = 2; i < arguments.length; i++) {
      var a = arguments[i];
      if (Array.isArray(a)) { for (var j = 0; j < a.length; j++) if (a[j]) s.appendChild(a[j]); }
      else if (a) s.appendChild(a);
    }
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
  function tag(text, kind, ico, title) { return h('span', { class: 'tag ' + (kind || ''), title: title || null }, ico ? icon(ico) : null, text); }
  function sessionSub(rev, count) { return t('panel.git.sub', rev, tn('panel.plural.players', count)); }
  function label(text, forId) { return h('label', { class: 'f', for: forId || null, text: text }); }
  /** A message line under an action. With a key it survives a redraw and the latest element is the one updated. */
  var MSGEL = {};
  function msgLine(key) {
    var m = h('p', { class: 'msg', 'aria-live': 'polite' });
    if (key) {
      m._k = key;
      MSGEL[key] = m;
      var keep = S.msgs[key];
      if (keep) { m.className = keep.c; m.textContent = keep.t; }
    }
    return m;
  }
  function setMsg(m, cls, text) {
    if (!m) return;
    var tgt = (m._k && MSGEL[m._k]) || m;
    tgt.className = cls ? 'msg ' + cls : 'msg';
    tgt.textContent = text || '';
    if (m._k) S.msgs[m._k] = { c: tgt.className, t: tgt.textContent };
  }
  /** Enter in a field presses its button (forms are not <form>s here). */
  function onEnter(input, button) {
    input.addEventListener('keydown', function (ev) { if (ev && ev.key === 'Enter' && !button.disabled) { if (ev.preventDefault) ev.preventDefault(); button.click(); } });
  }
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
  var peersAt = 0, missAt = 0;
  function pollFeed() {
    if (!inSession()) return;
    var now = Date.now();
    /* Now and Versions load the history themselves; every other view still gets the notices and a fresh header */
    if (S.view === 'git' || S.view === 'status') return;
    if (now - pollAt >= 1500) {
      pollAt = now;
      B.query('activity', { sessionId: sid(), limit: 40 }).then(function (d) { learnColors(d && d.presence); noteClasses(d && d.entries); ingestActivity(d); }, function () {});
    }
    if (now - peersAt >= 5000) {
      peersAt = now;
      B.query('status', { sessionId: sid() }).then(function (s) { S.status = s; learnColors(s && s.clients); drawHeader(); }, function () {});
    }
  }
  /** The Content tab exists only while something is missing: the count is polled, cheaply, every 20 s. */
  function setMissing(n) {
    n = Number(n) || 0;
    if (n === S.missing) return;
    S.missing = n;
    relabel();
    if (S.view === 'status') repaint();
  }
  function pollMissing() {
    if (!inSession()) { setMissing(0); return; }
    var now = Date.now();
    if (now - missAt < 20000) return;
    missAt = now;
    B.call('content.missing', [{}]).then(function (r) {
      if (!r || r.ok === false) return;
      setMissing(missingGroups(r.data !== undefined ? r.data : r).total);
    }, function () {});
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

  /* ---- shared pieces: the "..." menu, invite, leave, diagnostics ------------- */
  /** A "..." menu: items are {label, act, run, danger, why}. A disabled item says why in its title. */
  function overflow(key, label, items) {
    var open = S.f.menu === key;
    var wrap = h('span', { class: 'ovf' });
    wrap.appendChild(h('button', { type: 'button', class: 'btn sm ghost-ink more', 'data-act': 'local:menu', 'aria-haspopup': 'menu', 'aria-expanded': String(open), 'aria-label': label, title: label,
      onclick: function () { S.f.menu = open ? '' : key; repaint(); } }, icon('more')));
    if (open) {
      var menu = h('div', { class: 'menu', role: 'menu' });
      items.forEach(function (it) {
        var b = btn(it.label, 'sm' + (it.danger ? ' danger' : ''), it.act, function () {
        S.f.menu = '';
        try { repaint(); it.run(); } catch (e) { toast(errText(e), 'err'); B.call('log', ['menu item threw: ' + (e && e.message)]).then(null, function () {}); window.__eemErr = String(e && e.message); }
      }, { role: 'menuitem' });
        if (it.why) { b.disabled = true; b.setAttribute('title', it.why); }
        menu.appendChild(b);
      });
      wrap.appendChild(menu);
    }
    return wrap;
  }
  var ROLE_TIP = { host: 'panel.role.host', admin: 'panel.role.admin', editor: 'panel.role.editor', viewer: 'panel.role.viewerWhy' };
  function roleTip(r) { return ROLE_TIP[r] ? t(ROLE_TIP[r]) : ''; }
  function isViewer() { return meRole() === 'viewer'; }
  function joinCode() { var i = S.info || {}; return String(i.joinCode || S.lastCode || ''); }
  /** The one thing a lone host needs: something to send to a friend. */
  function inviteBlock(primary) {
    var code = joinCode();
    var what = code || sid();
    return h('div', { class: 'invite' }, h('span', { class: 'k', text: code ? t('panel.invite.code') : t('panel.invite.id') }), h('b', { class: 'mono code', text: what }),
      btn(code ? t('panel.invite.copy') : t('panel.invite.copyId'), primary ? 'primary' : 'sm', 'call:copy', function (ev) { act('copy', [what, trusted(ev)], t('panel.copied')); }));
  }
  /** Leaving ends your part in the session for good, so it names the session and the people who stay. */
  function leaveSession(lb, lmsg) {
    var others = Math.max(0, peerRows(S.status).length - 1);
    confirmDlg(t('panel.leave.title'), t('panel.leave.body', sid(), tn('panel.plural.players', others)), t('panel.leave')).then(function (ok) {
      if (!ok) return;
      run('lobby.leave', {}, { btn: lb, msg: lmsg, busy: t('panel.leaving'), ok: t('panel.left') });
    });
  }
  function missingBanner() {
    if (!(S.missing > 0)) return null;
    return h('div', { class: 'banner warn c12' }, h('span', { class: 'sp', text: tn('panel.content.summary', S.missing) }),
      btn(t('panel.now.seeMissing'), 'sm', 'go:content', function () { go('content'); }));
  }
  /** Client id, Arma, Terrain, Addon, Profile, Server version and the connection tools: one folded block. */
  function diagSheet() {
    var i = S.info || {};
    var on = !!i.connected, ins = inSession();
    var open = !!S.f.diag;
    var tg = btn(t(open ? 'panel.diag.hide' : 'panel.diag.show'), 'sm ghost-ink', 'local:diag', function () { S.f.diag = !S.f.diag; repaint(); }, { 'aria-expanded': String(open) });
    var kids = [];
    if (open) {
      var srv = (S.status && S.status.serverVersion) || '';
      var addr = i.url ? h('span', { class: 'addr' }, h('span', { class: 'mono', text: i.url }),
        h('button', { class: 'icon-btn sm', type: 'button', 'data-act': 'call:copy', title: t('panel.copyAddress'), 'aria-label': t('panel.copyAddress'), onclick: function (ev) { act('copy', [i.url, trusted(ev)], t('panel.copied')); } }, icon('copy'))) : '';
      kids.push(kv([[t('panel.you.serverLabel'), addr], [t('panel.status.client'), i.clientId], [t('panel.status.arma'), i.arma],
        [t('panel.status.terrain'), i.world], [t('panel.status.addon'), i.addon || DATA.versions.addon], [t('panel.status.profile'), i.profile],
        [t('panel.about.server'), srv || t('panel.about.unknown')], ins ? [t('panel.status.sessionId'), i.sessionId] : null]));
      var conn = on
        ? [btn(t('panel.reconnect'), 'sm', 'call:reconnect', function () { act('reconnect', [], t('panel.connecting')); }),
           btn(t('panel.disconnect'), 'sm danger', 'confirm:disconnect', function () {
             confirmDlg(t('panel.disconnect.title'), t('panel.disconnect.body'), t('panel.disconnect')).then(function (ok) { if (ok) act('disconnect', [], t('panel.disconnected')); });
           })]
        : [btn(t('panel.connect'), 'sm', 'call:connect', function () { act('connect', [], t('panel.connecting')); })];
      kids.push(h('div', { class: 'row' },
        btn(t('panel.copyInfo'), 'sm', 'call:copyInfo', function () { act('copyInfo', [], t('panel.copied')); }),
        ins ? btn(t('panel.verify'), 'sm', 'call:verify', function () { act('verify', [], t('panel.verifySent')); }) : null,
        on ? btn(t('panel.status.console'), 'sm', 'call:console.open', function () { act('console.open', [{ view: 'git' }]); }, { title: t('panel.status.consoleNote') }) : null,
        conn));
    }
    return sheet(t('panel.diag.title'), { cls: 'c12 diag', aux: tg }, kids);
  }

  /* ---- now (landing): who is here, what changed lately ------------------------ */
  function loadNow() {
    if (!inSession()) return null;
    var st = B.query('status', { sessionId: sid() }).then(function (s) { S.status = s; learnColors(s && s.clients); return s; }, function () { return null; });
    var gt = B.query('git', { sessionId: sid() }).then(null, function () { return null; });
    var hs = histFetch({ sessionId: sid(), limit: 12 }, false).then(function (r) { return r.hist; }, function (e) { return { error: e }; });
    return Promise.all([st, gt, hs]).then(function (r) { return { status: r[0], git: r[1], hist: r[2] }; });
  }
  /** The copy (branch) a person works on, when it is not the one you are on. Everybody stays in the list. */
  function elsewhereTag(c) {
    var here = (S.info && S.info.branch) || 'main';
    if (!c || !c.branch || c.branch === here) return null;
    return tag(t('panel.people.onBranch', c.branch), 'info', null, t('panel.people.onBranchTip', c.name || c.clientId, c.branch));
  }
  function personRow(c, i) {
    var mine = c.clientId === i.clientId;
    var nm = c.name || c.clientId;
    var sel = plain(c.selection).length;
    var doing;
    if (c.editing) doing = h('span', null, t('panel.people.editing'), ' ', h('span', { class: 'mono', text: niceId(c.editing) }));
    else if (sel) doing = h('span', { text: tn('panel.people.selecting', sel) });
    else doing = h('span', { class: 'muted', text: t('panel.people.idle') });
    var action = null;
    if (!mine) {
      var gm = h('span', { class: 'rowmsg', role: 'status' });
      var gb = btn(t('panel.people.goto'), 'sm', 'call:camera.goto', function () {
        run('camera.goto', { clientId: c.clientId }, { btn: gb, msg: gm, busy: t('panel.people.going'), ok: t('panel.people.went', nm), noRefresh: true });
      }, { title: t('panel.people.gotoHint', nm) });
      action = h('div', { class: 'acts' }, gm, gb);
    }
    return h('div', { class: 'person' }, av(nm, c.color, 'lg'),
      h('div', { class: 'who-col' },
        h('span', { class: 'nm' }, who(nm, c.color), mine ? tag(t('panel.you'), 'you') : null, c.role ? tag(c.role, '', null, roleTip(c.role)) : null, elsewhereTag(c)),
        h('span', { class: 'doing' }, doing)),
      action);
  }
  function drawNow(root, d) {
    var i = S.info || {};
    var on = !!i.connected, ins = inSession();
    if (i.eden === false) root.appendChild(h('p', { class: 'banner info', text: t('panel.eden.banner') }));
    if (!on) {
      root.appendChild(serverDownState());
      root.appendChild(h('div', { class: 'g12 after' }, diagSheet()));
      return;
    }
    if (!ins) {
      root.appendChild(emptyState('info', t('panel.now.nosession.title'), t('panel.now.nosession.body'), null,
        [{ label: t('panel.empty.session.cta'), primary: true, go: 'sessions' }]));
      root.appendChild(h('div', { class: 'g12 after' }, missingBanner(), diagSheet()));
      return;
    }
    var rows = peerRows(d && d.status);
    var hd = (d && d.hist) || {};
    var snaps = plain(d && d.git && d.git.snapshots);
    var lastSnap = null;
    snaps.forEach(function (s) { if (!lastSnap || Number(s.revision) > Number(lastSnap.revision)) lastSnap = s; });
    var snapText = lastSnap ? t('panel.now.lastSnap', lastSnap.label || ('#' + lastSnap.revision), ago(lastSnap.createdAt)) : t('panel.now.noSnap');
    var lmsg = msgLine('now-leave');
    var lb = null;
    var menu = overflow('now', t('panel.now.more'), [{ label: t('panel.leave') + '...', act: 'confirm:lobby.leave', danger: true, run: function () { leaveSession(lb, lmsg); } }]);
    var strip = h('section', { class: 'sheet c12 strip nowbar', 'data-state': 'ok' },
      tag(i.branch || 'main', 'info'), tag('#' + (i.revision || 0)), h('span', { class: 'muted', text: snapText }), h('span', { class: 'sp' }),
      rows.length > 1 ? inviteBlock(false) : null, menu);
    var alone = rows.length <= 1;
    var people = h('div', { class: 'people' });
    rows.forEach(function (c) { people.appendChild(personRow(c, i)); });
    if (!rows.length) people.appendChild(h('p', { class: 'empty', text: t('panel.peers.none') }));
    var peopleCard = sheet(t('panel.people.title'), { cls: 'c6', aux: rows.length ? tag(String(rows.length)) : null }, people,
      alone ? h('div', { class: 'alone' }, h('p', { class: 'muted', text: t('panel.now.alone') }), inviteBlock(true)) : null);
    var entries = plain(hd.entries).slice(0, 5);
    var ul = h('ul', { class: 'feed', id: 'now-feed' });
    if (hd.error) ul.appendChild(h('li', { class: 'empty', text: errText(hd.error) }));
    else if (!entries.length) ul.appendChild(h('li', { class: 'empty', text: hd.total > 0 ? t('panel.now.olderOnly', hd.total) : t('panel.hist.empty') }));
    entries.forEach(function (e) { ul.appendChild(histRow(e, null, false, true)); });
    var recent = sheet(t('panel.now.recent'), { cls: 'c6', aux: hd.total ? tag(tn('panel.plural.ops', hd.total)) : null }, ul,
      h('div', { class: 'row', style: 'margin-top:.5rem' }, btn(t('panel.now.seeAll'), 'sm', 'go:git', function () { go('git'); })));
    root.appendChild(h('div', { class: 'g12 now' }, missingBanner(), strip, peopleCard, recent, diagSheet()));
    root.appendChild(lmsg);
    setSub(sessionSub(i.revision || 0, rows.length));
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
    if (!i.missionChanged) S.f.mcDismissed = false;
    var jcode = field('jcode', { maxlength: 32, placeholder: t('panel.sessions.codePh') });
    var jpass = field('jpass', { type: 'password', maxlength: 128 });
    var jmsg = msgLine();
    var joinBtn = btn(t('panel.sessions.join'), 'primary', 'call:lobby.join', function () {
      var code = jcode.value.trim();
      if (!code) { jmsg.className = 'msg err'; jmsg.textContent = t('panel.sessions.needCode'); return; }
      run('lobby.join', { code: code, password: jpass.value }, { btn: joinBtn, msg: jmsg, busy: t('panel.sessions.joining'), ok: t('panel.sessions.requested'), noRefresh: true, onOk: function (r, rid) { awaitServer(jmsg, joinBtn, t('panel.sessions.requested'), rid); } });
    });
    onEnter(jcode, joinBtn); onEnter(jpass, joinBtn);
    var joinCard = sheet(t('panel.sessions.joinTitle'), { cls: 'c5' },
      label(t('panel.sessions.code'), 'f-jcode'), jcode,
      label(t('panel.sessions.password'), 'f-jpass'), jpass, jmsg,
      h('div', { class: 'row', style: 'margin-top:1rem' }, joinBtn));

    var title = field('htitle', { maxlength: 48, placeholder: t('panel.sessions.hostTitlePh') });
    var hpass = field('hpass', { type: 'password', maxlength: 128 });
    var hAdvOpen = !!S.f.hostAdv;
    var codeBox = h('div');
    var showHosted = function (code, url) {
      codeBox.replaceChildren();
      if (code) codeBox.appendChild(h('p', { class: 'msg ok' }, t('panel.sessions.created'), ' ', h('b', { class: 'mono', text: code })));
      if (url) codeBox.appendChild(h('p', { class: 'msg' }, t('panel.sessions.serverAddr'), ' ', h('b', { class: 'mono', text: url })));
    };
    if (S.lastCode) showHosted(S.lastCode, (S.info && S.info.serverUrl) || '');
    var hmsg = msgLine();
    /* Start the server bundled in @EEM\bin on this PC, then make it the server this Eden talks to.
       Shared by "Start a server on this PC" and Host: hosting never asks the player to run a server
       by hand first. */
    var startLocal = function (msgEl) {
      var waitLocal = function (tries) {
        return B.call('server.local', [{ op: 'status' }]).then(function (sr) {
          var d = sr && sr.data ? sr.data : {};
          if (sr && sr.ok && d.state === 'running' && d.url) return d.url;
          if (tries <= 0) throw new Error(t('panel.sessions.hostNoServer'));
          return new Promise(function (res) { setTimeout(res, 700); }).then(function () { return waitLocal(tries - 1); });
        });
      };
      var connectUrl = function (url) {
        return B.call('server.set', [{ url: url }]).then(function () { return B.call('connect', []); }).then(function () {
          var waitConn = function (tries) {
            return B.call('info', []).then(function (ir) {
              var ii = ir && ir.data ? ir.data : (ir || {});
              if (ii.connected) { S.info = ii; return url; }
              if (tries <= 0) throw new Error(t('panel.sessions.hostNoServer'));
              return new Promise(function (res) { setTimeout(res, 500); }).then(function () { return waitConn(tries - 1); });
            });
          };
          return waitConn(20);
        });
      };
      var tryKnown = function (ports, i) {
        if (i >= ports.length) return Promise.reject(new Error('no-known'));
        var url = 'ws://127.0.0.1:' + ports[i];
        setMsg(msgEl, 'busy', t('panel.sessions.serverConnecting'));
        return connectUrl(url).catch(function () { return tryKnown(ports, i + 1); });
      };
      var tryStart = function (port) {
        return B.call('server.local', [{ op: 'start', port: port }]).then(function (r) {
          if (r && r.ok !== false) return waitLocal(20);
          var err = r && (r.error || r.code || '');
          if (err === 'port-in-use' && port === 8090) {
            setMsg(msgEl, 'busy', t('panel.sessions.hostStartingServer') + ' (8091)');
            return tryStart(8091);
          }
          throw new Error(failText(r));
        });
      };
      setMsg(msgEl, 'busy', t('panel.sessions.serverConnecting'));
      // Prefer an already-running server (desktop app or previous local server) before starting a new one.
      return tryKnown([8090, 8091], 0).catch(function () {
        setMsg(msgEl, 'busy', t('panel.sessions.hostStartingServer'));
        return tryStart(8090).then(function (url) { return connectUrl(url); });
      }).then(function (url) {
        setMsg(msgEl, 'ok', t('panel.sessions.localServerReady'));
        return url;
      });
    };
    var ensureServer = function (msgEl, btnEl) {
      var info = S.info || {};
      if (info.connected) return Promise.resolve(info.serverUrl || '');
      if (btnEl) { btnEl.disabled = true; btnEl.setAttribute('aria-busy', 'true'); }
      return startLocal(msgEl).then(function (url) {
        if (btnEl) { btnEl.disabled = false; btnEl.removeAttribute('aria-busy'); }
        return url;
      }, function (e) {
        if (btnEl) { btnEl.disabled = false; btnEl.removeAttribute('aria-busy'); }
        throw e;
      });
    };
    /* Server choice, like the app: pick This PC or an address, see/copy the active URL. */
    var srvNow = i.url || '';
    var smsg = msgLine('srv-msg');
    var srvMode = S.f.srvMode || (srvNow && !/^ws:\/\/127\.0\.0\.1[:/]/i.test(srvNow) ? 'addr' : 'pc');
    var shareUrl = S.f.srvShare || '';
    var copyBtn = function (url) {
      return btn(t('panel.sessions.copyUrl'), 'sm ghost', 'call:copy', function (ev) {
        var v = String(url || srvNow || srvIn.value || '').trim();
        if (!v) return;
        act('copy', [v, trusted(ev)], t('panel.copied'));
      }, { title: t('panel.sessions.copyUrlHint') });
    };
    var srvIn = field('srvaddr', { maxlength: 200, placeholder: 'ws://127.0.0.1:8090', value: srvNow });
    var srvUse = btn(t('panel.sessions.serverUse'), 'primary', 'call:server.set', function () {
      var u = String(srvIn.value || '').trim();
      S.f.srvMode = 'addr';
      if (!u) {
        run('server.set', { url: '' }, {
          btn: srvUse, msg: smsg, busy: t('panel.sessions.serverConnecting'),
          ok: function (r) { return t('panel.sessions.serverSet', (r && r.data && r.data.url) || 'ws://127.0.0.1:8090'); }
        });
        return;
      }
      run('server.set', { url: u }, {
        btn: srvUse, msg: smsg, busy: t('panel.sessions.serverConnecting'),
        ok: function (r) { return t('panel.sessions.serverSet', (r && r.data && r.data.url) || u || 'ws://127.0.0.1:8090'); },
        onOk: function () { act('connect', [], t('panel.sessions.hostConnecting')); }
      });
    });
    onEnter(srvIn, srvUse);
    var srvLocal = btn(t('panel.sessions.localServer'), srvMode === 'pc' ? 'primary' : '', 'call:server.local', function () {
      S.f.srvMode = 'pc';
      srvLocal.disabled = true;
      startLocal(smsg).then(function (url) {
        srvLocal.disabled = false;
        S.f.srvShare = '';
        // Fetch LAN share addresses so the user can copy a URL for other players.
        B.call('server.local', [{ op: 'status' }]).then(function (sr) {
          var d = sr && sr.data ? sr.data : {};
          if (d.share && d.share.length) { S.f.srvShare = d.share[0]; }
          setMsg(smsg, 'ok', t('panel.sessions.localServerReady'));
          toast(t('panel.sessions.localServerReady'), 'ok');
          settle();
        }, function () {
          setMsg(smsg, 'ok', t('panel.sessions.localServerReady'));
          toast(t('panel.sessions.localServerReady'), 'ok');
          settle();
        });
      }, function (e) {
        srvLocal.disabled = false;
        setMsg(smsg, 'err', errText(e));
        toast(errText(e), 'err');
      });
    });
    var srvDisconnect = !i.connected ? null : btn(t('panel.disconnect'), 'danger sm', 'call:disconnect', function () {
      act('disconnect', [], t('panel.sessions.disconnecting'));
    });
    var modeBtn = function (id, label, mode) {
      return btn(label, srvMode === mode ? 'primary sm' : 'sm ghost', 'local:srv-mode-' + mode, function () { S.f.srvMode = mode; repaint(); });
    };
    var pcBody = h('div', { class: 'srv-mode' },
      h('p', { class: 'msg' }, t('panel.sessions.serverPcHint')),
      h('div', { class: 'row' }, srvLocal, srvDisconnect,
        ins ? null : btn(t('panel.sessions.rejoin'), 'sm ghost', 'call:rejoin', function () { act('rejoin', []); }, { title: t('panel.sessions.rejoinHint') })),
      shareUrl ? h('div', { class: 'row share-row' }, h('span', { class: 'cap muted', text: t('panel.sessions.shareUrl') }), h('code', { class: 'mono', text: shareUrl }), copyBtn(shareUrl)) : null);
    var addrBody = h('div', { class: 'srv-mode' },
      h('p', { class: 'msg' }, t('panel.sessions.serverAddrHint')),
      h('div', { class: 'row' }, srvIn, srvUse),
      h('div', { class: 'row' }, copyBtn(srvNow), srvDisconnect));
    var activeLine = i.connected
      ? h('div', { class: 'row', style: 'margin:.4rem 0' }, h('span', { class: 'cap muted', text: t('panel.sessions.serverConnected', srvNow) }), copyBtn(srvNow))
      : h('p', { class: 'msg warn', text: t('panel.sessions.offlineBody') });
    var srvCard = sheet(t('panel.sessions.serverTitle'), { cls: 'c12', state: i.connected ? 'ok' : 'warn' },
      activeLine,
      h('div', { class: 'row', style: 'margin:.5rem 0' }, modeBtn('srv-pc', t('panel.sessions.serverModePc'), 'pc'), modeBtn('srv-addr', t('panel.sessions.serverModeAddr'), 'addr')),
      srvMode === 'pc' ? pcBody : addrBody,
      smsg);

    var hostBtn = btn(t('panel.sessions.host'), 'primary', 'call:lobby.create', function () {
      var mp = 8;
      var doCreate = function (serverUrl) {
        run('lobby.create', { title: title.value.trim(), visibility: 'private', password: hpass.value, maxPlayers: mp },
          { btn: hostBtn, msg: hmsg, busy: t('panel.sessions.hosting'), ok: t('panel.sessions.hostSent'), noRefresh: true,
            onOk: function (r, rid) { S.lastServerUrl = serverUrl || (S.info && S.info.serverUrl) || ''; awaitServer(hmsg, hostBtn, t('panel.sessions.hostSent'), rid); } });
      };
      ensureServer(hmsg, hostBtn).then(function (url) {
        doCreate(url);
      }, function (e) {
        setMsg(hmsg, 'err', errText(e));
        toast(errText(e), 'err');
      });
    });
    var advToggle = btn(t(hAdvOpen ? 'panel.sessions.hideOptions' : 'panel.sessions.moreOptions'), 'sm ghost-ink', 'local:host-adv', function () { S.f.hostAdv = !S.f.hostAdv; repaint(); }, { 'aria-expanded': String(hAdvOpen) });
    var adv = null;
    if (hAdvOpen) {
      adv = h('div', { class: 'host-adv' },
        h('p', { class: 'msg' }, t('panel.sessions.hostAdvancedHint')),
        label(t('panel.sessions.password'), 'f-hpass'), hpass);
    }
    onEnter(title, hostBtn);
    var hostCard = sheet(t('panel.sessions.hostTitle'), { cls: 'c7', aux: advToggle },
      h('p', { class: 'msg' }, t('panel.sessions.hostSimpleHint', i.world || '?')),
      label(t('panel.sessions.hostTitleLabel'), 'f-htitle'), title,
      adv, codeBox, hmsg,
      h('div', { class: 'row', style: 'margin-top:1rem' }, hostBtn));

    var here = null;
    var swBtn = null;
    if (ins) {
      var lmsg = msgLine('sess-leave');
      var lb = btn(t('panel.leave'), 'danger', 'confirm:lobby.leave', function () { leaveSession(lb, lmsg); });
      var mcBanner = null;
      if (i.missionChanged && !S.f.mcDismissed) {
        var mcMsg = h('p', { class: 'msg warn' }, t('panel.sessions.missionChanged'));
        var mcRehost = btn(t('panel.sessions.missionChangedRehost'), 'primary', 'local:sess.rehostMission', function () {
          confirmDlg(t('panel.sessions.missionChangedRehost'), t('panel.sessions.missionChanged'), t('panel.leave')).then(function (ok) {
            if (!ok) return;
            act('lobby.leave', [], t('panel.leaving')).then(function (r) {
              if (r && r.ok === false) return;
              run('lobby.create', { title: t('panel.sessions.hostTitle') + ' - ' + (i.world || '?'), visibility: 'private', maxPlayers: 8 }, { msg: mcMsg, busy: t('panel.sessions.hosting'), ok: t('panel.sessions.created') });
            });
          });
        });
        var mcDismiss = btn(t('panel.sessions.missionChangedDismiss'), 'ghost', 'local:sess.mcDismiss', function () { S.f.mcDismissed = true; repaint(); });
        mcBanner = h('div', { class: 'strip warn', style: 'width:100%;margin-top:.5rem' }, mcMsg, h('div', { class: 'row' }, mcRehost, mcDismiss));
      }
      here = sheet(t('panel.sessions.current'), { cls: 'c12 strip', state: 'ok' },
        tag(i.sessionId, 'ok', 'ring'), tag(t('panel.status.branch') + ' ' + (i.branch || 'main')), tag('#' + (i.revision || 0)),
        h('span', { class: 'sp' }), inviteBlock(false), lb, lmsg, mcBanner);
      var swOpen = !!S.f.switchSess;
      swBtn = btn(t(swOpen ? 'panel.sessions.switchHide' : 'panel.sessions.switch'), 'sm ghost', 'local:sess-switch', function () { S.f.switchSess = !S.f.switchSess; repaint(); }, { 'aria-expanded': String(swOpen) });
    }

    var listBox = h('div', null, loading());
    var lobbies = null;
    var search = h('input', { class: 'in', id: 'f-search', placeholder: t('panel.sessions.search'), 'aria-label': t('panel.sessions.search'), 'data-search': '', value: S.filter, oninput: function () { S.filter = search.value; drawList(); } });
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
          var jb = btn(t('panel.sessions.join'), 'sm', 'call:lobby.join', function () {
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
    /* in a session: only "your session" and invite; browsing, joining and hosting hide behind "Switch session" */
    var more = !ins || S.f.switchSess;
    root.appendChild(h('div', { class: 'g12' }, here, swBtn ? h('div', { class: 'c12 row' }, swBtn) : null,
      more ? srvCard : null,
      (more && i.connected) ? listCard : null, (more && i.connected) ? joinCard : null, more ? hostCard : null, (ins || !i.connected) ? null : savesSheet(true)));
    var patch = function (data) {
      lobbies = (data && (data.lobbies || data.sessions)) || [];
      if (i.connected) drawList();
      else { listBox.replaceChildren(); }
    };
    return { patch: patch };
  }

  /* git (branches): merge helpers */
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
    var sqmBtn = btn(t('panel.save.sqm'), '', 'call:save.sqm', function () {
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
            h('td', { class: 'num', text: '#' + (b.revision || 0) }),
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

  /** Look the entity up: the input is validated here, the server validates again. */
  function lookupEntity(id, msg, input) {
    id = String(id || '').trim();
    var say = function (text) { msg.className = 'msg err'; msg.textContent = text; };
    if (!id) return say(t('panel.hist.needId'));
    if (!ENT_RE.test(id)) return say(t('panel.hist.badId'));
    if (input && input.blur) input.blur();
    msg.className = 'msg busy'; msg.textContent = t('panel.loading');
    S.f.hEntity = id; S.f.hent = id; S.f.hObj = true;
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

  /* ---- versions: ONE timeline (changes + snapshots), branches, merge, safety copies ---- */
  var HKINDS = ['all', 'create', 'move', 'edit', 'delete', 'snap', 'other'];
  var HKIND_KEY = { all: 'panel.hist.kind.all', create: 'panel.hist.kind.create', move: 'panel.hist.kind.move', edit: 'panel.hist.kind.edit', delete: 'panel.hist.kind.delete', snap: 'panel.hist.kind.snap', other: 'panel.hist.kind.other' };
  var ENT_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
  function kindGroup(k) { return k === 'create' || k === 'move' || k === 'edit' || k === 'delete' ? k : 'other'; }
  var HLIMIT_STEP = 60, HLIMIT_MAX = 200;   // fn_panelCall caps a query at 200
  function histParams(withEntity) {
    var p = { sessionId: sid(), limit: S.f.hLimit || HLIMIT_STEP };
    if (S.f.hBranch) p.branch = S.f.hBranch;
    if (withEntity && S.f.hEntity) p.entityId = S.f.hEntity;
    return p;
  }
  /** The server without History answers the feed: same rows, no kinds and no author list. */
  function fromFeed(a) {
    var list = plain(a && a.entries);
    return { sessionId: a && a.sessionId, revision: a && a.revision, branches: [], branch: 'main', total: (a && a.total) || list.length, window: list.length, entries: list, authors: [], entity: null };
  }
  /** One query, one answer. A failure of the object lookup alone must not blank the timeline,
      and a server without the view (or a branch deleted meanwhile) falls back instead of sticking.
      Resolves {hist, entityErr, feed}. */
  function histFetch(p, loud) {
    var done = function (d, entityErr) {
      learnColors(plain(d && d.authors).map(function (a) { return { name: a.name, color: a.color }; }));
      noteClasses(d && d.entries);
      if (!p.branch) ingestActivity(d);
      return { hist: d, entityErr: entityErr || '', feed: false };
    };
    return B.query('history', p).then(function (d) { return done(d, ''); }, function (e) {
      var m = String((e && e.message) || '');
      if (m === 'unknown-branch' && S.f.hBranch) { S.f.hBranch = ''; toast(t('panel.hist.noBranch'), 'err'); return histFetch(histParams(true), loud); }
      if (m === 'bad-request' && p.entityId) {
        var q = {};
        Object.keys(p).forEach(function (k) { if (k !== 'entityId') q[k] = p[k]; });
        return B.query('history', q).then(function (d) { return done(d, errText(e)); });
      }
      if (m === 'bad-view') {
        if (loud && !S.oldWarned) { S.oldWarned = true; toast(t('panel.hist.oldServer'), 'err'); }
        return B.query('activity', { sessionId: p.sessionId, limit: p.limit }).then(function (a) {
          learnColors(a && a.presence); noteClasses(a && a.entries); ingestActivity(a);
          return { hist: fromFeed(a), entityErr: '', feed: true };
        });
      }
      throw e;
    });
  }
  /** The text of a change with the object named by its class when the page knows it. */
  function niceText(e) {
    var s = String(e.text || '').replace(/^(created\s+\S+)\s+ent_[0-9a-zA-Z]+/, '$1');
    return s.split(/(ent_[0-9a-zA-Z]+)/).map(function (p) {
      if (!/^ent_/.test(p)) return p;
      return h('span', { class: 'mono', title: p, text: niceId(p) });
    });
  }
  function focusEntity(id) {
    run('entity.focus', { entityId: id }, { noRefresh: true, ok: t('panel.row.focused', niceId(id)) });
  }
  /** One change. A click selects and focuses the object in Eden; a conflict opens the diff. */
  function histRow(e, fresh, branchToo, compact) {
    var c = hexOf(e.color || colorOf(e.author));
    var conflict = !!e.conflict;
    var go2 = null;
    if (conflict) go2 = function () { if (S.view !== 'git') go('git'); doDiff(Math.max(0, Number(e.revision) - 1)); };
    else if (e.entityId) go2 = function () { focusEntity(e.entityId); };
    var li = h('li', { class: 'hrow' + (go2 ? ' act' : ''), style: c ? '--pc:' + c : null, title: (go2 ? t(conflict ? 'panel.row.diffTip' : 'panel.row.focusTip') + ' - ' : '') + (e.type || '') + ' ' + (e.entityId || ''),
      role: go2 ? 'button' : null, tabindex: go2 ? '0' : null, 'data-act': go2 ? (conflict ? 'call:snapshot.diff' : 'call:entity.focus') : null },
      h('span', { class: 'rev', text: '#' + e.revision }),
      h('span', { class: 'what' }, av(e.author || '?', c, 'sm'), who(e.author || '?', c), h('span', null, niceText(e)),
        compact ? null : tag(t(HKIND_KEY[kindGroup(e.kind)]), 'info'),
        branchToo ? tag(e.branch || 'main', 'info') : null,
        conflict ? tag(t('panel.activity.conflict'), 'err', 'warn') : null),
      h('span', { class: 'when', text: ago(e.at) }));
    if (go2) {
      li.addEventListener('click', go2);
      li.addEventListener('keydown', function (ev) { if (ev && (ev.key === 'Enter' || ev.key === ' ')) { if (ev.preventDefault) ev.preventDefault(); go2(); } });
    }
    return flash(li, fresh && fresh(e.revision));
  }
  function loadVersions() {
    if (!inSession()) return null;
    var gt = B.query('git', { sessionId: sid() });
    var st = B.query('status', { sessionId: sid() }).then(function (s) { S.status = s; learnColors(s && s.clients); return s; }, function () { return null; });
    var old = S.data.git;
    /* Live off: the timeline keeps what it has; branches and snapshots still refresh */
    var hs = (S.live === false && old && old.hist) ? Promise.resolve({ hist: old.hist, entityErr: old.entityErr || '', feed: !!old.feed }) : histFetch(histParams(true), true);
    return Promise.all([gt, st, hs]).then(function (r) { return { git: r[0], hist: r[2].hist, entityErr: r[2].entityErr, feed: r[2].feed }; });
  }
  function switchTo(name, ctx) {
    confirmDlg(t('panel.git.switchTitle', name), t('panel.git.switchBody', name), t('panel.git.switch')).then(function (ok) {
      if (!ok) return;
      expect({ key: 'switch', msg: ctx.vmsg, busy: t('panel.git.switching', name), okText: t('panel.git.switchedOk', name),
        match: function (m) { return m.kind === 'branch.state' && m.switched === true && m.branch === name; } });
      run('branch.switch', { name: name }, { pending: 'switch', noRefresh: true });
    });
  }
  function deleteBranch(name, ctx) {
    var n = Math.max(1, peerRows(S.status).length);
    confirmDlg(t('panel.git.deleteTitle', name), t('panel.git.deleteBody', name, tn('panel.plural.players', n)), t('panel.git.delete')).then(function (ok) {
      if (!ok) return;
      expect({ key: 'delete', msg: ctx.vmsg, busy: t('panel.git.deleting', name), okText: t('panel.git.deleted', name),
        match: function (m) { return m.kind === 'branch.deleted' && m.branch === name; } });
      run('branch.delete', { name: name }, { pending: 'delete', noRefresh: true });
    });
  }
  /** Go back to a version. The dialog names the version, the people and the copy, and says what is replaced. */
  function restoreSnap(s, ctx) {
    var n = Math.max(1, peerRows(S.status).length);
    var br = (S.info && S.info.branch) || 'main';
    var nm = s.label || ('#' + s.revision);
    confirmDlg(t('panel.git.restoreTitle', nm), t('panel.git.restoreBody', nm, s.revision, tn('panel.plural.players', n), br), t('panel.git.restore')).then(function (ok) {
      if (!ok) return;
      expect({ key: 'restore', msg: ctx.vmsg, busy: t('panel.git.restoring'), okText: t('panel.git.restoredOk', nm),
        match: function (m) { return m.kind === 'snapshot.restored' && Number(m.revision) === Number(s.revision); } });
      run('snapshot.restore', { rev: s.revision }, { pending: 'restore', noRefresh: true });
    });
  }
  /** A version is a pinned marker in the timeline. Its one obvious action is Restore; "What changed" is the quiet one. */
  function snapRow(s, ctx, prevRev) {
    var by = s.by || s.author || s.name || '';
    var since = Math.max(0, (Number(s.revision) || 0) - (Number(prevRev) || 0));
    var diffB = btn(t('panel.snap.diff'), 'sm ghost-ink', 'call:snapshot.diff', function () { doDiff(s.revision); }, { title: t('panel.snap.diffTip') });
    var restoreB = btn(t('panel.git.restore'), 'sm', 'confirm:snapshot.restore', function () { restoreSnap(s, ctx); }, { title: t('panel.v.restoreTip', s.label || ('#' + s.revision)) });
    if (ctx.ro) { restoreB.disabled = true; restoreB.setAttribute('title', t('panel.viewer.why')); }
    return flash(h('li', { class: 'hrow snapm' + (S.diff && S.diff.rev === s.revision ? ' here' : ''), title: t('panel.v.digestTip', String(s.digest || '').slice(0, 12)) },
      h('span', { class: 'rev', text: '#' + s.revision }),
      h('span', { class: 'what' }, icon('pin'), tag(t('panel.v.version'), 'ok'), h('b', { text: s.label || '-' }), tag(s.branch || ctx.branch, 'info'),
        by ? [av(by, colorOf(by), 'sm'), who(by, colorOf(by))] : null,
        h('span', { class: 'subline', text: prevRev === undefined ? t('panel.v.sinceStart', tn('panel.plural.changes', since)) : t('panel.v.sincePrev', tn('panel.plural.changes', since)) })),
      h('span', { class: 'when', text: ago(s.createdAt) }),
      h('span', { class: 'racts' }, diffB, restoreB)), ctx.fresh(s.revision));
  }
  function toggleBtn(id, label, key, extra) {
    var on = S.f.vPanel === key;
    return h('button', { type: 'button', class: 'btn sm ghost-ink tg', 'data-act': 'local:' + id, 'aria-pressed': String(on), 'aria-expanded': String(on), text: label,
      onclick: function () { S.f.vPanel = on ? '' : key; repaint(); } });
  }
  /** A task card: a title and one sentence of what it does, opening its drawer. */
  function taskBtn(id, title, desc, key) {
    var on = S.f.vPanel === key;
    return h('button', { type: 'button', class: 'task' + (on ? ' on' : ''), 'data-act': 'local:' + id, 'aria-pressed': String(on), 'aria-expanded': String(on),
      onclick: function () { S.f.vPanel = on ? '' : key; repaint(); } },
      h('b', { text: title }), h('span', { text: desc }));
  }
  function drawVersions(root, d, fresh) {
    var i = S.info || {};
    var cur = i.branch || 'main';
    var g = (d && d.git) || {};
    var hd = (d && d.hist) || {};
    var ro = isViewer();
    var gate = function (b) { if (ro) { b.disabled = true; b.setAttribute('title', t('panel.viewer.why')); } return b; };
    var branches = plain(g.branches);
    var names = branches.map(function (b) { return b.name; });
    plain(hd.branches).forEach(function (n) { if (names.indexOf(n) < 0) names.push(n); });
    if (names.indexOf(cur) < 0) names.unshift(cur);
    var viewed = hd.branch || cur;
    var byBranch = g.byBranch || {};
    var vmsg = msgLine('vm');
    var ctx = { vmsg: vmsg, ro: ro, branch: viewed, fresh: fresh };
    var snaps = plain(g.snapshots);
    var lastSnap = null;
    snaps.forEach(function (s) { if (!lastSnap || Number(s.revision) > Number(lastSnap.revision)) lastSnap = s; });
    var head = Number(i.revision) || 0;
    var unsaved = lastSnap ? Math.max(0, head - Number(lastSnap.revision)) : head;

    /* ---- where you are, and the one primary action: save a version (sticky) ---- */
    var lab = field('slabel', { maxlength: 64, placeholder: t('panel.snap.labelPh'), 'aria-label': t('panel.snap.saveTitle') });
    var sbtn = btn(t('panel.git.saveSnap'), 'primary', 'call:snapshot.save', function () {
      saveVersion({ label: lab.value, btn: sbtn, msg: vmsg, onOk: function () { S.f.slabel = ''; lab.value = ''; } });
    });
    gate(sbtn);
    onEnter(lab, sbtn);
    var status;
    if (!lastSnap) status = t('panel.v.noneSaved');
    else if (!unsaved) status = t('panel.v.lastSavedClean', lastSnap.label || ('#' + lastSnap.revision), ago(lastSnap.createdAt));
    else status = t('panel.v.lastSaved', lastSnap.label || ('#' + lastSnap.revision), ago(lastSnap.createdAt), tn('panel.plural.changes', unsaved));
    var bar = h('div', { class: 'abar' },
      h('div', { class: 'where' },
        h('span', { class: 'k', text: t('panel.v.where') }), h('b', { class: 'cname', text: cur }), cur === 'main' ? tag(t('panel.v.original'), 'info') : null,
        h('span', { class: 'sline', text: status })),
      h('div', { class: 'group' }, lab, sbtn));

    /* ---- the people who work on another copy right now (everybody stays visible) ---- */
    var elsewhere = peerRows(S.status).filter(function (p) { return p.branch && p.branch !== cur && p.clientId !== i.clientId; });
    if (!elsewhere.length) {
      /* the git view lists who is where even before the status query has answered */
      var memb = plain(g.members).filter(function (m) { return m.branch && m.branch !== cur && m.clientId !== i.clientId; });
      elsewhere = memb;
    }
    var others = elsewhere.length
      ? h('div', { class: 'elsewhere', id: 'elsewhere' }, h('span', { class: 'k', text: t('panel.v.elsewhere') }),
          elsewhere.map(function (p) {
            var nm = p.name || p.clientId;
            return h('span', { class: 'tag info', title: t('panel.people.onBranchTip', nm, p.branch) }, av(nm, p.color || colorOf(nm), 'sm'), nm + ' · ' + p.branch);
          }))
      : null;

    /* ---- the three things you can do besides saving ---- */
    var tasks = h('div', { class: 'tasks' },
      taskBtn('v-branches', t('panel.v.t.idea'), t('panel.v.t.ideaD'), 'branches'),
      taskBtn('v-merge', t('panel.v.t.back'), t('panel.v.t.backD'), 'merge'),
      taskBtn('v-saves', t('panel.v.safety'), t('panel.v.t.safetyD'), 'saves'));

    /* ---- drawers: one open at a time ---- */
    var drawer = null;
    if (S.f.vPanel === 'branches') {
      var bt = h('tbody');
      branches.forEach(function (b) {
        var here = b.name === cur;
        var hereNames = plain(byBranch[b.name]);
        var crowd = hereNames.length
          ? h('span', { class: 'tag info', title: hereNames.join(', '), style: 'margin-left:.55rem' }, hereNames.slice(0, 4).map(function (n) { return av(n, colorOf(n), 'sm'); }), hereNames.length + ' ' + t('panel.git.here'))
          : null;
        var acts;
        if (here) acts = h('span', { class: 'cur' }, icon('tick'), t('panel.git.current'));
        else {
          var sw = gate(btn(t('panel.git.switch'), 'sm', 'confirm:branch.switch', function () { switchTo(b.name, ctx); }));
          acts = h('div', { class: 'acts' }, sw, b.name === 'main' ? null : overflow('br-' + b.name, t('panel.v.branchMore', b.name), [
            { label: t('panel.git.delete') + '...', act: 'confirm:branch.delete', danger: true, why: ro ? t('panel.viewer.why') : '', run: function () { deleteBranch(b.name, ctx); } }]));
        }
        bt.appendChild(flash(h('tr', { class: here ? 'here' : '' },
          h('td', null, h('b', { text: b.name }), b.name === 'main' ? tag(t('panel.v.original'), 'info') : null, crowd),
          h('td', { class: 'num', text: '#' + b.base }), h('td', { class: 'num', text: '#' + b.head }), h('td', { class: 'num', text: b.commits }),
          h('td', { class: 'act' }, acts)), fresh(b.head)));
      });
      var nb = field('bname', { maxlength: 48, placeholder: t('panel.git.newPh') });
      var from = pick('bfrom', names, cur);
      var cmsg = msgLine();
      var cbtn = btn(t('panel.git.create'), '', 'call:branch.create', function () {
        var n = nb.value.trim();
        if (!/^[A-Za-z0-9._-]{1,48}$/.test(n)) { setMsg(cmsg, 'err', t('panel.git.badName')); return; }
        expect({ key: 'create', btn: cbtn, msg: cmsg, busy: t('panel.git.creating'), okText: t('panel.git.created', n),
          match: function (m) { return m.kind === 'branch.state' && m.created === true && m.branch === n; },
          onOk: function () { S.f.bname = ''; nb.value = ''; } });
        run('branch.create', { name: n, from: from.value }, { btn: cbtn, msg: cmsg, pending: 'create', noRefresh: true });
      });
      gate(cbtn);
      onEnter(nb, cbtn);
      drawer = sheet(t('panel.v.t.idea'), { cls: 'drawer', aux: tag(String(branches.length)) },
        h('p', { class: 'muted', text: t('panel.v.ideaHelp') }),
        h('div', { class: 'two-col even' },
          h('div', null, label(t('panel.git.newName'), 'f-bname'), nb),
          h('div', null, label(t('panel.git.fromLabel'), 'f-bfrom'), from)),
        h('p', { class: 'msg', text: t('panel.git.fromHint') }), cmsg,
        h('div', { class: 'row', style: 'margin:.6rem 0 1rem' }, cbtn),
        h('h3', { text: t('panel.v.copies') }),
        branches.length
          ? h('table', null, cols([null, '5rem', '5rem', '5rem', '15rem']),
              h('thead', null, h('tr', null, h('th', { text: t('panel.git.colName') }), h('th', { class: 'num', text: t('panel.git.colBase') }), h('th', { class: 'num', text: t('panel.git.colHead') }), h('th', { class: 'num', text: t('panel.git.colOps') }), h('th', { class: 'act' }))), bt)
          : h('p', { class: 'empty', text: t('panel.git.noBranch') }));
    } else if (S.f.vPanel === 'merge') {
      var other = names.filter(function (n) { return n !== cur; });
      var mfrom = pick('mfrom', names, other[0] || cur);
      var minto = pick('minto', names, cur);
      var strat = S.f.mstrat || 'fail';
      var shint = h('p', { class: 'msg', text: t(STRAT_HINT[strat]) });
      var sg = seg(STRAT.map(function (x) { return { v: x[0], label: t(x[1]) }; }), strat, function (v) { S.f.mstrat = v; shint.textContent = t(STRAT_HINT[v]); }, 'strat');
      var mmsg = msgLine();
      var mbtn = btn(t('panel.git.merge'), '', 'confirm:branch.merge', function () {
        var a = mfrom.value, b = minto.value, s = S.f.mstrat || 'fail';
        if (!a || !b || a === b) { setMsg(mmsg, 'err', t('panel.git.mergeSame')); return; }
        setMsg(mmsg, '', '');
        confirmDlg(t('panel.git.mergeTitle'), t('panel.git.mergeBody', a, b, t(STRAT_HINT[s])), t('panel.git.merge'), 'plain').then(function (ok) {
          if (!ok) return;
          var mrid = newReqId();
          S.merge = { state: 'run', from: a, into: b, reqId: mrid };
          repaint();
          run('branch.merge', { from: a, into: b, strategy: s }, {
            reqId: mrid,
            noRefresh: false,
            /* SQF only SENT the request: the outcome is branch.merged / branch.mergeFailed, pushed as merge.result. */
            onOk: function (r) {
              var dd = (r && r.data) || {};
              if (dd.requested) {
                pendStart('merge', function () { if (S.merge && S.merge.state === 'run') { S.merge = { state: 'err', data: {}, msg: t('panel.sessions.noReply'), from: a, into: b }; repaint(); } });
                return;
              }
              S.merge = { state: 'ok', data: dd, from: a, into: b }; repaint();
            },
            onFail: function (r) { S.merge = { state: 'err', data: (r && r.data) || {}, msg: failText(r), from: a, into: b }; repaint(); }
          });
        });
      });
      gate(mbtn);
      drawer = sheet(t('panel.git.mergeHead'), { cls: 'drawer' },
        h('p', { class: 'muted', text: t('panel.v.backHelp') }),
        h('div', { class: 'two-col even' },
          h('div', null, label(t('panel.git.mergeFrom'), 'f-mfrom'), mfrom),
          h('div', null, label(t('panel.git.mergeInto'), 'f-minto'), minto)),
        label(t('panel.git.strategy')), sg, shint, mmsg,
        h('div', { class: 'row', style: 'margin-top:1rem' }, mbtn),
        S.merge ? mergeReport(S.merge, S.merge.from || mfrom.value, S.merge.into || minto.value) : null);
    } else if (S.f.vPanel === 'saves') {
      drawer = savesSheet(false);
    }

    /* ---- the timeline: where you are, then versions and changes, newest first ---- */
    var entries = plain(hd.entries);
    var authors = plain(hd.authors);
    var fa = S.f.hAuthor || '';
    var fk = S.f.hKind || 'all';
    var faName = '';
    authors.forEach(function (a) { if (a.clientId === fa) faName = a.name; });
    var items = [];
    if (fk !== 'snap') {
      entries.forEach(function (e) {
        if (fa && e.clientId !== fa) return;
        if (fk !== 'all' && kindGroup(e.kind) !== fk) return;
        items.push({ rev: Number(e.revision) || 0, rank: 0, e: e });
      });
    }
    if (fk === 'all' || fk === 'snap') {
      snaps.forEach(function (s) {
        if (fa && String(s.by || s.author || '') !== faName) return;
        items.push({ rev: Number(s.revision) || 0, rank: 1, s: s });
      });
    }
    items.sort(function (a, b) { return (b.rev - a.rev) || (b.rank - a.rank); });
    var revs = snaps.map(function (s) { return Number(s.revision) || 0; }).sort(function (a, b) { return a - b; });
    var prevOf = function (rev) { var p; revs.forEach(function (x) { if (x < rev) p = x; }); return p; };
    var ul = h('ul', { class: 'feed tl', id: 'hist-list' });
    if (!fa && fk === 'all' && viewed === cur) {
      ul.appendChild(h('li', { class: 'hrow nowm' },
        h('span', { class: 'rev', text: '#' + head }),
        h('span', { class: 'what' }, icon('tick'), h('b', { text: t('panel.v.nowRow') }), h('span', { class: 'subline', text: unsaved ? t('panel.v.nowUnsaved', tn('panel.plural.changes', unsaved)) : t('panel.v.nowClean') })),
        h('span', { class: 'when' })));
    }
    if (!entries.length && !snaps.length) ul.appendChild(h('li', { class: 'empty', text: hd.total > 0 ? t('panel.now.olderOnly', hd.total) : t('panel.hist.empty') }));
    else if (!items.length) ul.appendChild(h('li', { class: 'empty' }, h('span', { class: 'sp', text: t('panel.hist.noMatch') }),
      btn(t('panel.hist.clear'), 'sm', 'local:hist-clear', function () { S.f.hAuthor = ''; S.f.hKind = 'all'; repaint(); })));
    items.forEach(function (it) { ul.appendChild(it.s ? snapRow(it.s, ctx, prevOf(it.rev)) : histRow(it.e, fresh, false, false)); });

    var bsel = h('select', { class: 'in', id: 'f-hbranch', 'aria-label': t('panel.hist.branch') });
    names.forEach(function (n) { bsel.appendChild(h('option', { value: n, text: n })); });
    bsel.value = viewed;
    bsel.addEventListener('change', function () { S.f.hBranch = bsel.value; S.f.hLimit = 0; show(true); });
    var here = plain(byBranch[viewed]);
    var bbar = h('div', { class: 'bbar' }, h('span', { class: 'k', text: t('panel.hist.branch') }), bsel,
      viewed === cur ? h('span', { class: 'cur' }, icon('tick'), t('panel.git.current')) : gate(btn(t('panel.v.switchTo', viewed), 'sm', 'confirm:branch.switch', function () { switchTo(viewed, ctx); })),
      here.length ? h('span', { class: 'tag info', title: here.join(', ') }, here.slice(0, 4).map(function (n) { return av(n, colorOf(n), 'sm'); }), here.length + ' ' + t('panel.git.here')) : null,
      viewed !== cur && viewed !== 'main' ? overflow('vbr', t('panel.v.branchMore', viewed), [{ label: t('panel.git.delete') + '...', act: 'confirm:branch.delete', danger: true, why: ro ? t('panel.viewer.why') : '', run: function () { deleteBranch(viewed, ctx); } }]) : null);
    var kinds = seg(HKINDS.map(function (k) { return { v: k, label: t(HKIND_KEY[k]) }; }), fk, function (v) { S.f.hKind = v; repaint(); }, 'hist-kind');
    var chips = h('div', { class: 'achips' });
    authors.forEach(function (a) {
      var c = hexOf(a.color || colorOf(a.name));
      chips.appendChild(h('button', { type: 'button', class: 'achip', 'data-act': 'local:hist-author', 'aria-pressed': String(fa === a.clientId), style: c ? '--pc:' + c : null, title: t('panel.hist.authorTip', a.name),
        onclick: function () { S.f.hAuthor = fa === a.clientId ? '' : a.clientId; repaint(); } },
        av(a.name, c, 'sm'), h('span', { text: a.name }), h('span', { class: 'n', text: String(a.count) }), h('span', { class: 'when', text: ago(a.lastAt) })));
    });
    var live = btn(S.live === false ? t('panel.v.paused') : t('panel.activity.live'), 'sm ghost-ink livebtn', 'local:live', function () {
      S.live = S.live === false; show(true);
    }, { 'aria-pressed': String(S.live !== false), title: t('panel.v.liveTip') });
    var objOpen = !!S.f.hObj;
    var objBtn = btn(t('panel.hist.object'), 'sm ghost-ink', 'local:hist-obj', function () { S.f.hObj = !S.f.hObj; repaint(); }, { 'aria-expanded': String(objOpen) });
    var more = null;
    var shown = Number(hd.window) || entries.length;
    if (hd.total > shown) {
      var lim = S.f.hLimit || HLIMIT_STEP;
      more = lim < HLIMIT_MAX
        ? h('div', { class: 'row', style: 'margin-top:.7rem' }, btn(t('panel.v.older'), 'sm', 'local:hist-older', function () { S.f.hLimit = Math.min(HLIMIT_MAX, lim + HLIMIT_STEP); show(false); }),
            h('span', { class: 'muted cap', text: t('panel.hist.capped', shown, hd.total) }))
        : h('p', { class: 'muted cap', style: 'margin-top:.6rem', text: t('panel.hist.capped', shown, hd.total) });
    }
    var tl = sheet(t('panel.hist.timeline'), { cls: 'timeline', aux: h('span', { class: 'row' }, objBtn, live) },
      bbar, h('div', { class: 'hbar' }, kinds), authors.length ? chips : null,
      objOpen ? objectSheet(d, hd) : null, vmsg, ul, more);

    var kids = [bar, others, tasks].filter(Boolean);
    if (S.f.what) kids.push(h('div', { class: 'whatis' }, h('p', { text: t('panel.v.whatBody') })));
    if (drawer) kids.push(drawer);
    if (S.diff) {
      kids.push(sheet(t('panel.snap.diffHead'), { cls: 'drawer', aux: btn(t('panel.v.close'), 'sm', 'local:diff-close', function () { S.diff = null; repaint(); }) }, h('div', { id: 'diffbox' }, diffBox(S.diff))));
      if (S.diff.state !== 'run' && !S.diff.seen) { S.scrollTo = '#diffbox'; S.diff.seen = true; }
    }
    kids.push(tl);
    kids.push(h('div', { class: 'row', style: 'justify-content:flex-end' }, btn(t('panel.v.what'), 'sm ghost', 'local:what', function () { S.f.what = !S.f.what; repaint(); }, { 'aria-expanded': String(!!S.f.what) })));
    root.appendChild(h('div', { class: 'ver' }, kids));
    setSub(t('panel.hist.sub', tn('panel.plural.changes', hd.total || 0), viewed));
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
    onEnter(name, apply);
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
    onEnter(srvIn, srvBtn);
    var host = h('div', { class: 'pickhost' });
    root.appendChild(h('div', { class: 'g12' },
      sheet(t('panel.you.identity'), { cls: 'c7' },
        prev,
        meRole() ? h('p', { class: 'msg' }, t('panel.you.role'), ' ', tag(meRole(), '', null, roleTip(meRole()))) : null,
        label(t('panel.you.name'), 'yname'), name,
        h('p', { class: 'msg', text: t('panel.you.nameHint', i.profile || '-') }),
        label(t('panel.you.color')), host,
        h('p', { class: 'msg', text: t('panel.you.help') }), msg,
        h('div', { class: 'row', style: 'margin-top:1rem' }, apply, reset)),
      sheet(t('panel.you.aboutTitle'), { cls: 'c5' }, h('p', { text: t('panel.you.about1') }), h('p', { class: 'muted', text: t('panel.you.about2') })),
      sheet(t('panel.you.liveTitle'), { cls: 'c7' },
        h('p', { class: 'msg', text: t('panel.you.liveHelp') }),
        prefRow('showPeers', t('panel.you.showPeers'), t('panel.you.showPeersHelp')),
        prefRow('toasts', t('panel.you.toasts'), t('panel.you.toastsHelp')),
        (function () {
          var b = null;
          var paint = function () { b.setAttribute('aria-pressed', String(!!S.sound)); b.setAttribute('aria-checked', String(!!S.sound)); b.textContent = S.sound ? t('panel.you.on') : t('panel.you.off'); };
          b = btn('', 'swt', 'local:pref-sound', function () { S.sound = !S.sound; paint(); }, { 'aria-pressed': 'true', role: 'switch', id: 'pref-sound' });
          paint();
          return h('div', { class: 'row', style: 'margin-top:.6rem;align-items:center' }, b, h('span', null, h('strong', { text: t('panel.you.sound') }), h('br'), h('span', { class: 'muted cap', text: t('panel.you.soundHelp') })));
        })(), prefMsg),
      sheet(t('panel.you.sizeTitle'), { cls: 'c5' },
        h('p', { class: 'msg', text: t('panel.you.sizeHelp') }),
        seg([{ v: '1', label: t('panel.you.sizeNormal') }, { v: '1.15', label: t('panel.you.sizeLarge') }, { v: '1.3', label: t('panel.you.sizeXL') }], String(S.sizeAdj),
          function (v) { S.sizeAdj = Number(v) || 1; applyScale(); }, 'size')),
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
    setMissing(m.total);
    var head;
    if (!m.total) head = sheet(t('panel.content.title'), { cls: 'c12', state: 'ok' }, h('p', { class: 'lead2', text: t('panel.content.none') }), h('p', { class: 'muted', text: t('panel.content.noneBody') }));
    else {
      var mods = m.groups.filter(function (g) { return g.mod; }).length;
      head = sheet(t('panel.content.title'), { cls: 'c12', state: 'err' },
        h('p', { class: 'lead2', text: tn('panel.content.summary', m.total) + (mods ? ' ' + tn('panel.content.fromMods', mods) : '') }),
        h('p', { class: 'muted', text: t('panel.content.explain') }));
    }
    var kids = [head];
    var copyText = function (groups) {
      var txt = 'EEM missing content';
      groups.forEach(function (g) { txt += '\n' + (g.mod || t('panel.content.unknownMod')) + ': ' + g.classes.join(', '); });
      return txt.length > 1800 ? txt.slice(0, 1800) : txt;
    };
    m.groups.forEach(function (g) {
      var shown = g.classes.slice(0, 12);
      kids.push(sheet(g.mod || t('panel.content.unknownMod'), { cls: 'c6 mod', aux: tag(tn('panel.plural.objects', g.count), g.mod ? 'err' : '') },
        g.mod ? null : h('p', { class: 'muted cap', text: t('panel.content.unknownModHint') }),
        h('div', { class: 'chips' }, shown.map(function (c) { return h('span', { class: 'chip2 mono', text: c }); }),
          g.classes.length > shown.length ? h('span', { class: 'muted cap', text: '+' + (g.classes.length - shown.length) }) : null),
        h('div', { class: 'row', style: 'margin-top:.6rem' }, btn(t('panel.content.copyMod'), 'sm', 'call:copy', function (ev) { act('copy', [copyText([g]), trusted(ev)], t('panel.copied')); }))));
    });
    kids.push(h('div', { class: 'c12 row' }, btn(t('panel.content.rescan'), '', 'call:content.missing', function () { show(true); }),
      m.total ? btn(t('panel.content.copyAll'), '', 'call:copy', function (ev) { act('copy', [copyText(m.groups), trusted(ev)], t('panel.copied')); }) : null));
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
    /* user help only: the protocol, architecture and compatibility notes are for contributors */
    var docs = DATA.docs.filter(function (d) { return USER_DOCS.indexOf(d.id) >= 0; });
    var same = docs.filter(function (d) { return d.lang === S.lang; });
    var other = docs.filter(function (d) { return d.lang !== S.lang; });
    var known = docs.some(function (d) { return d.id === S.docId; });
    if (!known) S.docId = (same[0] || docs[0] || {}).id || '';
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
    docs.forEach(function (d) { if (d.id === S.docId) doc = d; });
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
        h('h3', { text: t('panel.about.how') }), h('p', { text: t('panel.about.howBody') })),
      h('div', { class: 'stack c5' },
        sheet(t('panel.about.versions'), null, h('table', { class: 'vers' }, h('tbody', null,
          [[v.label.addon, (S.info && S.info.addon) || v.addon], [t('panel.about.server'), srvCell], [t('panel.about.launcher'), v.launcher],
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

  /* ---- the mouse belongs to the panel --------------------------------------------
     Eden's own 3D view sits under this window. The SQF side swallows the clicks (idc 8, the
     display handlers, fn_panelInit); the page does its part here:
       * a double click and a context menu are never passed on to the engine;
       * the wheel scrolls the area under the pointer. When the engine delivers a native
         "wheel" event the page scrolls by itself (wheelNative); when it does not, the SQF
         MouseZChanged handler calls window.EEM_wheel (fn_panelWheel), so the wheel works
         either way and never steps twice;
       * the keyboard scrolls too (PageUp / PageDown / Home / End), and the "more below"
         cue is a button, for a mouse with no wheel. */
  var wheelNative = false;
  var ptr = { x: 0, y: 0 };
  function scrollerAt(x, y) {
    var el = document.elementFromPoint ? document.elementFromPoint(x, y) : null;
    while (el && el !== document.body && el.nodeType === 1) {
      var cs = window.getComputedStyle ? window.getComputedStyle(el) : null;
      var oy = cs && cs.overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) return el;
      el = el.parentNode;
    }
    return $('#content');
  }
  function scrollStep() { return (parseFloat(document.documentElement.style && document.documentElement.style.fontSize) || 16) * 3.2; }
  window.EEM_wheel = function (z) {
    if (wheelNative) return;
    var n = Number(z);
    if (!isFinite(n) || n === 0) return;
    var el = scrollerAt(ptr.x, ptr.y);
    if (el) el.scrollTop += n > 0 ? -scrollStep() : scrollStep();
  };
  function scrollPage(dir) {
    var c = $('#content');
    if (c) c.scrollTop += dir * Math.max(120, c.clientHeight * 0.85);
  }
  function installPointer() {
    document.addEventListener('mousemove', function (e) { ptr.x = e.clientX; ptr.y = e.clientY; });
    document.addEventListener('wheel', function () { wheelNative = true; }, { passive: true });
    document.addEventListener('dblclick', function (e) { if (e.preventDefault) e.preventDefault(); });
    document.addEventListener('contextmenu', function (e) { if (e.preventDefault) e.preventDefault(); });
    document.addEventListener('keydown', function (e) {
      if (inField() || openDlg) return;
      var c = $('#content');
      if (!c) return;
      if (e.key === 'PageDown') { if (e.preventDefault) e.preventDefault(); scrollPage(1); }
      else if (e.key === 'PageUp') { if (e.preventDefault) e.preventDefault(); scrollPage(-1); }
      else if (e.key === 'Home' && !(document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('role') === 'tab')) c.scrollTop = 0;
      else if (e.key === 'End' && !(document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('role') === 'tab')) c.scrollTop = c.scrollHeight;
    });
  }

  /* ---- a small form in a dialog (Host, Join) --------------------------------------
     fields: [{id, label, type, ph, max, value}]; check(values) -> '' or the reason it cannot go on.
     Resolves the values, or null when cancelled (Esc, the backdrop, Cancel). */
  function formDlg(title, hint, fields, okLabel, check, extra) {
    return new Promise(function (resolve) {
      var done = function (v) { openDlg = null; if (veil.parentNode) veil.parentNode.removeChild(veil); resolve(v); };
      openDlg = function () { done(null); };
      var msg = h('p', { class: 'msg', 'aria-live': 'polite' });
      var els = {};
      var kids = [h('h3', { text: title }), hint ? h('p', { text: hint }) : null];
      var ok = btn(okLabel, 'primary', 'local:dlg-ok', function () {
        var vals = {};
        Object.keys(els).forEach(function (k) { vals[k] = els[k].value; });
        var bad = check ? check(vals) : '';
        if (bad) { msg.className = 'msg err'; msg.textContent = bad; return; }
        done(vals);
      });
      fields.forEach(function (f) {
        var el = h('input', { class: 'in', id: 'dlg-' + f.id, type: f.type || 'text', maxlength: f.max || 64, placeholder: f.ph || null, autocomplete: 'off', value: f.value || null });
        els[f.id] = el;
        onEnter(el, ok);
        kids.push(label(f.label, 'dlg-' + f.id), el);
      });
      if (extra) kids.push(extra);
      kids.push(msg, h('div', { class: 'row end', style: 'margin-top:1rem' }, btn(t('panel.confirm.cancel'), '', 'local:dlg-cancel', function () { done(null); }), ok));
      var veil = h('div', { class: 'veil', onclick: function (e) { if (e.target === veil) done(null); } }, h('div', { class: 'dlg', role: 'dialog', 'data-tone': 'plain' }, kids));
      document.body.appendChild(veil);
      var first = Object.keys(els)[0];
      if (first && els[first].focus) els[first].focus();
    });
  }

  /* ---- quick actions: the EEM entries of the Eden menu, one click away on every view ---
     Every button is wired to the same bridge call the menu used (or the same view), so
     nothing here is a second implementation. Mutations are off for a viewer, with the reason. */
  /** Save a version. The label is optional: SQF names an empty one, and its answer says which. */
  function saveVersion(o) {
    var want = String(o.label || '').trim();
    var sp = { key: 'save', btn: o.btn, msg: o.msg, busy: t('panel.snap.saving'), okText: t('panel.snap.savedOk', want), label: want || null,
      match: function (m) { return m.kind === 'snapshot.saved' && sp.label !== null && String(m.label) === sp.label; },
      onOk: o.onOk };
    expect(sp);
    run('snapshot.save', { label: want }, { btn: o.btn, msg: o.msg, pending: 'save', noRefresh: true,
      onOk: function (r) {
        var l = r && r.data && r.data.label;
        if (l != null && expects.save === sp) { sp.label = String(l); sp.okText = t('panel.snap.savedOk', String(l)); }
      } });
  }
  /** Restore the most recent version (of this copy when it has one). The dialog says what will happen. */
  function restoreLatest() {
    B.query('git', { sessionId: sid() }).then(function (g) {
      var cur = (S.info && S.info.branch) || 'main';
      var best = null;
      plain(g && g.snapshots).forEach(function (s) {
        var mine = !s.branch || s.branch === cur;
        var bestMine = best && (!best.branch || best.branch === cur);
        if (!best || (mine && !bestMine) || (mine === bestMine && Number(s.revision) > Number(best.revision))) best = s;
      });
      if (!best) { toast(t('panel.qa.noVersion'), 'err'); return; }
      restoreSnap(best, { vmsg: null });
    }, function (e) { toast(errText(e), 'err'); });
  }
  function hostDialog() {
    var vhint = h('p', { class: 'msg', text: t(S.visibility === 'public' ? 'panel.sessions.publicHint' : 'panel.sessions.privateHint') });
    var vis = seg([{ v: 'public', label: t('panel.sessions.public') }, { v: 'private', label: t('panel.sessions.private') }], S.visibility, function (v) {
      S.visibility = v; vhint.textContent = t(v === 'public' ? 'panel.sessions.publicHint' : 'panel.sessions.privateHint');
    }, 'qvis');
    formDlg(t('panel.sessions.hostTitle'), t('panel.qa.hostBody', (S.info && S.info.world) || '?'),
      [{ id: 'title', label: t('panel.sessions.hostTitleLabel'), ph: t('panel.sessions.hostTitlePh'), max: 48 }], t('panel.sessions.host'), null,
      h('div', null, label(t('panel.sessions.visibility')), vis, vhint)).then(function (v) {
      if (!v) return;
      run('lobby.create', { title: v.title.trim(), visibility: S.visibility, password: '', maxPlayers: 8 },
        { busy: t('panel.sessions.hosting'), ok: t('panel.sessions.hostSent'), noRefresh: true, onOk: function (r, rid) { awaitServer(null, null, t('panel.sessions.hostSent'), rid); } });
    });
  }
  function joinDialog() {
    formDlg(t('panel.sessions.joinTitle'), t('panel.qa.joinBody'),
      [{ id: 'code', label: t('panel.sessions.code'), ph: t('panel.sessions.codePh'), max: 32 }, { id: 'pass', label: t('panel.sessions.password'), type: 'password', max: 128 }],
      t('panel.sessions.join'), function (v) { return v.code.trim() ? '' : t('panel.sessions.needCode'); }).then(function (v) {
      if (!v) return;
      run('lobby.join', { code: v.code.trim(), password: v.pass }, { busy: t('panel.sessions.joining'), ok: t('panel.sessions.requested'), noRefresh: true, onOk: function (r, rid) { awaitServer(null, null, t('panel.sessions.requested'), rid); } });
    });
  }
  function qaBtn(ico, label, act, fn, why) {
    var b = h('button', { class: 'btn sm ghost qa-b', type: 'button', 'data-act': act, onclick: fn }, icon(ico), label);
    if (why) { b.disabled = true; b.setAttribute('title', why); }
    return b;
  }
  var qaSig = '';
  function drawQuick() {
    var box = $('#qa');
    if (!box) return;
    var i = S.info || {};
    var on = !!i.connected, ins = inSession();
    var ro = ins && isViewer();
    var sig = JSON.stringify([S.lang, on, ins, ro, joinCode(), sid(), !!(S.cli && S.cli.open)]);
    if (sig === qaSig) return;
    qaSig = sig;
    box.textContent = '';
    box.setAttribute('aria-label', t('panel.qa.title'));
    var why = ro ? t('panel.viewer.why') : '';
    var items = [];
    if (!on) {
      items.push(qaBtn('plug', t('panel.connect'), 'call:connect', function () { act('connect', [], t('panel.connecting')); }));
    } else if (!ins) {
      items.push(qaBtn('plus', t('panel.qa.host'), 'call:lobby.create', hostDialog));
      items.push(qaBtn('join', t('panel.qa.join'), 'call:lobby.join', joinDialog));
      items.push(qaBtn('list', t('panel.qa.sessions'), 'go:sessions', function () { go('sessions'); }));
    } else {
      items.push(qaBtn('save', t('panel.qa.save'), 'call:snapshot.save', function (ev) { saveVersion({ label: '', btn: ev.currentTarget }); }, why));
      items.push(qaBtn('restore', t('panel.qa.restore'), 'confirm:snapshot.restore', restoreLatest, why));
      items.push(qaBtn('undo', t('panel.qa.undo'), 'call:undo', function () { act('undo', []); }, why));
      items.push(qaBtn('redo', t('panel.qa.redo'), 'call:redo', function () { act('redo', []); }, why));
      items.push(qaBtn('save', t('panel.qa.mission'), 'call:save.sqm', function () {
        run('save.sqm', {}, { noRefresh: true, ok: function (r) { return t('panel.save.sqmOk', (r && r.data && r.data.name) || ''); } });
      }));
      var code = joinCode() || sid();
      if (code) items.push(qaBtn('copy', t('panel.qa.invite'), 'call:copy', function (ev) { act('copy', [code, trusted(ev)], t('panel.copied')); }));
      items.push(qaBtn('list', t('panel.qa.sessions'), 'go:sessions', function () { go('sessions'); }));
    }
    if (on) {
      items.push(qaBtn('close', t('panel.disconnect'), 'confirm:disconnect', function () {
        confirmDlg(t('panel.disconnect.title'), t('panel.disconnect.body'), t('panel.disconnect')).then(function (ok) { if (ok) act('disconnect', [], t('panel.disconnected')); });
      }));
    }
    var cb = qaBtn('term', t('panel.cli.open'), 'local:console', function () { cliToggle(); }, '');
    cb.setAttribute('aria-pressed', String(!!(S.cli && S.cli.open)));
    cb.setAttribute('title', t('panel.cli.openTip'));
    items.push(cb);
    items.forEach(function (b) { box.appendChild(b); });
  }

  /* ---- the command line: the buttons' own commands, typed -----------------------------------
     Parsing, completion and help are launcher/src/ui/components/commands.js, the file the
     launcher's browser console and the terminal program use too. RUNNING a command is a call to
     the bridge, the very call the matching button makes (run / act / the same dialogs), so a
     command can do nothing a button cannot, a destructive one asks the same question, and the
     server decides either way. */
  function cli() {
    if (!S.cli) S.cli = { open: false, hist: [], hi: 0, ctx: { branches: [], versions: [] }, merge: null, trusted: false };
    return S.cli;
  }
  function curBranch() { return (S.info && S.info.branch) || 'main'; }
  /** A password typed on the line must not stay in the log or in the history. */
  function maskSecret(line) { return String(line).replace(/(--password(?:=|\s+))("[^"]*"|'[^']*'|\S+)/gi, '$1***'); }
  function cliLineEl(kind, text) {
    var cls = 'msg';
    if (kind === 'ok' || kind === 'err' || kind === 'busy') cls += ' ' + kind;
    else if (kind) cls += ' cl-' + kind;
    return h('p', { class: cls, text: text });
  }
  /** Add a line to the log; returns it, so a later answer can fill it in (setMsg). */
  function cliAdd(kind, text) {
    var c = cli();
    var el = cliLineEl(kind, text);
    if (c.logEl) {
      c.logEl.appendChild(el);
      while (c.logEl.children.length > 200) c.logEl.removeChild(c.logEl.children[0]);
      c.logEl.scrollTop = c.logEl.scrollHeight;
    }
    return el;
  }
  function cliLines(lines) { lines.forEach(function (l) { cliAdd(l.k, l.t); }); }
  function cliPad(s, n) { s = String(s); while (s.length < n) s += ' '; return s; }
  /** The names Tab completes: copies and versions, as the Versions view loads them. */
  function cliLearn() {
    if (!inSession()) { cli().ctx = { branches: [], versions: [] }; return Promise.resolve(null); }
    return B.query('git', { sessionId: sid() }).then(function (g) {
      cli().ctx = { branches: plain(g && g.branches).map(function (b) { return b.name; }), versions: plain(g && g.snapshots) };
      return g;
    }, function () { return null; });
  }
  function cliNeedSession() {
    if (!(S.info && S.info.connected)) { cliAdd('err', t('panel.err.offline')); return false; }
    if (!inSession()) { cliAdd('err', CMDX.tr(S.lang, 'needsSession')); return false; }
    return true;
  }
  function cliStatus() {
    loadInfo().then(function (i) {
      i = i || {};
      var on = !!i.connected;
      cliAdd('info', cliPad(t('panel.cli.stGame'), 10) + 'Arma ' + (i.arma || '?') + ' / EEM ' + (i.addon || '?'));
      cliAdd(on ? 'ok' : 'err', cliPad(t('panel.cli.stServer'), 10) + (on ? (i.url || '') : t('panel.state.offline')));
      var code = i.joinCode || S.lastCode;
      cliAdd('info', cliPad(t('panel.cli.stSession'), 10) + (i.sessionId ? i.sessionId + (code ? '  (' + t('panel.invite.code') + ' ' + code + ')' : '') : t('panel.cli.stNone')));
      if (i.sessionId) cliAdd('info', cliPad(t('panel.cli.stCopy'), 10) + (i.branch || 'main') + '  #' + (i.revision || 0));
      cliAdd('info', cliPad(t('panel.cli.stYou'), 10) + (i.displayName || i.profile || '?'));
    }, function (e) { cliAdd('err', errText(e)); });
  }
  function cliGitThen(fn) {
    if (!cliNeedSession()) return;
    cliLearn().then(function (g) { if (!g) { cliAdd('err', t('panel.err.timeout')); return; } fn(g); });
  }
  function cliKnown(g, name) {
    if (name === 'main') return true;
    return plain(g && g.branches).some(function (b) { return b.name === name; });
  }
  function cliMergeEnd(ok, text) {
    var m = cli().merge;
    if (!m) return;
    cli().merge = null;
    setMsg(m.line, ok ? 'ok' : 'err', text);
  }
  function cliMerge(a, f) {
    var cur = curBranch();
    var from = a.from === '@current' ? cur : a.from;
    var into = a.into === '@current' ? cur : a.into;
    if (from === into) { cliAdd('err', t('panel.git.mergeSame')); return; }
    var s = f.strategy || 'fail';
    cliGitThen(function (g) {
      if (!cliKnown(g, from)) { cliAdd('err', t('panel.cli.noBranch', from)); return; }
      if (!cliKnown(g, into)) { cliAdd('err', t('panel.cli.noBranch', into)); return; }
      confirmDlg(t('panel.git.mergeTitle'), t('panel.git.mergeBody', from, into, t(STRAT_HINT[s])), t('panel.git.merge'), 'plain').then(function (ok) {
        if (!ok) { cliAdd('dim', t('panel.cli.cancelled')); return; }
        var line = cliAdd('busy', t('panel.cli.mergeRun', from, into));
        var mrid = newReqId();
        S.merge = { state: 'run', from: from, into: into, reqId: mrid };
        cli().merge = { line: line, from: from, into: into, reqId: mrid };
        repaint();
        run('branch.merge', { from: from, into: into, strategy: s }, {
          reqId: mrid,
          onOk: function (r) {
            var dd = (r && r.data) || {};
            if (dd.requested) {
              pendStart('merge', function () {
                if (S.merge && S.merge.state === 'run') { S.merge = { state: 'err', data: {}, msg: t('panel.sessions.noReply'), from: from, into: into }; repaint(); }
                cliMergeEnd(false, t('panel.sessions.noReply'));
              });
              return;
            }
            S.merge = { state: 'ok', data: dd, from: from, into: into }; repaint();
            cliMergeEnd(true, t('panel.cli.mergeOk', from, into));
          },
          onFail: function (r) { S.merge = { state: 'err', data: (r && r.data) || {}, msg: failText(r), from: from, into: into }; repaint(); cliMergeEnd(false, failText(r)); }
        });
      });
    });
  }
  function cliRestore(a) {
    cliGitThen(function (g) {
      var cur = curBranch();
      var want = null;
      var ref = a.ref || {};
      plain(g.snapshots).forEach(function (s) {
        if (ref.rev !== undefined) { if (Number(s.revision) === ref.rev) want = s; }
        else if (ref.label) { if (low(s.label) === low(ref.label)) want = s; }
        else {
          var mine = !s.branch || s.branch === cur;
          var bestMine = want && (!want.branch || want.branch === cur);
          if (!want || (mine && !bestMine) || (mine === bestMine && Number(s.revision) > Number(want.revision))) want = s;
        }
      });
      if (!want) { cliAdd('err', t('panel.cli.noVersion', ref.label || (ref.rev !== undefined ? '#' + ref.rev : 'latest'))); return; }
      restoreSnap(want, { vmsg: cliAdd('', '') });
    });
  }
  function cliExec(cmd) {
    var id = cmd.id, a = cmd.args, f = cmd.flags;
    var online = !!(S.info && S.info.connected);
    var MUT = ['branch.new', 'branch.merge', 'branch.delete', 'save', 'restore', 'undo', 'redo'];
    if (id === 'help') { cliLines(CMDX.helpLines(a.topic, S.lang, 'panel')); return; }
    if (id === 'clear') { var lg = cli().logEl; if (lg) lg.textContent = ''; return; }
    if (id === 'status') { cliStatus(); return; }
    if (MUT.indexOf(id) >= 0 && inSession() && isViewer()) { cliAdd('err', t('panel.viewer.why')); return; }
    if (id === 'connect') {
      var go1 = function () { act('connect', [], null).then(function (r) { if (!r || r.ok !== false) cliAdd('ok', t('panel.connecting')); }); };
      if (a.url) run('server.set', { url: a.url }, { busy: t('panel.connecting'), noRefresh: true, msg: cliAdd('', ''), onOk: go1 }); else go1();
      return;
    }
    if (id === 'disconnect') {
      if (!online) { cliAdd('err', t('panel.err.offline')); return; }
      confirmDlg(t('panel.disconnect.title'), t('panel.disconnect.body'), t('panel.disconnect')).then(function (ok) {
        if (!ok) { cliAdd('dim', t('panel.cli.cancelled')); return; }
        act('disconnect', [], null).then(function (r) { if (!r || r.ok !== false) cliAdd('ok', t('panel.disconnected')); });
      });
      return;
    }
    if (id === 'sessions') {
      if (!online) { cliAdd('err', t('panel.err.offline')); return; }
      B.query('sessions', {}).then(function (d) {
        var rows = plain(d && d.lobbies);
        if (!rows.length) { cliAdd('dim', t('panel.cli.noSessions')); return; }
        rows.forEach(function (l) { cliAdd('row', cliPad(l.title || l.sessionId, 24) + cliPad((l.players || 0) + '/' + (l.maxPlayers || '?'), 7) + cliPad(l.world || '', 10) + l.sessionId + (l.hasPassword ? '  [' + t('panel.sessions.password') + ']' : '')); });
        cliAdd('dim', t('panel.cli.joinHint'));
      }, function (e) { cliAdd('err', errText(e)); });
      return;
    }
    if (id === 'host') {
      if (!online) { cliAdd('err', t('panel.err.offline')); return; }
      var hl = cliAdd('', '');
      run('lobby.create', { title: a.title || '', visibility: f.private ? 'private' : (f.public ? 'public' : S.visibility), password: f.password || '', maxPlayers: f.max || 8 },
        { msg: hl, busy: t('panel.sessions.hosting'), ok: t('panel.sessions.hostSent'), noRefresh: true, onOk: function (r, rid) { awaitServer(hl, null, t('panel.sessions.hostSent'), rid); } });
      return;
    }
    if (id === 'join') {
      if (!online) { cliAdd('err', t('panel.err.offline')); return; }
      var jl = cliAdd('', '');
      var ja = { password: f.password || '' };
      if (a.code.indexOf('_') >= 0) ja.sessionId = a.code; else ja.code = a.code;
      run('lobby.join', ja, { msg: jl, busy: t('panel.sessions.joining'), ok: t('panel.sessions.requested'), noRefresh: true, onOk: function (r, rid) { awaitServer(jl, null, t('panel.sessions.requested'), rid); } });
      return;
    }
    if (id === 'leave') {
      if (!cliNeedSession()) return;
      leaveSession(null, cliAdd('', ''));
      return;
    }
    if (id === 'who') {
      if (!cliNeedSession()) return;
      B.query('status', { sessionId: sid() }).then(function (d) {
        S.status = d; learnColors(d && d.clients);
        var me = (S.info && S.info.clientId) || '';
        peerRows(d).forEach(function (p) { cliAdd('row', cliPad(p.name || p.clientId, 22) + cliPad(p.role || '', 9) + (p.branch || '?') + (p.clientId === me ? '   <- ' + t('panel.you') : '')); });
      }, function (e) { cliAdd('err', errText(e)); });
      return;
    }
    if (id === 'invite') {
      if (!cliNeedSession()) return;
      var code = joinCode();
      var what = code || sid();
      cliAdd('ok', (code ? t('panel.invite.code') : t('panel.invite.id')) + ': ' + what);
      if (cli().trusted) act('copy', [what, true], t('panel.copied'));
      return;
    }
    if (id === 'branch.list') {
      cliGitThen(function (g) {
        var cur = curBranch();
        var by = g.byBranch || {};
        plain(g.branches).forEach(function (b) {
          var here = plain(by[b.name]);
          cliAdd(b.name === cur ? 'ok' : 'row', (b.name === cur ? '* ' : '  ') + cliPad(b.name, 22) + cliPad('#' + b.base + '..#' + b.head, 14) + cliPad(b.commits + ' ops', 9) + here.join(', '));
        });
      });
      return;
    }
    if (id === 'versions') {
      cliGitThen(function (g) {
        var sn = plain(g.snapshots).slice().sort(function (x, y) { return y.revision - x.revision; });
        if (!sn.length) { cliAdd('dim', t('panel.v.noneSaved')); return; }
        sn.forEach(function (s) { cliAdd('row', cliPad('#' + s.revision, 8) + cliPad(s.label || '-', 28) + (s.branch || 'main') + '  ' + ago(s.createdAt)); });
      });
      return;
    }
    if (id === 'branch.new') {
      cliGitThen(function (g) {
        var from = a.from === '@current' ? curBranch() : a.from;
        if (!cliKnown(g, from)) { cliAdd('err', t('panel.cli.noBranch', from)); return; }
        var cl = cliAdd('', '');
        expect({ key: 'create', msg: cl, busy: t('panel.git.creating'), okText: t('panel.git.created', a.name),
          match: function (m) { return m.kind === 'branch.state' && m.created === true && m.branch === a.name; } });
        run('branch.create', { name: a.name, from: from }, { msg: cl, pending: 'create', noRefresh: true });
      });
      return;
    }
    if (id === 'branch.switch') {
      cliGitThen(function (g) {
        if (a.name === curBranch()) { cliAdd('info', t('panel.cli.alreadyOn', a.name)); return; }
        if (!cliKnown(g, a.name)) { cliAdd('err', t('panel.cli.noBranch', a.name)); return; }
        switchTo(a.name, { vmsg: cliAdd('', '') });
      });
      return;
    }
    if (id === 'branch.delete') {
      cliGitThen(function (g) {
        if (!cliKnown(g, a.name)) { cliAdd('err', t('panel.cli.noBranch', a.name)); return; }
        deleteBranch(a.name, { vmsg: cliAdd('', '') });
      });
      return;
    }
    if (id === 'branch.merge') { cliMerge(a, f); return; }
    if (id === 'save') {
      if (!cliNeedSession()) return;
      saveVersion({ label: a.label || '', msg: cliAdd('', '') });
      return;
    }
    if (id === 'restore') { cliRestore(a); return; }
    if (id === 'undo' || id === 'redo') {
      if (!cliNeedSession()) return;
      act(id, [], null).then(function (r) { if (!r || r.ok !== false) cliAdd('ok', t('panel.cli.done')); });
      return;
    }
    cliAdd('err', CMDX.tr(S.lang, 'unknown', id));
  }
  function cliRun(line) {
    var c = cli();
    line = String(line == null ? '' : line);
    if (!line.trim()) return;
    var shown = maskSecret(line);
    if (c.hist[c.hist.length - 1] !== shown) c.hist.push(shown);
    while (c.hist.length > 100) c.hist.shift();
    c.hi = c.hist.length;
    cliAdd('in', '> ' + shown);
    var r = CMDX.parse(line);
    if (!r.ok) { cliLines(CMDX.errorLines(r.error, S.lang)); return; }
    try { cliExec(r.cmd); } catch (e) { cliAdd('err', errText(e)); B.call('log', ['command line threw: ' + (e && e.message)]).then(null, function () {}); }
  }
  function cliComp() { var c = cli(); return CMDX.complete(c.input.value, { branches: c.ctx.branches, versions: c.ctx.versions, lang: S.lang }); }
  /** The suggestions under the input: what Tab would offer, as buttons. */
  function cliHints() {
    var c = cli();
    if (!c.hintEl || !c.input) return;
    var comp = cliComp();
    c.comp = comp;
    c.hintEl.textContent = '';
    comp.items.slice(0, 8).forEach(function (it) {
      c.hintEl.appendChild(h('button', { type: 'button', class: 'btn sm ghost sg', 'data-act': 'local:cli-pick', title: it.hint || null, text: it.text, onclick: function () { cliPick(it.text); } }));
    });
  }
  function cliPick(text) {
    var c = cli();
    var comp = cliComp();
    c.input.value = c.input.value.slice(0, comp.start) + CMDX.quoteIfNeeded(text) + ' ';
    if (c.input.focus) c.input.focus();
    cliHints();
  }
  function cliTab() {
    var c = cli();
    var comp = cliComp();
    c.comp = comp;
    if (!comp.items.length) return;
    var cur = c.input.value.slice(comp.start);
    if (comp.items.length === 1) { cliPick(comp.items[0].text); return; }
    if (comp.common && comp.common.length > cur.length) c.input.value = c.input.value.slice(0, comp.start) + comp.common;
    cliHints();
  }
  function cliBuild() {
    var c = cli();
    c.logEl = h('div', { class: 'cli-log', id: 'cliLog', role: 'log', 'aria-live': 'polite', tabindex: '0' });
    c.hintEl = h('div', { class: 'cli-hints', id: 'cliHints' });
    c.input = h('input', { class: 'in cli-in', id: 'cliIn', type: 'text', maxlength: 400, autocomplete: 'off', spellcheck: 'false', placeholder: t('panel.cli.ph'), 'aria-label': t('panel.cli.title') });
    var send = function (ev) { c.trusted = !!(ev && ev.isTrusted === true); var v = c.input.value; c.input.value = ''; cliRun(v); cliHints(); };
    c.input.addEventListener('keydown', function (ev) {
      var k = ev && ev.key;
      if (k === 'Enter') { if (ev.preventDefault) ev.preventDefault(); send(ev); }
      else if (k === 'ArrowUp' || k === 'ArrowDown') {
        if (ev.preventDefault) ev.preventDefault();
        if (!c.hist.length) return;
        c.hi = Math.max(0, Math.min(c.hist.length, c.hi + (k === 'ArrowUp' ? -1 : 1)));
        c.input.value = c.hi >= c.hist.length ? '' : c.hist[c.hi];
        cliHints();
      } else if (k === 'Tab') { if (ev.preventDefault) ev.preventDefault(); cliTab(); }
      else if (k === 'Escape') { if (ev.preventDefault) ev.preventDefault(); if (ev.stopPropagation) ev.stopPropagation(); cliToggle(false); }
    });
    c.input.addEventListener('input', cliHints);
    var runB = btn(t('panel.cli.run'), 'sm primary', 'local:cli-run', function (ev) { send(ev); });
    var helpB = btn(t('panel.cli.help'), 'sm ghost', 'local:cli-help', function () { cliRun('help'); if (c.input.focus) c.input.focus(); });
    var closeB = btn(t('panel.cli.hide'), 'sm ghost', 'local:cli-close', function () { cliToggle(false); }, { title: t('panel.cli.hideTip') });
    c.dock = h('section', { class: 'cli', id: 'cli', 'aria-label': t('panel.cli.title') },
      h('div', { class: 'cli-head' }, icon('term'), h('b', { text: t('panel.cli.title') }), h('span', { class: 'sp' }), h('span', { class: 'cli-keys', text: t('panel.cli.keys') }), helpB, closeB),
      c.logEl, c.hintEl,
      h('div', { class: 'cli-row' }, h('span', { class: 'cli-prompt', 'aria-hidden': 'true', text: '>' }), c.input, runB));
    cliAdd('dim', t('panel.cli.welcome'));
  }
  /** Open or close the dock (undefined toggles). It lives outside #content, so a redraw never touches it. */
  function cliToggle(on) {
    var c = cli();
    var host = $('#cliHost');
    if (!host) return;
    if (on === undefined || on === null) on = !c.open;
    if (on && !c.dock) cliBuild();
    c.open = !!on;
    if (on) host.replaceChildren(c.dock); else host.replaceChildren();
    if (on) { cliLearn().then(cliHints); cliHints(); if (c.input && c.input.focus) c.input.focus(); }
    qaSig = '';
    drawQuick();
  }
  window.EEM_CLI = { run: function (line) { cliRun(line); }, toggle: cliToggle };

  var V = {
    status: { load: loadNow, draw: drawNow },
    sessions: { load: loadSessions, draw: drawSessions, base: function () { return String(!!(S.info && S.info.connected)) + '|' + S.lang + '|' + (S.lastCode || '') + '|' + (S.lastServerUrl || '') + '|' + sid() + '|' + ((S.info && S.info.world) || ''); } },
    git: { load: loadVersions, draw: drawVersions, need: 'session' },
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
    if (S.scrollTo) { var tg = $(S.scrollTo); S.scrollTo = ''; if (tg && tg.scrollIntoView) tg.scrollIntoView(); }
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
    if (v === 'git') {
      var gg = data.git || {};
      return Math.max(maxRev(gg.branches, 'head'), maxRev(gg.snapshots, 'revision'), maxRev(data.hist && data.hist.entries, 'revision'), Number(gg.revision) || 0);
    }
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
    var rf = $('#refresh');
    if (rf) rf.setAttribute('aria-busy', 'true');
    var p = showNow(force, skipInfo);
    f.p = p;
    var end = function () {
      if (flight === f) { flight = null; var rf2 = $('#refresh'); if (rf2) rf2.removeAttribute('aria-busy'); }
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
      pollMissing();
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
        var sig = JSON.stringify([S.lang, bucket, S.docId, infoSig(), data, S.missing, (S.info && S.info.connected) ? 0 : S.infoAt]);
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
        drawHeader();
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
      S.f.vPanel = 'merge';
      S.merge = { state: 'err', from: 'feature-roads', into: 'main', msg: t('panel.git.mergeConflictPreview'), data: { conflicts: [{ entityId: 'ent_7710', text: 'skill' }, { entityId: 'ent_44ab', text: 'position' }], strategy: 'fail', merged: 0 } };
      repaint();
    });
    if (/!cli/.test(hash)) wait(function () { cliToggle(true); cliRun('branch list'); cliRun('who'); cliRun('branch merge feature-roads into mian'); cli().input.value = 'branch sw'; cliHints(); });
    if (/!dlg/.test(hash)) wait(function () { confirmDlg(t('panel.git.switchTitle', 'feature-roads'), t('panel.git.switchBody', 'feature-roads'), t('panel.git.switch')); });
    if (/!toast/.test(hash)) wait(function () { toast(tw(TOAST.moved, 3, 'Bravo'), '', '#4aa3e0'); toast(tw(TOAST.created, 1, 'Charlie'), '', '#e06a4a'); });
  }
  function start(info) {
    S.info = info;
    if (info) watchSession(info);
    /* Preview only (no A3API): panel.html#you, #git!offline ... picks the view. */
    var hash = (typeof location !== 'undefined' && location.hash) || '';
    var hv = /^#(\w+)/.exec(hash);
    if (hv && B.mode !== 'a3' && VIEWS.indexOf(hv[1]) >= 0) S.view = canon(hv[1]);
    if (info && info.lang && DATA.i18n[info.lang]) S.lang = info.lang;
    else if (/^fr/i.test(navigator.language || '') && !info) S.lang = 'fr';
    if (/!fr/.test(hash) && B.mode !== 'a3') S.lang = 'fr';
    if (/!branches/.test(hash) && B.mode !== 'a3') S.f.vPanel = 'branches';
    if (/!saves/.test(hash) && B.mode !== 'a3') S.f.vPanel = 'saves';
    if (/!diag/.test(hash) && B.mode !== 'a3') S.f.diag = true;
    if (/!obj/.test(hash) && B.mode !== 'a3') { S.f.hEntity = 'ent_44ab'; S.f.hent = 'ent_44ab'; S.f.hObj = true; }
    show(true, !!info);
    if (B.mode !== 'a3') previewHooks(hash);
  }
  buildShell();
  relabel();
  B.on('nav', function (n) { if (typeof n === 'number' && VIEWS[n]) { S.view = canon(VIEWS[n]); S.railFocus = false; show(true); } });
  /* Eden menu entries that ask for more than a view: "New branch", "Merge", "Restore" */
  B.on('menu.act', function (m) {
    if (!m) return;
    var a = String(m.action || '');
    if (a === 'create' || a === 'switch') S.f.vPanel = 'branches';
    else if (a === 'merge') S.f.vPanel = 'merge';
    else if (a === 'restore') { S.f.hKind = 'snap'; S.f.vPanel = ''; }
    else return;
    S.view = 'git'; S.railFocus = false;
    show(true);
  });
  B.on('dirty', function () {
    /* Coalesced on the SQF side; forms are not redrawn under the user's hands. */
    pollFeed();
    if (V[S.view].static) { loadInfo().then(relabel, function () {}); return; }
    schedule(350);
  });
  B.on('toast', function (m) {
    if (!m || !m.text) return;
    if (S.info && S.info.toasts === false && m.kind !== 'err') return;
    toast(String(m.text), m.kind || '');
  });
  B.on('session.joined', function (m) {
    if (!m) return;
    var txt = t('panel.sessions.inSession', String(m.sessionId || '?'), String(m.branch || 'main'), String(m.peers == null ? 1 : m.peers));
    endWait(true, txt);
    toast(txt, 'ok');
    if (S.view === 'sessions' || S.view === 'status') schedule(300);
  });
  B.on('session.created', function (m) {
    if (m && m.code) {
      S.lastCode = String(m.code);
      var addr = S.lastServerUrl || (S.info && S.info.serverUrl) || '';
      var txt = t('panel.sessions.created') + ' ' + S.lastCode;
      if (addr) txt += ' - ' + addr;
      toast(txt, 'ok');
      if (S.view === 'sessions' || S.view === 'status') show(true);
    }
  });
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
    if (S.cli && S.cli.merge && (!erid || S.cli.merge.reqId === erid)) cliMergeEnd(false, why);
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
    /* the command line asked for this merge: it gets the answer in its own words too */
    if (S.cli && S.cli.merge && !(m.reqId && S.cli.merge.reqId && m.reqId !== S.cli.merge.reqId)) {
      var cm = S.cli.merge;
      var cn = plain(m.conflicts).length;
      cliMergeEnd(!!m.ok, m.ok ? t('panel.cli.mergeOk', cm.from, cm.into) + (cn ? ' ' + t('panel.cli.mergeKept', cn) : '') : t('panel.cli.mergeConflicts', cn));
      plain(m.conflicts).slice(0, 6).forEach(function (c) { cliAdd('dim', '  ' + niceId(c.entityId || c.id || '?') + (c.text ? ': ' + c.text : '')); });
    }
    schedule(300);
  });
  setInterval(function () { if (!document.hidden && !V[S.view].static) show(false); }, 6000);
  B.ready.then(function (info) { start(info); }, function () { start(null); });
  B.hello();
  window.EEM_APP = { state: S, render: render, go: go, show: show, fontScale: fontScale, applyScale: applyScale, closePanel: closePanel, VIEWS: VIEWS, NAV: NAV, PRIMARY: PRIMARY, FOOT: FOOT, ALIAS: ALIAS, inkOn: inkOn };
})();
