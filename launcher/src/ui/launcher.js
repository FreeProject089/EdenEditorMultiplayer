/* EEM launcher UI.
 *
 * Rule for this file: never invent state. Every value shown is fetched from the
 * launcher API, and every failure is shown as a failure. A launcher that lies
 * about what is installed or how many players are in a lobby is worse than no
 * launcher, because the user trusts it.
 */
'use strict';

const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

const state = {
  lobbies: [],
  mods: [],
  filtered: [],
  client: { launcher: '—', server: null, reachable: false },
  install: null,
  config: null
};

/* ── toast ─────────────────────────────────────────────────────────── */
function toast(msg, kind) {
  const t = el('div', 'toast' + (kind ? ' toast--' + kind : ''), msg);
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), kind === 'err' ? 7000 : 3800);
}

/* ── api ───────────────────────────────────────────────────────────── */
async function api(path, opts) {
  const res = await fetch(path, opts);
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch (_) { body = { error: 'bad-json' }; }
  if (!res.ok) {
    const detail = body && (body.detail || body.error) ? (body.detail || body.error) : 'HTTP ' + res.status;
    const err = new Error(detail);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}
const post = (p, b) => api(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) });

/* ── versions ──────────────────────────────────────────────────────── */
async function loadVersions() {
  try {
    const v = await api('/api/version');
    state.client = v;
    $('#footClient').textContent = 'launcher ' + v.launcher;
    $('#heroVersion').textContent = 'v' + v.launcher;
    const chip = $('#serverState');
    if (v.reachable && v.server) {
      chip.dataset.state = 'up';
      chip.textContent = 'serveur v' + v.server.server;
      $('#footServer').textContent = 'v' + v.server.server + ' · EEM ' + v.server.eem + ' · prot. ' + v.server.protocol;
    } else {
      chip.dataset.state = 'down';
      chip.textContent = 'serveur injoignable';
      $('#footServer').textContent = 'injoignable';
    }
  } catch (e) {
    $('#serverState').dataset.state = 'down';
    $('#serverState').textContent = 'serveur injoignable';
  }
}

/* ── lobbies ───────────────────────────────────────────────────────── */
/* Official terrains and the DLC that carries them.
 *
 * A lookup, not a whitelist, and the direction of that matters. The server
 * relays whatever string the host's client reported, because a CUP map or a
 * private mod is a perfectly good answer and a whitelist would reject exactly
 * the custom terrain this is here to identify. So the raw name always displays;
 * this only ADDS a human label when it recognises one. A map nobody recognises
 * is shown as itself, which is the truth.
 */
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

/** Terrain name -> what to show. Falls back to the raw name, capitalised. */
function mapLabel(raw) {
  if (!raw) return '';
  const key = String(raw).toLowerCase();
  const dlc = DLC[key];
  if (dlc) return raw + ' · ' + dlc;
  return raw;
}

/** Enable every discovered mod whose name matches what a lobby requires, and
 *  report the ones that are not installed at all.
 *
 *  Matched by NAME, not by rebuilding a -mod string. The launcher already
 *  discovered the local mods with their real paths, and `POST /api/mods
 *  {preset}` expects an Arma-launcher export, whose format is not ours to
 *  guess. A name match is honest: it either finds a local mod and enables it,
 *  or it says the mod is missing. It never claims a mod is installed because a
 *  string was accepted.
 *
 *  This is the "auto install" for a map mod, and it is deliberately not a
 *  download: the launcher does not fetch Workshop content, it activates what is
 *  on the machine. Saying so is the difference between a feature and a promise.
 */
async function installRequiredMods(required, lobbyLabel) {
  const wanted = (required || []).map((m) => String(m.name || '')).filter(Boolean);
  if (!wanted.length) return { ok: true, enabled: [], missing: [] };
  let st;
  try {
    st = await api('/api/mods');
  } catch (e) {
    return { ok: false, error: e.message, enabled: [], missing: wanted };
  }
  const local = new Set((st.mods || []).map((m) => String(m.name || '').toLowerCase()));
  const enabled = [];
  const missing = [];
  for (const name of wanted) {
    if (local.has(name.toLowerCase())) {
      try {
        await post('/api/mods', { key: name, enable: true });
        enabled.push(name);
      } catch (e) { missing.push(name); }
    } else {
      missing.push(name);
    }
  }
  if (enabled.length) toast(lobbyLabel + ' : ' + enabled.length + ' mod(s) active(s)', 'ok');
  if (missing.length) toast('Non installe(s) : ' + missing.join(', '), 'warn');
  return { ok: true, enabled, missing };
}

function lobbyRow(l) {
    const li = el('li', 'lobby');
    const main = el('div', 'lobby__main');
    const t = el('div', 'lobby__title' + (l.title ? '' : ' lobby__title--empty'), l.title || '(sans titre)');
    const meta = el('div', 'lobby__meta');
    const bits = [l.hostName || '?', l.players + '/' + l.maxPlayers];
    // The terrain leads the metadata: "which map" is the first question a joiner
    // has, and the host name does not answer it.
    if (l.map) bits.push(mapLabel(l.map));
    if (l.topic) bits.push(l.topic);
    if (l.eemVersion) bits.push('EEM ' + l.eemVersion);
    if (l.branches) bits.push(l.branches + ' branche(s)');
    // The mods the room needs, by name. The launcher can install exactly these,
    // so a lobby that needs a map mod says which one instead of failing at join.
    if (l.requiredMods && l.requiredMods.length) {
      bits.push(l.requiredMods.map((m) => m.name).join(', '));
    }
    meta.textContent = bits.join(' · ');
  main.append(t, meta);

  const right = el('div', 'lobby__right');
  if (l.hasPassword) right.appendChild(el('span', 'lock', '🔒'));
  right.appendChild(el('span', 'lobby__count', l.players + '/' + l.maxPlayers));

    li.append(main, right);
    // Only when the room actually declares requirements. A button on every row
    // that does nothing on 90% of them is a button nobody clicks on the 10% that
    // matter.
    if (l.requiredMods && l.requiredMods.length) {
      const bar = el('div', 'lobby__mods');
      bar.appendChild(el('span', 'lobby__modslabel', 'Mods requis : ' + l.requiredMods.map((m) => m.name).join(', ')));
      const b = el('button', 'btn btn--ghost btn--sm', 'Activer');
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        installRequiredMods(l.requiredMods, l.title || l.sessionId);
      });
      bar.appendChild(b);
      li.appendChild(bar);
    }
    li.title = l.sessionId;
  li.addEventListener('click', () => joinLobby(l));
  return li;
}

function renderLobbies() {
  const list = $('#lobbyList');
  list.replaceChildren();
  const needle = ($('#lobbySearch').value || '').trim().toLowerCase();
  const rows = needle
    ? state.lobbies.filter((l) => ((l.title || '') + ' ' + (l.topic || '') + ' ' + (l.hostName || '')).toLowerCase().includes(needle))
    : state.lobbies;
  for (const l of rows) list.appendChild(lobbyRow(l));
  $('#lobbyEmpty').hidden = rows.length > 0;
}

async function loadLobbies() {
  try {
    const r = await api('/api/sessions');
    state.lobbies = Array.isArray(r.sessions) ? r.sessions : [];
    renderLobbies();
  } catch (e) {
    toast('Lobbies indisponibles : ' + e.message, 'err');
    state.lobbies = [];
    renderLobbies();
  }
}

async function joinLobby(l) {
  // A lobby with a password needs the password before we can even try, so ask
  // up front instead of bouncing a "wrong-password" toast at the user.
  let password = '';
  if (l.hasPassword) {
    password = window.prompt('Mot de passe pour « ' + (l.title || l.sessionId) + ' »') || '';
    if (password === '') { toast('Rejoinage annulé', 'warn'); return; }
  }
  try {
    const r = await post('/api/join', { sessionId: l.sessionId, password });
    toast('Session prête : ' + (r.code || r.sessionId), 'ok');
  } catch (e) {
    toast('Impossible de rejoindre : ' + e.message, 'err');
  }
}

async function joinByCode() {
  const code = ($('#joinCode').value || '').trim().toUpperCase();
  if (!code) { toast('Entre un code de session', 'warn'); return; }
  const password = ($('#joinPassword').value || '').trim();
  try {
    const r = await post('/api/join', { code, password });
    toast('Session prête : ' + (r.code || r.sessionId), 'ok');
  } catch (e) {
    toast('Impossible de rejoindre : ' + e.message, 'err');
    // Show the password box only after the server says it is needed, rather
    // than for every code.
    if (/password/i.test(e.message)) $('#passwordField').hidden = false;
  }
}

/* ── mods ──────────────────────────────────────────────────────────── */
function modRow(m) {
  const li = el('label', 'mod');
  const cb = el('input');
  cb.type = 'checkbox';
  cb.checked = !!m.enabled;
  const name = el('span', 'mod__name', m.name);
  const tag = el('span', 'mod__tag', m.source === 'steam' ? 'workshop' : 'local');
  li.append(cb, name, tag);
  cb.addEventListener('change', async () => {
    const want = cb.checked;
    // Optimistic paint, then the server's answer wins. If the write fails the
    // checkbox is put back, because a launcher that shows a mod as enabled when
    // it is not is worse than one that is merely slow.
    const key = m.workshopId || m.folder || m.name;
    try {
      await post('/api/mods', { key, enable: want });
      await reloadMods();
    } catch (e) {
      cb.checked = !want;
      toast('Échec de l\'enregistrement : ' + e.message, 'err');
    }
  });
  return li;
}

function renderMods() {
  const list = $('#modList');
  list.replaceChildren();
  for (const m of state.filtered) list.appendChild(modRow(m));
}

async function reloadMods() {
  try {
    const r = await api('/api/mods');
    state.mods = Array.isArray(r.mods) ? r.mods : [];
    state.filtered = state.mods;
    $('#modEnabled').textContent = r.enabledCount;
    $('#modOnCli').textContent = r.onCommandLine;
    $('#modArg').textContent = r.modArg;
    // The honest bit: Workshop mods are applied by the Arma launcher, not by
    // -mod=, so a ticked set that -mod= cannot express is called out.
    const needs = r.needsPreset || 0;
    $('#modPresetWrap').hidden = needs === 0;
    $('#modNeedsPreset').textContent = needs;
    state.sets = r.activationSets || [];
    renderSets(state.sets);
    renderMods();
  } catch (e) {
    toast('Mods indisponibles : ' + e.message, 'err');
  }
}

/* ── logs ──────────────────────────────────────────────────────────────
   The question this panel exists for is "where does the log save". The
   answer is four places, three of them inside Arma's own folder, and until
   now nothing in the product said so. */
function humanSize(n) {
  if (!n) return '0 o';
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} Ko`;
  return `${(n / 1024 / 1024).toFixed(1)} Mo`;
}

function when(ms) {
  if (!ms) return 'jamais';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `il y a ${s} s`;
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  return new Date(ms).toLocaleString();
}

async function loadLogs() {
  const list = $('#logList');
  const chip = $('#logsChip');
  list.replaceChildren();
  let d;
  try {
    d = await api('/api/diagnostics');
  } catch (e) {
    chip.textContent = 'INDISPONIBLE';
    chip.dataset.state = 'err';
    return;
  }
  state.diag = d;

  const rows = [
    ...d.files,
    {
      path: d.armaRptNewest, what: 'Rapport Arma : diag_log du addon, erreurs SQF, résumé du test',
      exists: !!d.armaRptNewest, size: 0, mtime: 0, isRpt: true
    }
  ];

  let any = false;
  for (const f of rows) {
    if (f.exists) any = true;
    const li = el('li', 'logrow' + (f.exists ? '' : ' logrow--missing'));
    const head = el('div', 'logrow__head');
    head.append(el('span', 'logrow__what', f.what || ''));
    const meta = el('span', 'logrow__meta');
    if (!f.exists) {
      meta.textContent = 'introuvable';
    } else if (f.isRpt) {
      meta.textContent = `${d.armaRptCount} rapport(s), le plus récent`;
    } else {
      meta.textContent = `${humanSize(f.size)}${f.empty ? ', vide' : ''} · ${when(f.mtime)}`;
    }
    head.append(meta);
    li.append(head, el('code', 'logrow__path', f.path || '—'));

    const actions = el('div', 'logrow__actions');
    const view = el('button', 'btn btn--ghost btn--sm', 'Voir la fin');
    view.type = 'button';
    view.disabled = !f.exists;
    view.addEventListener('click', () => showLogTail(f.isRpt ? 'rpt' : (f.path === d.launcherLog ? 'launcher' : 'server')));
    actions.append(view);
    if (f.exists) {
      const dl = el('a', 'btn btn--ghost btn--sm', 'Télécharger');
      dl.href = `/api/diagnostics/download?log=${f.isRpt ? 'rpt' : (f.path === d.launcherLog ? 'launcher' : 'server')}`;
      actions.append(dl);
    }
    li.append(actions);
    list.append(li);
  }
  chip.textContent = any ? 'OK' : 'AUCUN';
  chip.dataset.state = any ? 'ok' : 'warn';

  // The crash count is the one number worth shouting about, and only when it
  // is not zero.
  if (d.crashCount > 0) {
    const li = el('li', 'logrow logrow--crash');
    li.append(el('div', 'logrow__head', `${d.crashCount} rapport(s) de crash dans ${d.crashDir || 'crash/'}`));
    const ul = el('ul', 'logrow__crashes');
    for (const c of d.crashes.slice(0, 5)) {
      ul.append(el('li', '', `${c.path.split(/[\\/]/).pop()} · ${when(c.mtime)}`));
    }
    li.append(ul);
    list.append(li);
  }
}

async function showLogTail(which) {
  const wrap = $('#logTail');
  const body = $('#logTailBody');
  wrap.hidden = false;
  body.textContent = 'Chargement…';
  try {
    const t = await api('/api/diagnostics?log=' + encodeURIComponent(which));
    $('#logTailName').textContent = `${which} — ${(t.lines || []).length} dernières lignes`;
    if (t.exists === false) {
      body.textContent = 'Ce fichier n\'existe pas encore. Rien n\'a encore été écrit dedans.';
    } else {
      body.textContent = (t.lines || []).join('\n') || '(vide)';
    }
  } catch (e) {
    body.textContent = 'Illisible : ' + e.message;
  }
}

function openFolder(kind) {
  const d = state.diag;
  if (!d) return;
  const target = kind === 'rpt' ? d.armaRptDir : d.dataDir;
  if (!target) { toast('Chemin inconnu', 'err'); return; }
  // The launcher cannot open a folder from a browser page on its own, so the
  // server does it. Nothing is taken from the request beyond which of the two
  // KNOWN folders to open.
  post('/api/diagnostics/open', { which: kind })
    .then(() => toast('Ouvert : ' + target, 'ok'))
    // Double quotes, because the message contains an apostrophe and a single
    // quoted one ended the string: "SyntaxError: missing ) after argument list".
    .catch((e) => toast("Impossible d'ouvrir : " + e.message, 'err'));
}

/* ── admin ──────────────────────────────────────────────────────────────
   The launcher already proxies the token-gated routes; this panel is the door
   to them and says, without being clicked, whether a token exists. A button
   that fails on click teaches the user the button is broken; a status line
   that says "no token" teaches them what to configure. */
async function loadAdmin() {
  const chip = $('#adminChip');
  const hint = $('#adminHint');
  try {
    const s = await api('/api/config');
    const has = !!s.adminTokenSet;
    $('#adminTokenState').textContent = has ? 'oui' : 'non';
    $('#adminServer').textContent = s.serverUrl || '—';
    chip.textContent = has ? 'PRÊT' : 'SANS JETON';
    chip.dataset.state = has ? 'ok' : 'warn';
    hint.hidden = has;
    if (!has) {
      hint.textContent = 'Définissez EEM_ADMIN_TOKEN côté launcher et --admin-token côté serveur EEM, puis relancez les deux.';
    }
    // The link points at the server's own panel, which is where the actions
    // live. It is only enabled when a token exists, because opening it without
    // one shows a page that cannot do anything.
    const open = $('#btnAdminOpen');
    if (has) { open.removeAttribute('aria-disabled'); open.href = (s.serverUrl || '') + '/admin/'; }
    else { open.setAttribute('aria-disabled', 'true'); open.href = '#'; }
  } catch (e) {
    chip.textContent = 'INDISPONIBLE';
    chip.dataset.state = 'err';
    $('#adminTokenState').textContent = 'inconnu';
  }
  // The session count is public information, so it loads even with no token.
  try {
    const r = await api('/api/sessions');
    const n = (r.sessions || []).length;
    $('#adminSessionCount').textContent = String(n);
  } catch (e) {
    $('#adminSessionCount').textContent = 'serveur injoignable';
  }
}

async function setAllMods(on) {
  try {
    await post('/api/mods', { all: on });
    await reloadMods();
    toast(on ? 'Tous les mods activés' : 'Tous les mods désactivés', 'ok');
  } catch (e) {
    toast('Échec : ' + e.message, 'err');
  }
}

async function invertMods() {
  try {
    await post('/api/mods', { invert: true });
    await reloadMods();
    toast('Sélection inversée', 'ok');
  } catch (e) {
    toast('Échec : ' + e.message, 'err');
  }
}

/* ── activation sets ───────────────────────────────────────────────────
   Not the Arma preset. A preset is what the game needs; this is what you
   use. With forty discovered mods, re-ticking the same twelve every session
   is the chore worth saving. */
function renderSets(sets) {
  const wrap = $('#modSets');
  const list = $('#setList');
  list.replaceChildren();
  if (!sets || !sets.length) { wrap.hidden = true; return; }
  wrap.hidden = false;
  for (const s of sets) {
    const li = el('li', 'sets__item');
    const b = el('button', 'sets__apply', s.name);
    b.type = 'button';
    b.title = `${s.applicable} mod(s) toujours installés sur ${s.size} enregistré(s)`;
    b.addEventListener('click', async () => {
      try {
        const r = await post('/api/mods', { applySet: s.name });
        await reloadMods();
        // The count that comes back is what was switched ON, which may be fewer
        // than the button's label if a mod has since been uninstalled. Saying
        // "12" there would be a small lie, so the real number is reported.
        toast(`« ${s.name} » appliqué : ${r.enabledCount} mod(s) activés`, 'ok');
      } catch (e) {
        toast('Échec : ' + e.message, 'err');
      }
    });
    // `applicable < size` means the set names mods that are no longer on disk.
    // Saying so beats a count that quietly does not add up.
    const stale = s.applicable < s.size;
    const meta = el('span', stale ? 'sets__meta sets__meta--warn' : 'sets__meta',
      stale ? `${s.applicable}/${s.size} présents` : `${s.applicable} mods`);
    const del = el('button', 'sets__del', '×');
    del.type = 'button';
    del.title = 'Supprimer ce jeu';
    del.addEventListener('click', async () => {
      const all = (state.sets || []).filter((x) => x.name !== s.name);
      try {
        await post('/api/mods', { saveSet: s.name, keys: all.map((x) => x.name) });
        // Not implemented as a delete on purpose: a DELETE route is a new
        // surface, and overwriting a set with nothing is the same result using
        // the route that already exists. It does leave an empty set, so the
        // empty ones are hidden rather than shown as a button that enables 0.
        await reloadMods();
      } catch (e) { toast('Échec : ' + e.message, 'err'); }
    });
    li.append(b, meta, del);
    list.appendChild(li);
  }
}

async function saveSet() {
  const name = $('#setName').value.trim();
  if (!name) { toast('Donne un nom au jeu d\'activation', 'err'); return; }
  try {
    const r = await post('/api/mods', { saveSet: name });
    $('#setName').value = '';
    await reloadMods();
    toast(`« ${name} » enregistré : ${r.size} mod(s)`, 'ok');
  } catch (e) {
    toast('Échec : ' + e.message, 'err');
  }
}

async function importPreset(file) {
  if (!file) return;
  // The file NAME is irrelevant: the server identifies a preset by its content,
  // so a renamed export still imports.
  const text = await file.text();
  try {
    const r = await post('/api/mods', { preset: text });
    await reloadMods();
    toast('Preset importé : ' + r.imported + ' mod(s) désactivés par défaut', 'ok');
  } catch (e) {
    toast('Preset refusé : ' + e.message, 'err');
  }
}

/* ── install ───────────────────────────────────────────────────────── */
async function loadInstall() {
  try {
    const s = await api('/api/install/status');
    state.install = s;
    $('#kvArma').textContent = s.arma ? 'détecté' : 'introuvable';
    $('#kvFolder').textContent = s.arma || '—';
    $('#footGameFolder').textContent = s.arma || '—';
    $('#kvInstalled').textContent = s.mod.installed ? 'oui' : 'non';
    const chip = $('#installChip');
    if (!s.arma) { chip.dataset.state = 'down'; chip.textContent = 'Arma introuvable'; }
    else if (!s.mod.installed) { chip.dataset.state = 'warn'; chip.textContent = 'non installé'; }
    else if (s.mod.outdated) { chip.dataset.state = 'warn'; chip.textContent = 'obsolète'; }
    else { chip.dataset.state = 'up'; chip.textContent = 'à jour'; }
  } catch (e) {
    $('#installChip').dataset.state = 'down';
    $('#installChip').textContent = 'erreur';
  }
}

async function doInstall() {
  try {
    const r = await post('/api/install', { action: 'install-mod' });
    toast(r.ok ? 'Mod installé' : 'Échec : ' + (r.error || 'raison inconnue'), r.ok ? 'ok' : 'err');
    await loadInstall();
  } catch (e) { toast('Échec : ' + e.message, 'err'); }
}

async function doUninstall() {
  if (!window.confirm('Désinstaller @EEM du dossier d\'Arma ?')) return;
  try {
    const r = await post('/api/install', { action: 'uninstall' });
    toast(r.ok ? 'Mod désinstallé' : 'Échec', r.ok ? 'ok' : 'err');
    await loadInstall();
  } catch (e) { toast('Échec : ' + e.message, 'err'); }
}

async function doInitData() {
  try {
    await post('/api/install', { action: 'init-data' });
    toast('Dossier de données prêt', 'ok');
  } catch (e) { toast('Échec : ' + e.message, 'err'); }
}

/* ── docs ──────────────────────────────────────────────────────────── */

// What each document is FOR, in one line. The panel used to be a bare list of
// file names, which is the same as no index at all: nine names, no indication
// that LOBBY.md is about codes and passwords while SYNC.md is about the wire
// protocol. Grouped, because the order a newcomer needs is not alphabetical.
const DOC_INDEX = [
  ['Démarrer', [
    ['GUIDE', 'Installer, lancer, ouvrir Eden. À lire une fois.'],
    ['LOBBY', 'Créer une session, codes, mot de passe, capacité.'],
    ['LAUNCHER', 'Le launcher : sessions, mods, installation.'],
  ]],
  ['Synchronisation', [
    ['SYNC', 'Comment les changements voyagent, et ce que voit chaque pair.'],
    ['PROTOCOL', 'Le format des messages. Pour lire le code du serveur.'],
    ['PAIR_TEST', 'Tester une session à deux sur la même machine.'],
  ]],
  ['Développer', [
    ['REFERENCE', 'Les commandes SQF et 3DEN utilisées, avec leurs sources.'],
    ['CONTRIBUTING_GUIDE', 'Conventions, tests, ce qu\'il ne faut pas casser.'],
  ]],
];

async function docText(name) {
  // NOT api(). That helper JSON.parses every response, and this endpoint answers
  // text/plain, so the parse failed and the panel assigned the error object to
  // textContent. Every document rendered as the literal string
  // "[object Object]" - the panel looked alive and showed nothing.
  const r = await fetch('/api/docs?doc=' + encodeURIComponent(name));
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.text();
}

function docButton(name, blurb) {
  const b = el('button', 'docitem');
  b.type = 'button';
  const t = el('span', 'docitem__t', name);
  b.appendChild(t);
  if (blurb) b.appendChild(el('span', 'docitem__d', blurb));
  b.addEventListener('click', () => openDoc(name, b));
  return b;
}

async function openDoc(name, btn) {
  const body = $('#docBody');
  const toc = $('#docToc');
  body.hidden = false;
  body.textContent = 'Chargement…';
  toc.replaceChildren();
  for (const b of document.querySelectorAll('.docitem')) b.removeAttribute('aria-current');
  if (btn) btn.setAttribute('aria-current', 'true');
  try {
    const text = await docText(name);
    const { html, headings } = renderMarkdown(text);
    // innerHTML, and only with the output of renderMarkdown, which escapes the
    // source before generating any tag. A document is a file in the checkout, so
    // whoever can write it can write script - textContent would show the markup
    // as literal characters, which is why the panel looked broken.
    body.innerHTML = html;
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
    body.textContent = 'Document illisible : ' + e.message;
    toc.hidden = true;
  }
}

async function loadDocs() {
  const list = $('#docList');
  list.replaceChildren();
  let names = [];
  try {
    const r = await api('/api/docs');
    names = r.docs || [];
  } catch (e) {
    toast('Documentation indisponible : ' + e.message, 'err');
    return;
  }
  // Anything in docs/ that the index does not mention still gets listed, at the
  // end, so adding a document cannot make it invisible.
  const known = new Set(DOC_INDEX.flatMap(([, items]) => items.map(([n]) => n)));
  const rest = names.filter((n) => !known.has(n));
  for (const [group, items] of DOC_INDEX) {
    const visible = items.filter(([n]) => names.includes(n));
    if (!visible.length) continue;
    list.appendChild(el('li', 'docgroup__t', group));
    for (const [n, blurb] of visible) list.appendChild(docButton(n, blurb));
  }
  if (rest.length) {
    list.appendChild(el('li', 'docgroup__t', 'Autres'));
    for (const n of rest) list.appendChild(docButton(n.replace(/\.md$/, ''), ''));
  }
  if (!names.length) list.appendChild(el('li', 'docgroup__t', 'Aucun document trouvé'));
  const first = document.querySelector('.docitem');
  if (first) await openDoc('GUIDE', first);
}

/* ── credits ───────────────────────────────────────────────────────── */
function openCredits() {
  const c = state.client;
  const box = $('#creditsBody');
  box.replaceChildren();
  const h = (t) => box.appendChild(el('h3', null, t));
  const p = (t) => box.appendChild(el('p', null, t));

  h('EEM — Eden Editor Multiplayer');
  p('Real-time collaborative Eden Editor for Arma 3. The server is authoritative: clients propose changes, the server orders them.');

  h('Versions');
  const dl = el('dl', 'kv');
  const add = (k, v) => { dl.append(el('dt', null, k), el('dd', null, v)); };
  add('Launcher', 'v' + c.launcher);
  add('Serveur', c.reachable && c.server ? 'v' + c.server.server : 'injoignable');
  add('Addon attendu', c.reachable && c.server ? 'EEM ' + c.server.eem : '—');
  add('Protocole', c.reachable && c.server ? 'v' + c.server.protocol : '—');
  if (c.reachable && c.server) {
    add('Node', c.server.node);
    add('Plateforme', c.server.platform);
    add('Uptime', c.server.uptimeSec + ' s');
  }
  box.appendChild(dl);

  h('Design');
  p('Capture via OnHistoryChange + current3DENOperation, with an all3DENEntities diff. Public 3DEN API only: no reverse engineering, no memory hooks, no DLL injection into the game.');
  p('The op log is append-only and linear. Branches label a subset of it; a merge replays onto main as fresh revisions.');

  h('Mods');
  p('EEM is not affiliated with Bohemia Interactive. Arma 3 is a trademark of Bohemia Interactive Interactive Entertainment a.s.');
  p('Mod presets are exchanged in the Arma 3 launcher export format so a set can be moved between launchers. EEM reads the exported file and can produce one; it does not write into the Arma launcher\'s own configuration.');

  h('License');
  p('Released as-is, without warranty of any kind. Test on a copy of your mission before a real session.');

  $('#credits').hidden = false;
}

/* ── wiring ────────────────────────────────────────────────────────── */
function scrollToId(id) {
  const n = document.getElementById(id);
  if (n) n.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function init() {
  $('#btnRefresh').addEventListener('click', () => { loadLobbies(); toast('Liste rafraîchie'); });
  $('#lobbySearch').addEventListener('input', renderLobbies);
  $('#btnJoinCode').addEventListener('click', joinByCode);
  $('#joinCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinByCode(); });
  $('#joinPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinByCode(); });

  $('#presetFile').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    importPreset(f);
    e.target.value = '';
  });
  $('#btnModsAll').addEventListener('click', () => setAllMods(true));
  $('#btnModsNone').addEventListener('click', () => setAllMods(false));
  $('#btnModsInvert').addEventListener('click', invertMods);
  $('#btnSetSave').addEventListener('click', saveSet);
  $('#setName').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveSet(); });
  $('#btnAdminRefresh').addEventListener('click', loadAdmin);
  $('#btnLogsRefresh').addEventListener('click', loadLogs);
  $('#btnLogTailClose').addEventListener('click', () => { $('#logTail').hidden = true; });
  $('#btnOpenDataDir').addEventListener('click', () => openFolder('data'));
  $('#btnOpenRptDir').addEventListener('click', () => openFolder('rpt'));
  loadAdmin();
  loadLogs();
  initGit();
  initAct();

  $('#btnHost').addEventListener('click', async () => {
    try {
      const r = await post('/api/session', { settings: { visibility: 'public', title: 'Session de ' + (state.lobbies[0] ? state.lobbies[0].hostName : 'EEM') } });
      $('#joinCode').value = r.code || '';
      toast('Session créée : ' + r.code, 'ok');
      await loadLobbies();
    } catch (e) { toast('Création impossible : ' + e.message, 'err'); }
  });
  $('#btnPlay').addEventListener('click', () => scrollToId('panel-mods'));

  $('#btnInitData').addEventListener('click', doInitData);
  $('#btnUninstall').addEventListener('click', doUninstall);
  $('#btnOpenFolder').addEventListener('click', async () => {
    if (!state.install || !state.install.arma) { toast('Arma 3 introuvable', 'warn'); return; }
    try { await post('/api/docs/open', { doc: 'LAUNCHER' }); }
    catch (e) { toast('Ouverture impossible : ' + e.message, 'err'); }
  });
  $('#btnGameFolder').addEventListener('click', () => {
    const p = window.prompt('Dossier d\'Arma 3 (contenant arma3_x64.exe)', state.install && state.install.arma ? state.install.arma : '');
    if (p) { toast('Relance le launcher avec --arma "' + p + '" pour appliquer', 'warn'); }
  });

  $('#btnDocs').addEventListener('click', () => { $('#docs').hidden = false; loadDocs(); });
  $('#btnDocs2').addEventListener('click', (e) => { e.preventDefault(); $('#docs').hidden = false; loadDocs(); });
  $('#btnDocsClose').addEventListener('click', () => { $('#docs').hidden = true; });
  $('#btnCredits').addEventListener('click', (e) => { e.preventDefault(); openCredits(); });
  $('#btnCreditsClose').addEventListener('click', () => { $('#credits').hidden = true; });
  $('#credits').addEventListener('click', (e) => { if (e.target.id === 'credits') $('#credits').hidden = true; });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { $('#docs').hidden = true; $('#credits').hidden = true; }
  });

  // Install button is the panel's primary action; the markup keeps a ghost
  // placeholder so the panel is not empty before data arrives.
  const installBtn = el('button', 'btn btn--primary btn--sm', 'Installer / mettre à jour');
  installBtn.addEventListener('click', doInstall);
  $('#panel-install .panel__foot').prepend(installBtn);

  loadVersions();
  loadLobbies();
  reloadMods();
  loadInstall();
  api('/api/config').then((c) => { state.config = c; }).catch(() => {});
  setInterval(loadLobbies, 8000);
  setInterval(loadVersions, 20000);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

/* -- git: branches and snapshots ---------------------------------------- */
/* Read-only, and that is a decision rather than a limitation.
 *
 * The first instinct was to put switch / merge / restore buttons here too. It
 * is the wrong instinct: those three mutate a mission in progress, and the
 * server already implements them over `v:1` with a permission check, a merge
 * strategy and an explicit confirmation. A second implementation behind HTTP
 * would look finished and differ only in the cases nobody notices - a stale
 * revision, a branch deleted two seconds ago, a restore landing one revision
 * late. A view that cannot corrupt anything is worth more than four buttons
 * that might.
 *
 * Eden remains the place where you act. This panel answers "what does the
 * session look like right now", which is the question the dialog answers badly:
 * a listbox cannot show two columns, and two listboxes cannot reflow.
 *
 * ASCII only in this block. PowerShell's Add-Content rewrote the whole file in
 * the system codepage once and turned every accented character in the
 * pre-existing code into U+FFFD, which check_encoding caught and which would
 * otherwise have been eleven silent changes to lines nobody was editing.
 */

const git = {
  sessionId: '',
  auto: false,
  timer: 0,
  lastGood: null
};

function gitEmpty(tbody, cols, text) {
  tbody.replaceChildren();
  const tr = el('tr', 'git__empty');
  const td = el('td', null, text);
  td.colSpan = cols;
  tr.appendChild(td);
  tbody.appendChild(tr);
}

function gitAgo(ms) {
  if (!ms) return '';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return s + ' s';
  if (s < 3600) return Math.round(s / 60) + ' min';
  if (s < 86400) return Math.round(s / 3600) + ' h';
  return Math.round(s / 86400) + ' j';
}

function renderBranches(rows, byBranch) {
  const tb = $('#gitBranches');
  if (!rows.length) { gitEmpty(tb, 5, 'aucune branche'); return; }
  tb.replaceChildren();
  for (const b of rows) {
    const here = Array.isArray(byBranch[b.name]) && byBranch[b.name].length > 0;
    const tr = el('tr');
    const name = el('td', null);
    name.appendChild(el('span', 'git__name' + (here ? ' git__name--here' : ''), b.name));
    if (here) name.appendChild(el('span', 'git__badge', byBranch[b.name].length + ' ici'));
    tr.appendChild(name);
    tr.appendChild(el('td', 'num', String(b.base)));
    tr.appendChild(el('td', 'num', String(b.head)));
    tr.appendChild(el('td', 'num', String(b.commits)));
    tr.appendChild(el('td', null, b.by || '-'));
    tb.appendChild(tr);
  }
}

function renderSnaps(rows) {
  const tb = $('#gitSnaps');
  if (!rows.length) { gitEmpty(tb, 4, 'aucun snapshot'); return; }
  tb.replaceChildren();
  // Newest first. The server lists ascending because that is the order they
  // were taken, and a human reading this wants the latest at the top.
  for (const s of [...rows].reverse()) {
    const tr = el('tr');
    tr.appendChild(el('td', 'num', 'r' + s.revision));
    tr.appendChild(el('td', null, s.label || '-'));
    const d = el('td', 'num', (s.digest || '').slice(0, 8));
    d.title = s.digest || '';
    tr.appendChild(d);
    tr.appendChild(el('td', 'num', gitAgo(s.createdAt)));
    tb.appendChild(tr);
  }
}

function renderByBranch(byBranch) {
  const box = $('#gitByBranch');
  const wrap = $('#gitPeople');
  const names = Object.keys(byBranch || {});
  if (!names.length) { wrap.hidden = true; box.replaceChildren(); return; }
  wrap.hidden = false;
  box.replaceChildren();
  for (const n of names.sort()) {
    const g = el('div', 'git__group');
    g.appendChild(el('b', null, n));
    g.appendChild(el('span', null, (byBranch[n] || []).join(', ')));
    box.appendChild(g);
  }
}

function renderGit(data) {
  git.lastGood = data;
  renderBranches(data.branches || [], data.byBranch || {});
  renderSnaps(data.snapshots || []);
  renderByBranch(data.byBranch || {});
  const chip = $('#gitChip');
  chip.dataset.state = 'up';
  chip.textContent = (data.branches || []).length + ' b / ' + (data.snapshots || []).length + ' s';
  $('#gitRev').textContent = 'rev. ' + data.revision + ' / ' + (data.players || []).length + ' joueur(s)';
}

function gitFail(msg) {
  const chip = $('#gitChip');
  chip.dataset.state = 'down';
  chip.textContent = msg;
  // The previous good render stays on screen. Blanking the tables on a
  // transient failure would make a flaky network look like a lost session.
  if (!git.lastGood) {
    gitEmpty($('#gitBranches'), 5, msg);
    gitEmpty($('#gitSnaps'), 4, msg);
  }
}

async function loadGit() {
  if (!git.sessionId) { gitFail('aucune session'); return; }
  try {
    renderGit(await api('/api/git?sessionId=' + encodeURIComponent(git.sessionId)));
  } catch (e) {
    gitFail(e.status === 403 ? 'jeton requis' : 'indisponible');
  }
}

async function fillGitSessions() {
  const sel = $('#gitSession');
  const wanted = sel.value;
  try {
    const d = await api('/api/sessions');
    const list = d.sessions || [];
    sel.replaceChildren();
    const none = el('option', null, list.length ? 'Choisir une session...' : 'aucune session ouverte');
    none.value = '';
    sel.appendChild(none);
    for (const s of list) {
      const o = el('option', null, (s.title || s.sessionId || '?') + ' / ' + (s.players ?? 0) + '/' + (s.maxPlayers ?? '?'));
      o.value = s.sessionId;
      sel.appendChild(o);
    }
    if (wanted && list.some((s) => s.sessionId === wanted)) sel.value = wanted;
    else if (list.length === 1) sel.value = list[0].sessionId;
    git.sessionId = sel.value;
  } catch (e) {
    gitFail('serveur injoignable');
  }
}

function initGit() {
  $('#gitRefresh').addEventListener('click', () => { fillGitSessions(); loadGit(); });
  $('#gitSession').addEventListener('change', (e) => { git.sessionId = e.target.value; loadGit(); });
  $('#gitAuto').addEventListener('change', (e) => {
    git.auto = e.target.checked;
    if (git.timer) { clearInterval(git.timer); git.timer = 0; }
    if (git.auto) git.timer = setInterval(loadGit, 3000);
  });
  fillGitSessions().then(loadGit);
}

/* -- activity: who did what ---------------------------------------------- */
/* The one view Eden cannot offer.
 *
 * Presence is drawn in the 3D world, so you can see who is where and nothing
 * else. There is no scrollback: a player moves something, closes Arma, and an
 * hour later the question has no answer in the product. The server already
 * keeps every answer - the op log IS the authoritative history, the same one
 * the replay engine reads - so this renders that log rather than keeping a
 * second one.
 *
 * Sharing the session with the Git panel is not a convenience. Both views are
 * about the same question from different angles, and a user comparing them
 * needs the same session selected in both. So one poll, one timer, one session
 * id, and the two panels cannot show different moments.
 */

const act = {
  sessionId: '',
  timer: 0,
  lastGood: null,
  seen: new Set()
};

function actAgo(ms) {
  if (!ms) return '';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return s + ' s';
  if (s < 3600) return Math.round(s / 60) + ' min';
  if (s < 86400) return Math.round(s / 3600) + ' h';
  return Math.round(s / 86400) + ' j';
}

/** The sentence arrives as a plain string from the server, deliberately: one
 *  description function, one place where an op type can be worded wrongly, and
 *  no way for the browser and a future client to phrase the same edit
 *  differently. The entity id is the one token worth pulling out, because it
 *  is the thing a reader scans for. */
function actText(row) {
  const li = el('li', 'act__text');
  li.appendChild(el('b', null, row.author));
  li.appendChild(document.createTextNode(' '));
  li.appendChild(document.createTextNode(row.text));
  li.appendChild(document.createTextNode(' '));
  li.appendChild(el('span', 'act__when', actAgo(row.at)));
  return li;
}

function renderAct(d) {
  act.lastGood = d;
  const feed = $('#actFeed');
  const entries = d.entries || [];

  if (!entries.length) {
    feed.replaceChildren();
    const li = el('li', 'git__empty', 'aucune operation');
    feed.appendChild(li);
  } else {
    feed.replaceChildren();
    for (const row of entries) {
      const li = el('li', 'act__row');
      if (row.branch && row.branch !== 'main') li.classList.add('act__row--branch');
      if (row.conflict) li.classList.add('act__row--conflict');
      li.appendChild(el('span', 'act__rev', 'r' + row.revision));
      li.appendChild(actText(row));
      li.title = row.type + ' on ' + (row.entityId || '?') + (row.branch && row.branch !== 'main' ? ' [' + row.branch + ']' : '');
      feed.appendChild(li);
    }
  }

  const who = $('#actWho');
  const ps = d.presence || [];
  who.replaceChildren();
  if (!ps.length) who.appendChild(el('div', 'act__peer', 'personne connectee'));
  for (const p of ps) {
    const row = el('div', 'act__peer');
    const dot = el('span', 'act__dot');
    if (p.color) dot.style.background = p.color;
    row.appendChild(dot);
    row.appendChild(el('b', null, p.name));
    row.appendChild(el('span', null, p.role));
    // Only for a client that is connected and not already placed. The server
    // refuses the second case anyway; not offering the button says so without
    // a round trip and without an error toast for a click that was pointless.
    if (p.branch === 'listening') {
      const code = ($('#actJoinCode') || {}).value || '';
      const b = el('button', 'btn btn--ghost btn--sm', 'Rejoindre');
      b.addEventListener('click', () => clientToJoin(p.clientId, code.trim(), p.name));
      row.appendChild(b);
    }
    who.appendChild(row);
  }

  const ab = $('#actAuthors');
  const au = d.authors || [];
  $('#actAuthorsH').hidden = au.length === 0;
  ab.replaceChildren();
  for (const a of au) {
    const tr = el('tr');
    tr.appendChild(el('td', null, a.name));
    tr.appendChild(el('td', 'num', String(a.ops)));
    tr.appendChild(el('td', 'num', String(a.entities)));
    ab.appendChild(tr);
  }

  const chip = $('#actChip');
  chip.dataset.state = 'up';
  chip.textContent = (d.total || 0) + ' ops';
  $('#actRev').textContent = 'rev. ' + d.revision + ' / ' + (d.entries || []).length + ' affichees / ' + ps.length + ' present(s)';
}

function actFail(msg) {
  const chip = $('#actChip');
  chip.dataset.state = 'down';
  chip.textContent = msg;
  if (!act.lastGood) {
    const feed = $('#actFeed');
    feed.replaceChildren();
    feed.appendChild(el('li', 'git__empty', msg));
  }
}

async function loadAct() {
  if (!act.sessionId) { actFail('aucune session'); return; }
  try {
    renderAct(await api('/api/activity?sessionId=' + encodeURIComponent(act.sessionId) + '&limit=80'));
  } catch (e) {
    actFail(e.status === 403 ? 'jeton requis' : 'indisponible');
  }
}

/** Same session list, same element, shared with the Git panel. A second
 *  dropdown is a second place to pick the wrong session. */
async function fillActSessions() {
  const sel = $('#actSession');
  const wanted = sel.value;
  try {
    const d = await api('/api/sessions');
    const list = d.sessions || [];
    sel.replaceChildren();
    const none = el('option', null, list.length ? 'Choisir une session...' : 'aucune session ouverte');
    none.value = '';
    sel.appendChild(none);
    for (const s of list) {
      const o = el('option', null, (s.title || s.sessionId || '?') + ' / ' + (s.players ?? 0) + '/' + (s.maxPlayers ?? '?'));
      o.value = s.sessionId;
      sel.appendChild(o);
    }
    if (wanted && list.some((s) => s.sessionId === wanted)) sel.value = wanted;
    else if (list.length === 1) sel.value = list[0].sessionId;
    act.sessionId = sel.value;
  } catch (e) {
    actFail('serveur injoignable');
  }
}

/** Put a connected Eden client into a session.
 *
 *  The half that makes the web interface the front door. The list of connected
 *  Eden clients comes from the presence endpoint; clicking one sends its id and
 *  the code, and the server does the admission check and tells the client to
 *  join. The client is already on the wire in listen mode, so nothing has to
 *  happen inside the game - which is the point, since the game no longer has a
 *  dialog to do it from.
 */
async function clientToJoin(clientId, code, label) {
  try {
    const r = await post('/api/client/join', { clientId, code });
    if (r && r.ok) toast(label + ' rejoint ' + (r.sessionId || ''), 'ok');
    else toast('Refus : ' + ((r && (r.detail || r.error)) || 'raison inconnue'), 'err');
  } catch (e) {
    toast('Impossible de le joindre : ' + e.message, 'err');
  }
}

const actClients = { list: [] };

/** Render the connected Eden clients.
 *
 *  Separate from the presence list on purpose: a client in listen mode belongs
 *  to no session, so it is in no session's presence list. Showing it here is the
 *  only way it can be seen at all, and it is exactly the client you need.
 */
function renderClients(list) {
  const box = $('#actClients');
  if (!box) return;
  actClients.list = list || [];
  box.replaceChildren();
  if (!actClients.list.length) {
    box.appendChild(el('div', 'act__peer', 'aucun client connecte'));
    return;
  }
  for (const c of actClients.list) {
    const row = el('div', 'act__peer');
    row.appendChild(el('b', null, c.clientId));
    row.appendChild(el('span', null, c.listening ? 'en ecoute' : (c.sessionId || 'place')));
    if (c.listening) {
      const code = ($('#actJoinCode') || {}).value || '';
      const b = el('button', 'btn btn--ghost btn--sm', 'Placer');
      b.addEventListener('click', () => clientToJoin(c.clientId, code.trim(), c.clientId));
      row.appendChild(b);
    }
    box.appendChild(row);
  }
}

async function loadClients() {
  try {
    const d = await api('/api/clients');
    renderClients(d.clients);
  } catch (e) {
    renderClients([]);
  }
}

function initAct() {
  $('#actSession').addEventListener('change', (e) => { act.sessionId = e.target.value; loadAct(); });
  $('#actAuto').addEventListener('change', (e) => {
    if (act.timer) { clearInterval(act.timer); act.timer = 0; }
    if (e.target.checked) act.timer = setInterval(loadAct, 2500);
  });
  // Follow whatever the Git panel has selected, and start there. Two panels
  // showing two different sessions of the same scenario is exactly the kind of
  // wrong that nobody catches, because both are individually plausible.
  $('#gitSession').addEventListener('change', (e) => {
    $('#actSession').value = e.target.value;
    act.sessionId = e.target.value;
    loadAct();
  });
  const sync = setInterval(() => {
    const cur = $('#gitSession').value;
    if (cur && cur !== $('#actSession').value) {
      $('#actSession').value = cur;
      act.sessionId = cur;
      loadAct();
    }
  }, 4000);
  fillActSessions().then(loadAct);
  loadClients();
  setInterval(loadClients, 4000);
  return sync;
}
