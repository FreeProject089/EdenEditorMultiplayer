(function () {
'use strict';
var q = document.getElementById('dq'), res = document.getElementById('dres'), list = document.getElementById('dlist');
if (!q) return;
var dd = document.querySelector('.dd'); if (dd && window.innerWidth < 760) dd.open = false;
var idx = null, loading = false;
function load(cb) {
  if (idx) return cb();
  if (loading) return;
  loading = true;
  fetch('search.json').then(function (r) { return r.json(); }).then(function (j) { idx = j; cb(); }).catch(function () { idx = []; cb(); });
}
function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function run() {
  var v = q.value.trim().toLowerCase();
  if (!v) { res.hidden = true; list.hidden = false; return; }
  var words = v.split(/\s+/), out = [];
  idx.forEach(function (d) {
    var hay = (d.title + ' ' + d.text).toLowerCase(), score = 0;
    for (var i = 0; i < words.length; i++) { if (hay.indexOf(words[i]) < 0) return; if (d.title.toLowerCase().indexOf(words[i]) >= 0) score += 5; score += 1; }
    var at = hay.indexOf(words[0], d.title.length), sn = at < 0 ? '' : (d.text.slice(Math.max(0, at - d.title.length - 1 - 40), at - d.title.length - 1 + 90) || '');
    out.push({ d: d, score: score, sn: sn });
  });
  out.sort(function (a, b) { return b.score - a.score; });
  res.innerHTML = out.length ? '<ul>' + out.slice(0, 12).map(function (o) { return '<li><a href="' + esc(o.d.slug) + '.html">' + esc(o.d.title) + '</a><small>' + esc(o.sn) + '</small></li>'; }).join('') + '</ul>' : '<p class="none">No match.</p>';
  res.hidden = false; list.hidden = true;
}
q.addEventListener('input', function () { load(run); });
})();
