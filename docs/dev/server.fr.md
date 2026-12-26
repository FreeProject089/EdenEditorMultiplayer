# Le serveur

Version simple : [Héberger et rejoindre](../user/hosting.fr.md).

!!! abstract "En bref"
    Le serveur Rust de `server-rs/` tranche : il numérote chaque modification, vérifie qui peut la faire, garde
    l'historique et le relaie. Un port TCP, 8090 par défaut. Aucun mod requis ; l'appli et le dock le lancent pour
    les joueurs.

<a id="rust-server"></a>
<a id="build-it-and-run-it"></a>
<a id="how-do-i-build-and-run-it"></a>

## Comment le compiler et le lancer ?

Compilez avec une chaîne Rust stable ; aucun crate n'est téléchargé.

```bash
cd server-rs
cargo build --release
```

Le binaire est `server-rs/target/release/eem-server.exe` sous Windows, `server-rs/target/release/eem-server` sous
Linux. Compilez sur la machine cible (x86_64 ou arm64), ou fabriquez un binaire Linux statique depuis n'importe où :

```bash
rustup target add x86_64-unknown-linux-musl
CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld cargo build --release --target x86_64-unknown-linux-musl
```

Ensuite, lancez-le :

```bash
eem-server                                  # ce PC seulement, 127.0.0.1:8090
eem-server --host                           # le réseau local : écoute 0.0.0.0 et affiche les adresses à partager
eem-server --port 8090 --data /var/lib/eem --dedicated
eem-server --config /etc/eem/eem-server.json
```

Un seul port porte à la fois le WebSocket et les routes HTTP. Au premier démarrage, le serveur affiche son dossier
de données, ses adresses et l'endroit où se trouve son jeton admin. Tout ce qu'il faut pour compiler est dans
[Compiler](build.fr.md).

<a id="which-mode-does-a-start-give-me"></a>

### Quel mode un démarrage me donne-t-il ?

Les options décident du mode, et le mode décide de l'adresse d'écoute et de la règle du jeton.

| Mode | Comment l'obtenir | Écoute | Jeton admin |
|---|---|---|---|
| local | aucune option | `127.0.0.1` | `admin.token`, créé au premier démarrage |
| réseau local | `--host` ou `--lan` | `0.0.0.0` | `admin.token`, créé au premier démarrage |
| dédié | `--dedicated`, ou un fichier de configuration | `127.0.0.1` sauf si `bind` ou `--bind` dit autre chose | obligatoire sur toute adresse qui n'est pas la boucle locale |
| public | `--public` ou `EEM_PUBLIC=1` | `0.0.0.0` sauf si `bind` est réglé | toujours obligatoire, jamais généré |

IPv4 doit toujours marcher : le client du jeu ne se rabat pas d'IPv6 vers IPv4.

- Une écoute sur la boucle locale ouvre `127.0.0.1` et `::1`.
- Écouter `0.0.0.0` ajoute `::1`.
- Écouter `::` ajoute `0.0.0.0` quand le système n'a pas de double pile.

<a id="how-it-is-put-together"></a>
<a id="how-is-it-put-together"></a>

## Comment est-il construit ?

Un fil de lecture par connexion, un répartiteur, et un groupe de fils d'écriture.

```mermaid
flowchart LR
  C1["Socket client"] --> R1["Fil de lecture"]
  C2["Socket client"] --> R2["Fil de lecture"]
  R1 --> D["Répartiteur, un verrou d'état par lot"]
  R2 --> D
  D --> S[("Dossier de données : projets, journaux, objets")]
  D --> W["Groupe d'écriture"]
  W --> C1
  W --> C2
  H["HTTP : santé, infos, console admin"] --> D
```

1. Le répartiteur prend le verrou d'état une fois par lot de messages.
2. Il les applique et les ajoute au journal.
3. Il confie les réponses au groupe d'écriture : la moitié des processeurs, entre 2 et 8 fils.
4. Chaque socket reçoit au plus une écriture par lot.

Un pair qui n'accepte plus rien pendant 10 secondes est coupé : un client bloqué ne retient pas les autres.

`unsafe` est interdit partout sauf dans `server-rs/src/sys.rs`, qui enveloppe la source d'aléa de Windows et les
signaux d'arrêt. `SIGINT`, `SIGTERM` et la fermeture de la console Windows arrêtent tous le serveur proprement.

<a id="settings"></a>
<a id="how-do-i-configure-it"></a>

## Comment le configurer ?

Par options, variables d'environnement ou fichier JSON. Du plus fort au plus faible : option, variable
d'environnement, fichier de configuration, valeur par défaut.

Le port suit le même ordre : `--port`, puis `EEM_PORT`, puis `PORT`, puis le fichier, puis 8090.

<a id="command-line-flags"></a>
<a id="which-command-line-flags-are-there"></a>

### Quelles options de ligne de commande existent ?

Seize : port, écoute et mode, dossier de données, jeton et fichier de configuration, plafonds, rétention, plafond de données, écritures
de l'API locale, aide.

??? info "Toutes les options"
    | Option | Rôle |
    |---|---|
    | `--port N` | port d'écoute |
    | `--bind ADDR` | adresse d'écoute |
    | `--host`, `--lan` | mode réseau local, écoute `0.0.0.0` |
    | `--data DIR` | dossier de données |
    | `--admin-token T` | jeton admin |
    | `--config FILE` | fichier de configuration |
    | `--dedicated` | mode strict : refuse une écoute réseau sans jeton admin |
    | `--public` | mode public |
    | `--require-password` | refuse de créer une session sans mot de passe |
    | `--max-clients N` | plafond de connexions |
    | `--max-sessions N` | plafond de sessions |
    | `--max-players N` | membres par session, 256 au plus |
    | `--retention-days N` | range les sessions inactives (voir la clé `retentionDays`) |
    | `--max-data-mb N` | une fois que les projets occupent N Mo, refuse les nouvelles sessions et toute écriture dans les sessions existantes (ops, commits, envois, imports) jusqu'à ce que de la place soit faite (voir la clé `maxDataMb`) |
    | `--local-api-write` | active les routes d'écriture de l'[API locale pour développeurs](tools.fr.md#the-local-developer-api) |
    | `--help`, `--version` | affiche les options ou la version et quitte ; rien n'est lu ni créé |

    Tout autre argument arrête le serveur avant son démarrage, avec le code de sortie 2 (`--port=9000` compris : la
    valeur vient après une espace). Il était ignoré, si bien qu'un `--prot 9000` mal tapé démarrait un serveur sur 8090.

Sur une machine partagée, gardez le jeton hors de la ligne de commande : la liste des processus le montre à tous les
utilisateurs. Passez par `adminTokenFile` ou `EEM_ADMIN_TOKEN`.

<a id="configuration-file"></a>
<a id="what-goes-in-the-configuration-file"></a>

### Que mettre dans le fichier de configuration ?

Copiez `server/eem-server.example.json` (ou `server-rs/packaging/eem-server.example.json`) en `eem-server.json` et
passez-le avec `--config` ou `EEM_CONFIG`.

- Toutes les clés sont facultatives.
- Une clé inconnue est signalée au démarrage puis ignorée.
- Les clés qui commencent par `_` ou `$` sont des commentaires.
- Un mauvais type ou une valeur hors limites empêche le démarrage.

`retentionDays` met les projets inactifs dans `<data>/trash/` (gardés 7 jours) et supprime les sessions plates
inactives de la 0.6 ; une session ouverte n'est jamais touchée.

`maxDataMb` plafonne la taille de `<data>/projects/`. Au-delà, une nouvelle session est refusée (`storage-full`,
avec la taille et le plafond dans le détail, et une ligne `disk.cap_reached` dans le journal), de même que toute
nouvelle écriture dans les sessions déjà là (une modification, un enregistrement, un envoi : `storage-full` aussi), par le jeu, `/v1/send`, un import ou un
remplacement, comme par les boutons version, branche et restauration de la console.
Ce qu'elles contiennent reste : les membres rejoignent, lisent et exportent toujours, et une modification refusée
leur dit pourquoi. Avant 0.7.0, les sessions ouvertes continuaient d'écrire au-delà du plafond, qui ne retenait donc
rien. Le chiffre est mesuré au démarrage, tenu à jour à chaque objet et ligne d'op écrits, et mesuré de nouveau toutes les 5 minutes et dès
qu'un projet s'en va. La corbeille ne compte pas : elle se vide seule après 7 jours, et y mettre un projet (à la
main, par `session.close` ou par la rétention) est justement la façon de faire de la place.

??? info "Toutes les clés de configuration"
    | Clé | Par défaut | Rôle |
    |---|---|---|
    | `port` | 8090 | port TCP, de 1 à 65535 |
    | `bind` | `127.0.0.1`, ou `0.0.0.0` en mode public | adresse d'écoute |
    | `adminToken`, `adminTokenFile` | aucun | jeton admin, 12 caractères ou plus ; un chemin de fichier relatif part du dossier du fichier de configuration |
    | `dataDir` | dossier de l'utilisateur | dossier de données, relatif au dossier du fichier de configuration |
    | `maxSessions` | 1000 | plafond de sessions, de 1 à 100000 |
    | `maxClients` | 2048 | plafond de connexions, de 1 à 100000 |
    | `maxPlayersPerSession` | 128 | membres par session, de 1 à 256 |
    | `sessionPasswords` | `optional` | `required` refuse une session sans mot de passe |
    | `requirePassword` | `false` | `true` fait la même chose |
    | `logLevel` | `info` | `debug`, `info`, `warn` ou `error` |
    | `maxDataMb` | 0 (pas de plafond) | de 0 à 10000000 (10 To), la même par le fichier, `--max-data-mb`, `EEM_MAX_DATA_MB` et la console. La taille en Mo que `<data>/projects/` peut atteindre avant que les nouvelles sessions et les nouvelles écritures soient refusées avec `storage-full` ; lectures et joins continuent. La corbeille ne compte pas |
    | `retentionDays` | 0 (tout garder) | de 0 à 36500. Range les sessions inactives depuis ce nombre de jours, au démarrage puis une fois par jour. Un projet (un dossier de `projects/`) part dans `<data>/trash/`, gardé 7 jours comme après `session.close` ; une session encore au format plat de la 0.6 est supprimée. Inactive veut dire qu'aucun fichier du projet n'a changé depuis ce délai. Une session ouverte, et le projet pour lequel un serveur loopback a été lancé, ne sont jamais touchés |

<a id="environment-variables"></a>
<a id="which-environment-variables-does-it-read"></a>

### Quelles variables d'environnement lit-il ?

Les jumelles des options (`EEM_PORT`, `EEM_DATA`, `EEM_ADMIN_TOKEN`, `EEM_CONFIG`, `EEM_PUBLIC`), plus des réglages
de connexion, de proxy et de journal. Ne mettez jamais `EEM_TRUST_PROXY=1` sur un port joignable directement depuis
internet.

??? info "Toutes les variables pour les administrateurs"
    | Variable | Par défaut | Rôle |
    |---|---|---|
    | `EEM_PORT` | 8090 | port d'écoute ; l'emporte sur `PORT` |
    | `PORT` | aucun | le port qu'injecte une plateforme d'hébergement, utilisé si `EEM_PORT` est vide |
    | `EEM_DATA` | dossier de l'utilisateur | dossier de données |
    | `EEM_ADMIN_TOKEN` | aucun | jeton admin |
    | `EEM_CONFIG` | aucun | fichier de configuration, comme `--config` |
    | `EEM_PUBLIC` | désactivé | `1`, `true` ou `yes` active le mode public |
    | `EEM_HOME` | `%LOCALAPPDATA%\EEM`, sinon `$XDG_CONFIG_HOME/eem`, sinon `~/.config/eem` | le dossier EEM de l'utilisateur (`admin.token`, `.env`) |
    | `EEM_MAX_SESSIONS`, `EEM_MAX_CLIENTS`, `EEM_MAX_PLAYERS` | 1000, 2048, 128 | les mêmes plafonds que les options |
    | `EEM_MAX_CONN`, `EEM_MAX_CONN_IP` | 2048, 512 | connexions ouvertes au total et par adresse |
    | `EEM_RETENTION_DAYS` | 0 | comme `--retention-days` |
    | `EEM_MAX_DATA_MB` | 0 | comme `--max-data-mb` |
    | `EEM_MAX_SESSION_MB` | 64 | l'historique qu'une session garde en mémoire, en Mo ; au-delà, ses écritures sont refusées avec `storage-full` (le chiffre est recalculé au chargement d'une session : un redémarrage ne le remet pas à zéro). Rien n'allège un historique sur place, pas même une restauration (elle ajoute des ops) : enregistrez la mission dans Eden et ouvrez une nouvelle session depuis elle, ou relevez le plafond et redémarrez. Une soirée à 4 écrit quelques Mo. `0` : pas de plafond |
    | `EEM_BYTES_PER_SEC_KB`, `EEM_BYTES_BURST_MB` | 1024, 16 (un collage de 1500 unités chargées, environ 10 Ko chacune, tient dans la rafale) | ce qu'une connexion peut envoyer, en continu et d'un coup ; au-delà, le message est refusé avec `rate-limited`, et une connexion qui insiste est fermée. Les envois (import, objets, fichiers de mission, pushes) ont leurs propres limites et ne comptent pas |
    | `EEM_TUNNEL` | aucun | `cloudflared` quand ce serveur est joint par un tunnel cloudflared sur cette machine : alors seulement `cf-connecting-ip` et `cf-ray` sont crus, et seulement sur des connexions de la boucle locale. Lu une fois au démarrage. L'appli EEM le met quand elle lance un serveur pour son tunnel |
    | `EEM_IDLE_MS` | 600000 | décharge une session sans personne de connecté après ce nombre de millisecondes |
    | `EEM_TRUST_PROXY` | désactivé | `1` quand seul votre proxy inverse atteint le port ; les limites par client utilisent alors l'adresse transmise par le proxy. Ne le mettez jamais sur un port joignable directement depuis internet |
    | `EEM_PROXY_HEADER` | `X-Forwarded-For` | l'unique en-tête où votre proxy met l'adresse du client |
    | `EEM_ALLOWED_HOSTS` | aucun | noms DNS, séparés par des virgules, acceptés comme `Origin` du même hôte sur un serveur local ou de réseau local |
    | `EEM_PUBLIC_URL` | aucun | les adresses par lesquelles les joueurs atteignent ce serveur, séparées par des virgules, 8 au plus (`wss://eem.example.org`). Un membre qui revient par l'une d'elles, après être venu par une autre adresse, garde sa place ([Protocole](protocol.fr.md#seat-proof)). Ne nommez que des adresses qui mènent à ce serveur même : les membres y envoient leur jeton de reprise |
    | `EEM_LOG_LEVEL`, `EEM_LOG_JSON` | `info`, désactivé | niveau de journal ; `1` écrit un objet JSON par ligne |

??? info "Variables pour le jeu et les tests, pas pour les administrateurs"
    | Variable | Usage |
    |---|---|
    | `EEM_EMBEDDED=1` | mis par l'extension quand le jeu démarre le serveur ; le départ de l'hôte termine alors la session |
    | `EEM_LOOPBACK`, `EEM_PROJECT_ID` | un serveur solo sur 127.0.0.1 qui ouvre une copie de projet |
    | `EEM_ADOPT_*` | passage d'hôte (voir [Comment un autre membre reprend-il l'hébergement ?](#how-does-another-member-take-over-as-host)) |
    | `EEM_SHUTDOWN_ON_STDIN=1` | le canal de contrôle des tests : la fin de l'entrée arrête le serveur |
    | `EEM_SERVER_OPTS` | des réglages de test comme les limites de débit et les minuteries ; lu seulement avec `EEM_SHUTDOWN_ON_STDIN=1`, pour qu'une copie égarée en production n'assouplisse rien |

<a id="bind-and-token-rules"></a>
<a id="when-does-it-refuse-to-start"></a>

### Quand refuse-t-il de démarrer ?

Quand le jeton est trop court, ou absent là où il est exigé. Une configuration refusée sort avec le code 2 et une
ligne sur stderr.

- Un jeton de moins de 12 caractères est refusé.
- Le mode public refuse de démarrer sans jeton, quelle que soit l'adresse d'écoute. Aucun n'est généré : un jeton
  que vous n'avez jamais vu est un jeton que vous ne pouvez pas changer.
- Le mode strict (un fichier de configuration, `--dedicated` ou le mode public) refuse une écoute hors boucle locale
  sans jeton.
- Hors mode strict, le serveur finit toujours avec un jeton : le vôtre, ou `admin.token`.
- Une copie de projet abîmée qu'il devait adopter sort avec le code 3 avant l'ouverture du port.

<a id="data-folder"></a>
<a id="where-does-the-server-keep-its-data"></a>

## Où le serveur garde-t-il ses données ?

Dans un seul dossier de données, qui est tout l'état du serveur. Sauvegardez-le serveur arrêté pour une copie
cohérente à l'octet près.

| Système | Par défaut |
|---|---|
| Windows | `%LOCALAPPDATA%\EEM\server` |
| Linux avec `XDG_DATA_HOME` | `$XDG_DATA_HOME/eem/server` |
| Linux | `~/.local/share/eem/server` |

Chaque session est un projet dans `<data>/projects/<id du projet>/` :

| Fichier | Contenu |
|---|---|
| `log.jsonl` | chaque op acceptée, une par ligne, chaînée par hachage |
| `commits.jsonl` | les commits |
| `project.json`, `session.json` | identité, code d'accès, réglages, membres et rôles |
| `refs.json` | les têtes de branche |
| `checkpoints.json`, `snapshots.json` | des états complets que le serveur restaure sans rejouer le journal |
| `mfiles/index.json`, `objects/` | la table des fichiers du dossier de mission et les objets adressés par contenu |
| `offline/` | les envois faits pendant qu'un membre était hors ligne, et ce qui a été coupé d'un journal déchiré |

Le journal du serveur est `<data>/eem-server.log`, renouvelé à 8 Mio. En dessous du niveau `debug`, un identifiant
de session y est écrit sous forme d'empreinte (`#` et 8 caractères hexadécimaux), la même pour toutes les lignes de
cette session : une session sans mot de passe se rejoint par son identifiant, et un journal collé dans un rapport de
bug ne doit pas le porter. `logLevel` `debug` écrit les identifiants en entier.

- Un projet supprimé part dans `<data>/trash/` et disparaît après 7 jours.
- Une session dont le contenu a été remplacé par un import (`replace: true`, [protocole](protocol.md#replace)) y laisse aussi son ancien contenu, à restaurer depuis **Corbeille** dans la console.
- `POST /admin/api/import/inspect` lit un fichier d'export et dit ce qu'il contient sans l'importer ; `POST /admin/api/import` accepte `replace: true` et `visibility`. Le jeu passe par `session.import` sur la connexion ([protocole](protocol.md#session-import)) et l'appli par `POST /v1/session/import` ([protocole](protocol.md#http-import)), sans jeton d'admin : tout le monde peut importer comme nouvelle session, comme tout le monde peut en créer une, et seuls l'hôte ou un admin d'une session peuvent la remplacer.
- Les objets que plus aucun commit, point de reprise ou table de fichiers ne référence sont ramassés au bout d'une
  heure.

Le modèle derrière tout ça (commits, branches, bases de fusion, répliques) est dans [PROJECTS.md](../PROJECTS.md) ;
les règles de synchro sont dans [Synchronisation](sync.fr.md).

<a id="what-happens-to-a-06-data-folder"></a>

### Que devient un dossier de données de la 0.6 ?

Il est migré au premier chargement de chaque session. Rien de l'original n'est modifié.

1. Les fichiers de la 0.6 sont `session-<id>.jsonl`, `.meta.json`, `snapshots-<id>.json` et `mfiles-<id>/`.
2. Le journal est recopié ligne à ligne.
3. Les versions nommées deviennent des commits sur `main` ; les instantanés du serveur deviennent des points de
   reprise.
4. Les originaux sont renommés `*.migrated`. Renommez-les à l'inverse pour revenir en arrière.

<a id="damaged-files"></a>
<a id="what-happens-when-a-store-file-is-damaged"></a>

### Que se passe-t-il quand un fichier du stockage est abîmé ?

Il est mis de côté sous `<fichier>.bad-<ms>`, jamais remplacé en silence, et le serveur reconstruit ce qu'il peut à
partir des autres fichiers.

- Chaque fichier du stockage est écrit dans un fichier temporaire du même dossier, forcé sur le disque, puis renommé
  par-dessus l'ancien.
- Sous Linux, le dossier est synchronisé aussi, pour que le nouveau nom survive à une coupure de courant.
- Le journal des ops ne fait que s'allonger. Un journal avec quelques lignes cassées garde toutes les lignes
  complètes.
- Le dégât est journalisé en `store.file_damaged` (`store.file_salvaged` quand une partie a été gardée) et compté
  dans `storeErrors` sur `/admin/api/server`.

Si vous voyez un fichier `.bad-`, gardez-le et signalez-le : un disque ou un plantage a fait quelque chose que le
serveur n'attendait pas. Le sort de chaque fichier est dans `server-rs/README.md`, « Store durability and damaged
files ».

<a id="admin-token"></a>
<a id="how-does-the-admin-token-work"></a>

## Comment marche le jeton admin ?

Il ouvre la console et l'API d'administration. Qui le détient peut lire et fermer toutes les sessions du serveur.
Les joueurs n'en ont jamais besoin.

Le serveur prend le premier jeton qu'il trouve :

1. `--admin-token`, puis `EEM_ADMIN_TOKEN`.
2. Un fichier `.env` à côté du programme, dans le dossier au-dessus, ou dans le dossier EEM de l'utilisateur. Seules
   les variables `EEM_` y sont lues.
3. `adminToken`, puis `adminTokenFile`, dans le fichier de configuration.
4. `admin.token` dans le dossier EEM de l'utilisateur, créé au premier démarrage avec 48 caractères hexadécimaux. Le
   mode strict saute cette étape.

Sous Unix, le fichier est en mode 0600 dans un dossier 0700 ; un fichier de moins de 12 caractères est remplacé. Les
journaux ne montrent que les 4 premiers caractères d'un jeton.

Pour en fabriquer un : `openssl rand -hex 24`. Pour le remplacer : **Nouvelle clé admin** dans la console (sans
redémarrage, voir [plus bas](#new-admin-key)), ou modifiez-le et redémarrez le serveur.

<a id="what-if-the-server-has-no-token-at-all"></a>

### Et si le serveur n'a aucun jeton ?

Les droits admin ne vont alors qu'à une requête vraiment locale : socket et en-tête `Host` de boucle locale, aucun
en-tête de proxy. Un tunnel ou un proxy inverse sur le même PC arrive aussi par la boucle locale : il ne compte
jamais.

Le serveur journalise `admin.token_missing` au démarrage.

<a id="the-admin-console"></a>
<a id="what-does-the-admin-console-show"></a>

### Que montre la console d'administration ?

Ouvrez `http://<serveur>/admin/`. Ce que vous voyez dépend de ce avec quoi vous vous identifiez.

| Identifiant | Accès |
|---|---|
| jeton admin | toutes les sessions, les clients, les branches et les commits, le journal des événements, et les actions (fusion, restauration, exclusion, fermeture) |
| code d'accès d'une session | cette session seulement, en lecture seule, sauf si elle a un mot de passe |
| code d'accès, synchro du code coupée | les noms, les comptes et les chemins, mais aucun code stocké |

La page vient de `console/`, intégrée au binaire par `node tools/gen_console.cjs`, qui écrit
`server-rs/src/console_assets.rs`. `--check` vous dit quand la copie versionnée est périmée.

`GET /admin/api/capabilities` liste ce que la console peut utiliser sur ce serveur, pour qu'un client grise ce qui
manque.

Avec le jeton admin, la console montre aussi (0.7.0) :

- par session : la taille sur disque, la dernière activité, si le code est partagé, et un projet gelé.
  `GET /admin/api/overview` les porte dans `details` (identifiant de session vers `{ diskBytes, lastAt, codeShared,
  project?: { epoch, claimant, frozen } }`) et le plafond de données dans `disk` (`{ usedBytes, capBytes,
  retentionDays }`, `capBytes` à null sans plafond) ;
- la santé du serveur : les connexions, le trafic de la minute et chaque refus depuis le démarrage par code d'erreur,
  depuis `GET /admin/api/metrics` ;
- le bouton **Le reprendre** d'un projet gelé : `POST /admin/api/project/reclaim { sessionId }` ;
- la corbeille : `GET /admin/api/trash` liste `<data>/trash/` (`{ ok, bytes, items: [{ name, projectId, sessionId,
  title, world, trashedAt, expiresAt, bytes }] }`), et `POST /admin/api/trash/restore { name }` remet une entrée dans
  `projects/` et rouvre sa session. Une restauration est refusée (`project-exists`, `session-exists`) quand ce projet
  ou cette session est déjà là ;
- qui une expulsion tient dehors, sous les membres d'une session : `details[sid].bans` (`[{ clientId, name, addr, at,
  until, by, byName, byRole, person?, canLift }]`, `addr` pour le propriétaire et les admins seulement, vide quand la personne expulsée venait de cette machine ou d'un tunnel sans nom), chacun avec
  un bouton **Laisser revenir**, `POST /admin/api/unban { sessionId, clientId }`. Une expulsion depuis la console
  (`POST /admin/api/kick`) change le code d'accès et exclut, comme celle de l'hôte
  ([Protocole](protocol.fr.md#roles-and-permissions)) : toutes les places de la personne expulsée partent avec elle,
  et en laisser revenir une les laisse toutes revenir. Laisser revenir revient à l'hôte, à un admin ou au
  propriétaire ; un modérateur ne laisse revenir que quelqu'un qu'il a retiré lui-même (`canLift` le dit d'avance). La
  réponse porte `lifted` et, sauf pour un modérateur, `code` : l'expulsion a périmé le code que la personne détient ;
- la même chose pour toutes les sessions, chargées ou non : `GET /admin/api/bans` (modérateur) renvoie `{ bans: [{
  sessionId, title, ... }] }`, la plus récente d'abord. **Personnes** montre chaque exclusion sur la ligne de la personne.

Chaque action demande d'abord et n'annonce la réussite qu'à la réponse du serveur.

<a id="how-is-the-admin-api-protected"></a>

### Comment l'API admin est-elle protégée ?

Le jeton ne voyage que dans l'en-tête `x-eem-admin`. Dans l'adresse ou le corps d'une requête, il est refusé : les
adresses finissent dans les journaux et les en-têtes `Referer`.

- L'identifiant est vérifié d'abord. Un bon passe toujours ; seuls les échecs sont comptés et retardés.
- Les mauvais identifiants ralentissent l'appelant : 5 essais libres via un tunnel ou le réseau, 30 sur la boucle
  locale.
- Ensuite l'attente double de 1 s jusqu'à 60 s, avec une réponse `429` et `Retry-After`.
- Les mauvaises clés et les mauvais codes d'accès sont comptés à part. Seule la clé admin remet le compte des clés à
  zéro ; rien de ce qu'un devineur peut obtenir (un passe, un compte, un code) ne remet l'un ou l'autre à zéro, et un
  code est freiné même à côté d'un passe valide.
- Derrière un tunnel local, l'appelant est l'adresse de `cf-connecting-ip`, crue seulement à côté du `cf-ray`
  qu'ajoute cloudflared, et seulement si le serveur sait qu'un tunnel tourne (`EEM_TUNNEL=cloudflared`, que l'appli
  met quand elle lance un serveur pour son tunnel). Caddy et nginx laissent passer les en-têtes `cf-*` d'un client ;
  derrière eux, ces en-têtes ne désignent personne et toutes ces requêtes partagent un seul compte. Utilisez-y
  `EEM_TRUST_PROXY=1`.
- Un appelant IPv6 compte pour son /64 : une ligne reçoit un /64 entier, et des limites par adresse unique n'en
  étaient pas.
- Une requête n'est locale que si elle arrive sur la boucle locale, nomme un `Host` de boucle locale et ne porte aucun
  en-tête de proxy (l'un des 22 qu'ajoutent proxies et CDN : `Forwarded`, `Via`, la famille `X-Forwarded-*`,
  `X-Real-IP`, `X-Client-IP`, `True-Client-IP`, `Fly-Client-IP`, les en-têtes `cf-*`, etc.). Un proxy qui réécrit `Host` en `127.0.0.1`
  sans envoyer d'en-tête de proxy rend chaque appelant local (le propriétaire, sur un serveur sans clé admin) : gardez le `Host` du client (`proxy_set_header Host $host`,
  le défaut de Caddy) et transmettez son adresse.
- La ligne de requête doit arriver en 5 s et tous les en-têtes en 15 s, sinon la connexion reçoit `408` et est
  fermée. Les appelants de la boucle locale (un tunnel, un proxy) partagent 512 connexions ouvertes tant que leurs
  en-têtes n'ont pas dit qui ils sont ; ensuite, chacun a son propre plafond par adresse.
- Les réponses ne sont jamais mises en cache, CORS n'autorise que l'origine du serveur lui-même, et les codes
  d'accès sont masqués dans le journal des événements.

```bash
curl -H "x-eem-admin: $EEM_ADMIN_TOKEN" http://127.0.0.1:8090/admin/api/server
```

<a id="how-big-can-a-merge-be"></a>

## Qui d'autre peut ouvrir la console ?

Depuis la 0.7.0, trois sortes de clés l'ouvrent en plus de la clé admin, chacune avec moins de portée. Le serveur
décide ce que chaque clé peut faire, route par route ; la page se contente de cacher les boutons que le serveur
refuserait.

| Clé | Forme | Qui la reçoit | Ce qu'elle ouvre |
|---|---|---|---|
| clé admin | 48 caractères hexadécimaux | celui qui fait tourner le serveur | tout (le rôle `owner`, propriétaire) |
| clé de compte | `eema_` + 64 hex | une personne pour qui le propriétaire a créé un compte | `admin` : tout sauf les comptes, une nouvelle clé admin et la réinitialisation ; `moderator` (modérateur) : les membres et les noms de tout le serveur, comme un admin de session dans le jeu (voir plus bas) |
| passe d'hôte | `eemp_` + 64 hex | l'hôte ou un admin d'une session, depuis le jeu ou l'appli | les membres de cette session, son nom, sa visibilité, son mot de passe, ses mods requis et la liste des versions, rien d'autre |
| code de session | 6 caractères | les membres | une session, en lecture (inchangé) |

<a id="who-can-do-what"></a>

### Qui peut faire quoi ?

`/admin/api/routes` (propriétaire) liste chaque route et ce qu'elle demande ; `server-rs/tests/console_access.rs` les
appelle toutes, avec chacun des appelants ci-dessous, et compare la réponse à ce tableau, écrit là comme des données.

| | Passe, sa session | Modérateur | Admin | Propriétaire |
|---|---|---|---|---|
| Membres : expulser, bannir | oui, comme depuis le jeu | oui, tous sauf l'hôte et les admins de session | oui, l'hôte aussi | oui, l'hôte aussi |
| Membres : laisser revenir (lever un bannissement) | oui, comme depuis le jeu | seulement ceux qu'il a retirés lui-même | oui | oui |
| Rôles | comme depuis le jeu | jusqu'à éditeur, jamais au-dessus d'un admin de session ni de l'hôte (un admin de session ouvrirait les portes qu'un modérateur ne peut pas ouvrir) | oui | oui |
| Nom, visibilité, mot de passe, mods requis | oui | seulement plus strict (voir plus bas) | oui | oui |
| Verrou et liste d'accès : activer, retirer des personnes, retirer des invitations | oui | oui | oui | oui |
| Verrou et liste d'accès : couper, ajouter des personnes, inviter | oui | non | oui | oui |
| Restauration par les éditeurs (`permissions`) | oui | non | oui | oui |
| `allowInit`, `compatCode`, `strictLocks`, taille | non | non | oui | oui |
| Liste des membres, personnes de la session, liste des versions | oui (par `/me`) | oui | oui | oui |
| Liste des sessions, état du serveur, clients, historique, liste des fichiers, activité, présence | non | oui (sans les codes d'accès) | oui | oui |
| Notes sur les personnes | la sienne, pour cette session | celle du serveur | celle du serveur | celle du serveur |
| Oublier une personne | non | non | oui | oui |
| Export, texte d'un fichier de mission, instantanés, restauration, fusion, branches, import | non | non | oui | oui |
| Fermer une session, corbeille, reprise | non | non | oui | oui |
| Réglages du serveur, liste d'accès du serveur | non | lecture | lecture et changement | et réinitialisation |
| Journal, audit, mesures | non | non | oui | oui |
| Comptes, nouvelle clé admin, `/routes` | non | non | non | oui |

Un passe sur une autre session, une mauvaise clé et aucune clé n'ouvrent rien (un code d'accès ouvre toujours sa
session, en lecture). Le code qu'une session garde loin de ses membres (partage du code coupé, `allowInit: false`) est
montré au propriétaire, à un compte admin et à l'hôte actuel de la session, quoi que la clé puisse faire d'autre.

Un modérateur ne peut que rendre une session plus stricte : la passer en `private`, mettre un mot de passe là où il
n'y en a pas, la renommer, ajouter des mods requis, la verrouiller et activer sa liste d'accès, mais jamais la rendre publique ou listée, changer ou effacer
un mot de passe, ni retirer un mod requis, la déverrouiller, couper sa liste ou laisser entrer quelqu'un (`403 not-allowed`). Sinon un modérateur, qui lit l'identifiant de chaque session privée, pourrait
s'en ouvrir une.

Renommer une session revient à l'hôte ou à un admin de session dans le jeu (`lobby.settings`), à un passe sur sa
session, et au modérateur et au-dessus dans la console. Le jeton de reprise d'un membre seul ne renomme pas par HTTP.

<a id="locks-and-lists"></a>

### Comment réserver une session ou le serveur aux personnes que je choisis ?

Un verrou ne laisse entrer personne de nouveau ; une liste d'accès ne laisse entrer que les personnes inscrites, chacune
prouvée par le secret d'identité que son jeu garde pour ce serveur (jamais par un nom ni par un identifiant de client).
Les deux existent pour une session et pour tout le serveur ; une invitation à usage unique (7 jours) inscrit une
personne. Les membres déjà là restent, et reviennent dans leur place après une coupure ou un aperçu Eden. La clé
d'admin entre toujours ; la machine du serveur passe le verrou et la liste du serveur (pas ceux d'une session). Règles
du protocole, refus et exemples de trames : [Protocole](protocol.md#lock-and-allow-list).

| Route | Qui | Fait |
|---|---|---|
| `GET /admin/api/session/allow?sessionId=` | un passe sur cette session, modérateur et au-dessus | `{ ok, sessionId, locked, allowList, people: [{ personId, name, addedAt, by }], invites }` |
| `POST /admin/api/session/allow { sessionId, action, clientId?, personId? }` | un passe sur cette session, modérateur et au-dessus | `add` (un membre par `clientId`, par l'identité qu'il a prouvée ; un admin peut donner un `personId`), `remove { personId }`, `invite` (la réponse porte `invite` et `expiresAt`, montrés une fois), `revoke` (toutes les invitations valides). La réponse est la liste comme la donne GET |
| `GET /admin/api/server/allow` | modérateur et au-dessus | la liste du serveur : `{ ok, locked, allowList, people, invites }` |
| `POST /admin/api/server/allow { action, personId? }` | admin et au-dessus | `add { personId }` (un identifiant de la page des personnes), `remove`, `invite`, `revoke` |
| `POST /admin/api/address { slot, url }` | la clé du propriétaire, depuis cette machine seulement | `slot` `tunnel` ou `public` : une adresse par laquelle ce serveur est atteint, une par emplacement, gardée en mémoire ; `""` la retire. L'app et le jeu l'appellent pour le tunnel qu'ils lancent |

Les interrupteurs sont des réglages : `locked` et `allowList` d'une session par `POST /admin/api/session/settings` (ou
`lobby.settings` dans le jeu), ceux du serveur par `POST /admin/api/server/settings`. Un modérateur active un verrou ou
une liste, retire des personnes et des invitations, et jamais l'inverse (`403 not-allowed`). Un passe d'hôte gère la
liste de sa propre session, en n'ajoutant que les membres qu'il voit. Erreurs : `not-verified` (ce membre n'a prouvé
aucune identité : envoyez une invitation), `unknown-client`, `unknown-person`, `allow-full` (500 personnes ou 50
invitations valides), `bad-request`.

La liste d'une session et les empreintes de ses invitations sont enregistrées avec la session (et gardées par un
remplacement) ; celles du serveur sont dans `<data>/console/allowlist.json`. Oublier une personne la retire de toutes
les listes. Une personne inscrite sur une liste n'est jamais poussée hors du registre des personnes pour faire de la
place. Un enregistrement est gardé s'il porte une note, ou si son secret est revenu un autre jour que sa première
visite, et alors pendant 90 jours après ce retour ; un enregistrement créé par un seul join, ou revu le même jour, est
de la place quel que soit son âge, si bien qu'une vague de joins qui demandent une identité ne remplit pas le
registre. Une personne inscrite sur une liste (celle du serveur, ou celle de n'importe quelle session, chargée, sur disque ou dans la corbeille)
et une personne sous un bannissement qui n'est pas fini ne sont jamais de la place non plus : une personne bannie dont
on aurait pris la place reviendrait en inconnue, sans bannissement.

Les 2000 sont les personnes ordinaires : les personnes inscrites sont comptées à part (une liste en compte 500, un
membre envoie au plus une invitation toutes les 2 s dans une session, une adresse crée au plus 20 personnes par minute,
les sessions sont bornées par les limites du serveur et son plafond de données), et le fichier entier s'arrête à 20000.
Quelqu'un qui a beaucoup d'adresses et ses propres sessions peut le remplir de personnes inscrites (environ 900
minutes-adresses) ; les invitations répondent alors `people-full` jusqu'à ce que le propriétaire oublie ces personnes
dans la console (Personnes), ou ferme ces sessions : une session fermée reste 7 jours dans la corbeille et garde ses
personnes jusqu'à ce que la corbeille soit vidée. Un join sur
invitation prend la place d'un enregistrement que rien ne garde s'il y en a un, et sinon est créé quand même ; il
n'efface jamais un enregistrement gardé, inscrit, annoté ou banni. `people-full` ne répond à une invitation que quand
le fichier entier est à 20000. Une personne qui quitte toutes les listes redevient un enregistrement ordinaire. Quand
toutes les places ordinaires sont gardées (des gens qui reviennent d'autres jours peuvent les remplir), un nouveau
venu sans invitation sur une session ouverte entre quand même, sans identité : rien de ce qu'il demande n'est refusé,
sauf l'enregistrement. Le registre des personnes est écrit avant qu'une liste ne nomme un nouveau venu : un arrêt
brutal juste après un join sur invitation ne laisse aucun nom que personne ne peut prouver.

Une session publique ouverte peut être lue par n'importe qui, y compris quelqu'un qui en a été retiré : verrouillez-la
ou mettez-la sur liste pour la fermer.

Seules les répliques de l'hôte et des admins (`replica.meta.get`, partie `session`) portent la liste et les
bannissements de la session ; la copie d'un éditeur ou d'un spectateur n'a ni l'une ni les autres, donc la copie d'un
éditeur qui reprend la session s'ouvre avec la liste active et vide (personne de nouveau tant que l'hôte n'inscrit
personne). Un export (`/admin/api/export`, l'export par socket) n'en porte aucun, et un import n'en restaure aucun : une
session importée démarre sans liste.

Tant qu'un verrou ou une liste est actif, les routes de la console par code et `/v1/poll` ne lisent rien pour un
inconnu, même avec un code d'avant (voir [le protocole](protocol.md#lock-and-allow-list)).

### Pourquoi pas de mots de passe ?

Un mot de passe est choisi par une personne : il est court et resservi ailleurs. Chaque clé ici est tirée de la source
aléatoire du système (32 octets), montrée une fois, et gardée sur disque seulement sous forme d'empreinte SHA-256
(`<data>/console/accounts.json`, mode 0600 sous Unix). Elle est comparée en temps constant, jamais écrite dans un
journal, et ne voyage que dans l'en-tête `x-eem-admin`. Les liens qui en portent une la placent après `#`
(`/admin/#invite=...`, `/admin/#pass=...`) : un navigateur n'envoie jamais cette partie, donc aucun journal de serveur
ou de proxy ne la contient, et la page la retire aussitôt de la barre d'adresse. Les mauvaises clés et les mauvaises
invitations partagent le frein de la clé admin (5 essais libres depuis le réseau, 30 en local, puis jusqu'à 60 s) ;
une bonne clé n'attend jamais à cause d'elles.

### Comment quelqu'un obtient-il un compte ?

Le propriétaire ouvre **Comptes**, **Nouveau compte**, donne un nom et un rôle, et reçoit un lien d'invitation valable
48 heures, une seule fois. L'ouvrir connecte cette personne et lui montre sa propre clé, une fois. Le propriétaire peut
désactiver un compte (déconnecté aussitôt), le réactiver, changer son rôle, envoyer une nouvelle invitation (l'ancienne
clé s'arrête aussitôt) ou le supprimer. 200 comptes au plus.

| Route | Demande | Corps ou réponse |
|---|---|---|
| `GET /admin/api/me` | n'importe quelle clé | `{ who: { kind: owner\|account\|pass, role, name, sessionId?, expiresAt? } }` ; un passe reçoit aussi sa session : `session`, `lobby`, `detail` (bannissements sans adresse), `players`, `snapshots`, `revision` |
| `GET /admin/api/accounts` | propriétaire | `{ accounts: [{ id, name, role, createdAt, createdBy, disabled, lastUsedAt, active, invitePending, inviteExpiresAt }] }` |
| `POST /admin/api/accounts` | propriétaire | `{ action: create, name, role: admin\|moderator }` donne `{ account, invite, inviteExpiresAt }` ; `{ action: disable\|enable\|role\|reissue\|delete, id, role? }` |
| `POST /admin/api/accounts/redeem` | l'invitation | `{ invite }` donne `{ token, account: { name, role } }`, ou `403 bad-invite` |
| `GET /admin/api/audit` | admin | `{ audit: [...], passAudit: [...] }`, chacun `{ t, who, action, target }` : les 300 plus récentes lignes du propriétaire et des comptes et, à part, celles des passes d'hôte, de la plus récente à la plus ancienne, jamais un secret |

Chaque changement fait par la console (une expulsion, une restauration, un réglage, un compte) ajoute une ligne
d'audit qui nomme son auteur. Une ligne fait 256 octets au plus, et sa cible n'est que ce que le serveur a vérifié (un
identifiant de session, de membre, avec le nom pour une expulsion ou un retour, une entrée de corbeille), coupé à 64 caractères, jamais du texte de la requête. Les
lignes sont ajoutées à `<data>/console/audit.log`, et celles écrites par un passe d'hôte, avec les expulsions et les retours que les hôtes font en jeu (0.7.1), à `audit-pass.log`, pour qu'un
passe bavard ne pousse pas dehors celles du propriétaire, ni sur disque ni dans la console (deux listes). Les refus vont dans le journal des événements (`GET /admin/api/log`) : `join-denied` avec
l'auteur de l'exclusion et le temps restant, `lobby-denied`, `op-denied` et semblables avec la raison donnée au membre,
`console-denied` pour un compte ou un passe connecté à la console ; le même environ une fois par minute au plus. Chaque fichier est mis de côté en `.1` au-delà de 256 Ko, et
la liste garde les 500 dernières de chacun. `accounts.json` ne contient que les comptes.

<a id="host-pass"></a>

### Qu'est-ce qu'un passe d'hôte ?

Un hôte qui veut qu'un ami gère sa session sans compte sur le serveur demande un passe à son jeu ou à l'appli :
`console.pass` sur la socket ([Protocole](protocol.fr.md#console-pass)). La réponse porte un lien, `/admin/#pass=...`,
valable 12 heures. Qui l'ouvre ne voit que cette session : les membres (rôle, expulsion, tenus dehors et laisser
revenir, une note), le nom dans la liste, la visibilité, le mot de passe, les mods requis et la liste des versions.
Chaque route vérifie que chaque `sessionId` de la requête, dans l'adresse comme dans le corps, est celui du passe ;
toute autre route répond `403 not-allowed`.

Un passe est lié au rôle, à la place et à la session de son porteur tels qu'ils étaient quand il l'a demandé. Il prend
fin, pour de bon, quand ce rôle change (une promotion, une rétrogradation, un passage de l'hôte), quand son porteur est
expulsé ou part, quand la session ferme ou est déchargée, au bout de ses 12 heures, quand son porteur n'a plus eu de connexion dans la session depuis 5 minutes, quand son porteur en demande un
nouveau ou y renonce (`revoke: true` dans le jeu, **Terminer mon passe** ou `POST /admin/api/me { action: "end" }` dans
la console), et quand le serveur redémarre (les passes ne vivent qu'en mémoire). Retrouver le rôle plus tard ne le fait
pas revenir : il faut en demander un nouveau. Un membre qui n'est ni hôte ni admin reçoit `not-host`.

Un passe vivant par porteur et par session, 10 au plus par adresse, 500 sur le serveur ; les passes expirés partent
d'abord, et au-delà d'un plafond la réponse est `rate-limited` (rien n'est poussé dehors).

<a id="who-is-who"></a>

### Comment le serveur se souvient-il de qui est qui ?

Par un secret à lui. Le serveur tient une fiche des personnes vues dans `<data>/console/people.json` : chaque personne a
un identifiant à elle (`per_` + 16 hex), les identifiants de client avec lesquels elle est venue (les dix derniers),
les cinq derniers noms, première et dernière venue, les dix dernières sessions, le nombre de venues, la note du serveur
et celles que des hôtes ont écrites. Rien d'autre : ni adresse, ni identifiant matériel. **Personnes** dans la console
les liste, et **Oublier** (rôle admin) en efface une.

Un `clientId` n'est pas un secret : il apparaît dans `lobby.state`, et un jeu peut en créer un nouveau. Le secret est la
personne :

- Un client qui envoie `idToken: ""` dans `session.join`, et qui n'est pas déjà quelqu'un, devient une toute nouvelle
  personne et reçoit le secret de cette personne, une fois, dans `identity.state`. Un secret n'est jamais lié à une
  fiche qui existe déjà.
- Une arrivée qui présente un bon secret est cette personne, `verified`, quel que soit son `clientId`.
- Un `clientId` ou un nom ne prouvent rien. Une arrivée qui emprunte seulement l'identifiant de client d'une personne
  protégée est `unverified`, ne reçoit aucun secret et n'ajoute rien à la fiche.
- Un client v:1 (sans `idToken`) est `new`, puis `known` par son identifiant de client au mieux, jamais `verified`,
  jamais fondu dans une personne protégée. Il marche exactement comme avant, jamais refusé.
- Quand la fiche d'un client plus ancien et une personne protégée partagent un identifiant de client, la fiche qui
  l'avait la première en est la propriétaire : un identifiant de client est tiré au hasard à l'installation et
  n'apparaît qu'après la première venue de son propriétaire, donc qui l'emprunte et demande un secret ne peut pas faire
  marquer le vrai propriétaire `unverified`.

| Statut | Sens |
|---|---|
| `new` | première fois que ce serveur voit cette personne |
| `known` | déjà vue par son identifiant de client, sans secret (un client plus ancien) |
| `verified` | a montré le secret de la personne |
| `unverified` | l'identifiant de client d'une personne protégée, sans le secret : peut-être quelqu'un d'autre. Journalisé `identity-unverified` |

L'hôte et les admins de la session reçoivent cela dans `lobby.state`, dans un champ `people` en plus ; personne
d'autre, et jamais avec une note. Un passe d'hôte lit les mêmes lignes, avec la note de cet hôte pour cette session et
sans la liste des autres sessions où la personne est passée.

Limites : 2000 personnes au plus, et 20 nouvelles par minute depuis une même adresse. Quand la fiche est pleine, la
personne vue il y a le plus longtemps qui n'a été ni vérifiée ni annotée laisse la place ; si toutes l'ont été, aucune
nouvelle fiche n'est créée (l'arrivée marche quand même). Les statuts gardés en mémoire sont bornés de la même façon, et
une table pleine ne change jamais un `unverified` en quelque chose de plus doux.

Les notes restent là où elles ont été écrites : celle du serveur (propriétaire, admin, modérateur) ne se voit que dans
la console ; celle d'un hôte, écrite par un passe, appartient à cette session et à cet hôte et ne se voit que par le
passe de cet hôte.

### Que peut changer la console pendant que le serveur tourne ?

`GET /admin/api/server/settings` (modérateur) donne les valeurs en vigueur, celles du démarrage, celles que la console
a changées, ce que contient le dossier de données (`dataBytes`) et les réglages qui demandent un redémarrage
(`restartOnly`). `POST /admin/api/server/settings { settings }` (admin) change `requirePassword`, `maxSessions`,
`maxPlayers` (le plafond par session), `maxDataMb`, `locked` et `allowList` ([le verrou et la liste du serveur](#locks-and-lists)) tout de suite, sans redémarrage. `maxSessions: 0` et
`maxDataMb: 0` veulent dire sans limite, et GET et `/v1/info` les rapportent ainsi (`/v1/info` dit `null`). Au
démarrage, `maxSessions` à 0 ou absent vaut la valeur par défaut, 1000. `maxPlayers` va de 1 à 256 et n'est jamais
rapporté à 0. Ils sont gardés dans
`<data>/console/server-settings.json` et appliqués par-dessus les valeurs de démarrage à chaque démarrage. Tout autre
réglage est refusé avec `bad-settings`.

`POST /admin/api/server/reset { confirm: true }` (propriétaire) revient aux valeurs de démarrage :
`server-settings.json` est gardé à côté sous le nom `server-settings.json.bak`, puis retiré. Les sessions, leurs
données, les comptes et la clé admin ne sont pas touchés, et aucun redémarrage n'est nécessaire. La réponse liste ce
qui est revenu (`reset`), les valeurs d'avant (`before`), le chemin de la copie, et `backupReplaced: true` quand une
copie plus ancienne était là et que celle-ci l'a remplacée.

<a id="new-admin-key"></a>

### Comment remplacer la clé admin sans redémarrer ?

**Nouvelle clé admin** dans les réglages de la console (propriétaire), ou `POST /admin/api/admin-key { confirm: true }`.
L'ancienne clé est refusée dès cette réponse. Chaque fichier d'où vient la clé ou qui la garde (le `admin.token` par
utilisateur que lisent l'appli et le jeu, le fichier que nomme `hosting.json`, le `adminTokenFile` d'une configuration)
reçoit la nouvelle s'il contenait l'ancienne. La réponse montre la clé une fois (`adminKey`), liste les fichiers écrits
(`files`, et `filesRewritten` avec leurs seuls noms, comme `admin.token`, pour un lanceur qui lit sa clé dans l'un
d'eux), dit d'où venait la clé en vigueur (`keySource` : `file`, `environment`, `generated` ou `none`) et si la
nouvelle survit à un redémarrage (`survivesRestart` : vrai seulement quand la clé venait d'un fichier et que la nouvelle
y a été écrite ; faux quand elle venait de `--admin-token`, `EEM_ADMIN_TOKEN` ou `adminToken`, que le serveur ne peut
pas réécrire). Une par minute ; le journal dit que c'est fait,
jamais la clé. Les comptes et les passes ne sont pas touchés.

### Qu'est-ce qui reste en ligne de commande seulement ?

Le port, l'adresse d'écoute, le dossier de données, la source de la clé, `maxClients`, la rétention, le niveau de
journal et le TLS sont lus au démarrage : changez-les dans le fichier de configuration, l'environnement ou la ligne de
commande, puis redémarrez. Effacer pour de bon l'historique d'une session, les 7 jours de la corbeille, et `save` et
`status` de la ligne de commande `eem` n'ont pas de bouton dans la console.

### Quelle taille peut avoir une fusion ?

20000 entités et 3 secondes.

| Limite | Valeur | Refus |
|---|---|---|
| entités touchées par une fusion | 20000 | `merge-too-large` |
| durée de la fusion | 3 secondes ; rien n'est appliqué | `merge-too-slow` |
| conflits listés | 500 ; `conflictsTotal` donne le vrai nombre | |

<a id="health-and-info"></a>
<a id="how-do-i-check-that-a-server-is-up"></a>

## Comment vérifier qu'un serveur répond ?

Interrogez `/v1/health`. Les deux routes ci-dessous sont publiques et ne contiennent aucun secret.

| Route | Réponse |
|---|---|
| `/health`, `/v1/health` | `{ ok, v, sessions, mode, auth, serverVersion, features, projectsVersion, bind }` |
| `/v1/info` | `{ ok, v, serverVersion, uptimeSec, startedAt, sessions, mode, auth, requirePassword, maxSessions, maxClients }` |

- `auth` dit si le serveur a un jeton admin.
- `features` vaut `["mfile", "projects"]` et `projectsVersion` vaut 1 : c'est la marque d'un serveur à projets.
- `bind` vaut `local` (écoute sur `127.0.0.1` ou `localhost`), `network` ou `loopback` (`EEM_LOOPBACK=1`).

Pour tester l'adresse d'un joueur, transformez-la en vérification de santé : `ws://192.168.1.20:8090` devient
`http://192.168.1.20:8090/v1/health`, et `wss://eem.example.org` devient `https://eem.example.org/v1/health`.

Les outils de la même machine lisent une session en cours par `/v1/local/*` : voir
[Outils et API locale](tools.fr.md#the-local-developer-api).

<a id="metrics"></a>
<a id="metrics-where-are-the-servers-performance-figures"></a>

## Mesures : où sont les chiffres de performance du serveur ?

Dans son journal une fois par minute (`[EEM] perf server window ...`) et en JSON sur `GET /admin/api/metrics`.
Chaque ligne, chaque champ et la route de capture sont dans [Diagnostic](diagnostics.fr.md#server-metrics).

<a id="the-eem-command-line"></a>
<a id="the-eem-command-line-how-do-i-drive-a-server-from-a-terminal"></a>

## La ligne de commande `eem` : comment piloter un serveur depuis un terminal ?

Avec `eem`, construit à côté de `eem-server`. Il lit le jeton admin dans `EEM_ADMIN_TOKEN`, ou trouve tout seul le
fichier de jeton local sur la même machine. Chaque mot et chaque option : [Outils](tools.fr.md#the-eem-command).

<a id="ports"></a>
<a id="which-ports-do-i-open"></a>

## Quels ports ouvrir ?

Un seul port TCP, 8090 par défaut. Ce qu'il faut ouvrir dépend de qui doit l'atteindre.

| Situation | Quoi ouvrir |
|---|---|
| joueurs sur ce PC seulement | rien |
| joueurs sur le même réseau | laisser passer le serveur dans le pare-feu du PC, réseaux privés |
| joueurs sur internet, par le tunnel | rien : cloudflared se connecte vers l'extérieur et les joueurs le rejoignent côté Cloudflare |
| joueurs sur internet, en direct | le port dans le pare-feu et une redirection sur la box, ou un VPS |
| derrière un proxy inverse | 80 et 443 sur le proxy ; le serveur écoute la boucle locale |

Le tunnel est démarré par l'appli ou par le jeu, pas par le serveur ; il pointe vers le port local. Côté joueurs :
[Héberger](../user/hosting.fr.md).

Quand le port demandé est pris, l'appli et le jeu essaient les dix suivants (8091 à 8100 par défaut). Tous pris :
« Aucun port libre » (`lan-no-free-port` dans l'appli, `error:no-free-port` dans l'extension).

<a id="which-program-does-windows-ask-about"></a>

### Sur quel programme Windows pose-t-il la question ?

Sur `eem-server.exe`, la première fois qu'un serveur écoute pour d'autres PC. EEM n'ajoute lui-même aucune règle de
pare-feu ([L'appli EEM](app.fr.md#firewall)).

Une ancienne copie (0.6) du mod sans `eem-server.exe` fait tourner le serveur avec `runtime\node.exe` dans le dossier
`bin` du mod. Windows appelle ce programme « Node.js JavaScript Runtime ».

<a id="capacity"></a>
<a id="how-many-players-can-one-server-take"></a>

## Combien de joueurs un serveur peut-il accueillir ?

128 membres par session par défaut, 256 au plus. Les joueurs par cœur se mesurent sur votre matériel ; aucun chiffre
n'est publié pour le serveur Rust.

Mesurez avec le banc de comparaison. Pour comparer deux versions, lancez-le une fois par binaire.

```bash
node bench/server_compare.mjs --rust server-rs/target/release/eem-server.exe --clients 32 --rate 10
node bench/server_compare.mjs --rust server-rs/target/release/eem-server.exe --clients 128 --rate 10 --workers 8
```

Vers 128 clients, un seul fil client devient le goulot du banc lui-même. L'option des workers répartit les clients
sur plusieurs fils, pour que les chiffres soient ceux du serveur. Les anciennes mesures et les autres bancs :
[Tests](testing.fr.md#capacity).

<a id="security"></a>
<a id="security-the-short-version"></a>
<a id="how-do-i-lock-down-a-server-on-the-internet"></a>

## Comment verrouiller un serveur ouvert sur internet ?

Mettez un mot de passe à toute session qu'un inconnu pourrait atteindre.

- `"sessionPasswords": "required"` ou `--require-password` rend les mots de passe obligatoires.
- Une session publique est listée pour tout le monde sur le serveur ; une privée n'est joignable qu'avec son code
  d'accès.
- Le code (champs d'init, conditions, scripts du dossier de mission) ne se synchronise que si la synchro du code est
  active ; elle est coupée par défaut pour les sessions publiques.
- Quiconque atteint le serveur peut créer des sessions. Plafonnez-les avec `--max-sessions` et `EEM_MAX_CONN_IP`.
- Le serveur et le mod parlent le protocole `v:1`. Mettez le serveur à jour quand vous mettez le mod à jour.

Le modèle de menace est dans [Sécurité](security.fr.md).

<a id="host-handoff"></a>
<a id="how-does-another-member-take-over-as-host"></a>

## Comment un autre membre reprend-il l'hébergement ?

Le repreneur démarre son propre serveur sur sa réplique, et l'ancien serveur y envoie tout le monde. Chaque membre
garde une réplique : le nouvel hôte a donc déjà l'historique jusqu'à un point convenu.

```mermaid
sequenceDiagram
  participant H as Ancien serveur
  participant C as Repreneur
  participant M as Autres membres
  H->>H: project.handoff de l'hôte, écritures gelées
  H->>C: project.moving (époque + 1, base convenue)
  H->>M: project.moving
  C->>C: récupère jusqu'à la base, lance eem-server avec EEM_ADOPT_*
  C->>H: project.took (port, adresses)
  H->>M: project.moved (où aller)
  M->>C: session.join avec la nouvelle époque
```

- Le serveur du repreneur démarre avec `EEM_ADOPT_EPOCH`, `EEM_ADOPT_CLAIMANT`,
  `EEM_ADOPT_AGREED="<revision>:<chain>"` et `EEM_ADOPT_RANK`.
- Il refuse de démarrer (code 3) si sa copie ne correspond pas à la chaîne convenue.
- L'époque et le repreneur d'une arrivée ne supplantent un serveur que si l'arrivant a prouvé son inscription (jeton
  de reprise ou jeton admin) et qu'il est hôte, admin ou éditeur de la session.
- L'ancien serveur reste alors gelé et répond `moved`.

Le cas non planifié, les rangs et le tableau des pannes sont dans [PROJECTS.md](../PROJECTS.md).

Le côté serveur est couvert par `tests/projects_handoff.test.ts`. Rien dans l'addon, l'extension ou l'appli n'envoie
encore `project.handoff` : un passage d'hôte ne se fait que depuis un test ou un script.

<a id="dedicated-server"></a>
<a id="how-do-i-run-a-dedicated-server"></a>

## Comment faire tourner un serveur dédié ?

Choisissez votre hébergement ci-dessous : systemd, le kit Linux, Docker, Windows ou une plateforme, puis mettez le TLS
devant.

<a id="systemd"></a>
<a id="linux-with-systemd"></a>
<a id="how-do-i-run-it-under-systemd"></a>

### Comment le faire tourner sous systemd ?

Avec `server-rs/packaging/eem-server.service`. Depuis `server-rs/`, après la compilation release :

```bash
sudo mkdir -p /etc/eem
sudo useradd --system --home /var/lib/eem --create-home eem
sudo install -m 755 target/release/eem-server /usr/local/bin/eem-server
sudo install -m 600 -o eem eem-server.json /etc/eem/eem-server.json
sudo cp packaging/eem-server.service /etc/systemd/system/
sudo systemctl enable --now eem-server
```

Mettez le jeton admin dans `/etc/eem/eem-server.json`, ou faites pointer `adminTokenFile` vers un fichier que seul
`eem` peut lire.

L'unité lance `--dedicated` avec `EEM_CONFIG=/etc/eem/eem-server.json`. Elle est durcie (`ProtectSystem=strict`,
`NoNewPrivileges`, pas d'accès aux dossiers personnels) et n'écrit que sous `/var/lib/eem` : `dataDir` doit pointer
là.

<a id="how-do-i-install-it-with-the-linux-kit"></a>

### Comment l'installer avec le kit Linux ?

Lancez le `linux/install.sh` du kit de version. Il installe le serveur Rust statique et `eem`.

| Installation | Programme | Configuration | Données et utilisateur |
|---|---|---|---|
| `--user` (sans sudo) | `~/.local/share/eem` | `~/.config/eem` | une unité `systemd --user` |
| en root | `/opt/eem` | `/etc/eem` | `/var/lib/eem`, utilisateur `eem` |

`--prefix DIR`, `--no-service`, `--no-start` et `--help` font ce qu'ils disent. Il n'écrase jamais un
`eem-server.json` ou un `admin.token` existant. Sources : `installer/kit/linux/` ; l'unité du kit est
`deploy/linux/eem-server.service`.

<a id="docker"></a>
<a id="how-do-i-run-it-in-docker"></a>

### Comment le faire tourner dans Docker ?

Avec Compose, depuis la racine du dépôt. Il compile le serveur Rust depuis `server-rs/packaging/Dockerfile` et le
lance avec `--dedicated --bind 0.0.0.0` : il lui faut donc un jeton admin.

```bash
docker compose -f deploy/docker-compose.yml up -d --build
```

- Les réglages sont dans `deploy/.env` (copie de `deploy/.env.example` ; jamais versionné). `EEM_ADMIN_TOKEN` est
  obligatoire.
- `EEM_PORT` (8090 par défaut) est le port publié ; `EEM_BIND=127.0.0.1` le garde sur cette machine.
- `EEM_RETENTION_DAYS` y vaut 90 par défaut : les projets inactifs depuis ce temps passent dans `<data>/trash/` au
  démarrage puis une fois par jour. Le journal les nomme un par un avec le chemin du retour (remettre le dossier dans
  `projects/` sous 7 jours). `EEM_RETENTION_DAYS=0` désactive.
- `tools/docker_up.sh` et `tools\docker_up.bat` font la même chose, et créent d'abord `deploy/.env` avec un jeton
  admin aléatoire s'il n'y en a pas.

L'image est un seul binaire statique sur `scratch` : pas de shell, uid 10001, tout dans le volume `/data`, racine en
lecture seule sous Compose. Elle vérifie sa propre santé avec `eem-server health` (code 0 debout, 3 injoignable).
Sans Compose, compilez depuis la racine du dépôt :

```bash
docker build -f server-rs/packaging/Dockerfile -t eem-server .
docker run -d -p 8090:8090 -v eem-data:/data -e EEM_ADMIN_TOKEN=<token> eem-server
```

Le conteneur écoute `0.0.0.0`, le jeton est donc obligatoire ; sans lui, il refuse de démarrer. Fabriquez-le avec
`openssl rand -hex 24` et rangez-le dans un gestionnaire de mots de passe : le conteneur ne l'affiche jamais.
Publiez sur `-p 127.0.0.1:8090:8090` pour le garder sur cette machine.

| Image | Valeur |
|---|---|
| Base | `scratch` et le serveur statique, sans shell ; images de base figées par empreinte (digest) |
| Utilisateur | uid 10001 |
| Données | le volume `/data` (sessions, journaux, `admin.token` s'il est écrit) |
| Santé | `HEALTHCHECK` lance `/eem-server health` toutes les 30 s ; `docker ps` affiche `healthy` |
| Sans jeton | le serveur refuse de démarrer, code de sortie 2 |

<a id="docker-from-a-release"></a>
<a id="how-do-i-build-the-image-from-a-release-folder"></a>

### Comment construire l'image depuis un dossier de version ?

Avec le dossier `docker/` de la version : le même Dockerfile, à qui l'on dit de prendre le `linux/eem-server` déjà
compilé au lieu de compiler.

1. `cp docker/.env.example docker/.env`, puis mettez-y un jeton (`openssl rand -hex 24`).
2. `docker compose -f docker/docker-compose.yml up -d --build`, depuis la racine du dossier de version.

À la main : `docker build -f docker/Dockerfile --build-arg EEM_BIN=prebuilt -t eem-server .`. Ce binaire est
x86_64 seulement.

<a id="can-i-run-it-on-a-raspberry-pi-or-an-arm-server"></a>

### Peut-on le lancer sur un Raspberry Pi ou un serveur ARM ?

Oui. `docker build` depuis les sources sur la machine ARM construit une image ARM. Une version ne contient
`linux-arm64/eem-server` que si elle a été construite avec `rustup target add aarch64-unknown-linux-musl`.

<a id="windows"></a>
<a id="how-do-i-run-it-on-windows"></a>

### Comment le faire tourner sous Windows ?

Lancez `eem-server.exe --host` depuis une console, ou avec un fichier de configuration.

Un serveur lancé comme service Windows n'a pas de bureau où afficher la question du pare-feu. Créez vous-même une
règle entrante pour son port TCP dans le Pare-feu Windows Defender avec fonctions avancées de sécurité.

<a id="hosting-platforms"></a>
<a id="how-do-i-run-it-on-a-hosting-platform"></a>

### Comment le faire tourner sur une plateforme d'hébergement ?

Sur une plateforme qui injecte `PORT` (Fly.io, Render, Railway), mettez `EEM_PUBLIC=1` et `EEM_ADMIN_TOKEN` en
secrets et attachez un volume pour le dossier de données.

- La périphérie de la plateforme termine le TLS.
- `EEM_PORT` l'emporte sur `PORT` : si votre image règle `EEM_PORT`, alignez dessus le port interne de la plateforme.
- Une offre gratuite qui s'endort au repos coupe les sessions en cours.

<a id="tls-with-a-reverse-proxy"></a>
<a id="how-do-i-put-tls-in-front-of-it"></a>

### Comment mettre du TLS devant ?

Avec un proxy inverse qui sert le TLS, et le serveur qui écoute la boucle locale. En `ws://`, mots de passe et codes
d'accès traversent le réseau en clair.

Caddy obtient et renouvelle le certificat, et transmet le WebSocket tout seul :

```text
eem.example.org {
    reverse_proxy 127.0.0.1:8090
}
```

Caddy ajoute l'adresse de l'appelant à `X-Forwarded-For` et garde le `Host` : lancez le serveur avec
`EEM_TRUST_PROXY=1` pour que les limites par client voient chaque joueur, pas une seule adresse partagée. Sans lui,
tous les joueurs derrière le proxy partagent un seul compte (frein des codes, sessions par adresse).

Faites pointer l'enregistrement DNS vers la machine et ouvrez TCP 80 et 443. Les joueurs utilisent alors
`wss://eem.example.org`. Vérifiez avec `curl https://eem.example.org/v1/info`.

nginx a besoin des en-têtes de passage en WebSocket. Lancez le serveur avec `EEM_TRUST_PROXY=1` et
`EEM_PROXY_HEADER=X-Real-IP`, le seul en-tête que pose cette recette (un client ne peut pas l'écrire : nginx le
remplace) :

```nginx
location / {
    proxy_pass http://127.0.0.1:8090;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_read_timeout 3600s;
}
```

<a id="testing"></a>
<a id="testing-the-server"></a>
<a id="how-do-i-test-the-server"></a>

## Comment tester le serveur ?

Lancez les tests unitaires, la vérification de la crate partagée, puis la suite du protocole.

```bash
(cd server-rs && cargo test)
cargo check --manifest-path eem-common/Cargo.toml
node tests/run.ts
EEM_SERVER_BIN=/path/to/eem-server node tests/run.ts
```

| Commande | Ce qu'elle prouve |
|---|---|
| `cargo test` | les tests unitaires, et `server-rs/tests/wire.rs` contre le binaire compilé |
| `cargo check` d'`eem-common` | `server-rs/src/json.rs` et `crypto.rs` compilent encore seuls : cette crate les compile pour l'appli. `tools\check.bat` le lance aussi |
| `node tests/run.ts` | la suite du protocole sur de vrais sockets, contre `server-rs/target/release/eem-server` (compilé s'il manque ; chaque fichier en reçoit une copie) |
| `EEM_SERVER_BIN=...` | la même suite contre un autre binaire |

Les tests de conformité `projects_*` s'y joignent dès que `/v1/health` annonce `projects`, ce que fait le serveur
Rust. Pour vérifier une compilation Linux sans Linux : `cargo check --target x86_64-unknown-linux-gnu` et
`cargo check --target aarch64-unknown-linux-gnu`. Toutes les couches de tests sont dans [Tests](testing.fr.md).

<a id="what-still-uses-the-node-server"></a>
<a id="does-anything-still-use-the-node-server"></a>

## Quelque chose utilise-t-il encore le serveur Node ?

Non. Il a été retiré du dépôt en 0.7.0, et chaque outil ici lance le binaire Rust : les paquets de version, le
`linux/install.sh` du kit, `deploy/docker-compose.yml`, `deploy/linux/eem-server.service`, `tools\server_start.bat`,
`tests/run.ts`, les bancs, `security/pentest.mjs` et `extension/mfile_selftest.py`.

Le serveur Rust accepte les mêmes options, variables et clés que le serveur Node, et lit la disposition des données de
la 0.6.

<a id="the-node-deployment-files-while-they-exist"></a>
<a id="how-do-i-start-the-node-server-from-the-repository-on-windows"></a>
<a id="how-do-i-start-a-dedicated-server-from-the-repository-on-windows"></a>

### Comment lancer un serveur dédié depuis le dépôt sous Windows ?

1. Construisez-le : `cargo build --release` dans `server-rs`.
2. Copiez `server-rs\packaging\eem-server.example.json` en `tools\eem-server.json`, et réglez-y le jeton admin.
3. Lancez `tools\server_start.bat`.

Il relance le serveur après un plantage, et s'arrête sur une configuration refusée ou un arrêt propre.
