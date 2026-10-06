'use strict';
// The server console page, served at GET /admin/.
//
// One self-contained document: no external request, no font file, no library.
// The look is "ACETATE" - a dark chart table with map-paper sheets laid on it,
// amber for what is live, stamp red for what destroys or fails, cyanotype blue
// for information, pencil green for ok. Collaborators keep the grease-pencil
// colour the server assigned them.
//
// Written with String.raw so the client script can hold backslashes in regexes
// without doubling them. That rules out two things inside the template: a
// backtick and a dollar-brace. The script builds strings with + and never with
// template literals for that reason.
//
// The view is chosen by the URL hash (#sessions, #clients, #git, #activity).
// The in-game button opens /admin/#<view>, so viewFromHash is the contract
// between the addon and this page. It is fenced by two marker comments so
// tests/admin.test.ts can extract it and run it on its own.
//
// Layout: server-wide views (Sessions, Clients) first, then the two views that
// need a selected session (Git, Activity). The session picker only shows on the
// latter; the admin token field collapses to a chip once it is accepted.

const PAGE = String.raw`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark">
<title>EEM Console</title>
<style>
:root{
  --table:#12140f; --table-2:#181b14; --table-line:#2b2f24; --table-txt:#d9d6c4; --table-dim:#a09d8a;
  --paper:#ece5d2; --paper-2:#e0d8c2; --ink:#1b1d17; --ink-dim:#55523f; --grid:#c9c0a6;
  --amber:#ffb000; --amber-ink:#5c3f00; --red:#c8452f; --red-ink:#a3361f; --blue:#2f6f8f; --green:#3f7d3a; --green-ink:#2e6a2a;
  --sans:"Segoe UI",system-ui,-apple-system,"Helvetica Neue",Arial,sans-serif;
  --mono:ui-monospace,"Cascadia Mono",Consolas,"SFMono-Regular",Menlo,monospace;
  --gutter:24px; --r:2px;
}
*{box-sizing:border-box}
html{background:var(--table)}
body{margin:0;background:var(--table);color:var(--table-txt);font:14px/20px var(--sans);min-height:100vh;
  background-image:linear-gradient(rgba(255,255,255,.022) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.022) 1px,transparent 1px);
  background-size:32px 32px}
a{color:inherit}
[hidden]{display:none!important}
button,input,select{font:inherit;color:inherit}
:focus-visible{outline:2px solid var(--amber);outline-offset:2px}
.sheet :focus-visible,.btn.primary:focus-visible{outline:2px solid var(--ink);outline-offset:1px;box-shadow:0 0 0 4px var(--amber)}

/* ---- top bar ---- */
.bar{background:#0c0d0a;border-bottom:1px solid var(--table-line);position:relative}
.bar-in{max-width:1200px;margin:0 auto;padding:0 var(--gutter);display:flex;align-items:center;gap:24px;min-height:56px;flex-wrap:wrap}
.brand{display:flex;align-items:baseline;gap:8px;padding:8px 0}
.brand b{font-size:16px;letter-spacing:.14em;color:var(--amber);font-weight:700}
.brand span{font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--table-dim)}
nav{display:flex;gap:4px;flex:1;align-items:stretch;overflow-x:auto}
nav a{display:block;padding:18px 12px 14px;text-decoration:none;color:var(--table-dim);font-size:14px;border-bottom:2px solid transparent;white-space:nowrap}
nav a:hover{color:var(--table-txt)}
nav a[aria-current=page]{color:var(--table-txt);font-weight:600;border-bottom-color:var(--amber)}
nav .sep{width:1px;margin:16px 8px;background:var(--table-line)}
.live{margin-left:auto;display:flex;align-items:center;gap:8px;font-size:12px;color:var(--table-dim);font-family:var(--mono)}
.dot{width:8px;height:8px;border-radius:50%;background:var(--table-dim);flex:none}
.live.on .dot{background:#5fae58}
.live.off .dot{background:var(--red)}
.prog{position:absolute;left:0;right:0;bottom:-1px;height:2px;overflow:hidden;opacity:0;transition:opacity .2s}
.prog.on{opacity:1}
.prog::after{content:"";position:absolute;top:0;bottom:0;width:30%;background:var(--amber);animation:slide 1.1s linear infinite}
@keyframes slide{from{left:-30%}to{left:100%}}

/* ---- scope strip ---- */
.ctx{max-width:1200px;margin:0 auto;padding:16px var(--gutter) 0}
.ctx-in{display:flex;gap:16px 24px;flex-wrap:wrap;align-items:center;padding:8px 16px;min-height:48px;border:1px solid var(--table-line);background:var(--table-2)}
.field{display:flex;align-items:center;gap:8px}
.field label{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--table-dim)}
.field .in{display:flex;gap:8px}
.ctl{height:32px;background:#0c0d0a;border:1px solid var(--table-line);border-radius:var(--r);padding:0 12px;min-width:0}
input.ctl{width:200px;font-family:var(--mono);font-size:13px}
select.ctl{width:300px;max-width:100%;font-family:var(--mono);font-size:13px}
.ctl:hover{border-color:#464b3a}
.tokbox{margin-left:auto}
.tokerr{color:#ee8a77;font-size:12px}
.chip{display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 12px;border:1px solid var(--table-line);border-radius:var(--r);font-size:13px}
.chip i{width:8px;height:8px;border-radius:50%;background:#5fae58}
.access{font-size:12px;color:var(--table-dim);line-height:16px;flex:1;min-width:0}
.access b{color:var(--table-txt);font-weight:600}
@media (max-width:1100px){.access{display:none}}

/* ---- buttons ---- */
.btn{height:32px;padding:0 16px;border-radius:var(--r);border:1px solid #464b3a;background:#23261d;color:var(--table-txt);cursor:pointer;font-size:13px;white-space:nowrap}
.btn:hover{border-color:#6a7058;background:#2a2e23}
.btn.primary{background:var(--amber);border-color:var(--amber);color:#1b1400;font-weight:600}
.btn.primary:hover{background:#ffc233;border-color:#ffc233}
.btn.sm{height:28px;padding:0 12px;font-size:12px}
.btn.ghost{background:transparent;border-color:transparent}
.sheet .btn,.empty .btn{background:var(--paper-2);border-color:#a79e84;color:var(--ink)}
.sheet .btn:hover{border-color:var(--ink);background:#d6cdb4}
.sheet .btn.primary{background:var(--amber);border-color:#b98000;color:#1b1400}
.sheet .btn.primary:hover{background:#ffc233}
.sheet .btn.accent{background:rgba(255,176,0,.3);border-color:#b98000;color:var(--amber-ink);font-weight:600}
.sheet .btn.accent:hover{background:var(--amber);color:#1b1400}
.sheet .btn.ghost{background:transparent;border-color:transparent;color:var(--ink-dim)}
.sheet .btn.ghost:hover{border-color:var(--grid);background:var(--paper-2);color:var(--ink)}
.sheet .btn.danger{color:var(--red-ink);border-color:var(--red-ink)}
.sheet .btn.danger:hover{background:var(--red);border-color:var(--red);color:#fff}
.btn[disabled]{opacity:.45;cursor:default}

/* ---- page ---- */
main{max-width:1200px;margin:0 auto;padding:24px var(--gutter) 56px;display:grid;grid-template-columns:minmax(0,1fr);gap:24px}
main.stale .sheet,main.stale .tiles{opacity:.6}
.pagehead h1{margin:0;font-size:20px;line-height:28px;font-weight:600;color:var(--table-txt)}
.pagehead p{margin:0;color:var(--table-dim);font-size:13px}
.banner{max-width:1200px;margin:16px auto 0;padding:0 var(--gutter)}
.banner > div{display:flex;align-items:center;gap:16px;padding:8px 16px;border:1px solid var(--red);border-left-width:3px;background:#2a1612;color:#f0b3a6;font-size:13px}
.banner .btn{margin-left:auto}
.tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:24px}
.tile{border:1px solid var(--table-line);background:var(--table-2);padding:16px;min-width:0}
.tile span{display:block;font-size:11px;line-height:16px;letter-spacing:.08em;text-transform:uppercase;color:var(--table-dim)}
.tile b{display:block;font-size:20px;line-height:28px;font-weight:600;color:var(--table-txt);font-family:var(--mono);margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@media (max-width:860px){.tiles{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.hs{display:none}main{gap:16px}}
@media (max-width:640px){nav{order:3;flex-basis:100%}.brand{padding-top:12px}.live{padding-top:12px}input.ctl,select.ctl{width:100%}.field,.field .in{width:100%}.tokbox{margin-left:0}}

.sheet{position:relative;background:var(--paper);color:var(--ink);border-radius:var(--r);box-shadow:0 1px 0 rgba(0,0,0,.5),0 10px 24px -12px rgba(0,0,0,.7);min-width:0}
.sheet::before{content:"";position:absolute;top:4px;left:4px;width:6px;height:6px;border:solid rgba(201,192,166,.6);border-width:1px 0 0 1px;pointer-events:none}
.sheet-h{display:flex;align-items:center;gap:16px;padding:12px 24px;border-bottom:1px solid var(--grid);min-height:56px}
.sheet-h h2{margin:0;font-size:14px;line-height:20px;font-weight:600;color:var(--ink)}
.sheet-h .sub{color:var(--ink-dim);font-size:12px;margin-left:auto;text-align:right;line-height:16px}
.sheet-h .sub + .tools{margin-left:0}
.sheet-h .tools{display:flex;gap:8px;align-items:center;margin-left:auto}
.sheet-b{padding:8px 24px 24px}
.sheet-b.flush{padding:0}

table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:14px}
th{text-align:left;font-size:11px;line-height:16px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-dim);font-weight:600;padding:12px 16px;background:var(--paper-2);border-bottom:1px solid var(--grid);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
td{padding:8px 16px;height:48px;border-bottom:1px solid var(--grid);vertical-align:middle;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
tr:last-child td{border-bottom:0}
th:first-child,td:first-child{padding-left:24px}
th:last-child,td:last-child{padding-right:24px}
th.num{text-align:right}
td.num{text-align:right;font-family:var(--mono);font-variant-numeric:tabular-nums}
.mono{font-family:var(--mono);font-size:13px}
.dim{color:var(--ink-dim)}
.acts{display:flex;gap:8px;justify-content:flex-end;align-items:center}
.acts .gap{margin-left:12px}
.tablewrap{overflow-x:auto}
.tablewrap table{min-width:560px}
tr.cur td:first-child{box-shadow:inset 3px 0 0 var(--amber)}
.who b{display:block;font-weight:600;line-height:18px}
.who span{display:block;font-size:12px;line-height:16px}
.st{display:inline-flex;align-items:center;gap:8px;font-size:13px}
.st i{width:8px;height:8px;border-radius:50%;background:var(--ink-dim);flex:none}
.st.green i{background:var(--green)} .st.blue i{background:var(--blue)}
.ico{width:14px;height:14px;vertical-align:-2px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}

/* stamps: flat, rectangular, not interactive */
.stamp{display:inline-flex;align-items:center;gap:4px;padding:0 8px;border:1px solid currentColor;border-radius:1px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;line-height:18px;vertical-align:1px}
.stamp.green{color:var(--green-ink)}
.stamp.red{color:var(--red-ink)}
.stamp.blue{color:var(--blue)}
.stamp.dim{color:var(--ink-dim);border-color:transparent;padding:0 4px;letter-spacing:.06em}
.pin{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:8px;vertical-align:-1px;box-shadow:0 0 0 1px rgba(27,29,23,.35)}
.code{font-family:var(--mono);font-weight:700;letter-spacing:.12em}
.rev{display:inline-block;padding:0 8px;border:1px solid var(--grid);border-radius:10px;font-family:var(--mono);font-size:12px;line-height:18px;color:var(--ink-dim);white-space:nowrap}

/* feed */
.feed{list-style:none;margin:0;padding:0}
.feed li{display:grid;grid-template-columns:80px minmax(0,1fr) auto;gap:16px;padding:12px 24px 12px 21px;border-left:3px solid var(--ac,transparent);border-bottom:1px solid var(--grid);align-items:baseline}
.feed li:last-child{border-bottom:0}
.feed .t{font-family:var(--mono);font-size:12px;color:var(--ink-dim)}
.feed .x{min-width:0;overflow-wrap:anywhere}
.feed li.more{display:flex;justify-content:center;padding:16px;border-left:0}
@media (max-width:560px){.feed li{grid-template-columns:minmax(0,1fr);gap:4px}}

/* empty and message states */
.empty{padding:40px 24px;text-align:center;color:var(--ink-dim);display:flex;flex-direction:column;align-items:center;gap:8px}
.empty svg{width:32px;height:32px;fill:none;stroke:#a79e84;stroke-width:1.25;stroke-linecap:round;stroke-linejoin:round;margin-bottom:4px}
.empty b{display:block;color:var(--ink);font-size:16px;line-height:24px}
.empty p{margin:0;max-width:40ch;font-size:13px}
.empty .btn{margin-top:8px}
.toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#0c0d0a;border:1px solid var(--table-line);border-left:3px solid var(--blue);color:var(--table-txt);padding:8px 16px;font-size:13px;border-radius:var(--r);max-width:min(92vw,560px);z-index:5}
.toast.bad{border-left-color:var(--red)} .toast.ok{border-left-color:var(--green)}

/* event log: the one dark sheet */
.logbar{display:flex;gap:4px;margin-left:auto}
.logbar .btn{height:28px;padding:0 12px;font-size:12px}
.logbar .btn[aria-pressed=true]{background:var(--ink);border-color:var(--ink);color:var(--paper)}
.log{margin:0;padding:12px 24px;background:#0c0d0a;color:var(--table-txt);font:12px/20px var(--mono);max-height:min(60vh,480px);overflow-y:auto;border-radius:0 0 var(--r) var(--r)}
.log .ln{display:grid;grid-template-columns:72px 120px minmax(0,1fr);gap:12px}
.log .ln > span:last-child{overflow-wrap:anywhere}
.log .k{color:var(--amber)} .log .e{color:#ee8a77} .log .d{color:var(--table-dim)}
@media (max-width:560px){.log .ln{grid-template-columns:72px minmax(0,1fr)}.log .ln > span:last-child{grid-column:1 / -1}}

@media (prefers-reduced-motion:reduce){.prog::after{animation:none;left:0;width:100%;opacity:.6}.prog{transition:none}}
</style></head><body>
<div class="bar"><div class="bar-in">
  <div class="brand"><b>EEM</b><span>Console</span></div>
  <nav id="nav" aria-label="Views">
    <a href="#sessions" data-v="sessions">Sessions</a>
    <a href="#clients" data-v="clients">Clients</a>
    <span class="sep" role="separator" aria-hidden="true"></span>
    <a href="#git" data-v="git">Git</a>
    <a href="#activity" data-v="activity">Activity</a>
  </nav>
  <div class="live" id="live" role="status"><span class="dot"></span><span id="livetxt">connecting</span></div>
  <div class="prog" id="prog" aria-hidden="true"></div>
</div></div>

<div class="ctx"><div class="ctx-in">
  <div class="field" id="f-sess"><label for="sesspick">Session</label>
    <div class="in" id="sessbox"></div></div>
  <p class="access" id="access"></p>
  <div class="field tokbox" id="f-tok"><label for="token">Admin token</label>
    <div class="in"><input class="ctl" id="token" type="password" autocomplete="off" placeholder="optional" aria-describedby="access tokerr">
    <button class="btn sm" id="tokshow" type="button" aria-pressed="false" style="height:32px">Show</button>
    <button class="btn" id="tokgo" type="button">Apply</button></div>
    <span class="tokerr" id="tokerr" role="alert"></span></div>
  <div class="field tokbox" id="f-admin" hidden><span class="chip"><i></i><span id="adminchip">Admin</span></span>
    <button class="btn ghost" id="signout" type="button">Sign out</button></div>
</div></div>
<div class="banner" id="banner" hidden><div role="alert"><span id="bannertxt">Server unreachable.</span><button class="btn" id="retry" type="button">Retry</button></div></div>

<main id="main"></main>
<div class="toast" id="toast" hidden role="status" aria-live="polite"></div>

<script>
'use strict';
/*VIEW-BEGIN*/
function viewFromHash(h) {
  var m = /^#?([a-z0-9_-]{1,24})/.exec(String(h || ''));
  var v = m ? m[1] : '';
  if (v === 'status' || v === 'overview') v = 'sessions';
  if (v === 'git' || v === 'activity' || v === 'sessions' || v === 'clients') return v;
  return 'sessions';
}
/*VIEW-END*/

var $ = function (id) { return document.getElementById(id); };
var S = { token: '', code: '', sid: '', admin: false, open: false, sessions: [], view: 'sessions', busy: false, logf: 'all', limit: 80, tokBad: false, sig: '', up: 0, eem: '' };
try { S.token = sessionStorage.getItem('eem.token') || ''; S.code = localStorage.getItem('eem.code') || ''; S.sid = localStorage.getItem('eem.sid') || ''; } catch (e) {}
function keep() { try { sessionStorage.setItem('eem.token', S.token); localStorage.setItem('eem.code', S.code); localStorage.setItem('eem.sid', S.sid); } catch (e) {} }

function h(tag, attrs, kids) {
  var e = document.createElement(tag);
  if (attrs) for (var k in attrs) {
    if (k === 'class') e.className = attrs[k];
    else if (k === 'on') { for (var ev in attrs.on) e.addEventListener(ev, attrs.on[ev]); }
    else if (attrs[k] !== false && attrs[k] != null) e.setAttribute(k, attrs[k]);
  }
  (kids || []).forEach(function (c) { if (c == null || c === false) return; e.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
  return e;
}
// Small outline glyphs, 24-unit grid, drawn with strokes only.
var ICONS = {
  lock: 'M6 11h12v9H6z M8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 20c1-4 4-6 8-6s7 2 8 6',
  branch: 'M7 4v12 M7 16a3 3 0 1 0 0 .01 M17 8a3 3 0 1 0 0 .01 M17 11c0 4-4 4-10 5',
  camera: 'M4 8h4l2-3h4l2 3h4v11H4z M12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 7v5l3 2',
  warning: 'M12 4l9 16H3z M12 10v4 M12 17v.5',
  inbox: 'M4 13l3-8h10l3 8v6H4z M4 13h5l1 2h4l1-2h5'
};
function icon(name, cls) {
  var ns = 'http://www.w3.org/2000/svg';
  var s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); if (cls) s.setAttribute('class', cls);
  var p = document.createElementNS(ns, 'path'); p.setAttribute('d', ICONS[name] || ICONS.inbox); s.appendChild(p);
  return s;
}
function stamp(text, cls, ic) { return h('span', { class: 'stamp ' + cls }, [ic ? icon(ic, 'ico') : null, text]); }
function ago(t) {
  if (!t) return '';
  var s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return s + 's ago';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  return Math.floor(s / 86400) + 'd ago';
}
function upText(sec) {
  var m = Math.floor(sec / 60);
  if (m < 1) return 'just started';
  if (m < 120) return 'up ' + m + ' min';
  if (m < 2880) return 'up ' + Math.floor(m / 60) + ' h';
  return 'up ' + Math.floor(m / 1440) + ' d';
}
function clock(t) { var d = new Date(t); return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
function toast(text, kind) {
  var t = $('toast'); t.textContent = text; t.className = 'toast ' + (kind || ''); t.hidden = false;
  clearTimeout(toast.h); toast.h = setTimeout(function () { t.hidden = true; }, 4200);
}
// A presence colour arrives as three 0..1 floats; anything else falls back to graphite.
function pencil(c) {
  if (Array.isArray(c) && c.length >= 3 && c.every(function (n) { return typeof n === 'number'; })) {
    var k = Math.max(c[0], c[1], c[2]) <= 1 ? 255 : 1;
    return 'rgb(' + c.slice(0, 3).map(function (n) { return Math.round(n * k); }).join(',') + ')';
  }
  return '#8a8672';
}
function pin(color) { return h('span', { class: 'pin', style: 'background:' + color, 'aria-hidden': 'true' }); }

function headers() { var o = {}; if (S.token) o['x-eem-admin'] = S.token; if (S.code) o['x-eem-code'] = S.code; return o; }
function api(path, body) {
  var opt = { headers: headers() };
  if (body) { opt.method = 'POST'; opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  return fetch(path, opt).then(function (r) { return r.json().catch(function () { return { error: 'bad-response' }; }); });
}
function q(p) { return '?sessionId=' + encodeURIComponent(S.sid) + (p || ''); }

function pagehead(title, text) { return h('div', { class: 'pagehead' }, [h('h1', null, [title]), h('p', null, [text])]); }
function sheet(title, sub, body, flush, tools) {
  return h('section', { class: 'sheet' }, [
    h('div', { class: 'sheet-h' }, [h('h2', null, [title]), sub ? h('span', { class: 'sub' }, [sub]) : null, tools ? h('div', { class: 'tools' }, tools) : null]),
    h('div', { class: flush ? 'sheet-b flush' : 'sheet-b' }, body)
  ]);
}
function empty(title, text, ic, action) {
  return h('div', { class: 'empty' }, [icon(ic || 'inbox'), h('b', null, [title]), text ? h('p', null, [text]) : null,
    action ? h('button', { class: 'btn', type: 'button', on: { click: action.fn } }, [action.label]) : null]);
}
function focusToken() { var t = $('token'); if (t && !$('f-tok').hidden) t.focus(); }
function focusSession() { var t = $('sesspick'); if (t) t.focus(); }
// A column is { t, num, w, cls }: w is a width, so the Branches and Snapshots
// tables, and every other one, keep the same grid.
function table(cols, rows) {
  return h('div', { class: 'tablewrap' }, [h('table', null, [
    h('colgroup', null, cols.map(function (c) { return h('col', c.w ? { style: 'width:' + c.w } : null); })),
    h('thead', null, [h('tr', null, cols.map(function (c) {
      var cl = (c.num ? 'num ' : '') + (c.cls || '');
      return h('th', { scope: 'col', class: cl.trim() || false }, [c.t]);
    }))]),
    h('tbody', null, rows)
  ])]);
}
function td(kids, cls) { return h('td', cls ? { class: cls } : null, Array.isArray(kids) ? kids : [kids]); }

/* ---------- scope strip ---------- */
var ctxSig = '';
function drawContext() {
  // Redrawn only when something it shows changed: rebuilding a <select> while
  // the person has it open would close it under their hand.
  var needSess = S.view === 'git' || S.view === 'activity';
  var sig = [S.admin, S.open, S.sid, S.view, S.tokBad, S.sessions.map(function (s) { return s.sessionId + s.players.filter(function (p) { return p.connected; }).length; }).join(',')].join('|');
  if (sig === ctxSig) return;
  ctxSig = sig;
  $('f-sess').hidden = !needSess;
  $('f-tok').hidden = S.admin;
  $('f-admin').hidden = !S.admin;
  $('adminchip').textContent = S.open ? 'Open server' : 'Admin';
  $('signout').hidden = S.open;
  $('tokerr').textContent = S.tokBad ? 'Token not accepted.' : '';
  var box = $('sessbox'); box.textContent = '';
  if (S.admin && S.sessions.length) {
    var sel = h('select', { class: 'ctl', id: 'sesspick', 'aria-label': 'Session' }, S.sessions.map(function (s) {
      return h('option', { value: s.sessionId }, [s.sessionId + '  (' + s.players.filter(function (p) { return p.connected; }).length + ' online)']);
    }));
    sel.value = S.sid;
    sel.addEventListener('change', function () { S.sid = sel.value; S.limit = 80; S.sig = ''; keep(); refresh(); });
    box.appendChild(sel);
  } else {
    var inp = h('input', { class: 'ctl', id: 'sesspick', placeholder: 'join code', maxlength: '12', autocomplete: 'off', spellcheck: 'false', value: S.code });
    var go = function () { S.code = inp.value.trim().toUpperCase(); resolveCode(); };
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
    box.appendChild(inp);
    box.appendChild(h('button', { class: 'btn', type: 'button', on: { click: go } }, ['Open']));
  }
  var a = $('access'); a.textContent = '';
  if (S.admin) a.appendChild(h('span', null, [S.open ? 'No admin token is set on this server, so every action is available.' : 'All sessions and actions are available.']));
  else if (S.sid) a.appendChild(h('span', null, [h('b', null, ['Read-only access. ']), 'Opened with the session code. Sessions, clients and actions need the admin token.']));
  else a.appendChild(h('span', null, [h('b', null, ['Enter your session code ']), 'to read its branches and activity, or apply the admin token for everything.']));
}
function resolveCode() {
  ctxSig = '';
  if (!S.code) { S.sid = ''; keep(); drawContext(); refresh(); return Promise.resolve(); }
  return api('/admin/api/session').then(function (r) {
    if (r && r.session) { S.sid = r.session.sessionId; keep(); }
    else { S.sid = ''; toast('No session matches that code, or it is password-protected.', 'bad'); }
    S.sig = ''; drawContext(); refresh();
  });
}

/* ---------- data ---------- */
function loadAccess() {
  return api('/admin/api/overview').then(function (o) {
    if (o && !o.error) {
      S.admin = true; S.open = !S.token; S.tokBad = false; S.sessions = o.sessions || [];
      S.up = o.uptime || 0; S.eem = o.eem; S.players = 0;
      S.meta = 'EEM ' + o.eem + ' - ' + upText(S.up);
      if (!S.sid || !S.sessions.some(function (s) { return s.sessionId === S.sid; })) S.sid = S.sessions.length ? S.sessions[0].sessionId : '';
      keep();
    } else { S.admin = false; S.open = false; S.sessions = []; }
    live(true, S.admin ? S.meta : 'connected');
    drawContext();
  });
}
function live(ok, text) { $('live').className = 'live ' + (ok ? 'on' : 'off'); $('livetxt').textContent = text; }

/* ---------- views ---------- */
function needSession() {
  var act = S.admin ? { label: 'Go to Sessions', fn: function () { location.hash = '#sessions'; } } : { label: 'Enter join code', fn: focusSession };
  return [pagehead('No session selected', 'Git and Activity read one session at a time.'),
    sheet('Session', '', [empty('Pick a session', S.admin ? 'There is no session on this server yet. Create one from Eden.' : 'Enter the join code above. It is the code shown in the EEM window in Arma.', 'branch', act)])];
}
function needToken(what, text) {
  return sheet(what, '', [empty('Admin token needed', text, 'lock', { label: 'Enter token', fn: focusToken })]);
}
function viewGit(d) {
  var rows = (d.branches || []).map(function (b) {
    var who = (d.byBranch && d.byBranch[b.name]) || [];
    return h('tr', null, [
      td([h('span', { class: 'mono' }, [b.name]), ' ', b.merged ? stamp('merged', 'blue') : null]),
      td(who.length ? who.join(', ') : h('span', { class: 'dim' }, ['nobody'])),
      td(String(b.base), 'num'), td(String(b.head), 'num'), td(String(b.commits), 'num'),
      td(h('span', { class: 'dim' }, [b.by || '']))
    ]);
  });
  var snaps = (d.snapshots || []).slice().reverse().map(function (s) {
    return h('tr', null, [td(h('span', { class: 'mono' }, [String(s.revision)])), td(s.label || h('span', { class: 'dim' }, ['unlabelled'])), td(h('span', { class: 'mono dim' }, [String(s.digest || '').slice(0, 10)])), td(h('span', { class: 'dim' }, [s.createdAt ? ago(s.createdAt) : '']))]);
  });
  var snapTool = S.admin ? [h('button', { class: 'btn primary sm', type: 'button', on: { click: function () { act('/admin/api/snapshot', { sessionId: S.sid, label: 'admin' }, 'Snapshot taken'); } } }, ['Take snapshot'])] : null;
  return [
    pagehead('Git', 'Branches and snapshots of ' + S.sid + '. Read-only: switching and merging happen in Eden, where the mission is.'),
    sheet('Branches', 'revision ' + d.revision, [
      rows.length ? table([{ t: 'Branch', w: '26%' }, { t: 'On it', w: '24%' }, { t: 'Base', num: 1, w: '9%' }, { t: 'Head', num: 1, w: '9%' }, { t: 'Commits', num: 1, w: '10%' }, { t: 'By', w: '22%' }], rows)
        : empty('No branches yet', 'Everyone is on main.', 'branch')
    ], true),
    sheet('Snapshots', String((d.snapshots || []).length) + ' saved', [
      snaps.length ? table([{ t: 'Rev', w: '26%' }, { t: 'Label', w: '24%' }, { t: 'Digest', w: '28%' }, { t: 'Taken', w: '22%' }], snaps) : empty('No snapshots yet', 'Save one from the EEM window in Eden.', 'camera')
    ], true, snapTool)
  ];
}
function viewActivity(d, presence) {
  var byId = {}; (presence || []).forEach(function (p) { byId[p.clientId] = p; });
  var authors = (d.authors || []).map(function (a) {
    var p = byId[a.clientId];
    return h('tr', null, [td([pin(pencil(p && p.color)), a.name]), td(h('span', { class: 'dim' }, [a.role])), td(String(a.ops), 'num'), td(String(a.entities), 'num'), td(h('span', { class: 'dim' }, [a.lastAt ? ago(a.lastAt) : '']))]);
  });
  var entries = d.entries || [];
  var feed = entries.map(function (e) {
    var p = byId[e.clientId]; var col = pencil(p && p.color);
    return h('li', { style: '--ac:' + col }, [
      h('span', { class: 't', title: new Date(e.at).toLocaleString() }, [e.at ? clock(e.at) : '']),
      h('span', { class: 'x' }, [pin(col), h('b', null, [e.author]), ' ', e.text, e.conflict ? ' ' : null, e.conflict ? stamp('conflict', 'red', 'warning') : null]),
      h('span', null, [h('span', { class: 'rev' }, ['rev ' + e.revision]), e.branch && e.branch !== 'main' ? h('span', { class: 'dim' }, [' ' + e.branch]) : null])
    ]);
  });
  if (entries.length >= S.limit && d.total > entries.length) {
    feed.push(h('li', { class: 'more' }, [h('button', { class: 'btn', type: 'button', on: { click: function () { S.limit += 80; S.sig = ''; refresh(); } } }, ['Load older'])]));
  }
  return [
    pagehead('Activity', 'Who changed what in ' + S.sid + ', newest first.'),
    sheet('Feed', d.total + ' changes in total', [feed.length ? h('ul', { class: 'feed', style: 'margin:0 -24px' }, feed) : empty('Nothing yet', 'Changes show up here as people edit.', 'clock')], false),
    sheet('People', '', [authors.length ? table([{ t: 'Name', w: '30%' }, { t: 'Role', w: '20%' }, { t: 'Changes', num: 1, w: '14%' }, { t: 'Objects', num: 1, w: '14%' }, { t: 'Last', w: '22%' }], authors) : empty('No edits recorded', 'Nobody has changed anything in this session.', 'user')], true)
  ];
}
function logKind(e) {
  if (/error|denied|fail/.test(e.kind)) return 'error';
  if (/snap/.test(e.kind)) return 'snapshot';
  if (/join|leave|kick|client|session|close/.test(e.kind)) return 'join';
  return 'other';
}
function viewSessions(o, log) {
  if (!S.admin) {
    return [pagehead('Sessions', 'Every session on this server.'), needToken('Sessions', 'The list of every session on the server is restricted. Apply the admin token above, or open your own session with its join code.')];
  }
  var online = 0;
  S.sessions.forEach(function (s) { online += s.players.filter(function (p) { return p.connected; }).length; });
  var tiles = h('div', { class: 'tiles' }, [
    ['Sessions', String(S.sessions.length)], ['Players online', String(online)], ['Server uptime', S.up < 60 ? 'just started' : upText(S.up).replace('up ', '')], ['Version', 'EEM ' + S.eem]
  ].map(function (t) { return h('div', { class: 'tile' }, [h('span', null, [t[0]]), h('b', null, [t[1]])]); }));
  var rows = S.sessions.map(function (s) {
    var on = s.players.filter(function (p) { return p.connected; }).length;
    var isCur = s.sessionId === S.sid;
    var tr = h('tr', isCur ? { class: 'cur', 'aria-current': 'true' } : null, [
      td([h('span', { class: 'mono' }, [s.sessionId]), s.hasPassword ? ' ' : null, s.hasPassword ? stamp('password', 'dim', 'lock') : null]),
      td(h('span', { class: 'code' }, [s.code || '-'])),
      td(on + ' / ' + s.maxPlayers, 'num'), td(String(s.revision), 'num'),
      td(h('span', { class: 'dim' }, [ago(s.createdAt)]), 'hs'),
      td(h('div', { class: 'acts' }, [
        isCur ? null : h('button', { class: 'btn sm accent', type: 'button', on: { click: function () { S.sid = s.sessionId; S.limit = 80; S.sig = ''; keep(); drawContext(); location.hash = '#git'; } } }, ['Show']),
        h('button', { class: 'btn sm ghost', type: 'button', on: { click: function () { act('/admin/api/snapshot', { sessionId: s.sessionId, label: 'admin' }, 'Snapshot taken'); } } }, ['Snapshot']),
        h('button', { class: 'btn sm danger gap', type: 'button', on: { click: function () { if (confirm('Close session ' + s.sessionId + '? Clients are dropped. Snapshots stay on disk.')) act('/admin/api/close', { sessionId: s.sessionId }, 'Session closed'); } } }, ['Close'])
      ]))
    ]);
    return tr;
  });
  var cur = S.sessions.filter(function (s) { return s.sessionId === S.sid; })[0];
  var players = cur ? cur.players.map(function (p) {
    return h('tr', null, [td(p.name), td(h('span', { class: 'dim' }, [p.role])), td(h('span', { class: 'st ' + (p.connected ? 'green' : '') }, [h('i'), p.connected ? (p.ready ? 'Ready' : 'Online') : 'Offline'])),
      td(h('div', { class: 'acts' }, [h('button', { class: 'btn sm danger', type: 'button', on: { click: function () { if (confirm('Remove ' + p.name + ' from the session?')) act('/admin/api/kick', { sessionId: cur.sessionId, clientId: p.clientId }, p.name + ' removed'); } } }, ['Kick'])]))]);
  }) : [];
  var shown = (log || []).filter(function (e) { return S.logf === 'all' || logKind(e) === S.logf; });
  var lines = shown.map(function (e) {
    var cls = logKind(e) === 'error' ? 'e' : 'k';
    return h('div', { class: 'ln' }, [h('span', { class: 'd' }, [clock(e.t)]), h('span', { class: cls }, [e.kind]), h('span', null, [(e.sessionId ? e.sessionId + ' ' : '') + (e.msg || '')])]);
  });
  var bar = h('div', { class: 'logbar', role: 'group', 'aria-label': 'Filter the log' }, [['all', 'All'], ['join', 'Join'], ['snapshot', 'Snapshot'], ['error', 'Error']].map(function (f) {
    return h('button', { class: 'btn', type: 'button', 'aria-pressed': S.logf === f[0] ? 'true' : 'false', on: { click: function () { S.logf = f[0]; S.sig = ''; refresh(); } } }, [f[1]]);
  }).concat([h('button', { class: 'btn ghost', type: 'button', on: { click: function () {
    var txt = shown.map(function (e) { return clock(e.t) + ' ' + e.kind + ' ' + (e.sessionId || '') + ' ' + (e.msg || ''); }).join('\n');
    try { navigator.clipboard.writeText(txt).then(function () { toast('Log copied', 'ok'); }, function () { toast('Copy refused by the browser', 'bad'); }); } catch (e2) { toast('Copy refused by the browser', 'bad'); }
  } } }, ['Copy'])]));
  return [
    pagehead('Sessions', 'What is running on this server, and who is in it.'),
    tiles,
    sheet('Sessions', String(S.sessions.length) + ' on this server', [rows.length ? table([{ t: 'Session', w: '28%' }, { t: 'Code', w: '12%' }, { t: 'Online', num: 1, w: '10%' }, { t: 'Rev', num: 1, w: '8%' }, { t: 'Created', w: '14%', cls: 'hs' }, { t: '', w: '28%' }], rows) : empty('No sessions', 'Create one from Eden and it appears here.', 'inbox')], true),
    cur ? sheet('Players in ' + cur.sessionId, '', [players.length ? table([{ t: 'Name', w: '34%' }, { t: 'Role', w: '22%' }, { t: 'State', w: '22%' }, { t: '', w: '22%' }], players) : empty('Nobody has joined', 'Players appear here once they connect.', 'user')], true) : null,
    h('section', { class: 'sheet' }, [h('div', { class: 'sheet-h' }, [h('h2', null, ['Event log']), bar]),
      h('div', { class: 'log', id: 'logbox', tabindex: '0', role: 'log', 'aria-label': 'Event log, newest at the bottom' }, lines.length ? lines : [h('span', { class: 'd' }, [S.logf === 'all' ? 'No events yet.' : 'No events of this kind.'])])])
  ];
}
function viewClients(d) {
  var head = pagehead('Clients', 'Every connected game, placed in a session or not. This view is read-only; remove a player from Sessions.');
  if (d.error) return [head, needToken('Clients', 'Every connected game, including the ones not in a session yet, is listed for the admin only.')];
  var known = {};
  S.sessions.forEach(function (s) { s.players.forEach(function (p) { known[p.clientId] = { name: p.name, role: p.role }; }); });
  var rows = (d.clients || []).map(function (c) {
    var k = known[c.clientId];
    return h('tr', null, [
      td(h('div', { class: 'who' }, [h('b', null, [k ? k.name : 'Unplaced game']), h('span', { class: 'mono dim' }, [c.clientId])])),
      td(h('span', { class: 'dim' }, [k ? k.role : '-'])),
      td(h('span', { class: 'st ' + (c.listening ? 'blue' : 'green') }, [h('i'), c.listening ? 'Not placed' : 'In session'])),
      td(c.sessionId ? h('span', { class: 'mono' }, [c.sessionId]) : h('span', { class: 'dim' }, ['-'])),
      td(h('div', { class: 'acts' }, [c.sessionId ? h('button', { class: 'btn sm danger', type: 'button', on: { click: function () { if (confirm('Remove ' + (k ? k.name : c.clientId) + ' from the session?')) act('/admin/api/kick', { sessionId: c.sessionId, clientId: c.clientId }, 'Client removed'); } } }, ['Kick']) : null]))
    ]);
  });
  return [head, sheet('Connected games', String(rows.length) + ' online', [rows.length ? table([{ t: 'Client', w: '32%' }, { t: 'Role', w: '14%' }, { t: 'State', w: '18%' }, { t: 'Session', w: '20%' }, { t: '', w: '16%' }], rows) : empty('Nobody is connected', 'Games appear here when they reach this server.', 'user')], true)];
}

/* ---------- actions ---------- */
function act(path, body, okText) {
  api(path, body).then(function (r) {
    if (r && r.error) toast('Refused: ' + r.error, 'bad'); else toast(okText, 'ok');
    S.sig = ''; refresh();
  });
}

/* ---------- render loop ---------- */
function render(nodes, raw) {
  // Skip the swap when the data and the 30 s time bucket are unchanged, so
  // focus, hover and scroll survive the 3 s poll.
  var sig = S.view + '|' + S.sid + '|' + S.logf + '|' + S.limit + '|' + S.admin + '|' + Math.floor(Date.now() / 30000) + '|' + JSON.stringify(raw);
  $('banner').hidden = true; $('main').className = '';
  if (sig === S.sig) return;
  S.sig = sig;
  var main = $('main'); var keepTop = window.scrollY; var box = $('logbox'); var atEnd = !box || box.scrollTop + box.clientHeight >= box.scrollHeight - 8; var keepScroll = box ? box.scrollTop : 0;
  main.textContent = '';
  nodes.forEach(function (n) { if (n) main.appendChild(n); });
  window.scrollTo(0, keepTop);
  var nb = $('logbox'); if (nb) nb.scrollTop = atEnd ? nb.scrollHeight : keepScroll;
}
var progT = 0;
function busy(on) {
  S.busy = on; clearTimeout(progT);
  if (on) progT = setTimeout(function () { $('prog').className = 'prog on'; }, 400);
  else $('prog').className = 'prog';
}
function refresh() {
  if (S.busy) return Promise.resolve();
  busy(true);
  var v = S.view;
  [].forEach.call($('nav').children, function (a) { if (a.dataset && a.dataset.v === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  drawContext();
  var done = function (nodes, raw) { busy(false); if (v === S.view) render(nodes, raw); };
  var fail = function () {
    busy(false); live(false, 'unreachable');
    $('bannertxt').textContent = 'The server did not answer. Showing the last data.'; $('banner').hidden = false; $('main').className = 'stale';
  };
  var soft = function (nodes, raw) { S.sig = ''; done(nodes, raw); };
  if (v === 'sessions') {
    return loadAccess().then(function () {
      if (!S.admin) return done(viewSessions(), 'anon');
      return api('/admin/api/log?since=0').then(function (l) { done(viewSessions(null, l.log || []), [S.sessions, l.log, S.up < 60]); });
    }).catch(fail);
  }
  if (v === 'clients') return loadAccess().then(function () { return api('/admin/api/clients'); }).then(function (d) { done(viewClients(d), [d, S.sessions]); }).catch(fail);
  if (!S.sid) return Promise.resolve(soft(needSession(), 'none'));
  if (v === 'activity') {
    return Promise.all([api('/admin/api/activity' + q('&limit=' + S.limit)), api('/admin/api/presence' + q())]).then(function (r) {
      if (r[0].error) return soft([pagehead('Activity', ''), sheet('Activity', '', [empty(r[0].error === 'admin-denied' ? 'Session code needed' : 'Session not found', 'Enter the join code above, or apply the admin token.', 'lock', { label: 'Enter token', fn: focusToken })])], 'err');
      done(viewActivity(r[0], r[1].presence), r);
    }).catch(fail);
  }
  return api('/admin/api/git' + q()).then(function (d) {
    if (d.error) return soft([pagehead('Git', ''), sheet('Git', '', [empty(d.error === 'admin-denied' ? 'Session code needed' : 'Session not found', 'Enter the join code above, or apply the admin token.', 'lock', { label: 'Enter token', fn: focusToken })])], 'err');
    done(viewGit(d), d);
  }).catch(fail);
}
function route() {
  S.view = viewFromHash(location.hash);
  // With no explicit view, a visitor who holds only a join code lands on Git:
  // the server-wide views are closed to them.
  if (!/^#(git|activity|sessions|clients|status|overview)/.test(location.hash) && !S.admin && S.sid) S.view = 'git';
  S.sig = ''; ctxSig = ''; refresh();
}

$('tokgo').addEventListener('click', function () {
  S.token = $('token').value.trim(); keep(); S.tokBad = false; S.sig = ''; ctxSig = '';
  loadAccess().then(function () { if (!S.admin && S.token) { S.tokBad = true; ctxSig = ''; drawContext(); } refresh(); }).catch(function () { live(false, 'unreachable'); });
});
$('token').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('tokgo').click(); });
$('token').addEventListener('input', function () { $('tokgo').className = 'btn' + ($('token').value.trim() !== S.token ? ' primary' : ''); });
$('tokshow').addEventListener('click', function () {
  var t = $('token'); var on = t.type === 'password'; t.type = on ? 'text' : 'password';
  $('tokshow').textContent = on ? 'Hide' : 'Show'; $('tokshow').setAttribute('aria-pressed', on ? 'true' : 'false');
});
$('signout').addEventListener('click', function () {
  S.token = ''; S.admin = false; S.sessions = []; S.sid = ''; $('token').value = ''; keep(); S.sig = ''; ctxSig = '';
  loadAccess().then(route).catch(function () { live(false, 'unreachable'); });
});
$('retry').addEventListener('click', function () { S.busy = false; S.sig = ''; loadAccess().catch(function () {}).then(refresh); });
$('token').value = S.token;
window.addEventListener('hashchange', route);
S.view = viewFromHash(location.hash);
drawContext();
loadAccess().then(function () { if (!S.admin && S.code) return resolveCode(); }).catch(function () { live(false, 'unreachable'); }).then(route);
setInterval(function () { if (!document.hidden) { if (S.view !== 'sessions' && S.view !== 'clients') loadAccess().catch(function () {}); refresh(); } }, 3000);
</script></body></html>`;

module.exports = { PAGE };
