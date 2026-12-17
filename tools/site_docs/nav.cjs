'use strict';
// The docs page list, kept for the readers that do not read mkdocs.yml:
//   - tools/site_pages/build.cjs resolves "@doc/<name>" links of the site's own pages and their French twins
//     from DOC_GROUPS.
//   - tools/build_site_docs.cjs writes the redirects from the old docs addresses (site/docs/user-install.html, MOVED
//     below) to the MkDocs pages.
// tools/docs_check.cjs fails when this list and the mkdocs.yml nav name different pages.
//
// Group: [title en, title fr, id, [[slug, en path, fr path, fr slug?], ...]]. The slug is the page's old file name.

const page = (dir, name) => [dir + '-' + name, 'docs/' + dir + '/' + name + '.md', 'docs/' + dir + '/' + name + '.fr.md'];

const DOC_GROUPS = [
  ['Get started', 'Démarrer', 'start', [page('user', 'install'), page('user', 'first-session')]],
  ['Use EEM', 'Utiliser EEM', 'guide', [page('user', 'hosting'), page('user', 'network'), page('user', 'panel'), page('user', 'panel-settings'), page('user', 'versions'), page('user', 'branches'), page('user', 'mission-files'), page('user', 'mods'), page('user', 'addons'), page('user', 'app')]],
  ['Help', 'Aide', 'help', [page('user', 'troubleshooting'), page('user', 'editing-problems'), page('user', 'faq')]],
  ['Mods, translations, problems', 'Mods, traductions, problèmes', 'extend', [page('user', 'modding'), page('user', 'translating'), page('user', 'debugging')]],
  ['Developer reference', 'Référence développeur', 'dev', [page('dev', 'architecture'), page('dev', 'protocol'), page('dev', 'sync'), page('dev', 'server'), page('dev', 'extension'), page('dev', 'diagnostics'), page('dev', 'app'), page('dev', 'mod-compat'), page('dev', 'tools'), page('dev', 'build'), page('dev', 'testing'), page('dev', 'security'), page('dev', 'release'), page('dev', 'contributing'), page('dev', 'translating')]],
  ['Legal', 'Légal', 'legal', [['TERMS', 'docs/legal/TERMS.md', 'docs/legal/TERMS_FR.md', 'TERMS_FR'], ['PRIVACY', 'docs/legal/PRIVACY.md', 'docs/legal/PRIVACY_FR.md', 'PRIVACY_FR']]]
];


// Pages retired before the MkDocs site: site/docs/<old>.html redirects to the page that replaced them (old name).
const MOVED = {
  GETTING_STARTED: 'user-first-session.html', 'GETTING_STARTED.fr': 'user-first-session.fr.html',
  GUIDE: 'user-panel.html', 'GUIDE.fr': 'user-panel.fr.html',
  HOSTING: 'user-hosting.html', 'HOSTING.fr': 'user-hosting.fr.html',
  TROUBLESHOOTING: 'user-troubleshooting.html', 'TROUBLESHOOTING.fr': 'user-troubleshooting.fr.html',
  FAQ: 'user-faq.html', 'FAQ.fr': 'user-faq.fr.html',
  LAUNCHER: 'user-app.html',
  ARCHITECTURE: 'dev-architecture.html', PROTOCOL: 'dev-protocol.html', SYNC: 'dev-sync.html', CONFLICTS: 'dev-sync.html', BRANCHES: 'dev-sync.html',
  BUILD: 'dev-build.html', TESTING: 'dev-testing.html', SECURITY: 'dev-security.html', WORKSHOP: 'dev-release.html', CONTRIBUTING_GUIDE: 'dev-contributing.html',
  TESTERS: 'user-first-session.html', INSTALLERS: 'user-install.html', DEDICATED: 'dev-server.html', SERVER: 'dev-server.html',
  COMMANDS: 'user-panel-settings.html#command-line', CAPACITY: 'dev-server.html#capacity'
};


const META = {
  'user-install': { en: 'Install', fr: 'Installation', ic: 'down', d: ['Get EEM from the Workshop or the installer, turn BattlEye off, and the first-start setup.', 'Obtenir EEM sur le Workshop ou par l’installeur, couper BattlEye, et la configuration de départ.'] },
  'user-first-session': { en: 'First session', fr: 'Première session', ic: 'rocket', d: ['Host a session or join one, and edit a mission together.', 'Héberger ou rejoindre une session, et éditer une mission à plusieurs.'] },
  'user-hosting': { en: 'Hosting and joining', fr: 'Héberger et rejoindre', ic: 'srv', d: ['This PC, the local network, a tunnel, a VPN or a shared server, and passwords.', 'Ce PC, le réseau local, un tunnel, un VPN ou un serveur partagé, et les mots de passe.'] },
  'user-network': { en: 'Firewall, addresses and servers', fr: 'Pare-feu, adresses et serveurs', ic: 'srv', d: ['Test an address, the Windows firewall, a server that stays on, the web console.', 'Tester une adresse, le pare-feu Windows, un serveur toujours allumé, la console web.'] },
  'user-panel': { en: 'The Eden panel', fr: 'Le panneau Eden', ic: 'book', d: ['The status word, the Session, Work and People tabs, roles and the Help page.', 'Le mot d’état, les onglets Session, Travail et Membres, les rôles et la page d’aide.'] },
  'user-panel-settings': { en: 'Settings, menu and shortcuts', fr: 'Réglages, menu et raccourcis', ic: 'wrench', d: ['Settings, language, the EEM menu, the main menu, shortcuts and the command line.', 'Les réglages, la langue, le menu EEM, le menu principal, les raccourcis et la ligne de commande.'] },
  'user-versions': { en: 'Saving and versions', fr: 'Sauvegardes et versions', ic: 'layers', d: ['The mission on your PC, versions on the server, safety copies, restore.', 'La mission sur votre PC, les versions sur le serveur, les copies de sécurité, la restauration.'] },
  'user-branches': { en: 'Copies and merges', fr: 'Copies et fusions', ic: 'branch', d: ['Work on your own copy, merge it back, settle conflicts.', 'Travailler sur sa copie, la fusionner, régler les conflits.'] },
  'user-mission-files': { en: 'Mission files and code', fr: 'Fichiers de mission et code', ic: 'doc', d: ['Which files of the mission folder sync, and the init and code setting.', 'Les fichiers du dossier de mission synchronisés, et le réglage init et code.'] },
  'user-mods': { en: 'Mods', fr: 'Mods', ic: 'app', d: ['Mods in a session, the terrain, members without a mod, getting the missing mods.', 'Les mods en session, le terrain, les membres sans un mod, obtenir les mods manquants.'] },
  'user-addons': { en: 'Mod addons', fr: 'Addons de mods', ic: 'git', d: ['How Eden mods sync, the official addons and their limits, who decides which mod code runs.', 'La synchro des mods Eden, les addons officiels et leurs limites, qui décide du code des mods.'] },
  'user-app': { en: 'The EEM app', fr: 'L’appli EEM', ic: 'app', d: ['The desktop app: play, host, mods, server, logs, and the terminal commands.', 'L’appli de bureau : jouer, héberger, mods, serveur, journaux, et les commandes du terminal.'] },
  'user-troubleshooting': { en: 'Troubleshooting: connecting', fr: 'Dépannage : connexion', ic: 'buoy', d: ['Cannot connect, host or join: the symptom and the fix.', 'Impossible de se connecter, d’héberger ou de rejoindre : le symptôme et la solution.'] },
  'user-editing-problems': { en: 'Troubleshooting: editing', fr: 'Dépannage : édition', ic: 'buoy', d: ['In a session and something does not sync: the symptom and the fix.', 'En session, quelque chose ne passe pas : le symptôme et la solution.'] },
  'user-faq': { en: 'FAQ', fr: 'FAQ', ic: 'help', d: ['Short answers to the questions people ask first.', 'Des réponses courtes aux premières questions.'] },
  'user-modding': { en: 'Make your mod sync', fr: 'Faire synchroniser votre mod', ic: 'git', d: ['For mod authors: when a mod’s values do not sync, step by step, with a real addon as the example.', 'Pour les auteurs de mods : quand les valeurs d’un mod ne passent pas, pas à pas, avec un vrai addon en exemple.'] },
  'user-translating': { en: 'Translate EEM', fr: 'Traduire EEM', ic: 'doc', d: ['Add or finish a language: one file, two commands, and how to see the result.', 'Ajouter ou finir une langue : un fichier, deux commandes, et comment voir le résultat.'] },
  'user-debugging': { en: 'Problem reports and logs', fr: 'Rapports de problème et journaux', ic: 'buoy', d: ['Something is wrong: make a problem report, find the logs, and where to send them.', 'Quelque chose ne va pas : faire un rapport de problème, trouver les journaux, et où les envoyer.'] },
  'dev-architecture': { en: 'Architecture', fr: 'Architecture', ic: 'layers', d: ['The layers from the Eden engine to the server, and how a change travels.', 'Les couches du moteur Eden au serveur, et le trajet d’un changement.'] },
  'dev-protocol': { en: 'Protocol', fr: 'Protocole', ic: 'arrows', d: ['Protocol v1: messages, limits, operation types and compatibility rules.', 'Protocole v1 : messages, limites, types d’opération et règles de compatibilité.'] },
  'dev-sync': { en: 'Sync model', fr: 'Modèle de synchro', ic: 'sync', d: ['Revisions, snapshots, conflicts, undo, branches and merge, per-category coverage.', 'Révisions, snapshots, conflits, annulation, branches et fusion, couverture par catégorie.'] },
  'dev-server': { en: 'The server', fr: 'Le serveur', ic: 'srv', d: ['Flags, configuration, dedicated and Linux hosting, capacity, the Rust server.', 'Options, configuration, hébergement dédié et Linux, capacité, le serveur Rust.'] },
  'dev-extension': { en: 'The extension', fr: 'L’extension', ic: 'wrench', d: ['The transport DLL: functions, hosting, tunnel, build and self-tests.', 'La DLL de transport : fonctions, hébergement, tunnel, compilation et auto-tests.'] },
  'dev-diagnostics': { en: 'Diagnostics', fr: 'Diagnostic', ic: 'flask', d: ['Log lines, performance measures, the problem report and how to read it.', 'Lignes de journal, mesures de performance, le rapport de problème et sa lecture.'] },
  'dev-app': { en: 'The app, internals', fr: 'L’appli, en interne', ic: 'app', d: ['What the desktop app runs, its API, files and security model.', 'Ce que lance l’appli de bureau, son API, ses fichiers et son modèle de sécurité.'] },
  'dev-mod-compat': { en: 'Mod compatibility', fr: 'Compatibilité des mods', ic: 'git', d: ['For mod authors: compatibility sheets, bridges and how to add one.', 'Pour les auteurs de mods : fiches de compatibilité, ponts et comment en ajouter.'] },
  'dev-tools': { en: 'Tools and the local API', fr: 'Outils et API locale', ic: 'wrench', d: ['For tool makers: the addon folder and manifest, the local developer API and the eem command.', 'Pour les auteurs d’outils : le dossier d’un addon et son manifeste, l’API locale de développement et la commande eem.'] },
  'dev-build': { en: 'Build', fr: 'Compilation', ic: 'wrench', d: ['Build the mod, the extension, the server, the app and the installers.', 'Compiler le mod, l’extension, le serveur, l’appli et les installeurs.'] },
  'dev-testing': { en: 'Testing', fr: 'Tests', ic: 'flask', d: ['The automated suites, the Eden autotest and what each one proves.', 'Les suites automatiques, l’autotest Eden et ce que chacun prouve.'] },
  'dev-security': { en: 'Security', fr: 'Sécurité', ic: 'shield', d: ['The security model, the gate and the scanners.', 'Le modèle de sécurité, la barrière et les scanners.'] },
  'dev-release': { en: 'Release', fr: 'Publication', ic: 'down', d: ['Version, release notes, packaging, signing, Workshop and the docs check.', 'Version, notes de version, paquets, signature, Workshop et vérification de la doc.'] },
  'dev-contributing': { en: 'Contributing', fr: 'Contribuer', ic: 'git', d: ['Where things live, the checks to run, generated files.', 'Où sont les choses, les vérifications à lancer, les fichiers générés.'] },
  'dev-translating': { en: 'Translating', fr: 'Traduire', ic: 'doc', d: ['Add a language: one file, the checks, what is translated and what is not.', 'Ajouter une langue : un fichier, les vérifications, ce qui est traduit et ce qui ne l’est pas.'] },
  TERMS: { en: 'Terms of use', fr: 'Conditions d’utilisation', ic: 'shield', d: ['What EEM does and what you accept by using it.', 'Ce que fait EEM et ce que vous acceptez en l’utilisant.'] },
  PRIVACY: { en: 'Privacy policy', fr: 'Confidentialité', ic: 'eye', d: ['No telemetry, no account: what the software stores and where it talks.', 'Ni télémétrie ni compte : ce que le logiciel conserve et avec qui il parle.'] }
};


/** The MkDocs address of a docs file, relative to site/docs: docs/user/install.md -> user/install/. */
const sitePath = (rel) => rel.replace(/^docs\//, '').replace(/(\.fr)?\.md$/, '/').replace(/^index\/$/, '');

/** Every old address (file name under site/docs) -> its MkDocs address (under site/docs, may carry a #section).
    French pages live under fr/; the French legal texts keep their _FR file names but are shown at fr/legal/<NAME>/. */
function redirects() {
  const out = { 'index.fr.html': 'fr/' };
  for (const g of DOC_GROUPS) for (const [slug, en, , frSlug] of g[3]) {
    out[slug + '.html'] = sitePath(en);
    out[(frSlug || slug + '.fr') + '.html'] = 'fr/' + sitePath(en);
  }
  for (const [old, to] of Object.entries(MOVED)) {
    const [file, hash] = to.split('#');
    if (out[file] === undefined) throw new Error('nav.cjs: MOVED ' + old + ' points to ' + to + ', which is not a page');
    out[old + '.html'] = out[file] + (hash ? '#' + hash : '');
  }
  return out;
}

module.exports = { DOC_GROUPS, MOVED, META, sitePath, redirects };
