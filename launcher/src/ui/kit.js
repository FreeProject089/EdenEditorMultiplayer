/* Shared helpers of the launcher UI: DOM, the API layer with its CSRF header,
 * toasts, time, author colours, and the three feedback patterns every action
 * uses (busy, inline status, two-step confirm).
 *
 * Nothing here knows about a view. launcher.js, console.js and identity.js import
 * from this file and never from each other, so there is no import cycle. */
import { t } from './i18n.js';

export const $ = (sel, root) => (root || document).querySelector(sel);
export const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const SVGNS = 'http://www.w3.org/2000/svg';
export const sv = (tag, attrs) => {
  const n = document.createElementNS(SVGNS, tag);
  for (const k of Object.keys(attrs || {})) n.setAttribute(k, String(attrs[k]));
  return n;
};
/** An icon from the inline sprite in index.html (no external request). */
export function icon(id, cls) {
  const s = sv('svg', { class: 'ico' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true' });
  s.appendChild(sv('use', { href: '#' + id }));
  return s;
}

/* ── toast ─────────────────────────────────────────────────────────── */
/** At most two at a time, each with a close button; an error can carry the raw
 *  code behind a "Details" toggle so the headline stays in plain words. */
const MAX_TOASTS = 2;

/** Drop every toast: a new action starts from a clean slate. */
export function clearToasts() {
  const box = $('#toasts');
  if (box) box.replaceChildren();
}

export function toast(msg, kind, details) {
  const box = $('#toasts');
  if (!box) return;
  while (box.children.length >= MAX_TOASTS) box.firstChild.remove();
  const n = el('div', 'toast' + (kind ? ' toast--' + kind : ''));
  n.appendChild(el('span', 'toast__msg', msg));
  if (details && details !== msg) {
    const raw = el('code', 'toast__raw mono', details);
    raw.hidden = true;
    const more = el('button', 'toast__more', t('launcher.err.details'));
    more.type = 'button';
    more.addEventListener('click', () => { raw.hidden = !raw.hidden; });
    n.append(more, raw);
  }
  const x = el('button', 'toast__x', '×');
  x.type = 'button';
  x.setAttribute('aria-label', t('launcher.err.close'));
  x.addEventListener('click', () => n.remove());
  n.appendChild(x);
  box.appendChild(n);
  setTimeout(() => n.remove(), kind === 'err' ? 9000 : 3800);
}

/* ── api ───────────────────────────────────────────────────────────── */
const csrfToken = () => {
  const m = document.querySelector('meta[name="eem-csrf"]');
  return m ? m.getAttribute('content') || '' : '';
};

/** Every call ends: a request with no answer becomes an error, never a spinner.
 *  `timeoutMs` (default 25 s) can be raised for a call that really takes long. */
export async function api(path, opts) {
  const o = Object.assign({}, opts || {});
  const ms = o.timeoutMs || 25000;
  delete o.timeoutMs;
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), ms) : null;
  if (ctl) o.signal = ctl.signal;
  let res;
  let text;
  try {
    res = await fetch(path, o);
    text = await res.text();
  } catch (e) {
    if (e && e.name === 'AbortError') {
      const err = new Error('timeout after ' + Math.round(ms / 1000) + ' s');
      err.status = 0;
      err.body = { error: 'timeout' };
      throw err;
    }
    throw e;
  } finally { if (timer) clearTimeout(timer); }
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch (_) { body = { error: 'bad-json' }; }
  if (!res.ok) {
    const detail = body && (body.detail || body.message || body.error) ? (body.detail || body.message || body.error) : 'HTTP ' + res.status;
    const err = new Error(detail);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}
export const post = (p, b, timeoutMs) => { clearToasts(); return postRaw(p, b, timeoutMs); };
/** Same call without wiping the toasts: for background probes and polls. */
export const postQuiet = (p, b, timeoutMs) => postRaw(p, b, timeoutMs);
const postRaw = (p, b, timeoutMs) => api(p, {
  timeoutMs,
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-eem-csrf': csrfToken() },
  body: JSON.stringify(b || {})
});

/** A poll that stops while the tab is hidden (nobody is looking at it) and,
 *  when a predicate is given, while its view is not the one on screen. */
export function every(fn, ms, when) {
  return setInterval(() => { if (!document.hidden && (!when || when())) fn(); }, ms);
}

/* ── time ──────────────────────────────────────────────────────────── */
export function ago(ms) {
  if (!ms) return '';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return t('launcher.ago.s', s);
  if (s < 3600) return t('launcher.ago.min', Math.round(s / 60));
  if (s < 86400) return t('launcher.ago.h', Math.round(s / 3600));
  return t('launcher.ago.d', Math.round(s / 86400));
}

/* ── colours: a collaborator is a pencil colour ────────────────────── */
/** Name -> the colour that person drew with, filled from presence. */
export const peerColors = new Map();

/** Peer colours come from the server and end up in a CSS custom property, so only
 *  a plain #rgb / #rrggbb / #rrggbbaa value may pass: anything else could smuggle
 *  url(...) in. */
export function safeColor(c) {
  return typeof c === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(c) ? c : '';
}

/** A colour as the server may send it - '#rrggbb', '#rrggbbaa', or the older
 *  [r,g,b] triple in 0..1 (or 0..255) - as a safe '#rrggbb' string, or ''. */
export function toHexColor(c) {
  if (typeof c === 'string') return safeColor(c) && c.length >= 7 ? c.toLowerCase() : '';
  if (Array.isArray(c) && c.length >= 3 && c.slice(0, 3).every((x) => typeof x === 'number' && isFinite(x))) {
    const big = c.slice(0, 3).some((x) => x > 1);
    const h = (x) => Math.max(0, Math.min(255, Math.round(big ? x : x * 255))).toString(16).padStart(2, '0');
    return '#' + h(c[0]) + h(c[1]) + h(c[2]);
  }
  return '';
}

/** A client id is machine text. When it is all there is, show the last six
 *  characters of it rather than the whole thing. */
export function shortId(id) {
  const s = String(id || '');
  return s.length > 10 ? s.slice(-6) : s;
}

/** The person as people should read them: the display name, or - only when no
 *  name is known - a short form of the id. `person` is a name, or an object
 *  with name / author and clientId. */
export function displayName(person) {
  const p = person && typeof person === 'object' ? person : { name: person };
  const id = String(p.clientId || '');
  const n = String(p.name || p.author || '').trim();
  if (n && n !== id) return n;
  if (id) return shortId(id);
  return n || '?';
}

/** Remember what presence told us: the colour a person chose, by name and by id. */
export function rememberPerson(p) {
  if (!p || typeof p !== 'object') return;
  const c = toHexColor(p.color);
  if (!c) return;
  if (p.name) peerColors.set(String(p.name), c);
  if (p.clientId) peerColors.set(String(p.clientId), c);
}

/** THE colour of a person, for every screen: the one they chose (presence,
 *  activity), else a stable pick from the eight peer colours keyed on the name.
 *  Nothing else in the UI may derive a colour for a person. */
export function colorFor(person) {
  const p = person && typeof person === 'object' ? person : { name: person };
  const own = toHexColor(p.color);
  const name = String(p.name || p.author || '');
  const known = own || (name && peerColors.get(name)) || (p.clientId && peerColors.get(String(p.clientId)));
  if (known) return known;
  let h = 0;
  const s = name || String(p.clientId || '?');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return 'var(--peer-' + (h % 8) + ')';
}

/* ── feedback patterns ─────────────────────────────────────────────── */
/** The text of a failed call, in the user's words: the server's message when it
 *  gave one, the code otherwise. */
export function errText(e) {
  if (e && e.body && typeof e.body === 'object') {
    if (e.body.message) return String(e.body.message);
    if (e.body.detail) return String(e.body.detail);
  }
  return e && e.message ? String(e.message) : String(e);
}

/** A failed call in plain words, plus the raw code for a "Details" toggle.
 *  Never a socket error name in front of a tester. */
export function humanError(e) {
  const raw = errText(e);
  const code = e && e.body && typeof e.body === 'object' && e.body.error ? String(e.body.error) : '';
  let key = '';
  if (/ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|fetch failed|Failed to fetch|NetworkError|socket hang up/i.test(raw + ' ' + code)) key = 'launcher.err.unreachable';
  else if (/ETIMEDOUT|timeout|timed out/i.test(raw + ' ' + code)) key = 'launcher.err.timeout';
  else if (/CERT|SSL|TLS|self.signed|unable to verify/i.test(raw + ' ' + code)) key = 'launcher.err.cert';
  return { text: key ? t(key) : raw, raw, mapped: !!key };
}

/** Run an async action behind a button: the button is disabled and marked busy
 *  for the duration, restored afterwards, and the action's own result returned.
 *  A second click while one is running is ignored. */
export async function busy(btn, fn) {
  if (btn && btn.getAttribute('aria-busy') === 'true') return undefined;
  if (btn) { btn.setAttribute('aria-busy', 'true'); btn.disabled = true; }
  try {
    return await fn();
  } finally {
    if (btn) { btn.removeAttribute('aria-busy'); btn.disabled = false; }
  }
}

/** One line under a form: idle (hidden), busy, ok or err. Always written, never
 *  left showing a previous outcome. */
export function setStatus(node, kind, text) {
  if (!node) return;
  node.hidden = !kind;
  node.dataset.state = kind || '';
  node.textContent = text || '';
}

/** A destructive action asks twice, on the button itself: the first click turns
 *  it into "Confirm?" for four seconds, the second one runs `fn`. No modal, no
 *  window.confirm, and it works the same by keyboard. */
export function confirmClick(btn, fn) {
  if (btn.dataset.armed === '1') {
    clearTimeout(Number(btn.dataset.armTimer));
    btn.dataset.armed = '';
    btn.textContent = btn.dataset.label || btn.textContent;
    return fn();
  }
  btn.dataset.armed = '1';
  btn.dataset.label = btn.textContent;
  btn.textContent = t('launcher.confirm');
  btn.dataset.armTimer = String(setTimeout(() => {
    btn.dataset.armed = '';
    btn.textContent = btn.dataset.label || btn.textContent;
  }, 4000));
  return undefined;
}

/** A button made in script: type, label, class, handler in one call. */
export function button(label, cls, onClick) {
  const b = el('button', 'btn ' + (cls || 'btn--ghost btn--sm'), label);
  b.type = 'button';
  if (onClick) b.addEventListener('click', onClick);
  return b;
}
