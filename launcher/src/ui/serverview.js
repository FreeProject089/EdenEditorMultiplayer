/* Server dashboard: status hero, sessions as cards, filterable server output, Start/Stop.
 * Every value comes from GET /api/server (nothing is invented); Start/Stop use POST /api/net/lan. */
import { t, tn } from './i18n.js';
import { $, el, api, post, toast, errText } from './kit.js';

let timer = null;
let last = null;
let lv = 'all';
let query = '';
let wired = false;

function fmtUp(sec) {
  if (typeof sec !== 'number') return '—';
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return h > 0 ? h + ' h ' + m + ' min' : m + ' min ' + Math.floor(sec % 60) + ' s';
}

function fact(dl, k, v, mono) {
  const g = el('div', 'sv-stat');
  g.appendChild(el('dt', '', k));
  g.appendChild(el('dd', mono ? 'mono' : '', v));
  dl.appendChild(g);
}

function colorOf(name) {
  let h = 0;
  for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return 'var(--peer-' + (h % 8) + ')';
}

function empty(text) {
  const b = el('div', 'emptybox sv-empty', '');
  b.appendChild(el('p', 'emptybox__t', text));
  return b;
}

function levelOf(line) {
  if (/\b(error|fatal|fail(ed|ure)?|exception|EADDR\w+|ECONN\w+)\b/i.test(line)) return 'error';
  if (/\b(warn(ing)?|deprecated|retry)\b/i.test(line)) return 'warn';
  return 'info';
}

function drawLog() {
  const log = $('#srvLog');
  const lines = (last && last.log) || [];
  log.textContent = '';
  if (!lines.length) { log.appendChild(el('div', 'sv-log__empty', t('launcher.server.noLog'))); return; }
  const q = query.toLowerCase();
  let shown = 0;
  const frag = document.createDocumentFragment();
  for (const line of lines) {
    const l = levelOf(line);
    if (lv === 'warn' && l === 'info') continue;
    if (lv === 'error' && l !== 'error') continue;
    if (q && line.toLowerCase().indexOf(q) < 0) continue;
    const row = el('div', 'sv-ln', line);
    row.dataset.lv = l;
    frag.appendChild(row);
    shown += 1;
  }
  if (!shown) frag.appendChild(el('div', 'sv-log__empty', t('launcher.server.noMatch')));
  log.appendChild(frag);
  if ($('#srvLogAuto').checked) log.scrollTop = log.scrollHeight;
}

function sessionCard(s) {
  const card = el('article', 'sheet sv-sess');
  const head = el('div', 'sv-sess__head');
  head.appendChild(el('strong', 'mono sv-sess__id', s.sessionId));
  if (s.hasPassword) head.appendChild(el('span', 'chip', t('launcher.server.locked')));
  card.appendChild(head);
  const users = s.users || [];
  const meta = el('div', 'sv-sess__meta');
  meta.appendChild(el('span', '', s.maxPlayers ? t('launcher.server.playersOf', users.length, s.maxPlayers) : tn('launcher.server.playersN', users.length)));
  meta.appendChild(el('span', 'mono', t('launcher.server.rev', s.revision)));
  card.appendChild(meta);
  // The history of the session as a file: the whole archive, and a readable summary.
  const dl = el('div', 'sv-sess__dl');
  for (const [fmt, key] of [['json', 'launcher.server.exportJson'], ['md', 'launcher.server.exportMd']]) {
    const link = el('a', 'btn btn--ghost btn--sm', t(key));
    link.href = '/api/export?sessionId=' + encodeURIComponent(s.sessionId) + '&format=' + fmt;
    link.setAttribute('download', '');
    link.title = t('launcher.server.exportTip');
    dl.appendChild(link);
  }
  card.appendChild(dl);
  if (!users.length) { card.appendChild(el('p', 'sv-sess__none', t('launcher.server.nobody'))); return card; }
  const ul = el('ul', 'sv-players');
  for (const u of users) {
    const name = typeof u === 'string' ? u : String((u && u.name) || '?');
    const li = el('li', 'sv-player');
    const dot = el('i', 'sv-dot', '');
    dot.style.background = (u && u.color) ? String(u.color) : colorOf(name);
    li.appendChild(dot);
    li.appendChild(el('span', 'sv-player__n', name));
    if (u && u.branch) li.appendChild(el('span', 'chip sv-player__b', String(u.branch)));
    ul.appendChild(li);
  }
  card.appendChild(ul);
  return card;
}

async function copyText(txt) {
  try { await navigator.clipboard.writeText(txt); toast(t('launcher.server.copied'), 'ok'); }
  catch (_) {
    try {
      const ta = el('textarea', '', txt);
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      toast(t('launcher.server.copied'), 'ok');
    } catch (e) { toast(errText(e), 'err'); }
  }
}

function render(d) {
  last = d;
  const up = !!(d.info && d.info.ok);
  const state = up ? 'ok' : (d.managed ? 'err' : 'idle');
  const chip = $('#srvChip');
  chip.textContent = up ? t('launcher.server.running') : (d.managed ? t('launcher.server.unreachable') : t('launcher.server.stopped'));
  chip.dataset.state = state;
  $('#srvHero').dataset.state = state;
  const toggle = $('#btnSrvPower');
  toggle.textContent = d.managed ? t('launcher.server.stop') : t('launcher.server.start');
  toggle.dataset.action = d.managed ? 'stop' : 'start';
  toggle.classList.toggle('btn--danger', !!d.managed);

  $('#srvAddr').textContent = d.serverUrl || '—';
  const facts = $('#srvFacts');
  facts.textContent = '';
  fact(facts, t('launcher.server.state'), chip.textContent);
  fact(facts, t('launcher.server.version'), up ? (d.info.serverVersion || '—') : '—', true);
  fact(facts, t('launcher.server.uptime'), up ? fmtUp(d.info.uptimeSec) : '—');
  fact(facts, t('launcher.server.sessions'), up && d.info.sessions !== null && d.info.sessions !== undefined ? String(d.info.sessions) : '—');

  const share = $('#srvShare');
  const lan = $('#srvLan');
  lan.textContent = '';
  const addrs = (d.net && d.net.share) || [];
  share.hidden = !(d.managed && addrs.length);
  lan.setAttribute('aria-label', t('launcher.server.lan'));
  for (const a of addrs) {
    const li = el('li', 'sv-lan__i');
    const code = el('code', 'mono', a.replace(/^http/, 'ws'));
    const b = el('button', 'btn btn--ghost btn--sm', t('launcher.server.copy'));
    b.type = 'button';
    b.addEventListener('click', () => copyText(code.textContent));
    li.appendChild(code);
    li.appendChild(b);
    lan.appendChild(li);
  }

  const box = $('#srvSessions');
  box.textContent = '';
  const list = d.sessions || [];
  $('#srvSessCount').textContent = String(up ? (d.privileged ? list.length : (d.info.sessions || 0)) : 0);
  if (!up) box.appendChild(empty(d.managed ? t('launcher.server.emptyDown') : t('launcher.server.emptyStopped')));
  else if (!d.privileged) box.appendChild(empty(t('launcher.server.noDetail')));
  else if (!list.length) box.appendChild(empty(t('launcher.server.emptyNone')));
  for (const s of list) box.appendChild(sessionCard(s));

  drawLog();
}

async function load() {
  try { render(await api('/api/server', { timeoutMs: 8000 })); }
  catch (e) {
    const c = $('#srvChip'); c.textContent = t('launcher.server.unreachable'); c.dataset.state = 'err';
    last = { log: [errText(e)] };
    drawLog();
  }
}

async function toggle() {
  const action = $('#btnSrvPower').dataset.action === 'stop' ? 'stop' : 'start';
  try {
    await post('/api/net/lan', { action }, 30000);
    toast(t(action === 'start' ? 'launcher.server.started' : 'launcher.server.stoppedToast'), 'ok');
  } catch (e) {
    const detail = (e.body && (e.body.detail || e.body.error)) || errText(e);
    toast(t('launcher.server.startFailed', detail), 'err');
  }
  await load();
}

/* Admin console: a local server's console is proxied with the token added by the launcher. A remote one
   opens on its own origin; its token is asked once and kept for the launcher's own server views.
   The local server is started first when this PC hosts nothing yet: the console would otherwise open
   on a dead page ("server unreachable") for someone who has no server running. */
async function openAdminConsole() {
  try {
    const en = await post('/api/server/ensure', {}, 45000);
    if (!en || en.ok !== true) {
      toast(t('launcher.server.ensureFailed', (en && (en.detail || en.error)) || '?'), 'err');
      void load();
      return;
    }
    if (en.started) toast(t('launcher.server.ensureStarted'), 'ok');
    const st = await api('/api/admin-console');
    if (!st.tokenSet && !st.local) {
      const tk = window.prompt('Jeton admin de ' + st.server + ' (enregistré sur cet ordinateur)');
      if (!tk) return;
      const r = await post('/api/admin-console/token', { token: tk });
      if (!r || r.ok !== true) { toast(t('launcher.server.tokenRefused'), 'err'); return; }
    }
    const w = window.open(st.url, '_blank');
    if (!w) await post('/api/admin-console/open', {});
    void load();
  } catch (e) {
    const b = e && e.body;
    toast(t('launcher.server.ensureFailed', (b && (b.detail || b.error)) || errText(e)), 'err');
  }
}

function wire() {
  if (wired) return;
  wired = true;
  $('#srvImportFile').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const archive = JSON.parse(await f.text());
      const r = await post('/api/import', archive, 60000);
      toast(t('launcher.server.imported', r.sessionId, r.code), 'ok');
      void load();
    } catch (err) {
      const b = err && err.body;
      toast(t('launcher.server.importFailed', (b && (b.message || b.error)) || errText(err)), 'err');
    }
  });
  $('#srvLogQ').addEventListener('input', (e) => { query = e.target.value; drawLog(); });
  $('#srvLogAuto').addEventListener('change', drawLog);
  $('#srvLogLv').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lv]');
    if (!b) return;
    lv = b.dataset.lv;
    for (const x of $('#srvLogLv').querySelectorAll('[data-lv]')) x.setAttribute('aria-pressed', String(x === b));
    drawLog();
  });
}

function copyAddr() { return copyText($('#srvAddr').textContent); }
function pickImport() { $('#srvImportFile').click(); }
export { openAdminConsole, pickImport as pickServerImport, load as refreshServer, toggle as toggleServer, copyAddr as copyServerAddr };

export function enterServerView() {
  wire();
  void load();
  if (timer) clearInterval(timer);
  timer = setInterval(() => {
    const v = document.getElementById('view-server');
    if (!v || v.hidden) { clearInterval(timer); timer = null; return; }
    void load();
  }, 2000);
}
