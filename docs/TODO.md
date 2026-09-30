# Ce qui reste à faire, et pourquoi c'est dans cet ordre

État au 2026-09-27. Ce fichier est la suite de `AGENTS.md` §6b, en langage
courant : quoi reste, ce que ça coûte, et ce qui est bloqué de l'extérieur.

Le tri n'est pas par tailles de travail mais par **rapport entre ce que le
changement rend et le nombre de gens qui le remarquent**.

---

## 1. Ce qui bloque la confiance dans le reste

### Le rendu du dialogue n'a pas été vu

**Statut : non vérifié. Coût : deux minutes.**

Le dernier run a confirmé tout ce qui peut l'être sans ouvrir l'éditeur 3D :
l'addon se charge, zéro erreur, `menuLocalize: 46 labels, 0 unresolved`,
`menuWire: controls wired`, `menuShowYou: cell 12 of 40`, `AT12 PASS`.

Ce qui manque est la photo : la typographie uniforme, les quatre onglets qui ne
se chevauchent plus, la grille de 40 cellules. Arma s'est arrêté sur l'écran de
composition du monde, que l'automatisation n'arrive pas à quitter
(`AGENTS.md` §6c). **Ouvrir Eden, ouvrir le menu, regarder.** C'est le seul
travail restant qui Unlocke tout le reste.

### `AT15c.redone` : cause mesuree, correctif en attente d'un run

**Statut : cause trouvee dans le RPT du 2026-09-29 18:27, correctif ecrit, non rejoue.**

Ce n'etait ni la file, ni la garde d'idempotence, ni `EEM_seenOpIds` (les trois
pistes precedentes sont refutees par le log : l'op de redo garde son uuid, elle
est appliquee, la garde ne saute pas, la file est vide). Le create se deroulait
puis ne produisait rien, sans une ligne. Cause : `EEM_kindsList` supposait que
`all3DENEntities` met les objets a l'index 6 ; le moteur les met a l'index 0
(`shape all3DENEntities=[[1,["OBJECT"]],[1,["GROUP"]],...]`). Un soldat
recree depuis une entite vivante portait donc `kind="Group"`, et
`create3DENEntity ["Group","B_Soldier_F",...]` ne cree rien. Correctif :
liste `["Object","Group","Trigger","Logic","Waypoint","Marker","Layer"]`
(`fn_preInit`, `fn_kindAt`) et index par defaut 6 -> 0 (`fn_baselineSet`,
`fn_makeDeleteOp`). A verifier au prochain run : `[EEM-AT] AT15c redo payload
kind=Object`, `[EEM] applyCreate creating ... kind=Object`, puis `AT15c PASS`.
Reste ouvert : `fn_restoreSnapshot` traite l'index 0 comme les groupes.

---

## 2. Ce qui manque vraiment comme fonctionnalité

### Voir qui a bougé quoi

**Statut : absent. Coût : le plus gros chantier restant.**

Aujourd'hui la présence dessine une position et un badge « editing ». Il n'y a
pas de « Alice a déplacé 3 objets à 14:32 ». C'est la demande la plus forte non
satisfaite, et la raison pour laquelle deux personnes ne se gênent pas encore.

Le modèle de données est déjà là : chaque opération porte déjà `clientId` et un
`timestamp`. Ce qui manque est le rendu. Trois niveaux, à livrer dans cet ordre :

1. **Coller la sélection d'un pair** avec sa couleur au lieu d'un halo vert
   uniforme. Le serveur envoie déjà `color` par client ; `fn_drawPresence` sait
   déjà lire. Une dizaine de lignes.
2. **Un historique par auteur** dans l'onglet ABOUT, sur les 50 dernières
   opérations, lisible au survol.
3. **Un diff selectionné** : quand un pair a une sélection, voir ce qu'il a
   sélectionné, et s'il l'a bougé depuis votre dernière révision.

Le point 1 vaut à lui seul la lecture : « de quel côté est-il » est la question
à laquelle on répond le plus souvent.

### L'absence de pseudo dans les réglages de l'onglet HOST

**Statut : fait dans l'onglet YOU, pas ailleurs. Coût : faible.**

`EEM_name` existe et part en présence. Mais on ne le met qu'après avoir ouvert le
menu, donc la première apparition d'un client porte le nom de profil Arma. Deux
choses manquent : un champ dans l'onglet HOST, et le nom transmis au moment du
`join` plutôt qu'au premier tick de présence.

### Langues au-delà du français et de l'anglais

**Statut : infrastructure prête, aucune langue. Coût : faible par langue.**

Ajouter une langue, c'est un bloc dans `i18n/strings.json` et une entrée dans
`LANGS` dans le générateur. Le test vérifie l'égalité des clés et des
placeholders, donc une traduction incomplète est refusée. L'allemand et
l'espagnol sont les candidats évidents.

Attention : la détection suit `language` d'Arma, qui renvoie un nom et pas un
code (§4.16). Une langue ajoutée sans lire cette section ne sera jamais
sélectionnée, et ça ne produira aucune erreur.

---

## 3. Ce qui est improving mais pas manquant

### Le launcher ne lance pas le jeu

**Statut : le bouton « Play » fait défiler jusqu'aux mods. Coût : moyen.**

L'API d'installation existe (`/api/install`), le preset est importable, mais la
séquence `Play` → Arma lancé avec les bons `-mod=` n'est pas câblée. C'est le
dernier endroit où l'utilisateur peut constater que l'outil est incomplet.

Le choix du dossier Arma demande un redémarrage : c'est parce que le chemin est
lu une fois au démarrage. Le lire à chaque appel, ou le demander une fois et le
stocker, supprime la demande de redémarrage.

### `t()` n'est branché sur aucun libellé du launcher

**Statut : `i18n.js` existe et est testé, inutilisé. Coût : faible.**

`launcher/src/ui/index.html` et `launcher.js` sont en anglais en dur. Le même
travail que l'addon, sans le SQF. Tant que `t()` n'est appelé nulle part, la
table ne protège que l'addon.

### Les logs côté client

**Statut : logs serveur professionnels, logs client en `diag_log`. Coût : moyen.**

`server/src/logging.ts` écrit des lignes JSON avec redaction, rotation et crash
dumps. Le client écrit `diag_log "[EEM] ..."`, ce qui est incomparable et
nécessite d'être lu dans un fichier texte de 60 000 lignes.

Le même schéma que le serveur, dans `EEM_client.log.jsonl`, avec le RPT en
source. Un bug report devient alors un fichier à joindre au lieu d'un copier-
coller manuel.

---

## 4. Optimisations : ce qui est fait, ce qui reste

Deux mesures réelles, pas des adjectifs.

### Fait : la table de traduction n'est plus reconstruite

`createHashMapFromArray` était **dans** `fn_tr`, donc chaque recherche
réinsérait les 200 entrées. `fn_menuLocalize` appelle `tr` 46 fois : ouvrir le
menu coûtait **9 200 insertions de hash**. La table est maintenant construite une
fois et conservée dans `EEM_trTable`, avec une ligne de log qui confirme la
construction.

### Fait : le poll réseau est passé de 60 Hz à 10 Hz

`fn_netPollTick` tourne depuis EachFrame, donc **60 allers-retours vers
l'extension par seconde**, plus quatre lectures et écritures de
`missionNamespace` à chaque fois, pour une charge utile qui est une image de
présence à 2 Hz et une révision à la vitesse de frappe de l'utilisateur. Personne
ne voit 100 ms et c'est l'appel le plus cher de l'addon par frame. Garde-fou à
10 Hz, la forme que `fn_drawPresence` utilisait déjà.

### Reste : borner le coût du dessin de présence

`fn_drawPresence` est limité à 2 Hz, ce qui est bien. Mais son coût est
**O(pair × sélection)** : pour chaque pair, un `drawIcon3D` par entité
sélectionnée, plus un appel à `edenOfUuid` pour chacune. À huit pairs avec
vingt entités sélectionnées chacun, c'est 160 recherches et 160 appels de dessin
toutes les 500 ms.

Deux bornes simples : un plafond de `drawIcon3D` par tick, et un cache
`uuid → entity` invalidé seulement quand la mission change. Le second est le
vrai gain ; le premier empêche surtout le pic.

### Reste : `EEM_myColor` et autres, lus par `missionNamespace` dans les boucles

Le motif est partout : `missionNamespace getVariable ["EEM_x", défaut]`. C'est une
recherche par nom dans une table globale, à chaque tick, pour des valeurs qui
changent rarement. Un seul HashMap `EEM_state` holding everything would replace
a few thousand name lookups per second with direct key access.

**Attention** : ce refactor touche le code qui a déjà coûté deux bugs
silencieux (`setAttrSafe`, les aborts de §4.7). À faire en une fois, avec
`AT1`→`AT18c` vert avant et après, et pas à la main.

### Reste : mesurer avant d'aller plus loin

Rien de ce qui précède n'a de chiffre de FPS. Un run avec
`profile` d'Arma, ou deux lignes dans `fn_drawPresence` qui comptent le temps
passé, donneraient l'ordre réel. **Recommandation : ne pas optimiser avant
d'avoir mesuré**, les deux gains ci-dessus venaient de la lecture du code et se
sont révélés juste, mais ce n'est pas une méthode.

---

## 5. Bloqué de l'extérieur

| Item | Pourquoi | Ce qui le débloque |
|---|---|---|
| Publication Workshop | aucune paire `.bikey` | une clé de signature, **sur demande explicite** — ne pas en créer |
| push, PR, CI distante | aucun remote configuré | un remote |
| `AT17` (test à deux clients) | le canal mission-attribute ne persiste pas dans une session non sauvegardée | sauvegarder la mission avant le test |
| `AT16b` | même cause, c'est une limite du moteur mesurée | rien côté addon |
| Semgrep réel | binaire absent en local | l'image du workflow, ou `pip install semgrep` |
| ZAP / nuclei réels | pas de cible|httpbin locally | un réseau isolé |

---

## 6. Ce qu'il ne faut surtout pas faire

- **Ne pas conclure qu'un correctif SQF marche parce qu'il a l'air correct.**
  Cinq défauts de cette session n'étaient visibles qu'en exécution.
- **Ne pas écrire « ça marche » sans un `DONE` et une capture.** Trois fois dans
  cette session, une affirmation de ce genre aurait été fausse.
- **Ne pas committer de secret ni signer** sans demande explicite.
- **Ne pas optimiser les chemins chauds avant d'avoir mesuré** (§4).
