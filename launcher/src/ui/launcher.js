/* EEM Launcher — UI logic. Talks only to the launcher's own /api/*, which
   proxies the EEM server. No fabricated state: every value on screen comes
   from a live response, and failures are shown, not swallowed. */
'use strict';

var $ = function (id) { return document.getElementById(id); };
var state = { sessions: [], selected: null, code: null, config: null, codes: {}, privileged: false, createdCodeFor: null };

var PERMS = [
  ['edit', 'Edit'], ['undo', 'Undo'], ['save', 'Save snapshot'],
  ['restore', 'Restore'], ['test', 'Propose test'], ['lock', 'Locks']
];

// ---------------------------------------------------------------- utilities
function now() {
  var d = new Date();
  return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + ':' + ('0' + d.getSeconds()).slice(-2);
}

function log(msg, cls) {
  var box = $('log');
  var d = document.createElement('div');
  d.innerHTML = '<span class="t">' + now() + '</span> <span class="' + (cls || '') + '">' + escapeHtml(msg) + '</span>';
  box.appendChild(d);
  box.scrollTop = box.scrollHeight;
  while (box.childNodes.length > 250) box.removeChild(box.firstChild);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  });
}

function status(msg) { $('stMsg').textContent = msg; }

async function api(path, opts) {
  var res = await fetch(path, opts);
  var body = null;
  try { body = await res.json(); } catch (e) { body = { error: 'bad-json' }; }
  return { status: res.status, body: body };
}

function toast(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
  } catch (e) { /* fall through to the legacy path */ }
  // Legacy fallback: hidden textarea + execCommand.
  var ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } catch (e) { /* clipboard unavailable */ }
  document.body.removeChild(ta);
  return Promise.resolve();
}

// ------------------------------------------------------------- config/health
async function loadConfig() {
  var r = await api('/api/config');
  if (r.status !== 200) { log('config failed: HTTP ' + r.status, 'er'); return; }
  state.config = r.body;
  $('fUrl').value = r.body.serverUrl;
  var arma = $('pillArma');
  arma.textContent = 'arma: ' + (r.body.armaExists ? 'found' : 'missing');
  arma.className = 'pill ' + (r.body.armaExists ? 'ok' : 'bad');
  if (!r.body.armaExists) log('Arma 3 not found at ' + r.body.armaPath + ' — set --arma or EEM_ARMA', 'wr');
  updateParams();
}

async function checkHealth() {
  var pill = $('pillServer');
  var r = await api('/api/health');
  if (r.body && r.body.ok && r.body.eem) {
    pill.textContent = 'server: online';
    pill.className = 'pill ok';
    $('stProto').textContent = r.body.eem.v !== undefined ? r.body.eem.v : '—';
    $('stEem').textContent = r.body.eem.eem || '—';
  } else {
    pill.textContent = 'server: offline';
    pill.className = 'pill bad';
    $('stProto').textContent = '—';
    $('stEem').textContent = '—';
    log('EEM server unreachable — is it running? (' + ((r.body && r.body.detail) || 'no detail') + ')', 'er');
  }
}

// ------------------------------------------------------------------ sessions
async function refreshSessions() {
  status('refreshing sessions…');
  var r = await api('/api/sessions');
  if (r.status === 502) {
    state.sessions = [];
    renderSessions();
    $('stCount').textContent = 'offline';
    status('EEM server unreachable');
    log('session list failed: ' + (r.body && r.body.detail ? r.body.detail : r.body.error), 'er');
    return;
  }
  if (r.status !== 200) { log('session list HTTP ' + r.status, 'er'); return; }
  state.sessions = (r.body && r.body.sessions) || [];
  state.codes = (r.body && r.body.codes) || {};
  state.privileged = !!(r.body && r.body.privileged);
  $('stCount').textContent = String(state.sessions.length);
  renderSessions();
  status(state.sessions.length + ' session(s)');
  if (state.selected) {
    // Keep the selection if the session is still listed.
    var still = state.sessions.some(function (s) { return s.sessionId === state.selected.sessionId; });
    if (still) selectSession(state.selected.sessionId);
  }
}

function renderSessions() {
  var box = $('slist');
  if (!state.sessions.length) {
    box.innerHTML = '<div class="empty">No open sessions.<br>Create one on the left.</div>';
    return;
  }
  var html = '';
  for (var i = 0; i < state.sessions.length; i++) {
    var s = state.sessions[i];
    var sel = state.selected && state.selected.sessionId === s.sessionId ? ' sel' : '';
    var full = s.players >= s.maxPlayers;
    var pct = s.maxPlayers ? Math.round(100 * s.players / s.maxPlayers) : 0;
    html += '<div class="srow' + sel + '" data-sid="' + escapeHtml(s.sessionId) + '">' +
      '<span class="id">' + escapeHtml(s.sessionId) + '</span>' +
      (s.hasPassword ? '<span class="lock" title="password protected">&#128274;</span>' : '') +
      '<span class="meta' + (full ? ' cap full' : '') + '">' + s.players + '/' + s.maxPlayers +
      ' &middot; r' + s.revision + '</span>' +
      '<span class="meta" style="color:var(--txt-faint)">' + pct + '%</span>' +
      '</div>';
  }
  box.innerHTML = html;
  var rows = box.querySelectorAll('.srow');
  for (var j = 0; j < rows.length; j++) {
    rows[j].addEventListener('click', function () { selectSession(this.getAttribute('data-sid')); });
  }
}

function selectSession(sessionId) {
  for (var i = 0; i < state.sessions.length; i++) {
    if (state.sessions[i].sessionId === sessionId) { state.selected = state.sessions[i]; break; }
  }
  if (!state.selected) return;
  // The public list is deliberately code-free. A code is only known when the
  // launcher created the session, or when an admin token let us read the
  // token-gated overview. Otherwise the UI says so instead of inventing one.
  var code = state.codes[state.selected.sessionId] || (state.createdCodeFor === sessionId ? state.createdCodeFor : null);
  $('fSessionId').value = state.selected.sessionId;
  $('btnClose').disabled = false;
  $('btnLaunch').disabled = false;
  if (code) {
    state.code = code;
    $('codebox').className = 'codebox';
    $('code').textContent = code;
    $('codeCap').textContent = 'join code — clients can also use the session id';
    $('btnCopy').disabled = false;
  } else {
    state.code = null;
    $('codebox').className = 'codebox empty';
    $('code').textContent = '— code hidden —';
    $('codeCap').textContent = 'start the launcher with EEM_ADMIN_TOKEN to read join codes';
    $('btnCopy').disabled = true;
  }
  renderSessions();
  updateParams();
  log('selected session ' + state.selected.sessionId + ' (' + state.selected.players + '/' + state.selected.maxPlayers + ')', 'ok');
}

function collectSettings() {
  var perms = {};
  var boxes = $('perms').querySelectorAll('input[type=checkbox]');
  for (var i = 0; i < boxes.length; i++) perms[boxes[i].getAttribute('data-perm')] = boxes[i].checked;
  var mods = $('fMods').value.split(/[\n,]/);
  var list = [];
  for (var j = 0; j < mods.length; j++) {
    var m = mods[j].trim();
    if (m) list.push({ name: m, version: '', workshopId: '' });
  }
  var out = { permissions: perms, requiredMods: list, enforceMods: $('fEnforce').checked };
  var max = parseInt($('fMax').value, 10);
  if (max >= 1 && max <= 64) out.maxPlayers = max;
  var pw = $('fPass').value;
  if (pw) out.password = pw;
  return out;
}

async function createSession() {
  var sid = $('fSessionId').value.trim();
  var btn = $('btnCreate');
  btn.disabled = true;
  status('creating session…');
  try {
    var r = await api('/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: sid || undefined, settings: collectSettings() })
    });
    if (r.status !== 200 || !r.body || r.body.error) {
      log('create failed: ' + ((r.body && r.body.error) || ('HTTP ' + r.status)), 'er');
      status('create failed');
      return;
    }
    state.code = r.body.code || null;
    state.createdCodeFor = r.body.sessionId;
    if (state.codes) state.codes[r.body.sessionId] = state.code;
    var createdId = r.body.sessionId;
    $('fSessionId').value = createdId;
    log('created session ' + createdId + ' code ' + (state.code || '?'), 'ok');
    status('session created');
    updateParams();
    // Refresh the list, then select the new session. selectSession shows the
    // code because createdCodeFor/codes now carries it.
    await refreshSessions();
    if (state.codes[createdId] !== undefined || state.createdCodeFor === createdId) {
      for (var i = 0; i < state.sessions.length; i++) {
        if (state.sessions[i].sessionId === createdId) { state.sessions[i].code = state.codes[createdId]; break; }
      }
    }
    selectSession(createdId);
  } finally {
    btn.disabled = false;
  }
}

// ------------------------------------------------------------------- actions
function updateParams() {
  var url = $('fUrl').value.trim() || 'http://127.0.0.1:8090';
  var ws = url.replace(/^http/, 'ws');
  var sid = (state.selected && state.selected.sessionId) || $('fSessionId').value.trim() || '(session id)';
  $('params').innerHTML = '<b>EEM_url</b> = ' + escapeHtml(ws) + '\n<b>EEM_session</b> = ' + escapeHtml(sid);
  return { ws: ws, sid: sid };
}

async function copyCode() {
  if (!state.code) { log('no code to copy', 'wr'); return; }
  await toast(state.code);
  log('join code copied', 'ok');
  status('code copied');
}

async function copyParams() {
  var p = updateParams();
  await toast('EEM_url = ' + p.ws + '\nEEM_session = ' + p.sid);
  log('Eden mission attributes copied', 'ok');
  status('params copied');
}

async function closeSession() {
  if (!state.selected) return;
  var sid = state.selected.sessionId;
  if (!window.confirm('Close session ' + sid + '?\n\nAll connected clients will be dropped and the session deleted.')) return;
  status('closing session…');
  var r = await api('/api/close', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: sid })
  });
  if (r.status === 200 && r.body && r.body.ok) {
    log('closed session ' + sid, 'ok');
    state.selected = null;
    state.code = null;
    $('codebox').className = 'codebox empty';
    $('code').textContent = '— no session —';
    $('codeCap').textContent = 'create or select a session';
    $('btnCopy').disabled = true;
    $('btnClose').disabled = true;
    $('btnLaunch').disabled = true;
    status('session closed');
    await refreshSessions();
    return;
  }
  var err = (r.body && r.body.error) || ('HTTP ' + r.status);
  log('close failed: ' + err + (r.body && r.body.detail ? ' — ' + r.body.detail : ''), 'er');
  status('close failed');
  if (err === 'no-admin-token') {
    log('Closing needs a privileged token. Start the EEM server with --admin-token and the launcher with the same EEM_ADMIN_TOKEN.', 'wr');
  }
}

function launchArma() {
  var p = updateParams();
  var cfg = state.config || {};
  var url = $('fUrl').value.trim() || 'http://127.0.0.1:8090';
  var exe = cfg.armaPath;
  var args = ['-mod=' + (cfg.modPath || '@EEM'), '-EEM_url=' + url, '-EEM_session=' + p.sid, '-EEM_autotest=0'];
  // Hand the mission through as a start-up parameter set; -EEM_* are read by
  // the addon's init3DEN.sqf from the mission attributes, so a human still
  // has to set them once per mission (the UI prints them for that).
  log('launch: ' + exe + ' ' + args.join(' '));
  status('launching Arma…');
  fetch('/api/launch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ args: args })
  }).then(function (r) { return r.json().then(function (b) { return { status: r.status, body: b }; }); })
    .then(function (r) {
      if (r.status === 200 && r.body && r.body.ok) { log('Arma launched (pid ' + r.body.pid + ')', 'ok'); status('Arma running'); }
      else { log('launch failed: ' + ((r.body && r.body.error) || ('HTTP ' + r.status)), 'er'); status('launch failed'); }
    }).catch(function (e) { log('launch error: ' + e.message, 'er'); status('launch failed'); });
}

// --------------------------------------------------------------------- init
function buildPerms() {
  var box = $('perms');
  var html = '';
  for (var i = 0; i < PERMS.length; i++) {
    var key = PERMS[i][0], label = PERMS[i][1];
    var on = key === 'restore' ? '' : ' checked';
    html += '<div class="chk" style="flex:0 0 46%"><input type="checkbox" id="p_' + key +
      '" data-perm="' + key + '"' + on + '><label for="p_' + key + '">' + label + '</label></div>';
  }
  box.innerHTML = html;
}

function wire() {
  $('btnRefresh').addEventListener('click', function () { refreshSessions(); checkHealth(); });
  $('btnCreate').addEventListener('click', createSession);
  $('btnCopy').addEventListener('click', copyCode);
  $('btnCopyParams').addEventListener('click', copyParams);
  $('btnClose').addEventListener('click', closeSession);
  $('btnLaunch').addEventListener('click', launchArma);
  $('fUrl').addEventListener('change', function () { updateParams(); checkHealth(); });
  $('fSessionId').addEventListener('input', updateParams);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'F5') { e.preventDefault(); refreshSessions(); checkHealth(); }
  });
}

// ---------------------------------------------------------------- installer
// Real calls to /api/install*. Nothing here pretends: each button reports the
// server's own step list, including failures.
async function refreshInstall() {
  status('detecting install…');
  var box = $('instStatus');
  box.textContent = 'detecting…';
  var r = await api('/api/install/status');
  if (r.status !== 200 || !r.body || r.body.error) {
    box.textContent = 'detect failed: ' + ((r.body && r.body.error) || ('HTTP ' + r.status));
    $('instNote').textContent = '';
    return;
  }
  var b = r.body;
  var lines = [];
  lines.push('<b>arma</b> = ' + (b.arma || 'NOT FOUND (pass --arma or set the path below)'));
  lines.push('<b>mod</b> = ' + (b.mod.installed
    ? (b.mod.outdated ? 'installed, OUTDATED' : 'installed, up to date')
    : 'not installed')
    + (b.mod.installedAt ? '  (' + b.mod.installedAt.slice(0, 19).replace('T', ' ') + ')' : ''));
  lines.push('<b>source</b> = ' + (b.sourcePboExists ? 'build/@EEM/addons/eem.pbo present' : 'MISSING — run: py tools/pack_pbo.py'));
  lines.push('<b>steam</b> = ' + (b.steam || 'registry query unavailable'));
  lines.push('<b>data</b> = ' + b.serverData);
  box.innerHTML = lines.join('\n');
  var notes = [];
  if (!b.arma) notes.push('Arma 3 not found in the standard Steam paths.');
  if (b.mod.outdated) notes.push('Source is newer than the installed mod — press Install / update mod.');
  if (!b.sourcePboExists) notes.push('The PBO has not been built yet.');
  $('instNote').innerHTML = notes.join(' ');
  status('install state known');
  window.__eemInstall = b;
}

async function installAction(action, label) {
  status(label + '…');
  $('instNote').textContent = '';
  var r = await api('/api/install', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: action })
  });
  if (r.status === 200 && r.body) {
    if (Array.isArray(r.body.steps)) {
      var ok = r.body.steps.filter(function (s) { return s.ok; }).length;
      log(label + ': ' + ok + '/' + r.body.steps.length + ' steps ok', r.body.ok ? 'ok' : 'er');
      for (var i = 0; i < r.body.steps.length; i++) {
        var s = r.body.steps[i];
        log('  [' + (s.ok ? 'ok' : 'FAIL') + '] ' + s.name + ' — ' + s.detail, s.ok ? 'ok' : 'er');
      }
    } else {
      log(label + ': ' + (r.body.detail || 'done'), r.body.ok === false ? 'er' : 'ok');
    }
  } else {
    log(label + ' failed: ' + ((r.body && (r.body.detail || r.body.error)) || ('HTTP ' + r.status)), 'er');
  }
  status(label + ' done');
  await refreshInstall();
}

function wireInstall() {
  $('btnInstRefresh').addEventListener('click', refreshInstall);
  $('btnInstMod').addEventListener('click', function () { installAction('install-mod', 'install mod'); });
  $('btnInstData').addEventListener('click', function () { installAction('init-data', 'init server data'); });
  $('btnInstUninstall').addEventListener('click', function () {
    if (!window.confirm('Remove the @EEM mod folder from the detected Arma install?\n\nMission data and the server are NOT touched.')) return;
    installAction('uninstall', 'uninstall mod');
  });
}

async function main() {
  buildPerms();
  wire();
  wireInstall();
  log('EEM launcher starting');
  await loadConfig();
  await checkHealth();
  await refreshSessions();
  await refreshInstall();
  setInterval(refreshSessions, 4000);
  setInterval(checkHealth, 8000);
  setInterval(refreshInstall, 15000);
}

main().catch(function (e) { log('fatal: ' + e.message, 'er'); status('fatal error'); });
