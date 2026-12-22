# Diagnostic : journaux, performances, rapports de problème

Version simple : [Rapports de problème et journaux](../user/debugging.fr.md).

!!! abstract "En bref"
    EEM écrit partout la même grammaire de ligne : `[EEM] <level> <component> <message> key=value`. Le jeu,
    l'extension et le serveur comptent les erreurs et chronomètrent leur travail. Un rapport de problème est un zip
    masqué, `eem-report/2`, qu'on lit avec `tools/report_read.cjs`.

<a id="where-are-the-logs-on-a-players-pc"></a>

## Où sont les journaux sur le PC d'un joueur ?

| Journal | Chemin | Écrit par |
|---|---|---|
| RPT d'Arma | `%LOCALAPPDATA%\Arma 3\*.rpt` | le moteur, plus toutes les lignes `[EEM]` de l'addon |
| Trafic de l'extension | `%TEMP%\EEM_traffic.log`, tourné en `.1` | `EEM_x64.dll` ([Extension](#the-extension)) |
| Serveur local | `eem-server.log` dans le dossier de données du serveur | le serveur Rust ([Métriques du serveur](#server-metrics)) |
| Appli | `eem-app.log` (et `.1`) et `launch-intents.log` dans `%USERPROFILE%\EEM\data`, sauf si `EEM_DATA` le déplace | l'appli EEM (**Aide** > **Ouvrir le dossier des données**) |
| Rapports | `%LOCALAPPDATA%\EEM\reports`, les 10 plus récents | le jeu ou l'appli |

Le code de chaque partie est listé dans la [Référence](#reference).

<a id="log-lines"></a>
<a id="log-lines-how-do-i-write-one"></a>

## Lignes de journal : comment en écrire une ?

Appelez `EEM_fnc_log`. C'est la seule voie de journal SQF : niveaux, limite de débit et anneau d'erreurs.

```sqf
["error", "apply", "create failed", ["kind", _kind, "class", _class]] call EEM_fnc_log;
```

Elle écrit :

```text
[EEM] <level> <component> <message> key=value key="value with spaces" ...
```

| Partie | Règle |
|---|---|
| niveau | `error`, `warn`, `info`, `debug` ou `perf`, toujours en minuscules : `tools/rpt_wait.cjs` ne le prend jamais pour une erreur du moteur |
| composant | un mot : `apply`, `transport`, `server`, `groups`, `inbox`, `restore`, `report`, `diag`, `pump`, ... |
| message | un ou quelques mots, fixes pour cet événement |
| `key=value` | tout ce qui varie. Une valeur avec une espace est entre guillemets ; un guillemet à l'intérieur devient `'` |
| clés masquées | `password`, `token`, `code`, `ticket`, `name`, `secret`, `invite`, `idToken`, `pass` et `link` sont écrites `<omitted>`, quoi que vous passiez ; de même toute valeur qui contient une clé du serveur (`eemp_`, `eemid_`, `eema_`, `eemi_`, `eeml_`) ou `#pass=`, quelle que soit sa clé |

Ne mettez jamais de nombre dans le message. La limite de débit et le lecteur regroupent les lignes par composant et
message : un nombre fait de chaque ligne son propre groupe.

<a id="rate-limit"></a>
<a id="why-did-my-line-stop-appearing"></a>

### Pourquoi ma ligne n'apparaît-elle plus ?

La limite de débit l'a retenue : au plus 5 lignes par minute pour un même composant et message (`EEM_logBurst`). Les
suivantes sont comptées et sortent en une ligne, avec la ligne suivante de cette clé ou avec le résumé de la minute
suivante :

```text
[EEM] info log repeated key="<component>/<message>" n=<count>
```

Les erreurs et avertissements ne se perdent jamais. Chacun atteint les compteurs et l'anneau d'erreurs, même quand sa
ligne RPT est retenue : lisez l'anneau quand le RPT semble calme. La table de débit tient 400 clés ; au-delà, elle est
vidée et écrit `[EEM] warn log rate-table-reset keys=400`.

<a id="debug"></a>
<a id="how-do-i-turn-debug-lines-on"></a>

### Comment activer les lignes debug ?

Lancez `log debug on` (`["log", "debug", "on"]` via `EEM_fnc_diagCmd`). Les lignes debug SQF et le journal de trafic
de l'extension passent au niveau `debug`. Le debug est coupé par défaut.

Sur un chemin chaud, testez `uiNamespace getVariable ["EEM_logDebug", false]` avant de construire les arguments.
Sinon chaque image paie le `format` d'une ligne que personne n'écrit. L'ancien drapeau `EEM_debug` et ses lignes
`[EEM-DBG]` ne changent pas.

<a id="lines-that-keep-their-old-form"></a>
<a id="which-lines-must-keep-their-old-form"></a>

### Quelles lignes doivent garder leur ancienne forme ?

Celles qu'un outil lit :

| Ligne | Lue par |
|---|---|
| `[EEM-AT] PASS/FAIL/SKIP ...`, `DONE pass=` | `tools/rpt_wait.cjs` |
| `[EEM-PERF] <kind> n= avgMs= maxMs= ...` | `bench/bench.mjs` (via les appels `perfNote` de `fn_drainInbox` et `fn_captureTick`) |

<a id="migration-status"></a>
<a id="which-code-still-writes-raw-diag_log"></a>

### Quel code écrit encore en `diag_log` brut ?

La plus grande partie. 38 fichiers de `addon/functions` écrivent via `EEM_fnc_log`, environ 170 appels. Environ 900
lignes `[EEM]` dans environ 280 fichiers sont encore en `diag_log` simple (hors `fn_log` et le dossier d'autotest
`at/`).

Déjà sur `EEM_fnc_log` : les chemins d'application, de capture et de transport, `fn_dispatchMsg`, les refus du
panneau, les groupes, la restauration, les refus de compatibilité, les compteurs et le rapport.

L'adoption et la création de groupes étaient le pire spam du RPT dans un vrai rapport : environ 1200 lignes en une
session. La limite de débit garde ça lisible.

Certaines lignes restent brutes exprès, par exemple `[EEM] applyCreate creating` : la limite de débit perdrait la
sixième création d'un collage. Les deux listes, fichier par fichier, sont dans la [Référence](#reference).

<a id="counters"></a>
<a id="counters-and-the-error-ring"></a>
<a id="counters-and-the-error-ring-what-do-they-hold"></a>

## Compteurs et anneau d'erreurs : que contiennent-ils ?

L'anneau garde chaque erreur distincte, les compteurs combien de fois les choses sont arrivées. Les deux vivent dans
`uiNamespace` : ils survivent à un aperçu Eden (AGENTS.md 4.26).

- `EEM_errRing` : une ligne par composant et message, 40 au plus, la plus ancienne sortant en premier. Une ligne
  contient le niveau, le composant, le message, la première et la dernière heure (`HH:MM:SS`), le nombre et le
  dernier contexte.
- `EEM_logCounts` : les lignes par niveau.
- `EEM_diagCounts` : les clés `<group>.<reason>` venues de `EEM_fnc_diagCount` (tableau ci-dessous).

| Clé | Sens |
|---|---|
| `op.in`, `op.out` | ops appliquées ici, ops envoyées |
| `op.fail.<reason>` | une op non appliquée : `bad-class`, `bad-position`, `missing-class`, `create-failed`, `waypoint-failed`, `unknown-type`, `group-materialize`, `compat-policy` |
| `compat.skip.undefined` | une fiche nomme une fonction pas (encore) définie. Niveau debug : un mod dont les fonctions viennent de son preInit CBA n'en a aucune pendant les premières secondes d'un démarrage d'Eden |
| `refuse.<code>` | refus du serveur, par code d'erreur |
| `transport.<state>` | changements du socket : `up`, `down`, `stopped` |
| `ext.fail.<fn>` | un appel à l'extension resté sans réponse (extension absente, toute fonction passant par `EEM_fnc_extCall`, et `poll`), ou un `send` refusé |
| `queue.overflow.<queue>` | une file bornée vidée (`inbox`) |

L'extension compte ses propres pertes (boîte de réception, boîte d'envoi, périmées, file des fichiers de mission)
dans [`stats`](#the-extension).

<a id="performance"></a>
<a id="performance-what-does-the-frame-pump-measure"></a>

## Performances : que mesure la boucle par image ?

La durée de chaque étape de la boucle, à chaque image. `fn_pump` prend un `diag_tickTime` à chaque frontière d'étape
et passe la liste à `EEM_fnc_perfFrame` après sa dernière étape.

Les étapes, dans l'ordre : `capture`, `mission`, `bridge`, `poll`, `drain`, `terrain`, `watch`, `presence`, `live`, `follow`,
`liveSweep`, `activity`, `groups`, `missing`, `unsynced`, `preview`, `launch`, `hosting`.

- Chaque image ajoute sa durée à la fenêtre de la minute.
- Une image de plus de 4, 8 ou 16 ms est comptée dans `over4`, `over8`, `over16`.
- Les sommes par étape ne sont mises à jour que pour une image de 1 ms ou plus, ou pendant une capture. Une image
  calme coûte une poignée d'additions.

!!! warning "Angles morts"
    Les gestionnaires Draw3D (présence, fantômes, pings) et le vidage sur `MouseMoving` tournent hors de la boucle :
    rien de tout ça ne les mesure. Si quelqu'un signale des saccades et que les lignes de la boucle sont propres,
    regardez là ensuite.

<a id="how-do-i-read-the-minute-lines"></a>

### Comment lire les lignes de la minute ?

Une fois par minute, la boucle écrit trois lignes :

```text
[EEM] perf pump window dur=60 frames=3540 avgMs=0.31 maxMs=41.5 worst=drain worstMs=39.8 over4=12 over8=3 over16=2 fps=58 fpsMin=21 qIn=0 qApply=0 entities=812 opsIn=140 opsOut=12 selfMs=0.5 res=0.244
[EEM] perf pump steps capture=0.8/12.4/37 drain=2.1/39.8/20 ...
[EEM] perf spans capture=20/37.6/87 apply=14/18.2/211 state=1/4.1/4.1
```

| Champ | Sens |
|---|---|
| `worst` | l'étape la plus longue de la pire image |
| `steps` | `avgMs/maxMs/frames` par étape, sur les images de 1 ms ou plus |
| `spans` | venus de `EEM_fnc_perfNote`, sous la forme `n/avgMs/maxMs` : `capture` (un diff de capture complet), `apply` (un lot de vidage), `state` (mise en file d'un état de join, de resync ou de restauration), `restore` (une reconstruction complète après restauration) |
| `qIn`, `qApply` | la boîte de réception, la file d'application |
| `entities`, `opsIn`, `opsOut` | les entités suivies, les ops de la minute |
| `selfMs` | le temps de la mesure elle-même sur la minute, même horloge : une borne basse |
| `res` | le pas de `diag_tickTime` à ce temps de fonctionnement, en ms |

`res` compte sur les longues sessions. Les nombres SQF sont des flottants 32 bits, donc l'horloge devient grossière :
environ 0,24 ms après une heure, 1 ms après quatre (AGENTS.md 4.33). Une étape plus courte que `res` se lit 0. Les
durées d'image et les comptes 4/8/16 ms restent fiables.

Les `stats` de l'extension sont lues avec `reset=1` au même moment : leurs maxima sont eux aussi par minute.

<a id="capture"></a>
<a id="how-do-i-capture-second-by-second"></a>

### Comment capturer seconde par seconde ?

Lancez `perf start [secondes]` (5 à 60, 30 par défaut). Une ligne par seconde :

```text
[EEM] perf capture t=4 frames=58 avgMs=0.4 maxMs=12.1 fps=57 fpsMin=31 inbox=0 queue=3 opsIn=12 opsOut=0 worst=drain
```

La dernière capture va aussi dans le rapport, sous `capture.rows` dans `eem/perf.json`.

<a id="commands"></a>
<a id="commands-which-words-does-eem_fnc_diagcmd-take"></a>

## Commandes : quels mots prend `EEM_fnc_diagCmd` ?

Les mots qui suivent le nom de la commande ; elle renvoie le texte de la réponse.

| Mots | Effet |
|---|---|
| `perf start [secondes]` | lance une capture |
| `perf stop`, `perf status` | l'arrête, ou dit où elle en est |
| `log debug on`, `log debug off` | lignes debug SQF et niveau du journal de trafic de l'extension |
| `log status` | debug actif ou non, lignes dans l'anneau d'erreurs |

La ligne de commande du dock (`fn_dockCmd`) transmet les mots et affiche la réponse, par exemple
`[["perf", "start", "45"]] call EEM_fnc_diagCmd`.

<a id="extension"></a>
<a id="the-extension"></a>
<a id="extension-what-do-its-traffic-log-and-stats-show"></a>

## Extension : que montrent son journal de trafic et `stats` ?

Le journal de trafic est `%TEMP%\EEM_traffic.log`, une ligne par événement sous la forme `HH:MM:SS.mmm KIND message`.
Il tourne une seule fois, vers `.1`, à 10 Mo. `log.level` règle le niveau :

| Niveau | Écrit |
|---|---|
| `error`, `warn` | seulement ceux-là |
| `info` (par défaut) | connexions, pertes (`DROP`), refus du serveur avec leur code, hébergement et rapports |
| `debug` | ajoute une ligne `SEND` ou `RECV` par trame, avec son type et sa taille |
| `trace` | le seul niveau qui écrit les trames entières, masquées et coupées à 2000 caractères |

La ligne de connexion ne contient jamais le nom du joueur, quel que soit le niveau.

La boîte de réception tient 2000 trames et 32 Mo au plus. Une trame au-delà est perdue, comptée dans `drops.inbox` et
journalisée en `DROP`.

`stats [reset]` renvoie un objet JSON. `reset=1` remet à zéro les maxima et la table des appels après lecture.

| Clé | Contenu |
|---|---|
| `ext`, `uptimeS`, `logLevel`, `ws` | version, secondes depuis le chargement, niveau de journal, socket `up`/`down`/`stopped` |
| `net` | `sendN`, `sendB`, `recvN`, `recvB` : trames et octets dans chaque sens |
| `queues` | `inbox`, `inboxB`, `outbox` à l'instant |
| `drops` | `inbox`, `outbox`, `stale`, `mfile` |
| `conn` | `connects`, `fails`, `disconnects`, `refusals` |
| `sendWait` | temps d'attente des trames dans la boîte d'envoi : `n`, `avgUs`, `maxUs` |
| `hash` | appels SHA-256 : `n`, `us`, `bytes`, `maxUs` |
| `log` | lignes écrites, lignes sous le niveau |
| `calls.<fn>` | temps de chaque commande sur le fil du jeu : `n`, `avgUs`, `maxUs` |

<a id="bundle"></a>
<a id="the-problem-report"></a>
<a id="layout"></a>
<a id="bundle-what-is-in-a-problem-report"></a>

## Paquet : que contient un rapport de problème ?

Un zip, `EEM-report-<heure locale>.zip`, dans `%LOCALAPPDATA%\EEM\reports` (les 10 plus récents sont gardés). Le jeu
le construit via l'extension (`report.bundle`) ; l'appli construit la même structure avec `eem-common/src/report.rs`.
Seul `builtBy` les distingue.

| Partie | Contient |
|---|---|
| `manifest.json`, `README.txt`, `REDACTION.txt`, `SKIPPED.txt` | ce qu'il y a dedans, comment le lire, ce qui a été masqué, ce qui a été écarté |
| `eem/*.json` | l'état du jeu, l'anneau d'erreurs, les compteurs, les perfs, les raisons non partagées, les mods, les `stats` de l'extension |
| `logs/` | les RPT réduits, le journal de trafic, le journal du serveur, ceux de l'appli et de l'installeur |
| `hosting/`, `crash/` | les champs d'hébergement, le marqueur de sortie anormale, la liste des dumps de plantage |
| `dumps/`, `mission/` | sur demande : les dumps, les fichiers texte du dossier de mission |

Chaque chemin est dans la [Référence](#reference).

<a id="rpt-trim"></a>
<a id="how-is-an-rpt-trimmed"></a>

### Comment le RPT est-il réduit ?

Les 200 premières lignes (en-tête du moteur et liste des mods) restent. Après, seules survivent :

- toutes les lignes `[EEM`, les lignes de l'extension et de BattlEye ;
- un bloc d'erreur du moteur dans le code d'EEM (`\eem\` ou `EEM_fnc_`), entier ;
- un bloc d'erreur dans un autre code : son type, son fichier et sa ligne, l'expression devenant
  `<omitted: not EEM code>`. Le code d'un autre mod n'a pas à circuler avec nos rapports.

Chaque passage coupé devient `[EEM report: N lines omitted]`.

<a id="size"></a>
<a id="how-big-can-a-report-get"></a>

### Quelle taille peut atteindre un rapport ?

| Plafond | Valeur |
|---|---|
| Tous les fichiers texte ensemble | 48 Mo |
| Un fichier texte | ses 8 derniers Mo |
| Dumps de plantage | 256 Mo à eux |
| Dossier de mission | 16 Mo |

Le plafond texte se remplit par priorité : hébergement, marqueur de plantage, RPT le plus récent (toujours pris),
journal de l'extension, journal du serveur, journaux de l'appli, RPT plus anciens, journaux tournés. Ce qui ne tient
pas est listé dans `SKIPPED.txt` et dans le manifeste.

<a id="masking"></a>
<a id="what-gets-masked"></a>

### Qu'est-ce qui est masqué ?

Secrets, codes pour rejoindre, noms d'utilisateur, identifiants Steam, adresses et noms de tunnel, dans chaque
fichier texte, par les mêmes règles dans le même ordre. Chaque règle et ce qu'elle remplace sont dans la
[Référence](#reference).

Les identifiants de session restent exprès : sans eux, impossible de rapprocher un rapport du journal du serveur. Les
cas sont dans `tests/fixtures/report_scrub_v2.json` ; les cas v1 de `tests/report_redaction.fixtures.json` donnent
le même résultat.

<a id="manifest"></a>
<a id="what-does-manifestjson-hold"></a>

### Que contient `manifest.json` ?

Ce qu'il y a dans le zip, qui l'a construit, et ce qui a été masqué :

```json
{ "schema": "eem-report/2", "createdUtc": "2026-12-09T15:45:01Z", "tz": "+01:00", "builtBy": "eden",
  "eem": { "extension": "1.6.0", "addon": "0.7.0" }, "game": { "version": "218", "build": "152405" },
  "os": { "name": "Windows", "version": "10.0", "build": "26300", "arch": "x64" }, "language": "English",
  "options": { "dumps": false, "mission": false, "perfCapture": true }, "eden": true, "textCapBytes": 50331648,
  "files": [ { "path": "logs/rpt/x.rpt", "bytes": 81234, "note": "trimmed, 2210 lines omitted" } ],
  "skipped": [ { "path": "logs/rpt/y.rpt", "bytes": 9000000, "note": "left out: over the 48 MB text cap" } ],
  "redaction": { "ip": 4, "user-name": 12 } }
```

`builtBy` vaut `eden` ou `app`. `eden` est vrai quand les parties `eem/*.json` du jeu sont présentes.

<a id="extension-commands"></a>
<a id="which-extension-commands-build-it"></a>

### Quelles commandes de l'extension le construisent ?

`report.plan(options)`, `report.put(name, piece)`, `report.reset`,
`report.bundle(dumps, settings, armaBuild, mods, versions, options)`, `report.status`, `report.open`, `report.dir`,
`report.redact(text[, user])`. Arguments et réponses sont dans la [Référence](#reference).

<a id="reading-a-report"></a>
<a id="reading-a-report-how-do-i-triage-a-zip"></a>

## Lire un rapport : comment trier un zip ?

Passez-le à `tools/report_read.cjs` :

```bash
node tools/report_read.cjs <zip>
node tools/report_read.cjs --json <zip>
node tools/report_read.cjs --redact <zip> --planted tests/fixtures/report_tree.json
```

La première commande affiche le tri, dans cet ordre :

1. versions et session ;
2. principales erreurs et avertissements (comptes de l'anneau plus comptes retenus), erreurs du moteur par fichier
   et ligne ;
3. pires images avec leur étape, étapes les plus lentes, pics des files ;
4. refus du serveur, événements du transport, pertes, raisons non partagées, ce qui a été écarté ;
5. une dernière note : les images de plus de 16 ms venaient-elles de la boucle d'EEM ou d'ailleurs ?

Cette note répond à « est-ce qu'EEM ralentit mon Eden ? » avant d'ouvrir un fichier. Le lecteur lit aussi les
rapports 0.6 (`summary.txt`, lignes `[EEM-PERF]`).

<a id="how-do-i-check-a-zip-for-leaks"></a>

### Comment vérifier qu'un zip ne fuit rien ?

Lancez-le avec `--redact`. Il cherche tout ce que le masquage aurait dû retirer et sort avec 1 en cas de fuite :
dossiers utilisateur, adresses, identifiants Steam, secrets après leur clé, longs hexadécimaux, noms de tunnel, codes
pour rejoindre, jetons bearer, et les valeurs `planted` d'un fichier d'arbre.

`dumps/` n'est pas examiné : les dumps sont bruts par choix, et l'utilisateur en a été prévenu avant de cocher la case.

<a id="reading-an-rpt"></a>
<a id="how-do-i-read-a-raw-rpt"></a>

## Comment lire un RPT brut ?

En partant de la fin, avec trois recherches :

1. `[EEM] error` et `[EEM] warn` : les plaintes d'EEM, une ligne par événement, le contexte en `key=value`.
2. `Error in expression` : une erreur de script du moteur. La ligne `File` dit à qui est le code ; `\eem\`, c'est nous.
3. `[EEM] perf pump window` : une par minute. Un `maxMs` très au-dessus d'`avgMs`, avec un `worst=` qui nomme une
   étape, est un à-coup causé par EEM. Un `over16` élevé avec un `worst` tranquille est l'image de quelqu'un d'autre.

<a id="what-does-a-real-problem-look-like-in-one"></a>

### À quoi ressemble un vrai problème dedans ?

Cet extrait est inventé, mais chaque ligne a la forme qu'écrit le code :

```text
21:40:02 [EEM] warn server refused err=op-denied detail="role viewer lacks edit"
21:41:00 [EEM] perf pump window dur=60 frames=3480 avgMs=0.4 maxMs=38.0 worst=drain worstMs=36.1 over4=9 over8=4 over16=2 fps=57 fpsMin=19 qIn=0 qApply=0 entities=640 opsIn=210 opsOut=0 selfMs=0.6 res=0.244
21:41:07 Error in expression <_pos select 2>
21:41:07   Error position: <select 2>
21:41:07   Error Zero divisor
21:41:07 File \eem\functions\fn_applyCreate.sqf [EEM_fnc_applyCreate]..., line 42
```

1. Le joueur est spectateur et a voulu éditer. Ses modifications ne sont jamais parties ; la liste **Non partagé** le
   lui a dit.
2. Huit essais dans la minute donneraient cinq lignes de ce genre, puis une ligne `log repeated` avec `n=3`.
3. `drain` a pris 36 ms sur la pire image : 210 ops entrantes appliquées, normal après le collage de quelqu'un d'autre.
4. Le vrai bug : une création est arrivée avec une position à deux éléments et `fn_applyCreate` en a lu un troisième.
   Corrigez ce bloc. `eem/errors.json` dit si c'est arrivé une fois ou quarante.

<a id="which-rpt-lines-do-users-meet-before-any-report-exists"></a>

### Quelles lignes du RPT les utilisateurs voient-ils avant tout rapport ?

| Ligne du RPT | Sens |
|---|---|
| `Call extension 'EEM' could not be loaded` | `EEM_x64.dll` n'a pas été chargée : BattlEye actif, DLL absente de `@EEM`, ou une vieille copie à la racine d'Arma qui la masque. Aucun rapport ne peut être construit ; le dock le dit (`dock.rep.noExt`) |
| `[EEM] warn server join-refused err=<code>` | un accès refusé, code dans [Accès refusés](#join-refusals) |
| `[EEM] warn server join refused for the terrain why=...` | un `world-mismatch`, avec le terrain et le mod qu'il demande |

<a id="join-refusals"></a>
<a id="join-refusals-what-does-each-code-mean"></a>

## Accès refusés : que veut dire chaque code ?

Le serveur a refusé `session.join` ou `session.create` par une trame `error`. Le jeu la journalise et la compte
(`refuse.<code>`). Eden l'affiche avec `tap.refused`, « Refusé par le serveur : <code> <détail> ». L'appli traduit un code
de mot de passe par `app.join.password.wrong`, une session ou un code inconnus par `app.join.unknown`, et montre tout
autre code tel quel dans `app.err.failed` (`app-native/src/ui/jobs.rs`).

La page utilisateur liste les phrases ; les codes sont ici. La forme du message est dans
[Protocole](protocol.fr.md#join-codes-and-passwords) et [Identité et jeton de reprise](protocol.fr.md#identity-and-resume-token).

| Code | Cause | Ce que fait l'utilisateur |
|---|---|---|
| `wrong-password` | la session a un mot de passe, et celui de la demande était faux ou absent | le demande à l'hôte |
| `bad-code`, `unknown-session` | aucune session n'a ce code ou cet id ; la session est fermée | demande une nouvelle invitation |
| `session-full` | limite de membres atteinte (`detail: "max N players"`) ; un `clientId` qui revient ne prend pas de nouvelle place | l'hôte relève la limite, ou quelqu'un part |
| `world-mismatch` | Eden est sur un autre terrain ; le refus porte le terrain et, pour un terrain moddé, le mod et son id Workshop | ouvre Eden sur ce terrain |
| `missing-mods` | la session exige des mods absents de la demande | les charge, relance, rejoint à nouveau |
| `version-mismatch` | le `v` de l'enveloppe n'est pas 1 | met à jour le mod ou le serveur |
| `incompatible-eem` | la version majeure d'EEM du client diffère de celle du serveur (le détail donne les deux) | met à jour le mod ou le serveur |
| `clientid-in-use` | ce `clientId` est déjà connecté (un deuxième jeu, ou une socket pas encore expirée) | quitte depuis l'autre jeu, attend, puis **Revenir à la session** |
| `resume-token-required`, `bad-resume-token` | la place est liée à un jeton, ou à un rôle d'hôte ou d'admin, et la demande ne l'a pas prouvé | idem ; un nouvel accès sous un autre id marche |
| `rate-limited` | trop d'échecs d'accès d'affilée (« too many failed joins, wait a minute ») | attend un moment |

??? info "Refus plus rares d'un accès ou d'une création"
    | Code | Cause |
    |---|---|
    | `password-required` | un `session.create` sans mot de passe, sur un serveur lancé avec `--require-password`. C'est l'hôte qui le voit, pas celui qui rejoint : mettez un mot de passe en hébergeant |
    | `server-full` | une création alors que le serveur tient déjà son nombre maximal de sessions |
    | `session-exists` | un `session.create` pour une session qui a déjà d'autres membres (« use session.join ») |
    | `project-mismatch` | la demande nomme un `projectId` qui n'est pas le projet de la session ; le détail donne l'id du projet de la session |
    | `clientid-reserved` | le `clientId` appartient à un auteur importé d'une archive, qui ne s'est jamais connecté |
    | `join-missing-ids` | la demande n'a ni `sessionId` ni `code` |

<a id="things-the-app-reads-that-users-ask-about"></a>
<a id="why-is-a-mod-missing-from-the-apps-list"></a>

## Pourquoi un mod manque-t-il dans la liste de l'appli ?

Le plus souvent parce que Steam a oublié une bibliothèque : l'appli ne la voit pas. La recherche de mods lit, dans
`app-native/src/core/game.rs` :

- les dossiers `@` du jeu et `!Workshop` ;
- `steamapps/workshop/content/107410` de chaque bibliothèque Steam nommée dans `steamapps\libraryfolders.vdf` (32 au
  plus) ;
- la liste du launcher d'Arma 3.

Un mod sans dossier `addons` est ignoré.

<a id="how-can-a-player-test-a-server-address"></a>

## Comment un joueur teste-t-il l'adresse d'un serveur ?

Il ouvre `/v1/health` de cette adresse dans un navigateur. Tout serveur répond à `GET /v1/health`. Une réponse qui
commence par `{"ok":true` veut dire que le réseau va bien : le problème vient de l'invitation ou du mot de passe. Voir
[Le serveur](server.fr.md#health-and-info).

<a id="ui-contract"></a>
<a id="dock"></a>
<a id="how-does-the-dock-build-a-report"></a>

## Comment le dock construit-il un rapport ?

Par `EEM_fnc_report`, pour tout. C'est la seule porte entre la page du rapport (et la ligne de commande) et le moteur.

| Appel | Réponse |
|---|---|
| `["caps"]` | `["dumps", "mission", "perf"]` |
| `["plan", opts]` | `[[path, sourceBytes, note, taken], ...]` avant toute écriture ; `[]` sans l'extension |
| `["create", opts]` | `true` si lancé, `false` si un rapport est déjà en cours |
| `["state"]` | `[state, path, message]` ; state vaut `""`, `"busy"`, `"done"` ou `"error"` ; le message est prêt à afficher |
| `["open"]` | ouvre le dossier des rapports |

`opts` est une HashMap d'option vers booléen (`uiNamespace EEM_reportOpts`). Avec `perf`, « busy » dure les 30 s de
la capture, puis la construction. Les messages sont les chaînes `dock.rep.*` existantes. Les commandes sont celles
d'[`EEM_fnc_diagCmd`](#commands).

<a id="app"></a>
<a id="how-does-the-app-build-a-report"></a>

## Comment l'appli construit-elle un rapport ?

En deux appels :

1. `eem_common::report::plan(&Options)` renvoie les éléments `(taken, skipped)` (`path`, `bytes`, `note`), pour un résumé avant toute
   écriture.
2. `eem_common::report::build(&Options, Option<&Deflate>)` écrit le zip et renvoie son chemin, sa taille, ses fichiers et les éléments
   écartés. Passez une fonction deflate pour compresser ; sans elle, les entrées sont stockées.

Après l'écriture, montrez `REDACTION.txt` et la liste des écartés avec le chemin du zip, pour que l'utilisateur voie ce
qu'il s'apprête à envoyer.

??? info "Champs de `Options`"
    | Champ | Contient |
    |---|---|
    | `out_dir`, `local_app_data`, `rpt_dir`, `temp_dir`, `data_dir`, `mission_dir` | les dossiers |
    | `include_dumps`, `include_mission`, `perf_capture` | les options à cocher |
    | `built_by` | `built_by = "app"` |
    | heure, fuseau | pour le nom du fichier et `createdUtc`/`tz` |
    | `user_name`, `secrets`, `names` | le compte Windows, les secrets littéraux, les noms de personnes à masquer |
    | `versions`, `game`, `os`, `language` | les champs du manifeste |

<a id="server-metrics"></a>
<a id="server-metrics-what-does-the-server-log-each-minute"></a>

## Métriques du serveur : qu'écrit le serveur chaque minute ?

Le même genre de chiffres que le jeu, dans la même grammaire de ligne : `tools/report_read.cjs` les lit comme le RPT.
Le code est `server-rs/src/metrics.rs`. Les lignes vont dans `eem-server.log` du dossier de données et sur la
console, sauf si `EEM_LOG_LEVEL` est au-dessus de `info`.

```text
[EEM] perf server window dur=60 sessions=2 clients=5 opsIn=840 opsOut=3360 framesIn=1210 framesOut=4100 bytesIn=412000 bytesOut=1650000 maxOpMs=3.1 avgOpMs=0.2 snapshotMs=4.5 mergeMs=0 hashMs=1.2 queueMax=0 refusals=2
[EEM] perf server refusals rate_limited=1 op_denied=1
[EEM] perf server session sid=sess_ab12 clients=3 revision=912 opsPerSec=9.5 slowOpMs=3.1 slowOp=entity.transform snapshotMs=4.5 mergeMs=0
[EEM] perf server client cid=cli_7f3a sid=sess_ab12 queue=18000 dropped=0 pongMs=41.2
```

| Ligne | Quand |
|---|---|
| `window` | toujours. `queueMax` est la plus grosse file d'envoi vue (en octets), relevée une fois par seconde |
| `refusals` | seulement quand quelque chose a été refusé : une clé par code d'`error`, `-` écrit `_` |
| `session` | les sessions actives seulement (des ops, un instantané ou une fusion dans la fenêtre), dix au plus |
| `client` | seulement un client qui a une file ou des trames perdues, dix au plus |

Des identifiants seulement : un id de session et un id de client, jamais un nom de joueur, une adresse ou un code pour
rejoindre.

<a id="how-do-i-read-them-over-http"></a>

### Comment les lire en HTTP ?

`GET /admin/api/metrics`, avec le jeton d'administration (un code pour rejoindre est refusé). La réponse est du JSON :

| Champ | Contient |
|---|---|
| `current` | la fenêtre en cours |
| `last` | la dernière fenêtre complète |
| `refusalsTotal` | les refus depuis le démarrage |
| `sessionsDetail`, `clientsDetail` | chaque session, chaque client |
| `capture` | la capture, avec ses `capture.rows` |

`POST /admin/api/metrics/capture` avec `{"seconds":30}` (5 à 60, 30 par défaut) lance une capture : une ligne par
seconde, écrite en lignes `[EEM] perf server capture t=...`. `{"stop":true}` l'arrête. Une autre méthode reçoit 405
`method-not-allowed`.

Le réglage de test `metricsWindowMs` (200 ou plus, 60000 par défaut) raccourcit la fenêtre. Liste des champs :
`server-rs/README.md`, « Metrics ».

<a id="status"></a>
<a id="what-has-been-measured"></a>

## Qu'est-ce qui a été mesuré ?

- Les vérifications statiques, `tests/report_bundle.test.ts`, les tests Rust d'`eem-common` et
  `python extension/ext_selftest.py` passent.
- Les cas d'autotest AT280 à AT289 sont passés lors d'un vrai lancement d'Eden le 2026-12-09 : ligne de journal,
  limite de débit, bascule debug, plafond de l'anneau, compteurs, mesure par image, capture, JSON, parties du
  rapport, plan du rapport. Les lignes `[EEM] perf pump` sont sorties comme décrit ici.
- Ce lancement était l'autotest, sans entité. Le coût propre de la boucle (`selfMs`) allait de 2 à 23 ms par fenêtre.

Pas encore de lancement avec du vrai travail dans la scène : le coût de la mesure avec quelques centaines d'entités,
le `diag_fps` qu'elle y relève et la taille réelle des parties du rapport restent inconnus.

<a id="reference"></a>

## Référence

??? info "Où se trouve le code"
    | Fichier | Rôle |
    |---|---|
    | `addon/functions/fn_log.sqf` | la seule voie de journal SQF : niveaux, limite de débit, anneau d'erreurs |
    | `addon/functions/fn_diagCount.sqf` | compteurs par groupe et par raison |
    | `addon/functions/fn_perfFrame.sqf` | mesure de la boucle par image, résumé par minute, lignes de capture |
    | `addon/functions/fn_perfCapture.sqf` | la capture `perf start` |
    | `addon/functions/fn_diagState.sqf`, `addon/functions/fn_diagJson.sqf` | les parties d'un rapport fournies par le jeu, en JSON |
    | `addon/functions/fn_diagCmd.sqf` | les commandes `perf` et `log` |
    | `addon/functions/fn_report.sqf` | la seule porte entre la vue du rapport et le moteur |
    | `extension/eem_extension.cpp` | niveaux du journal de trafic, `stats`, construction du paquet (`report.*`) |
    | `eem-common/src/report.rs` | le même paquet pour l'appli, bibliothèque standard seulement |
    | `server-rs/src/metrics.rs` | les lignes par minute du serveur et `/admin/api/metrics` |
    | `tools/report_read.cjs` | le lecteur du mainteneur et la vérification de fuites |
    | `tests/fixtures/report_scrub_v2.json`, `tests/fixtures/report_tree.json` | cas de masquage et arbre de fichiers piégé, partagés par tous les constructeurs |

??? info "Code déjà sur `EEM_fnc_log`"
    - le chemin d'application : tous les fichiers `fn_apply*` sauf `fn_applyOrdered` ;
    - le chemin de capture : `fn_captureConns`, `fn_captureDiff`, `fn_captureMission`, `fn_captureNow`, `fn_captureTick` ;
    - le transport et l'extension : `fn_netConnect`, `fn_netPollTick`, `fn_extCall`, `fn_extState`, `fn_extWrite`, `fn_extWsState` ;
    - `fn_dispatchMsg` : les refus du serveur et les refus d'accès, le débordement de la boîte de réception, la durée de l'état en bloc, une fusion ratée, et le reste de ses lignes sauf deux ;
    - le panneau : `fn_panelAct`, `fn_actErr`, et les refus de `fn_dockAct` ;
    - les groupes (`fn_groupAdopt`, `fn_groupMaterialize`), une restauration refusée (`fn_restoreSnapshot`), une fiche de mod refusée par la politique de la session (`fn_compatCall`), les compteurs (`fn_diagCount`) et le rapport (`fn_report`).

??? info "Lignes gardées en `diag_log` brut exprès"
    | Ligne | Où | Pourquoi |
    |---|---|---|
    | `[EEM] applyCreate creating uuid= kind= class=` | `fn_applyCreate` | écrite pour chaque création ; la limite de débit perdrait la sixième création d'un collage |
    | `[EEM] verify ok rev=` | `fn_dispatchMsg` | citée dans [Tests](testing.fr.md) comme le signe qu'une désynchronisation a été réparée |
    | `[EEM] compatDiag ...` | `fn_applyMissionAttr`, `fn_captureMission`, `fn_genCapture`, `fn_genWrite`, `fn_compatDiag`, `fn_compatRefresh` | la trace à activer citée dans [Prise en charge des mods](mod-compat.fr.md), une ligne par attribut, qu'une limite couperait |
    | `[EEM] branch.mergeFailed ...` | `fn_dispatchMsg` | l'ancienne ligne, gardée à côté de la nouvelle |
    | `[EEM] launch: ...`, `[EEM-PERF]`, `[EEM-AT]` | `fn_intent*`, `fn_perfNote`, l'autotest | lues par des outils |
    | relectures de debug (`applyCreate ok`, `applyTransform`, `extWrite`) | `fn_applyCreate`, `fn_applyTransform`, `fn_extWrite` | derrière l'ancien drapeau `EEM_debug`, qui ne change pas |

??? info "Code encore en `diag_log` simple"
    Environ 900 lignes dans environ 280 fichiers, comptées comme les lignes `diag_log` qui commencent par `[EEM]`,
    hors `fn_log` et `at/`. Les plus gros groupes :

    - les fonctions du dock (`fn_dock*`, environ 110 lignes, dont la trace des clics de `fn_dockAct`) ;
    - l'intention de lancement (`fn_intent*`, 80) ;
    - les fonctions de compatibilité (`fn_compat*`, 50, dont les autres refus de `fn_compatCall`) ;
    - l'écran principal, la copie locale, le rapport des changements non partagés, les fonctions de contenu manquant
      et de configuration, `fn_heal*`, l'aperçu, l'hébergement et les fonctions `fn_mfile*` ;
    - `fn_applyOrdered` : une ligne brute `[EEM] apply rev=` par op appliquée ;
    - les lignes de démarrage de `fn_preStart`, `fn_preInit` et `addon/scripts/init3DEN.sqf`.

??? info "Chaque chemin du zip"
    | Chemin | Contenu |
    |---|---|
    | `manifest.json` | ce que contient le zip |
    | `README.txt`, `REDACTION.txt` | comment le lire ; ce qui a été masqué, avec les nombres |
    | `SKIPPED.txt` | les fichiers écartés (plafond de taille, illisible, pas un fichier texte), s'il y en a |
    | `eem/state.json` | l'état du jeu : versions, connecté, rejoint, en session (oui ou non), rôle, branche, révision, entités, files, réglages |
    | `eem/errors.json` | l'anneau d'erreurs, le plus récent en premier |
    | `eem/counters.json` | les compteurs, à plat (`refuse.op-denied`, `log.error`, ...) |
    | `eem/perf.json` | `windows` (les 30 derniers résumés par minute), `steps` (par étape, toute la session), `capture` |
    | `eem/unsynced.json` | les modifications non partagées, par raison (nombres seulement) |
    | `eem/mods.json` | les mods chargés : nom, dossier, officiel, empreinte, id Workshop, `eemAddon` (une fiche EEM le vise) |
    | `eem/extension.json` | les `stats` de l'extension |
    | `logs/rpt/*.rpt` | les 3 RPT les plus récents des 7 derniers jours, réduits |
    | `logs/extension.log` | le journal de trafic (et `.1`) |
    | `logs/server.log` | les 5000 dernières lignes du journal du serveur local |
    | `logs/app.log`, `logs/eem/*.log`, `logs/install.log`, `logs/launch-intents.log` | l'appli et l'installeur |
    | `hosting/hosting.json`, `hosting/intents/*.json` | champs choisis seulement : ni jeton, ni mot de passe, ni code, ni nom ; URL masquées |
    | `crash/crash-marker.txt`, `crash/dumps.txt` | le marqueur de sortie anormale ; les dumps de plantage des dernières 24 h, par nom |
    | `dumps/*` | sur demande : les dumps eux-mêmes, non masqués |
    | `mission/*` | sur demande : les fichiers texte du dossier de mission, masqués comme les journaux |

??? info "Règles de masquage, dans l'ordre"
    | Règle | Remplacé |
    |---|---|
    | `secret-key` | la valeur après `token`, `password`, `passwd`, `passphrase`, `secret`, `ticket`, `authorization` ; le contenu des fichiers de jeton |
    | `join-code` | la valeur après `code`, `joinCode`, `inviteCode` quand elle ressemble à un code (4 à 12 lettres ou chiffres avec une majuscule ou un chiffre), pas un code d'erreur comme `bad-resume-token` |
    | `bearer`, `url-userinfo` | `Bearer <x>`, `user:password@` dans les URL |
    | `long-hex` | 32 chiffres hexadécimaux ou plus |
    | `user-name` | le nom du compte Windows, dans les chemins `Users\<name>` et comme mot entier ; les noms transmis par le jeu (profil, Steam, nom affiché, membres de la session ; 4 caractères ou plus), comme mots entiers quelle que soit la casse, en `<name>` |
    | `steam-id` | identifiants Steam à 17 chiffres, en `steam:<8 hex>`, salés par rapport (même id, même étiquette, dans un seul rapport) |
    | `ip` | adresses IPv4 et IPv6, remplacées par leur classe : `<lan-ip>`, `<public-ip>`, `<lan-ip6>`, `<ip6>`. Le loopback reste. Les versions de mod en quatre parties (`.pbo - 1.2.3.4`, lignes avec « version ») ne sont pas des adresses |
    | `tunnel-host` | le nom aléatoire d'un tunnel `trycloudflare.com` |
    | `omitted` | l'expression d'une erreur du moteur hors du code d'EEM |

??? info "Commandes de rapport de l'extension : arguments et réponses"
    - `options` (de `plan` et `bundle`) : `dumps=1;mission=1;perf=1;missionDir=<path>`, avec `missionDir` en dernier. Le dossier de mission n'est lu que s'il se trouve dans un dossier `missions` ou `mpmissions` et contient `mission.sqm` ; sinon `mission/` est listé comme écarté
    - `report.put` : ajoute à `eem/<name>.json` (`state`, `errors`, `counters`, `perf`, `unsynced`, `mods`, `extension` ; 4 Mo chacun). Répond `ok|<bytes>`, ou `error:bad-name`, `error:busy`, `error:too-big`
    - `report.put` avec `names` : un nom de personne par ligne (4 à 128 caractères, 200 noms au plus), masqué partout comme mot entier quelle que soit la casse, et jamais écrit
    - `report.plan` : `[[path, sourceBytes, note, taken], ...]` (du JSON, lisible aussi par `parseSimpleArray`), coupé à 8000 caractères avec une dernière ligne `(N more files)`
    - `report.status` : `running`, `done|<zip>|<bytes>|<paths>`, ou `error:<reason>`
