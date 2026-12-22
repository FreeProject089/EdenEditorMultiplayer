# Tests

!!! abstract "En bref"
    Seul un lancement du moteur prouve le comportement de l'addon : une ligne `DONE` de l'autotest sans erreur de
    script dans le RPT. Les autres couches prouvent le serveur, le protocole ou la forme statique du code. Lancez
    `tools\check.bat` avant de pousser.

<a id="which-test-proves-what"></a>

## Quel test prouve quoi ?

Choisissez la couche qui couvre votre changement. Seules les cinq dernières demandent Arma.

| Couche | Commande | Arma requis |
|---|---|---|
| Protocole et serveur | `node tests/run.ts` | non |
| Vérification des types | `cd tests && npm ci`, puis `./node_modules/.bin/tsc --noEmit -p tsconfig.json` | non |
| Crates Rust | `cargo test` dans `server-rs`, `eem-common`, `app-native` | non |
| Vérifications statiques | `tools\check.bat` | non |
| Sécurité | `node security/gate.test.mjs`, `node security/semgrep-sqf.test.mjs`, `node security/pentest.mjs` | non |
| Benchmarks et capacité | `node bench/capacity.mjs --quick` | non |
| Autotest moteur | `tools\test_game.bat` | oui |
| Test en direct avec un pair scripté | `tools\test_live.bat` | oui |
| Deux instances sur un PC | `tools\test_duo.bat` | oui |
| Test en binôme | `node tests/eden_pair.ts` | oui |
| Liste de vérifications manuelles dans Eden | `tests/eden_manual/EDEN_MANUAL_TESTS.md` | oui |

<a id="protocol-and-server-tests"></a>
<a id="how-do-i-run-the-protocol-and-server-tests"></a>

## Comment lancer les tests du protocole et du serveur ?

Lancez `node tests/run.ts` avant chaque commit. Il lance le palier rapide contre le serveur Rust.

```powershell
node tests/run.ts                       # palier rapide, avant chaque commit
node tests/run.ts --slow                # palier lent seulement : stress et scénarios en taille réelle
node tests/run.ts --all                 # les deux paliers
node tests/run.ts --only=sync,gitops    # sous-chaînes de nom ; --skip=stress ; --list affiche le plan
node tests/run.ts --jobs=1              # un fichier à la fois (par défaut : jusqu'à 4 en parallèle)
node tests/run.ts --verbose             # affiche la sortie de chaque fichier (par défaut : seulement en cas d'échec)
node tests/run.ts --json=out.json       # durées pour les scripts ; --results=file.md écrit le rapport ailleurs
```

Chaque ligne de sortie affiche PASS, SKIP ou FAIL, la durée et le fichier. Un échec affiche la fin de la sortie du
fichier.

Le résumé liste les dix fichiers les plus lents, ceux qui n'ont rien lancé (un message commençant par
`SKIP`) et ceux qui ont laissé des fichiers temporaires.

<a id="how-does-the-runner-keep-files-apart"></a>

### Comment le lanceur isole-t-il les fichiers ?

Chaque `tests/*.test.ts` tourne dans son propre processus, avec son propre serveur sur un port libre et son propre
dossier temporaire. Un fichier qui se bloque ou qui fuit ne peut pas contaminer le suivant.

| Un fichier est | Comment il tourne |
|---|---|
| un module (`module.exports = { test }`) | il reçoit le port de ce serveur |
| un script sans `module.exports` | jugé sur son code de sortie, avec un port libre dans `EEM_TEST_PORT` |

| Marqueur dans le fichier | Effet |
|---|---|
| `slow: true` dans `module.exports`, ou `@tier slow` | le place dans le palier lent |
| `@serial` | le lance seul après le lot parallèle, pour les fichiers sensibles au timing |

<a id="which-server-exit-codes-and-timeouts-does-it-use"></a>

### Quel serveur, quels codes de sortie, quels délais ?

Le serveur Rust, `server-rs/target/release/eem-server.exe`. Le lanceur le construit par `cargo build --release` s'il
manque, et le copie dans son dossier temporaire : une suite en cours ne verrouille jamais le fichier qu'écrit cargo.

| Réglage | Valeur |
|---|---|
| Serveur | le serveur Rust ; le serveur Node qu'il a remplacé a été retiré en 0.7.0, et `--node` avec lui |
| Pas de binaire | code 2 et un message clair quand cargo ne peut pas le construire |
| `tests/RESULTS.md` | réécrit seulement par un lancement complet, non filtré, sur le binaire par défaut ; pas par un lancement filtré ni avec `EEM_SERVER_BIN` |
| Codes de sortie | 0 tout est passé, 1 un fichier a échoué, 2 rien n'a tourné (un filtre qui ne trouve aucun fichier, un argument invalide, ou un plantage) |
| Délai par fichier | 120 s en rapide, 900 s en lent (`EEM_TEST_FILE_TIMEOUT_MS`, `EEM_TEST_SLOW_TIMEOUT_MS`) |
| Surveillance des blocages | fait échouer un fichier dont le fil principal est bloqué 20 s (`EEM_TEST_STALL_MS`) : boucle synchrone, regex catastrophique, microtâches sans fin |

<a id="another-server-binary"></a>
<a id="how-do-i-run-the-suite-against-another-server-binary"></a>

### Comment lancer la suite contre un autre binaire de serveur ?

Réglez `EEM_SERVER_BIN` sur cet exécutable (`tests/server_target.ts`). `EEM_SERVER_ARGS` ajoute des arguments en
tête, et `EEM_SERVER_OPTS` passe en JSON les réglages de test qui n'ont pas d'option.

```powershell
$env:EEM_SERVER_BIN = "C:\path\to\copy\eem-server.exe"
node tests/run.ts
```

!!! warning "Copiez d'abord le binaire"
    Sortez-le de `server-rs/target` avant d'y brancher la suite. Sous Windows, une copie en cours d'exécution
    verrouille le fichier, et le `cargo build` suivant échoue d'une façon qui ressemble à un problème de chaîne
    d'outils.

Chaque lancement ne teste le binaire que par le réseau, HTTP et sa ligne de commande. `SimEden` replie les ops avec le
modèle de référence de `tests/lib/model.ts`, et les tests unitaires Rust couvrent ce que le réseau n'atteint pas (chaque
test porté les nomme dans un commentaire).

<a id="main-files"></a>
<a id="which-test-file-covers-what"></a>

### Quel fichier de test couvre quoi ?

`tests/helpers.ts` contient les pièces communes ; chaque autre fichier couvre un domaine.

??? info "Fichiers de test principaux"
    | Fichier | Couvre |
    |---|---|
    | `tests/helpers.ts` | codec WebSocket, le client `SimEden`, fabriques d'ops, `waitFor`, `assertConverged` |
    | `sync.test.ts` | création, déplacement, rotation, suppression entre 2 et 3 clients ; arrivées et départs pendant l'édition |
    | `echo_loop.test.ts` | auto-acquittement, `operationId` en double, aucun écho renvoyé |
    | `reconnect.test.ts` | rattrapage depuis `since`, `resync.required` et le chemin par instantané |
    | `conflicts.test.ts` | transformations concurrentes, suppression contre modification, attribut contre transformation |
    | `snapshot.test.ts` | un instantané plus la suite égale une relecture complète |
    | `lobby.test.ts` | codes, mots de passe, capacité, rôles, versions, mods, exclusion, fermeture |
    | `gitops.test.ts` | diff, annulation, isolation et changement de branche, stratégies de fusion |
    | `branch_members.test.ts` | membres sur des branches différentes : ops, présence, verrous, fusions |
    | `data_loss_guards.test.ts` | instantanés automatiques au calme, restauration qui retire la plupart des entités, choix de fusion en bloc |
    | `trigger_sync.test.ts` | rotation des déclencheurs et des marqueurs envoyée en trois valeurs sur le réseau |
    | `chaos.test.ts`, `sync_chaos.test.ts` | latence, duplication, réordonnancement, pertes, jugés par rapport au serveur |
    | `scenarios.test.ts`, `stress.test.ts` | les quatre formes de salle, en petit (rapide) et en taille réelle (lent) |
    | `restart.test.ts` | arrêt brutal et redémarrage, reprise du JSONL |
    | `mfiles.test.ts`, `mfile_session.test.ts` | fichiers de mission : chemins, fusions, conflits, branches |
    | `preview_resume.test.ts` | retour après un aperçu Eden, sur le même socket et avec le jeton de reprise |
    | `tunnel_exposure.test.ts` | administration réservée aux requêtes vraiment locales derrière un tunnel |
    | `seat_proof.test.ts` | un membre qui revient par une autre adresse : relais, adresse du tunnel, copie de projet (`seat.prove`) |
    | `pump_contract.test.ts` | chaque fonction SQF de la boucle par image a un appelant |
    | `admin_auth.test.ts` | chaque route d'administration : le jeton l'ouvre ; sans identifiant, avec un mauvais jeton ou un code pour rejoindre, jamais de 2xx |
    | `protocol_compat.test.ts` | le protocole v:1 est additif : un type inconnu garde la connexion, les champs inconnus sont ignorés |
    | `pair_harness.test.ts` | lance `tests/eden_pair.ts` contre une doublure d'AT17 : passe sur un bon verdict, échoue sur un mauvais |

<a id="what-a-test-here-is"></a>
<a id="what-makes-a-test-worth-adding"></a>

### Qu'est-ce qui fait qu'un test vaut la peine ?

Il échoue pour une régression que quelqu'un pourrait vraiment introduire, et vous l'avez vu échouer. Cassez le
comportement une fois, dans une copie, et regardez-le passer au rouge.

- Il passe par une vraie interface : le réseau, HTTP, un appel de fonction avec de vraies entrées, un fichier généré.
- Chercher une chaîne dans un fichier source n'est pas un test, sauf pour fixer un contrat entre deux langages ou un piège listé dans AGENTS.md. Son message nomme alors le fichier et ce qu'il faut faire.
- Pas ici : une constante a sa valeur, une donnée de test est ce qu'elle est, un fichier mentionne un mot, une clé existe alors qu'un générateur échoue déjà sans elle, un instantané que tout le monde mettrait à jour.
- Aucun chemin, port ni délai fixe : utilisez `tmpDir()` et `until()` de `tests/helpers.ts`, un port libre, et attendez la trame. Aucune dépendance à un autre fichier ni à l'ordre. Les données aléatoires sont semées.
- Un échec montre ce qui était attendu et ce qui est venu. Un long fichier nomme l'étape qui a échoué.
- Un test qui ne peut pas tourner le dit avec un message commençant par `SKIP`, jamais par une réussite silencieuse.

<a id="scenarios-and-fault-injection"></a>
<a id="how-do-the-scenarios-test-bad-networks"></a>

### Comment les scénarios testent-ils les mauvais réseaux ?

`tests/scenarios.ts` donne à chaque client simulé son propre lien et juge la salle par rapport au serveur.

| Scénario | Salle | Lien |
|---|---|---|
| `many-users-good` | 50 clients (16 en palier rapide) | réseau local |
| `bad-link` | 4 clients (3) | 300 ms, 100 ms de gigue, 5 % de pertes |
| `mixed` | 12 clients (6) | une qualité de lien par client |
| `flappy` | 6 clients (4), certains coupés toutes les 250 ms pendant 80 ms | tempêtes de reconnexions |

Chaque scénario vérifie que l'empreinte de chaque client égale celle du serveur, et qu'aucune op n'est perdue,
dupliquée ou refusée. `tests/relay.ts` est un relais TCP semé, avec latence, gigue, pertes, duplication,
réordonnancement, plafonds de débit et coupures : un échec se rejoue à l'identique.

Ces tests prouvent que le serveur converge. Ils ne prouvent pas que le client SQF se comporte comme `SimEden`.

<a id="rust-crates"></a>
<a id="how-do-i-test-the-rust-code"></a>

## Comment tester le code Rust ?

Lancez `cargo test` dans `server-rs`, `eem-common` et `app-native` dès que vous touchez au Rust. Aucune tâche de CI
ne lance ces tests.

| Crate | Ce que couvrent ses tests |
|---|---|
| `server-rs` | protocole et routes d'administration |
| `eem-common` | le constructeur de rapport et ses cas de masquage |
| `app-native` | l'empreinte du tunnel, le hachage et les chemins |

La CI construit seulement `eem-server` et lance `cargo check` sur `eem-common` (depuis `tools\check.bat`). La
vérification croisée du serveur, c'est le lancement `EEM_SERVER_BIN` [plus haut](#another-server-binary).

<a id="static-checks"></a>
<a id="what-does-toolscheckbat-run"></a>

## Que lance `tools\check.bat` ?

Toutes les vérifications rapides, en une commande : lancez-la avant de pousser. `--slow` ajoute le palier lent,
`--pentest` le test d'intrusion actif du protocole (`security/pentest.mjs`).

??? info "Chaque vérification de `tools\check.bat`"
    | Domaine | Vérifications |
    |---|---|
    | Protocole | le palier rapide de `tests/run.ts` |
    | Types et forme | `tsc`, `tools/module_shape.cjs`, `cargo check` d'`eem-common` (sauté si cargo n'est pas dans le PATH) |
    | SQF et config | `tools/sqf_lint.cjs`, `tools/config_lint.cjs` |
    | Dialogues | types du protocole (`tools/check_protocol_kinds.cjs`), `tools/check_dialog.cjs` et son `--selftest`, unicité des idc (`tools/check_idc.cjs`) |
    | Thème et textes | `tools/theme.test.mjs`, `tools/i18n.test.mjs`, `node tools/gen_i18n.cjs --check` |
    | Environnement de l'installeur | `tools/bi_env.test.cjs` (l'environnement de recompilation de BetterInstaller) |
    | Addons de mods | `tools/compat_lint.cjs`, `node tools/gen_compat.cjs --check` |
    | Fichiers générés et copiés | `tools/dock_geometry.cjs`, `node tools/sync_assets.cjs --check` |
    | DLL de l'extension | `node tools/prebuilt_dll.cjs` et son `--selftest` |
    | Markdown et versions | `tools/markdown.test.mjs`, `tools/version.test.mjs`, `tools/version.selftest.cjs` |
    | Sécurité | `security/gate.test.mjs`, `security/semgrep-sqf.test.mjs`, `security/deps.test.mjs`, `security/deps.mjs` |
    | Surveillance de l'autotest | `tools/rpt_wait.test.mjs` |
    | Budgets et encodage | `node bench/bench.mjs budget`, `tools/check_encoding.cjs` |

<a id="benchmarks-and-capacity"></a>
<a id="how-do-i-measure-performance"></a>

## Comment mesurer les performances ?

Lancez les benchmarks, puis comparez avec les résultats précédents. Les résultats sont en JSON dans `bench/results/`.

```powershell
node bench/scenarios.mjs --samples 5      # les quatre formes de salle
node bench/load.mjs --samples 5           # montée en charge et contention
node bench/bench.mjs budget               # budgets statiques par image
node bench/compare.mjs --prev <dir> --cur bench/results
```

Un changement ne compte qu'une fois sorti de la bande de bruit (3 fois la MAD, avec un plancher par métrique) et passé
le seuil relatif : +35 % avertit, +100 % échoue.

<a id="how-do-i-find-how-many-users-a-server-holds"></a>

### Comment savoir combien d'utilisateurs tient un serveur ?

Lancez `bench/capacity.mjs`. Il démarre le serveur dans son propre processus, pilote de vrais clients WebSocket depuis
8 fils de travail, et monte la charge jusqu'à ce qu'une étape échoue.

```powershell
node bench/capacity.mjs --quick            # environ 2 min, jusqu'à 192 utilisateurs
node bench/capacity.mjs --full             # environ 12 min, jusqu'à 1024 utilisateurs
node bench/capacity.mjs --shape B,C --steps 128,256,384 --window 10
node bench/capacity.mjs --full --prof DIR  # profil CPU du serveur
```

| Utilisateur simulé | Charge |
|---|---|
| Présence | 2 Hz |
| Ops | environ 3 par seconde, avec des rafales |
| Glisser | 10 Hz, toutes les 6 s |

Une étape échoue quand le p95 de diffusion dépasse 250 ms, ou à la moindre erreur. Le banc lance le binaire Rust
(`EEM_SERVER_BIN`, sinon la version release) et lit son processeur et sa mémoire auprès du système ; le serveur n'a pas
de boucle d'événements, la colonne du retard affiche donc 0.

<a id="capacity"></a>
<a id="reference-results"></a>
<a id="what-capacity-has-been-measured"></a>

### Quelle capacité a été mesurée ?

Sur le serveur Node retiré, sur un i7-13700F. Il tournait sur un seul fil : la vitesse d'un cœur comptait, leur nombre
non. Aucune mesure complète n'existe encore pour le serveur Rust ([Serveur](server.fr.md#capacity)) : les chiffres
ci-dessous sont le plancher à battre.

| Forme | Taille | p95 de diffusion | CPU serveur (un cœur) |
|---|---|---|---|
| A : une session | 128 éditeurs | 16 ms | 40 % |
| A : une session | 192 éditeurs | 60 ms | 69 % |
| B : sessions de 6 | 384 utilisateurs, 64 sessions | 13 ms | 33 % |
| C : sessions de 32, 1 sur 8 édite | 256 utilisateurs | 14 ms | 25 % |

- Mémoire : environ 90 Mo au repos, environ 0,3 Mo de plus par utilisateur.
- Rien de tout ça n'inclut le réseau ni le temps d'application dans Eden.
- Le plafond de membres par session est de 128 par défaut, 256 au plus (`--max-players`, `EEM_MAX_PLAYERS`). Ne le relevez qu'après un lancement sur la machine cible.
- Sur un petit VPS, divisez par 2 à 4, et mesurez quand même sur place.

<a id="where-does-the-engine-cost-show-up"></a>

### Où apparaît le coût côté moteur ?

Dans le RPT, de deux façons :

- les lignes `[EEM-PERF] capture` et `[EEM-PERF] apply`. `EEM_perfEvery` (20 par défaut) fixe le nombre d'échantillons par ligne ;
- les résumés par minute de la boucle par image, `[EEM] perf pump ...`, décrits dans [Diagnostic](diagnostics.fr.md#performance).

<a id="ui-click-tests"></a>
<a id="how-do-i-click-test-the-app-screens"></a>
<a id="are-the-app-screens-click-tested"></a>

## Les écrans de l'appli sont-ils testés au clic ?

Plus dans un navigateur. Les tests de clics pilotaient l'interface web du lanceur 0.6, et sont partis avec lui en
0.7.0. Les écrans de l'appli native sont couverts par `cargo test` dans `app-native` (tests de mise en page et
d'instantanés).

Le panneau dans Eden est fait de contrôles natifs. `tools/check_dialog.cjs` et `tools/dock_geometry.cjs` le couvrent
de façon statique.

<a id="engine-autotest"></a>
<a id="how-do-i-run-the-engine-autotest"></a>

## Comment lancer l'autotest moteur ?

Lancez `tools\test_game.bat`. Il construit et installe `@EEM-TEST`, démarre Arma et attend la ligne `DONE`.

```powershell
python tools/pack_pbo.py --force-autotest   # construit @EEM-TEST
tools\test_game.bat                          # construit, installe, lance Arma, attend DONE
tools\test_game.bat --no-build --timeout 600 --isolate --verbose
tools\test_game.bat --dry-run
```

1. Fermez Arma d'abord. Une deuxième instance ignore `-mod`, et vous liriez le verdict d'un autre lancement.
2. Arrêtez tout serveur EEM, pour que les cas synthétiques restent hermétiques.
3. Lancez `tools\test_game.bat`. L'autotest démarre tout seul quand Eden s'ouvre avec `@EEM-TEST`. `EEM_test_run` n'existe pas.
4. Lisez le verdict : les lignes `[EEM-AT]` du RPT (`%LOCALAPPDATA%\Arma 3\arma3_x64_*.rpt`), qui finissent par `[EEM-AT] DONE pass=N fail=N skip=N failed=[...]`.

??? info "Ce que fait `test_game.bat`, et ses options"
    Il lance `tools\build.bat --test`, puis démarre
    `arma3_x64.exe -mod=@EEM-TEST -noSplash -skipIntro -world=empty -editor -noPause -noPauseAudio -window -showScriptErrors`,
    et `tools/rpt_wait.cjs` suit le RPT jusqu'à `DONE`.

    | Option | Effet |
    |---|---|
    | `--no-build` | tester ce qui est déjà installé |
    | `--timeout` | secondes d'attente, 900 par défaut |
    | `--isolate` | un dossier de profil et un RPT privés |
    | `--keep-open` | laisser Arma ouvert ensuite |
    | `--verbose` | afficher les lignes `[EEM-AT]` pendant l'attente |
    | `--dry-run` | afficher ce qui serait lancé, sans rien lancer |

    `node tools/rpt_wait.cjs --mod <folder>` suit un lancement fait avec un autre dossier de mod (`@EEM-TEST` par
    défaut).

<a id="what-do-its-exit-codes-mean"></a>

### Que veulent dire ses codes de sortie ?

| Sortie | Sens |
|---|---|
| 0 | `DONE` avec `fail=0` et aucune erreur de script dans le RPT |
| 1 | `DONE` avec des échecs, ou avec des erreurs de script du moteur |
| 2 | délai dépassé, pas de `DONE` (le monde ne s'est jamais ouvert, ou l'autotest ne s'est pas armé) |
| 3 | Arma s'est fermé avant `DONE` (plantage, ou erreur de compilation qui a tué le fichier) |
| 4 | erreur d'utilisation ou d'environnement |

Les erreurs du moteur font échouer le lancement même quand `DONE` dit `fail=0` : un PBO périmé est passé exactement
comme ça une fois.

<a id="writing-a-case"></a>
<a id="writing-a-case-which-file-and-which-number"></a>

### Écrire un cas : quel fichier, quel numéro ?

Placez le cas dans le fichier de son domaine sous `addon/functions/at/`, avec le numéro suivant de la plage de ce
fichier. `fn_autotest.sqf` lance les fichiers `fn_at*.sqf` par `addon/functions/at/fn_atCoverage.sqf`.

??? info "Plages de numéros par fichier"
    | Fichier | Cas |
    |---|---|
    | `fn_autotest.sqf` | 1-66, 77, 89, 999 |
    | `fn_atSync.sqf` | 70-76 |
    | `fn_atAction.sqf` | 77-88 |
    | `fn_atSaves.sqf` | 90-92 |
    | `fn_atCoverage.sqf` | 95-101 |
    | `fn_atMfile.sqf` | 102-104 |
    | `fn_atPreview.sqf` | 106-110 |
    | `fn_atLaunch.sqf` | 112-116, 370-374 |
    | `fn_atAddons.sqf` | 375-384 |
    | `fn_atConsole.sqf` | 385-394 |
    | `fn_atInput.sqf` | 395-404 |
    | `fn_atAccess.sqf` | 405-419 |
    | `fn_atReview.sqf` | 117-122 |
    | `fn_atDigest.sqf` | 123-127, 360-364 |
    | `fn_atMission.sqf` | 128-134 |
    | `fn_atMove.sqf` | 430-439 |
    | `fn_atRestore.sqf` | 440-449 |
    | `fn_atSafety.sqf` | 450-459 |
    | `fn_atLocalCopy.sqf` | 135-136 |
    | `fn_atHostGone.sqf` | 137-140 |
    | `fn_atUi.sqf` | 142-158, 170, 190-199 |
    | `fn_atCompat.sqf` | 201-234 |
    | `fn_atSaveModel.sqf` | 240-245 |
    | `fn_atUnsynced.sqf` | 260-269 |
    | `fn_atLogging.sqf` | 280-289 |
    | `fn_atLayers.sqf` | 290-291 |
    | `fn_atDetach.sqf` | 295-296 |
    | `fn_atTwoPc.sqf` | 300-311 |
    | `fn_atSyncGaps.sqf` | 315-319, 324-327 |
    | `fn_atPrivate.sqf` | 330-336 |
    | `fn_atSecurity.sqf` | 320-323, 470-479 |
    | `fn_atSessFile.sqf` | 340-346, 365-369 |
    | `fn_atShare.sqf` | 350-359 |

    `fn_atCheck.sqf`, `fn_atPos.sqf`, `fn_atState.sqf` et `fn_atStep.sqf` sont des aides et ne contiennent aucun cas.

`EEM_fnc_atCheck` rend le verdict :

| Condition | Verdict |
|---|---|
| vraie | PASS |
| fausse, avec une raison de SKIP non vide | SKIP |
| fausse, sans raison | FAIL |
| pas un booléen (nil compris) | FAIL qui nomme sa valeur |

La raison du SKIP est le quatrième argument, une chaîne (AGENTS.md 4.8). N'en donnez une que si la précondition du
cas manque dans ce lancement, jamais pour adoucir un mauvais résultat. Un cas qui dépend d'un cas sauté saute avec la
même raison.

Un cas crée ce dont il a besoin et le supprime. AT999a échoue quand une entité est restée derrière, ou qu'une entité
de la scène a été supprimée, avant que la restauration finale ne puisse le cacher.

<a id="a-step-number-is-missing-from-the-log-what-happened"></a>

### Un numéro d'étape manque dans le journal : que s'est-il passé ?

En général un abandon SQF, pas un problème de synchro (AGENTS.md 4.7). Chaque ligne `step` a exactement une ligne de
verdict : les étapes égalent pass + fail + skip. Quand ce n'est pas le cas (25, puis 27), cherchez d'abord l'abandon.

<a id="not-covered-in-engine"></a>
<a id="what-does-the-autotest-not-cover"></a>

### Que ne couvre pas l'autotest ?

Les parcours qui demandent un serveur, un second client, une mission enregistrée ou un humain. Vérifiez-les à la main
(`tests/eden_manual/EDEN_MANUAL_TESTS.md`) ou avec le [test en binôme](#pair-test) :

- un export écrit son fichier (demande un serveur et l'extension ; le refus hors session est AT92a) ;
- Enregistrer sur le disque ouvre la fenêtre Enregistrer sous d'Eden (il faut un humain pour la fermer) ;
- un aperçu restaure la version enregistrée de la session (demande une session active avec une version enregistrée) ;
- le chemin du dossier d'une mission enregistrée (l'autotest tourne sans enregistrement ; le chemin est noté sous `[EEM-AT] measure mission path`) ;
- la convergence avec un vrai second client (AT17 ne tourne que sous le test en binôme ; seul, il saute).

<a id="live-test-with-a-scripted-peer"></a>
<a id="how-do-i-test-against-a-scripted-peer"></a>

## Comment tester face à un pair scripté ?

Lancez `tools\test_live.bat`, puis regardez Eden refaire ce que fait le pair.

```bat
tools\test_live.bat --dry-run    REM SimEden remplace Arma
tools\test_live.bat              REM serveur, FakePeer et Arma avec @EEM
```

- Sans `--dry-run` ni `--no-arma`, il lance Arma avec le `@EEM` de production : construisez-le d'abord.
- `tools/test_live.cjs` démarre un serveur sur le port 8090 (`--port N`) et `tests/e2e/fake_peer.ts`.
- FakePeer rejoint la session qu'héberge le vrai Eden (ou `--session ID`).
- Il crée, déplace, tourne et supprime des objets, diffuse un glisser en `live.update`, et affiche ce qu'il reçoit.

<a id="two-instances-on-one-pc"></a>
<a id="can-i-test-with-two-instances-on-one-pc"></a>

## Peut-on tester avec deux instances sur un PC ?

Oui, comme test de fumée, pas comme preuve. Une deuxième instance sur un PC est fragile (AGENTS.md 4.24) ; les vrais
tests à deux joueurs demandent deux PC.

```bat
tools\test_duo.bat --dry-run   :: deux doublures SimEden
tools\test_duo.bat             :: serveur et deux arma3_x64.exe
tools\test_duo.bat --manual    :: serveur et intentions seulement, vous lancez les deux jeux
```

- Chaque instance a son propre dossier de profil sous `%LOCALAPPDATA%\EEM\duo-profiles`.
- Les lignes du scénario sont `[EEM-DUO] <a|b>.<event>` et se terminent par `DONE ok=1` ou une ligne `FAIL step=`.
- Sortie 0 réussite, 1 échec, 4 environnement. Le contrat est en tête de `tools/test_duo.cjs`.

<a id="pair-test"></a>
<a id="pair-test-how-do-i-prove-a-real-client-changes-eden"></a>

## Test en binôme : comment prouver qu'un vrai client modifie Eden ?

Lancez AT17 sous `tests/eden_pair.ts`. Un vrai client, par un vrai socket, modifie la mission dans un vrai Eden, par
le canal des attributs de mission dans les deux sens.

1. Construisez le mod de test : `python tools/pack_pbo.py --force-autotest`.
2. Démarrez un serveur : `eem-server --port 8090`.
3. Lancez l'attente : `node tests/eden_pair.ts --port 8090 --session sess_pair --wait 90`.
4. Ouvrez Eden avec la version de test et réglez l'attribut de scénario `EEM_session` sur `sess_pair`.

Si Eden s'ouvre avant l'attente, AT17 note `SKIP AT17.pair`.

| Sortie | Sens |
|---|---|
| 0 | convergé |
| 1 | une vérification a échoué, ou le moteur n'a jamais répondu |
| 2 | serveur injoignable, ou pas de second client |

Le canal vit dans trois fichiers qui changent ensemble : `fn_autotest.sqf`, `tests/eden_pair.ts` et
`tests/pair_harness.test.ts` (qui lance le script contre un moteur de substitution). Modifiez-en un, modifiez les
trois.

Un attribut de mission personnalisé peut ne pas tenir tant que la mission n'est pas enregistrée (AGENTS.md 4.9) :
AT17 peut finir en SKIP mesuré. Lors du lancement du 2026-12-09, AT16b a relu son attribut sans enregistrement et est
passé ; rien ne le garantit.

<a id="manual-checks-in-eden"></a>
<a id="which-checks-do-i-run-by-hand-in-eden"></a>

## Quelles vérifications faire à la main dans Eden ?

Les extraits de `tests/eden_manual/EDEN_MANUAL_TESTS.md`. Chacun affiche PASS ou FAIL. Ils couvrent les
allers-retours, l'absence d'écho, le regroupement des glisser, les libellés d'annulation, la reconnexion, les
connexions et les attributs de mission.

Les lignes du RPT à chercher :

| Parcours | Lignes |
|---|---|
| Aperçu Eden et retour | `[EEM] preview: start`, `[EEM] preview: back in Eden`, `[EEM] preview: resumed and drained` |
| Retour en session | `[EEM] rejoin (connect): session=... token=true` |
| Lancement depuis l'appli | `[EEM] intentRequest (apply): role=...` |
| Fichiers de mission | `[EEM] mfileBind raw: ...`, et les lignes `MFILE` de `%TEMP%\EEM_traffic.log` |
| Réparation d'une désynchro | `[EEM] verify ok rev=...`, ou `heal: N entities repaired` |

<a id="what-has-been-measured"></a>
<a id="what-has-been-measured-in-arma"></a>

## Qu'est-ce qui a été mesuré dans Arma ?

Deux autotests complets le 2026-12-09, un PC, `@EEM-TEST`, seul, sans serveur à l'écoute (AGENTS.md section 6) :

| Lancement | Résultat | Échecs |
|---|---|---|
| 16:35 | `DONE pass=334 fail=3 skip=11` | AT14b, AT15a, AT15c (annuler et rétablir), tous passés à 17:47 |
| 17:47 | `DONE pass=342 fail=3 skip=2` | AT97b (type d'un point de passage vivant), AT132 (génération du gestionnaire de la boucle par image), AT86 (crochet de l'arsenal ACE) |

- Le lancement de 17:47 chargeait EEM, CBA 3.20, 3den Enhanced 8.8.4, MP Object Scaler et Deformer.
- Ses SKIP : AT17 (pas de second client) et AT81c (le curseur n'était pas au-dessus du terrain).
- Ses trois échecs ont été corrigés après lui, dans le commit `36be370` : point de passage recréé avec son nouveau type, gestionnaires EachFrame et Draw3D dont le corps ne s'exécutait jamais, crochet CBA réinscrit. Aucun lancement n'a encore inclus ces corrections.
- Deux vrais PC, le fantôme en direct entre deux vrais clients Arma, et les cas ajoutés depuis : aucun lancement pour l'instant.

Les vérifications statiques passent sans aucun lancement d'Arma. Ne rapportez un résultat moteur qu'avec sa ligne
`DONE`.

<a id="where-the-checks-run"></a>
<a id="where-do-the-checks-run-in-ci"></a>

## Où tournent les vérifications en CI ?

| Où | Ce qui tourne | Quand |
|---|---|---|
| Windows (`tools\check.bat`) | tout `check.bat` sauf le palier lent et le test d'intrusion | chaque pull request et chaque push sur `main` |
| Linux | le palier rapide, plus `tsc`, la forme des modules et les budgets statiques | chaque pull request et chaque push sur `main` |
| Palier lent et benchmarks | `node tests/run.ts --slow`, les benchmarks de scénarios et de charge, comparés au lancement précédent | `main`, la nuit, ou sur demande |
| Boucle du test en direct | `tools\test_live.bat --dry-run` sous Windows (serveur, pair scripté, jeu de substitution) | chaque pull request et chaque push sur `main` |
| Test d'intrusion | `security/pentest.mjs` | pull requests, `main`, chaque semaine, ou sur demande |

Les tests Rust ne tournent dans aucune tâche de CI. La CI de sécurité est décrite dans [Sécurité](security.fr.md).
