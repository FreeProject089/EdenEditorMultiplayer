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
// The view is chosen by the URL hash (#git, #activity, #sessions, #clients).
// The in-game button opens /admin/#<view>, so viewFromHash is the contract
// between the addon and this page. It is fenced by two marker comments so
// tests/admin.test.ts can extract it and run it on its own.

const PAGE = String.raw`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark">
<title>EEM Console</title>
<style>
:root{
  --table:#12140f; --table-2:#181b14; --table-line:#2b2f24; --table-txt:#d9d6c4; --table-dim:#8e8b78;
  --paper:#ece5d2; --paper-2:#e0d8c2; --ink:#1b1d17; --ink-dim:#5d5a4a; --grid:#c9c0a6;
  --amber:#ffb000; --amber-ink:#5c3f00; --red:#c8452f; --red-ink:#a3361f; --blue:#2f6f8f; --green:#3f7d3a; --green-ink:#2e6a2a;
  --sans:"Segoe UI",system-ui,-apple-system,"Helvetica Neue",Arial,sans-serif;
  --mono:ui-monospace,"Cascadia Mono",Consolas,"SFMono-Regular",Menlo,monospace;
  --gutter:20px; --r:2px;
}
*{box-sizing:border-box}
html{background:var(--table)}
body{margin:0;background:var(--table);color:var(--table-txt);font:14px/1.5 var(--sans);min-height:100vh;
  background-image:linear-gradient(rgba(255,255,255,.022) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.022) 1px,transparent 1px);
  background-size:32px 32px}
a{color:inherit}
button,input,select{font:inherit;color:inherit}
:focus-visible{outline:2px solid var(--amber);outline-offset:2px}

/* ---- top bar ---- */
.bar{background:#0c0d0a;border-bottom:1px solid var(--table-line)}
.bar-in{max-width:1180px;margin:0 auto;padding:0 var(--gutter);display:flex;align-items:center;gap:24px;min-height:52px;flex-wrap:wrap}
.brand{display:flex;align-items:baseline;gap:10px;padding:10px 0}
.brand b{font-size:17px;letter-spacing:.14em;color:var(--amber);font-weight:700}
.brand span{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--table-dim)}
nav{display:flex;gap:4px;flex:1;overflow-x:auto}
nav a{display:block;padding:15px 12px 13px;text-decoration:none;color:var(--table-dim);font-size:13px;letter-spacing:.06em;text-transform:uppercase;border-bottom:2px solid transparent}
nav a:hover{color:var(--table-txt)}
nav a[aria-current=page]{color:var(--table-txt);border-bottom-color:var(--amber)}
.live{margin-left:auto;display:flex;align-items:center;gap:8px;font-size:12px;color:var(--table-dim);font-family:var(--mono)}
.dot{width:8px;height:8px;border-radius:50%;background:var(--table-dim)}
.live.on .dot{background:var(--amber);animation:pulse 2.4s ease-in-out infinite}
.live.off .dot{background:var(--red)}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.35}}

/* ---- context bar ---- */
.ctx{max-width:1180px;margin:0 auto;padding:16px var(--gutter) 0}
.ctx-in{display:flex;gap:20px 28px;flex-wrap:wrap;align-items:flex-end;padding:14px 16px;border:1px solid var(--table-line);background:var(--table-2)}
.field{display:flex;flex-direction:column;gap:5px}
.field label{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--table-dim)}
.field .in{display:flex;gap:8px}
.ctl{height:34px;background:#0c0d0a;border:1px solid var(--table-line);border-radius:var(--r);padding:0 10px;min-width:0}
input.ctl{width:190px;font-family:var(--mono);font-size:13px}
select.ctl{width:300px;max-width:100%;font-family:var(--mono);font-size:13px}
.ctl:hover{border-color:#464b3a}
.access{margin-left:auto;font-size:12px;color:var(--table-dim);max-width:340px;line-height:1.4;align-self:center}
.access b{color:var(--table-txt);font-weight:600}

/* ---- buttons ---- */
.btn{height:34px;padding:0 14px;border-radius:var(--r);border:1px solid var(--table-line);background:#23261d;color:var(--table-txt);cursor:pointer;font-size:13px;white-space:nowrap}
.btn:hover{border-color:#5a604a;background:#2a2e23}
.btn.primary{background:var(--amber);border-color:var(--amber);color:#1b1400;font-weight:600}
.btn.primary:hover{background:#ffc233;border-color:#ffc233}
.btn.sm{height:28px;padding:0 10px;font-size:12px}
.sheet .btn{background:var(--paper-2);border-color:var(--grid);color:var(--ink)}
.sheet .btn:hover{border-color:var(--ink);background:#d6cdb4}
.sheet .btn.danger{color:var(--red-ink);border-color:#c98a7d}
.sheet .btn.danger:hover{background:var(--red);border-color:var(--red);color:#fff}
.btn[disabled]{opacity:.45;cursor:default}

/* ---- sheets ---- */
main{max-width:1180px;margin:0 auto;padding:16px var(--gutter) 56px;display:grid;grid-template-columns:minmax(0,1fr);gap:16px}
.cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
@media (max-width:640px){nav{order:3;flex-basis:100%}.brand{padding:12px 0 0}.live{padding-top:12px}input.ctl{width:100%}.field,.field .in{width:100%}}
@media (max-width:860px){.cols{grid-template-columns:minmax(0,1fr)}.access{margin-left:0;max-width:none}}
.sheet{position:relative;background:var(--paper);color:var(--ink);border-radius:var(--r);box-shadow:0 1px 0 rgba(0,0,0,.5),0 10px 24px -12px rgba(0,0,0,.7);min-width:0}
.sheet::before,.sheet::after{content:"";position:absolute;width:9px;height:9px;border:solid var(--grid);pointer-events:none}
.sheet::before{top:6px;left:6px;border-width:1px 0 0 1px}
.sheet::after{bottom:6px;right:6px;border-width:0 1px 1px 0}
.sheet-h{display:flex;align-items:baseline;gap:12px;padding:16px 22px 10px;border-bottom:1px solid var(--grid)}
.sheet-h h2{margin:0;font-size:12px;letter-spacing:.14em;text-transform:uppercase;font-weight:700;color:var(--ink)}
.sheet-h .sub{color:var(--ink-dim);font-size:12px;margin-left:auto;text-align:right}
.sheet-b{padding:6px 22px 18px}
.sheet-b.flush{padding:0 0 6px}
.note{margin:0;padding:12px 22px;font-size:13px;color:var(--ink-dim);border-top:1px solid var(--grid)}

table{width:100%;border-collapse:collapse;font-size:13px}
th{text-align:left;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-dim);font-weight:600;padding:10px 12px;background:var(--paper-2);border-bottom:1px solid var(--grid);white-space:nowrap}
td{padding:10px 12px;border-bottom:1px solid var(--grid);vertical-align:middle}
tr:last-child td{border-bottom:0}
th:first-child,td:first-child{padding-left:22px}
th:last-child,td:last-child{padding-right:22px}
.num{text-align:right;font-family:var(--mono);font-variant-numeric:tabular-nums}
.mono{font-family:var(--mono);font-size:12.5px}
.dim{color:var(--ink-dim)}
.acts{display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap}
.tablewrap{overflow-x:auto}

/* stamps: flat, rectangular, not interactive */
.stamp{display:inline-block;padding:1px 7px;border:1px solid currentColor;border-radius:1px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;line-height:1.5;vertical-align:1px}
.stamp.amber{color:var(--amber-ink);background:rgba(255,176,0,.28);border-color:#b98000}
.stamp.green{color:var(--green-ink)}
.stamp.red{color:var(--red-ink)}
.stamp.blue{color:var(--blue)}
.stamp.dim{color:var(--ink-dim)}
.pin{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:8px;vertical-align:-1px;box-shadow:0 0 0 1px rgba(27,29,23,.35)}
.code{font-family:var(--mono);font-weight:700;letter-spacing:.12em}

/* feed */
.feed{list-style:none;margin:0;padding:0}
.feed li{display:grid;grid-template-columns:76px minmax(0,1fr) auto;gap:14px;padding:10px 22px;border-bottom:1px solid var(--grid);align-items:baseline}
.feed li:last-child{border-bottom:0}
.feed .t{font-family:var(--mono);font-size:12px;color:var(--ink-dim)}
.feed .x{min-width:0;overflow-wrap:anywhere}
.feed .r{font-family:var(--mono);font-size:12px;color:var(--ink-dim);white-space:nowrap}
@media (max-width:560px){.feed li{grid-template-columns:minmax(0,1fr);gap:2px}.feed .r{white-space:normal}}

/* empty and message states */
.empty{padding:34px 22px;text-align:center;color:var(--ink-dim)}
.empty b{display:block;color:var(--ink);font-size:15px;margin-bottom:4px}
.msg{padding:12px 22px;font-size:13px;border-bottom:1px solid var(--grid)}
.msg.bad{color:var(--red-ink)} .msg.ok{color:var(--green-ink)}
.toast{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);background:#0c0d0a;border:1px solid var(--table-line);border-left:3px solid var(--blue);color:var(--table-txt);padding:9px 16px;font-size:13px;border-radius:var(--r);max-width:min(92vw,560px);z-index:5}
.toast.bad{border-left-color:var(--red)} .toast.ok{border-left-color:var(--green)}

/* event log: the one dark sheet */
.log{margin:0;padding:12px 22px 14px;background:#0c0d0a;color:var(--table-txt);font:12px/1.55 var(--mono);white-space:pre-wrap;overflow-wrap:anywhere;max-height:280px;overflow-y:auto;border-radius:0 0 var(--r) var(--r)}
.log .k{color:var(--amber)} .log .e{color:var(--red)} .log .d{color:var(--table-dim)}

@media (prefers-reduced-motion:reduce){.live.on .dot{animation:none}}
</style></head><body>
<div class="bar"><div class="bar-in">
  <div class="brand"><b>EEM</b><span>Console</span></div>
  <nav id="nav" aria-label="Views">
    <a href="#git" data-v="git">Git</a>
    <a href="#activity" data-v="activity">Activity</a>
    <a href="#sessions" data-v="sessions">Sessions</a>
    <a href="#clients" data-v="clients">Clients</a>
  </nav>
  <div class="live" id="live" role="status"><span class="dot"></span><span id="livetxt">connecting</span></div>
</div></div>

<div class="ctx"><div class="ctx-in">
  <div class="field" id="f-sess"><label for="sesspick">Session</label>
    <div class="in" id="sessbox"></div></div>
  <div class="field"><label for="token">Admin token</label>
    <div class="in"><input class="ctl" id="token" type="password" autocomplete="off" placeholder="optional" aria-describedby="access">
    <button class="btn" id="tokgo" type="button">Apply</button></div></div>
  <p class="access" id="access"></p>
</div></div>

<main id="main"></main>
<div class="toast" id="toast" hidden></div>

<script>
'use strict';
/*VIEW-BEGIN*/
function viewFromHash(h) {
  var m = /^#?([a-z0-9_-]{1,24})/.exec(String(h || ''));
  var v = m ? m[1] : '';
  if (v === 'status' || v === 'overview') v = 'sessions';
  if (v === 'git' || v === 'activity' || v === 'sessions' || v === 'clients') return v;
  return 'git';
}
/*VIEW-END*/

var $ = function (id) { return document.getElementById(id); };
var S = { token: '', code: '', sid: '', admin: false, open: false, sessions: [], view: 'git', busy: false };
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
function stamp(text, cls) { return h('span', { class: 'stamp ' + cls }, [text]); }
function ago(t) {
  if (!t) return '';
  var s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return s + 's ago';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  return Math.floor(s / 86400) + 'd ago';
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

function sheet(title, sub, body, flush) {
  return h('section', { class: 'sheet' }, [
    h('div', { class: 'sheet-h' }, [h('h2', null, [title]), sub ? h('span', { class: 'sub' }, [sub]) : null]),
    h('div', { class: flush ? 'sheet-b flush' : 'sheet-b' }, body)
  ]);
}
function empty(title, text) { return h('div', { class: 'empty' }, [h('b', null, [title]), text]); }
function table(cols, rows) {
  return h('div', { class: 'tablewrap' }, [h('table', null, [
    h('thead', null, [h('tr', null, cols.map(function (c) { return h('th', c.num ? { class: 'num' } : null, [c.t]); }))]),
    h('tbody', null, rows)
  ])]);
}
function td(kids, cls) { return h('td', cls ? { class: cls } : null, Array.isArray(kids) ? kids : [kids]); }

/* ---------- context bar ---------- */
var ctxSig = '';
function drawContext() {
  // Redrawn only when something it shows changed: rebuilding a <select> while
  // the person has it open would close it under their hand.
  var sig = [S.admin, S.open, S.sid, S.sessions.map(function (s) { return s.sessionId + s.players.filter(function (p) { return p.connected; }).length; }).join(',')].join('|');
  if (sig === ctxSig) return;
  ctxSig = sig;
  var box = $('sessbox'); box.textContent = '';
  if (S.admin && S.sessions.length) {
    var sel = h('select', { class: 'ctl', id: 'sesspick', 'aria-label': 'Session' }, S.sessions.map(function (s) {
      return h('option', { value: s.sessionId }, [s.sessionId + '  (' + s.players.filter(function (p) { return p.connected; }).length + ' online)']);
    }));
    sel.value = S.sid;
    sel.addEventListener('change', function () { S.sid = sel.value; keep(); refresh(); });
    box.appendChild(sel);
  } else {
    var inp = h('input', { class: 'ctl', id: 'sesspick', placeholder: 'join code', maxlength: '12', autocomplete: 'off', spellcheck: 'false', value: S.code });
    var go = function () { S.code = inp.value.trim().toUpperCase(); resolveCode(); };
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
    box.appendChild(inp);
    box.appendChild(h('button', { class: 'btn', type: 'button', on: { click: go } }, ['Open']));
  }
  var a = $('access'); a.textContent = '';
  if (S.admin) a.appendChild(h('span', null, [h('b', null, [S.open ? 'Open server. ' : 'Admin access. ']), S.open ? 'No admin token is set on this server, so every action is available.' : 'All sessions and actions are available.']));
  else if (S.sid) a.appendChild(h('span', null, [h('b', null, ['Read-only access. ']), 'Opened with the session code. Sessions, clients and actions need the admin token.']));
  else a.appendChild(h('span', null, [h('b', null, ['Enter your session code ']), 'to read its branches and activity, or apply the admin token for everything.']));
}
function resolveCode() {
  ctxSig = '';
  if (!S.code) { S.sid = ''; keep(); drawContext(); refresh(); return Promise.resolve(); }
  return api('/admin/api/session').then(function (r) {
    if (r && r.session) { S.sid = r.session.sessionId; keep(); }
    else { S.sid = ''; toast('No session matches that code, or it is password-protected.', 'bad'); }
    drawContext(); refresh();
  });
}

/* ---------- data ---------- */
function loadAccess() {
  return api('/admin/api/overview').then(function (o) {
    if (o && !o.error) {
      S.admin = true; S.open = !S.token; S.sessions = o.sessions || [];
      S.meta = 'EEM ' + o.eem + ' - up ' + Math.floor(o.uptime / 60) + ' min';
      if (!S.sid || !S.sessions.some(function (s) { return s.sessionId === S.sid; })) S.sid = S.sessions.length ? S.sessions[0].sessionId : '';
      keep();
    } else { S.admin = false; S.open = false; S.sessions = []; }
    live(true, S.admin ? S.meta : 'connected');
    drawContext();
  }).catch(function () { live(false, 'unreachable'); });
}
function live(ok, text) { $('live').className = 'live ' + (ok ? 'on' : 'off'); $('livetxt').textContent = text; }

/* ---------- views ---------- */
function needSession() {
  return sheet('Session', '', [empty('No session selected', S.admin ? 'There is no session on this server yet. Create one from Eden.' : 'Enter the join code above. It is the code shown in the EEM window in Arma.')]);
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
  return [
    sheet('Branches', 'revision ' + d.revision, [
      rows.length ? table([{ t: 'Branch' }, { t: 'On it' }, { t: 'Base', num: 1 }, { t: 'Head', num: 1 }, { t: 'Commits', num: 1 }, { t: 'By' }], rows)
        : empty('No branches yet', 'Everyone is on main.')
    ], true),
    sheet('Snapshots', String((d.snapshots || []).length) + ' saved', [
      snaps.length ? table([{ t: 'Rev' }, { t: 'Label' }, { t: 'Digest' }, { t: 'Taken' }], snaps) : empty('No snapshots yet', 'Save one from the EEM window in Eden.')
    ], true),
    h('p', { class: 'dim', style: 'margin:0;font-size:13px' }, ['This view only reads. Switching and merging branches happen in Eden, where the mission is.'])
  ];
}
function viewActivity(d, presence) {
  var byId = {}; (presence || []).forEach(function (p) { byId[p.clientId] = p; });
  var authors = (d.authors || []).map(function (a) {
    var p = byId[a.clientId];
    return h('tr', null, [td([pin(pencil(p && p.color)), a.name]), td(h('span', { class: 'dim' }, [a.role])), td(String(a.ops), 'num'), td(String(a.entities), 'num'), td(h('span', { class: 'dim' }, [a.lastAt ? ago(a.lastAt) : '']))]);
  });
  var feed = (d.entries || []).map(function (e) {
    var p = byId[e.clientId];
    return h('li', null, [
      h('span', { class: 't', title: new Date(e.at).toLocaleString() }, [e.at ? clock(e.at) : '']),
      h('span', { class: 'x' }, [pin(pencil(p && p.color)), h('b', null, [e.author]), ' ', e.text, e.conflict ? ' ' : null, e.conflict ? stamp('conflict', 'red') : null]),
      h('span', { class: 'r' }, ['r' + e.revision + (e.branch && e.branch !== 'main' ? ' - ' + e.branch : '')])
    ]);
  });
  return [
    sheet('Feed', d.total + ' changes in total', [feed.length ? h('ul', { class: 'feed', style: 'margin:0 -22px' }, feed) : empty('Nothing yet', 'Changes show up here as people edit.')], false),
    sheet('People', '', [authors.length ? table([{ t: 'Name' }, { t: 'Role' }, { t: 'Changes', num: 1 }, { t: 'Objects', num: 1 }, { t: 'Last' }], authors) : empty('No edits recorded', 'Nobody has changed anything in this session.')], true)
  ];
}
function viewSessions(o, log) {
  if (!S.admin) {
    return [sheet('Sessions', '', [empty('Admin token needed', 'The list of every session on the server is restricted. Apply the admin token above, or open your own session with its join code.')])];
  }
  var rows = S.sessions.map(function (s) {
    var online = s.players.filter(function (p) { return p.connected; }).length;
    return h('tr', null, [
      td([h('span', { class: 'mono' }, [s.sessionId]), s.hasPassword ? ' ' : null, s.hasPassword ? stamp('password', 'dim') : null, s.sessionId === S.sid ? ' ' : null, s.sessionId === S.sid ? stamp('shown', 'amber') : null]),
      td(h('span', { class: 'code' }, [s.code || '-'])),
      td(online + ' / ' + s.maxPlayers, 'num'), td(String(s.revision), 'num'),
      td(h('span', { class: 'dim' }, [ago(s.createdAt)])),
      td(h('div', { class: 'acts' }, [
        h('button', { class: 'btn sm', type: 'button', on: { click: function () { S.sid = s.sessionId; keep(); drawContext(); location.hash = '#git'; } } }, ['Show']),
        h('button', { class: 'btn sm', type: 'button', on: { click: function () { act('/admin/api/snapshot', { sessionId: s.sessionId, label: 'admin' }, 'Snapshot taken'); } } }, ['Snapshot']),
        h('button', { class: 'btn sm danger', type: 'button', on: { click: function () { if (confirm('Close session ' + s.sessionId + '? Clients are dropped. Snapshots stay on disk.')) act('/admin/api/close', { sessionId: s.sessionId }, 'Session closed'); } } }, ['Close'])
      ]))
    ]);
  });
  var cur = S.sessions.filter(function (s) { return s.sessionId === S.sid; })[0];
  var players = cur ? cur.players.map(function (p) {
    return h('tr', null, [td(p.name), td(h('span', { class: 'dim' }, [p.role])), td(p.connected ? stamp(p.ready ? 'ready' : 'online', 'green') : stamp('offline', 'dim')),
      td(h('div', { class: 'acts' }, [h('button', { class: 'btn sm danger', type: 'button', on: { click: function () { if (confirm('Remove ' + p.name + ' from the session?')) act('/admin/api/kick', { sessionId: cur.sessionId, clientId: p.clientId }, p.name + ' removed'); } } }, ['Kick'])]))]);
  }) : [];
  var lines = (log || []).map(function (e) {
    return h('div', null, [h('span', { class: 'd' }, [clock(e.t) + ' ']), h('span', { class: /error|denied|fail/.test(e.kind) ? 'e' : 'k' }, [e.kind]), ' ' + (e.sessionId ? e.sessionId + ' ' : '') + (e.msg || '')]);
  });
  return [
    sheet('Sessions', String(S.sessions.length) + ' on this server', [rows.length ? table([{ t: 'Session' }, { t: 'Code' }, { t: 'Online', num: 1 }, { t: 'Rev', num: 1 }, { t: 'Created' }, { t: '' }], rows) : empty('No sessions', 'Create one from Eden and it appears here.')], true),
    cur ? sheet('Players in ' + cur.sessionId, '', [players.length ? table([{ t: 'Name' }, { t: 'Role' }, { t: 'State' }, { t: '' }], players) : empty('Nobody has joined', '')], true) : null,
    h('section', { class: 'sheet' }, [h('div', { class: 'sheet-h' }, [h('h2', null, ['Event log']), h('span', { class: 'sub' }, ['newest at the bottom'])]),
      h('div', { class: 'log', id: 'logbox', tabindex: '0', role: 'log' }, lines.length ? lines : [h('span', { class: 'd' }, ['No events yet.'])])])
  ];
}
function viewClients(d) {
  if (d.error) return [sheet('Clients', '', [empty('Admin token needed', 'Every connected game, including the ones not in a session yet, is listed for the admin only.')])];
  var rows = (d.clients || []).map(function (c) {
    return h('tr', null, [td(h('span', { class: 'mono' }, [c.clientId])), td(c.listening ? stamp('not placed', 'blue') : stamp('in session', 'green')), td(c.sessionId ? h('span', { class: 'mono' }, [c.sessionId]) : h('span', { class: 'dim' }, ['-']))]);
  });
  return [sheet('Connected games', String(rows.length) + ' online', [rows.length ? table([{ t: 'Client' }, { t: 'State' }, { t: 'Session' }], rows) : empty('Nobody is connected', 'Games appear here when they reach this server.')], true)];
}

/* ---------- actions ---------- */
function act(path, body, okText) {
  api(path, body).then(function (r) {
    if (r && r.error) toast('Refused: ' + r.error, 'bad'); else toast(okText, 'ok');
    refresh();
  });
}

/* ---------- render loop ---------- */
function render(nodes) {
  var main = $('main'); var keepTop = window.scrollY; var box = $('logbox'); var atEnd = !box || box.scrollTop + box.clientHeight >= box.scrollHeight - 8; var keepScroll = box ? box.scrollTop : 0;
  main.textContent = '';
  nodes.forEach(function (n) { if (n) main.appendChild(n); });
  window.scrollTo(0, keepTop);
  var nb = $('logbox'); if (nb) nb.scrollTop = atEnd ? nb.scrollHeight : keepScroll;
}
function refresh() {
  if (S.busy) return Promise.resolve();
  S.busy = true;
  var v = S.view;
  [].forEach.call($('nav').children, function (a) { if (a.dataset.v === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  var done = function (nodes) { S.busy = false; if (v === S.view) render(nodes); };
  var fail = function () { S.busy = false; live(false, 'unreachable'); };
  if (v === 'sessions') {
    return loadAccess().then(function () {
      if (!S.admin) return done(viewSessions());
      return api('/admin/api/log?since=0').then(function (l) { done(viewSessions(null, l.log || [])); });
    }).catch(fail);
  }
  if (v === 'clients') return api('/admin/api/clients').then(function (d) { done(viewClients(d)); }).catch(fail);
  if (!S.sid) return Promise.resolve(done([needSession()]));
  if (v === 'activity') {
    return Promise.all([api('/admin/api/activity' + q('&limit=80')), api('/admin/api/presence' + q())]).then(function (r) {
      if (r[0].error) { S.busy = false; return render([sheet('Activity', '', [empty(r[0].error === 'admin-denied' ? 'Session code needed' : 'Session not found', 'Enter the join code above, or apply the admin token.')])]); }
      done(viewActivity(r[0], r[1].presence));
    }).catch(fail);
  }
  return api('/admin/api/git' + q()).then(function (d) {
    if (d.error) { S.busy = false; return render([sheet('Git', '', [empty(d.error === 'admin-denied' ? 'Session code needed' : 'Session not found', 'Enter the join code above, or apply the admin token.')])]); }
    done(viewGit(d));
  }).catch(fail);
}
function route() { S.view = viewFromHash(location.hash); refresh(); }

$('tokgo').addEventListener('click', function () { S.token = $('token').value.trim(); keep(); loadAccess().then(refresh); });
$('token').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('tokgo').click(); });
$('token').value = S.token;
window.addEventListener('hashchange', route);
S.view = viewFromHash(location.hash);
drawContext();
loadAccess().then(function () { if (!S.admin && S.code) return resolveCode(); }).then(route);
setInterval(function () { if (!document.hidden) { if (S.view !== 'sessions') loadAccess(); refresh(); } }, 3000);
</script></body></html>`;

module.exports = { PAGE };
