(function () {
'use strict';
/* EEM site script. The CSP allows no inline script, so all page behaviour lives here.
   Language: English by default. French only after an explicit click on the FR button (stored under
   eem-site-lang2); navigator.language is never read. theme-boot.js applies both choices before the first render. */
/* Set this to the real invite once it exists. While it is the placeholder, Discord links open a notice instead. */
var DISCORD_URL = 'https://discord.gg/xxxx';
var DISCORD_PLACEHOLDER = 'https://discord.gg/xxxx';
var D = document, root = D.documentElement;
root.classList.add('js');
var RM = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
var LANG_KEY = 'eem-site-lang2', THEME_KEY = 'eem-site-theme';

/* ---------- i18n ---------- */
var FR = {
"skip": "Aller au contenu",
"nav_features": "Fonctions",
"nav_how": "Fonctionnement",
"nav_shots": "Captures",
"nav_dl": "Télécharger",
"nav_tech": "Technique",
"kicker": "Arma 3 · éditeur Eden",
"h1": "Construisez une mission Arma 3 <em>ensemble</em>, en temps réel.",
"lead": "Plusieurs personnes éditent la même mission Eden en même temps. Chaque changement passe par un serveur, qui le range dans l’ordre et le transmet : tous les écrans montrent la même mission. Les branches, les versions enregistrées et le dossier de mission suivent.",
"dl": "Télécharger",
"src": "GitHub",
"fine": "Gratuit, code source sur GitHub. Installeur Windows, serveur Linux, sans compte.",
"n_players": "éditeurs dans une même session",
"n_players_s": "La limite par défaut. Toute une unité peut monter la même opération.",
"n_users": "pour qu’une modification arrive chez tous",
"n_users_s": "Mesuré avec 128 éditeurs en même temps.",
"n_at": "éditeurs sur un seul serveur",
"n_at_s": "64 sessions de 6 en même temps, sur un seul processus serveur.",
"n_dep": "paquet tiers dans le serveur",
"n_dep_s": "Du Node simple. Moins à mettre à jour, moins à vérifier.",
"what_h": "Eden, mais pas seul",
"what_p1": "Eden est pensé pour un seul auteur. Avec EEM, chacun ouvre la même mission et voit les autres travailler : où ils sont, ce qu’ils ont sélectionné, chaque modification au moment où elle arrive, chaque personne dans sa couleur.",
"what_p2": "Le serveur fait l’arbitre. Votre Eden dit seulement ce que vous voulez faire ; le serveur le vérifie, le numérote et l’envoie à tous dans le même ordre. Deux personnes qui modifient le même objet ne finissent jamais avec deux missions différentes.",
"feat_h": "Tout ce qu'il faut à une équipe",
"feat_sub": "L’appli, écran par écran. Puis tout le reste.",
"tr1h": "Héberger, rejoindre ou jouer seul",
"tr1p": "Une fenêtre pour rejoindre une session, en héberger une depuis ce PC, ou ouvrir Eden seul.",
"tr1a": "Rejoindre par code",
"tr1b": "Héberger depuis ce PC, en public ou en privé",
"tr1c": "Ouvrir Eden seul, après une vérification rapide de l’installation",
"tr2h": "Voir qui édite",
"tr2p": "Les sessions publiques du serveur, avec ce qu’il faut savoir avant de rejoindre.",
"tr2a": "Le terrain de chaque session",
"tr2b": "Qui l’héberge, et avec quelle version d’EEM",
"tr2c": "Son remplissage et son nombre de branches",
"tr3h": "Connaître sa liste de mods",
"tr3p": "Tous les mods trouvés sur le PC, avec la ligne -mod= que le launcher va construire.",
"tr3a": "Tous les mods trouvés sur ce PC",
"tr3b": "La ligne -mod= exacte, avant le lancement",
"tr3c": "Tout le monde doit avoir la même liste, sinon certains objets n’apparaissent pas",
"tr4h": "Signaler un problème en un clic",
"tr4p": "Un clic crée un zip des journaux, mots de passe et jetons masqués. Rien n’est envoyé : vous choisissez où il va.",
"tr4a": "Tous les journaux Arma 3 et ceux d’EEM",
"tr4b": "Secrets masqués",
"tr4c": "Proposé après une session qui ne s’est pas terminée proprement",
"shots_sub": "Huit vraies captures du launcher. Choisissez-en une, puis suivez les numéros.",
"tr5h": "Pointez-le vers le bon Arma 3",
"tr5p": "Plusieurs installations sur un PC ? Le launcher liste celles qu’il trouve et utilise celle que vous choisissez.",
"tr5a": "Chaque installation d’Arma 3 trouvée sur ce PC",
"tr5b": "Un bouton pour utiliser une installation donnée",
"tr5c": "Versions du client et du serveur côte à côte",
"tr6h": "Lancez le serveur depuis l’appli",
"tr6p": "Démarrez-le, copiez son adresse et lisez sa sortie, sans ouvrir de terminal.",
"tr6a": "État, version et nombre de sessions d’un coup d’œil",
"tr6b": "Un bouton Copier pour l’adresse",
"tr6c": "La sortie du serveur, filtrée par alertes ou erreurs",
"feat_all": "Toutes les fonctions",
"c1h": "Présence en direct",
"c1p": "Voyez qui est là, où est sa caméra et ce qu’il a sélectionné.",
"c2h": "Sync complète des attributs",
"c2p": "Création, déplacement, suppression, attributs, inventaires, groupes, équipages, waypoints et skins, arsenal vanilla et ACE.",
"c3h": "Branches et fusion",
"c3p": "Essayez une idée sur votre branche, puis fusionnez-la. Les conflits sont montrés, jamais cachés.",
"c4h": "Versions et restauration",
"c4p": "Enregistrez des versions nommées, voyez ce qui a changé et revenez à n’importe laquelle.",
"c5h": "Resynchronisation",
"c5p": "Décalé après un plantage ou un lag ? Un clic répare votre scène depuis le serveur.",
"c6h": "Dock Eden natif",
"c6p": "L'interface vit dans Eden lui-même, pas dans une fenêtre à part.",
"c15h": "128 éditeurs par session",
"c15p": "La taille par défaut. Montez jusqu’à 256 une fois votre serveur testé.",
"c7h": "Ligne de commande",
"c7p": "Pilotez les sessions, vérifiez l’état et faites tourner le serveur depuis un terminal.",
"c8h": "Application et tableau de bord",
"c8p": "Une appli pour héberger, rejoindre, gérer les mods et suivre sessions, clients et activité.",
"c11h": "Présence sur la carte et pings",
"c11p": "Voyez les autres sur la carte et pingez un endroit à votre couleur pour tout le monde.",
"c12h": "Contrôle de synchronisation",
"c12p": "Comparez votre mission au serveur et voyez exactement ce qui diffère.",
"c13h": "Rapports de problème",
"c13p": "Un zip avec tous les journaux Arma 3 et ceux d’EEM, secrets masqués, aussi proposé après une session qui ne s’est pas terminée proprement.",
"c10h": "Auto-hébergé",
"c10p": "Votre serveur, vos missions. Rien ne passe par un tiers, sauf si vous mettez en place un tunnel.",
"how_h": "Comment un changement atteint tout le monde",
"how_sub": "Le serveur fixe l’ordre. Eden lui parle par une petite extension qui ne fait que transporter les messages.",
"how_n": "Envie du détail, avec les sources ?",
"how_l": "Lire la page technique",
"shots_h": "En images",
"cap_h": "Combien de personnes sur un serveur ?",
"cap_p": "Vraies connexions, vrai protocole, serveur seul sur sa machine. Un essai réussit quand 95 % des changements arrivent chez tous en moins de 250 ms, sans aucune erreur.",
"t1": "Cas",
"t2": "Testé",
"t3": "Délai pour atteindre tous",
"t4": "Limite conseillée",
"t_a": "Une session",
"t_ed": "éditeurs",
"t_a2": "(défaut ; maximum strict 256)",
"t_a3": "Une session, plus grande",
"t_a4": "256 est à la limite : 25 à 436 ms selon les runs",
"t_b": "Sessions de 6 éditeurs",
"t_b1": "éditeurs, 64 sessions",
"t_b3": "(33 % d’un cœur)",
"t_c": "Beaucoup de spectateurs",
"t_c1": "utilisateurs, 8 sessions de 32",
"t_c3": "(512 testés plus tôt : 20 ms)",
"cap_n": "Mesuré sur un Core i7-13700F, 32 Go, Windows 11, un thread serveur, le 2026-10-22, avec d’autres programmes ouverts : près de la limite, les résultats varient d’un essai à l’autre. Serveur seul, sans rendu Eden. Sur un petit VPS monocœur, divisez par 2 à 4 et relancez le test (détails : docs/CAPACITY.md).",
"v1p": "Vérifications en jeu dans un vrai Eden : 108 réussies, 0 échec, 10 ignorées (2026-10-20).",
"v2p": "Tests du protocole et du serveur : 35 fichiers, aucun en échec (2026-10-22).",
"dl_h": "Télécharger",
"join_h": "Rejoindre sans tunnel",
"join_p": "Un serveur EEM partagé est en marche. Collez cette adresse dans le launcher, sous Rejoindre.",
"join_copy": "Copier",
"faq_h": "FAQ",
"q1": "Faut-il désactiver BattlEye ?",
"a1": "Oui. EEM utilise une extension native que BattlEye bloque. Lancez Arma 3 sans BattlEye pour éditer. Éditer dans Eden ne touche pas les serveurs publics.",
"q2": "Pare-feu et port ?",
"a2": "Le serveur écoute sur le port TCP 8090. La première fois, Windows demande s’il faut l’autoriser : acceptez pour votre réseau. Pour des amis sur Internet, redirigez le port sur votre box ou utilisez le tunnel cloudflared intégré à l’appli (Réglages &gt; Réseau). Ou évitez tout cela : hébergez un serveur EEM partagé pour le groupe et tout le monde le rejoint (voir le guide d’hébergement).",
"q3": "Quels mods pour tout le monde ?",
"a3": "La même liste de mods dans chaque Eden, plus le mod EEM. Si quelqu’un n’a pas un mod utilisé par la mission, ses objets n’apparaîtront pas chez lui.",
"q4": "Est-ce gratuit ?",
"a4": "Oui, pour votre usage personnel non commercial. Le code source est sur GitHub. Pas de compte, pas d’abonnement.",
"q5": "Linux ou Docker ?",
"a5": "Oui. Le serveur est un simple programme Node sans paquet tiers, et une config Docker est fournie.",
"q7": "Comment envoyer mes journaux ?",
"a7": "Dans Eden, ouvrez le menu EEM et choisissez Signaler un problème ; dans l’appli, utilisez le bouton Signaler un problème. EEM crée un zip avec les journaux d’Arma 3 et ceux d’EEM, secrets masqués, et indique où il se trouve. Joignez-le à une issue GitHub. Rien n’est envoyé à votre place.",
"q6": "Où trouver de l’aide ?",
"a6": "Ouvrez une issue sur GitHub avec votre version d’EEM et le zip de Signaler un problème. Discord suivra quand il existera.",
"terms": "Conditions",
"priv": "Confidentialité",
"disc": "EEM est un projet communautaire indépendant. Il n'est ni affilié, ni approuvé, ni sponsorisé par Bohemia Interactive. Arma et Eden sont des marques de Bohemia Interactive a.s.",
"dc_t": "Pas de Discord pour le moment",
"dc_p": "Il n’y a pas encore de serveur Discord. Pour une question ou de l’aide, ouvrez une issue sur GitHub.",
"dc_x": "Fermer",
"ea_pill": "Accès anticipé",
"what_p3": "Vous pouvez partir de l’appli, ou directement du menu principal d’Arma 3 : l’écran EEM liste les sessions de votre serveur et ouvre Eden sur le bon terrain.",
"c16h": "Fichiers de mission",
"c16p": "Scripts, <code>description.ext</code>, tables de textes, images et sons arrivent chez chaque éditeur, avec fusions à trois voies et marqueurs de conflit, façon git.",
"c17h": "Jouer garde la session",
"c17p": "Appuyez sur Jouer dans Eden pour tester, revenez : vous êtes toujours dans la session, avec ce que les autres ont fait entre-temps.",
"c18h": "Rejoindre",
"c18p": "Sorti de la session ? Un clic vous remet dans la dernière, sans retaper le mot de passe.",
"c19h": "Démarrer depuis le menu principal",
"c19p": "Un écran EEM dans le menu principal d’Arma 3 : sessions, terrain, héberger, rejoindre ou reprendre, et Eden s’ouvre sur la bonne carte.",
"c20h": "Serveur partagé",
"c20p": "Hébergez un serveur EEM pour tout le groupe, sous Docker, Linux ou Windows, et chacun le rejoint sans tunnel.",
"c21h": "Serveur durci",
"c21p": "Jeton admin, contrôle de l’origine, taille bornée pour chaque message. Audité à nouveau pour la 0.5.0.",
"ea_h": "Accès anticipé",
"ea_sub": "La 0.5.0 est la première version en accès anticipé. Éditer à plusieurs, branches, versions enregistrées, fichiers de mission, Jouer puis revenir : l’essentiel est en place. Certaines choses vont encore changer, et des bugs restent à trouver, surtout ceux qui n’apparaissent qu’avec beaucoup de monde et beaucoup de mods.",
"ea1h": "À quoi s’attendre",
"ea1p": "Des mises à jour fréquentes, chacune avec ses notes en français et en anglais. Gardez votre propre copie des missions importantes : EEM enregistre des versions sur le serveur, une sauvegarde à vous ne coûte rien.",
"ea2h": "Quelque chose a cassé ?",
"ea2p": "Dans Eden, ouvrez le menu EEM et choisissez Signaler un problème, ou utilisez Signaler un problème dans l’appli. Vous obtenez un zip avec les journaux, mots de passe et jetons masqués. Joignez-le à une issue GitHub avec quelques mots sur ce que vous faisiez.",
"ea3h": "Idées et retours",
"ea3p": "Une fonction qui manque, un écran qui vous perd, un usage dont votre unité a besoin : ouvrez une issue et dites ce que vous essayiez de faire. C’est ce qui nous aide le plus.",
"ea_btn": "Ouvrir une issue GitHub",
"dl_sub": "La plupart des gens veulent l’installeur : il installe l’appli, le mod et le serveur, et sait les réparer ou les retirer ensuite.",
"q8": "Peut-on tester la mission sans quitter la session ?",
"a8": "Oui. Appuyez sur Jouer dans Eden comme d’habitude. De retour dans l’éditeur, EEM reprend la session et applique ce que les autres ont changé pendant que vous jouiez.",
"q9": "Que veut dire « accès anticipé » ici ?",
"a9": "Les fonctions principales sont en place, mais EEM change encore d’une version à l’autre et a encore des bugs que nous n’avons pas rencontrés. Lisez les notes avant de mettre à jour, gardez une copie des missions importantes, et dites-nous ce qui casse."
};
if (window.EEM_FR_EXTRA) for (var kk in window.EEM_FR_EXTRA) FR[kk] = window.EEM_FR_EXTRA[kk];
var EN = {};
D.querySelectorAll('[data-i18n]').forEach(function (e) { EN[e.getAttribute('data-i18n')] = e.innerHTML; });
var LEGAL = 'https://github.com/FreeProject089/EdenEditorMultiplayer/blob/main/docs/legal/';
var UI = { en: { theme: 'Light or dark theme', copied: 'Copied' }, fr: { theme: 'Thème clair ou sombre', copied: 'Copié' } };
/* Apply a language to the page. Never writes to storage: only a click does (see below). */
function applyLang(l) {
  root.lang = l;
  D.querySelectorAll('[data-i18n]').forEach(function (e) {
    var k = e.getAttribute('data-i18n'); var v = l === 'fr' ? FR[k] : EN[k];
    if (v != null) e.innerHTML = v;
  });
  D.querySelectorAll('#lang button, .foot-lang button').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-l') === l ? 'true' : 'false'); });
  D.querySelectorAll('[data-theme-toggle]').forEach(function (b) { b.setAttribute('aria-label', UI[l].theme); b.title = UI[l].theme; });
  var tm = D.getElementById('terms'), pv = D.getElementById('priv');
  if (tm) tm.href = LEGAL + (l === 'fr' ? 'TERMS_FR.md' : 'TERMS.md');
  if (pv) pv.href = LEGAL + (l === 'fr' ? 'PRIVACY_FR.md' : 'PRIVACY.md');
  document.dispatchEvent(new CustomEvent('eem-lang', { detail: l }));
}
var lang = 'en';
try { if (localStorage.getItem(LANG_KEY) === 'fr') lang = 'fr'; } catch (e) { /* storage blocked: stay English */ }
applyLang(lang);
D.querySelectorAll('#lang button, .foot-lang button').forEach(function (b) {
  b.addEventListener('click', function () {
    var l = b.getAttribute('data-l') === 'fr' ? 'fr' : 'en';
    applyLang(l);
    try { localStorage.setItem(LANG_KEY, l); } catch (e) { /* private mode */ }
  });
});

/* ---------- theme ---------- */
D.addEventListener('click', function (e) {
  if (!e.target.closest || !e.target.closest('[data-theme-toggle]')) return;
  var t = root.dataset.theme === 'dark' ? 'light' : 'dark';
  root.classList.add('theme-fade'); root.dataset.theme = t;
  try { localStorage.setItem(THEME_KEY, t); } catch (_) { /* private mode */ }
  setTimeout(function () { root.classList.remove('theme-fade'); }, 320);
});

/* ---------- version chips: site/version.json follows the newest published release (tools/build_site_docs.cjs) ---------- */
var PFX = /\/docs\/[^\/]*$/.test(location.pathname) ? '../' : '';
fetch(PFX + 'version.json').then(function (r) { return r.json(); }).then(function (v) {
  if (v && v.addon) D.querySelectorAll('.ver').forEach(function (e) { e.textContent = v.addon; });
}).catch(function () { /* keep the written value */ });

/* ---------- releases: open the version named in the URL ---------- */
function openRel() { var h = decodeURIComponent((location.hash || '').slice(1)); var e = h && D.getElementById(h); if (e && e.tagName === 'DETAILS') { e.open = true; setTimeout(function () { e.scrollIntoView(); }, 30); } }
openRel(); addEventListener('hashchange', openRel);

/* ---------- top bar: mark the current page, or the section being read on the home page ---------- */
var navLinks = D.querySelectorAll('#mainnav a');
function setCur(a) { navLinks.forEach(function (x) { if (x === a) x.setAttribute('aria-current', 'page'); else x.removeAttribute('aria-current'); }); }
function linkTo(re) { var f = null; navLinks.forEach(function (a) { if (!f && re.test(a.getAttribute('href') || '')) f = a; }); return f; }
var P = location.pathname;
if (/releases\.html$/.test(P)) setCur(linkTo(/releases\.html$/));
else if (/tech\.html$/.test(P)) setCur(linkTo(/tech\.html$/));
else if (/\/docs\//.test(P)) setCur(linkTo(/docs\/index\.html$|^index\.html$/));
else if (D.getElementById('what')) {
  var SPY = ['features', 'how', 'shots', 'download'], spyBusy = false;
  var spy = function () {
    spyBusy = false; var cur = null;
    SPY.forEach(function (id) { var s = D.getElementById(id); if (s && s.getBoundingClientRect().top <= innerHeight * 0.35) cur = id; });
    var faq = D.getElementById('faq'), rel = D.getElementById('releases');
    if (cur === 'download' && ((rel && rel.getBoundingClientRect().top <= innerHeight * 0.35) || (faq && faq.getBoundingClientRect().top <= innerHeight * 0.35))) cur = null;
    setCur(cur ? linkTo(new RegExp('#' + cur + '$')) : null);
  };
  addEventListener('scroll', function () { if (!spyBusy) { spyBusy = true; requestAnimationFrame(spy); } }, { passive: true });
  spy();
}

/* ---------- reveal: a short fade and a few pixels of rise; items that enter together step by 40 ms.
   A scroll check (not an IntersectionObserver) so that an element skipped by a fast jump, an anchor link or the
   End key is still revealed: everything above the bottom edge of the window is shown. ---------- */
var rv = Array.prototype.slice.call(D.querySelectorAll('.rv')), rvBusy = false;
function rvRun() {
  rvBusy = false;
  var k = 0, lim = innerHeight * 0.97;
  rv = rv.filter(function (el) {
    if (el.getBoundingClientRect().top > lim) return true;
    el.style.setProperty('--rvd', Math.min(k++, 6) * 40 + 'ms');
    el.classList.add('in');
    setTimeout(function () { el.style.removeProperty('--rvd'); }, 600);
    return false;
  });
  if (!rv.length) { removeEventListener('scroll', rvQueue); removeEventListener('resize', rvQueue); }
}
function rvQueue() { if (!rvBusy) { rvBusy = true; requestAnimationFrame(rvRun); } }
addEventListener('scroll', rvQueue, { passive: true }); addEventListener('resize', rvQueue);
rvRun();

/* ---------- screenshots: product tour viewer + lightbox ----------
   The viewer (tabs, one large screenshot with numbered hotspots, the numbered lines) is generated from
   data/gallery.json by tools/build_site_docs.cjs. Every capture on the page is a button with data-shot="<path>":
   it opens the lightbox on that image. The lightbox walks the same list as the viewer. */
(function () {
  var viewer = D.getElementById('viewer');
  var slides = viewer ? Array.prototype.slice.call(viewer.querySelectorAll('.vs')) : [];
  var infos = viewer ? Array.prototype.slice.call(viewer.querySelectorAll('.vi')) : [];
  var tabs = viewer ? Array.prototype.slice.call(viewer.querySelectorAll('.vt')) : [];
  var cur = 0, n = slides.length;
  var T = { en: { zoom: 'Enlarge the screenshot', prev: 'Previous screen', next: 'Next screen', close: 'Close', lprev: 'Previous screenshot', lnext: 'Next screenshot', tabs: 'Screens of the app' },
            fr: { zoom: 'Agrandir la capture', prev: 'Écran précédent', next: 'Écran suivant', close: 'Fermer', lprev: 'Capture précédente', lnext: 'Capture suivante', tabs: 'Écrans de l’appli' } };
  var L = function () { return root.lang === 'fr' ? 'fr' : 'en'; };
  var cap = function (i) { return slides[i].getAttribute('data-cap-' + L()); };
  var tabName = function (i) { return slides[i].getAttribute('data-tab-' + L()); };

  /* ----- viewer ----- */
  function load(i) {
    if (i < 0 || i >= n) return;
    var im = slides[i].querySelector('img'), s = im && im.getAttribute('data-src');
    if (s && !im.getAttribute('src')) { var p = new Image(); p.src = s; im.src = s; }
  }
  function clearHi() { if (viewer) viewer.querySelectorAll('.mk.on, .vpts li.on').forEach(function (e) { e.classList.remove('on'); }); }
  function go(i, focusTab) {
    if (!n) return;
    i = (i + n) % n; cur = i;
    slides.forEach(function (s, k) { s.classList.toggle('on', k === i); });
    infos.forEach(function (s, k) { s.classList.toggle('on', k === i); });
    tabs.forEach(function (t, k) { var on = k === i; t.setAttribute('aria-selected', on ? 'true' : 'false'); t.tabIndex = on ? 0 : -1; });
    D.getElementById('vcur').textContent = String(i + 1);
    clearHi();
    load(i); load(i + 1); load(i - 1);
    var t = tabs[i], bar = D.getElementById('vtabs');
    if (focusTab) t.focus({ preventScroll: true });
    if (bar && bar.scrollWidth > bar.clientWidth) bar.scrollTo({ left: Math.max(0, t.offsetLeft - (bar.clientWidth - t.offsetWidth) / 2), behavior: RM ? 'auto' : 'smooth' });
  }
  if (viewer && n) {
    tabs.forEach(function (t, k) { t.addEventListener('click', function () { go(k, false); }); });
    D.getElementById('vprev').addEventListener('click', function () { go(cur - 1, false); });
    D.getElementById('vnext').addEventListener('click', function () { go(cur + 1, false); });
    viewer.addEventListener('keydown', function (e) {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      var k = e.key;
      if (k === 'ArrowRight' || k === 'ArrowLeft' || k === 'Home' || k === 'End') {
        var tabFocus = D.activeElement && D.activeElement.classList.contains('vt');
        e.preventDefault();
        go(k === 'Home' ? 0 : k === 'End' ? n - 1 : cur + (k === 'ArrowRight' ? 1 : -1), tabFocus);
      }
    });
    /* hotspots <-> numbered lines: hovering or focusing one lights the other */
    var light = function (panelOrSlide, num, on) {
      var els = panelOrSlide.querySelectorAll('[data-n="' + num + '"]');
      Array.prototype.forEach.call(els, function (e) { e.classList.toggle('on', on); });
    };
    slides.forEach(function (s, i) {
      s.querySelectorAll('.mk').forEach(function (m) {
        var k = m.getAttribute('data-n');
        m.addEventListener('mouseenter', function () { clearHi(); light(s, k, true); light(infos[i], k, true); });
        m.addEventListener('mouseleave', function () { light(s, k, false); light(infos[i], k, false); });
        m.addEventListener('click', function () { clearHi(); light(s, k, true); light(infos[i], k, true); });
      });
      infos[i].querySelectorAll('li').forEach(function (li) {
        var k = li.getAttribute('data-n');
        var on = function () { clearHi(); light(s, k, true); light(infos[i], k, true); }, off = function () { light(s, k, false); light(infos[i], k, false); };
        li.addEventListener('mouseenter', on); li.addEventListener('focus', on);
        li.addEventListener('mouseleave', off); li.addEventListener('blur', off);
      });
    });
    /* swipe on the screenshot (a tap still opens the lightbox) */
    var st = D.getElementById('vstage'), sx = 0, sy = 0, swiped = false;
    st.addEventListener('touchstart', function (e) { var t = e.changedTouches[0]; sx = t.clientX; sy = t.clientY; swiped = false; }, { passive: true });
    st.addEventListener('touchend', function (e) {
      var t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) { swiped = true; go(cur + (dx < 0 ? 1 : -1), false); }
    }, { passive: true });
    st.addEventListener('click', function (e) { if (swiped) { e.stopPropagation(); e.preventDefault(); swiped = false; } }, true);
    go(0, false);
  }

  /* ----- labels that depend on the language ----- */
  function labels() {
    var l = T[L()];
    D.querySelectorAll('.zoom').forEach(function (z) {
      var s = z.getAttribute('data-shot'), i = idxOf(s);
      z.setAttribute('aria-label', l.zoom + (i >= 0 ? ': ' + tabName(i) : ''));
    });
    slides.forEach(function (s, i) { var im = s.querySelector('img'); if (im) im.alt = cap(i); });
    var set = function (id, v) { var e = D.getElementById(id); if (e) e.setAttribute('aria-label', v); };
    set('vprev', l.prev); set('vnext', l.next); set('vtabs', l.tabs); set('lbp', l.lprev); set('lbx2', l.lnext); set('lbx', l.close);
    if (lb && !lb.hidden) fill();
  }
  function idxOf(src) { for (var i = 0; i < n; i++) if (slides[i].getAttribute('data-src') === src) return i; return -1; }

  /* ----- lightbox: the full-size image at its native resolution, pan if larger than the window ----- */
  var lb = D.getElementById('lb'), lbi = D.getElementById('lbi'), lbs = D.getElementById('lbs');
  var lbCur = 0, lbFrom = null, lbTimer = 0, lbSrc = '';
  function fill() {
    var i = lbCur;
    if (n) { lbi.src = slides[i].getAttribute('data-src'); lbi.alt = cap(i); D.getElementById('lbt').textContent = cap(i); D.getElementById('lbn').textContent = (i + 1) + ' / ' + n; }
    else { lbi.src = lbSrc; lbi.alt = ''; }
    lbs.scrollTo(0, 0);
  }
  function lbOpen(src, from) {
    if (!lb) return;
    var i = idxOf(src);
    lbCur = i >= 0 ? i : 0; lbSrc = src; lbFrom = from;
    clearTimeout(lbTimer);
    lb.hidden = false; root.classList.add('lb-open');
    fill();
    void lb.offsetWidth;
    lb.classList.add('on');
    D.getElementById('lbx').focus();
  }
  function lbClose() {
    if (!lb || lb.hidden) return;
    lb.classList.remove('on'); root.classList.remove('lb-open');
    lbTimer = setTimeout(function () { lb.hidden = true; lbi.removeAttribute('src'); }, RM ? 150 : 200);
    if (lbFrom && lbFrom.focus) lbFrom.focus({ preventScroll: true });
  }
  function lbStep(d) { if (n < 2) return; lbCur = (lbCur + d + n) % n; fill(); load(lbCur + 1); load(lbCur - 1); }
  if (lb) {
    D.addEventListener('click', function (e) {
      var z = e.target.closest && e.target.closest('.zoom'); if (!z) return;
      lbOpen(z.getAttribute('data-shot'), z);
    });
    D.getElementById('lbx').addEventListener('click', lbClose);
    D.getElementById('lbp').addEventListener('click', function () { lbStep(-1); });
    D.getElementById('lbx2').addEventListener('click', function () { lbStep(1); });
    /* a click on the dark area (not on the image, the bar's controls or the scrollbar) closes */
    lb.addEventListener('click', function (e) {
      if (e.target === lb || e.target === D.querySelector('.lb-bar') || e.target.classList.contains('lb-cap')) lbClose();
    });
    lbs.addEventListener('click', function (e) { if (e.target === lbs && !dragMoved) lbClose(); });
    var dragging = false, dragMoved = false, dx0 = 0, dy0 = 0, sl0 = 0, st0 = 0;
    lbs.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'mouse' || e.button !== 0 || e.target !== lbi) return;
      dragging = true; dragMoved = false; dx0 = e.clientX; dy0 = e.clientY; sl0 = lbs.scrollLeft; st0 = lbs.scrollTop; lbs.classList.add('drag');
      try { lbs.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    });
    lbs.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      if (Math.abs(e.clientX - dx0) + Math.abs(e.clientY - dy0) > 3) dragMoved = true;
      lbs.scrollLeft = sl0 - (e.clientX - dx0); lbs.scrollTop = st0 - (e.clientY - dy0);
    });
    var endDrag = function () { dragging = false; lbs.classList.remove('drag'); setTimeout(function () { dragMoved = false; }, 0); };
    lbs.addEventListener('pointerup', endDrag); lbs.addEventListener('pointercancel', endDrag);
    addEventListener('keydown', function (e) {
      if (lb.hidden || !lb.classList.contains('on')) return;
      if (e.key === 'Escape') { e.preventDefault(); lbClose(); return; }
      if (e.key === 'ArrowLeft') { e.preventDefault(); lbStep(-1); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); lbStep(1); return; }
      if (e.key === 'Tab') {
        var f = Array.prototype.slice.call(lb.querySelectorAll('button, [tabindex="0"]')), first = f[0], last = f[f.length - 1];
        if (!lb.contains(D.activeElement)) { e.preventDefault(); first.focus(); }
        else if (e.shiftKey && D.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && D.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
  }
  labels();
  D.addEventListener('eem-lang', labels);
})();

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

/* ---------- architecture details panel ---------- */
(function () {
  var panel = D.getElementById('archPanel');
  if (panel) {
    var show = function (k) {
      panel.querySelectorAll('.ad').forEach(function (a) { a.hidden = a.getAttribute('data-k') !== k; });
      D.querySelectorAll('svg.arch .nd').forEach(function (n) { n.classList.toggle('on', n.getAttribute('data-k') === k); });
    };
    D.querySelectorAll('svg.arch .nd').forEach(function (n) {
      var k = n.getAttribute('data-k');
      n.addEventListener('mouseenter', function () { show(k); });
      n.addEventListener('focus', function () { show(k); });
      n.addEventListener('click', function () { show(k); });
      n.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(k); } });
    });
    show('srv');
  }
})();

/* ---------- "Join without a tunnel": shown only when data/server.json names a wss:// address.
   The address is text, never probed: the page does not claim the server is online. ---------- */
(function () {
  var box = D.getElementById('joinbox'); if (!box) return;
  var out = D.getElementById('joinurl'), btn = D.getElementById('joincopy'), timer = 0;
  fetch(PFX + 'data/server.json').then(function (r) { return r.json(); }).then(function (j) {
    var u = j && typeof j.publicServerUrl === 'string' ? j.publicServerUrl.trim() : '';
    if (!/^wss:\/\/[^\s"'<>]+$/i.test(u)) return;
    out.textContent = u; box.hidden = false;
  }).catch(function () { /* no file or bad JSON: the block stays hidden */ });
  btn.addEventListener('click', function () {
    var u = out.textContent, label = function () { var k = btn.getAttribute('data-i18n'); return root.lang === 'fr' ? FR[k] : EN[k]; };
    var done = function () { btn.textContent = UI[root.lang === 'fr' ? 'fr' : 'en'].copied; clearTimeout(timer); timer = setTimeout(function () { btn.textContent = label(); }, 1400); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(u).then(done, function () {});
    else { var r = D.createRange(); r.selectNodeContents(out); var s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  });
})();
})();
