/* The session console: branches drawn as a metro line, the live activity feed,
 * who is present in their own colours, and the actions on a session (branches:
 * create / switch / merge with a strategy / delete; snapshots: save / diff /
 * restore).
 *
 * Reads go through /api/git, /api/activity and /api/presence. Writes go through
 * ONE route, POST /api/console, which maps a closed set of actions onto the EEM
 * server and answers { ok:true, data } | { ok:false, error, message }. Every
 * outcome is shown in the sheet that made the request: nothing is swallowed.
 *
 * The state of a session is the server's. This file draws what it is told and
 * asks for changes; it keeps no mission state of its own. */
import { t, tn } from './i18n.js';
import {
  $, el, sv, toast, api, post, every, ago, safeColor, colorFor, displayName, rememberPerson,
  busy, setStatus, confirmClick, button, errText
} from './kit.js';

const con = {
  sessionId: '',
  code: '',
  follow: true,
  git: null,
  act: null,
  seenRev: -1,
  who: '',
  strategy: 'fail',
  mutable: false,
  caps: {},
  ready: null,
  isActive: () => false,
  onRev: () => {},
  getConfig: () => null
};
const listening = { list: [] };
const CODE_KEY = 'eem.con.codes';

/* ── remembered codes: a per-viewer convenience, never required ──────── */
function readCodes() {
  try {
    const o = JSON.parse(localStorage.getItem(CODE_KEY) || '{}');
    return o && typeof o === 'object' ? o : {};
  } catch (_) { return {}; }
}
function rememberCode(id, code) {
  if (!id || !code) return;
  const o = readCodes();
  o[id] = String(code).slice(0, 16);
  try { localStorage.setItem(CODE_KEY, JSON.stringify(o)); } catch (_) { /* not persisted */ }
}

/* ── small render helpers ────────────────────────────────────────────── */
function gitEmpty(tbody, cols, text) {
  tbody.replaceChildren();
  const tr = el('tr', 'git__empty');
  const td = el('td', null, text);
  td.colSpan = cols;
  tr.appendChild(td);
  tbody.appendChild(tr);
}

function dot(color, inline) {
  const d = el('span', 'act__dot' + (inline ? ' act__dot--inline' : ''));
  const c = safeColor(color) || (/^var\(--peer-[0-7]\)$/.test(String(color)) ? String(color) : '');
  if (c) d.style.setProperty('--au', c);
  return d;
}

/** Everything the server said about a request that did not succeed, in one line. */
function failText(res) {
  const code = res && res.error ? ' (' + res.error + ')' : '';
  return ((res && res.message) || t('launcher.br.refused')) + code;
}

/* ── metro: branches as a transit map ────────────────────────────────── */
/** main is the horizontal trunk, a branch forks off at its base revision,
 *  operations are stations coloured by who made them, snapshots are flags on the
 *  trunk. Everything is placed from real data: base/head/revision from the git
 *  view, stations from the activity log. */
function renderMetro() {
  const host = $('#gitMetro');
  const empty = $('#gitMetroEmpty');
  for (const old of host.querySelectorAll('svg')) old.remove();
  const data = con.git;
  if (!data) { empty.hidden = false; return; }
  const branches = (data.branches || []).filter((b) => b && b.name);
  const snaps = data.snapshots || [];
  const entries = con.act && Array.isArray(con.act.entries) ? con.act.entries : [];
  empty.hidden = true;

  const others = branches.filter((b) => b.name !== 'main').sort((a, b) => (a.base - b.base) || String(a.name).localeCompare(String(b.name)));
  const mainB = branches.find((b) => b.name === 'main');
  let maxRev = Math.max(1, Number(data.revision) || 0, mainB ? Number(mainB.head) || 0 : 0);
  for (const b of others) maxRev = Math.max(maxRev, Number(b.head) || 0, Number(b.base) || 0);
  for (const s of snaps) maxRev = Math.max(maxRev, Number(s.revision) || 0);

  const W = 940;
  const X0 = 110;
  const X1 = W - 170; // room on the right for the label of a branch that ends at the newest revision
  const LANE = 50;
  const TOP = 64;
  const H = TOP + others.length * LANE + 60;
  const xOf = (rev) => X0 + ((Number(rev) || 0) / maxRev) * (X1 - X0);
  const laneY = (i) => TOP + i * LANE; // 0 is main
  const svg = sv('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'presentation', focusable: 'false' });

  const mainY = laneY(0);
  const trunkEnd = xOf(mainB ? Math.max(Number(mainB.head) || 0, Number(data.revision) || 0) : (Number(data.revision) || 0));
  svg.appendChild(sv('line', { x1: X0, y1: mainY, x2: Math.max(trunkEnd, X0 + 40), y2: mainY, class: 'm-line m-line--main' }));
  const lane = (txt, sub, y) => {
    const a = sv('text', { x: 8, y: y + 4, class: 'm-lane' });
    a.textContent = txt;
    svg.appendChild(a);
    if (sub) {
      const b = sv('text', { x: 8, y: y + 19, class: 'm-txt m-txt--dim' });
      b.textContent = sub;
      svg.appendChild(b);
    }
  };
  lane('main', byName(mainB && mainB.by), mainY);

  const laneOf = new Map([['main', 0]]);
  others.forEach((b, i) => {
    const y = laneY(i + 1);
    laneOf.set(b.name, i + 1);
    const xb = xOf(b.base);
    const xh = Math.max(xOf(b.head), xb + 46);
    const g = sv('g', {});
    g.style.setProperty('--au', colorFor(byPerson(b.by) || b.name));
    g.appendChild(sv('path', { d: 'M' + xb + ' ' + mainY + ' C' + (xb + 22) + ' ' + mainY + ' ' + (xb + 4) + ' ' + y + ' ' + (xb + 30) + ' ' + y + ' H' + xh, class: 'm-fork' }));
    g.appendChild(sv('circle', { cx: xb, cy: mainY, r: 5.5, class: 'm-dot' }));
    g.appendChild(sv('circle', { cx: xh, cy: y, r: 6, class: 'm-dot m-dot--head' }));
    const text = 'r' + b.head + ' · ' + tn('launcher.con.opsN', b.commits);
    // ~7px per character in the label face; a label that would run off the sheet
    // moves above its lane and right-aligns on the head instead of being cut.
    const fits = xh + 12 + text.length * 7.2 < W - 6;
    const lbl = fits ? sv('text', { x: xh + 12, y: y + 4, class: 'm-txt' }) : sv('text', { x: xh + 6, y: y - 12, class: 'm-txt', 'text-anchor': 'end' });
    lbl.textContent = text;
    g.appendChild(lbl);
    svg.appendChild(g);
    lane(b.name, byName(b.by), y);
  });

  const seen = new Set();
  for (const e of entries.slice(0, 160)) {
    const li = laneOf.get(e.branch || 'main');
    if (li === undefined) continue;
    const key = (e.branch || 'main') + '@' + e.revision;
    if (seen.has(key)) continue;
    seen.add(key);
    const g = sv('g', {});
    g.style.setProperty('--au', colorFor({ name: e.author, clientId: e.clientId, color: e.color }));
    const d = sv('circle', { cx: xOf(e.revision), cy: laneY(li), r: 4.2, class: 'm-dot' });
    const ttl = sv('title', {});
    ttl.textContent = 'r' + e.revision + ' · ' + (e.author || '?') + ' · ' + (e.text || e.type || '');
    d.appendChild(ttl);
    g.appendChild(d);
    svg.appendChild(g);
  }

  let lastX = -100;
  for (const s of [...snaps].sort((a, b) => a.revision - b.revision)) {
    const x = xOf(s.revision);
    const g = sv('g', {});
    g.appendChild(sv('line', { x1: x, y1: mainY, x2: x, y2: mainY - 30, class: 'm-flag' }));
    g.appendChild(sv('path', { d: 'M' + x + ' ' + (mainY - 30) + ' l16 5 l-16 5z', class: 'm-flag__cloth' }));
    const ttl = sv('title', {});
    ttl.textContent = 'r' + s.revision + ' · ' + (s.label || t('launcher.con.snapshot')) + ' · ' + (s.digest || '').slice(0, 8);
    g.appendChild(ttl);
    if (x - lastX > 54) {
      const lb = sv('text', { x: x + 2, y: mainY - 36, class: 'm-txt m-txt--dim', 'text-anchor': 'middle' });
      lb.textContent = 'r' + s.revision;
      g.appendChild(lb);
      lastX = x;
    }
    svg.appendChild(g);
  }

  const a0 = sv('text', { x: X0, y: H - 8, class: 'm-txt m-txt--dim' });
  a0.textContent = 'r0';
  const a1 = sv('text', { x: X1, y: H - 8, class: 'm-txt m-txt--dim', 'text-anchor': 'end' });
  a1.textContent = 'r' + maxRev;
  svg.append(a0, a1);
  host.appendChild(svg);
}

/* ── results: the outcome of an action, in the sheet that asked ──────── */
function conflictLine(c) {
  if (typeof c === 'string') return c;
  if (!c || typeof c !== 'object') return String(c);
  const who = c.entityId || c.entity || c.id || '';
  const what = c.attr || c.field || c.kind || c.type || c.reason || '';
  const bits = [who, what].filter(Boolean).join(' · ');
  const sides = c.ours !== undefined || c.theirs !== undefined
    ? ' — ' + t('launcher.br.sides', JSON.stringify(c.ours), JSON.stringify(c.theirs)) : '';
  return (bits || JSON.stringify(c)) + sides;
}

function dataLines(data) {
  const lines = [];
  if (data === null || data === undefined) return lines;
  if (typeof data !== 'object') { lines.push(String(data)); return lines; }
  for (const k of Object.keys(data)) {
    const v = data[k];
    if (k === 'conflicts') continue;
    if (Array.isArray(v)) {
      lines.push(k + ': ' + v.length);
      for (const x of v.slice(0, 20)) lines.push('  ' + (typeof x === 'string' ? x : conflictLine(x)));
      if (v.length > 20) lines.push('  ' + t('launcher.br.more', v.length - 20));
    } else if (v && typeof v === 'object') {
      lines.push(k + ': ' + JSON.stringify(v).slice(0, 160));
    } else {
      lines.push(k + ': ' + String(v));
    }
  }
  return lines;
}

/** Show the outcome of a console call: a stamp, one sentence, the conflict list
 *  of a refused merge, and the payload lines the server gave. */
function showResult(box, title, res) {
  box.replaceChildren();
  box.hidden = false;
  box.dataset.state = res.ok ? 'ok' : 'err';
  const head = el('div', 'result__head');
  const st = el('span', 'stamp stamp--sm', res.ok ? t('launcher.br.done') : t('launcher.br.refused'));
  st.dataset.state = res.ok ? 'ok' : 'err';
  head.append(st, el('b', null, res.ok ? title : failText(res)));
  box.appendChild(head);
  const conflicts = (res.ok ? res.data && res.data.conflicts : res.data && res.data.conflicts) || [];
  if (Array.isArray(conflicts) && conflicts.length) {
    box.appendChild(el('p', 'result__k', tn('launcher.br.conflicts', conflicts.length)));
    const ul = el('ul', 'result__list mono');
    for (const c of conflicts.slice(0, 30)) ul.appendChild(el('li', null, conflictLine(c)));
    box.appendChild(ul);
  }
  const lines = res.ok ? dataLines(res.data) : dataLines(res.data && typeof res.data === 'object' ? Object.assign({}, res.data, { conflicts: undefined }) : null);
  if (lines.length) box.appendChild(el('pre', 'result__body mono', lines.slice(0, 60).join('\n')));
}

/** One call to the launcher's console route; transport failures become the same
 *  { ok:false } shape as a refusal so the caller has one path. */
async function consoleCall(payload) {
  try {
    return await post('/api/console', Object.assign({ sessionId: con.sessionId }, payload));
  } catch (e) {
    return { ok: false, error: (e.body && e.body.error) || 'failed', message: errText(e) };
  }
}

async function runAction(btn, statusEl, resultEl, payload, okText, after) {
  return busy(btn, async () => {
    setStatus(statusEl, 'busy', t('launcher.working'));
    const res = await consoleCall(payload);
    if (res.ok) {
      setStatus(statusEl, 'ok', okText);
      showResult(resultEl, okText, res);
      toast(okText, 'ok');
      await refreshConsole();
      if (after) after(res);
    } else {
      if (res.error === 'not-supported') loadCaps();
      setStatus(statusEl, 'err', failText(res));
      showResult(resultEl, '', res);
      toast(failText(res), 'err');
    }
    return res;
  });
}

/* ── branches ────────────────────────────────────────────────────────── */
function branchNames() {
  return ((con.git && con.git.branches) || []).map((b) => b.name);
}

function fillSelect(sel, names, keep) {
  const want = keep !== undefined ? keep : sel.value;
  sel.replaceChildren();
  for (const n of names) {
    const o = el('option', null, n);
    o.value = n;
    sel.appendChild(o);
  }
  if (names.includes(want)) sel.value = want;
}

/** A branch records its author by client id: the person it stands for. */
function byPerson(by) {
  const id = String(by || '');
  return ((con.git && con.git.players) || []).find((p) => p && p.clientId === id) || (id ? { clientId: id } : null);
}
function byName(by) { const p = byPerson(by); return p ? displayName(p) : ''; }
function playersOf() {
  return ((con.git && con.git.players) || []).filter((p) => p && p.clientId);
}

function fillBranchForms() {
  const names = branchNames();
  fillSelect($('#brFrom'), names.length ? names : ['main']);
  const nonMain = names.filter((n) => n !== 'main');
  fillSelect($('#brMergeFrom'), nonMain);
  fillSelect($('#brMergeInto'), names.length ? names : ['main']);
  if (!$('#brMergeInto').value) $('#brMergeInto').value = 'main';
  const who = $('#brWho');
  const keep = con.who || who.value;
  who.replaceChildren();
  for (const p of playersOf()) {
    const o = el('option', null, displayName(p) + (p.branch ? ' (' + p.branch + ')' : ''));
    o.value = p.clientId;
    who.appendChild(o);
  }
  if (keep && playersOf().some((p) => p.clientId === keep)) who.value = keep;
  con.who = who.value;
  syncMutable();
}

function renderBranches(rows, byBranch) {
  const tb = $('#gitBranches');
  if (!rows.length) { gitEmpty(tb, 6, t('launcher.git.noBranch')); return; }
  tb.replaceChildren();
  for (const b of rows) {
    const here = Array.isArray(byBranch[b.name]) && byBranch[b.name].length > 0;
    const tr = el('tr');
    const name = el('td', null);
    name.appendChild(el('span', 'git__name' + (here ? ' git__name--here' : ''), b.name));
    if (here) name.appendChild(el('span', 'git__badge', t('launcher.git.here', byBranch[b.name].length)));
    tr.appendChild(name);
    tr.appendChild(el('td', 'num', String(b.base)));
    tr.appendChild(el('td', 'num', String(b.head)));
    tr.appendChild(el('td', 'num', String(b.commits)));
    tr.appendChild(el('td', null, byName(b.by) || '-'));

    const acts = el('td', 'rowacts');
    const sw = button(t('launcher.br.switch'), 'btn--ghost btn--sm con-mut', () => switchBranch(sw, b.name));
    sw.dataset.cap = 'branch';
    sw.title = t('launcher.br.switchTip');
    acts.appendChild(sw);
    if (b.name !== 'main') {
      const mg = button(t('launcher.br.mergeRow'), 'btn--ghost btn--sm con-mut', () => {
        $('#brMergeFrom').value = b.name;
        $('#brMergeInto').value = 'main';
        $('#brMerge').focus();
      });
      mg.dataset.cap = 'branch';
      const del = button(t('launcher.br.delete'), 'btn--danger btn--sm con-mut', () => confirmClick(del, () => deleteBranch(del, b.name)));
      del.dataset.cap = 'branch';
      acts.append(mg, del);
    }
    tr.appendChild(acts);
    tb.appendChild(tr);
  }
  syncMutable();
}

async function switchBranch(btn, name) {
  const who = $('#brWho').value;
  if (!who) { setStatus($('#brStatus'), 'err', t('launcher.br.needPlayer')); return; }
  await runAction(btn, $('#brStatus'), $('#brResult'), { action: 'branch.switch', name, clientId: who }, t('launcher.br.switched', name));
}

async function deleteBranch(btn, name) {
  await runAction(btn, $('#brStatus'), $('#brResult'), { action: 'branch.delete', name }, t('launcher.br.deleted', name));
}

async function createBranch() {
  const name = ($('#brName').value || '').trim();
  const st = $('#brStatus');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(name)) { setStatus(st, 'err', t('launcher.br.badName')); $('#brName').focus(); return; }
  const from = $('#brFrom').value || 'main';
  await runAction($('#brCreate'), st, $('#brResult'), { action: 'branch.create', name, from }, t('launcher.br.created', name),
    () => { $('#brName').value = ''; });
}

async function mergeBranch() {
  const from = $('#brMergeFrom').value;
  const into = $('#brMergeInto').value || 'main';
  const st = $('#brStatus');
  if (!from) { setStatus(st, 'err', t('launcher.br.needFrom')); return; }
  if (from === into) { setStatus(st, 'err', t('launcher.br.sameBranch')); return; }
  await runAction($('#brMerge'), st, $('#brResult'), { action: 'branch.merge', from, into, strategy: con.strategy }, t('launcher.br.merged', from, into));
}

function setStrategy(s) {
  con.strategy = s;
  for (const b of document.querySelectorAll('.seg__b[data-strategy]')) b.setAttribute('aria-pressed', String(b.dataset.strategy === s));
  $('#brStrategyHint').textContent = t('launcher.br.hint.' + s);
}

/* ── snapshots ───────────────────────────────────────────────────────── */
function renderSnaps(rows) {
  const tb = $('#gitSnaps');
  if (!rows.length) { gitEmpty(tb, 5, t('launcher.git.noSnap')); return; }
  tb.replaceChildren();
  // Newest first: the server lists in the order they were taken.
  for (const s of [...rows].reverse()) {
    const tr = el('tr');
    tr.appendChild(el('td', 'num', 'r' + s.revision));
    tr.appendChild(el('td', null, s.label || '-'));
    const d = el('td', 'num', (s.digest || '').slice(0, 8));
    d.title = s.digest || '';
    tr.appendChild(d);
    tr.appendChild(el('td', 'num', ago(s.createdAt)));
    const acts = el('td', 'rowacts');
    const diff = button(t('launcher.sn.diff'), 'btn--ghost btn--sm con-mut', () => diffSnapshot(diff, s.revision));
    const rest = button(t('launcher.sn.restore'), 'btn--danger btn--sm con-mut', () => confirmClick(rest, () => restoreSnapshot(rest, s.revision)));
    diff.dataset.cap = 'snapshotDiff';
    rest.dataset.cap = 'snapshotRestore';
    acts.append(diff, rest);
    tr.appendChild(acts);
    tb.appendChild(tr);
  }
  syncMutable();
}

async function saveSnapshot() {
  const label = ($('#snLabel').value || '').trim().slice(0, 80);
  await runAction($('#snSave'), $('#snStatus'), $('#snResult'), { action: 'snapshot.save', label }, t('launcher.sn.saved'),
    () => { $('#snLabel').value = ''; });
}

async function diffSnapshot(btn, rev) {
  await runAction(btn, $('#snStatus'), $('#snResult'), { action: 'snapshot.diff', rev }, t('launcher.sn.diffOf', rev));
}

async function restoreSnapshot(btn, rev) {
  await runAction(btn, $('#snStatus'), $('#snResult'), { action: 'snapshot.restore', rev }, t('launcher.sn.restored', rev));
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

/** Actions need the admin token. Without one the controls stay, disabled, with
 *  the reason on the sheet: a control that looks live and answers 403 is worse. */
const CAP_LABEL = { branch: 'launcher.con.oldServerBranch', snapshot: 'launcher.con.oldServerSnapshot', snapshotDiff: 'launcher.con.oldServerDiff', snapshotRestore: 'launcher.con.oldServerRestore' };

/** Which mutation routes the server has. Unknown (no token, server down) is not
 *  "missing": only an explicit false disables a control. */
async function loadCaps() {
  try {
    const r = await api('/api/console/caps');
    con.caps = (r && r.caps) || {};
  } catch (e) { /* keep the last known answer */ }
  syncMutable();
}

function unsupported(cap) { return !!cap && con.caps[cap] === false; }

function syncMutable() {
  const cfg = con.getConfig();
  con.mutable = !!(cfg && cfg.adminTokenSet);
  for (const n of document.querySelectorAll('.con-mut')) {
    if (n.getAttribute('aria-busy') === 'true') continue;
    const old = unsupported(n.dataset.cap);
    n.disabled = !con.mutable || old;
    if (!con.mutable) n.title = t('launcher.con.needTokenAct');
    else if (old) n.title = t('launcher.con.oldServerAct');
  }
  $('#conMutNote').hidden = con.mutable;
  const missing = Object.keys(CAP_LABEL).filter((k) => unsupported(k)).map((k) => t(CAP_LABEL[k]));
  const oldNote = $('#conOldNote');
  oldNote.hidden = !(con.mutable && missing.length);
  if (!oldNote.hidden) oldNote.textContent = t('launcher.con.oldServer', missing.join(', '));
  // The merge and switch buttons also need something to act on.
  if (con.mutable) {
    $('#brMerge').disabled = !$('#brMergeFrom').value || unsupported('branch');
    $('#brWho').disabled = !playersOf().length || unsupported('branch');
  } else {
    $('#brWho').disabled = true;
  }
}

/* ── git view ────────────────────────────────────────────────────────── */
function renderGit(data) {
  con.git = data;
  renderBranches(data.branches || [], data.byBranch || {});
  renderSnaps(data.snapshots || []);
  renderByBranch(data.byBranch || {});
  fillBranchForms();
  const chip = $('#gitChip');
  chip.dataset.state = 'up';
  chip.textContent = (data.branches || []).length + ' b / ' + (data.snapshots || []).length + ' s';
  $('#gitRev').textContent = t('launcher.git.rev', data.revision, (data.players || []).length);
  renderMetro();
  con.onRev(data.revision);
}

function gitFail(msg) {
  const chip = $('#gitChip');
  chip.dataset.state = 'down';
  chip.textContent = msg;
  // The previous good render stays on screen through a transient failure.
  if (!con.git) {
    gitEmpty($('#gitBranches'), 6, msg);
    gitEmpty($('#gitSnaps'), 5, msg);
    $('#gitMetroEmpty').textContent = msg;
    $('#gitMetroEmpty').hidden = false;
  }
}

/** The query every read carries: the session, and the join code when there is no
 *  admin token (the server lets a member of an unlocked session read it). */
function readQuery(extra) {
  const cfg = con.getConfig();
  let q = '?sessionId=' + encodeURIComponent(con.sessionId);
  if (!(cfg && cfg.adminTokenSet) && con.code) q += '&code=' + encodeURIComponent(con.code);
  return q + (extra || '');
}

async function loadGit() {
  if (!con.sessionId) { gitFail(t('launcher.git.noSession')); return; }
  try {
    const d = await api('/api/git' + readQuery());
    if (d && d.error) { gitFail(d.error === 'unknown-session' ? t('launcher.con.gone') : d.error); return; }
    renderGit(d);
  } catch (e) {
    if (e.status === 403) { setIdle(true, t('launcher.con.needToken')); return; }
    gitFail(t('launcher.unavailable'));
  }
}

/* ── activity: who did what, live ────────────────────────────────────── */
/** The sentence arrives as a plain string from the server, deliberately: one
 *  description function, one place where an op type can be worded wrongly. */
function actText(row) {
  const li = el('div', 'act__text');
  li.appendChild(el('b', null, displayName(row)));
  li.appendChild(document.createTextNode(' ' + row.text + ' '));
  li.appendChild(el('span', 'act__when', ago(row.at)));
  return li;
}

/** Short toasts for what just happened, one per author: a person moving twelve
 *  objects in two seconds is one line ("Alice: 12 changes"), not twelve. The
 *  first load only records where the log stands, so opening the console never
 *  replays history as news. */
function toastNew(entries) {
  const top = entries.reduce((m, e) => Math.max(m, Number(e.revision) || 0), -1);
  if (con.seenRev < 0) { con.seenRev = top; return; }
  const fresh = entries.filter((e) => (Number(e.revision) || 0) > con.seenRev);
  con.seenRev = Math.max(con.seenRev, top);
  if (!fresh.length) return;
  const byAuthor = new Map();
  for (const e of fresh) {
    const k = e.author || '?';
    if (!byAuthor.has(k)) byAuthor.set(k, []);
    byAuthor.get(k).push(e);
  }
  let shown = 0;
  for (const [who, list] of byAuthor) {
    if (shown >= 3) break;
    toast(list.length === 1 ? who + ' ' + list[0].text : t('launcher.act.toastN', who, list.length));
    shown += 1;
  }
  if (byAuthor.size > shown) toast(t('launcher.act.toastMore', byAuthor.size - shown));
}

function renderPeople(ps, players) {
  const who = $('#actWho');
  who.replaceChildren();
  const connected = new Map((players || []).map((p) => [p.clientId, p]));
  if (!ps.length && !(players || []).length) who.appendChild(el('div', 'act__peer', t('launcher.act.nobody')));
  const shown = new Set();
  const line = (name, color, role, extra, clientId, branch) => {
    const row = el('div', 'act__peer');
    row.appendChild(dot(color));
    row.appendChild(el('b', null, name));
    row.appendChild(el('span', null, role));
    if (branch) row.appendChild(el('span', 'git__badge', branch));
    if (extra) row.appendChild(el('span', 'act__extra mono', extra));
    who.appendChild(row);
    return row;
  };
  for (const p of ps) {
    shown.add(p.clientId);
    rememberPerson(p);
    const c = colorFor(p);
    const bits = [];
    if (p.editing) bits.push(t('launcher.con.editing', p.editing));
    if (Array.isArray(p.selection) && p.selection.length) bits.push(t('launcher.con.selected', p.selection.length));
    const pl = connected.get(p.clientId);
    line(displayName(p), c, p.role, bits.join(' · '), p.clientId, pl && pl.branch ? pl.branch : '');
  }
  // Present in the session but with no presence yet (just joined, not moved).
  for (const p of players || []) {
    if (shown.has(p.clientId) || p.connected === false) continue;
    line(displayName(p), colorFor(p), p.role, '', p.clientId);
  }
}

function renderAct(d) {
  con.act = d;
  const feed = $('#actFeed');
  const entries = d.entries || [];
  const ps = d.presence || [];
  for (const p of ps) rememberPerson(p);
  toastNew(entries);

  feed.replaceChildren();
  if (!entries.length) {
    feed.appendChild(el('li', 'git__empty', t('launcher.act.noOps')));
  } else {
    entries.forEach((row) => {
      const li = el('li', 'act__row');
      li.style.setProperty('--au', colorFor({ name: row.author, clientId: row.clientId, color: row.color }));
      if (row.branch && row.branch !== 'main') li.classList.add('act__row--branch');
      if (row.conflict) li.classList.add('act__row--conflict');
      li.appendChild(el('span', 'act__rev', 'r' + row.revision));
      li.appendChild(actText(row));
      li.title = row.type + ' on ' + (row.entityId || '?') + (row.branch && row.branch !== 'main' ? ' [' + row.branch + ']' : '');
      feed.appendChild(li);
    });
  }
  renderPeople(ps, con.git ? con.git.players : []);

  const ab = $('#actAuthors');
  const au = d.authors || [];
  $('#actAuthorsH').hidden = au.length === 0;
  ab.replaceChildren();
  for (const a of au) {
    const tr = el('tr');
    const nm = el('td', null);
    const d2 = el('span', 'act__dot act__dot--inline');
    d2.style.setProperty('--au', colorFor(a));
    nm.append(d2, document.createTextNode(displayName(a)));
    tr.appendChild(nm);
    tr.appendChild(el('td', 'num', String(a.ops)));
    tr.appendChild(el('td', 'num', String(a.entities)));
    ab.appendChild(tr);
  }

  const chip = $('#actChip');
  chip.dataset.state = 'up';
  chip.textContent = tn('launcher.act.opsChip', d.total || 0);
  $('#actRev').textContent = t('launcher.act.rev', d.revision, (d.entries || []).length, ps.length);
  renderMetro();
  con.onRev(d.revision);
}

function actFail(msg) {
  const chip = $('#actChip');
  chip.dataset.state = 'down';
  chip.textContent = msg;
  if (!con.act) {
    const feed = $('#actFeed');
    feed.replaceChildren();
    feed.appendChild(el('li', 'git__empty', msg));
  }
}

async function loadAct() {
  if (!con.sessionId) { actFail(t('launcher.git.noSession')); return; }
  try {
    const d = await api('/api/activity' + readQuery('&limit=80'));
    if (d && d.error) { actFail(d.error === 'unknown-session' ? t('launcher.con.gone') : d.error); return; }
    renderAct(d);
  } catch (e) {
    if (e.status === 403) { setIdle(true, t('launcher.con.needToken')); return; }
    actFail(t('launcher.unavailable'));
  }
}

/* ── listening Eden clients ──────────────────────────────────────────── */
/** Put a connected Eden client into a session. The client is already on the wire
 *  in listen mode; the server does the admission check and tells it to join. */
async function clientToJoin(btn, clientId, code, label) {
  await busy(btn, async () => {
    try {
      const r = await post('/api/client/join', { clientId, code, sessionId: code ? undefined : con.sessionId });
      if (r && r.ok) toast(t('launcher.act.joined', label, r.sessionId || ''), 'ok');
      else toast(t('launcher.act.refused', (r && (r.detail || r.error)) || '?'), 'err');
    } catch (e) {
      toast(t('launcher.act.cannotJoin', errText(e)), 'err');
    }
    await loadClients();
  });
}

function renderClients(list, message, blocked) {
  const box = $('#actClients');
  listening.list = list || [];
  box.replaceChildren();
  const code = $('#actJoinCode');
  code.disabled = !!blocked;
  if (blocked) {
    const badge = el('span', 'stamp stamp--sm', t('launcher.act.tokenBadge'));
    badge.dataset.state = 'warn';
    box.append(badge);
    box.appendChild(el('div', 'act__peer', message));
    return;
  }
  if (message) { box.appendChild(el('div', 'act__peer', message)); return; }
  if (!listening.list.length) { box.appendChild(el('div', 'act__peer', t('launcher.act.noClients'))); return; }
  for (const c of listening.list) {
    const row = el('div', 'act__peer');
    const who = playersOf().find((q) => q.clientId === c.clientId) || { clientId: c.clientId };
    row.appendChild(dot(colorFor(who)));
    const nm = el('b', who.name ? null : 'mono', displayName(who));
    nm.title = c.clientId;
    row.appendChild(nm);
    row.appendChild(el('span', null, c.listening ? t('launcher.act.listening') : (c.sessionId || t('launcher.act.placed'))));
    if (c.listening) {
      const b = button(t('launcher.act.place'), 'btn--ghost btn--sm', () => clientToJoin(b, c.clientId, (code.value || '').trim(), displayName(who)));
      row.appendChild(b);
    }
    box.appendChild(row);
  }
}

async function loadClients() {
  // Without an admin token the answer is unknown, not "no client": say so, and
  // do not ask every few seconds for something that will be refused.
  await con.ready;
  const cfg = con.getConfig();
  if (cfg && !cfg.adminTokenSet) { renderClients([], t('launcher.act.clientsToken'), true); return; }
  try {
    const d = await api('/api/clients');
    renderClients(d.clients);
  } catch (e) {
    renderClients([], e.status === 403 ? t('launcher.act.clientsToken') : t('launcher.unavailable'), e.status === 403);
  }
}

/* ── the session picker ──────────────────────────────────────────────── */
async function fillSessions() {
  const sel = $('#gitSession');
  const wanted = con.sessionId || sel.value;
  const d = await api('/api/sessions');
  // A privileged launcher manages every session, including private and empty
  // ones that discovery does not list.
  const list = (d.managed && d.managed.length) ? d.managed : (d.sessions || []);
  sel.replaceChildren();
  const none = el('option', null, list.length ? t('launcher.git.choose') : t('launcher.git.noneOpen'));
  none.value = '';
  sel.appendChild(none);
  for (const s of list) {
    const o = el('option', null, (s.title || s.sessionId || '?') + ' / ' + (s.players ?? 0) + '/' + (s.maxPlayers ?? '?'));
    o.value = s.sessionId;
    sel.appendChild(o);
  }
  if (wanted && list.some((s) => s.sessionId === wanted)) sel.value = wanted;
  else if (list.length === 1) sel.value = list[0].sessionId;
  return sel.value;
}

/** No session picked: one empty state instead of a screen of panels that each say
 *  "no session" in red. */
function setIdle(idle, message) {
  const view = $('#view-console');
  view.dataset.idle = String(idle);
  $('#conIdleText').textContent = message || t('launcher.con.idle');
}

function syncCodeField() {
  const cfg = con.getConfig();
  const need = !(cfg && cfg.adminTokenSet);
  $('#conCodeWrap').hidden = !need;
  const codes = readCodes();
  if (need && con.sessionId && !$('#conCode').value) $('#conCode').value = codes[con.sessionId] || '';
  con.code = need ? ($('#conCode').value || '').trim().toUpperCase() : '';
}

async function refreshConsole() {
  syncCodeField();
  setIdle(!con.sessionId);
  if (!con.sessionId) return;
  await Promise.all([loadGit(), loadAct()]);
}

async function selectSession(id, code) {
  con.sessionId = id || '';
  con.git = null;
  con.act = null;
  con.seenRev = -1;
  $('#brResult').hidden = true;
  $('#snResult').hidden = true;
  setStatus($('#brStatus'), '', '');
  setStatus($('#snStatus'), '', '');
  if (code) { rememberCode(id, code); $('#conCode').value = code; } else $('#conCode').value = '';
  await refreshConsole();
}

/* ── follow: one poll for activity and git, on for as long as it is wanted ── */
let pollTimers = [];
function restartFollow() {
  for (const id of pollTimers) clearInterval(id);
  pollTimers = [];
  if (!con.follow) return;
  // Runs on every view, not only the console: the toasts are for someone who is
  // looking at another sheet.
  pollTimers.push(every(() => { if (con.sessionId) loadAct(); }, 2500));
  pollTimers.push(every(() => { if (con.sessionId && con.isActive()) loadGit(); }, 4000));
}

/* ── public surface ──────────────────────────────────────────────────── */
export async function enterConsole() {
  try {
    await con.ready;
    const id = await fillSessions();
    if (id !== con.sessionId) await selectSession(id, '');
    else await refreshConsole();
  } catch (e) {
    setIdle(true, t('launcher.git.serverDown'));
  }
  loadClients();
  syncMutable();
  loadCaps();
}

/** Called when the launcher joins a session: the console opens on it. */
export function focusSession(id, code) {
  if (id) { con.sessionId = id; if (code) rememberCode(id, code); }
}

export function consoleRevision() {
  const d = con.git || con.act;
  return d ? d.revision : null;
}

export function initConsole(ctx) {
  con.getConfig = ctx.getConfig;
  con.isActive = ctx.isActive;
  con.onRev = ctx.onRev;
  con.ready = ctx.ready;

  $('#gitRefresh').addEventListener('click', (e) => busy(e.currentTarget, enterConsole));
  $('#gitSession').addEventListener('change', (e) => selectSession(e.target.value, ''));
  $('#conCode').addEventListener('change', () => {
    syncCodeField();
    if (con.sessionId && con.code) rememberCode(con.sessionId, con.code);
    refreshConsole();
  });
  $('#gitAuto').addEventListener('change', (e) => { con.follow = e.target.checked; restartFollow(); });
  $('#brCreate').addEventListener('click', createBranch);
  $('#brName').addEventListener('keydown', (e) => { if (e.key === 'Enter') createBranch(); });
  $('#brMerge').addEventListener('click', mergeBranch);
  $('#brMergeFrom').addEventListener('change', syncMutable);
  $('#brWho').addEventListener('change', (e) => { con.who = e.target.value; });
  for (const b of document.querySelectorAll('.seg__b[data-strategy]')) b.addEventListener('click', () => setStrategy(b.dataset.strategy));
  setStrategy('fail');
  $('#snSave').addEventListener('click', saveSnapshot);
  $('#snLabel').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveSnapshot(); });
  every(loadClients, 4000, () => con.isActive());
  restartFollow();
}
