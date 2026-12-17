# Contribuer

!!! abstract "En bref"
    Lancez les vérifications avant et après votre changement. Modifiez les sources, jamais les fichiers générés.
    Prouvez le SQF dans Arma avec l'autotest. Les règles des pull requests sont dans
    [CONTRIBUTING.md](../../CONTRIBUTING.md) ; les pièges du moteur dans [AGENTS.md](../../AGENTS.md), section 4.

<a id="run-the-checks-first"></a>

## Lancez d'abord les vérifications

Lancez-les avant de commencer, pour savoir que l'arbre était vert, et de nouveau avant de pousser.
`tools\dev.bat check` lance d'un coup celles qui n'ont pas besoin du jeu et liste à la fin celles qui ont échoué ;
les tests protocole, c'est `tools\dev.bat test protocol`. Chaque outil et ses arguments :
[tools/README.fr.md](../../tools/README.fr.md).

```bash
node tests/run.ts
cd tests && ./node_modules/.bin/tsc --noEmit -p tsconfig.json && cd ..
node tools/module_shape.cjs
node tools/sqf_lint.cjs
node tools/config_lint.cjs
node tools/check_dialog.cjs
node tools/theme.test.mjs
node tools/i18n.test.mjs
node tools/gen_i18n.cjs --check
node tools/sync_assets.cjs --check
node tools/prebuilt_dll.cjs
node tools/docs_check.cjs
node security/gate.test.mjs
node security/semgrep-sqf.test.mjs
node security/deps.test.mjs
node security/deps.mjs
```

Si l'une échoue avant que vous ayez touché à quoi que ce soit, dites-le dans la pull request plutôt que de la
corriger en douce.

Ici, la plupart des casses sont mécaniques : le code est valide, il se charge, et il ne fait rien.
Chaque vérification existe parce que c'est arrivé une fois.

La liste complète, avec les vérifications Rust et celles du panneau, est dans [AGENTS.md](../../AGENTS.md), section 5.

<a id="repository-layout"></a>
<a id="where-does-each-part-live"></a>

## Où vit chaque partie ?

Un dossier de premier niveau par partie :

| Dossier | Contenu |
|---|---|
| `.github/` | workflows de CI (tests, barrière de sécurité, performances, site) |
| `addon/` | le mod Arma : fonctions SQF, `config.cpp`, le panneau Eden, `data/` (les PAA du PBO) |
| `addons/` | addons de compatibilité officiels, un dossier par mod ([Compatibilité des mods](mod-compat.fr.md)) |
| `app/` | l'enveloppe Tauri de l'appli de bureau 0.6 ; figée, plus livrée, remplacée par `app-native/` |
| `app-native/` | l'appli de bureau native en Rust, livrée sous le nom `EEM.exe` ([Appli](app.fr.md)) |
| `assets/` | la source unique des fichiers de l'identité : marque, logotype, affiches, polices, textures, icônes, images du mod (`assets/README.fr.md`) |
| `bench/` | mesures de performance et test de capacité |
| `build/` | sorties de build, hors de git : mods assemblés (`@EEM`, `@EEM-TEST`), la DLL, index de compatibilité, captures |
| `console/` | sources de la page console du serveur (intégrée aux serveurs par `tools/gen_console.cjs`) |
| `deploy/` | fichiers Docker et unité systemd Linux du serveur |
| `dist/` | sorties de release, hors de git : `tools/build_release.bat` y écrit le dossier et le zip de la release |
| `docs/` | cette documentation (`user/`, `dev/`, `releases/`), en anglais et en français, et les textes de la page Steam Workshop (`workshop/`, non publiés sur le site) |
| `eem-common/` | code Rust partagé par l'appli native et le serveur Rust |
| `extension/` | l'extension C++ `EEM_x64.dll` : transport, fichiers de mission, serveur local, tunnel |
| `i18n/` | la source unique de chaque texte affiché |
| `installer/` | installeurs Windows (NSIS, MSI, BetterInstaller) et kit de release, dans les versions actuelles ; en cours de retrait |
| `keys/` | `EEM.bikey`, la moitié publique de la clé de signature, copiée dans chaque mod signé. La clé privée ne vit jamais dans le dépôt |
| `prebuilt/` | `EEM_x64.dll` et son tampon : la seule DLL de l'extension dans git, pour une machine sans MSVC ([Compilation](build.fr.md#the-extension)) |
| `security/` | la barrière de sécurité et ses tests, réglages des analyseurs |
| `server-rs/` | le serveur de session, livré sous le nom `eem-server.exe`, et la ligne de commande `eem` ([Serveur](server.fr.md#rust-server)) |
| `site/` | le site web (en grande partie généré, voir `site/README.md`) |
| `tests/` | la suite du protocole et du serveur, lancée par `node tests/run.ts` ; son outillage de vérification des types (`tests/package.json`) |
| `theme/` | `tokens.json`, la source unique des couleurs, polices et animations |
| `tools/` | générateurs, linters, empaqueteurs, et les points d'entrée `eem.bat` et `build_release.bat` |

La racine ne contient que les README, `LICENSE`, `CHANGELOG.md`, `CONTRIBUTING.md`, `AGENTS.md`, `version.json`
(tous les numéros de version), `netlify.toml` (Netlify le lit là), `mkdocs.yml`, `requirements-docs.txt` et les
fichiers commençant par un point.

<a id="sqf-mistakes-that-keep-coming-back"></a>
<a id="which-sqf-mistakes-does-new-code-hit-most"></a>

## Quelles erreurs SQF le nouveau code fait-il le plus ?

Ces cinq-là. La section 4 d'[AGENTS.md](../../AGENTS.md) a la liste complète.

1. Une variable locale déclarée sur une ligne peut ne pas être visible à la suivante dans un bloc imbriqué. Écrivez
   l'expression sur une seule ligne.
2. Une commande n'est pas un suffixe. `displayCtrl` prend l'affichage en premier : `_display displayCtrl _idc`. Une
   seule forme fausse empêche tout le fichier de se charger.
3. `exitWith` sort d'une portée, pas de la fonction. Dans un `forEach`, il termine la boucle. Pour arrêter la
   fonction, posez un indicateur et sortez au niveau le plus haut.
4. `config.cpp` n'a pas de variable de boucle. `idc = 90 + i;` donne le même id à tous les contrôles. Une valeur
   littérale par classe, ou laissez le générateur écrire le bloc.
5. Pas de balisage dans un `RscStructuredText`. Seul `<br/>` est fiable. La couleur et la taille passent par les
   propriétés du contrôle.

```sqf
// fragile
private _set = {
    params ["_idc", "_text"];
    private _c = _d displayCtrl _idc;
};

// sûr
private _set = { private _c = (_this select 0) displayCtrl (_this select 1); };
```

L'erreur de la forme fragile accuse `displayCtrl`, et son numéro de ligne ne correspond pas au fichier : les
commentaires sont retirés avant la compilation. Fiez-vous au nom de fichier du RPT, pas au numéro de ligne, et
relisez toute la fonction.

<a id="changing-the-eden-panel"></a>
<a id="how-do-i-change-the-eden-panel"></a>

## Comment modifier le panneau Eden ?

Modifiez `tools/gen_dock.cjs`, jamais le bloc entre `EEM-UI-BEGIN` et `EEM-UI-END` de `addon/config.cpp`. Les
contrôles du panneau sont générés.

```bash
node tools/gen_dock.cjs            # réécrit le bloc
node tools/gen_dock.cjs --check    # échoue si le bloc est périmé
node tools/dock_geometry.cjs       # chaque libellé tient dans son contrôle, EN et FR
node tools/check_dialog.cjs        # chaque bouton a un gestionnaire
```

| Vous ajoutez | Il faut aussi | Vérifié par |
|---|---|---|
| un libellé ou une infobulle | `eden.<Classe>` (et `eden.<Classe>.tip`) dans `i18n/strings.json`, dans chaque langue. Le générateur écrit aussi `addon/stringtable.xml` et `addon/functions/fn_uiStrings.sqf` | `dock_geometry` échoue sur un mot littéral resté dans l'interface |
| un bouton | un `case` dans `addon/functions/fn_dockAct.sqf` | `check_dialog` échoue sur un bouton qui s'affiche mais ne fait rien |
| une fonction SQF | une déclaration sous `CfgFunctions` dans `addon/config.cpp`, et un appelant | `tests/pump_contract.test.ts` échoue sur une fonction sans appelant |
| un bouton ou une carte renommés | les pages utilisateur à jour, dans les deux langues | `node tools/docs_check.cjs` échoue sur un libellé en gras qui n'est plus dans `i18n/strings.json` |

Une fonction que rien n'appelle se charge sans erreur et emporte discrètement sa fonctionnalité avec elle.

<a id="changing-a-text"></a>
<a id="how-do-i-change-a-text"></a>

## Comment modifier un texte ?

Par `i18n/strings.json`. Aucun texte affiché n'est écrit en dur.

1. Ajoutez la clé en `en` et en `fr`.
2. Lancez `node tools/gen_i18n.cjs`.
3. En SQF : `["msg.maCle", _arg] call EEM_fnc_tr`. Pour un nombre : `["msg.choses", _n, _n] call EEM_fnc_trPlural`
   avec `msg.choses.one` et `msg.choses.other`.

`tools/i18n.test.mjs` refuse une clé absente d'une langue, un paramètre perdu ou en trop, une clé que rien n'utilise,
un `systemChat` écrit en dur, et un texte anglais littéral envoyé à l'écran depuis le SQF. Marquez un cas voulu, comme
un nom de produit, avec `// i18n-keep`.

Ajouter une langue : [Traduire EEM](translating.fr.md).

<a id="changing-a-colour"></a>
<a id="how-do-i-change-a-colour"></a>

## Comment modifier une couleur ?

Modifiez `theme/tokens.json`, la seule source, puis lancez `node tools/gen_theme.cjs`. Il régénère les copies SQF,
CSS, serveur et appli native ([liste](#files-you-do-not-edit-by-hand)). `tools/theme.test.mjs` échoue si elles
divergent.

<a id="changing-a-brand-file"></a>
<a id="how-do-i-change-a-logo-font-or-icon"></a>

## Comment modifier un logo, une police ou une icône ?

1. Modifiez le fichier sous `assets/`. Les fichiers de l'identité vivent là et nulle part ailleurs.
2. Lancez `node tools/sync_assets.cjs` pour rafraîchir les copies que lisent les autres parties. `--check` échoue sur
   une copie périmée.

Les fichiers dérivés par un générateur plutôt que copiés (les images PAA, les visuels des installeurs) sont listés
dans `assets/README.fr.md`, avec la commande qui les refait.

<a id="changing-the-protocol"></a>
<a id="how-do-i-change-the-protocol"></a>

## Comment modifier le protocole ?

Seulement par ajout. Un ancien client doit continuer à marcher : il ignore ce qu'il ne connaît pas.

1. Ajoutez le champ ou le type de message.
2. Validez-le côté serveur.
3. Documentez-le dans [Protocole](protocol.fr.md).
4. Ajoutez un test avec un client scripté dans `tests/`.
5. Lancez `node tools/check_protocol_kinds.cjs` : l'addon et le serveur doivent être d'accord sur les types de
   messages.

Le modèle de projet du serveur Rust (historique, copies, répliques, passage de l'hôte) est spécifié dans
[PROJECTS.md](../PROJECTS.md). Sur un serveur qui annonce `projects`, ce fichier l'emporte sur la page du protocole.

<a id="changing-the-docs"></a>
<a id="how-do-i-change-the-docs"></a>

## Comment modifier la doc ?

Modifiez `nom.md` et `nom.fr.md`, puis lancez `node tools/docs_check.cjs` et `python -m mkdocs build --strict`. Les
deux doivent passer sans aucun avertissement. La construction du site est décrite dans
[Compilation](build.fr.md#le-site-de-la-doc).

| Règle | Détail |
|---|---|
| Où | pages utilisateur dans `docs/user/`, pages développeur dans `docs/dev/`, complètes dans les deux langues. Une page française est écrite en français, pas passée dans un traducteur |
| Nouvelle page | va dans le `nav` de `mkdocs.yml` et dans `tools/site_docs/nav.cjs` (l'appli native lit ce dernier). `docs_check` échoue quand ils divergent |
| Liens | liens `.md` relatifs (`../user/hosting.fr.md` depuis une page française). Ancres de style GitHub. Un titre français vers lequel d'autres pages pointent porte un `<a id="...">` avec l'ancre anglaise |
| Gras | seulement les libellés de l'interface : une valeur de `i18n/strings.json` dans la langue de la page, ou listée dans un commentaire `<!-- ui-extra: ... -->` (libellés de Windows, d'Arma ou de Steam). Pour insister, réécrivez la phrase |
| Encadrés | une citation qui commence par `> **Remarque**`, `> **Astuce**`, `> **Attention**` ou `> **En cas de pépin**` (en anglais : `Note`, `Tip`, `Warning`, `If it goes wrong`) devient un encadré sur le site et reste lisible sur GitHub |
| Style | phrases courtes, vraies commandes et vrais libellés de boutons, tableaux seulement pour des listes de faits. Les pages françaises vouvoient |

<a id="trying-it-in-arma"></a>
<a id="how-do-i-try-a-change-in-arma"></a>

## Comment essayer un changement dans Arma ?

Construisez le mod d'autotest, lancez Arma avec, ouvrez Eden. Aucune vérification statique ne remplace cette étape.

```bash
python tools/pack_pbo.py --force-autotest
```

1. La construction écrit `build/@EEM-TEST`.
2. Lancez Arma avec ce mod et ouvrez Eden. L'autotest démarre tout seul. Il n'y a pas de fonction `EEM_test_run`.
3. Lisez le résultat dans le RPT (`%LOCALAPPDATA%\Arma 3\*.rpt`) : une ligne `DONE pass=... fail=... skip=...`. Si
   l'exécution s'arrête avant `DONE`, rien n'a été testé.

`tools\test_game.bat` lance le jeu et attend le résultat pour vous. Lisez le RPT après chaque build, même quand
l'autotest passe : un fichier refusé par le moteur n'apparaît que là, sous la forme
`File eem\functions\fn_X.sqf..., line N`.

Le vrai multijoueur demande deux PC. Un seul PC peut prouver le serveur, un vrai Arma et un pair scripté
([Tests](testing.fr.md)).

<a id="writing-a-test"></a>
<a id="how-do-i-write-a-test"></a>

## Comment écrire un test ?

Faites-le échouer quand le comportement casse. Chercher le nom d'une fonction dans le source ne compte pas : cassez le
code une fois et regardez votre test échouer avant de lui faire confiance.

| Type | Où | Comment il tourne |
|---|---|---|
| Serveur et appli | `tests/*.test.ts` | `node tests/run.ts`, ou un fichier passé à `node`. Chacun démarre un vrai serveur sur un port libre et lui parle avec des clients scriptés |
| Dans le moteur | un fichier `addon/functions/at/fn_at*.sqf` appelé depuis `addon/functions/at/fn_atCoverage.sqf` | l'autotest, via `EEM_fnc_atCheck`. Son quatrième argument, la raison du saut, est une chaîne |

Les numéros de cas et la méthode complète sont dans [Tests](testing.fr.md).

<a id="files-you-do-not-edit-by-hand"></a>
<a id="files-you-do-not-edit-by-hand-which-and-what-writes-them"></a>

## Fichiers à ne pas modifier à la main : lesquels, et qui les écrit ?

Ceux-ci. En modifier un n'est pas une erreur, juste du travail perdu : le prochain passage du générateur l'écrase.

| Fichier | Écrit par |
|---|---|
| `addon/functions/fn_themeColor.sqf`, `app-native/src/gen/theme.rs`, `console/theme.css` | `tools/gen_theme.cjs` |
| `addon/functions/fn_tr.sqf`, `addon/functions/fn_langList.sqf`, `app-native/src/gen/i18n.rs`, `console/i18n.js` | `tools/gen_i18n.cjs` |
| `addon/functions/at/fn_atCodeKeyCases.sqf` | `tools/gen_codekeys.cjs`, depuis `tests/fixtures/code_keys.json` (la liste de la barrière de code partagée avec le serveur ; `--check` échoue quand elles diffèrent) |
| les blocs `EEM-UI` et `EEM-MOD` d'`addon/config.cpp`, `addon/stringtable.xml`, `addon/functions/fn_uiStrings.sqf`, `tools/mod.cpp` | `tools/gen_dock.cjs` |
| `addon/functions/fn_compatReviewed.sqf`, `build/addons-index.json`, `build/compat-index.json`, `site/data/addons.json`, les fichiers `eem_addon_<id>.pbo` | `tools/gen_compat.cjs` (empaquetés par `tools/pack_pbo.py`), depuis `addons/<id>/addon.json` et `sheet.hpp` ([Compatibilité des mods](mod-compat.fr.md)) |
| `site/img/eem-mark.svg`, `site/img/og-eem.png` | `tools/sync_assets.cjs`, copies d'`assets/` ([assets/README.fr.md](../../assets/README.fr.md)) |
| `assets/arma/`, `assets/wordmark/`, `assets/icon/tb_*.png`, `addon/data/*.paa` | `tools/gen_logo.py`, `tools/gen_icons.py` |
| constantes de version | `tools/gen_version.cjs`, depuis `version.json` |
| `build/`, `*.pbo` | `tools/pack_pbo.py`, `extension\build.bat` (`build/dll/`), et les outils qui écrivent à côté ; hors de git |
| `prebuilt/EEM_x64.dll` et son tampon `.json` | `extension\build.bat`, puis `node tools/prebuilt_dll.cjs --update` |
| `site/docs/` | `python -m mkdocs build` |
| `tests/RESULTS.md` | `node tests/run.ts` |
| les rapports de `security/reports/` | les workflows de CI |

<a id="where-to-read-next"></a>
<a id="where-do-i-read-next"></a>

## Que lire ensuite ?

- [Architecture](architecture.fr.md) : comment les pièces se parlent
- [Protocole](protocol.fr.md) : le format sur le réseau
- [Compilation](build.fr.md) : construire chaque partie
- [Tests](testing.fr.md) : ce qui est testé et comment
- [Sécurité](security.fr.md) : le modèle de sécurité et la barrière de CI
- [Publication](release.fr.md) : versions, signature et Workshop
