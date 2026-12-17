/* EEM website: theme switch, EN / FR switch, phone menu, screenshot viewer. No dependency. */
(function () {
'use strict';
var D = document, R = D.documentElement;
var store = function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } };

/* ---------- theme ---------- */
var tbtn = D.querySelector('[data-theme-toggle]');
function themeState() { if (tbtn) tbtn.setAttribute('aria-pressed', R.getAttribute('data-theme') === 'dark' ? 'true' : 'false'); }
themeState();
if (tbtn) tbtn.addEventListener('click', function () {
  var t = R.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  R.setAttribute('data-theme', t); store('eem-site-theme', t); themeState();
});

/* ---------- language ---------- */
// A page with a twin links to it (the build wrote the hrefs); a page in one file switches in place.
var twin = R.getAttribute('data-twin');
function langState() {
  D.querySelectorAll('#lang [data-l]').forEach(function (a) {
    if (a.getAttribute('data-l') === (R.lang === 'fr' ? 'fr' : 'en')) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
  });
}
if (!twin) langState();
D.querySelectorAll('#lang [data-l]').forEach(function (a) {
  a.addEventListener('click', function (ev) {
    var l = a.getAttribute('data-l') === 'fr' ? 'fr' : 'en';
    store('eem-site-lang2', l);
    if (twin) return;
    ev.preventDefault();
    if (R.lang !== l) { R.lang = l; langState(); D.dispatchEvent(new CustomEvent('eem-lang', { detail: l })); }
  });
});

/* ---------- phone menu ---------- */
var top = D.querySelector('.top'), mbtn = D.querySelector('.menu-btn'), nav = D.getElementById('nav'), scrim = null;
function menu(open, refocus) {
  if (!top || !mbtn) return;
  top.classList.toggle('open', open);
  mbtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) {
    scrim = D.createElement('div'); scrim.className = 'scrim'; scrim.addEventListener('click', function () { menu(false, true); });
    D.body.appendChild(scrim);
    var first = nav && nav.querySelector('a'); if (first) first.focus();
  } else {
    if (scrim) { scrim.remove(); scrim = null; }
    if (refocus) mbtn.focus();
  }
}
if (mbtn) mbtn.addEventListener('click', function () { menu(!top.classList.contains('open'), false); });
if (nav) nav.addEventListener('click', function (e) { if (e.target.closest('a') && top.classList.contains('open')) menu(false, false); });
addEventListener('resize', function () { if (top && top.classList.contains('open') && innerWidth > 980) menu(false, false); });

/* ---------- screenshot viewer ---------- */
var lb = D.getElementById('lb'), lbi = D.getElementById('lbi'), lbc = D.getElementById('lbc'), opener = null;
function closeLb() {
  if (!lb || lb.hidden) return;
  lb.hidden = true; D.body.classList.remove('lb-open'); lbi.removeAttribute('src');
  if (opener) opener.focus();
}
if (lb) {
  D.addEventListener('click', function (e) {
    var z = e.target.closest('.zoom');
    if (!z) return;
    var src = z.getAttribute('data-shot'); if (!src) return;
    e.preventDefault();
    var fig = z.closest('figure'), cap = fig && fig.querySelector('figcaption'), img = z.querySelector('img');
    opener = z;
    lbi.src = src; lbi.alt = img ? img.alt : '';
    lbc.textContent = cap ? cap.textContent.trim() : '';
    lb.hidden = false; D.body.classList.add('lb-open');
    lb.querySelector('.lbx').focus();
  });
  lb.addEventListener('click', function (e) { if (e.target !== lbi) closeLb(); });
  lb.addEventListener('keydown', function (e) { if (e.key === 'Tab') { e.preventDefault(); lb.querySelector('.lbx').focus(); } });
}
D.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape') return;
  if (lb && !lb.hidden) closeLb();
  else if (top && top.classList.contains('open')) menu(false, true);
});

/* ---------- changelog: open the version named in the address ---------- */
function openHash() {
  var id = decodeURIComponent((location.hash || '').slice(1)), el = id && D.getElementById(id);
  if (el && el.tagName === 'DETAILS') el.open = true;
}
openHash(); addEventListener('hashchange', openHash);
})();
