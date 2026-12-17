# Traduire EEM

Version simple : [Traduire EEM](../user/translating.fr.md).

!!! abstract "En bref"
    EEM livre l'anglais et le français. Une nouvelle langue tient dans un fichier JSON, plus une ligne dans
    `i18n/languages.json` si elle n'est pas déclarée. Des générateurs la portent au panneau Eden, à l'appli native et
    à la console du serveur. Aucun code à lire.

<a id="add-a-language-in-five-steps"></a>
<a id="how-do-i-add-a-language"></a>

## Comment ajouter une langue ?

Déclarez-la, créez son fichier, traduisez, vérifiez, puis générez. L'allemand (`de`) sert d'exemple.

1. Cherchez votre langue dans `i18n/languages.json`. Si elle manque, ajoutez une ligne (voir [les champs](#which-files-hold-the-translations)).
2. Lancez `node tools/i18n_new.cjs de`. Il écrit `i18n/<code>.json` (ici de.json) avec toutes les clés, dans l'ordre anglais.
3. Traduisez : remplacez `["Connect"]` (les crochets veulent dire pas encore traduit) par `"Verbinden"`. Gardez `%1` et `{name}`.
4. Gardez les libellés du panneau Eden (clés `eden.*` et `dock.*`) à peu près aussi courts que l'anglais : le panneau a une largeur fixe.
5. Lancez `node tools/i18n_check.cjs de`. Il affiche le pourcentage traduit, les clés restantes et chaque erreur.
6. Lancez `node tools/gen_i18n.cjs`, `node tools/gen_dock.cjs`, `node tools/gen_console.cjs`, puis `node tools/i18n.test.mjs`.
7. Ouvrez la pull request avec votre fichier et les fichiers générés.

La plupart des langues que lit Arma 3 sont déjà déclarées : allemand, italien, espagnol, portugais, tchèque, polonais,
russe, turc, japonais, coréen, chinois simplifié, hongrois, ukrainien, et quelques-unes où le jeu lui-même ne tourne
pas.

Erreurs d'`i18n_check` : un paramètre différent de l'anglais, une clé que l'anglais n'a pas, un libellé du panneau trop
long pour son contrôle (désigné par sa clé). `node tools/i18n_check.cjs de --all` liste toutes les clés restantes.

<a id="the-translators-sheet"></a>

## Existe-t-il une feuille pour les traducteurs qui n'utilisent pas Git ?

Oui. Double-cliquez sur `tools\i18n_sheet.bat`, ou lancez `node tools/i18n_sheet.cjs`.

- Il écrit `build/i18n/EEM-translations.xlsx` et les mêmes lignes en `.csv`, reconstruits à chaque fois à partir des données i18n.
- Une ligne par texte : sa clé, l'endroit où il s'affiche, l'anglais, le français, chaque langue qui a un fichier, une colonne vide à remplir, et ce qu'il faut garder (variables, libellés courts du panneau).
- Envoyez le fichier au traducteur. Il s'ouvre dans Excel, LibreOffice et Google Sheets, et contient une feuille « Read me » avec les règles.
- Le site publie la dernière à chaque construction : [EEM-translations.xlsx](https://edeneditor-multiplayer.netlify.app/docs/downloads/EEM-translations.xlsx).
- Reporter la colonne rendue dans `i18n/<code>.json` se fait à la main ; lancez ensuite `node tools/i18n_check.cjs <code>`.

<a id="what-do-i-do-when-the-english-text-changes"></a>

## Que faire quand le texte anglais change ?

Relancez `node tools/i18n_new.cjs de`. Vos traductions restent, les nouvelles clés arrivent entre crochets, les clés
retirées partent.

Une clé dont le texte anglais a changé garde son ancienne traduction. Voyez ce qui a bougé avec
`git log -p i18n/strings.json`.

<a id="the-files"></a>
<a id="which-files-hold-the-translations"></a>

## Quels fichiers contiennent les traductions ?

Trois sortes de fichiers sous `i18n/`. L'anglais est la référence.

| Fichier | Contenu |
|---|---|
| `i18n/languages.json` | les langues qu'EEM connaît, une ligne chacune : code, nom propre, nom anglais, colonne de stringtable d'Arma, règle de pluriel, écriture |
| `i18n/strings.json` | l'anglais (la référence) et le français |
| `i18n/<code>.json` | une langue de plus, un fichier : `"clé": "texte"` |

- Une clé absente d'une traduction affiche le texte anglais, de la même façon sur chaque surface.
- Une traduction garde les paramètres du texte anglais (`%1` à `%9`, `{name}`), dans n'importe quel ordre.
- Les générateurs refusent un fichier qui perd ou ajoute un paramètre.
- `node tools/gen_i18n.cjs --check` n'écrit rien et échoue quand une sortie versionnée est périmée : le plus rapide pour repérer un générateur oublié.

??? info "Les champs d'une ligne de `languages.json` (tels que `tools/lib/langs.cjs` les vérifie)"
    | Champ | Règle |
    |---|---|
    | `code` | 2 ou 3 lettres minuscules. Il finit en nom de classe SQF et en constante Rust, d'où la rigueur |
    | `native` | le nom dans la langue elle-même, affiché dans chaque sélecteur ; jamais traduit |
    | `english` | le nom anglais, pour les outils et la doc |
    | `arma` | l'une des 24 colonnes de stringtable d'Arma 3 (`ARMA_TAGS`) ; tout autre nom est refusé, et deux codes ne peuvent pas en partager une |
    | `game` | vrai quand le jeu lui-même tourne dans cette langue, si bien que `language` peut la renvoyer |
    | `plural` | `one` (singulier pour 1), `fr` (singulier pour 0 et 1) ou `none` |
    | `script` | ISO 15924. Tout ce qui n'est pas Latn, Cyrl ou Grek demande une police système dans l'appli native |
    | `required` | vrai pour l'anglais et le français : un trou y est une erreur, pas de l'anglais |

<a id="how-a-text-reaches-the-screen"></a>
<a id="how-does-a-text-reach-the-screen"></a>

## Comment un texte arrive-t-il à l'écran ?

Par des fichiers générés : une source, cinq sorties. Le préfixe de la clé décide où elle va.

```mermaid
flowchart LR
  L[i18n/languages.json] --> X[tools/lib/langs.cjs<br/>charge, vérifie, comble]
  S[i18n/strings.json<br/>en, fr] --> X
  F[i18n/&lt;code&gt;.json] --> X
  X --> G[tools/gen_i18n.cjs]
  X --> D[tools/gen_dock.cjs]
  G --> T[fn_tr.sqf + fn_langList.sqf<br/>panneau, chat, écran du menu principal]
  G --> R[app-native/src/gen/i18n.rs<br/>appli native]
  G --> C[console/i18n.js<br/>console du serveur]
  D --> B[addon/stringtable.xml<br/>menus d'Eden, premier affichage]
```

| Clés | Générées dans | Lues par |
|---|---|---|
| toutes sauf `app.*`, `console.*` (une clé `panel.*` seulement si le SQF ou `config.cpp` s'en sert) | `addon/functions/fn_tr.sqf` | `EEM_fnc_tr` et `EEM_fnc_trPlural` dans le jeu |
| la liste des langues : code, nom propre, langue du jeu, règle de pluriel, pourcentage | `addon/functions/fn_langList.sqf` | chaque sélecteur de langue du jeu, `EEM_fnc_langResolve` |
| `app.*` | `app-native/src/gen/i18n.rs` | l'appli native, compilée avec |
| `console.*` | `console/i18n.js`, intégré à la page par `tools/gen_console.cjs` | la console du serveur |
| `eden.*` | `addon/stringtable.xml` (écrit par `gen_dock`, pas `gen_i18n`) | le moteur : entrées des menus d'Eden, infobulles, premier affichage du panneau |

<a id="fallback"></a>
<a id="what-shows-when-a-key-is-missing"></a>

### Qu'affiche une clé manquante ?

Le texte anglais, jamais le nom brut de la clé. L'anglais comble un trou à deux moments :

1. À la génération, `langs.cjs` remplit chaque clé absente d'un `<code>.json` (ou restée entre crochets) avec le texte anglais. Chaque sortie a chaque clé dans chaque langue livrée.
2. À l'exécution, `EEM_fnc_tr` cherche `<lang>.<clé>`, puis `en.<clé>`, puis renvoie la clé elle-même. Cette dernière étape ne concerne qu'une clé absente de toutes les tables, ce sur quoi `tools/i18n.test.mjs` échoue.

Les paramètres se comparent comme des ensembles : `%1`..`%9` et `{name}`, dans n'importe quel ordre, sans ajout ni
perte. Un écart arrête chaque générateur, pas seulement la vérification.

<a id="which-language-the-game-uses"></a>
<a id="which-language-does-the-game-use"></a>

### Quelle langue le jeu utilise-t-il ?

`EEM_fnc_langResolve` prend la première qui s'applique, à chaque démarrage de monde et à chaque changement de langue :

1. le `lang` de l'intention de lancement, quand l'appli a lancé le jeu avec son réglage **Langue dans Eden**. Appliqué une fois et gardé comme préférence, pour qu'un changement fait ensuite dans le jeu ne soit pas défait au démarrage suivant ;
2. la préférence du profil, posée par le bouton de langue, le menu EEM ou `lang <code>` dans la ligne de commande ;
3. la langue du jeu, retrouvée par la colonne `arma` ;
4. l'anglais.

Le RPT note le résultat et sa provenance :
`[EEM] lang: EEM_lang=de (from preference; preference=de game=English intent=)`.

<a id="partial-languages"></a>
<a id="what-happens-to-a-partly-translated-language"></a>

## Que devient une langue traduite en partie ?

Sous 80 %, elle n'est pas livrée : le build la laisse de côté et `gen_i18n` le dit. Un panneau où un libellé sur trois
est en anglais est pire que le panneau anglais.

À partir de 80 %, elle est livrée, et chaque sélecteur reçoit son pourcentage (`complete` dans les listes générées)
pour la signaler comme partielle, par exemple `Deutsch (85%)`.

Pour essayer un brouillon sous 80 % sur votre machine, lancez `EEM_I18N_DRAFT=1 node tools/gen_i18n.cjs`, puis la même
chose pour `gen_dock`. Ne versionnez pas ce que cela produit.

<a id="trying-it-in-arma-and-in-the-app"></a>
<a id="how-do-i-try-a-translation-in-arma-and-in-the-app"></a>

## Comment essayer une traduction dans Arma et dans l'appli ?

Construisez avec `python tools/pack_pbo.py`, puis choisissez votre langue dans le menu de langue du panneau EEM. Le
RPT affiche alors `[EEM] lang: EEM_lang=de`. Par défaut, EEM suit la langue du jeu.

| Où | À quoi s'attendre |
|---|---|
| Sélecteurs d'EEM dans Arma (menu EEM, bouton de langue des Réglages et de l'écran du menu principal, écran de premier lancement) | tous construits depuis `fn_langList` : une nouvelle langue apparaît dans chacun ; une langue partielle affiche son pourcentage |
| Menus d'Eden lui-même et infobulles d'EEM qui s'y trouvent | ne suivent que la langue du jeu : ils viennent d'`addon/stringtable.xml`, que le moteur lit une seule fois |
| Le dock | dimensionné d'après l'anglais et le français seulement. Un libellé plus long ne l'élargit pas : `i18n_check` le signale et `gen_i18n` le refuse |
| Appli native | liste chaque langue livrée dans son propre réglage de langue et dans **Langue dans Eden**. Compilée : une nouvelle langue apparaît après une recompilation de l'appli |
| Console du serveur | son sélecteur de langue lit sa liste générée, intégrée à la page : une nouvelle langue apparaît après régénération de la page |

<a id="how-do-i-test-the-layout-without-a-translator"></a>

## Comment tester la mise en page sans traducteur ?

Fabriquez une pseudo-langue :

```bash
node tools/i18n_new.cjs qps --pseudo --out tests/fixtures/i18n/qps.json
```

Elle écrit chaque texte accentué, entre crochets et environ 40 % plus long, paramètres gardés. `tools/i18n.test.mjs`
lance chaque générateur avec elle sur une copie de l'arbre, jamais dans `i18n/`.

<a id="scripts-and-fonts"></a>
<a id="which-scripts-and-fonts-are-covered"></a>

## Quelles écritures et polices sont couvertes ?

Aucune police n'est livrée avec une langue. Chaque surface emploie les polices qu'elle a déjà.

| Surface | Couvert | Non couvert |
|---|---|---|
| Arma (chaque police d'interface du jeu se replie sur Noto Sans CJK, puis Roboto Condensed) | latin, cyrillique, chinois, japonais, coréen | écritures de droite à gauche, thaï, écritures indiennes |
| Appli native (Segoe UI sous Windows, polices propres d'egui ailleurs) | latin, cyrillique, grec ; japonais, coréen et chinois simplifié quand le système a une police pour eux | toute écriture sans police système : ses caractères s'affichent en carrés |
| Console du serveur (polices du navigateur) | tout ce que le système a | rien en pratique |

En japonais, coréen ou chinois simplifié, l'appli cherche une fois, sur un thread, une police système et l'ajoute en
dernier repli : Yu Gothic, Meiryo, MS Gothic (japonais) ; Malgun Gothic
(coréen) ; Microsoft YaHei, SimSun (chinois) ; Noto Sans CJK pour les trois.

Une face Noto Sans CJK pèse environ 16 Mo par graisse : trop pour la faire télécharger à chaque joueur pour une
langue qu'il n'utilise pas.

<a id="glossary"></a>
<a id="glossary-which-word-for-which-concept"></a>

## Glossaire : quel mot pour quelle notion ?

Un terme par notion, le même sur chaque surface. Un libellé qui nomme l'une de ces notions emploie ce terme.

| Notion | EN | FR | Remarque |
|---|---|---|---|
| La ligne de travail personnelle d'un utilisateur | copy | copie | « branch » seulement dans la ligne de commande et les erreurs du serveur |
| La ligne que tout le monde modifie | the shared mission | la mission commune | « main » seulement dans la ligne de commande |
| Un point enregistré sur le serveur, où l'on peut revenir | version | version | jamais « snapshot » ni « rev » |
| Une version gardée pour tous, avec un nom | shared version | version partagée |  |
| Une copie locale qu'EEM garde avant de remplacer la mission | safety copy | copie de sécurité |  |
| La mission Eden enregistrée sur ce PC | save on this PC | enregistrer ici | verbe : enregistrer, jamais sauver |
| Des personnes qui modifient ensemble sur un serveur | session | session |  |
| Le programme sur lequel tournent les sessions | server | serveur |  |
| Lancer une session depuis ce PC | host a session | héberger une session |  |
| La ligne qu'un hôte envoie à ses amis | invite | invitation |  |
| La carte d'Eden | terrain | terrain | jamais « map » ni « carte » pour le terrain d'Eden |
| Reconstruire la mission depuis le serveur | repair from the server | réparer depuis le serveur | jamais « resync » |
| Comparer ce PC avec le serveur | check sync | vérifier la synchro |  |
| Les champs d'init et les scripts qui voyagent entre PC | code sync | synchro du code |  |
| Les fichiers du dossier de mission | mission files | fichiers de mission |  |
| La description d'un mod pour EEM | compatibility sheet | fiche de compatibilité |  |
| Le zip de journaux à envoyer | problem report | rapport de problème | entrée : "Create a problem report…" / « Créer un rapport de problème… » |
| Une ligne de versions pour une question rapide | diagnostic info | infos de diagnostic |  |
| Les fichiers de plantage écrits par Windows | crash dumps | fichiers de vidage |  |
| Les changements que les autres ne reçoivent pas | not shared | non partagé |  |
| Rejoindre le serveur | connect | se connecter | bouton : le verbe ; « Connexion » seulement comme nom de section |

<a id="how-is-a-label-written"></a>

## Comment s'écrit un libellé ?

Le verbe d'abord, une majuscule au début seulement, aucun mot interne.

- Un libellé d'action commence par son verbe et dit ce qui se passe.
- « … » (un seul caractère, pas trois points) termine un libellé qui ouvre une fenêtre ou une vue.
- Majuscule en début de libellé seulement.
- Une erreur dit ce qui s'est passé et quoi faire ensuite. Une confirmation nomme la conséquence.
- Pas de mot interne (RPT, resync, digest, op) sur un libellé.
- Le français s'écrit en français : espace insécable avant : ; ? ! et à l'intérieur des « », et pas de mot anglais quand un mot français courant existe.

<a id="what-is-not-translated"></a>
<a id="what-is-never-translated"></a>

## Qu'est-ce qui n'est jamais traduit ?

Les journaux, les réponses du serveur, le site et la doc au-delà de l'anglais et du français, et certains pluriels.

| Texte | Langue |
|---|---|
| Lignes du journal du serveur et ses réponses à la ligne de commande | anglais |
| Le texte d'activité écrit par le serveur (`text` d'une ligne d'activité : « Al moved 2 objects ») | anglais. Les champs `verb` et `count` à côté peuvent être traduits par un client ; aucun ne le fait encore |
| Lignes du RPT (`diag_log`) et de l'autotest | anglais exprès, pour qu'on puisse chercher dans les journaux et les coller dans un rapport de bug que tout le monde peut lire |
| Le site et la documentation | anglais et français seulement, écrits à la main |
| Les installeurs | leurs propres textes, anglais et français |

Les pluriels :

- Dans le jeu, `EEM_fnc_trPlural` connaît trois règles (one, fr, none). Le russe, l'ukrainien, le polonais et le tchèque comptent avec la règle anglaise en attendant la leur.
- La console et le lanceur figé utilisent les règles complètes d'`Intl.PluralRules` (une catégorie que l'anglais n'a pas se lit `.other`).
- L'appli native ne choisit aucune forme de pluriel.
