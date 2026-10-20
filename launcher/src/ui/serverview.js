/* Server dashboard: status, address to share, sessions with their users, server output, Start/Stop.
 * Every value comes from GET /api/server (nothing is invented); Start/Stop use POST /api/net/lan. */
import { t } from './i18n.js';
import { $, el, api, post, toast, busy, errText } from './kit.js';

let timer = null;
let last = null;

function fmtUp(sec) {
  if (typeof sec !== 'number') return '—';
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return h > 0 ? h + ' h ' + m + ' min' : m + ' min ' + Math.floor(sec % 60) + ' s';
}

function fact(dl, k, v) {
  dl.appendChild(el('dt', '', k));
  dl.appendChild(el('dd', '', v));
}

function render(d) {
  last = d;
  const up = !!(d.info && d.info.ok);
  const chip = $('#srvChip');
  chip.textContent = up ? t('launcher.server.running') : (d.managed ? t('launcher.server.unreachable') : t('launcher.server.stopped'));
  chip.dataset.state = up ? 'ok' : 'warn';
  const toggle = $('#btnSrvToggle');
  toggle.textContent = d.managed ? t('launcher.server.stop') : t('launcher.server.start');
  toggle.dataset.action = d.managed ? 'stop' : 'start';

  const facts = $('#srvFacts');
  facts.textContent = '';
  fact(facts, t('launcher.server.address'), d.serverUrl || '—');
  if (up) {
    fact(facts, t('launcher.server.version'), d.info.serverVersion || '—');
    fact(facts, t('launcher.server.uptime'), fmtUp(d.info.uptimeSec));
    fact(facts, t('launcher.server.sessions'), d.info.sessions === null || d.info.sessions === undefined ? '—' : String(d.info.sessions));
  }
  const share = $('#srvShare');
  share.textContent = '';
  const addrs = (d.net && d.net.share) || [];
  if (d.managed && addrs.length) {
    share.appendChild(el('p', 'note', t('launcher.server.share')));
    for (const a of addrs) share.appendChild(el('code', 'mono', a.replace(/^http/, 'ws') + ' '));
  }

  const box = $('#srvSessions');
  box.textContent = '';
  const list = d.sessions || [];
  if (!up) box.appendChild(el('p', 'empty', t('launcher.server.stopped')));
  else if (!d.privileged) box.appendChild(el('p', 'empty', t('launcher.server.noDetail')));
  else if (!list.length) box.appendChild(el('p', 'empty', t('launcher.server.noSessions')));
  for (const s of list) {
    const row = el('div', 'row');
    row.appendChild(el('strong', 'mono', s.sessionId));
    row.appendChild(el('span', '', ' · ' + t('launcher.server.users', s.users.length) + ' / ' + (s.maxPlayers || '?') + ' · rev ' + s.revision));
    if (s.users.length) row.appendChild(el('div', 'mono', s.users.join(', ')));
    box.appendChild(row);
  }

  const log = $('#srvLog');
  log.textContent = (d.log && d.log.length) ? d.log.join('\n') : t('launcher.server.noLog');
  log.scrollTop = log.scrollHeight;
}

async function load() {
  try { render(await api('/api/server', { timeoutMs: 8000 })); }
  catch (e) { const c = $('#srvChip'); c.textContent = t('launcher.server.unreachable'); c.dataset.state = 'warn'; $('#srvLog').textContent = errText(e); }
}

async function toggle() {
  const action = $('#btnSrvToggle').dataset.action === 'stop' ? 'stop' : 'start';
  try {
    const r = await post('/api/net/lan', { action }, 30000);
    toast(t(action === 'start' ? 'launcher.server.started' : 'launcher.server.stoppedToast'), 'ok');
    void r;
  } catch (e) {
    const detail = (e.body && (e.body.detail || e.body.error)) || errText(e);
    toast(t('launcher.server.startFailed', detail), 'err');
  }
  await load();
}

export { load as refreshServer, toggle as toggleServer };

export function enterServerView() {
  void load();
  if (timer) clearInterval(timer);
  timer = setInterval(() => {
    const v = document.getElementById('view-server');
    if (!v || v.hidden) { clearInterval(timer); timer = null; return; }
    void load();
  }, 2000);
}
