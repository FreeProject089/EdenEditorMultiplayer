# Protocole v1

Version simple : [Votre première session](../user/first-session.fr.md) et [Le panneau Eden](../user/panel.fr.md).

!!! abstract "En bref"
    Le client Eden, l'appli EEM, la console web et le serveur échangent des trames JSON `{ "v": 1, "kind": ... }`.
    Un client propose des ops ; le serveur leur attribue une révision et les diffuse. La version 1 ne fait que
    grandir : rien n'est retiré ni renommé.

<a id="what-does-a-typical-conversation-look-like"></a>

## À quoi ressemble une conversation type ?

Le client rejoint, reçoit l'état, puis envoie ses ops et reçoit celles des autres.

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Serveur
  participant O as Autres membres
  C->>S: session.join { sessionId ou code, since, resumeToken? }
  S-->>C: session.state (instantané + ops après since)
  S->>O: lobby.state
  loop édition
    C->>S: op.submit (révision 0)
    S-->>C: op.ack { revision }
    S->>O: op.broadcast { revision, prev, by }
  end
  C->>S: presence.update (4 Hz au plus)
  S->>O: presence.state ou presence.delta (2 Hz)
  C->>S: sync.verify { revision, digest }
  S-->>C: sync.ok, ou sync.mismatch (puis une réparation)
```

<a id="envelope"></a>
<a id="what-does-every-message-look-like"></a>

## À quoi ressemble chaque message ?

Un objet JSON par trame texte WebSocket : `{ "v": 1, "kind": "<kind>", ... }`. Le repli HTTP (`POST /v1/send`,
`GET /v1/poll`) utilise la même enveloppe.

| Cas | Réponse |
|---|---|
| champ inconnu | ignoré |
| `kind` inconnu | `error { code: "unknown-kind" }`, rien d'autre ne se passe |
| `v` autre que 1 | `error { code: "version-mismatch" }` |
| imbrication sur plus de 32 niveaux | refusé avec `too-deep` avant toute autre lecture |

<a id="versions-and-compatibility"></a>
<a id="which-versions-must-match"></a>

## Quelles versions doivent concorder ?

Seule la version majeure d'EEM. Les écarts mineurs et de correctif sont informatifs.

| Identifiant | Source | Règle |
|---|---|---|
| `PROTOCOL_VERSION` (`v`) | `server-rs/src/protocol.rs` | doit valoir `1` |
| `EEM_VERSION` | `server-rs/src/version.rs` (réexporté par `protocol.rs`), écrit par `tools/gen_version.cjs` à partir de `version.json` | comparé au `eemVersion` du client ; même valeur que `versionStr` de l'addon dans `addon/config.cpp` |
| `eemVersion` | envoyé avec `session.create` et `session.join` | la majeure doit égaler celle du serveur, sinon `incompatible-eem` ; absent ou vide est accepté |
| `armaVersion` | envoyé à l'arrivée | informatif ; des versions mélangées posent `armaMismatch: true` et `armaVersions` sur `session.state` |
| `serverVersion` | `/v1/health`, `ui.query status` | la version du serveur, pour affichage |

Quand les majeures de l'addon et du serveur divergent, le contrôle échoue pour tout le monde. Les deux avancent
donc ensemble.

<a id="evolution-rules"></a>
<a id="how-do-i-add-a-message-kind-or-a-field"></a>

### Comment ajouter un type de message ou un champ ?

Ajoutez-le à côté de l'existant. Dans la v1, tout changement est un ajout : nouveaux types de messages, nouveaux
types d'op, nouveaux champs facultatifs.

- Supprimer ou renommer un type ou un champ exige `v: 2`.
- Un ancien client qui parle à un serveur récent n'utilise pas les nouveautés.
- Un client ignore à l'affichage les types d'op inconnus, mais fait quand même avancer `lastApplied` au-delà.
- Le serveur replie les types d'op inconnus comme des ops sans effet (`snapshots.rs`).
- Une capacité s'annonce, elle ne se suppose pas : le client liste ce qu'il comprend dans `caps`, le serveur ce qu'il offre dans `features`.

Les types de messages client sont listés dans `CLIENT_KINDS` et les types d'op dans `OP_TYPES`, tous deux dans
`server-rs/src/protocol.rs`.

`tools/check_protocol_kinds.cjs` vérifie que les types que l'addon envoie sont dans `CLIENT_KINDS`, et que ceux qu'il
traite sont des types que le serveur envoie (les messages que construisent les sources Rust, tests unitaires exclus).

<a id="sessions"></a>
<a id="create-join-leave"></a>
<a id="how-does-a-client-create-join-or-leave-a-session"></a>

## Comment un client crée-t-il, rejoint-il ou quitte-t-il une session ?

Avec `session.create` ou `session.join`. Les deux répondent `session.state` : un instantané plus les ops après
`since`.

```json
{ "v": 1, "kind": "session.join", "sessionId": "sess_abc", "clientId": "cli_...",
  "name": "Alice", "role": "editor", "since": 152 }
```

| Message | Réponse |
|---|---|
| `session.create { sessionId?, password?, maxPlayers?, settings? }` | `session.created { ok: true, sessionId, code, creatorToken, resumeToken }` et `session.state`. Le créateur est l'hôte |
| <code>session.join { sessionId &#124; code, clientId, name, password?, role?, eemVersion?, armaVersion?, mods?, world?, detached?, since?, resumeToken?, caps? }</code> | `session.state`, ou `resync.required` ; `lobby.state` est diffusé |
| `session.leave` | retire le membre, diffuse `lobby.state` |
| `session.close` (hôte seulement) | renvoie tous les membres et ferme la session ; son projet part dans la `trash/` du serveur pour 7 jours |

- `since` est la dernière révision que le client détient. 0 demande tout l'état.
- `sessionId` respecte `^[A-Za-z0-9_-]{1,64}$` (`bad-session-id`). `clientId` fait au plus 64 caractères imprimables (`bad-client-id`).
- Un arrivant peut demander `viewer`. Tout autre rôle demandé est ignoré : l'arrivant est `editor`, ou `host` s'il ouvre une session vide. Un retour garde le rôle enregistré.
- Un socket fermé garde la fiche du membre (`connected: false`) pour la reconnexion.
- `caps` liste ce que le client comprend : `frag`, `presence-delta`, `mfile`. Les capacités inconnues sont ignorées.

<a id="join-codes-and-passwords"></a>
<a id="how-do-join-codes-and-passwords-work"></a>

### Comment fonctionnent les codes d'accès et les mots de passe ?

Un code de 6 caractères est attribué à la création, tiré de `[A-Z2-9]` sans `0 O 1 I L`. Ce que chaque refus veut
dire pour un utilisateur est dans [Refus d'arrivée](diagnostics.fr.md#join-refusals).

| Cas | Réponse |
|---|---|
| code inconnu | `bad-code` |
| mauvais mot de passe | `wrong-password` |
| depuis une autre machine, un `session.join` par `sessionId` d'une session privée sans le `resumeToken` d'un membre ni le jeton d'admin (`adminToken`), ou d'un identifiant qui n'existe pas (0.7.0 ; les outils de cette machine en sont exemptés) | `unknown-session`, la même trame pour les deux, pour que la réponse ne dise pas quels identifiants existent : une session privée se rejoint avec son code, une nouvelle se crée avec `session.create`. Avant, une session privée répondait `code-required` et un identifiant inconnu était créé |
| un `session.create` ou un `POST /v1/session` depuis une autre machine qui nomme un `sessionId` (0.7.0 ; les outils de cette machine et le jeton d'admin en sont exemptés) | la nouvelle session reçoit un identifiant du serveur (`sess_` et 16 chiffres hexadécimaux) dans sa réponse, quoi qu'il ait été demandé : un identifiant faible se devinerait, et garder un identifiant fort répondrait `session-exists` pour un identifiant privé existant |
| expulsé de cette session (0.7.0) | `banned`, pour 24 heures ou jusqu'à ce que l'hôte, un admin ou la console lève l'exclusion ; le jeton d'admin entre quand même |
| session pleine | `session-full` (`detail: "max N players"`) ; un `clientId` qui revient ne prend pas de place |
| trop d'essais ratés de mot de passe ou de code depuis une même source | `rate-limited`. Un membre qui revient à sa place (son `clientId` et le `resumeToken` de cette place) n'est jamais freiné par les échecs des autres, et une source freinée garde 6 vérifications de code par minute : un bon code entre, les essais restent lents (0.7.0) |
| `session.create` sans mot de passe sur un serveur lancé avec `--require-password` | `password-required` |

Les mots de passe sont stockés sous forme de hachage salé et ne quittent jamais le serveur : les membres ne voient
que `hasPassword`.

<a id="session-metadata"></a>
<a id="which-settings-can-a-session-carry"></a>

### Quels réglages une session peut-elle porter ?

`session.create` les accepte au premier niveau ou dans `settings` ; `settings` l'emporte.

| Réglage | Règle |
|---|---|
| `title`, `password`, `maxPlayers` | `title` (le nom dans la liste, 64 caractères au plus) peut changer ensuite par `lobby.settings` de l'hôte ou d'un admin, ou par la console ; il atteint `lobby.state` et la liste |
| `visibility` | `public` ou `private` |
| `world` | 64 caractères imprimables au plus |
| `requiredMods: [{ mod, classes }]` | `name` est accepté pour `mod` ; 128 au plus |
| `allowInit`, `strictLocks`, `compatCode` | hôte seulement (voir [garde sur le code](#code-gate), [verrous](#locks), [compatibilité des mods](#mod-compatibility)) |
| `locked`, `allowList` | booléens, `false` par défaut ; l'hôte ou un admin de session (voir [Qui peut entrer](#lock-and-allow-list)) |

`session.state.session.settings`, `lobby.state` et les lignes de `session.list` portent `title`, `visibility`, `world` et
`requiredMods`, pour qu'un client puisse décider avant de rejoindre.

<a id="terrain"></a>
<a id="how-does-a-joiner-learn-which-mod-provides-the-terrain"></a>

### Comment un arrivant sait-il quel mod fournit le terrain ?

Par `terrain: { world, mod, workshopId, description }` (0.7, serveur Rust). La trame qui crée une session
(`session.create`, ou un `session.join` qui en ouvre une nouvelle) peut le porter au premier niveau.

- Les clés inconnues sont retirées. Chaque valeur est rognée et coupée à 128 caractères.
- Le serveur le renvoie dans `session.state`, les lignes de `session.list` et celles de `GET /v1/sessions`.
- Le `world` qui s'y trouve est toujours le terrain de la session.
- Sans `terrain` du créateur : `mod` et `workshopId` viennent de la première entrée de `requiredMods` avec `classes: 0` (un mod qui n'ajoute qu'un terrain), sinon ce sont des chaînes vides.
- `mission.replace` sur `main` peut envoyer un nouveau `terrain`. Un changement de terrain sur `main` sans `terrain` l'efface.

<a id="mission-file-name"></a>
<a id="mission-file-name-which-folder-does-every-member-save-to"></a>

### Nom du dossier de mission : sous quel dossier chaque membre enregistre-t-il ?

`<name>.<world>`, tiré de `session.state.missionFile: { name, world, fromHost }`.

- `fromHost: true` : la mission que l'hôte ou un admin a annoncée avec `mfile.mission`.
- `fromHost: false` : une version simplifiée du titre de la session (ou de son id), selon les règles ci-dessous.
- `world` est le terrain de la mission annoncée, sinon celui de la session.

La version simplifiée garde les lettres ASCII, les chiffres, `_` et `-`. Une espace ou un `.` devient `_`, tout le
reste est retiré. Les suites de `_` sont réduites, `_` et `-` sont rognés aux deux bouts, 40 caractères au plus,
jamais vide (`eem_mission`).

Un nom réservé de Windows reçoit `_mission` à la fin. Vecteurs partagés : `tests/fixtures/mission_slug.json`
(serveur `missionSlug`, addon `fn_missionSlug`).

<a id="does-the-server-stop-with-the-hosts-game"></a>

### Le serveur s'arrête-t-il avec le jeu de l'hôte ?

Oui quand `session.state.serverEmbedded` vaut `true`. Ce serveur tourne dans le jeu de l'hôte, lancé par
l'extension avec `EEM_EMBEDDED=1`.

<a id="host-leaving"></a>
<a id="what-happens-when-the-host-leaves"></a>

### Que se passe-t-il quand l'hôte part ?

Sur un serveur dédié ou en réseau local, rien ne se ferme. Les membres reçoivent
`session.closed { sessionId, reason, kept? }` seulement dans ces cas :

| `reason` | Quand | `kept` |
|---|---|---|
| `host closed the session` | l'hôte a envoyé `session.close` | absent |
| `host-left` | serveur embarqué seulement : l'hôte (pair local) a envoyé `session.leave` ; l'appartenance des autres prend fin, la session reste sur le disque | `true` |
| `server-stopping` | le serveur s'arrête (SIGINT, SIGTERM, fermeture de la console), envoyé peu avant la coupure des sockets | `true` |

- Le `server.stop` de l'extension envoie d'abord le `session.leave` de l'hôte quand ce jeu est connecté à son propre serveur (attente bornée, environ 1 s).
- Un jeu qui se ferme tue son serveur sans prévenir (Job object). Les membres comptent alors sur une surveillance du socket de 20 s (`fn_hostGoneWatch`, sessions embarquées seulement).
- Sur un serveur à projets avec un successeur, le départ de l'hôte déclenche une passation à la place ([spécification des projets](../PROJECTS.md), section 10).

<a id="projects"></a>
<a id="projects-how-does-a-client-know-the-server-has-commits"></a>

### Projets : comment un client sait-il que le serveur a des commits ?

Le serveur liste `"projects"` dans `features` (`/v1/health`, `session.created`, `session.state`) et envoie
`projectsVersion: 1` sur `/v1/health`. Sans projets, un serveur liste `features: ["mfile"]`.

Commits, branches avec commits de fusion, répliques chez chaque membre, envoi hors ligne et passation d'hôte sont
spécifiés dans [PROJECTS.md](../PROJECTS.md), que le serveur Rust implémente. L'expérience du serveur Node retiré
(`EEM_PROJECTS=1`, `features: ["project"]`) n'était pas ce protocole.

- Pendant qu'un projet déménage vers un autre hôte, les écritures sont refusées jusqu'à son arrivée : `op.submit`, commits, instantanés, branches, fusions, `mission.replace`, `session.revert`, envois, objets et écritures de fichiers de mission.
- Les lignes de `branch.list` gagnent `headCommit`, `commitsAhead` et `commitsBehind` (distance dans le graphe des commits jusqu'au parent). `ahead` et `behind` restent des nombres d'ops, comme en 0.6.

??? info "Types de messages des projets (champs et règles dans la spécification)"
    | Client | Serveur | Rôle |
    |---|---|---|
    | `project.hello` | `project.welcome` | la réplique d'un membre se présente |
    | `commit.create` | `commit.created`, puis `commit.new` à la session | nommer l'état actuel d'une branche |
    | `commit.list`, `commit.get`, `commit.diff` | `commit.list.state`, `commit.data`, `commit.diffState` | lire le graphe des commits |
    | `commit.checkout` | `snapshot.state` | l'état à un commit |
    | `checkpoint.list` | `checkpoint.list.state` | les points de reprise automatiques |
    | `object.put`, `object.get` | `object.ack`, `object.data` | objets adressés par contenu |
    | `project.push` | `project.pushed` | le travail fait hors ligne revient |
    | `replica.pull`, `replica.meta.get`, `replica.blob.get` | `replica.page`, `replica.wait`, `replica.reset`, `replica.meta`, `replica.tick` | tenir à jour la réplique d'un membre |
    | `project.ready`, `project.handoff`, `project.took` | `project.moving`, `project.moved`, `project.moveFailed` | passation d'hôte |

<a id="terrain-check-and-detached-members"></a>
<a id="terrain-check-and-detached-members-who-is-refused-who-stays-outside"></a>

### Contrôle du terrain et membres détachés : qui est refusé, qui reste dehors ?

Un arrivant qui indique `world` est comparé au terrain de la session. Un arrivant sans `world` n'est pas contrôlé.

- Une différence répond `error { code: "world-mismatch", detail, world, requiredMods, terrain }`. `terrain` est [celui de la session](#terrain), pour que le refus puisse nommer le mod.
- Le serveur retient le dernier `world` indiqué par chaque membre (48 caractères au plus).
- `detached: true` sur `session.join` (« Rester ici » dans le panneau) saute le contrôle du terrain et l'obligation des mods. Le mot de passe et la capacité s'appliquent toujours.
- `detached` n'est honoré que pour une session existante. Seul un nouveau `session.join` le change.

Un membre détaché reçoit `session.state` sans instantané ni ops, avec `detached: true` et `you.detached: true`. Les
entrées de `clients[]` signalent les membres détachés. Tout ce qui modifie ou décrit la mission lui est refusé :

| Un membre détaché... | Types |
|---|---|
| reçoit `op.rejected { code: "detached" }` pour | `op.submit` |
| reçoit `error { code: "detached" }` pour | `live.update`, `lock.*`, `sync.*`, `snapshot.*`, `branch.*`, `session.revert`, `test.*`, `ping.add`, `mfile.*` |
| ne reçoit jamais | `op.broadcast`, `live.state`, `branch.state`, `snapshot.state`, `resync.required`, `lock.state`, `test.started`, `mfile.*` |
| garde | `presence.state`, `lobby.state`, `session.closed`, `kicked`, le fil d'activité |

<a id="mods-and-official-dlc"></a>
<a id="how-are-required-mods-checked"></a>

### Comment les mods requis sont-ils contrôlés ?

Les clients déclarent `mods: [{ name, version? }]`. Les noms se comparent sans tenir compte de la casse, rognés, sans
`@` initial.

- Les mods manquants sont listés dans `session.state.missingMods`.
- Avec `enforceMods`, l'arrivée est refusée avec `missing-mods` et la liste (`{ name, version, workshopId }[]`).
- Les DLC officiels de Bohemia ne sont jamais requis : le serveur, le chargeur de sessions et le contrôle du contenu manquant les retirent. L'addon applique la même liste dans `fn_classMod`.
- Les Creator DLC (`gm`, `vn`, `csla`, `ws`, `spe`, `ef`, `rf`) restent des mods requis.

??? info "Noms retirés comme DLC officiels"
    `a3`, `arma 3`, `arma3`, `curator`, `kart`, `heli`, `mark`, `expansion`, `jets`, `argo`, `orange`, `tacops`,
    `tank`, `enoch`, `contact`, `aow`, `dlcbundle`, `dlcbundle2`.

<a id="listing"></a>
<a id="who-sees-a-session-in-the-list"></a>

### Qui voit une session dans la liste ?

Tout le monde voit les sessions publiques dans `GET /v1/sessions` et `session.list`. Les sessions privées, et celles
où personne n'est connecté depuis plus de 60 s, ne sont listées que pour :

- le jeton d'admin (`GET /v1/sessions?all=1` avec `x-eem-admin`) ;
- le créateur, grâce à `creatorToken` (256 bits, seul son hachage est stocké), dans l'en-tête `x-eem-creator` ou comme `creatorToken` sur `session.list` ;
- un membre de cette session privée.

La liste du dock, `ui.query` avec `view: "sessions"`, suit la même règle (0.7.0 ; c'était la liste publique pour
tout le monde) : un membre voit la session où il est, le créateur envoie `params.creatorToken`, l'admin du serveur
envoie `params.adminToken` et voit toutes les sessions. `session.list` accepte aussi `adminToken`. Un serveur solo
(loopback) ne liste aucune session sauf celle de celui qui demande.

Le code d'accès ne figure jamais dans une liste.

<a id="private-ids"></a>
<a id="what-does-a-stranger-hear-about-a-private-session"></a>

### Qu'entend un inconnu d'une session privée ?

Ce que reçoit un identifiant qui n'existe pas (0.7.0), sur chaque chemin qui prend un identifiant de session : une
réponse ne dit jamais quels identifiants existent. « Un inconnu », c'est quiconque n'est ni membre ni porteur du
jeton d'admin, depuis une autre machine.

| Chemin | Réponse pour un identifiant privé comme pour un inconnu |
|---|---|
| `session.join` par `sessionId` | `error { code: "unknown-session", detail }` |
| vues `ui.query`, trames réservées aux membres (`op.submit`, `commit.*`, `replica.*`, `mfile.*` et les autres) | `unknown-session` (une session publique répond toujours `forbidden` ou `not-joined`) |
| `GET /v1/session/members?sessionId=` | `{ error: "unknown-session" }` (une session publique avec mot de passe répond toujours `forbidden`) |
| `POST /v1/join` par `sessionId` | `404 { error: "unknown-session", detail }` |
| `POST /v1/session/close-empty` sans le jeton de créateur | `{ error: "unknown-session" }` |
| `GET /v1/poll`, `GET /v1/session/{id}/export` | `403 forbidden`, comme avant |

`/health`, `/v1/health`, `/v1/info` et `/v1/version` comptent toutes les sessions pour cette machine et le jeton
d'admin, et les sessions publiques pour les autres.

<a id="roles-and-permissions"></a>
<a id="what-may-each-role-do"></a>

### Que peut faire chaque rôle ?

Les rôles sont `host`, `admin`, `editor` et `viewer`. Le premier membre d'une session en est l'hôte. Les droits d'un
éditeur sont les permissions nommées dans le tableau.

| Action | host | admin | editor | viewer |
|---|---|---|---|---|
| `op.submit` | oui | oui | `edit` | non |
| `undo.inverse` | oui | oui | `undo` et `edit` | non |
| `snapshot.create` | oui | oui | `save` | non |
| `snapshot.restore` | oui | oui | `restore` | non |
| `test.propose` | oui | oui | `test` | non |
| `lock.request` | oui | oui | `lock` | non |
| `lobby.settings` | oui | oui | non | non |
| `lobby.role` | tout rôle | editor et viewer seulement | non | non |
| `lobby.kick` | tout le monde sauf l'hôte | editors et viewers | non | non |
| `lobby.unban` | oui | oui | non | non |
| `test.start` | oui | oui | non | non |
| `session.close` | oui | non | non | non |
| fusion vers `main` | oui | oui | non | non |

- `lobby.settings { permissions: { edit?, undo?, save?, restore?, test?, lock? } }` les règle. Par défaut : tout à `true` (`restore` était à `false` avant la 0.7.1 ; une session dont personne n'a changé les permissions suit la nouvelle valeur à son chargement). `POST /admin/api/session/settings` accepte aussi `permissions`, et le détail des sessions les renvoie.
- `lobby.role { clientId, role: "host" }` (hôte seulement) passe le rôle d'hôte. L'ancien hôte devient `admin`.
- Quand l'hôte part, l'admin connecté le plus ancien est promu, sinon le membre le plus ancien.
- L'onglet Personnes du panneau envoie `lobby.role` (editor ou viewer) et `lobby.kick` (`fn_memberRole`, `fn_memberKick`).
- Une expulsion (0.7.0), par `lobby.kick` ou `POST /admin/api/kick` : les sockets expulsés reçoivent `kicked` et sont
  fermés, la session reçoit un nouveau code d'accès (l'ancien répond `bad-code`, et `banned` au membre expulsé), et le
  membre expulsé est tenu dehors 24 heures, par son identifiant de client, par la personne qu'il a prouvée et, s'il
  venait d'une autre machine, par son adresse (une adresse loopback ou de tunnel sans nom est partagée par tous ceux
  qui sont derrière, elle n'est donc pas exclue). L'identifiant de client est choisi par le client : ce sont la
  personne et l'adresse qui tiennent vraiment. Ceux qui restent apprennent le nouveau code par le `lobby.state` qui
  suit. Un membre qui part de lui-même ne change rien.
- Une expulsion termine toutes les places de la personne, et les droits sont jugés sur toutes (0.7.1) : celle qui
  toucherait l'hôte, un admin de session (quand un admin la demande) ou son propre auteur, par une autre de leurs
  places, répond `lobby-denied` avec la raison dans `detail`.
- Une exclusion par adresse ne touche pas les membres qui partagent l'adresse (0.7.1) : une arrivée avec le jeton de
  reprise de sa place, ou comme personne prouvée d'une place de la session, passe. Quand l'hôte ou un admin de session
  est connecté depuis l'adresse du membre expulsé, l'exclusion ne retient pas l'adresse du tout. Une exclusion
  gagnée sous l'identifiant de client d'un autre ne tient pas dehors son vrai propriétaire, qui arrive avec son `idToken`.
- `lobby.unban { clientId }` (hôte ou admin) lève une exclusion ; `POST /admin/api/unban { sessionId, clientId }`
  aussi ([règles de la console](server.fr.md#who-can-do-what)). Elle lève toutes les exclusions de cette personne dans la session, et
  efface son adresse de celles des autres. Les exclusions sont enregistrées avec la session (`bans` dans `session.json`).
- Erreurs : `role-denied`, `bad-role`, `unknown-client`, `lobby-denied`, `op-denied`.
- `op-denied` porte `permission` (0.7.1) : le droit qui manque, un des noms ci-dessus. Quand il refuse une op, il porte aussi son `operationId` et son `entityId`. `detail` est pour les journaux.

`lobby.update { ready?, name?, color? }` diffuse `lobby.state { sessionId, hostId, settings, maxPlayers,
clients[{ clientId, name, role, ready, connected, lastSeen }], testProposal?, code, bans? }`. Il ne porte jamais
d'élément de mot de passe. `code` est le code d'accès de la session (0.7.0 : lobby.state ne va qu'aux sockets de la
session), et `bans: [{ clientId, name, until }]` liste qui est tenu dehors, seulement s'il y a quelqu'un, jamais avec
une adresse.

<a id="multiplayer-test-flow"></a>
<a id="how-does-a-multiplayer-test-start"></a>

### Comment démarre un test multijoueur ?

Proposer, voter, lancer, revenir.

1. `test.propose { mode: "mp-preview", joinHint? }` : le serveur enregistre un instantané `test-autosave` et envoie `test.proposal { proposalId, mode, from, fromName, joinHint, atRevision, snapshotRev, checkpoint? }`. Une proposition par membre toutes les 2 s (l'intervalle des commits) ; une plus rapide reçoit `error { code: "rate-limited" }`.
2. `test.vote { proposalId, accept }` répond `test.tally { accept[], decline[] }`.
3. `test.start { proposalId }` (hôte ou admin, sinon `test-denied`) enregistre un instantané `test-start` et envoie `test.started { proposalId, joinHint, atRevision, snapshotRev, accepted[], checkpoint? }`.
4. De retour dans Eden, `test.return { since }` rejoue la suite en `op.broadcast`, ou répond `resync.required`.

Erreurs : `unknown-proposal`, `bad-test-mode`, `test-denied`.

`checkpoint` (0.7, serveur de projets seulement) est l'id du point de contrôle qui garde la branche de l'expéditeur
à ce moment, au libellé `test-autosave` ou `test-start`. Si la branche n'a pas changé depuis son point de contrôle
le plus récent, celui-ci est réutilisé, quel que soit son libellé.

`snapshot.restore { id: <checkpoint> }` ramène cet état ([spécification des projets](../PROJECTS.md), section 5).

<a id="identity-and-resume-token"></a>
<a id="how-does-the-server-know-who-a-connection-is"></a>

## Comment le serveur sait-il qui est une connexion ?

Seulement par un `session.join` ou un `session.create` réussi. Chaque op est estampillée avec l'identité de la
connexion, quoi que dise son corps.

Un message propre à une session venant d'une connexion qui ne l'a pas rejointe reçoit
`error { code: "not-joined" }`. Un client peut prétendre être n'importe qui dans un champ ; il ne peut pas le faire
croire au serveur.

<a id="how-does-a-client-take-its-slot-back"></a>

### Comment un client reprend-il sa place ?

Avec le `resumeToken` reçu à sa première arrivée : 256 bits aléatoires, en hexadécimal, dans
`session.created.resumeToken` et `session.state.you.resumeToken`. Seul son hachage est stocké, et il n'apparaît dans
aucune diffusion.

| L'arrivée porte | Résultat |
|---|---|
| un `resumeToken` valide | le `clientId` est repris ; la connexion précédente reçoit `error { code: "replaced" }` et est fermée. Le mot de passe de la session est dispensé tant que le membre a une fiche |
| un second `session.join` sur la connexion qui tient la place | traité comme une reconnexion : `session.state` avec les ops après `since` (utilisé après un aperçu Eden et pour Revenir) |
| pas de jeton, `clientId` nouveau | arrivée normale |
| pas de jeton, `clientId` connecté | `clientid-in-use` |
| un mauvais jeton | `bad-resume-token` |
| pas de jeton, pour une place qui détient un jeton ou un rôle d'hôte ou d'admin | `resume-token-required` |
| `adminToken` égal au jeton du serveur | la place est reprise même à un socket vivant ; son jeton de reprise est renouvelé |

- Un membre parti ou renvoyé n'a plus de fiche et doit redonner le mot de passe.
- Sans jeton d'admin configuré, une place d'hôte ou d'admin silencieuse depuis 60 s peut être reprise avec le seul `clientId`.
- Sur un serveur à projets, l'`epoch` et le `claimant` d'une arrivée ne peuvent supplanter le serveur que si l'arrivée a prouvé sa fiche (jeton de reprise ou jeton d'admin) et désigne un admin ou un éditeur de la session qu'une liste de ce serveur, ou la dernière liste du serveur qu'il a repris (`successors` dans `project.json`), a nommé comme successeur. Toute autre revendication est ignorée. `POST /admin/api/project/reclaim` (jeton d'admin) dégèle un serveur supplanté ou, sur un serveur en marche, relève sa revendication d'une époque.

<a id="which-http-calls-need-the-resume-token"></a>

<a id="seat-proof"></a>

### Comment un membre garde-t-il sa place à une autre adresse ? (0.7.1)

Le jeu n'envoie un jeton de reprise qu'à l'adresse qui l'a donné : n'importe quel serveur peut lister une session sous
un identifiant connu, et recevrait sinon le jeton. Quand l'adresse a changé (un nouveau tunnel, le réseau local au lieu
d'internet), un serveur qui annonce `seatProof` dans `features` montre d'abord qu'il connaît la place et que l'adresse
est la sienne. Avant l'arrivée, sur la même connexion :

| Message | Réponse |
|---|---|
| `seat.prove { sessionId, clientId, url, nonce }` : `url` est l'adresse appelée, `nonce` 64 chiffres hexadécimaux, nouveaux à chaque fois | `seat.proof { sessionId, clientId, nonce, serverNonce, proof }` |

- `proof` est un HMAC-SHA256, en hexadécimal. La clé est `sha256("eem-seat-proof::" + resumeToken)`, en 64 chiffres
  hexadécimaux. Le texte est `eem-seat-proof-v1` et un saut de ligne, puis pour chacun de `url`, `sessionId`,
  `clientId`, `nonce`, `serverNonce` sa longueur en octets, `:`, le champ et un saut de ligne.
  `tests/fixtures/seat_proof.json` contient des exemples.
- Le jeu la vérifie avec l'adresse qu'il a lui-même appelée. Un relais qui transmet la question, ou en réécrit l'`url`,
  n'obtient rien d'utilisable.
- `url` ne s'écrit que d'une façon : `ws(s)://hôte[:port][/chemin]`, hôte en minuscules, sans le port que le schéma
  implique, sans barre à la fin. Le serveur la compare telle quelle et ne corrige rien.
- Une session ou un membre inconnu, une place sans clé et une adresse qui n'est pas celle du serveur reçoivent la même
  réponse, avec une preuve qui ne se vérifie pas. La question ne change rien et n'assied personne. 30 questions par
  minute et par adresse, puis `rate-limited`.
- Sans bonne preuve en 3 s, ou avec une `error`, l'arrivée part sans le jeton, comme avant 0.7.1.

Ce qu'un serveur tient pour son adresse :

- le bout du socket sur lequel il répond, pour une connexion `ws://` directe : jamais à travers un proxy ou un tunnel,
  et une adresse privée ou de boucle locale seulement pour un appelant du même bloc (10/8, 172.16/12, 192.168/16,
  100.64/10, 169.254/16, 127/8), car deux réseaux peuvent utiliser les mêmes ;
- ce que son exploitant a nommé : `EEM_PUBLIC_URL`, ou `POST /admin/api/address`, que l'app et le jeu appellent pour le
  tunnel qu'ils lancent ([Serveur](server.fr.md)).

L'en-tête `Host` ne compte jamais : un relais y écrit ce qu'il veut.

La clé est gardée à côté de l'empreinte du jeton à chaque arrivée, et aucune copie de projet ne la contient (un éditeur
pourrait signer pour les autres). Une place créée par la 0.7.0 en reçoit donc une à sa prochaine arrivée avec le jeton,
et un serveur qui a repris une session depuis une copie ne peut prouver une place qu'après une arrivée de son membre.

Le secret d'identité reste à la première adresse : à la nouvelle, le membre peut apparaître `unverified`, à sa place.

### Quels appels HTTP exigent le jeton de reprise ?

| Appel | Règle |
|---|---|
| `POST /v1/send` | `clientId` et `resumeToken` dans le corps, ou l'en-tête `x-eem-token` ; `401` sinon, sauf pour join, list, ping et `ui.query` |
| `GET /v1/poll` sur une session avec mot de passe ou non publique | requête `clientId` et `token` ; `403` sinon ; débit limité par adresse (`429`). Un identifiant de session inconnu reçoit le même `403` : la réponse ne dit pas quels identifiants existent |
| `POST /v1/ticket` (échanger un mot de passe contre un ticket à usage unique) | rien ; une demande refusée et chaque ticket au-delà des huit qu'une adresse détient comptent comme des échecs, et 30 par minute font refuser l'adresse (`429`) pour les tickets comme pour les joins. Un neuvième ticket d'une adresse remplace le plus ancien de cette adresse, jamais celui d'une autre ; avec 256 tickets vivants sur le serveur, la réponse est `503 tickets-full` (réessayez dans une minute) |
| `GET /v1/ui` (la file du bouton d'Eden) | rien ; un appelant d'une autre machine reçoit les vues avec un `sessionId` vide |
| `client.join` (placer un client connecté dans une session) | le jeton d'admin ou, sans jeton sur le serveur, un appelant hôte ou admin d'une session. Il ne révèle jamais le code d'une session privée |

<a id="identity"></a>

### Comment un membre garde-t-il la même identité d'une session à l'autre ? (0.7.0)

Pour les serveurs qui listent `identity` dans `features` (`session.state`, `session.created`, `/health`). Le serveur
tient une fiche par personne ([Le serveur](server.fr.md#who-is-who)), et le secret qu'il donne est la personne ; un
`clientId` apparaît dans `lobby.state` et peut changer d'une partie à l'autre, il ne prouve donc rien.

- `session.join` peut porter `idToken` : `""` pour en demander un, ou le secret reçu de ce serveur (128 caractères au
  plus).
- Un client qui en demande un et qui n'est pas déjà quelqu'un devient une nouvelle personne : le serveur répond
  `identity.state { sessionId, clientId, idToken }` (`eemid_` + 64 hex), une fois, avant `session.state`. Seule son
  empreinte SHA-256 est gardée. Un secret n'est jamais donné pour une fiche qui existe déjà : un client dont le
  `clientId` appartient à une personne protégée n'en reçoit pas.
- Une arrivée qui présente un bon secret est cette personne, `verified`, quel que soit son `clientId`.
- Une arrivée sans le secret n'est jamais prise pour une personne protégée : emprunter son `clientId` donne
  `unverified`, rejoint comme avant et ne change rien à la fiche. Un jeton de reprise prouve la place, pas la personne.

Ce que le jeu envoie et garde : à chaque `session.join`, `idToken` égal au secret qu'il garde pour cette adresse de
serveur, ou `""` s'il n'en a pas. Depuis 0.7.1 il le demande dès la première arrivée à une adresse jamais vue (un
serveur plus ancien ignore le champ) : un joueur est protégé dès sa première visite ; un serveur qui répond sans
`identity` n'est plus sollicité tant que le jeu tourne. Il garde l'`idToken` d'un `identity.state`, conservé par adresse de serveur (il n'est jamais
renvoyé). Le `clientId` peut changer à chaque partie.

L'hôte et les admins de la session reçoivent, dans `lobby.state`, un champ `people` :
`{ <clientId>: { status: new|known|verified|unverified, firstSeen?, visits?, names? } }` (sans note). Les autres membres
reçoivent `lobby.state` comme avant. Un client qui n'envoie jamais `idToken` ne reçoit pas d'`identity.state`, est
`new` puis `known` au mieux, et n'est jamais refusé pour autant.

<a id="console-pass"></a>

### Comment un hôte ouvre-t-il la console sur sa session ? (0.7.0)

Pour les serveurs qui listent `consolePass` dans `features` (`session.state`, `session.created`, `/health`).
`console.pass { reqId?, revoke? }`, depuis une connexion entrée comme hôte de la session ou l'un de ses admins. La
réponse est `console.pass.state` :

| Cas | Réponse |
|---|---|
| un passe | `{ ok: true, reqId?, sessionId, token, path: "/admin/#pass=<token>", expiresAt, lifetimeMs }` |
| `revoke: true` | `{ ok: true, sessionId, revoked: true }` : le passe de ce membre pour la session n'existe plus |
| ni hôte ni admin | `{ ok: false, error: "not-host" }` |
| pas entré | `{ ok: false, error: "not-in-session" }` |
| deux fois en 5 s, ou au-delà d'un plafond (10 passes vivants par adresse, 500 sur le serveur) | `{ ok: false, error: "rate-limited" }` |

Un client ouvre `<base http de l'adresse du serveur><path>` dans le navigateur. Le jeton voyage après `#` : il
n'atteint jamais un journal de serveur. Un nouveau passe arrête le précédent du même membre ; le passe prend fin seul,
pour de bon, au bout de `lifetimeMs` (12 heures), quand le rôle de son porteur change (un passage de l'hôte aussi),
quand il est expulsé ou part, et quand la session ferme ou est déchargée. Ce qu'il ouvre :
[Le serveur](server.fr.md#host-pass).

<a id="lock-and-allow-list"></a>

### Qui peut entrer : verrous, listes d'accès et invitations (0.7.0)

Pour les serveurs qui annoncent `lock` et `allowList` dans `features` (`session.state`, `session.created`, `/health`).
Deux portes, chacune sur une session et sur tout le serveur :

- Le verrou : personne de nouveau n'entre.
- La liste d'accès : seules les personnes inscrites entrent. Une liste nomme des personnes, les fiches
  d'identité de [la section identité](#identity) (`per_` + 16
  hexa), prouvées à chaque join par le secret `idToken`. Jamais un nom (chacun tape le nom qu'il veut) ni un `clientId`
  (chaque `lobby.state` les montre). Un membre qui n'a jamais prouvé d'identité n'est sur aucune liste.

Qui passe, quoi que disent les portes :

- un membre qui revient dans sa place : son `clientId` avec le `resumeToken` de cette place. Un verrou ou une liste
  écarte les nouveaux, il ne met jamais fin à un séjour, et le jeu rejoint de nouveau après chaque aperçu Eden ;
- le jeton d'admin (`adminToken` dans le join) ;
- pour les portes du serveur seulement : la machine du serveur elle-même (le propriétaire doit pouvoir rouvrir) ;
- pour les portes de la session seulement : celui qui la crée (un `session.create`, ou un join plus tard avec son
  `creatorToken`, pour qu'une session créée verrouillée par `POST /v1/session` accueille celui qui l'a créée), et son
  hôte ou un admin qui reprend sa place depuis la machine du serveur. Le jeton de créateur ouvre les portes une seule
  fois, pour le premier arrivé d'une session qui n'a jamais eu de membre : un créateur expulsé ensuite n'est pas
  ramené par lui.

Les membres déjà là ne sont jamais retirés quand une porte se ferme. Les refus, en trame `error` au join ou à la
création :

| `code` | Quand |
|---|---|
| `session-locked` | la session est verrouillée et l'arrivant ne revient pas dans sa propre place |
| `server-locked` | le serveur est verrouillé : ni nouvelle session ni nouveau membre, depuis une autre machine |
| `not-listed` | une liste est active, l'arrivant n'est pas une personne inscrite et n'apporte aucune invitation valide de cette liste |
| `allow-full` | l'invitation est bonne mais sa liste compte déjà 500 personnes |
| `rate-limited` | l'invitation est bonne, mais cette adresse a créé 20 personnes cette minute (réessayer dans une minute) ; aussi après trop d'invitations fausses, comptées comme des codes faux |
| `people-full` | l'invitation est bonne, mais le registre des personnes est à son plafond (20000 personnes, inscrites comprises) ; son propriétaire fait de la place dans la console (Personnes). En dessous, un join sur invitation reçoit toujours une personne, et n'efface jamais un enregistrement gardé, inscrit, annoté ou banni |
| `banned` | une expulsion écarte l'identifiant client, l'adresse, et la personne que le membre expulsé avait prouvée : un nouvel identifiant client avec le même `idToken` reste dehors, comme toute autre place que cette personne a prouvée (une expulsion les termine toutes, connectées ou non, avec leurs jetons de reprise). En plus de `detail`, la trame et la réponse de `/v1/join` portent (0.7.1) `until` (ms epoch), `leftMs` (ce qui reste, sans accorder d'horloge) et `byRole` (`host`, `admin`, `owner`, `server-admin` ou `moderator` ; absent s'il n'est pas noté), pour un client qui le dit dans la langue du joueur |

```json
{"v":1,"kind":"error","code":"not-listed","detail":"this session lets in listed people only; ask its host for an invite"}
```

Un join refusé après les portes (`banned`, `clientid-in-use`...) ne crée aucune personne et ne dépense aucune
invitation.

Les portes gardent aussi le contenu de la session, pas seulement ses sockets. Tant qu'une session est verrouillée ou
sur liste (ou le serveur), chaque lecture HTTP de son contenu répond à un appelant d'une autre machine avec le code du
join, en `403 {"ok":false,"error":"session-locked","detail":"..."}` : `GET /v1/poll`, `GET /v1/session/members`, et les
routes de la console par code (`/admin/api/session`, `export`, `git`, `activity`, `presence`, `mfiles`, `mfile`). Un
code d'avant le verrou n'ouvre plus rien. Lisent encore : un membre revenu dans sa place (`clientId` et `token` sur
`/v1/poll`, `x-eem-client` et `x-eem-token` à côté du code ailleurs), cette machine, la clé d'admin, et un compte qui
en a le droit. `POST /v1/join` répond alors sans `code`, sauf pour qui entrerait : un membre dans sa place (`clientId`,
`resumeToken`), une personne inscrite (`idToken`) qui n'est pas bannie, ou une invitation valide (`invite`). Un
`invite` ou un `idToken` qui n'ouvre rien y compte comme un code faux : un devineur reçoit `429 rate-limited` comme au
join.

Les lectures par socket suivent la même règle. `ui.query` (par socket, ou par `POST /v1/send`, où il ne demande pas de
place) répond à un appelant qui n'est pas membre de la session par `ui.result {ok:false, error}` avec le code du join,
pour les vues `status`, `git`, `activity` et `history` (`clients` était déjà réservée à l'hôte et aux admins). Cette
machine et un `adminToken` lisent encore, et un membre aussi : sur un socket par son appartenance, par `/v1/send` avec
`clientId` et `resumeToken` à côté de la requête. Tous les autres types qui lisent une session nommée demandent déjà
d'en être membre (`scoped`), et `session.list` ne donne que les lignes publiques.

#### Réglages de session

`locked` et `allowList` sont deux booléens des réglages de la session : dans `session.create` (`settings` ou au premier
niveau), dans `lobby.settings` (hôte ou admin de la session), dans `lobby.state.settings` et `session.state.session.settings`
(toujours présents, `false` par défaut), enregistrés avec la session. Un compte modérateur les active, jamais ne les
coupe.

```json
{"v":1,"kind":"lobby.settings","sessionId":"sess_x","settings":{"locked":true}}
```

#### Invitations

Une invitation est `eeml_` + 64 hexa, valable 7 jours et pour un join, faite pour une liste (celle d'une session,
ou celle du serveur). Le serveur n'en garde que l'empreinte. Un join qui l'apporte avec une identité entre, et cette
personne est inscrite sur la liste :

```json
{"v":1,"kind":"session.join","sessionId":"sess_x","clientId":"cli_9","name":"Bob","idToken":"","invite":"eeml_..."}
```

- `idToken` doit être présent : `""` crée une personne sur-le-champ, et le secret revient dans `identity.state` avant
  `session.state` (à garder : c'est désormais la personne inscrite) ; un secret déjà détenu est cette personne. Un join
  sans aucun `idToken` (un jeu antérieur à 0.7.0) reçoit `not-listed` et ne consomme pas l'invitation.
- L'invitation n'est consommée qu'une fois le join entré. Celle d'un autre, d'une autre liste, déjà consommée,
  retirée ou expirée : `not-listed`.
- Quand la liste du serveur et celle de la session sont actives, l'arrivant doit être sur les deux (une invitation
  ouvre une liste).

#### La liste de la session par la connexion

L'hôte et les admins de la session (les autres : `lobby-denied`). Chaque trame peut porter `reqId` (renvoyé).

| Client | Réponse du serveur |
|---|---|
| `{ kind: "allow.get", sessionId }` | `allow.state` |
| `{ kind: "allow.add", sessionId, clientId }` : un membre, par l'identité qu'il a prouvée | `allow.state`, ou `not-verified` (pas d'identité prouvée : envoyez une invitation), `unknown-client`, `allow-full` |
| `{ kind: "allow.remove", sessionId, personId }` | `allow.state`, ou `unknown-person` |
| `{ kind: "allow.invite", sessionId }` : une toutes les 2 s par membre, 50 valides au plus | `allow.invite { sessionId, invite, expiresAt }`, ou `rate-limited`, `allow-full` |
| `{ kind: "allow.revoke", sessionId }` : toutes les invitations valides | `allow.state` |

```json
{"v":1,"kind":"allow.state","sessionId":"sess_x","locked":false,"allowList":true,"people":[{"personId":"per_0123456789abcdef","name":"Ann","addedAt":1797000000000,"by":"Host"}],"invites":1}
```

`invites` compte les invitations valides ; le texte d'une invitation n'est montré qu'une fois, dans `allow.invite`. Le
jeu le partage en texte (le joueur le colle dans sa fenêtre de connexion). Le `name` est celui de la personne au moment
de l'ajout, pour la lecture seulement.

#### Avant la connexion : `POST /v1/join`

La réponse porte aussi `locked`, `allowList` (ceux de la session) et `serverLocked`, `serverAllowList`, pour qu'un
client dise « demandez une invitation » avant de se connecter. `/v1/info` porte `locked` et `allowList` du serveur.
Chaque ligne de session porte aussi `locked` et `allowList` de la session (`GET /v1/sessions`, `session.list`, la
vue d'ensemble de la console), aussi publics que `hasPassword` : une liste peut montrer le verrou avant tout essai.
Une session privée n'est toujours pas listée, et rejoindre par son identifiant depuis une autre machine répond
toujours `unknown-session`, verrouillée ou non.
`POST /v1/session` et un import comme nouvelle session (`POST /v1/session/import`, `session.import` `commit`
`mode: "new"`) sont refusés depuis une autre machine sans le jeton d'admin quand le serveur est verrouillé
(`server-locked`) ou sur liste (`not-listed` : aucune identité n'y voyage).

<a id="operations"></a>
<a id="opsubmit"></a>
<a id="how-does-a-client-submit-an-edit"></a>

## Comment un client envoie-t-il une modification ?

Il envoie `op.submit` avec `revision: 0`. Le serveur attribue la révision suivante, répond `op.ack` et diffuse
l'op.

```json
{
  "v": 1, "kind": "op.submit",
  "op": {
    "operationId": "op_<uuid>",
    "clientId": "cli_alice",
    "sessionId": "sess_abc",
    "revision": 0,
    "entityId": "ent_8f2e91ab",
    "baseRevision": 151,
    "type": "entity.transform",
    "payload": { "position": [123.4, 56.7, 0.1], "rotation": [0, 0, 90] },
    "timestamp": 1710000000000
  }
}
```

| Champ | Règle |
|---|---|
| `revision` | doit valoir 0 (`op-revision-must-be-0`) |
| `operationId`, `clientId`, `sessionId`, `type`, `entityId`, `timestamp` | obligatoires (`op-missing-*`) ; le serveur remplace `timestamp` par sa propre horloge (plus bas) |
| `baseRevision` | le `lastApplied` du client au moment où la modification a été captée, pour détecter les conflits |
| `batch` | facultatif, 1 à 64 caractères, sans caractère de contrôle (`op-bad-batch`) : regroupe toutes les ops d'une même action, pour annuler et rétablir |

Le serveur ne stocke que `operationId, clientId, sessionId, entityId, type, payload, timestamp, baseRevision, branch,
batch`.

Le `timestamp` stocké et diffusé est l'heure du serveur, en ms depuis 1970, au moment où il accepte l'op. Le jeu y
envoie le temps écoulé depuis le lancement d'Arma (`diag_tickTime` en ms, un float32 qui ne contient aucune date), et
les serveurs d'avant le gardaient tel quel : ces ops se lisaient comme 1970, « il y a 20 000 jours ». Les anciennes
dates ne sont pas réparées, car chaque ligne stockée entre dans la chaîne de hachage des répliques et rien n'indique
quand une telle op a été faite. Tout lecteur traite une date antérieure au 2001-01-01 (978307200000) comme inconnue :
pas de `at` dans les lignes d'activité et d'historique, `lastAt` à 0 ou null, pas de date dans une ligne du journal
des modifications.

<a id="what-does-the-broadcast-add"></a>

### Qu'ajoute la diffusion ?

L'émetteur reçoit `op.ack { operationId, revision }`. Toute la branche reçoit `op.broadcast` (même enveloppe,
`revision > 0`) avec :

- `by: { clientId, name, color }` ;
- `prev` : la révision précédente sur la même branche. Les révisions sont partagées par toutes les branches : un client applique une op quand `prev` est inférieure ou égale à son repère, et la met de côté sinon. Sans `prev`, il revient à `revision == lastApplied + 1` ;
- `synth: true` quand le serveur a produit l'op (fusion, retour arrière, restauration, remplacement de mission) sous le `clientId` du demandeur. Le demandeur l'applique comme tout le monde ; la détection des conflits l'ignore.

<a id="op-types"></a>
<a id="which-op-types-exist"></a>

### Quels types d'op existent ?

Neuf. Jusqu'ici, neuf ont suffi.

| `type` | `payload` | Notes |
|---|---|---|
| `entity.create` | `{ kind, class, position, rotation?, attrs?, group?, wpIndex?, mod? }` | `kind` vaut `Object`, `Group`, `Trigger`, `Waypoint`, `Marker`, `Logic`, `Layer` ou `Comment` ; `entityId` est un UUID neuf tiré par l'auteur |
| `entity.delete` | `{}` ou une courte liste (16 clés ou éléments au plus, imbrication 4) | idempotent |
| `entity.transform` | `{ position?, rotation?, scale?, wpIndex? }` | n'importe quel sous-ensemble |
| `entity.attribute` | `{ key, value }`, ou `{ key, remove: true }` | nom d'attribut 3DEN tel quel ; `remove` supprime la clé dans le repli, pour qu'un retour arrière soit exact |
| `entity.type` | `{ objectType?, logicType?, waypointType? }` | changement de camp ou de type, voir plus bas |
| `connection.add`, `connection.remove` | `{ connection, from, to }` | `connection` vaut `Sync`, `Group`, `TriggerOwner`, `WaypointActivation` ou `RandomStart` ; mise de côté tant qu'une extrémité est inconnue |
| `mission.attribute` | `{ section, key, value }` | toute section de `Cfg3DEN >> Mission` sauf `Preferences` ; le dernier qui écrit gagne, par `section.key` |
| `undo.inverse` | `{ undoes, inverseOf }` | annulation collaborative, voir [Synchro](sync.fr.md#collaborative-undo) |

??? info "Règles par type"
    - `entity.create` porte les `attrs` initiaux, pour qu'une application distante tienne en une étape `collect3DENHistory`. Il porte au plus 100 attributs `a.*`. Les autres suivent en ops `entity.attribute` d'une clé, dans le même lot ou le suivant ; annuler et rétablir les traitent comme partie de la création ([Synchro](sync.fr.md#collaborative-undo), AGENTS.md 4.34).
    - `Group` : la classe est le camp sous forme de texte, position et rotation nulles. L'appartenance est une connexion `Group` (unité ou point de passage vers groupe).
    - `Waypoint` : la classe est le type de point de passage.
    - `Marker` et `Trigger` : la rotation vaut `[0,0,direction]`. Un client envoie `[0,0,0]` quand il ne peut pas lire la direction.
    - `Layer` et `Comment` ont la classe `""`. Ils sont laissés hors de l'empreinte de convergence.
    - `entity.type` : `waypointType` se replie dans la classe du point de passage. Un `objectType` non vide (pas sur un point de passage) ou un `logicType` (sur une Logic) remplace aussi la `class` repliée. Le changement d'icône d'un marqueur est un `objectType`.
    - La `value` de `mission.attribute` est un scalaire ou un tableau de données simples, imbriqué sur 7 niveaux au plus, 6000 valeurs au plus.
    - `mod` (64 caractères imprimables au plus) est le `configSourceMod` de la classe, `''` pour le jeu de base. Le serveur le relaie et le stocke, et ne s'y fie pour rien d'autre. Un client qui n'a pas la classe met l'entité de côté ; les ops suivantes pour cet UUID s'appliquent à la fiche mise de côté.

<a id="attribute-namespaces"></a>
<a id="which-attribute-keys-can-an-entity-carry"></a>

### Quelles clés d'attribut une entité peut-elle porter ?

Les noms de base d'Eden tels quels, plus deux espaces de noms préfixés.

| Clé | Contenu | Limites |
|---|---|---|
| `name`, `description`, `init`, ... | les attributs de base d'Eden | |
| `x.<name>` | les attributs d'Eden au-delà de la base (`x.groupID`, `x.text`, `x.size2`, ...) | clé `^x\.[A-Za-z0-9_]{1,48}$` ; booléen, nombre fini inférieur à 1e9, chaîne de 20000 au plus (élément de liste de 200 au plus), ou liste plate de 8 de ceux-là au plus |
| `a.<name>` | tout autre attribut d'Eden, de base ou de mod (`a.unitLoadout`, `a.ammoBox`, réglages de module) | clé `^a\.[A-Za-z0-9_]{1,64}$` ; booléen, nombre fini inférieur à 1e12, chaîne de 20000 au plus, ou tableaux imbriqués sur 7 niveaux au plus avec 6000 valeurs au plus |

- `a._layer` est le nom du calque de l'entité.
- `x.leader` sur un groupe est l'UUID de son chef. Un destinataire réessaie pendant 60 s au plus, jusqu'à ce que l'unité soit membre du groupe.
- `x.crew` sur une unité est sa place : `[vehicleUuid, role, cargoIndex, turretPath]`, `role` parmi `driver`, `commander`, `gunner`, `turret`, `cargo`. `["", "", -1, ""]` veut dire hors véhicule.
- Un client lit au plus 300 attributs `a.*` par classe (`fn_attrSpec`), ceux du moteur (`unitLoadout`, `ammoBox`, pylônes) d'abord.
- Le client refuse `a.order` sur un point de passage (`fn_genWrite`). L'ordre de la route voyage en `wpIndex`.
- Ni `x.*` ni `a.*` n'entrent dans l'empreinte de convergence.

<a id="code-gate"></a>
<a id="which-attributes-count-as-code-and-when-are-they-refused"></a>

### Quels attributs comptent comme du code, et quand sont-ils refusés ?

Le SQF s'exécute sur chaque machine qui prévisualise la mission : l'hôte décide avec le réglage de session
`allowInit`. Partager une ligne d'init et exécuter du code sur le PC de quelqu'un, c'est la même chose.

| Règle | Valeur |
|---|---|
| qui le règle | l'hôte seul, via `session.create` ou `lobby.settings`. Un admin reçoit `lobby-denied` (`allowInit is host only`), comme pour `strictLocks` et `compatCode` |
| défaut du serveur | actif pour une session privée, inactif pour une publique, inactif pour une importée |
| défauts de l'hôte | la fenêtre de premier démarrage de l'hôte peut envoyer les siens (`fn_setupHostCode`) |

Une clé à valeur non vide est du code quand son nom (privé d'un préfixe `x.` ou `a.`) contient un mot de code :

1. Le nom est découpé en mots : tout caractère qui n'est pas une lettre ASCII (`_`, `.`, un chiffre) sépare, de même
   qu'un passage minuscule-majuscule (`unitInit` : `unit`, `init` ; `ENHOnLoad` : `enh`, `on`, `load`). Les mots se
   comparent en minuscules.
2. Un mot de code est `init`, `condition`, `statement`, `statements`, `script`, `scripts`, `expression` ou `code`, ou
   un mot qui commence par `onplace`, `oncreate`, `onload`, `ontimer`, `oneach`, `onactivation` ou `ondeactivation`
   (`onloadingscreen`, `oneachframe`).
3. Le mot `on` collé au mot suivant compte pareil : `on_load`, `on.load` et `On Load` donnent `onload`.

Ainsi `a.onLoad`, `a.my_onLoad2`, `x.onCreate`, `init2` et `a.ENHOnLoad` sont du code, et `a.online`, `a.ontology`,
`a.loadOn`, `a.onUnload` et `timeout` n'en sont pas. Les textes d'écran de chargement d'origine `onLoadMission`,
`onLoadName` et `onLoadIntro` ne sont du texte simple que comme attribut de mission de la section `Scenario` ou comme
ligne de `mission.sqm` ; comme attribut d'entité, ils sont du code comme tout autre `onLoad*`.
`tests/fixtures/code_keys.json` liste les cas, et `server-rs` les vérifie tous (`code_keys_match_fixture`).

Quelques attributs de modules CBA que CBA compile en SQF comptent aussi, de même que les attributs de gestionnaires
d'événements de 3den Enhanced (`ENH_EventHandlers_*`, `ENH_MissionEventHandlers_*` : des éditeurs de code sans mot
de code dans le nom) et toute valeur contenant un lien de journal `<execute`. Les clients appliquent la même règle (`fn_isCodeKey`, avec la liste de mots envoyée par le
serveur).

Tant que `allowInit` est inactif :

- une op qui porte du code est refusée avec `op.rejected { code: "code-disabled" }` ;
- le code déjà dans le journal (d'avant) n'est pas livré. Les attributs de code et les valeurs de mission sont retirés des états, des diffs et de leurs lignes de texte, et le fil d'activité affiche `(code)` à la place d'une valeur de code. Cela vaut pour toute connexion de membre : le websocket, le repli HTTP (`/v1/send`, `/v1/poll`) et les actions d'un membre par l'API admin avec son propre jeton ;
- une restauration, une fusion ou un retour arrière ne réécrit pas l'ancien code : les ops que le serveur reconstruit entrent sans lui ;
- une op d'attribut qui pose du code arrive chez les membres comme une suppression avec `codeWithheld: true`. Les empreintes utilisent cette vue : tout le monde converge quand même ;
- les lectures qui livreraient du code stocké répondent `code-withheld` : pages de réplique et objets contenant du code, `session.export` de données contenant du code, et les routes d'export et de fichiers de mission atteintes avec un code d'accès ou le jeton d'un membre (`GET /v1/session/{id}/export` répond 403 `code-withheld`).

Le jeton d'admin lit les données telles qu'elles sont stockées. Dans tous les cas le journal garde les données ;
réactiver `allowInit` les livre de nouveau, sauf là où une restauration, une fusion ou un retour arrière faits code coupé les ont remplacées (ces ops ont été écrites sans lui).
La réponse à une telle restauration, fusion ou retour arrière (`snapshot.restored`, `branch.merged`, `revert.done`)
porte alors `codeWithheld: n`, le nombre d'ops reconstruites entrées sans leur code, pour que la personne qui l'a
lancée le sache ; le champ est absent quand rien n'a été retiré.

<a id="mod-compatibility"></a>
<a id="how-does-mod-compatibility-data-travel"></a>

### Comment voyagent les données de compatibilité des mods ?

En ops `mission.attribute` ordinaires dans la section `"EEMCompat"` (0.7). Instantanés, arrivées tardives, branches
et fusions les portent sans nouveau message. Le format des fiches et les ponts sont dans
[Compatibilité des mods](mod-compat.fr.md).

- Clés : `"<base>|h"`, l'en-tête `[1, hash, chunkCount, length, [chunkHash, ...]]`, et `"<base>|<i>"`, le morceau `i` : une chaîne de 18000 caractères au plus, 60 morceaux au plus. Un morceau vidé vaut `""`.
- `<base>` est l'addon cible en minuscules, `_` écrit `-` : le contrôle des mots de code du serveur découpe les noms aux `_`.
- Le serveur n'applique aucune règle particulière à cette section. Un client antérieur à la 0.7 la refuse (ce n'est pas une classe de `Cfg3DEN >> Mission`) et la laisse intacte dans l'état de la session.

Le réglage de session `compatCode` choisit quelles fonctions de mod les fiches d'un client peuvent appeler :

- `"off"`, `"reviewed"` ou `"all"` ; `"reviewed"` par défaut. Toute autre valeur est ignorée.
- Hôte seulement : un `lobby.settings` venant de quelqu'un d'autre reçoit `error { code: "lobby-denied" }` et la valeur est jetée.
- Accepté dans `session.create`, enregistré, envoyé dans `session.state.session.settings` et `lobby.state.settings`. Le serveur ne fait que le stocker et le relayer.
- Un serveur antérieur à la 0.7 jette le champ ; les clients prennent alors `"reviewed"`.

<a id="waypoint-route-order"></a>
<a id="how-is-waypoint-order-kept-the-same-everywhere"></a>

### Comment l'ordre des points de passage reste-t-il le même partout ?

Le serveur remplace `wpIndex` par le vrai rang du point avant de stocker l'op. Chaque client, l'arrivant tardif et
`sync.full` voient le même rang.

- `wpIndex` (entier 0..9999, sinon `op-bad-payload`) sur la création d'un `Waypoint` est la position dans la route de `payload.group` que l'auteur voyait. Absent ou au-delà de la fin veut dire « à la fin ».
- Le serveur replie les points de passage du groupe pour une création de point, ou un `entity.transform` portant `wpIndex`, y compris dans `undo.inverse`.
- Le calcul est sauté sur un journal de plus de 50000 ops, une branche inconnue ou un point de passage inconnu.
- Une réorganisation est un `entity.transform { wpIndex }`. Une suppression referme le trou.
- L'ordre de la route n'entre pas dans l'empreinte de convergence.

<a id="undo-of-a-delete"></a>
<a id="what-does-the-undo-of-a-delete-carry"></a>

### Que porte l'annulation d'une suppression ?

Le `entity.create` inverse peut porter `group`, `wpIndex` et les attributs `a.*` que l'entité avait. Mêmes clés et
mêmes bornes qu'une création normale.

<a id="validation-and-limits"></a>
<a id="what-limits-does-the-server-enforce"></a>

### Quelles limites le serveur impose-t-il ?

| Limite | Valeur | Erreur |
|---|---|---|
| Message WebSocket (messages fragmentés réassemblés) | 1 Mio | fermeture `1009` |
| Corps HTTP | 256 Kio | `413` |
| Une op (texte JSON, `MAX_OP_JSON`) | 96 Kio | `op-too-large` |
| Messages par connexion | 200/s, rafale de 1500 | `rate-limited`, puis fermeture |
| Demandes lourdes par membre (0.7.1 : `diff.get`, `snapshot.diff`, `sync.verify`, `snapshot.request`, `snapshot.create`, `snapshot.restore`, `session.revert`, `branch.create`, `branch.switch`, `branch.merge`, `commit.diff`) | 2 s de travail du serveur, 4 s pour `snapshot.request`, rendues à 0,2 s par seconde ; les 8 premières ont toujours une réponse | `error { code: "rate-limited" }`, le détail commence par le type de la demande ; redemander quelques secondes plus tard |
| Octets par connexion (0.7.0 ; les envois ne comptent pas) | 1 Mio/s, rafale de 16 Mio (`EEM_BYTES_PER_SEC_KB`, `EEM_BYTES_BURST_MB`) | une op : `op.rejected { code: "rate-limited" }` ; le reste : `error { code: "rate-limited" }` ; une connexion qui insiste est fermée (`1008`) |
| Historique gardé par session (0.7.0) | 64 Mio d'ops, et 200000 ops au plus (`EEM_MAX_SESSION_MB`) | `storage-full` à chaque écriture (une op : `op.rejected { code: "storage-full" }`) |
| Sessions par serveur | 1000 (`--max-sessions`, `EEM_MAX_SESSIONS`) | `server-full` |
| Taille des projets du dossier de données (0.7.0) | aucune (`maxDataMb`, `--max-data-mb`, `EEM_MAX_DATA_MB`) | `storage-full` pour une nouvelle session (`session.create`, un join qui créerait, `POST /v1/session` avec 507, un import d'archive) et pour toute écriture dans une session existante (une op : `op.rejected { code: "storage-full" }` ; commits, versions, branches, fusions, restaurations, retours en arrière, remplacement de mission, pushes de projet, objets et fichiers de mission : `error { code: "storage-full" }`). Lectures, joins et présence continuent |
| Un import d'archive (0.7.0) | 32 Mio, 200000 ops, au plus environ 8 millions de valeurs JSON et 100000 clés dans un objet ; lu avant le verrou du serveur, une seule fois | `too-large`, `bad-json` |
| Branches par session | 64 | `too-many-branches` |
| Branches personnelles par membre | 4 | |
| Membres par session | 128 par défaut sur le serveur, plafond 256 ; 16 par défaut pour une session | `session-full` |
| Instantanés pris par le serveur lui-même | 10 par session, le plus ancien jeté | |
| Plage de `sync.request` | 200 ops | `resync.required` |
| Id (`operationId`, `clientId`, `sessionId`, `type`, `entityId`) | 64 caractères | `op-too-long-<field>` |
| Clés d'attribut (`attrs`, `entity.attribute`, `mission.attribute`) | 128 caractères | `op-bad-attrs` |
| Noms de connexion | 128 caractères | `op-bad-payload` |
| Attributs par création | 160 | `op-bad-attrs` |
| Imbrication de la charge utile | 12 | `op-bad-payload` |

- Positions et rotations sont 3 nombres finis (`op-bad-position`, `op-bad-rotation`). Un inverse invalide donne `op-bad-inverse`.
- `undo.inverse` enveloppe exactement une op qui n'est pas un `undo.inverse`, sur le même `entityId`. Il exige `undo` et `edit` et ne peut inverser qu'une op de l'appelant (`op-denied`).
- `__proto__`, `constructor` et `prototype` sont refusés comme id et comme clés.
- Un `entityId` qui nomme un membre du prototype d'objet JavaScript (`toString`, `hasOwnProperty`, `valueOf`, ...) est refusé avec `op-bad-entityId`, pour que les deux serveurs refusent les mêmes ops.
- Le serveur envoie un ping toutes les 30 s et coupe une connexion silencieuse depuis 75 s.
- Les requêtes de navigateur avec un `Origin` étranger sont refusées (`403`, montée en WebSocket comprise).

Une op refusée revient dans l'une de deux trames :

- `error { code }` pour une op mal formée (les codes de validation ci-dessous) et `op-denied` ;
- `op.rejected { code }` pour une op valide refusée par une règle : `detached`, `code-disabled`, `entity-locked`, `branch-readonly`, `storage-full`, `rate-limited` (le débit en octets), ou `moving` et `moved` pendant qu'un projet change d'hôte.

Un `operationId` que le serveur détient déjà n'est pas appliqué deux fois : la réponse est `op.ack { operationId, revision, duplicate: true }`.

??? info "Codes de validation d'`op.submit`"
    `op-not-an-object`, `op-missing-<field>`, `op-too-long-<field>`, `op-bad-entityId`, `op-unknown-type`,
    `op-revision-must-be-0`, `op-bad-payload`, `op-bad-baseRevision` (pas un entier positif ou nul), `op-bad-branch`,
    `op-bad-batch`, `op-bad-position`, `op-bad-rotation`, `op-bad-attrs`, `op-bad-inverse`, `op-too-large`,
    `op-denied`.

<a id="sync-and-snapshots"></a>
<a id="how-does-a-client-catch-up-check-save-or-restore"></a>

## Comment un client rattrape-t-il, vérifie-t-il, enregistre-t-il ou restaure-t-il ?

Avec les types `sync.*` et `snapshot.*`. Le comportement (quand un client se répare, ce qu'est une version) est dans
[Synchro](sync.fr.md#snapshots) ; le format est ici.

| Client | Réponse du serveur |
|---|---|
| `sync.request { since }` | `op.broadcast` pour `(since, head]`, ou `resync.required` au-delà de 200 ops |
| `snapshot.request` | `snapshot.state` |
| `snapshot.create { label? }` | `snapshot.saved { revision, label, digest, at }` à tout le monde |
| `snapshot.list` | `snapshot.list { head, snapshots: [{ id, revision, createdAt, at, label, digest, by, byName }] }` ; sur un serveur de projets aussi `branch, commits, commitsMore, checkpoints` |
| `snapshot.diff { id or revision }` | `snapshot.diffState { diff, counts, lines[], identical }`, en lecture seule |
| `snapshot.restore { id or revision, mode?, confirm? }` | voir [Que fait une restauration ?](#what-does-a-restore-do) |
| `sync.verify { revision, digest, attrs? }` | `sync.ok { revision }` ou `sync.mismatch { revision, expected }` |
| `sync.digests { revision?, offset?, limit?, attrs? }` | `sync.digests.page { revision, offset, total, entries: [{ id, d }], done, links, linksTotal }` |
| `sync.digests { part: "links", revision?, offset?, limit? }` | `sync.digests.page { revision, part: "links", offset, total, links, entries: [[type, from, to]], done }` |
| `sync.entities { revision?, ids }` | `sync.entities.page { revision, entities, absent }` ; depuis la 0.7.1 une entité porte aussi `group`, `wpIndex`, `mod` et `scale` quand elle les a (un point de passage ne peut pas être créé sans son `group`) |
| `sync.full` | `sync.full.state { revision, branch, state: { entities, connections, mission } }` |

- `snapshot.state.revision` est la révision du contenu. Appliquez-le, puis la suite en `op.broadcast`.
- `restore: true` sur un `snapshot.state` (un retour en arrière pour le seul demandeur, `mode: "local"`) garde `revision` à la tête.
- `at` vaut `"YYYY-MM-DD HH:MM"` en UTC : un client de jeu lit les nombres comme des flottants 32 bits et ne peut pas afficher `createdAt`.

<a id="what-does-a-restore-do"></a>

### Que fait une restauration ?

Elle enregistre la tête comme instantané `pre-restore`, puis ajoute et diffuse les ops qui transforment la tête en
l'instantané. Tout le monde reçoit ensuite `snapshot.restored { applied, verified }`.

- Permise à l'hôte, à un admin, ou à un éditeur tant que `restore` est actif (par défaut depuis la 0.7.1). Un refus est `op-denied` avec `permission: "restore"`.
- Les ops arrivent dans l'ordre d'Eden (0.7.1) : suppressions, état des mods passés par un pont (un terrain avant ce qui est posé dessus), groupes, unités et objets, liens, points de passage, puis les autres valeurs de mission. Une valeur de mission absente de la version est un `mission.attribute` sans `value` : celui qui la reçoit l'efface, l'état d'un mod passé par un pont compris.
- Une cible sans entité vivante, ou avec moins de la moitié des entités vivantes de la tête, est refusée sauf si la demande porte `confirm: true` : `error { code: "restore-shrinks", current, target, snapshotId, revision, mode }`.
- Le panneau demande alors à la personne et renvoie la même demande avec `confirm: true` (`fn_restoreConfirm`).

<a id="when-does-the-server-save-a-version-by-itself"></a>

### Quand le serveur enregistre-t-il une version de lui-même ?

Toutes les 100 ops acceptées et toutes les 5 minutes, il tente un instantané automatique (`label: "auto"`). Il le
saute tant que la ligne principale n'a aucune entité vivante, quand l'empreinte égale le dernier instantané, ou
moins de 120 s après le précédent.

- Il garde au plus 10 instantanés pris par lui-même (`auto`, `pre-restore`, `pre-replace...`, `test-autosave`, `test-start`), le plus ancien jeté d'abord.
- Une version enregistrée par quelqu'un (`snapshot.create`, la route d'admin) n'est jamais jetée. Un libellé vide est enregistré comme `manual`.
- L'enregistrement minuté de l'hôte depuis le panneau utilise le libellé `auto-save`, gardé comme une version nommée.

<a id="what-does-a-projects-server-add-to-snapshotlist"></a>

### Qu'ajoute un serveur de projets à `snapshot.list` ?

Quatre champs à côté des anciennes lignes (0.7). Un client qui ne les connaît pas les ignore.

| Champ | Contenu |
|---|---|
| `branch` | la branche de l'appelant |
| `commits` | les commits atteignables depuis la tête de cette branche, du plus récent au plus ancien, 50 au plus, lignes comme dans `commit.list.state` |
| `commitsMore` | vrai quand il en existe de plus anciens ; `commit.list` les pagine |
| `checkpoints` | les points de contrôle de cette branche, du plus ancien au plus récent, lignes comme dans `checkpoint.list.state` (`at` en millisecondes) |

`snapshot.restore` et `snapshot.diff` acceptent aussi un id de commit ou de point de contrôle.

<a id="how-often-may-a-client-run-a-heal"></a>

### À quel rythme un client peut-il se réparer ?

| Type | Limite |
|---|---|
| `sync.digests` | `limit` vaut 200 par défaut, 500 au plus ; un parcours depuis l'offset 0 par client toutes les 5 s (`heal-rate-limited`) ; une `revision` au-delà de la tête reçoit `resync.required` |
| `sync.digests` avec `part: "links"` | même `limit` ; un parcours depuis l'offset 0 par client et par seconde (`heal-rate-limited`), à part du parcours des entités |
| `sync.entities` | 50 id au plus, le reste est ignoré |
| `sync.full` | au moins 2 s entre deux demandes (`resync-rate-limited`) |

<a id="convergence-digest"></a>
<a id="convergence-digest-how-do-both-sides-compare-state"></a>

### Empreinte de convergence : comment les deux côtés comparent-ils l'état ?

Les deux replient l'état vers la même chaîne canonique et comparent des empreintes DJB2 en hexadécimal. L'essentiel
du travail : faire écrire le même texte à un flottant SQF et à un flottant du serveur.

- Les clients écrivent positions et rotations avec exactement 3 décimales (`fn_vecToJson`, `fn_fixed3`), si bien que les deux côtés tiennent le même float32. `tests/digest_canon.test.ts` vérifie 20000 valeurs jusqu'à 100 km.
- Exclus : `init` (un pair dont le partage de code est coupé le refuse), `x.*`, `a.*`, les attributs de mission, l'ordre des routes, les places dans les véhicules, les calques et les commentaires.
- Partage de code coupé, les empreintes utilisent la vue que reçoivent réellement les membres (code retenu).
- Une différence avertit et lance une réparation. Elle n'efface jamais une mission en cours.

??? info "Forme canonique, champ par champ"
    | Champ | Serveur (`snapshots.rs`, `entity_line`) | Client Eden (`fn_healLine`, `fn_stateDigest`) |
    |---|---|---|
    | ordre | entités vivantes triées par UUID, jointes par `;`, puis `#`, puis les connexions | pareil |
    | `id`, `kind` | tels que repliés | UUID, type de l'index de catégorie |
    | `class` | classe effective après `entity.type` ; la classe d'un point de passage est son `waypointType` | `itemClass` relue dans Eden |
    | `posMilli`, `rotMilli` | millièmes entiers joints par `,` : la valeur en flottant 32 bits écrite avec 3 décimales, signe gardé, point retiré, zéros de tête retirés, `-0` écrit `0` | le même texte via `x toFixed 3` (`fn_milliStr`) |
    | attributs | `k=` + le JSON de la valeur, clés triées ; `init`, `x.*`, `a.*` exclus ; seulement les clés de `attrs` quand elles sont données | `name` et `description` quand ils ne valent pas `[]`, `k=` + `fn_digestJson` |
    | connexions | <code>type&#124;from&#124;to</code>, triées, sans révision ; seulement les liens dont les deux bouts sont vivants | pareil (`fn_connKey`, `fn_connHeld`) |
    | hachage | DJB2-32, hex8 en minuscules, sur les unités de code UTF-16 | `fn_djb2hex`, sur `toArray` |

<a id="link-heal"></a>

### Comment une réparation trouve-t-elle un lien qui diffère ?

L'empreinte globale se termine par les connexions (`#type|from|to;...`) ; les pages par entité n'en portaient aucune.
Deux éditeurs qui ne différaient que par un lien échouaient à `sync.verify` pendant que la réparation trouvait 0
entité divergente. Un serveur qui annonce `linkDigests` dans `features` (`session.state`, `session.created`,
`/health`) ajoute deux champs à chaque page d'entités :

- `links` : le DJB2 hex8 des lignes de connexion, triées et jointes par `;`, c'est-à-dire la chaîne canonique après `#` ;
- `linksTotal` : le nombre de connexions.

Un client dont le `links` diffère demande `sync.digests` avec `part: "links"` à la même révision. Les pages listent
chaque connexion sous la forme `[type, from, to]`, dans l'ordre de l'empreinte. Le client ajoute celles qui lui
manquent et retire celles que le serveur ne liste pas. Les parties sont le texte même de la ligne : `type|from|to`,
avec `undefined` pour une partie absente.

<a id="presence-locks-live-edits-pings"></a>
<a id="which-messages-are-live-only"></a>

## Quels messages ne vivent qu'en direct ?

Présence, verrous, déplacements en direct et pings. Rien de tout cela n'est stocké : ils disent qui fait quoi en ce
moment, et disparaissent quand la personne part.

<a id="presenceupdate"></a>
<a id="how-does-presence-travel"></a>

### Comment voyage la présence ?

Le client envoie `presence.update` 4 Hz au plus, quand quelque chose change, et aussitôt lors d'un changement de
sélection. Un champ absent garde sa dernière valeur.

```json
{ "v": 1, "kind": "presence.update", "camera": [[0,0,0],[0,1,0]],
  "selection": ["ent_8f2e91ab"], "editing": "ent_8f2e91ab",
  "color": "#a1b2c3", "name": "Alice" }
```

| Champ | Règle |
|---|---|
| `selection` | 64 id au plus |
| `color` | `#rrggbb`, `#rrggbbaa` ou un ancien `[r,g,b]` entre 0 et 1 ; toute autre valeur garde la couleur précédente |
| `name` | caractères de contrôle retirés, espaces réduites, 32 caractères au plus ; un changement de nom est diffusé aussitôt et enregistré |

- Le serveur relaie `presence.state { clients: [{ clientId, name, color, camera, selection, editing, role, branch }], seq? }`, limité à 2 Hz, avec un battement toutes les 1,5 s.
- Avec `caps: ["presence-delta"]`, un client reçoit `presence.delta { seq, base, clients, gone, branch?, sessionId? }`. Il l'applique quand sa table est à `base` : insère ou met à jour `clients`, retire `gone`, passe à `seq`.
- Un `presence.state` complet est envoyé quand la chaîne a pu se rompre, et toutes les 20 diffusions.

<a id="locks"></a>
<a id="how-do-locks-work"></a>

### Comment fonctionnent les verrous ?

Ils sont indicatifs. Une op sur une entité verrouillée par quelqu'un d'autre est appliquée, et son auteur reçoit
`lock.warning { entityId, holder, holderName, color }`.

- `lock.request` (exige `lock`) et `lock.release { entityId }` répondent `lock.state` à la session quand la table change.
- Une demande sur une entité tenue par quelqu'un d'autre reçoit `lock.denied { entityId, holder }`.
- 64 verrous au plus par client. Un verrou expire 30 s après la dernière nouvelle de son détenteur.
- Avec `strictLocks: true` (hôte seulement), l'op est refusée : `op.rejected { code: "entity-locked", holder, holderName }`.
- Un verrou tenu sur une autre branche n'avertit ni ne refuse.

Le serveur pose aussi des verrous souples :

1. La première modification `entity.*` acceptée d'un membre sur une entité libre de main pose un verrou souple.
2. Chaque modification suivante le rafraîchit.
3. Il est relâché après 15 s d'inactivité, sur `lock.release` ou à la déconnexion. `lock.release` avec un `entityId` vide relâche tous les verrous de l'appelant.
4. Un `lock.request` explicite du détenteur l'épingle (`soft: false`). Les entrées portent `name`, `color`, `soft`.

<a id="conflict-notice"></a>
<a id="how-does-an-author-learn-their-edit-was-overridden"></a>

### Comment un auteur apprend-il que sa modification a été écrasée ?

`op.ack` porte `conflict: <withRevision>` quand l'op est arrivée derrière une op concurrente. L'auteur de l'op
écrasée reçoit `op.overridden { entityId, type, yourOperationId, yourRevision, by, byName, byColor, revision,
newType }`, une fois au plus par entité toutes les 1,5 s.

<a id="liveupdate"></a>
<a id="how-does-a-drag-show-live"></a>

### Comment un déplacement s'affiche-t-il en direct ?

Pendant qu'un utilisateur déplace, tourne ou redimensionne, le client envoie 10 Hz au plus `live.update { sessionId,
items: [{ entityId, pos, rot }], phase: "drag" | "end" }` (32 éléments au plus). Le vrai `entity.transform` suit
sous forme d'op.

- Relayé aux autres membres de la branche de l'expéditeur en `live.state { sessionId, clientId, name, color, items, phase, branch }`. Rien n'est stocké.
- Il faut être membre (`not-joined`) et avoir le droit `edit` (`op-denied`).
- Phase inconnue : `live-bad-phase`. `drag` vide : `live-bad-payload`. Valeurs finies, 100000 au plus en valeur absolue.
- Les trames `drag` à moins d'environ 100 ms d'écart sont jetées ; `end` ne l'est jamais.

<a id="pingadd"></a>
<a id="how-does-a-ping-travel"></a>

### Comment voyage un ping ?

`ping.add { sessionId, pos: [x,y,z], pingKind?: "attention" | "here" | "danger" | "go" | "question" }`, relayé à
tous les membres de la branche de l'expéditeur, expéditeur compris.

- Relais : `ping.state { sessionId, clientId, name, color, pos, pingKind, ttl: 8000, branch }`. Rien n'est stocké.
- Erreurs : `ping-bad-pos`, `ping-bad-kind`, `ping-rate-limited` (plus d'un par seconde), `ping-too-many` (plus de 5 en 8 s).
- Un client garde au plus 5 pings par membre et 40 en tout.

<a id="prefs-offer"></a>

### Comment un membre partage-t-il ses préférences d'éditeur ?

Pour les serveurs qui annoncent `prefsOffer` dans `features`. `prefs.offer { sessionId, clientId, items: [[id,
value], ...] }` d'un membre de la session (un spectateur aussi : une préférence ne change la mission de personne, et
chaque destinataire choisit de la prendre ou non), relayé à tous les autres membres sur toutes les branches,
l'expéditeur exclu.

- Relais : `prefs.state { sessionId, clientId, name, items }`, les paires telles qu'elles ont passé le contrôle.
- `items` : 1 à 32 paires ; `id` correspond à `^[A-Za-z0-9]{1,32}$` ; `value` est un nombre fini ou un booléen. Tout
  le reste refuse l'offre entière avec `prefs-bad-payload`, comme un `clientId` qui n'est pas celui de l'expéditeur.
- `prefs-rate-limited` : plus d'une offre toutes les 10 s par membre.
- Un étranger à la session reçoit `unknown-session` (ou `not-joined` pour une session publique), comme pour tout
  message rattaché à une session.
- Rien n'est stocké : pas d'op, pas de version, pas d'annulation, rien sur disque, rien d'envoyé à qui rejoint plus
  tard.

<a id="unshared-changes-report"></a>
<a id="how-does-the-host-see-changes-a-member-held-back"></a>

### Comment l'hôte voit-il les modifications qu'un membre a retenues ?

Par `diag.unsynced` : les nombres par raison d'un membre, 20 raisons au plus ([Modifications non
partagées](sync.fr.md#changes-that-are-not-shared)). L'hôte et les admins reçoivent `diag.unsyncedState { members }` ;
les autres membres ne voient jamais les rapports.

- Un au plus toutes les 30 s (`diag-rate-limited`). Un rapport mal formé reçoit `bad-diag`.
- `GET /admin/api/unsynced?sessionId=S` renvoie le dernier rapport de chaque membre.

<a id="branches-diff-and-revert"></a>
<a id="which-messages-create-switch-and-merge-branches"></a>

## Quels messages créent, changent et fusionnent les branches ?

Les types `branch.*`, plus `diff.get` et `session.revert`. Le modèle est dans [Synchro](sync.fr.md#branches-and-merge).

| Client | Serveur |
|---|---|
| `diff.get { from, to }` | `diff.state { from, to, diff }` |
| `session.revert { to, clientId? }` | `revert.done { to, applied, branch, filesSkipped? }` et `op.broadcast` |
| `branch.create { name, label?, from?, personal? }` | `branch.state { branch, state, base, revision, seq, created }`, `branch.list` |
| `branch.list {}` | `branch.list { branches[], current }` |
| `branch.switch { name }` | `branch.state { branch, state, base, revision, seq, switched }` |
| `branch.delete { name }` | `branch.deleted`, `branch.list` à la session ; ses membres reviennent sur `main` |
| `branch.merge { from, into?, strategy?, resolve?, dryRun?, expect? }` | `branch.merged { from, into, strategy, applied, conflicts[], conflictsTotal, conflictedEntities[], report[], summary, revision, fileConflicts? }` et `op.broadcast`, ou `branch.mergeFailed` ; avec `dryRun`, `branch.mergePreview` |

- `branch.state` porte tout l'état replié de la branche, pas une suite d'ops. Avec `created: true` et sans `switched`, il ne déplace pas son auteur.
- Les anciens clients peuvent envoyer `branch.merge { name }` : `name` veut dire `from`.
- Les noms de branche respectent `^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$`. `main` est réservé.
- `branch.delete` est refusé pour `main` et pour une branche qui a des enfants. Seul l'auteur de la branche, un hôte ou un admin peut la supprimer.
- `personal: true` crée une branche où seuls son propriétaire, l'hôte et les admins peuvent écrire. Toute autre écriture reçoit `branch-readonly`.

<a id="merge-strategy-and-bulk-resolution"></a>
<a id="how-are-merge-conflicts-settled"></a>

### Comment les conflits de fusion sont-ils réglés ?

Pour chaque conflit, le côté vient de `resolve.byId`, puis de `resolve.byKind`, puis de `strategy`.

| `strategy` | Comportement |
|---|---|
| `ours` (par défaut) | garde la valeur de la cible et signale le conflit |
| `theirs` | prend la valeur de la source et signale le conflit |
| `fail` | ne change rien et répond `branch.mergeFailed` avec les conflits |

`resolve: { byId?: { <id>: side }, byKind?: { <kind>: side } }`, avec le côté `ours` ou `theirs`, règle de nombreux
conflits en une fusion (`server-rs/src/gitops.rs`, `merge_states`).

- Les clés de `byId` sont des UUID d'entité. La clé d'un attribut de mission est `mission:<section.key>`.
- Les clés de `byKind` sont `Object`, `Group`, `Waypoint`, `Trigger`, `Logic`, `Marker`, `Layer` et `mission`.
- 5000 clés au plus par table, chacune de 128 caractères au plus. Le reste est jeté (`clean_resolve`).
- Le panneau Eden envoie `strategy` pour « tout d'un coup » et `byKind` pour ses deux catégories (objets et mission). Il n'envoie pas de `byId`.

<a id="what-does-a-trial-merge-return-and-what-stops-a-merge"></a>

### Que renvoie une fusion à blanc, et qu'est-ce qui arrête une fusion ?

`dryRun: true` n'applique rien et répond `branch.mergePreview { from, into, baseRevision, targetRevision, strategy,
conflicts, conflictsTotal, conflictsTruncated, conflictedEntities, unresolved, counts, lines, diff, summary }`. Un
conflit non résolu garde la valeur de la cible dans le diff et les comptes de l'essai.

| Garde | Résultat |
|---|---|
| `expect` (les deux révisions vues par l'essai) ne correspond plus à l'une des branches | `merge-stale`, rien d'appliqué |
| plus de 20000 entités distinctes | `merge-too-large`, rien d'appliqué |
| plus de 3 s de travail | `merge-too-slow`, rien d'appliqué |
| plus de 500 conflits | 500 seulement sont listés ; `conflictsTotal` donne le nombre |
| plus de 2000 ops appliquées, ou 1 Mio d'ops (0.7.1) | les membres de la branche cible reçoivent `resync.required { reason: "merge" }` au lieu d'une trame par op. Depuis la 0.7.1, une grosse restauration, un retour en arrière ou un `mission.replace` font de même, avec `reason` à `restore`, `revert` ou `replace` ; le `snapshot.state` qui répond peut alors être la tête elle-même, avec le label `head` |

Sur un serveur à projets, la base de fusion est le meilleur commit commun. Sans commit commun, c'est le point de
départ dans la lignée des ops qui sert, signalé par `base: { kind: "fork", fork: { branch, revision } }`.

Une fusion de projet peut aussi répondre `upToDate` ou `fastForward`.

<a id="who-may-merge-and-which-errors-come-back"></a>

### Qui peut fusionner, et quelles erreurs reviennent ?

Vers `main` : l'hôte ou un admin seulement. Vers une autre branche : l'auteur de la cible (avec `edit`), un hôte ou
un admin.

- `from == into` donne `bad-merge`.
- Une branche fusionnée dans `main` est marquée `merged` ; la fusionner de nouveau répond `already-merged`.

??? info "Tous les codes d'erreur des branches"
    `bad-branch-name`, `branch-exists`, `unknown-branch`, `already-merged`, `cannot-delete-main`,
    `branch-has-children`, `branch-readonly`, `bad-merge`, `merge-stale`, `merge-too-large`, `merge-too-slow`,
    `op-bad-branch`, `bad-revision`, `resync-required`, `not-joined`, `role-denied`, `op-denied`,
    `too-many-branches`, `no-snapshot`.

<a id="what-changes-when-members-are-on-different-branches"></a>

### Qu'est-ce qui change quand les membres sont sur des branches différentes ?

`op.broadcast`, `live.state` et `ping.state` ne vont qu'aux membres de la même branche.

- `presence.state.clients[].branch` vient de la fiche du serveur, jamais de `presence.update`.
- Un membre qui change de branche en plein déplacement envoie un `live.state` `end` vide à son ancienne branche.

<a id="mission-replace"></a>
<a id="mission-replace-how-does-the-host-swap-the-whole-mission"></a>

## Remplacement de mission : comment l'hôte remplace-t-il toute la mission ?

Avec `mission.replace { sessionId, world?, name?, requiredMods?, terrain?, reqId? }` : la mission ouverte dans
l'Eden du demandeur devient celle de la session. Hôte ou admin seulement, y compris en étant détaché. `terrain` n'est
lu que sur `main` ([terrain](#terrain)).

1. Le serveur enregistre la tête de la branche du demandeur comme instantané au libellé `pre-replace: <name>`.
2. Il supprime chaque entité et chaque lien de cette branche par des ops produites par le serveur, diffusées à la branche sauf au demandeur. Les attributs de mission sont gardés.
3. Quand `world` diffère du terrain de la session (sur main seulement), la session déménage : `world`, `map` et `requiredMods` sont remplacés. Chaque membre dont le dernier `world` indiqué diffère est détaché avant l'envoi de la moindre op.
4. Le demandeur envoie la nouvelle mission sous forme d'ops `entity.create` ordinaires.

Tout le monde, membres détachés compris, reçoit `mission.replaced { sessionId, branch, head, world, worldChanged,
name, requiredMods, snapshotId, snapshotRevision, deleted, by, byName, reqId?, detached? }`.

- Sur un serveur de projets, un changement de terrain est permis sur toute branche : la référence de cette branche prend le nouveau terrain, et ses membres sur un autre terrain sont détachés ([spécification des projets](../PROJECTS.md), section 11).
- Erreurs : `op-denied`, `bad-world` (pas 1 à 48 caractères de `[A-Za-z0-9_-]`), `bad-branch` (changement de terrain hors de main, en dehors d'un projet), `rate-limited` (un par session toutes les 3 s), `resync-required`.
- `name` est coupé à 120 caractères.
- `reason: "import"` (0.7.1) est la même trame pour un autre événement : un fichier de session a [remplacé le contenu sur un autre terrain](#replace-world).

<a id="mission-files"></a>
<a id="mission-files-how-do-scripts-and-images-travel"></a>

## Fichiers de mission : comment voyagent scripts et images ?

En trames `mfile.*`, gérées par l'extension. Les règles de conflit et de sauvegarde sont dans
[Synchro](sync.fr.md#mission-files) ; le côté PC est dans [Extension](extension.fr.md#mission-files).

- `mission.sqm`, `*.sqm`, `*.bak` et `*.biedi` ne voyagent jamais : Eden réécrit `mission.sqm` à chaque enregistrement, et son contenu voyage déjà en ops.
- Les fichiers ne sont pas des ops : ni dans le journal d'ops, ni dans la pile d'annulation, ni dans l'empreinte, et `MAX_OP_JSON` ne s'applique pas.
- Le SQF ne voit que de courts résumés locaux `mfile.note`.

<a id="capability"></a>
<a id="how-does-a-client-say-it-handles-files"></a>

### Comment un client dit-il qu'il gère les fichiers ?

L'extension ajoute `"mfile"` à `caps` sur `session.join` et `session.create`. Seuls les pairs qui l'ont reçoivent les
trames `mfile.*`, qui ne sont jamais fragmentées. Un serveur qui gère les fichiers ajoute `"mfile"` à `features` dans
`session.state` et `session.created`.

<a id="paths"></a>
<a id="chemins"></a>
<a id="which-paths-and-extensions-are-accepted"></a>

### Quels chemins et quelles extensions sont acceptés ?

Un chemin POSIX relatif de 1 à 200 caractères et de 1 à 8 segments, avec une extension du tableau. Vecteurs
partagés : `tests/mfile_paths.json`.

- Chaque segment respecte `[A-Za-z0-9 _.-]+`, ne commence ni ne finit par `.` ou une espace, et n'est pas un nom de périphérique Windows (`CON`, `PRN`, `AUX`, `NUL`, `CONIN$`, `CONOUT$`, `CLOCK$`, `COM0`-`COM9`, `LPT0`-`LPT9`, et `COM`/`LPT` suivis de `¹`, `²` ou `³`), avec ou sans extension ni espaces finales.
- Les chemins se comparent sans tenir compte de la casse. Un chemin ne peut pas être à la fois un fichier et un dossier.
- Erreurs : `mfile-bad-path`, `mfile-excluded`, `mfile-bad-ext`.

| Groupe | Extensions | Condition |
|---|---|---|
| code | `.sqf .sqs .fsm .ext .hpp .h .cpp .inc .cfg .sqfc` | `allowInit` actif (`mfile-code-off`) |
| texte | `.xml .txt .csv .json .html` | toujours |
| média | `.paa .jpg .jpeg .png .ogg .wss .wav .rtm` | toujours |

Tout le reste est refusé, `.p3d` compris. Les fichiers de code et de texte (sauf `.sqfc`) se fusionnent ligne à
ligne ; le reste est binaire.

Un seul `.sqm` est accepté : `eem_reference/mission_reference.sqm`, le `mission.sqm` complet d'un membre dans un
dossier qu'Eden ne charge jamais. Tout autre `.sqm` reste `mfile-excluded`.

- C'est un fichier entier : un envoi avance toujours directement (le dernier qui écrit gagne, même avec un `baseSha` périmé), jamais de conflit ni de fichier frère.
- Dans une fusion de branches, le côté le plus récent gagne, et une suppression ne gagne jamais.
- Le plafond par fichier s'applique.
- C'est une mission entière, lignes d'init comprises. Avec `allowInit` coupé, elle compte comme du code dès qu'elle
  en contient : un `init`, une instruction de déclencheur ou de waypoint, une condition autre que `true`/`this`, un
  attribut personnalisé dont la propriété est du code, ou un lien `<execute`. Un fichier binarisé ne se lit pas et
  compte aussi comme du code. Une telle copie est refusée à l'envoi (`mfile.refused` `code-disabled`), pas
  téléchargée (`mfile-code-off`), sautée par une restauration, une fusion ou un retour arrière, et un envoi de
  réplique dont la table de fichiers en nomme une est refusé avec `code-disabled`.

<a id="limits"></a>
<a id="how-big-can-mission-files-get"></a>

### Quelle taille les fichiers de mission peuvent-ils atteindre ?

| Limite | Valeur | Erreur |
|---|---|---|
| Un fichier | 8 Mio | `mfile-too-large` |
| Fichiers vivants par branche | 512 | `mfile-too-many` |
| Contenu vivant par branche | 64 Mio | `mfile-quota` |
| Un morceau | 128 Kio d'octets bruts | |
| Versions gardées par chemin | les 20 dernières | |
| Stock de blobs par session, historique compris | 256 Mio | |

Seuls `host`, `admin` et un `editor` qui a `edit` peuvent écrire (`mfile-denied`).

<a id="frames"></a>
<a id="which-frames-move-a-file"></a>

### Quelles trames déplacent un fichier ?

| Client | Champs | Réponse |
|---|---|---|
| `mfile.mission` | `name, world` | `mfile.manifest` (qui peut annoncer : plus bas) |
| `mfile.put` | <code>path, sha256, size, baseSha, enc: "base64" &#124; "utf8", i, n, data</code> | `mfile.ack` par morceau, le dernier avec `done, rev, sha256, merged?, conflicted?` ; `mfile.changed` à la branche |
| `mfile.del` | `path, baseSha` | `mfile.ack { done, rev, deleted }`, `mfile.changed` |
| `mfile.get` | `path, sha256?, i` | `mfile.data { path, sha256, size, i, n, data }`, un morceau par demande |
| `mfile.resolve` | <code>path, choice: "ours" &#124; "theirs" &#124; "both"</code> | nouvelle version, `mfile.changed` |
| `mfile.list` | | `mfile.manifest` |

`mfile.mission` annonce le dossier de mission de la session :

- Hôte ou admin. `mfile-mission-locked` quand des fichiers vivants d'une autre mission existent. Réannoncer le nom verrouillé est accepté.
- Un éditeur ne peut annoncer que tant que rien n'est annoncé, et seulement `session.state.missionFile.name` sur le terrain de la session (sans tenir compte de la casse, sinon `mfile-not-session-name`).
- Un viewer reçoit `mfile-denied`.

Envois et manifeste :

- Un seul envoi en cours par connexion. Un nouveau `i: 0` le remplace ; 60 s sans morceau l'abandonnent.
- Le serveur recalcule le SHA-256 et refuse une différence (`mfile-bad-sha`).
- `mfile.refused { path, code, detail }` signale un refus.
- `mfile.manifest { sessionId, branch, mission, allowCode, limits, files }` est envoyé à l'arrivée, sur `mfile.list`, lors d'un changement de branche ou d'une fusion, lors d'une restauration ou d'un retour arrière qui a touché des fichiers, lors d'un changement de `allowInit`, et quand la mission est fixée.
- Une entrée vaut `{ path, sha256, size, rev, by, byName, at, code, mergeable, deleted?, conflicted?, conflictWith?, conflictOf? }`. `rev` est une révision de fichier propre à la session. Les 64 dernières suppressions sont listées.

<a id="conflicts"></a>
<a id="what-happens-when-two-people-change-the-same-file"></a>

### Que se passe-t-il quand deux personnes modifient le même fichier ?

Tout dépend de `baseSha`, la version que le client a synchronisée en dernier (`""` pour un nouveau fichier), envoyée
avec chaque `put`.

| Cas | Résultat |
|---|---|
| la version courante égale `baseSha` | avance directe |
| fichier fusionnable, fusion propre | fusion à trois voies ligne à ligne : une version avec les deux changements (`merged: true`) ; fins de ligne de la version du serveur gardées |
| fichier fusionnable, modifications qui se chevauchent | une version en conflit avec des marqueurs git, `conflicted: true, conflictWith: [a, b]` |
| fichier binaire, ou texte de plus de 1 Mio ou de 20000 lignes | la version courante reste ; celle qui arrive est rangée sous `<name>.conflict-<author>-<rev>.<ext>` (`conflictOf`) |
| suppression contre modification | la version modifiée est gardée, marquée en conflit |

Un fichier en conflit reste marqué jusqu'à l'arrivée d'une version sans marqueurs, ou l'envoi de `mfile.resolve` :

- `ours` : la version du serveur avant l'écriture en conflit ;
- `theirs` : celle qui arrive ;
- `both` : les deux côtés de chaque morceau.

Les deux côtés restent dans l'historique, et l'extension garde une sauvegarde locale.

<a id="branches-snapshots-revert"></a>
<a id="what-do-branches-versions-and-revert-do-to-files"></a>

### Que font branches, versions et retour arrière aux fichiers ?

Chaque branche a sa propre table de fichiers.

- `branch.create` la copie. `branch.switch` répond avec le manifeste de cette branche.
- `branch.merge` fusionne les fichiers avec la même fusion à trois voies (base = le point de départ) et signale `fileConflicts`.
- Un instantané enregistre la table de main. `snapshot.restore` ramène les fichiers de la branche de l'appelant.
- `session.revert { to }` ramène chaque fichier à sa dernière version antérieure ou égale à `to`. `filesSkipped` compte ceux qui ne sont plus dans l'historique.

<a id="folder-binding"></a>
<a id="which-folder-does-a-member-write-files-to"></a>

### Dans quel dossier un membre écrit-il les fichiers ?

Seulement dans son dossier lié, `<name>.<world>` avec un `mission.sqm`, et seulement quand ce dossier est la mission
de la session. Comment l'extension le trouve et le lie à partir de `getMissionPath ""` et des dossiers de profil :
[Extension](extension.fr.md#mission-files).

<a id="panel-queries-and-transport-details"></a>
<a id="reqid"></a>
<a id="how-does-a-client-match-a-reply-to-its-request"></a>

## Comment un client relie-t-il une réponse à sa demande ?

Avec `reqId` : tout message client peut en porter un, 32 caractères de `[A-Za-z0-9_-]` au plus. Chaque réponse
directe et chaque trame `error` produite en traitant ce message le reprend.

- Les trames diffusées ne le portent jamais.
- Une valeur invalide est jetée.
- `ui.query` utilise son propre `reqId` entier.

<a id="uiquery"></a>
<a id="how-does-the-panel-read-server-views"></a>

## Comment le panneau lit-il les vues du serveur ?

Avec `ui.query`. La réponse est `ui.result { reqId, ok: true, data }` ou `ui.result { reqId, ok: false, error }`.

```json
{ "v": 1, "kind": "ui.query", "reqId": 7, "view": "status",
  "params": { "sessionId": "sess_abc", "limit": 80 } }
```

| vue | `data` |
|---|---|
| `status` | `{ serverVersion, protocol, sessionId, revision, clients: [{ clientId, name, color, role, branch, connected }] }` |
| `sessions` | comme `GET /v1/sessions`, plus les sessions de celui qui demande (`params.creatorToken`, `params.adminToken` : voir [Qui voit une session dans la liste ?](#listing)) |
| `git` | comme `GET /admin/api/git` |
| `activity` | comme `GET /admin/api/activity` (`limit` de 1 à 500) |
| `history` | `{ sessionId, revision, branches, branch, total, window, authors, entries, entity }` |
| `clients` | `{ sessionId, clients: [{ clientId, name, role, connected, branch, sessionId }] }`, hôte ou admin seulement |

- Erreurs : `bad-request`, `bad-view`, `unknown-session`, `unknown-branch`, `forbidden`.
- Un non-membre ne peut interroger qu'une session publique sans mot de passe. Une session privée lui répond
  `unknown-session`, comme un identifiant qui n'existe pas (0.7.0).

<a id="activity"></a>

`GET /admin/api/activity` renvoie `entries` et `groups` : les entrées regroupées par auteur sur 2 s (« Alice a
déplacé 3 objets »).

??? info "La vue `history`"
    - Paramètres : `params.branch`, `params.limit` (50 par défaut, de 1 à 200) et `params.entityId`.
    - Les entrées valent `{ revision, seq, branch, clientId, author, color, type, kind, entityId, text, at, conflict? }`, la plus récente d'abord.
    - `kind` vaut `create|delete|move|edit|link|mission|undo|other`.
    - `entity` contient au plus 20 changements de `entityId`.
    - Le parcours du journal est plafonné à 50000 ops.

<a id="frag"></a>
<a id="frag-how-are-large-frames-split"></a>

## `frag` : comment les grandes trames sont-elles découpées ?

Un client avec `caps: ["frag"]` reçoit toute trame du serveur de plus de 7000 caractères sous forme de trames
`frag { fragId, i, n, part }`. Mettre bout à bout les `part` dans l'ordre de `i` redonne le JSON d'origine. Des
fragments de `fragId` différents peuvent s'entrelacer.

<a id="http"></a>
<a id="which-http-routes-are-there"></a>

## Quelles routes HTTP existent ?

La santé et la liste sont ouvertes. Les routes d'admin prennent le jeton d'admin ; les routes de branches et de
versions acceptent aussi les identifiants d'un membre.

- `GET /v1/health` (et `/health`) renvoie `{ ok, v, sessions, mode, auth, serverVersion, features, projectsVersion, bind }`. `features` est la liste que porte `session.state` : `mfile`, `projects`, `linkDigests`, `sessionImport`, `importWorld` (0.7.1), `prefsOffer`, `consolePass`, `identity`. `bind` vaut `loopback`, `local` (lié à `127.0.0.1` ou `localhost`) ou `network`. `sessions` compte les sessions publiques pour un appel d'une autre machine sans le jeton d'admin (0.7.0), toutes sinon ; `/v1/info` et `/v1/version` aussi.
- `GET /v1/info` ajoute la durée de fonctionnement et les capacités ([Serveur](server.fr.md#health-and-info)).
- `/v1/local/*` est une API de développement pour les outils de la même machine (0.7) : [Outils et API locale](tools.fr.md#the-local-developer-api).

<a id="how-do-admin-routes-take-the-token"></a>

### Comment les routes d'admin reçoivent-elles le jeton ?

Dans l'en-tête `x-eem-admin` : `/v1/client/join`, `GET /v1/sessions?all=1` et `/admin/api/*`. Sans jeton d'admin
configuré, ces routes ne sont ouvertes qu'à la boucle locale.

- `/admin/api/*` refuse `?token=` et un `token` dans le corps.
- `/v1/client/join` accepte encore `?token=` et journalise `http.deprecated_query_token`.
- Les mauvais jetons ou codes d'accès ralentissent l'appelant : 5 erreurs gratuites via un tunnel ou depuis le réseau, 30 en boucle locale. Puis une attente qui double jusqu'à 60 s, avec la réponse `429` et `Retry-After`. Clés et codes sont comptés à part ; une bonne clé est vérifiée d'abord et n'attend jamais, et seule la clé admin remet à zéro le compte des mauvaises clés.

<a id="which-features-does-the-console-check-for"></a>

### Quelles fonctions la console vérifie-t-elle ?

`GET /admin/api/capabilities` (jeton d'admin) liste ce que ce serveur ajoute au serveur Node : `mergeDryRun`,
`diffAgainst`, `mergeCaps`, `unsyncedDiag` et d'autres ; depuis 0.7 aussi `terrain`, `commits` et `localApi`. La
console ne montre une fonction que si elle y figure.

<a id="branch-and-snapshot-routes"></a>
<a id="how-do-the-console-and-app-branch-or-restore-over-http"></a>

### Comment la console et l'appli gèrent-elles branches et versions par HTTP ?

Par des routes qui construisent la même trame v1 et l'exécutent en tant que membre de la session (`run_as` dans
`server-rs/src/admin.rs`). Chaque contrôle de rôle et de permission est celui du WebSocket.

| Route | Corps | Exécutée comme | `data` en cas de succès |
|---|---|---|---|
| `POST /admin/api/branch` `action: create` | `name, from?` | `branch.create` | `branch, parent, base, revision, state` |
| `... action: switch` | `name, clientId?` | `branch.switch` | `branch, revision, seq, state` (aussi poussé à ce client) |
| `... action: delete` | `name` | `branch.delete` | `branch, by, byName` |
| `... action: merge` | `from, into?, strategy, dryRun?, expect?` | `branch.merge` | `from, into, strategy, applied, conflicts, conflictedEntities, report, summary` ; avec `dryRun`, l'essai |
| `POST /admin/api/snapshot` | `label?` | `snapshot.create` | `revision, digest` |
| `POST /admin/api/snapshot/diff` | `id` ou `revision`, `against?` | `snapshot.diff` | `diff, counts, lines[], identical` |
| `POST /admin/api/snapshot/restore` | `id` ou `revision` | `snapshot.restore` | `applied, verified, branch, head` |

Qui agit, vérifié dans cet ordre :

1. le `clientId` et le `resumeToken` d'un membre (corps, ou `x-eem-token`) : l'appel a les droits de ce membre ;
2. le jeton d'admin (`x-eem-admin`) : l'appel agit comme l'hôte de la session, ou comme le membre désigné par `clientId`. Une session sans fiche d'hôte répond `no-actor`.

Réponses et erreurs :

- `200 { ok: true, data }` ou `200 { ok: false, error, message, data? }`.
- `403 { error: "admin-denied" }` quand aucun justificatif n'est valide, y compris pour une session inconnue.
- `against` compare une version avec un autre id, `"head"` ou `{ "branch": "<name>" }` ; 2000 lignes d'entités au plus, puis `truncated: true`.
- Une fusion refusée pour conflits répond `{ ok: false, error: "merge-conflict", message: summary, data: { report, conflicts, ... } }`.
- Autres erreurs : les codes du WebSocket, plus `bad-strategy`, `unknown-action`, `bad-revision`, `unknown-session`, `no-actor`.

<a id="history-archive"></a>
<a id="history-archive-how-is-a-session-exported-and-imported"></a>

### Archive d'historique : comment exporter et importer une session ?

En un fichier `eem.history` : branches, versions enregistrées et journal d'ops avec auteurs et dates. Aucun id de
client, jeton, code d'accès, mot de passe ni adresse n'est exporté ; les auteurs sont des clés (`a1`, `a2`, ...)
avec un nom affiché.

| Sens | Appel | Débit ou taille |
|---|---|---|
| export par HTTP | <code>GET /v1/session/&lt;id&gt;/export?format=json&#124;md&#124;html[&states=0]</code> avec `x-eem-admin`, ou en tant que membre avec `x-eem-client` et `x-eem-token` | un par seconde et par session |
| export par WebSocket | `session.export { sessionId, format?, states? }` répond <code>session.exported { ok, format, filename, bytes, archive &#124; text }</code> | un toutes les 3 s ; au-delà de 900 Ko `{ ok: false, error: "too-large-for-ws", httpPath, parts: true }` |
| export par WebSocket, en parties | `session.export { sessionId, format?, states?, part }` : `part: 0` répond `session.exported { ok, format, filename, bytes, sha256, parts, part, stats, data }`, puis `part: 1..parts-1` la même chose avec le `data` suivant | 128 Kio de texte par partie, coupés entre deux caractères ; seule `part: 0` compte pour les 3 s ; une partie demandée sans `part: 0` avant (ou 2 min après) répond `export-expired` |
| inspection par HTTP | `POST /admin/api/import/inspect` (jeton d'admin), le fichier ou l'enveloppe ci-dessous | rien n'est importé |
| import par HTTP | `POST /admin/api/import` (jeton d'admin), le fichier ou `{ archive, sessionId?, title?, visibility?, replace? }` | jusqu'à 32 Mo |
| inspection et import par WebSocket | `session.import`, plus bas | 24 Mo, deux envois à la fois sur le serveur |
| inspection et import par HTTP, sans jeton d'admin | `POST /v1/session/import/inspect` et `POST /v1/session/import`, [plus bas](#http-import) | 32 Mo ; un de chaque toutes les 10 s par adresse depuis une autre machine |

L'export par HTTP est une route `/v1`, pas une route admin : une clé fausse ou absente, ou un jeton de membre qui ne
correspond pas, répond `403 { "error": "forbidden" }` comme toujours, là où `/admin/api/*` dit `admin-denied`. Les
clients v:1 lisent cette réponse : elle reste.

- Bornes : 200000 ops, 24 Mo (refusé avec `too-large`, jamais tronqué ; les états des instantanés sont retirés d'abord), 256 auteurs, 64 branches avec main (le plafond d'une session, donc une session réimporte toujours son propre export ; 32 avant la 0.7 et sur le serveur Node), 10 versions.
- Partage de code coupé, l'export de données qui contiennent du code répond `code-withheld`.
- Une nouvelle session importée garde la `visibility` du fichier sauf si l'appelant en envoie une (privée quand le fichier n'en a pas), ainsi que ses `requiredMods` et `enforceMods`. Elle n'a pas de mot de passe et le partage de code est coupé. Les auteurs importés sont des membres réservés (`clientid-reserved`).
- Qui héberge un nouvel import. Avec `clientId` (et `name`) dans la demande, la place de ce client est déjà celle de l'hôte : la réponse porte `host: "reserved"`, `hostId` et le `resumeToken` avec lequel on rejoint cette place (`session.join` avec ce `clientId` et ce `resumeToken`). Sans lui la réponse porte `host: "firstJoin"` et `hostId: null`. Un import privé se rejoint avec son code, donc son premier arrivant en est l'hôte, comme pour toute nouvelle session. Un import public attend son créateur : devient hôte le premier qui le rejoint avec le `creatorToken` de la réponse dans `session.join`, avec le jeton d'admin ou depuis la machine du serveur, et les autres entrent comme éditeurs, donc un import public ne revient pas au premier qui lit son code dans la liste. L'attente est enregistrée (`awaitCreator` dans la méta) et survit à un redémarrage. Chaque réponse porte `creatorToken`.
- Les dates des ops viennent du fichier. L'archive d'un serveur qui gardait le temps écoulé du jeu (voir [Ops](#what-does-the-broadcast-add)) montre ces ops sans date.
- Le journal d'ops doit se replier vers `stats.headDigest`.

<a id="replace"></a>

#### Remplacer le contenu d'une session

`replace: true` (dans l'enveloppe HTTP ou `?replace=1`, ou au `commit` de `session.import`) sur une session qui
existe. Sans lui la réponse est `session-exists`, jamais un remplacement. L'ancien contenu part dans
`<data>/trash/<projectId>-<ms>/` comme une session fermée : gardé 7 jours, et **Corbeille** > **Restaurer** dans la
console le ramène. L'archive entre ensuite sous le même id. Le code, les membres, l'hôte, les bannis, les réglages et
le titre restent (sauf si la demande envoie `title`) ; sujet, terrain et mods viennent du fichier. Les membres perdent
leur place dans l'ancien contenu : révision acquittée, compteurs non synchronisés, et une branche que le fichier n'a
pas (ils reviennent sur main). L'id de projet est nouveau, puisque l'historique en est un autre. Toute la session
reçoit `resync.required` avec la nouvelle tête, qui peut être plus basse que l'ancienne, ou un `snapshot.state` avec
`restore: true` (0.7.1 : un jeu en avance sur la nouvelle tête ignorait le premier et gardait l'ancien contenu). La réponse porte
`replaced: true`, `host: "kept"`, `hostId` et `previous: { projectId, revision, ops, trash }`, `trash` étant le nom de
l'entrée à restaurer (null seulement si le passage à la corbeille a échoué ; le dossier reste alors dans `projects/`).
Une restauration est refusée tant qu'une session de cet id vit : fermer d'abord le remplaçant (il part aussi à la
corbeille), puis restaurer l'entrée.

| Refus | Quand |
|---|---|
| `world-mismatch` | l'archive est sur un autre terrain que la session, et la demande ne dit pas `changeWorld: true` ([plus bas](#replace-world)) |
| `bad-world` | avec `changeWorld`, le terrain de l'archive n'est pas 1 à 48 caractères de `[A-Za-z0-9_-]` |
| `code-disabled` | la session ne partage pas le code (`allowInit` coupé) et l'archive contient du code |
| `moved`, `moving` | le projet est parti sur un autre serveur, ou est en train de partir |
| `no-trash` | la session vit encore dans les fichiers à plat de la 0.6, sans dossier de projet pour garder l'ancien contenu |
| `trash-failed` | l'ancien contenu n'a pas pu passer à la corbeille (un fichier encore ouvert, un disque plein) : rien n'est remplacé, la session continue comme avant et ses membres sont invités à se resynchroniser |

<a id="replace-world"></a>

#### Remplacer par un fichier sur un autre terrain (0.7.1)

Les serveurs qui annoncent `importWorld` dans `features` acceptent `changeWorld: true` à côté de `replace: true`
(`?changeWorld=1` en HTTP). Le client pose d'abord la question à une personne, en nommant le terrain. La session prend
`world`, `map` et `requiredMods` du fichier ; la réponse ajoute `worldChanged: true`, `world` et `membersBehind`.

Le serveur ne déplace personne. Avant toute autre trame, il détache chaque membre connecté qui a un autre terrain ouvert
ou travaille sur une autre branche que `main` : rien du nouveau contenu n'atteint sa scène, rien de ce qu'il fait
n'atteint la session. Chacun reçoit `mission.replaced { reason: "import", movedTo, world, worldChanged, branch,
branchKept?, by: "", byName, detached: true, ... }` :

| Membre | `world` | `worldChanged` | Un jeu en 0.7.1 | Un jeu en 0.7.0 |
|---|---|---|---|---|
| sur `main` | le nouveau terrain | `true` | demande : suivre ou rester, jamais tout seul | suit après 8 s, comme après un `mission.replace` |
| sur une autre branche | le sien | `false` | une note ; il continue, le bouton pour suivre reste là | dit que la mission a été remplacée, reste |
| déjà détaché | le sien | `false` | une note | pareil |

- `branchKept` dit si le fichier contient la branche du membre. Sinon, suivre le met sur `main`. Son travail est à deux endroits : la scène encore ouverte chez lui, et l'ancien contenu dans la corbeille du serveur (7 jours).
- Ce qu'un membre détaché modifie n'est pas envoyé. Un jeu qui suit garde d'abord une [copie de sécurité](sync.fr.md#safety-copy) de sa scène.
- `by` est vide exprès : un jeu en 0.7.0 qui y lit son propre id envoie la mission qu'il a ouverte.

<a id="session-import"></a>

#### `session.import` : inspecter et importer depuis le jeu ou l'appli

Pour les serveurs qui annoncent `sessionImport` dans `features`. Chaque message peut porter `reqId` (renvoyé) et
`adminToken`.

| Client | Réponse du serveur |
|---|---|
| `{ action: "put", i, n, size, sha256, data }`, `data` un morceau du texte du fichier, 128 Kio au plus, dans l'ordre depuis `i: 0` | `session.import.ack { ok, i, n }` ; le dernier morceau reçoit `session.import.inspect` |
| (dernier morceau) | `session.import.inspect { ok, title, topic, world, map, entities, ops, revision, branches, versions: [{ revision, label, createdAt, byName }], authors, createdAt, lastAt, exportedAt, generator, bytes, requiredMods, enforceMods, visibility, holdsCode, staged: true }` |
| `{ action: "commit", mode: "new", title?, visibility?, clientId?, name? }` | `session.imported { ok, sessionId, code, creatorToken, host, hostId, resumeToken?, title, revision, ops, branches, snapshots, authors, replaced: false }` |
| `{ action: "commit", mode: "replace", replace: true, title?, changeWorld? }` | `session.imported { ok, sessionId, code, host: "kept", hostId, replaced: true, previous, ... }` |
| `{ action: "cancel" }` | `session.import.ack { ok, cancelled: true }` |

- Tout le monde peut envoyer un fichier et l'importer comme nouvelle session, comme tout le monde peut en créer une. L'id est celui du serveur ; seul le jeton d'admin en choisit un (`sessionId`).
- `replace` demande l'hôte ou un admin de la session où se trouve la connexion, ou le jeton d'admin avec `sessionId`. Les autres reçoivent `forbidden`.
- Limites : un envoi par connexion, un nouveau `i: 0` recommence, un morceau hors d'ordre répond `import-bad-chunk`. Deux envois à la fois sur tout le serveur pour les appelants qui ont un titre (cette machine, le jeton d'admin, un hôte), un de plus pour les autres (`import-busy`). Un début d'envoi toutes les 3 s par connexion, et toutes les 10 s par adresse pour une connexion d'une autre machine qui n'héberge rien (`import-rate-limited`). Depuis une autre machine, une nouvelle session compte comme une création (240 par minute et par adresse, `rate-limited`). `storage-full` et `server-full` s'appliquent, et pour une nouvelle session `server-locked` et `not-listed` (voir [Qui peut entrer](#lock-and-allow-list)).
- Le fichier entier est lu et contrôlé hors du verrou du serveur, au dernier morceau puis au `commit` (l'export le plus dense, 23 Mo, prend environ 2 s) : les autres clients sont servis pendant ce temps. Un second `commit` sur la même connexion pendant la lecture du premier répond `import-busy` ; un `cancel` entre-temps l'emporte (`nothing-staged`).
- Un envoi inactif part au bout de 60 s, un fichier inspecté que personne ne valide au bout de 10 min. Un `commit` refusé garde le fichier, donc un `replace` refusé peut encore devenir `new`.
- Erreurs de l'envoi : `import-bad-chunk`, `import-bad-size`, `import-bad-sha`, `too-large`, `import-busy`, `import-rate-limited`, `storage-full`, `bad-json` et celles du contrôle de l'archive. Du `commit` : `nothing-staged`, `replace-needs-flag`, `forbidden`, `unknown-session`, `bad-client-id`, `bad-request` et celles de l'import.

<a id="http-import"></a>

#### Inspecter et importer par HTTP, sans le jeton d'admin

L'appli ne parle que HTTP. Deux routes font ce que fait `session.import`, en une requête chacune, avec les mêmes
réponses. Leurs limites sont les leurs (plus bas) : un corps fait au plus 32 Mo, enveloppe comprise, et l'archive
qu'il contient au plus 24 Mo. Le corps est le fichier, ou `{ archive, title?, visibility?, clientId?, name?,
sessionId?, replace?, token? }`.

| Appel | Réponse |
|---|---|
| `POST /v1/session/import/inspect` | la réponse d'inspection ci-dessus, sans `staged` ; rien n'est gardé |
| `POST /v1/session/import` | une nouvelle session : la réponse d'import, avec `host`, `hostId`, `creatorToken` et, avec `clientId`, `resumeToken` |
| `POST /v1/session/import` avec `replace: true` (ou `?replace=1`) et `sessionId` | un remplacement, par l'hôte ou un admin de cette session : `clientId` et `token` (son jeton de reprise) dans le corps, ou `x-eem-client` et `x-eem-token` comme pour l'export ; ou le jeton d'admin |

- L'id de la nouvelle session est celui du serveur, sauf si l'appelant est la machine du serveur ou a le jeton
  d'admin (comme `POST /v1/session`). Depuis une autre machine, cela compte comme une création (240 par minute et par
  adresse, `rate-limited`).
- Un remplacement par un appelant qui ne prouve pas qu'il est membre répond `404 unknown-session`, la réponse d'un id
  qui n'existe pas ; un membre qui n'est ni hôte ni admin reçoit `403 forbidden`.
- Avant la lecture du corps, pour un appelant d'une autre machine sans jeton d'admin : deux requêtes de ce genre lues
  à la fois sur tout le serveur (`503 import-busy`, la place revient quand la requête se termine), et une inspection
  et un import toutes les 10 s par adresse (`429 import-rate-limited`). Pour tout le monde, `507 storage-full` pour un
  import une fois le plafond de données atteint.
- Statuts : 200, 400 (`bad-json`, contrôle de l'archive, `bad-client-id`, `bad-request`), 403, 404, 409
  (`session-exists`, `world-mismatch`, `code-disabled`, `moved`, `moving`, `no-trash`), 413, 429, 500 (`trash-failed` :
  l'ancien contenu n'a pas pu être déplacé, rien n'a été remplacé), 503 (`server-full`, `import-busy`), 507.

??? info "Forme de l'archive et réponses de l'import"
    Fichier : `{ v: 1, kind: "eem.history", format: 1, exportedAt, generator, session, authors, branches, snapshots,
    ops, stats: { ops, entities, branches, snapshots, headDigest, headRevision }, statesOmitted? }`.

    Depuis la 0.7, `session` peut aussi porter `requiredMods` (lignes comme dans les réglages de session) et
    `enforceMods: true`, seulement quand la session les a. Les lecteurs plus anciens les ignorent.

    L'import répond `{ ok: true, sessionId, code, title, revision, ops, branches, snapshots, authors, replaced, host, hostId, creatorToken?, resumeToken?, previous? }` ou
    `{ ok: false, error, message }`, avec `error` parmi `bad-json`, `bad-archive`, `bad-version`, `bad-author`,
    `bad-branch`, `bad-op`, `bad-snapshot`, `digest-mismatch`, `needs-base`, `too-large`, `session-exists`,
    `bad-session-id`, `server-full`, `storage-full`, et pour un remplacement `world-mismatch`, `code-disabled`, `moved`,
    `moving`, `no-trash`, `bad-world`, `unknown-session`. `message` nomme l'entrée en cause (numéro d'opération, branche,
    instantané) et pourquoi.

    `dropped: { ops, branches }` (0.7.1) est là quand des opérations ont été laissées de côté : elles appartiennent à des
    branches que le fichier ne liste pas, supprimées avant l'export. La 0.6 et la 0.7.0 écrivaient ces opérations, puis
    refusaient leur propre fichier avec `bad-op`. Un export les laisse maintenant de côté. Une opération dont la branche
    est inconnue pour une autre raison reste refusée.
