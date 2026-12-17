# Publication

!!! abstract "En bref"
    Montez la version, écrivez les notes, lancez les vérifications et un test à deux PC, puis
    `tools\build_release.bat`. Il construit, assemble et vérifie. Aucun script ne commite, n'étiquette, ne publie ni
    ne signe avec une clé qu'on ne lui a pas donnée : le mainteneur le fait à la main.

<a id="the-whole-path"></a>
<a id="what-are-the-steps-of-a-release"></a>

## Quelles sont les étapes d'une publication ?

Cinq, dans cet ordre. La construction de chaque partie seule est dans [Compilation](build.fr.md).

```mermaid
flowchart TD
  A[Monter version.json<br/>gen_version.cjs] --> B[Notes de version<br/>new_release_notes.cjs]
  B --> C[Réécrire les notes à la main<br/>EN et FR]
  C --> D[Vérifications et autotest<br/>test à deux PC]
  D --> E[tools\build_release.bat]
  E --> F[Vérifier<br/>verify_release.cjs]
  F --> G[Signer<br/>sign_pbo.cjs]
  G --> H[Publier sur le Workshop<br/>par le propriétaire]
  H --> I[Version GitHub<br/>zips, .sha256, SHA256SUMS]
```

1. Montez la version et écrivez les notes ([Comment monter la version ?](#version-and-release-notes)).
2. Lancez les vérifications, l'autotest et un test à deux PC ([Que faut-il réussir avant de construire ?](#checks-before-building)).
3. Lancez `tools\build_release.bat` ([Comment construire une version ?](#build)). Il construit, assemble et vérifie.
4. Signez avec la clé du projet si le build ne l'a pas déjà fait ([Signature](#signing)).
5. Publiez le dossier Workshop ([Publier](#publish)) et remettez le zip ([Remise](#hand-over)).

<a id="version-and-release-notes"></a>
<a id="how-do-i-bump-the-version-and-write-the-release-notes"></a>

## Comment monter la version et écrire les notes de version ?

1. Modifiez `version.json` (addon, serveur, lanceur). Le numéro de protocole ne change que si le format sur le réseau
   change.
2. Lancez `node tools/gen_version.cjs`, puis `node tools/version.test.mjs`.
3. Lancez `node tools/new_release_notes.cjs X.Y.Z [--since REF] [--date YYYY-MM-DD]`. Il écrit
   `docs/releases/vX.Y.Z.md` et `vX.Y.Z.fr.md` : les sujets de commits depuis la version précédente, groupés par
   mot-clé. `--force` écrase des notes existantes.
4. Réécrivez les deux fichiers à la main, d'après l'historique réel, pour les joueurs : points forts, problèmes connus,
   notes de mise à jour. Écrivez le fichier français en français.
5. Lancez `node tools/new_release_notes.cjs --index` pour régénérer `CHANGELOG.md`.
6. Lancez `node tools/release_notes.test.cjs`.

`tools/build_release.cjs --version X.Y.Z` fait les étapes 1 et 2. Le dossier et le zip de version portent le numéro de
l'addon.

`release_notes.test.cjs` vérifie :

- que les deux langues existent ;
- le commentaire `eem-release` et la ligne de résumé ;
- qu'aucun texte de remplissage ne reste ;
- que les deux fichiers ont le même nombre de sections.

<a id="what-does-the-eem-release-marker-mean"></a>

### Que veut dire le marqueur `eem-release` ?

C'est la première ligne de chaque fichier de notes, et les outils la lisent.

```text
<!-- eem-release: version=0.7.0 date=2026-12-09 status=draft -->
```

| Partie | Sens |
|---|---|
| `status=draft` | notes en cours d'écriture ; `tools/build_release.cjs` avertit tant qu'il est là |
| `status=released` | notes définitives : à poser à la publication |
| `date` | la date de publication, pas celle du jour où vous avez commencé à écrire |

<a id="docs-check"></a>
<a id="docs-check-what-does-it-fail-on"></a>

## Vérification de la doc : quand échoue-t-elle ?

`node tools/docs_check.cjs` échoue quand :

- une page n'existe que dans une langue, ou un lien relatif ou une ancre est mort ;
- une page nomme un fichier, une fonction, une commande ou une option qui n'existe plus ;
- un texte en gras de `docs/user` ou `docs/dev` n'est pas un libellé de l'interface (une valeur de
  `i18n/strings.json` dans la langue de la page, ou listé dans une ligne `<!-- ui-extra: ... -->` pour les libellés
  de Windows, d'Arma ou de Steam) ;
- les listes de pages de `mkdocs.yml` et de `tools/site_docs/nav.cjs` divergent ;
- le numéro de version de `docs/user/install.md` diffère de `version.json`, ou les notes de cette version manquent.

Elle tourne dans `node tools/verify_release.cjs` : une version ne peut pas être vérifiée avec une doc périmée. Le site
doit aussi se construire : `python -m mkdocs build --strict` échoue au moindre avertissement
([Compilation](build.fr.md#le-site-de-la-doc)).

Quand une version change un libellé du panneau, une commande ou une option, mettez la page à jour dans les deux
langues avant de poser l'étiquette.

<a id="checks-before-building"></a>
<a id="what-must-pass-before-building"></a>

## Que faut-il réussir avant de construire ?

Les vérifications, l'autotest et un test à deux PC.

1. Lancez `node tests/run.ts`, `cd tests && ./node_modules/.bin/tsc --noEmit -p tsconfig.json`,
   `node tools/module_shape.cjs`, `node tools/check_encoding.cjs` et `node security/gate.test.mjs`. Tout doit passer.
2. Lancez l'autotest dans Eden : `python tools/pack_pbo.py --force-autotest`, puis `tools\test_game.bat`. Attendez
   `DONE ... fail=0` et aucune erreur dans le RPT ([Tests](testing.fr.md#engine-autotest)).
3. Testez sur deux PC, un hôte et un invité.

Un seul PC ne fait pas tourner deux jeux Arma de façon fiable (AGENTS.md 4.24) : un essai sur un PC ne remplace jamais
l'étape 3.

<a id="build"></a>
<a id="how-do-i-build-a-release"></a>

## Comment construire une version ?

Lancez `tools\build_release.bat`. Il lance `node tools/build_release.cjs`, qui enchaîne chaque étape dans l'ordre.

| Étape | Sautée par |
|---|---|
| Vérifier les outils de build | |
| Version (`--version x.y.z` la monte) | |
| Construire l'extension (`extension\build.bat`) | `--skip-dll` |
| Empaqueter l'addon (`tools/pack_pbo.py`) | `--skip-pack` |
| Construire les programmes Rust : serveur, ligne de commande, appli (`tools/build_rust.cjs`) | `--skip-rust` |
| Construire exécutables et installeurs (`tools/build_all.cjs`) | `--skip-nsis`, `--skip-msi`, `--skip-bi`, `--skip-linux`, `--skip-win`, `--skip-zip`, `--skip-installers` (= `--skip-nsis --skip-msi`) |
| Assembler les dossiers Workshop (`tools/workshop.cjs`) | `--skip-workshop` |
| Générer le journal des changements | |
| Assembler le dossier et le zip de version (`tools/release_all.cjs`) | |
| Vérifier la version (`tools/verify_release.cjs --install`, avec `--wsl` sauf `--no-wsl`, le passage BetterInstaller sauf `--no-bi`) | `--skip-verify` |

Des notes de version manquantes arrêtent le build. Rien n'est signé sans clé configurée, et rien n'est commité,
étiqueté ni publié.

| Sortie | Emplacement |
|---|---|
| Dossier de version | `dist/release/EEM-<v>/` |
| Zip et son hachage | `dist/EEM-<v>-all.zip` et `.sha256` |
| Zip du mod pour la mise à jour de l'appli, son hachage, les sommes | `dist/EEM-<v>.zip`, `EEM-<v>.zip.sha256`, `dist/SHA256SUMS` |
| Journal des changements | `dist/CHANGELOG-<v>.md` |
| Dossiers Workshop | `build/@EEM-workshop` (à envoyer), `build/@EEM-workshop-full` |

La version livre le serveur Rust (`server-rs`), sa ligne de commande et l'appli native (`app-native`), sous les noms
que leur donne `tools/lib/rust_bins.cjs` ([Compilation](build.fr.md#the-eem-app)). Rien dedans ne demande Node ni un
autre environnement d'exécution.

??? info "Autres options de `build_release.cjs`"
    | Option | Effet |
    |---|---|
    | `--fast` | garde ce qui est construit ; ne fait qu'assembler et vérifier |
    | `--allow-missing-notes` | des notes de version manquantes ne font qu'avertir |
    | `--allow-unsigned` | construit les dossiers Workshop sans signature valide, bien marqués : ne les envoyez jamais |
    | `--open` | ouvre le dossier de sortie à la fin |
    | `--no-color` | texte brut (aussi `NO_COLOR=1`) |
    | `--out DOSSIER` | tout dans DOSSIER au lieu de dist/ et build/ : le mod empaqueté (`DOSSIER/mod/@EEM`), les programmes Rust, les installeurs, le dossier de version, les dossiers Workshop |
    | `--target-dir DOSSIER` | le dossier de sortie de cargo |
    | `--no-sign` | garde la signature faite par `pack_pbo.py` au lieu de signer à nouveau |
    | `--no-fetch` | saute `git fetch --tags` |

<a id="how-do-i-try-the-pipeline-without-touching-a-release"></a>

### Comment essayer la chaîne sans toucher une version ?

Passez `--out DOSSIER --target-dir DOSSIER --no-sign --no-fetch`. Avec les quatre, un passage laisse le dépôt
tranquille.

<a id="the-release-zip"></a>
<a id="what-is-in-the-release-zip-and-how-is-it-checked"></a>

### Que contient le zip de version, et comment est-il vérifié ?

`tools/release_all.cjs` l'assemble à partir de ce qu'a écrit `build_all.cjs`.

| Dossier | Contenu |
|---|---|
| `windows/` | installeurs, `install.bat`, le dossier de l'appli (`EEM.exe`, `eem-server.exe`, `cli\eem.exe`, `setup\cloudflared.json`), le mod |
| `linux/` | `eem-server` et `eem` statiques, `install.sh`, unité systemd, configuration d'exemple |
| `docker/` | les fichiers du conteneur |
| `cli/` | `eem.exe` et `eem`, avec les enveloppes `eem.bat` et `eem.sh` |
| `docs/`, textes légaux | |

Les fichiers texte d'`installer/kit/` reçoivent les bonnes fins de ligne : CRLF pour `.bat`, `.ps1` et `.txt`, LF pour
le reste.

`node tools/verify_release.cjs [--install] [--no-bi] [--wsl] [--no-portable] [--dist DIR]` vérifie le zip et finit par
`RELEASE VERIFY OK`. Pour ajouter une vérification, ajoutez une ligne `check(condition, 'message')` dans la fonction
correspondante, ou un chemin à sa liste `REQUIRED`.

??? info "Ce que vérifie `verify_release.cjs`"
    | Mode | Vérifications |
    |---|---|
    | toujours | le fichier `.sha256` à côté, la structure attendue et rien de l'appli Node 0.6, la ressource de version de l'appli, aucun nom ni contenu de fichier secret, `SHA256SUMS`, les fins de ligne, les shebangs, les modes unix, les icônes des exécutables, la vérification de la doc |
    | `--install` | `windows\install.bat` puis `uninstall.bat` contre un faux dossier Arma dans le dossier temporaire ; un contrôle de santé du serveur installé et `cli\eem.exe status` ; une installation silencieuse de l'installeur BetterInstaller |
    | `--no-bi` | saute le passage BetterInstaller : il écrit pour de vrai une entrée HKCU dans Applications et fonctionnalités et un raccourci du menu Démarrer, que sa désinstallation retire |
    | `--wsl` | `linux/install.sh --user` sous WSL, un contrôle de santé du serveur et `eem status` par le lien installé, puis la désinstallation |
    | toujours, sauf `--no-portable` | `dist/EEM-<v>.zip` tel que le lit la mise à jour de l'appli : son `.sha256`, sa ligne dans `dist/SHA256SUMS`, les noms des entrées, la compression, et le même `eem.pbo` que le dossier de version. `build_release.cjs --skip-zip` passe `--no-portable` |

<a id="the-portable-zip"></a>
<a id="how-do-i-build-the-portable-zip"></a>

### Comment construire le zip portable ?

Lancez `node tools/release.cjs [--no-pack] [--out DIR]`. Il demande `dist/rust/windows` (`node tools/build_rust.cjs`).

Il écrit le dossier `EEM-<v>` et `EEM-<v>.zip` : `@EEM` avec le dossier de l'appli dans `@EEM\bin` (là où l'extension
du jeu cherche d'abord), les guides, `Start EEM.bat`, `Start EEM Server.bat` et `SHA256SUMS`. Rien à installer, aucun
environnement d'exécution.

`node tools/release_verify.cjs` le vérifie sous Windows et finit par `VERIFY OK` :

1. liste des fichiers, aucun secret, `SHA256SUMS`, la ressource de version de l'appli ;
2. démarre `@EEM\bin\eem-server.exe` depuis le dossier extrait ;
3. interroge `/v1/health` et `/v1/info`, et lance `cli\eem.exe status` contre lui.

<a id="which-hash-does-the-apps-update-need"></a>

### Quel hachage la mise à jour de l'appli demande-t-elle ?

Un SHA-256 de `EEM-<v>.zip` qu'elle trouve sur la version GitHub. Sans lui, Aide > Mises à jour ne propose jamais
de mettre à jour un `@EEM` local : elle ouvre la page de la version à la place.

L'appli (`app-native/src/core/update.rs`) prend le premier de ceux-ci :

1. l'empreinte `sha256:` que GitHub calcule pour `EEM-<v>.zip` envoyé ;
2. le fichier `EEM-<v>.zip.sha256` ;
3. le fichier `SHA256SUMS`.

Les deux fichiers portent des lignes `<64 hex>  EEM-<v>.zip` (ou `<hex> *<nom>`). `tools/release.cjs` écrit le
`.sha256`, `tools/build_all.cjs` écrit `dist/SHA256SUMS`, et `tools/verify_release.cjs` les vérifie contre le zip.

`.github/workflows/release.yml` construit ce zip sur une étiquette `v*`, sur une machine Windows, et le dépose comme
artefact du workflow. Il ne signe ni ne publie. Il n'a pas tourné depuis son passage aux programmes Rust.

<a id="what-must-never-be-in-a-zip"></a>

### Qu'est-ce qui ne doit jamais être dans un zip ?

`admin.token`, `eem-server.json`, `.env`, données du serveur, journaux, clés, et fichiers `.bikey` ou `.bisign` hors du
mod.

<a id="signing"></a>
<a id="signing-how-is-a-release-signed"></a>

## Signature : comment une version est-elle signée ?

Avec `node tools/sign_pbo.cjs` et la clé privée du projet. Un serveur qui vérifie les signatures ne charge le mod que
si chaque PBO a un `.bisign` correspondant et que le serveur a le `.bikey` correspondant.

| Fichier | Emplacement | Livré |
|---|---|---|
| `EEM.biprivatekey` | hors du dépôt | jamais |
| `EEM.bikey` | `keys/` du dépôt (la copie versionnée), puis `keys/` du mod et du dossier Workshop | oui, clé publique |
| `eem.pbo.EEM.bisign` | à côté d'`eem.pbo` dans `addons/` | oui |

```powershell
$env:EEM_SIGN_KEY = "C:\Users\you\keys\EEM.biprivatekey"
node tools/sign_pbo.cjs                          # signe build/@EEM, copie EEM.bikey dans keys/, vérifie
node tools/sign_pbo.cjs --check                  # vérifie seulement, sans clé
node tools/sign_pbo.cjs build\@EEM-workshop --check
```

Les outils sont les Arma 3 Tools de Steam, dossier `DSSignFile` (`DSSignFile.exe`, `DSCheckSignatures.exe`,
`DSCreateKey.exe`). `tools/sign_pbo.cjs` les trouve par `EEM_DSSIGN_DIR`, puis la clé de registre des Arma 3 Tools
(`HKCU\Software\Bohemia Interactive\arma 3 tools`, valeur `path`), puis le dossier Steam par défaut.

<a id="where-does-the-private-key-come-from"></a>

### D'où vient la clé privée ?

De la première source renseignée. Seul son nom de fichier est jamais affiché.

1. `EEM_SIGN_KEY` : le chemin complet du `.biprivatekey`.
2. `tools/signing.local.json` (ignoré par git) : `{ "privateKey": "C:\\...\\EEM.biprivatekey" }`.
3. `%LOCALAPPDATA%\EEM\signing.json`, même forme.

La clé doit exister, finir par `.biprivatekey` et se trouver hors du dépôt. Sans clé, la signature s'arrête avec le
code de sortie 1.

<a id="does-packing-sign-the-mod"></a>

### L'empaquetage signe-t-il le mod ?

Oui, quand une clé est configurée. `python tools/pack_pbo.py` copie `keys/EEM.bikey` dans `build/@EEM/keys/` et signe
de nouveau `build/@EEM` après chaque réempaquetage (`--after-pack`).

- Sans clé, il affiche `UNSIGNED` et avertit si une signature périmée reste. Le build Workshop suivant la refuse.
- `--unsigned` saute la signature exprès (tests, clone neuf) et le dit.

<a id="how-is-the-first-key-made"></a>

### Comment la première clé est-elle créée ?

Une fois, par le propriétaire : `DSCreateKey.exe EEM` dans un dossier hors du dépôt. Sauvegardez `EEM.biprivatekey`.

Gardez la même clé pour chaque version. Une nouvelle clé fait refuser le mod par chaque serveur qui fait confiance à
l'ancien `.bikey`, et il faudra l'expliquer à chaque administrateur de serveur.

<a id="what-blocks-a-workshop-build"></a>

### Qu'est-ce qui bloque un build Workshop ?

Une signature absente ou mauvaise. `node tools/workshop.cjs` signe le dossier assemblé quand une clé est configurée ;
sans clé, il ne garde la signature existante que si elle se vérifie. Il refuse (code 1) quand :

- un PBO n'a pas de `.bisign`, ou un `.bisign` est plus ancien que son PBO ;
- aucun `.bikey` de `keys/` ne correspond ;
- `DSCheckSignatures -deep` rejette un fichier ;
- un `.biprivatekey` traîne dans `keys/`.

`--allow-unsigned` transforme le refus en avertissement, pour un envoi de test privé seulement.

<a id="mod-metadata"></a>
<a id="which-mod-metadata-does-arma-read"></a>

## Quelles métadonnées du mod Arma lit-il ?

`mod.cpp`, `CfgMods` et `CfgPatches`, tous générés depuis `version.json`.

| Exigence | Emplacement |
|---|---|
| `$PBOPREFIX$` | écrit par `tools/pack_pbo.py` (`eem`) |
| `mod.cpp` avec nom, auteur, logos | `tools/mod.cpp`, copié à côté d'`addons/` |
| `CfgMods` | `addon/config.cpp` |
| `CfgPatches` `name`, `author`, `versionStr` | `addon/config.cpp` |
| `requiredAddons[] = {"3DEN"}` | se charge après l'addon 3DEN |
| `requiredVersion = 2.22` | version minimale d'Arma |

`versionStr` est envoyé en `eemVersion` à l'entrée en session (`EEM_fnc_netConnect`). Le serveur refuse une version
majeure différente avec `incompatible-eem`. Les deux viennent de `version.json` via `tools/gen_version.cjs`.

`meta.cpp` n'est pas dans le dépôt : Steam l'écrit dans le dossier abonné.

<a id="main-menu-presentation"></a>
<a id="main-menu-presentation-where-do-the-icon-strip-and-the-expansions-window-come-from"></a>

### Présentation dans le menu principal : d'où viennent la bande d'icônes et la fenêtre Extensions ?

De `mod.cpp`, que définit `tools/lib/modinfo.cjs` : liens, bouton d'action, noms des images, et textes construits
depuis `version.json` et `i18n/strings.json` (`eden.EEM_Mod*`, plus les clés des crédits `eden.EEM_ALine*` et
`eden.EEM_ALink*`).

`node tools/gen_dock.cjs` en écrit trois choses :

- `tools/mod.cpp`, en anglais. Aucune source ne dit que les clés `$STR` sont résolues dans `mod.cpp`, donc aucune n'y
  est utilisée.
- Le bloc `CfgMods` d'`addon/config.cpp`, entre les marqueurs `EEM-MOD`.
- Les entrées `STR_EEM_mod_*` d'`addon/stringtable.xml`, en anglais et en français.

`gen_dock --check` échoue quand l'une d'elles est périmée. `tests/modinfo.test.ts` vérifie que les deux fichiers
portent la version, chaque lien et la même action, que les crédits d'Eden copient les mêmes adresses, et que chaque
image existe à la taille déclarée.

??? info "Ce que montre la fenêtre Extensions (`RscDisplayModLauncher` dans `ui_f.pbo`)"
    - L'image est un contrôle 2:1 qui garde les proportions, environ 780 x 390 pixels en 1080p.
    - L'aperçu est du texte structuré dans un groupe défilant. Il porte `<br/>`, `<t color>` et `<a href='...'>`.
    - Un seul bouton d'action ouvre la page des crédits du site, qui liste les liens Workshop, Discord, GitHub et
      Ko-fi. L'aperçu les liste aussi.
    - La fenêtre n'a aucun contrôle pour `overviewPicture`, `overviewFootnote` ou `author`, donc EEM ne les renseigne
      pas.

<a id="where-do-the-mods-images-come-from"></a>

### D'où viennent les images du mod ?

`python tools/gen_logo.py` les fabrique depuis les visuels existants, sans rien redessiner.

| Fichier | Taille | Usage | Source |
|---|---|---|---|
| `logo.paa` | 256 | icône de la bande | la marque, teinte `text.fg1` |
| `logo_over.paa` | 256 | icône de la bande sous la souris | la marque, teinte `accent.strong` |
| `logo_small.paa` | 64 | petit logo dans les listes | la marque, teinte `text.fg0` |
| `picture.paa` | 1024 x 512 | l'image de la fenêtre | le logotype (marque et « EEM ») sur de légères courbes de niveau, `assets/wordmark/eem-wordmark-topo.png` |

- Chaque image est un PAA DXT5 aux côtés en puissance de deux.
- Les fichiers sont dans `assets/arma/` et sont copiés à côté de `mod.cpp`.
- `CfgMods` pointe vers des copies dans le PBO (`addon/data/mod_*.paa`) : il ne dépend pas du nom de dossier que Steam
  donne au mod.
- `tools/workshop.cjs` exige chaque fichier que `mod.cpp` nomme.

<a id="workshop-folders"></a>
<a id="what-goes-in-the-workshop-folders"></a>

## Que contiennent les dossiers Workshop ?

Le mod plus le dossier de l'appli. `tools/workshop.cjs [--full] [--lean] [--dist DIR] [--out DIR]` assemble
`build/@EEM-workshop` (l'envoi public) et `build/@EEM-workshop-full` (le même contenu sous un ancien nom). `--lean` ou
`--full` n'en construit qu'un.

Chacun contient `mod.cpp`, les logos, `eem.pbo` dans `addons/`, `EEM_x64.dll`, `keys/EEM.bikey`, et `bin/` : le dossier
de l'appli produit par `tools/build_rust.cjs` (`EEM.exe`, `eem-server.exe`, `cli\eem.exe`, `setup\cloudflared.json`).

| Règle | Pourquoi |
|---|---|
| Le dossier de l'appli doit contenir les quatre fichiers | sans `bin\eem-server.exe` le jeu ne peut pas héberger, sans `bin\EEM.exe` il ne peut pas ouvrir l'appli |
| `EEM.exe` doit porter la ressource de version de cette version | un plus ancien est refusé |
| Aucun PBO sous `bin/` | le Publisher refuse les PBO hors du `addons/` racine |
| La DLL d'extension est à la racine du dossier du mod | la signature du PBO ne la couvre pas |

<a id="the-workshop-item"></a>
<a id="the-workshop-item-which-item-does-every-upload-update"></a>

## L'objet Workshop : quel objet chaque envoi met-il à jour ?

L'objet 3848662766 : https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766. N'utilisez jamais la création
d'un nouvel objet dans le Publisher.

L'identifiant a un seul emplacement : `WORKSHOP_ID` dans `app-native/src/core/game.rs`. Ne le videz jamais.

| Lecteur | Comment |
|---|---|
| l'appli, pour trouver la copie abonnée | utilise la constante |
| `tools/workshop.cjs`, pour le `.vdf` de steamcmd | lit cette ligne de `game.rs` |
| les liens Workshop et discussion Steam de l'appli (`ui/mod.rs`) | un test dans `ui/mod.rs` échoue s'ils nomment un autre identifiant |

<a id="publish"></a>
<a id="publish-how-do-i-upload-to-the-workshop"></a>

### Publier : comment envoyer sur le Workshop ?

Par le propriétaire, connecté à Steam avec le compte qui possède l'objet. Avec l'Arma 3 Publisher :

1. Ouvrez Arma 3 Tools, puis Publisher.
2. Ouvrez l'objet 3848662766.
3. Dossier de contenu : `build\@EEM-workshop`. Aperçu : `assets\banner\eem-poster-steam.png`.
4. Note de modification : `EEM <version>`. Gardez le titre et la visibilité.
5. Publiez. Acceptez le contrat du Steam Workshop si Steam le demande.

Les textes de la page (description et anciennes notes de modification, en BBCode, anglais et français) sont gardés dans
`docs/workshop/`. Le site ne les publie pas.

Avec steamcmd, `node tools/workshop.cjs --vdf` écrit `build\workshop_item.vdf` : appid 107410, l'identifiant de
l'objet, le dossier de contenu, l'aperçu, la note de modification, pas de ligne de visibilité.

```powershell
steamcmd +login <steam user> +workshop_build_item "C:\full\path\to\EEM\build\workshop_item.vdf" +quit
```

steamcmd demande lui-même le mot de passe et le code Steam Guard. Ne les écrivez jamais dans un fichier.

<a id="hand-over"></a>
<a id="hand-over-what-goes-on-the-github-release"></a>

### Remise : que met-on sur la version GitHub ?

Toujours cinq fichiers : `EEM-<v>-all.zip` et son `.sha256`, `EEM-<v>.zip` et son `.sha256`, et `dist/SHA256SUMS`.
Avec eux, chaque paquet vers lequel pointent les boutons de téléchargement du site : `EEM-<v>-installer.exe`,
`EEM-<v>-setup.exe`, `EEM-<v>.msi`, `eem-server-<v>-linux.tar.gz` et, s'il a été construit,
`eem-app-<v>-linux-x64.tar.gz`. Un bouton dont le fichier n'est pas sur la version mène à une page introuvable :
créez donc la version avant que le site soit en ligne.
`build_release.cjs` affiche la liste à la fin. Sans `EEM-<v>.zip` et un hachage pour lui, l'appli ne peut pas mettre
à jour une copie locale ([Quel hachage la mise à jour de l'appli demande-t-elle ?](#which-hash-does-the-apps-update-need)).
Ne donnez jamais un `admin.token`.

<a id="constraints"></a>
<a id="what-limits-does-a-release-carry"></a>

## Quelles limites une version porte-t-elle ?

| Limite | Pourquoi |
|---|---|
| Arma tourne sans BattlEye | BattlEye n'accepte pas `EEM_x64.dll`, qui n'est pas signée. L'appli ne passe jamais `-useBE` ; via Steam, elle passe `-noLauncher` |
| SmartScreen et certains antivirus peuvent avertir | `EEM.exe`, `eem-server.exe` et `cli\eem.exe` ne sont pas signés |
| Chaque mise à jour renvoie `bin/`, environ 11 Mo | le dossier est autonome : un joueur ne télécharge jamais l'appli à part |
