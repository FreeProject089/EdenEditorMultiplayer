/* The command line of the launcher's Console view: the same commands as the in-game
 * panel and the terminal program, typed in a browser.
 *
 * Parsing, completion, help and the executor are components/commands.js (one file, loaded
 * as a classic script before this module: window.EEM_CMD). Every command ends in a call
 * the launcher already serves (/api/console, /api/git, /api/play ...), with the same CSRF
 * token as every other button. The admin token stays in the launcher; this page never sees it. */
import { t, getLang } from './i18n.js';
import { $, el, api, toast } from './kit.js';

const CMD = window.EEM_CMD;
const REF = window.EEM_CMDREF || { GROUPS: [], TERMINAL: [] };
const HIST_KEY = 'eem.cmd.history';
const HIST_MAX = 50;
const hist = [];
let hi = 0;
/** The plain text of the log, kept apart from the DOM so Copy gives exactly what was shown. */
const plain = [];
let learned = { branches: [], versions: [] };

function line(kind, text) {
  const log = $('#cmdLog');
  const k = kind || 'out';
  const p = el('p', 'cmd__l cmd__l--' + k, text);
  log.appendChild(p);
  plain.push(text);
  while (log.children.length > 300) log.removeChild(log.firstChild);
  while (plain.length > 300) plain.shift();
  log.scrollTop = log.scrollHeight;
}

function wipe() { $('#cmdLog').textContent = ''; plain.length = 0; }

/** Clipboard from the page itself; falls back to a hidden textarea where the API is refused. */
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (_) { /* try the old way */ }
  try {
    const ta = el('textarea', null, text);
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (_) { return false; }
}

function loadHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(HIST_KEY) || '[]');
    if (Array.isArray(raw)) raw.slice(-HIST_MAX).forEach((x) => { if (typeof x === 'string' && x) hist.push(x.slice(0, 400)); });
  } catch (_) { /* no storage: history lasts for this page only */ }
  hi = hist.length;
}
function saveHistory() {
  try { localStorage.setItem(HIST_KEY, JSON.stringify(hist.slice(-HIST_MAX))); } catch (_) { /* private mode */ }
}

function fill(text) {
  const inp = $('#cmdIn');
  inp.value = text;
  inp.focus();
  hints();
}

function renderHistory() {
  const box = $('#cmdHistory');
  box.textContent = '';
  if (!hist.length) { box.appendChild(el('p', 'note note--tight', t('launcher.cmd.historyEmpty'))); return; }
  hist.slice().reverse().forEach((h) => {
    const b = el('button', 'btn btn--ghost btn--sm mono cmd__h', h);
    b.type = 'button';
    b.dataset.act = 'cmd-hist';
    b.addEventListener('click', () => { fill(h); box.hidden = true; $('#cmdHistBtn').setAttribute('aria-expanded', 'false'); });
    box.appendChild(b);
  });
  const clr = el('button', 'btn btn--ghost btn--sm', t('launcher.cmd.historyClear'));
  clr.type = 'button';
  clr.addEventListener('click', () => { hist.length = 0; hi = 0; saveHistory(); renderHistory(); });
  box.appendChild(clr);
}

/** The grouped reference: one chip per example, described by the shared command table. */
function renderReference() {
  const box = $('#cmdGroups');
  if (!box) return;
  box.textContent = '';
  const lang = getLang();
  REF.GROUPS.forEach((g) => {
    const col = el('section', 'cmd__grp');
    col.appendChild(el('h3', 'cmd__gt', t('launcher.cmd.g.' + g.id)));
    g.items.forEach((it) => {
      const def = CMD.byId(it.id);
      const row = el('div', 'cmd__item');
      const b = el('button', 'cmd__ex mono', it.ex);
      b.type = 'button';
      b.dataset.act = 'cmd-example';
      b.title = def && def.desc ? def.desc[lang === 'fr' ? 'fr' : 'en'] : '';
      b.addEventListener('click', () => fill(it.ex));
      row.appendChild(b);
      if (it.game) row.appendChild(el('span', 'cmd__badge', t('launcher.cmd.gameOnly')));
      col.appendChild(row);
    });
    box.appendChild(col);
  });
}

function renderTerminal() {
  const box = $('#cmdTermLines');
  if (!box) return;
  box.textContent = '';
  REF.TERMINAL.forEach((x) => {
    const row = el('div', 'cmd__item');
    const b = el('button', 'cmd__ex cmd__ex--term mono', x.line);
    b.type = 'button';
    b.dataset.act = 'cmd-term';
    b.addEventListener('click', async () => {
      const ok = await copyText(x.line);
      toast(t(ok ? 'launcher.cmd.copied' : 'launcher.cmd.copyFail'), ok ? 'ok' : 'err');
    });
    row.appendChild(b);
    if (x.interactive) row.appendChild(el('span', 'note note--tight', t('launcher.cmd.termInteractive')));
    box.appendChild(row);
  });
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
  const shown = raw.replace(/(--password(?:=|\s+))("[^"]*"|'[^']*'|\S+)/gi, '$1***');
  if (hist[hist.length - 1] !== shown) hist.push(shown);
  while (hist.length > HIST_MAX) hist.shift();
  hi = hist.length;
  saveHistory();
  line('in', '> ' + shown);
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
  if (res.clear) { wipe(); return; }
  lines(res.lines);
  learn().then(hints);
}

export function initCmdline() {
  if (!CMD || !$('#cmdForm')) return;
  const inp = $('#cmdIn');
  loadHistory();
  renderReference();
  renderTerminal();
  line('dim', t('launcher.cmd.welcome'));
  const send = () => { const v = inp.value; inp.value = ''; run(v).then(hints); };
  $('#cmdForm').addEventListener('submit', (e) => { e.preventDefault(); send(); });
  $('#cmdRun').addEventListener('click', send);
  $('#cmdHelp').addEventListener('click', () => { run('help'); inp.focus(); });
  $('#cmdClear').addEventListener('click', () => { wipe(); inp.focus(); });
  $('#cmdCopy').addEventListener('click', async () => {
    if (!plain.length) { toast(t('launcher.cmd.copyEmpty'), 'info'); return; }
    const ok = await copyText(plain.join('\n'));
    toast(t(ok ? 'launcher.cmd.copied' : 'launcher.cmd.copyFail'), ok ? 'ok' : 'err');
  });
  $('#cmdHistBtn').addEventListener('click', (e) => {
    const box = $('#cmdHistory');
    box.hidden = !box.hidden;
    e.currentTarget.setAttribute('aria-expanded', String(!box.hidden));
    if (!box.hidden) renderHistory();
  });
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
