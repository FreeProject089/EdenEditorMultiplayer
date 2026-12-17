# Compilation

!!! abstract "En bref"
    Tout ce qu'EEM livre se construit par des scripts de `tools/` : pas de build npm, pas d'étape réservée à la CI.
    Pour essayer un changement SQF, lancez `python tools/pack_pbo.py --install`. Pour tous les livrables d'une
    version, lancez `tools\build_release.bat`.

<a id="the-two-builds-you-will-actually-run"></a>
<a id="which-build-do-i-run"></a>

## Quel build lancer ?

Deux builds couvrent presque tout. Construisez une pièce seule quand elle seule a changé (sections suivantes).

| Vous voulez | Lancez |
|---|---|
| essayer un changement SQF dans Eden | `python tools/pack_pbo.py --install` (construit `build/@EEM` et le copie à côté d'Arma 3) |
| lancer l'autotest | `python tools/pack_pbo.py --force-autotest` (construit `build/@EEM-TEST`) |
| construire tous les livrables d'une version | `tools\build_release.bat` |

Quel outil de `tools/` fait quoi, avec tous ses arguments : [tools/README.fr.md](../../tools/README.fr.md).
`tools\dev.bat` les range par tâche et lance n'importe lequel (`tools\dev.bat help`).

La publication est dans [Publication](release.fr.md). Les règles de code et les pièges du moteur sont dans
[AGENTS.md](../../AGENTS.md).

<a id="requirements"></a>
<a id="what-do-i-need-installed"></a>

## Que faut-il installer ?

Node et Python pour presque tout ; le reste seulement pour la pièce qu'il construit.

| Outil | Version | Sert à |
|---|---|---|
| Node.js | 22.18 ou plus | tests, tous les scripts de `tools/` |
| Python | 3.10 ou plus | `tools/pack_pbo.py`, les outils d'image, le site de la doc |
| Arma 3 | Steam | l'autotest moteur seulement |
| `tsc` | dépendance de dev de `tests/` | vérification des types |
| MSVC (outils de build C++ de Visual Studio) | 2022 ou plus | la DLL de l'extension |
| Rust (cargo) | stable | `server-rs/` et `app-native/`, les programmes livrés ; cible `x86_64-unknown-linux-musl` pour le serveur Linux |
| NSIS 3, WiX v4 ou plus | | les installeurs `.exe` et `.msi` |

<a id="why-is-there-only-one-npm-install"></a>

### Pourquoi un seul `npm install` ?

Il sert à la vérification des types. Node exécute le TypeScript en retirant les types, sans étape de build : le code
d'exécution est donc en CommonJS ici (AGENTS.md section 3).

```powershell
cd tests
npm ci
./node_modules/.bin/tsc --noEmit -p tsconfig.json
```

`typescript` et `@types/node` n'existent que pour `tsc --noEmit`. Les tests eux-mêmes tournent sans aucun `node_modules`.

<a id="does-any-build-tool-reach-a-player"></a>

### Un outil de build arrive-t-il chez un joueur ?

Non. « Zéro dépendance à l'exécution » (AGENTS.md règle 3) concerne ce qui est livré. Ceux-ci restent sur la machine
de build :

- la vérification des types (`typescript`, `@types/node`) ;
- NSIS, WiX et BetterInstaller ;
- MkDocs pour la doc.

L'appli native compile une courte liste de crates dans son exécutable (`eframe`, `miniz_oxide`, `windows-sys`). Le
serveur Rust n'utilise que la bibliothèque standard, aucune crate tierce.

<a id="versions"></a>
<a id="how-do-i-change-a-version-number"></a>

## Comment changer un numéro de version ?

Modifiez `version.json`, puis lancez `node tools/gen_version.cjs`. Il contient les versions de l'addon, du serveur
et du lanceur, et le numéro de protocole. `node tools/version.test.mjs` échoue quand une constante générée s'en est
écartée.

<a id="the-mod"></a>
<a id="how-do-i-build-the-mod"></a>

## Comment construire le mod ?

Lancez `python tools/pack_pbo.py`. Il écrit `build/@EEM/addons/eem.pbo`.

```powershell
python tools/pack_pbo.py                    # build/@EEM/addons/eem.pbo
python tools/pack_pbo.py --install          # construit, puis copie @EEM dans le dossier du jeu
python tools/pack_pbo.py --force-autotest   # build/@EEM-TEST, la version d'autotest
python tools/pack_pbo.py --unsigned         # build/@EEM sans signature, dit dans la sortie (tests, clone neuf)
```

`build/` n'est pas dans git. Un clone neuf n'en a rien tant que cette commande n'a pas tourné ; chaque fichier qu'il
contient revient avec les commandes de cette page.

<a id="what-does-the-packer-do"></a>

### Que fait l'empaqueteur ?

1. Il parcourt `addon/` et ignore les fichiers qui commencent par un point.
2. Il écrit d'abord l'entrée `$PBOPREFIX$` : depuis un fichier `$PBOPREFIX$` du dossier de l'addon, sinon le nom du PBO (`eem`).
3. Il empaquette chaque addon de compatibilité officiel d'`addons/` dans son propre `eem_addon_<id>.pbo`, à côté d'`eem.pbo` ([Prise en charge des mods](mod-compat.fr.md)).
4. Il copie `EEM_x64.dll` à la racine du dossier du mod, là où Arma charge les extensions. Il n'écrit jamais dans la racine d'Arma.
5. Il copie `tools/mod.cpp` et ses images (`assets/arma/*.paa`) à côté d'`addons/` ; pour `@EEM`, aussi la clé publique `keys/EEM.bikey` dans `keys/`.
6. Il signe un build normal (pas `--unsigned`) par `node tools/sign_pbo.cjs <mod> --after-pack` ([Publication](release.fr.md#signing)).

Pour la DLL, il prend la plus récente de `build/dll/EEM_x64.dll` (votre build MSVC) et `prebuilt/EEM_x64.dll` (la
copie dans git), et affiche laquelle.

L'empaqueteur écrit lui-même le format PBO : entrées non compressées (chemin, taille, octets), un terminateur vide,
puis les données. Un PBO non signé se charge sans souci dans Eden en local ; un serveur avec `verifySignatures=2`
exige un `.bisign`.

<a id="why-must-i-install-the-build"></a>

### Pourquoi faut-il installer le build ?

Arma charge le mod depuis le dossier du jeu, pas depuis `build\@EEM`. Construire sans installer, c'est tester ce qui
s'y trouvait déjà : un autotest complet a déjà réussi contre un PBO vieux d'une heure.

- `--install` copie le dossier construit dans `EEM_ARMA_DIR` (par défaut `C:\Program Files (x86)\Steam\steamapps\common\Arma 3`).
- Il échoue si la DLL manque dans le mod installé.
- Il signale un `EEM_x64.dll` périmé à la racine d'Arma, qui peut masquer la copie du mod, et n'y touche pas.

`tools\build.bat` construit et installe d'un coup, puis compare les tailles construites et installées.

| Option de `build.bat` | Effet |
|---|---|
| `--test` | construit et installe aussi `@EEM-TEST` |
| `--clean` | supprime d'abord `build\` |
| `--run` | lance Arma avec `@EEM-TEST` après le build |

<a id="the-autotest-build"></a>
<a id="how-is-the-autotest-build-different"></a>

### En quoi la version d'autotest diffère-t-elle ?

Elle lance l'autotest à chaque ouverture d'Eden. `--force-autotest` écrit `build/@EEM-TEST/addons/eem.pbo` et
remplace la garde d'autotest de `addon/scripts/init3DEN.sqf` par `if (true) then {`.

- Sans elle, l'autotest attend l'attribut de mission `EEM_autotest`.
- L'empaqueteur s'arrête s'il ne trouve pas la garde : une version de test ne peut jamais, en silence, ne rien tester.
- La version de test n'est pas signée.

Son lancement est décrit dans [Tests](testing.fr.md#engine-autotest).

<a id="generated-parts-of-the-mod"></a>
<a id="which-mod-files-are-generated"></a>

### Quels fichiers du mod sont générés ?

Plusieurs fichiers d'`addon/`, et le build ne les régénère pas. Après avoir changé une source, lancez son générateur
et versionnez les deux.

| Vous avez changé | Lancez |
|---|---|
| `i18n/strings.json` ou un fichier de langue | `node tools/gen_i18n.cjs`, puis `node tools/gen_dock.cjs` |
| la disposition du panneau | `node tools/gen_dock.cjs` |
| `theme/tokens.json` | `node tools/gen_theme.cjs` |
| un addon officiel dans `addons/` | `node tools/gen_compat.cjs` |
| un fichier de l'identité sous `assets/` | `node tools/sync_assets.cjs` |

Tous sauf `gen_theme` acceptent `--check` : il n'écrit rien et échoue quand une sortie versionnée est périmée. Pour
le thème, `node tools/theme.test.mjs` fait ce travail. La liste complète des fichiers générés est dans
[Contribuer](contributing.fr.md#files-you-do-not-edit-by-hand).

<a id="configcpp"></a>
<a id="what-breaks-configcpp"></a>

### Qu'est-ce qui casse `config.cpp` ?

- Un tableau hérité du jeu de base fixé avec `=` au lieu de `+=` : il remplace le tableau et casse le menu natif.
- Dans un `ctrlMenuStrip`, un nom d'`items[]` sans classe : la config ne se charge plus.
- Une modification à la main entre `EEM-UI-BEGIN` et `EEM-UI-END` : ce bloc est écrit par `tools/gen_dock.cjs`.

`node tools/config_lint.cjs` vérifie le fichier entier. `node tools/check_dialog.cjs` vérifie que chaque contrôle
attendu par le code existe et que chaque bouton a un gestionnaire. Les pièges du parseur sont dans AGENTS.md 4.10 et
4.19.

<a id="server-address-in-the-mod"></a>
<a id="which-server-address-does-the-mod-use"></a>

### Quelle adresse de serveur le mod utilise-t-il ?

La première définie, dans cet ordre (`EEM_fnc_serverUrl`) :

1. l'intention de lancement écrite par l'appli ;
2. l'adresse tapée dans le panneau (variable de profil `EEM_serverUrl`) ;
3. l'attribut de mission `EEM_url` ;
4. `ws://127.0.0.1:8090`.

<a id="json-on-the-sqf-side"></a>
<a id="json-on-the-sqf-side-how-do-i-read-and-write-it"></a>

### JSON côté SQF : comment le lire et l'écrire ?

Lisez avec `EEM_fnc_jsonParse`. Écrivez avec `EEM_fnc_jsonEscape`, `EEM_fnc_valToJson` et les autres fonctions
`fn_*ToJson` ; le SQF n'a pas de bibliothèque JSON.

Toute chaîne venue de l'utilisateur passe par `EEM_fnc_jsonEscape`. Un seul guillemet brut donne une trame
malformée, et le serveur la jette.

Journalisez avec `diag_log text format ["[EEM] %1", _x];`. Sans `text`, la ligne du RPT sort entre guillemets et se
cherche moins bien.

<a id="the-extension"></a>
<a id="how-do-i-build-the-extension-dll"></a>

## Comment construire la DLL de l'extension ?

Lancez `extension\build.bat`. Il écrit `build\dll\EEM_x64.dll` (MSVC x64, lie ws2_32 et winhttp).

`extension/eem_extension.cpp` est la DLL que le SQF appelle par `"EEM" callExtension [...]` : transport WebSocket et
HTTP, surveillance des fichiers de mission, serveur local et tunnel. Son interface est dans
[Extension](extension.fr.md).

<a id="why-refresh-prebuilt-after-a-change"></a>

### Pourquoi rafraîchir `prebuilt/` après un changement ?

`prebuilt/EEM_x64.dll` est la seule DLL dans git : une machine sans MSVC (et le job de release sous Linux) en livre
quand même une. `build/dll/` n'est pas dans git. Après une modification d'`extension/eem_extension.cpp`,
rafraîchissez la copie dans le même commit :

```powershell
extension\build.bat
node tools/prebuilt_dll.cjs --update   # copie build\dll\EEM_x64.dll dans prebuilt\ et réécrit son tampon
```

`tools\check.bat` lance `node tools/prebuilt_dll.cjs`. Il échoue quand la source a changé après le tampon, ou quand la
DLL n'est pas celle que décrit le tampon.

Il ne peut pas prouver que la DLL vient de cette source (la sortie de MSVC change d'un build à l'autre) ; il attrape
l'oubli du rafraîchissement.

<a id="how-do-i-test-the-dll-outside-the-game"></a>

### Comment tester la DLL hors du jeu ?

Avec quatre auto-tests : `extension/ext_selftest.py`, `extension/server_selftest.py`, `extension/mfile_selftest.py`,
`extension/hosting_selftest.py`. Ils chargent `build\dll\EEM_x64.dll` par défaut ; sans MSVC, passez
`prebuilt\EEM_x64.dll` en argument.

<a id="the-servers"></a>
<a id="how-do-i-build-the-server"></a>

## Comment construire le serveur ?

Avec cargo, dans `server-rs/`. C'est lui qui est livré, et il n'utilise que la bibliothèque standard.

```powershell
cd server-rs
cargo build --release      # target\release\eem-server.exe, et eem.exe (la ligne de commande)
```

`--data DOSSIER` fixe le dossier de données. Chaque option et chaque variable d'environnement sont dans
[Serveur](server.fr.md).

<a id="how-do-i-build-the-linux-server"></a>

### Comment construire le serveur Linux ?

Depuis Windows, avec la cible musl et l'éditeur de liens fourni avec Rust (sans chaîne C) :

```powershell
rustup target add x86_64-unknown-linux-musl
node tools/build_rust.cjs          # écrit aussi dist/rust/linux/eem-server et eem
```

Détail et vérifications croisées : `server-rs/README.md` et [Serveur](server.fr.md#rust-server).

<a id="is-the-node-server-still-built"></a>

### Le serveur Node se construit-il encore ?

Non. Le serveur Rust l'a remplacé, et il a été retiré du dépôt en 0.7.0. La suite du protocole tourne seulement contre
le binaire Rust ; l'historique du serveur Node reste dans git.

<a id="the-eem-app"></a>
<a id="how-do-i-build-the-eem-app"></a>

## Comment construire l'appli EEM ?

Avec cargo, dans `app-native/`. Elle est livrée sous le nom `EEM.exe`.

```powershell
cd app-native
cargo run                  # build de debug, ouvre la fenêtre
cargo build --release      # target\release\eem-app.exe, livré sous le nom EEM.exe
cargo test
```

Son script de build fait deux choses :

- il embarque les guides dans l'ordre de `tools/site_docs/nav.cjs` : une page ajoutée là apparaît aussi dans l'appli ;
- il écrit la ressource de version Windows à partir de `version.json` (`launcher`). L'extension du jeu choisit le `EEM.exe` le plus récent qu'elle trouve d'après ce numéro.

Variables de test, captures et matrice de mise en page : `app-native/README.md`. L'appli elle-même est décrite dans
[L'appli EEM](app.fr.md). L'appli 0.6 (un service Node dans une enveloppe Tauri) a été retirée en 0.7.0.

<a id="which-program-names-ship"></a>

### Quels noms de programmes sont livrés ?

Ils sont décidés à un seul endroit, `tools/lib/rust_bins.cjs`, que lit chaque script de paquet. Le nom cargo reste
`eem-app`, pour ne jamais entrer en collision avec le `eem` du serveur dans un dossier cible partagé.

| Dans chaque paquet | Construit depuis |
|---|---|
| `EEM.exe` | `app-native` (`eem-app`) |
| `eem-server.exe` | `server-rs` (`eem-server`) |
| `cli\eem.exe` | `server-rs` (`eem`) ; dans `cli\` parce que `eem.exe` et `EEM.exe` sont le même nom sous Windows |
| `setup\cloudflared.json` | `installer/bi/setup/cloudflared.json`, l'unique épingle du tunnel ; l'appli et l'extension la lisent là |

`node tools/build_rust.cjs [--out DOSSIER] [--target-dir DOSSIER] [--skip-linux] [--skip-cargo]` construit les trois
programmes (profil release, `--locked`). Il vérifie la ressource de version de l'appli et range le dossier dans
`dist/rust/windows`, plus `dist/rust/linux` pour le serveur et la ligne de commande statiques.

<a id="le-site-de-la-doc"></a>
<a id="the-docs-site"></a>
<a id="how-do-i-build-the-docs-site"></a>

## Comment construire le site de la doc ?

Avec MkDocs, depuis la racine du dépôt. Passez `--strict` : le moindre avertissement fait échouer le build.

```powershell
python -m pip install -r requirements-docs.txt
python -m mkdocs build --strict      # zéro avertissement, sinon échec
python -m mkdocs serve               # aperçu en direct sur http://127.0.0.1:8000/docs/
```

- Source : du Markdown dans `docs/`, le thème Material et le module static-i18n, réglés dans `mkdocs.yml`.
- Sortie : `site/docs`.
- `tools/mkdocs/hooks.py` ajoute les encadrés à partir de simples citations, les diagrammes locaux, les pages légales en français et une politique de contenu stricte.
- `requirements-docs.txt` fixe les versions. Ces outils restent sur la machine de build.

La liste des pages vit à deux endroits : le `nav` de `mkdocs.yml` pour le site, et `tools/site_docs/nav.cjs` pour le
build de l'appli. `node tools/docs_check.cjs` échoue quand ils divergent, et pour bien d'autres raisons
([Publication](release.fr.md#docs-check)). Le reste du site web, hors de `site/docs`, est décrit dans
`site/README.md`.

<a id="every-distributable"></a>
<a id="how-do-i-build-every-distributable"></a>

## Comment construire tous les livrables ?

Construisez les programmes Rust, puis empaquetez-les.

```powershell
node tools/build_rust.cjs
node tools/build_all.cjs [--no-pack] [--skip nsis,msi,bi,linux,win,zip] [--out DOSSIER]
```

`build_all.cjs` prend les programmes dans `dist/rust`. Un outil de build absent saute sa sortie, nomme ce qui manque
et sort avec le code 1 : un build partiel ne passe jamais pour un build complet.

??? info "Sorties sous `dist/`"
    | Fichier | Ce que c'est |
    |---|---|
    | `EEM-<v>.zip` | dossier portable : le mod avec l'appli dans `@EEM\bin` (`tools/release.cjs`), rien à installer |
    | `EEM-<v>-installer.exe` | installeur BetterInstaller, l'installeur Windows principal (par utilisateur) |
    | `EEM-<v>-setup.exe` | installeur NSIS : mod, appli, serveur |
    | `EEM-<v>.msi` | installeur WiX, même contenu |
    | `EEM-win-x64.exe` | l'appli EEM |
    | `eem-server-win-x64.exe` | le serveur |
    | `eem-cli-win-x64.exe` | la ligne de commande |
    | `eem-server-linux-x64` | le serveur pour Linux x64, statique |
    | `eem-cli-linux-x64` | la ligne de commande pour Linux x64, statique |
    | `eem-server-<v>-linux.tar.gz` | le serveur et la ligne de commande statiques, `start.sh`, une unité systemd ; rien à installer |
    | `eem-app-<v>-linux-x64.tar.gz` | l'appli Linux avec `eem-server` et `eem`, `install-app.sh` (`tools/linux_app.cjs`, construite dans Docker) |
    | `eem-server-linux-arm64`, `eem-cli-linux-arm64` | le serveur et la ligne de commande pour Linux arm64, quand `build_rust.cjs` les a faits |
    | `EEM-<v>.zip.sha256` | le hachage du zip portable, lu par la mise à jour de l'appli ([Publication](release.fr.md#which-hash-does-the-apps-update-need)) |
    | `SHA256SUMS` | sommes de contrôle |

L'appli Linux n'est construite que si Docker tourne ; sans lui, `build_all.cjs` la signale comme non construite.

`tools/build_release.cjs`, qu'appelle `tools/build_release.bat`, enchaîne tout : extension, PBO, programmes Rust,
`build_all.cjs`, dossiers Workshop, journal des changements, dossier de version et vérification
([Publication](release.fr.md)).

<a id="windows-installers"></a>
<a id="windows-installers-how-are-they-built"></a>

## Installeurs Windows : comment sont-ils construits ?

Trois sortent du build, plus un fichier batch copié depuis le kit. Aucun n'est signé.

| Installeur | Construit par | Définition |
|---|---|---|
| BetterInstaller `EEM-<v>-installer.exe` | `node tools/build_installer.cjs [--stage DIR] [--out DIR] [--rebuild-engine]` | `installer/bi/installer.toml` |
| NSIS `EEM-<v>-setup.exe` | `build_all.cjs` | `installer/eem.nsi` |
| WiX `EEM-<v>.msi` | `build_all.cjs` | `installer/eem.wxs` |
| batch, dans le dossier de version | copié depuis le kit | `installer/kit/windows/install.bat` |

<a id="what-does-each-installer-do"></a>

### Que fait chaque installeur ?

- BetterInstaller installe par utilisateur. Les étapes qu'il ne sait pas faire passent par des scripts du contenu : `setup\finish-setup.cmd`, `setup\get-cloudflared.cmd`, `setup\remove-mod.cmd`.
- NSIS met le mod dans `<Arma 3>\@EEM`, et l'appli et le serveur dans `Program Files\EEM`. Le MSI a le même contenu.
- NSIS et le MSI demandent les droits d'administrateur. Ils trouvent Arma par la clé de registre de Bohemia, les clés Steam et chaque bibliothèque Steam.
- Aucun installeur n'ajoute de règle de pare-feu.

<a id="how-do-i-install-silently"></a>

### Comment installer en silence ?

| Installeur | Commande |
|---|---|
| NSIS | `setup.exe /S /ACCEPT=1 /ARMA="D:\Games\Arma 3" [/CLOUDFLARED=1] [/DESKTOP=0] /D=C:\Where\EEM` |
| MSI | `msiexec /i EEM-<v>.msi /qn ACCEPTTERMS=1 ARMADIR="D:\Games\Arma 3" INSTALLMOD=1 INSTALLFOLDER="C:\Tools\EEM"` |

Pour NSIS, `/D=` vient en dernier. Sans `/ACCEPT=1`, le code de sortie est 11.

<a id="how-do-i-check-what-was-built"></a>

### Comment vérifier ce qui a été construit ?

Lancez `node tools/verify_dist.cjs [--wsl]`.

1. Le serveur répond à `/v1/health`.
2. L'installeur NSIS s'installe en silence dans un dossier temporaire, avec un faux dossier Arma.
3. `eem-server.exe`, `cli\eem.exe status` et `EEM.exe --eem-server` installés répondent.
4. Il se désinstalle.

`--wsl` lance aussi le binaire Linux et l'archive sous WSL.

<a id="where-do-the-installer-tools-come-from"></a>

### D'où viennent les outils des installeurs ?

| Outil | Où il est trouvé |
|---|---|
| BetterInstaller | cloné et construit une fois avec cargo dans `~/.eem-tools/BetterInstaller` (`BETTERINSTALLER_HOME`, ou `BPKG` et `BETTERINSTALLER_EXE` pour des binaires existants) |
| NSIS 3 | `NSIS_HOME`, `PATH`, `Program Files (x86)\NSIS`, scoop, choco ou `~/.eem-tools/nsis-*` |
| WiX | `dotnet tool install --global wix`, puis `wix extension add -g WixToolset.UI.wixext`. `installer/eem.wxs` utilise la syntaxe v4 |

<a id="reference"></a>

## Référence

- Pages du wiki Bohemia les plus utilisées : SQF Syntax, Arma 3: Commands, PreProcessor, HashMap, PBO File Format, Arma 3: mod.cpp, CfgPatches, Config Syntax, ctrlMenuStrip, Eden Editor.
- Retrait des types dans Node : https://nodejs.org/api/typescript.html.
