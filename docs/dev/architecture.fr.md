# Architecture

<!-- ui-extra: EEM -->

Version simple : [Votre première session](../user/first-session.fr.md).

!!! abstract "En bref"
    Quatre programmes, une règle : le serveur tranche. L'addon transforme les modifications d'Eden en ops,
    l'extension les porte, le serveur les numérote et les garde, et chaque autre éditeur les rejoue dans son Eden.

<a id="parts"></a>
<a id="how-do-the-parts-talk-to-each-other"></a>

## Comment les parties se parlent-elles ?

Chaque éditeur fait tourner son propre Eden et sa propre copie de l'addon. Personne ne modifie le jeu d'un autre :
tout le monde rejoue le même journal venu du serveur.

```mermaid
flowchart LR
  subgraph PC_A["PC de l'éditeur A"]
    EA["Eden"] <--> AA["Addon (SQF)"] <--> XA["Extension (EEM_x64.dll)"]
  end
  subgraph HOST["Là où tourne le serveur"]
    S["Serveur EEM (server-rs)"]
  end
  subgraph PC_B["PC de l'éditeur B"]
    XB["Extension"] <--> AB["Addon"] <--> EB["Eden"]
  end
  XA <-- "WebSocket, protocole v1" --> S
  S <-- "WebSocket, protocole v1" --> XB
  APP["Appli EEM (app-native)"] -. "lance Arma et le serveur, HTTP" .-> S
  WEB["Console web (/admin/)"] -. "HTTP" .-> S
```

| Partie | Dossier | Rôle |
|---|---|---|
| Addon | `addon/` | capte les modifications dans Eden, applique les ops distantes, dessine la présence, le panneau Eden et le menu EEM |
| Extension | `extension/` | `EEM_x64.dll` : transport WebSocket et HTTP, synchro des fichiers du dossier de mission, lancement du serveur embarqué, tunnel |
| Serveur | `server-rs/` | sessions, révisions, branches, commits, instantanés, permissions, persistance, API d'admin et console web |
| Appli EEM | `app-native/` | appli de bureau native : trouve Arma, installe le mod, héberge ou rejoint, lance le jeu dans Eden ([Fonctionnement de l'appli](app.fr.md)) |

Le format des messages est dans [Protocole](protocol.fr.md). Ce que couvre chaque catégorie d'Eden, et le
comportement des conflits, de l'annulation et des branches, est dans [Synchro, conflits et branches](sync.fr.md).

<a id="what-are-server-launcher-and-app"></a>
<a id="where-did-server-launcher-and-app-go"></a>

### Où sont passés `server/`, `launcher/` et `app/` ?

Ils ont été retirés en 0.7.0. `server/` était le serveur Node que celui en Rust a remplacé ; `launcher/` et `app/`
étaient le service Node et la fenêtre Tauri que l'appli native a remplacés. Leur historique reste dans git, et la suite
du protocole tourne seulement contre le binaire Rust.

<a id="is-any-native-code-inside-the-game"></a>

### Y a-t-il du code natif dans le jeu ?

Seulement l'extension. Elle ne lit jamais la mémoire du jeu et ne s'accroche jamais au moteur.

Elle écrit les fichiers du dossier de mission autres que `mission.sqm`, et les fichiers d'état d'EEM sous
`%LOCALAPPDATA%\EEM`. Tout le reste est du SQF : l'API de script d'Eden (les commandes 3DEN) suffit.

<a id="addon"></a>
<a id="how-is-the-addon-organised"></a>

## Comment l'addon est-il organisé ?

En bibliothèque `CfgFunctions` au préfixe `EEM` : `addon/functions/fn_*.sqf`, environ 490 fichiers, plus les cas
d'autotest dans `addon/functions/at/`.

`addon/scripts/init3DEN.sqf` est le point d'entrée dans Eden. Il remet à zéro l'état de session, installe les
gestionnaires d'événements d'Eden et la pompe par image, se connecte et applique l'intention de lancement.

??? info "Groupes de fonctions"
    | Groupe | Fonctions | Rôle |
    |---|---|---|
    | Capture | `fn_captureOnHistory`, `fn_captureTick`, `fn_captureDiff`, `fn_snapshotLocal` | marque « sale » sur `OnHistoryChange`, prend un nouvel instantané local, compare, émet les ops |
    | Application | `fn_applyRemoteOp`, `fn_apply*`, `fn_applyBusy` | applique une op distante dans un `collect3DENHistory` |
    | Identité | `fn_identityAttach`, `fn_joinSend`, `fn_seatProof`, `fn_resolveAny` | correspondance UUID d'entité vers id Eden |
    | Transport | `fn_netConnect`, `fn_ext*`, `fn_sendOp`, `fn_drainInbox`, `fn_dispatchMsg` | appels `callExtension`, boîte de réception, aiguillage des messages |
    | Réparation et resynchro | `fn_heal*`, `fn_resync*`, `fn_stateDigest` | comparaison d'empreintes et réparation entité par entité |
    | Présence | `fn_presence*`, `fn_live*`, `fn_ping*`, `fn_draw*` | caméras, sélections, déplacements en direct, signaux |
    | Annulation | `fn_undoMyLast`, `fn_redoMyLast`, `fn_invertOp` | annulation collaborative (ops inverses) |
    | Sécurité | `fn_safetyCopy`, `fn_safetyRestore`, `fn_restoreConfirm` | copie de la scène avant qu'EEM la remplace, confirmation de restauration |
    | Contenu manquant | `fn_missing*` | met de côté les entités dont la classe ou le mod n'est pas chargé |
    | Fichiers de mission | `fn_mfile*`, `fn_localCopy*`, `fn_refPublish` | liaison avec l'extension, ligne d'état, copie sur ce PC, copie de référence |
    | Aperçu | `fn_preview*` | survivre à un aperçu Eden (Jouer) |
    | Terrain | `fn_world*` | mauvais terrain : changer, rester détaché, suivre |
    | Intention de lancement | `fn_intent*` | lit le fichier d'intention écrit par l'appli EEM |
    | Premier démarrage | `fn_setup*` | la fenêtre de premier démarrage et les réglages de partage de code qu'elle envoie |
    | Interface Eden | `fn_dock*`, `fn_menu*`, `fn_act*`, `fn_main*`, `fn_key*` | panneau, barre de menus, écran du menu principal, raccourcis clavier |
    | Pompe par image | `fn_pump` | le travail fait à chaque image, qui ne doit pas dépendre des fils planifiés |
    | Autotest | `at/fn_at*`, `at/fn_autotest` | tests dans le moteur ; livrés dans les deux versions, lancés par l'attribut de mission `EEM_autotest`, toujours lancés dans `@EEM-TEST` |

<a id="why-does-so-much-run-from-the-frame-pump"></a>

### Pourquoi tant de choses passent-elles par la pompe par image ?

Parce qu'on a vu des fils SQF planifiés figés dans Eden alors que les images continuaient de s'afficher
(AGENTS.md 4.27). Capture, réception, contrôles d'empreinte et présence passent donc par `fn_pump`.

`tests/pump_contract.test.ts` fige sa liste d'appels : une fonction qui perd son appelant en silence fait échouer un
test plutôt qu'une fonctionnalité.

<a id="the-eden-dock"></a>
<a id="le-panneau-eden"></a>
<a id="the-eden-dock-how-is-it-built"></a>

### Le panneau Eden : comment est-il construit ?

Il est généré : des contrôles Eden natifs écrits par `tools/gen_dock.cjs`, chaque libellé venant de
`i18n/strings.json`. Le panneau, les boutons de la barre d'outils, le menu EEM et les petites fenêtres en sortent
tous.

| Pièce | Rôle |
|---|---|
| `tools/gen_dock.cjs` | écrit le bloc entre les marqueurs `EEM-UI` de `addon/config.cpp`, la table de chaînes et les tables d'exécution (`fn_uiStrings`, `fn_dockGeom`) |
| `fn_dockRefresh` | décide de ce qui est visible à partir de la table `vis` |
| `fn_dockAct` | exécute les boutons |
| `tools/check_dialog.cjs` | lit la config générée et échoue sur un bouton sans `case` dans `fn_dockAct` |

<a id="what-does-the-dock-show"></a>

### Que montre le panneau ?

Un en-tête, puis une page de cartes par onglet, redessinés deux fois par seconde par `fn_dockRefresh`.

- L'en-tête porte un point coloré, un mot d'état, le nombre de personnes dans une session, une phrase d'état et une ligne qui commence par « Suite : » (`dock.next.*`).
- Une carte est un titre avec une ligne d'état dessous. Cliquer un titre ouvre cette carte et ferme l'autre carte de la page (`fn_dockCardOpen`).
- Les boutons qui n'ont pas de sens dans l'état courant sont masqués, pas grisés (la table `vis` de `fn_dockGeom`).
- **Démarrer le tunnel** et **Arrêter le tunnel** démarrent et arrêtent à la main le serveur et le tunnel de ce PC.

<a id="eem-menu"></a>
<a id="which-entries-does-the-eem-menu-have"></a>

### Quelles entrées a le menu EEM ?

Les actions du panneau, rangées en menus sous **EEM** dans la barre du haut d'Eden (`MenuStrip` dans `addon/config.cpp`).

| Menu | Entrées |
|---|---|
| **Session** | Se connecter, Rejoindre la dernière session, Se déconnecter, Héberger une session, Héberger avec un titre…, Rejoindre par invitation…, Liste des sessions, Copier l'invitation, Copier l'adresse du serveur, Prendre cette mission pour tous, Quitter la session |
| **Membres** | Qui est là, Aller vers la personne choisie, Ping ici, Afficher / masquer les autres, Autres seulement quand ils éditent, Membres sur la carte, Son des pings oui / non |
| **Copies** | Travailler sur ma copie, Fusionner ma copie, Liste des copies, Nouvelle copie…, Passer sur la copie choisie, Fusionner la copie choisie dans…, Supprimer la copie choisie |
| **Versions** | Enregistrer une version, Enregistrer une version nommée…, Liste des versions, Restaurer la version choisie, Aperçu de la version choisie, Enregistrement auto, Enregistrer la mission sur le disque…, Sauvegarde locale maintenant |
| **Fichiers de mission** | État des fichiers de mission, Enregistrer la mission (lance la synchro des fichiers), Synchro des fichiers oui / non, Obtenir les mods manquants, les trois choix de conflit |
| **Exporter** | Exporter l'historique…, Ouvrir le dossier des exports |
| **Édition** | Annuler ma dernière modification, Rétablir ma dernière modification, Réparer depuis le serveur, Vérifier la synchro |
| **Affichage** | Afficher / masquer le panneau EEM, Ligne de commande, Ouvrir les réglages, Notifications oui / non, Mon nom…, Serveur…, Langue |
| **Aide** | Mode d'emploi, Ouvrir l'app EEM, Console d'administration, Console web, Créer un rapport de problème…, À propos / Crédits |

Une entrée qui a un raccourci clavier affiche ses touches actuelles après son texte (section suivante).

<a id="keyboard-shortcuts"></a>

### Comment marchent les raccourcis clavier ?

Une seule table les possède : les valeurs par défaut de `fn_keys`, avec les changements de la personne par-dessus.
`config.cpp` ne porte plus de `shortcuts[]` : le moteur les lit une fois au chargement de l'addon, ils ne pourraient
pas suivre un changement.

| Pièce | Rôle |
|---|---|
| `fn_keys` | les valeurs par défaut, le code d'une combinaison (DIK + 512 Ctrl + 1024 Maj + 2048 Alt, la forme d'Eden), son texte (`keyName` nomme la touche), les contrôles, le profil |
| `fn_keyDown` | les handlers KeyDown et KeyUp de l'affichage 313, posés une fois par affichage par `fn_keysDock` (depuis `fn_pingInit` et chaque rafraîchissement du panneau, donc un affichage recréé par un aperçu les retrouve) : lance l'action liée une fois par appui |
| `fn_keysDock` | **Réglages** > **Raccourcis clavier…** : les lignes, et l'attente des nouvelles touches après un clic |
| `fn_uiMenuLabels` | écrit les touches actuelles dans le texte de l'entrée du menu EEM |

- Stockage : profileNamespace `EEM_keys`, seulement ce qui diffère des valeurs par défaut (`-1` : aucune touche).
  Pas de variable : tout par défaut. La table résolue est dans uiNamespace `EEM_keysTable`, qui survit à un aperçu
  (AGENTS.md 4.26).
- Une nouvelle combinaison demande Ctrl, Maj ou Alt. Refusées : les touches essentielles d'Eden (nouveau, ouvrir,
  enregistrer, enregistrer sous, fusionner, annuler, rétablir, couper, copier, coller, aperçu avec briefing ou
  caméra), Alt+F4, Maj avec les touches caméra W A S D Q Z, et les touches d'une autre action EEM. La liste vient de
  `3den.pbo`, extrait avec `tools/arma_config_dump.py`. Les autres raccourcis du menu et du menu contextuel d'Eden
  sont lus dans la config du jeu, ceux d'un mod compris : ils sont acceptés avec un avertissement, et EEM prend les
  touches en premier (son handler renvoie true).
- Une touche tapée quand le contrôle actif de l'affichage 313 est une zone de texte va à la zone de texte, jamais à
  un raccourci.
- Une touche maintenue répète KeyDown : une touche prise par EEM (un raccourci, ou une touche appuyée pendant qu'une ligne attend) reste à EEM jusqu'à KeyUp, ou 1,2 s sans répétition, donc un Suppr maintenu qui a effacé un raccourci ne supprime rien dans Eden. Toute autre action du panneau met fin à l'attente.
- Les raccourcis de CBA ne sont pas utilisés : CBA garde ses propres touches dans le profil, un second endroit pour
  changer la même action. EEM marche sans CBA.
- `menuSetShortcut` non plus : une touche posée ainsi peut aussi être lancée par le moteur, et l'action partirait
  deux fois. L'autotest (AT193) note dans le journal si la commande existe dans le jeu.

<a id="what-does-the-main-menu-eem-screen-offer"></a>

### Que propose l'écran EEM du menu principal ?

Les sessions du serveur et les terrains (`fn_main*`). Choisissez un terrain, puis **Rejoindre**,
**Rejoindre par code…**, **Revenir à la dernière** ou **Héberger sur ce terrain**.

- **Ouvrir dans Eden** ouvre Eden sur ce terrain, sans session.
- L'écran a aussi **Se connecter**, **Actualiser**, **Serveur…**, **Ligne de commande…**, **Crédits**, un bouton de langue et **Fermer**.

<a id="why-do-some-dock-functions-start-with-panel"></a>

### Pourquoi certaines fonctions du panneau commencent-elles par `panel` ?

Elles ont gardé leur nom `panel*` parce que le dock les appelle. Le panneau HTML auquel elles appartenaient, une page
web dans le jeu, n'existe plus depuis la 0.7.0.

- `fn_panelAct` exécute une action du dock.
- `fn_panelHost` et `fn_panelJoin` envoient les demandes d'hébergement et de connexion.
- `fn_panelTap` passe chaque message du serveur à `fn_dockTap`.

<a id="the-panel-command-line"></a>
<a id="the-panel-command-line-which-commands-does-it-take"></a>

### La ligne de commande du panneau : quelles commandes prend-elle ?

La dernière carte des **Réglages** du panneau reçoit des commandes tapées ; `help` affiche la liste. `fn_dockCmd`
les découpe.

- Le premier mot est la commande ; le reste de la ligne est l'argument, pris tel quel (ni guillemets, ni
  échappement).
- La plupart des mots lancent la même action `fn_dockAct` que le bouton correspondant.
- `save`, `restore` et `host` avec un titre envoient leur demande directement avec l'argument.
- `host` sans `private` héberge une session publique.
- La réponse s'affiche dans la carte, sous la zone de texte (`fn_cmdOut`, une liste) : la ligne tapée, puis chaque
  message à son sujet, coupé à la largeur de la carte et coloré selon son type, gardé jusqu'à la commande suivante (dans
  `uiNamespace`, donc après un aperçu aussi). Les messages dits pendant la commande, et la réponse du serveur à une
  demande qu'elle a envoyée, y arrivent à la place d'une notification ; le pied du panneau garde un statut d'une ligne.
  Entrée lance la ligne, Haut et Bas rappellent les 20 dernières.
- Un mauvais argument à `open`, `branch`, `restore` ou `codesync` répond par son usage au lieu de faire autre chose.

| Commande | Effet |
|---|---|
| `connect`, `disconnect` | Se connecter au serveur, ou le quitter |
| `host [title] [private]` | Héberger une session. `private` en dernier mot la rend joignable seulement avec son code |
| `join <code ou ligne d'invitation>` | Rejoindre une session |
| `sessions`, `invite`, `who`, `leave` | Lister les sessions, copier l'invitation, ouvrir l'onglet Membres, quitter la session |
| `mine`, `merge [from [into]]` | Votre copie, fusion |
| `branch list`, `branch new <nom>`, `branch switch <nom>`, `branch merge <from> [into]`, `branch delete <nom>` | Copies |
| `save [label]`, `versions`, `restore [version]` | Versions |
| `undo`, `redo`, `resync`, `verify` | Annuler, rétablir, réparer, vérifier |
| `backup`, `sqm`, `export` | Sauvegarde locale, enregistrement sur le disque, export de l'historique |
| `codesync on`, `codesync off` | Synchro du code de la session (hôte seulement) |
| `name <texte>`, `server <adresse>`, `lang auto`, `lang en`, `lang fr` | Réglages |
| `width compact`, `width normal`, `width wide` | Largeur du panneau |
| `peers`, `active`, `toasts` | Options d'affichage |
| `local` | Démarrer ou arrêter le serveur de ce PC |
| `open <page>` | Ouvrir une page : `status`, `sessions`, `people`, `git`, `activity`, `snapshots`, `you`, `docs`, `about`, `content` (`fn_menuOpen`) |
| `perf start [s]`, `perf stop`, `perf status` | Mesurer la durée des images dans le RPT (30 s par défaut), voir [Diagnostic](diagnostics.fr.md) |
| `log debug on`, `log debug off`, `log status` | Lignes de débogage dans le RPT, le même interrupteur que **Écrire les lignes de débogage dans le journal** |
| `app`, `console`, `howto`, `about` | Ouvrir l'app, la console web, les étapes d'une première session, les crédits |

Le programme `eem` livré avec le serveur est un autre outil : il parle à un serveur par l'API d'admin, pas à Eden.
Voir [Outils et API locale](tools.fr.md).

<a id="echo-guard"></a>
<a id="how-does-eem-avoid-sending-a-remote-op-back"></a>

### Comment EEM évite-t-il de renvoyer une op distante ?

Par trois couches d'anti-écho. Une modification faite par script déclenche `OnHistoryChange` exactement comme une
modification locale ; sans elles, deux éditeurs se renverraient la même op indéfiniment.

1. `EEM_applyDepth` est relevé autour de chaque application par script (un compteur : les applications imbriquées
   s'imbriquent). `EEM_captureSuspendUntil` ajoute une courte fenêtre de temps. La capture jette les différences
   tant que l'un des deux est actif.
2. La capture jette une différence identique à une op distante qu'elle vient d'appliquer.
3. Le serveur jette les `operationId` en double, et un client n'applique pas deux fois son propre écho.

<a id="life-of-an-operation"></a>
<a id="vie-dune-op"></a>
<a id="life-of-an-operation-what-happens-to-one-edit"></a>

### Vie d'une opération : que devient une modification ?

Elle va d'Eden A au serveur, y reçoit une révision, puis est appliquée dans chaque autre Eden.

```mermaid
sequenceDiagram
  participant EA as Eden A
  participant AA as Addon A
  participant S as Serveur
  participant AB as Addon B
  participant EB as Eden B
  EA->>AA: OnHistoryChange (marque « sale »)
  Note over AA: pompe par image : anti-rebond,<br/>instantané local, comparaison
  AA->>S: op.submit (révision 0, baseRevision)
  Note over S: validation, droits,<br/>révision N, ajout au journal
  S-->>AA: op.ack (révision N)
  S->>AB: op.broadcast (révision N, prev)
  Note over AB: en attente tant que prev n'est pas appliquée
  AB->>EB: applyDepth++, application dans collect3DENHistory
  Note over AB: mise à jour des tables d'id, applyDepth--
```

Chaque op distante devient une étape d'annulation locale, avec un libellé reconnaissable. L'annulation collaborative
envoie une op inverse, jamais un Ctrl+Z : le haut de votre historique local peut être la modification de quelqu'un
d'autre ([Synchro](sync.fr.md#collaborative-undo)).

<a id="what-the-design-assumes-about-eden"></a>
<a id="what-does-the-design-assume-about-eden"></a>

### Que suppose la conception à propos d'Eden ?

Ces faits du moteur façonnent la capture et l'application. La plupart expliquent pourquoi un geste banal dans
l'interface devient un petit chantier en SQF.

| Fait d'Eden | Conséquence dans EEM |
|---|---|
| Pas d'événement de modification par entité ; `OnHistoryChange` n'est qu'un drapeau | la capture interroge et compare |
| Seules les entrées d'historique validées sont observables | la pompe par image lit les positions d'un déplacement sur l'entité elle-même, pour `live.update` |
| `OnUndo` et `OnRedo` disent qu'un geste a eu lieu, pas ce qu'il a changé | EEM compare de nouveau après eux |
| Les groupes sont des connexions (`Group`) ; les points de passage sont des `[groupe, index]` ; aucun appel pour insérer à un index | voir `fn_wpEnsureRank` |
| Les attributs des déclencheurs et des marqueurs dépendent les uns des autres | appliqués dans un seul `collect3DENHistory` |
| La rotation d'un déclencheur ou d'un marqueur est un seul nombre | envoyée sous la forme `[0, 0, dir]` (`fn_hashEntity`), seule la troisième valeur est réécrite (`fn_setAttrAny`) |
| Un collage n'a pas d'API atomique | rejoué en plusieurs ops `entity.create` qui partagent un même `batch` |
| SQF n'a pas d'API de socket | `callExtension` est le seul pont, d'où l'extension |

Les pièges du moteur rencontrés en construisant EEM sont dans AGENTS.md, section 4. Lisez-la avant votre première
modification SQF : chaque entrée a coûté une soirée à quelqu'un.

<a id="extension"></a>
<a id="how-does-the-addon-reach-the-network"></a>

## Comment l'addon atteint-il le réseau ?

Par l'extension, `"EEM" callExtension ["fn", args]`. `poll` renvoie toujours un tableau JSON bien formé qui tient
dans le tampon de sortie du moteur ; une trame trop grosse sort en morceaux `ext.chunk`.

Quand le jeu héberge, l'extension lance le serveur comme processus enfant lié au jeu par un Job Object. Fonctions,
hébergement et fichiers de mission : [Extension](extension.fr.md).

<a id="server"></a>
<a id="how-is-the-server-built"></a>

## Comment le serveur est-il construit ?

En un seul binaire Rust tiré de `server-rs/`, avec la seule bibliothèque standard, sans crate tierce. Il lit et écrit
le même JSON que le serveur Node qu'il a remplacé, à l'octet près : la bascule n'a demandé aucun changement de
protocole.

- `unsafe` est interdit partout sauf dans `src/sys.rs` : l'aléa du système sous Windows et les gestionnaires de
  signal d'arrêt.
- Un fil de lecture par connexion, un fil d'aiguillage qui prend le verrou d'état une fois par lot de messages, et
  un petit groupe de fils d'écriture.
- Tout ce qu'un socket reçoit pendant un lot part en une seule écriture.
- Un pair dont le socket n'accepte plus rien pendant 10 s est coupé.

```mermaid
flowchart TB
  NET["transport.rs, ws.rs, http.rs, net.rs<br/>sockets, trames, routes HTTP"] --> DISP["handlers.rs, handlers2.rs<br/>aiguillage des messages"]
  DISP --> RULES["protocol.rs, lobby.rs, limits.rs<br/>validation, rôles, limites de débit"]
  DISP --> CORE["operations.rs, snapshots.rs, gitops.rs<br/>révisions, repli, empreinte, diff, fusion"]
  DISP --> PROJ["project.rs, projh.rs, projr.rs<br/>commits, répliques, passation"]
  DISP --> EPH["presence.rs<br/>présence, direct, signaux"]
  CORE --> STORE["store.rs, mfiles.rs<br/>journal, instantanés, fichiers sur disque"]
  PROJ --> STORE
```

Cinq règles valent partout :

| Règle | Ce qu'elle veut dire |
|---|---|
| Seul le serveur attribue `revision` | elle croît sans trou par session et est partagée par toutes les branches |
| Les clients envoient leurs ops avec `revision: 0` | le client propose, le serveur décide |
| L'historique n'est jamais réécrit | annuler, revenir en arrière, restaurer et fusionner ajoutent de nouvelles ops |
| Présence, verrous, éditions en direct et signaux sont éphémères | les ops, les commits et les instantanés sont durables |
| Le redémarrage relit le journal | le serveur reprend à la tête de chaque projet |

La couche projets de la 0.7 (commits, points de reprise, répliques chez chaque membre, envoi hors ligne, passation
d'hôte) est spécifiée dans [PROJECTS.md](../PROJECTS.md). Options, réglages, dossier de données, déploiement et
capacité : [Serveur](server.fr.md), et [ce qui est propre à Rust](server.fr.md#rust-server).

??? info "Modules de `server-rs/src`"
    | Module | Rôle |
    |---|---|
    | `main.rs`, `config.rs` | ligne de commande, réglages du fichier de config, options et environnement, démarrage et arrêt |
    | `transport.rs`, `net.rs`, `ws.rs`, `http.rs` | sockets et fils, trames WebSocket et `frag`, routes HTTP |
    | `server.rs` | tout l'état du serveur derrière l'unique verrou : pairs, diffusion, sessions en mémoire, minuteries |
    | `handlers.rs`, `handlers2.rs` | traitement de chaque type de message client |
    | `protocol.rs` | validation de l'enveloppe et des ops, types de messages, types d'op, règle des clés de code, versions |
    | `session.rs`, `lobby.rs` | fiches de session, membres, codes, rôles, permissions, contrôles à l'arrivée |
    | `operations.rs` | dédoublonnage et numérotation : le seul endroit où s'exerce l'autorité |
    | `snapshots.rs` | repli, instantanés, restauration, empreinte de convergence |
    | `gitops.rs` | diff, retour arrière, branches, fusion à trois voies et ses plafonds |
    | `project.rs`, `projh.rs`, `projr.rs` | projets : chaînes de hachage, commits, objets adressés par contenu, répliques, envoi hors ligne, passation d'hôte |
    | `presence.rs`, `palette.rs` | diffusion et deltas de présence, couleurs des membres |
    | `mfiles.rs`, `mfh.rs` | tables de fichiers de mission, blobs, fusions |
    | `store.rs` | persistance, écritures durables, fichiers abîmés |
    | `archive.rs`, `export.rs` | export et import de l'archive d'historique, export de mission |
    | `activity.rs`, `discover.rs` | fil d'activité, liste publique des sessions et rapport de version |
    | `admin.rs`, `console_assets.rs` | API d'admin et console web (`console_assets.rs` est généré) |
    | `local.rs` | `/v1/local/*`, l'API de développement des outils sur la même machine ([Outils](tools.fr.md)) |
    | `metrics.rs` | métriques du serveur : la ligne de journal, `GET /admin/api/metrics`, les captures ([Diagnostic](diagnostics.fr.md)) |
    | `cli.rs`, `bin/eem.rs` | la ligne de commande `eem`, joignable aussi par `eem-server <mot>` |
    | `limits.rs`, `crypto.rs` | comparaison de jetons, limites de débit, test de requête locale, hachage |
    | `json.rs`, `omap.rs` | JSON avec la sémantique exacte de JavaScript, tables à ordre d'insertion |
    | `logging.rs`, `sys.rs` | journal du serveur et rapports de plantage, appels système |
    | `version.rs` | généré par `tools/gen_version.cjs` à partir de `version.json` |

<a id="data-model"></a>
<a id="what-data-does-eem-keep"></a>

## Quelles données EEM garde-t-il ?

Des entités, des ops, des instantanés, des commits, et une présence jamais stockée.

| Élément | Ce que c'est |
|---|---|
| Id d'entité | `ent_<hex>`, créé par le client d'origine et associé à l'id Eden local sur chaque machine ; jamais réutilisé |
| Op | l'enveloppe décrite dans [Protocole](protocol.fr.md) |
| Instantané | l'état replié à une révision (entités, connexions, attributs de mission, table des fichiers) ; une arrivée reçoit le dernier instantané et les ops qui suivent |
| Commit | un point nommé et chaîné par hachage dans l'historique d'un projet ([PROJECTS.md](../PROJECTS.md)) |
| Présence | nom, couleur, caméra, sélection, entité en cours d'édition, branche ; jamais écrite dans le journal d'ops |

<a id="reaching-the-server"></a>
<a id="how-do-players-reach-the-server"></a>

## Comment les joueurs joignent-ils le serveur ?

Par un seul port TCP, 8090 par défaut, qui porte WebSocket et HTTP. Un seul serveur tourne par PC : le jeu et l'appli
partagent `%LOCALAPPDATA%\EEM\hosting.json`, et celui qui le démarre en est propriétaire
([Extension](extension.fr.md#hosting)).

| Chemin | Comment |
|---|---|
| Réseau local, VPN ou redirection de port | `ws://<ip>:8090`. EEM n'ajoute aucune règle de pare-feu ; Windows affiche sa propre fenêtre la première fois que le serveur écoute d'autres PC |
| Tunnel cloudflared | l'appli télécharge un cloudflared épinglé après un clic ; l'appli ou l'extension vérifie son SHA-256 avant chaque démarrage. Les clients utilisent l'adresse `wss://` qu'il affiche |
| Proxy inverse TLS (Caddy, nginx) | termine TLS et transmet la montée en WebSocket à un serveur lié à la boucle locale ([Serveur](server.fr.md#tls-with-a-reverse-proxy)) |

<a id="who-counts-as-a-local-caller"></a>

## Qui compte comme appelant local ?

Une requête dont le socket et l'en-tête `Host` sont en boucle locale, sans en-tête de proxy. Sans jeton d'admin
configuré, les droits d'admin ne vont qu'aux requêtes locales.

- Une écoute sur la boucle locale écoute aussi celle de l'autre famille d'adresses : `ws://localhost:PORT` marche que
  `localhost` donne `127.0.0.1` ou `::1`.
- Derrière un proxy de confiance, les limites de débit utilisent l'adresse du client transmise.

<a id="failure-handling"></a>
<a id="what-happens-when-something-breaks"></a>

## Que se passe-t-il quand quelque chose casse ?

Le client s'aperçoit qu'il n'est pas là où est le serveur, et demande ce qui lui manque.

| Événement | Traitement |
|---|---|
| Trame en double | jetée grâce à `operationId` (serveur) et au cache des trames vues (client) |
| Trame dans le désordre | mise de côté jusqu'à ce que `prev` soit atteinte, ou `sync.request` après un trou |
| Trou trop grand, ou historique plus détenu | `resync.required` ; le client demande un instantané |
| Désynchro | empreinte différente, puis réparation entité par entité ([Synchro](sync.fr.md#desync-repair)) |
| Socket perdu | l'extension se reconnecte et rejoue `session.join` avec le jeton de reprise |
| Aperçu Eden | l'état survit dans `uiNamespace` ; l'arrivée est renvoyée au retour |
| Redémarrage du serveur | le journal est relu ; les clients se reconnectent avec `since` |
| Un fichier du stockage ne se lit pas | mis de côté en `.bad-<ms>`, récupéré ou reconstruit, signalé dans `storeErrors` ([README de server-rs](../../server-rs/README.md)) |
| EEM remplace la scène (restauration, arrivée, changement de branche, suppression par resynchro) | une copie de sécurité est d'abord gardée dans le profil Arma ([Synchro](sync.fr.md#safety-copy)) |
