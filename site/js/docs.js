(function () {
'use strict';
var D = document, fr = function () { return /^fr/i.test(D.documentElement.lang || ''); };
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
  words.forEach(function (w) { var i = w ? n.indexOf(w) : -1; if (i >= 0 && n.length === text.length) r.push([i, i + w.length]); });
  r.sort(function (a, b) { return a[0] - b[0]; });
  var out = '', pos = 0;
  r.forEach(function (x) { if (x[0] < pos) return; out += esc(text.slice(pos, x[0])) + '<mark>' + esc(text.slice(x[0], x[1])) + '</mark>'; pos = x[1]; });
  return out + esc(text.slice(pos));
}

var boxes = D.querySelectorAll('.dsearch');
boxes.forEach(function (box) {
  var q = box.querySelector('.dq'), res = box.nextElementSibling, active = -1, links = [];
  if (!q || !res || !/dres/.test(res.className)) return;
  q.placeholder = fr() ? (q.getAttribute('data-ph-fr') || q.placeholder) : q.placeholder;
  function set(n) {
    active = n;
    links.forEach(function (a, i) { a.classList.toggle('on', i === n); a.setAttribute('aria-selected', i === n ? 'true' : 'false'); });
    if (links[n]) { links[n].scrollIntoView({ block: 'nearest' }); q.setAttribute('aria-activedescendant', links[n].id); }
  }
  function close() { res.hidden = true; q.setAttribute('aria-expanded', 'false'); active = -1; links = []; }
  function run() {
    var v = norm(q.value.trim());
    if (!v) { close(); return; }
    var words = v.split(/\s+/).filter(Boolean), out = [];
    idx.forEach(function (d) {
      var title = norm(d.title + ' ' + d.fr), hay = title + ' ' + norm(d.text), score = 0;
      for (var i = 0; i < words.length; i++) {
        if (hay.indexOf(words[i]) < 0) return;
        if (title.indexOf(words[i]) >= 0) score += 6;
        if (title.indexOf(words[i]) === 0) score += 3;
        score += 1;
      }
      var body = norm(d.text), at = body.indexOf(words[0]);
      var sn = at < 0 ? (fr() ? d.d.fr : d.d.en) : (at > 40 ? '…' : '') + d.text.slice(Math.max(0, at - 40), at + 110);
      out.push({ d: d, score: score, sn: sn });
    });
    out.sort(function (a, b) { return b.score - a.score; });
    var L = fr();
    res.innerHTML = out.length ? out.slice(0, 8).map(function (o, i) {
      return '<a role="option" id="dr' + i + '" href="' + esc(o.d.slug) + '.html"><b>' + mark(L ? o.d.fr : o.d.title, words) + '</b><em>' + esc(L ? o.d.gf : o.d.g) + '</em><small>' + mark(o.sn, words) + '</small></a>';
    }).join('') : '<p class="none">' + (L ? 'Aucun résultat.' : 'No match.') + '</p>';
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
  D.addEventListener('click', function (e) { if (!box.contains(e.target) && !res.contains(e.target)) close(); });
});

// "/" focuses the search field (the big one on the home, else the sidebar one), unless you are typing somewhere.
D.addEventListener('keydown', function (e) {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
  var t = e.target, tag = t && t.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
  var q = D.querySelector('.dsearch.big .dq') || D.querySelector('.dq');
  if (!q) return;
  var dd = q.closest('details'); if (dd) dd.open = true;
  e.preventDefault(); q.focus(); q.select();
});

// Sidebar: collapsed on phones.
var dd = D.querySelector('.dd'); if (dd && window.innerWidth < 860) dd.open = false;

// Copy buttons on code blocks.
D.querySelectorAll('.doc pre').forEach(function (pre) {
  var b = D.createElement('button'); b.type = 'button'; b.className = 'cp'; b.textContent = fr() ? 'Copier' : 'Copy';
  b.addEventListener('click', function () {
    var code = pre.querySelector('code'), t = (code || pre).textContent;
    var done = function () { b.classList.add('ok'); b.textContent = fr() ? 'Copié' : 'Copied'; setTimeout(function () { b.classList.remove('ok'); b.textContent = fr() ? 'Copier' : 'Copy'; }, 1400); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, function () {});
  });
  pre.appendChild(b);
});

// "On this page": highlight the section being read.
var tocLinks = D.querySelectorAll('.toc a');
if (tocLinks.length && 'IntersectionObserver' in window) {
  var map = {};
  tocLinks.forEach(function (a) { map[a.getAttribute('href').slice(1)] = a; });
  var heads = Array.prototype.filter.call(D.querySelectorAll('.doc h2[id]'), function (h) { return map[h.id]; });
  var cur = null;
  var spy = function () {
    var y = 120, pick = null;
    heads.forEach(function (h) { if (h.getBoundingClientRect().top <= y) pick = h; });
    var a = pick ? map[pick.id] : null;
    if (a !== cur) { if (cur) cur.classList.remove('on'); if (a) a.classList.add('on'); cur = a; }
  };
  var busy = false;
  addEventListener('scroll', function () { if (!busy) { busy = true; requestAnimationFrame(function () { busy = false; spy(); }); } }, { passive: true });
  spy();
}
})();
