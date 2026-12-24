# L'extension

!!! abstract "En bref"
    `EEM_x64.dll` est le seul accès du jeu au réseau : le SQF l'appelle par `"EEM" callExtension ["fn", args]`.
    Elle porte les trames au serveur, synchronise les fichiers du dossier de mission, démarre le serveur local et le
    tunnel, lit l'ordre de lancement et fabrique le rapport de problème.

<a id="what-does-the-extension-do-and-what-does-it-never-do"></a>

## Que fait l'extension, et que ne fait-elle jamais ?

Elle transporte du JSON découpé en trames entre Eden et le serveur, parce que le SQF ne sait pas ouvrir de socket.

| Elle fait | Elle ne fait jamais |
|---|---|
| porter les trames entre Eden et le serveur | lire la mémoire du jeu ou s'accrocher au moteur |
| synchroniser les fichiers du dossier de mission | lire, écrire ou envoyer `mission.sqm`, ni aucun `*.sqm`, `*.bak` ou `*.biedi` |
| démarrer le serveur local et le tunnel quand le jeu héberge | télécharger cloudflared |
| lire l'ordre de lancement laissé par l'appli | journaliser un jeton, un mot de passe ou l'adresse d'un tunnel |
| fabriquer le rapport de problème | |

La scène voyage sous forme d'ops, pas de fichier. Toute l'extension tient dans un seul fichier C++17, sans autre
dépendance que Windows.

Le contrat, avec chaque format de retour et son historique, est
[EEM_EXTENSION_SPEC.md](../../extension/EEM_EXTENSION_SPEC.md).

<a id="build-it"></a>
<a id="how-do-i-build-the-dll"></a>

## Comment compiler la DLL ?

Lancez `extension\build.bat`, puis rafraîchissez la copie versionnée.

```bat
extension\build.bat
node tools/prebuilt_dll.cjs --update
python tools/pack_pbo.py
```

1. `extension\build.bat` écrit `build\dll\EEM_x64.dll` (`cl /LD /EHsc /O2 /std:c++17`, `ws2_32.lib`, `winhttp.lib`).
2. `node tools/prebuilt_dll.cjs --update` la copie dans `prebuilt/`, la seule DLL dans git. `tools\check.bat` échoue
   tant que cette copie est plus ancienne que la source.
3. `python tools/pack_pbo.py` copie la DLL à la racine du dossier du mod, à côté de `addons\`.

`RVExtensionVersion` renvoie `1.6.0`. Prérequis et reste de la compilation : [Compilation](build.fr.md).

??? info "Comment `build.bat` trouve un compilateur"
    Il demande à `vswhere` chaque Visual Studio du PC, le plus récent d'abord. Il garde le premier dont
    `vcvars64.bat` donne vraiment un `cl.exe` x64 : on a vu un VS 18 Community installé sans le compilateur x64, à
    côté d'un VS 2022 qui marchait.

    Sans `vswhere`, il essaie les dossiers habituels de VS 18 et 2022. Sans compilateur utilisable, il s'arrête et dit
    quoi installer.

| Fichier | Rôle |
|---|---|
| `extension/eem_extension.cpp` | toute l'extension |
| `extension/build.bat` | la compilation MSVC x64 |
| `extension/EEM_EXTENSION_SPEC.md` | le contrat |
| `extension/ext_selftest.py` | test autonome du transport |
| `extension/mfile_selftest.py` | test autonome des fichiers de mission |
| `extension/hosting_selftest.py` | test autonome de l'hébergement |
| `extension/server_selftest.py` | test autonome du serveur local |
| `extension/seat_selftest.py` | test autonome de la preuve de place (`seat.*`) |

<a id="does-it-work-with-battleye"></a>

## Marche-t-elle avec BattlEye ?

Non. BattlEye refuse les extensions non signées, et celle-ci ne l'est pas. EEM est un outil d'édition : l'appli ne
passe jamais `-useBE`. Signer le PBO ne rend pas la DLL acceptable pour BattlEye.

<a id="see-what-it-is-doing"></a>
<a id="how-do-i-see-what-it-is-doing"></a>

## Comment voir ce qu'elle fait ?

Lisez d'abord `%TEMP%\EEM_traffic.log`. Il sait si le socket était ouvert, ce que le serveur a refusé et ce qui a
été jeté.

- Une ligne par événement, horodatée `HH:MM:SS.mmm`.
- Au-delà de 10 Mo, le fichier devient `EEM_traffic.log.1` et un nouveau commence.
- Le SQF règle le niveau avec `log.level` : `error`, `warn`, `info` (par défaut), `debug`, `trace`.

| Niveau | Ce qu'il ajoute |
|---|---|
| `error` | les erreurs seulement |
| `warn` | les trames jetées (`DROP`) et les avertissements |
| `info` | connexions, reconnexions, refus du serveur avec leur code, événements d'hébergement et de tunnel |
| `debug` | une ligne `SEND` ou `RECV` par trame, avec son type et sa taille |
| `trace` | la trame entière, secrets masqués, coupée à 2000 caractères |

Les trames entières n'apparaissent qu'en `trace`, parce qu'une trame transporte du contenu de mission. À tous les
niveaux, `password`, `adminToken`, `resumeToken`, `token`, `code`, `ticket`, `nonce`, `serverNonce` et `proof` sont masqués.

`stats` renvoie compteurs et durées en un seul objet JSON ; `stats reset` les remet à zéro. Ses clés :
[Diagnostic](diagnostics.fr.md#the-extension). `crash.pending` signale à l'addon que la partie précédente ne s'est
pas terminée proprement ; `crash.ack` efface ce signalement.

<a id="functions"></a>
<a id="which-functions-can-sqf-call"></a>

## Quelles fonctions le SQF peut-il appeler ?

Transport, fichiers de mission, hébergement, et quelques utilitaires. Les tables complètes sont dans la
[Référence](#reference).

| Groupe | Fonctions |
|---|---|
| Transport | `connect`, `poll`, `send`, `resume`, `seat.*`, `disconnect`, `state`, `parseUrl`, `instance` |
| Fichiers de mission | `mfile.bind`, `mfile.unbind`, `mfile.enable`, `mfile.status`, `mfile.resolve`, `mfile.reference`, `mfile.refinfo`, `mfile.check`, `mfile.sha256` |
| Hébergement | `server.*`, `tunnel.*`, `hosting.*` |
| Hors spécification | `intent`, `openConsole`, `console.passOpen`, `url.workshop`, `app.find`, `app.open`, `export.*`, `report.*`, `stats`, `log.level`, `crash.*` |

<a id="does-connect-returning-ok-mean-connected"></a>

### Un `ok` de `connect` veut-il dire connecté ?

Non. `connect` répond `ok` dès que son fil démarre, qu'un serveur existe ou non. La vérité sur le socket, c'est
`state`. N'affichez jamais « connecté » à un joueur sur la seule foi de `connect` (AGENTS.md 4.21).

<a id="where-does-openconsole-go"></a>

### Où mène `openConsole` ?

À `http://127.0.0.1:8181/` quand quelque chose y répond (la page de l'ancienne appli Node), sinon à la page
`/admin/` du serveur auquel le jeu est connecté. L'appli native ne sert aucune page : c'est le second cas qui est la
norme.

- `EEM_LAUNCHER_PORT` change le port 8181.
- L'adresse n'est construite qu'à partir de l'adresse de connexion.
- Un appel toutes les 2 secondes ; un appel plus rapide répond `error:rate-limited`.

<a id="how-does-appopen-find-the-eem-app"></a>

### Comment `app.open` trouve-t-il l'appli EEM ?

Il cherche `EEM.exe` à quatre endroits et garde la version de fichier la plus récente. À égalité, l'endroit le plus
haut dans la liste gagne.

1. Le `bin\` du mod lui-même.
2. Chaque mod du Workshop sous `<jeu>\!Workshop\` qui contient `addons\eem.pbo`.
3. La clé de registre de l'installeur.
4. `%LOCALAPPDATA%\Programs\EEM`.

Le repli de `server.start` utilise la même recherche. L'appli démarre hors de l'arbre de processus du jeu, ou la page
de téléchargement s'ouvre quand aucune copie n'existe.

??? info "Pourquoi la recherche est en cache, et son angle mort"
    Avec 300 mods du Workshop, le parcours coûte environ 5 ms. Lire la version d'un `EEM.exe` froid coûtait de 90 à
    210 ms la première fois, sur le fil du jeu.

    La liste est gardée tant que rien de ce qui l'a construite n'a bougé : la date de modification de `!Workshop`,
    la taille et la date de chaque `EEM.exe` trouvé. La première recherche tourne sur un fil lancé quand le moteur
    charge la DLL.

    Angle mort : un `eem.pbo` ajouté dans un dossier de mod qui existait déjà n'est vu que quand `!Workshop`
    lui-même change.

<a id="does-reportplan-block-the-game"></a>

### `report.plan` bloque-t-il le jeu ?

Il tourne sur le fil du jeu, donc son parcours du dossier de mission est plafonné. Il saute les entrées qui
commencent par un point, comme l'observateur des fichiers de mission, et s'arrête à 4000 entrées.

Mesuré : un `.eem-backup` de 20000 fichiers lui coûtait 21 ms. Le rapport lui-même est décrit dans
[Diagnostic](diagnostics.fr.md).

<a id="frames-and-joins"></a>
<a id="how-do-frames-travel-between-sqf-and-the-server"></a>

## Comment les trames passent-elles entre le SQF et le serveur ?

Sous forme d'enveloppes v1 ([Protocole](protocol.fr.md)) : `send` en met une en file, `poll` rend toutes celles qui
attendent.

- `poll` renvoie toujours un tableau JSON bien formé qui tient dans le tampon de sortie, `[]` s'il est vide.
- Une trame plus grande que le tampon sort en parties `ext.chunk` consécutives `{ id, i, n, d }`.
- Mettre bout à bout les `d` pour `i = 0..n-1` redonne le texte d'origine. Aucune tranche ne coupe une séquence
  UTF-8.
- `EEM_fnc_fragFeed` les remonte avec le même tampon que les trames `frag` du serveur : 16 messages en cours,
  8 Mio chacun, 30 s de délai.
- Chaque `session.join` et `session.create` reçoit `"mfile"` dans ses `caps`.

<a id="what-happens-when-the-connection-drops"></a>

### Que se passe-t-il quand la connexion tombe ?

Un fil de fond se reconnecte et rejoue le dernier `session.join` ou `session.list` envoyé par le SQF. Il y ajoute le
jeton de reprise de `resume` quand la trame n'en a pas. Après un `connect` avec `hold`, il n'envoie aucune arrivée avant
que le SQF en ait envoyé une.

| Cas | Attente entre deux essais |
|---|---|
| tout essai raté | 0,5 s, puis le double, avec 20 % d'écart au hasard dans un sens ou dans l'autre |
| poignée de main refusée (quelque chose répond et dit non) | plafonnée à 30 s |
| rien sur le port, ou lien perdu (un serveur local qui démarre encore) | plafonnée à 3 s |
| socket resté ouvert 10 s | le compte repart à zéro |

L'écart au hasard évite qu'une salle pleine de clients frappe en cadence à la porte d'un serveur relancé. À la
première connexion, l'extension n'envoie rien d'elle-même, sauf pour les bancs de test qui appellent `connect` avec
un identifiant de session et n'envoient jamais d'arrivée.

<a id="what-happens-to-frames-queued-while-offline"></a>

### Que deviennent les trames en attente hors ligne ?

Elles attendent dans la file sortante, jusqu'à 1000 trames, et partent à la prochaine connexion au même serveur.
Au-delà de 1000, une trame est jetée et journalisée en `DROP`.

- Un `ui.open` ou `ui.query` qui a attendu plus de 5 s est jeté à l'envoi : une fenêtre en retard est pire qu'aucune.
- Un `session.create` ou `session.join` qui a attendu plus de 10 s est jeté aussi.
- Sur un `connect` vers un autre serveur, toutes les trames en file pour l'ancien sont jetées : mettez en file après `connect`.

Les trames entrantes sont plafonnées à 2000 trames et 32 Mio dans la boîte de réception. Ce qui dépasse est jeté et
journalisé en `DROP`. Un message WebSocket seul de plus de 8 Mio ferme le socket.

Une trame du serveur qui n'est pas de l'UTF-8 valide, contient un octet NUL brut ou n'est pas exactement un
objet JSON est jetée à l'arrivée, seule, avec une ligne `DROP` qui donne la raison (`stats` les compte sous
`drops.bad`). Le poll remet à SQF plusieurs trames dans un seul tableau : une seule trame de ce genre rendait tout le
lot indécodable. Un NUL échappé (`\u0000`) est du JSON valide que le serveur écrit lui-même, et passe : le jeter
laisserait un trou de révision.

Le marqueur `"adminToken":"@local"` d'une trame venue de SQF n'est rempli avec le jeton admin du serveur de ce PC que
s'il est l'`adminToken` de premier niveau de la trame, que le `kind` de premier niveau est `ui.query` ou
`session.list`, et que le socket est sur ce serveur. Une trame qui porte le marqueur deux fois n'est pas envoyée
(`send` répond `refused`).

<a id="string-marshaling"></a>
<a id="why-does-the-extension-strip-quotes-from-arguments"></a>

### Pourquoi l'extension retire-t-elle des guillemets aux arguments ?

Parce que la forme tableau de `callExtension` emballe chaque chaîne à la manière du SQF. `{"v":1}` arrive sous la
forme `"{""v"":1}"` : des guillemets autour, les guillemets intérieurs doublés.

- L'extension retire la paire extérieure et remplace `""` par `"` avant de mettre en file la charge d'un `send`.
  Oubliez ça et le serveur rejette chaque envoi d'Eden en `bad-json`.
- Les champs d'identité (session, client, nom, adresse) reçoivent le même traitement. Sinon des identifiants entre
  guillemets reviennent en écho et l'addon ne reconnaît plus ses propres ops.
- Le chemin de retour n'a besoin d'aucune opération inverse.

<a id="mission-files"></a>
<a id="how-does-the-extension-sync-mission-files"></a>

## Comment l'extension synchronise-t-elle les fichiers de mission ?

Un seul fil lie le dossier de mission, le surveille, envoie les fichiers modifiés et écrit ceux qu'il reçoit. Le
côté serveur et les règles de conflit sont dans [Synchro](sync.fr.md#mission-files) ; les messages, dans
[Protocole](protocol.fr.md).

- Toute trame entrante dont le type commence par `mfile.` est consommée par l'extension.
- Le SQF ne voit que les trames `mfile.note` que l'extension fabrique : `bound`, `written`, `backed-up`, `deleted`,
  `conflict`, `refused`, `sent`, `sent-delete`.
- Un seul fil possède tout l'état des fichiers de mission. Ni le fil du jeu ni le socket n'attendent jamais un
  hachage ou une écriture disque.

<a id="binding-a-folder"></a>
<a id="which-folder-does-it-bind"></a>

### Quel dossier lie-t-elle ?

Le premier qui convient parmi trois endroits :

1. Le dossier de `getMissionPath ""`.
2. `Documents\Arma 3\{missions,mpmissions}\<nom>.<monde>`.
3. La même chose sous `Arma 3 - Other Profiles\<profil>`.

Un dossier convient seulement s'il existe, n'est pas un point d'analyse, s'appelle `<nom>.<monde>` et contient
`mission.sqm`. Un nom `tempMission*`, ou pas de nom du tout, n'est jamais lié.

Le `<nom>.<monde>` lié de l'hôte est envoyé en `mfile.mission`. Un arrivant n'est actif que si son propre dossier
porte le même nom ; sinon `mfile.status` dit `waiting-save` ou `wrong-mission`.

<a id="watching-and-sending"></a>
<a id="when-does-it-send-a-file"></a>

### Quand envoie-t-elle un fichier ?

Quand le fichier est stable sur deux passages et que son hachage a changé.

- Le guetteur parcourt le dossier toutes les 2 s : profondeur 8, 4000 entrées au plus.
- Les entrées qui commencent par un point, comme `.eem-backup`, et les points d'analyse sont ignorés.
- Un fichier est haché dès que sa date de modification et sa taille sont identiques sur deux passages de suite.
- Un envoi et un téléchargement à la fois, en morceaux de 128 Kio.
- Un transfert inactif pendant 60 s est abandonné, et repris par le manifeste ou le passage suivant.

L'index `%LOCALAPPDATA%\EEM\mfiles\<hachage du dossier>.idx` garde la session, la branche et le SHA-256 de chaque
fichier lors de sa dernière synchro.

| Fichier local face à l'index | Sens |
|---|---|
| égal | prendre la version du serveur |
| différent | l'envoyer, avec `baseSha` égal à l'index |

<a id="does-it-ever-guess-a-deletion"></a>

### Devine-t-elle parfois une suppression ?

Non. Un fichier local ne part dans `.eem-backup` que sur une pierre tombale ou un changement de branche. Une
suppression locale n'est envoyée qu'après deux passages complets sans le fichier et une vérification fraîche qui le
confirme.

<a id="writing"></a>
<a id="how-does-it-write-a-received-file"></a>

### Comment écrit-elle un fichier reçu ?

Dans le dossier lié seulement, une fois que les octets correspondent à leur SHA-256.

1. Vérifier le chemin : les règles du serveur (vecteurs partagés dans `tests/mfile_paths.json`), `GetFullPathNameW`
   sous le dossier, aucun point d'analyse nulle part sur le chemin.
2. Copier un fichier local différent de la dernière version synchronisée dans
   `<dossier>\.eem-backup\<YYYYMMDD-HHMMSS>\<chemin>`.
3. Écrire les données dans un fichier temporaire.
4. Remplacer par `MoveFileExW` (`REPLACE_EXISTING`, `WRITE_THROUGH`), réessayé 10 fois toutes les 200 ms en cas de
   violation de partage, de violation de verrou ou d'accès refusé.
5. Mettre aussitôt le hachage du fichier écrit dans l'index : le passage suivant ne renvoie rien.

Une suppression distante déplace aussi le fichier dans `.eem-backup`. `.eem-backup` n'est jamais synchronisé.

Tant que `allowInit` est coupé, les fichiers de code (`.sqf .sqs .fsm .ext .hpp .h .cpp .inc .cfg .sqfc`) ne sont
ni envoyés ni écrits.

<a id="does-it-ever-touch-missionsqm"></a>

### Touche-t-elle parfois à `mission.sqm` ?

Seulement dans `mfile.reference`, et seulement pour le copier en local vers `eem_reference/mission_reference.sqm` dans
le dossier lié, quand il est lié et que le fichier a changé. Il n'est jamais envoyé.

<a id="hosting"></a>
<a id="how-do-the-game-and-the-app-share-one-server"></a>

## Comment le jeu et l'appli partagent-ils un seul serveur ?

Par `%LOCALAPPDATA%\EEM\hosting.json`. Un PC fait tourner un seul serveur EEM et au plus un tunnel. Celui qui
démarre le serveur en est propriétaire ; l'autre côté s'y rattache et ne l'arrête jamais.

Le côté appli est `app-native/src/core/hosting.rs`, avec le même format et les mêmes règles.

```json
{ "v": 1, "owner": "app|game|", "pid": 1234,
  "server": { "state": "stopped|starting|running", "port": 8090, "lanAddrs": ["192.168.1.20"], "tokenFile": "C:\\...\\local-server.token" },
  "tunnel": { "state": "stopped|starting|up|failed", "url": "wss://<words>.trycloudflare.com", "error": "" },
  "shared": { "url": "wss://host[:port]" }, "mode": "lan|tunnel|shared|",
  "session": { "id": "", "code": "", "title": "" }, "updatedAt": 0 }
```

- Chaque champ est vérifié à la lecture ; les champs inconnus sont ignorés.
- Le jeton n'est jamais dans le fichier, seulement le chemin du fichier qui le contient.
- Un propriétaire est périmé quand son processus n'existe plus, ou que son serveur dit `running` mais ne répond plus
  à `GET /v1/health`. Un lecteur considère alors propriétaire, serveur et tunnel comme arrêtés ; `mode`, `shared` et
  `session` restent.

<a id="how-is-hostingjson-written-without-blocking-the-game"></a>

### Comment `hosting.json` s'écrit-il sans bloquer le jeu ?

Le fil d'hébergement l'écrit sous `hosting.lock` ; un appel ne fait que mettre sa modification en file et rend la
main.

- Le verrou est créé en exclusif. Un verrou de plus de 5 s appartient à un écrivain qui a planté et il est repris.
- Les données vont dans un fichier temporaire qui remplace ensuite le vrai.
- `hosting.read` pose chaque modification pas encore écrite par-dessus le fichier : le jeu voit tout de suite ses
  propres modifications.
- Le `ok` de `hosting.mode` ou `hosting.session` veut dire « enregistré, et c'est ce que `hosting.read` montre
  maintenant ».
- L'appli voit la modification quand le verrou laisse passer l'écriture : 1,5 s au pire.

Mesuré avant cette conception : attendre un verrou tenu par l'appli coûtait 1,56 s sur le fil du jeu, pour
`hosting.mode`, `server.start` et `tunnel.stop`.

??? info "Pourquoi le fil d'hébergement ne peut pas exécuter le code d'une DLL déchargée"
    Le fil d'hébergement garde une référence sur la DLL tant qu'il tourne et s'en va après 5 s sans rien à faire. Sa
    file a son propre petit verrou. Les verrous du serveur et du tunnel ne sont pris que pour lire ou changer la
    mémoire, jamais pendant une attente : les lectures d'état à 1 Hz ne l'attendent jamais.

<a id="which-port-does-serverstart-use"></a>

### Quel port `server.start` prend-il ?

Celui demandé (8090 par défaut), sauf si quelque chose l'occupe.

- Il se rattache à un propriétaire vivant, ou à un serveur EEM qui répond sur le port sans être enregistré.
- Si autre chose occupe le port, il prend le suivant de libre, de port+1 à port+10, sinon `error:no-free-port`.
- Le port renvoyé est celui réellement ouvert.

<a id="the-local-server"></a>
<a id="how-does-the-game-start-its-own-server"></a>

### Comment le jeu démarre-t-il son propre serveur ?

`server.start` lance `bin\eem-server.exe` depuis le dossier de la DLL. Le SQF ne passe ni chemin ni ligne de
commande, seulement un numéro de port facultatif.

- Sans lui : `bin\EEM.exe --eem-server`, puis le `EEM.exe` le plus récent du PC avec le même argument. L'appli
  transmet tout à sa propre copie d'`eem-server`.
- Quand Windows refuse avec 1450 (`ERROR_NO_SYSTEM_RESOURCES`), il réessaie deux fois, à 250 ms d'écart, puis répond
  `error:spawn-1450`. `tunnel.start` fait de même. Tout autre code revient aussitôt.
- Le serveur écoute le réseau local et garde ses données dans `%LOCALAPPDATA%\EEM\local-server`.
- Il reçoit `EEM_EMBEDDED=1` : quand le jeu de l'hôte s'en va, la session se termine pour tout le monde.
- Il reçoit `EEM_TUNNEL=cloudflared` (une valeur héritée est retirée) : le jeu peut ouvrir son tunnel plus tard, et
  le serveur lit la variable une seule fois au démarrage pour croire les en-têtes `cf-*` de cloudflared sur les sockets
  locaux.
- Le jeton admin est généré une fois (144 bits), gardé dans `%LOCALAPPDATA%\EEM\local-server.token`, passé à
  l'enfant par son environnement, jamais journalisé.
- Le serveur et le tunnel tournent dans un même Job Object avec kill-on-close : les deux meurent avec le jeu, même
  s'il plante.

<a id="what-does-serverstop-do"></a>

### Que fait `server.stop` ?

Il répond `stopping|port|pid` tout de suite ; le fil d'hébergement fait le reste.

1. Arrêter le tunnel.
2. Envoyer `session.leave` quand ce jeu est connecté à son propre serveur, et lui laisser jusqu'à 1 s pour prévenir
   les membres.
3. Tuer le processus et attendre sa fin.
4. Vider `hosting.json`.

D'ici là, `server.status` dit `stopping|port|pid|no`, et `server.start` comme `tunnel.start` répondent
`error:stopping`. Ensuite il dit `stopped|0|0|no`. Un processus encore vivant 3 s après l'ordre d'arrêt est
journalisé et redevient `running`.

Mesuré avant le fil d'hébergement : le fil du jeu attendait 0,35 s quand il était connecté, et 1,5 s de plus quand
l'appli tenait `hosting.lock`.

<a id="why-does-a-closed-port-fail-at-once"></a>

### Pourquoi un port fermé échoue-t-il tout de suite ?

Les sondes en boucle locale (`/v1/health`, « quelque chose répond-il sur ce port ») coupent les renvois de SYN sur
leur socket.

Sans cela, chaque sonde d'un port fermé attendait ses 250 ms entières : à chaque `server.start`, et à
chaque lecture d'état tant que le serveur tournait sans écouter encore.

<a id="cloudflared"></a>
<a id="how-is-the-tunnel-started-and-checked"></a>

### Comment le tunnel est-il lancé et vérifié ?

C'est un tunnel rapide de cloudflared. Il se connecte vers l'extérieur, chez Cloudflare : l'hôte n'ouvre aucun port.

| Élément | Où ou quoi |
|---|---|
| Épingle (version, adresse officielle, SHA-256) | `<mod>\bin\setup\cloudflared.json` ou `<app>\setup\cloudflared.json`, le fichier que lit le téléchargeur de l'appli |
| Programme | `%LOCALAPPDATA%\EEM\tools\cloudflared.exe` ou `<app>\tools\cloudflared.exe` ; ne tourne que si son SHA-256 correspond à l'épingle |
| Ligne de commande | figée : `tunnel --no-autoupdate --url http://127.0.0.1:<port>` |
| Adresse publique | écrite dans `hosting.json`, jamais journalisée |
| Pas installé | `error:not-installed` renvoie le joueur vers l'appli ; l'extension ne télécharge rien |

Le cache des hachages est `%LOCALAPPDATA%\EEM\cloudflared.sha256.json` :
`{v:1, entries:[{path, size, mtimeMs, sha256}]}`, 8 entrées au plus.

- Chemin, taille et date correspondent : le hachage gardé est comparé à l'épingle tout de suite.
- Sinon `tunnel.start` répond `starting|port` et un fil à part hache le fichier. Une différence apparaît en
  `failed||game|hash-mismatch`.
- Le cache garde des hachages, jamais un verdict : l'épingle est comparée à chaque démarrage.

<a id="launch-intent"></a>
<a id="how-does-the-game-read-the-launch-order"></a>

## Comment le jeu lit-il l'ordre de lancement ?

`intent` lit le fichier que l'appli a écrit avant de démarrer le jeu, et le supprime dans le même appel. Le premier
fichier qui existe gagne :

1. `EEM_INTENT_DIR\eem_launch.json` (substitution pour les tests).
2. `%LOCALAPPDATA%\EEM\intents\<profil>.json`.
3. `%LOCALAPPDATA%\EEM\intents\default.json`.
4. Un ancien `eem_launch.json` à côté de la DLL, puis dans `%LOCALAPPDATA%\Arma 3`.

Le fichier doit faire 4096 octets au plus, être un objet JSON et avoir moins de 15 minutes. Un fichier refusé est
supprimé aussi, et le suivant est essayé. Une partie plantée ne peut donc pas rejouer une arrivée périmée plus tard.

Le SQF revérifie les champs. Le contrat entre les deux côtés est AGENTS.md 4.25.

<a id="self-tests"></a>
<a id="how-do-i-test-it-without-arma"></a>

## Comment la tester sans Arma ?

Lancez les quatre tests autonomes, avec Python 64 bits sous Windows. Chacun accepte un chemin de DLL facultatif ;
par défaut, celui qu'écrit `extension\build.bat`.

| Commande | Ce qu'elle prouve |
|---|---|
| `python extension/ext_selftest.py` | la sortie de `poll` toujours bien formée et dans le tampon de 10240 octets, le remontage des `ext.chunk` octet pour octet, pas d'arrivée en mode écoute, l'arrivée rejouée à la reconnexion |
| `python extension/mfile_selftest.py` | contre un vrai serveur : règles de chemin, refus de liaison, envoi, écriture atomique, copies de sauvegarde, suppression de l'écho, suppression distante, marqueurs de conflit, jonction refusée, contrôle des identifiants Workshop |
| `python extension/hosting_selftest.py` | rattachement à l'appli ou à un serveur non enregistré, port libre suivant, fichier périmé, refus d'épingle et de hachage, tunnel ouvert puis arrêté, et les temps sur le fil du jeu (plus bas) |
| `python extension/server_selftest.py` | `server.start`, `status`, `stop` (répond `stopping`, puis `stopped`), `token`, `addrs` dans un dossier de mod jetable avec un `LOCALAPPDATA` temporaire |

- `mfile_selftest.py` démarre le serveur Rust : `EEM_SERVER_BIN`, sinon la version release de `server-rs`.
- `server_selftest.py` tourne contre `dist\eem-server-win-x64.exe`, sinon la version release de `server-rs`.
- `hosting_selftest.py` fabrique un faux serveur et un faux cloudflared avec MSVC : un SKIP mesuré sans
  compilateur. `ext_selftest.py` le lance aussi.
- Ses temps sur le fil du jeu : `app.find` après le préchauffage au chargement, les lectures d'état pendant que le
  serveur n'écoute pas, et `hosting.mode`, `tunnel.stop` et `server.stop` pendant qu'un autre processus tient
  `hosting.lock`.

Points de test lus dans l'environnement : `EEM_OPEN_CAPTURE` (noter les adresses au lieu de les ouvrir),
`EEM_LAUNCHER_PORT`, `EEM_INTENT_DIR`, `EEM_TUNNEL_TEST_DIR`.

Ce qu'ils ne peuvent pas prouver : la vraie taille de sortie du moteur, un vrai cloudflared, deux vrais PC, et
`getMissionPath`, `missionName` et `OnMissionSave` dans Eden. Pour ça, il faut le jeu.

<a id="pitfalls-we-already-paid-for"></a>
<a id="pitfalls-what-has-already-gone-wrong"></a>

## Pièges : qu'est-ce qui a déjà mal tourné ?

| Piège | Règle |
|---|---|
| Un drapeau de marche passé à un paramètre nommé `stopFlag` : chaque réception échouait aussitôt | le drapeau du fil veut dire « tourne » ; nommez ces paramètres `runFlag` |
| Un serveur de test qui répond à chaque morceau de données ressemble trait pour trait à un bogue de réception | lisez le journal du trafic et le côté serveur avant de toucher à l'extension |
| Les processus Node auxiliaires lancés depuis des shells éphémères meurent sans un bruit | démarrez les serveurs de test en mode détaché |

<a id="reference"></a>

## Référence

??? info "Fonctions de transport"
    | Fonction | Arguments | Résultat |
    |---|---|---|
    | `connect` | `[url, sessionId, clientId, name, "hold"?]` | `ok` ; démarre le fil qui ouvre le socket (`ws://` par WinSock, `wss://` par WinHTTP avec vérification du certificat) |
    | `poll` | `[timeoutMs]` | un tableau JSON des trames entrantes en attente, `[]` s'il n'y en a pas ; toujours bien formé et dans le tampon de sortie |
    | `send` | `[jsonFrame]` | `ok` ; met une trame en file sans bloquer |
    | `resume` | `[token]` | garde le secret de reprise (hexadécimal, 128 caractères au plus ; vide l'efface) ; `bad token` sinon |
    | `seat.ask`, `seat.url` | `[]` | `nonce\|url` pour un `seat.prove` (un nonce nouveau à chaque fois), ou l'url seule : l'adresse appelée par `connect`, dans sa seule écriture ; `error:no-address` sinon |
    | `seat.check` | `[token, url, sessionId, clientId, nonce, serverNonce, proof]` | `ok`, `no`, ou `bad` pour un champ mal formé ; comparaison en temps constant ([Protocole](protocol.fr.md#seat-proof)) |
    | `disconnect` | `[]` | `ok` ; remet aussi à zéro l'état des fichiers de mission |
    | `state` | `[]` | `up`, `down` ou `stopped`, puis la taille de la file sortante et la dernière erreur |
    | `parseUrl` | `[url]` | `ws` ou `wss`, hôte, port, chemin ; `bad` en cas de refus |
    | `instance` | `[]` | un identifiant propre à ce processus du jeu (`ent_` et 16 chiffres hexadécimaux) |

??? info "Fonctions des fichiers de mission"
    | Fonction | Arguments | Résultat |
    |---|---|---|
    | `mfile.bind` | `[missionName, worldName, profileName, getMissionPath "", isHost 0/1, sessionName?]` | `requested` ; le fil des fichiers de mission cherche le dossier |
    | `mfile.unbind` | `[reason]` | `requested` ; plus rien n'est lu ni écrit |
    | `mfile.enable` | `["0" ou "1"]` | `on` ou `off` ; l'interrupteur par utilisateur |
    | `mfile.status` | `[]` | `state\|synced\|pending\|conflicts\|mission\|firstConflict\|conflictIsCode\|allowCode\|bindDetail\|total`, `-` pour un champ vide |
    | `mfile.resolve` | `["ours" / "theirs" / "both", path?]` | `requested` ; résout le chemin, ou le premier fichier en conflit |
    | `mfile.reference` | `[]` | `requested` ; copie `mission.sqm` vers `eem_reference/mission_reference.sqm` quand le dossier est lié et que le fichier a changé |
    | `mfile.refinfo` | `[]` | `<by>\|<ageSeconds>` de la copie de référence, ou `-` |
    | `mfile.check` | `[path]` | point de test : le verdict sur le chemin, mêmes règles que le serveur |
    | `mfile.sha256` | `[text]` | point de test : SHA-256 de l'argument |

??? info "Fonctions d'hébergement"
    | Fonction | Résultat |
    |---|---|
    | `server.start [port]` | `starting\|port\|pid`, `already\|port\|pid`, `attached\|port\|pid\|<owner>`, `error:no-free-port`, `error:stopping` (un arrêt est encore en cours) ou une autre `error:` |
    | `server.stop` | `stopping\|port\|pid`, `not-running`, `error:not-owner\|<owner>` |
    | `server.status` | `running\|port\|pid\|healthy` ou `starting`, `stopping\|port\|pid\|no`, `stopped\|0\|0\|no`, `exited\|...` ; un 5e champ `attached:<owner>` en cas de rattachement |
    | `server.token` | le jeton admin du serveur utilisé |
    | `server.addrs` | les adresses réseau local de ce PC |
    | `tunnel.start` | `starting\|port`, `already\|url`, `attached\|url\|owner`, ou `error:no-server`, `not-installed`, `hash-mismatch`, `no-pin`, `not-owner`, `spawn-N`, `job-N` |
    | `tunnel.stop` | `stopped`, `not-running`, `error:not-owner\|<owner>` |
    | `tunnel.status` | `<state>\|<url>\|<owner>\|<error>` ; les erreurs comprennent `exited` et `timeout` (pas d'adresse après 45 s) |
    | `hosting.read` | `hosting.json` après la vérification de vie |
    | `hosting.invite` | les adresses à partager, la meilleure d'abord : tunnel, serveur partagé, puis `ws://<ip locale>:<port>` |
    | `hosting.mode [mode, url]` | `ok`, `error:bad-mode`, `error:bad-url` |
    | `hosting.session [id, code, title]` | `ok`, `error:bad-arg` |

??? info "Fonctions que la spécification ne liste pas"
    | Fonction | Ce qu'elle fait |
    |---|---|
    | `intent [profile]` | lit l'ordre de lancement et supprime le fichier dans le même appel |
    | `openConsole [view]` | ouvre une console dans le navigateur ([Où mène `openConsole` ?](#where-does-openconsole-go)) |
    | `console.passOpen [token]` | ouvre le `/admin/` du serveur sur un passe d'hôte (`console.pass`, 0.7.0) : le jeton doit être `eemp_` + 64 hexadécimaux minuscules, l'adresse est celle de la connexion (`https` quand elle est en `wss`), jamais le lanceur ; le journal montre l'adresse avec `#pass=<omitted>` ; un appel toutes les 2 s |
    | `url.workshop [id]` | ouvre une page du Workshop ; l'identifiant fait de 1 à 20 chiffres, 6 pages au plus par tranche de 10 s |
    | `app.find`, `app.open` | trouve l'appli EEM et lance la copie la plus récente hors de l'arbre de processus du jeu, ou ouvre la page de téléchargement |
    | `export.start [sessionId]`, `export.status`, `export.open`, `export.dir`, `export.nameok` | télécharge l'archive d'historique d'une session dans `%LOCALAPPDATA%\EEM\exports` |
    | `report.bundle`, `report.plan`, `report.put`, `report.reset`, `report.status`, `report.open`, `report.dir`, `report.redact` | fabrique le rapport de problème (schéma `eem-report/2`) dans `%LOCALAPPDATA%\EEM\reports` ; voir [Diagnostic](diagnostics.fr.md) |
    | `stats [reset]`, `log.level [level]` | compteurs et durées ; le niveau du journal |
    | `crash.pending`, `crash.ack` | le signalement de sortie non propre de la partie précédente |
