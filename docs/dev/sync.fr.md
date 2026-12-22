# Synchro, conflits et branches

Les versions simples : [Sauvegardes et versions](../user/versions.fr.md), [Copies et fusions](../user/branches.fr.md) et [Fichiers de mission](../user/mission-files.fr.md).

!!! abstract "En bref"
    Un journal, écrit par le serveur, rejoué par chaque Eden. Une modification devient une op, reçoit la révision
    suivante, et chaque membre de la branche applique les ops dans l'ordre. Mêmes ops, même mission ; le reste
    répare les exceptions.

<a id="revision-model"></a>
<a id="how-does-an-edit-reach-every-member"></a>

## Comment une modification atteint-elle chaque membre ?

Sous forme d'op dans un journal unique. Le serveur donne à chaque op acceptée la révision suivante ; chaque membre
applique les ops dans cet ordre. Les messages sont décrits dans [Protocole](protocol.fr.md) ; la spécification des
projets que le serveur Rust implémente est [PROJECTS.md](../PROJECTS.md).

- Chaque session a une révision entière qui ne fait que croître, et qui commence à 1. Seul le serveur l'attribue, quand il accepte un `op.submit` (`server-rs/src/operations.rs`). `revision: 0` veut dire « pas encore attribuée ».
- L'ordre de diffusion est l'ordre des révisions. Les clients appliquent strictement dans l'ordre et mettent de côté les ops qui arrivent après un trou.
- L'état est un pur repli : `state = fold(snapshot, ops[snapshot.revision+1 .. head])`.
- Les UUID d'entité ne servent qu'une fois. Un client en tire un neuf à chaque création.
- Une création renvoyée avec un UUID déjà utilisé fabrique une seconde entité locale à la relecture. Ne la renvoyez jamais.
- Le dossier de données garde le journal d'un redémarrage du serveur à l'autre. Videz-le pour une session de test neuve et reproductible.

<a id="snapshots"></a>
<a id="when-does-the-server-take-a-snapshot"></a>

## Quand le serveur prend-il un instantané ?

Toutes les 100 ops acceptées, toutes les 5 minutes si la tête a bougé, et à la demande. Un instantané est le repli
mis par écrit : un arrivant n'a pas à rejouer tout un après-midi de modifications.

| Déclencheur | Règle |
|---|---|
| Toutes les 100 ops acceptées | automatique, libellé `auto` |
| Toutes les 5 minutes, pour une session dont la tête a dépassé le dernier instantané | automatique, libellé `auto` |
| `snapshot.create` | à la demande ; un libellé vide devient `manual` |

Un instantané automatique est sauté quand :

- aucune entité n'est vivante ;
- son empreinte égale la précédente ;
- le dernier instantané automatique a moins de 120 s.

<a id="which-snapshots-are-kept"></a>

### Quels instantanés sont gardés ?

Toutes les versions enregistrées par quelqu'un ; au plus 10 pris par le serveur lui-même. Au-delà de 10, le plus
ancien instantané du serveur est jeté.

- Libellés du serveur : `auto`, `pre-restore`, `pre-replace*`, `test-autosave`, `test-start`.
- L'enregistrement périodique de l'hôte depuis Eden porte le libellé `auto-save` (`EEM_fnc_autoSaveTick`). Il compte comme une version enregistrée par quelqu'un.
- Sur un serveur à projets, le même historique a aussi des commits et des points de reprise : un point de reprise toutes les 100 ops, 20 au plus gardés.
- Les versions nommées deviennent des commits sur leur branche ([PROJECTS.md](../PROJECTS.md)).

<a id="what-does-a-snapshot-hold"></a>

### Que contient un instantané ?

Le repli d'une branche : `{ revision, entities: { uuid: { kind, class, pos, rot, attrs, deleted } }, mission }`
(`server-rs/src/snapshots.rs`).

- Les instantanés sont isolés par branche. Un instantané ne replie que `main` : un arrivant sur `main` ne reçoit jamais les modifications d'une branche non fusionnée.
- Le rattrapage (`session.state`, `sync.request`, `test.return`, `/v1/poll`) est filtré sur la branche de l'appelant.
- `diff.get`, `session.revert` et `sync.verify` replient la branche de l'appelant : `main` jusqu'au point de départ, puis les ops propres à la branche.
- `snapshot.state.revision` est la révision du contenu. Le client applique ensuite la suite en `op.broadcast`. `restore: true` garde la révision de tête.
- Validation : un nombre d'entités supérieur à zéro ou un drapeau « vide accepté » explicite, une révision inférieure ou égale à la tête, un aller-retour JSON stable.
- Un historique qui commence après la révision 1 (une archive importée avec `compactedBefore`) ne peut pas rejouer ce qui précède. Une demande portant sur ces révisions reçoit `resync-required` ; la chaîne d'instantanés couvre le reste.

<a id="when-is-a-restore-refused"></a>

### Quand une restauration est-elle refusée ?

Quand elle viderait la mission ou laisserait moins de la moitié des entités vivantes : le serveur répond
`restore-shrinks`, sauf si la demande porte `confirm: true`. Eden pose d'abord la question au joueur
(`EEM_fnc_restoreConfirm`). Une restauration demande la permission `restore`, que les
éditeurs ont sauf si l'hôte ou un admin l'a coupée (`EEM_fnc_restoreRight` la lit et la règle).

<a id="how-do-i-undo-a-restore"></a>

### Comment annuler une restauration ?

Restaurez la version nommée `pre-restore` : le serveur enregistre l'état courant sous ce nom avant chaque
restauration (`server-rs/src/handlers2.rs`).

- `EEM_fnc_restoreSnapshot` garde, au lieu de les supprimer, les entités que le serveur n'a jamais reçues (sans uuid dans la session) et celles d'un genre qu'EEM ne modélise pas.
- Les entités gardées sont ensuite envoyées comme nouvelles, et le joueur voit `msg.restoreKeptLocal`.

<a id="join"></a>
<a id="what-does-a-joiner-receive"></a>

## Que reçoit un arrivant ?

Le dernier instantané et les ops qui le suivent, dans `session.state`, jamais toutes les ops depuis le début.
L'arrivant applique l'instantané, rejoue les ops, puis passe en direct.

- `session.join { since }` les demande.
- Chaque op distante est appliquée dans son propre bloc `collect3DENHistory` (`EEM_fnc_applySingle`).
- Tant que des ops reçues attendent, rien n'est capturé : une mission à moitié reconstruite n'est pas une modification (`fn_captureTick`, 120 s au plus).
- Après un import de terrain, `EEM_fnc_reground` réécrit la position partagée de ce qui est posé sur les points changés, quelques ms par image. La capture et la vérification l'attendent.
- Eden ne garde pas un groupe vide. Un groupe qu'aucune unité n'a rejoint reste en attente (`EEM_groupWants`), essayé une fois, et compté dans l'empreinte.
- Avant qu'un instantané remplace la scène, `EEM_fnc_restoreSnapshot` garde une [copie de sécurité](#safety-copy).
- Un objet, déclencheur, logique ou marqueur sans UUID n'a jamais été envoyé. Il est gardé et capté après la reconstruction.
- Une première arrivée remplace la mission locale.

<a id="reconnection"></a>
<a id="what-happens-when-a-client-reconnects"></a>

## Que se passe-t-il quand un client se reconnecte ?

Il envoie son `resumeToken` et la dernière révision appliquée ; le serveur envoie ce qui manque, ou demande une
reconstruction complète. Fermer l'ancien socket ensuite ne marque pas le client vivant comme déconnecté : seule la
connexion qui possède la fiche le peut.

```mermaid
flowchart TD
  J["session.join { since }"] --> Q1{"since == tête ?"}
  Q1 -- oui --> LIVE["session.state sans ops : en direct"]
  Q1 -- non --> Q2{"200 ops de retard au plus,<br/>et encore dans le journal ?"}
  Q2 -- oui --> TAIL["session.state avec les ops (since, tête]"]
  Q2 -- non --> RS["resync.required { head }"]
  RS --> SR["snapshot.request"] --> SS["snapshot.state : reconstruction complète"]
```

Le client garde `{ sessionId, lastApplied }` dans `missionNamespace` (`EEM_lastApplied`) et l'envoie en revenant. Le
`resumeToken` est celui reçu à sa première arrivée. Un client qui ne peut pas prouver la continuité prend un
instantané. Mieux vaut reconstruire que deviner.

<a id="on-disk"></a>
<a id="where-is-a-session-kept-on-disk"></a>

### Où une session est-elle gardée sur le disque ?

Dans `<data>/projects/<prj_id>/` : le `log.jsonl` chaîné par hachage, `session.json`, `snapshots.json`, l'historique
du projet et les tables des fichiers de mission. Le tableau complet des fichiers, les écritures atomiques, les
fichiers abîmés et la migration depuis la 0.6 sont dans [Le serveur](server.fr.md#data-folder).

Ce qui compte pour la synchro :

- `session.json` porte réglages, hachage du mot de passe, hôte, rôles, hachages des jetons de reprise et branches.
- Au redémarrage, une session se recharge au premier contact avec son mot de passe, ses rôles et ses branches.
- `head` et `seq` de chaque branche sont reconstruits à partir des ops : `seq` reste sans trou.
- Une session sans personne de connecté pendant 10 minutes est déchargée de la mémoire (`EEM_IDLE_MS`). Elle se recharge depuis le disque à la prochaine arrivée.
- Fermer une session déplace son projet dans `trash/`, purgé au bout de 7 jours.

<a id="presence"></a>
<a id="what-does-presence-carry"></a>

## Que transporte la présence ?

Sélection, édition, caméra et indice de verrou, tenus en mémoire seulement (`server-rs/src/presence.rs`). La présence
n'est jamais écrite sur disque et disparaît à la déconnexion.

| Côté | Cadence |
|---|---|
| Client | 4 fois par seconde au plus, seulement quand quelque chose change ; une mise à jour plus rapide est fusionnée, pas perdue |
| Serveur | diffuse 2 fois par seconde |

<a id="desync-repair"></a>
<a id="how-is-a-desync-found-and-repaired"></a>

## Comment une désynchro est-elle repérée et réparée ?

Chaque client calcule de temps en temps l'empreinte de sa scène et la compare au repli du serveur à la même révision.
En cas d'écart, il demande quelles entités diffèrent et ne répare que celles-là.

Une désynchro arrive quand Eden refuse une écriture, qu'un script change quelque chose dans le dos d'EEM, ou qu'un
attribut de mod ne relit pas ce qu'on y a écrit.

```mermaid
sequenceDiagram
  participant C as Client (Eden)
  participant S as Serveur
  C->>S: sync.verify { revision, digest }
  S-->>C: sync.mismatch { revision, expected }
  loop pages de 200
    C->>S: sync.digests { revision, offset }
    S-->>C: sync.digests.page { entries: [{ id, d }] }
  end
  Note over C: comparaison avec ses propres lignes :<br/>divergentes, manquantes, en trop
  C->>S: sync.entities { ids } (lots de 40)
  S-->>C: sync.entities.page { entities, absent }
  Note over C: réapplication capture suspendue,<br/>sauvegarde locale, suppression du surplus
```

Les bornes côté serveur de ces messages (taille des pages, ids par demande, limites de fréquence) sont dans
[Protocole](protocol.fr.md).

<a id="when-does-a-client-verify"></a>

### Quand un client vérifie-t-il ?

Seulement une fois calme : boîte de réception et file de resynchro vides, aucune capture en attente, aucune op envoyée
par lui dans les 3 dernières secondes. `sync.verify` envoie une empreinte pour toute la mission, et seul
`EEM_fnc_syncWatch` (boucle d'images) l'envoie.

| Quand | Vérification |
|---|---|
| Après une arrivée | 5 s plus tard |
| Pendant l'édition | toutes les 25 révisions appliquées, puis toutes les 60 s après un changement |
| Tant que les écarts se répètent | toutes les 15 s, en doublant jusqu'à 240 s |
| Après une restauration, une resynchro ou la fin d'un aperçu Eden | tout de suite |

<a id="what-does-a-heal-do-on-syncmismatch"></a>

### Que fait une réparation sur `sync.mismatch` ?

1. `EEM_fnc_healStart` (`sync.digests`) parcourt les empreintes par entité du serveur à la révision vérifiée, par pages de 200.
2. `EEM_fnc_healOnDigests` les compare avec `EEM_fnc_healLocal`, qui construit la même ligne que `EEM_fnc_stateDigest`.
3. Les ids divergents ou manquants sont demandés avec `sync.entities`, par lots de 40. Les ids locaux que le serveur n'a pas sont en trop.
4. `EEM_fnc_healApplyEntity` réapplique l'état de référence par `EEM_fnc_applySingle` : il crée les entités manquantes et applique position et attributs aux entités divergentes.
5. La capture est suspendue pendant l'application : rien ne repart vers le serveur.
6. `EEM_fnc_healFinish` écrit une sauvegarde locale (`EEM_fnc_backupNow` avec `heal`) et supprime les entités en trop.
7. Le RPT affiche `[EEM] heal: N entities repaired`. Le joueur n'est prévenu que si quelque chose a été réparé.
8. Puis les liens : `EEM_fnc_healLinks` compare l'empreinte des liens que portent les pages avec celle de ce PC, et
   les parcourt quand elles diffèrent (plus bas).

<a id="what-keeps-a-heal-from-doing-damage"></a>

### Qu'est-ce qui empêche une réparation de faire des dégâts ?

- Une entité convergente n'est jamais touchée, et le scénario n'est jamais vidé.
- Une entité en trop sur laquelle ce client a une op à lui est gardée : ce peut être une création encore en route.
- La réparation s'arrête si le client a dépassé la révision vérifiée pendant le parcours. La vérification suivante recommence.
- Une réparation par 30 s côté client ; une réparation occupée depuis plus de 25 s est abandonnée. Un parcours d'empreintes par 5 s et par client côté serveur.
- `sync.digests` pour une révision au-delà de la tête répond `resync.required`, et le client demande un instantané.

<a id="how-are-links-repaired"></a>

### Comment les liens sont-ils réparés ?

L'empreinte complète finit par les liens (`#type|from|to;...`), et les pages par entité n'en portent aucun. Avant la
0.7.0, deux PC qui différaient d'un lien échouaient à chaque vérification pendant que la réparation annonçait
`divergent=0` (session à deux PC, 0.7). Un serveur qui a la fonction `linkDigests` met maintenant l'empreinte de ses
liens (`links`) et leur nombre (`linksTotal`) sur chaque page d'entités.

1. `EEM_fnc_healOnDigests` garde le `links` de la page. Une fois les réparations d'entités en file,
   `EEM_fnc_healFinish` appelle `EEM_fnc_healLinks` `start`.
2. `start` calcule l'empreinte des liens de cet Eden comme `EEM_fnc_stateDigest` : les clés de `EEM_fnc_connKeys`
   (un `Sync` avec ses deux bouts triés), triées, jointes par `;`, puis `EEM_fnc_djb2hex`. Même empreinte : rien de
   plus n'est envoyé.
3. Différente : il demande `sync.digests { part: "links", offset, limit: 500 }` jusqu'à `done`. Les lignes arrivent
   dans l'ordre de l'empreinte.
4. Le plan compare les deux ensembles. Un lien que le serveur a et qu'Eden n'a pas est ajouté, un lien qu'Eden a et
   que le serveur ne liste pas est retiré, les deux par `EEM_fnc_applySingle` (`connection.add` / `connection.remove`,
   capture suspendue).
5. Le RPT affiche `[EEM] heal links: ...` avec chaque compte, et le joueur voit `msg.healLinks` seulement quand un
   lien a été réparé.

Les garde-fous sont ceux de la réparation d'entités, plus les siens :

- Le parcours est abandonné si le client a dépassé la révision vérifiée, si une application tourne, si une capture
  attend, si une op à lui est partie dans les 3 dernières secondes, ou si la question de changement de mission
  attend. Tout cela est revérifié après la dernière page.
- Un lien que ce PC a changé sans l'avoir encore envoyé n'est pas touché. Retiré ici mais encore dans
  `EEM_connBaseline` : pas remis. Ajouté ici et absent de celle-ci : pas retiré.
- Un lien dont un bout n'existe pas encore ici est sauté (la réparation d'entités le crée, la vérification suivante
  le relie). De même pour un lien qu'Eden déduit seul (le groupe d'une unité, `EEM_fnc_connDerived`).
- Au plus 100 ajouts et 100 retraits par parcours, et 20000 lignes lues. Une page à un décalage inattendu arrête le
  parcours.
- Côté serveur, un parcours depuis le décalage 0 par seconde et par membre. Un refus (`heal-rate-limited`) termine le
  parcours en attente, et la vérification suivante recommence.

`tests/digest_canon.test.ts` vérifie contre le vrai serveur que l'empreinte SQF égale celle du serveur et que le
parcours rend chaque ligne dans l'ordre de l'empreinte. Les autotests AT360 à AT364 couvrent le plan, l'empreinte et
l'aiguillage des pages.

<a id="what-does-the-digest-cover"></a>

### Que couvre l'empreinte ?

Classe, position, rotation, nom, description et liens. Elle ne couvre ni l'ordre des routes, ni `x.*`, ni `a.*`, ni
les places d'équipage, ni les attributs de mission.

Les entités `Layer` et `Comment` sont hors de l'empreinte et des pages de réparation. Un client antérieur à la 0.6.0
refuse leur création sans classe, et converge quand même sur le reste.

<a id="coverage-by-eden-category"></a>
<a id="which-eden-categories-sync-and-through-what-code"></a>

## Quelles catégories d'Eden se synchronisent, et par quel code ?

Toutes passent par les deux mêmes tuyaux ; seuls le lecteur qui capte et l'écrivain qui applique changent. Quand
« X ne se synchronise pas », regardez d'abord le tableau complet plus bas.

| Tuyau | Chemin |
|---|---|
| Capture | `EEM_fnc_captureTick` (boucle d'images), puis `EEM_fnc_captureDiff` contre la référence par entité de `EEM_fnc_snapshotLocal` |
| Parcours de référence | `all3DENEntities` avec les types `Object, Group, Trigger, Logic, Waypoint, Marker` |
| Calques et commentaires | leur propre capture, `EEM_fnc_lcCapture` |
| Application | `EEM_fnc_drainInbox`, `EEM_fnc_applyRemoteOp`, `EEM_fnc_applyOrdered`, puis `EEM_fnc_applyDispatch` |

<a id="which-reader-captures-which-attribute"></a>

### Quel lecteur capte quel attribut ?

| Lecteur | Clés |
|---|---|
| `EEM_fnc_extRead` | `x.*`, liste typée dans `EEM_fnc_extSpec` |
| `EEM_fnc_genCapture`, `EEM_fnc_genRead` | `a.*`, parcours de config de `Cfg3DEN` (`EEM_fnc_attrSpec`) |
| `EEM_fnc_crewRead` | `x.crew` |
| `EEM_fnc_captureConns`, `EEM_fnc_connRaw` | liens |
| `EEM_fnc_missionPoll`, `EEM_fnc_captureMission` | attributs de mission listés par `EEM_fnc_missionAttrList` |

Chaque attribut Object, Group, Trigger, Waypoint, Logic et Marker est couvert : par le relevé (position, rotation,
classe, nom, description, init), la liste `x.` ou le parcours générique `a.`. L'attribut de point de passage `order`
est exclu exprès.

Attributs par type dans la config du jeu (`Cfg3DEN >> <kind> >> AttributeCategories`) : Object 43, Group 10,
Trigger 26, Waypoint 23, Logic 14, Marker 11, Layer 3, Comment 4.

<a id="what-is-tested-and-what-is-not"></a>

### Qu'est-ce qui est testé, et qu'est-ce qui ne l'est pas ?

La concurrence côté serveur est couverte par `tests/layers_comments.test.ts`. Deux éditeurs sur une entité reçoivent
chacun un accusé, et chaque repli finit sur la révision la plus haute. Une rafale de 250 créations reçoit une réponse
pour chaque op.

Aucun test ne pilote ces scénarios côté Eden :

- une modification distante pendant un glisser local ;
- un `mission.replace` en pleine édition ;
- une reconnexion avec des modifications en attente.

??? info "Chaque catégorie d'Eden : capture, application, tests, limites"
    | Catégorie Eden | Capturé par | Appliqué par | Tests | Limites |
    |---|---|---|---|---|
    | Objets (unités, véhicules, décors) : création, suppression, déplacement, rotation, nom, init, états spéciaux, équipement, textures | `captureDiff`, `makeCreateOp`, `makeUpdateOps`, `genCapture`, `crewRead` | `applyCreate`, `applyTransform`, `applyAttribute`, `applyType`, `genWrite` (filtré par la spec), `crewApply` | AT1, AT2, AT3, AT6a, AT24, AT74, AT76, AT77a/b, AT81a, AT100a/b, AT101b | les noms `a.*` dépendent de la config installée (`EEM_fnc_attrAudit`) |
    | Véhicule créé par une op distante | la création de l'expéditeur | `create3DENEntity` avec `isEmpty`, donc Eden n'y place aucun équipage à lui ; un équipage qui arrive quand même est supprimé avec son groupe vide avant la capture | AT99g | un drone d'un pair reçoit son IA depuis les unités `uavpilot` de l'expéditeur, créées et placées par `moveIn*` : non mesuré |
    | Unité dans un véhicule (équipage ou passager) | `x.crew` de l'unité, `crewRead` (`objectParent`, `fullCrew`) | `crewApply` (`moveIn*`, `moveOut`), mis de côté tant que le véhicule n'existe pas. Une place tenue par une unité non enregistrée est libérée ; un occupant enregistré passe à une place libre ; le résultat est relu tout de suite et 0,5 s plus tard | `tests/crew_sync.test.ts`, AT99d, AT99h | Eden n'a pas de connexion d'équipage : une place est un attribut, pas un lien. Hors empreinte. On ne sait pas si une place `moveIn*` survit à un enregistrement puis un rechargement |
    | Copier-coller | les entités collées ne sont pas enregistrées : `snapshotLocal` leur donne des UUID neufs et elles partent comme des créations | application ordinaire | AT81a/b, AT81c/d (SKIP quand rien n'est collé sous le curseur) | Ctrl+glisser pour dupliquer n'a pas d'action scriptable : même chemin de capture, aucun test |
    | Groupes : création, camp, indicatif, mode de combat, comportement, formation, vitesse, chef, appartenance | `captureDiff` (`x.*`, `x.leader`), `captureConns` (lien `Group`) | `applyCreateGroup`, `groupAdopt`, `applyConnAdd`, `groupLeader` (`selectLeader`, mis de côté tant que l'unité n'est pas membre) | AT60a-f, AT64c, AT80a/b, AT88b, AT118 | le moteur limite les groupes à 288 par camp ; `EEM_fnc_groupBudget` prévient à 250 |
    | Déclencheurs : création, zone, activation, propriétaire, type, délai, condition et instructions | `captureDiff` (`x.*`), `captureConns` | `applyCreate`, `applyAttribute`, `applyConnAdd` | AT63, AT63a/b/c, AT310a, AT316 ; `tests/trigger_sync.test.ts` | Eden donne la rotation d'un déclencheur en un seul nombre. `EEM_fnc_hashEntity` envoie `[0,0,dir]` et `EEM_fnc_setAttrAny` réécrit le nombre. Les clés de code ne passent qu'avec la synchro du code |
    | Liens déclencheur-déclencheur, module-module et module-déclencheur | `connRaw` (déclencheurs et logiques sont des objets pour `resolveAny`) | `applyConnAdd` | AT316a-d ; `tests/sync_gaps.test.ts` | si AT316 échoue dans le moteur, le manque est réel |
    | Points de passage : création, classe, position, type, attributs, liens | `captureDiff`, `captureConns`, `entity.type` pour le type | `applyCreateWaypoint` (mis de côté tant que le groupe n'existe pas), `applyWpType` (`itemClass` avec relecture, sinon un point de passage du nouveau type est ajouté et vérifié, puis l'ancien est supprimé, l'UUID réenregistré, les attributs et liens copiés, et le rang rétabli par `wpEnsureRank`), `applyConnAdd` | AT61b/c/e, AT97a/b | attributs de code seulement avec la synchro du code |
    | Modification d'un point de passage dont la création attend son groupe | intégrée à la création en attente par `applyDispatch` (position, rang, attributs, type) ; une suppression l'abandonne | | AT318 | |
    | Ordre de la route (insertion au milieu, réordonnancement) | rang dense `wpIndex` (`EEM_fnc_wpRouteIndex`) ; un réordonnancement part en `entity.transform { wpIndex }` (`EEM_fnc_wpOrderOps`) | `EEM_fnc_wpEnsureRank` écrit l'attribut `order` d'Eden, relit la route, et sinon supprime puis recrée la fin de la route à partir du premier rang faux. UUID, attributs et liens sont gardés. Tourne à la création, à l'écho, au réordonnancement, sur la queue d'ops, au rejeu, à la restauration et à la resynchro | AT97a/b, AT98, AT98a-h, AT317 ; `tests/waypoint_order.test.ts`, `tests/waypoint_live_order.test.ts`, `tests/sync_gaps.test.ts` | le serveur tamponne le rang. L'ordre de la route est hors empreinte. `EEM_fnc_genWrite` refuse un `a.order` venu d'un client plus ancien. On ne sait pas si `order` commence à 0 ou à 1 |
    | Systèmes (modules, `Logic`) : création, arguments | `captureDiff`, `genCapture` | `applyCreate`, `genWrite` | AT76 ; `tests/generic_attrs.test.ts` | le code `Init` d'un module seulement avec la synchro du code |
    | Marqueurs : création, texte, forme, taille, motif, couleur, opacité, direction | `captureDiff` (`x.*` et rotation en `[0,0,dir]`) | `applyCreate`, `extWrite` | AT62, AT62a-d | |
    | Icône (classe) d'un marqueur | `entity.type` avec la classe du marqueur | `EEM_fnc_markerSetClass` : `itemClass` avec relecture, sinon le marqueur est recréé avec ses champs et l'UUID réenregistré ; un échange local devient un seul `entity.type` (`EEM_fnc_swapPairs`) | AT315a/b ; `tests/sync_gaps.test.ts` | la recréation est le chemin attendu |
    | Calques en tant qu'entités : création, renommage, suppression, visibilité, verrou | type `Layer` (classe `""`), `lcCapture` : `name`, `x.visibility`, `x.transformation` | `EEM_fnc_lcApply` : `add3DENLayer` (un calque local du même nom est adopté), `set3DENAttribute`, `remove3DENLayer`, chacun relu | AT290a-g, AT291c ; `tests/layers_comments.test.ts` | le parent d'un calque n'est pas lu : les calques imbriqués arrivent au premier niveau. L'appartenance passe toujours par `a._layer` (`EEM_fnc_layerApply`) |
    | Commentaires : création, modification, déplacement, suppression | type `Comment` (classe `""`) : `name`, `description`, `position` | `lcApply` : `create3DENEntity ["Comment", "", pos]`, `set3DENAttribute`, `delete3DENEntities`, relus | AT291a/b ; `tests/layers_comments.test.ts` | la forme `Comment` de `create3DENEntity` n'est pas mesurée. La rotation n'est pas synchronisée |
    | Attributs de mission : Environnement, Renseignements, Scénario (le briefing : titre, auteur, présentation, écran de chargement), Multijoueur (réapparition, réanimation, résumé), Nettoyage, sections des mods | `missionPoll` toutes les 2 s, `captureMission`, liste de `missionAttrList` | `applyMissionAttr` (filtre `attrAllowed`) ; une valeur d'Environnement distante est montrée tout de suite (`EEM_fnc_envPreview`) | AT7, AT16b, AT51, AT95a/b/c, AT96a, AT101d, AT350-AT354 | `Preferences` et `EEM_*` ne passent jamais. Les attributs de code seulement avec la synchro du code ; le client utilise la liste de mots du serveur (`EEM_fnc_isCodeKey`). `set3DENMissionAttribute` peut ne pas tenir dans une mission non enregistrée (AGENTS.md 4.9) |
    | Changement de mission en cours de session | `missionHold` arrête capture et application ; `missionShare` envoie `mission.replace` ; la réponse sème la mission en créations | `onMissionReplaced` : même terrain, semis ; autre terrain, détaché, `dockWorldWarn`, puis `worldFollow` après 8 s. Déplacée par un fichier importé (`reason: "import"`) : question ou note, jamais suivie toute seule | AT128, AT130, AT131, AT133, AT436 ; `tests/mission_replace.test.ts`, `server-rs/tests/imports.rs` | une mission non enregistrée est enregistrée par `do3DENAction "MissionSave"` (`EEM_fnc_missionSave`) |
    | Scène présente avant la première op | une session vide reçoit la scène de l'hôte (ou d'un admin) en créations (`onSessionState`, `EEM_fnc_seedAllowed`) ; la scène locale d'un éditeur est gardée, pas envoyée, et l'éditeur est prévenu | application ordinaire chez les arrivants | AT130 ; `tests/mission_replace.test.ts` | |
    | Première modification après une arrivée | la référence est adoptée à l'arrivée, donc la première modification locale est capturée | | | |
    | Fichiers du dossier de mission (`briefing.html`, `description.ext`, `stringtable.xml`, images) | surveillance de l'extension, voir [Fichiers de mission](#mission-files) | extension | `tests/mfiles.test.ts`, `tests/mfile_session.test.ts`, `extension/mfile_selftest.py` | les fichiers ne sont pas des ops : pas d'annulation, hors empreinte |
    | Synchro des fichiers sans l'enregistrement de l'hôte | `EEM_fnc_mfileBind` passe le nom de la session pour un membre qui a le droit de modifier ; l'extension annonce `mfile.mission` pour un non-hôte seulement si rien n'est annoncé et que la mission ouverte est enregistrée sous ce nom | le serveur verrouille la première annonce ; les autres se lient quand ils enregistrent sous ce nom | `tests/mission_lock.test.ts`, `extension/mfile_selftest.py` | |
    | Copie de référence | après un enregistrement local, `EEM_fnc_refPublish` (décision `EEM_fnc_refPublishDecide`) copie `mission.sqm` vers `eem_reference/mission_reference.sqm` ; l'hôte toujours, un autre membre seulement s'il n'y a pas de référence ou si elle a plus de 10 min ; au plus une fois par 2 min et par PC | un fichier de mission ordinaire, jamais chargé par Eden | AT138 ; `tests/mfiles.test.ts`, `tests/mission_lock.test.ts` | |
    | Copie sur ce PC | voir [Copie sur ce PC](#local-copy) | chaque Eden écrit son propre `.sqm` | AT135, AT136 ; `tests/mission_file.test.ts` | les entités mises de côté dont le contenu manque ne sont pas dans la copie |
    | Départ de l'hôte | `session.closed` (`host-left`, `server-stopping`) ou 20 s sans socket sur une session embarquée (`EEM_fnc_hostGoneWatch`) ; décision `EEM_fnc_hostGoneDecide` | `EEM_fnc_hostGone` : copie sur ce PC enregistrée si permis, un message, session quittée sur ce PC seulement, socket fermé | AT137 ; `tests/mission_lock.test.ts` | un serveur dédié ou LAN qui s'arrête garde la session. Sur un serveur à projets, l'hôte peut plutôt passer le projet à un successeur ([PROJECTS.md](../PROJECTS.md), section 10) |
    | Mods manquants | `EEM_fnc_requiredMods` ajoute `workshopId` à `requiredMods` | `EEM_fnc_missingModsOpen` ouvre au plus 5 pages du Workshop par `url.workshop` de l'extension ; un mod sans id est seulement nommé | AT139, AT140 ; `extension/mfile_selftest.py` | les objets d'un mod manquant sont mis de côté |
    | Fiches de compatibilité et passerelles des mods ([mod-compat.fr.md](mod-compat.fr.md)) | `compatScan` (`CfgEEMCompat`, `CfgEEMCompatOfficial`), règles et `neverSend` dans `genRead` et `missionAttrSnap`, export des passerelles dans `compatBridge` (boucle, section `EEMCompat`), équipement des soldats sélectionnés dans `loadoutWatch` | `genWrite` et `applyMissionAttr` consultent `compatRule`, gardent tels quels les attributs inconnus (`EEM_genHeld`, ajoutés à la pré-image d'une suppression), puis `compatRefresh` ; import des passerelles par `compatCall` (Deformer : les fonctions de son addon officiel, `addons/deformer`) ; interrupteur par PC `compatAddonSet` | AT201-AT215 ; `tests/compat_tools.test.ts`, `tests/compat_settings.test.ts` | la politique `compatCode` décide quelles fonctions de mods tournent. Les passerelles à état complet suivent « le dernier qui écrit gagne » |

<a id="briefing-and-settings"></a>

## Le briefing, les réglages et le résultat des outils sont-ils tous partagés ?

Tout ce qu'un auteur de mission écrit dans la mission l'est ; ce que chaque joueur a réglé pour lui ne l'est pas.
Mesuré contre la config du jeu (`3den.pbo`, `Cfg3DEN >> Mission`, 3den Enhanced 8.8.4 et CBA 3.20.0) le 2026-12-15.

| Quoi | Partagé ? | Par | Preuve |
|---|---|---|---|
| Attributs > Général : titre, auteur, texte et image de présentation, écran de chargement, `OnLoadMission`, briefing et débriefing, interface, sauvegarde, console de débogage | oui | `missionAttrList` parcourt chaque section de `Cfg3DEN >> Mission` sauf `Preferences` (27 noms Scenario) | AT95a, AT350 |
| Renseignements : date, heure, météo et prévision (23 noms) | oui, montré tout de suite | idem, `EEM_fnc_envPreview` | AT7, AT95a, AT350 |
| Multijoueur : type de partie, joueurs, réapparition et ses modèles, réanimation, résumé (23 noms) | oui | idem | AT350, AT352 |
| Nettoyage et simulation dynamique (16 noms) | oui | idem | AT350, AT351 |
| `Scenario.Init` et chaque attribut de mission à éditeur de code (1 du jeu, 53 de 3den Enhanced : ses champs de gestionnaires d'évènements) | seulement avec la synchro du code de la session et l'accord de ce PC pour ses scripts (`EEM_fnc_codeConsent` règle `EEM_allowInit`) | le filtre du code (`attrAllowed`, `EEM_missionCodeAttrs`) | AT95c, AT353 (tous passent avec `EEM_allowInit`, tous refusés sans), AT354 |
| Attributs de mission des autres mods | oui, niveau 1, sous le même filtre | `missionAttrList`, `attrAllowed` | AT95b |
| Réglages de mission CBA (Options des addons, onglet Mission), dans les deux sens, en direct | oui, réglage par réglage, les réglages texte seulement avec la synchro du code | l'addon officiel CBA (`addons/cba`, passerelle par clé toutes les 2 s) | AT205, AT227-AT232 |
| Modules de briefing et de tâches (entrée de journal, créer une tâche, état de tâche) et leurs arguments | oui | `a.*` générique (`attrSpec` lit `CfgVehicles >> <classe> >> Arguments`) ; un texte avec un lien `<execute` attend la synchro du code | aucun cas dédié (AT76 couvre un attribut de mod, AT231 les arguments des modules CBA) |
| `briefing.html`, `description.ext`, `stringtable.xml`, images | oui, comme fichiers de mission | le canal des fichiers de mission | `tests/mfiles.test.ts` |
| Lignes de titre (`AttributeSystemSubcategory`), `AppId`, `AssetType` | listés, envoyés si Eden donne une valeur | idem | aucune nécessaire |
| `Preferences` (vitesse de caméra, groupement auto, sauvegarde auto...) | jamais comme donnée de mission | hors de `missionAttrList` et refusés par `attrAllowed` | AT350 |
| Son, vidéo, commandes, options du jeu, difficulté, réglages client de CBA | jamais | rien ne les lit | voulu |

### Que porte « Partager mes préférences » ?

Le réglage de l'éditeur d'un joueur, proposé aux autres et appliqué seulement sur le PC d'un joueur qui l'accepte
(Membres > Préférences de l'éditeur, [le panneau](../user/panel.fr.md)). Rien ne change seul sur un autre PC.

| Élément | Où |
|---|---|
| Les éléments, et comment chacun est lu et écrit | `EEM_fnc_eprefItems` : pas de grille pour déplacer, tourner et mettre à l'échelle (`get3DENGrid` / `set3DENGrid`), les trois interrupteurs de grille, le mode vertical, l'aimantation à la surface (celle des points de passage reste en dehors : mesuré par AT355, Eden ne laisse pas un script la changer) (`get3DENActionState`, écrits par `do3DENAction` seulement quand l'état diffère), vitesses de caméra, hauteur de caméra, groupement auto, compositions dans un calque (`Preferences` par `get/set3DENMissionAttribute`) |
| Laissés de côté | sauvegarde auto, chargement auto, sauvegarde binarisée, recompilation des fonctions, environnement, carte et position au départ, dossiers de mission : ils décident comment ce PC enregistre ou démarre, pas comment on édite |
| Offre | `EEM_fnc_eprefShare` envoie `prefs.offer { items: [[id, valeur], ...] }`, au plus une toutes les 10 s, seulement à un serveur qui annonce la fonction `prefsOffer` |
| Réception | `prefs.state` dans `EEM_fnc_dispatchMsg`, `EEM_fnc_onPrefsOffer` : une notification Eden, l'offre attend dans `uiNamespace` `EEM_eprefPending` avec ses changements (`EEM_fnc_eprefDiff` : éléments connus, de la bonne forme, différents ici) |
| Réponse | `EEM_fnc_eprefAnswer` : accepter, pas maintenant (cette offre n'est plus jamais proposée), jamais (plus d'offre de ce joueur), ignorer les offres (profil `EEM_eprefOffersOff`) |
| Retour arrière | avant d'accepter, les valeurs qui changent vont dans le profil `EEM_eprefBackups` (date, qui, valeurs ; 5 gardées, enregistrées tout de suite) ; Remettre mes préférences écrit la plus récente et la retire |
| Écriture | `EEM_fnc_eprefWrite` relit chaque valeur ; un refus est nommé au joueur |
| Tests | AT355 mesure chaque élément (lire, écrire une autre valeur, relire, remettre), AT356 la liste des changements, AT357a-e tout le parcours de réponse par le dispatch |

Le relais demande le serveur : sans la fonction `prefsOffer` dans `features` (et `prefs.offer` dans ses `CLIENT_KINDS`),
le bouton dit que le serveur ne transmet pas les offres et n'envoie rien.

### Le résultat des outils de l'éditeur arrive-t-il aux autres ?

Oui, quand il finit dans les attributs, entités ou liens d'Eden, ce que fait chaque outil vérifié. Ce qui change,
c'est ce qui réveille la capture : une entrée d'historique, ou la surveillance des comptes (`EEM_fnc_countSig`, deux
fois par seconde, chaque catégorie, calques et commentaires compris depuis 0.7.0). Lu dans 3den Enhanced 8.8.4
(`enh_main.pbo`) et `3den.pbo`.

| Outil | Écrit par | Réveille la capture |
|---|---|---|
| 3den Enhanced : aligner, espacer, orientation, placement (ligne, cercle, grille, remplissage), garnison, noms en lot, simulation / objet simple / IA, déplacer vers un calque, apparence de véhicule, pylônes, stockage d'équipement | `set3DENAttribute`, `create3DENEntity`, `add3DENConnection`, `set3DENLayer` dans `collect3DENHistory` | historique |
| 3den Enhanced : appliquer un équipement, retirer l'équipement ; Arsenal du jeu et sa remise à zéro | `setUnitLoadout` / `clear3DENInventory`, puis `save3DENInventory`, sans historique | `EEM_fnc_loadoutWatch` pour les soldats sélectionnés (8 au plus) ; un véhicule ou une caisse remis à zéro, ou un soldat plus sélectionné, attend la capture suivante |
| 3den Enhanced : supprimer l'équipage | supprime et recrée le véhicule | historique et comptes (les autres voient une suppression et une création) |
| 3den Enhanced : supprimer les calques vides | `remove3DENLayer` | comptes (calques) |
| 3den Enhanced : gestionnaire d'attributs de scénario | `set3DENMissionAttributes` | la lecture des attributs de mission (2 s) |
| 3den Enhanced : éditeur de briefing, exports, mesure, changer l'heure, herbe | presse-papiers, profil, la vue locale | rien à partager : la mission ne change pas |
| Jeu : coller, coller à la position d'origine | moteur, sans historique (mesuré en 0.6.0) | comptes |
| Jeu : poser au sol, niveler, hauteur de vol, mettre en formation, coller les attributs, lier, calques, commentaires | actions du moteur | historique (pas mesuré un par un) |

Effets connus, non corrigés : la garnison (ancienne forme) et le placement « remplissage » de 3den Enhanced créent un
déclencheur d'aide (`ENH_Garrison_AreaHelper`, `ENH_PlacementTools_AreaTrigger`) envoyé comme tout déclencheur et
supprimé à la fermeture de l'outil, et l'ancienne garnison supprime chaque déclencheur de ce texte, celui d'un autre
compris. L'attribut de calque `ENH_DefaultLayer` n'est pas partagé : `EEM_fnc_lcCapture` ne lit que le nom, la
transformation et la visibilité d'un calque. Les deux sont dans
[Quelles modifications restent en arrière ou arrivent en retard ?](#which-edits-are-known-to-stay-behind-or-arrive-late).

### Quels liens sont partagés ?

Tous ceux d'Eden : `Sync`, `Group`, `TriggerOwner`, `WaypointActivation`, `RandomStart`, et les types propres d'un mod
(`ENH_AttachObject`, `ENH_AttachMarker` de 3den Enhanced) : `EEM_fnc_connRaw` lit chaque type que donne
`get3DENConnections`, et le serveur accepte tout nom de type. AT316 couvre `Sync` entre déclencheurs et modules,
AT359 les trois autres.

<a id="changes-that-are-not-shared"></a>
<a id="changes-that-are-not-shared-which-edits-stay-on-this-pc"></a>

## Modifications non partagées : lesquelles restent sur ce PC ?

Celles retenues exprès (verrou du code, fiche, bornes de taille, rôle, terrain) et les valeurs reçues que ce PC
n'écrit pas. Le détecteur de non-partage liste chacune. Il n'ajoute aucun parcours de la mission : il se branche sur
les lectures et écritures qui ont déjà lieu.

| Source | Où elle est vue | Raisons |
|---|---|---|
| un attribut générique retenu par le verrou du code, une fiche ou les bornes de taille | `EEM_fnc_genRead` publie ce qu'il retient (`EEM_genDrops`) ; `EEM_fnc_genCapture` le passe à `EEM_fnc_unsyncedSeen` | `code_off`, `rule`, `never_send`, `too_large` |
| un attribut au-delà du plafond par classe de `EEM_fnc_attrSpec` (300) | `attrSpec` garde les noms (`EEM_attrSpecDropped`) ; `unsyncedSeen` les lit pour ces classes seulement | `spec_cap` |
| `init` modifié alors que la synchro du code est désactivée | `EEM_fnc_makeUpdateOps` | `code_off` |
| un attribut de mission retenu | `EEM_fnc_missionAttrSnap` (`EEM_missionDrops`), `EEM_fnc_captureMission` | `code_off`, `rule`, `never_send`, `too_large`, `not_allowed` |
| une op locale refusée par le serveur | `op.rejected` dans `EEM_fnc_dispatchMsg`, l'op retrouvée dans `EEM_myOps` | `locked`, `code_rejected`, `detached` |
| une modification refusée à cause du rôle | `error { code: "op-denied" }` qui nomme une op (une restauration ou un enregistrement refusé n'est pas une modification) | `viewer`, ou `edits_off` pour un éditeur |
| une modification faite sur un autre terrain | `EEM_fnc_unsyncedTick` (`EEM_detached`) | `detached` |
| une valeur reçue non écrite ici | `EEM_fnc_genWrite`, `EEM_fnc_applyMissionAttr` | `remote_code_off`, `remote_rule`, `remote_too_large`, `remote_mod_missing` |
| écarts permanents (pas des modifications, hors pastille) | construits par `EEM_fnc_unsyncedList` depuis `EEM_missing` et la liste des mods | `missing_content`, `addon_off`, `mod_no_addon` |

La liste fixe est `EEM_fnc_unsyncedReasons`. `tests/unsynced_reasons.test.ts` vérifie que chaque raison est traduite
et enregistrée quelque part.

<a id="how-does-the-detector-decide-a-row"></a>

### Comment le détecteur décide-t-il d'une ligne ?

Il compare une empreinte de chaque valeur retenue à la valeur que les autres détiennent. La première lecture adopte
sans rien enregistrer : rejoindre une mission pleine de valeurs retenues n'enregistre rien.

- Ombre : par entité (et pour la mission), `EEM_unsyncedShadow` garde une empreinte (`hashValue`) de chaque valeur retenue telle que les autres la détiennent.
- Une valeur déjà envoyée (synchro du code désactivée ensuite) prend la valeur envoyée comme référence.
- Une ligne est enregistrée quand l'empreinte diffère de la référence.
- Une ligne est retirée quand la valeur y revient, quand une valeur reçue est ensuite écrite, ou quand l'entité a disparu.
- Une ligne est aussi retirée quand la valeur est envoyée : synchro du code activée, `genCapture` envoie une clé absente de sa base, et `EEM_fnc_codeSweep` envoie chaque `init`.

<a id="which-values-are-never-reported"></a>

### Quelles valeurs ne sont jamais signalées ?

Les valeurs qui changent toutes seules. Une telle valeur est rétrogradée pour la session (`EEM_unsyncedSelf`) et
jamais signalée.

- Un changement sans événement d'historique de l'utilisateur depuis la lecture précédente de l'entité vient de lui-même. `EEM_userEditAt` est posé par `EEM_fnc_captureOnHistory` hors application distante.
- Une valeur qui change plus de 6 fois par minute (`EEM_unsyncedChurnMax`) est rétrogradée aussi.
- La mission n'a pas d'événement d'historique fiable : seule la règle de fréquence s'y applique.
- Aucune liste d'exclusion n'est codée en dur : aucune n'a été mesurée. L'autotest journalise ce qu'il rétrograde.

<a id="where-are-the-rows-kept-and-who-sees-them"></a>

### Où sont gardées les lignes, et qui les voit ?

Dans `uiNamespace` `EEM_unsynced`, qui survit à un aperçu. Seules des empreintes sont stockées, jamais les valeurs :
le paquet de rapport peut porter le résumé.

Chaque ligne a pour clé `scope|prop` : une valeur n'est listée qu'une fois.

| Élément | Règle |
|---|---|
| Taille | 100 lignes au plus (`EEM_unsyncedCap`), la plus ancienne retirée |
| Remise à zéro | une nouvelle session ou mission le vide |
| Expiration | les refus serveur d'une modification que la réparation a déjà défaite (`locked`, `viewer`) expirent après 5 minutes |
| Avis dans le chat | une ligne par série : 2 s après la dernière ligne nouvelle, au plus toutes les 2 minutes |
| Interrupteur de l'avis | `profileNamespace` `EEM_unsyncedNotify`, réglé par `prefs.set { unsyncedNote }` |
| Panneau | `EEM_fnc_unsyncedList` (lignes), `uiNamespace` `EEM_unsyncedCount` (pastille), `EEM_fnc_unsyncedClear`, `EEM_fnc_unsyncedFocus` |
| Paquet de rapport | `["summary"] call EEM_fnc_unsyncedList` : comptes par raison seulement |

??? info "Ce que coûte le détecteur"
    Seulement du travail sur les lectures que `genCapture` fait déjà dans son budget (`EEM_genBudgetSec`), un
    `hashValue` par valeur retenue, et un rangement à 2 Hz. `AT269` le mesure sur 500 et 2000 entités.

    Les entités sélectionnées sont lues à chaque passe hors budget : cette lecture saute le détecteur. Un balayage
    (après un événement d'historique) les relit avec lui, en premier et dans le budget. `AT269b` vérifie les deux.

    `genRead` lit chaque attribut avec `get3DENAttribute` dans sa propre boucle. Il n'appelle `compatRule` que si
    une fiche nomme l'attribut (ou, code désactivé, si une valeur tableau contient un lien `<execute`).

    Le dernier run mesuré prenait 3,9 ms par entité à 181 attributs avant cette boucle. `AT269c` compare la boucle
    aux appels directs sur chaque sorte d'entité, et journalise le coût d'une lecture à côté d'un simple
    `get3DENAttribute` sur la même liste.

    Les attributs qui se lisent vides ne sont pas mis en cache : un script ou un mod peut en remplir un sans
    événement d'historique, et seule la tranche tournante le verrait alors.

<a id="what-can-the-detector-not-see"></a>

### Que ne voit pas le détecteur ?

- les modifications qui contournent les attributs d'Eden : `setVariable`, les fichiers ou variables propres d'un mod, les scripts lancés dans la console de débogage ;
- un attribut de mod dont le nom n'est pas un identifiant (refusé par `fn_attrSpec`) ; la config de base n'en a aucun ;
- les attributs de mission au-delà des 700 noms de `EEM_fnc_missionAttrList`, et `Preferences` (réglages de l'éditeur, voulu) ;
- le parent d'un calque et la rotation d'un commentaire ;
- une modification entre deux lectures qui revient avant la seconde ;
- si `hashValue` donne la même empreinte pour des valeurs égales après un aperçu : non mesuré.

<a id="which-edits-are-known-to-stay-behind-or-arrive-late"></a>

### Quelles modifications restent en arrière ou arrivent en retard, à notre connaissance ?

Ce ne sont pas des défauts que le détecteur signalera : EEM ne les voit pas comme des modifications, ou les voit en
retard. Chacune a été examinée pour la 0.7.0 et laissée telle quelle : une correction reposerait sur un comportement
du moteur ou d'un mod pas encore mesuré.

| Modification | Ce que voient les autres | Pourquoi elle reste |
|---|---|---|
| Arsenal, « appliquer l'équipement » ou « retirer l'équipement » sur un soldat non sélectionné, ou sur un véhicule ou une caisse | le nouvel inventaire à la capture suivante de cette entité (une autre modification). L'empreinte ne couvre pas `a.*`, donc une vérification ne le voit pas non plus | ces outils écrivent sans entrée d'historique. `EEM_fnc_loadoutWatch` ne suit que les soldats sélectionnés (8 au plus) ; surveiller chaque inventaire coûterait du temps par image pour un cas rare |
| Un calque dans un autre calque | le calque, au premier niveau ; ses membres toujours dedans | `EEM_fnc_lcCapture` ne lit pas le parent d'un calque, et `EEM_fnc_lcApply` crée chaque calque avec `(-1) add3DENLayer`. Lire et envoyer le parent n'est pas fait ; aucune lecture moteur n'en a été mesurée |
| `ENH_DefaultLayer` de 3den Enhanced | rien : le calque par défaut reste propre à chaque PC | la capture des calques ne lit que le nom, la transformation et la visibilité. C'est un confort d'éditeur propre à chaque PC, et le partager déplacerait l'endroit où arrivent les nouvelles entités de tout le monde |
| Les déclencheurs d'aide de 3den Enhanced (`ENH_Garrison_AreaHelper`, `ENH_PlacementTools_AreaTrigger`) | un déclencheur qui apparaît pendant que l'outil est ouvert et part quand il se ferme | ce sont de vrais déclencheurs. D'après la source de 3den Enhanced, ses outils les retrouvent par leur texte, qui pourrait donc les écarter de la capture. Ce n'est pas mesuré dans Arma, et un filtre sur un texte qu'un auteur de mission peut aussi taper écarterait un vrai déclencheur : aucun n'a été écrit. L'ancienne garnison supprime tout déclencheur de ce texte, celui d'un autre compris |

<a id="values-a-mod-stores-without-an-eem-addon"></a>
<a id="which-mod-values-sync-without-an-eem-addon"></a>

### Quelles valeurs d'un mod se synchronisent sans addon EEM ?

Tout ce que l'API d'attributs d'Eden atteint et qui est sûr ; rien de nouveau ne se synchronise sans addon. La règle :
synchroniser sans addon seulement ce qui ne peut rien casser.

| Quoi | Chemin | Verdict |
|---|---|---|
| attributs `Cfg3DEN` de toutes les sortes, de base ou de mod, et `Attributes` / `Arguments` de `CfgVehicles` | niveau 1 (`attrSpec`, `genRead`, `genWrite`) ; le receveur n'écrit qu'une propriété que son propre `attrSpec` connaît, sinon il garde la valeur (`EEM_genHeld`) | déjà synchronisé |
| valeurs de code (contrôle de code, mot de code, `<execute`, règle `code` d'une fiche) | le verrou du code | non partagé sauf `allowInit` ; signalé |
| `neverSend` ou règle de forme d'une fiche | la fiche | non partagé ; signalé |
| une valeur hors des bornes génériques (`EEM_fnc_genValid`) | aucun | non partagé ; signalé (un pont peut la porter) |
| attributs au-delà du plafond de 300 | aucun | signalé (`spec_cap`) ; relever `EEM_attrSpecCap` est une décision de coût, pas de sûreté |
| un nom de propriété qui n'est pas un identifiant | aucun | le contrôle de clé du serveur le refuse : non partagé |
| `order` des points de passage, `position`, `rotation`, `name`, `description`, `init`, `x.*` | leurs propres chemins | déjà synchronisé |
| tout ce qui est hors de l'API d'attributs (espaces de noms, fichiers, terrain) | aucun | dangereux par nature : pont de niveau 3 seulement |

Point ouvert, laissé au propriétaire : le niveau 1 applique les attributs de mod avec `set3DENAttribute` sans petit
plafond de taille, sans rétrogradation des valeurs qui changent seules, et sans mesure de ce que fait l'`expression`
d'un attribut à l'écriture.

<a id="locks"></a>
<a id="do-locks-stop-someone-from-editing-my-object"></a>

## Les verrous empêchent-ils quelqu'un de modifier mon objet ?

Non. Les verrous sont indicatifs : ils montrent qui travaille sur quoi, sauf si l'hôte active `strictLocks`. Un verrou
dur gèlerait les collaborateurs quand son détenteur se déconnecte.

- Le serveur pose un verrou souple à la première modification acceptée d'une entité libre sur `main`.
- Il le rafraîchit à chaque modification, et le libère après 15 s sans activité, sur `lock.release` ou à la déconnexion.
- `lock.request { entityId }` prend ou épingle un verrou (permission `lock`, au plus 64 par membre). Un verrou tenu par quelqu'un d'autre répond `lock.denied { entityId, holder }`.
- Un verrou expire 30 s après le dernier signe de son détenteur (`lock.request` ou `presence.update`).
- Une modification d'une entité tenue par quelqu'un d'autre est appliquée, et son auteur reçoit `lock.warning` (affiché par `EEM_fnc_lockWarn`).
- Avec le réglage de session `strictLocks` (hôte seulement), le serveur refuse ces modifications avec `op.rejected { code: "entity-locked" }`.
- Les verrous sont par branche : un verrou tenu sur une autre branche ne prévient ni ne refuse.

<a id="concurrent-edits"></a>
<a id="what-happens-when-two-people-move-the-same-object"></a>

## Que se passe-t-il quand deux personnes déplacent le même objet ?

Les deux modifications restent dans le journal, la révision la plus récente gagne, et les deux personnes sont
prévenues. Le perdant peut remettre l'objet par une nouvelle modification : annuler ne défait que vos propres
modifications, jamais celle du gagnant.

Chaque op porte `baseRevision`, le `lastApplied` de l'auteur au moment de la capture. Le serveur le borne à
`head - 1` et garde, par branche, la dernière révision qui a touché chaque clé :

- les ops d'entité par `entityId` ;
- les ops de connexion par le triplet de la connexion ;
- les ops d'attribut de mission par `section.key`.

Si `baseRevision` est égal ou postérieur à cette révision, l'op est propre. Sinon la modification est concurrente. Le
serveur l'ordonne et l'applique quand même, car Eden ne doit jamais perdre une modification, et la marque :

- `op.ack` porte `conflict: <withRevision>` ;
- l'auteur de l'op écrasée reçoit `op.overridden`, au plus une fois par entité et par 1,5 s.

| Cas | Résultat |
|---|---|
| position contre position | le dernier qui écrit gagne ; l'autre reste dans l'historique |
| suppression contre modification | la suppression gagne ; la modification reste dans le journal et revient si la suppression est annulée |
| attribut contre position | les deux s'appliquent (clés différentes) |
| attribut contre attribut, même clé | le dernier qui écrit gagne |
| `mission.attribute` | le dernier qui écrit gagne, par `section.key` |

- Les ops synthétisées par le serveur (fusion, retour arrière, restauration, remplacement de mission) ne sont jamais marquées en conflit.
- Chaque écrasement est une révision tamponnée et attribuée, qu'on peut annuler.
- Les glisser-déposer ne sont pas transformés au fil de l'eau : la synchro travaille à la granularité du geste validé.

<a id="collaborative-undo"></a>
<a id="how-does-undo-work-with-several-editors"></a>

## Comment marche l'annulation à plusieurs ?

Chaque membre n'annule que sa propre dernière action. EEM envoie les ops inverses ; tout le monde, auteur compris, les
applique. L'annulation d'Eden (`do3DENAction "Undo"`) défait le haut de l'historique local, qui peut être l'op d'un
autre : EEM ne la transmet jamais.

1. `EEM_fnc_undoMyLast` prend le dernier lot de l'appelant (toutes les ops d'une action).
2. Il envoie un `undo.inverse { undoes, inverse }` par op, du plus récent au plus ancien, sous un nouvel identifiant de lot.
3. `EEM_fnc_invertOp` construit chaque inverse à partir des pré-images gardées à la capture (`EEM_myPreimages`, jamais envoyées).
4. `EEM_fnc_redoMyLast` renvoie le lot annulé en ops neuves. La pile de rétablissement garde 100 entrées.

Règles :

- Une op sans pré-image (un attribut qui n'avait pas de valeur avant) ne peut pas être inversée. Elle est sautée et une ligne de chat le dit.
- Un inverse porte un `baseRevision` neuf : une vraie modification concurrente reste signalée.
- Un Ctrl+Z local juste après une application distante défait cette seule op, car chaque op distante est une étape `collect3DENHistory`. La capture publie ensuite le résultat comme une op de l'utilisateur.
- `undo.inverse` demande les permissions `undo` et `edit` et ne peut inverser que les ops de l'appelant.

<a id="what-happens-to-a-create-too-big-for-one-op"></a>

### Que devient une création trop grosse pour une seule op ?

Ses attributs en trop partent en ops d'attribut, et l'annulation comme le rétablissement les traitent comme une
partie de la création (AGENTS.md 4.34).

- Une op de création porte au plus 100 clés d'attribut (`EEM_genCreateMaxKeys`). Le reste part en ops d'attribut sans valeur précédente, dans le même lot ou un lot suivant : la « queue » de la création, marquée à la capture.
- Une valeur égale à sa valeur par défaut de config n'est ni dans la création ni dans sa queue (`fn_attrDefaults`, seulement les valeurs littérales : `true`, un nombre, une chaîne entre guillemets, `[]` ; une valeur par défaut calculée part toujours). L'Eden qui reçoit donne la même valeur par défaut à la nouvelle entité. Avec 3den Enhanced chargé, c'était l'essentiel de la queue : environ 75 ops d'attribut par unité posée le 2026-12-14. AT233 mesure un soldat dans les deux cas ; `EEM_genSkipDefaults = false` le désactive.
- Elles n'ont pas besoin d'inverse. L'annulation ne s'arrête jamais sur un lot qui n'en contient que, et les prend avec le lot de leur création.
- La suppression qui annule la création les emporte.
- Elles restent dans l'entrée de rétablissement : le rétablissement renvoie l'entité complète.
- `AT14b`, `AT15c`, `AT15d` et `AT15e` le couvrent.

<a id="what-is-the-inverse-of-each-op"></a>

### Quel est l'inverse de chaque op ?

| Op | Inverse |
|---|---|
| `entity.create` | `entity.delete` |
| `entity.delete` | `entity.create` avec le relevé complet, les attributs `x.*` et `a.*`, le groupe et le rang dans la route. Borné comme une création (100 attributs, 8000 caractères JSON) ; une modification locale pas encore envoyée n'est pas dans la pré-image |
| `entity.transform` | la position et la rotation précédentes |
| `entity.attribute` | la valeur précédente (`name`, `description`, `init`, `x.*`, `a.*`) |
| `entity.type` (objet, marqueur ou type de point de passage) | la classe précédente |
| `mission.attribute` | la valeur précédente |
| `connection.add`, `connection.remove` | l'inverse |
| création de calque | suppression du calque |
| renommage, visibilité, verrou d'un calque ; déplacement d'un commentaire | la valeur précédente |
| suppression de calque | aucun : hors de la pile d'annulation |
| réordonnancement d'une route | aucun |
| changement de place sans place précédente | retour à la place vide |

<a id="mission-files"></a>
<a id="mission-files-what-happens-when-two-people-edit-the-same-script"></a>

## Fichiers de mission : que se passe-t-il quand deux personnes modifient le même script ?

Le serveur fusionne le texte ligne à ligne, comme Git ; un fichier binaire garde la version courante et range l'autre
à côté.

Les fichiers du dossier de mission ne sont pas des ops : verrous et annulation d'ops ne s'y appliquent pas. Logique
serveur : `server-rs/src/mfiles.rs`. Le côté PC (liaison, surveillance, écriture) est dans
[L'extension](extension.fr.md#mission-files).

- Synchronisés : scripts, `description.ext`, `stringtable.xml`, `briefing.html`, images, sons.
- Jamais synchronisés : `mission.sqm`, `*.sqm`, `*.bak`, `*.biedi`.
- Chaque version est un blob nommé par son SHA-256. Chaque chemin garde ses 20 dernières versions.
- Chaque envoi porte `baseSha`, la version que l'expéditeur a synchronisée en dernier.
- Les fichiers de code ne passent que si `allowInit` est actif.

| Situation sur le serveur | Résultat |
|---|---|
| la version courante vaut `baseSha` | avance rapide |
| texte de plus de 1 Mio ou de 20000 lignes, version courante différente | traité comme un fichier binaire (plus bas) |
| fichier texte ou code, version courante différente | fusion ligne à ligne à trois voies. Sans chevauchement : une version avec les deux modifications, envoyée à tous. Avec chevauchement : marqueurs Git `<<<<<<< A`, `=======`, `>>>>>>> B`, fichier marqué en conflit |
| fichier binaire (image, son, `.sqfc`), version courante différente | la version courante reste ; l'envoi est rangé en `<name>.conflict-<author>-<rev>.<ext>` |
| suppression contre modification | la version modifiée est gardée, marquée |

<a id="how-is-a-file-conflict-resolved-and-is-anything-lost"></a>

### Comment régler un conflit de fichier, et perd-on quelque chose ?

Enregistrez le fichier sans marqueurs, ou envoyez `mfile.resolve` avec `ours`, `theirs` ou `both`. Rien n'est perdu :
les deux côtés restent dans l'historique du serveur.

- L'extension copie toute version locale différente de la dernière synchro dans `.eem-backup\<time>\` du dossier de mission avant de la remplacer.
- Un fichier de code en conflit est du SQF cassé tant qu'il n'est pas réglé. Le RPT note `[EEM] mission file conflict: <path>`.
- Chaque branche a sa table de fichiers. Changer de branche réécrit le dossier, après sauvegarde des versions locales non synchronisées.
- Une fusion fusionne les fichiers avec la même règle à trois voies depuis le point de départ et liste `fileConflicts`.

<a id="branches-and-merge"></a>
<a id="branches-and-merge-how-do-copies-of-a-mission-work"></a>

## Branches et fusion : comment marchent les copies d'une mission ?

Comme Git : révisions, instantanés, différences, restauration, retour arrière, branches et fusion. Dans le panneau
d'Eden, une branche s'appelle une copie.

| Partie | Où |
|---|---|
| Logique (pure, sans socket) | `server-rs/src/gitops.rs` |
| Graphe des commits | `server-rs/src/project.rs` |
| Câblage | `server-rs/src/handlers.rs` |
| Tests | `tests/gitops.test.ts`, `tests/branch_members.test.ts`, `tests/branch_merge_journey.test.ts`, `tests/projects_merge.test.ts` |

<a id="model"></a>
<a id="how-does-a-branch-live-inside-one-log"></a>

### Comment une branche vit-elle dans un seul journal ?

Comme une étiquette posée sur une partie de l'unique journal linéaire, pas comme une chronologie réécrite. Le journal
ne fait que s'allonger et le serveur est le seul à attribuer les révisions.

```mermaid
flowchart LR
  subgraph LOG["Un journal, un compteur de révisions"]
    r1["r1 main"] --> r2["r2 main"] --> r3["r3 feat"] --> r4["r4 main"] --> r5["r5 feat"] --> r6["r6 main (fusion de feat)"]
  end
  r2 -. "point de départ de feat" .-> r3
  r3 -. "prev" .-> r5
  r5 -. "rejouée en ops neuves" .-> r6
```

- Chaque op porte `branch`. Absent veut dire `main`.
- `revision` est globale et croissante pour toutes les branches. L'ordre de l'historique, les instantanés, le rattrapage par `since` et le plafond de resynchro à 200 ops marchent comme sur une seule ligne.
- Chaque op porte aussi `seq`, un compteur sans trou propre à la branche, et `prev`, la révision de l'op précédente sur la même branche (le point de départ pour la première op d'une branche).
- L'addon applique une op dès que `prev` est inférieure ou égale à son `lastApplied`, et la met de côté tant que `prev` est en avance.
- L'état replié d'une branche, ce sont les ops de son parent jusqu'au point de départ, puis ses propres ops (`branch_state`).
- Une fusion rejoue les changements de la source sur la cible sous forme de nouvelles révisions. Les ops de la source restent dans le journal.
- Les ops que le serveur produit pour un demandeur (fusion, retour arrière, restauration) portent `synth: true` et le `clientId` du demandeur. Le demandeur les applique comme des ops distantes.

<a id="each-member-has-their-own-branch"></a>
<a id="each-member-has-their-own-branch-who-receives-what"></a>

### Chaque membre a sa branche : qui reçoit quoi ?

Une session n'a pas de branche courante ; chaque membre en a une. `branch.switch` ne déplace que le membre qui le
demande, ou celui qu'un admin désigne.

| Sujet | Comportement |
|---|---|
| Stockage | la fiche du membre sur le serveur porte `branch` ; absent veut dire `main` |
| Qui reçoit une op | les membres de la branche de l'op, auteur compris |
| Un membre sur une autre branche | pas d'`op.broadcast`, pas de `live.state` ; son `lastApplied` ne bouge pas |
| Présence | liste tout le monde ; chaque ligne porte `branch` ; un changement de branche diffuse la présence aussitôt |
| Fantômes en direct | `live.state` ne va qu'à la branche de l'expéditeur ; un membre qui part en plein déplacement envoie un `end` à la branche qu'il quitte |
| Verrous | un verrou tenu sur une autre branche n'avertit ni ne refuse ; `lock.state` liste tous les verrous |
| Changement de branche | celui qui change reçoit `branch.state { switched: true }` avec tout l'état replié et reconstruit par `EEM_fnc_restoreSnapshot` |
| Fusion | la relecture atterrit sur la branche cible, livrée à ses membres seulement ; `branch.merged` et `branch.list` vont à toute la session |
| Suppression d'une branche | ses membres reviennent sur `main` et reçoivent son état |

Dans Eden, un membre sur une autre copie est affiché avec le nom de la copie entre crochets, et sa sélection n'est pas
montrée (`EEM_fnc_presenceBuild`).

<a id="rules"></a>
<a id="what-may-a-branch-be-called-and-who-may-change-it"></a>

### Comment une branche peut-elle s'appeler, et qui peut la modifier ?

| Règle | Valeur |
|---|---|
| Nom | `^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$` ; `main` est réservé |
| Branches par session | 64 au plus |
| Création | `branch.create` part de la tête de `from` (n'importe quelle branche) ou de `main` ; il faut `edit` |
| Branche personnelle | `branch.create` avec `personal: true`, 4 au plus par membre |
| Suppression | refusée pour `main` et pour une branche qui a des enfants ; seul l'auteur de la branche, un hôte ou un admin |
| Fichiers de mission | `branch.create` copie la table des fichiers du parent ; `branch.switch` répond avec le `mfile.manifest` de la branche ; `branch.delete` supprime la table |

Seuls son propriétaire, l'hôte et les admins écrivent sur une branche personnelle. Pour tout autre, une op, un
commit, un envoi, une fusion vers elle, un `mission.replace`, un `snapshot.restore`, un `session.revert` ou une
écriture de fichier de mission sur elle reçoit `branch-readonly`.

<a id="diff-and-revert"></a>
<a id="how-do-i-compare-two-revisions-or-roll-back"></a>

### Comment comparer deux révisions ou revenir en arrière ?

`diff.get { from, to }` compare ; `session.revert { to }` revient en arrière par de nouvelles ops ordinaires.

`diff.get` replie les deux révisions et renvoie, par entité, `created`, `deleted` ou `modified` avec les `fields`
exacts qui diffèrent. Il ajoute les changements de connexions et d'attributs de mission et un résumé `counts`. Les
entités supprimées comptent comme absentes : une suppression suivie d'une restauration s'annule.

Une réponse de différences porte au plus 2000 lignes d'entités (`rowsMax`). Au-delà, les lignes sont coupées et
marquées `truncated` ; les comptes restent complets.

`session.revert` calcule les ops qui transforment la tête actuelle en l'état à `to`. Il ne dépend pas des pré-images
des ops : il marche sur toute révision que le serveur sait encore replier.

- Il faut la permission `restore`. L'hôte et les admins l'ont toujours.
- Les ops sont attribuées à `clientId` quand il est donné : elles atterrissent dans l'historique d'annulation de ce membre.
- Le demandeur reçoit aussi les ops : il ne les a jamais appliquées localement.
- Pour ramener un attribut à « absent », le retour arrière envoie `entity.attribute { key, remove: true }`. Le repli le traduit en suppression de la clé.
- `EEM_fnc_setAttrSafe` vide le champ Eden pour `name`, `description` et `init`.
- L'empreinte après un retour arrière égale celle de l'état à la révision visée.

<a id="merge"></a>
<a id="how-does-a-merge-decide-each-value"></a>

### Comment une fusion décide-t-elle de chaque valeur ?

À trois voies, par entité, par connexion et par attribut de mission, contre l'ancêtre commun des deux lignes.

| Changement | Résultat |
|---|---|
| d'un seul côté | ce côté gagne |
| identique des deux côtés | pas de conflit |
| différent des deux côtés | conflit, réglé par `resolve` ou `strategy` |

La base est le point de départ (`merge_base`). Sur un serveur à projets, c'est le meilleur commit commun aux deux
branches.

Quand les deux côtés n'ont aucun commit en commun (une branche née avant le premier commit), le point de départ dans
la lignée des ops sert de base, signalé par `base: { kind: "fork" }`.

```mermaid
flowchart TD
  P["branch.merge { dryRun: true }"] --> PV["branch.mergePreview :<br/>conflits, comptes, diff ; rien n'est appliqué"]
  PV --> M["branch.merge { expect : révisions vues à l'essai }"]
  M --> Q0{"un côté a bougé ?"}
  Q0 -- oui --> ST["merge-stale : refaire l'essai"]
  Q0 -- non --> Q1{"plus de 20000 entités,<br/>ou plus de 3 s de travail ?"}
  Q1 -- oui --> BIG["merge-too-large / merge-too-slow :<br/>rien n'est appliqué"]
  Q1 -- non --> Q2{"conflit non résolu<br/>et stratégie fail ?"}
  Q2 -- oui --> F["branch.mergeFailed"]
  F --> R["choisir un côté : resolve byKind / byId"] --> M
  Q2 -- non --> OK["branch.merged + op.broadcast vers la branche cible"]
```

| `strategy` | Comportement |
|---|---|
| `ours` (par défaut) | garde la valeur de la cible et signale le conflit |
| `theirs` | prend la valeur de la source et signale le conflit |
| `fail` | ne change rien et répond `branch.mergeFailed` |

<a id="how-do-i-settle-many-conflicts-at-once"></a>

### Comment régler beaucoup de conflits d'un coup ?

Avec `resolve` (`clean_resolve` dans `gitops.rs`). Pour chaque conflit, le serveur prend la première correspondance :

1. `resolve.byId`, par id d'entité, ou `mission:<key>` pour un attribut de mission ;
2. `resolve.byKind`, par `Object`, `Group`, `Waypoint`, `Trigger`, `Logic`, `Marker`, `Layer` ou `mission` ;
3. `strategy`.

Un conflit qui retombe sur `fail` refuse quand même la fusion. Chaque table `resolve` garde au plus 5000 clés d'au
plus 128 caractères, avec le côté `ours` ou `theirs` ; le reste est jeté.

La carte de conflit du panneau laisse le joueur choisir un côté pour les objets et pour les réglages de mission
(`EEM_fnc_dockMergeKinds`), puis refait la fusion via `EEM_fnc_mergeResolve`. Elle envoie `strategy` seul, ou
`strategy` avec `byKind`, jamais `byId`.

<a id="who-may-merge-and-what-are-the-limits"></a>

### Qui peut fusionner, et avec quelles limites ?

Vers `main` : l'hôte ou un admin seulement. Vers une autre branche : l'auteur de la cible (avec `edit`), un hôte ou
un admin.

| Règle | Valeur |
|---|---|
| `into` | vaut `main` par défaut, peut être n'importe quelle branche ; `from == into` donne `bad-merge` |
| Fusion répétée | une branche fusionnée dans `main` est marquée `merged` ; la fusionner de nouveau répond `already-merged` |
| Taille | plus de 20000 entités : `merge-too-large`, rien n'est appliqué |
| Durée | plus de 3 s de travail : `merge-too-slow`, rien n'est appliqué |
| Conflits listés | les conflits résolus sont toujours renvoyés, 500 au plus ; `conflictsTotal` donne le vrai nombre |
| Gros résultat | plus de 2000 ops appliquées : pas une trame par op ; les membres de la cible reçoivent `resync.required` avec `reason: "merge"` et se reconstruisent depuis un instantané |
| Fichiers | fusionnés après les ops avec la même règle à trois voies (`fileConflicts`) ; rien n'est fusionné quand la fusion des ops a échoué |

Les plafonds viennent d'une mesure avec toutes les entités en conflit : environ 55 µs par entité, soit à peu près
1,1 s pour 20000 entités, bien en dessous du budget de 3 s.

<a id="eden-side"></a>
<a id="where-is-the-eden-side-of-branches"></a>

### Où est le côté Eden des branches ?

| Pièce | Où |
|---|---|
| marquer chaque op envoyée avec `branch` | `EEM_fnc_sendOp` |
| reconstruire sur `branch.state`, régler `EEM_branch` et `EEM_lastSeq` | `EEM_fnc_dispatchMsg`, `EEM_fnc_restoreSnapshot` |
| `branch.list`, `branch.merged`, `branch.mergeFailed`, `diff.state`, `revert.done` | `EEM_fnc_dispatchMsg` |
| travailler sur ma copie, fusionner ma copie | `EEM_fnc_dockMine`, `EEM_fnc_dockMerge` |
| carte de conflit, résolution en lot | `EEM_fnc_dockMergeKinds`, `EEM_fnc_mergeResolve` |
| entrées de menu | `EEM_fnc_menuBranches`, `EEM_fnc_menuBranchSwitch`, `EEM_fnc_menuBranchMerge` |
| trames de contrôle | `EEM_fnc_sendCtrl` |

`addon/scripts/init3DEN.sqf` remet à zéro `EEM_branch` et `EEM_lastSeq` à chaque ouverture d'Eden.

<a id="safety-copy"></a>
<a id="what-does-the-safety-copy-keep-before-eem-replaces-my-scene"></a>

## Que garde la copie de sécurité avant qu'EEM remplace ma scène ?

Objets (unités comprises), déclencheurs, logiques et modules, et marqueurs, dans le profil Arma, hors de tout dossier
de mission. `EEM_fnc_safetyCopy` la fait avant qu'EEM remplace ce qui est dans cet Eden.

- Faite par `EEM_fnc_restoreSnapshot` (arrivée, restauration, changement de branche) et par `EEM_fnc_resyncApply` quand une resynchro supprime des entités.
- Les groupes (membres, chef, attributs), les points de passage dans l'ordre du trajet, les places dans les véhicules et les liens sont gardés à côté des entités depuis la 0.7.1. Les copies plus anciennes se remettent toujours, sans eux.
- Au plus 10000 entités par copie (`EEM_safetyMax`), car le profil Arma est lu et écrit en entier. Une copie coupée le dit dans le chat (`msg.safetyCut`). Le code des déclencheurs est lu quelle que soit la synchro du code de la session, car rien n'est envoyé.
- Une scène vide ne fait pas de copie. La même scène (mission, terrain, nombre et somme de contenu) dans les 120 s n'est pas gardée deux fois.
- `EEM_fnc_worldSwitch` la fait avant qu'Eden quitte une scène non vide pour le terrain de la session.
- Les copies vont dans `profileNamespace` sous `EEM_safetyCopies`, ids `safeN`. Les 5 plus récentes sont gardées, 20000 entités en tout. Le joueur voit `msg.safetyCopy`.

<a id="how-do-i-put-a-safety-copy-back"></a>

### Comment remettre une copie de sécurité ?

`EEM_fnc_safetyRestore` avec un id remet une copie en entités neuves. Rien n'est retiré de la scène.

- En session, les entités remises partent ensuite comme tout ce qui est posé à la main.
- Le panneau liste les copies avec `EEM_fnc_actSafetyList` et en restaure une avec `EEM_fnc_actSafetyRestore`.
- `EEM_fnc_actSafetyRestore` refuse une copie faite sur un autre terrain.

<a id="local-copy"></a>
<a id="copy-on-this-pc-when-does-eden-write-my-own-missionsqm"></a>

## Copie sur ce PC : quand Eden écrit-il mon propre `mission.sqm` ?

Sur une minuterie (toutes les 5 min par défaut), sur une version enregistrée, à la fermeture de la session et quand
vous partez. Rien n'est envoyé : chaque Eden écrit son fichier à partir du contenu synchronisé. C'est distinct de
`EEM_fnc_autoSaveTick`, qui demande une version au serveur.

- `EEM_fnc_localCopyRun` tourne dans la boucle de 20 s de `EEM_fnc_autoSaveStart` (intervalle désactivé, 2, 5 ou 10 min, 5 par défaut), sur `snapshot.saved`, sur `session.closed` et au départ.
- `EEM_fnc_localCopyDecide` est pure et décide `save`, `ask`, `wait` ou `skip`.
- Le succès n'est noté que par `OnMissionSave` (`EEM_fnc_localCopySaved`).

<a id="which-folder-does-it-write-and-when-may-it-overwrite-one"></a>

### Quel dossier écrit-elle, et quand peut-elle en écraser un ?

`EEM_fnc_localCopyTarget` choisit le nom, la première correspondance gagne :

1. la mission de l'hôte lui-même ;
2. la mission annoncée par l'hôte via l'extension ;
3. `session.state.missionFile` ;
4. une version simplifiée du titre de la session (`EEM_fnc_missionSlug`).

`EEM_fnc_localCopyOwned` dit si un enregistrement simple peut écrire le dossier chargé :

- oui pour l'hôte ;
- oui pour un dossier enregistré par « Enregistrer sous » pendant cette session, ou noté dans le profil par `EEM_fnc_folderOwn` ;
- jamais pour une mission ouverte par le lanceur depuis une intention.

<a id="in-what-order-does-it-decide"></a>

### Dans quel ordre décide-t-elle ?

La première ligne qui correspond gagne, dans `EEM_fnc_localCopyDecide` :

| Condition | Résultat |
|---|---|
| intervalle désactivé, pas de session, détaché, autre terrain, aperçu, fenêtre ouverte, pas de nom | `skip` |
| capture suspendue, Eden occupé | `wait` |
| pas enregistrée sous le nom de la session, le joueur l'a demandé | `ask` : « Enregistrer sous » s'ouvre une fois, prérempli |
| pas enregistrée sous le nom de la session, pas de demande | `skip` avec `needs-name` : « Enregistrer sous » ne s'ouvre jamais seul |
| dossier qui n'appartient pas à cette session | `skip` avec `not-ours` : jamais écrasé |
| le joueur l'a demandé | `save` |
| dernière demande il y a moins de 60 s | `wait` |
| intervalle pas encore atteint | `wait` |
| sinon | `save` |

`EEM_fnc_localCopySaveNow` est la demande du joueur. Si la mission chargée porte déjà le nom de la session sans être
celle de la session, « Enregistrer sous » s'ouvre prérempli avec `<name>_eem` et le joueur est prévenu.

<a id="engine-behaviour-this-relies-on"></a>
<a id="which-engine-behaviour-does-sync-rely-on"></a>

## Sur quels comportements du moteur la synchro repose-t-elle ?

Sur ces comportements d'Eden, que les tests du serveur ne peuvent pas exercer. Les vérifier demande une partie dans le
moteur ([Tests](testing.fr.md)).

- `objectParent`, `fullCrew` et `moveIn*` sur une unité d'éditeur (places d'équipage).
- `create3DENEntity` avec `isEmpty` qui crée un véhicule vide.
- `selectLeader` sur une unité d'éditeur (chef de groupe).
- `set3DENAttribute ["order", n]` sur un point de passage, et la suppression puis recréation de points de passage (ordre de la route).
- `set3DENAttribute ["itemClass", c]` sur un marqueur, et `create3DENEntity` d'un point de passage d'une autre classe que `Move` (type de point de passage ; AGENTS.md 4.29).
- `add3DENConnection "Sync"` entre déclencheurs et entre logiques.
- `do3DENAction "CopyUnit"` et `"PasteUnitOrig"` depuis un script.
- `add3DENLayer`, `remove3DENLayer` et la forme `Comment` de `create3DENEntity`.
- `getMissionPath`, `missionName` et l'événement `OnMissionSave` (fichiers de mission, copie locale).
- `do3DENAction "MissionSave"` et `"MissionSaveAs"` sur une mission non enregistrée, et le préremplissage du champ de nom d'« Enregistrer sous ».
