/* The command line of the launcher's Console view: the same commands as the in-game
 * panel and the terminal program, typed in a browser.
 *
 * Parsing, completion, help and the executor are components/commands.js (one file, loaded
 * as a classic script before this module: window.EEM_CMD). Every command ends in a call
 * the launcher already serves (/api/console, /api/git, /api/play ...), with the same CSRF
 * token as every other button. The admin token stays in the launcher; this page never sees it. */
import { t, getLang } from './i18n.js';
import { $, el, api } from './kit.js';

const CMD = window.EEM_CMD;
const hist = [];
let hi = 0;
let learned = { branches: [], versions: [] };

function line(kind, text) {
  const log = $('#cmdLog');
  const p = el('p', 'cmd__l cmd__l--' + (kind || 'out'), text);
  log.appendChild(p);
  while (log.children.length > 300) log.removeChild(log.firstChild);
  log.scrollTop = log.scrollHeight;
}
const lines = (ls) => ls.forEach((l) => line(l.k, l.t));

const csrf = () => (document.querySelector('meta[name="eem-csrf"]') || {}).content || '';
/** The launcher's own answers, as {status, body}; a network failure throws so the executor says so. */
const wrap = (pr) => pr.then((b) => ({ status: 200, body: b }), (e) => { if (!e.status) throw e; return { status: e.status, body: e.body || { error: e.message } }; });
const io = {
  get: (p) => wrap(api(p)),
  post: (p, b) => wrap(api(p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-eem-csrf': csrf() }, body: JSON.stringify(b || {}) }))
};

function hints() {
  const box = $('#cmdHints');
  const inp = $('#cmdIn');
  box.textContent = '';
  const c = CMD.complete(inp.value, { branches: learned.branches, versions: learned.versions, lang: getLang() });
  c.items.slice(0, 8).forEach((it) => {
    const b = el('button', 'btn btn--ghost btn--sm mono', it.text);
    b.type = 'button';
    b.title = it.hint || '';
    b.dataset.act = 'cmd-pick';
    b.addEventListener('click', () => { inp.value = inp.value.slice(0, c.start) + CMD.quoteIfNeeded(it.text) + ' '; inp.focus(); hints(); });
    box.appendChild(b);
  });
}

async function learn() {
  const sid = ($('#gitSession') || {}).value;
  if (!sid) { learned = { branches: [], versions: [] }; return; }
  try {
    const g = await api('/api/git?sessionId=' + encodeURIComponent(sid));
    learned = { branches: (g.branches || []).map((b) => b.name), versions: g.snapshots || [] };
  } catch (_) { /* completion just has fewer names */ }
}

async function run(text) {
  const lang = getLang();
  const raw = String(text || '').trim();
  if (!raw) return;
  hist.push(raw.replace(/(--password(?:=|\s+))("[^"]*"|'[^']*'|\S+)/gi, '$1***'));
  hi = hist.length;
  line('in', '> ' + hist[hist.length - 1]);
  const p = CMD.parse(raw);
  if (!p.ok) { lines(CMD.errorLines(p.error, lang)); return; }
  const def = CMD.byId(p.cmd.id);
  const ctx = { lang, surface: 'browser' };
  const sid = ($('#gitSession') || {}).value;
  if (sid) ctx.sessionId = sid;
  if (def && def.danger && def.where !== 'game' && !p.cmd.flags.yes) {
    if (!window.confirm('"' + def.names[0].join(' ') + '"  ' + t('launcher.cmd.confirm'))) { line('dim', t('launcher.cmd.cancelled')); return; }
    ctx.confirmed = true;
  }
  const res = await CMD.runLauncher(p.cmd, io, ctx);
  if (res.clear) { $('#cmdLog').textContent = ''; return; }
  lines(res.lines);
  learn().then(hints);
}

export function initCmdline() {
  if (!CMD || !$('#cmdForm')) return;
  const inp = $('#cmdIn');
  line('dim', t('launcher.cmd.welcome'));
  const send = () => { const v = inp.value; inp.value = ''; run(v).then(hints); };
  $('#cmdForm').addEventListener('submit', (e) => { e.preventDefault(); send(); });
  $('#cmdRun').addEventListener('click', send);
  $('#cmdHelp').addEventListener('click', () => { run('help'); inp.focus(); });
  $('#cmdClear').addEventListener('click', () => { $('#cmdLog').textContent = ''; inp.focus(); });
  inp.addEventListener('input', hints);
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (!hist.length) return;
      hi = Math.max(0, Math.min(hist.length, hi + (e.key === 'ArrowUp' ? -1 : 1)));
      inp.value = hi >= hist.length ? '' : hist[hi];
      hints();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const c = CMD.complete(inp.value, { branches: learned.branches, versions: learned.versions, lang: getLang() });
      if (c.items.length === 1) inp.value = inp.value.slice(0, c.start) + CMD.quoteIfNeeded(c.items[0].text) + ' ';
      else if (c.common && c.common.length > inp.value.length - c.start) inp.value = inp.value.slice(0, c.start) + c.common;
      hints();
    }
  });
  const sel = $('#gitSession');
  if (sel) sel.addEventListener('change', () => learn().then(hints));
  learn().then(hints);
}
