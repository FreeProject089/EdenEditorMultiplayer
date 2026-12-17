# tools/ : les outils de développement

English: [README.md](README.md).

Tous les scripts qui construisent, vérifient, génèrent ou publient EEM sont ici. Inutile de retenir leurs noms :
`tools\dev.bat` est une seule porte d’entrée vers tous.

```bat
tools\dev.bat                      la liste des commandes, rangées par tâche
tools\dev.bat help gen dock        une commande : son outil, ce qu’il fait, ses arguments
tools\dev.bat gen dock --check     la lancer (tout ce qui suit le nom part tel quel à l’outil)
```

`dev.bat` ne fait qu’aiguiller. Il affiche la ligne de commande exacte qu’il lance (`> node tools/gen_dock.cjs
--check`), pour que vous appreniez le vrai outil, et chaque outil se lance toujours seul comme avant : la doc,
`AGENTS.md` et la CI les appellent par leur nom. Les options de `dev` se placent avant le groupe : `tools\dev.bat
--print check` montre ce qui serait lancé sans rien lancer. Un `--help` ou `-h` après une commande affiche son aide au
lieu de la lancer, car certains outils prennent tout argument inconnu pour un « go » (`build_release.cjs` démarre la
vraie construction).

Il faut Node.js 22.18 ou plus récent. Chaque outil ci-dessous dit ce qu’il demande en plus.

## Je veux...

| Je veux... | Commande |
|---|---|
| vérifier ma modification avant un commit (sans le jeu, une minute environ) | `tools\dev.bat check` |
| lancer en plus les tests protocole et ce que lance la CI | `tools\dev.bat check ci` |
| tout régénérer après avoir modifié une source (interface, textes, thème...) | `tools\dev.bat gen` |
| savoir si un fichier généré est périmé | `tools\dev.bat gen --check` |
| construire le mod et l’installer à côté d’Arma | `tools\dev.bat build mod --test` |
| prouver que ça marche dans le jeu (autotest, une ligne `DONE`) | `tools\dev.bat test game` |
| ajouter ou mettre à jour une traduction | `tools\dev.bat i18n new de`, puis `tools\dev.bat i18n status de` |
| construire toute la version | `tools\dev.bat release build --version x.y.z` |
| produire les images d’une version | `tools\dev.bat release images` |
| construire le site de doc | `tools\dev.bat site docs`, puis `tools\dev.bat site build` |
| lire un rapport de problème envoyé par un joueur | `tools\dev.bat diag report EEM-report-....zip` |

## Ajouter un outil

Mettez-le dans `tools/`, ajoutez sa ligne à `COMMANDS` dans `tools/dev.cjs` (groupe, fichier, une ligne, ce qu’il
fait, chaque argument et variable d’environnement, dans les deux langues), puis lancez `node tools/dev.cjs readme`.
Une bibliothèque, un fichier de données ou une enveloppe va dans `NOT_A_COMMAND`, avec la raison. `tools/dev.test.cjs`
(qui fait partie de `tools\dev.bat check`) échoue sur un outil absent des deux, sur une option documentée que l’outil
ne contient pas, et sur un README qui ne correspond pas à la table.

Ce qui n’est pas une commande ici : `lib/` (code partagé), `mkdocs/` (crochets MkDocs et surcharges du thème),
`site_docs/nav.cjs` (la liste des pages de doc pour le site et l’appli), `site_pages/` (les gabarits du site),
`mod.cpp` (écrit par `gen dock`), les enveloppes listées dans `NOT_A_COMMAND`, et `signing.local.json` (les réglages
de signature privés du propriétaire, ignorés par git : ne jamais le commiter).

Tout ce qui suit est généré depuis la table de `tools/dev.cjs`.

<!-- dev.cjs readme: generated from the table in tools/dev.cjs, do not edit by hand -->

## Contrôles (sans le jeu) (`check`)

Contrôles statiques et auto-tests : à lancer avant un commit.

`tools\dev.bat check` lance tous les contrôles de ce groupe sauf `ci`, l’un après l’autre, puis liste ceux qui ont échoué (code de sortie non nul si un seul échoue). `--all` ajoute les plus lents (marqués *lent*). Les générateurs marqués *--check* ci-dessous en font partie aussi.

| Commande | Outil | Ce qu’il fait |
|---|---|---|
| `check ci` | `tools/check.bat` | Ce que la CI lance sous Windows : tests protocole, typage, linters, sécurité, budgets. |
| `check module` | `tools/module_shape.cjs` | Forme des modules TypeScript : CommonJS à l’exécution, `import type` seulement (AGENTS.md 3). |
| `check types` | `tests/node_modules/typescript/bin/tsc` | Vérification des types de la suite de tests (tsc --noEmit). |
| `check sqf` | `tools/sqf_lint.cjs` | Structure SQF : équilibre des parenthèses, fautes `$name`, identifiants d’autotest en double. |
| `check config` | `tools/config_lint.cjs` | Accolades, crochets et déclarations en double de addon/config.cpp. |
| `check kinds` | `tools/check_protocol_kinds.cjs` | Chaque type de message envoyé par l’addon est accepté par le serveur, et l’inverse. |
| `check dialog` | `tools/check_dialog.cjs` | Câblage de l’interface Eden : chaque bouton a une action, chaque action un cas, chaque idc existe. |
| `check idc` | `tools/check_idc.cjs` | Deux contrôles des fenêtres RscDisplayEEM* ne partagent pas un idc. |
| `check geometry` | `tools/dock_geometry.cjs` | Chaque libellé du panneau Eden tient dans son contrôle, dans chaque langue livrée. |
| `check compat` | `tools/compat_lint.cjs` | Vérifie les fiches de compatibilité : les addons officiels, ou les fichiers indiqués. |
| `check encoding` | `tools/check_encoding.cjs` | Pas de CJK ni de caractère de remplacement hors languages.json, pas de CRLF là où .gitattributes veut LF. |
| `check dll` | `tools/prebuilt_dll.cjs` | prebuilt/EEM_x64.dll n’est pas plus ancienne que la source de extension/. |
| `check docs` | `tools/docs_check.cjs` | docs/user et docs/dev : deux langues, navigations, liens, vrais fichiers et options, libellés, version. |
| `check theme` | `tools/theme.test.mjs` | theme/tokens.json pilote chaque fichier dérivé ; ni retouche à la main, ni dérive. |
| `check i18n` | `tools/i18n.test.mjs` | Traductions entre elles et face aux appels : pas de clé manquante, pas d’espace réservé perdu. |
| `check bi-env` | `tools/bi_env.test.cjs` | Test unitaire de l’environnement de reconstruction de BetterInstaller (tools/lib/bi_env.cjs). |
| `check markdown` | `tools/markdown.test.mjs` | Le rendu Markdown du site échappe tout ce qu’il produit. |
| `check versions` | `tools/version.test.mjs` | Chaque constante de version générée correspond à version.json. |
| `check versions-selftest` | `tools/version.selftest.cjs` | Casse volontairement la version de config.cpp et prouve que `check versions` passe au rouge. |
| `check rpt` | `tools/rpt_wait.test.mjs` | Auto-test du guetteur de RPT : chaque code de sortie peut être obtenu. |
| `check installer` | `tools/installer_safety.test.cjs` | Ce que les installeurs et l’empaquetage ne doivent jamais faire, sur les vraies fonctions. |
| `check docs-test` | `tools/docs_check.test.cjs` | Auto-test de `check docs` : chaque règle se déclenche sur son cas cassé. |
| `check notes` | `tools/release_notes.test.cjs` | Les notes de chaque version existent dans les deux langues avec les mêmes sections. |
| `check dev` | `tools/dev.test.cjs` | Cette porte d’entrée : chaque outil documenté, README à jour, commandes inconnues refusées. |
| `check security` | `security/gate.test.mjs` | La barrière de sécurité décide correctement (security/gate.mjs). |
| `check semgrep` | `security/semgrep-sqf.test.mjs` | Les règles Semgrep SQF se déclenchent sur le cas fautif et se taisent sur le cas corrigé. |
| `check deps-test` | `security/deps.test.mjs` | Auto-test du vérificateur de dépendances. |
| `check deps` | `security/deps.mjs` | Règle 3 : server-rs et eem-common ne verrouillent aucune crate, l’appli seulement celles permises. |
| `check budget` | `bench/bench.mjs` | Les budgets statiques imposés par la CI (tailles, nombres). |
| `check docs-site` *lent* | `mkdocs` | Le site de doc se construit sans aucun avertissement (`python -m mkdocs build --strict`). |

### `check ci`

`tools/check.bat`. Le contrôle rapide historique (`tools\check.bat`), lancé par .github/workflows/performance.yml. Il commence par le palier rapide des tests protocole (construit server-rs s’il manque, environ 40 s) : plus lent que `dev check`, et il écrit tests/RESULTS.md.

| Argument | Effet |
|---|---|
| `--slow` | ajoute le palier lent des tests protocole (stress, scénarios en taille réelle) |
| `--pentest` | ajoute le pentest actif du protocole (security/pentest.mjs) contre un serveur local |

- Écrit : tests/RESULTS.md, %TEMP%\eem-deps-policy.json
- Il faut : Node.js 22.18+, les dépendances de dev des tests (`cd tests && npm ci`), Windows
- Exemple : `tools\dev.bat check ci --slow` (en direct : `tools\check.bat --slow`)

### `check module`

`tools/module_shape.cjs`. Cherche dans tests/lib les `import x from` et `export const`, que le retrait des types de Node ne sait pas exécuter. À lancer après avoir touché un module .ts.

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check module` (en direct : `node tools/module_shape.cjs`)

### `check types`

`tests/node_modules/typescript/bin/tsc`. Identique à `cd tests && ./node_modules/.bin/tsc --noEmit -p tsconfig.json`. Demande les dépendances de dev de tests/.

- Il faut : Node.js 22.18+, les dépendances de dev des tests (`cd tests && npm ci`)
- Exemple : `tools\dev.bat check types` (en direct : `node tests/node_modules/typescript/bin/tsc --noEmit -p tests/tsconfig.json`)

### `check sqf`

`tools/sqf_lint.cjs`. Parcourt addon/ et addons/. Une instruction mal formée empêche tout un fichier de fonctions de compiler, et le moteur ne le dit qu’au chargement du mod (AGENTS.md 4.7). Ce n’est pas un analyseur complet.

| Argument | Effet |
|---|---|
| `--selftest` | prouve que les règles se déclenchent sur des exemples cassés |

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check sqf` (en direct : `node tools/sqf_lint.cjs`)

### `check config`

`tools/config_lint.cjs`. Le moteur signale une erreur de config par un chemin d’imbrication loin de la vraie ligne, et refuse tout l’addon (AGENTS.md 4.10, 4.19). À lancer après que `gen dock` a réécrit config.cpp.

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check config` (en direct : `node tools/config_lint.cjs`)

### `check kinds`

`tools/check_protocol_kinds.cjs`. Compare les envois et gestionnaires SQF avec CLIENT_KINDS et les envois de server-rs/src.

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check kinds` (en direct : `node tools/check_protocol_kinds.cjs`)

### `check dialog`

`tools/check_dialog.cjs`. Protège contre un bouton qui s’affiche et ne fait rien (AGENTS.md 4.14). Lit le config.cpp généré et le SQF du panneau.

| Argument | Effet |
|---|---|
| `--selftest` | modifie les sources en mémoire et prouve que chaque contrôle échoue |

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check dialog` (en direct : `node tools/check_dialog.cjs`)

### `check idc`

`tools/check_idc.cjs`. Un idc en double est ambigu pour le moteur : displayCtrl renvoie l’un des deux. Les idc du panneau sont vérifiés par `check dialog`.

| Argument | Effet |
|---|---|
| `--selftest` | prouve qu’un doublon est signalé |

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check idc` (en direct : `node tools/check_idc.cjs`)

### `check geometry`

`tools/dock_geometry.cjs`. Estimation prudente de la largeur de chaque libellé, littéral ou traduit, face à son contrôle ; vérifie aussi ses propres cas négatifs.

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check geometry` (en direct : `node tools/dock_geometry.cjs`)

### `check compat`

`tools/compat_lint.cjs`. Sans argument : chaque addon de addons/. Avec des fichiers : les classes CfgEEMCompat de la config d’un auteur de mod, ou un addon.json / dossier d’addon. Code 1 à la moindre erreur.

| Argument | Effet |
|---|---|
| `&lt;file.hpp\|config.cpp\|addon.json\|folder> ...` | ne vérifie que ceux-là |

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check compat addons/cba` (en direct : `node tools/compat_lint.cjs addons/cba`)

### `check encoding`

`tools/check_encoding.cjs`. Parcourt tout le dépôt (sorties de build ignorées).

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check encoding` (en direct : `node tools/check_encoding.cjs`)

### `check dll`

`tools/prebuilt_dll.cjs`. La seule DLL du dépôt porte un tampon (empreinte de la source et de la DLL). Une source modifiée sans recompilation échoue ici. Après `build dll`, lancez-le avec --update.

| Argument | Effet |
|---|---|
| `--update` | copie build/dll/EEM_x64.dll dans prebuilt/ et réécrit le tampon |
| `--selftest` | prouve que le contrôle peut échouer (source changée, DLL remplacée) |

- Écrit : avec --update : prebuilt/EEM_x64.dll et prebuilt/EEM_x64.dll.json
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check dll --update` (en direct : `node tools/prebuilt_dll.cjs --update`)

### `check docs`

`tools/docs_check.cjs`. Échoue quand la doc prend du retard : page dans une seule langue, lien ou ancre morts, code qui nomme un fichier absent ou une option introuvable, **gras** qui n’est pas un libellé. tools/README*.md ne sont pas dans son périmètre.

| Argument | Effet |
|---|---|
| `--root DIR` | vérifie un autre arbre (l’auto-test s’en sert) |

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check docs` (en direct : `node tools/docs_check.cjs`)

### `check theme`

`tools/theme.test.mjs`. Lance vraiment `gen theme` et remet les copies commitées en sortie.

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check theme` (en direct : `node tools/theme.test.mjs`)

### `check i18n`

`tools/i18n.test.mjs`. Lance gen_i18n dans l’arbre réel (sorties sauvegardées puis remises) et un cas de troisième langue dans une copie temporaire.

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check i18n` (en direct : `node tools/i18n.test.mjs`)

### `check bi-env`

`tools/bi_env.test.cjs`. Réglages cargo économes en mémoire, choix de la chaîne, conseil en cas de mémoire épuisée.

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check bi-env` (en direct : `node tools/bi_env.test.cjs`)

### `check markdown`

`tools/markdown.test.mjs`. Fige tools/lib/markdown.mjs, surtout son échappement (une propriété de sécurité).

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check markdown` (en direct : `node --test tools/markdown.test.mjs`)

### `check versions`

`tools/version.test.mjs`. Et aucun autre fichier ne déclare sa propre version en dur.

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check versions` (en direct : `node --test tools/version.test.mjs`)

### `check versions-selftest`

`tools/version.selftest.cjs`. Remet le fichier ensuite ; si la remise échoue, git status montre versionStr = "0.0.0-stale".

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check versions-selftest` (en direct : `node tools/version.selftest.cjs`)

### `check rpt`

`tools/rpt_wait.test.mjs`. Lance tools/rpt_wait.cjs avec --no-launch sur des RPT fabriqués. Ne démarre rien.

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check rpt` (en direct : `node tools/rpt_wait.test.mjs`)

### `check installer`

`tools/installer_safety.test.cjs`. Les clés et symboles de débogage ne partent jamais (ship_filter), une lecture du registre ratée n’est jamais lue comme « pas installé » (verify_dist), le désinstalleur NSIS supprime par nom et jamais à travers un lien (nsis_filelist). Ne lance aucun installeur.

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check installer` (en direct : `node tools/installer_safety.test.cjs`)

### `check docs-test`

`tools/docs_check.test.cjs`. Construit des arbres de test dans le dossier temporaire.

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check docs-test` (en direct : `node tools/docs_check.test.cjs`)

### `check notes`

`tools/release_notes.test.cjs`. Vérifie aussi que la version de version.json a ses notes (AGENTS.md 8) et le classement par mots-clés du squelette.

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check notes` (en direct : `node tools/release_notes.test.cjs`)

### `check dev`

`tools/dev.test.cjs`. Échoue quand un outil arrive dans tools/ sans ligne ici (ou dans NOT_A_COMMAND), quand une option documentée n’existe pas dans son outil, ou quand tools/README*.md diffèrent de la table.

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check dev` (en direct : `node tools/dev.test.cjs`)

### `check security`

`security/gate.test.mjs`. AGENTS.md 10 : la décision de la barrière est du code, versionné et testé.

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check security` (en direct : `node security/gate.test.mjs`)

### `check semgrep`

`security/semgrep-sqf.test.mjs`. Règles textuelles aux angles morts connus ; ceci prouve les deux sens.

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check semgrep` (en direct : `node security/semgrep-sqf.test.mjs`)

### `check deps-test`

`security/deps.test.mjs`. La règle 3 d’AGENTS.md, prouvée dans les deux sens.

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check deps-test` (en direct : `node security/deps.test.mjs`)

### `check deps`

`security/deps.mjs`. Lit les manifestes et verrous Cargo. dev écrit son rapport dans le dossier temporaire, comme check.bat.

- Écrit : %TEMP%\eem-deps-policy.json
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check deps` (en direct : `node security/deps.mjs --out %TEMP%/eem-deps-policy.json`)

### `check budget`

`bench/bench.mjs`. `node bench/bench.mjs budget`. Les autres modes du banc (timing, load, scenarios) se lancent à la main.

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat check budget` (en direct : `node bench/bench.mjs budget`)

### `check docs-site`

`mkdocs`. Écrit site/docs/ (ignoré par git). Seulement dans `dev check --all`.

- Écrit : site/docs/
- Il faut : Python 3, MkDocs (`pip install -r requirements-docs.txt`)
- Exemple : `tools\dev.bat check docs-site` (en direct : `python -m mkdocs build --strict`)

## Générateurs (`gen`)

Réécrivent les fichiers commités qui viennent d’une source (bloc d’interface, traductions, thème, versions...).

`tools\dev.bat gen` lance tous les générateurs marqués *gen* ; `tools\dev.bat gen --check` lance la forme `--check` de chacun (ceux qui n’en ont pas sont sautés, `check theme` couvre `gen theme`).

| Commande | Outil | Ce qu’il fait |
|---|---|---|
| `gen theme` *gen* | `tools/gen_theme.cjs` | Jetons du thème vers SQF, Rust et CSS. |
| `gen i18n` *gen, --check* | `tools/gen_i18n.cjs` | Tables de traduction pour le jeu, l’appli et la console. |
| `gen dock` *gen, --check* | `tools/gen_dock.cjs` | Le bloc d’interface Eden de config.cpp, la stringtable et les tables de mise en page. |
| `gen console` *gen, --check* | `tools/gen_console.cjs` | Replie console/ en une seule page servie par le serveur. |
| `gen compat` *gen, --check* | `tools/gen_compat.cjs` | Addons officiels : liste des fonctions relues, index des addons, dossiers PBO préparés. |
| `gen codekeys` *gen, --check* | `tools/gen_codekeys.cjs` | Les cas de la barrière de code de tests/fixtures/code_keys.json en table SQF. |
| `gen app-docs` *gen, --check* | `tools/gen_app_docs.cjs` | Les guides que l’appli EEM embarque, d’après la navigation de mkdocs.yml. |
| `gen version` *gen, --check* | `tools/gen_version.cjs` | Les numéros de version.json dans chaque copie (config.cpp, server-rs, libellé i18n). |
| `gen assets` *gen, --check* | `tools/sync_assets.cjs` | Copie les fichiers de marque de assets/ là où le site les lit. |
| `gen cf-pin` *gen, --check* | `tools/gen_cf_pin.cjs` | L’empreinte de cloudflared compilée dans l’extension. |
| `gen site-tech` | `tools/gen_site_tech.cjs` | La page « Comment ça marche » du site, depuis sa table EN/FR. |

### `gen theme`

`tools/gen_theme.cjs`. theme/tokens.json est la seule source des couleurs et tailles. Pas de mode --check : `check theme` régénère et compare. À lancer après avoir modifié les jetons, puis `gen console`.

- Écrit : addon/functions/fn_themeColor.sqf, app-native/src/gen/theme.rs, console/theme.css
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat gen theme` (en direct : `node tools/gen_theme.cjs`)

### `gen i18n`

`tools/gen_i18n.cjs`. À partir de i18n/ (strings.json et i18n/&lt;code>.json). À lancer après tout changement de texte. addon/stringtable.xml vient de `gen dock`.

| Argument | Effet |
|---|---|
| `--check` | n’écrit rien ; code 1 si une sortie commitée diffère |
| `--no-geometry` | saute le contrôle de longueur des libellés du panneau |

| Variable | Effet |
|---|---|
| `EEM_I18N_DRAFT` | `1` livre aussi les langues sous le seuil de complétude (pour un traducteur qui teste un brouillon) |

- Écrit : addon/functions/fn_tr.sqf, fn_langList.sqf, app-native/src/gen/i18n.rs, console/i18n.js
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat gen i18n --check` (en direct : `node tools/gen_i18n.cjs --check`)

### `gen dock`

`tools/gen_dock.cjs`. Le panneau, la barre d’outils, le menu et les fenêtres sont des tables dans ce fichier ; ne retouchez jamais le bloc généré. Ensuite `check config`, `check dialog`, `check geometry`.

| Argument | Effet |
|---|---|
| `--check` | échoue si une sortie n’est pas à jour |

| Variable | Effet |
|---|---|
| `EEM_DOCK_WHY` | une largeur en unités de grille : affiche chaque libellé qui demande plus |

- Écrit : addon/config.cpp (blocs UI et CfgMods), addon/stringtable.xml, addon/functions/fn_uiStrings.sqf, fn_dockGeom.sqf, tools/mod.cpp, addon/data/license.txt
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat gen dock --check` (en direct : `node tools/gen_dock.cjs --check`)

### `gen console`

`tools/gen_console.cjs`. Style et script en ligne autorisés par empreinte. À lancer après que `gen i18n` ou `gen theme` a touché console/.

| Argument | Effet |
|---|---|
| `--check` | n’écrit rien ; code 1 si la page est périmée |

- Écrit : server-rs/src/console_assets.rs
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat gen console` (en direct : `node tools/gen_console.cjs`)

### `gen compat`

`tools/gen_compat.cjs`. Lit addons/&lt;id>/addon.json et sheet.hpp. tools/pack_pbo.py lance la forme --stage à chaque build.

| Argument | Effet |
|---|---|
| `--check` | n’écrit rien ; échoue sur une erreur d’addon ou une sortie commitée périmée |
| `--stage DIR` | écrit aussi un dossier eem_addon_&lt;id>/ par addon dans DIR |

- Écrit : addon/functions/fn_compatReviewed.sqf, site/data/addons.json, build/addons-index.json, build/compat-index.json
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat gen compat` (en direct : `node tools/gen_compat.cjs`)

### `gen codekeys`

`tools/gen_codekeys.cjs`. Le jeu ne sait pas lire le JSON ; l’autotest AT395 passe chaque ligne. Modifiez le JSON, jamais le SQF.

| Argument | Effet |
|---|---|
| `--check` | n’écrit rien ; échoue si le SQF diffère |

- Écrit : addon/functions/at/fn_atCodeKeyCases.sqf
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat gen codekeys` (en direct : `node tools/gen_codekeys.cjs`)

### `gen app-docs`

`tools/gen_app_docs.cjs`. À lancer après avoir ajouté, déplacé ou renommé une page docs/user.

| Argument | Effet |
|---|---|
| `--check` | code 1 si le fichier ne correspond pas à mkdocs.yml et docs/user |

- Écrit : app-native/src/gen/docs.rs
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat gen app-docs` (en direct : `node tools/gen_app_docs.cjs`)

### `gen version`

`tools/gen_version.cjs`. Changer de version, c’est une ligne dans version.json, puis ceci (`release build --version x.y.z` fait les deux). Refuse de deviner si un motif manque.

| Argument | Effet |
|---|---|
| `--check` | n’écrit rien ; nomme chaque copie en retard sur version.json |

- Écrit : addon/config.cpp, server-rs (constantes, Cargo.toml, Cargo.lock), libellé i18n tools.addon, puis les sorties de gen_i18n
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat gen version` (en direct : `node tools/gen_version.cjs`)

### `gen assets`

`tools/sync_assets.cjs`. Copies simples seulement (marque du site, image sociale). Modifiez le fichier de assets/, jamais la copie.

| Argument | Effet |
|---|---|
| `--check` | n’écrit rien ; code 1 si une copie manque ou diffère |
| `--list` | affiche les paires source/copie |

- Écrit : site/img/eem-mark.svg, site/img/og-eem.png
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat gen assets` (en direct : `node tools/sync_assets.cjs`)

### `gen cf-pin`

`tools/gen_cf_pin.cjs`. À partir de installer/bi/setup/cloudflared.json. Après un changement d’empreinte : ceci, puis `build dll` et `check dll --update`.

| Argument | Effet |
|---|---|
| `--check` | code 1 si l’en-tête ne correspond pas au fichier d’empreinte |

- Écrit : extension/cloudflared_pin.h
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat gen cf-pin` (en direct : `node tools/gen_cf_pin.cjs`)

### `gen site-tech`

`tools/gen_site_tech.cjs`. `site build` le lance aussi. Ses chiffres sont des copies de docs/dev : mettez les deux à jour.

| Variable | Effet |
|---|---|
| `EEM_SITE_DIR` | écrit dans cette copie de site/ à la place |

- Écrit : site/tech.html
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat gen site-tech` (en direct : `node tools/gen_site_tech.cjs`)

## Construire (`build`)

Le mod, la DLL, les programmes Rust, les installeurs, le dossier Workshop.

| Commande | Outil | Ce qu’il fait |
|---|---|---|
| `build mod` | `tools/build.bat` | Construit @EEM et l’installe à côté d’Arma, puis compare les octets construits et installés. |
| `build pbo` | `tools/pack_pbo.py` | Empaquette l’addon en dossier de mod (sans les Arma 3 Tools). |
| `build dll` | `extension/build.bat` | Compile build\dll\EEM_x64.dll avec MSVC. |
| `build rust` | `tools/build_rust.cjs` | Construit les programmes Rust d’une version dans dist/rust/. |
| `build all` | `tools/build_all.cjs` | Chaque livrable dans dist/ : zip portable, NSIS, MSI, BetterInstaller, paquets Linux. |
| `build installer` | `tools/build_installer.cjs` | L’installeur BetterInstaller, dist/EEM-&lt;v>-installer.exe. |
| `build linux-app` | `tools/linux_app.cjs` | Construit l’appli Linux dans Docker, ou l’empaquette avec le serveur et la CLI. |
| `build workshop` | `tools/workshop.cjs` | Assemble les dossiers de mod prêts pour le Workshop. |

### `build mod`

`tools/build.bat`. À lancer avant d’ouvrir le jeu. Régénère thème et traductions, empaquette, installe, et refuse une installation périmée.

| Argument | Effet |
|---|---|
| `--test` | construit et installe aussi @EEM-TEST (autotest armé) |
| `--clean` | supprime build\ d’abord |
| `--run` | puis lance Arma avec @EEM-TEST directement dans Eden |

| Variable | Effet |
|---|---|
| `EEM_ARMA_DIR` | le dossier d’Arma 3 (défaut : la bibliothèque Steam par défaut) |

- Écrit : build\@EEM, build\@EEM-TEST, &lt;Arma>\@EEM, &lt;Arma>\@EEM-TEST
- Il faut : Node.js 22.18+, Python 3, Windows
- Exemple : `tools\dev.bat build mod --test` (en direct : `tools\build.bat --test`)

### `build pbo`

`tools/pack_pbo.py`. Écrit eem.pbo, les addons officiels, la DLL (la plus récente de build/dll et prebuilt/), mod.cpp et ses images, la clé publique ; re-signe si une clé est configurée, sinon affiche UNSIGNED.

| Argument | Effet |
|---|---|
| `[addon_dir] [out_pbo]` | dossier source et PBO de sortie (défaut addon/ -> build/@EEM/addons/eem.pbo) |
| `--force-autotest` | construit @EEM-TEST, autotest armé, non signé |
| `--install` | copie le dossier de mod construit dans le jeu |
| `--unsigned` | ne signe pas, exprès (et le dit) |

| Variable | Effet |
|---|---|
| `EEM_ARMA_DIR` | le dossier du jeu pour --install (défaut : la bibliothèque Steam par défaut) |
| `EEM_SIGN_KEY` | clé privée utilisée pour re-signer (voir `release sign`) |

- Écrit : build/@EEM (ou build/@EEM-TEST) ; avec --install le même dossier sous le jeu
- Il faut : Python 3, Node.js 22.18+
- Exemple : `tools\dev.bat build pbo --force-autotest --install` (en direct : `python tools/pack_pbo.py --force-autotest --install`)

### `build dll`

`extension/build.bat`. Essaie chaque Visual Studio, du plus récent au plus ancien. Ensuite `check dll --update` rafraîchit la copie du dépôt.

- Écrit : build\dll\EEM_x64.dll
- Il faut : les outils C++ de Visual Studio (cl.exe x64), Windows
- Exemple : `tools\dev.bat build dll` (en direct : `extension\build.bat`)

### `build rust`

`tools/build_rust.cjs`. EEM.exe, eem-server.exe, cli/eem.exe pour Windows ; serveur et CLI Linux statiques ; l’appli Linux dans Docker ; aarch64 si cette cible est installée. Code 1 si quelque chose n’a pas été construit.

| Argument | Effet |
|---|---|
| `--out DIR` | au lieu de dist/ |
| `--target-dir DIR` | dossier cible de cargo, chaque crate sous DIR/&lt;crate> |
| `--skip-linux` | pas de binaires Linux |
| `--skip-linux-app` | pas d’appli Linux (demande Docker) |
| `--skip-cargo` | réutilise la dernière sortie de cargo |

| Variable | Effet |
|---|---|
| `CARGO_TARGET_DIR` | comme --target-dir |

- Écrit : dist/rust/windows, dist/rust/linux, dist/rust/linux-arm64
- Il faut : Node.js 22.18+, Rust (cargo, chaîne MSVC), un moteur Docker démarré
- Exemple : `tools\dev.bat build rust --skip-linux` (en direct : `node tools/build_rust.cjs --skip-linux`)

### `build all`

`tools/build_all.cjs`. Prend les programmes dans dist/rust (lancez `build rust` avant). Un outil absent saute sa sortie, le nomme, et sort en 1. `release build` l’appelle.

| Argument | Effet |
|---|---|
| `--no-pack` | ne lance pas pack_pbo.py avant |
| `--skip nsis,msi,bi,linux,linux-app,win,zip` | laisse ces sorties de côté |
| `--out DIR` | au lieu de dist/ |

| Variable | Effet |
|---|---|
| `EEM_TOOLS` | cache des outils de build (défaut ~/.eem-tools) |
| `NSIS_HOME` | dossier qui contient makensis.exe |
| `EEM_MOD_DIR` | le mod construit à empaqueter (défaut build/@EEM) |

- Écrit : dist/ (EEM-&lt;v>.zip, -setup.exe, .msi, -installer.exe, tar.gz Linux, SHA256SUMS)
- Il faut : Node.js 22.18+, Python 3, NSIS 3 (makensis), WiX v4+ (outil dotnet `wix`), Rust (cargo, chaîne MSVC)
- Exemple : `tools\dev.bat build all --skip msi` (en direct : `node tools/build_all.cjs --skip msi`)

### `build installer`

`tools/build_installer.cjs`. Clone et construit BetterInstaller une fois dans le cache d’outils, puis empaquette l’appli préparée. Non signé, exprès. `build all` l’appelle.

| Argument | Effet |
|---|---|
| `--stage DIR` | arbre préparé (défaut dist/.stage), son dossier app/ est le contenu |
| `--out DIR` | au lieu de dist/ |
| `--rebuild-engine` | reconstruit les binaires de BetterInstaller même en cache |

| Variable | Effet |
|---|---|
| `BETTERINSTALLER_HOME` | un dépôt BetterInstaller déjà construit |
| `BPKG` | chemin de bpkg.exe |
| `BETTERINSTALLER_EXE` | chemin de betterinstaller.exe |
| `EEM_BI_FULL_BUILD` | garde les réglages cargo par défaut au lieu des réglages économes |
| `EEM_BI_TOOLCHAIN` | impose une chaîne Rust |
| `EEM_TOOLS` | cache d’outils (défaut ~/.eem-tools) |

- Écrit : dist/EEM-&lt;v>-installer.exe
- Il faut : Node.js 22.18+, git, Rust (cargo, chaîne MSVC)
- Exemple : `tools\dev.bat build installer` (en direct : `node tools/build_installer.cjs`)

### `build linux-app`

`tools/linux_app.cjs`. Construite sous Debian 11 (glibc 2.31) pour tourner sur cette génération et les suivantes. `build rust` et la CI (linux.yml) l’appellent.

| Argument | Effet |
|---|---|
| `build --out DIR` | construit eem-app dans DIR/eem-app |
| `pack --app F --server F --cli F --out DIR` | écrit DIR/eem-app-&lt;v>-linux-x64.tar.gz |

- Écrit : DIR/eem-app, ou DIR/eem-app-&lt;v>-linux-x64.tar.gz
- Il faut : Node.js 22.18+, un moteur Docker démarré
- Exemple : `tools\dev.bat build linux-app build --out dist/rust/linux` (en direct : `node tools/linux_app.cjs build --out dist/rust/linux`)

### `build workshop`

`tools/workshop.cjs`. Le mod plus bin/ (toute l’appli). Refuse un dossier non signé sauf --allow-unsigned. `release build` le lance.

| Argument | Effet |
|---|---|
| `--lean` | seulement build/@EEM-workshop |
| `--full` | seulement build/@EEM-workshop-full |
| `--dist DIR` | où sont les programmes Rust (défaut dist/) |
| `--out DIR` | écrit DIR/@EEM-workshop(-full) à la place |
| `--vdf` | écrit aussi build/workshop_item.vdf pour steamcmd |
| `--allow-unsigned` | construit sans signature valable, marqué bien visiblement : ne jamais l’envoyer |

| Variable | Effet |
|---|---|
| `EEM_SIGN_KEY` | clé privée de signature (voir `release sign`) |
| `EEM_MOD_DIR` | le mod construit (défaut build/@EEM) |

- Écrit : build/@EEM-workshop, build/@EEM-workshop-full, build/workshop_item.vdf
- Il faut : Node.js 22.18+, Arma 3 Tools (DSSignFile, DSCheckSignatures)
- Exemple : `tools\dev.bat build workshop --lean --vdf` (en direct : `node tools/workshop.cjs --lean --vdf`)

## Tests avec le jeu ou un serveur (`test`)

Suite protocole, autotest Arma, tests à deux instances et en direct.

| Commande | Outil | Ce qu’il fait |
|---|---|---|
| `test protocol` | `tests/run.ts` | Les suites protocole et serveur contre le serveur Rust. |
| `test game` | `tools/test_game.bat` | Construit @EEM-TEST, lance Arma dans Eden, attend le verdict de l’autotest. |
| `test rpt` | `tools/rpt_wait.cjs` | Lance Arma (ou pas) et suit le RPT le plus récent jusqu’au DONE de l’autotest. |
| `test duo` | `tools/test_duo.cjs` | Deux vrais Arma sur un PC : A héberge, B rejoint, un scénario scripté, un verdict. |
| `test live` | `tools/test_live.cjs` | Le vrai jeu face à un second éditeur scripté (FakePeer) ; vous vérifiez à l’œil. |

### `test protocol`

`tests/run.ts`. Construit server-rs s’il manque. Un passage complet non filtré écrit tests/RESULTS.md.

| Argument | Effet |
|---|---|
| `--slow` | ajoute le palier lent |
| `--all` | tous les paliers |
| `--only=a,b / --skip=a,b` | filtre les suites par nom |
| `--jobs=N` | nombre de travailleurs en parallèle |
| `--list` | liste les suites |
| `--verbose` | plus de sortie |
| `--json=FILE` | résultats en JSON |
| `--results=FILE` | écrit le tableau de résultats là au lieu de tests/RESULTS.md |

- Écrit : tests/RESULTS.md (passage complet)
- Il faut : Node.js 22.18+, Rust (cargo, chaîne MSVC)
- Exemple : `tools\dev.bat test protocol --only=lobby` (en direct : `node tests/run.ts --only=lobby`)

### `test game`

`tools/test_game.bat`. La preuve côté moteur (AGENTS.md 5) : une ligne DONE, aucune erreur de script. Arma ne doit pas déjà tourner ; la fenêtre doit garder le focus.

| Argument | Effet |
|---|---|
| `--no-build` | réutilise ce qui est installé |
| `--timeout S` | secondes d’attente du DONE (défaut 900) |
| `--isolate` | profil et RPT à part |
| `--keep-open` | laisse Arma ouvert |
| `--verbose` | affiche les lignes [EEM-AT] |
| `--dry-run` | affiche ce qui serait lancé, ne lance rien |

| Variable | Effet |
|---|---|
| `EEM_ARMA_DIR` | le dossier d’Arma 3 |

- Il faut : Node.js 22.18+, Python 3, Arma 3, Windows
- Exemple : `tools\dev.bat test game --no-build --timeout 600` (en direct : `tools\test_game.bat --no-build --timeout 600`)

### `test rpt`

`tools/rpt_wait.cjs`. `test game` s’en sert. Code 0 réussi, 1 échec ou erreurs moteur, 2 délai, 3 Arma fermé trop tôt, 4 usage.

| Argument | Effet |
|---|---|
| `--exe PATH` | exécutable d’Arma à lancer |
| `--mod NAME` | dossier de mod pour -mod= (défaut @EEM-TEST) |
| `--arg FLAG` | argument de lancement en plus, répétable |
| `--rpt-dir DIR` | où sont les RPT (défaut %LOCALAPPDATA%\Arma 3) |
| `--profiles DIR` | isole le passage avec -profiles= |
| `--timeout S` | abandonne après S secondes (défaut 900) |
| `--no-launch` | attend un passage lancé par vous |
| `--keep-open` | laisse le jeu ouvert |
| `--dry-run` | affiche seulement la ligne de commande |
| `--allow-errors` | n’échoue pas sur les erreurs de script du RPT |
| `--verbose` | affiche les lignes [EEM-AT] |

| Variable | Effet |
|---|---|
| `LOCALAPPDATA` | base du dossier RPT par défaut |

- Il faut : Node.js 22.18+, Arma 3
- Exemple : `tools\dev.bat test rpt --no-launch --mod @EEM-TEST` (en direct : `node tools/rpt_wait.cjs --no-launch --mod @EEM-TEST`)

### `test duo`

`tools/test_duo.cjs`. Ne construit pas : lancez `build mod` avant (utilise @EEM). Un serveur jetable, deux profils, les deux RPT lus. Code 0 OK, 1 un contrôle a échoué, 4 environnement.

| Argument | Effet |
|---|---|
| `--dry-run` | sans Arma : deux SimEden jouent A et B |
| `--manual` | serveur et intentions seulement, vous lancez les deux Arma |
| `--port N` | port du serveur (défaut un port libre ; 8181 refusé) |
| `--timeout S` | défaut 300 |
| `--arma-dir D` | dossier d’Arma |
| `--intent-dir D` | défaut %LOCALAPPDATA%\EEM\intents |
| `--keep-open` | laisse les deux Arma ouverts |
| `--keep-logs` | garde le dossier jetable |
| `--no-pos` | ne range pas les deux fenêtres côte à côte |

| Variable | Effet |
|---|---|
| `EEM_ARMA_DIR` | dossier d’Arma (comme --arma-dir) |
| `EEM_SERVER_BIN` | binaire du serveur (défaut server-rs/target/release/eem-server) |

- Écrit : %LOCALAPPDATA%\EEM\intents, %LOCALAPPDATA%\EEM\duo-profiles, un dossier jetable
- Il faut : Node.js 22.18+, Rust (cargo, chaîne MSVC), Arma 3
- Exemple : `tools\dev.bat test duo --dry-run` (en direct : `node tools/test_duo.cjs --dry-run`)

### `test live`

`tools/test_live.cjs`. Ne construit pas (utilise @EEM). Affiche ce que vous devez voir. La CI (e2e.yml) le lance avec --dry-run.

| Argument | Effet |
|---|---|
| `--dry-run` | sans Arma : un SimEden le remplace |
| `--port N` | défaut 8090 (8181 refusé) |
| `--session ID` | rejoint cette session au lieu d’attendre un salon public |
| `--arma-dir D` | dossier d’Arma |
| `--duration S` | arrête après S secondes |
| `--step MS` | pas de FakePeer (défaut 1500) |
| `--no-arma` | serveur et pair seulement |

| Variable | Effet |
|---|---|
| `EEM_ARMA_DIR` | dossier d’Arma |
| `EEM_SERVER_BIN` | binaire du serveur |

- Il faut : Node.js 22.18+, Rust (cargo, chaîne MSVC), Arma 3
- Exemple : `tools\dev.bat test live --dry-run` (en direct : `node tools/test_live.cjs --dry-run`)

## Version publiée (`release`)

Notes, construction complète de la version, vérification, signature, images.

| Commande | Outil | Ce qu’il fait |
|---|---|---|
| `release notes` | `tools/new_release_notes.cjs` | Squelette de docs/releases/v&lt;version>.md et .fr.md depuis le journal git. |
| `release build` | `tools/build_release.cjs` | Toute la version : DLL, PBO, Rust, installeurs, Workshop, journal, un dossier et un zip, vérifiés. |
| `release assemble` | `tools/release_all.cjs` | Un dossier de version documenté et un zip à partir de ce que `build all` a mis dans dist/. |
| `release verify` | `tools/verify_release.cjs` | Vérifie dist/EEM-&lt;v>-all.zip : doc, structure, secrets, sommes, icônes ; l’installe au besoin. |
| `release tester` | `tools/release.cjs` | Le zip portable pour testeurs, dist/EEM-&lt;v>.zip (ce que construit la CI). |
| `release tester-verify` | `tools/release_verify.cjs` | Vérifie le zip des testeurs : contenu, sommes, version, lance son serveur et sa CLI. |
| `release dist-verify` | `tools/verify_dist.cjs` | Lance ce que `build all` a construit : serveur, installation NSIS silencieuse, image MSI, Linux sous WSL. |
| `release gate` | `tools/release.bat` | Barrière avant version : contrôles, budgets, fichiers générés à jour, arbre propre, recherche de secrets, deux PBO, manifeste. |
| `release manifest` | `tools/make_manifest.mjs` | dist/MANIFEST.txt : versions et SHA-256 des deux PBO et des fichiers générés. |
| `release sign` | `tools/sign_pbo.cjs` | Signe et vérifie les PBO avec la clé du propriétaire (Arma 3 Tools). |
| `release images` | `tools/release_images.cjs` | Toutes les images d’une version dans un dossier : bannières, bannières d’hiver, affiche, captures. |

### `release notes`

`tools/new_release_notes.cjs`. Un point de départ : un humain réécrit chaque ligne pour un utilisateur, et le fichier français. Refuse d’écraser sans --force.

| Argument | Effet |
|---|---|
| `&lt;version>` | x.y.z |
| `--since REF` | début du journal (défaut l’étiquette de la version précédente, sinon la dernière) |
| `--date YYYY-MM-DD` | défaut aujourd’hui |
| `--force` | écrase les notes existantes |
| `--index` | régénère seulement CHANGELOG.md |

- Écrit : docs/releases/v&lt;version>.md, .fr.md, ou CHANGELOG.md
- Il faut : Node.js 22.18+, git
- Exemple : `tools\dev.bat release notes 0.7.1` (en direct : `node tools/new_release_notes.cjs 0.7.1`)

### `release build`

`tools/build_release.cjs`. `tools\build_release.bat` l’enveloppe. Rien n’est signé, commité, étiqueté ni publié. Chaque --skip-&lt;étape> ci-dessous saute une étape.

| Argument | Effet |
|---|---|
| `--version x.y.z` | change d’abord version.json et les constantes |
| `--fast` | garde dist/ et build/, assemble et vérifie seulement |
| `--skip-dll` | garde build/dll/EEM_x64.dll (pas de recompilation MSVC) |
| `--skip-pack` | garde build/@EEM (pas de pack_pbo.py) |
| `--skip-rust` | garde dist/rust (pas de build cargo) |
| `--skip-build` | ne lance pas build_all.cjs (garde les installeurs de dist/) |
| `--skip-workshop` | n’assemble pas les dossiers Workshop |
| `--skip-verify` | ne lance pas verify_release.cjs |
| `--skip-nsis / --skip-msi / --skip-bi` | laisse de côté l’installeur NSIS, le MSI, l’installeur BetterInstaller |
| `--skip-installers` | comme --skip-nsis --skip-msi --skip-bi |
| `--skip-linux` | ni binaires ni paquets Linux |
| `--skip-linux-app` | laisse l’appli Linux de côté (construite dans Docker ; sans Docker la construction s’arrête dessus sinon) |
| `--skip-win` | pas d’exécutables Windows séparés dans dist/ |
| `--skip-zip` | pas de zip portable (la vérification saute aussi cette partie) |
| `--target-dir DIR` | dossier cible de cargo pour build_rust |
| `--no-wsl` | vérifie sans la partie WSL |
| `--no-bi` | vérifie sans l’installation silencieuse BetterInstaller (elle écrit une vraie entrée HKCU) |
| `--no-sign` | l’étape Workshop garde la signature de pack_pbo |
| `--allow-unsigned` | construit les dossiers Workshop sans signature valable : ne jamais les envoyer |
| `--no-fetch` | pas de `git fetch --tags` pour le journal |
| `--out DIR` | tout dans DIR (un passage d’essai qui laisse le dépôt tranquille) |
| `--open` | ouvre le dossier de sortie à la fin |
| `--allow-missing-notes` | avertit au lieu d’échouer si les notes de version manquent |
| `--no-color` | texte brut |

| Variable | Effet |
|---|---|
| `NO_COLOR` | texte brut |
| `FORCE_COLOR` | couleurs même hors terminal (le .bat le règle) |
| `BPKG` | voir `build installer` |

- Écrit : dist/release/EEM-&lt;v>/, dist/EEM-&lt;v>-all.zip (+ .sha256), build/@EEM-workshop
- Il faut : Node.js 22.18+, Python 3, les outils C++ de Visual Studio (cl.exe x64), Rust (cargo, chaîne MSVC), NSIS 3 (makensis), WiX v4+ (outil dotnet `wix`), un moteur Docker démarré, WSL, Arma 3 Tools (DSSignFile, DSCheckSignatures), git
- Exemple : `tools\dev.bat release build --version 0.7.1 --skip-linux-app` (en direct : `node tools/build_release.cjs --version 0.7.1 --skip-linux-app`)

### `release assemble`

`tools/release_all.cjs`. `release build` l’appelle, puis `release verify`. Corrige les fins de ligne des textes de installer/kit.

| Argument | Effet |
|---|---|
| `--dist DIR` | défaut dist/ |
| `--workshop DIR` | où est @EEM-workshop (défaut build/) |

- Écrit : dist/release/EEM-&lt;v>/, dist/EEM-&lt;v>-all.zip, .sha256
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat release assemble` (en direct : `node tools/release_all.cjs`)

### `release verify`

`tools/verify_release.cjs`. Vérifie aussi dist/EEM-&lt;v>.zip comme le lit la mise à jour de l’appli. N’installe que dans des dossiers temporaires avec un faux Arma.

| Argument | Effet |
|---|---|
| `--install` | lance install.bat / uninstall.bat et l’installeur BetterInstaller vers des dossiers temporaires |
| `--no-bi` | laisse de côté l’installation BetterInstaller |
| `--wsl` | installe et lance le serveur Linux sous WSL |
| `--no-portable` | saute la partie zip portable |
| `--dist DIR` | défaut dist/ |

- Il faut : Node.js 22.18+, Windows, WSL
- Exemple : `tools\dev.bat release verify --install --no-bi` (en direct : `node tools/verify_release.cjs --install --no-bi`)

### `release tester`

`tools/release.cjs`. Utilisé par .github/workflows/release.yml et par `build all` ; c’est aussi ce qu’installe la mise à jour de l’appli. Demande dist/rust/windows. À vérifier avec `release tester-verify`.

| Argument | Effet |
|---|---|
| `--no-pack` | ne lance pas pack_pbo.py avant |
| `--out DIR` | au lieu de dist/ |

| Variable | Effet |
|---|---|
| `EEM_MOD_DIR` | le mod construit (défaut build/@EEM) |

- Écrit : dist/EEM-&lt;v>/, dist/EEM-&lt;v>.zip
- Il faut : Node.js 22.18+, Python 3
- Exemple : `tools\dev.bat release tester` (en direct : `node tools/release.cjs`)

### `release tester-verify`

`tools/release_verify.cjs`. Tourne en CI juste après `release tester`. EEM_HOME pointe vers un dossier temporaire : votre jeton n’est pas touché.

| Argument | Effet |
|---|---|
| `[zip]` | défaut dist/EEM-&lt;version>.zip |

- Il faut : Node.js 22.18+, Windows
- Exemple : `tools\dev.bat release tester-verify` (en direct : `node tools/release_verify.cjs`)

### `release dist-verify`

`tools/verify_dist.cjs`. Ne touche jamais au vrai dossier d’Arma ni à Program Files (faux dossier Arma, RunAsInvoker).

| Argument | Effet |
|---|---|
| `--wsl` | aussi le serveur Linux et le tar.gz sous WSL |
| `--dist DIR` | défaut dist/ |

- Il faut : Node.js 22.18+, Windows
- Exemple : `tools\dev.bat release dist-verify` (en direct : `node tools/verify_dist.cjs`)

### `release gate`

`tools/release.bat`. Refuse de produire un arbre depuis un état qui ne doit pas partir. Ne signe rien, ne commite rien. Installe les deux variantes du PBO dans le jeu.

| Argument | Effet |
|---|---|
| `--dry-run` | contrôles seulement, ne construit rien |

- Écrit : build/@EEM, build/@EEM-TEST (installés), dist/MANIFEST.txt
- Il faut : Node.js 22.18+, Python 3, git, Windows
- Exemple : `tools\dev.bat release gate --dry-run` (en direct : `tools\release.bat --dry-run`)

### `release manifest`

`tools/make_manifest.mjs`. La dernière étape de `release gate`. Code 1 si un artefact manque.

- Écrit : dist/MANIFEST.txt
- Il faut : Node.js 22.18+, git
- Exemple : `tools\dev.bat release manifest` (en direct : `node tools/make_manifest.mjs`)

### `release sign`

`tools/sign_pbo.cjs`. Ne lit jamais de clé dans le dépôt et n’en affiche jamais (seulement le nom du fichier). pack_pbo.py le lance avec --after-pack.

| Argument | Effet |
|---|---|
| `[modDir]` | défaut build/@EEM |
| `--check` | vérifie seulement : code 1 si signature absente, périmée ou fausse |
| `--after-pack` | signe si une clé est configurée, sinon avertit seulement |

| Variable | Effet |
|---|---|
| `EEM_SIGN_KEY` | chemin complet de &lt;nom>.biprivatekey (sinon tools/signing.local.json, sinon %LOCALAPPDATA%\EEM\signing.json) |
| `EEM_DSSIGN_DIR` | dossier qui contient DSSignFile.exe |
| `EEM_DSSIGN_NO_REG` | ne cherche pas les Arma 3 Tools dans le registre |

- Écrit : &lt;modDir>/addons/*.bisign, &lt;modDir>/keys/&lt;nom>.bikey
- Il faut : Node.js 22.18+, Arma 3 Tools (DSSignFile, DSCheckSignatures)
- Exemple : `tools\dev.bat release sign --check` (en direct : `node tools/sign_pbo.cjs --check`)

### `release images`

`tools/release_images.cjs`. Les bannières sont dessinées par `art poster` avec le numéro pris dans version.json ; les captures sont copiées telles quelles (lancez `shots all` après un changement de version).

| Argument | Effet |
|---|---|
| `--version X.Y.Z` | défaut la version addon de version.json (les bannières montrent X.Y) |
| `--out DIR` | défaut dist/images-&lt;version>/ |
| `--no-render` | garde ce que build/poster contient déjà |
| `--no-early-access` | bannières sans la mention Early Access |

- Écrit : dist/images-&lt;version>/ (1-release ... 5-eden-panel, README.md), build/poster/
- Il faut : Node.js 22.18+, Python 3, Pillow (`pip install pillow`), Microsoft Edge (sans fenêtre)
- Exemple : `tools\dev.bat release images --no-early-access` (en direct : `node tools/release_images.cjs --no-early-access`)

## Traductions (`i18n`)

Démarrer une langue, voir son état, produire la feuille des traducteurs.

| Commande | Outil | Ce qu’il fait |
|---|---|---|
| `i18n new` | `tools/i18n_new.cjs` | Crée ou rafraîchit i18n/&lt;code>.json avec chaque clé anglaise. |
| `i18n status` | `tools/i18n_check.cjs` | L’état de chaque traduction : pourcentage, livrée ou non, clés manquantes, erreurs. |
| `i18n sheet` | `tools/i18n_sheet.cjs` | La feuille des traducteurs (.xlsx et .csv) depuis les données i18n. |
| `i18n migrate` | `tools/i18n_migrate.cjs` | Passe i18n/strings.json à un fichier par langue (une opération unique, pas encore faite). |

### `i18n new`

`tools/i18n_new.cjs`. Les clés non traduites contiennent ["English"], que chaque générateur traite comme manquantes. Relancez-le quand l’anglais change. Le code doit d’abord avoir sa ligne dans i18n/languages.json.

| Argument | Effet |
|---|---|
| `&lt;code>` | 2 ou 3 lettres minuscules |
| `--pseudo` | une pseudo-langue pour les tests de mise en page (à écrire hors de i18n/) |
| `--out FILE` | écrit là au lieu de i18n/&lt;code>.json |

- Écrit : i18n/&lt;code>.json
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat i18n new de` (en direct : `node tools/i18n_new.cjs de`)

### `i18n status`

`tools/i18n_check.cjs`. Les clés manquantes seules ne sont pas une erreur (l’anglais s’affiche) ; les clés inconnues, les espaces réservés incohérents et les libellés trop longs pour le panneau le sont.

| Argument | Effet |
|---|---|
| `[code]` | seulement cette langue |
| `--all` | liste chaque clé manquante, pas seulement les 10 premières |

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat i18n status de --all` (en direct : `node tools/i18n_check.cjs de --all`)

### `i18n sheet`

`tools/i18n_sheet.cjs`. Reconstruite de zéro à chaque fois. `tools\i18n_sheet.bat` fait pareil et ouvre le dossier ; la construction de la doc la publie.

| Argument | Effet |
|---|---|
| `--out DIR` | défaut build/i18n |

- Écrit : build/i18n/EEM-translations.xlsx, .csv
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat i18n sheet` (en direct : `node tools/i18n_sheet.cjs`)

### `i18n migrate`

`tools/i18n_migrate.cjs`. Rapporte seulement sans --write. Refuse tant que strings.json a des modifications non commitées ou qu’un autre fichier le lit directement. Ensuite `gen i18n` et `gen dock --check` ne doivent rien changer.

| Argument | Effet |
|---|---|
| `--write` | écrit les fichiers i18n/&lt;code>.json et supprime strings.json |

- Écrit : avec --write : i18n/en.json, i18n/fr.json... ; supprime i18n/strings.json
- Il faut : Node.js 22.18+, git
- Exemple : `tools\dev.bat i18n migrate` (en direct : `node tools/i18n_migrate.cjs`)

## Site et documentation (`site`)

La doc MkDocs, les pages du site autour, la vérification dans un navigateur.

| Commande | Outil | Ce qu’il fait |
|---|---|---|
| `site docs` | `mkdocs` | Construit le site de doc dans site/docs/ (aucun avertissement permis). |
| `site build` | `tools/build_site_docs.cjs` | Les pages du site autour de la doc : versions, crédits, technique, redirections, 404, SEO, plan. |
| `site check` | `tools/site_check.mjs` | Vérification du site entier dans un navigateur, sur une copie temporaire. |

### `site docs`

`mkdocs`. `python -m mkdocs build --strict`. Les arguments en plus vont à mkdocs.

- Écrit : site/docs/
- Il faut : Python 3, MkDocs (`pip install -r requirements-docs.txt`)
- Exemple : `tools\dev.bat site docs` (en direct : `python -m mkdocs build --strict`)

### `site build`

`tools/build_site_docs.cjs`. Lancez `site docs` avant. Netlify et le workflow Pages lancent les deux.

| Variable | Effet |
|---|---|
| `EEM_SITE_DIR` | construit dans une copie de site/ |
| `SITE_URL` | l’origine du site pour les liens canoniques et le plan |
| `EEM_COMPAT_INDEX` | un autre index d’addons pour la page de compatibilité |

- Écrit : site/*.html, site/css, site/js, site/img (copies hachées), sitemap.xml, robots.txt
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat site build` (en direct : `node tools/build_site_docs.cjs`)

### `site check`

`tools/site_check.mjs`. Erreurs de console, requêtes en échec, liens et ancres morts, débordement à 390 et 1440 px, images sans alt, identifiants en double, les deux index de recherche. Ne touche jamais aux fichiers suivis.

| Argument | Effet |
|---|---|
| `--quick` | pages principales et deux pages de doc seulement |

| Variable | Effet |
|---|---|
| `PYTHON` | le Python utilisé pour mkdocs (défaut python) |

- Il faut : Node.js 22.18+, Python 3, MkDocs (`pip install -r requirements-docs.txt`), un navigateur Chromium (Edge ou Chrome, trouvé par tests/e2e/cdp.mjs)
- Exemple : `tools\dev.bat site check --quick` (en direct : `node tools/site_check.mjs --quick`)

## Captures d’écran (`shots`)

Images du panneau, de l’appli et de la console serveur, et aides de capture de fenêtre.

| Commande | Outil | Ce qu’il fait |
|---|---|---|
| `shots all` | `tools/shots.cjs` | Toutes les images du produit sur le site et dans la doc, refaites depuis le produit. |
| `shots panel` | `tools/dock_preview.cjs` | Aperçus statiques du panneau Eden et des fenêtres, dessinés depuis les tables de mise en page. |
| `shots console` | `tools/console_shots.mjs` | Captures de la console serveur face à un vrai serveur rempli par script. |
| `shots window` | `tools/wincap.ps1` | Capture d’une fenêtre de jeu ouverte (à la main). |
| `shots click` | `tools/winclick.ps1` | Clique un point d’une fenêtre de jeu et/ou lui envoie des touches (à la main). |

### `shots all`

`tools/shots.cjs`. Le panneau depuis les tables de mise en page (Edge), l’appli depuis son modèle de test (cargo), puis copiés sous les noms des pages et convertis en WebP. À relancer après un changement de version.

| Argument | Effet |
|---|---|
| `--panel` | seulement le panneau Eden (pas de build Rust) |
| `--app` | seulement l’appli |
| `--no-site` | laisse site/*.html tranquille (ni MkDocs, ni build du site) |

- Écrit : docs/images/*.png, site/img/shots/*.webp, build/dock-preview/shots, build/app-native-shots
- Il faut : Node.js 22.18+, Microsoft Edge (sans fenêtre), Rust (cargo, chaîne MSVC), Python 3, Pillow (`pip install pillow`)
- Exemple : `tools\dev.bat shots all --panel` (en direct : `node tools/shots.cjs --panel`)

### `shots panel`

`tools/dock_preview.cjs`. Dans les deux langues à plusieurs tailles d’écran. Une estimation, pas le moteur.

| Argument | Effet |
|---|---|
| `--html` | HTML seulement, pas de PNG |
| `--shots` | seulement les images de la doc et du site, seules sur fond noir |

- Écrit : build/dock-preview/ (et shots/)
- Il faut : Node.js 22.18+, Microsoft Edge (sans fenêtre)
- Exemple : `tools\dev.bat shots panel --html` (en direct : `node tools/dock_preview.cjs --html`)

### `shots console`

`tools/console_shots.mjs`. Affiche chaque violation CSP, exception de page et erreur de console, et sort en 1 au moindre souci. À la main.

| Argument | Effet |
|---|---|
| `--quick` | 1440x900, clair, anglais seulement |
| `--only a,b` | seulement ces écrans |
| `--phone` | 390x844 seulement |

- Écrit : build/consoleshots/
- Il faut : Node.js 22.18+, Rust (cargo, chaîne MSVC), un navigateur Chromium (Edge ou Chrome, trouvé par tests/e2e/cdp.mjs)
- Exemple : `tools\dev.bat shots console --quick` (en direct : `node tools/console_shots.mjs --quick`)

### `shots window`

`tools/wincap.ps1`. Met la fenêtre au premier plan et copie ses pixels depuis l’écran (PrintWindow rend un écran vide pour Arma).

| Argument | Effet |
|---|---|
| `-ProcessName NAME` | processus à capturer (défaut arma3_x64) |
| `-Out FILE` | PNG à écrire (défaut shot.png dans le dossier courant) |
| `-KeepTopmost` | laisse la fenêtre épinglée au-dessus (plusieurs captures de suite) |

- Écrit : le PNG de -Out
- Il faut : Windows
- Exemple : `tools\dev.bat shots window -Out eden.png` (en direct : `powershell -NoProfile -ExecutionPolicy Bypass -File tools\wincap.ps1 -Out eden.png`)

### `shots click`

`tools/winclick.ps1`. Sans -RX il met seulement la fenêtre au premier plan et affiche son rectangle. Gère le DPI, donc le clic tombe où vous visez.

| Argument | Effet |
|---|---|
| `-ProcessName NAME` | défaut arma3_x64 |
| `-RX X -RY Y` | position du clic relative à la fenêtre |
| `-Keys KEYS` | touches à envoyer après le clic, par exemple "{ENTER}" |
| `-PostDelayMs MS` | attente après |

- Il faut : Windows
- Exemple : `tools\dev.bat shots click -RX 400 -RY 300` (en direct : `powershell -NoProfile -ExecutionPolicy Bypass -File tools\winclick.ps1 -RX 400 -RY 300`)

## Images de marque (`art`)

Icônes, logos, textures PAA, affiches : à la main quand le visuel change.

| Commande | Outil | Ce qu’il fait |
|---|---|---|
| `art ico` | `tools/gen_ico.py` | assets/icon/eem.ico depuis le SVG du logo, en tuile arrondie. |
| `art app-icons` | `tools/gen_app_icons.py` | Les tailles PNG de l’icône EEM (32, 128, 256) depuis eem.ico. |
| `art installer` | `tools/gen_installer_art.py` | Images des installeurs (BetterInstaller, NSIS, MSI) depuis eem.ico. |
| `art toolbar` | `tools/gen_icons.py` | Les icônes de la barre d’outils Eden en PAA DXT5. |
| `art logo` | `tools/gen_logo.py` | Chaque logo du jeu et l’image du mod depuis le visuel existant. |
| `art paa` | `tools/png_to_paa.py` | PNG vers PAA (DXT5, ou ARGB8888), et un lecteur d’en-tête PAA. |
| `art poster` | `tools/gen_poster.py` | L’affiche, ou les bannières d’une version, en PNG et PSD à calques. |
| `art site` | `tools/gen_site_assets.mjs` | Les images de marque du site : image sociale, favicons, icône tactile. |
| `art texture` | `tools/gen_texture.cjs` | Les textures de courbes de niveau du thème. |

### `art ico`

`tools/gen_ico.py`. Ensuite `art app-icons`, `art installer`, `gen assets`.

- Écrit : assets/icon/eem.ico
- Il faut : Python 3, Pillow (`pip install pillow`), Microsoft Edge (sans fenêtre)
- Exemple : `tools\dev.bat art ico` (en direct : `python tools/gen_ico.py`)

### `art app-icons`

`tools/gen_app_icons.py`. L’appli native embarque eem-128.png.

- Écrit : assets/icon/eem-32.png, eem-128.png, eem-256.png
- Il faut : Python 3, Pillow (`pip install pillow`)
- Exemple : `tools\dev.bat art app-icons` (en direct : `python tools/gen_app_icons.py`)

### `art installer`

`tools/gen_installer_art.py`. Aucun numéro de version dessiné dedans (il serait vite périmé).

- Écrit : installer/art/
- Il faut : Python 3, Pillow (`pip install pillow`)
- Exemple : `tools\dev.bat art installer` (en direct : `python tools/gen_installer_art.py`)

### `art toolbar`

`tools/gen_icons.py`. Dessinées en code depuis la marque EEM ; copies PNG gardées dans assets/icon/.

- Écrit : addon/data/tb_*_ca.paa, assets/icon/*.png
- Il faut : Python 3, Pillow (`pip install pillow`)
- Exemple : `tools\dev.bat art toolbar` (en direct : `python tools/gen_icons.py`)

### `art logo`

`tools/gen_logo.py`. Teinté avec theme/tokens.json, PAA DXT5, tailles en puissances de deux.

| Argument | Effet |
|---|---|
| `--preview` | aussi des maquettes de l’image du mod dans build/dock-preview/ |

- Écrit : addon/data/logo_ca.paa, addon/data/mod_*.paa, assets/arma/*.paa et .png, assets/wordmark/*.png
- Il faut : Python 3, Pillow (`pip install pillow`)
- Exemple : `tools\dev.bat art logo` (en direct : `python tools/gen_logo.py`)

### `art paa`

`tools/png_to_paa.py`. C’est aussi la bibliothèque qu’importent `art toolbar` et `art logo`. Largeur et hauteur en puissances de deux.

| Argument | Effet |
|---|---|
| `&lt;in.png> &lt;out.paa>` | convertit, en DXT5 |
| `--argb` | écrit de l’ARGB8888 à la place |
| `--read &lt;file.paa>` | le décode et affiche l’en-tête |

- Il faut : Python 3, Pillow (`pip install pillow`)
- Exemple : `tools\dev.bat art paa in.png out.paa` (en direct : `python tools/png_to_paa.py in.png out.paa`)

### `art poster`

`tools/gen_poster.py`. Rend assets/banner/*.html avec Edge. La version vient de l’adresse de la page : rien à modifier pour une nouvelle version.

| Argument | Effet |
|---|---|
| `poster` | l’affiche habituelle (défaut) |
| `release [X.Y]` | les bannières de version ; X.Y vaut par défaut version.json sans le correctif |
| `--xmas` | la bannière d’hiver (release-xmas.html) |
| `--no-early-access` | sans la mention Early Access |

- Écrit : build/poster/ (eem-&lt;X.Y>[-xmas]-&lt;taille>.png et .psd)
- Il faut : Python 3, Pillow (`pip install pillow`), Microsoft Edge (sans fenêtre)
- Exemple : `tools\dev.bat art poster release 0.7 --xmas` (en direct : `python tools/gen_poster.py release 0.7 --xmas`)

### `art site`

`tools/gen_site_assets.mjs`. À la main quand le logo ou le fond change ; les sorties sont commitées.

- Écrit : site/img/og-image.png, favicon-32.png, apple-touch-icon.png, site/favicon.ico
- Il faut : Node.js 22.18+, un navigateur Chromium (Edge ou Chrome, trouvé par tests/e2e/cdp.mjs)
- Exemple : `tools\dev.bat art site` (en direct : `node tools/gen_site_assets.mjs`)

### `art texture`

`tools/gen_texture.cjs`. Déterministe (graine fixe). `gen theme` les intègre ensuite.

- Écrit : assets/texture/contours-table.svg, contours-paper.svg
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat art texture` (en direct : `node tools/gen_texture.cjs`)

## Compatibilité des mods (`compat`)

Lire les PBO d’un mod ; rafraîchir les manifestes des addons officiels.

| Commande | Outil | Ce qu’il fait |
|---|---|---|
| `compat inspect` | `tools/compat_check.cjs` | Ce qu’EEM détecterait dans un mod : attributs synchronisés, barrière de code, fiches, état. |
| `compat manifest` | `tools/compat_manifest.cjs` | Écrit addons/&lt;id>/manifest.json depuis le mod installé. |

### `compat inspect`

`tools/compat_check.cjs`. Pour les auteurs de mods et les relecteurs de fiches. Lit les PBO, n’y exécute jamais rien.

| Argument | Effet |
|---|---|
| `&lt;mod folder \| addon.pbo \| unpacked addon folder>` | ce qu’il faut lire |
| `--json` | le rapport en JSON |

| Variable | Effet |
|---|---|
| `EEM_CFGCONVERT` | chemin du CfgConvert des Arma 3 Tools, pour les configs texte qui incluent des fichiers hors de l’addon |

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat compat inspect "D:\Steam\steamapps\workshop\content\107410\450814997"` (en direct : `node tools/compat_check.cjs D:\Steam\steamapps\workshop\content\107410\450814997`)

### `compat manifest`

`tools/compat_manifest.cjs`. tests/compat_manifest.test.ts vérifie ensuite que chaque fiche ne nomme que ce que liste le manifeste.

| Argument | Effet |
|---|---|
| `[id ...]` | ces addons (défaut tous) |
| `--mod FOLDER` | lit ce dossier de mod (un seul id) |
| `--check` | n’écrit rien ; échoue si le mod installé ne correspond plus |

| Variable | Effet |
|---|---|
| `EEM_WORKSHOP` | le dossier du contenu Workshop (défaut le dossier 107410 de Steam) |

- Écrit : addons/&lt;id>/manifest.json
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat compat manifest cba --check` (en direct : `node tools/compat_manifest.cjs cba --check`)

## Diagnostic (`diag`)

Lire un rapport de problème, extraire une config du jeu.

| Commande | Outil | Ce qu’il fait |
|---|---|---|
| `diag report` | `tools/report_read.cjs` | Tri d’un zip de rapport de problème, ou contrôle de confidentialité. |
| `diag config` | `tools/arma_config_dump.py` | Lecteur de PBO en lecture seule et convertisseur config.bin vers texte. |

### `diag report`

`tools/report_read.cjs`. docs/dev/diagnostics.md, « Lire un rapport ». Le contrôle de confidentialité sort en 1 si un secret a survécu au nettoyage.

| Argument | Effet |
|---|---|
| `&lt;EEM-report-*.zip>` | le rapport |
| `--json` | le résumé en JSON |
| `--redact &lt;zip>` | contrôle de confidentialité |
| `--planted &lt;tree.json>` | cherche aussi les valeurs d’un arbre de test planté |

- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat diag report EEM-report-2026-12-17.zip` (en direct : `node tools/report_read.cjs EEM-report-2026-12-17.zip`)

### `diag config`

`tools/arma_config_dump.py`. À relancer après une mise à jour du jeu, puis comparer les sorties. N’écrit jamais à côté du PBO.

| Argument | Effet |
|---|---|
| `&lt;pbo>` | le PBO à lire |
| `--list` | liste les entrées |
| `--entry NAME` | seulement cette entrée (défaut chaque config.bin / config.cpp) |
| `--out DIR` | écrit les fichiers &lt;pbo>__&lt;entrée>.cpp là au lieu de la sortie standard |

- Il faut : Python 3
- Exemple : `tools\dev.bat diag config "C:\Program Files (x86)\Steam\steamapps\common\Arma 3\Addons\3den.pbo" --out build/cfg` (en direct : `python tools/arma_config_dump.py "C:\Program Files (x86)\Steam\steamapps\common\Arma 3\Addons\3den.pbo" --out build/cfg`)

## Lancer depuis les sources (`run`)

Le serveur, la ligne de commande eem, Docker, le fichier .env.

| Commande | Outil | Ce qu’il fait |
|---|---|---|
| `run server` | `tools/server_start.bat` | Serveur dédié depuis les sources, relancé s’il plante. |
| `run eem` | `tools/eem.bat` | La ligne de commande `eem` du produit, depuis les sources. |
| `run docker` | `tools/docker_up.bat` | Démarre le serveur dans Docker (crée deploy\.env avec un jeton admin aléatoire). |
| `run env` | `tools/setup_env.bat` | Crée .env depuis .env.example avec un jeton admin aléatoire, seulement s’il manque. |

### `run server`

`tools/server_start.bat`. Construisez-le d’abord (`cd server-rs && cargo build --release`). Les codes 0 et 2 ne sont pas relancés.

| Variable | Effet |
|---|---|
| `EEM_CONFIG` | fichier de config (défaut tools\eem-server.json ; partir de server-rs\packaging\eem-server.example.json) |

- Il faut : Rust (cargo, chaîne MSVC), Windows
- Exemple : `tools\dev.bat run server` (en direct : `tools\server_start.bat`)

### `run eem`

`tools/eem.bat`. Lance server-rs/target/release/eem.exe avec vos arguments (`eem help` les liste). Une version la livre en cli\eem.exe.

| Argument | Effet |
|---|---|
| `&lt;eem arguments>` | transmis tels quels, par exemple status, branch merge roads --dry-run |

- Il faut : Rust (cargo, chaîne MSVC), Windows
- Exemple : `tools\dev.bat run eem status` (en direct : `tools\eem.bat status`)

### `run docker`

`tools/docker_up.bat`. N’écrase jamais deploy\.env. tools/docker_up.sh est son jumeau Linux.

- Écrit : deploy/.env (premier lancement)
- Il faut : Node.js 22.18+, un moteur Docker démarré
- Exemple : `tools\dev.bat run docker` (en direct : `tools\docker_up.bat`)

### `run env`

`tools/setup_env.bat`. Seuls 4 caractères du jeton s’affichent. .env est ignoré par git.

| Argument | Effet |
|---|---|
| `[deploy]` | deploy\.env (Docker) au lieu du .env racine |

- Écrit : .env ou deploy/.env
- Il faut : Node.js 22.18+
- Exemple : `tools\dev.bat run env deploy` (en direct : `tools\setup_env.bat deploy`)

<!-- dev.cjs readme: end -->
