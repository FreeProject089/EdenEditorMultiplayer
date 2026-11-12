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
q2:'Pare-feu et port ?',a2:"Le serveur écoute sur le port 8090 par défaut (TCP). Autorisez-le dans le pare-feu Windows. Depuis la 0.4.5, EEM n'ajoute aucune règle lui-même et s'appuie sur la fenêtre « Autoriser l'accès » de Windows, qui nomme node.exe (les installeurs jusqu'à la 0.4.3 pouvaient en ajouter une). Pour des amis sur Internet, redirigez le port sur votre box ou passez par un tunnel : le tunnel cloudflared de l'appli (Réglages > Réseau) est arrivé avec la 0.4.5.",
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
n_players:'éditeurs par session par défaut (maximum strict 256)',n_players_s:'Mesuré sur un i7-13700F, docs/CAPACITY.md passe 2, 2026-10-22 : 128 éditeurs, p95 de diffusion 16 ms.',n_users:'éditeurs sur un serveur, en 64 sessions de 6',n_users_s:'Mesuré sur un i7-13700F, docs/CAPACITY.md passe 2, 2026-10-22 : p95 de diffusion 13 ms, 33 % d’un cœur.',c11h:'Présence sur la carte et pings',c11p:'Voyez les autres joueurs sur la carte et pingez un endroit à votre couleur pour tout le monde.',c12h:'Contrôle de synchronisation',c12p:'Comparez votre mission à l’état du serveur et voyez exactement ce qui diffère.',c13h:'Paquets de journaux en un clic',c13p:'Report a problem zippe tous les journaux Arma et ceux d’EEM, secrets masqués. Rien n’est envoyé.',c14h:'Proposition après crash',c14p:'Après une session de jeu qui ne s’est pas terminée proprement, EEM propose de construire ce rapport.',c15h:'128 joueurs par session',c15p:'La taille de session par défaut, jusqu’à 256 sur un serveur que vous avez testé.',t_a2:'(défaut ; maximum strict 256)',t_a3:'Une session, plus grande',t_a4:'256 est à la limite : 25 à 436 ms selon les runs',t_b1:'éditeurs, 64 sessions',t_b3:'(33 % d’un cœur)',t_c1:'utilisateurs, 8 sessions de 32',t_c3:'(512 testés plus tôt : 20 ms)',cap_n:'Mesuré sur : Intel Core i7-13700F, 32 Go, Windows 11, Node 24.14, un thread serveur, 2026-10-22 (docs/CAPACITY.md passe 2, bench/results/capacity-*.json). La machine était partagée avec d’autres processus : près de la limite, les points varient d’un run à l’autre. Le serveur seul : pas de rendu Eden. Sur un petit VPS monocœur, divisez par 2 à 4 et relancez le bench.',v2p:'Fichiers de test protocole et serveur exécutés, aucun en échec (<code>node tests/run.ts</code>, 2026-10-22).',d1p:'<code>EEM-0.4.2-installer.exe</code>, 39,7 Mo. Installe l’appli, le mod et le serveur, avec réparation et désinstallation.',d2p:'<code>EEM-0.4.2.zip</code>, 2,2 Mo. Copiez <code>@EEM</code> dans Arma 3 et lancez l’appli où vous voulez. Aussi : <code>.msi</code> 27,0 Mo, <code>-setup.exe</code> 22,7 Mo, serveur Linux <code>tar.gz</code> 0,13 Mo.',dl_n:'Tailles des fichiers v0.4.2 de dist/, construits le 2026-10-22. Les sommes SHA-256 sont dans dist/SHA256SUMS et sur la page de la version.',sh_n:'Captures de l’appli v0.4.1 (inchangée en 0.4.2), prises sur un vrai launcher avec un serveur de test (tools/launcher_shots.mjs).',q7:'Comment envoyer mes journaux ?',a7:'Dans Eden, ouvrez le menu EEM et choisissez Report a problem ; dans l’appli, utilisez le bouton Report a problem. EEM écrit un zip avec tous les journaux d’Arma 3 et ceux d’EEM, secrets masqués (voir REDACTION.txt dedans), et montre où il se trouve. Joignez-le à une issue GitHub. Rien n’est envoyé à votre place.',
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
  D.querySelectorAll('#lang button, .foot-lang button').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-l') === l ? 'true' : 'false'); });
  placeInd();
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
D.querySelectorAll('#lang button, .foot-lang button').forEach(function (b) { b.addEventListener('click', function () { setLang(b.getAttribute('data-l')); }); });

/* ---------- version (synced from version.json by the pages workflow) ---------- */
var PFX = /\/docs\/[^\/]*$/.test(location.pathname) ? '../' : '';
fetch(PFX + 'version.json').then(function (r) { return r.json(); }).then(function (v) {
  if (v && v.addon) D.querySelectorAll('.ver').forEach(function (e) { e.textContent = v.addon; });
}).catch(function () { /* keep the hardcoded value */ });

/* ---------- releases: open the version named in the URL ---------- */
function openRel() { var h = decodeURIComponent((location.hash || "").slice(1)); var e = h && D.getElementById(h); if (e && e.tagName === "DETAILS") { e.open = true; setTimeout(function () { e.scrollIntoView(); }, 30); } }
openRel(); addEventListener("hashchange", openRel);

/* ---------- phone menu sheet (built here so every page shares it) ---------- */
var burger = D.getElementById('burger');
var dlgEl = D.getElementById('dlg');
if (burger) {
  var brandA = D.querySelector('.brand'), bh = brandA ? brandA.getAttribute('href') : 'index.html#top';
  PFX = bh.indexOf('../') === 0 ? '../' : '';
  var onHome = !!D.getElementById('what');
  var pg = function (p) { return PFX + p; };
  var sec = function (id) { return onHome ? '#' + id : pg('index.html#' + id); };
  var ic = function (d) { return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; };
  var L = function (en, fr) { return '<span class="l-en">' + en + '</span><span class="l-fr">' + fr + '</span>'; };
  var GROUPS = [
    [L('Discover', 'Découvrir'), [
      ['what', sec('what'), L('The project', 'Le projet'), L('What EEM is', 'Ce qu’est EEM'), '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>'],
      ['features', sec('features'), L('Features', 'Fonctions'), L('Sync, branches, undo', 'Synchro, branches, undo'), '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>'],
      ['how', sec('how'), L('How it works', 'Fonctionnement'), L('Server, extension, Eden', 'Serveur, extension, Eden'), '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="12" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M8.3 7l7.4 4M8.3 17l7.4-4"/>'],
      ['shots', sec('shots'), L('Screenshots', 'Captures'), L('The app, for real', 'L’appli en vrai'), '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/>']
    ]],
    [L('Resources', 'Ressources'), [
      ['docs', pg('docs/index.html'), 'Docs', L('Guides and reference', 'Guides et référence'), '<path d="M4 4h12a3 3 0 013 3v13H7a3 3 0 01-3-3zM8 8h7"/>'],
      ['tech', pg('tech.html'), L('Technical', 'Technique'), L('Protocol and capacity', 'Protocole et capacité'), '<path d="M8 8l-4 4 4 4M16 8l4 4-4 4M14 5l-4 14"/>'],
      ['releases', pg('releases.html'), L('Releases', 'Versions'), L('Notes for every version', 'Notes de chaque version'), '<path d="M4 4h16v16H4zM8 9h8M8 13h8M8 17h5"/>'],
      ['faq', sec('faq'), 'FAQ', L('Quick answers', 'Réponses rapides'), '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 115 0c0 1.7-2.5 2-2.5 4M12 17h.01"/>']
    ]]
  ];
  var chev = '<svg class="chev" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
  var h = '<div class="ms-bg" data-close></div><div class="ms-panel" role="dialog" aria-modal="true" aria-labelledby="ms-t" tabindex="-1">' +
    '<svg class="ms-topo" viewBox="0 0 400 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1"><path d="M-10 250C60 200 90 270 170 230S300 150 410 210"/><path d="M-10 215C60 165 95 235 170 197S300 115 410 175"/><path d="M-10 180C60 130 100 200 170 164S300 80 410 140"/><path d="M-10 145C60 95 105 165 170 131S300 45 410 105"/><path d="M20 110C80 70 120 120 180 98S300 20 410 70"/><ellipse cx="300" cy="230" rx="60" ry="26"/><ellipse cx="300" cy="230" rx="36" ry="14"/></svg>' +
    '<div class="ms-grab" aria-hidden="true"></div>' +
    '<div class="ms-head"><h2 id="ms-t">Menu</h2><button type="button" class="ms-x" data-close aria-label="Close"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>' +
    '<div class="ms-scroll"><a class="ms-dl" href="' + sec('download') + '"><span class="ms-dli">' + ic('<path d="M12 3v12m-5-5l5 5 5-5M4 21h16"/>') + '</span><span class="ms-dlt"><b>' + L('Download', 'Télécharger') + '</b><small>' + L('Installer, zip and mod', 'Installeur, zip et mod') + ' · v<span class="ver">0.4.3</span></small></span>' + chev + '</a>';
  GROUPS.forEach(function (g) {
    h += '<p class="ms-lab">' + g[0] + '</p><ul class="ms-list">';
    g[1].forEach(function (r) { h += '<li><a href="' + r[1] + '" data-k="' + r[0] + '"><span class="ms-ico">' + ic(r[4]) + '</span><span class="ms-txt"><b>' + r[2] + '</b><small>' + r[3] + '</small></span>' + chev + '</a></li>'; });
    h += '</ul>';
  });
  h += '<p class="ms-lab">' + L('Community', 'Communauté') + '</p><div class="ms-tiles">' +
    '<a href="https://github.com/FreeProject089/EdenEditorMultiplayer" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M12 2C6.5 2 2 6.5 2 12c0 4.4 2.9 8.2 6.800 9.500.5.1.7-.2.7-.5v-1.700c-2.800.6-3.400-1.300-3.400-1.300-.5-1.200-1.100-1.500-1.100-1.500-.9-.6.1-.6.1-.6 1 .1 1.500 1 1.500 1 .9 1.500 2.300 1.100 2.900.8.1-.7.4-1.100.6-1.400-2.200-.3-4.600-1.100-4.600-5 0-1.100.4-2 1-2.700-.1-.3-.4-1.300.1-2.700 0 0 .8-.3 2.700 1a9.400 9.400 0 015 0c1.900-1.300 2.700-1 2.700-1 .5 1.400.2 2.400.1 2.700.6.7 1 1.600 1 2.700 0 3.900-2.400 4.700-4.600 5 .4.3.7.9.7 1.900v2.800c0 .3.2.6.7.5A10 10 0 0022 12c0-5.500-4.500-10-10-10z"/></svg><span>GitHub</span></a>' +
    '<a class="js-discord" href="https://discord.gg/xxxx"><svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M5 5.5C7 4.2 9 3.8 9 3.8l.5 1c1.6-.3 3.4-.3 5 0l.5-1s2 .4 4 1.7c2 3.5 2.8 7.2 2.5 11.3-1.6 1.2-3.1 1.8-3.1 1.8l-1-1.5c.6-.2 1-.5 1-.5l-.3-.3c-3.3 1.5-7.3 1.5-10.6 0l-.3.3s.4.3 1 .5l-1 1.5S4.1 18 2.5 16.8C2.2 12.7 3 9 5 5.5zM9 10.4a1.6 1.6 0 100 3.2 1.6 1.6 0 000-3.2zm6 0a1.6 1.6 0 100 3.2 1.6 1.6 0 000-3.2z"/></svg><span>Discord</span></a>' +
    '<a href="' + pg('credits.html') + '" data-k="credits">' + ic('<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 5.5a3 3 0 010 5.5M18 14.5c1.8.8 3 2.600 3 5.500"/>') + '<span>' + L('Credits', 'Crédits') + '</span></a></div>' +
    '<p class="ms-foot">EEM v<span class="ver">0.4.3</span> · ' + L('Independent project, not affiliated with Bohemia Interactive.', 'Projet indépendant, non affilié à Bohemia Interactive.') + '</p></div></div>';
  var ms = D.createElement('div'); ms.id = 'msheet'; ms.className = 'msheet'; ms.hidden = true; ms.innerHTML = h; D.body.appendChild(ms);
  burger.setAttribute('aria-controls', 'msheet'); burger.setAttribute('aria-haspopup', 'dialog');
  var panel = ms.querySelector('.ms-panel'), msOpen = false, msTimer = 0;
  var curKey = function () {
    var p = location.pathname;
    if (/releases\.html$/.test(p)) return 'releases';
    if (/tech\.html$/.test(p)) return 'tech';
    if (/credits\.html$/.test(p)) return 'credits';
    if (/\/docs\//.test(p)) return 'docs';
    var k = 'what';
    ['what', 'features', 'how', 'shots', 'faq'].forEach(function (i) { var e = D.getElementById(i); if (e && e.getBoundingClientRect().top < innerHeight * 0.4) k = i; });
    return k;
  };
  var setMenu = function (o, noFocus) {
    if (o === msOpen) return; msOpen = o; clearTimeout(msTimer);
    burger.setAttribute('aria-expanded', o ? 'true' : 'false');
    if (o) {
      var k = curKey();
      ms.querySelectorAll('a[data-k]').forEach(function (a) { if (a.getAttribute('data-k') === k) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
      panel.style.transform = ''; ms.hidden = false; void ms.offsetWidth;
      ms.classList.add('on'); root.classList.add('menu-open');
      panel.focus();
    } else {
      ms.classList.remove('on'); root.classList.remove('menu-open');
      msTimer = setTimeout(function () { ms.hidden = true; }, RM ? 0 : 300);
      if (!noFocus) burger.focus();
    }
  };
  burger.addEventListener('click', function () { setMenu(!msOpen); });
  ms.addEventListener('click', function (e) {
    var t = e.target;
    if (t.closest && t.closest('[data-close]')) { setMenu(false); return; }
    var a = t.closest && t.closest('a'); if (a) setMenu(false, true);
  });
  addEventListener('keydown', function (e) {
    if (!msOpen) return;
    if (e.key === 'Escape' && (!dlgEl || dlgEl.hidden)) { setMenu(false); return; }
    if (e.key === 'Tab' && (!dlgEl || dlgEl.hidden)) {
      var f = ms.querySelectorAll('a[href],button'), first = f[0], last = f[f.length - 1];
      if (!ms.contains(D.activeElement) || D.activeElement === panel) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      else if (e.shiftKey && D.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && D.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  addEventListener('resize', function () { if (window.innerWidth > 820) setMenu(false, true); });
  /* swipe down from the grab handle or header closes it */
  var sy = null, dy = 0;
  var dragZone = function (t) { return t.closest && (t.closest('.ms-grab') || t.closest('.ms-head')) && !t.closest('.ms-x'); };
  panel.addEventListener('touchstart', function (e) { sy = dragZone(e.target) ? e.touches[0].clientY : null; dy = 0; if (sy !== null) panel.style.transition = 'none'; }, { passive: true });
  panel.addEventListener('touchmove', function (e) { if (sy === null) return; dy = Math.max(0, e.touches[0].clientY - sy); panel.style.transform = 'translateY(' + dy + 'px)'; }, { passive: true });
  panel.addEventListener('touchend', function () { if (sy === null) return; panel.style.transition = ''; if (dy > 90) setMenu(false); else panel.style.transform = ''; sy = null; });
}

/* ---------- cards: pointer-tracked glow (off under reduced motion) ---------- */
if (!RM) D.addEventListener('pointermove', function (e) {
  var c = e.target.closest && e.target.closest('.bc,.dlc,.card,.cred,.big li'); if (!c) return;
  var r = c.getBoundingClientRect(); c.style.setProperty('--mx', (e.clientX - r.left) + 'px'); c.style.setProperty('--my', (e.clientY - r.top) + 'px');
}, { passive: true });

/* ---------- nav + reveal ---------- */
var nav = D.getElementById('nav');
function onScroll() { nav.classList.toggle('solid', window.scrollY > 30); }
addEventListener('scroll', onScroll, { passive: true }); onScroll();

/* ---------- top bar: active section indicator + "More" dropdown ---------- */
var navLinks = D.getElementById('navlinks'), navInd = D.getElementById('navind'), moreEl = D.getElementById('more'), moreBtn = D.getElementById('morebtn'), moreMenu = D.getElementById('moremenu');
var navActive = null;
function vis_(e) { return e && e.offsetParent !== null; }
function placeInd() {
  if (!navLinks || !navInd) return;
  var t = navActive; if (t && !vis_(t)) t = moreBtn;
  navLinks.querySelectorAll('.nl.act').forEach(function (a) { if (a !== t) { a.classList.remove('act'); a.removeAttribute('aria-current'); } });
  if (!t || !vis_(t)) { navInd.style.opacity = 0; return; }
  t.classList.add('act'); if (t !== moreBtn) t.setAttribute('aria-current', 'true');
  navInd.style.opacity = 1; var tb = t.getBoundingClientRect(), lb = navLinks.getBoundingClientRect(); navInd.style.width = (tb.width - 16) + 'px'; navInd.style.transform = 'translateX(' + (tb.left - lb.left + 8) + 'px)';
}
function setActive(a) { if (a !== navActive) { navActive = a; placeInd(); } }
if (navLinks) {
  var q_ = function (h) { return navLinks.querySelector('.nl[href$="' + h + '"]'); };
  var P_ = location.pathname;
  if (/releases\.html$/.test(P_)) setActive(q_('releases.html'));
  else if (/\/docs\//.test(P_)) setActive(q_('docs/index.html'));
  else if (/(tech|credits)\.html$/.test(P_)) setActive(moreBtn);
  else if (D.getElementById('what')) {
    var navSpy = [['what', moreBtn], ['features', q_('#features')], ['how', q_('#how')], ['shots', q_('#shots')], ['download', null], ['faq', moreBtn]];
    var spyRun = function () {
      var cur_ = null, y = 140;
      navSpy.forEach(function (s_) { var e = D.getElementById(s_[0]); if (e && e.getBoundingClientRect().top <= y) cur_ = s_[1]; });
      setActive(cur_);
    };
    addEventListener('scroll', spyRun, { passive: true }); spyRun();
  }
  addEventListener('resize', placeInd);
  if (D.fonts && D.fonts.ready) D.fonts.ready.then(placeInd);
  placeInd();
}
if (moreEl && moreBtn && moreMenu) {
  var moreT = 0;
  var items_ = function () { return Array.prototype.filter.call(moreMenu.querySelectorAll('a'), vis_); };
  var moreSet = function (o) {
    clearTimeout(moreT); moreMenu.hidden = !o; moreBtn.setAttribute('aria-expanded', o ? 'true' : 'false'); moreEl.classList.toggle('open', o);
  };
  moreBtn.addEventListener('click', function () { moreSet(moreMenu.hidden); });
  moreEl.addEventListener('mouseenter', function () { if (matchMedia('(hover:hover)').matches) moreSet(true); });
  moreEl.addEventListener('mouseleave', function () { moreT = setTimeout(function () { moreSet(false); }, 160); });
  moreEl.addEventListener('focusout', function (e) { if (!moreEl.contains(e.relatedTarget)) moreSet(false); });
  moreBtn.addEventListener('keydown', function (e) { if (e.key === 'ArrowDown') { e.preventDefault(); moreSet(true); var it = items_()[0]; if (it) it.focus(); } });
  moreMenu.addEventListener('keydown', function (e) {
    var it = items_(), i = it.indexOf(D.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); it[(i + 1) % it.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); it[(i - 1 + it.length) % it.length].focus(); }
    else if (e.key === 'Home') { e.preventDefault(); it[0].focus(); }
    else if (e.key === 'End') { e.preventDefault(); it[it.length - 1].focus(); }
  });
  addEventListener('keydown', function (e) { if (e.key === 'Escape' && !moreMenu.hidden) { moreSet(false); moreBtn.focus(); } });
  D.addEventListener('click', function (e) { if (!moreEl.contains(e.target)) moreSet(false); });
  moreMenu.addEventListener('click', function () { moreSet(false); });
}
var rv = D.querySelectorAll('.rv');
if ('IntersectionObserver' in window) {
  // Elements that enter together arrive in a short cascade; the delay is dropped afterwards so
  // it never slows a hover transition.
  var io = new IntersectionObserver(function (es) {
    var k = 0;
    es.forEach(function (e) {
      if (!e.isIntersecting) return;
      var el = e.target; io.unobserve(el);
      el.style.setProperty('--rvd', Math.min(k++, 6) * 80 + 'ms');
      el.classList.add('rv-go'); void el.offsetWidth; el.classList.add('in');
      setTimeout(function () { el.classList.remove('rv-go'); el.style.removeProperty('--rvd'); }, 1700);
    });
  }, { threshold: 0.1, rootMargin: '0px 0px -6% 0px' });
  rv.forEach(function (e) { io.observe(e); });
} else rv.forEach(function (e) { e.classList.add('in'); });

/* ---------- footer call: slow crossfading backdrop, loaded only when it nears the screen ---------- */
(function () {
  var band = D.querySelector('.fcta'); if (!band || !('IntersectionObserver' in window)) return;
  var bg = D.createElement('div'); bg.className = 'fcta-bg'; bg.setAttribute('aria-hidden', 'true');
  var la = D.createElement('i'), lb = D.createElement('i'); bg.appendChild(la); bg.appendChild(lb);
  band.insertBefore(bg, band.firstChild);
  var list = [], at = 0, top = la, t = 0, seen = false, started = false;
  function put() {
    if (!list.length) return;
    var url = PFX + 'img/bg/' + list[at % list.length]; at++;
    var im = new Image();
    im.onload = function () { var nx = top === la ? lb : la; nx.style.backgroundImage = 'url("' + url + '")'; nx.classList.add('on'); top.classList.remove('on'); top = nx; };
    im.src = url;
  }
  function tick() { clearTimeout(t); if (!seen || D.hidden) return; put(); t = setTimeout(tick, 11000); }
  new IntersectionObserver(function (es) {
    seen = es[0].isIntersecting;
    if (seen && !started) {
      started = true;
      fetch(PFX + 'img/bg/slides.json').then(function (r) { return r.json(); }).then(function (j) {
        list = (j.images || []).filter(function (f) { return /^[\w.\-]+$/.test(f); });
        for (var k = list.length - 1; k > 0; k--) { var r = Math.floor(Math.random() * (k + 1)), x = list[k]; list[k] = list[r]; list[r] = x; }
        tick();
      }, function () { /* no list: the glow and the grid still carry the band */ });
    } else if (seen) tick(); else clearTimeout(t);
  }, { rootMargin: '300px 0px' }).observe(band);
  D.addEventListener('visibilitychange', function () { if (seen && started) tick(); });
})();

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
var slidesEl = D.getElementById('slides'), heroEl = slidesEl.parentNode, slideEls = [], cur = -1, timer = 0, HOLD = 8000, paused = false, credits = {}, ctl = null;
function addSlide(url, file) { var d = D.createElement('div'); d.className = 'slide'; d._u = url; d._f = file || ''; d.setAttribute('data-k', String(slideEls.length % 4)); slidesEl.appendChild(d); slideEls.push(d); }
// Lazy: only the slide that is about to show (and the one after it) is ever downloaded.
function loadSlide(i, cb) {
  var s = slideEls[i]; if (!s) return; if (s._ok) { if (cb) cb(); return; }
  if (s._busy) { s._busy.push(cb); return; } s._busy = [cb];
  var im = new Image(); im.onload = im.onerror = function () { s.style.backgroundImage = 'url("' + s._u + '")'; s._ok = true; var q = s._busy; s._busy = null; q.forEach(function (f) { if (f) f(); }); };
  im.src = s._u;
}
// Crossfade: the incoming slide sharpens in ON TOP of the current one, which stays visible
// underneath until the fade is over, so there is never a dark gap. Each slide drifts its own way.
var zTop = 1, prev = -1;
function show(i) {
  var s = slideEls[i]; if (!s) return;
  s.style.zIndex = ++zTop; s.classList.remove('on'); void s.offsetWidth;
  if (prev < 0) s.classList.add('first');
  s.classList.add('on');
  var old = prev; prev = i; cur = i;
  if (old >= 0 && old !== i) setTimeout(function () { if (prev !== old) slideEls[old].classList.remove('on', 'first'); }, 2900);
  paint();
}
function arm() { clearTimeout(timer); if (slideEls.length < 2 || paused || D.hidden) return; timer = setTimeout(function () { go(cur + 1); }, HOLD); }
function go(n) {
  clearTimeout(timer); n = (n + slideEls.length) % slideEls.length;
  loadSlide(n, function () { show(n); loadSlide((n + 1) % slideEls.length); arm(); });
}
function pad(n) { return n < 10 ? '0' + n : String(n); }
function paint() {
  if (!ctl || cur < 0) return;
  ctl.querySelector('.hcount b').textContent = pad(cur + 1);
  ctl.querySelector('.hcount em').textContent = pad(slideEls.length);
  var bar = ctl.querySelector('.hbar span'); bar.classList.remove('run'); void bar.offsetWidth; if (!paused) bar.classList.add('run');
  var who = credits[slideEls[cur]._f] || '', c = ctl.querySelector('.hcred'), sep = ctl.querySelector('.hsep.s1');
  c.classList.add('sw');
  setTimeout(function () { c.querySelector('b').textContent = who; c.hidden = !who; sep.hidden = !who; c.classList.remove('sw'); }, 450);
}
function buildCtl() {
  if (slideEls.length < 2 || ctl) return;
  var ar = function (d) { return '<svg viewBox="0 0 8 12" width="8" height="12" aria-hidden="true"><path d="' + d + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'; };
  ctl = D.createElement('div'); ctl.className = 'hctl'; ctl.style.setProperty('--hold', HOLD + 'ms');
  ctl.innerHTML = '<span class="hcred" hidden><svg viewBox="0 0 16 14" width="14" height="12" aria-hidden="true"><path d="M1.5 3.5h3l1-2h5l1 2h3v9h-13z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><circle cx="8" cy="7.8" r="2.6" fill="none" stroke="currentColor" stroke-width="1.4"/></svg><b></b></span><span class="hsep s1" hidden></span>' +
    '<span class="hcount" aria-hidden="true"><b>01</b><span class="hbar"><span></span></span><em>01</em></span><span class="hsep"></span>' +
    '<button type="button" class="hbtn" data-d="-1">' + ar('M6.5 1L1.5 6l5 5') + '</button>' +
    '<button type="button" class="hbtn" data-d="0"><svg class="ic-pause" viewBox="0 0 10 12" width="10" height="12" aria-hidden="true"><path d="M2.5 1.5v9M7.5 1.5v9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><svg class="ic-play" viewBox="0 0 10 12" width="10" height="12" aria-hidden="true"><path d="M2 1.5l7 4.5-7 4.5z" fill="currentColor"/></svg></button>' +
    '<button type="button" class="hbtn" data-d="1">' + ar('M1.5 1l5 5-5 5') + '</button>';
  var fr = D.documentElement.lang === 'fr', bs = ctl.querySelectorAll('.hbtn');
  bs[0].setAttribute('aria-label', fr ? 'Image précédente' : 'Previous image');
  bs[1].setAttribute('aria-label', fr ? 'Mettre en pause le diaporama' : 'Pause the slideshow');
  bs[2].setAttribute('aria-label', fr ? 'Image suivante' : 'Next image');
  ctl.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('.hbtn') : null; if (!b) return;
    var d = +b.getAttribute('data-d');
    if (d === 0) { paused = !paused; ctl.classList.toggle('paused', paused); b.setAttribute('aria-pressed', String(paused)); if (paused) clearTimeout(timer); else { paint(); arm(); } }
    else go(cur + d);
  });
  heroEl.appendChild(ctl);
  // Swipe on touch screens.
  var sx = null;
  heroEl.addEventListener('touchstart', function (e) { sx = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  heroEl.addEventListener('touchend', function (e) { if (sx === null) return; var dx = e.changedTouches[0].clientX - sx; sx = null; if (Math.abs(dx) > 60) go(cur + (dx < 0 ? 1 : -1)); }, { passive: true });
  D.addEventListener('visibilitychange', function () { if (!D.hidden && !paused) { paint(); arm(); } else clearTimeout(timer); });
}
function startShow() {
  loadSlide(0, function () { show(0); loadSlide(1); arm(); });
}
// Real screenshots first. The list is also inlined so the page works opened from disk
// (file:// blocks fetch); slides.json overrides it when served. Generated terrain is
// only the fallback when there is no screenshot at all.
var BG_FALLBACK = ['arma-a10-rockets.webp', 'arma-a10-strafe.webp', 'arma-apache-road.webp', 'arma-carrier-deck.webp', 'arma-carrier-night.webp', 'arma-carrier-sunset.webp', 'arma-carrier-tower.webp', 'arma-convoy-road.webp', 'arma-diver.webp', 'arma-dusk-apc.webp', 'arma-dusk-jets.webp', 'arma-dusk-roadside.webp', 'arma-f14-sunset.webp', 'arma-fleet-fog.webp', 'arma-helo-lake.webp', 'arma-helo-moonlight.webp', 'arma-helo-town.webp', 'arma-ifv-explosion.webp', 'arma-meteor.webp', 'arma-night-blast.webp', 'arma-night-fire.webp', 'arma-night-strike.webp', 'arma-night.webp', 'arma-nvg-sandbags.webp', 'arma-paradrop-dusk.webp', 'arma-plane-forest.webp', 'arma-road-humvee.webp', 'arma-rock-prone.webp', 'arma-rocket-hill.webp', 'arma-rocket-salvo.webp', 'arma-rocket-street.webp', 'arma-rocket-volley.webp', 'arma-rooftop-town.webp', 'arma-shipwreck.webp', 'arma-smoke.webp', 'arma-snow-camp.webp', 'arma-stars-fire.webp', 'arma-storm-tank.webp', 'arma-street-tanks.webp', 'arma-sunset-helos.webp', 'arma-swim.webp', 'arma-tank-duel.webp', 'arma-tank-street.webp', 'arma-village-kneel.webp'];
function useList(list) {
  list = list.slice();
  for (var k = list.length - 1; k > 0; k--) { var r = Math.floor(Math.random() * (k + 1)), t = list[k]; list[k] = list[r]; list[r] = t; }
  list.forEach(function (f) { if (/^[\w.\-]+$/.test(f)) addSlide('img/bg/' + f, f); });
  if (!slideEls.length) [[3, 0], [17, 1], [41, 2]].forEach(function (a) { addSlide(terrain(a[0], a[1])); });
  buildCtl();
  startShow();
}
fetch('img/bg/slides.json').then(function (r) { return r.json(); })
  .then(function (j) { useList(j.images || []); }, function () { useList(BG_FALLBACK); });
// Who took each screenshot (data/credits.json); the name appears in the slideshow controls.
fetch('data/credits.json').then(function (r) { return r.json(); }).then(function (j) {
  (j.images || []).forEach(function (p) { (p.images || []).forEach(function (u) { credits[String(u).replace(/^.*\//, '')] = p.name; }); });
  if (cur >= 0) paint();
}, function () { /* no credits file: the controls simply show no name */ });

if (window.EEM_TOPO_EXTERNAL || cv_ext()) return; /* site/js/topo.js draws the contours instead */
function cv_ext() { var c = D.getElementById('topo'); return !c || c.getAttribute('data-ext') === '1'; }
/* ---------- topographic contours: a slowly morphing relief (marching squares) ---------- */
// Two noise pairs are cross-faded with cos/sin of a slow phase, so the elevation itself evolves
// and the lines flow, merge and split (no translation). Static noise is sampled once per resize;
// a frame is just a blend plus the contour pass. 30 fps cap, paused off-screen / in a hidden tab.
var cv = D.getElementById('topo'), cx = cv.getContext('2d');
var small = Math.min(screen.width || 9999, innerWidth) < 820 || (window.matchMedia && matchMedia('(pointer:coarse)').matches);
var CELL = small ? 20 : (innerWidth > 1800 ? 16 : 13), cols = 0, rows = 0, W = 0, H = 0;
var gA, gB, gC, gD, fld, running = false, onScreen = true, lastTs = 0, ph = 0;
var LEVELS = 16, SPD = RM ? 1 / 3 : 1;
function size() {
  var r = cv.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, small ? 1.5 : 2);
  W = r.width; H = r.height; cv.width = Math.round(W * d); cv.height = Math.round(H * d); cx.setTransform(d, 0, 0, d, 0, 0);
  cols = Math.ceil(W / CELL) + 1; rows = Math.ceil(H / CELL) + 1;
  var n = cols * rows; gA = new Float32Array(n); gB = new Float32Array(n); gC = new Float32Array(n); gD = new Float32Array(n); fld = new Float32Array(n);
  var sc = 0.04 * CELL / 12, x, y;
  for (y = 0; y < rows; y++) for (x = 0; x < cols; x++) {
    var i = y * cols + x;
    gA[i] = fbm(x * sc + 5, y * sc, 9, 4) - 0.5; gB[i] = fbm(x * sc + 41, y * sc + 17, 9, 4) - 0.5;
    gC[i] = fbm(x * sc * 2.1 + 77, y * sc * 2.1 + 3, 9, 3) - 0.5; gD[i] = fbm(x * sc * 2.1 + 12, y * sc * 2.1 + 91, 9, 3) - 0.5;
  }
}
function lerp(a, b, l) { return (l - a) / (b - a); }
function draw() {
  cx.clearRect(0, 0, W, H);
  var c1 = Math.cos(ph), s1 = Math.sin(ph), c2 = Math.cos(ph * 1.7 + 1), s2 = Math.sin(ph * 1.7 + 1), n = cols * rows, i, x, y;
  for (i = 0; i < n; i++) fld[i] = 0.5 + (gA[i] * c1 + gB[i] * s1) * 0.82 + (gC[i] * c2 + gD[i] * s2) * 0.38;
  cx.lineCap = 'round'; cx.lineJoin = 'round';
  for (var L = 0; L < LEVELS; L++) {
    var lv = 0.2 + L * 0.036, p = new Path2D();
    for (y = 0; y < rows - 1; y++) for (x = 0; x < cols - 1; x++) {
      var a = fld[y * cols + x], b = fld[y * cols + x + 1], c = fld[(y + 1) * cols + x + 1], d = fld[(y + 1) * cols + x];
      var m = (a > lv ? 8 : 0) | (b > lv ? 4 : 0) | (c > lv ? 2 : 0) | (d > lv ? 1 : 0);
      if (m === 0 || m === 15) continue;
      var px = x * CELL, py = y * CELL, e = px + CELL, g = py + CELL;
      var tX = px + lerp(a, b, lv) * CELL, rY = py + lerp(b, c, lv) * CELL, bX = px + lerp(d, c, lv) * CELL, lY = py + lerp(a, d, lv) * CELL;
      switch (m) {
        case 1: case 14: p.moveTo(px, lY); p.lineTo(bX, g); break;
        case 2: case 13: p.moveTo(bX, g); p.lineTo(e, rY); break;
        case 3: case 12: p.moveTo(px, lY); p.lineTo(e, rY); break;
        case 4: case 11: p.moveTo(tX, py); p.lineTo(e, rY); break;
        case 6: case 9: p.moveTo(tX, py); p.lineTo(bX, g); break;
        case 7: case 8: p.moveTo(tX, py); p.lineTo(px, lY); break;
        case 5: p.moveTo(tX, py); p.lineTo(px, lY); p.moveTo(bX, g); p.lineTo(e, rY); break;
        case 10: p.moveTo(tX, py); p.lineTo(e, rY); p.moveTo(px, lY); p.lineTo(bX, g); break;
      }
    }
    if (L % 5 === 0) { cx.lineWidth = 1.6; cx.strokeStyle = 'rgba(195,224,74,.42)'; } else { cx.lineWidth = 1; cx.strokeStyle = 'rgba(163,191,53,.27)'; }
    cx.stroke(p);
  }
}
function frame(ts) {
  if (!running) return;
  requestAnimationFrame(frame);
  if (ts - lastTs < 33) return;
  var dt = Math.min((ts - lastTs) / 1000, 0.1); lastTs = ts;
  ph += dt * 0.16 * SPD; // one slow lap of the relief takes about 40 s
  draw();
}
function setRun() {
  var want = onScreen && !D.hidden;
  if (want && !running) { running = true; lastTs = performance.now(); requestAnimationFrame(frame); } else if (!want) running = false;
}
size(); draw();
addEventListener('resize', function () { size(); draw(); });
D.addEventListener('visibilitychange', setRun);
if ('IntersectionObserver' in window) new IntersectionObserver(function (e) { onScreen = e[0].isIntersecting; setRun(); }).observe(cv);
if (!RM) addEventListener('scroll', function () { if (onScreen) cv.style.transform = 'translate3d(0,' + Math.min(60, scrollY * 0.12).toFixed(1) + 'px,0)'; }, { passive: true });
setRun();

/* ---------- v3: architecture details panel + gallery filters ---------- */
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
  var gf = D.getElementById('gfilter');
  if (gf) {
    gf.addEventListener('click', function (e) {
      var b = e.target.closest('.gf'); if (!b) return;
      var f = b.getAttribute('data-f');
      gf.querySelectorAll('.gf').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      D.querySelectorAll('#gallery .shot').forEach(function (s) { s.hidden = !(f === 'all' || s.getAttribute('data-cat') === f); });
    });
  }
})();
})();
