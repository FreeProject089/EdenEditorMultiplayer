/* Docs pages (built into site/js/docs.<hash>.js by tools/build_site_docs.cjs). Runs after site4.js.
   Language: a page in both languages goes to its twin when the EN / FR switch is clicked; a page in one language
   stays and swaps the sidebar links. Search: full text over search.json, offline, "/" or Ctrl+K. Also the phone
   drawer, heading links, code copy buttons and the "On this page" scroll-spy. */
(function () {
'use strict';
var D = document, R = D.documentElement;
var own = R.getAttribute('data-doc-lang'), twin = R.getAttribute('data-twin');
var fr = function () { return R.lang === 'fr'; };
var T = {
  en: { none: 'No match.', copy: 'Copy', copied: 'Copied', link: 'Link copied', page: 'page' },
  fr: { none: 'Aucun résultat.', copy: 'Copier', copied: 'Copié', link: 'Lien copié', page: 'page' }
};
var tr = function (k) { return T[fr() ? 'fr' : 'en'][k]; };

/* ---------- language ---------- */
function pressed(l) { D.querySelectorAll('#lang button, .foot-lang button').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-l') === l ? 'true' : 'false'); }); }
function relink() {
  var f = fr();
  D.querySelectorAll('a[data-fr]').forEach(function (a) { a.setAttribute('href', f ? a.getAttribute('data-fr') : a.getAttribute('data-en')); });
}
if (twin && own && R.lang !== own) { R.lang = own; pressed(own); D.dispatchEvent(new CustomEvent('eem-lang', { detail: own })); }
relink();
/* The same section on the other language's page: headings carry their twin's id in data-tw. */
function twinHash() {
  var id = decodeURIComponent((location.hash || '').slice(1)), h = id && D.getElementById(id);
  var tw = h && h.getAttribute('data-tw');
  return tw ? '#' + tw : (id && !h ? location.hash : '');
}
(function () {
  var id = decodeURIComponent((location.hash || '').slice(1));
  if (!id || D.getElementById(id)) return;
  var h = D.querySelector('[data-tw="' + id.replace(/["\\]/g, '') + '"]');
  if (!h) return;
  try { history.replaceState(null, '', '#' + h.id); } catch (e) { /* file: */ }
  h.scrollIntoView();
})();
D.querySelectorAll('#lang button, .foot-lang button').forEach(function (b) {
  b.addEventListener('click', function () {
    var l = b.getAttribute('data-l') === 'fr' ? 'fr' : 'en';
    if (twin && l !== own) { location.href = twin + twinHash(); return; }
    relink();
  });
});

/* ---------- search ---------- */
var idx = null, loading = false, waiting = [];
function load(cb) {
  if (idx) return cb();
  waiting.push(cb);
  if (loading) return;
  loading = true;
  fetch('search.json').then(function (r) { return r.json(); }).then(function (j) { idx = j; }).catch(function () { idx = []; }).then(function () { waiting.splice(0).forEach(function (f) { f(); }); });
}
function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function norm(s) { return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
function mark(text, words) {
  var n = norm(text), r = [];
  if (n.length !== text.length) return esc(text);
  words.forEach(function (w) { var from = 0, i; while (w && (i = n.indexOf(w, from)) >= 0 && r.length < 12) { r.push([i, i + w.length]); from = i + w.length; } });
  r.sort(function (a, b) { return a[0] - b[0]; });
  var out = '', pos = 0;
  r.forEach(function (x) { if (x[0] < pos) return; out += esc(text.slice(pos, x[0])) + '<mark>' + esc(text.slice(x[0], x[1])) + '</mark>'; pos = x[1]; });
  return out + esc(text.slice(pos));
}
function snippet(text, words) {
  var n = norm(text), at = -1;
  words.forEach(function (w) { var i = n.indexOf(w); if (i >= 0 && (at < 0 || i < at)) at = i; });
  if (at < 0) return text.slice(0, 140) + (text.length > 140 ? '…' : '');
  var s = Math.max(0, at - 50), e = Math.min(text.length, at + 110);
  return (s > 0 ? '…' : '') + text.slice(s, e) + (e < text.length ? '…' : '');
}
function search(q) {
  var words = norm(q).split(/\s+/).filter(Boolean), L = fr() ? 'fr' : 'en', out = [];
  if (!words.length) return { words: words, hits: out };
  idx.forEach(function (p) {
    if (p.l !== L && p.x) return; // the other language's copy of a translated page
    var title = norm(p.t), all = title + ' ' + p.s.map(function (s) { return norm(s[0] + ' ' + s[2]); }).join(' ');
    for (var i = 0; i < words.length; i++) if (all.indexOf(words[i]) < 0) return;
    var score = 0, secs = [];
    words.forEach(function (w) { if (title.indexOf(w) >= 0) score += 20; });
    p.s.forEach(function (s) {
      var h = norm(s[0]), b = norm(s[2]), sc = 0;
      words.forEach(function (w) { if (h.indexOf(w) >= 0) sc += 6; if (b.indexOf(w) >= 0) sc += 2; });
      if (sc) secs.push({ s: s, sc: sc });
    });
    secs.sort(function (a, b) { return b.sc - a.sc; });
    score += secs.length ? secs[0].sc : 0;
    out.push({ p: p, score: score, secs: secs.slice(0, 3) });
  });
  out.sort(function (a, b) { return b.score - a.score; });
  return { words: words, hits: out.slice(0, 8) };
}
var boxes = D.querySelectorAll('.dsearch');
boxes.forEach(function (box) {
  var q = box.querySelector('input'), res = box.parentNode.querySelector('.dres'), active = -1, links = [];
  if (!q || !res) return;
  function placeholder() { q.placeholder = fr() ? q.getAttribute('data-ph-fr') : q.getAttribute('data-ph-en'); q.setAttribute('aria-label', q.placeholder); }
  placeholder(); D.addEventListener('eem-lang', placeholder);
  function set(n) {
    active = n;
    links.forEach(function (a, i) { a.classList.toggle('on', i === n); a.setAttribute('aria-selected', i === n ? 'true' : 'false'); });
    if (links[n]) { links[n].scrollIntoView({ block: 'nearest' }); q.setAttribute('aria-activedescendant', links[n].id); }
  }
  function close() { res.hidden = true; q.setAttribute('aria-expanded', 'false'); q.removeAttribute('aria-activedescendant'); active = -1; links = []; }
  function run() {
    var v = q.value.trim();
    if (!v) { close(); return; }
    var r = search(v), n = 0, w = r.words;
    res.innerHTML = r.hits.length ? r.hits.map(function (h) {
      var p = h.p, rows = h.secs.length ? h.secs : [{ s: ['', '', p.s.length ? p.s[0][2] : ''] }];
      return '<div class="rg" role="group" aria-label="' + esc(p.t) + '"><p class="rgt">' + mark(p.t, w) + ' <small>' + esc(Array.isArray(p.g) ? p.g[fr() ? 1 : 0] : p.g) + '</small></p>' +
        rows.map(function (o) {
          var s = o.s, id = 'dr' + box.getAttribute('data-n') + '-' + (n++);
          return '<a role="option" id="' + id + '" href="' + esc(p.u + (s[1] ? '#' + s[1] : '')) + '">' + (s[0] ? '<b>' + mark(s[0], w) + '</b>' : '') + '<small>' + mark(snippet(s[2], w), w) + '</small></a>';
        }).join('') + '</div>';
    }).join('') : '<p class="none">' + tr('none') + '</p>';
    links = Array.prototype.slice.call(res.querySelectorAll('a'));
    res.hidden = false; q.setAttribute('aria-expanded', 'true');
    set(links.length ? 0 : -1);
  }
  q.addEventListener('input', function () { load(run); });
  q.addEventListener('focus', function () { if (q.value.trim()) load(run); });
  q.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (links.length) set((active + 1) % links.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (links.length) set((active - 1 + links.length) % links.length); }
    else if (e.key === 'Enter') { if (links[active]) { e.preventDefault(); location.href = links[active].getAttribute('href'); } }
    else if (e.key === 'Escape') { if (q.value) { q.value = ''; close(); } else q.blur(); }
  });
  res.addEventListener('click', function (e) { if (e.target.closest('a')) closeDrawer(); });
  D.addEventListener('click', function (e) { if (!box.contains(e.target) && !res.contains(e.target)) close(); });
});

/* ---------- phone drawer ---------- */
var nav = D.getElementById('dnav'), scrim = D.querySelector('.dscrim'), menuBtn = D.querySelector('.dmenu');
function drawerShown() { return D.body.classList.contains('dopen'); }
function openDrawer(focusSearch) {
  if (!nav || !scrim) return;
  D.body.classList.add('dopen'); scrim.hidden = false;
  if (menuBtn) menuBtn.setAttribute('aria-expanded', 'true');
  var f = focusSearch ? nav.querySelector('.dsearch input') : (nav.querySelector('[aria-current="page"]') || nav.querySelector('a'));
  setTimeout(function () { if (f) f.focus(); }, 30);
}
function closeDrawer() {
  if (!drawerShown()) return;
  D.body.classList.remove('dopen'); if (scrim) scrim.hidden = true;
  if (menuBtn) { menuBtn.setAttribute('aria-expanded', 'false'); menuBtn.focus(); }
}
if (menuBtn) menuBtn.addEventListener('click', function () { openDrawer(false); });
var sBtn = D.querySelector('.dsbtn'); if (sBtn) sBtn.addEventListener('click', function () { openDrawer(true); });
var cBtn = D.querySelector('.dclose'); if (cBtn) cBtn.addEventListener('click', closeDrawer);
if (scrim) scrim.addEventListener('click', closeDrawer);
D.addEventListener('keydown', function (e) { if (e.key === 'Escape' && drawerShown()) closeDrawer(); });
if (nav) nav.addEventListener('click', function (e) { var a = e.target.closest('a'); if (a && !a.closest('.dres')) closeDrawer(); });

/* "/" or Ctrl+K: focus the search (the big one on the docs home, else the sidebar one). */
D.addEventListener('keydown', function (e) {
  var k = (e.key || '').toLowerCase();
  var slash = k === '/' && !e.ctrlKey && !e.metaKey && !e.altKey, ck = k === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey;
  if (!slash && !ck) return;
  var t = e.target, tag = t && t.tagName;
  if (slash && (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable))) return;
  var big = D.querySelector('.dsearch.big input');
  var q = big && big.offsetParent ? big : D.querySelector('.dnav .dsearch input');
  if (!q) return;
  e.preventDefault();
  if (!q.offsetParent && nav) openDrawer(true);
  q.focus(); q.select();
});

/* ---------- heading links: click copies the address of the section ---------- */
D.querySelectorAll('.doc .ha').forEach(function (a) {
  a.addEventListener('click', function (e) {
    e.preventDefault();
    var h = a.getAttribute('href'), url = location.href.split('#')[0] + h;
    try { history.replaceState(null, '', h); } catch (x) { location.hash = h; }
    var tg = D.getElementById(h.slice(1)); if (tg) tg.scrollIntoView();
    var done = function () { a.classList.add('ok'); a.setAttribute('title', tr('link')); setTimeout(function () { a.classList.remove('ok'); a.removeAttribute('title'); }, 1400); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, function () {}); else done();
  });
});

/* ---------- code blocks: copy ---------- */
D.querySelectorAll('.cb .cp').forEach(function (b) {
  b.addEventListener('click', function () {
    var pre = b.closest('.cb').querySelector('pre'), t = pre ? pre.textContent : '';
    var done = function () { b.classList.add('ok'); b.setAttribute('aria-label', tr('copied')); setTimeout(function () { b.classList.remove('ok'); b.removeAttribute('aria-label'); }, 1400); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, function () {});
  });
});

/* ---------- "On this page": highlight the section being read (h2 and h3) ---------- */
var tocLinks = D.querySelectorAll('.toc a, .tocm a');
if (tocLinks.length) {
  var map = {};
  tocLinks.forEach(function (a) { var id = a.getAttribute('href').slice(1); (map[id] = map[id] || []).push(a); });
  var heads = Array.prototype.filter.call(D.querySelectorAll('.doc h2[id], .doc h3[id]'), function (h) { return map[h.id]; });
  var cur = null;
  var spy = function () {
    var pick = null;
    heads.forEach(function (h) { if (h.getBoundingClientRect().top <= 130) pick = h; });
    var id = pick ? pick.id : null;
    if (id === cur) return;
    if (cur && map[cur]) map[cur].forEach(function (a) { a.classList.remove('on'); a.removeAttribute('aria-current'); });
    if (id) map[id].forEach(function (a) { a.classList.add('on'); a.setAttribute('aria-current', 'location'); });
    cur = id;
  };
  var busy = false;
  addEventListener('scroll', function () { if (!busy) { busy = true; requestAnimationFrame(function () { busy = false; spy(); }); } }, { passive: true });
  spy();
  var tm = D.querySelector('.tocm'); if (tm) tm.addEventListener('click', function (e) { if (e.target.closest('a')) tm.open = false; });
}
})();
