'use strict';
// The front door to tools/: one short command per job, each one handing over to the real tool.
//
//   tools\dev.bat                       the grouped command list (same as: help)
//   tools\dev.bat help <group> [name]   one group, or one command: its tool, what it does, its arguments
//   tools\dev.bat <group> <name> [...]  run that command; everything after the name goes to the tool untouched
//   tools\dev.bat check [--all]         every no-game static check of AGENTS.md section 5, a list of what failed
//   tools\dev.bat gen [--check]         every generator (or each generator's --check)
//   node tools/dev.cjs readme [--check] write (or verify) the generated part of tools/README.md and README.fr.md
//
// dev's own options go BEFORE the group: --print shows the command lines and runs nothing.
// A --help or -h anywhere after the command shows that command's help instead of running it: several tools
// do not know --help and would take it as "go" (build_release.cjs starts the real build).
//
// This file only dispatches. Every tool stays runnable on its own, exactly as the docs, AGENTS.md and CI call it,
// and the exact command line is printed before it runs, so the real tool is never hidden.
// COMMANDS below is the single source of the list, the help and the per-tool part of both READMEs;
// tools/dev.test.cjs fails when a tool in tools/ is in neither COMMANDS nor NOT_A_COMMAND, or the READMEs are stale.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');

// Group order, titles and one line each, in both languages.
const GROUPS = [
  ['check', 'Checks (no game)', 'Contrôles (sans le jeu)', 'Static checks and self-tests: what to run before a commit.', 'Contrôles statiques et auto-tests : à lancer avant un commit.'],
  ['gen', 'Generators', 'Générateurs', 'Rewrite the committed files that come from a source (UI block, translations, theme, versions...).', 'Réécrivent les fichiers commités qui viennent d’une source (bloc d’interface, traductions, thème, versions...).'],
  ['build', 'Build', 'Construire', 'The mod, the DLL, the Rust programs, the installers, the Workshop folder.', 'Le mod, la DLL, les programmes Rust, les installeurs, le dossier Workshop.'],
  ['test', 'Tests with the game or a server', 'Tests avec le jeu ou un serveur', 'Protocol suite, Arma autotest, two-instance and live tests.', 'Suite protocole, autotest Arma, tests à deux instances et en direct.'],
  ['release', 'Release', 'Version publiée', 'Notes, the full release build, its verification, signing, pictures.', 'Notes, construction complète de la version, vérification, signature, images.'],
  ['i18n', 'Translations', 'Traductions', 'Start a language, see its state, build the translators’ sheet.', 'Démarrer une langue, voir son état, produire la feuille des traducteurs.'],
  ['site', 'Website and docs', 'Site et documentation', 'The MkDocs docs, the website pages around them, the browser check.', 'La doc MkDocs, les pages du site autour, la vérification dans un navigateur.'],
  ['shots', 'Screenshots', 'Captures d’écran', 'Pictures of the panel, the app and the server console, and window capture helpers.', 'Images du panneau, de l’appli et de la console serveur, et aides de capture de fenêtre.'],
  ['art', 'Brand art', 'Images de marque', 'Icons, logos, PAA textures, posters: run by hand when the artwork changes.', 'Icônes, logos, textures PAA, affiches : à la main quand le visuel change.'],
  ['compat', 'Mod compatibility', 'Compatibilité des mods', 'Read a mod’s PBOs; refresh the manifests the official addons are checked against.', 'Lire les PBO d’un mod ; rafraîchir les manifestes des addons officiels.'],
  ['diag', 'Diagnostics', 'Diagnostic', 'Read a problem report, dump a game config.', 'Lire un rapport de problème, extraire une config du jeu.'],
  ['run', 'Run from a checkout', 'Lancer depuis les sources', 'The server, the eem command line, Docker, the .env file.', 'Le serveur, la ligne de commande eem, Docker, le fichier .env.'],
];

// What a tool needs installed. Keys used in `needs` below.
const NEEDS = {
  node: ['Node.js 22.18+', 'Node.js 22.18+'],
  python: ['Python 3', 'Python 3'],
  pillow: ['Pillow (`pip install pillow`)', 'Pillow (`pip install pillow`)'],
  mkdocs: ['MkDocs (`pip install -r requirements-docs.txt`)', 'MkDocs (`pip install -r requirements-docs.txt`)'],
  edge: ['Microsoft Edge (headless)', 'Microsoft Edge (sans fenêtre)'],
  chromium: ['a Chromium browser (Edge or Chrome, found by tests/e2e/cdp.mjs)', 'un navigateur Chromium (Edge ou Chrome, trouvé par tests/e2e/cdp.mjs)'],
  msvc: ['Visual Studio C++ build tools (x64 cl.exe)', 'les outils C++ de Visual Studio (cl.exe x64)'],
  rust: ['Rust (cargo, MSVC toolchain)', 'Rust (cargo, chaîne MSVC)'],
  docker: ['a running Docker engine', 'un moteur Docker démarré'],
  wsl: ['WSL', 'WSL'],
  nsis: ['NSIS 3 (makensis)', 'NSIS 3 (makensis)'],
  wix: ['WiX v4+ (`wix` dotnet tool)', 'WiX v4+ (outil dotnet `wix`)'],
  git: ['git', 'git'],
  armatools: ['Arma 3 Tools (DSSignFile, DSCheckSignatures)', 'Arma 3 Tools (DSSignFile, DSCheckSignatures)'],
  arma: ['Arma 3', 'Arma 3'],
  devdeps: ['the test dev dependencies (`cd tests && npm ci`)', 'les dépendances de dev des tests (`cd tests && npm ci`)'],
  windows: ['Windows', 'Windows'],
};

// One row per command. Fields:
//   id        "<group> <name>"           f       the file it runs, from the repository root
//   run       node | node-test | python | cmd | powershell (default from the extension)
//   pre       arguments always given first ({tmp} = the system temp folder)
//   s         [en, fr] one line for the list   d    [en, fr] what it does and when you need it
//   args      [[argument, en, fr], ...]       env  [[VARIABLE, en, fr], ...]
//   writes    [en, fr]                         needs [keys of NEEDS]
//   ex        example arguments                cwd   working folder, from the root (default: the root)
//   check     argument lists `dev check` runs (absent: not part of it); slow: only with `dev check --all`
//   gen       part of `dev gen`; its --check form (if it has one) is in `check`
const COMMANDS = [
  // ------------------------------------------------------------------ check
  { id: 'check ci', f: 'tools/check.bat', check: null,
    s: ['What CI runs on Windows: protocol tests, typecheck, linters, security, budgets.', 'Ce que la CI lance sous Windows : tests protocole, typage, linters, sécurité, budgets.'],
    d: ['The historical quick check (`tools\\check.bat`), run by .github/workflows/performance.yml. It starts with the fast protocol tier (builds server-rs if missing, about 40 s), so it is slower than `dev check`, and it writes tests/RESULTS.md.', 'Le contrôle rapide historique (`tools\\check.bat`), lancé par .github/workflows/performance.yml. Il commence par le palier rapide des tests protocole (construit server-rs s’il manque, environ 40 s) : plus lent que `dev check`, et il écrit tests/RESULTS.md.'],
    args: [['--slow', 'also the slow protocol tier (stress, scenarios at full size)', 'ajoute le palier lent des tests protocole (stress, scénarios en taille réelle)'], ['--pentest', 'also the active protocol pentest (security/pentest.mjs) against a local server', 'ajoute le pentest actif du protocole (security/pentest.mjs) contre un serveur local']],
    writes: ['tests/RESULTS.md, %TEMP%\\eem-deps-policy.json', 'tests/RESULTS.md, %TEMP%\\eem-deps-policy.json'],
    needs: ['node', 'devdeps', 'windows'], ex: '--slow' },
  { id: 'check module', f: 'tools/module_shape.cjs', check: [[]],
    s: ['TypeScript module shape: CommonJS at run time, `import type` only (AGENTS.md 3).', 'Forme des modules TypeScript : CommonJS à l’exécution, `import type` seulement (AGENTS.md 3).'],
    d: ['Scans tests/lib for `import x from` and `export const`, which Node’s type stripping cannot run. Run it after touching a .ts module.', 'Cherche dans tests/lib les `import x from` et `export const`, que le retrait des types de Node ne sait pas exécuter. À lancer après avoir touché un module .ts.'],
    needs: ['node'] },
  { id: 'check types', f: 'tests/node_modules/typescript/bin/tsc', run: 'node', pre: ['--noEmit', '-p', 'tests/tsconfig.json'], check: [[]],
    s: ['Typecheck of the test suite (tsc --noEmit).', 'Vérification des types de la suite de tests (tsc --noEmit).'],
    d: ['The same as `cd tests && ./node_modules/.bin/tsc --noEmit -p tsconfig.json`. Needs the dev dependencies of tests/.', 'Identique à `cd tests && ./node_modules/.bin/tsc --noEmit -p tsconfig.json`. Demande les dépendances de dev de tests/.'],
    needs: ['node', 'devdeps'] },
  { id: 'check sqf', f: 'tools/sqf_lint.cjs', check: [[]],
    s: ['SQF structure: bracket balance, `$name` typos, duplicate autotest ids.', 'Structure SQF : équilibre des parenthèses, fautes `$name`, identifiants d’autotest en double.'],
    d: ['Walks addon/ and addons/. One malformed statement stops a whole function file from compiling, and the engine only says so at mod load (AGENTS.md 4.7). Not a parser.', 'Parcourt addon/ et addons/. Une instruction mal formée empêche tout un fichier de fonctions de compiler, et le moteur ne le dit qu’au chargement du mod (AGENTS.md 4.7). Ce n’est pas un analyseur complet.'],
    args: [['--selftest', 'prove the rules fire on broken samples', 'prouve que les règles se déclenchent sur des exemples cassés']], needs: ['node'] },
  { id: 'check config', f: 'tools/config_lint.cjs', check: [[]],
    s: ['addon/config.cpp braces, brackets and duplicate declarations.', 'Accolades, crochets et déclarations en double de addon/config.cpp.'],
    d: ['The engine reports a config error as a nesting path, far from the real line, and refuses the whole addon (AGENTS.md 4.10, 4.19). Run it after `gen dock` rewrote config.cpp.', 'Le moteur signale une erreur de config par un chemin d’imbrication loin de la vraie ligne, et refuse tout l’addon (AGENTS.md 4.10, 4.19). À lancer après que `gen dock` a réécrit config.cpp.'],
    needs: ['node'] },
  { id: 'check kinds', f: 'tools/check_protocol_kinds.cjs', check: [[]],
    s: ['Every message kind the addon sends is accepted by the server, and the reverse.', 'Chaque type de message envoyé par l’addon est accepté par le serveur, et l’inverse.'],
    d: ['Compares the SQF senders and handlers with CLIENT_KINDS and the sends of server-rs/src.', 'Compare les envois et gestionnaires SQF avec CLIENT_KINDS et les envois de server-rs/src.'],
    needs: ['node'] },
  { id: 'check dialog', f: 'tools/check_dialog.cjs', check: [[], ['--selftest']],
    s: ['Eden UI wiring: every button has an action, every action a case, every idc exists.', 'Câblage de l’interface Eden : chaque bouton a une action, chaque action un cas, chaque idc existe.'],
    d: ['Guards against a button that renders and does nothing (AGENTS.md 4.14). Reads the generated config.cpp and the dock SQF.', 'Protège contre un bouton qui s’affiche et ne fait rien (AGENTS.md 4.14). Lit le config.cpp généré et le SQF du panneau.'],
    args: [['--selftest', 'mutate the sources in memory and prove each check fails', 'modifie les sources en mémoire et prouve que chaque contrôle échoue']], needs: ['node'] },
  { id: 'check idc', f: 'tools/check_idc.cjs', check: [[]],
    s: ['No two controls of the RscDisplayEEM* dialogs share an idc.', 'Deux contrôles des fenêtres RscDisplayEEM* ne partagent pas un idc.'],
    d: ['A duplicate idc is ambiguous in the engine: displayCtrl returns one of the two. The dock’s idcs are checked by `check dialog`.', 'Un idc en double est ambigu pour le moteur : displayCtrl renvoie l’un des deux. Les idc du panneau sont vérifiés par `check dialog`.'],
    args: [['--selftest', 'prove a duplicate is reported', 'prouve qu’un doublon est signalé']], needs: ['node'] },
  { id: 'check geometry', f: 'tools/dock_geometry.cjs', check: [[]],
    s: ['Every label of the Eden panel fits its control, in every shipped language.', 'Chaque libellé du panneau Eden tient dans son contrôle, dans chaque langue livrée.'],
    d: ['A conservative width estimate of each literal and translated label against its control; also self-checks its negative cases.', 'Estimation prudente de la largeur de chaque libellé, littéral ou traduit, face à son contrôle ; vérifie aussi ses propres cas négatifs.'],
    needs: ['node'] },
  { id: 'check compat', f: 'tools/compat_lint.cjs', check: [[]],
    s: ['Checks compatibility sheets: the official addons, or the files you name.', 'Vérifie les fiches de compatibilité : les addons officiels, ou les fichiers indiqués.'],
    d: ['Without an argument: every addon in addons/. With files: the CfgEEMCompat classes of a mod author’s config, or an addon.json / addon folder. Exit 1 on any error.', 'Sans argument : chaque addon de addons/. Avec des fichiers : les classes CfgEEMCompat de la config d’un auteur de mod, ou un addon.json / dossier d’addon. Code 1 à la moindre erreur.'],
    args: [['<file.hpp|config.cpp|addon.json|folder> ...', 'check only these', 'ne vérifie que ceux-là']], needs: ['node'], ex: 'addons/cba' },
  { id: 'check encoding', f: 'tools/check_encoding.cjs', check: [[]],
    s: ['No CJK or replacement character outside languages.json, no CRLF where .gitattributes wants LF.', 'Pas de CJK ni de caractère de remplacement hors languages.json, pas de CRLF là où .gitattributes veut LF.'],
    d: ['Walks the whole repository (build output skipped).', 'Parcourt tout le dépôt (sorties de build ignorées).'],
    needs: ['node'] },
  { id: 'check dll', f: 'tools/prebuilt_dll.cjs', check: [[], ['--selftest']],
    s: ['prebuilt/EEM_x64.dll is not older than extension/’s source.', 'prebuilt/EEM_x64.dll n’est pas plus ancienne que la source de extension/.'],
    d: ['The one DLL in git carries a stamp (source hash, DLL hash). A source edit without a rebuild fails here. After `build dll`, run it with --update.', 'La seule DLL du dépôt porte un tampon (empreinte de la source et de la DLL). Une source modifiée sans recompilation échoue ici. Après `build dll`, lancez-le avec --update.'],
    args: [['--update', 'copy build/dll/EEM_x64.dll to prebuilt/ and rewrite the stamp', 'copie build/dll/EEM_x64.dll dans prebuilt/ et réécrit le tampon'], ['--selftest', 'prove the check can fail (changed source, swapped DLL)', 'prouve que le contrôle peut échouer (source changée, DLL remplacée)']],
    writes: ['with --update: prebuilt/EEM_x64.dll and prebuilt/EEM_x64.dll.json', 'avec --update : prebuilt/EEM_x64.dll et prebuilt/EEM_x64.dll.json'], needs: ['node'], ex: '--update' },
  { id: 'check docs', f: 'tools/docs_check.cjs', check: [[]],
    s: ['docs/user and docs/dev: both languages, navs, links, real files and flags, UI labels, version stamp.', 'docs/user et docs/dev : deux langues, navigations, liens, vrais fichiers et options, libellés, version.'],
    d: ['Fails when the docs fall behind the tree: a page in one language only, a dead link or anchor, a code span naming a missing file or a flag no source has, a **bold** text that is not a UI label. tools/README*.md are not in its scope.', 'Échoue quand la doc prend du retard : page dans une seule langue, lien ou ancre morts, code qui nomme un fichier absent ou une option introuvable, **gras** qui n’est pas un libellé. tools/README*.md ne sont pas dans son périmètre.'],
    args: [['--root DIR', 'check another tree (the self-test uses it)', 'vérifie un autre arbre (l’auto-test s’en sert)']], needs: ['node'] },
  { id: 'check theme', f: 'tools/theme.test.mjs', check: [[]],
    s: ['theme/tokens.json drives every derived file; no hand edit, no drift.', 'theme/tokens.json pilote chaque fichier dérivé ; ni retouche à la main, ni dérive.'],
    d: ['Runs `gen theme` for real and puts the committed copies back on exit.', 'Lance vraiment `gen theme` et remet les copies commitées en sortie.'], needs: ['node'] },
  { id: 'check i18n', f: 'tools/i18n.test.mjs', check: [[]],
    s: ['Translations against each other and the call sites: no missing key, no dropped placeholder.', 'Traductions entre elles et face aux appels : pas de clé manquante, pas d’espace réservé perdu.'],
    d: ['Runs gen_i18n in the real tree (outputs snapshotted and restored) and a third-language case in a temporary copy.', 'Lance gen_i18n dans l’arbre réel (sorties sauvegardées puis remises) et un cas de troisième langue dans une copie temporaire.'], needs: ['node'] },
  { id: 'check bi-env', f: 'tools/bi_env.test.cjs', check: [[]],
    s: ['Unit test of the BetterInstaller rebuild environment (tools/lib/bi_env.cjs).', 'Test unitaire de l’environnement de reconstruction de BetterInstaller (tools/lib/bi_env.cjs).'],
    d: ['Low-memory cargo settings, toolchain choice, the out-of-memory hint.', 'Réglages cargo économes en mémoire, choix de la chaîne, conseil en cas de mémoire épuisée.'], needs: ['node'] },
  { id: 'check markdown', f: 'tools/markdown.test.mjs', run: 'node-test', check: [[]],
    s: ['The site’s Markdown renderer escapes everything it emits.', 'Le rendu Markdown du site échappe tout ce qu’il produit.'],
    d: ['Pins tools/lib/markdown.mjs, above all its escaping (a security property).', 'Fige tools/lib/markdown.mjs, surtout son échappement (une propriété de sécurité).'], needs: ['node'] },
  { id: 'check versions', f: 'tools/version.test.mjs', run: 'node-test', check: [[]],
    s: ['Every generated version constant matches version.json.', 'Chaque constante de version générée correspond à version.json.'],
    d: ['And no other file declares a version literal of its own.', 'Et aucun autre fichier ne déclare sa propre version en dur.'], needs: ['node'] },
  { id: 'check versions-selftest', f: 'tools/version.selftest.cjs', check: [[]],
    s: ['Breaks config.cpp’s version on purpose and proves `check versions` goes red.', 'Casse volontairement la version de config.cpp et prouve que `check versions` passe au rouge.'],
    d: ['Restores the file afterwards; if the restore fails, git status shows versionStr = "0.0.0-stale".', 'Remet le fichier ensuite ; si la remise échoue, git status montre versionStr = "0.0.0-stale".'], needs: ['node'] },
  { id: 'check rpt', f: 'tools/rpt_wait.test.mjs', check: [[]],
    s: ['Self-test of the RPT watcher: every exit code can be produced.', 'Auto-test du guetteur de RPT : chaque code de sortie peut être obtenu.'],
    d: ['Runs tools/rpt_wait.cjs with --no-launch against fabricated RPTs. Launches nothing.', 'Lance tools/rpt_wait.cjs avec --no-launch sur des RPT fabriqués. Ne démarre rien.'], needs: ['node'] },
  { id: 'check installer', f: 'tools/installer_safety.test.cjs', check: [[]],
    s: ['What installers and packagers must never do, on the real functions.', 'Ce que les installeurs et l’empaquetage ne doivent jamais faire, sur les vraies fonctions.'],
    d: ['Keys and debug symbols never ship (ship_filter), a failed registry query is never read as "not installed" (verify_dist), the NSIS uninstaller deletes by name and never through a link (nsis_filelist). Runs no installer.', 'Les clés et symboles de débogage ne partent jamais (ship_filter), une lecture du registre ratée n’est jamais lue comme « pas installé » (verify_dist), le désinstalleur NSIS supprime par nom et jamais à travers un lien (nsis_filelist). Ne lance aucun installeur.'], needs: ['node'] },
  { id: 'check docs-test', f: 'tools/docs_check.test.cjs', check: [[]],
    s: ['Self-test of `check docs`: each rule fires on its broken case.', 'Auto-test de `check docs` : chaque règle se déclenche sur son cas cassé.'],
    d: ['Builds fixture trees in the temp folder.', 'Construit des arbres de test dans le dossier temporaire.'], needs: ['node'] },
  { id: 'check notes', f: 'tools/release_notes.test.cjs', check: [[]],
    s: ['Every version’s release notes exist in both languages with the same sections.', 'Les notes de chaque version existent dans les deux langues avec les mêmes sections.'],
    d: ['Also checks that version.json’s version has notes (AGENTS.md 8) and the scaffold’s keyword grouping.', 'Vérifie aussi que la version de version.json a ses notes (AGENTS.md 8) et le classement par mots-clés du squelette.'], needs: ['node'] },
  { id: 'check dev', f: 'tools/dev.test.cjs', check: [[]],
    s: ['This front door: every tool documented, READMEs up to date, unknown commands refused.', 'Cette porte d’entrée : chaque outil documenté, README à jour, commandes inconnues refusées.'],
    d: ['Fails when a tool is added to tools/ without a row here (or a NOT_A_COMMAND line), when a documented flag is not in its tool, or when tools/README*.md differ from the table.', 'Échoue quand un outil arrive dans tools/ sans ligne ici (ou dans NOT_A_COMMAND), quand une option documentée n’existe pas dans son outil, ou quand tools/README*.md diffèrent de la table.'], needs: ['node'] },
  { id: 'check security', f: 'security/gate.test.mjs', check: [[]],
    s: ['The security gate decides correctly (security/gate.mjs).', 'La barrière de sécurité décide correctement (security/gate.mjs).'],
    d: ['AGENTS.md 10: the gate decision is code, versioned and tested.', 'AGENTS.md 10 : la décision de la barrière est du code, versionné et testé.'], needs: ['node'] },
  { id: 'check semgrep', f: 'security/semgrep-sqf.test.mjs', check: [[]],
    s: ['The SQF Semgrep rules fire on the faulty case and stay quiet on the fixed one.', 'Les règles Semgrep SQF se déclenchent sur le cas fautif et se taisent sur le cas corrigé.'],
    d: ['Text rules with known blind spots; this proves both directions.', 'Règles textuelles aux angles morts connus ; ceci prouve les deux sens.'], needs: ['node'] },
  { id: 'check deps-test', f: 'security/deps.test.mjs', check: [[]],
    s: ['Self-test of the dependency policy checker.', 'Auto-test du vérificateur de dépendances.'],
    d: ['Rule 3 of AGENTS.md, proved in both directions.', 'La règle 3 d’AGENTS.md, prouvée dans les deux sens.'], needs: ['node'] },
  { id: 'check deps', f: 'security/deps.mjs', pre: ['--out', '{tmp}/eem-deps-policy.json'], check: [[]],
    s: ['Rule 3: server-rs and eem-common lock no crate, the app only its allowed ones.', 'Règle 3 : server-rs et eem-common ne verrouillent aucune crate, l’appli seulement celles permises.'],
    d: ['Reads the Cargo manifests and lock files. dev writes its report to the temp folder, as check.bat does.', 'Lit les manifestes et verrous Cargo. dev écrit son rapport dans le dossier temporaire, comme check.bat.'],
    writes: ['%TEMP%\\eem-deps-policy.json', '%TEMP%\\eem-deps-policy.json'], needs: ['node'] },
  { id: 'check budget', f: 'bench/bench.mjs', pre: ['budget'], check: [[]],
    s: ['The static budgets CI enforces (sizes, counts).', 'Les budgets statiques imposés par la CI (tailles, nombres).'],
    d: ['`node bench/bench.mjs budget`. The other bench modes (timing, load, scenarios) are run by hand.', '`node bench/bench.mjs budget`. Les autres modes du banc (timing, load, scenarios) se lancent à la main.'], needs: ['node'] },
  { id: 'check docs-site', f: 'mkdocs', run: 'python-m', pre: ['build', '--strict'], check: [[]], slow: true,
    s: ['The docs site builds with zero warnings (`python -m mkdocs build --strict`).', 'Le site de doc se construit sans aucun avertissement (`python -m mkdocs build --strict`).'],
    d: ['Writes site/docs/ (git-ignored). Part of `dev check --all` only.', 'Écrit site/docs/ (ignoré par git). Seulement dans `dev check --all`.'],
    writes: ['site/docs/', 'site/docs/'], needs: ['python', 'mkdocs'] },

  // ------------------------------------------------------------------ gen
  { id: 'gen theme', f: 'tools/gen_theme.cjs', gen: true,
    s: ['Theme tokens to SQF, Rust and CSS.', 'Jetons du thème vers SQF, Rust et CSS.'],
    d: ['theme/tokens.json is the one source of colour and size. No --check mode: `check theme` regenerates and compares. Run it after editing the tokens, then `gen console`.', 'theme/tokens.json est la seule source des couleurs et tailles. Pas de mode --check : `check theme` régénère et compare. À lancer après avoir modifié les jetons, puis `gen console`.'],
    writes: ['addon/functions/fn_themeColor.sqf, app-native/src/gen/theme.rs, console/theme.css', 'addon/functions/fn_themeColor.sqf, app-native/src/gen/theme.rs, console/theme.css'], needs: ['node'] },
  { id: 'gen i18n', f: 'tools/gen_i18n.cjs', gen: true, check: [['--check']],
    s: ['Translation tables for the game, the app and the console.', 'Tables de traduction pour le jeu, l’appli et la console.'],
    d: ['From i18n/ (strings.json and i18n/<code>.json). Run it after any text change. addon/stringtable.xml comes from `gen dock`.', 'À partir de i18n/ (strings.json et i18n/<code>.json). À lancer après tout changement de texte. addon/stringtable.xml vient de `gen dock`.'],
    args: [['--check', 'write nothing; exit 1 when a committed output differs', 'n’écrit rien ; code 1 si une sortie commitée diffère'], ['--no-geometry', 'skip the panel label length check', 'saute le contrôle de longueur des libellés du panneau']],
    env: [['EEM_I18N_DRAFT', '`1` ships languages under the completeness threshold too (for a translator testing a draft)', '`1` livre aussi les langues sous le seuil de complétude (pour un traducteur qui teste un brouillon)']],
    writes: ['addon/functions/fn_tr.sqf, fn_langList.sqf, app-native/src/gen/i18n.rs, console/i18n.js', 'addon/functions/fn_tr.sqf, fn_langList.sqf, app-native/src/gen/i18n.rs, console/i18n.js'], needs: ['node'], ex: '--check' },
  { id: 'gen dock', f: 'tools/gen_dock.cjs', gen: true, check: [['--check']],
    s: ['The Eden UI block of config.cpp, the stringtable and the run-time layout tables.', 'Le bloc d’interface Eden de config.cpp, la stringtable et les tables de mise en page.'],
    d: ['The dock, toolbar, menu and dialogs are tables in this file; never edit the generated block by hand. Then run `check config`, `check dialog`, `check geometry`.', 'Le panneau, la barre d’outils, le menu et les fenêtres sont des tables dans ce fichier ; ne retouchez jamais le bloc généré. Ensuite `check config`, `check dialog`, `check geometry`.'],
    args: [['--check', 'fail when any output is out of date', 'échoue si une sortie n’est pas à jour']],
    env: [['EEM_DOCK_WHY', 'a width in grid units: print every label that needs more than that', 'une largeur en unités de grille : affiche chaque libellé qui demande plus']],
    writes: ['addon/config.cpp (UI and CfgMods blocks), addon/stringtable.xml, addon/functions/fn_uiStrings.sqf, fn_dockGeom.sqf, tools/mod.cpp, addon/data/license.txt', 'addon/config.cpp (blocs UI et CfgMods), addon/stringtable.xml, addon/functions/fn_uiStrings.sqf, fn_dockGeom.sqf, tools/mod.cpp, addon/data/license.txt'], needs: ['node'], ex: '--check' },
  { id: 'gen console', f: 'tools/gen_console.cjs', gen: true, check: [['--check']],
    s: ['Folds console/ into the one page the server serves.', 'Replie console/ en une seule page servie par le serveur.'],
    d: ['Inline style and script allowed by hash. Run it after `gen i18n` or `gen theme` touched console/.', 'Style et script en ligne autorisés par empreinte. À lancer après que `gen i18n` ou `gen theme` a touché console/.'],
    args: [['--check', 'write nothing; exit 1 when the page is stale', 'n’écrit rien ; code 1 si la page est périmée']],
    writes: ['server-rs/src/console_assets.rs', 'server-rs/src/console_assets.rs'], needs: ['node'] },
  { id: 'gen compat', f: 'tools/gen_compat.cjs', gen: true, check: [['--check']],
    s: ['Official addons: reviewed-function list, addon index, staged PBO folders.', 'Addons officiels : liste des fonctions relues, index des addons, dossiers PBO préparés.'],
    d: ['Reads addons/<id>/addon.json and sheet.hpp. tools/pack_pbo.py runs the --stage form on every build.', 'Lit addons/<id>/addon.json et sheet.hpp. tools/pack_pbo.py lance la forme --stage à chaque build.'],
    args: [['--check', 'write nothing; fail on an addon error or a stale committed output', 'n’écrit rien ; échoue sur une erreur d’addon ou une sortie commitée périmée'], ['--stage DIR', 'also write one eem_addon_<id>/ folder per addon into DIR', 'écrit aussi un dossier eem_addon_<id>/ par addon dans DIR']],
    writes: ['addon/functions/fn_compatReviewed.sqf, site/data/addons.json, build/addons-index.json, build/compat-index.json', 'addon/functions/fn_compatReviewed.sqf, site/data/addons.json, build/addons-index.json, build/compat-index.json'], needs: ['node'] },
  { id: 'gen codekeys', f: 'tools/gen_codekeys.cjs', gen: true, check: [['--check']],
    s: ['The code-gate cases of tests/fixtures/code_keys.json as an SQF table.', 'Les cas de la barrière de code de tests/fixtures/code_keys.json en table SQF.'],
    d: ['The game cannot read JSON; autotest AT395 runs each row. Edit the JSON, never the SQF.', 'Le jeu ne sait pas lire le JSON ; l’autotest AT395 passe chaque ligne. Modifiez le JSON, jamais le SQF.'],
    args: [['--check', 'write nothing; fail when the SQF differs', 'n’écrit rien ; échoue si le SQF diffère']],
    writes: ['addon/functions/at/fn_atCodeKeyCases.sqf', 'addon/functions/at/fn_atCodeKeyCases.sqf'], needs: ['node'] },
  { id: 'gen app-docs', f: 'tools/gen_app_docs.cjs', gen: true, check: [['--check']],
    s: ['The user guides the EEM app embeds, from the mkdocs.yml nav.', 'Les guides que l’appli EEM embarque, d’après la navigation de mkdocs.yml.'],
    d: ['Run it after adding, moving or renaming a docs/user page.', 'À lancer après avoir ajouté, déplacé ou renommé une page docs/user.'],
    args: [['--check', 'exit 1 when the file is not what mkdocs.yml and docs/user say', 'code 1 si le fichier ne correspond pas à mkdocs.yml et docs/user']],
    writes: ['app-native/src/gen/docs.rs', 'app-native/src/gen/docs.rs'], needs: ['node'] },
  { id: 'gen version', f: 'tools/gen_version.cjs', gen: true, check: [['--check']],
    s: ['version.json’s numbers into every copy (config.cpp, server-rs, i18n label).', 'Les numéros de version.json dans chaque copie (config.cpp, server-rs, libellé i18n).'],
    d: ['A version bump is one line in version.json, then this (`release build --version x.y.z` does both). Refuses to guess when a pattern is missing.', 'Changer de version, c’est une ligne dans version.json, puis ceci (`release build --version x.y.z` fait les deux). Refuse de deviner si un motif manque.'],
    args: [['--check', 'write nothing; name every copy behind version.json', 'n’écrit rien ; nomme chaque copie en retard sur version.json']],
    writes: ['addon/config.cpp, server-rs (constants, Cargo.toml, Cargo.lock), i18n tools.addon label, then gen_i18n outputs', 'addon/config.cpp, server-rs (constantes, Cargo.toml, Cargo.lock), libellé i18n tools.addon, puis les sorties de gen_i18n'], needs: ['node'] },
  { id: 'gen assets', f: 'tools/sync_assets.cjs', gen: true, check: [['--check']],
    s: ['Copies brand files from assets/ to where the site reads them.', 'Copie les fichiers de marque de assets/ là où le site les lit.'],
    d: ['Plain copies only (site mark, social image). Edit the file under assets/, never the copy.', 'Copies simples seulement (marque du site, image sociale). Modifiez le fichier de assets/, jamais la copie.'],
    args: [['--check', 'write nothing; exit 1 when a copy is missing or differs', 'n’écrit rien ; code 1 si une copie manque ou diffère'], ['--list', 'print the source/copy pairs', 'affiche les paires source/copie']],
    writes: ['site/img/eem-mark.svg, site/img/og-eem.png', 'site/img/eem-mark.svg, site/img/og-eem.png'], needs: ['node'] },
  { id: 'gen cf-pin', f: 'tools/gen_cf_pin.cjs', gen: true, check: [['--check']],
    s: ['The cloudflared pin compiled into the extension.', 'L’empreinte de cloudflared compilée dans l’extension.'],
    d: ['From installer/bi/setup/cloudflared.json. After a pin change: this, then `build dll` and `check dll --update`.', 'À partir de installer/bi/setup/cloudflared.json. Après un changement d’empreinte : ceci, puis `build dll` et `check dll --update`.'],
    args: [['--check', 'exit 1 when the header does not match the pin file', 'code 1 si l’en-tête ne correspond pas au fichier d’empreinte']],
    writes: ['extension/cloudflared_pin.h', 'extension/cloudflared_pin.h'], needs: ['node'] },
  { id: 'gen site-tech', f: 'tools/gen_site_tech.cjs',
    s: ['The website’s "How it works" page from its EN/FR table.', 'La page « Comment ça marche » du site, depuis sa table EN/FR.'],
    d: ['`site build` runs it too. Numbers in it are copies of docs/dev: update both.', '`site build` le lance aussi. Ses chiffres sont des copies de docs/dev : mettez les deux à jour.'],
    env: [['EEM_SITE_DIR', 'write into this copy of site/ instead', 'écrit dans cette copie de site/ à la place']],
    writes: ['site/tech.html', 'site/tech.html'], needs: ['node'] },

  // ------------------------------------------------------------------ build
  { id: 'build mod', f: 'tools/build.bat',
    s: ['Build @EEM and install it next to Arma, then compare built and installed bytes.', 'Construit @EEM et l’installe à côté d’Arma, puis compare les octets construits et installés.'],
    d: ['Run it before opening the game. Regenerates the theme and translations, packs, installs, and refuses a stale install.', 'À lancer avant d’ouvrir le jeu. Régénère thème et traductions, empaquette, installe, et refuse une installation périmée.'],
    args: [['--test', 'also build and install @EEM-TEST (the autotest armed)', 'construit et installe aussi @EEM-TEST (autotest armé)'], ['--clean', 'remove build\\ first', 'supprime build\\ d’abord'], ['--run', 'then start Arma with @EEM-TEST straight in Eden', 'puis lance Arma avec @EEM-TEST directement dans Eden']],
    env: [['EEM_ARMA_DIR', 'the Arma 3 folder (default: Steam’s default library)', 'le dossier d’Arma 3 (défaut : la bibliothèque Steam par défaut)']],
    writes: ['build\\@EEM, build\\@EEM-TEST, <Arma>\\@EEM, <Arma>\\@EEM-TEST', 'build\\@EEM, build\\@EEM-TEST, <Arma>\\@EEM, <Arma>\\@EEM-TEST'], needs: ['node', 'python', 'windows'], ex: '--test' },
  { id: 'build pbo', f: 'tools/pack_pbo.py',
    s: ['Pack the addon into a mod folder (no Arma 3 Tools needed).', 'Empaquette l’addon en dossier de mod (sans les Arma 3 Tools).'],
    d: ['Writes eem.pbo, the official addons, the DLL (newer of build/dll and prebuilt/), mod.cpp and its pictures, the public key; re-signs when a key is configured, else says UNSIGNED.', 'Écrit eem.pbo, les addons officiels, la DLL (la plus récente de build/dll et prebuilt/), mod.cpp et ses images, la clé publique ; re-signe si une clé est configurée, sinon affiche UNSIGNED.'],
    args: [['[addon_dir] [out_pbo]', 'source folder and output PBO (default addon/ -> build/@EEM/addons/eem.pbo)', 'dossier source et PBO de sortie (défaut addon/ -> build/@EEM/addons/eem.pbo)'], ['--force-autotest', 'build @EEM-TEST, the autotest armed, unsigned', 'construit @EEM-TEST, autotest armé, non signé'], ['--install', 'copy the built mod folder into the game', 'copie le dossier de mod construit dans le jeu'], ['--unsigned', 'skip signing on purpose (says so)', 'ne signe pas, exprès (et le dit)']],
    env: [['EEM_ARMA_DIR', 'the game folder for --install (default: Steam’s default library)', 'le dossier du jeu pour --install (défaut : la bibliothèque Steam par défaut)'], ['EEM_SIGN_KEY', 'private key used by the re-sign step (see `release sign`)', 'clé privée utilisée pour re-signer (voir `release sign`)']],
    writes: ['build/@EEM (or build/@EEM-TEST); with --install the same folder under the game', 'build/@EEM (ou build/@EEM-TEST) ; avec --install le même dossier sous le jeu'], needs: ['python', 'node'], ex: '--force-autotest --install' },
  { id: 'build dll', f: 'extension/build.bat',
    s: ['Build build\\dll\\EEM_x64.dll with MSVC.', 'Compile build\\dll\\EEM_x64.dll avec MSVC.'],
    d: ['Tries every Visual Studio, newest first. Then `check dll --update` refreshes the copy in git.', 'Essaie chaque Visual Studio, du plus récent au plus ancien. Ensuite `check dll --update` rafraîchit la copie du dépôt.'],
    writes: ['build\\dll\\EEM_x64.dll', 'build\\dll\\EEM_x64.dll'], needs: ['msvc', 'windows'] },
  { id: 'build rust', f: 'tools/build_rust.cjs',
    s: ['Build the Rust programs a release ships into dist/rust/.', 'Construit les programmes Rust d’une version dans dist/rust/.'],
    d: ['EEM.exe, eem-server.exe, cli/eem.exe for Windows; static Linux server and CLI; the Linux app in Docker; aarch64 when that target is installed. Exit 1 when something was not built.', 'EEM.exe, eem-server.exe, cli/eem.exe pour Windows ; serveur et CLI Linux statiques ; l’appli Linux dans Docker ; aarch64 si cette cible est installée. Code 1 si quelque chose n’a pas été construit.'],
    args: [['--out DIR', 'instead of dist/', 'au lieu de dist/'], ['--target-dir DIR', 'cargo target folder, each crate under DIR/<crate>', 'dossier cible de cargo, chaque crate sous DIR/<crate>'], ['--skip-linux', 'no Linux binaries', 'pas de binaires Linux'], ['--skip-linux-app', 'no Linux app (needs Docker)', 'pas d’appli Linux (demande Docker)'], ['--skip-cargo', 'reuse what cargo built last', 'réutilise la dernière sortie de cargo']],
    env: [['CARGO_TARGET_DIR', 'same as --target-dir', 'comme --target-dir']],
    writes: ['dist/rust/windows, dist/rust/linux, dist/rust/linux-arm64', 'dist/rust/windows, dist/rust/linux, dist/rust/linux-arm64'], needs: ['node', 'rust', 'docker'], ex: '--skip-linux' },
  { id: 'build all', f: 'tools/build_all.cjs',
    s: ['Every distributable into dist/: portable zip, NSIS, MSI, BetterInstaller, Linux packages.', 'Chaque livrable dans dist/ : zip portable, NSIS, MSI, BetterInstaller, paquets Linux.'],
    d: ['Takes the programs from dist/rust (run `build rust` first). A missing build tool skips its artifact, names it, and exits 1. `release build` calls it.', 'Prend les programmes dans dist/rust (lancez `build rust` avant). Un outil absent saute sa sortie, le nomme, et sort en 1. `release build` l’appelle.'],
    args: [['--no-pack', 'do not run pack_pbo.py first', 'ne lance pas pack_pbo.py avant'], ['--skip nsis,msi,bi,linux,linux-app,win,zip', 'leave these outputs out', 'laisse ces sorties de côté'], ['--out DIR', 'instead of dist/', 'au lieu de dist/']],
    env: [['EEM_TOOLS', 'cache of build tools (default ~/.eem-tools)', 'cache des outils de build (défaut ~/.eem-tools)'], ['NSIS_HOME', 'folder holding makensis.exe', 'dossier qui contient makensis.exe'], ['EEM_MOD_DIR', 'the built mod to package (default build/@EEM)', 'le mod construit à empaqueter (défaut build/@EEM)']],
    writes: ['dist/ (EEM-<v>.zip, -setup.exe, .msi, -installer.exe, Linux tar.gz, SHA256SUMS)', 'dist/ (EEM-<v>.zip, -setup.exe, .msi, -installer.exe, tar.gz Linux, SHA256SUMS)'], needs: ['node', 'python', 'nsis', 'wix', 'rust'], ex: '--skip msi' },
  { id: 'build installer', f: 'tools/build_installer.cjs',
    s: ['The BetterInstaller setup, dist/EEM-<v>-installer.exe.', 'L’installeur BetterInstaller, dist/EEM-<v>-installer.exe.'],
    d: ['Clones and builds BetterInstaller once into the tools cache, then packs the staged app. Unsigned on purpose. `build all` calls it.', 'Clone et construit BetterInstaller une fois dans le cache d’outils, puis empaquette l’appli préparée. Non signé, exprès. `build all` l’appelle.'],
    args: [['--stage DIR', 'staged tree (default dist/.stage), its app/ folder is the payload', 'arbre préparé (défaut dist/.stage), son dossier app/ est le contenu'], ['--out DIR', 'instead of dist/', 'au lieu de dist/'], ['--rebuild-engine', 'rebuild the BetterInstaller binaries even if cached', 'reconstruit les binaires de BetterInstaller même en cache']],
    env: [['BETTERINSTALLER_HOME', 'a built BetterInstaller checkout', 'un dépôt BetterInstaller déjà construit'], ['BPKG', 'path to bpkg.exe', 'chemin de bpkg.exe'], ['BETTERINSTALLER_EXE', 'path to betterinstaller.exe', 'chemin de betterinstaller.exe'], ['EEM_BI_FULL_BUILD', 'keep cargo’s defaults instead of the low-memory settings', 'garde les réglages cargo par défaut au lieu des réglages économes'], ['EEM_BI_TOOLCHAIN', 'force a Rust toolchain', 'impose une chaîne Rust'], ['EEM_TOOLS', 'tools cache (default ~/.eem-tools)', 'cache d’outils (défaut ~/.eem-tools)']],
    writes: ['dist/EEM-<v>-installer.exe', 'dist/EEM-<v>-installer.exe'], needs: ['node', 'git', 'rust'] },
  { id: 'build linux-app', f: 'tools/linux_app.cjs',
    s: ['Build the Linux app in Docker, or pack it with the server and CLI.', 'Construit l’appli Linux dans Docker, ou l’empaquette avec le serveur et la CLI.'],
    d: ['Built on Debian 11 (glibc 2.31) so it runs on that generation and newer. `build rust` and CI (linux.yml) call it.', 'Construite sous Debian 11 (glibc 2.31) pour tourner sur cette génération et les suivantes. `build rust` et la CI (linux.yml) l’appellent.'],
    args: [['build --out DIR', 'build eem-app into DIR/eem-app', 'construit eem-app dans DIR/eem-app'], ['pack --app F --server F --cli F --out DIR', 'write DIR/eem-app-<v>-linux-x64.tar.gz', 'écrit DIR/eem-app-<v>-linux-x64.tar.gz']],
    writes: ['DIR/eem-app, or DIR/eem-app-<v>-linux-x64.tar.gz', 'DIR/eem-app, ou DIR/eem-app-<v>-linux-x64.tar.gz'], needs: ['node', 'docker'], ex: 'build --out dist/rust/linux' },
  { id: 'build workshop', f: 'tools/workshop.cjs',
    s: ['Assemble the Workshop-ready mod folders.', 'Assemble les dossiers de mod prêts pour le Workshop.'],
    d: ['Mod plus bin/ (the whole app). Refuses an unsigned folder unless --allow-unsigned. `release build` runs it.', 'Le mod plus bin/ (toute l’appli). Refuse un dossier non signé sauf --allow-unsigned. `release build` le lance.'],
    args: [['--lean', 'only build/@EEM-workshop', 'seulement build/@EEM-workshop'], ['--full', 'only build/@EEM-workshop-full', 'seulement build/@EEM-workshop-full'], ['--dist DIR', 'where the Rust programs are (default dist/)', 'où sont les programmes Rust (défaut dist/)'], ['--out DIR', 'write DIR/@EEM-workshop(-full) instead', 'écrit DIR/@EEM-workshop(-full) à la place'], ['--vdf', 'also write build/workshop_item.vdf for steamcmd', 'écrit aussi build/workshop_item.vdf pour steamcmd'], ['--allow-unsigned', 'build without a valid signature, loudly marked: never upload it', 'construit sans signature valable, marqué bien visiblement : ne jamais l’envoyer']],
    env: [['EEM_SIGN_KEY', 'private key to sign with (see `release sign`)', 'clé privée de signature (voir `release sign`)'], ['EEM_MOD_DIR', 'the built mod (default build/@EEM)', 'le mod construit (défaut build/@EEM)']],
    writes: ['build/@EEM-workshop, build/@EEM-workshop-full, build/workshop_item.vdf', 'build/@EEM-workshop, build/@EEM-workshop-full, build/workshop_item.vdf'], needs: ['node', 'armatools'], ex: '--lean --vdf' },

  // ------------------------------------------------------------------ test
  { id: 'test protocol', f: 'tests/run.ts',
    s: ['The protocol and server suites against the Rust server.', 'Les suites protocole et serveur contre le serveur Rust.'],
    d: ['Builds server-rs when missing. A full unfiltered run writes tests/RESULTS.md.', 'Construit server-rs s’il manque. Un passage complet non filtré écrit tests/RESULTS.md.'],
    args: [['--slow', 'the slow tier too', 'ajoute le palier lent'], ['--all', 'every tier', 'tous les paliers'], ['--only=a,b / --skip=a,b', 'filter suites by name', 'filtre les suites par nom'], ['--jobs=N', 'parallel workers', 'nombre de travailleurs en parallèle'], ['--list', 'list the suites', 'liste les suites'], ['--verbose', 'more output', 'plus de sortie'], ['--json=FILE', 'results as JSON', 'résultats en JSON'], ['--results=FILE', 'write the results table there instead of tests/RESULTS.md', 'écrit le tableau de résultats là au lieu de tests/RESULTS.md']],
    writes: ['tests/RESULTS.md (full run)', 'tests/RESULTS.md (passage complet)'], needs: ['node', 'rust'], ex: '--only=lobby' },
  { id: 'test game', f: 'tools/test_game.bat',
    s: ['Build @EEM-TEST, start Arma in Eden, wait for the autotest verdict.', 'Construit @EEM-TEST, lance Arma dans Eden, attend le verdict de l’autotest.'],
    d: ['The engine-side proof (AGENTS.md 5): one DONE line, no script error. Arma must not be running already; the window needs focus.', 'La preuve côté moteur (AGENTS.md 5) : une ligne DONE, aucune erreur de script. Arma ne doit pas déjà tourner ; la fenêtre doit garder le focus.'],
    args: [['--no-build', 'reuse what is installed', 'réutilise ce qui est installé'], ['--timeout S', 'seconds to wait for DONE (default 900)', 'secondes d’attente du DONE (défaut 900)'], ['--isolate', 'private profile and RPT', 'profil et RPT à part'], ['--keep-open', 'leave Arma running', 'laisse Arma ouvert'], ['--verbose', 'echo [EEM-AT] lines', 'affiche les lignes [EEM-AT]'], ['--dry-run', 'print what would run, launch nothing', 'affiche ce qui serait lancé, ne lance rien']],
    env: [['EEM_ARMA_DIR', 'the Arma 3 folder', 'le dossier d’Arma 3']], needs: ['node', 'python', 'arma', 'windows'], ex: '--no-build --timeout 600' },
  { id: 'test rpt', f: 'tools/rpt_wait.cjs',
    s: ['Launch Arma (or not) and tail the newest RPT until the autotest says DONE.', 'Lance Arma (ou pas) et suit le RPT le plus récent jusqu’au DONE de l’autotest.'],
    d: ['`test game` uses it. Exit 0 pass, 1 fail or engine errors, 2 timeout, 3 Arma exited early, 4 usage.', '`test game` s’en sert. Code 0 réussi, 1 échec ou erreurs moteur, 2 délai, 3 Arma fermé trop tôt, 4 usage.'],
    args: [['--exe PATH', 'Arma executable to start', 'exécutable d’Arma à lancer'], ['--mod NAME', 'mod folder for -mod= (default @EEM-TEST)', 'dossier de mod pour -mod= (défaut @EEM-TEST)'], ['--arg FLAG', 'extra launch argument, repeatable', 'argument de lancement en plus, répétable'], ['--rpt-dir DIR', 'where RPTs are (default %LOCALAPPDATA%\\Arma 3)', 'où sont les RPT (défaut %LOCALAPPDATA%\\Arma 3)'], ['--profiles DIR', 'isolate the run with -profiles=', 'isole le passage avec -profiles='], ['--timeout S', 'give up after S seconds (default 900)', 'abandonne après S secondes (défaut 900)'], ['--no-launch', 'wait for a run you started', 'attend un passage lancé par vous'], ['--keep-open', 'leave the game running', 'laisse le jeu ouvert'], ['--dry-run', 'print the command line only', 'affiche seulement la ligne de commande'], ['--allow-errors', 'do not fail on RPT script errors', 'n’échoue pas sur les erreurs de script du RPT'], ['--verbose', 'echo [EEM-AT] lines', 'affiche les lignes [EEM-AT]']],
    env: [['LOCALAPPDATA', 'base of the default RPT folder', 'base du dossier RPT par défaut']], needs: ['node', 'arma'], ex: '--no-launch --mod @EEM-TEST' },
  { id: 'test duo', f: 'tools/test_duo.cjs',
    s: ['Two real Arma instances on one PC: A hosts, B joins, a scripted scenario, one verdict.', 'Deux vrais Arma sur un PC : A héberge, B rejoint, un scénario scripté, un verdict.'],
    d: ['Does not build: run `build mod` first (uses @EEM). A scratch server, two profiles, both RPTs read. Exit 0 OK, 1 a check failed, 4 environment.', 'Ne construit pas : lancez `build mod` avant (utilise @EEM). Un serveur jetable, deux profils, les deux RPT lus. Code 0 OK, 1 un contrôle a échoué, 4 environnement.'],
    args: [['--dry-run', 'no Arma: two SimEden stand-ins play A and B', 'sans Arma : deux SimEden jouent A et B'], ['--manual', 'server and intents only, you start both Arma', 'serveur et intentions seulement, vous lancez les deux Arma'], ['--port N', 'server port (default a free one; 8181 refused)', 'port du serveur (défaut un port libre ; 8181 refusé)'], ['--timeout S', 'default 300', 'défaut 300'], ['--arma-dir D', 'Arma folder', 'dossier d’Arma'], ['--intent-dir D', 'default %LOCALAPPDATA%\\EEM\\intents', 'défaut %LOCALAPPDATA%\\EEM\\intents'], ['--keep-open', 'leave both Arma running', 'laisse les deux Arma ouverts'], ['--keep-logs', 'keep the scratch folder', 'garde le dossier jetable'], ['--no-pos', 'do not tile the two windows', 'ne range pas les deux fenêtres côte à côte']],
    env: [['EEM_ARMA_DIR', 'Arma folder (same as --arma-dir)', 'dossier d’Arma (comme --arma-dir)'], ['EEM_SERVER_BIN', 'server binary (default server-rs/target/release/eem-server)', 'binaire du serveur (défaut server-rs/target/release/eem-server)']],
    writes: ['%LOCALAPPDATA%\\EEM\\intents, %LOCALAPPDATA%\\EEM\\duo-profiles, a scratch folder', '%LOCALAPPDATA%\\EEM\\intents, %LOCALAPPDATA%\\EEM\\duo-profiles, un dossier jetable'], needs: ['node', 'rust', 'arma'], ex: '--dry-run' },
  { id: 'test live', f: 'tools/test_live.cjs',
    s: ['The real game against a scripted second editor (FakePeer); you check by eye.', 'Le vrai jeu face à un second éditeur scripté (FakePeer) ; vous vérifiez à l’œil.'],
    d: ['Does not build (uses @EEM). Prints what you should see. CI (e2e.yml) runs it with --dry-run.', 'Ne construit pas (utilise @EEM). Affiche ce que vous devez voir. La CI (e2e.yml) le lance avec --dry-run.'],
    args: [['--dry-run', 'no Arma: a SimEden stands in', 'sans Arma : un SimEden le remplace'], ['--port N', 'default 8090 (8181 refused)', 'défaut 8090 (8181 refusé)'], ['--session ID', 'join that session instead of waiting for a public lobby', 'rejoint cette session au lieu d’attendre un salon public'], ['--arma-dir D', 'Arma folder', 'dossier d’Arma'], ['--duration S', 'stop after S seconds', 'arrête après S secondes'], ['--step MS', 'FakePeer step (default 1500)', 'pas de FakePeer (défaut 1500)'], ['--no-arma', 'server and peer only', 'serveur et pair seulement']],
    env: [['EEM_ARMA_DIR', 'Arma folder', 'dossier d’Arma'], ['EEM_SERVER_BIN', 'server binary', 'binaire du serveur']], needs: ['node', 'rust', 'arma'], ex: '--dry-run' },

  // ------------------------------------------------------------------ release
  { id: 'release notes', f: 'tools/new_release_notes.cjs',
    s: ['Scaffold docs/releases/v<version>.md and .fr.md from the git log.', 'Squelette de docs/releases/v<version>.md et .fr.md depuis le journal git.'],
    d: ['A starting point: a human rewrites each line for a user and the French file. Refuses to overwrite without --force.', 'Un point de départ : un humain réécrit chaque ligne pour un utilisateur, et le fichier français. Refuse d’écraser sans --force.'],
    args: [['<version>', 'x.y.z', 'x.y.z'], ['--since REF', 'start of the log (default the previous version’s tag, else the last tag)', 'début du journal (défaut l’étiquette de la version précédente, sinon la dernière)'], ['--date YYYY-MM-DD', 'default today', 'défaut aujourd’hui'], ['--force', 'overwrite existing notes', 'écrase les notes existantes'], ['--index', 'only regenerate CHANGELOG.md', 'régénère seulement CHANGELOG.md']],
    writes: ['docs/releases/v<version>.md, .fr.md, or CHANGELOG.md', 'docs/releases/v<version>.md, .fr.md, ou CHANGELOG.md'], needs: ['node', 'git'], ex: '0.7.1' },
  { id: 'release build', f: 'tools/build_release.cjs',
    s: ['The whole release: DLL, PBO, Rust, installers, Workshop, changelog, one folder and zip, verified.', 'Toute la version : DLL, PBO, Rust, installeurs, Workshop, journal, un dossier et un zip, vérifiés.'],
    d: ['`tools\\build_release.bat` wraps it. Nothing is signed, committed, tagged or published. Each --skip-<step> below skips one step.', '`tools\\build_release.bat` l’enveloppe. Rien n’est signé, commité, étiqueté ni publié. Chaque --skip-<étape> ci-dessous saute une étape.'],
    args: [['--version x.y.z', 'bump version.json and the constants first', 'change d’abord version.json et les constantes'], ['--fast', 'keep dist/ and build/, only assemble and verify', 'garde dist/ et build/, assemble et vérifie seulement'], ['--skip-dll', 'keep build/dll/EEM_x64.dll (no MSVC rebuild)', 'garde build/dll/EEM_x64.dll (pas de recompilation MSVC)'], ['--skip-pack', 'keep build/@EEM (no pack_pbo.py)', 'garde build/@EEM (pas de pack_pbo.py)'], ['--skip-rust', 'keep dist/rust (no cargo builds)', 'garde dist/rust (pas de build cargo)'], ['--skip-build', 'do not run build_all.cjs (keep the installers in dist/)', 'ne lance pas build_all.cjs (garde les installeurs de dist/)'], ['--skip-workshop', 'do not assemble the Workshop folders', 'n’assemble pas les dossiers Workshop'], ['--skip-verify', 'do not run verify_release.cjs', 'ne lance pas verify_release.cjs'], ['--skip-nsis / --skip-msi / --skip-bi', 'leave out the NSIS setup, the MSI, the BetterInstaller setup', 'laisse de côté l’installeur NSIS, le MSI, l’installeur BetterInstaller'], ['--skip-installers', 'same as --skip-nsis --skip-msi --skip-bi', 'comme --skip-nsis --skip-msi --skip-bi'], ['--skip-linux', 'no Linux binaries or packages', 'ni binaires ni paquets Linux'], ['--skip-linux-app', 'leave out the Linux app (built in Docker; without Docker the build stops on it otherwise)', 'laisse l’appli Linux de côté (construite dans Docker ; sans Docker la construction s’arrête dessus sinon)'], ['--skip-win', 'no standalone Windows executables in dist/', 'pas d’exécutables Windows séparés dans dist/'], ['--skip-zip', 'no portable zip (verify skips that part too)', 'pas de zip portable (la vérification saute aussi cette partie)'], ['--target-dir DIR', 'cargo target folder for build_rust', 'dossier cible de cargo pour build_rust'], ['--no-wsl', 'verify without the WSL part', 'vérifie sans la partie WSL'], ['--no-bi', 'verify without the BetterInstaller silent install (it writes a real HKCU entry)', 'vérifie sans l’installation silencieuse BetterInstaller (elle écrit une vraie entrée HKCU)'], ['--no-sign', 'Workshop step keeps pack_pbo’s signature', 'l’étape Workshop garde la signature de pack_pbo'], ['--allow-unsigned', 'build Workshop folders without a valid signature: never upload them', 'construit les dossiers Workshop sans signature valable : ne jamais les envoyer'], ['--no-fetch', 'no `git fetch --tags` for the changelog', 'pas de `git fetch --tags` pour le journal'], ['--out DIR', 'everything into DIR (a scratch run that leaves the repo alone)', 'tout dans DIR (un passage d’essai qui laisse le dépôt tranquille)'], ['--open', 'open the output folder at the end', 'ouvre le dossier de sortie à la fin'], ['--allow-missing-notes', 'warn instead of failing when the release notes are missing', 'avertit au lieu d’échouer si les notes de version manquent'], ['--no-color', 'plain text', 'texte brut']],
    env: [['NO_COLOR', 'plain text', 'texte brut'], ['FORCE_COLOR', 'colours even when not a terminal (the .bat sets it)', 'couleurs même hors terminal (le .bat le règle)'], ['BPKG', 'see `build installer`', 'voir `build installer`']],
    writes: ['dist/release/EEM-<v>/, dist/EEM-<v>-all.zip (+ .sha256), build/@EEM-workshop', 'dist/release/EEM-<v>/, dist/EEM-<v>-all.zip (+ .sha256), build/@EEM-workshop'], needs: ['node', 'python', 'msvc', 'rust', 'nsis', 'wix', 'docker', 'wsl', 'armatools', 'git'], ex: '--version 0.7.1 --skip-linux-app' },
  { id: 'release assemble', f: 'tools/release_all.cjs',
    s: ['One documented release folder and one zip from what `build all` put in dist/.', 'Un dossier de version documenté et un zip à partir de ce que `build all` a mis dans dist/.'],
    d: ['`release build` calls it, then `release verify`. Fixes line endings of installer/kit text files.', '`release build` l’appelle, puis `release verify`. Corrige les fins de ligne des textes de installer/kit.'],
    args: [['--dist DIR', 'default dist/', 'défaut dist/'], ['--workshop DIR', 'where @EEM-workshop is (default build/)', 'où est @EEM-workshop (défaut build/)']],
    writes: ['dist/release/EEM-<v>/, dist/EEM-<v>-all.zip, .sha256', 'dist/release/EEM-<v>/, dist/EEM-<v>-all.zip, .sha256'], needs: ['node'] },
  { id: 'release verify', f: 'tools/verify_release.cjs',
    s: ['Verify dist/EEM-<v>-all.zip: docs, layout, secrets, sums, icons; optionally install it.', 'Vérifie dist/EEM-<v>-all.zip : doc, structure, secrets, sommes, icônes ; l’installe au besoin.'],
    d: ['Also checks dist/EEM-<v>.zip the way the app’s updater reads it. Installs only into temp folders with a fake Arma.', 'Vérifie aussi dist/EEM-<v>.zip comme le lit la mise à jour de l’appli. N’installe que dans des dossiers temporaires avec un faux Arma.'],
    args: [['--install', 'run install.bat / uninstall.bat and the BetterInstaller setup against temp folders', 'lance install.bat / uninstall.bat et l’installeur BetterInstaller vers des dossiers temporaires'], ['--no-bi', 'leave out the BetterInstaller install', 'laisse de côté l’installation BetterInstaller'], ['--wsl', 'install and run the Linux server under WSL', 'installe et lance le serveur Linux sous WSL'], ['--no-portable', 'skip the portable zip part', 'saute la partie zip portable'], ['--dist DIR', 'default dist/', 'défaut dist/']],
    needs: ['node', 'windows', 'wsl'], ex: '--install --no-bi' },
  { id: 'release tester', f: 'tools/release.cjs',
    s: ['The portable tester zip, dist/EEM-<v>.zip (what CI builds).', 'Le zip portable pour testeurs, dist/EEM-<v>.zip (ce que construit la CI).'],
    d: ['Used by .github/workflows/release.yml and by `build all`; also what the app’s updater installs. Needs dist/rust/windows. Verify with `release tester-verify`.', 'Utilisé par .github/workflows/release.yml et par `build all` ; c’est aussi ce qu’installe la mise à jour de l’appli. Demande dist/rust/windows. À vérifier avec `release tester-verify`.'],
    args: [['--no-pack', 'do not run pack_pbo.py first', 'ne lance pas pack_pbo.py avant'], ['--out DIR', 'instead of dist/', 'au lieu de dist/']],
    env: [['EEM_MOD_DIR', 'the built mod (default build/@EEM)', 'le mod construit (défaut build/@EEM)']],
    writes: ['dist/EEM-<v>/, dist/EEM-<v>.zip', 'dist/EEM-<v>/, dist/EEM-<v>.zip'], needs: ['node', 'python'] },
  { id: 'release tester-verify', f: 'tools/release_verify.cjs',
    s: ['Verify the tester zip: contents, sums, version, run its server and CLI.', 'Vérifie le zip des testeurs : contenu, sommes, version, lance son serveur et sa CLI.'],
    d: ['Runs in CI right after `release tester`. EEM_HOME points at a temp folder, so your own token is not touched.', 'Tourne en CI juste après `release tester`. EEM_HOME pointe vers un dossier temporaire : votre jeton n’est pas touché.'],
    args: [['[zip]', 'default dist/EEM-<version>.zip', 'défaut dist/EEM-<version>.zip']], needs: ['node', 'windows'] },
  { id: 'release dist-verify', f: 'tools/verify_dist.cjs',
    s: ['Run what `build all` built: server exe, NSIS silent install, MSI image, Linux under WSL.', 'Lance ce que `build all` a construit : serveur, installation NSIS silencieuse, image MSI, Linux sous WSL.'],
    d: ['Never touches the real Arma folder or Program Files (fake Arma folder, RunAsInvoker).', 'Ne touche jamais au vrai dossier d’Arma ni à Program Files (faux dossier Arma, RunAsInvoker).'],
    args: [['--wsl', 'also the Linux server and tar.gz under WSL', 'aussi le serveur Linux et le tar.gz sous WSL'], ['--dist DIR', 'default dist/', 'défaut dist/']], needs: ['node', 'windows'] },
  { id: 'release gate', f: 'tools/release.bat',
    s: ['Pre-release gate: checks, budgets, generated files in sync, clean tree, secret scan, both PBOs, manifest.', 'Barrière avant version : contrôles, budgets, fichiers générés à jour, arbre propre, recherche de secrets, deux PBO, manifeste.'],
    d: ['Refuses to produce a tree from a state that should not ship. Signs nothing, commits nothing. Installs both PBO variants into the game.', 'Refuse de produire un arbre depuis un état qui ne doit pas partir. Ne signe rien, ne commite rien. Installe les deux variantes du PBO dans le jeu.'],
    args: [['--dry-run', 'checks only, build nothing', 'contrôles seulement, ne construit rien']],
    writes: ['build/@EEM, build/@EEM-TEST (installed), dist/MANIFEST.txt', 'build/@EEM, build/@EEM-TEST (installés), dist/MANIFEST.txt'], needs: ['node', 'python', 'git', 'windows'], ex: '--dry-run' },
  { id: 'release manifest', f: 'tools/make_manifest.mjs',
    s: ['dist/MANIFEST.txt: versions and SHA-256 of both PBOs and the generated files.', 'dist/MANIFEST.txt : versions et SHA-256 des deux PBO et des fichiers générés.'],
    d: ['The last step of `release gate`. Exit 1 when an artefact is missing.', 'La dernière étape de `release gate`. Code 1 si un artefact manque.'],
    writes: ['dist/MANIFEST.txt', 'dist/MANIFEST.txt'], needs: ['node', 'git'] },
  { id: 'release sign', f: 'tools/sign_pbo.cjs',
    s: ['Sign and verify the PBOs with the owner’s own key (Arma 3 Tools).', 'Signe et vérifie les PBO avec la clé du propriétaire (Arma 3 Tools).'],
    d: ['Never reads a key from the repository and never prints one (only its file name). pack_pbo.py runs it with --after-pack.', 'Ne lit jamais de clé dans le dépôt et n’en affiche jamais (seulement le nom du fichier). pack_pbo.py le lance avec --after-pack.'],
    args: [['[modDir]', 'default build/@EEM', 'défaut build/@EEM'], ['--check', 'verify only: exit 1 on an unsigned, stale or wrong signature', 'vérifie seulement : code 1 si signature absente, périmée ou fausse'], ['--after-pack', 'sign when a key is configured, else only warn', 'signe si une clé est configurée, sinon avertit seulement']],
    env: [['EEM_SIGN_KEY', 'full path to <name>.biprivatekey (else tools/signing.local.json, else %LOCALAPPDATA%\\EEM\\signing.json)', 'chemin complet de <nom>.biprivatekey (sinon tools/signing.local.json, sinon %LOCALAPPDATA%\\EEM\\signing.json)'], ['EEM_DSSIGN_DIR', 'folder holding DSSignFile.exe', 'dossier qui contient DSSignFile.exe'], ['EEM_DSSIGN_NO_REG', 'do not look the Arma 3 Tools up in the registry', 'ne cherche pas les Arma 3 Tools dans le registre']],
    writes: ['<modDir>/addons/*.bisign, <modDir>/keys/<name>.bikey', '<modDir>/addons/*.bisign, <modDir>/keys/<nom>.bikey'], needs: ['node', 'armatools'], ex: '--check' },
  { id: 'release images', f: 'tools/release_images.cjs',
    s: ['Every picture a release needs, in one folder: banners, winter banners, poster, screenshots.', 'Toutes les images d’une version dans un dossier : bannières, bannières d’hiver, affiche, captures.'],
    d: ['Banners are drawn by `art poster` with the version number taken from version.json; screenshots are copied as they are (run `shots all` after a version bump).', 'Les bannières sont dessinées par `art poster` avec le numéro pris dans version.json ; les captures sont copiées telles quelles (lancez `shots all` après un changement de version).'],
    args: [['--version X.Y.Z', 'default version.json’s addon version (the banners show X.Y)', 'défaut la version addon de version.json (les bannières montrent X.Y)'], ['--out DIR', 'default dist/images-<version>/', 'défaut dist/images-<version>/'], ['--no-render', 'keep what build/poster already holds', 'garde ce que build/poster contient déjà'], ['--no-early-access', 'banners without the Early Access tag', 'bannières sans la mention Early Access']],
    writes: ['dist/images-<version>/ (1-release ... 5-eden-panel, README.md), build/poster/', 'dist/images-<version>/ (1-release ... 5-eden-panel, README.md), build/poster/'], needs: ['node', 'python', 'pillow', 'edge'], ex: '--no-early-access' },

  // ------------------------------------------------------------------ i18n
  { id: 'i18n new', f: 'tools/i18n_new.cjs',
    s: ['Start or refresh i18n/<code>.json with every English key.', 'Crée ou rafraîchit i18n/<code>.json avec chaque clé anglaise.'],
    d: ['Untranslated keys hold ["English"], which every generator treats as missing. Run it again after English changed. The code needs its line in i18n/languages.json first.', 'Les clés non traduites contiennent ["English"], que chaque générateur traite comme manquantes. Relancez-le quand l’anglais change. Le code doit d’abord avoir sa ligne dans i18n/languages.json.'],
    args: [['<code>', '2 or 3 lowercase letters', '2 ou 3 lettres minuscules'], ['--pseudo', 'a pseudo-locale for layout tests (write it outside i18n/)', 'une pseudo-langue pour les tests de mise en page (à écrire hors de i18n/)'], ['--out FILE', 'write there instead of i18n/<code>.json', 'écrit là au lieu de i18n/<code>.json']],
    writes: ['i18n/<code>.json', 'i18n/<code>.json'], needs: ['node'], ex: 'de' },
  { id: 'i18n status', f: 'tools/i18n_check.cjs',
    s: ['The state of each translation: percent, shipped or not, missing keys, errors.', 'L’état de chaque traduction : pourcentage, livrée ou non, clés manquantes, erreurs.'],
    d: ['Missing keys alone are not an error (English is shown); unknown keys, placeholder mismatches and labels too long for the panel are.', 'Les clés manquantes seules ne sont pas une erreur (l’anglais s’affiche) ; les clés inconnues, les espaces réservés incohérents et les libellés trop longs pour le panneau le sont.'],
    args: [['[code]', 'only this language', 'seulement cette langue'], ['--all', 'list every missing key, not the first 10', 'liste chaque clé manquante, pas seulement les 10 premières']], needs: ['node'], ex: 'de --all' },
  { id: 'i18n sheet', f: 'tools/i18n_sheet.cjs',
    s: ['The translators’ spreadsheet (.xlsx and .csv) from the i18n data.', 'La feuille des traducteurs (.xlsx et .csv) depuis les données i18n.'],
    d: ['Rebuilt from scratch each time. `tools\\i18n_sheet.bat` does the same and opens the folder; the docs build publishes it.', 'Reconstruite de zéro à chaque fois. `tools\\i18n_sheet.bat` fait pareil et ouvre le dossier ; la construction de la doc la publie.'],
    args: [['--out DIR', 'default build/i18n', 'défaut build/i18n']],
    writes: ['build/i18n/EEM-translations.xlsx, .csv', 'build/i18n/EEM-translations.xlsx, .csv'], needs: ['node'] },
  { id: 'i18n migrate', f: 'tools/i18n_migrate.cjs',
    s: ['Move i18n/strings.json to one file per language (a one-shot, not done yet).', 'Passe i18n/strings.json à un fichier par langue (une opération unique, pas encore faite).'],
    d: ['Only reports without --write. Refuses while strings.json has uncommitted changes or another file reads it directly. Afterwards `gen i18n` and `gen dock --check` must report no change.', 'Rapporte seulement sans --write. Refuse tant que strings.json a des modifications non commitées ou qu’un autre fichier le lit directement. Ensuite `gen i18n` et `gen dock --check` ne doivent rien changer.'],
    args: [['--write', 'write i18n/<code>.json files and delete strings.json', 'écrit les fichiers i18n/<code>.json et supprime strings.json']],
    writes: ['with --write: i18n/en.json, i18n/fr.json...; deletes i18n/strings.json', 'avec --write : i18n/en.json, i18n/fr.json... ; supprime i18n/strings.json'], needs: ['node', 'git'] },

  // ------------------------------------------------------------------ site
  { id: 'site docs', f: 'mkdocs', run: 'python-m', pre: ['build', '--strict'],
    s: ['Build the docs site into site/docs/ (zero warnings allowed).', 'Construit le site de doc dans site/docs/ (aucun avertissement permis).'],
    d: ['`python -m mkdocs build --strict`. Extra arguments go to mkdocs.', '`python -m mkdocs build --strict`. Les arguments en plus vont à mkdocs.'],
    writes: ['site/docs/', 'site/docs/'], needs: ['python', 'mkdocs'] },
  { id: 'site build', f: 'tools/build_site_docs.cjs',
    s: ['The website pages around the docs: releases, credits, tech, redirects, 404, SEO, sitemap.', 'Les pages du site autour de la doc : versions, crédits, technique, redirections, 404, SEO, plan.'],
    d: ['Run `site docs` first. Netlify and the Pages workflow run both.', 'Lancez `site docs` avant. Netlify et le workflow Pages lancent les deux.'],
    env: [['EEM_SITE_DIR', 'build into a copy of site/', 'construit dans une copie de site/'], ['SITE_URL', 'the site origin for canonical links and the sitemap', 'l’origine du site pour les liens canoniques et le plan'], ['EEM_COMPAT_INDEX', 'another addons index for the compatibility page', 'un autre index d’addons pour la page de compatibilité']],
    writes: ['site/*.html, site/css, site/js, site/img (hashed copies), sitemap.xml, robots.txt', 'site/*.html, site/css, site/js, site/img (copies hachées), sitemap.xml, robots.txt'], needs: ['node'] },
  { id: 'site check', f: 'tools/site_check.mjs',
    s: ['Browser QA of the whole site in a temporary copy.', 'Vérification du site entier dans un navigateur, sur une copie temporaire.'],
    d: ['Console errors, failed requests, dead links and anchors, overflow at 390 and 1440 px, images without alt, duplicate ids, both search indexes. Never touches the tracked files.', 'Erreurs de console, requêtes en échec, liens et ancres morts, débordement à 390 et 1440 px, images sans alt, identifiants en double, les deux index de recherche. Ne touche jamais aux fichiers suivis.'],
    args: [['--quick', 'main pages and two docs pages only', 'pages principales et deux pages de doc seulement']],
    env: [['PYTHON', 'the Python used for mkdocs (default python)', 'le Python utilisé pour mkdocs (défaut python)']], needs: ['node', 'python', 'mkdocs', 'chromium'], ex: '--quick' },

  // ------------------------------------------------------------------ shots
  { id: 'shots all', f: 'tools/shots.cjs',
    s: ['Every product picture of the site and the docs, made again from the product.', 'Toutes les images du produit sur le site et dans la doc, refaites depuis le produit.'],
    d: ['The panel from the layout tables (Edge), the app from its fixture model (cargo), then copied under the names the pages use and converted to WebP. Run it after a version bump.', 'Le panneau depuis les tables de mise en page (Edge), l’appli depuis son modèle de test (cargo), puis copiés sous les noms des pages et convertis en WebP. À relancer après un changement de version.'],
    args: [['--panel', 'only the Eden panel pictures (no Rust build)', 'seulement le panneau Eden (pas de build Rust)'], ['--app', 'only the app pictures', 'seulement l’appli'], ['--no-site', 'leave site/*.html alone (no MkDocs, no site build)', 'laisse site/*.html tranquille (ni MkDocs, ni build du site)']],
    writes: ['docs/images/*.png, site/img/shots/*.webp, build/dock-preview/shots, build/app-native-shots', 'docs/images/*.png, site/img/shots/*.webp, build/dock-preview/shots, build/app-native-shots'], needs: ['node', 'edge', 'rust', 'python', 'pillow'], ex: '--panel' },
  { id: 'shots panel', f: 'tools/dock_preview.cjs',
    s: ['Static previews of the Eden panel and dialogs, drawn from the layout tables.', 'Aperçus statiques du panneau Eden et des fenêtres, dessinés depuis les tables de mise en page.'],
    d: ['In both languages at several screen sizes. An estimate, not the engine.', 'Dans les deux langues à plusieurs tailles d’écran. Une estimation, pas le moteur.'],
    args: [['--html', 'HTML only, no PNG', 'HTML seulement, pas de PNG'], ['--shots', 'only the docs and site pictures, alone on black', 'seulement les images de la doc et du site, seules sur fond noir']],
    writes: ['build/dock-preview/ (and shots/)', 'build/dock-preview/ (et shots/)'], needs: ['node', 'edge'], ex: '--html' },
  { id: 'shots console', f: 'tools/console_shots.mjs',
    s: ['Screenshots of the server console against a real seeded server.', 'Captures de la console serveur face à un vrai serveur rempli par script.'],
    d: ['Prints every CSP violation, page exception and console error and exits 1 on any. Run by hand.', 'Affiche chaque violation CSP, exception de page et erreur de console, et sort en 1 au moindre souci. À la main.'],
    args: [['--quick', '1440x900, light, English only', '1440x900, clair, anglais seulement'], ['--only a,b', 'only these screens', 'seulement ces écrans'], ['--phone', '390x844 only', '390x844 seulement']],
    writes: ['build/consoleshots/', 'build/consoleshots/'], needs: ['node', 'rust', 'chromium'], ex: '--quick' },
  { id: 'shots window', f: 'tools/wincap.ps1',
    s: ['Screenshot of a running game window (by hand).', 'Capture d’une fenêtre de jeu ouverte (à la main).'],
    d: ['Brings the window to the front and copies its pixels from the screen (PrintWindow is blank for Arma).', 'Met la fenêtre au premier plan et copie ses pixels depuis l’écran (PrintWindow rend un écran vide pour Arma).'],
    args: [['-ProcessName NAME', 'process to capture (default arma3_x64)', 'processus à capturer (défaut arma3_x64)'], ['-Out FILE', 'PNG to write (default shot.png in the current folder)', 'PNG à écrire (défaut shot.png dans le dossier courant)'], ['-KeepTopmost', 'leave the window pinned on top (several captures in a row)', 'laisse la fenêtre épinglée au-dessus (plusieurs captures de suite)']],
    writes: ['the -Out PNG', 'le PNG de -Out'], needs: ['windows'], ex: '-Out eden.png' },
  { id: 'shots click', f: 'tools/winclick.ps1',
    s: ['Click a point of a game window and/or send it keys (by hand).', 'Clique un point d’une fenêtre de jeu et/ou lui envoie des touches (à la main).'],
    d: ['Without -RX it only focuses the window and prints its rectangle. DPI-aware, so the click lands where you aimed.', 'Sans -RX il met seulement la fenêtre au premier plan et affiche son rectangle. Gère le DPI, donc le clic tombe où vous visez.'],
    args: [['-ProcessName NAME', 'default arma3_x64', 'défaut arma3_x64'], ['-RX X -RY Y', 'click position relative to the window', 'position du clic relative à la fenêtre'], ['-Keys KEYS', 'keys to send after the click, e.g. "{ENTER}"', 'touches à envoyer après le clic, par exemple "{ENTER}"'], ['-PostDelayMs MS', 'wait afterwards', 'attente après']], needs: ['windows'], ex: '-RX 400 -RY 300' },

  // ------------------------------------------------------------------ art
  { id: 'art ico', f: 'tools/gen_ico.py',
    s: ['assets/icon/eem.ico from the logo SVG, as a rounded tile.', 'assets/icon/eem.ico depuis le SVG du logo, en tuile arrondie.'],
    d: ['Then `art app-icons`, `art installer`, `gen assets`.', 'Ensuite `art app-icons`, `art installer`, `gen assets`.'],
    writes: ['assets/icon/eem.ico', 'assets/icon/eem.ico'], needs: ['python', 'pillow', 'edge'] },
  { id: 'art app-icons', f: 'tools/gen_app_icons.py',
    s: ['The PNG sizes of the EEM icon (32, 128, 256) from eem.ico.', 'Les tailles PNG de l’icône EEM (32, 128, 256) depuis eem.ico.'],
    d: ['The native app embeds eem-128.png.', 'L’appli native embarque eem-128.png.'],
    writes: ['assets/icon/eem-32.png, eem-128.png, eem-256.png', 'assets/icon/eem-32.png, eem-128.png, eem-256.png'], needs: ['python', 'pillow'] },
  { id: 'art installer', f: 'tools/gen_installer_art.py',
    s: ['Installer artwork (BetterInstaller, NSIS, MSI) from eem.ico.', 'Images des installeurs (BetterInstaller, NSIS, MSI) depuis eem.ico.'],
    d: ['No version number drawn in (it would go stale).', 'Aucun numéro de version dessiné dedans (il serait vite périmé).'],
    writes: ['installer/art/', 'installer/art/'], needs: ['python', 'pillow'] },
  { id: 'art toolbar', f: 'tools/gen_icons.py',
    s: ['The Eden toolbar icons as DXT5 PAA.', 'Les icônes de la barre d’outils Eden en PAA DXT5.'],
    d: ['Drawn in code from the EEM mark; PNG copies kept in assets/icon/.', 'Dessinées en code depuis la marque EEM ; copies PNG gardées dans assets/icon/.'],
    writes: ['addon/data/tb_*_ca.paa, assets/icon/*.png', 'addon/data/tb_*_ca.paa, assets/icon/*.png'], needs: ['python', 'pillow'] },
  { id: 'art logo', f: 'tools/gen_logo.py',
    s: ['Every in-game logo and the mod picture from the existing artwork.', 'Chaque logo du jeu et l’image du mod depuis le visuel existant.'],
    d: ['Tinted with theme/tokens.json, DXT5 PAA, power-of-two sizes.', 'Teinté avec theme/tokens.json, PAA DXT5, tailles en puissances de deux.'],
    args: [['--preview', 'also mock-ups of the mod picture in build/dock-preview/', 'aussi des maquettes de l’image du mod dans build/dock-preview/']],
    writes: ['addon/data/logo_ca.paa, addon/data/mod_*.paa, assets/arma/*.paa and .png, assets/wordmark/*.png', 'addon/data/logo_ca.paa, addon/data/mod_*.paa, assets/arma/*.paa et .png, assets/wordmark/*.png'], needs: ['python', 'pillow'] },
  { id: 'art paa', f: 'tools/png_to_paa.py',
    s: ['PNG to PAA (DXT5, or ARGB8888), and a PAA header reader.', 'PNG vers PAA (DXT5, ou ARGB8888), et un lecteur d’en-tête PAA.'],
    d: ['Also the library `art toolbar` and `art logo` import. Width and height must be powers of two.', 'C’est aussi la bibliothèque qu’importent `art toolbar` et `art logo`. Largeur et hauteur en puissances de deux.'],
    args: [['<in.png> <out.paa>', 'convert, DXT5', 'convertit, en DXT5'], ['--argb', 'write ARGB8888 instead', 'écrit de l’ARGB8888 à la place'], ['--read <file.paa>', 'decode it and print the header', 'le décode et affiche l’en-tête']],
    needs: ['python', 'pillow'], ex: 'in.png out.paa' },
  { id: 'art poster', f: 'tools/gen_poster.py',
    s: ['The poster, or a release’s banners, to PNG and layered PSD.', 'L’affiche, ou les bannières d’une version, en PNG et PSD à calques.'],
    d: ['Renders assets/banner/*.html with Edge. The version comes from the page address, so nothing is edited for a new version.', 'Rend assets/banner/*.html avec Edge. La version vient de l’adresse de la page : rien à modifier pour une nouvelle version.'],
    args: [['poster', 'the usual poster (default)', 'l’affiche habituelle (défaut)'], ['release [X.Y]', 'the release banners; X.Y defaults to version.json without the patch number', 'les bannières de version ; X.Y vaut par défaut version.json sans le correctif'], ['--xmas', 'the winter banner (release-xmas.html)', 'la bannière d’hiver (release-xmas.html)'], ['--no-early-access', 'without the Early Access tag', 'sans la mention Early Access']],
    writes: ['build/poster/ (eem-<X.Y>[-xmas]-<size>.png and .psd)', 'build/poster/ (eem-<X.Y>[-xmas]-<taille>.png et .psd)'], needs: ['python', 'pillow', 'edge'], ex: 'release 0.7 --xmas' },
  { id: 'art site', f: 'tools/gen_site_assets.mjs',
    s: ['The site’s raster brand files: social image, favicons, touch icon.', 'Les images de marque du site : image sociale, favicons, icône tactile.'],
    d: ['Run by hand when the logo or the background changes; outputs are committed.', 'À la main quand le logo ou le fond change ; les sorties sont commitées.'],
    writes: ['site/img/og-image.png, favicon-32.png, apple-touch-icon.png, site/favicon.ico', 'site/img/og-image.png, favicon-32.png, apple-touch-icon.png, site/favicon.ico'], needs: ['node', 'chromium'] },
  { id: 'art texture', f: 'tools/gen_texture.cjs',
    s: ['The topographic contour textures of the theme.', 'Les textures de courbes de niveau du thème.'],
    d: ['Deterministic (fixed seed). `gen theme` embeds them afterwards.', 'Déterministe (graine fixe). `gen theme` les intègre ensuite.'],
    writes: ['assets/texture/contours-table.svg, contours-paper.svg', 'assets/texture/contours-table.svg, contours-paper.svg'], needs: ['node'] },

  // ------------------------------------------------------------------ compat
  { id: 'compat inspect', f: 'tools/compat_check.cjs',
    s: ['What EEM would detect in a mod: synced attributes, code gate, sheets, status.', 'Ce qu’EEM détecterait dans un mod : attributs synchronisés, barrière de code, fiches, état.'],
    d: ['For mod authors and sheet reviewers. Reads the PBOs, never runs anything in them.', 'Pour les auteurs de mods et les relecteurs de fiches. Lit les PBO, n’y exécute jamais rien.'],
    args: [['<mod folder | addon.pbo | unpacked addon folder>', 'what to read', 'ce qu’il faut lire'], ['--json', 'the report as JSON', 'le rapport en JSON']],
    env: [['EEM_CFGCONVERT', 'path to the Arma 3 Tools CfgConvert, for text configs that include files outside the addon', 'chemin du CfgConvert des Arma 3 Tools, pour les configs texte qui incluent des fichiers hors de l’addon']], needs: ['node'], ex: '"D:\\Steam\\steamapps\\workshop\\content\\107410\\450814997"' },
  { id: 'compat manifest', f: 'tools/compat_manifest.cjs',
    s: ['Write addons/<id>/manifest.json from the installed mod.', 'Écrit addons/<id>/manifest.json depuis le mod installé.'],
    d: ['tests/compat_manifest.test.ts then checks each sheet only names what the manifest lists.', 'tests/compat_manifest.test.ts vérifie ensuite que chaque fiche ne nomme que ce que liste le manifeste.'],
    args: [['[id ...]', 'these addons (default every one)', 'ces addons (défaut tous)'], ['--mod FOLDER', 'read this mod folder (exactly one id)', 'lit ce dossier de mod (un seul id)'], ['--check', 'write nothing; fail when the installed mod no longer matches', 'n’écrit rien ; échoue si le mod installé ne correspond plus']],
    env: [['EEM_WORKSHOP', 'the Workshop content folder (default Steam’s 107410 folder)', 'le dossier du contenu Workshop (défaut le dossier 107410 de Steam)']],
    writes: ['addons/<id>/manifest.json', 'addons/<id>/manifest.json'], needs: ['node'], ex: 'cba --check' },

  // ------------------------------------------------------------------ diag
  { id: 'diag report', f: 'tools/report_read.cjs',
    s: ['Triage of a problem report zip, or a privacy check of one.', 'Tri d’un zip de rapport de problème, ou contrôle de confidentialité.'],
    d: ['docs/dev/diagnostics.md, "Reading a report". The privacy check exits 1 when a secret survived the scrub.', 'docs/dev/diagnostics.md, « Lire un rapport ». Le contrôle de confidentialité sort en 1 si un secret a survécu au nettoyage.'],
    args: [['<EEM-report-*.zip>', 'the report', 'le rapport'], ['--json', 'the summary as JSON', 'le résumé en JSON'], ['--redact <zip>', 'privacy check', 'contrôle de confidentialité'], ['--planted <tree.json>', 'also look for the literal values of a planted test tree', 'cherche aussi les valeurs d’un arbre de test planté']], needs: ['node'], ex: 'EEM-report-2026-12-17.zip' },
  { id: 'diag config', f: 'tools/arma_config_dump.py',
    s: ['Read-only PBO reader and config.bin to text converter.', 'Lecteur de PBO en lecture seule et convertisseur config.bin vers texte.'],
    d: ['Re-run after a game update and diff the outputs. Never writes next to the PBO.', 'À relancer après une mise à jour du jeu, puis comparer les sorties. N’écrit jamais à côté du PBO.'],
    args: [['<pbo>', 'the PBO to read', 'le PBO à lire'], ['--list', 'list the entries', 'liste les entrées'], ['--entry NAME', 'only this entry (default every config.bin / config.cpp)', 'seulement cette entrée (défaut chaque config.bin / config.cpp)'], ['--out DIR', 'write <pbo>__<entry>.cpp files there instead of stdout', 'écrit les fichiers <pbo>__<entrée>.cpp là au lieu de la sortie standard']], needs: ['python'], ex: '"C:\\Program Files (x86)\\Steam\\steamapps\\common\\Arma 3\\Addons\\3den.pbo" --out build/cfg' },

  // ------------------------------------------------------------------ run
  { id: 'run server', f: 'tools/server_start.bat',
    s: ['Dedicated server from a checkout, restarted when it crashes.', 'Serveur dédié depuis les sources, relancé s’il plante.'],
    d: ['Build it first (`cd server-rs && cargo build --release`). Exit codes 0 and 2 are not restarted.', 'Construisez-le d’abord (`cd server-rs && cargo build --release`). Les codes 0 et 2 ne sont pas relancés.'],
    env: [['EEM_CONFIG', 'config file (default tools\\eem-server.json; start from server-rs\\packaging\\eem-server.example.json)', 'fichier de config (défaut tools\\eem-server.json ; partir de server-rs\\packaging\\eem-server.example.json)']], needs: ['rust', 'windows'] },
  { id: 'run eem', f: 'tools/eem.bat',
    s: ['The product’s `eem` command line, from a checkout.', 'La ligne de commande `eem` du produit, depuis les sources.'],
    d: ['Runs server-rs/target/release/eem.exe with your arguments (`eem help` lists them). A release ships it as cli\\eem.exe.', 'Lance server-rs/target/release/eem.exe avec vos arguments (`eem help` les liste). Une version la livre en cli\\eem.exe.'],
    args: [['<eem arguments>', 'passed as they are, e.g. status, branch merge roads --dry-run', 'transmis tels quels, par exemple status, branch merge roads --dry-run']], needs: ['rust', 'windows'], ex: 'status' },
  { id: 'run docker', f: 'tools/docker_up.bat',
    s: ['Start the server in Docker (creates deploy\\.env with a random admin token).', 'Démarre le serveur dans Docker (crée deploy\\.env avec un jeton admin aléatoire).'],
    d: ['Never overwrites deploy\\.env. tools/docker_up.sh is the Linux twin.', 'N’écrase jamais deploy\\.env. tools/docker_up.sh est son jumeau Linux.'],
    writes: ['deploy/.env (first run)', 'deploy/.env (premier lancement)'], needs: ['node', 'docker'] },
  { id: 'run env', f: 'tools/setup_env.bat',
    s: ['Create .env from .env.example with a random admin token, only when missing.', 'Crée .env depuis .env.example avec un jeton admin aléatoire, seulement s’il manque.'],
    d: ['Only 4 characters of the token are shown. .env is git-ignored.', 'Seuls 4 caractères du jeton s’affichent. .env est ignoré par git.'],
    args: [['[deploy]', 'deploy\\.env (Docker) instead of the root .env', 'deploy\\.env (Docker) au lieu du .env racine']],
    writes: ['.env or deploy/.env', '.env ou deploy/.env'], needs: ['node'], ex: 'deploy' },
];

// Files directly in tools/ that are runnable but are not commands, each with the reason. tools/dev.test.cjs
// requires every runnable file there to be in COMMANDS or here, so a new tool cannot arrive undocumented.
const NOT_A_COMMAND = {
  'dev.cjs': 'this front door',
  'dev.bat': 'its Windows wrapper',
  'build_release.bat': 'thin wrapper of build_release.cjs (`release build`); named by README.md and the docs',
  'test_duo.bat': 'thin wrapper of test_duo.cjs (`test duo`); named by docs/dev/testing.md',
  'test_live.bat': 'thin wrapper of test_live.cjs (`test live`); named by CI (e2e.yml) and docs/dev/testing.md',
  'i18n_sheet.bat': 'double-click wrapper of i18n_sheet.cjs (`i18n sheet`); named by docs/dev/translating.md',
  'docker_up.sh': 'the Linux twin of docker_up.bat (`run docker`); dev.bat is Windows-only',
  'setup_env.cjs': 'the worker of setup_env.bat (`run env`); tests/admin_token.test.ts requires its export',
  'docker_env.cjs': 'helper of docker_up.bat / docker_up.sh: writes deploy/.env',
  'nsis_filelist.cjs': 'run by installer/eem.nsi at compile time (!system), not by hand',
  'site_seo.cjs': 'library of build_site_docs.cjs (SEO, 404, sitemap)',
  'zip.cjs': 'library: the zip writer/reader of the release tools',
};

const RUNNABLE = /\.(cjs|mjs|js|ts|py|bat|ps1|sh)$/i;

// ------------------------------------------------------------------ helpers
const byId = new Map(COMMANDS.map((c) => [c.id, c]));
const groupOf = (c) => c.id.split(' ')[0];
const nameOf = (c) => c.id.split(' ').slice(1).join(' ');
const inGroup = (g) => COMMANDS.filter((c) => groupOf(c) === g);
const isWin = process.platform === 'win32';

function runnerOf(c) {
  if (c.run) return c.run;
  if (/\.py$/i.test(c.f)) return 'python';
  if (/\.bat$/i.test(c.f)) return 'cmd';
  if (/\.ps1$/i.test(c.f)) return 'powershell';
  return 'node';
}

function pythonExe() {
  for (const p of isWin ? ['python', 'py', 'python3'] : ['python3', 'python']) {
    const r = spawnSync(p, ['--version'], { encoding: 'utf8', windowsHide: true });
    if (r.status === 0) return p;
  }
  return isWin ? 'python' : 'python3';
}

const quote = (a) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : '"' + String(a).replace(/"/g, '\\"') + '"');
const winPath = (p) => p.replace(/\//g, '\\');

/** { exe, args, shown, opts } for one command with its extra arguments. */
// real: the line that runs ({tmp} is this machine's temp folder); otherwise the line shown in help and the READMEs (%TEMP%).
function commandLine(c, extra, real) {
  const pre = (c.pre || []).map((a) => a.replace('{tmp}', real ? os.tmpdir().replace(/\\/g, '/') : '%TEMP%'));
  const args = pre.concat(extra);
  const r = runnerOf(c);
  const opts = { cwd: path.join(ROOT, c.cwd || ''), stdio: 'inherit' };
  if (r === 'node') return { exe: process.execPath, args: [c.f].concat(args), shown: ['node', c.f].concat(args).map(quote).join(' '), opts };
  if (r === 'node-test') return { exe: process.execPath, args: ['--test', c.f].concat(args), shown: ['node', '--test', c.f].concat(args).map(quote).join(' '), opts };
  if (r === 'python') { const py = pythonExe(); return { exe: py, args: [c.f].concat(args), shown: [py, c.f].concat(args).map(quote).join(' '), opts }; }
  if (r === 'python-m') { const py = pythonExe(); return { exe: py, args: ['-m', c.f].concat(args), shown: [py, '-m', c.f].concat(args).map(quote).join(' '), opts }; }
  if (r === 'powershell') {
    const a = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', winPath(c.f)].concat(args);
    return { exe: 'powershell.exe', args: a, shown: ['powershell'].concat(a).map(quote).join(' '), opts };
  }
  // cmd: Node will not spawn a .bat directly, so it goes through cmd.exe with the line quoted once.
  const line = [winPath(c.f)].concat(args).map(quote).join(' ');
  return { exe: 'cmd.exe', args: ['/d', '/s', '/c', '"' + line + '"'], shown: line, opts: Object.assign(opts, { windowsVerbatimArguments: true }) };
}

let PRINT_ONLY = false;
// The Windows console may not be UTF-8: console text keeps to straight apostrophes (the READMEs keep the real ones).
const plain = (s) => s.replace(/[\u2018\u2019]/g, "'");
function runOne(c, extra) {
  const cl = commandLine(c, extra, true);
  console.log('> ' + cl.shown);
  if (PRINT_ONLY) return 0;
  if (!fs.existsSync(path.join(ROOT, c.f)) && runnerOf(c) !== 'python-m') {
    console.error('dev: ' + c.f + ' does not exist' + (c.f.startsWith('tests/node_modules') ? ' (run: cd tests && npm ci)' : ''));
    return 1;
  }
  const r = spawnSync(cl.exe, cl.args, cl.opts);
  if (r.error) { console.error('dev: could not start ' + cl.exe + ': ' + r.error.message); return 1; }
  return r.status === null ? 1 : r.status;
}

function runSequence(title, steps) {
  const failed = [];
  steps.forEach(([c, extra], i) => {
    console.log('\n[' + (i + 1) + '/' + steps.length + '] ' + title + ': ' + c.id);
    const code = runOne(c, extra);
    if (code !== 0) failed.push(c.id + (extra.length ? ' ' + extra.join(' ') : '') + ' (exit ' + code + ')');
  });
  console.log('\n' + '='.repeat(78));
  if (failed.length) {
    console.log(title + ': ' + failed.length + ' of ' + steps.length + ' FAILED');
    for (const f of failed) console.log('  - ' + f);
  } else console.log(title + ': all ' + steps.length + ' passed');
  return failed.length ? 1 : 0;
}

function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i].concat(Array(b.length).fill(0)));
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
function suggest(word) {
  const all = COMMANDS.map((c) => c.id).concat(GROUPS.map((g) => g[0]));
  return all.map((x) => [x, Math.min(lev(word, x), lev(word, x.split(' ').pop()))]).sort((a, b) => a[1] - b[1] || a[0].length - b[0].length).filter((x) => x[1] <= 3).slice(0, 4).map((x) => x[0]);
}

// ------------------------------------------------------------------ help
function listText() {
  const out = ['EEM developer tools. Usage: tools\\dev.bat <group> <command> [arguments for the tool]', ''];
  for (const [g, en] of GROUPS) {
    out.push(en + '  (' + g + ')');
    if (g === 'check') out.push('  check                   run every check below except `ci` (--all: also the slow ones)');
    if (g === 'gen') out.push('  gen                     run every generator marked gen (--check: their --check forms)');
    for (const c of inGroup(g)) out.push('  ' + c.id.padEnd(24) + c.s[0]);
    out.push('');
  }
  out.push('tools\\dev.bat help <group> [command]   details and arguments.  Full reference: tools/README.md');
  return plain(out.join('\n'));
}

function commandHelp(c) {
  const out = ['tools\\dev.bat ' + c.id + '   ->   ' + commandLine(c, []).shown, '', c.s[0], c.d[0], ''];
  if (c.args && c.args.length) { out.push('Arguments:'); for (const [a, en] of c.args) out.push('  ' + a.padEnd(28) + en); out.push(''); }
  if (c.env && c.env.length) { out.push('Environment:'); for (const [v, en] of c.env) out.push('  ' + v.padEnd(28) + en); out.push(''); }
  if (c.writes) out.push('Writes: ' + c.writes[0]);
  if (c.needs) out.push('Needs:  ' + c.needs.map((n) => NEEDS[n][0]).join(', '));
  out.push('Example: tools\\dev.bat ' + c.id + (c.ex ? ' ' + c.ex : ''));
  return plain(out.join('\n'));
}

// ------------------------------------------------------------------ README
const BEGIN = '<!-- dev.cjs readme: generated from the table in tools/dev.cjs, do not edit by hand -->';
const END = '<!-- dev.cjs readme: end -->';

function readmeBlock(lang) {
  const L = lang === 'fr' ? 1 : 0;
  const T = L ? {
    cmd: 'Commande', tool: 'Outil', what: 'Ce qu’il fait', arg: 'Argument', eff: 'Effet', env: 'Variable', needs: 'Il faut', writes: 'Écrit', ex: 'Exemple', direct: 'en direct',
    seqCheck: '`tools\\dev.bat check` lance tous les contrôles de ce groupe sauf `ci`, l’un après l’autre, puis liste ceux qui ont échoué (code de sortie non nul si un seul échoue). `--all` ajoute les plus lents (marqués *lent*). Les générateurs marqués *--check* ci-dessous en font partie aussi.',
    seqGen: '`tools\\dev.bat gen` lance tous les générateurs marqués *gen* ; `tools\\dev.bat gen --check` lance la forme `--check` de chacun (ceux qui n’en ont pas sont sautés, `check theme` couvre `gen theme`).',
    slow: 'lent', inGen: 'gen',
  } : {
    cmd: 'Command', tool: 'Tool', what: 'What it does', arg: 'Argument', eff: 'Effect', env: 'Variable', needs: 'Needs', writes: 'Writes', ex: 'Example', direct: 'direct',
    seqCheck: '`tools\\dev.bat check` runs every check of this group except `ci`, one after the other, then lists the ones that failed (non-zero exit code if any did). `--all` adds the slow ones (marked *slow*). The generators marked *--check* below are part of it too.',
    seqGen: '`tools\\dev.bat gen` runs every generator marked *gen*; `tools\\dev.bat gen --check` runs the `--check` form of each (those without one are skipped; `check theme` covers `gen theme`).',
    slow: 'slow', inGen: 'gen',
  };
  // Outside code spans a <word> would be read as an HTML tag and vanish on GitHub; | would split a table cell.
  const esc = (s) => String(s).split('`').map((p, i) => (i % 2 ? p : p.replace(/</g, '&lt;'))).join('`').replace(/\|/g, '\\|');
  const out = [BEGIN, ''];
  for (const g of GROUPS) {
    out.push('## ' + g[1 + L] + ' (`' + g[0] + '`)', '', g[3 + L], '');
    if (g[0] === 'check') out.push(T.seqCheck, '');
    if (g[0] === 'gen') out.push(T.seqGen, '');
    out.push('| ' + T.cmd + ' | ' + T.tool + ' | ' + T.what + ' |', '|---|---|---|');
    for (const c of inGroup(g[0])) {
      const tags = [c.slow ? T.slow : '', c.gen ? T.inGen : '', c.check && c.check.some((a) => a.includes('--check')) ? '--check' : ''].filter(Boolean);
      out.push('| `' + c.id + '`' + (tags.length ? ' *' + tags.join(', ') + '*' : '') + ' | `' + c.f + '` | ' + esc(c.s[L]) + ' |');
    }
    out.push('');
    for (const c of inGroup(g[0])) {
      out.push('### `' + c.id + '`', '');
      out.push('`' + c.f + '`. ' + esc(c.d[L]), '');
      if (c.args && c.args.length) {
        out.push('| ' + T.arg + ' | ' + T.eff + ' |', '|---|---|');
        for (const a of c.args) out.push('| `' + esc(a[0]) + '` | ' + esc(a[1 + L]) + ' |');
        out.push('');
      }
      if (c.env && c.env.length) {
        out.push('| ' + T.env + ' | ' + T.eff + ' |', '|---|---|');
        for (const e of c.env) out.push('| `' + e[0] + '` | ' + esc(e[1 + L]) + ' |');
        out.push('');
      }
      if (c.writes) out.push('- ' + T.writes + ' : '.slice(L ? 0 : 1) + esc(c.writes[L]));
      if (c.needs) out.push('- ' + T.needs + ' : '.slice(L ? 0 : 1) + c.needs.map((n) => NEEDS[n][L]).join(', '));
      const direct = commandLine(c, c.ex ? splitArgs(c.ex) : []).shown;
      out.push('- ' + T.ex + ' : '.slice(L ? 0 : 1) + '`tools\\dev.bat ' + c.id + (c.ex ? ' ' + c.ex : '') + '` (' + T.direct + ' : '.slice(L ? 0 : 1) + '`' + direct.replace(/^(python|py|python3) /, 'python ') + '`)', '');
    }
  }
  out.push(END);
  return out.join('\n');
}

/** Split an example string the way a shell would (double quotes only). */
function splitArgs(s) {
  const out = [];
  s.replace(/"([^"]*)"|(\S+)/g, (m, q, w) => { out.push(q !== undefined ? q : w); return m; });
  return out;
}

const README = { en: path.join(__dirname, 'README.md'), fr: path.join(__dirname, 'README.fr.md') };

/** [{ file, ok, text }] where text is the file with its generated block replaced. */
function readmeState() {
  return Object.entries(README).map(([lang, file]) => {
    const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const a = cur.indexOf(BEGIN), b = cur.indexOf(END);
    if (a < 0 || b < a) return { file, ok: false, text: null, why: 'the markers are missing' };
    const text = cur.slice(0, a) + readmeBlock(lang) + cur.slice(b + END.length);
    const norm = (s) => s.replace(/\r\n/g, '\n');
    return { file, ok: norm(text) === norm(cur), text, why: 'out of date' };
  });
}

function readme(check) {
  let bad = 0;
  for (const s of readmeState()) {
    const rel = path.relative(ROOT, s.file);
    if (!s.text) { console.error('dev readme: ' + rel + ': ' + s.why); bad++; continue; }
    if (s.ok) { console.log('dev readme: ' + rel + ' up to date'); continue; }
    if (check) { console.error('dev readme: ' + rel + ' is out of date: run node tools/dev.cjs readme'); bad++; continue; }
    fs.writeFileSync(s.file, s.text, 'utf8');
    console.log('dev readme: wrote ' + rel);
  }
  return bad ? 1 : 0;
}

// ------------------------------------------------------------------ main
function main(argv) {
  const a = argv.slice();
  while (a[0] === '--print') { PRINT_ONLY = true; a.shift(); }
  const group = a.shift();
  if (!group || group === 'help' || group === '--help' || group === '-h') {
    if (!a.length) { console.log(listText()); return 0; }
    const id = a.join(' ');
    if (byId.has(id)) { console.log(commandHelp(byId.get(id))); return 0; }
    const g = GROUPS.find((x) => x[0] === a[0]);
    if (g && a.length === 1) { console.log(g[1] + ': ' + g[3] + '\n'); for (const c of inGroup(g[0])) console.log(commandHelp(c) + '\n'); return 0; }
    return unknown(id);
  }
  if (group === 'readme') return readme(a.includes('--check'));
  if (!GROUPS.some((g) => g[0] === group)) return unknown(group);

  // `check` and `gen` alone (or followed only by their own flags) run the whole group.
  if (group === 'check' && (!a.length || a[0].startsWith('-'))) {
    if (a.includes('--help') || a.includes('-h')) { console.log(listText()); return 0; }
    const odd = a.filter((x) => x !== '--all');
    if (odd.length) { console.error('dev check: unknown option ' + odd.join(' ') + ' (only --all; to run one check: tools\\dev.bat check <name> [its arguments])'); return 2; }
    const all = a.includes('--all');
    const steps = [];
    for (const c of COMMANDS) if (c.check && (all || !c.slow)) for (const extra of c.check) steps.push([c, extra]);
    return runSequence('dev check', steps);
  }
  if (group === 'gen' && (!a.length || a[0].startsWith('-'))) {
    const odd = a.filter((x) => x !== '--check');
    if (odd.length) { console.error('dev gen: unknown option ' + odd.join(' ') + ' (only --check; to run one generator: tools\\dev.bat gen <name> [its arguments])'); return 2; }
    const chk = a.includes('--check');
    const steps = [];
    for (const c of inGroup('gen')) {
      if (!c.gen) continue;
      if (chk) { const k = (c.check || []).find((x) => x.includes('--check')); if (k) steps.push([c, k]); } else steps.push([c, []]);
    }
    return runSequence(chk ? 'dev gen --check' : 'dev gen', steps);
  }

  const name = a.shift();
  if (!name) { console.log(GROUPS.find((g) => g[0] === group)[1] + ':'); for (const c of inGroup(group)) console.log('  ' + c.id.padEnd(24) + c.s[0]); return 0; }
  const c = byId.get(group + ' ' + name);
  if (!c) return unknown(group + ' ' + name);
  if (a.includes('--help') || a.includes('-h')) { console.log(commandHelp(c)); return 0; }
  return runOne(c, a);
}

function unknown(word) {
  const s = suggest(word);
  console.error('dev: unknown command "' + word + '".' + (s.length ? ' Did you mean: ' + s.join(', ') + '?' : '') + '  (tools\\dev.bat help lists them)');
  return 2;
}

module.exports = { COMMANDS, GROUPS, NEEDS, NOT_A_COMMAND, RUNNABLE, commandLine, readmeState, runnerOf, splitArgs };
if (require.main === module) process.exitCode = main(process.argv.slice(2));
