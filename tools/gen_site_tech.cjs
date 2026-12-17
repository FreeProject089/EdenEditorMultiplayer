// Generates site/tech.html in both languages from one EN/FR table (node tools/gen_site_tech.cjs); the site build splits it
// into tech.html and tech.fr.html. Header and footer come from site/index.html.
//
// The page has two halves. First a story for a mission maker who wonders how any of this works, one drawing per
// chapter. Then "For the curious": the dense, checkable facts. Every number in the second half is a copy of a value in
// docs/dev (protocol.md, sync.md, security.md) or server-rs; when one changes there, nothing updates it here, so the
// next person to touch a limit gets to come and fix this page too. Sorry in advance.
const fs = require('fs');
// EEM_SITE_DIR: write into a copy of site/ (tools/site_check.mjs). Also run by tools/build_site_docs.cjs, so the
// header and footer copied from index.html never go stale (a stale copy once lost a </div> and stacked the footer).
const OUT = (process.env.EEM_SITE_DIR ? require('node:path').resolve(process.env.EEM_SITE_DIR) : require('node:path').join(__dirname, '..', 'site')) + '/';
const FR = {};
let n = 0;
// k(en, fr) registers the French text and returns { id, en }.
function k(en, fr) { const id = 't' + (++n); FR[id] = fr; return { id, en }; }
function tx(x, y, en, fr, cls) { const o = k(en, fr); return `<text x="${x}" y="${y}"${cls ? ` class="${cls}"` : ''} data-i18n="${o.id}">${esc(en)}</text>`; }
// tx with the text centred on x (the site CSS has a class for end-anchored text, none for the middle).
function txm(x, y, en, fr, cls) { return tx(x, y, en, fr, cls).replace('<text ', '<text text-anchor="middle" '); }
function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
function li(en, fr) { const o = k(en, fr); return `<li data-i18n="${o.id}">${en}</li>`; }
function p(en, fr, cls) { const o = k(en, fr); return `<p${cls ? ` class="${cls}"` : ''} data-i18n="${o.id}">${en}</p>`; }
function h(tag, en, fr, id) { const o = k(en, fr); return `<${tag}${id ? ` id="${id}"` : ''} data-i18n="${o.id}">${en}</${tag}>`; }
// The site styles .sec > .wrap > h2 with no top margin (it is meant to open a section), so the two halves of this
// page bring their own. Inline style is allowed by the CSP (style-src 'unsafe-inline'); inline script is not.
function h2(en, fr, id) { const o = k(en, fr); return `<h2 id="${id}" style="margin:80px 0 0" data-i18n="${o.id}">${en}</h2>`; }
// Same-language labels (revision numbers, file names): no translation, so no data-i18n.
const raw = (x, y, s, cls, mid) => `<text x="${x}" y="${y}"${cls ? ` class="${cls}"` : ''}${mid ? ' text-anchor="middle"' : ''}>${esc(s)}</text>`;
const DEFS = (i) => `<defs><marker id="ah${i}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--acc)"/></marker></defs>`;
const box = (x, y, w, hh, ten, tfr, subs, cls) => `<rect class="bx ${cls || ''}" x="${x}" y="${y}" width="${w}" height="${hh}" rx="6"/>` + tx(x + 12, y + 22, ten, tfr, 't') +
  subs.map((s, i) => tx(x + 12, y + 42 + i * 17, s[0], s[1])).join('');
// Every drawing is 440 units wide and capped at 560 px: at 390 px the text still reads, at 1440 px it is not shouting.
function fig(i, vb, title, desc, body, capEn, capFr) {
  const a = k(title[0], title[1]), d = k(desc[0], desc[1]);
  return `<figure class="rv dgf"><svg class="dg" style="max-width:560px" viewBox="${vb}" role="img" aria-labelledby="ti${i} de${i}"><title id="ti${i}" data-i18n="${a.id}">${a.en}</title><desc id="de${i}" data-i18n="${d.id}">${d.en}</desc>${DEFS(i)}${body}</svg>${capEn ? `<figcaption>${p(capEn, capFr)}</figcaption>` : ''}</figure>`;
}
const arrow = (i, d, both) => `<path class="ar" d="${d}" marker-end="url(#ah${i})"${both ? ` marker-start="url(#ah${i})"` : ''}/>`;

// ---------------------------------------------------------------------------------------------------------------
// Part one: the story.
// ---------------------------------------------------------------------------------------------------------------

// Figure 1: one edit, start to finish.
const F1 = fig(1, '0 0 440 250', ['One edit, start to finish', 'Une modification, du début à la fin'],
  ['You place a tank in your Eden. The change goes up to the EEM server as a short message, gets a number, and the server sends it to every other Eden, where the tank appears.', 'Vous posez un char dans votre Eden. Le changement monte au serveur EEM sous forme d’un court message, reçoit un numéro, et le serveur l’envoie à chaque autre Eden, où le char apparaît.'],
  box(10, 10, 180, 56, 'Your Eden', 'Votre Eden', [['you place a tank', 'vous posez un char']]) +
  box(250, 10, 180, 56, 'A friend’s Eden', 'L’Eden d’un ami', [['the tank appears', 'le char apparaît']]) +
  box(110, 168, 220, 72, 'EEM server', 'Serveur EEM', [['gives it a number: #41', 'lui donne un numéro : n° 41'], ['writes it in the log', 'l’inscrit au journal']], 'ac') +
  arrow(1, 'M70 66C70 120 120 150 160 166') + arrow(1, 'M280 166C320 150 370 120 370 68') +
  txm(220, 100, '1. your edit goes up', '1. votre modif monte', 'lb') + txm(220, 124, '2. #41 goes to everyone', '2. le n° 41 part à tous', 'lb'),
  'Everyone replays the same numbered list, in the same order.',
  'Chacun rejoue la même liste numérotée, dans le même ordre.');

// Figure 2: host and server.
const F2 = fig(2, '0 0 440 270', ['The host and the server', 'L’hôte et le serveur'],
  ['The host’s PC runs Eden and the EEM server side by side; two friends connect to that server. Alternatively the server runs on a machine that stays on and everyone joins it.', 'Le PC de l’hôte fait tourner Eden et le serveur EEM côte à côte ; deux amis se connectent à ce serveur. Sinon, le serveur tourne sur une machine toujours allumée et tout le monde le rejoint.'],
  `<rect class="bx" x="10" y="10" width="250" height="172" rx="8"/>` + tx(24, 32, 'The host’s PC', 'Le PC de l’hôte', 't') +
  box(26, 46, 218, 36, 'Eden + EEM', 'Eden + EEM', []) +
  box(26, 112, 218, 56, 'EEM server', 'Serveur EEM', [['started with the game', 'démarré avec le jeu']], 'ac') +
  arrow(2, 'M135 84V110', 1) +
  box(300, 40, 130, 36, 'Friend 1', 'Ami 1', []) + box(300, 120, 130, 36, 'Friend 2', 'Ami 2', []) +
  arrow(2, 'M298 64L248 124', 1) + arrow(2, 'M298 138H248', 1) +
  box(10, 200, 420, 58, 'Or: a PC or a VPS that stays on', 'Ou : un PC ou un VPS toujours allumé', [['the server lives there, everyone joins it', 'le serveur y vit, tout le monde le rejoint']]),
  'A group that edits every week can run it on a machine that stays on.',
  'Un groupe qui édite chaque semaine peut le faire tourner sur une machine toujours allumée.');

// Figure 3: two people, one tank.
const F3 = fig(3, '0 0 440 272', ['Two people, one tank', 'Deux personnes, un char'],
  ['A and B both start from change 40 and drag the same tank. A’s move becomes 41, B’s becomes 42. B’s move wins because it came last; 41 stays in the log and A is told.', 'A et B partent tous deux du changement 40 et tirent le même char. Le geste de A devient le 41, celui de B le 42. B gagne car il est arrivé en dernier ; le 41 reste au journal et A est prévenu.'],
  `<path class="ln main" d="M20 50H420"/>` + tx(20, 32, 'the log', 'le journal', 't') +
  [[120, '#40', 'dot m'], [230, '#41', 'dot'], [350, '#42', 'dot']].map((d) => `<circle cx="${d[0]}" cy="50" r="7" class="${d[2]}"/>` + raw(d[0], 32, d[1], 'lb', 1)).join('') +
  box(10, 112, 200, 56, 'A drags it left', 'A le tire à gauche', [['starting from #40', 'en partant du n° 40']]) +
  box(230, 112, 200, 56, 'B drags it right', 'B le tire à droite', [['also from #40', 'aussi depuis le n° 40']]) +
  arrow(3, 'M150 110L224 60') + arrow(3, 'M340 110L348 60') +
  box(10, 190, 420, 74, 'Where it ends up: where B put it', 'Où il finit : là où B l’a mis', [['#41 is not lost, it stays in the log', 'le n° 41 n’est pas perdu, il reste au journal'], ['A is told B overwrote it, and can drag it back', 'A apprend que B l’a écrasé, et peut le remettre']], 'ac'),
  'Deleting beats editing: undo the delete and the edit comes back.',
  'Supprimer l’emporte sur modifier : annulez la suppression et la modification revient.');

// Figure 4: copies and merges.
const F4 = fig(4, '0 0 440 280', ['Copies and merges', 'Copies et fusions'],
  ['A branch leaves main at one point, collects its own changes, and is merged back into main after a preview. Changes on one side only go through; different changes on both sides are conflicts.', 'Une branche quitte main à un point, accumule ses propres changements, puis revient dans main après un aperçu. Un changement d’un seul côté passe ; des changements différents des deux côtés sont des conflits.'],
  `<path class="ln main" d="M20 50H420"/>` + tx(20, 32, 'main', 'main', 't') + tx(420, 32, 'merged back', 'fusionnée', 'lb end') +
  [60, 120, 250, 330, 390].map((c) => `<circle cx="${c}" cy="50" r="6" class="${c === 330 ? 'dot m' : 'dot'}"/>`).join('') +
  `<path class="ln br" d="M120 50C120 90 140 110 170 110H270"/>` + [170, 220, 270].map((c) => `<circle cx="${c}" cy="110" r="6" class="dot b"/>`).join('') +
  arrow(4, 'M270 110C306 110 318 84 326 60') + tx(150, 138, 'your own copy (a branch)', 'votre copie (une branche)', 'lb') +
  box(10, 160, 420, 110, 'A merge, step by step', 'Une fusion, pas à pas', [
    ['1. Preview: what would change, nothing applied', '1. Aperçu : ce qui changerait, rien d’appliqué'],
    ['2. Changed on one side only: that side wins', '2. Changé d’un seul côté : ce côté gagne'],
    ['3. Changed differently on both: a conflict', '3. Changé autrement des deux côtés : conflit'],
    ['4. Choose a side for objects and for settings', '4. Choisir un côté pour objets et réglages']], 'ac'),
  'Only the host or an admin can merge into main.', 'Seuls l’hôte ou un admin peuvent fusionner dans main.');

// Figure 5: three kinds of copies.
const F5 = fig(5, '0 0 440 284', ['Where your mission is kept', 'Où votre mission est gardée'],
  ['Three places: versions on the server, a real mission.sqm on each member’s PC, and safety copies in the Arma profile taken before EEM replaces the scene.', 'Trois endroits : des versions sur le serveur, un vrai mission.sqm sur le PC de chaque membre, et des copies de sécurité dans le profil Arma prises avant qu’EEM remplace la scène.'],
  box(10, 10, 420, 76, 'On the server: versions', 'Sur le serveur : versions', [['save one with a name whenever you like;', 'enregistrez-en une nommée quand vous voulez ;'], ['the server keeps its last 10 automatic ones', 'le serveur garde ses 10 dernières automatiques']], 'ac') +
  box(10, 100, 420, 76, 'On your PC: a real mission.sqm', 'Sur votre PC : un vrai mission.sqm', [['your Eden saves it, every 5 min by default,', 'votre Eden l’écrit, toutes les 5 min par défaut,'], ['only in a folder made for this session', 'seulement dans un dossier créé pour la session']]) +
  box(10, 190, 420, 76, 'In your Arma profile: safety copies', 'Dans votre profil Arma : copies de sécurité', [['taken before EEM replaces your scene;', 'prises avant qu’EEM remplace votre scène ;'], ['the 5 newest are kept', 'les 5 plus récentes sont gardées']]),
  'If the server disappears tonight, every member still has the mission.',
  'Si le serveur disparaît ce soir, chaque membre a encore la mission.');

// Figure 6: code and mods.
const F6 = fig(6, '0 0 440 330', ['What happens to code', 'Ce qui arrive au code'],
  ['A value arrives. If it is not code, it is applied. If it is code and the host allows code, it is applied. Otherwise it is held back and listed, and sent once code is allowed.', 'Une valeur arrive. Si ce n’est pas du code, elle est appliquée. Si c’est du code et que l’hôte autorise le code, elle est appliquée. Sinon elle est retenue et listée, puis envoyée quand le code est permis.'],
  box(90, 10, 260, 36, 'A change arrives', 'Un changement arrive', []) + arrow(6, 'M220 46V72') +
  box(90, 74, 260, 56, 'Is it code?', 'Est-ce du code ?', [['init, condition, script, <execute…', 'init, condition, script, <execute…']]) +
  arrow(6, 'M150 130L104 168') + tx(114, 146, 'no', 'non', 'lb end') +
  arrow(6, 'M290 130L312 168') + tx(308, 150, 'yes', 'oui', 'lb') +
  box(10, 170, 170, 56, 'Applied', 'Appliqué', [['like any edit', 'comme toute modif']]) +
  box(200, 170, 230, 56, 'Does the host allow code?', 'L’hôte permet le code ?', [['off by default when public', 'coupé par défaut en public']]) +
  `<path class="ar" d="M240 226C240 252 140 256 100 230" marker-end="url(#ah6)"/>` + tx(170, 268, 'yes', 'oui', 'lb') +
  arrow(6, 'M380 226V258') + tx(388, 246, 'no', 'non', 'lb') +
  box(200, 262, 230, 58, 'Held back', 'Retenu', [['listed, sent once code is on', 'listé, envoyé si le code passe']]),
  'A held-back change is listed, and sent once code is allowed.',
  'Un changement retenu est listé, puis envoyé dès que le code est permis.');

// Figure 7: hosting without opening a port.
const F7 = fig(7, '0 0 440 262', ['Hosting without opening a port', 'Héberger sans ouvrir de port'],
  ['The server and cloudflared run on your PC. cloudflared opens an outgoing connection to Cloudflare, so nothing is opened on your router. Friends join the wss address Cloudflare gives out.', 'Le serveur et cloudflared tournent sur votre PC. cloudflared ouvre une connexion sortante vers Cloudflare, rien n’est ouvert sur votre box. Les amis rejoignent l’adresse wss donnée par Cloudflare.'],
  `<rect class="bx" x="10" y="10" width="200" height="164" rx="8"/>` + tx(24, 32, 'Your PC', 'Votre PC', 't') +
  box(24, 46, 172, 36, 'EEM server', 'Serveur EEM', [], 'ac') + box(24, 120, 172, 36, 'cloudflared', 'cloudflared', []) +
  arrow(7, 'M110 84V118', 1) +
  `<path class="ln" d="M240 10V180" stroke-dasharray="5 5"/>` + tx(250, 24, 'your router:', 'votre box :', 'lb') + tx(250, 40, 'no port opened', 'aucun port ouvert', 'lb') +
  box(270, 70, 160, 56, 'Cloudflare', 'Cloudflare', [['quick tunnel', 'tunnel rapide']]) +
  arrow(7, 'M198 138C230 138 240 104 268 100') + tx(250, 166, 'goes out', 'sortant', 'lb') +
  box(130, 200, 300, 54, 'Friends', 'Les amis', [['join wss://….trycloudflare.com', 'rejoignent wss://….trycloudflare.com']]) +
  arrow(7, 'M350 198V128', 1),
  'The address changes each time the tunnel starts: send a fresh invite.',
  'L’adresse change à chaque démarrage du tunnel : envoyez une nouvelle invitation.');

// ---------------------------------------------------------------------------------------------------------------
// Part two: for the curious. One question, a short answer, a link into the developer docs, which hold the detail.
// Tables are not figures: they stay text, so they wrap and translate.
// ---------------------------------------------------------------------------------------------------------------

const table = (head, rows) => `<div class="table rv"><table><thead><tr>${head.map((c) => (Array.isArray(c) ? h('th', c[0], c[1]) : `<th>${c}</th>`)).join('')}</tr></thead><tbody>${rows.map((r) =>
  '<tr>' + r.map((c, i) => (Array.isArray(c) ? h('td', c[0], c[1]) : `<td>${i === 0 && !/</.test(c) ? `<code>${c}</code>` : c}</td>`)).join('') + '</tr>').join('')}</tbody></table></div>`;

// Every number here is a copy of docs/dev/protocol.md and docs/dev/server.md (and server-rs): change them together.
const LIMITS = table([['Limit', 'Limite'], ['Value', 'Valeur']], [
  [['One message', 'Un message'], '1 MiB'],
  [['One operation', 'Une opération'], '96 KiB'],
  [['Members per session', 'Membres par session'], ['8 from Eden; 128 on a server by default, 256 at most', '8 depuis Eden ; 128 par défaut sur un serveur, 256 au plus']],
  [['Branches per session', 'Branches par session'], ['64, of which 4 personal per member', '64, dont 4 personnelles par membre']],
  [['A merge', 'Une fusion'], ['20 000 entities or 3 s', '20 000 entités ou 3 s']],
  [['Mission files, per branch', 'Fichiers de mission, par branche'], ['8 MiB a file, 512 files, 64 MiB in all', '8 Mio par fichier, 512 fichiers, 64 Mio en tout']]]);

// Links into the docs: [key for @doc, English label, French label].
const docs = (list) => '<p class="rv">' + list.map((d) => { const o = k(d[1], d[2]); return `<a class="btn small" href="@doc/${d[0]}" data-i18n="${o.id}">${d[1]}</a>`; }).join(' ') + '</p>';

const body = `
<section class="sec tech"><div class="wrap narrow">
${h('h1', 'How EEM works', 'Comment EEM fonctionne')}
${p('You drag a tank and it moves on your friend’s screen. Here is how, in seven pictures.', 'Vous tirez un char et il bouge sur l’écran de votre ami. Voici comment, en sept images.')}
${h2('The story', 'L’histoire', 'story')}

${h('h3', 'You move something, your friend sees it', 'Vous bougez quelque chose, votre ami le voit', 'edit')}
${p('EEM notices the change in your Eden and sends it to the server as a short message. The server numbers it and sends it to every other Eden, which applies it.', 'EEM remarque le changement dans votre Eden et l’envoie au serveur en un court message. Le serveur le numérote et l’envoie à chaque autre Eden, qui l’applique.')}
${F1}

${h('h3', 'The host and the server', 'L’hôte et le serveur', 'host')}
${p('<b>Start hosting</b> runs a small EEM server on your PC, and your friends connect to it. It needs no Arma and no mods, and it stops when your game closes.', '<b>Lancer la session</b> fait tourner un petit serveur EEM sur votre PC, et vos amis s’y connectent. Il n’a besoin ni d’Arma ni des mods, et il s’arrête quand votre jeu se ferme.')}
${F2}

${h('h3', 'Two people move the same tank', 'Deux personnes bougent le même char', 'conflicts')}
${p('The move that reaches the server last wins. The other one stays in the history, and its author is told.', 'Le geste arrivé en dernier au serveur gagne. L’autre reste dans l’historique, et son auteur est prévenu.')}
${F3}

${h('h3', 'Try things on your own copy', 'Essayez sur votre propre copie', 'branches')}
${p('A branch is your own copy of the mission: the others see your changes only when you merge it. A merge applies one-sided changes and asks you about the rest.', 'Une branche est votre propre copie de la mission : les autres ne voient vos changements que quand vous la fusionnez. Une fusion applique ce qui n’a changé que d’un côté et vous demande pour le reste.')}
${F4}

${h('h3', 'Your mission is kept three times', 'Votre mission est gardée trois fois', 'saving')}
${p('Versions on the server, a real <code>mission.sqm</code> on each member’s PC, and a safety copy in your Arma profile before EEM replaces your scene. EEM never writes over a mission that was not made for the session.', 'Des versions sur le serveur, un vrai <code>mission.sqm</code> sur le PC de chaque membre, et une copie de sécurité dans votre profil Arma avant qu’EEM remplace votre scène. EEM n’écrit jamais sur une mission qui n’a pas été créée pour la session.')}
${F5}

${h('h3', 'Code waits for the host', 'Le code attend l’hôte', 'code')}
${p('Init fields and scripts run on every member’s PC, so they travel only when the host allows it. That is on by default in a private session, off in a public one.', 'Les champs init et les scripts tournent sur le PC de chaque membre : ils ne voyagent que si l’hôte le permet. C’est actif par défaut dans une session privée, coupé dans une session publique.')}
${F6}

${h('h3', 'Host without opening a port', 'Héberger sans ouvrir de port', 'tunnel')}
${p('The internet tunnel opens a connection from your PC out to Cloudflare. Friends join the <code>wss://</code> address it gives, and nothing changes on your router.', 'Le tunnel internet ouvre une connexion de votre PC vers Cloudflare. Vos amis rejoignent l’adresse <code>wss://</code> qu’il donne, et rien ne change sur votre box.')}
${F7}
${docs([['hosting', 'Hosting guide', 'Guide d’hébergement']])}

${h2('For the curious', 'Pour les curieux', 'curious')}
${p('Short answers. The developer docs have the rest.', 'Des réponses courtes. La documentation développeur a le reste.')}

${h('h3', 'What are the moving parts?', 'Quelles sont les pièces ?', 'parts')}
${p('Four: the addon (SQF, inside Eden), the extension <code>EEM_x64.dll</code> (the only way out of the game), the server (one Rust binary, standard library only) and the optional EEM app.', 'Quatre : l’addon (SQF, dans Eden), l’extension <code>EEM_x64.dll</code> (la seule sortie du jeu), le serveur (un binaire Rust, bibliothèque standard seule) et l’appli EEM, facultative.')}
${docs([['architecture', 'Architecture', 'Architecture']])}

${h('h3', 'What goes over the wire?', 'Qu’est-ce qui passe sur le réseau ?', 'protocol')}
${p('One JSON message per WebSocket frame, <code>{ "v": 1, "kind": "…" }</code>, with an HTTP fallback. Only the server numbers changes, and version 1 only ever grows: nothing is renamed or removed.', 'Un message JSON par trame WebSocket, <code>{ "v": 1, "kind": "…" }</code>, avec un repli HTTP. Seul le serveur numérote les changements, et la version 1 ne fait que grandir : rien n’est renommé ni retiré.')}
${docs([['protocol', 'Protocol', 'Protocole'], ['sync', 'Sync and conflicts', 'Synchro et conflits']])}

${h('h3', 'Is there real history, like Git?', 'Y a-t-il un vrai historique, comme Git ?', 'projects')}
${p('Yes. The server keeps named commits linked in a hash chain, and history is never rewritten: undo, restore and merge add new changes.', 'Oui. Le serveur garde des commits nommés liés en chaîne de hachage, et l’historique n’est jamais réécrit : annuler, restaurer et fusionner ajoutent de nouveaux changements.')}
${docs([['server', 'Server', 'Serveur']])}

${h('h3', 'How do mission files travel?', 'Comment voyagent les fichiers de mission ?', 'files')}
${p('Through the extension, stored on the server by their SHA-256. Two edits of a text file merge line by line; a clash leaves Git-style markers. Before replacing a file you changed, EEM copies yours into <code>.eem-backup</code>.', 'Par l’extension, rangés sur le serveur sous leur SHA-256. Deux modifications d’un fichier texte fusionnent ligne à ligne ; un conflit laisse des marqueurs façon Git. Avant de remplacer un fichier que vous avez modifié, EEM copie le vôtre dans <code>.eem-backup</code>.')}
${docs([['mission-files', 'Mission files', 'Fichiers de mission']])}

${h('h3', 'What are the limits?', 'Quelles sont les limites ?', 'limits')}
${LIMITS}
${docs([['protocol', 'Every limit', 'Toutes les limites']])}

${h('h3', 'Can a member run code on my PC?', 'Un membre peut-il lancer du code sur mon PC ?', 'security')}
${p('Only if the host turns code sync on. The server checks every change against a list of allowed fields, and your identity comes from the connection, never from the message.', 'Seulement si l’hôte active la synchro du code. Le serveur vérifie chaque changement contre une liste de champs permis, et votre identité vient de la connexion, jamais du message.')}
${docs([['security', 'Security', 'Sécurité']])}

${h('h3', 'Does anything leave my PC?', 'Quelque chose quitte-t-il mon PC ?', 'privacy')}
${p('Only what you send. There is no telemetry; a problem report is a zip on your own disk, with passwords and tokens masked.', 'Seulement ce que vous envoyez. Pas de télémétrie ; un rapport de problème est un zip sur votre disque, mots de passe et jetons masqués.')}

${h('h3', 'What if the connection drops?', 'Et si la connexion tombe ?', 'failures')}
${p('EEM reconnects, joins again with its resume token and asks for what it missed. A gap too large to replay gets a fresh snapshot.', 'EEM se reconnecte, rejoint avec son jeton de reprise et demande ce qui lui manque. Un trou trop grand pour être rejoué reçoit un nouveau snapshot.')}
${docs([['troubleshooting', 'Troubleshooting', 'Dépannage']])}
</div></section>`;
// Both languages in the page (tools/site_pages/build.cjs splits it into tech.html and tech.fr.html): SVG text, title
// and desc carry <!--l:en-->...<!--/l--> runs (no element allowed there), every other element the .l-en / .l-fr spans.
const bi = (en, fr) => '<span class="l-en">' + en + '</span><span class="l-fr">' + fr + '</span>';
const both = body.replace(/<(\w+)([^<>]*?) data-i18n="(t\d+)">([\s\S]*?)<\/\1>/g, (m, tag, attrs, id, en) =>
  '<' + tag + attrs + '>' + (/^(text|title|desc)$/.test(tag) ? '<!--l:en-->' + en + '<!--/l--><!--l:fr-->' + esc(FR[id]).replace(/&amp;(\w+;)/g, '&$1') + '<!--/l-->' : bi(en, FR[id])) + '</' + tag + '>');
if (/data-i18n=/.test(both)) throw new Error('gen_site_tech: a data-i18n element was not converted');
const page = require('./site_pages/build.cjs').chromePage(fs.readFileSync(OUT + 'index.html', 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n'), 'EEM - How it works', 'How EEM works.', both)
  .replace('<a href="tech.html">', '<a href="tech.html" class="cur">');
fs.writeFileSync(OUT + 'tech.html', page);
// The French text once shipped as site/js/tech_fr.<hash>.js; it is inline now, so any copy left over is removed.
for (const f of fs.readdirSync(OUT + 'js')) if (/^tech_fr(\.[0-9a-f]+)?\.js$/.test(f)) fs.unlinkSync(OUT + 'js/' + f);
