(function () {
'use strict';
var D = document, root = D.documentElement;
root.classList.add('js');
var RM = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- i18n ---------- */
var FR = {
skip:'Aller au contenu',nav_what:'Le projet',nav_features:'Fonctions',nav_how:'Fonctionnement',nav_shots:'Captures',nav_dl:'Télécharger',
kicker:'ARMA 3 · ÉDITEUR EDEN',tagline:'Construisez une mission, ensemble, en temps réel.',
lead:"Plusieurs personnes dans la même session Eden : voyez-vous, déplacez des objets, éditez les attributs, créez des branches et fusionnez, restaurez n'importe quelle version. Un serveur tranche, tout le monde reste synchronisé.",
dl:'Télécharger',src:'GitHub',f1:'Gratuit',f2:'Open source',f3:'Serveur Windows et Linux',
what_h:'Eden, mais pas seul',what_p1:"Eden est un outil pour un seul auteur. EEM en fait un espace partagé : chaque collaborateur ouvre la même mission et voit les changements arriver en direct, avec un marqueur de présence coloré par personne.",
what_p2:"Le serveur fait autorité. Un client ne propose qu'une intention ; le serveur l'ordonne, la vérifie et la diffuse. Deux personnes qui éditent le même objet ne finissent donc jamais avec deux missions différentes.",
n_players:'éditeurs dans une session',n_users:'éditeurs actifs sur un serveur',n_dep:'dépendance npm à l’exécution',
feat_h:"Tout ce qu'il faut à une équipe",
c1h:'Présence en direct',c1p:'Voyez qui est là, où est sa caméra et ce qu’il a sélectionné.',
c2h:'Sync complète des attributs',c2p:'Création, déplacement, suppression, propriétés, inventaires, groupes et skins, arsenal vanilla et ACE.',
c3h:'Branches et fusion',c3p:'Testez une idée sur une copie, puis ramenez les changements, avec une gestion claire des conflits.',
c4h:'Versions et restauration',c4p:'Enregistrez des versions nommées, voyez ce qui a changé et revenez à n’importe laquelle.',
c5h:'Resynchronisation',c5p:'Décalé après un plantage ou un lag ? Un clic reconstruit votre scène depuis le serveur.',
c6h:'Dock Eden natif',c6p:"L'interface vit dans Eden lui-même, pas dans une fenêtre à part.",
c7h:'Ligne de commande',c7p:'Pilotez les sessions, vérifiez l’état et administrez le serveur depuis un terminal.',
c8h:'Application et tableau de bord',c8p:'Une appli pour héberger, rejoindre, gérer les mods et suivre sessions, clients et activité.',
c9h:'Prêt pour le Workshop',c9p:'Packagé comme un mod Arma 3 standard, prêt pour le Steam Workshop.',
c10h:'Auto-hébergé',c10p:'Serveur sous Windows, Linux ou Docker. Vos missions restent à vous.',
how_h:'Comment un changement atteint tout le monde',
s1h:'Vous éditez dans Eden',s1p:"Déplacez une unité, changez un attribut. L'addon en fait une intention.",
s2h:'Le serveur décide',s2p:"Il valide, ordonne et stocke l'opération. Rien n'est cru sur parole du client.",
s3h:'Chacun l’applique',s3p:'Chaque Eden reçoit la même opération dans le même ordre et affiche la même mission.',
shots_h:'En images',sh1:'Historique et versions dans le dock Eden',sh2:'Liste des sessions dans le dock Eden',sh3:"L'appli : rejoindre, héberger ou jouer seul",sh4:'Tableau de bord du serveur',
cap_h:'Combien de personnes ?',cap_p:'Mesuré avec de vraies WebSockets sur un seul thread d’un i7-13700F. La latence de diffusion reste sous 250 ms (p95).',
t1:'Cas',t2:'Limite conseillée',t_a:'Une session',t_a2:'très fluide, 64 est le plafond du protocole',t_b:'Sessions de 6 éditeurs',t_b2:'utilisateurs, ~40 sessions',t_c:'Beaucoup de spectateurs',t_c2:'utilisateurs, 16 sessions de 32',
cap_n:'Serveur seul, sans rendu Eden. Sur un petit VPS monocœur, divisez par 2 à 4.',
dl_h:'Télécharger',d1h:'Installeur (recommandé)',d1p:"<code>EEM-x.y.z-installer.exe</code> : installe l'appli, le mod et le serveur, avec réparation et désinstallation.",
d2h:'Zip',d2p:"Archive portable. Copiez <code>@EEM</code> dans Arma 3 et lancez l'appli où vous voulez.",
d3p:"Abonnez-vous au mod une fois publié. Les autres joueurs ont toujours besoin de l'appli ou d'un serveur joignable.",
dl_btn:'Ouvrir la page des versions',
faq_h:'FAQ',
q1:'Faut-il désactiver BattlEye ?',a1:"Oui. EEM utilise une extension native que BattlEye bloque. Lancez Arma 3 sans BattlEye pour éditer. Éditer dans Eden ne touche pas les serveurs publics.",
q2:'Pare-feu et port ?',a2:"Le serveur écoute sur le port 8090 par défaut (TCP). Ouvrez-le dans le pare-feu et redirigez-le sur votre box si des amis rejoignent par Internet. L'installeur peut ajouter la règle du pare-feu Windows.",
q3:'Quels mods pour tout le monde ?',a3:"La même liste de mods dans chaque Eden, plus le mod EEM. Si quelqu'un n'a pas un mod utilisé par la mission, ses objets ne peuvent pas être créés chez lui.",
q4:'Est-ce gratuit ?',a4:"Oui. Gratuit, open source et auto-hébergé. Pas de compte, pas d'abonnement.",
q5:'Linux ou Docker ?',a5:"Oui. Le serveur est un simple programme Node sans dépendance à l'exécution, et une config Docker est fournie.",
disc:"EEM est un projet communautaire indépendant. Il n'est ni affilié, ni approuvé, ni sponsorisé par Bohemia Interactive. Arma et Eden sont des marques de Bohemia Interactive a.s.",
terms:'Conditions',priv:'Confidentialité'};
var EN = {};
D.querySelectorAll('[data-i18n]').forEach(function (e) { EN[e.getAttribute('data-i18n')] = e.innerHTML; });
var LEGAL = 'https://github.com/FreeProject089/EdenEditorMultiplayer/blob/main/docs/legal/';
function setLang(l) {
  root.lang = l;
  D.querySelectorAll('[data-i18n]').forEach(function (e) {
    var k = e.getAttribute('data-i18n'); var v = l === 'fr' ? FR[k] : EN[k];
    if (v != null) e.innerHTML = v;
  });
  D.getElementById('lang').textContent = l === 'fr' ? 'EN' : 'FR';
  D.getElementById('terms').href = LEGAL + (l === 'fr' ? 'TERMS_FR.md' : 'TERMS.md');
  D.getElementById('priv').href = LEGAL + (l === 'fr' ? 'PRIVACY_FR.md' : 'PRIVACY.md');
  try { localStorage.setItem('eem-site-lang', l); } catch (e) { /* private mode */ }
}
var lang = 'en';
try { lang = localStorage.getItem('eem-site-lang') || ''; } catch (e) { lang = ''; }
if (lang !== 'en' && lang !== 'fr') lang = (navigator.language || '').slice(0, 2) === 'fr' ? 'fr' : 'en';
if (lang === 'fr') setLang('fr'); else D.getElementById('terms');
D.getElementById('lang').addEventListener('click', function () { setLang(root.lang === 'fr' ? 'en' : 'fr'); });

/* ---------- version (synced from version.json by the pages workflow) ---------- */
fetch('version.json').then(function (r) { return r.json(); }).then(function (v) {
  if (v && v.addon) D.querySelectorAll('.ver').forEach(function (e) { e.textContent = v.addon; });
}).catch(function () { /* keep the hardcoded value */ });

/* ---------- nav + reveal ---------- */
var nav = D.getElementById('nav');
function onScroll() { nav.classList.toggle('solid', window.scrollY > 30); }
addEventListener('scroll', onScroll, { passive: true }); onScroll();
var rv = D.querySelectorAll('.rv');
if ('IntersectionObserver' in window && !RM) {
  var io = new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
  }, { threshold: 0.12 });
  rv.forEach(function (e) { io.observe(e); });
} else rv.forEach(function (e) { e.classList.add('in'); });

/* ---------- lightbox ---------- */
var lb = D.getElementById('lb'), lbi = lb.querySelector('img'), lastFocus = null;
function closeLb() { lb.hidden = true; if (lastFocus) lastFocus.focus(); }
D.querySelectorAll('.shot').forEach(function (b) {
  b.addEventListener('click', function () {
    lastFocus = b; lbi.src = b.getAttribute('data-src'); lbi.alt = b.querySelector('img').alt; lb.hidden = false;
    lb.querySelector('.x').focus();
  });
});
lb.addEventListener('click', closeLb);
addEventListener('keydown', function (e) { if (e.key === 'Escape' && !lb.hidden) closeLb(); });

/* ---------- procedural noise ---------- */
function hash(x, y, s) { var h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
function vnoise(x, y, s) {
  var xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  var u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  var a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, s, o) { var t = 0, a = 0.5, f = 1; for (var i = 0; i < o; i++) { t += a * vnoise(x * f, y * f, s + i); f *= 2; a *= 0.5; } return t; }

/* ---------- generated terrain slides (shaded relief) ---------- */
var PALS = [
  [[18,24,22],[44,62,38],[112,128,64],[176,170,120],[226,224,210]],
  [[14,20,26],[38,56,66],[84,108,100],[150,150,112],[214,210,190]],
  [[20,18,14],[58,50,30],[118,98,52],[170,146,84],[224,214,176]]
];
function ramp(p, t) { t = Math.max(0, Math.min(0.9999, t)) * (p.length - 1); var i = t | 0, f = t - i; return [0, 1, 2].map(function (k) { return p[i][k] + (p[i + 1][k] - p[i][k]) * f; }); }
function terrain(seed, pal) {
  var W = 480, H = 300, c = D.createElement('canvas'); c.width = W; c.height = H;
  var g = c.getContext('2d'), im = g.createImageData(W, H), h = new Float32Array(W * H), sc = 0.006;
  for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
    var n = fbm(x * sc + seed, y * sc, seed, 4); h[y * W + x] = Math.pow(n, 1.5) * 1.7;
  }
  for (y = 1; y < H - 1; y++) for (x = 1; x < W - 1; x++) {
    var i = y * W + x, dx = h[i + 1] - h[i - 1], dy = h[i + W] - h[i - W];
    var sh = Math.max(0, Math.min(1.4, 0.8 + (-dx - dy) * 22)), col = ramp(PALS[pal], h[i]), o = i * 4;
    var sea = h[i] < 0.2;
    if (sea) col = [14, 22, 30];
    var k = sea ? 1 : 0.45 + sh * 0.6;
    im.data[o] = col[0] * k; im.data[o + 1] = col[1] * k; im.data[o + 2] = col[2] * k; im.data[o + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  return c.toDataURL('image/jpeg', 0.82);
}
var slidesEl = D.getElementById('slides'), slideEls = [], cur = 0, timer;
function addSlide(url) { var d = D.createElement('div'); d.className = 'slide'; d.style.backgroundImage = 'url("' + url + '")'; slidesEl.appendChild(d); slideEls.push(d); }
function show(i) { slideEls.forEach(function (s, k) { s.classList.remove('on'); if (k === i) { void s.offsetWidth; s.classList.add('on'); } }); }
function startShow() {
  show(0); if (RM || slideEls.length < 2) return;
  timer = setInterval(function () { cur = (cur + 1) % slideEls.length; show(cur); }, 8000);
}
[[3, 0], [17, 1], [41, 2]].forEach(function (a) { addSlide(terrain(a[0], a[1])); });
fetch('img/bg/slides.json').then(function (r) { return r.json(); }).then(function (j) {
  (j.images || []).forEach(function (f) { if (/^[\w.\-]+$/.test(f)) addSlide('img/bg/' + f); });
}).catch(function () { }).then(startShow);

/* ---------- animated topographic contours (marching squares) ---------- */
var cv = D.getElementById('topo'), cx = cv.getContext('2d'), CELL = 12, cols, rows, vis = true, t0 = 0, last = 0;
function size() { var r = cv.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2); cv.width = r.width * d; cv.height = r.height * d; cx.setTransform(d, 0, 0, d, 0, 0); cols = Math.ceil(r.width / CELL) + 1; rows = Math.ceil(r.height / CELL) + 1; }
function lerp(a, b, l) { return (l - a) / (b - a); }
function draw(t) {
  var w = cv.clientWidth, h = cv.clientHeight; cx.clearRect(0, 0, w, h);
  var f = new Float32Array(cols * rows), sc = 0.045 * CELL / 12 * 1.0;
  for (var y = 0; y < rows; y++) for (var x = 0; x < cols; x++) f[y * cols + x] = fbm(x * sc * 1.0 + t * 0.02 + 5, y * sc * 1.0 - t * 0.012, 9, 4);
  cx.lineWidth = 1.2; cx.lineCap = 'round';
  for (var L = 0; L < 14; L++) {
    var lv = 0.22 + L * 0.04; cx.strokeStyle = (L % 4 === 0) ? 'rgba(195,224,74,.95)' : 'rgba(163,191,53,.55)'; cx.beginPath();
    for (y = 0; y < rows - 1; y++) for (x = 0; x < cols - 1; x++) {
      var a = f[y * cols + x], b = f[y * cols + x + 1], c = f[(y + 1) * cols + x + 1], d = f[(y + 1) * cols + x];
      var m = (a > lv ? 8 : 0) | (b > lv ? 4 : 0) | (c > lv ? 2 : 0) | (d > lv ? 1 : 0);
      if (m === 0 || m === 15) continue;
      var px = x * CELL, py = y * CELL;
      var T = [px + lerp(a, b, lv) * CELL, py], R = [px + CELL, py + lerp(b, c, lv) * CELL], B = [px + lerp(d, c, lv) * CELL, py + CELL], Lf = [px, py + lerp(a, d, lv) * CELL];
      var S = { 1: [Lf, B], 2: [B, R], 3: [Lf, R], 4: [T, R], 6: [T, B], 7: [T, Lf], 8: [T, Lf], 9: [T, B], 11: [T, R], 12: [Lf, R], 13: [B, R], 14: [Lf, B] }[m];
      var segs = m === 5 ? [[T, Lf], [B, R]] : m === 10 ? [[T, R], [Lf, B]] : [S];
      for (var q = 0; q < segs.length; q++) { cx.moveTo(segs[q][0][0], segs[q][0][1]); cx.lineTo(segs[q][1][0], segs[q][1][1]); }
    }
    cx.stroke();
  }
}
function frame(ts) {
  if (vis && ts - last > 66) { last = ts; draw(ts / 1000); }
  requestAnimationFrame(frame);
}
size(); draw(0);
addEventListener('resize', function () { size(); draw(last / 1000); });
if (!RM) {
  requestAnimationFrame(frame);
  if ('IntersectionObserver' in window) new IntersectionObserver(function (e) { vis = e[0].isIntersecting; }).observe(cv);
}
})();
