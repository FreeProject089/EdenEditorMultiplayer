// Generates site/tech.html and site/js/tech_fr.js from one EN/FR table (node tools/gen_site_tech.cjs). Reads site/img/discord.svg.txt and the header/footer of site/index.html.
const fs = require('fs');
const OUT = require('node:path').join(__dirname, '..', 'site') + '/';
const FR = {};
let n = 0;
// t(en, fr) -> returns attribute string; registers FR.
function k(en, fr) { const id = 't' + (++n); FR[id] = fr; return { id, en }; }
function tx(x, y, en, fr, cls) { const o = k(en, fr); return `<text x="${x}" y="${y}"${cls ? ` class="${cls}"` : ''} data-i18n="${o.id}">${esc(en)}</text>`; }
function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
function p(en, fr) { const o = k(en, fr); return `<p data-i18n="${o.id}">${en}</p>`; }
function h(tag, en, fr, id) { const o = k(en, fr); return `<${tag}${id ? ` id="${id}"` : ''} data-i18n="${o.id}">${en}</${tag}>`; }
const DEFS = (i) => `<defs><marker id="ah${i}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--acc)"/></marker></defs>`;
const box = (x, y, w, hh, ten, tfr, subs, cls) => `<rect class="bx ${cls || ''}" x="${x}" y="${y}" width="${w}" height="${hh}" rx="6"/>` + tx(x + 12, y + 22, ten, tfr, 't') +
  subs.map((s, i) => tx(x + 12, y + 42 + i * 17, s[0], s[1])).join('');
function fig(i, vb, title, desc, body, capEn, capFr) {
  const a = k(title[0], title[1]), d = k(desc[0], desc[1]);
  return `<figure class="rv dgf"><svg class="dg" viewBox="${vb}" role="img" aria-labelledby="ti${i} de${i}"><title id="ti${i}" data-i18n="${a.id}">${a.en}</title><desc id="de${i}" data-i18n="${d.id}">${d.en}</desc>${DEFS(i)}${body}</svg>${capEn ? `<figcaption>${p(capEn, capFr)}</figcaption>` : ''}</figure>`;
}
const arrow = (i, d, both) => `<path class="ar" d="${d}" marker-end="url(#ah${i})"${both ? ` marker-start="url(#ah${i})"` : ''}/>`;

// ---- 1 architecture
const d1 = box(20, 20, 240, 76, 'Eden + EEM addon (SQF)', 'Eden + addon EEM (SQF)', [['capture, apply, undo', 'capture, application, annulation']]) +
  box(340, 20, 240, 76, 'Other clients', 'Autres clients', [['Eden + addon, same code', 'Eden + addon, même code']]) +
  box(20, 140, 240, 58, 'Extension DLL (C++)', 'DLL d’extension (C++)', [['callExtension "EEM"', 'callExtension "EEM"']]) +
  box(340, 140, 240, 58, 'Extension DLL (C++)', 'DLL d’extension (C++)', [['transport + mission files', 'transport + fichiers mission']]) +
  box(110, 270, 380, 110, 'Authoritative server (Node)', 'Serveur faisant autorité (Node)', [['validate, dedupe, stamp revision, store', 'valide, déduplique, estampille la révision, stocke'], ['branches, snapshots, presence, locks', 'branches, snapshots, présence, verrous'], ['HTTP /v1 fallback carries the same JSON', 'le repli HTTP /v1 porte le même JSON']], 'ac') +
  arrow(1, 'M140 96V138', 1) + arrow(1, 'M140 198V268', 1) + arrow(1, 'M460 270V200', 1) + arrow(1, 'M460 140V98', 1) +
  tx(150, 122, 'callExtension', 'callExtension', 'lb') + tx(150, 238, 'WebSocket (ws / wss), JSON v:1', 'WebSocket (ws / wss), JSON v:1', 'lb') + tx(470, 238, 'op.broadcast', 'op.broadcast', 'lb');
const F1 = fig(1, '0 0 600 400', ['Architecture', 'Architecture'], ['Eden with the addon talks through an extension DLL and a WebSocket to the authoritative Node server, which fans out to the other clients.', 'Eden avec l’addon parle via une DLL d’extension et un WebSocket au serveur Node faisant autorité, qui diffuse aux autres clients.'], d1,
  'Source: docs/ARCHITECTURE.md. The only native code is the extension: the transport bridge, and since 0.4.8 the sync of the saved mission folder (scripts, images, sounds; never mission.sqm, which Eden rewrites on every save). Arma 3 exposes the 3DEN scripting API, so there are no memory hooks.', 'Source : docs/ARCHITECTURE.md. Le seul code natif est l’extension : le pont de transport et, depuis la 0.4.8, la synchro du dossier de la mission enregistrée (scripts, images, sons ; jamais mission.sqm, qu’Eden réécrit à chaque enregistrement). Arma 3 expose l’API de script 3DEN, donc pas de hooks mémoire.');

// ---- 2 life of an edit
const steps = [
  ['Capture', 'Capture', 'OnHistoryChange, debounce, re-snapshot, diff (SQF).', 'OnHistoryChange, debounce, nouveau snapshot, diff (SQF).'],
  ['Submit', 'Envoi', 'op.submit { operationId, baseRevision, revision: 0 }.', 'op.submit { operationId, baseRevision, revision: 0 }.'],
  ['Validate and order', 'Validation et ordre', 'The server checks the op, drops a repeated operationId and', 'Le serveur vérifie l’op, écarte un operationId répété et'],
  ['Broadcast', 'Diffusion', 'op.broadcast goes to members on the op’s branch,', 'op.broadcast part vers les membres de la branche de l’op,'],
  ['Apply', 'Application', 'Other Edens apply it behind an echo guard (EEM_applyDepth),', 'Les autres Eden l’appliquent derrière un garde-écho (EEM_applyDepth),'],
  ['Undo and redo', 'Annuler et refaire', '“Undo my last” sends the inverse op like any edit;', '« Annuler le dernier » envoie l’op inverse comme toute édition ;']];
const sub2 = [['', ''], ['', ''], ['stamps the next revision; a stale baseRevision is flagged conflict.', 'estampille la révision suivante ; un baseRevision périmé est marqué conflit.'], ['op.ack confirms it to the author.', 'op.ack le confirme à l’auteur.'], ['so it is not captured again; idempotent per op.', 'pour ne pas être recapturée ; idempotent par op.'], ['redo is the undo of that inverse.', 'refaire est l’annulation de cet inverse.']];
let d2 = '';
steps.forEach((s, i) => {
  const y = 20 + i * 88;
  d2 += `<circle cx="36" cy="${y + 22}" r="16" class="dot"/>` + `<text x="36" y="${y + 27}" class="num" text-anchor="middle">${i + 1}</text>`;
  if (i < 5) d2 += `<path d="M36 ${y + 40}V${y + 92}" class="ln"/>`;
  d2 += tx(70, y + 18, s[0], s[1], 't') + tx(70, y + 38, s[2], s[3]) + (sub2[i][0] ? tx(70, y + 55, sub2[i][0], sub2[i][1]) : '');
});
const F2 = fig(2, '0 0 600 560', ['Life of an edit', 'Vie d’une édition'], ['Six steps from capture in Eden to the same operation applied in every other Eden, then undo and redo.', 'Six étapes, de la capture dans Eden à la même opération appliquée dans chaque autre Eden, puis annuler et refaire.'], d2,
  'Sources: docs/ARCHITECTURE.md (operation flow), docs/CONFLICTS.md (conflicts, collaborative undo), docs/PROTOCOL.md.', 'Sources : docs/ARCHITECTURE.md (flux d’opération), docs/CONFLICTS.md (conflits, annulation collaborative), docs/PROTOCOL.md.');

// ---- 3 branches
let d3 = `<path class="ln main" d="M30 60H570"/>` + tx(30, 40, 'main', 'main', 't');
[70, 130, 190, 250, 330, 450, 490, 530].forEach((c) => { d3 += `<circle cx="${c}" cy="60" r="6" class="${c === 450 ? 'dot m' : 'dot'}"/>`; });
d3 += `<path class="ln br" d="M190 60C190 100 210 130 240 130H360"/>` + [240, 290, 340].map((c) => `<circle cx="${c}" cy="130" r="6" class="dot b"/>`).join('') +
  `<path class="ar" d="M360 130C420 130 440 96 450 68" marker-end="url(#ah3)"/>` + tx(260, 156, 'a member’s branch (example)', 'la branche d’un membre (exemple)', 'lb') +
  `<path class="ln br2" d="M70 60C70 150 90 200 120 200H300"/>` + [120, 180, 240].map((c) => `<circle cx="${c}" cy="200" r="6" class="dot c"/>`).join('') +
  tx(120, 226, 'another member’s branch', 'la branche d’un autre membre', 'lb') + tx(570, 40, 'merge: replayed as fresh revisions', 'fusion : rejouée en nouvelles révisions', 'lb end') +
  tx(182, 88, 'fork point', 'point de fork', 'lb end');
d3 += `<rect class="bx ac" x="20" y="248" width="560" height="120" rx="6"/>` + tx(34, 272, 'Three-way merge against the fork point', 'Fusion à trois voies contre le point de fork', 't') +
  tx(34, 294, 'one side changed: it wins. Both the same: no conflict. Both differ: conflict.', 'un seul côté a changé : il gagne. Les deux pareil : pas de conflit. Différents : conflit.') +
  tx(34, 316, 'ours (default): keep main, still report the conflict', 'ours (défaut) : garder main, signaler quand même le conflit') +
  tx(34, 334, 'theirs: take the branch value, report it', 'theirs : prendre la valeur de la branche, la signaler') +
  tx(34, 352, 'fail: change nothing, answer branch.mergeFailed', 'fail : ne rien changer, répondre branch.mergeFailed');
const F3 = fig(3, '0 0 600 380', ['Branches and merge', 'Branches et fusion'], ['Members work on separate branches forked from main; a merge replays the branch changes onto the target as new revisions, with a three-way comparison.', 'Les membres travaillent sur des branches séparées issues de main ; une fusion rejoue les changements sur la cible en nouvelles révisions, par comparaison à trois voies.'], d3,
  'Sources: docs/BRANCHES.md (a session has no current branch, each member does; an op reaches only members on its branch) and docs/CONFLICTS.md. Merging into main is host or admin only.', 'Sources : docs/BRANCHES.md (une session n’a pas de branche courante, chaque membre en a une ; une op n’atteint que les membres de sa branche) et docs/CONFLICTS.md. Fusionner dans main est réservé à l’hôte ou à l’admin.');

// ---- 4 security
const sec = [
  ['Server is the authority', 'Le serveur fait autorité', 'A client sends an intention. Ops are validated and bounded', 'Un client envoie une intention. Les ops sont validées et bornées', '(an op is at most 96 KB, MAX_OP_JSON).', '(une op fait au plus 96 Ko, MAX_OP_JSON).'],
  ['Code gate: allowInit', 'Garde du code : allowInit', 'Per session, set by the host. Off, SQF text in an op is refused', 'Par session, réglé par l’hôte. Désactivé, le texte SQF d’une op est refusé', '(code-disabled). Default on private, off on public.', '(code-disabled). Par défaut actif en privé, coupé en public.'],
  ['Admin token', 'Jeton admin', 'Needed to create sessions and use the admin API. Generated on', 'Requis pour créer des sessions et utiliser l’API admin. Généré au', 'first start, stored mode 600; only 4 characters are ever printed.', 'premier démarrage, stocké en mode 600 ; seuls 4 caractères sont affichés.'],
  ['Launcher: CSRF and origin', 'Launcher : CSRF et origine', 'Every non-GET needs a same-site Origin, a JSON content type and the', 'Tout non-GET exige une Origin du même site, un type JSON et le', 'per-process x-eem-csrf token. Host allowlist; locked to its origin.', 'jeton x-eem-csrf propre au processus. Liste d’hôtes ; verrouillé sur son origine.'],
  ['Redaction', 'Expurgation', 'Join codes never reach a log, and a redactor strips', 'Les codes pour rejoindre n’atteignent jamais un journal, et un expurgateur retire', 'anything that looks like one.', 'tout ce qui y ressemble.']];
let d4 = '';
sec.forEach((s, i) => {
  const y = 20 + i * 84;
  d4 += `<rect class="bx${i === 0 ? ' ac' : ''}" x="20" y="${y}" width="560" height="72" rx="6"/><path class="shield" transform="translate(34 ${y + 16})" d="M14 0L28 5V16C28 26 21 32 14 36C7 32 0 26 0 16V5z"/>` +
    tx(80, y + 24, s[0], s[1], 't') + tx(80, y + 43, s[2], s[3]) + tx(80, y + 60, s[4], s[5]);
});
const F4 = fig(4, '0 0 600 450', ['Security model', 'Modèle de sécurité'], ['Five layers: authoritative server, the allowInit code gate, the admin token, launcher CSRF and origin checks, and log redaction.', 'Cinq couches : serveur faisant autorité, garde de code allowInit, jeton admin, CSRF et origine du launcher, expurgation des journaux.'], d4,
  'Sources: docs/PROTOCOL.md (code gate, limits), docs/SERVER.md and docs/DEDICATED.md (admin token), docs/LAUNCHER.md (CSRF, redaction). Plain ws:// sends passwords in clear: use TLS on the Internet.', 'Sources : docs/PROTOCOL.md (garde du code, limites), docs/SERVER.md et docs/DEDICATED.md (jeton admin), docs/LAUNCHER.md (CSRF, expurgation). ws:// brut envoie les mots de passe en clair : utilisez TLS sur Internet.');

// ---- 5 deployment
const dep = [
  ['App on this PC', 'Appli sur ce PC', ['EEM.exe starts the bundled server', '(--eem-server). Host from Play.', 'LAN: Windows asks “Allow access”.'], ['EEM.exe lance le serveur fourni', '(--eem-server). Hébergez via Jouer.', 'LAN : Windows demande « Autoriser ».']],
  ['Dedicated Windows PC', 'PC Windows dédié', ['eem-server.exe with an', 'eem-server.json. Port 8090 by', 'default; see docs/DEDICATED.md.'], ['eem-server.exe avec un', 'eem-server.json. Port 8090 par', 'défaut ; voir docs/DEDICATED.md.']],
  ['Docker', 'Docker', ['docker compose up -d --build.', 'Data in the eem-data volume;', 'refuses to start with no token.'], ['docker compose up -d --build.', 'Données dans le volume eem-data ;', 'refuse de démarrer sans jeton.']],
  ['Linux', 'Linux', ['eem-server-linux-x64 or the', 'tar.gz, started with', 'linux/start.sh. Open 8090/tcp.'], ['eem-server-linux-x64 ou le', 'tar.gz, lancé avec', 'linux/start.sh. Ouvrir 8090/tcp.']],
  ['cloudflared tunnel', 'Tunnel cloudflared', ['In the app (since 0.4.5): Settings', '> Network. Or by hand with', 'cloudflared tunnel --url :8090.'], ['Dans l’appli (depuis la 0.4.5) :', 'Réglages > Réseau. Ou à la main :', 'cloudflared tunnel --url :8090.']],
  ['TLS reverse proxy', 'Proxy inverse TLS', ['Caddy or nginx terminates TLS and', 'forwards WebSocket; players use', 'wss://. Bind to 127.0.0.1.'], ['Caddy ou nginx termine le TLS et', 'relaie le WebSocket ; joueurs en', 'wss://. Écoute sur 127.0.0.1.']]];
let d5 = '';
dep.forEach((s, i) => {
  const x = 20 + (i % 2) * 290, y = 20 + Math.floor(i / 2) * 132;
  d5 += `<rect class="bx${i === 0 ? ' ac' : ''}" x="${x}" y="${y}" width="270" height="116" rx="6"/>` + tx(x + 12, y + 24, s[0], s[1], 't') + [0, 1, 2].map((n) => tx(x + 12, y + 48 + n * 18, s[2][n], s[3][n], 's')).join('');
});
const F5 = fig(5, '0 0 580 420', ['Deployment options', 'Options de déploiement'], ['Six ways to run the server: the app on this PC, a dedicated Windows PC, Docker, Linux, a cloudflared tunnel, or behind a TLS reverse proxy.', 'Six façons d’exécuter le serveur : l’appli sur ce PC, un PC Windows dédié, Docker, Linux, un tunnel cloudflared, ou derrière un proxy inverse TLS.'], d5,
  'Sources: docs/SERVER.md, docs/DEDICATED.md, docs/INSTALLERS.md.', 'Sources : docs/SERVER.md, docs/DEDICATED.md, docs/INSTALLERS.md.');

// ---- 6 protocol
const rows = [
  ['session.create / join / leave', 'C→S', 'Open, enter or leave a session; join carries since (last revision held).', 'Ouvrir, rejoindre ou quitter une session ; join porte since (dernière révision connue).'],
  ['op.submit', 'C→S', 'One edit. The client sends revision 0; the server stamps it.', 'Une édition. Le client envoie revision 0 ; le serveur l’estampille.'],
  ['op.broadcast / op.ack', 'S→C', 'The ordered op to members on the branch; the ack to the author.', 'L’op ordonnée aux membres de la branche ; l’accusé à l’auteur.'],
  ['session.state / sync.request', 'both', 'Snapshot plus catch-up ops; replay a range (over 200 ops gives resync.required).', 'Snapshot et ops de rattrapage ; rejouer un intervalle (plus de 200 ops donne resync.required).'],
  ['snapshot.create / list / restore', 'C→S', 'Saved versions (ring of 10); restore is explicit, never automatic.', 'Versions enregistrées (10 max) ; la restauration est explicite, jamais automatique.'],
  ['sync.verify', 'C→S', 'Compare a digest at a revision: sync.ok or sync.mismatch.', 'Comparer un condensé à une révision : sync.ok ou sync.mismatch.'],
  ['presence.update / presence.state', 'both', 'Ephemeral selection and camera, never stored.', 'Sélection et caméra éphémères, jamais stockées.'],
  ['lock.request / release', 'C→S', 'Soft locks on an entity, shown to the others.', 'Verrous souples sur une entité, montrés aux autres.'],
  ['branch.create / switch / merge', 'C→S', 'Branches and three-way merge; branch.state, branch.merged, branch.mergeFailed back.', 'Branches et fusion à trois voies ; retour par branch.state, branch.merged, branch.mergeFailed.'],
  ['diff.get / session.revert', 'C→S', 'Diff between revisions; revert by state diff.', 'Diff entre révisions ; retour arrière par diff d’état.'],
  ['error { code }', 'S→C', 'Refusals such as unknown-kind, version-mismatch, op-too-large.', 'Refus tels que unknown-kind, version-mismatch, op-too-large.']];
const T = rows.map((r) => { const a = k(r[2], r[3]); return `<tr><td><code>${r[0]}</code></td><td>${r[1]}</td><td data-i18n="${a.id}">${r[2]}</td></tr>`; }).join('');

const body = `
<section class="sec tech"><div class="wrap narrow">
${h('h1', 'Technical overview', 'Vue technique')}
${p('How EEM is built, drawn from the repository docs. Every figure names its source. Protocol version: v:1.', 'Comment EEM est construit, tiré des docs du dépôt. Chaque schéma cite sa source. Version du protocole : v:1.')}
${h('h3', 'Architecture', 'Architecture')}${F1}
${h('h3', 'The life of an edit', 'La vie d’une édition')}${F2}
${h('h3', 'Branches and merge', 'Branches et fusion')}${F3}
${h('h3', 'Security model', 'Modèle de sécurité')}${F4}
${h('h3', 'Deployment', 'Déploiement')}${F5}
${h('h3', 'The protocol, v:1, at a glance', 'Le protocole v:1 en bref')}
${p('One JSON object per WebSocket text frame: <code>{ "v": 1, "kind": "…" }</code>. Unknown fields are ignored and an unknown kind answers <code>unknown-kind</code>, so additions never break older clients. HTTP fallback: <code>POST /v1/send</code>, <code>GET /v1/poll</code>, same envelope.', 'Un objet JSON par trame texte WebSocket : <code>{ "v": 1, "kind": "…" }</code>. Les champs inconnus sont ignorés et un kind inconnu répond <code>unknown-kind</code> : ajouter ne casse jamais les anciens clients. Repli HTTP : <code>POST /v1/send</code>, <code>GET /v1/poll</code>, même enveloppe.')}
<div class="table rv"><table><thead><tr><th>kind</th><th>dir</th><th data-i18n="${k('Purpose', 'Rôle').id}">Purpose</th></tr></thead><tbody>${T}</tbody></table></div>
<p class="note rv" data-i18n="${k('Source: docs/PROTOCOL.md and docs/BRANCHES.md. This is a summary; the full reference is in the documentation.', 'Source : docs/PROTOCOL.md et docs/BRANCHES.md. Ceci est un résumé ; la référence complète est dans la documentation.').id}">Source: docs/PROTOCOL.md and docs/BRANCHES.md. This is a summary; the full reference is in the documentation.</p>
<p class="rv"><a class="btn small" href="docs/PROTOCOL.html">docs/PROTOCOL</a> <a class="btn small" href="docs/ARCHITECTURE.html">docs/ARCHITECTURE</a></p>
</div></section>`;
// fix: the Purpose header key must carry its FR; rebuild header precisely
const DISC = fs.readFileSync(OUT + 'img/discord.svg.txt', 'utf8');
let page = fs.readFileSync(OUT + 'index.html', 'utf8');
const head = page.slice(0, page.indexOf('<section class="hero"'));
const foot = page.slice(page.indexOf('<footer'));
let hd = head.replace('<title>EEM - Eden Editor Multiplayer</title>', '<title>EEM - Technical</title>').replace(/<a href="#(what|features|how|shots|download|faq)"/g, '<a href="index.html#$1"').replace('<a href="#top">', '<a href="index.html">').replace('<link rel="stylesheet" href="css/site2.css">', '<link rel="stylesheet" href="css/site2.css">');
hd = hd.replace('<a href="tech.html" data-i18n="nav_tech">', '<a href="tech.html" class="cur" data-i18n="nav_tech">').replace('<body>', '<body class="page">');
let ft = foot.replace(/href="#(\w+)"/g, 'href="index.html#$1"').replace('<div class="lb" id="lb" hidden role="dialog" aria-modal="true" aria-label="Screenshot"><button class="x" type="button" aria-label="Close">&times;</button><img alt=""></div>\n', '').replace('<script src="js/site2.js">', '<script src="js/tech_fr.js"></script>\n<script src="js/site2.js">');
fs.writeFileSync(OUT + 'tech.html', (hd + '<main id="main">' + body + '</main>\n' + ft).replace(/href="#(top|what|features|how|shots|download|faq)"/g, 'href="index.html#$1"').replace('class="brand" href="index.html#top"', 'class="brand" href="index.html"'));
fs.writeFileSync(OUT + 'js/tech_fr.js', '/* generated by the site build from one EN/FR table */\nwindow.EEM_FR_EXTRA = ' + JSON.stringify(FR) + ';\n');
