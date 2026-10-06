/* EEM launcher UI (ACETATE).
 *
 * Rule for this file: never invent state. Every value shown is fetched from the
 * launcher API, and every failure is shown as a failure. A launcher that lies
 * about what is installed or how many players are in a lobby is worse than no
 * launcher, because the user trusts it.
 *
 * Every visible string goes through t() (EN/FR, launcher.* keys in
 * i18n/strings.json). Every declaration sits ABOVE init(), which is the last
 * statement of the file: init() used to run before `const git` / `const act`
 * were evaluated and only avoided a ReferenceError by luck of an await.
 *
 * Structure: eight views (Play, Sessions, Console, Mods, Setup, Logs, Docs,
 * About) switched by showView(); the API layer, CSRF header and t() wiring are
 * unchanged from the previous layout. Only markup and rendering moved.
 */
import { t, setLang, getLang, LANGS } from './i18n.js';
import { renderMarkdown } from './markdown.js';
import {
  $, el, icon, toast, api, post, every, ago, busy, setStatus, confirmClick, button, errText
} from './kit.js';
import { initConsole, enterConsole, focusSession, consoleRevision } from './console.js';
import { initIdentity } from './identity.js';

/* ── language ──────────────────────────────────────────────────────── */
function detectLang() {
  try {
    const saved = localStorage.getItem('eem.lang');
    if (saved && LANGS.includes(saved)) return saved;
  } catch (_) { /* storage can be blocked */ }
  return String(navigator.language || '').toLowerCase().startsWith('fr') ? 'fr' : 'en';
}
setLang(detectLang());
document.documentElement.lang = getLang();

/** Fill every element that carries a data-i18n* attribute. */
function applyI18n(root) {
  for (const n of root.querySelectorAll('[data-i18n]')) n.textContent = t(n.dataset.i18n);
  for (const n of root.querySelectorAll('[data-i18n-ph]')) n.setAttribute('placeholder', t(n.dataset.i18nPh));
  for (const n of root.querySelectorAll('[data-i18n-title]')) n.setAttribute('title', t(n.dataset.i18nTitle));
  for (const n of root.querySelectorAll('[data-i18n-aria]')) n.setAttribute('aria-label', t(n.dataset.i18nAria));
  // The rail collapses to icons under 1180px: the label becomes the tooltip.
  for (const tab of root.querySelectorAll('.tab')) {
    const label = tab.querySelector('.tab__txt');
    if (label) { tab.title = label.textContent; tab.setAttribute('aria-label', label.textContent); }
  }
}

/* ── state (all declared before init) ──────────────────────────────── */
const state = {
  pf: null,
  view: 'play',
  mode: 'solo',
  lobbies: [],
  mods: [],
  modsLoaded: false,
  modArg: '',
  modFilter: 'all',
  modSearch: '',
  modFocusKey: '',
  sets: [],
  diag: null,
  logSel: '',
  client: { launcher: '—', server: null, reachable: false },
  install: null,
  config: null,
  configReady: null,
  selected: null,
  needPassword: false,
  activating: false,
  codes: {},
  terrains: [],
  terrainsLoaded: false,
  hostVis: 'public',
  created: null,
  gameFolderOpen: false,
  docNames: [],
  docTexts: new Map(),
  docQuery: '',
  docOpen: '',
  docsReady: false,
  enabledCount: 0,
  onCommandLine: 0,
  needsPreset: 0,
  latency: [],
  sig: {}
};

const VIEWS = ['play', 'sessions', 'console', 'mods', 'setup', 'logs', 'docs', 'about'];

/* URL hash (from the Eden button) -> view. The old names still work. */
const HASH_VIEW = {
  play: 'play', sessions: 'sessions', join: 'sessions', console: 'console', git: 'console', activity: 'console',
  mods: 'mods', setup: 'setup', install: 'setup', admin: 'setup', logs: 'logs', docs: 'docs',
  about: 'about', credits: 'about'
};

/* Official terrains and the DLC that carries them. A lookup, not a whitelist:
 * the raw name always displays, this only ADDS a human label when it knows one. */
const DLC = {
  altis: 'Arma 3',
  stratis: 'Arma 3',
  tanoa: 'Arma 3: Contact',
  apex: 'Arma 3: Apex',
  livonia: 'Arma 3: Livonia',
  'sang-kuplot': 'Arma 3: Contact',
  desert: 'Arma 3: Contact',
  woodland: 'Arma 3: Contact',
  csm: 'Arma 3: Global Mobilization'
};

/* What each document is FOR, in one line. [name, has-blurb-key]. */
const DOC_INDEX = [
  ['start', ['GUIDE', 'LOBBY', 'LAUNCHER']],
  ['sync', ['SYNC', 'PROTOCOL', 'PAIR_TEST']],
  ['dev', ['REFERENCE', 'CONTRIBUTING_GUIDE']]
];

const MAX_SEATS = 32;
const SPARK_N = 30;
const RECENT_KEY = 'eem.recent';

/** Re-render a list only when what it shows changed: a poll every few seconds
 *  must not replay the ink-in animation or steal keyboard focus. */
function changed(key, sig) {
  const s = typeof sig === 'string' ? sig : JSON.stringify(sig);
  if (state.sig[key] === s) return false;
  state.sig[key] = s;
  return true;
}

/* ── time ──────────────────────────────────────────────────────────── */
function when(ms) {
  if (!ms) return t('launcher.when.never');
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return t('launcher.when.s', s);
  if (s < 3600) return t('launcher.when.min', Math.round(s / 60));
  if (s < 86400) return t('launcher.when.h', Math.round(s / 3600));
  return new Date(ms).toLocaleString();
}

function humanSize(n) {
  if (!n) return t('launcher.size.b', 0);
  if (n < 1024) return t('launcher.size.b', n);
  if (n < 1024 * 1024) return t('launcher.size.kb', (n / 1024).toFixed(1));
  return t('launcher.size.mb', (n / 1024 / 1024).toFixed(1));
}

/* ── views ─────────────────────────────────────────────────────────── */
function showView(name, opts) {
  if (!VIEWS.includes(name)) return;
  state.view = name;
  const appEl = document.getElementById('app');
  if (appEl) appEl.dataset.view = name;
  for (const v of document.querySelectorAll('.view')) v.hidden = v.dataset.view !== name;
  for (const tab of document.querySelectorAll('.tab')) tab.setAttribute('aria-selected', String(tab.dataset.view === name));
  if (!opts || opts.hash !== false) {
    // replaceState, not location.hash: a tab click must not fill the history
    // and must not fire hashchange back into this function.
    try { history.replaceState(null, '', '#' + name); } catch (_) { /* file:// or sandbox */ }
  }
  onEnter(name);
  window.scrollTo(0, 0);
}

function onEnter(name) {
  if (name === 'docs') loadDocs();
  else if (name === 'about') renderAbout();
  else if (name === 'console') enterConsole();
  else if (name === 'sessions') { loadLobbies(); loadTerrains(); }
  else if (name === 'mods') reloadMods();
  else if (name === 'logs') loadLogs();
  else if (name === 'setup') { loadNet(); loadServers(true); }
}

/** #console/<sessionId> opens the console on that session; #<view> opens a view. */
function parseHash() {
  let raw = '';
  try { raw = decodeURIComponent(location.hash.replace(/^#/, '')); } catch (_) { return null; }
  const at = raw.indexOf('/');
  const name = (at < 0 ? raw : raw.slice(0, at)).toLowerCase();
  const view = HASH_VIEW[name];
  if (!view) return null;
  return { view, arg: at < 0 ? '' : raw.slice(at + 1).slice(0, 64) };
}

function applyHash() {
  const h = parseHash();
  if (!h) return;
  if (h.view === 'console' && h.arg) focusSession(h.arg, '');
  showView(h.view, { hash: false });
}

/** Arrow keys move between the vertical tabs, as a tablist should. */
function tabKeys(e) {
  const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
  if (!keys.includes(e.key)) return;
  const tabs = [...document.querySelectorAll('.tab')];
  let i = tabs.indexOf(document.activeElement);
  if (i < 0) i = tabs.findIndex((x) => x.getAttribute('aria-selected') === 'true');
  if (e.key === 'ArrowDown') i = (i + 1) % tabs.length;
  else if (e.key === 'ArrowUp') i = (i - 1 + tabs.length) % tabs.length;
  else if (e.key === 'Home') i = 0;
  else i = tabs.length - 1;
  e.preventDefault();
  tabs[i].focus();
  showView(tabs[i].dataset.view);
}

/** Check marks inside the pre-flight rows. */
function decorateSheets() {
  for (const mark of document.querySelectorAll('.check__mark')) {
    if (mark.firstChild) continue;
    mark.append(icon('i-check', 'm-ok'), icon('i-cross', 'm-bad'), icon('i-warn', 'm-warn'));
  }
}

/* ── status: ticker, stamp, pre-flight ─────────────────────────────── */
function setCheck(id, st, val) {
  const li = $('#' + id);
  if (!li) return;
  li.dataset.state = st;
  const v = $('#' + id + 'Val');
  if (v) { v.textContent = val || '—'; v.title = val || ''; }
}

function renderTicker() {
  const rev = consoleRevision();
  $('#tkRev').textContent = rev === null || rev === undefined ? '—' : 'r' + rev;
  $('#tkArg').textContent = state.modArg ? '-mod=' + state.modArg : '—';
  renderPlaySub();
  const tk = $('#tkMod');
  const s = state.install;
  if (!s) { tk.textContent = '—'; tk.dataset.state = 'unknown'; return; }
  if (!s.arma) { tk.textContent = t('launcher.install.armaMissing'); tk.dataset.state = 'err'; }
  else if (!s.mod.installed) { tk.textContent = t('launcher.install.notInstalled'); tk.dataset.state = 'err'; }
  else if (s.mod.outdated) { tk.textContent = t('launcher.install.outdated'); tk.dataset.state = 'warn'; }
  else { tk.textContent = s.mod.version ? 'v' + s.mod.version : t('launcher.install.upToDate'); tk.dataset.state = 'ok'; }
}

/** The line under the big word: the -mod= line for solo, where the button goes
 *  for host and join, so the stamp is never a silent redirect. */
function renderPlaySub() {
  const sub = $('#playSub');
  if (!sub) return;
  if (state.mode === 'host') sub.textContent = t('launcher.play.subHost');
  else if (state.mode === 'join') sub.textContent = t('launcher.play.subJoin');
  else sub.textContent = state.modArg ? '-mod=' + state.modArg : '-mod=';
}

/** The last 30 latency samples as a polyline in a 60x14 box. */
function renderSpark() {
  const svg = $('#tkSpark');
  const line = $('#tkSparkLine');
  if (!svg || !line) return;
  const h = state.latency;
  svg.dataset.empty = String(h.length < 2);
  if (h.length < 2) { line.setAttribute('points', ''); return; }
  const max = Math.max.apply(null, h.concat([1]));
  const min = Math.min.apply(null, h);
  const span = Math.max(max - min, 1);
  line.setAttribute('points', h.map((v, i) => (i * (60 / (SPARK_N - 1))).toFixed(1) + ',' + (13 - ((v - min) / span) * 12).toFixed(1)).join(' '));
}

/** One pre-flight row from the server's check: the value is the detail when it
 *  is fine and the FIX when it is not; the tooltip carries both. */
function setPfCheck(id, c) {
  if (!c) { setCheck(id, 'unknown', ''); return; }
  const bad = c.level !== 'ok';
  // The server's detail is English: a failing row is shown with the translated
  // headline (the full server text stays in the tooltip).
  const heads = id === 'pfExt'
    ? { warn: t('launcher.pf.fix.ext.warn'), err: t('launcher.pf.fix.ext.fail') }
    : { warn: t('launcher.pf.fix.be.warn'), err: c.fix || c.detail };
  const head = c.level === 'warn' ? heads.warn : heads.err;
  setCheck(id, c.level === 'ok' ? 'ok' : (c.level === 'warn' ? 'warn' : 'err'), bad ? head : (id === 'pfBE' ? t('launcher.pf.fix.be.ok') : c.detail));
  const li = $('#' + id);
  if (li) li.title = c.fix ? c.detail + ' - ' + c.fix : c.detail;
  const fix = li && $('#' + id + 'Fix');
  if (fix) fix.hidden = !bad || id === 'pfBE';
}

async function loadPreflight() {
  try {
    const r = await api('/api/preflight');
    state.pf = {};
    for (const c of r.checks || []) state.pf[c.id] = c;
  } catch (_) { state.pf = null; }
  renderPreflight();
}

function renderPreflight() {
  setPfCheck('pfExt', state.pf && state.pf.extension);
  setPfCheck('pfBE', state.pf && state.pf.battleye);
  const s = state.install;
  if (!s) {
    setCheck('pfArma', 'unknown', '');
    setCheck('pfMod', 'unknown', '');
  } else {
    setCheck('pfArma', s.arma ? 'ok' : 'err', s.arma ? s.arma : t('launcher.install.notFound'));
    if (!s.arma) setCheck('pfMod', 'unknown', '');
    else if (!s.mod.installed) setCheck('pfMod', 'err', t('launcher.install.notInstalled'));
    else if (s.mod.outdated) setCheck('pfMod', 'warn', t('launcher.install.outdated'));
    else setCheck('pfMod', 'ok', s.mod.version ? 'v' + s.mod.version : t('launcher.install.upToDate'));
  }
  const modFix = $('#pfModFix');
  if (modFix) modFix.hidden = !(s && s.arma && (!s.mod.installed || s.mod.outdated));
  const c = state.client;
  if (c && c.reachable && c.server) setCheck('pfServer', 'ok', 'v' + c.server.server);
  else if (c && (c.tried || c.launcher !== '—')) setCheck('pfServer', 'err', t('launcher.server.downShort'));
  else setCheck('pfServer', 'unknown', '');
  const stampEl = $('#serverStamp');
  if (stampEl && (stampEl.dataset.state === 'ok' || stampEl.dataset.state === 'warn')) {
    stampEl.dataset.state = document.querySelectorAll('#pfList .check[data-state="err"], #pfList .check[data-state="warn"]').length ? 'warn' : 'ok';
  }
  if (!state.modsLoaded) setCheck('pfMods', 'unknown', '');
  else if (state.needsPreset > 0) setCheck('pfMods', 'warn', t('launcher.pf.needPreset', state.needsPreset));
  else setCheck('pfMods', 'ok', state.enabledCount > 0 ? t('launcher.pf.modsN', state.enabledCount, state.onCommandLine) : t('launcher.pf.modsNone'));
}

/* ── versions ──────────────────────────────────────────────────────── */
async function loadVersions() {
  const chip = $('#serverState');
  const stamp = $('#serverStamp');
  const t0 = performance.now();
  try {
    const v = await api('/api/version');
    const ms = Math.round(performance.now() - t0);
    state.client = v;
    $('#footClient').textContent = t('launcher.foot.launcherV', v.launcher);
    $('#heroVersion').textContent = 'v' + v.launcher;
    if (v.reachable && v.server) {
      chip.dataset.state = 'up';
      chip.textContent = t('launcher.server.up', v.server.server);
      stamp.dataset.state = 'ok';
      stamp.textContent = t('launcher.stamp.online');
      $('#tkLatency').textContent = ms + ' ms';
      state.latency.push(ms);
      if (state.latency.length > SPARK_N) state.latency.shift();
      renderSpark();
      $('#footServer').textContent = t('launcher.foot.serverV', v.server.server, v.server.eem, v.server.protocol);
    } else {
      chip.dataset.state = 'down';
      chip.textContent = t('launcher.server.down');
      stamp.dataset.state = 'err';
      stamp.textContent = t('launcher.stamp.offline');
      $('#tkLatency').textContent = '—';
      $('#footServer').textContent = t('launcher.server.downShort');
    }
  } catch (e) {
    state.client = Object.assign({}, state.client, { reachable: false, server: null, tried: true });
    chip.dataset.state = 'down';
    chip.textContent = t('launcher.server.down');
    stamp.dataset.state = 'err';
    stamp.textContent = t('launcher.stamp.offline');
    $('#tkLatency').textContent = '—';
  }
  renderPreflight();
  if (state.view === 'about') renderAbout();
}

/* ── sessions: the lobby list, what this machine has of what a lobby needs, join, create ── */
const norm = (s) => String(s || '').trim().toLowerCase().replace(/^@/, '');

/** The lobby's terrain. `world` is the contract name; older servers said `map`. */
const worldOf = (l) => String((l && (l.world || l.map)) || '');
/** A required-mod entry: `mod` is the contract name, `name` what older servers said. */
const reqName = (r) => String((r && (r.mod || r.name)) || '');
/** The identity of a mod in the launcher's own state (what /api/mods toggles). */
const modKey = (m) => m.workshopId || m.folder || m.name;

/** "Arma 3: Contact" -> "Contact"; the base game is just "Arma 3". */
function dlcTag(raw) {
  const dlc = DLC[String(raw || '').toLowerCase()];
  if (!dlc) return '';
  return dlc.replace(/^Arma 3:\s*/, '') || 'Arma 3';
}

/** The local mod (from the scan) that satisfies a requirement, or null. */
function localModFor(r) {
  const k = norm(reqName(r));
  if (!k) return null;
  return state.mods.find((m) => (r.workshopId && m.workshopId === r.workshopId) || norm(m.folder) === k || norm(m.name) === k) || null;
}

function terrainFor(world) {
  const k = norm(world);
  return state.terrains.find((x) => norm(x.world) === k) || null;
}

/** What this machine has of what a lobby needs: the terrain, and each required
 *  mod, as ok / off (installed but not enabled: one click fixes it) / missing.
 *  Pure: the same inputs give the same answer, so a card and the join panel
 *  can never disagree. Nothing is guessed: before the scans have answered, the
 *  states stay 'unknown'. */
function checkLobby(l) {
  const out = { world: worldOf(l), worldState: 'unknown', worldMod: '', mods: [], activate: [], missing: [], ready: true };
  const activate = new Map();
  if (out.world && state.terrainsLoaded) {
    const tr = terrainFor(out.world);
    if (!tr) out.worldState = 'missing';
    else if (tr.source === 'official') out.worldState = 'ok';
    else {
      out.worldMod = tr.mod;
      const m = state.mods.find((x) => norm(x.folder) === norm(tr.mod));
      if (m && m.enabled) out.worldState = 'ok';
      else { out.worldState = 'off'; if (m) activate.set(modKey(m), m); }
    }
  }
  if (state.modsLoaded) {
    for (const r of l.requiredMods || []) {
      const name = reqName(r);
      if (!name) continue;
      const m = localModFor(r);
      const st = !m ? 'missing' : (m.enabled ? 'ok' : 'off');
      out.mods.push({ name, classes: Number(r.classes) || 0, state: st });
      if (st === 'off' && m) activate.set(modKey(m), m);
      if (st === 'missing') out.missing.push(name);
    }
  }
  out.activate = [...activate.values()];
  out.ready = out.worldState !== 'missing' && out.missing.length === 0 && out.activate.length === 0;
  return out;
}

/** Enable the installed-but-off mods a lobby needs. Matched against the local
 *  scan, so it either turns a real mod on or says nothing was there: it is not a
 *  download. Returns how many were switched on. */
async function activateLocal(list) {
  let n = 0;
  for (const m of list) {
    await post('/api/mods', { key: modKey(m), enable: true });
    n += 1;
  }
  await reloadMods();
  return n;
}

/** Seats as a segmented bar plus a "2/16" count on the same line. The list
 *  endpoint gives a COUNT, not names, so the bar says how full the lobby is and
 *  nothing more; the real per-person colours are in the Console. Past 32 seats
 *  the segments are scaled, so the bar is always one row of at most 32. */
function seatBar(players, max) {
  const wrap = el('div', 'lobby__seats');
  const cap = Math.max(max || 0, players || 0);
  const bar = el('div', 'seatbar' + (max && players >= max ? ' seatbar--full' : ''));
  const segs = Math.min(cap, MAX_SEATS);
  const lit = cap > MAX_SEATS ? Math.round((players / cap) * MAX_SEATS) : players;
  for (let i = 0; i < segs; i++) bar.appendChild(el('i', i < lit ? 'on' : ''));
  wrap.appendChild(bar);
  wrap.appendChild(el('span', 'lobby__count mono', players + '/' + (max || '?')));
  wrap.setAttribute('role', 'img');
  wrap.setAttribute('aria-label', t('launcher.lobby.players', players, max || '?'));
  return wrap;
}

/** The host name as the server sent it, unless the server had none: its English
 *  fallback ("unknown host") must not be printed inside a French sentence. */
function hostLabel(raw) {
  const name = String(raw || '').trim();
  if (!name || /^unknown host$/i.test(name) || name === '?') return t('launcher.lobby.hostUnknown');
  return t('launcher.lobby.host', name);
}

function branchLabel(n) {
  return n === 1 ? t('launcher.lobby.branch1') : t('launcher.lobby.branchN', n);
}

/** A chip on a card: terrain and mods, coloured by whether this machine has them. */
function needChip(kind, text, st) {
  const c = el('span', 'chip');
  c.dataset.state = st;
  c.appendChild(document.createTextNode(text));
  c.dataset.kind = kind;
  return c;
}

function lobbyRow(l, mini) {
  const li = el('li', 'lobby' + (mini ? ' lobby--mini' : '') + (l.hasPassword ? ' lobby--locked' : ''));
  // A real button target: the row was mouse-only.
  li.tabIndex = 0;
  li.setAttribute('role', 'button');
  const chosen = !!(state.selected && state.selected.sessionId === l.sessionId);
  li.setAttribute('aria-pressed', String(chosen));

  // A stamp, pinned to the corner so it never competes with the counts.
  if (l.hasPassword) {
    const lock = el('span', 'stamp stamp--sm lobby__stamp');
    lock.dataset.state = 'warn';
    lock.title = t('launcher.lobby.locked');
    lock.append(icon('i-lock'), document.createTextNode(' ' + t('launcher.lobby.lockedShort')));
    li.appendChild(lock);
  }

  // The kicker is the terrain (and the DLC that carries it). When the terrain is
  // unknown the line stays empty rather than saying so: an unknown is not a headline.
  const world = worldOf(l);
  const dlc = dlcTag(world);
  const kick = el('div', 'lobby__kicker', world ? (dlc ? world + ' · ' + dlc : world) : '');
  if (!world) kick.setAttribute('aria-hidden', 'true');
  li.appendChild(kick);
  li.appendChild(el('h3', 'lobby__title' + (l.title ? '' : ' lobby__title--empty'), l.title || t('launcher.lobby.untitled')));

  const bits = [hostLabel(l.hostName)];
  if (l.topic) bits.push(l.topic);
  if (l.eemVersion) bits.push('EEM ' + l.eemVersion);
  if (l.branches) bits.push(branchLabel(l.branches));
  li.appendChild(el('div', 'lobby__meta', bits.join(' · ')));

  if (!l._gone) li.appendChild(seatBar(l.players || 0, l.maxPlayers));

  // What it needs, against this machine. Only for a live lobby: a remembered
  // session that is not listed has nothing to check.
  if (!l._gone) {
    const chk = checkLobby(l);
    const chips = el('div', 'lobby__chips');
    if (chk.world && chk.worldState !== 'unknown') {
      const word = { ok: 'launcher.lobby.terrainOk', off: 'launcher.lobby.terrainOff', missing: 'launcher.lobby.terrainMissing' }[chk.worldState];
      chips.appendChild(needChip('terrain', t(word), chk.worldState === 'ok' ? 'ok' : (chk.worldState === 'off' ? 'warn' : 'err')));
    }
    const nreq = (l.requiredMods || []).length;
    if (nreq) {
      const bad = chk.mods.filter((x) => x.state !== 'ok').length;
      const known = state.modsLoaded;
      chips.appendChild(needChip('mods', known && bad ? t('launcher.lobby.modsBad', nreq, bad) : t('launcher.lobby.modsN', nreq), known ? (bad ? 'err' : 'ok') : 'idle'));
    }
    if (chips.childNodes.length) li.appendChild(chips);
  }

  // The card selects; joining is done in the panel beside the list, where the
  // checks and the password are. Say so, with a text and a chevron.
  const foot = el('div', 'lobby__foot');
  const cta = el('span', 'lobby__cta');
  cta.append(document.createTextNode(t('launcher.lobby.open')), icon('i-go'));
  foot.appendChild(cta);
  li.appendChild(foot);
  li._foot = foot;

  li.title = l.sessionId;
  li.addEventListener('click', () => selectLobby(l));
  li.addEventListener('keydown', (e) => {
    if (e.target === li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); selectLobby(l); }
  });
  return li;
}

function renderLobbies() {
  const list = $('#lobbyList');
  const needle = ($('#lobbySearch').value || '').trim().toLowerCase();
  const rows = needle
    ? state.lobbies.filter((l) => ((l.title || '') + ' ' + (l.topic || '') + ' ' + (l.hostName || '') + ' ' + worldOf(l)).toLowerCase().includes(needle))
    : state.lobbies;
  $('#lobbyEmpty').hidden = rows.length > 0;
  const chosen = state.selected ? state.selected.sessionId : '';
  if (changed('lobbies', [needle, chosen, state.modsLoaded, state.terrainsLoaded, state.mods.map((m) => m.enabled), rows])) {
    list.replaceChildren();
    rows.forEach((l) => list.appendChild(lobbyRow(l, false)));
  }
  renderRecent();
  renderJoinPanel();
}

async function loadLobbies() {
  try {
    const r = await api('/api/sessions');
    state.lobbies = Array.isArray(r.sessions) ? r.sessions : [];
    state.codes = r.codes || {};
    // Without the admin overview the list is discovery plus this launcher's own lobbies: say so.
    const scope = $('#lobbyScopeNote');
    if (scope) scope.hidden = !!r.privileged;
    // A selected lobby that is listed again is refreshed (players, requirements).
    if (state.selected && !state.selected._gone) {
      const again = state.lobbies.find((x) => x.sessionId === state.selected.sessionId);
      if (again) state.selected = again;
    }
    renderLobbies();
  } catch (e) {
    if (state.view === 'sessions') toast(t('launcher.lobby.unavailable', e.message), 'err');
    state.lobbies = [];
    renderLobbies();
  }
}

async function loadTerrains() {
  try {
    const r = await api('/api/terrains');
    state.terrains = Array.isArray(r.terrains) ? r.terrains : [];
    state.terrainsLoaded = true;
    fillTerrains();
    renderLobbies();
  } catch (e) {
    // Not fatal: without the scan the terrain checks stay 'unknown' and the
    // picker keeps its free-text field.
    state.terrainsLoaded = false;
    fillTerrains();
  }
}

/* recent sessions: what THIS machine joined, remembered locally */
function readRecent() {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((r) => r && typeof r.sessionId === 'string').slice(0, 6) : [];
  } catch (_) { return []; }
}

function rememberRecent(l) {
  if (!l || !l.sessionId) return;
  const rest = readRecent().filter((r) => r.sessionId !== l.sessionId);
  rest.unshift({ sessionId: String(l.sessionId).slice(0, 64), title: String(l.title || '').slice(0, 60), map: String(worldOf(l)).slice(0, 40), at: Date.now() });
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(rest.slice(0, 6))); } catch (_) { /* not persisted */ }
  renderRecent();
}

function renderRecent() {
  const list = $('#recentList');
  const recent = readRecent().slice(0, 3);
  $('#recentEmpty').hidden = recent.length > 0;
  const live = new Map(state.lobbies.map((l) => [l.sessionId, l]));
  const rows = recent.map((r) => {
    const l = live.get(r.sessionId);
    return l ? Object.assign({}, l, { _at: r.at }) : { sessionId: r.sessionId, title: r.title, map: r.map, players: 0, maxPlayers: 0, _at: r.at, _gone: true };
  });
  if (!changed('recent', rows)) return;
  list.replaceChildren();
  rows.forEach((l) => {
    const li = lobbyRow(l, true);
    // A remembered session that is not listed has no live seat data, so
    // lobbyRow drew no seat bar: no 0/0 is shown as if it were a fact.
    if (l._gone) li.classList.add('lobby--gone');
    const foot = li._foot;
    if (foot) foot.insertBefore(el('span', 'lobby__ago', l._gone ? t('launcher.play.notListed') : t('launcher.play.joinedAgo', ago(l._at))), foot.firstChild);
    list.appendChild(li);
  });
}

/** Show the outcome of a play/join call and, above all, its steps. */
function playOutcome(r) {
  if (r.steps) showSteps(r.steps);
  if (r.code) $('#joinCode').value = r.code;
  if (r.placed) toast(t('launcher.play.placed', r.sessionId || ''), 'ok');
  else if (r.launched) toast(t('launcher.play.started'), 'ok');
  else toast(t('launcher.play.ok'), 'ok');
}

const JOIN_ERRORS = ['wrong-password', 'bad-code', 'session-full', 'unknown-session', 'missing-mods', 'world-mismatch',
  'incompatible-eem', 'rate-limited', 'arma-running', 'intent-pending', 'lan-exited', 'lan-not-ready', 'timeout', 'arma-not-found', 'admin-denied', 'eem-server-unreachable', 'mod-not-installed', 'spawn-failed'];

/** A refused join, in words: the reason for the code, then what the server (or
 *  the failing step) said about it. */
function joinFailText(e) {
  const code = e.body && e.body.error ? String(e.body.error) : '';
  let detail = e.message;
  if (e.body && Array.isArray(e.body.steps)) {
    const bad = e.body.steps.filter((s) => !s.ok).map((s) => s.detail).filter(Boolean);
    if (bad.length) detail = bad.join(' | ');
  }
  if (JOIN_ERRORS.indexOf(code) >= 0) return t('launcher.joinerr.' + code) + (detail && detail !== code ? ' (' + detail + ')' : '');
  return t('launcher.join.failed', detail);
}

/** Join through the launcher's Play pipeline: the server is asked first (so a
 *  wrong code or password is reported now), then Arma is started or a running
 *  Eden is placed in the session. */
async function doJoin(payload, meta) {
  const st = $('#joinStatus');
  return busy($('#btnJoinCode'), async () => {
    setStatus(st, 'busy', t('launcher.working'));
    try {
      let r;
      try {
        r = await post('/api/play', payload, 90000);
      } catch (e) {
        // Arma already runs: the person decides, nothing is launched behind their back.
        if (e.body && e.body.error === 'arma-running' && window.confirm(t('launcher.net.runningAsk'))) r = await post('/api/play', Object.assign({}, payload, { confirmRunning: true }), 90000);
        else throw e;
      }
      playOutcome(r);
      setStatus(st, 'ok', r.placed ? t('launcher.play.placed', r.sessionId || '') : t('launcher.play.started'));
      if (meta) rememberRecent(meta);
      focusSession(r.sessionId || payload.sessionId || (meta && meta.sessionId) || '', r.code || payload.code || '');
      return true;
    } catch (e) {
      if (e.body && e.body.steps) showSteps(e.body.steps);
      setStatus(st, 'err', joinFailText(e));
      toast(joinFailText(e), 'err');
      if (e.body && e.body.error === 'wrong-password') revealPassword();
      return false;
    }
  });
}

function revealPassword() {
  $('#passwordField').hidden = false;
  $('#joinPassword').focus();
}

/** Pick a lobby: the join panel shows what it needs and what this machine has. */
function selectLobby(l) {
  state.selected = l;
  state.needPassword = false;
  setStatus($('#joinStatus'), '', '');
  $('#joinCode').value = '';
  if (state.view !== 'sessions') showView('sessions');
  renderLobbies();
  const sheet = $('#joinSheet');
  if (sheet && sheet.scrollIntoView) sheet.scrollIntoView({ block: 'nearest' });
}

function clearSelection() {
  state.selected = null;
  state.needPassword = false;
  $('#joinPassword').value = '';
  renderLobbies();
}

/** A requirement row: a mark, the name, the state in words. */
function reqLine(st, text) {
  const line = el('li', 'req req--' + st);
  line.appendChild(icon(st === 'ok' ? 'i-check' : (st === 'off' ? 'i-warn' : 'i-cross')));
  line.appendChild(el('span', null, text));
  return line;
}

function renderJoinPanel() {
  const box = $('#joinPick');
  const l = state.selected;
  const pw = $('#passwordField');
  if (!l) {
    if (changed('joinpanel', 'none')) {
      box.replaceChildren(el('p', 'hint', t('launcher.join.pickHint')));
    }
    pw.hidden = !state.needPassword;
    $('#btnJoinCode').textContent = t('launcher.sessions.join');
    return;
  }
  const chk = l._gone ? null : checkLobby(l);
  const sig = [l.sessionId, l.players, l.maxPlayers, l.hasPassword, chk && chk.worldState, chk && chk.mods, chk && chk.activate.map(modKey), state.activating];
  pw.hidden = !(l.hasPassword || state.needPassword);
  $('#btnJoinCode').textContent = t('launcher.join.joinNamed', l.title || l.sessionId);
  if (!changed('joinpanel', sig)) return;

  box.replaceChildren();
  const head = el('div', 'pick__head');
  const title = el('h3', 'pick__title', l.title || t('launcher.lobby.untitled'));
  const clear = button('×', 'btn--ghost btn--icon btn--sm', clearSelection);
  clear.title = t('launcher.join.clear');
  clear.setAttribute('aria-label', t('launcher.join.clear'));
  head.append(title, clear);
  box.appendChild(head);
  const bits = [hostLabel(l.hostName)];
  if (!l._gone) bits.push(t('launcher.lobby.players', l.players || 0, l.maxPlayers || '?'));
  if (l.hasPassword) bits.push(t('launcher.lobby.locked'));
  box.appendChild(el('p', 'pick__meta', bits.join(' · ')));
  if (!chk) { box.appendChild(el('p', 'hint', t('launcher.join.notListed'))); return; }

  const ul = el('ul', 'reqs');
  if (chk.world && chk.worldState !== 'unknown') {
    const dlc = dlcTag(chk.world);
    const name = dlc ? chk.world + ' (' + dlc + ')' : chk.world;
    const key = { ok: 'launcher.join.terrainOk', off: 'launcher.join.terrainOff', missing: 'launcher.join.terrainMissing' }[chk.worldState];
    ul.appendChild(reqLine(chk.worldState, t(key, name, chk.worldMod)));
  } else if (chk.world) {
    ul.appendChild(el('li', 'req', t('launcher.join.terrainIs', chk.world)));
  }
  for (const m of chk.mods) {
    const key = { ok: 'launcher.join.modOk', off: 'launcher.join.modOff', missing: 'launcher.join.modMissing' }[m.state];
    ul.appendChild(reqLine(m.state, t(key, m.name) + (m.classes ? ' · ' + t('launcher.join.classes', m.classes) : '')));
  }
  if (ul.childNodes.length) box.appendChild(ul);

  if (chk.activate.length) {
    const act = button(t('launcher.join.activate', chk.activate.length), 'btn--secondary btn--sm', async (ev) => {
      state.activating = true;
      await busy(ev.currentTarget, async () => {
        setStatus($('#joinStatus'), 'busy', t('launcher.working'));
        try {
          const n = await activateLocal(chk.activate);
          setStatus($('#joinStatus'), 'ok', t('launcher.join.activated', n));
          toast(t('launcher.join.activated', n), 'ok');
        } catch (e) {
          setStatus($('#joinStatus'), 'err', t('launcher.failed', errText(e)));
        }
      });
      state.activating = false;
      renderLobbies();
    });
    box.appendChild(act);
  }
  if (chk.missing.length || chk.worldState === 'missing') {
    const warn = el('div', 'pick__warn');
    warn.dataset.state = 'err';
    const list = chk.missing.slice();
    if (chk.worldState === 'missing') list.unshift(t('launcher.join.terrainName', chk.world));
    warn.appendChild(el('b', null, t('launcher.join.missingTitle')));
    warn.appendChild(el('span', null, list.join(', ')));
    warn.appendChild(el('span', 'pick__why', t('launcher.join.missingWhy')));
    box.appendChild(warn);
  }
  if (chk.ready && (chk.mods.length || chk.worldState === 'ok')) box.appendChild(el('p', 'pick__ready', t('launcher.join.ready')));
}

async function joinNow() {
  const code = ($('#joinCode').value || '').trim().toUpperCase();
  const password = ($('#joinPassword').value || '');
  const st = $('#joinStatus');
  if (code) { await doJoin({ code, password }); return; }
  const l = state.selected;
  if (!l) { setStatus(st, 'err', t('launcher.join.needCode')); $('#joinCode').focus(); return; }
  if (l.hasPassword && !password) {
    revealPassword();
    setStatus(st, 'err', t('launcher.join.needPassword', l.title || l.sessionId));
    return;
  }
  await doJoin({ sessionId: l.sessionId, password }, l);
}

/* ── create a lobby ───────────────────────────────────────────────── */
function setVisibility(v) {
  state.hostVis = v;
  for (const b of document.querySelectorAll('.seg__b[data-visibility]')) b.setAttribute('aria-pressed', String(b.dataset.visibility === v));
  $('#hostVisHint').textContent = t(v === 'public' ? 'launcher.host.visPublicHint' : 'launcher.host.visPrivateHint');
}

/** The terrain picker: what the game ships with, what the @mod folders add, and
 *  a free-text field for anything else (a Workshop terrain is not in the scan). */
function fillTerrains() {
  const sel = $('#hostWorld');
  const keep = sel.value;
  sel.replaceChildren();
  const any = el('option', null, t('launcher.host.worldAny'));
  any.value = '';
  sel.appendChild(any);
  const official = state.terrains.filter((x) => x.source === 'official');
  const fromMods = state.terrains.filter((x) => x.source !== 'official');
  const group = (label, rows, tag) => {
    if (!rows.length) return;
    const g = el('optgroup');
    g.label = label;
    for (const x of rows) {
      const o = el('option', null, tag(x));
      o.value = x.world;
      g.appendChild(o);
    }
    sel.appendChild(g);
  };
  group(t('launcher.host.worldOfficial'), official, (x) => x.world + (x.dlc && x.dlc !== 'Arma 3' ? ' · ' + x.dlc : ''));
  group(t('launcher.host.worldMods'), fromMods, (x) => x.world + ' · ' + x.mod);
  const other = el('option', null, t('launcher.host.worldOther'));
  other.value = '__other';
  sel.appendChild(other);
  if (keep && [...sel.options].some((o) => o.value === keep)) sel.value = keep;
  syncWorldField();
  $('#hostWorldNote').textContent = state.terrainsLoaded ? t('launcher.host.worldScan', fromMods.length) : t('launcher.host.worldNoScan');
}

function syncWorldField() {
  $('#hostWorldOther').hidden = $('#hostWorld').value !== '__other';
}

/** The terrain the form names, '' when none. */
function chosenWorld() {
  const v = $('#hostWorld').value;
  if (v === '__other') return ($('#hostWorldOther').value || '').trim().slice(0, 64);
  return v;
}

/** The requirements a lobby is created with: the mods this person has enabled,
 *  plus the mod that carries the chosen terrain when it comes from a @mod. */
function requiredFromForm() {
  const out = [];
  const seen = new Set();
  const add = (name, workshopId) => {
    const k = norm(name);
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push({ mod: name, classes: 0, workshopId: workshopId || '' });
  };
  const w = chosenWorld();
  const tr = w ? terrainFor(w) : null;
  if (tr && tr.source === 'mod') add(tr.mod, '');
  if ($('#hostReqMods').checked) {
    for (const m of state.mods) if (m.enabled) add(m.folder || m.name, m.workshopId);
  }
  return out;
}

function syncReqMods() {
  const n = state.mods.filter((m) => m.enabled).length;
  $('#hostReqModsText').textContent = t('launcher.host.reqMods', n);
  $('#hostReqMods').disabled = n === 0;
  if (n === 0) $('#hostReqMods').checked = false;
}

async function hostCreate() {
  const st = $('#hostStatus');
  const title = ($('#hostTitle').value || '').trim().slice(0, 60);
  const password = $('#hostPassword').value || '';
  const max = Math.max(2, Math.min(64, parseInt($('#hostMax').value, 10) || 8));
  const world = chosenWorld();
  if ($('#hostWorld').value === '__other' && !world) { setStatus(st, 'err', t('launcher.host.needWorld')); $('#hostWorldOther').focus(); return; }
  const body = { visibility: state.hostVis, maxPlayers: max, requiredMods: requiredFromForm() };
  if (title) body.title = title;
  if (password) body.password = password;
  if (world) body.world = world;
  await busy($('#btnHostCreate'), async () => {
    setStatus(st, 'busy', t('launcher.working'));
    let r;
    try {
      r = await post('/api/session', body);
    } catch (e) { setStatus(st, 'err', t('launcher.host.failed', errText(e))); toast(t('launcher.host.failed', errText(e)), 'err'); return; }
    if (r && r.error) {
      const msg = r.error === 'session-exists' ? t('launcher.host.exists') : t('launcher.host.failed', r.detail || r.error);
      setStatus(st, 'err', msg);
      return;
    }
    setStatus(st, 'ok', t('launcher.host.created', r.code || r.sessionId));
    state.created = { sessionId: r.sessionId, code: r.code || '', password, title };
    $('#hostResultCode').textContent = r.code || r.sessionId;
    $('#hostResult').hidden = false;
    toast(t('launcher.host.created', r.code || r.sessionId), 'ok');
    focusSession(r.sessionId, r.code || '');
    await loadLobbies();
    if ($('#hostLaunch').checked) await doJoin({ sessionId: r.sessionId, code: r.code, password, world }, { sessionId: r.sessionId, title, map: world });
  });
}

/** Launch the game with the enabled mods, no session. */
async function doPlay() {
  const b = $('#btnPlay');
  b.disabled = true;
  toast(t('launcher.play.starting'));
  try {
    playOutcome(await post('/api/play', {}));
  } catch (e) {
    if (e.body && e.body.steps) showSteps(e.body.steps);
    toast(t('launcher.play.failed', e.message), 'err');
  } finally { b.disabled = false; }
}

/** The PLAY button does what the selected mode says. Solo starts Arma; host and
 *  join go to the Sessions sheet, where the form for that mode is. */
function setMode(mode) {
  state.mode = mode;
  for (const b of document.querySelectorAll('.mode')) b.setAttribute('aria-checked', String(b.dataset.mode === mode));
  const word = { solo: 'launcher.play.go', host: 'launcher.play.goHost', join: 'launcher.play.goJoin' }[mode];
  const hint = { solo: 'launcher.play.hintSolo', host: 'launcher.play.hintHost', join: 'launcher.play.hintJoin' }[mode];
  $('#playWord').textContent = t(word);
  $('#playHint').textContent = t(hint);
  $('#btnPlay').dataset.mode = mode;
  renderPlaySub();
}

function onPlay() {
  if (state.mode === 'host') {
    showView('sessions');
    $('#hostTitle').focus();
  } else if (state.mode === 'join') {
    showView('sessions');
    $('#joinCode').focus();
  } else {
    doPlay();
  }
}

/* ── mods: a two-column drawing board ──────────────────────────────── */
/** True when Workshop mods are the rarer kind. On a tie the local ones are tagged. */
function minorityIsSteam() {
  let steam = 0;
  for (const m of state.mods) if (m.source === 'steam') steam += 1;
  return steam < state.mods.length - steam;
}

function fmtMods(n) {
  if (n >= 1073741824) return (n / 1073741824).toFixed(1) + ' GB';
  if (n >= 1048576) return Math.round(n / 1048576) + ' MB';
  return Math.max(1, Math.round(n / 1024)) + ' KB';
}

function modRow(m, index) {
  const li = el('label', 'mod');
  const key = m.workshopId || m.folder || m.name;
  li.dataset.key = String(key);
  const cb = el('input');
  cb.type = 'checkbox';
  cb.checked = !!m.enabled;
  const name = el('span', 'mod__name', m.name);
  name.title = m.name;
  li.append(cb, name);
  // Source and size on every row: "where does this come from" is the whole
  // point of listing mods from four places.
  const tag = (m.source === 'steam' ? t('launcher.mods.workshop') : t('launcher.mods.local')) +
    (m.sizeBytes ? ' - ' + fmtMods(m.sizeBytes) : '');
  const chip = el('span', 'mod__tag', m.onDisk === false ? t('launcher.mods.notFound') : tag);
  chip.title = (m.origin ? m.origin + ' - ' : '') + (m.path || '');
  li.appendChild(chip);
  cb.addEventListener('change', async () => {
    const want = cb.checked;
    // The server's answer wins: if the write fails the checkbox is put back.
    state.modFocusKey = String(key);
    try {
      await post('/api/mods', { key, enable: want });
      await reloadMods();
    } catch (e) {
      cb.checked = !want;
      toast(t('launcher.mods.saveFailed', e.message), 'err');
    }
  });
  return li;
}

function modVisible(m) {
  if (state.modFilter === 'local' && m.source === 'steam') return false;
  if (state.modFilter === 'steam' && m.source !== 'steam') return false;
  const q = state.modSearch;
  return !q || String(m.name || '').toLowerCase().includes(q) || String(m.folder || '').toLowerCase().includes(q);
}

function renderMods() {
  const on = [];
  const off = [];
  for (const m of state.mods) {
    if (!modVisible(m)) continue;
    (m.enabled ? on : off).push(m);
  }
  $('#modCountOn').textContent = String(on.length);
  $('#modCountOff').textContent = String(off.length);
  $('#modEmptyOn').hidden = on.length > 0;
  $('#modEmptyOff').hidden = off.length > 0;
  if (!changed('mods', [state.modFilter, state.modSearch, minorityIsSteam(), on.map((m) => m.name), off.map((m) => m.name)])) return;
  const fill = (list, rows) => {
    list.replaceChildren();
    rows.forEach((m, i) => list.appendChild(modRow(m, i)));
  };
  fill($('#modList'), on);
  fill($('#modListOff'), off);
  if (state.modFocusKey) {
    // The row moved to the other column: keep the keyboard where the user was.
    const key = state.modFocusKey;
    state.modFocusKey = '';
    for (const row of document.querySelectorAll('.mod')) {
      if (row.dataset.key === key) { const cb = row.querySelector('input'); if (cb) cb.focus(); break; }
    }
  }
}

async function reloadMods() {
  try {
    const r = await api('/api/mods');
    state.mods = Array.isArray(r.mods) ? r.mods : [];
    state.modsLoaded = true;
    state.modArg = r.modArg || '';
    state.enabledCount = r.enabledCount || 0;
    state.onCommandLine = r.onCommandLine || 0;
    state.needsPreset = r.needsPreset || 0;
    $('#modEnabled').textContent = r.enabledCount;
    $('#modOnCli').textContent = r.onCommandLine;
    $('#modArg').textContent = '-mod=' + (r.modArg || '');
    $('#modPresetWrap').hidden = state.needsPreset === 0;
    $('#modNeedsPreset').textContent = state.needsPreset;
    state.sets = r.activationSets || [];
    renderSets(state.sets);
    renderMods();
    renderTicker();
    renderPreflight();
    syncReqMods();
    renderLobbies();
  } catch (e) {
    if (state.view === 'mods') toast(t('launcher.mods.unavailable', e.message), 'err');
  }
}

async function setAllMods(on) {
  try {
    await post('/api/mods', { all: on });
    await reloadMods();
    toast(t(on ? 'launcher.mods.allOn' : 'launcher.mods.allOff'), 'ok');
  } catch (e) {
    toast(t('launcher.failed', e.message), 'err');
  }
}

async function invertMods() {
  try {
    await post('/api/mods', { invert: true });
    await reloadMods();
    toast(t('launcher.mods.inverted'), 'ok');
  } catch (e) {
    toast(t('launcher.failed', e.message), 'err');
  }
}

/** The live -mod= line, to paste into a server config or a shortcut. */
async function copyModLine() {
  await copyText($('#modArg').textContent || '');
}

/** The ticker's -mod= line, copied on click. */
async function copyTickerArg() {
  if (!state.modArg) return;
  await copyText('-mod=' + state.modArg);
}

async function copyText(line) {
  try {
    await navigator.clipboard.writeText(line);
    toast(t('launcher.mods.copied'), 'ok');
    return;
  } catch (_) { /* fall through to the selection route */ }
  try {
    const ta = el('textarea');
    ta.value = line;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    toast(t(ok ? 'launcher.mods.copied' : 'launcher.mods.copyFailed'), ok ? 'ok' : 'err');
  } catch (_) { toast(t('launcher.mods.copyFailed'), 'err'); }
}

/* ── activation sets ───────────────────────────────────────────────── */
function renderSets(sets) {
  const wrap = $('#modSets');
  const list = $('#setList');
  list.replaceChildren();
  // The wrapper stays visible so the FIRST set can be saved.
  wrap.hidden = false;
  for (const s of sets || []) {
    const li = el('li', 'sets__item');
    const b = el('button', 'sets__apply', s.name);
    b.type = 'button';
    b.title = t('launcher.sets.tip', s.applicable, s.size);
    b.addEventListener('click', async () => {
      try {
        const r = await post('/api/mods', { applySet: s.name });
        await reloadMods();
        // The count is what was switched ON, which may be fewer than the label.
        toast(t('launcher.sets.applied', s.name, r.enabledCount), 'ok');
      } catch (e) {
        toast(t('launcher.failed', e.message), 'err');
      }
    });
    const stale = s.applicable < s.size;
    const meta = el('span', stale ? 'sets__meta sets__meta--warn' : 'sets__meta',
      stale ? t('launcher.sets.present', s.applicable, s.size) : t('launcher.sets.mods', s.applicable));
    const del = el('button', 'sets__del', '×');
    del.type = 'button';
    del.title = t('launcher.sets.delete');
    del.setAttribute('aria-label', t('launcher.sets.delete'));
    del.addEventListener('click', async () => {
      try {
        await post('/api/mods', { deleteSet: s.name });
        await reloadMods();
      } catch (e) { toast(t('launcher.failed', e.message), 'err'); }
    });
    li.append(b, meta, del);
    list.appendChild(li);
  }
}

async function saveSet() {
  const name = $('#setName').value.trim();
  if (!name) { toast(t('launcher.sets.needName'), 'err'); return; }
  try {
    const r = await post('/api/mods', { saveSet: name });
    $('#setName').value = '';
    await reloadMods();
    toast(t('launcher.sets.saved', name, r.size), 'ok');
  } catch (e) {
    toast(t('launcher.failed', e.message), 'err');
  }
}

async function importPreset(file) {
  if (!file) return;
  // The file NAME is irrelevant: the server identifies a preset by its content.
  const text = await file.text();
  try {
    const r = await post('/api/mods', { preset: text });
    await reloadMods();
    toast(t('launcher.mods.imported', r.imported), 'ok');
  } catch (e) {
    toast(t('launcher.mods.refused', e.message), 'err');
  }
}

/* ── logs: field notes, one tab per file ───────────────────────────── */
function logWhich(f) { return f.isRpt ? 'rpt' : (f.id === 'launcher' ? 'launcher' : 'server'); }

function selectLog(which) {
  const d = state.diag;
  if (!d) return;
  const rows = [...d.files, { id: 'rpt', path: d.armaRptNewest, exists: !!d.armaRptNewest, size: 0, mtime: 0, isRpt: true }];
  const f = rows.find((r) => logWhich(r) === which) || rows[0];
  const w = logWhich(f);
  state.logSel = w;
  for (const tab of document.querySelectorAll('.ntab')) tab.setAttribute('aria-selected', String(tab.dataset.which === w));
  $('#logWhat').textContent = f.id === 'launcher' || f.id === 'server' || f.id === 'rpt' ? t('launcher.log.' + f.id) : (f.what || '');
  $('#logPath').textContent = f.path || '—';
  const meta = $('#logMeta');
  if (!f.exists) meta.textContent = t('launcher.logs.missing');
  else if (f.isRpt) meta.textContent = t('launcher.logs.rptCount', d.armaRptCount);
  else meta.textContent = humanSize(f.size) + (f.empty ? t('launcher.logs.empty') : '') + ' · ' + when(f.mtime);
  const dl = $('#btnLogDl');
  dl.hidden = !f.exists;
  if (f.exists) dl.href = '/api/diagnostics/download?log=' + w;
  $('#btnLogView').disabled = !f.exists;
  if (f.exists) showLogTail(w);
  else {
    $('#logTailName').textContent = '—';
    $('#logTailBody').textContent = t('launcher.logs.notYet');
  }
}

async function loadLogs() {
  const tabs = $('#logTabs');
  const chip = $('#logsChip');
  let d;
  try {
    d = await api('/api/diagnostics');
  } catch (e) {
    chip.textContent = t('launcher.logs.unavailable');
    chip.dataset.state = 'err';
    return;
  }
  state.diag = d;

  const rows = [
    ...d.files,
    { id: 'rpt', path: d.armaRptNewest, exists: !!d.armaRptNewest, size: 0, mtime: 0, isRpt: true }
  ];
  const short = { launcher: 'launcher.logs.tabLauncher', server: 'launcher.logs.tabServer', rpt: 'launcher.logs.tabRpt' };

  tabs.replaceChildren();
  let any = false;
  for (const f of rows) {
    if (f.exists) any = true;
    const which = logWhich(f);
    const b = el('button', 'ntab' + (f.exists ? '' : ' ntab--missing'), short[f.id] ? t(short[f.id]) : (f.what || f.id));
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.dataset.which = which;
    b.setAttribute('aria-selected', 'false');
    b.addEventListener('click', () => selectLog(which));
    tabs.appendChild(b);
  }
  chip.textContent = any ? 'OK' : t('launcher.logs.none');
  chip.dataset.state = any ? 'ok' : 'warn';

  const crash = $('#logCrash');
  crash.replaceChildren();
  if (d.crashCount > 0) {
    crash.hidden = false;
    crash.appendChild(el('li', 'crashes__h', t('launcher.logs.crashes', d.crashCount, d.crashDir || 'crash/')));
    for (const c of d.crashes.slice(0, 5)) {
      crash.appendChild(el('li', 'mono', c.path.split(/[\\/]/).pop() + ' · ' + when(c.mtime)));
    }
  } else {
    crash.hidden = true;
  }
  const first = rows.find((r) => r.exists);
  selectLog(state.logSel || (first ? logWhich(first) : 'launcher'));
}

/** One log line as columns: time, level, event (bold), then the remaining
 *  key/value pairs, muted and on the same line. The launcher and the server both
 *  write one JSON object per line (or the same fields as `ts LEVEL event k=v`);
 *  the Arma report is free text and is shown as it is. A 300-character JSON
 *  string used to wrap in the middle of its own timestamp. */
const LOG_KNOWN = ['ts', 'time', 't', 'level', 'lvl', 'event', 'msg', 'message'];
const LOG_HUMAN = /^(\d{4}-\d\d-\d\dT[\d:.]+Z)\s+([A-Za-z]+)\s+(\S+)\s*(.*)$/;
function logLevelKey(v) {
  const l = String(v || '').toLowerCase();
  if (l.startsWith('err') || l === 'fatal') return 'err';
  if (l.startsWith('warn')) return 'warn';
  if (l === 'info') return 'info';
  return '';
}
function logRow(line) {
  const raw = String(line);
  let ts = '';
  let lv = '';
  let ev = '';
  let rest = '';
  const text = raw.trim();
  if (text.charAt(0) === '{') {
    try {
      const o = JSON.parse(text);
      ts = String(o.ts || o.time || o.t || '');
      lv = String(o.level || o.lvl || '');
      ev = String(o.event || o.msg || o.message || '');
      rest = Object.keys(o).filter((k) => LOG_KNOWN.indexOf(k) < 0)
        .map((k) => k + '=' + (typeof o[k] === 'string' ? o[k] : JSON.stringify(o[k]))).join(' ');
    } catch (_) { ts = ''; }
  } else {
    const m = LOG_HUMAN.exec(text);
    if (m) { ts = m[1]; lv = m[2]; ev = m[3]; rest = m[4]; }
  }
  if (!ts && !ev) {
    // A free-text line (the Arma report) that starts with a clock: the time
    // goes in the gutter like the structured lines, the text follows whole.
    const clock = /^(\d\d:\d\d:\d\d)\s+(.*)$/.exec(raw);
    if (clock) {
      const n = el('div', 'll ll--clock');
      n.append(el('span', 'll__t', clock[1]), el('span', 'll__x', clock[2]));
      return n;
    }
    return el('div', 'll ll--raw', raw);
  }
  const row = el('div', 'll');
  row.title = raw.length > 600 ? raw.slice(0, 600) + '…' : raw;
  const hm = /T(\d\d:\d\d:\d\d)/.exec(ts);
  row.appendChild(el('span', 'll__t', hm ? hm[1] : ts.slice(0, 8)));
  const lvl = el('span', 'll__l', (lv || '').toUpperCase().slice(0, 5));
  lvl.dataset.lv = logLevelKey(lv);
  row.appendChild(lvl);
  const msg = el('span', 'll__m');
  msg.appendChild(el('b', null, ev));
  if (rest) msg.appendChild(el('span', null, rest));
  row.appendChild(msg);
  return row;
}

function fillLogBody(body, lines) {
  body.replaceChildren();
  const frag = document.createDocumentFragment();
  for (const line of lines) frag.appendChild(logRow(line));
  body.appendChild(frag);
}

async function showLogTail(which) {
  const body = $('#logTailBody');
  body.textContent = t('launcher.loading');
  try {
    const r = await api('/api/diagnostics?log=' + encodeURIComponent(which));
    $('#logTailName').textContent = t('launcher.logs.tailName', which, (r.lines || []).length);
    if (r.exists === false) body.textContent = t('launcher.logs.notYet');
    else if ((r.lines || []).length) fillLogBody(body, r.lines);
    else body.textContent = t('launcher.logs.emptyBody');
    body.scrollTop = body.scrollHeight;
  } catch (e) {
    body.textContent = t('launcher.logs.unreadable', e.message);
  }
}

function openFolder(kind) {
  const d = state.diag;
  if (!d) return;
  const target = kind === 'rpt' ? d.armaRptDir : d.dataDir;
  if (!target) { toast(t('launcher.logs.unknownPath'), 'err'); return; }
  // Nothing is taken from the request beyond which KNOWN folder to open.
  post('/api/diagnostics/open', { which: kind })
    .then(() => toast(t('launcher.opened', target), 'ok'))
    .catch((e) => toast(t('launcher.openFailed', e.message), 'err'));
}

/* ── admin ─────────────────────────────────────────────────────────── */
async function loadAdmin() {
  const chip = $('#adminChip');
  const hint = $('#adminHint');
  try {
    const s = await api('/api/config');
    const has = !!s.adminTokenSet;
    $('#adminTokenState').textContent = t(has ? 'launcher.yes' : 'launcher.no');
    $('#adminServer').textContent = s.serverUrl || '—';
    chip.textContent = t(has ? 'launcher.admin.ready' : 'launcher.admin.noToken');
    chip.dataset.state = has ? 'ok' : 'warn';
    hint.hidden = has;
    if (!has) hint.textContent = t('launcher.admin.hint');
    const open = $('#btnAdminOpen');
    if (has) { open.removeAttribute('aria-disabled'); open.href = (s.serverUrl || '') + '/admin/'; }
    else { open.setAttribute('aria-disabled', 'true'); open.href = '#'; open.title = t('launcher.admin.openDisabled'); }
    if (has) open.removeAttribute('title');
  } catch (e) {
    chip.textContent = t('launcher.logs.unavailable');
    chip.dataset.state = 'err';
    $('#adminTokenState').textContent = t('launcher.admin.unknown');
  }
  try {
    const r = await api('/api/sessions');
    $('#adminSessionCount').textContent = String((r.sessions || []).length);
  } catch (e) {
    $('#adminSessionCount').textContent = t('launcher.server.down');
  }
}

/* ── install ───────────────────────────────────────────────────────── */
/** Per-step result of an install or a play: green/red line per step. Shown in
 *  every steps list (the Play sheet and the Setup sheet). */
function showSteps(steps) {
  for (const ol of document.querySelectorAll('ol.steps')) {
    ol.replaceChildren();
    for (const s of steps || []) {
      const li = el('li', s.ok ? 'step step--ok' : 'step step--fail');
      li.appendChild(el('b', null, (s.ok ? '✔ ' : '✘ ') + s.name));
      li.appendChild(document.createTextNode(' — ' + (s.detail || '')));
      ol.appendChild(li);
    }
    ol.hidden = !(steps && steps.length);
  }
}

async function loadInstall() {
  try {
    const s = await api('/api/install/status');
    state.install = s;
    $('#kvArma').textContent = s.arma ? t('launcher.install.detected') : t('launcher.install.notFound');
    $('#kvFolder').textContent = s.arma || '—';
    $('#footGameFolder').textContent = s.arma || '—';
    $('#kvInstalled').textContent = t(s.mod.installed ? 'launcher.yes' : 'launcher.no');
    const v = s.mod.version;
    $('#kvVersion').textContent = v
      ? (s.mod.builtVersion && s.mod.builtVersion !== v ? v + ' (build ' + s.mod.builtVersion + ')' : v)
      : '—';
    const chip = $('#installChip');
    if (!s.arma) { chip.dataset.state = 'down'; chip.textContent = t('launcher.install.armaMissing'); }
    else if (!s.mod.installed) { chip.dataset.state = 'warn'; chip.textContent = t('launcher.install.notInstalled'); }
    else if (s.mod.outdated) { chip.dataset.state = 'warn'; chip.textContent = t('launcher.install.outdated'); }
    else { chip.dataset.state = 'up'; chip.textContent = t('launcher.install.upToDate'); }
  } catch (e) {
    state.install = null;
    $('#installChip').dataset.state = 'down';
    $('#installChip').textContent = t('launcher.install.error');
  }
  renderTicker();
  renderPreflight();
  loadPreflight();
}

async function doInstall() {
  const st = $('#setupStatus');
  setStatus(st, 'busy', t('launcher.working'));
  try {
    const r = await post('/api/install', { action: 'install-mod' });
    showSteps(r.steps);
    setStatus(st, 'ok', t('launcher.install.done'));
    toast(t('launcher.install.done'), 'ok');
  } catch (e) {
    // A failed install answers HTTP 500 WITH its steps: show them, do not
    // reduce them to "HTTP 500".
    if (e.body && e.body.steps) showSteps(e.body.steps);
    const bad = e.body && e.body.steps ? e.body.steps.filter((s) => !s.ok).map((s) => s.name + ': ' + s.detail).join(' | ') : '';
    setStatus(st, 'err', t('launcher.failed', bad || e.message));
    toast(t('launcher.failed', bad || e.message), 'err');
  }
  await loadInstall();
}

/** The second click of the two-step confirm on the button: nothing else asks. */
async function doUninstall() {
  const st = $('#setupStatus');
  setStatus(st, 'busy', t('launcher.working'));
  try {
    await post('/api/install', { action: 'uninstall' });
    showSteps([]);
    setStatus(st, 'ok', t('launcher.install.uninstalled'));
    toast(t('launcher.install.uninstalled'), 'ok');
  } catch (e) {
    setStatus(st, 'err', t('launcher.failed', errText(e)));
    toast(t('launcher.failed', errText(e)), 'err');
  }
  await loadInstall();
}

async function doInitData() {
  const st = $('#setupStatus');
  setStatus(st, 'busy', t('launcher.working'));
  try {
    await post('/api/install', { action: 'init-data' });
    setStatus(st, 'ok', t('launcher.install.dataReady'));
    toast(t('launcher.install.dataReady'), 'ok');
  } catch (e) {
    setStatus(st, 'err', t('launcher.failed', errText(e)));
    toast(t('launcher.failed', errText(e)), 'err');
  }
}

async function openGameFolder() {
  const st = $('#setupStatus');
  if (!state.install || !state.install.arma) { setStatus(st, 'err', t('launcher.install.armaNotFound')); return; }
  try {
    await post('/api/open', { target: 'game' });
    setStatus(st, 'ok', t('launcher.opened', state.install.arma));
  } catch (e) {
    setStatus(st, 'err', t('launcher.openFailed', errText(e)));
  }
}

/** Point the launcher at another Arma folder. The launcher validates it, saves
 *  it, and uses it from the next request on: no restart. The field opens on the
 *  sheet, not in a window.prompt. */
function toggleGameFolder(open) {
  state.gameFolderOpen = open;
  $('#gameFolderForm').hidden = !open;
  if (open) {
    $('#gameFolderInput').value = state.install && state.install.arma ? state.install.arma : '';
    setStatus($('#gameFolderStatus'), '', '');
    $('#gameFolderInput').focus();
  }
}

async function saveGameFolder() {
  const p = ($('#gameFolderInput').value || '').trim();
  const st = $('#gameFolderStatus');
  if (!p) { setStatus(st, 'err', t('launcher.foot.folderNeeded')); $('#gameFolderInput').focus(); return; }
  await busy($('#btnGameFolderSave'), async () => {
    setStatus(st, 'busy', t('launcher.working'));
    try {
      const r = await post('/api/settings', { armaDir: p });
      setStatus(st, 'ok', t('launcher.foot.folderSet', r.armaDir));
      toast(t('launcher.foot.folderSet', r.armaDir), 'ok');
      await Promise.all([loadInstall(), reloadMods(), loadLogs(), loadTerrains()]);
      state.config = await api('/api/config');
      toggleGameFolder(false);
    } catch (e) {
      setStatus(st, 'err', t('launcher.failed', errText(e)));
    }
  });
}

/* ── network: local / LAN host / remote server, and the launch preferences ── */
async function loadNet() {
  try {
    const n = await api('/api/net');
    state.net = n;
    renderNet();
  } catch (e) { setStatus($('#netStatus'), 'err', t('launcher.failed', errText(e))); }
}

function renderNet() {
  const n = state.net;
  if (!n) return;
  for (const b of document.querySelectorAll('.netmode')) b.setAttribute('aria-checked', String(b.dataset.netmode === n.mode));
  $('#netLan').hidden = n.mode !== 'lan';
  $('#netRemote').hidden = n.mode !== 'remote';
  $('#netAutoEden').checked = n.autoEden !== false;
  if (document.activeElement !== $('#netPort')) $('#netPort').value = String(n.port);
  if (document.activeElement !== $('#netUrl')) $('#netUrl').value = n.remoteUrl || '';
  const share = $('#netShare');
  share.textContent = '';
  if (n.running) for (const a of n.share) share.appendChild(el('li', 'mono', a));
  if (n.running && !n.share.length) share.appendChild(el('li', '', t('launcher.net.noAddr')));
  $('#netFirewall').textContent = n.firewall || '';
  $('#btnLanStart').disabled = !!n.running;
  $('#btnLanStop').disabled = !n.running;
  const chip = $('#netChip');
  chip.dataset.state = n.mode === 'lan' ? (n.running ? 'ok' : 'warn') : 'ok';
  chip.textContent = t('launcher.net.chip.' + n.mode) + (n.mode === 'lan' && n.running ? ' :' + n.port : '');
}

async function setNet(patch, btn) {
  const st = $('#netStatus');
  await busy(btn || $('#btnNetSave'), async () => {
    setStatus(st, 'busy', t('launcher.working'));
    try {
      const r = await post('/api/settings', patch, 40000);
      if (r.net) state.net = r.net;
      renderNet();
      setStatus(st, 'ok', t('launcher.net.saved'));
    } catch (e) {
      setStatus(st, 'err', t('launcher.net.failed', (e.body && e.body.detail) || errText(e)));
      await loadNet();
    }
  });
}

// ---- saved servers ----------------------------------------------------------
// The list comes from /api/servers; "probe" asks the launcher to call /v1/info of each
// STORED server (never a URL typed here). One probe in flight at a time.
let srvProbing = false;

function renderServers(list, active, probes) {
  const ul = $('#srvList');
  ul.textContent = '';
  if (!list.length) { ul.appendChild(el('li', 'note note--tight', t('launcher.srv.none'))); return; }
  for (const s of list) {
    const li = el('li', 'srvlist__row');
    li.appendChild(el('span', 'srvlist__name', s.name));
    const p = probes && probes[s.id];
    const meta = el('span', 'srvlist__meta mono', s.url + (p ? ' - ' + (p.ok ? t('launcher.srv.up', p.ms, p.serverVersion || '?', p.sessions === null || p.sessions === undefined ? '?' : p.sessions) : t('launcher.srv.down', p.detail)) : ''));
    li.appendChild(meta);
    const chip = el('span', 'chip', s.id === active ? t('launcher.srv.active') : '');
    chip.dataset.state = p ? (p.ok ? 'ok' : 'err') : 'unknown';
    li.appendChild(chip);
    if (s.id !== active) {
      const use = el('button', 'btn btn--secondary btn--sm', t('launcher.srv.use'));
      use.type = 'button';
      use.addEventListener('click', () => srvAct({ action: 'select', id: s.id }, use));
      li.appendChild(use);
    }
    const rm = el('button', 'btn btn--ghost btn--sm', t('launcher.srv.remove'));
    rm.type = 'button';
    rm.addEventListener('click', () => srvAct({ action: 'remove', id: s.id }, rm));
    li.appendChild(rm);
    ul.appendChild(li);
  }
}

let srvState = { servers: [], active: '', probes: {} };

async function loadServers(probe) {
  const st = $('#netStatus');
  try {
    const r = await api('/api/servers');
    srvState.servers = r.servers; srvState.active = r.active;
    renderServers(srvState.servers, srvState.active, srvState.probes);
    if (probe && r.servers.length && !srvProbing) {
      srvProbing = true;
      try {
        const pr = await post('/api/servers/probe', {}, 20000);
        srvState.probes = {};
        for (const x of pr.results) srvState.probes[x.id] = x;
        renderServers(srvState.servers, srvState.active, srvState.probes);
      } finally { srvProbing = false; }
    }
  } catch (e) { setStatus(st, 'err', t('launcher.net.failed', errText(e))); }
}

async function srvAct(body, btn) {
  const st = $('#netStatus');
  await busy(btn, async () => {
    try {
      const r = await post('/api/servers', body, 15000);
      if (r.net) state.net = r.net;
      setStatus(st, 'ok', t(body.action === 'add' ? 'launcher.srv.added' : body.action === 'remove' ? 'launcher.srv.removed' : 'launcher.net.saved'));
      await loadNet();
      await loadServers(true);
    } catch (e) { setStatus(st, 'err', t('launcher.net.failed', (e.body && e.body.detail) || errText(e))); }
  });
}

function wireServers() {
  $('#srvAdd').addEventListener('click', async () => {
    await srvAct({ action: 'add', name: $('#srvName').value, url: $('#srvUrl').value }, $('#srvAdd'));
    $('#srvName').value = ''; $('#srvUrl').value = '';
  });
  $('#srvRefresh').addEventListener('click', () => busy($('#srvRefresh'), () => loadServers(true)));
  $('#srvLocal').addEventListener('click', () => srvAct({ action: 'select', id: '' }, $('#srvLocal')));
}

function wireNet() {
  for (const b of document.querySelectorAll('.netmode')) {
    b.addEventListener('click', () => {
      const mode = b.dataset.netmode;
      if (mode === 'remote' && !(state.net && state.net.remoteUrl)) {
        // The URL comes first: show its field instead of refusing in silence.
        state.net = Object.assign({}, state.net, { mode: 'remote' });
        renderNet();
        $('#netUrl').focus();
        return;
      }
      setNet({ netMode: mode }, b);
    });
  }
  $('#netAutoEden').addEventListener('change', (e) => setNet({ autoEden: !!e.target.checked }, $('#netAutoEden')));
  $('#btnLanStart').addEventListener('click', async () => {
    const port = parseInt($('#netPort').value, 10);
    await setNet({ lanPort: port, netMode: 'lan' }, $('#btnLanStart'));
  });
  $('#btnLanStop').addEventListener('click', async () => {
    const st = $('#netStatus');
    await busy($('#btnLanStop'), async () => {
      try { const r = await post('/api/net/lan', { action: 'stop' }); state.net = r.net; renderNet(); setStatus(st, 'ok', t('launcher.net.stopped')); }
      catch (e) { setStatus(st, 'err', t('launcher.net.failed', errText(e))); }
    });
  });
  $('#btnNetProbe').addEventListener('click', async () => {
    const st = $('#netStatus');
    await busy($('#btnNetProbe'), async () => {
      setStatus(st, 'busy', t('launcher.working'));
      try {
        const r = await post('/api/net/probe', { url: $('#netUrl').value }, 15000);
        setStatus(st, r.ok ? 'ok' : 'err', r.ok ? t('launcher.net.probeOk', r.ms) : t('launcher.net.probeBad', r.detail));
      } catch (e) { setStatus(st, 'err', t('launcher.net.probeBad', (e.body && e.body.detail) || errText(e))); }
    });
  });
  $('#btnNetSave').addEventListener('click', () => setNet({ remoteUrl: $('#netUrl').value, netMode: 'remote' }, $('#btnNetSave')));
  $('#btnSecond').addEventListener('click', async () => {
    const st = $('#netStatus');
    const sid = (state.created && state.created.sessionId) || (state.selected && state.selected.sessionId) || '';
    if (!sid) { setStatus(st, 'err', t('launcher.net.secondNeeds')); return; }
    await busy($('#btnSecond'), async () => {
      setStatus(st, 'busy', t('launcher.working'));
      try {
        const r = await post('/api/play', { sessionId: sid, secondInstance: true, password: (state.created && state.created.password) || '' }, 90000);
        playOutcome(r);
        setStatus(st, 'ok', t('launcher.play.started'));
      } catch (e) { setStatus(st, 'err', joinFailText(e)); }
    });
  });
}

/* ── docs: list + search on the left, rendered page on the right ───── */
async function docText(name) {
  if (state.docTexts.has(name)) return state.docTexts.get(name);
  // NOT api(): that helper JSON.parses, and this endpoint answers text/plain.
  const r = await fetch('/api/docs?doc=' + encodeURIComponent(name));
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const text = await r.text();
  state.docTexts.set(name, text);
  return text;
}

function docButton(name, blurb) {
  const b = el('button', 'docitem');
  b.type = 'button';
  b.dataset.name = name;
  b.appendChild(el('span', 'docitem__t', name));
  if (blurb) b.appendChild(el('span', 'docitem__d', blurb));
  b.addEventListener('click', () => openDoc(name));
  return b;
}

/** Wrap every occurrence of the query in <mark>, touching text nodes only. */
function highlight(root, q) {
  const needle = String(q || '').toLowerCase();
  if (needle.length < 2) return 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  let count = 0;
  for (const node of nodes) {
    const txt = node.nodeValue;
    const low = txt.toLowerCase();
    let idx = low.indexOf(needle);
    if (idx < 0) continue;
    const frag = document.createDocumentFragment();
    let pos = 0;
    while (idx >= 0) {
      frag.append(txt.slice(pos, idx));
      const m = document.createElement('mark');
      m.textContent = txt.slice(idx, idx + needle.length);
      frag.append(m);
      count += 1;
      pos = idx + needle.length;
      idx = low.indexOf(needle, pos);
    }
    frag.append(txt.slice(pos));
    node.replaceWith(frag);
  }
  return count;
}

function countHits(text, q) {
  const low = text.toLowerCase();
  const needle = q.toLowerCase();
  let n = 0;
  let i = low.indexOf(needle);
  while (i >= 0) { n += 1; i = low.indexOf(needle, i + needle.length); }
  return n;
}

async function openDoc(name) {
  const body = $('#docBody');
  const toc = $('#docToc');
  state.docOpen = name;
  body.textContent = t('launcher.loading');
  toc.replaceChildren();
  for (const b of document.querySelectorAll('.docitem')) {
    if (b.dataset.name === name) b.setAttribute('aria-current', 'true');
    else b.removeAttribute('aria-current');
  }
  try {
    const text = await docText(name);
    if (state.docOpen !== name) return; // a later click won the race
    const { html, headings } = renderMarkdown(text);
    // innerHTML, and only with the output of renderMarkdown, which escapes the
    // source before generating any tag.
    body.innerHTML = html;
    if (state.docQuery.length >= 2) {
      highlight(body, state.docQuery);
      const first = body.querySelector('mark');
      if (first) first.scrollIntoView({ block: 'center' });
    }
    if (headings.length > 2) {
      for (const h of headings) {
        if (h.level > 2) continue;
        const a = el('a', 'doctoc__l', h.text);
        a.href = '#' + h.id;
        a.addEventListener('click', (e) => {
          e.preventDefault();
          const target = document.getElementById(h.id);
          if (target) target.scrollIntoView({ block: 'start', behavior: 'smooth' });
        });
        toc.appendChild(a);
      }
      toc.hidden = false;
    } else {
      toc.hidden = true;
    }
  } catch (e) {
    body.textContent = t('launcher.docs.unreadable', e.message);
    toc.hidden = true;
  }
}

/** Build the left list. With a query, only documents that contain it (or whose
 *  name does) stay, and each says how many times. */
function renderDocList(hits) {
  const list = $('#docList');
  list.replaceChildren();
  const names = state.docNames;
  const keep = (n) => !hits || hits.has(n);
  const blurb = (n) => (hits ? t('launcher.docs.hits', hits.get(n)) : t('launcher.doc.' + n));
  const known = new Set(DOC_INDEX.flatMap(([, items]) => items));
  const rest = names.filter((n) => !known.has(n) && keep(n));
  let shown = 0;
  for (const [group, items] of DOC_INDEX) {
    const visible = items.filter((n) => names.includes(n) && keep(n));
    if (!visible.length) continue;
    list.appendChild(el('li', 'docgroup__t', t('launcher.docs.group.' + group)));
    for (const n of visible) { const li = el('li'); li.appendChild(docButton(n, blurb(n))); list.appendChild(li); shown += 1; }
  }
  if (rest.length) {
    list.appendChild(el('li', 'docgroup__t', t('launcher.docs.others')));
    for (const n of rest) { const li = el('li'); li.appendChild(docButton(n, hits ? blurb(n) : '')); list.appendChild(li); shown += 1; }
  }
  if (!shown) list.appendChild(el('li', 'docgroup__t', hits ? t('launcher.docs.noMatch') : t('launcher.docs.none')));
  for (const b of document.querySelectorAll('.docitem')) {
    if (b.dataset.name === state.docOpen) b.setAttribute('aria-current', 'true');
  }
  return shown;
}

let docSearchTimer = 0;
function onDocSearch() {
  clearTimeout(docSearchTimer);
  docSearchTimer = setTimeout(runDocSearch, 220);
}

async function runDocSearch() {
  const q = ($('#docSearch').value || '').trim();
  state.docQuery = q;
  const hitsEl = $('#docHits');
  if (q.length < 2) { hitsEl.hidden = true; renderDocList(null); if (state.docOpen) openDoc(state.docOpen); return; }
  // Fetch every document once (they are small, local and cached afterwards).
  await Promise.all(state.docNames.map((n) => docText(n).catch(() => '')));
  if (state.docQuery !== q) return; // the user kept typing
  const hits = new Map();
  let total = 0;
  for (const n of state.docNames) {
    const text = state.docTexts.get(n) || '';
    const c = countHits(text, q) + (n.toLowerCase().includes(q.toLowerCase()) ? 1 : 0);
    if (c > 0) { hits.set(n, c); total += c; }
  }
  hitsEl.hidden = false;
  hitsEl.textContent = t('launcher.docs.total', hits.size, total);
  renderDocList(hits);
  const target = hits.has(state.docOpen) ? state.docOpen : [...hits.keys()][0];
  if (target) openDoc(target);
}

async function loadDocs() {
  if (state.docsReady) return;
  const list = $('#docList');
  let names = [];
  try {
    const r = await api('/api/docs');
    names = (r.docs || []).map((n) => n.replace(/\.md$/, ''));
  } catch (e) {
    toast(t('launcher.docs.unavailable', e.message), 'err');
    return;
  }
  state.docNames = names;
  state.docsReady = true;
  list.replaceChildren();
  renderDocList(null);
  if (names.length) await openDoc(names.includes('GUIDE') ? 'GUIDE' : names[0]);
  else $('#docBody').textContent = t('launcher.docs.pick');
}

/* ── about: the map legend ─────────────────────────────────────────── */
function renderAbout() {
  const c = state.client;
  const box = $('#creditsBody');
  box.replaceChildren();
  const h = (x) => box.appendChild(el('h3', null, x));
  const p = (x) => box.appendChild(el('p', null, x));

  p(t('launcher.credits.intro'));

  h(t('launcher.credits.versions'));
  const dl = el('dl', 'kv');
  const add = (k, v) => { dl.append(el('dt', null, k), el('dd', 'mono', v)); };
  const down = t('launcher.server.downShort');
  add('Launcher', 'v' + c.launcher);
  add(t('launcher.credits.server'), c.reachable && c.server ? 'v' + c.server.server : down);
  add(t('launcher.credits.addon'), c.reachable && c.server ? 'EEM ' + c.server.eem : '—');
  add(t('launcher.credits.protocol'), c.reachable && c.server ? 'v' + c.server.protocol : '—');
  if (c.reachable && c.server) {
    add('Node', c.server.node);
    add(t('launcher.credits.platform'), c.server.platform);
    add('Uptime', c.server.uptimeSec + ' s');
  }
  box.appendChild(dl);

  // Design, mods and licence sit in their own sheet under the identity and the
  // legend, in three columns, so the two top sheets end at about the same height.
  const more = $('#creditsMore');
  more.replaceChildren();
  const sec = (title, paras) => {
    const s = el('section', 'credits__sec');
    s.appendChild(el('h3', null, title));
    for (const x of paras) s.appendChild(el('p', null, x));
    more.appendChild(s);
  };
  sec(t('launcher.credits.design'), [t('launcher.credits.design1'), t('launcher.credits.design2')]);
  sec('Mods', [t('launcher.credits.mods1'), t('launcher.credits.mods2')]);
  sec(t('launcher.credits.license'), [t('launcher.credits.license1')]);
}

/* ── wiring ────────────────────────────────────────────────────────── */
function init() {
  applyI18n(document);
  decorateSheets();
  $('#btnLang').textContent = getLang().toUpperCase();
  $('#btnLang').addEventListener('click', () => {
    const next = LANGS[(LANGS.indexOf(getLang()) + 1) % LANGS.length];
    try { localStorage.setItem('eem.lang', next); } catch (_) { /* not persisted */ }
    // A reload re-renders every dynamic label in the new language at once.
    location.reload();
  });

  for (const tab of document.querySelectorAll('.tab')) tab.addEventListener('click', () => showView(tab.dataset.view));
  document.querySelector('.tabs').addEventListener('keydown', tabKeys);

  $('#btnRefresh').addEventListener('click', (e) => busy(e.currentTarget, async () => { await loadLobbies(); toast(t('launcher.sessions.refreshed')); }));
  $('#lobbySearch').addEventListener('input', renderLobbies);
  $('#btnJoinCode').addEventListener('click', joinNow);
  $('#joinCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinNow(); });
  $('#joinPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinNow(); });
  for (const b of document.querySelectorAll('.seg__b[data-visibility]')) b.addEventListener('click', () => setVisibility(b.dataset.visibility));
  setVisibility('public');
  $('#hostWorld').addEventListener('change', syncWorldField);
  $('#btnHostCopy').addEventListener('click', () => copyText((state.created && state.created.code) || ''));
  $('#btnHostConsole').addEventListener('click', () => {
    if (state.created) focusSession(state.created.sessionId, state.created.code);
    showView('console');
  });

  $('#presetFile').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    importPreset(f);
    e.target.value = '';
  });
  $('#modSearch').addEventListener('input', (e) => { state.modSearch = e.target.value.trim().toLowerCase(); renderMods(); });
  for (const b of document.querySelectorAll('.seg__b[data-filter]')) {
    b.addEventListener('click', () => {
      state.modFilter = b.dataset.filter;
      for (const x of document.querySelectorAll('.seg__b[data-filter]')) x.setAttribute('aria-pressed', String(x === b));
      renderMods();
    });
  }
  $('#btnModsAll').addEventListener('click', (e) => busy(e.currentTarget, () => setAllMods(true)));
  $('#btnModsNone').addEventListener('click', (e) => busy(e.currentTarget, () => setAllMods(false)));
  $('#btnModsInvert').addEventListener('click', (e) => busy(e.currentTarget, invertMods));
  $('#btnCopyArg').addEventListener('click', copyModLine);
  $('#tkCopy').addEventListener('click', copyTickerArg);
  $('#btnRecentGo').addEventListener('click', () => showView('sessions'));
  $('#btnSetSave').addEventListener('click', (e) => busy(e.currentTarget, saveSet));
  $('#setName').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveSet(); });
  $('#btnAdminRefresh').addEventListener('click', (e) => busy(e.currentTarget, loadAdmin));
  $('#btnAdminOpen').addEventListener('click', (e) => { if (e.currentTarget.getAttribute('aria-disabled') === 'true') e.preventDefault(); });
  $('#btnLogsRefresh').addEventListener('click', (e) => busy(e.currentTarget, loadLogs));
  $('#btnLogView').addEventListener('click', (e) => busy(e.currentTarget, async () => { if (state.logSel) await showLogTail(state.logSel); }));
  $('#btnOpenDataDir').addEventListener('click', () => openFolder('data'));
  $('#btnOpenRptDir').addEventListener('click', () => openFolder('rpt'));
  $('#docSearch').addEventListener('input', onDocSearch);

  state.configReady = api('/api/config').then((c) => { state.config = c; }).catch(() => {});
  loadAdmin();
  loadLogs();
  initConsole({
    getConfig: () => state.config,
    isActive: () => state.view === 'console',
    onRev: () => renderTicker(),
    ready: state.configReady
  });
  initIdentity();

  // Play: the mode picks what the big button does.
  $('#modeSolo').addEventListener('click', () => setMode('solo'));
  $('#btnHost').addEventListener('click', () => setMode('host'));
  $('#modeJoin').addEventListener('click', () => setMode('join'));
  $('#btnPlay').addEventListener('click', onPlay);
  setMode('solo');
  $('#btnHostCreate').addEventListener('click', hostCreate);

  $('#btnInstall').addEventListener('click', (e) => busy(e.currentTarget, doInstall));
  $('#pfModFix').addEventListener('click', () => $('#btnInstall').click());
  $('#pfExtFix').addEventListener('click', () => $('#btnInstall').click());
  $('#btnInitData').addEventListener('click', (e) => busy(e.currentTarget, doInitData));
  $('#btnUninstall').addEventListener('click', (e) => confirmClick(e.currentTarget, () => busy(e.currentTarget, doUninstall)));
  $('#btnOpenFolder').addEventListener('click', (e) => busy(e.currentTarget, openGameFolder));
  wireNet();
  wireServers();
  $('#btnGameFolder').addEventListener('click', () => toggleGameFolder(!state.gameFolderOpen));
  $('#btnGameFolderSave').addEventListener('click', saveGameFolder);
  $('#btnGameFolderCancel').addEventListener('click', () => toggleGameFolder(false));
  $('#gameFolderInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveGameFolder(); if (e.key === 'Escape') toggleGameFolder(false); });

  loadVersions();
  loadLobbies();
  loadTerrains();
  reloadMods();
  loadInstall();
  renderRecent();
  every(loadLobbies, 8000, () => state.view === 'play' || state.view === 'sessions');
  every(loadVersions, 20000);
  // A second early sample, so the latency sparkline in the strip has a line to draw
  // seconds after start instead of twenty.
  setTimeout(loadVersions, 4000);

  window.addEventListener('hashchange', applyHash);
  // Land on the view the URL names (the Eden button opens #docs, #mods, ...),
  // otherwise on Play.
  const wanted = parseHash();
  if (wanted && wanted.view === 'console' && wanted.arg) focusSession(wanted.arg, '');
  showView(wanted ? wanted.view : 'play', { hash: !!wanted });
}

// Last statement, after every declaration above.
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
