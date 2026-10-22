(function () {
'use strict';
/* Set this to the real invite once it exists. While it is the placeholder, Discord links open a notice instead. */
var DISCORD_URL = 'https://discord.gg/xxxx';
var DISCORD_PLACEHOLDER = 'https://discord.gg/xxxx';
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
n_players:'éditeurs par session (plafond du protocole)',n_players_s:'Source : docs/CAPACITY.md, limite du protocole.',n_users:'éditeurs actifs sur un serveur, en sessions de 6',n_users_s:'Mesuré sur un i7-13700F, docs/CAPACITY.md, arrondi vers le bas.',n_at:'autotests en jeu réussis, 0 échec, 10 ignorés',n_at_s:'Vrai run Eden, RPT d’Arma 3 du 2026-10-20.',n_dep:'dépendance npm à l’exécution dans le serveur',n_dep_s:'Source : server/package.json n’en liste aucune.',
nav_tech:'Technique',how_sub:'Le serveur est l’unique point d’ordre. Eden lui parle par une extension qui ne fait que du transport.',
fl1:'Votre Eden + addon',fl1c:'Adaptateur SQF. OnHistoryChange, diff, une opération par édition.',fl2:'DLL d’extension',fl2c:'Transport seul : pas d’accès mémoire, pas de hooks. Envoie et lit les trames.',
fl3:'Serveur faisant autorité',fl3c:'Valide, écarte les operationId en double, estampille la révision suivante.',
fl3a:'<b>Branches</b> : chaque membre sur la sienne ; une fusion rejoue en nouvelles révisions.',fl3b:'<b>Versions</b> : snapshots enregistrés (10 max), restauration à la demande.',fl3d:'<b>Journal d’ops</b> : JSONL sur disque, rejoindre = dernier snapshot + ops suivantes.',
fl4:'Les autres membres',fl4c:'Même opération, même ordre, appliquée dans leur Eden. Seuls les membres de cette branche la reçoivent.',
how_n:'Sources : docs/ARCHITECTURE.md, docs/PROTOCOL.md, docs/BRANCHES.md.',how_l:'Détails techniques',
sh1:'Jouer : rejoindre par code, héberger depuis ce PC, ou ouvrir Eden seul.',sh2:'Mods : la liste de mods à charger, vérifiée avant le lancement.',sh3:'Console : la ligne de commande eem et ses exemples.',sh4:'Serveur : état, sessions et sortie du serveur.',
sh_n:'Captures de l’appli v0.4.1, prises sur un vrai launcher avec un serveur de test (tools/launcher_shots.mjs).',
cap_p:'Vraies WebSockets et protocole v:1, serveur dans son propre processus (bench/capacity.mjs). Réussite = p95 de diffusion sous 250 ms, aucune erreur.',
t3:'Diffusion p95',t4:'Limite conseillée',t_ed:'éditeurs',t_a2:'(64 = plafond du protocole)',t_b1:'éditeurs, 22 sessions',t_c1:'utilisateurs, 16 sessions',t2:'Testé',
cap_n:'Mesuré sur : Intel Core i7-13700F, 32 Go, Windows 11, Node 24.14, un thread serveur (docs/CAPACITY.md, bench/results/capacity*.json). Un autotest Arma tournait sur la même machine : près de la limite, les points varient d’un run à l’autre. Le serveur seul : pas de rendu Eden. Sur un petit VPS monocœur, divisez par 2 à 4 et relancez le bench.',
v1p:'Autotest en jeu, réussis / échecs / ignorés, dans un vrai Eden. Mesuré le 2026-10-20, ligne RPT d’Arma 3 <code>DONE pass=108 fail=0 skip=10</code>.',v2p:'Fichiers de test protocole et serveur exécutés, aucun en échec (<code>node tests/run.ts</code>, niveau rapide, 2026-10-21).',
d1p:'<code>EEM-0.4.1-installer.exe</code>, 41,5 Mo. Installe l’appli, le mod et le serveur, avec réparation et désinstallation.',
d2p:'<code>EEM-0.4.1.zip</code>, 2,1 Mo. Copiez <code>@EEM</code> dans Arma 3 et lancez l’appli où vous voulez. Aussi : <code>.msi</code> 28,3 Mo, <code>-setup.exe</code> 23,8 Mo, serveur Linux <code>tar.gz</code> 0,14 Mo.',
d3p:'Le packaging est prêt, mais le mod n’est pas encore publié. Les autres joueurs ont toujours besoin de l’appli ou d’un serveur joignable.',
dl_n:'Tailles des fichiers v0.4.1 de dist/, construits le 2026-10-21. Les sommes SHA-256 sont dans dist/SHA256SUMS et sur la page de la version.',
q6:'Où trouver de l’aide ?',a6:'Ouvrez une issue sur GitHub, ou demandez sur Discord une fois le serveur ouvert. Indiquez votre version et le journal EEM de l’appli.',
dc_t:'Pas de Discord pour le moment',dc_p:'Il n’y a pas encore de serveur Discord. Pour une question ou de l’aide, ouvrez une issue sur GitHub.',dc_x:'Fermer',
terms:'Conditions',priv:'Confidentialité'};
if (window.EEM_FR_EXTRA) for (var kk in window.EEM_FR_EXTRA) FR[kk] = window.EEM_FR_EXTRA[kk];
var EN = {};
D.querySelectorAll('[data-i18n]').forEach(function (e) { EN[e.getAttribute('data-i18n')] = e.innerHTML; });
var LEGAL = 'https://github.com/FreeProject089/EdenEditorMultiplayer/blob/main/docs/legal/';
function setLang(l) {
  root.lang = l;
  D.querySelectorAll('[data-i18n]').forEach(function (e) {
    var k = e.getAttribute('data-i18n'); var v = l === 'fr' ? FR[k] : EN[k];
    if (v != null) e.innerHTML = v;
  });
  var lg = D.getElementById('lang'); if (lg) lg.textContent = l === 'fr' ? 'EN' : 'FR';
  var tm = D.getElementById('terms'), pv = D.getElementById('priv');
  if (tm) tm.href = LEGAL + (l === 'fr' ? 'TERMS_FR.md' : 'TERMS.md');
  if (pv) pv.href = LEGAL + (l === 'fr' ? 'PRIVACY_FR.md' : 'PRIVACY.md');
  document.dispatchEvent(new CustomEvent('eem-lang', { detail: l }));
  try { localStorage.setItem('eem-site-lang', l); } catch (e) { /* private mode */ }
}
var lang = 'en';
try { lang = localStorage.getItem('eem-site-lang') || ''; } catch (e) { lang = ''; }
if (lang !== 'en' && lang !== 'fr') lang = (navigator.language || '').slice(0, 2) === 'fr' ? 'fr' : 'en';
if (lang === 'fr') setLang('fr'); else D.getElementById('terms');
var lgb = D.getElementById('lang'); if (lgb) lgb.addEventListener('click', function () { setLang(root.lang === 'fr' ? 'en' : 'fr'); });

/* ---------- version (synced from version.json by the pages workflow) ---------- */
fetch('version.json').then(function (r) { return r.json(); }).then(function (v) {
  if (v && v.addon) D.querySelectorAll('.ver').forEach(function (e) { e.textContent = v.addon; });
}).catch(function () { /* keep the hardcoded value */ });

/* ---------- releases: open the version named in the URL ---------- */
function openRel() { var h = decodeURIComponent((location.hash || "").slice(1)); var e = h && D.getElementById(h); if (e && e.tagName === "DETAILS") { e.open = true; setTimeout(function () { e.scrollIntoView(); }, 30); } }
openRel(); addEventListener("hashchange", openRel);

/* ---------- mobile menu ---------- */
var burger = D.getElementById('burger');
if (burger) {
  var nv = D.getElementById('nav');
  var setMenu = function (o) { nv.classList.toggle('open', o); burger.setAttribute('aria-expanded', o ? 'true' : 'false'); };
  burger.addEventListener('click', function () { setMenu(!nv.classList.contains('open')); });
  D.querySelectorAll('#mainnav a').forEach(function (a) { a.addEventListener('click', function () { setMenu(false); }); });
  addEventListener('keydown', function (e) { if (e.key === 'Escape' && nv.classList.contains('open')) { setMenu(false); burger.focus(); } });
  addEventListener('resize', function () { if (window.innerWidth > 820) setMenu(false); });
}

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

/* ---------- phone tab bar: highlight the current page or section ---------- */
var tabEls = D.querySelectorAll('#tabbar a');
function setTab(k) { tabEls.forEach(function (a) { if (a.getAttribute('data-tab') === k) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); }); }
if (tabEls.length) {
  var pth = location.pathname;
  if (/releases\.html$/.test(pth)) setTab('releases');
  else if (/\/docs\//.test(pth) || /tech\.html$/.test(pth)) setTab('docs');
  else if (D.getElementById('what')) {
    var MAP = [['top', 'home'], ['what', 'home'], ['features', 'features'], ['how', 'features'], ['shots', 'features'], ['capacity', 'features'], ['download', 'download'], ['releases', 'releases'], ['faq', '']];
    var spyBusy = false;
    var spy = function () {
      spyBusy = false; var cur = 'home';
      for (var i = 0; i < MAP.length; i++) { var s = D.getElementById(MAP[i][0]); if (s && s.getBoundingClientRect().top <= innerHeight * 0.4) cur = MAP[i][1]; }
      setTab(cur);
    };
    addEventListener('scroll', function () { if (!spyBusy) { spyBusy = true; requestAnimationFrame(spy); } }, { passive: true });
    spy();
  }
}

/* ---------- lightbox ---------- */
var lb = D.getElementById('lb'), lbi = lb && lb.querySelector('img'), lastFocus = null;
function closeLb() { lb.hidden = true; if (lastFocus) lastFocus.focus(); }
D.querySelectorAll('.shot').forEach(function (b) {
  b.addEventListener('click', function () {
    lastFocus = b; lbi.src = b.getAttribute('data-src'); lbi.alt = b.querySelector('img').alt; lb.hidden = false;
    lb.querySelector('.x').focus();
  });
});
if (lb) { lb.addEventListener('click', closeLb);
addEventListener('keydown', function (e) { if (e.key === 'Escape' && !lb.hidden) closeLb(); }); }


/* ---------- Discord links ---------- */
var dlg = D.getElementById('dlg'), dlgFrom = null;
function dlgOpen(from) { if (!dlg) return; dlgFrom = from; dlg.hidden = false; D.getElementById('dlgx').focus(); }
function dlgClose() { dlg.hidden = true; if (dlgFrom) dlgFrom.focus(); dlgFrom = null; }
D.querySelectorAll('.js-discord').forEach(function (a) {
  a.href = DISCORD_URL;
  if (DISCORD_URL !== DISCORD_PLACEHOLDER) { a.target = '_blank'; a.rel = 'noopener'; return; }
  a.addEventListener('click', function (e) { e.preventDefault(); dlgOpen(a); });
});
if (dlg) {
  D.getElementById('dlgx').addEventListener('click', dlgClose);
  dlg.addEventListener('mousedown', function (e) { if (e.target === dlg) dlgClose(); });
  addEventListener('keydown', function (e) {
    if (dlg.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); dlgClose(); return; }
    if (e.key === 'Tab') {
      var f = dlg.querySelectorAll('a[href],button'), first = f[0], last = f[f.length - 1];
      if (!dlg.contains(D.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && D.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && D.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
}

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
if (!D.getElementById('topo')) return;
var slidesEl = D.getElementById('slides'), slideEls = [], cur = 0, timer;
function addSlide(url) { var d = D.createElement('div'); d.className = 'slide'; d.style.backgroundImage = 'url("' + url + '")'; slidesEl.appendChild(d); slideEls.push(d); }
// Smooth crossfade: the incoming slide fades in ON TOP of the current one, which stays
// fully visible underneath until the fade is over, so there is never a dark gap.
var zTop = 1, prev = -1;
function show(i) {
  var s = slideEls[i]; if (!s) return;
  s.style.zIndex = ++zTop; s.classList.remove('on'); void s.offsetWidth; s.classList.add('on');
  var old = prev; prev = i;
  if (old >= 0 && old !== i) setTimeout(function () { if (prev !== old) slideEls[old].classList.remove('on'); }, 4200);
}
function startShow() {
  show(0); if (slideEls.length < 2) return; // rotates even with reduced motion: only the zoom is dropped
  timer = setInterval(function () { cur = (cur + 1) % slideEls.length; show(cur); }, 9000);
}
// Real screenshots first. The list is also inlined so the page works opened from disk
// (file:// blocks fetch); slides.json overrides it when served. Generated terrain is
// only the fallback when there is no screenshot at all.
var BG_FALLBACK = ['arma-smoke.webp', 'arma-griffon-k9.webp', 'arma-swim.webp', 'arma-night.webp'];
function useList(list) {
  list = list.slice();
  for (var k = list.length - 1; k > 0; k--) { var r = Math.floor(Math.random() * (k + 1)), t = list[k]; list[k] = list[r]; list[r] = t; }
  list.forEach(function (f) { if (/^[\w.\-]+$/.test(f)) addSlide('img/bg/' + f); });
  if (!slideEls.length) [[3, 0], [17, 1], [41, 2]].forEach(function (a) { addSlide(terrain(a[0], a[1])); });
  startShow();
}
fetch('img/bg/slides.json').then(function (r) { return r.json(); })
  .then(function (j) { useList(j.images || []); }, function () { useList(BG_FALLBACK); });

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
