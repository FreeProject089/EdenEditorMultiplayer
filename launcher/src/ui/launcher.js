/* EEM launcher UI (ACETATE).
 *
 * Never invent state: every value shown is fetched from the launcher API, and
 * every failure is shown as a failure.
 *
 * Every visible string goes through t() (EN/FR, launcher.* keys in
 * i18n/strings.json). Every declaration sits above init(), the last statement
 * of the file, so no `const` is read before it is initialised.
 *
 * One flow: pick the server (one selector, on Play) -> Join, Host or Solo ->
 * one big button. Four primary views (Play, Sessions, Mods, Settings) and a Help
 * group (Logs, Docs, About, Console), all switched by showView(). The launch
 * progress card renders GET /api/launch/state when the launcher has it and
 * degrades to "launch sent" when it does not.
 */
import { t, setLang, getLang, LANGS, tn, fmtDate, langName } from './i18n.js';
import { renderMarkdown } from './markdown.js';
import {
  $, el, icon, toast, api, post, postQuiet, every, ago, busy, setStatus, confirmClick, button, errText, humanError
} from './kit.js';
import { initConsole, enterConsole, focusSession, consoleRevision } from './console.js';
import { initCmdline } from './cmdline.js';
import { initIdentity } from './identity.js';
import { openAdminConsole, enterServerView, refreshServer, toggleServer, copyServerAddr, pickServerImport } from './serverview.js';

/* ── language ──────────────────────────────────────────────────────── */
/** English unless the user picked a language with the EN/FR switch (saved in
 *  eem.lang, written only on click). Never the browser or system locale. */
function detectLang() {
  try {
    const saved = localStorage.getItem('eem.lang');
    if (saved && LANGS.includes(saved)) return saved;
  } catch (_) { /* storage can be blocked */ }
  return 'en';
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
    if (label) tab.setAttribute('aria-label', label.textContent);
  }
}

/* ── state (all declared before init) ──────────────────────────────── */
const state = {
  pf: null,
  view: 'play',
  mode: 'solo',
  lobbies: [],
  lobbyDown: false,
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
  serverKnown: false,
  install: null,
  config: null,
  configReady: null,
  selected: null,
  recentPick: null,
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
  net: null,
  servers: [],
  probes: {},
  probing: false,
  localUrl: '',
  srvOpen: false,
  srvArmed: '',
  addArmed: '',
  setTab: 'profile',
  adminToken: false,
  launch: null,
  launchAt: 0,
  launchLast: -1,
  launchApi: true,
  launchWatch: false,
  lastPlay: null,
  sig: {}
};

const VIEWS = ['play', 'sessions', 'server', 'console', 'mods', 'setup', 'logs', 'docs', 'about'];
const SET_TABS = ['profile', 'game', 'network', 'advanced'];

/* URL hash (from the Eden button) -> view. The old names still work. */
const HASH_VIEW = {
  play: 'play', server: 'server', dashboard: 'server', sessions: 'sessions', join: 'sessions', console: 'console', git: 'console', activity: 'console',
  mods: 'mods', setup: 'setup', settings: 'setup', install: 'setup', admin: 'setup', network: 'setup', profile: 'setup',
  logs: 'logs', docs: 'docs', about: 'about', credits: 'about'
};
/* Hash names that also pick a Settings tab. */
const HASH_TAB = { install: 'game', admin: 'advanced', network: 'network', profile: 'profile' };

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

/* The in-launcher Docs show the user guides only. Protocol, architecture and
 * the engine audit stay in the repository: a tester has no use for them. */
const DOC_INDEX = [
  ['start', ['GETTING_STARTED', 'GUIDE', 'HOSTING', 'TROUBLESHOOTING', 'FAQ', 'LAUNCHER']],
  ['legal', ['TERMS', 'PRIVACY', 'TERMS_FR', 'PRIVACY_FR']]
];

const MAX_SEATS = 32;
const SPARK_N = 30;
const SPARK_MIN = 5;
const RECENT_KEY = 'eem.recent';
const FIRST_KEY = 'eem.first';
const SETTAB_KEY = 'eem.settab';
const LAUNCH_ORDER = ['spawned', 'intent-read', 'eden-open', 'joined'];
const DEFAULT_LOCAL = 'http://127.0.0.1:8090';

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
  return fmtDate(ms);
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
  hideRailTip();
  onEnter(name);
  window.scrollTo(0, 0);
}

function onEnter(name) {
  if (name === 'docs') loadDocs();
  else if (name === 'about') renderAbout();
  else if (name === 'console') { syncConsoleAdmin(); enterConsole(); }
  else if (name === 'sessions') { loadLobbies(); loadTerrains(); }
  else if (name === 'server') enterServerView();
  else if (name === 'mods') reloadMods();
  else if (name === 'logs') loadLogs();
  else if (name === 'setup') setSettingsTab(state.setTab);
  else if (name === 'play') { loadLaunch(); renderServerCard(); }
}

/** #console/<sessionId> opens the console on that session; #<view> opens a view. */
function parseHash() {
  let raw = '';
  try { raw = decodeURIComponent(location.hash.replace(/^#/, '')); } catch (_) { return null; }
  const at = raw.indexOf('/');
  const name = (at < 0 ? raw : raw.slice(0, at)).toLowerCase();
  const view = HASH_VIEW[name];
  if (!view) return null;
  return { view, name, arg: at < 0 ? '' : raw.slice(at + 1).slice(0, 64) };
}

function applyHash() {
  const h = parseHash();
  if (!h) return;
  if (h.view === 'console' && h.arg) focusSession(h.arg, '');
  if (h.view === 'setup') state.setTab = SET_TABS.includes(h.arg) ? h.arg : (HASH_TAB[h.name] || state.setTab);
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

/** A visible label for the collapsed rail (the native title is slow and small). */
function showRailTip(tab) {
  const tip = $('#railTip');
  const label = tab.querySelector('.tab__txt');
  if (!tip || !label || !window.matchMedia('(max-width: 1180px)').matches) return;
  tip.textContent = label.textContent;
  tip.hidden = false;
  const r = tab.getBoundingClientRect();
  tip.style.left = Math.round(r.right + 8) + 'px';
  tip.style.top = Math.round(r.top + r.height / 2 - tip.offsetHeight / 2) + 'px';
}
function hideRailTip() {
  const tip = $('#railTip');
  if (tip) tip.hidden = true;
}

/** The console's "connected Eden clients" panel needs the admin token: without it
 *  the panel is a locked door, so it is not shown. */
function syncConsoleAdmin() {
  const v = $('#view-console');
  if (v) v.dataset.admin = String(state.adminToken);
}

/** Settings has four panes; only one is on screen. */
function setSettingsTab(name) {
  const tab = SET_TABS.includes(name) ? name : 'profile';
  state.setTab = tab;
  for (const b of document.querySelectorAll('[data-settab]')) b.setAttribute('aria-selected', String(b.dataset.settab === tab));
  for (const p of document.querySelectorAll('.setpane')) p.hidden = p.dataset.pane !== tab;
  try { localStorage.setItem(SETTAB_KEY, tab); } catch (_) { /* not persisted */ }
  if (tab === 'network') { loadNet(); loadTunnel(); }
  else if (tab === 'advanced') loadAdmin();
  else if (tab === 'game') { loadInstall(); loadArmaInstalls(); loadShortcut(); }
}

/** Check marks inside the pre-flight rows. */
function decorateSheets() {
  for (const mark of document.querySelectorAll('.check__mark')) {
    if (mark.firstChild) continue;
    mark.append(icon('i-check', 'm-ok'), icon('i-cross', 'm-bad'), icon('i-warn', 'm-warn'));
  }
}

/* ── the active server: who we talk to, in one sentence ────────────── */
const shortUrl = (u) => String(u || '').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/+$/, '');

/** 'local' (this PC) | 'lan' (hosted on this PC) | 'remote' (a saved or typed server). */
function activeKey() {
  const n = state.net;
  if (!n) return '__local';
  if (n.mode === 'lan') return '__lan';
  if (n.mode === 'remote') return n.activeServer || (n.publicActive ? '__public' : '__custom');
  return '__local';
}

function activeServer() {
  const n = state.net;
  if (!n) return { scope: 'local', name: t('launcher.srv.thisPc'), url: '' };
  if (n.mode === 'lan') return { scope: 'lan', name: t('launcher.srv.hosted'), url: shortUrl(n.serverUrl) };
  if (n.mode === 'remote' && n.publicActive) return { scope: 'remote', name: t('launcher.pub.name'), url: shortUrl(n.publicServerUrl) };
  if (n.mode === 'remote') {
    const fav = state.servers.find((s) => s.id === n.activeServer);
    return { scope: 'remote', name: fav ? fav.name : t('launcher.srv.custom'), url: shortUrl(fav ? fav.url : (n.remoteUrl || n.serverUrl)) };
  }
  return { scope: 'local', name: t('launcher.srv.thisPc'), url: shortUrl(n.serverUrl) };
}

const SCOPE_KEY = { local: 'launcher.scope.local', lan: 'launcher.scope.lan', remote: 'launcher.scope.remote' };

/** True once the server has answered or failed to: not before. */
const serverDown = () => state.serverKnown && !state.client.reachable;

/* ── status: ticker, ready stamp, checks, the big button ───────────── */
function renderTicker() {
  const rev = consoleRevision();
  const joined = rev !== null && rev !== undefined;
  $('#tkRevWrap').hidden = !joined;
  $('#tkRev').textContent = joined ? 'r' + rev : '—';
  $('#tkArg').textContent = state.modArg ? '-mod=' + state.modArg : '—';
  const a = activeServer();
  const scope = $('#tkScope');
  scope.dataset.scope = a.scope;
  scope.textContent = t(SCOPE_KEY[a.scope]);
  $('#tkServer').dataset.scope = a.scope;
  $('#tkSrvName').textContent = a.url && a.url !== a.name ? a.name + ' · ' + a.url : a.name;
  renderPrimary();
  const tk = $('#tkMod');
  const s = state.install;
  if (!s) { tk.textContent = '—'; tk.dataset.state = 'unknown'; return; }
  if (!s.arma) { tk.textContent = t('launcher.install.armaMissing'); tk.dataset.state = 'err'; }
  else if (!s.mod.installed) { tk.textContent = t('launcher.install.notInstalled'); tk.dataset.state = 'err'; }
  else if (s.mod.outdated) { tk.textContent = outdatedText(s.mod); tk.dataset.state = 'warn'; }
  else { tk.textContent = s.mod.version ? 'v' + s.mod.version : t('launcher.install.upToDate'); tk.dataset.state = 'ok'; }
  tk.title = s.mod.outdated ? newerTitle(s.mod) : (s.mod.loaded && s.mod.loaded.dir ? s.mod.loaded.dir : '');
}

/* ── versions of the mod: what the game loads, and a strictly newer one if known (server: versions.ts) ── */
function srcName(k) {
  return t('launcher.ver.src.' + (['build', 'bundled', 'workshop', 'local'].indexOf(k) >= 0 ? k : 'build'));
}
/** "EEM 0.7.0 is newer (Steam Workshop: C:\...)": which version, and where it was found. */
function newerTitle(m) {
  return m && m.newer ? t('launcher.ver.newerFrom', m.newer.version, srcName(m.newer.source), m.newer.path) : '';
}
/** The badge text: never a bare "outdated", always the newer version it is compared with. */
function outdatedText(m) {
  return m && m.newer ? t('launcher.install.outdatedTo', m.newer.version) : t('launcher.install.outdated');
}

/** The last 30 latency samples as a polyline in a 60x14 box. Fewer than five
 *  samples is not a line, it is a dot: nothing is drawn. */
function renderSpark() {
  const svg = $('#tkSpark');
  const line = $('#tkSparkLine');
  if (!svg || !line) return;
  const h = state.latency;
  svg.dataset.empty = String(h.length < SPARK_MIN);
  if (h.length < SPARK_MIN) { line.setAttribute('points', ''); return; }
  const max = Math.max.apply(null, h.concat([1]));
  const min = Math.min.apply(null, h);
  const span = Math.max(max - min, 1);
  line.setAttribute('points', h.map((v, i) => (i * (60 / (SPARK_N - 1))).toFixed(1) + ',' + (13 - ((v - min) / span) * 12).toFixed(1)).join(' '));
}

/** One row of the checks card. A row is on screen only when it is a problem:
 *  an all-green list is one line, not five ticks. */
function setCheck(id, st, val) {
  const li = $('#' + id);
  if (!li) return;
  li.dataset.state = st;
  li.hidden = st !== 'err' && st !== 'warn';
  const v = $('#' + id + 'Val');
  if (v) { v.textContent = val || ''; v.title = val || ''; v.hidden = !val; }
}

async function loadPreflight() {
  try {
    const r = await api('/api/preflight');
    state.pf = {};
    for (const c of r.checks || []) state.pf[c.id] = c;
  } catch (_) { state.pf = null; }
  renderPreflight();
}

/** What is wrong with EEM itself on this machine: the mod and its extension are
 *  one question to the person ("is EEM installed?"), so they are one row. */
function eemRow() {
  const s = state.install;
  const ext = state.pf && state.pf.extension;
  if (!s || !s.arma) return { st: 'unknown', label: t('launcher.pf.mod'), val: '' };
  if (!s.mod.installed) return { st: 'err', label: t('launcher.pf.modBad'), val: '' };
  if (s.mod.outdated) return { st: 'warn', label: t('launcher.pf.modOld'), val: (s.mod.version ? 'v' + s.mod.version : '?') + (s.mod.newer ? ' → v' + s.mod.newer.version : '') };
  if (ext && ext.level === 'err') return { st: 'err', label: t('launcher.pf.fix.ext.fail'), val: '' };
  if (ext && ext.level === 'warn') return { st: 'warn', label: t('launcher.pf.fix.ext.warn'), val: '' };
  return { st: 'ok', label: t('launcher.pf.mod'), val: s.mod.version ? 'v' + s.mod.version : '' };
}

function renderPreflight() {
  const s = state.install;
  const armaBad = !!(s && !s.arma);
  setCheck('pfArma', armaBad ? 'err' : (s ? 'ok' : 'unknown'), armaBad ? t('launcher.install.notFound') : '');
  const m = eemRow();
  setCheck('pfMod', m.st, m.val);
  $('#pfModLabel').textContent = m.label;
  $('#pfModFix').hidden = !(m.st === 'err' || m.st === 'warn');
  // The server only matters for Host and Join: Eden solo needs none.
  const needServer = state.mode !== 'solo';
  setCheck('pfServer', needServer && serverDown() ? 'err' : (state.serverKnown ? 'ok' : 'unknown'), needServer && serverDown() ? shortUrl(activeServer().url) : '');
  if (!state.modsLoaded) setCheck('pfMods', 'unknown', '');
  else if (state.needsPreset > 0) setCheck('pfMods', 'warn', t('launcher.pf.needPreset', state.needsPreset));
  else setCheck('pfMods', 'ok', '');

  const rows = [...document.querySelectorAll('#pfList .check')];
  const bad = rows.filter((r) => r.dataset.state === 'err' || r.dataset.state === 'warn');
  const unknown = !s || rows.some((r) => r.dataset.state === 'unknown');
  const stamp = $('#readyStamp');
  if (bad.length) { stamp.dataset.state = 'warn'; stamp.textContent = t('launcher.stamp.fix'); }
  else if (unknown) { stamp.dataset.state = 'unknown'; stamp.textContent = t('launcher.pf.checking'); }
  else { stamp.dataset.state = 'ok'; stamp.textContent = t('launcher.stamp.ready'); }
  $('#pfReady').hidden = !(bad.length === 0 && !unknown);
  renderPrimary();
}

/** What stands between the person and the game, in the order they must be
 *  fixed. '' means nothing does. */
function playBlock() {
  const s = state.install;
  if (s && !s.arma) return 'folder';
  const m = eemRow();
  // A newer version known while the game loads the Workshop copy: Steam updates that copy, Install would
  // only touch the unused game-folder copy, so it is a warning, not a block.
  const ws = !!(s && s.mod && s.mod.loaded && s.mod.loaded.kind === 'workshop');
  if (m.st === 'err' || (m.st === 'warn' && s && s.mod && (!s.mod.installed || (s.mod.outdated && !ws)))) return 'install';
  if (state.mode !== 'solo' && serverDown()) return 'server';
  return '';
}

/** The one big button says what it will do NOW: install first, pick a server,
 *  or the mode's own verb. The line under it says what it is about to run. */
function renderPrimary() {
  const word = $('#playWord');
  if (!word) return;
  const block = playBlock();
  const mode = state.mode;
  const verb = { solo: 'launcher.play.go', host: 'launcher.play.goHost', join: 'launcher.play.goJoin' }[mode];
  const inst = { solo: 'launcher.play.goInstall', host: 'launcher.play.goInstallHost', join: 'launcher.play.goInstallJoin' }[mode];
  const key = block === 'folder' ? 'launcher.play.goFolder' : (block === 'install' ? inst : (block === 'server' ? 'launcher.play.goServer' : verb));
  word.textContent = t(key);
  $('#btnPlay').dataset.mode = block ? 'fix' : mode;
  $('#btnPlay').dataset.block = block;
  let sub = '';
  if (block === 'folder') sub = t('launcher.play.subFolder');
  else if (block === 'install') sub = t('launcher.play.subInstall');
  else if (block === 'server') sub = t('launcher.play.subServer', activeServer().name);
  else if (mode === 'host') sub = t('launcher.play.subHost');
  else if (mode === 'join') sub = t('launcher.play.subJoin');
  else sub = state.modArg ? '-mod=' + state.modArg : '-mod=';
  $('#playSub').textContent = sub;
  // The line is clamped on screen (launcher.css): the whole of it stays readable on hover.
  $('#playSub').title = sub;
  const hint = { solo: 'launcher.play.hintSolo', host: 'launcher.play.hintHost', join: 'launcher.play.hintJoin' }[mode];
  $('#playHint').textContent = t(hint);
  $('#btnPlayAnyway').hidden = block !== 'install';
}

/* ── versions ──────────────────────────────────────────────────────── */
function setServerState(up) {
  for (const id of ['serverState', 'srvCurState']) {
    const chip = $('#' + id);
    if (!chip) continue;
    chip.dataset.state = up ? 'up' : 'down';
    chip.textContent = t(up ? 'launcher.stamp.online' : 'launcher.stamp.offline');
  }
}

/** This page was served by an older process or came from a cache: reload once to get the current pages. */
function checkUiBuild(v) {
  try {
    const m = document.querySelector('meta[name="eem-ui-build"]');
    const mine = m ? m.content : '';
    if (!v || !v.ui || !mine || mine === v.ui || mine.indexOf('__') === 0) return;
    if (sessionStorage.getItem('eem-ui-reload') === v.ui) return; // once per build, never a loop
    sessionStorage.setItem('eem-ui-reload', v.ui);
    location.reload();
  } catch (_) { /* no storage: leave the page as it is */ }
}

async function loadVersions() {
  const t0 = performance.now();
  try {
    const v = await api('/api/version');
    const ms = Math.round(performance.now() - t0);
    state.client = v;
    checkUiBuild(v);
    $('#footClient').textContent = t('launcher.foot.launcherV', v.launcher);
    $('#heroVersion').textContent = 'v' + v.launcher;
    if (v.reachable && v.server) {
      setServerState(true);
      $('#tkLatency').textContent = ms + ' ms';
      state.latency.push(ms);
      if (state.latency.length > SPARK_N) state.latency.shift();
      renderSpark();
      $('#footServer').textContent = t('launcher.foot.serverV', v.server.server, v.server.eem, v.server.protocol);
    } else {
      setServerState(false);
      $('#tkLatency').textContent = '—';
      $('#footServer').textContent = t('launcher.server.downShort');
    }
  } catch (e) {
    state.client = Object.assign({}, state.client, { reachable: false, server: null });
    setServerState(false);
    $('#tkLatency').textContent = '—';
  }
  state.serverKnown = true;
  renderServerCard();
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
  return n === 1 ? t('launcher.lobby.branch1') : tn('launcher.lobby.branchN', n);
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
  $('#lobbyEmptyText').textContent = t(state.lobbyDown ? 'launcher.sessions.down' : 'launcher.sessions.empty');
  $('#btnLobbyServer').hidden = !state.lobbyDown;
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
    state.lobbyDown = false;
    renderLobbies();
  } catch (e) {
    // The default local server is often simply not running: say so in the list,
    // not in a red toast on every load.
    state.lobbyDown = true;
    if (state.view === 'sessions' && activeKey() !== '__local') {
      const h = humanError(e);
      toast(t('launcher.lobby.unavailable', h.text), 'err', h.raw);
    }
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

/** One remembered session as one button: a click joins it again. */
function recentRow(l) {
  const li = el('li', 'recent' + (l._gone ? ' recent--gone' : ''));
  const b = el('button', 'recent__btn');
  b.type = 'button';
  b.appendChild(el('span', 'recent__t', l.title || t('launcher.lobby.untitled')));
  const world = worldOf(l);
  const bits = [];
  if (world) bits.push(world);
  bits.push(l._gone ? t('launcher.play.notListed') : t('launcher.play.joinedAgo', ago(l._at)));
  b.appendChild(el('span', 'recent__m', bits.join(' · ')));
  b.appendChild(icon('i-go'));
  b.addEventListener('click', () => joinRecent(l));
  li.appendChild(b);
  return li;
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
  const top = rows[0];
  const rj = $('#btnRejoinLast');
  if (rj) {
    rj.hidden = !top || !!top._gone;
    state.rejoin = top && !top._gone ? top : null;
    $('#rejoinTitle').textContent = top ? (top.title || top.sessionId) : '';
  }
  if (!changed('recent', rows)) return;
  list.replaceChildren();
  rows.forEach((l) => list.appendChild(recentRow(l)));
}

/** One click on a remembered session: pick it, and go (a locked one asks for
 *  its password first, in place). */
function joinRecent(l) {
  setMode('join');
  state.recentPick = l;
  $('#joinCode').value = '';
  const pw = $('#playPassword').value || '';
  if (l.hasPassword && !pw) {
    revealPlayPassword();
    setStatus($('#playStatus'), 'err', t('launcher.join.needPassword', l.title || l.sessionId));
    return;
  }
  onPlay();
}

/** The launch card is the single place that says what happened after "go". */
function playOutcome(r) {
  if (r.steps) showSteps(r.steps);
  if (r.code) $('#joinCode').value = r.code;
  if (r.placed) toast(t('launcher.play.placed', r.sessionId || ''), 'ok');
  else toast(t('launcher.play.started'), 'ok');
}

const JOIN_ERRORS = ['wrong-password', 'bad-code', 'session-full', 'unknown-session', 'missing-mods', 'world-mismatch',
  'incompatible-eem', 'rate-limited', 'arma-running', 'intent-pending', 'lan-exited', 'lan-not-ready', 'lan-firewall', 'timeout', 'arma-not-found', 'admin-denied', 'eem-server-unreachable', 'mod-not-installed', 'spawn-failed',
  'world-required', 'world-unknown', 'world-missing', 'bad-game-url', 'certificate-rejected', 'install-failed', 'server-unavailable', 'no-launch'];

/** A refused join, in words: the reason for the code, then what the server (or
 *  the failing step) said about it. The raw code stays behind "Details". */
function joinFail(e) {
  const code = e.body && e.body.error ? String(e.body.error) : '';
  let detail = e.message;
  if (e.body && Array.isArray(e.body.steps)) {
    const bad = e.body.steps.filter((s) => !s.ok).map((s) => s.detail).filter(Boolean);
    if (bad.length) detail = bad.join(' | ');
  }
  if (JOIN_ERRORS.indexOf(code) >= 0) return { text: t('launcher.joinerr.' + code), raw: detail && detail !== code ? detail : '' };
  if (e.body && typeof e.body.message === 'string' && e.body.message) return { text: e.body.message, raw: code };
  const h = humanError({ message: detail, body: e.body });
  return { text: t('launcher.join.failed', h.text), raw: h.mapped ? h.raw : '' };
}
function joinFailText(e) {
  return joinFail(e).text;
}

/** The two places a join can be started from, each with its own button, status
 *  line and password field. */
function playUi() {
  return { btn: $('#btnPlay'), st: $('#playStatus'), reveal: revealPlayPassword };
}
function sessionsUi() {
  return { btn: $('#btnJoinCode'), st: $('#joinStatus'), reveal: revealPassword };
}

/** Join through the launcher's Play pipeline: the server is asked first (so a
 *  wrong code or password is reported now), then Arma is started or a running
 *  Eden is placed in the session. Arma is never started a second time behind
 *  the person's back. */
async function doJoin(payload, meta, ui) {
  const u = ui || sessionsUi();
  return busy(u.btn, async () => {
    setStatus(u.st, 'busy', t('launcher.working'));
    try {
      const r = await sendPlay(payload);
      playOutcome(r);
      // What the launcher noticed on the way (mods the session needs that this PC
      // lacks) is said next to the result, not buried in the step list.
      const warn = (r.steps || []).filter((x) => x.ok && /^WARNING/i.test(String(x.detail || ''))).map((x) => String(x.detail).replace(/^WARNING\s*/i, ''));
      const done = r.placed ? t('launcher.play.placed', r.sessionId || '') : t('launcher.play.started');
      setStatus(u.st, warn.length ? 'warn' : 'ok', warn.length ? done + ' ' + t('launcher.join.warn', warn.join(' | ')) : done);
      if (meta) rememberRecent(meta);
      focusSession(r.sessionId || payload.sessionId || (meta && meta.sessionId) || '', r.code || payload.code || '');
      return true;
    } catch (e) {
      if (e.body && e.body.steps) showSteps(e.body.steps);
      const f = joinFail(e);
      setStatus(u.st, 'err', f.text);
      toast(f.text, 'err', f.raw);
      if (e.body && e.body.error === 'wrong-password') u.reveal();
      // Arma is already running: nothing is started behind the back of the person,
      // and the card offers the one thing that helps, joining from the open Eden.
      if (e.body && e.body.error === 'arma-running') localLaunchFail(f.text, e.body.offer === 'join-from-open-eden');
      return false;
    }
  });
}

/** Every launch goes through here: the payload is kept (in memory only) so
 *  "Retry" can send exactly the same thing, and the launch card starts. */
function edenDirectChecked() {
  const b = document.querySelector('[data-eden-direct]');
  return b ? b.checked : true;
}
function wireEdenDirect() {
  const boxes = Array.prototype.slice.call(document.querySelectorAll('[data-eden-direct]'));
  let v = true;
  try { v = localStorage.getItem('eem.edenDirect') !== '0'; } catch (_) { /* default on */ }
  boxes.forEach((b) => {
    b.checked = v;
    b.addEventListener('change', () => {
      boxes.forEach((o) => { o.checked = b.checked; });
      try { localStorage.setItem('eem.edenDirect', b.checked ? '1' : '0'); } catch (_) { /* per-viewer convenience */ }
    });
  });
}
async function sendPlay(payload) {
  // "Open Eden directly" (per launch, default on) rides on every session launch.
  if (payload && (payload.sessionId || payload.code || payload.role === 'host' || payload.host === true) && payload.autoEden === undefined) {
    payload = Object.assign({}, payload, { autoEden: edenDirectChecked() });
  }
  state.lastPlay = { payload: Object.assign({}, payload) };
  const r = await post('/api/play', payload, 90000);
  noteLaunch(r);
  return r;
}

function revealPassword() {
  $('#passwordField').hidden = false;
  $('#joinPassword').focus();
}

function revealPlayPassword() {
  $('#playPwField').hidden = false;
  $('#playPassword').focus();
}

/** Pick a lobby: the join panel shows what it needs and what this machine has. */
function selectLobby(l) {
  state.selected = l;
  state.needPassword = false;
  setStatus($('#joinStatus'), '', '');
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
    ul.appendChild(reqLine(m.state, t(key, m.name) + (m.classes ? ' · ' + tn('launcher.join.classes', m.classes) : '')));
  }
  if (ul.childNodes.length) box.appendChild(ul);

  if (chk.activate.length) {
    const act = button(tn('launcher.join.activate', chk.activate.length), 'btn--secondary btn--sm', async (ev) => {
      state.activating = true;
      await busy(ev.currentTarget, async () => {
        setStatus($('#joinStatus'), 'busy', t('launcher.working'));
        try {
          const n = await activateLocal(chk.activate);
          setStatus($('#joinStatus'), 'ok', tn('launcher.join.activated', n));
          toast(tn('launcher.join.activated', n), 'ok');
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
  const password = ($('#joinPassword').value || '');
  const st = $('#joinStatus');
  const l = state.selected;
  if (!l) { setStatus(st, 'err', t('launcher.join.needPick')); return; }
  if (l.hasPassword && !password) {
    revealPassword();
    setStatus(st, 'err', t('launcher.join.needPassword', l.title || l.sessionId));
    return;
  }
  await doJoin({ sessionId: l.sessionId, password }, l);
}

/** Join from Play: by code, or the remembered session just picked. */
async function joinFromPlay() {
  const code = ($('#joinCode').value || '').trim().toUpperCase();
  const password = ($('#playPassword').value || '');
  const st = $('#playStatus');
  const ui = playUi();
  if (code) { state.recentPick = null; return doJoin({ code, password }, null, ui); }
  const l = state.recentPick;
  if (!l) { setStatus(st, 'err', t('launcher.join.needCode')); $('#joinCode').focus(); return false; }
  if (l.hasPassword && !password) {
    revealPlayPassword();
    setStatus(st, 'err', t('launcher.join.needPassword', l.title || l.sessionId));
    return false;
  }
  return doJoin({ sessionId: l.sessionId, password }, l, ui);
}

/* ── host: create a session ───────────────────────────────────────── */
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
  // A session always has a terrain: the first launch of a joiner depends on it.
  const opts = [...sel.options];
  if (keep && opts.some((o) => o.value === keep)) sel.value = keep;
  else {
    const pick = opts.find((o) => o.value.toLowerCase() === 'altis') || opts.find((o) => o.value && o.value !== '__other') || opts[0];
    if (pick) sel.value = pick.value;
  }
  syncWorldField();
  let note = '';
  if (!state.terrainsLoaded) note = t('launcher.host.worldNoScan');
  else if (fromMods.length === 1) note = t('launcher.host.worldScan1');
  else if (fromMods.length > 1) note = tn('launcher.host.worldScanN', fromMods.length);
  $('#hostWorldNote').textContent = note;
  $('#hostWorldNote').hidden = !note;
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
  $('#hostReqModsText').textContent = tn('launcher.host.reqMods', n);
  $('#hostReqMods').disabled = n === 0;
  if (n === 0) $('#hostReqMods').checked = false;
  // "Require my 0 mods" is not a choice: the line is only there when there are mods.
  $('#hostReqMods').closest('label').hidden = n === 0;
}

/** Create the session on the chosen server. When "then start Arma" is ticked the
 *  join goes out right after, through the same pipeline as every join. */
async function hostCreate() {
  const st = $('#hostStatus');
  const pst = $('#playStatus');
  const title = ($('#hostTitle').value || '').trim().slice(0, 60);
  const password = $('#hostPassword').value || '';
  const max = Math.max(2, Math.min(64, parseInt($('#hostMax').value, 10) || 8));
  const world = chosenWorld();
  if (!world) {
    // No terrain, no session: the people who join would have nowhere to go.
    setStatus(st, 'err', t('launcher.host.needWorld'));
    if ($('#hostWorld').value === '__other') $('#hostWorldOther').focus(); else $('#hostWorld').focus();
    return false;
  }
  const body = { visibility: state.hostVis, maxPlayers: max, requiredMods: requiredFromForm(), world };
  if (title) body.title = title;
  if (password) body.password = password;
  const made = await busy($('#btnPlay'), async () => {
    setStatus(st, 'busy', t('launcher.working'));
    let r;
    try {
      r = await post('/api/session', body);
    } catch (e) {
      const h = humanError(e);
      setStatus(st, 'err', t('launcher.host.failed', h.text));
      toast(t('launcher.host.failed', h.text), 'err', h.raw);
      return null;
    }
    if (r && r.error) {
      const msg = r.error === 'session-exists' ? t('launcher.host.exists') : t('launcher.host.failed', r.detail || r.error);
      setStatus(st, 'err', msg);
      return null;
    }
    setStatus(st, 'ok', t('launcher.host.created', r.code || r.sessionId));
    state.created = { sessionId: r.sessionId, code: r.code || '', password, title };
    $('#hostResultCode').textContent = r.code || r.sessionId;
    renderShare();
    $('#hostResult').hidden = false;
    toast(t('launcher.host.created', r.code || r.sessionId), 'ok');
    focusSession(r.sessionId, r.code || '');
    await loadLobbies();
    return r;
  });
  if (!made) return false;
  if ($('#hostLaunch').checked) {
    return doJoin({ sessionId: made.sessionId, code: made.code, password, world }, { sessionId: made.sessionId, title, map: world }, playUi());
  }
  setStatus(pst, '', '');
  return true;
}

/** Launch the game with the enabled mods, no session. */
async function doPlay() {
  const st = $('#playStatus');
  return busy($('#btnPlay'), async () => {
    setStatus(st, 'busy', t('launcher.play.starting'));
    try {
      const r = await sendPlay({});
      playOutcome(r);
      setStatus(st, 'ok', t('launcher.play.started'));
      return true;
    } catch (e) {
      if (e.body && e.body.steps) showSteps(e.body.steps);
      const f = joinFail(e);
      setStatus(st, 'err', f.text);
      toast(f.text, 'err', f.raw);
      if (e.body && e.body.error === 'arma-running') localLaunchFail(f.text, false);
      return false;
    }
  });
}

/** Which of the three things the big button does: join, host, or solo. The card
 *  the person touches becomes the active one, so there is no separate switch. */
function setMode(mode) {
  state.mode = mode;
  for (const b of document.querySelectorAll('.pcard__pick')) b.setAttribute('aria-checked', String(b.dataset.mode === mode));
  $('#cardJoin').dataset.on = String(mode === 'join');
  $('#cardHost').dataset.on = String(mode === 'host');
  $('#cardGo').dataset.on = String(mode === 'solo');
  renderPreflight();
}

/** Install first when EEM is missing, then do what the mode says. */
async function installThen() {
  const ok = await busy($('#btnPlay'), () => doInstall($('#playStatus')));
  return ok === true;
}

async function runMode() {
  if (state.mode === 'host') return hostCreate();
  if (state.mode === 'join') return joinFromPlay();
  return doPlay();
}

/** The one big button. It repairs what is failing before it launches anything. */
async function onPlay() {
  const block = playBlock();
  if (block === 'folder') { goSettings('game'); toggleGameFolder(true); return; }
  if (block === 'server') { openPicker(true); return; }
  if (block === 'install' && !(await installThen())) return;
  await runMode();
}

/** Skip the repair and start the game anyway (EEM is installed by hand, say). */
async function playAnyway() {
  await runMode();
}

function goSettings(tab) {
  state.setTab = tab;
  showView('setup');
}

/* ── launch progress: what happened after the button ─────────────────
 * GET /api/launch/state answers { state, reason?, detail?, since, elapsedMs,
 * role, sessionId, keepOpen, canRetry, canCloseSession, ... } with state one of
 * idle | spawned | intent-read | eden-open | joined | failed. The card draws it;
 * an older launcher without the route gets "launch sent" and nothing more. */
function parseLaunch(r) {
  if (!r || typeof r !== 'object') return null;
  let st = String(r.state || r.status || '').toLowerCase().replace(/[_\s]+/g, '-');
  let reason = String(r.reason || '');
  const m = /^failed\((.*)\)$/.exec(st);
  if (m) { st = 'failed'; reason = reason || m[1]; }
  if (LAUNCH_ORDER.indexOf(st) < 0 && st !== 'failed') return null; // idle: nothing to show
  const role = ['join', 'host', 'solo', 'none'].indexOf(r.role) >= 0 ? r.role : '';
  // How far it got, from the timestamps the launcher keeps for each step.
  const stamps = r.steps && typeof r.steps === 'object' ? [r.steps.spawned, r.steps.intentRead, r.steps.edenOpen, r.steps.joined] : [];
  let reached = 0;
  stamps.forEach((v, i) => { if (Number(v) > 0) reached = i; });
  return {
    reached,
    state: st, reason, detail: String(r.detail || ''), role,
    since: Number(r.since) || 0,
    elapsed: Number(r.elapsedMs) || 0,
    timeout: Number(r.timeoutMs) || 180000,
    sessionId: String(r.sessionId || ''),
    keepOpen: r.keepOpen !== false,
    canRetry: r.canRetry === true,
    canClose: r.canCloseSession === true,
    local: false
  };
}

/** Record what was just sent to Arma. The play answer carries the launch state;
 *  without it the card opens on "launch sent" and the poll takes over. A running
 *  Eden that was placed in a session needs no card. */
function noteLaunch(r) {
  if (!r || r.placed || r.launched === false && !r.viaOpenEden) return;
  const l = parseLaunch(r.launch) || {
    state: 'spawned', reason: '', detail: '', role: r.role || '', since: Date.now(), elapsed: 0, timeout: 180000,
    sessionId: String(r.sessionId || ''), keepOpen: true, canRetry: false, canClose: false, local: true
  };
  state.launch = l;
  state.launchAt = Date.now() - (l.elapsed || 0);
  state.launchLast = Math.max(0, LAUNCH_ORDER.indexOf(l.state));
  state.launchWatch = true;
  state.launchApi = true;
  renderLaunch();
}

async function loadLaunch() {
  let r = null;
  try {
    r = await api('/api/launch/state');
    state.launchApi = true;
  } catch (e) {
    // An older launcher has no such route: keep the local "launch sent" and say so.
    if (e && e.status === 404) { state.launchApi = false; state.launchWatch = false; }
    renderLaunch();
    return;
  }
  const l = parseLaunch(r);
  const cur = state.launch;
  if (!l) {
    // The launcher forgot it (dismissed elsewhere, or restarted): so do we.
    if (cur && !cur.local) { state.launch = null; state.launchWatch = false; }
    renderLaunch();
    return;
  }
  // On page load an old, finished launch is history, not news.
  if (!cur && (l.elapsed > 10 * 60 * 1000 || (l.state === 'joined' && l.elapsed > 2 * 60 * 1000))) return;
  if (cur && cur.localFail) { renderLaunch(); return; }
  state.launch = l;
  state.launchAt = Date.now() - l.elapsed;
  const idx = LAUNCH_ORDER.indexOf(l.state);
  if (idx >= 0) state.launchLast = Math.max(state.launchLast, idx);
  if (!cur) state.launchWatch = true;
  if (l.state === 'joined') state.launchWatch = false;
  renderLaunch();
}

/** A launch that never started (Arma is already running, say): the card says why,
 *  with the one action that helps. */
function localLaunchFail(text, offerOpenEden) {
  state.launch = {
    state: 'failed', reason: '', detail: '', role: '', since: Date.now(), elapsed: 0, timeout: 0, sessionId: '',
    keepOpen: false, canRetry: false, canClose: false, local: true, localFail: true, localText: text, offerOpenEden: !!offerOpenEden
  };
  state.launchWatch = false;
  state.launchLast = -1;
  renderLaunch();
  const card = $('#launchCard');
  if (card && card.scrollIntoView) card.scrollIntoView({ block: 'nearest' });
}

function launchFailText(l) {
  if (l.localText) return l.localText;
  const txt = t('launcher.launch.fail.' + l.reason);
  // t() answers the key itself when there is no translation: a reason we have no
  // words for is shown as it came, with its detail.
  return txt.indexOf('launcher.launch.fail.') !== 0 ? txt : t('launcher.launch.failGeneric', l.reason + (l.detail ? ' (' + l.detail + ')' : ''));
}

function renderLaunch() {
  const card = $('#launchCard');
  const l = state.launch;
  card.hidden = !l;
  if (!l) return;
  const failed = l.state === 'failed';
  const role = l.role;
  const inSession = role === 'join' || role === 'host';
  const idx = failed ? Math.max(0, state.launchLast, l.reached || 0) : LAUNCH_ORDER.indexOf(l.state);
  // Done: in the session; or, with no session to join, Eden open (solo) / Arma started (main menu).
  const done = l.state === 'joined' || (role === 'solo' && l.state === 'eden-open') || (role === 'none' && !failed);
  for (const li of document.querySelectorAll('#launchSteps .lstep')) {
    const i = LAUNCH_ORDER.indexOf(li.dataset.step);
    li.hidden = (li.dataset.step === 'joined' && !inSession && role !== '') || (role === 'none' && i > 0);
    let st = 'todo';
    if (i <= idx) st = 'done';
    else if (i === idx + 1) st = failed ? 'failed' : 'doing';
    li.dataset.state = st;
  }
  const elapsed = Math.max(0, Date.now() - (state.launchAt || Date.now()));
  const stamp = $('#launchStamp');
  stamp.dataset.state = failed ? 'err' : (done ? 'ok' : 'info');
  let word = failed ? 'launcher.launch.stamp.fail' : (done ? 'launcher.launch.stamp.ok' : 'launcher.launch.stamp.run');
  if (done && role === 'solo') word = 'launcher.launch.stamp.edenOpen';
  if (done && role === 'none') word = 'launcher.launch.stamp.sent';
  stamp.textContent = t(word) + (!done && !failed && !l.localFail ? ' · ' + t('launcher.launch.since', ago(Date.now() - elapsed)) : '');
  $('#launchKeep').hidden = failed || done || l.keepOpen === false;
  const msg = $('#launchMsg');
  let text = '';
  let kind = '';
  if (failed) { text = launchFailText(l); kind = 'err'; }
  else if (role === 'none') { text = t('launcher.launch.menuOnly'); kind = ''; }
  else if (!state.launchApi && !done) { text = t('launcher.launch.noState'); kind = 'busy'; }
  setStatus(msg, kind, text);
  const retry = $('#btnLaunchRetry');
  retry.hidden = !((l.canRetry && !l.localFail) || (l.localFail && (l.offerOpenEden || state.lastPlay)));
  retry.textContent = t(l.offerOpenEden ? 'launcher.launch.openEden' : 'launcher.launch.retry');
  $('#btnLaunchConsole').hidden = !done || !inSession;
  $('#btnLaunchClose').hidden = !(l.canClose && !done);
}

async function dismissLaunch() {
  state.launch = null;
  state.launchWatch = false;
  state.launchLast = -1;
  renderLaunch();
  try { await postQuiet('/api/launch/dismiss', {}, 8000); } catch (_) { /* an older launcher: nothing to forget */ }
}

/** Send the last launch again. A launch the launcher knows is retried by the
 *  launcher; one that never started is sent again by us, and "Arma is already
 *  running" becomes "join from the open Eden". */
async function retryLaunch() {
  const cur = state.launch;
  await busy($('#btnLaunchRetry'), async () => {
    setStatus($('#launchMsg'), 'busy', t('launcher.working'));
    try {
      let r;
      if (cur && !cur.localFail) {
        r = await post('/api/launch/retry', {}, 90000);
        noteLaunch(r);
      } else if (state.lastPlay) {
        const payload = Object.assign({}, state.lastPlay.payload, cur && cur.offerOpenEden ? { fromOpenEden: true } : {});
        r = await sendPlay(payload);
      } else return;
      playOutcome(r);
    } catch (e) {
      const f = joinFail(e);
      localLaunchFail(f.text, !!(e.body && e.body.offer === 'join-from-open-eden'));
      toast(f.text, 'err', f.raw);
    }
  });
}

/** The host never showed up: close the empty session this launcher created. */
async function closeEmptySession() {
  const l = state.launch;
  await busy($('#btnLaunchClose'), async () => {
    try {
      await post('/api/session/close-empty', { sessionId: (l && l.sessionId) || (state.created && state.created.sessionId) || '' }, 15000);
      toast(t('launcher.launch.closed'), 'ok');
      dismissLaunch();
      loadLobbies();
    } catch (e) {
      const h = humanError(e);
      toast(t('launcher.failed', h.text), 'err', h.raw);
    }
  });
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
  if (m.copies > 1) {
    // Several copies of one mod (Workshop + local, same name): one row, loaded once.
    const cp = el('span', 'mod__tag mod__tag--copies', t('launcher.mods.copies', m.copies));
    cp.title = t('launcher.mods.copiesHint');
    li.appendChild(cp);
  }
  if (m.enabled && index !== undefined && index >= 0) {
    // Load order: the position in -mod=, with buttons (a <label> row cannot be dragged reliably).
    const pos = el('span', 'mod__pos mono', String(index + 1));
    pos.title = t('launcher.mods.order');
    li.insertBefore(pos, name);
    for (const dir of ['up', 'down']) {
      const b = el('button', 'btn btn--ghost btn--icon btn--sm mod__mv', dir === 'up' ? '\u25B2' : '\u25BC');
      b.type = 'button';
      b.title = t(dir === 'up' ? 'launcher.mods.up' : 'launcher.mods.down');
      b.setAttribute('aria-label', b.title);
      b.addEventListener('click', async (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        state.modFocusKey = String(key);
        try { await post('/api/mods', { move: { key, dir } }); await reloadMods(); }
        catch (e) { toast(t('launcher.mods.saveFailed', e.message), 'err'); }
      });
      li.appendChild(b);
    }
  }
  if (sessionNeeds(m)) {
    const bd = el('span', 'mod__tag mod__tag--req', t('launcher.mods.required'));
    li.insertBefore(bd, chip);
  }
  cb.addEventListener('change', async () => {
    const want = cb.checked;
    // The server's answer wins: if the write fails the checkbox is put back.
    state.modFocusKey = String(key);
    try {
      await post('/api/mods', { key, enable: want });
      // The hidden copies of this mod (dupOf) follow the visible row: unticking it really unloads the mod.
      for (const c of state.mods.filter((x) => x.dupOf === String(key) && !!x.enabled !== want)) {
        await post('/api/mods', { key: c.workshopId || c.folder || c.name, enable: want });
      }
      await reloadMods();
    } catch (e) {
      cb.checked = !want;
      toast(t('launcher.mods.saveFailed', e.message), 'err');
    }
  });
  return li;
}

/** The mods the picked session needs: [{name, workshopId, state, local}] (state: ok | off | missing). */
function sessionReqs() {
  const l = state.selected;
  if (!l || !state.modsLoaded) return null;
  return (l.requiredMods || []).map((r) => {
    const local = localModFor(r);
    return { name: reqName(r), workshopId: r.workshopId ? String(r.workshopId) : '', local, state: !local ? 'missing' : (local.enabled ? 'ok' : 'off') };
  }).filter((r) => r.name);
}
function sessionNeeds(m) {
  const reqs = sessionReqs();
  return !!reqs && reqs.some((r) => r.local && modKey(r.local) === modKey(m));
}
const workshopUrl = (r) => r.workshopId && /^\d{5,12}$/.test(r.workshopId)
  ? 'https://steamcommunity.com/sharedfiles/filedetails/?id=' + r.workshopId
  : 'https://steamcommunity.com/workshop/browse/?appid=107410&searchtext=' + encodeURIComponent(r.name);

/** "Required by session": what the picked session needs, what is missing (with a Workshop link), one-click enable. */
function renderReqBox() {
  const box = $('#modReq');
  if (!box) return;
  box.replaceChildren();
  const reqs = sessionReqs();
  if (!reqs) { box.hidden = false; box.appendChild(el('p', 'note', t('launcher.mods.noSession'))); return; }
  if (!reqs.length) { box.hidden = true; return; }
  box.hidden = false;
  box.appendChild(el('p', 'note', t('launcher.mods.requiredNote', state.selected.title || state.selected.sessionId, reqs.length)));
  const off = reqs.filter((r) => r.state === 'off').map((r) => r.local);
  const missing = reqs.filter((r) => r.state === 'missing');
  if (off.length) {
    box.appendChild(button(t('launcher.mods.selectRequired') + ' (' + off.length + ')', 'btn--secondary btn--sm', async (ev) => {
      await busy(ev.currentTarget, async () => { try { await activateLocal(off); await reloadMods(); } catch (e) { toast(t('launcher.failed', errText(e)), 'err'); } });
    }));
  }
  if (missing.length) {
    const warn = el('div', 'pick__warn');
    warn.dataset.state = 'err';
    warn.appendChild(el('b', null, t('launcher.mods.missingTitle')));
    const ul = el('ul', 'reqs');
    for (const r of missing) {
      const li = el('li', 'req', r.name + ' ');
      const a = el('a', 'link', t('launcher.mods.workshopLink'));
      a.href = workshopUrl(r); a.target = '_blank'; a.rel = 'noopener noreferrer';
      li.appendChild(a);
      ul.appendChild(li);
    }
    warn.appendChild(ul);
    box.appendChild(warn);
  } else if (!off.length) box.appendChild(el('p', 'pick__ready', t('launcher.mods.requiredOk')));
}

function modVisible(m) {
  if (state.modFilter === 'local' && m.source === 'steam') return false;
  if (state.modFilter === 'steam' && m.source !== 'steam') return false;
  const q = state.modSearch;
  return !q || String(m.name || '').toLowerCase().includes(q) || String(m.folder || '').toLowerCase().includes(q);
}

/** The fixed first row of the loaded column: EEM, always loaded, once, with the copy the game uses and its version. */
function eemModRow() {
  const li = el('div', 'mod mod--fixed');
  li.dataset.key = '__eem';
  const cb = el('input');
  cb.type = 'checkbox'; cb.checked = true; cb.disabled = true;
  cb.setAttribute('aria-label', t('launcher.mods.eemRequired'));
  const name = el('span', 'mod__name', t('launcher.mods.eemRequired'));
  li.append(cb, el('span', 'mod__pos mono', '1'), name);
  const s = state.install && state.install.mod;
  const kind = s && (s.kind || (s.loaded && s.loaded.kind));
  const ver = s && s.version ? 'v' + s.version : '';
  const tag = el('span', 'mod__tag', [kind ? srcName(kind) : '', ver].filter(Boolean).join(' - ') || 'EEM');
  tag.title = (s && s.loaded && s.loaded.dir) || state.eemFolder || '';
  li.appendChild(tag);
  const n = (state.eemCopies || []).length;
  if (n > 1) {
    const cp = el('span', 'mod__tag mod__tag--copies', t('launcher.mods.copies', n));
    cp.title = t('launcher.mods.eemCopiesHint') + '\n' + state.eemCopies.map((c) => c.path).join('\n');
    li.appendChild(cp);
  }
  return li;
}

function renderMods() {
  const on = [];
  const off = [];
  for (const m of state.mods) {
    // EEM has its own fixed row; a second copy of a mod is folded into the first (copies).
    if (m.isEem || m.dupOf) continue;
    if (!modVisible(m)) continue;
    (m.enabled ? on : off).push(m);
  }
  $('#modCountOn').textContent = String(on.length);
  $('#modCountOff').textContent = String(off.length);
  $('#modEmptyOn').hidden = on.length > 0;
  $('#modEmptyOff').hidden = off.length > 0;
  renderReqBox();
  const eemKey = state.install && state.install.mod ? [state.install.mod.kind, state.install.mod.version, (state.eemCopies || []).length].join('|') : '';
  if (!changed('mods', [state.modFilter, state.modSearch, minorityIsSteam(), on.map((m) => m.name + m.copies), off.map((m) => m.name + m.copies), (sessionReqs() || []).map((r) => r.name + r.state), eemKey])) return;
  const loaded = state.mods.filter((x) => x.enabled && !x.isEem && !x.dupOf);
  const fill = (list, rows, withEem) => {
    list.replaceChildren();
    if (withEem) list.appendChild(eemModRow());
    // Position 1 is EEM: the mods start at 2, as on the -mod= line.
    rows.forEach((m) => list.appendChild(modRow(m, m.enabled ? loaded.indexOf(m) + 1 : -1)));
  };
  fill($('#modList'), on, true);
  fill($('#modListOff'), off, false);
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
    state.eemCopies = Array.isArray(r.eemCopies) ? r.eemCopies : [];
    state.eemFolder = r.eemFolder || '';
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
      stale ? t('launcher.sets.present', s.applicable, s.size) : tn('launcher.sets.mods', s.applicable));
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
  else if (f.isRpt) meta.textContent = tn('launcher.logs.rptCount', d.armaRptCount);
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
 *  the Arma report is free text and is shown as it is. */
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

/* ── admin token: state, generate, copy (the page never holds the full token) ── */
async function loadToken() {
  try {
    const s = await api('/api/admin-token');
    const chip = $('#tokChip');
    chip.textContent = s.set ? t('launcher.admin.tok.set', s.preview) : t('launcher.admin.tok.unset');
    chip.dataset.state = s.set ? 'ok' : 'warn';
    $('#tokState').textContent = s.set ? t('launcher.yes') : t('launcher.no');
    $('#tokSource').textContent = t('launcher.admin.tok.src.' + (s.source || 'none'));
    $('#tokFile').textContent = s.file || '—';
    state.tokenDir = s.dir || '';
    $('#tokGenerate').textContent = t(s.set ? 'launcher.admin.tok.regenerate' : 'launcher.admin.tok.generate');
    $('#tokGenerate').title = s.set ? t('launcher.admin.tok.confirm') : '';
    $('#tokCopy').disabled = !s.set;
    state.tokenSet = !!s.set;
  } catch (e) {
    $('#tokChip').textContent = t('launcher.logs.unavailable');
    $('#tokChip').dataset.state = 'err';
  }
}
async function generateToken() {
  try {
    const r = await post('/api/admin-token/generate', {});
    toast(t('launcher.admin.tok.generated') + (r.restartNeeded ? ' ' + t('launcher.admin.tok.restart') : ''), 'ok');
  } catch (e) { toast(e.message, 'err'); }
  await loadToken();
  loadAdmin();
}
async function copyToken() {
  try { await post('/api/admin-token/copy', {}); toast(t('launcher.admin.tok.copied'), 'ok'); }
  catch (e) { toast(t('launcher.admin.tok.copyFail'), 'err'); }
}

/* ── admin ─────────────────────────────────────────────────────────── */
async function loadAdmin() {
  loadToken();
  const chip = $('#adminChip');
  const hint = $('#adminHint');
  try {
    const s = await api('/api/config');
    const has = !!s.adminTokenSet;
    state.adminToken = has;
    $('#panel-admin').hidden = !has;
    syncConsoleAdmin();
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
    // The version of the copy the game loads, and where it is (Workshop / game folder / this app's copy).
    const v = s.mod.version;
    const where = s.mod.loaded && s.mod.loaded.kind ? ' · ' + srcName(s.mod.loaded.kind) : '';
    $('#kvVersion').textContent = v ? v + where : '—';
    $('#kvVersion').title = [s.mod.loaded && s.mod.loaded.dir, s.mod.unused ? t('launcher.ver.unused', s.mod.unused.dir, s.mod.unused.version || '?') : ''].filter(Boolean).join('\n');
    const chip = $('#installChip');
    if (!s.arma) { chip.dataset.state = 'down'; chip.textContent = t('launcher.install.armaMissing'); }
    else if (!s.mod.installed) { chip.dataset.state = 'warn'; chip.textContent = t('launcher.install.notInstalled'); }
    else if (s.mod.outdated) { chip.dataset.state = 'warn'; chip.textContent = outdatedText(s.mod); }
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

async function doInstall(statusNode) {
  const st = statusNode && statusNode.nodeType ? statusNode : $('#setupStatus');
  let ok = false;
  setStatus(st, 'busy', t('launcher.working'));
  try {
    const r = await post('/api/install', { action: 'install-mod' });
    showSteps(r.steps);
    setStatus(st, 'ok', t('launcher.install.done'));
    toast(t('launcher.install.done'), 'ok');
    ok = true;
  } catch (e) {
    // A failed install answers HTTP 500 WITH its steps: show them, do not
    // reduce them to "HTTP 500".
    if (e.body && e.body.steps) showSteps(e.body.steps);
    const bad = e.body && e.body.steps ? e.body.steps.filter((x) => !x.ok).map((x) => x.name + ': ' + x.detail).join(' | ') : '';
    const h = humanError(e);
    setStatus(st, 'err', t('launcher.failed', bad || h.text));
    toast(t('launcher.failed', bad || h.text), 'err', h.raw);
  }
  await loadInstall();
  return ok;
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

/* ── Desktop shortcut (Settings > Game) ── */
async function loadShortcut() {
  const row = $('#shortcutRow');
  if (!row) return;
  try {
    const r = await api('/api/desktop-shortcut');
    row.hidden = !r.supported;
    $('#shortcutState').textContent = r.exists ? t('launcher.shortcut.exists') : '';
    $('#btnShortcut').disabled = !r.supported;
  } catch (_) { row.hidden = true; }
}

async function createShortcut() {
  await busy($('#btnShortcut'), async () => {
    try {
      await post('/api/desktop-shortcut', {});
      toast(t('launcher.shortcut.done'), 'ok');
    } catch (e) {
      toast(t('launcher.failed', errText(e)), 'err');
    }
    await loadShortcut();
  });
}

/* ── Arma 3 installs found (Settings > Game, and a one-time prompt on first run) ── */
/** One row per install: path, drive, build, a Steam main badge, "Use this one". */
function armaRow(x, onUse) {
  const li = el('li', 'armarow');
  li.appendChild(el('span', 'mono armarow__path', x.path));
  const bits = [x.drive || '', x.version || ''].filter(Boolean).join(' · ');
  if (bits) li.appendChild(el('span', 'armarow__meta', bits));
  if (x.steamMain) { const b = el('span', 'chip', t('launcher.arma.steamMain')); b.dataset.state = 'info'; li.appendChild(b); }
  if (x.chosen) { const b = el('span', 'chip', t('launcher.arma.inUse')); b.dataset.state = 'up'; li.appendChild(b); }
  else {
    const btn = el('button', 'btn btn--primary btn--sm', t('launcher.arma.use'));
    btn.type = 'button';
    btn.addEventListener('click', () => onUse(x.path, btn));
    li.appendChild(btn);
  }
  return li;
}

async function loadArmaInstalls() {
  const rows = $('#armaRows');
  const st = $('#armaListStatus');
  if (!rows) return null;
  setStatus(st, 'busy', t('launcher.arma.scanning'));
  try {
    const r = await api('/api/arma/installs');
    state.armaInstalls = r;
    rows.replaceChildren();
    if (!r.installs.length) rows.appendChild(el('li', 'hint', t('launcher.arma.none')));
    for (const x of r.installs) rows.appendChild(armaRow(x, chooseArma));
    setStatus(st, '', '');
    return r;
  } catch (e) {
    setStatus(st, 'err', t('launcher.failed', errText(e)));
    return null;
  }
}

/** Persist the choice. The launcher applies it from the next request: no restart. */
async function chooseArma(dir, btn) {
  const st = $('#armaListStatus');
  await busy(btn, async () => {
    try {
      const r = await post('/api/settings', { armaDir: dir });
      toast(t('launcher.foot.folderSet', r.armaDir), 'ok');
      closeArmaPrompt();
      await Promise.all([loadInstall(), reloadMods(), loadLogs(), loadTerrains(), loadArmaInstalls()]);
      state.config = await api('/api/config');
    } catch (e) {
      setStatus(st, 'err', t('launcher.failed', errText(e)));
    }
  });
}

function closeArmaPrompt() {
  const d = $('#armaPrompt');
  if (d && d.open) d.close();
}

/** First run: several installs and none chosen -> ask once. */
async function maybeArmaPrompt() {
  const r = await loadArmaInstalls();
  const d = $('#armaPrompt');
  if (!r || !r.needsChoice || !d) return;
  const rows = $('#armaPromptRows');
  rows.replaceChildren();
  for (const x of r.installs) rows.appendChild(armaRow(x, chooseArma));
  d.showModal();
}

async function dismissArmaPrompt() {
  closeArmaPrompt();
  try { await post('/api/settings', { armaPrompted: true }); } catch (_) { /* asked again next time */ }
}

/* ── server: ONE selector, on Play. Network settings: serving from this PC ── */
async function loadNet() {
  try {
    const n = await api('/api/net');
    state.net = n;
    renderNet();
  } catch (e) { setStatus($('#netStatus'), 'err', t('launcher.failed', humanError(e).text)); }
}

/** What Settings > Network shows (the LAN server of this PC) and what every
 *  other surface derives from it: the ticker, the server card, the checks. */
function renderNet() {
  const n = state.net;
  if (!n) return;
  if (n.mode === 'local' && n.serverUrl) state.localUrl = n.serverUrl;
  $('#netAutoEden').checked = n.autoEden !== false;
  $('#netEdenDirect').checked = n.edenDirect === true;
  $('#netWindowed').checked = n.windowed === true;
  if (document.activeElement !== $('#netPort')) $('#netPort').value = String(n.port);
  const share = $('#netShare');
  share.textContent = '';
  if (n.running) for (const a of n.share) share.appendChild(el('li', 'mono', a));
  if (n.running && !n.share.length) share.appendChild(el('li', '', t('launcher.net.noAddr')));
  if (n.running && state.fwPort !== n.port) { state.fwPort = n.port; loadFirewall(); }
  if (!n.running) state.fwPort = 0;
  $('#netRun').hidden = !n.running;
  $('#btnLanStart').disabled = !!n.running;
  $('#btnLanStop').disabled = !n.running;
  const chip = $('#netChip');
  chip.dataset.state = n.running ? 'ok' : 'idle';
  chip.textContent = n.running ? t('launcher.net.chip.lan') + ' :' + n.port : t('launcher.net.chip.off');
  renderTicker();
  renderServerCard();
  renderPublic();
}

/* -- the shared EEM server (docs/HOSTING.md): offered first on Join when an address is set --
 * The address is the launcher's setting. "Reachable" is only ever shown after the server itself
 * answered a probe (/health), never because a click succeeded. */
function renderPublic() {
  const n = state.net || {};
  const box = $('#pubBox');
  if (!box) return;
  const url = n.publicServerUrl || '';
  box.hidden = !url;
  if (document.activeElement !== $('#pubUrl')) $('#pubUrl').value = url;
  if (!url) return;
  $('#pubBoxUrl').textContent = url;
  const btn = $('#btnPubUse');
  btn.disabled = !!n.publicActive;
  btn.textContent = t(n.publicActive ? 'launcher.pub.inUse' : 'launcher.pub.useBtn');
}

async function usePublicServer() {
  const st = $('#pubUseStatus');
  await busy($('#btnPubUse'), async () => {
    setStatus(st, 'busy', t('launcher.working'));
    try {
      const res = await post('/api/servers', { action: 'select', id: '__public' }, 15000);
      if (res.net) state.net = res.net;
      renderNet();
      serverChanged();
      // The probe is the proof: only the server's own reply says it is there.
      let pr;
      try { pr = await postQuiet('/api/net/probe', { url: state.net.remoteUrl }, 15000); } catch (e) { pr = { ok: false, detail: errText(e) }; }
      if (pr && pr.ok) setStatus(st, 'ok', t('launcher.pub.answered', pr.ms));
      else setStatus(st, 'err', t('launcher.pub.noAnswer', humanError({ message: (pr && pr.detail) || '' }).text));
    } catch (e) {
      setStatus(st, 'err', t('launcher.net.failed', (e.body && e.body.detail) || humanError(e).text));
    }
  });
}

async function savePublicUrl() {
  const st = $('#pubStatus');
  const raw = ($('#pubUrl').value || '').trim();
  if (raw && !/^wss?:\/\/[^\s]+$/i.test(raw)) { setStatus(st, 'err', t('launcher.pub.bad')); $('#pubUrl').focus(); return; }
  await busy($('#btnPubSave'), async () => {
    try {
      const res = await post('/api/settings', { publicServerUrl: raw }, 15000);
      if (res.net) state.net = res.net;
      setStatus(st, 'ok', t(raw ? 'launcher.net.saved' : 'launcher.pub.cleared'));
      renderNet();
      serverChanged();
    } catch (e) {
      setStatus(st, 'err', (e.body && e.body.error === 'bad-public-url') ? t('launcher.pub.bad') : t('launcher.net.failed', (e.body && e.body.detail) || humanError(e).text));
    }
  });
}

/** Windows Firewall: EEM adds no rule. This only explains what Windows is (or is not) asking; it is read-only. */
async function loadFirewall() {
  const note = $('#netFwNote');
  if (!note) return;
  const exe = (state.net && state.net.firewallExe) || 'node.exe';
  note.textContent = t('launcher.net.fwAsk', exe);
  try {
    const r = await api('/api/firewall/status');
    const exeName = r.exe || exe;
    if (r.state === 'allowed') note.textContent = t('launcher.net.fwOk', exeName);
    else if (r.state === 'blocked') note.textContent = t('launcher.net.fwBlocked', exeName);
    else note.textContent = t('launcher.net.fwAsk', exeName);
  } catch (_) { /* keep the default text */ }
}

async function openFirewallUi() {
  const st = $('#netStatus');
  try { await post('/api/firewall/open', {}); }
  catch (e) { setStatus(st, 'err', t('launcher.net.failed', humanError(e).text)); }
}

/* ── cloudflared tunnel: download (explicit click), start, stop. The launcher decides everything but the buttons. ── */
let tunTimer = null;
const TUN_ERRORS = {
  'not-installed': 'launcher.tun.err.notInstalled', 'hash-mismatch': 'launcher.tun.err.hash', 'server-not-running': 'launcher.tun.err.noServer',
  'remote-mode': 'launcher.tun.err.remote', 'no-local-server': 'launcher.tun.err.noServer', 'tunnel-exited': 'launcher.tun.err.exited',
  'tunnel-timeout': 'launcher.tun.err.timeout', 'download-busy': 'launcher.tun.err.busy', 'tunnel-running': 'launcher.tun.err.busy',
  'tunnel-unsupported': 'launcher.tun.unsupported', 'spawn-failed': 'launcher.tun.err.exited', 'download-failed': 'launcher.tun.err.download', 'server-no-admin-token': 'launcher.tun.err.noToken'
};
function tunErrText(code, detail) {
  const key = TUN_ERRORS[code];
  const base = key ? t(key) : String(code || '');
  return detail ? base + ' (' + String(detail).slice(0, 160) + ')' : base;
}
async function loadTunnel() {
  try { state.tun = await api('/api/tunnel/status'); renderTunnel(); }
  catch (e) { setStatus($('#tunStatus'), 'err', t('launcher.failed', humanError(e).text)); }
}
function renderTunnel() {
  const v = state.tun;
  if (!v || !$('#panel-tunnel')) return;
  clearTimeout(tunTimer);
  const up = v.state === 'up';
  const starting = v.state === 'starting';
  let line = '';
  if (!v.supported) line = t('launcher.tun.unsupported');
  else if (v.downloading) line = t('launcher.tun.downloading', v.downloadedMB, v.sizeMB);
  else if (v.installed === 'ok') line = t('launcher.tun.installed', v.installedVersion);
  else if (v.installed === 'mismatch') line = t('launcher.tun.mismatch', v.version);
  else line = t('launcher.tun.none') + ' ' + t('launcher.tun.dlInfo', v.version, v.sizeMB);
  $('#tunInstall').textContent = line;
  $('#btnTunDl').hidden = !v.supported || v.installed === 'ok';
  $('#btnTunDl').disabled = !!v.downloading || up || starting;
  $('#btnTunStart').disabled = !v.supported || v.installed !== 'ok' || up || starting || !!v.downloading;
  $('#btnTunStop').disabled = !(up || starting);
  $('#tunRun').hidden = !up;
  $('#tunAddr').textContent = up ? v.address : '';
  const chip = $('#tunChip');
  chip.dataset.state = up ? 'ok' : starting ? 'warn' : 'idle';
  chip.textContent = up ? t('launcher.tun.chip.up') : starting ? t('launcher.tun.chip.starting') : t('launcher.tun.chip.off');
  const warn = $('#tunWarn');
  if (up && Array.isArray(v.warnings) && v.warnings.some((w) => /^no-password/.test(String(w)))) setStatus(warn, 'err', t('launcher.tun.noPassword'));
  else setStatus(warn, '', '');
  const st = $('#tunStatus');
  if (v.downloadError) setStatus(st, 'err', tunErrText(v.downloadError));
  else if (v.state === 'stopped' && v.lastError) setStatus(st, 'err', t('launcher.tun.stoppedWith', String(v.lastError).slice(0, 200)));
  if (v.downloading || starting) tunTimer = setTimeout(loadTunnel, 1000);
}
async function tunAction(path, btn, busyKey) {
  const st = $('#tunStatus');
  await busy(btn, async () => {
    setStatus(st, 'busy', t(busyKey));
    try {
      const r = await post(path, {}, 60000);
      if (r.tunnel) state.tun = r.tunnel;
      setStatus(st, '', '');
    } catch (e) {
      const b = e.body || {};
      if (b.tunnel) state.tun = b.tunnel;
      setStatus(st, 'err', b.error ? tunErrText(b.error, b.detail) : t('launcher.failed', humanError(e).text));
    }
    renderTunnel();
  });
  renderTunnel();
}

async function setNet(patch, btn) {
  const st = $('#netStatus');
  await busy(btn || $('#btnLanStart'), async () => {
    setStatus(st, 'busy', t('launcher.working'));
    try {
      let r;
      // First LAN start on Windows: the firewall asks. The launcher keeps the server alive and answers
      // 'lan-firewall'; ask again for about a minute instead of showing an error.
      for (let tries = 0; ; tries++) {
        try { r = await post('/api/settings', patch, 40000); break; }
        catch (e) {
          if (!(e.body && e.body.error === 'lan-firewall') || tries >= 5) throw e;
          loadFirewall();
          setStatus(st, 'busy', t('launcher.net.firewallWait'));
        }
      }
      if (r.net) state.net = r.net;
      renderNet();
      setStatus(st, 'ok', t('launcher.net.saved'));
      serverChanged();
    } catch (e) {
      if (e.body && e.body.error === 'lan-firewall') { setStatus(st, 'err', t('launcher.net.firewallRetry')); loadFirewall(); }
      else setStatus(st, 'err', t('launcher.net.failed', (e.body && e.body.detail) || humanError(e).text));
      await loadNet();
    }
  });
}

/* ── the server selector ───────────────────────────────────────────────
 * Rows: This PC, Hosted on my PC, every saved server. One is active. Each row
 * shows what a probe found (latency, or why not). Switching to a server that
 * did not answer asks once more, in place. The saved list and the probe are the
 * launcher's: this file only draws them and asks for changes. */
function serverRows() {
  const n = state.net || {};
  const rows = [];
  if (n.publicServerUrl) rows.push({ key: '__public', name: t('launcher.pub.name'), sub: shortUrl(n.publicServerUrl), probe: state.probes.__public });
  rows.push({ key: '__local', name: t('launcher.srv.thisPc'), sub: shortUrl(state.localUrl || DEFAULT_LOCAL), probe: state.probes.__local });
  let hostedSub = t('launcher.srv.hostedOff');
  if (n.running) hostedSub = t('launcher.srv.hostedOn', n.port) + (n.share && n.share[0] ? ' · ' + shortUrl(n.share[0]) : '');
  rows.push({ key: '__lan', name: t('launcher.srv.hosted'), sub: hostedSub, running: !!n.running, lan: true });
  for (const s of state.servers) rows.push({ key: s.id, name: s.name, sub: shortUrl(s.url), probe: state.probes[s.id], saved: true });
  if (activeKey() === '__custom') rows.push({ key: '__custom', name: t('launcher.srv.custom'), sub: shortUrl(n.remoteUrl) });
  return rows;
}

/** The status at the right of a row: latency, or a short reason. */
function rowStatus(r) {
  if (r.lan) return { st: r.running ? 'ok' : 'idle', text: r.running ? t('launcher.net.chip.lan') : t('launcher.net.chip.off') };
  const p = r.probe;
  if (!p) return { st: 'idle', text: state.probing ? t('launcher.srv.probing') : '—' };
  if (p.ok) return { st: 'ok', text: t('launcher.srv.latency', p.ms) };
  return { st: 'err', text: humanError({ message: p.detail || '' }).text };
}

function renderServerCard() {
  const a = activeServer();
  const scope = $('#srvScope');
  if (!scope) return;
  scope.dataset.scope = a.scope;
  scope.textContent = t(SCOPE_KEY[a.scope]);
  $('#srvCurName').textContent = a.name;
  $('#srvCurUrl').textContent = a.url || '—';
  const chip = $('#srvCurState');
  if (!state.serverKnown) { chip.dataset.state = 'unknown'; chip.textContent = t('launcher.pf.checking'); }
  else { chip.dataset.state = state.client.reachable ? 'up' : 'down'; chip.textContent = t(state.client.reachable ? 'launcher.stamp.online' : 'launcher.stamp.offline'); }
  const toggle = $('#btnSrvToggle');
  toggle.setAttribute('aria-expanded', String(state.srvOpen));
  toggle.textContent = t(state.srvOpen ? 'launcher.srv.close' : 'launcher.srv.change');
  $('#srvPicker').hidden = !state.srvOpen;
  renderGsServer();
  if (!state.srvOpen) return;

  const rows = serverRows();
  const sig = [activeKey(), state.srvArmed, state.probing, rows.map((r) => [r.key, r.name, r.sub, rowStatus(r).text])];
  if (!changed('srvopts', sig)) return;
  const ul = $('#srvOpts');
  ul.replaceChildren();
  const act = activeKey();
  for (const r of rows) {
    const li = el('li', 'srvopt');
    const on = r.key === act;
    li.dataset.active = String(on);
    const pick = el('button', 'srvopt__main');
    pick.type = 'button';
    pick.setAttribute('role', 'radio');
    pick.setAttribute('aria-checked', String(on));
    pick.appendChild(el('span', 'pcard__dot'));
    const txt = el('span', 'srvopt__txt');
    txt.appendChild(el('b', null, r.name));
    txt.appendChild(el('span', 'mono', r.sub));
    pick.appendChild(txt);
    const s = rowStatus(r);
    const chip2 = el('span', 'chip', on ? t('launcher.srv.active') : s.text);
    chip2.dataset.state = on ? 'info' : s.st;
    pick.appendChild(chip2);
    pick.addEventListener('click', () => selectServer(r));
    li.appendChild(pick);
    if (r.saved) {
      const rm = button(t('launcher.srv.remove'), 'btn--ghost btn--sm', () => removeServer(r));
      li.appendChild(rm);
    }
    ul.appendChild(li);
  }
}

function openPicker(open) {
  state.srvOpen = open;
  state.srvArmed = '';
  state.sig.srvopts = '';
  if (state.view !== 'play') showView('play');
  renderServerCard();
  if (open) {
    probeAll();
    const card = $('#srvCard');
    if (card && card.scrollIntoView) card.scrollIntoView({ block: 'nearest' });
  }
}

/** Probe what the selector lists: the saved servers (by id, never a URL typed
 *  here) and this PC's own server. One probe at a time. */
async function probeAll() {
  if (state.probing) return;
  state.probing = true;
  renderServerCard();
  try {
    const jobs = [];
    if (state.servers.length) {
      jobs.push(postQuiet('/api/servers/probe', {}, 20000).then((pr) => {
        for (const x of pr.results || []) state.probes[x.id] = x;
      }).catch(() => {}));
    }
    jobs.push(postQuiet('/api/net/probe', { url: state.localUrl || DEFAULT_LOCAL }, 15000).then((r) => { state.probes.__local = r; })
      .catch((e) => { state.probes.__local = { ok: false, detail: errText(e) }; }));
    await Promise.all(jobs);
  } finally {
    state.probing = false;
    state.sig.srvopts = '';
    renderServerCard();
    renderTicker();
  }
}

async function loadServers(probe) {
  try {
    const r = await api('/api/servers');
    state.servers = r.servers || [];
    state.srvActive = r.active || '';
    state.sig.srvopts = '';
    renderServerCard();
    renderTicker();
    if (probe) await probeAll();
  } catch (e) { setStatus($('#srvStatus'), 'err', t('launcher.net.failed', humanError(e).text)); }
}

/** What the rest of the screen re-reads once the server is another one. */
function serverChanged() {
  state.latency = [];
  state.serverKnown = false;
  state.client = Object.assign({}, state.client, { reachable: false, server: null });
  state.lobbies = [];
  state.lobbyDown = false;
  state.sig.lobbies = '';
  const chip = $('#serverState');
  chip.dataset.state = 'unknown';
  chip.textContent = t('launcher.pf.checking');
  $('#tkLatency').textContent = '—';
  renderSpark();
  renderTicker();
  renderServerCard();
  loadVersions();
  loadLobbies();
  loadPreflight();
}

/** Switch to a row. A row whose last probe failed asks once more: the person
 *  may know better than the probe, but they are told. */
async function selectServer(r) {
  const st = $('#srvStatus');
  if (r.key === activeKey()) return;
  const bad = r.probe && r.probe.ok === false;
  if (bad && state.srvArmed !== r.key) {
    state.srvArmed = r.key;
    setStatus(st, 'err', t('launcher.srv.unreachable', r.name, humanError({ message: r.probe.detail || '' }).text));
    return;
  }
  state.srvArmed = '';
  setStatus(st, 'busy', t('launcher.working'));
  try {
    let res;
    if (r.key === '__local') res = await post('/api/servers', { action: 'select', id: '' }, 15000);
    else if (r.key === '__lan') res = await post('/api/settings', { netMode: 'lan' }, 40000);
    else if (r.key === '__public') res = await post('/api/servers', { action: 'select', id: '__public' }, 15000);
    else res = await post('/api/servers', { action: 'select', id: r.key }, 15000);
    if (res.net) state.net = res.net;
    setStatus(st, 'ok', t('launcher.srv.using', r.name));
    renderNet();
    serverChanged();
  } catch (e) {
    setStatus(st, 'err', t('launcher.net.failed', (e.body && e.body.detail) || humanError(e).text));
    await loadNet();
  }
}

async function removeServer(r) {
  const st = $('#srvStatus');
  try {
    const res = await post('/api/servers', { action: 'remove', id: r.key }, 15000);
    state.servers = res.servers || state.servers.filter((x) => x.id !== r.key);
    delete state.probes[r.key];
    setStatus(st, 'ok', t('launcher.srv.removed'));
    await loadNet();
    await loadServers(false);
    serverChanged();
  } catch (e) { setStatus($('#srvStatus'), 'err', t('launcher.net.failed', (e.body && e.body.detail) || humanError(e).text)); }
}

/** An address as the launcher will keep it: http(s) or ws(s), a host, no
 *  credentials. A bare "host:8090" is http. '' when it is not an address. */
function normalizeAddr(raw) {
  const r = String(raw || '').trim();
  if (!r || r.length > 200 || /[\s\u0000-\u001f\u007f]/.test(r)) return '';
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(r) ? r : 'http://' + r);
    if (['ws:', 'wss:', 'http:', 'https:'].indexOf(u.protocol) < 0) return '';
    if (u.username || u.password || !u.hostname) return '';
    return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''));
  } catch (_) { return ''; }
}

/** The game refuses some addresses the launcher would accept (a "+", a
 *  non-ASCII host), then quietly falls back to 127.0.0.1: say so before saving. */
function gameAddrProblem(url) {
  const g = String(url).replace(/^http(s?):/i, 'ws$1:');
  if (g.indexOf('+') >= 0) return t('launcher.srv.gamePlus');
  const host = g.replace(/^wss?:\/\//, '').split('/')[0];
  if (/(^|[./@])xn--/i.test(host)) return t('launcher.srv.gameIdn');
  if (!/^[A-Za-z0-9.\-:[\]/_%]+$/.test(g)) return t('launcher.srv.gameChars');
  return '';
}

function syncAddNote() {
  const raw = ($('#srvAddr').value || '').trim();
  const note = $('#srvAddNote');
  if (!raw) { note.textContent = ''; return; }
  const u = normalizeAddr(raw);
  const bad = u ? gameAddrProblem(u) : '';
  note.textContent = !u ? t('launcher.srv.addBad') : (bad || t('launcher.srv.addNote', u));
  note.dataset.state = u && !bad ? 'ok' : 'err';
  state.addArmed = '';
}

/** Add a server and use it: probe first, and warn when it does not answer. */
async function addServer() {
  const st = $('#srvStatus');
  const url = normalizeAddr($('#srvAddr').value);
  if (!url) { setStatus(st, 'err', t('launcher.srv.addBad')); $('#srvAddr').focus(); return; }
  const problem = gameAddrProblem(url);
  if (problem) { setStatus(st, 'err', problem); $('#srvAddr').focus(); return; }
  await busy($('#srvAdd'), async () => {
    setStatus(st, 'busy', t('launcher.srv.probing'));
    let pr;
    try { pr = await postQuiet('/api/net/probe', { url }, 15000); } catch (e) { pr = { ok: false, detail: errText(e) }; }
    if (!pr.ok && state.addArmed !== url) {
      state.addArmed = url;
      setStatus(st, 'err', t('launcher.srv.addUnreachable', humanError({ message: pr.detail || '' }).text));
      return;
    }
    state.addArmed = '';
    let name = ($('#srvName').value || '').trim();
    if (!name) { try { name = new URL(url).hostname; } catch (_) { name = url; } }
    try {
      const add = await post('/api/servers', { action: 'add', name: name.slice(0, 60), url }, 15000);
      const sel = await post('/api/servers', { action: 'select', id: add.id }, 15000);
      if (sel.net) state.net = sel.net;
      $('#srvAddr').value = '';
      $('#srvName').value = '';
      syncAddNote();
      try { localStorage.setItem(FIRST_KEY, '1'); } catch (_) { /* not persisted */ }
      $('#firstRun').hidden = true;
      setStatus(st, 'ok', t('launcher.srv.using', name));
      await loadServers(false);
      renderNet();
      serverChanged();
      probeAll();
    } catch (e) {
      const dup = e.body && e.body.error === 'duplicate';
      setStatus(st, 'err', dup ? t('launcher.srv.dup') : t('launcher.net.failed', (e.body && e.body.detail) || humanError(e).text));
    }
  });
}

/* ── first run: where is the server? ───────────────────────────────── */
function firstRunSeen() {
  try { return localStorage.getItem(FIRST_KEY) === '1'; } catch (_) { return false; }
}
function dismissFirstRun() {
  try { localStorage.setItem(FIRST_KEY, '1'); } catch (_) { /* not persisted */ }
  $('#firstRun').hidden = true;
}
/** Shown once, and only to someone who has not chosen a server: no saved server
 *  and the default local one in use. */
function renderFirstRun() {
  const n = state.net;
  $('#firstRun').hidden = !n || firstRunSeen() || n.mode !== 'local' || state.servers.length > 0;
}

function wireServers() {
  $('#tkServer').addEventListener('click', () => openPicker(true));
  $('#btnSrvToggle').addEventListener('click', () => openPicker(!state.srvOpen));
  $('#btnLobbyServer').addEventListener('click', () => openPicker(true));
  $('#pfServerFix').addEventListener('click', () => openPicker(true));
  $('#srvAdd').addEventListener('click', addServer);
  $('#srvAddr').addEventListener('input', syncAddNote);
  $('#srvAddr').addEventListener('keydown', (e) => { if (e.key === 'Enter') addServer(); });
  $('#srvName').addEventListener('keydown', (e) => { if (e.key === 'Enter') addServer(); });
  $('#srvRefresh').addEventListener('click', (e) => busy(e.currentTarget, async () => { await loadServers(false); await probeAll(); }));
  $('#btnFirstDismiss').addEventListener('click', dismissFirstRun);
  $('#btnFirstFriend').addEventListener('click', () => { openPicker(true); $('#srvAddr').focus(); });
  $('#btnFirstHost').addEventListener('click', async () => {
    dismissFirstRun();
    await selectServer({ key: '__lan', name: t('launcher.srv.hosted') });
  });
  $('#btnFirstLocal').addEventListener('click', dismissFirstRun);
}

function wireNet() {
  $('#netAutoEden').addEventListener('change', (e) => setNet({ autoEden: !!e.target.checked }, $('#netAutoEden')));
  $('#netEdenDirect').addEventListener('change', (e) => setNet({ edenDirect: !!e.target.checked }, $('#netEdenDirect')));
  $('#netWindowed').addEventListener('change', (e) => setNet({ windowed: !!e.target.checked }, $('#netWindowed')));
  $('#btnLanStart').addEventListener('click', async () => {
    const port = parseInt($('#netPort').value, 10);
    await setNet({ lanPort: port, netMode: 'lan' }, $('#btnLanStart'));
  });
  $('#btnFwOpen').addEventListener('click', openFirewallUi);
  $('#btnTunDl').addEventListener('click', () => tunAction('/api/tunnel/download', $('#btnTunDl'), 'launcher.tun.downloadingShort'));
  $('#btnTunStart').addEventListener('click', () => tunAction('/api/tunnel/start', $('#btnTunStart'), 'launcher.tun.starting'));
  $('#btnTunStop').addEventListener('click', () => tunAction('/api/tunnel/stop', $('#btnTunStop'), 'launcher.working'));
  $('#btnTunCopy').addEventListener('click', () => { const a = $('#tunAddr').textContent; if (a) copyText(a); });
  $('#btnLanStop').addEventListener('click', async () => {
    const st = $('#netStatus');
    await busy($('#btnLanStop'), async () => {
      try { const r = await post('/api/net/lan', { action: 'stop' }); state.net = r.net; renderNet(); setStatus(st, 'ok', t('launcher.net.stopped')); serverChanged(); }
      catch (e) { setStatus(st, 'err', t('launcher.net.failed', humanError(e).text)); }
    });
  });
  $('#btnSecond').addEventListener('click', async () => {
    const st = $('#secondStatus');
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
  const blurb = (n) => (hits ? tn('launcher.docs.hits', hits.get(n)) : t('launcher.doc.' + n));
  let shown = 0;
  for (const [group, items] of DOC_INDEX) {
    const visible = items.filter((n) => names.includes(n) && keep(n));
    if (!visible.length) continue;
    list.appendChild(el('li', 'docgroup__t', t('launcher.docs.group.' + group)));
    for (const n of visible) { const li = el('li'); li.appendChild(docButton(n, blurb(n))); list.appendChild(li); shown += 1; }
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
    // Only the user guides: the protocol, the architecture and the engine audit
    // are for people who read the code, and stay in the repository.
    const guides = new Set(DOC_INDEX.flatMap(([, items]) => items));
    names = (r.docs || []).map((n) => n.replace(/\.md$/, '')).filter((n) => guides.has(n));
  } catch (e) {
    toast(t('launcher.docs.unavailable', e.message), 'err');
    return;
  }
  state.docNames = names;
  state.docsReady = true;
  list.replaceChildren();
  renderDocList(null);
  if (names.length) await openDoc(names.includes('GETTING_STARTED') ? 'GETTING_STARTED' : names[0]);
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
  // Each line is read from the artefact it names: the shell (EEM.exe), this launcher, the server that answers,
  // and the mod as the PBO the game loads says (not the server's idea of it).
  if (c.app) add(t('launcher.credits.app'), 'v' + c.app);
  add('Launcher', 'v' + c.launcher);
  add(t('launcher.credits.server'), c.reachable && c.server ? 'v' + c.server.server : down);
  const im = state.install && state.install.mod;
  add(t('launcher.credits.addon'), im && im.version ? 'EEM ' + im.version + (im.loaded && im.loaded.kind ? ' · ' + srcName(im.loaded.kind) : '') : '—');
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

  // About > Legal: the Terms of Use and Privacy Policy open in the Docs view (served from docs/legal).
  const lg = el('section', 'credits__sec');
  lg.appendChild(el('h3', null, t('launcher.credits.legal')));
  lg.appendChild(el('p', null, t('launcher.credits.legal1')));
  const row = el('p', 'credits__legal');
  for (const n of ['TERMS', 'PRIVACY', 'TERMS_FR', 'PRIVACY_FR']) {
    const b = el('button', 'btn btn--ghost btn--sm', n.replace('_FR', ' (FR)'));
    b.type = 'button';
    b.addEventListener('click', async () => { showView('docs'); await loadDocs(); openDoc(n); });
    row.appendChild(b);
  }
  lg.appendChild(row);
  more.appendChild(lg);

  // Help: the same two ways to ask for help as the Report page.
  const hp = el('section', 'credits__sec');
  hp.appendChild(el('h3', null, t('launcher.report.title')));
  const hrow = el('p', 'credits__legal');
  const gh = el('button', 'btn btn--ghost btn--sm', t('launcher.report.issue'));
  gh.type = 'button';
  gh.addEventListener('click', () => post('/api/report/issue', {}).catch((e) => toast(t('launcher.openFailed', e.message), 'err')));
  const dc = el('button', 'btn btn--ghost btn--sm', t('launcher.report.discord'));
  dc.type = 'button';
  dc.addEventListener('click', openDiscord);
  hrow.append(gh, dc);
  hp.appendChild(hrow);
  more.appendChild(hp);
}

/* ── report a problem ──────────────────────────────────────────────── */
async function loadCrashBanner() {
  try {
    const r = await api('/api/report/crash');
    const b = $('#crashBanner');
    if (b) b.hidden = !(r && r.pending);
  } catch (_) { /* no banner */ }
}

async function buildReport() {
  const r = await post('/api/report/build', { includeDumps: $('#reportDumps').checked });
  state.report = r;
  const p = $('#reportPath');
  p.textContent = r.path;
  p.hidden = false;
  const ul = $('#reportFiles');
  ul.replaceChildren();
  for (const e of r.entries) {
    const li = el('li');
    li.append(el('span', null, e.name + (e.note ? ' (' + e.note + ')' : '')), el('span', null, humanSize(e.size)));
    ul.appendChild(li);
  }
  ul.hidden = false;
  $('#btnReportCopy').hidden = false;
  $('#btnReportOpen').hidden = false;
  try { await post('/api/report/crash/ack', {}); const b = $('#crashBanner'); if (b) b.hidden = true; } catch (_) { /* kept for next time */ }
  toast(t('launcher.report.done', r.name), 'ok');
}

/* The invite is a placeholder on the launcher side. The answer says so, and then no
 * browser is opened: the modal explains instead. */
async function openDiscord() {
  let r = null;
  try { r = await post('/api/discord/open', {}); } catch (e) { toast(t('launcher.openFailed', e.message), 'err'); return; }
  if (r && r.placeholder) {
    const d = $('#discordModal');
    if (d && typeof d.showModal === 'function' && !d.open) d.showModal();
  }
}

function wireReport() {
  const run = (btn, fn) => busy(btn, async () => { try { await fn(); } catch (e) { toast(t('launcher.report.failed', e.message), 'err'); } });
  $('#btnReportBuild').addEventListener('click', (e) => run(e.currentTarget, buildReport));
  $('#btnReportCopy').addEventListener('click', (e) => run(e.currentTarget, async () => { await post('/api/report/copy', {}); toast(t('launcher.report.copied'), 'ok'); }));
  $('#btnReportOpen').addEventListener('click', (e) => run(e.currentTarget, async () => { await post('/api/report/open', { target: 'file' }); }));
  $('#btnReportIssue').addEventListener('click', (e) => run(e.currentTarget, async () => { await post('/api/report/issue', {}); }));
  $('#btnDiscord').addEventListener('click', (e) => run(e.currentTarget, openDiscord));
  const x = $('#btnDiscordClose');
  if (x) x.addEventListener('click', () => $('#discordModal').close());
  loadCrashBanner();
}

/* ── the game strip: Arma, the EEM copy, the server, the launch path ── */
/** Addresses a friend can use for the active server. A loopback address is
 *  only reachable from this PC: then there is nothing to share but advice. */
function shareAddresses() {
  const n = state.net || {};
  if (n.running && Array.isArray(n.share) && n.share.length) return { list: n.share.map((a) => String(a).replace(/^http/, 'ws')), local: false };
  const a = activeServer();
  const url = String(a.url || n.serverUrl || '');
  const loop = /^((https?|wss?):\/\/)?(127\.|localhost|\[::1\])/i.test(url) || !url;
  return { list: loop ? [] : [url], local: loop };
}
function renderShare() {
  const ul = $('#shareAddrs');
  if (!ul) return;
  const sh = shareAddresses();
  ul.replaceChildren();
  for (const a of sh.list) {
    const li = el('li', 'share__addr');
    li.appendChild(el('code', 'mono', a));
    const b = el('button', 'btn btn--ghost btn--sm', t('launcher.server.copy'));
    b.type = 'button';
    b.addEventListener('click', () => copyText(a));
    li.appendChild(b);
    ul.appendChild(li);
  }
  const note = $('#shareNote');
  note.hidden = !sh.local;
  note.textContent = sh.local ? t('launcher.share.localOnly') : '';
}
function inviteText() {
  const c = state.created || {};
  const sh = shareAddresses();
  return t('launcher.share.inviteText', c.title || c.sessionId || '', sh.list[0] || '—', c.code || c.sessionId || '');
}

function gsSet(id, st, v, sub, title) {
  const li = $('#' + id);
  if (!li) return;
  li.dataset.state = st;
  $('#' + id + 'V').textContent = v;
  $('#' + id + 'S').textContent = sub || '';
  if (title) li.title = title; else li.removeAttribute('title');
}
function renderGsServer() {
  const a = activeServer();
  if (!state.serverKnown) gsSet('gsServer', 'idle', t('launcher.pf.checking'), a.url || '');
  else gsSet('gsServer', state.client.reachable ? 'ok' : 'err', t(state.client.reachable ? 'launcher.gs.server.up' : 'launcher.gs.server.down'),
    state.client.reachable ? (a.url || '') : t('launcher.gs.server.next'));
}
let gsBusy = false;
async function loadGameStrip() {
  if (gsBusy) return;
  gsBusy = true;
  try {
    const [g, st] = await Promise.all([api('/api/game').catch(() => null), state.steamInfo && Date.now() - state.steamAt < 30000 ? state.steamInfo : api('/api/steam').catch(() => null)]);
    if (st && st !== state.steamInfo) { state.steamInfo = st; state.steamAt = Date.now(); }
    if (g) {
      const ph = String(g.phase || 'not-running');
      const map = { 'not-running': 'idle', 'order-waiting': 'warn', 'running': 'ok', 'in-eden': 'ok', 'in-session': 'ok' };
      const sub = ph === 'in-session' && g.session ? (g.session.title || g.session.sessionId || '') : ph === 'order-waiting' ? t('launcher.gs.arma.waitingSub') : ph === 'not-running' ? t('launcher.gs.arma.offSub') : '';
      gsSet('gsArma', map[ph] || 'idle', t('launcher.gs.arma.' + ph), sub);
    }
    if (st) {
      const e = st.eem || {};
      const kind = e.kind || 'none';
      const ver = e.version ? ' ' + e.version : '';
      // /api/steam sends mismatch as one sentence ('' when every copy is the same).
      const mism = typeof e.mismatch === 'string' ? e.mismatch : (Array.isArray(e.mismatch) ? e.mismatch.join(', ') : '');
      gsSet('gsMod', kind === 'none' ? 'err' : mism ? 'warn' : 'ok', t('launcher.gs.mod.' + kind) + ver,
        mism ? t('launcher.gs.mod.mismatch', mism) : t('launcher.gs.mod.why.' + kind), [e.reason, e.dir].filter(Boolean).join('\n'));
      // "Get the mod" while the Workshop copy is not the one in use (the URL stays on the launcher side).
      const gm = $('#btnGetMod');
      if (gm) gm.hidden = !st.workshopUrl || kind === 'workshop';
      const l = st.launch || {};
      const steamOk = st.steam && st.steam.found;
      gsSet('gsLaunch', l.via === 'steam' || steamOk ? 'ok' : 'idle', t(l.via === 'steam' ? 'launcher.gs.launch.steam' : 'launcher.gs.launch.direct'),
        l.via === 'steam' ? t('launcher.gs.launch.steamSub') : (steamOk ? t('launcher.gs.launch.directSub') : t('launcher.gs.launch.noSteam')), l.why || '');
      const lv = $('#setLaunchVia');
      if (lv && document.activeElement !== lv && l.setting) lv.value = l.setting;
    }
    renderGsServer();
  } finally { gsBusy = false; }
}
async function saveLaunchSetting(patch, ctl) {
  try {
    await post('/api/settings', patch);
    state.steamAt = 0;
    toast(t('launcher.set.saved'), 'ok');
    loadGameStrip();
  } catch (e) { toast(errText(e), 'err'); }
  ctl.disabled = false;
}
/* ── the Arma this app follows: "Arma 3 closed" (GET /api/arma/watch, filled by a timer in the launcher) ── */
async function loadArmaWatch() {
  try {
    const w = await api('/api/arma/watch');
    state.armaWatch = w;
    // A close older than ten minutes when this page opens is not news; a recent one is shown.
    if (state.armaWatchSeq === undefined) state.armaClosedSeen = w.closedAt && Date.now() - w.closedAt < 600000 ? -1 : w.seq;
    state.armaWatchSeq = w.seq;
  } catch (_) { state.armaWatch = null; }
  renderArmaClosed();
}
function renderArmaClosed() {
  const box = $('#armaClosed');
  if (!box) return;
  const w = state.armaWatch;
  const show = !!(w && w.closedAt && !w.running && w.seq !== state.armaClosedSeen);
  box.hidden = !show;
  if (show) $('#armaClosedAt').textContent = t('launcher.arma.closedAt', new Date(w.closedAt).toLocaleTimeString(getLang(), { hour: '2-digit', minute: '2-digit' }));
}

/** Settings > Profile > Language: the app's own language, and EEM's language inside Eden. */
function initLanguages() {
  const app = $('#setAppLang');
  const eden = $('#setEdenLang');
  if (app) {
    app.replaceChildren();
    for (const l of LANGS) { const o = el('option', '', langName(l)); o.value = l; app.appendChild(o); }
    app.value = getLang();
    app.addEventListener('change', () => {
      try { localStorage.setItem('eem.lang', app.value); } catch (_) { /* this session only */ }
      location.reload();
    });
  }
  if (!eden) return;
  api('/api/settings').then((s) => {
    const langs = (s && Array.isArray(s.edenLangs)) ? s.edenLangs : [];
    for (const l of langs) { const o = el('option', '', langName(l)); o.value = l; eden.appendChild(o); }
    eden.value = (s && typeof s.edenLang === 'string') ? s.edenLang : '';
  }).catch(() => { /* default: follow the game */ });
  eden.addEventListener('change', () => { eden.disabled = true; saveLaunchSetting({ edenLang: eden.value }, eden); });
}

function initGameStrip() {
  const lv = $('#setLaunchVia');
  const ec = $('#setEemCopy');
  const ra = $('#setRestoreOnArmaExit');
  api('/api/settings').then((s) => {
    if (s && s.launchVia && lv) lv.value = s.launchVia;
    if (s && s.eemCopy && ec) ec.value = s.eemCopy;
    if (s && ra) ra.checked = s.restoreOnArmaExit !== false;
  }).catch(() => { /* defaults stay */ });
  if (ra) ra.addEventListener('change', () => { ra.disabled = true; saveLaunchSetting({ restoreOnArmaExit: !!ra.checked }, ra); });
  const ok = $('#btnArmaClosedOk');
  if (ok) ok.addEventListener('click', () => { state.armaClosedSeen = state.armaWatchSeq; renderArmaClosed(); });
  loadArmaWatch();
  every(loadArmaWatch, 3000);
  if (lv) lv.addEventListener('change', () => { lv.disabled = true; saveLaunchSetting({ launchVia: lv.value }, lv); });
  if (ec) ec.addEventListener('change', () => { ec.disabled = true; saveLaunchSetting({ eemCopy: ec.value }, ec); });
  const rj = $('#btnRejoinLast');
  if (rj) rj.addEventListener('click', () => { if (state.rejoin) joinRecent(state.rejoin); });
  const gm = $('#btnGetMod');
  if (gm) gm.addEventListener('click', async () => {
    let r = null;
    try { r = await post('/api/workshop/open', {}); } catch (e) { toast(t('launcher.openFailed', e.message), 'err'); return; }
    if (!r || !r.ok) toast(t('launcher.gs.getModNone'), 'err');
  });
  const inv = $('#btnHostInvite');
  if (inv) inv.addEventListener('click', async () => { await copyText(inviteText()); });
  loadGameStrip();
}

/* Light / dark: follows the system until the user picks one. theme-boot.js
   applies the saved choice before paint; this button cycles system -> light -> dark. */
const THEMES = ['system', 'light', 'dark'];
function getTheme() {
  try { const v = localStorage.getItem('eem.theme'); return v === 'light' || v === 'dark' ? v : 'system'; } catch (_) { return 'system'; }
}
function applyTheme(v) {
  if (v === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', v);
  const b = $('#btnTheme');
  if (!b) return;
  const label = t('launcher.theme.' + v);
  $('#btnThemeTxt').textContent = label;
  b.setAttribute('aria-label', t('launcher.theme.title') + ': ' + label);
  b.dataset.theme = v;
}
function initThemeToggle() {
  const b = $('#btnTheme');
  if (!b) return;
  applyTheme(getTheme());
  b.addEventListener('click', () => {
    const next = THEMES[(THEMES.indexOf(getTheme()) + 1) % THEMES.length];
    try { if (next === 'system') localStorage.removeItem('eem.theme'); else localStorage.setItem('eem.theme', next); } catch (_) { /* this session only */ }
    applyTheme(next);
  });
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
  initThemeToggle();
  initGameStrip();
  initLanguages();
  try { state.setTab = localStorage.getItem(SETTAB_KEY) || 'profile'; } catch (_) { state.setTab = 'profile'; }

  for (const tab of document.querySelectorAll('.tab')) {
    tab.addEventListener('click', () => showView(tab.dataset.view));
    tab.addEventListener('mouseenter', () => showRailTip(tab));
    tab.addEventListener('mouseleave', hideRailTip);
    tab.addEventListener('focus', () => showRailTip(tab));
    tab.addEventListener('blur', hideRailTip);
  }
  for (const nav of document.querySelectorAll('.tabs')) nav.addEventListener('keydown', tabKeys);
  for (const b of document.querySelectorAll('[data-settab]')) b.addEventListener('click', () => setSettingsTab(b.dataset.settab));

  $('#btnRefresh').addEventListener('click', (e) => busy(e.currentTarget, async () => { await loadLobbies(); toast(t('launcher.sessions.refreshed')); }));
  $('#lobbySearch').addEventListener('input', renderLobbies);
  $('#btnJoinCode').addEventListener('click', joinNow);
  $('#btnPubUse').addEventListener('click', usePublicServer);
  $('#btnPubSave').addEventListener('click', savePublicUrl);
  $('#pubUrl').addEventListener('keydown', (e) => { if (e.key === 'Enter') savePublicUrl(); });
  $('#joinPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinNow(); });
  $('#btnSrvAdmin').addEventListener('click', openAdminConsole);
  $('#btnSessAdmin').addEventListener('click', openAdminConsole);
  $('#btnSessHost').addEventListener('click', () => { showView('play'); setMode('host'); $('#hostTitle').focus(); });
  $('#btnSessCode').addEventListener('click', () => { showView('play'); setMode('join'); $('#joinCode').focus(); });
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
  $('#tokGenerate').addEventListener('click', (e) => {
    const b = e.currentTarget;
    // Replacing a token that exists asks twice, on the button (no modal).
    if (state.tokenSet) confirmClick(b, () => busy(b, generateToken)); else busy(b, generateToken);
  });
  $('#tokCopy').addEventListener('click', (e) => busy(e.currentTarget, copyToken));
  $('#tokFolder').addEventListener('click', () => post('/api/open', { target: 'admin' }).then(() => toast(t('launcher.opened', state.tokenDir || ''), 'ok')).catch((e) => toast(t('launcher.openFailed', e.message), 'err')));
  $('#btnAdminRefresh').addEventListener('click', (e) => busy(e.currentTarget, loadAdmin));
  $('#btnAdminOpen').addEventListener('click', (e) => { if (e.currentTarget.getAttribute('aria-disabled') === 'true') e.preventDefault(); });
  $('#btnSrvRefresh').addEventListener('click', (e) => busy(e.currentTarget, refreshServer));
  $('#btnSrvPower').addEventListener('click', (e) => busy(e.currentTarget, toggleServer));
  $('#btnSrvImport').addEventListener('click', pickServerImport);
  const srvCopy = $('#btnSrvCopy');
  srvCopy.addEventListener('click', copyServerAddr);
  $('#btnLogsRefresh').addEventListener('click', (e) => busy(e.currentTarget, loadLogs));
  $('#btnLogView').addEventListener('click', (e) => busy(e.currentTarget, async () => { if (state.logSel) await showLogTail(state.logSel); }));
  $('#btnOpenDataDir').addEventListener('click', () => openFolder('data'));
  $('#btnOpenRptDir').addEventListener('click', () => openFolder('rpt'));
  wireReport();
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
  initCmdline();

  // Play: pick a card (or touch one), then the one big button does its verb.
  $('#modeSolo').addEventListener('click', () => setMode('solo'));
  $('#modeHost').addEventListener('click', () => { setMode('host'); $('#hostTitle').focus(); });
  $('#modeJoin').addEventListener('click', () => { setMode('join'); $('#joinCode').focus(); });
  $('#cardJoin').addEventListener('focusin', () => { if (state.mode !== 'join') setMode('join'); });
  $('#cardHost').addEventListener('focusin', () => { if (state.mode !== 'host') setMode('host'); });
  $('#btnPlay').addEventListener('click', onPlay);
  $('#btnPlayAnyway').addEventListener('click', playAnyway);
  $('#joinCode').addEventListener('input', () => { state.recentPick = null; });
  $('#joinCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') onPlay(); });
  $('#playPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') onPlay(); });
  $('#hostTitle').addEventListener('keydown', (e) => { if (e.key === 'Enter') onPlay(); });
  $('#btnLaunchRetry').addEventListener('click', retryLaunch);
  $('#btnLaunchDismiss').addEventListener('click', dismissLaunch);
  $('#btnLaunchClose').addEventListener('click', closeEmptySession);
  $('#btnLaunchConsole').addEventListener('click', () => showView('console'));
  setMode('solo');

  $('#btnInstall').addEventListener('click', (e) => busy(e.currentTarget, doInstall));
  $('#pfModFix').addEventListener('click', (e) => busy(e.currentTarget, () => doInstall($('#playStatus'))));
  $('#pfArmaFix').addEventListener('click', () => { goSettings('game'); toggleGameFolder(true); });
  $('#btnInitData').addEventListener('click', (e) => busy(e.currentTarget, doInitData));
  $('#btnUninstall').addEventListener('click', (e) => confirmClick(e.currentTarget, () => busy(e.currentTarget, doUninstall)));
  $('#btnOpenFolder').addEventListener('click', (e) => busy(e.currentTarget, openGameFolder));
  wireNet();
  wireEdenDirect();
  wireServers();
  $('#btnGameFolder').addEventListener('click', () => toggleGameFolder(!state.gameFolderOpen));
  $('#btnShortcut').addEventListener('click', createShortcut);
  $('#btnArmaRescan').addEventListener('click', loadArmaInstalls);
  $('#btnArmaBrowse').addEventListener('click', () => toggleGameFolder(true));
  $('#btnArmaPromptLater').addEventListener('click', dismissArmaPrompt);
  $('#armaPrompt').addEventListener('cancel', dismissArmaPrompt);
  $('#btnGameFolderSave').addEventListener('click', saveGameFolder);
  $('#btnGameFolderCancel').addEventListener('click', () => toggleGameFolder(false));
  $('#gameFolderInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveGameFolder(); if (e.key === 'Escape') toggleGameFolder(false); });

  // The server and the saved list first: the ticker names the active server
  // from the first paint on, then everything else loads against it.
  Promise.all([loadNet(), loadServers(false)]).then(() => { renderFirstRun(); probeAll(); });
  loadVersions();
  loadLobbies();
  loadTerrains();
  reloadMods();
  loadInstall();
  maybeArmaPrompt();
  renderRecent();
  loadLaunch();
  every(loadLobbies, 8000, () => state.view === 'play' || state.view === 'sessions');
  every(loadVersions, 20000);
  every(loadGameStrip, 5000, () => state.view === 'play');
  every(loadLaunch, 3000, () => state.launchWatch);
  every(() => { if (state.launch) renderLaunch(); }, 5000, () => state.view === 'play');
  // A second early sample, so the latency sparkline in the strip has a line to draw
  // seconds after start instead of twenty.
  setTimeout(loadVersions, 4000);

  window.addEventListener('hashchange', applyHash);
  // Land on the view the URL names (the Eden button opens #docs, #mods, ...),
  // otherwise on Play.
  const wanted = parseHash();
  if (wanted && wanted.view === 'console' && wanted.arg) focusSession(wanted.arg, '');
  if (wanted && wanted.view === 'setup') state.setTab = SET_TABS.includes(wanted.arg) ? wanted.arg : (HASH_TAB[wanted.name] || state.setTab);
  showView(wanted ? wanted.view : 'play', { hash: !!wanted });
}

// Last statement, after every declaration above.
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
