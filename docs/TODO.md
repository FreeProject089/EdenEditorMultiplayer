# Ce qui reste à faire, et pourquoi c'est dans cet ordre

État au 2026-10-06 (§0 à §6) ; la section 3 du bas (audit de synchronisation) date du 2026-11-11 (version 0.4.5, publiée), mise à jour le 2026-11-12 pour la 0.4.6 (brouillon). Ce fichier est la suite de `AGENTS.md` §6b, en langage
courant : quoi reste, ce que ça coûte, et ce qui est bloqué de l'extérieur.

Dernier run réel (Eden, `-editor`) : `DONE pass=67 fail=0 skip=3`. Le tri n'est
pas par taille de travail mais par **rapport entre ce que le changement rend et
le nombre de gens qui le remarquent**.

---

## 0. Ce qui est réglé (ne pas le rouvrir)

| Ancien item | Résolution | Mesure |
|---|---|---|
| `AT15c` / `AT15b` redo | les objets étaient mappés sur le kind `Group` (`all3DENEntities` index 0 = objets) | AT15c PASS depuis le 2026-10-01 |
| rendu du dialogue non vu | le dialogue à 95 contrôles n'existe plus : panneau HTML dans `CT_WEBBROWSER` | panneau HELLO ~0,3 s, AT21 |
| « Eden n'a pas de webview » | faux | mesuré le 2026-09-29 |
| `allowedHTMLLoadURIs` | entrées compilées en regex, antislash simple = `regex_error` | AGENTS.md §4.18 |
| addon refusé au boot | un `};` en trop (`Config : some input after EndOfFile`) ; `config_lint` lit tout le fichier | §4.19 |
| « Play » ne lance pas Arma | Play démarre `arma3_x64.exe` sans BattlEye ; la DLL est livrée dans `@EEM` | ea19f90 |
| Host qui attend 11 minutes | `connect()` disait `ok` avant la socket ; l'extension donne l'état réel | f094a0c |
| main menu sans EEM | le hook est un `preStart`, pas un `preInit` | AT41a/b PASS |
| panneau en `Loading` sans fin | une seule requête en vol par vue ; actions confirmées par le serveur ; toasts jamais ajoutés (`appendChild` à 3 args) | 13 flux sur 13 |
| interface « mort » du launcher / panneau | balayage e2e | 139 + 369 contrôles, aucun mort |

---

## 1. Ce qui bloque la confiance dans le reste

### Tester à deux joueurs réels : il faut deux PC

**Statut : impossible sur un seul poste. Coût : une seconde machine.**

Mesuré le 2026-10-06 : la même exe en seconde instance meurt après
`Initializing stats manager` ; `-client` tourne sans interface ; une exe
renommée a démarré une fois à la main, pas de façon fiable ; une fenêtre Arma
sans focus cale pendant le chargement même avec `-noPause` ; un profil neuf
ouvre un écran Welcome qui bloque `-editor`. Voir `AGENTS.md` §4.24.

Ce que ça empêche de vérifier : les **fantômes live** (drag et sélection, 10 Hz,
`live.update`), le join par intention entre deux Eden, et les conflits réels.
Tout cela est testé côté serveur et avec un pair scripté (`test_live.bat`),
jamais vu entre deux Arma.

### Le menu principal qui ouvre Eden seul

**Statut : écrit, hook `preStart` mesuré, étapes non mesurées. Coût : un run.**

La machine à états (Editor → terrain de l'intention → Continue, 3 essais, 90 s,
une ligne de log par étape) n'a pas été vue tourner dans le moteur. L'ouverture
sur le terrain de l'intention (86f0e5e) non plus : le run a calé pendant le
chargement faute de focus. À faire avec la fenêtre au premier plan, `DONE` à
l'appui.

### Corrélation par identifiant de requête

**Statut : en cours. Coût : moyen.**

Aujourd'hui une action du panneau attend « l'événement propre du serveur »,
apparié sur nom de branche, libellé ou révision (cba8a4d). Un identifiant de
requête renvoyé par le serveur remplace l'appariement par nom, qui échoue si deux
actions portent le même nom. Ajout au protocole `v:1` (champ optionnel, inconnu →
ignoré), pas de renommage.

---

### Fichiers de mission (0.4.8) : jamais vus dans Arma

**Statut : code et tests hors moteur verts ; rien n'a tourné dans Eden ni entre deux PC.**

À mesurer d'abord (une session) : ce que `getMissionPath ""` et `missionName` renvoient dans Eden pour
une mission enregistrée et pour une mission neuve (`AT105`, lignes `[EEM] mfileBind raw:`), et si
l'événement `OnMissionSave` existe sous ce nom (sinon le guetteur de 3 s le remplace). Puis la procédure
à deux PC de `docs/TESTING.md` (« Mission files »). Limites connues : un seul dossier lié par PC, pas de
`.p3d`, 512 fichiers / 64 Mo par branche, pas d'historique de fichiers dans l'interface (il existe sur
le serveur : 20 versions par chemin).

## 2. Ce qui manque vraiment comme fonctionnalité

### Voir qui a bougé quoi

**Statut : absent. Coût : le plus gros chantier restant.**

La présence dessine une position, un badge « editing » et, depuis 97b00b9, un
fantôme live de ce que le pair déplace. Il n'y a pas de « Alice a déplacé 3
objets à 14:32 ». Le modèle de données est là : chaque opération porte
`clientId` et `timestamp`. Ordre de livraison :

1. **Sélection d'un pair dans sa couleur** au lieu d'un halo vert uniforme
   (le serveur envoie déjà `color` ; `fn_drawPresence` sait lire).
2. **Un historique par auteur**, sur les 50 dernières opérations.
3. **Un diff de sélection** : ce que le pair a sélectionné, et s'il l'a bougé
   depuis votre dernière révision.

### Pseudo dans l'onglet HOST

**Statut : fait dans YOU, pas dans HOST. Coût : faible.**

`EEM_name` existe et part en présence, mais seulement après ouverture du menu :
la première apparition d'un client porte le nom de profil Arma. Il manque le nom
transmis au `join`.

### Langues au-delà du français et de l'anglais

**Statut : infrastructure prête, aucune langue. Coût : faible par langue.**

Un bloc dans `i18n/strings.json` et une entrée `LANGS` dans le générateur. Le
test refuse une traduction incomplète. Attention : la détection suit `language`
d'Arma, qui renvoie un nom (`"French"`), pas un code ISO (§4.16).

---

## 3. Ce qui est à améliorer mais pas manquant

### Le launcher

**Statut : Play lance le jeu (fait). Coût : faible à moyen.**

- Le choix du dossier Arma demande un redémarrage : le chemin est lu une fois.
- `t()` n'est branché sur aucun libellé du launcher (`i18n.js` existe, testé,
  inutilisé).

### Les logs côté client

**Statut : logs serveur JSON avec rotation, logs client en `diag_log`. Coût : moyen.**

Même schéma que le serveur, dans un fichier dédié, avec le RPT en source : un
bug report devient un fichier à joindre.

---

## 4. Optimisations : ce qui est fait, ce qui reste

### Fait

- La table de traduction n'est plus reconstruite à chaque `tr` (9 200
  insertions de hash par ouverture de menu supprimées).
- Le poll réseau est passé de 60 Hz à 10 Hz.
- Les trames live sont limitées à 10 Hz et rate-limitées côté serveur.

### Reste

- **Borner le dessin de présence** (`fn_drawPresence`, O(pair × sélection)) :
  plafond de `drawIcon3D` par tick et cache `uuid → entity` invalidé au
  changement de mission.
- **`missionNamespace getVariable` dans les boucles** : un `EEM_state` unique.
  Touche du code qui a déjà coûté des bugs silencieux (§4.7) : `AT1`→`AT41` vert
  avant et après.
- **Mesurer avant d'aller plus loin** : aucun chiffre de FPS. Ne pas optimiser
  les chemins chauds sans mesure.

---

## 5. Bloqué de l'extérieur

| Item | Pourquoi | Ce qui le débloque |
|---|---|---|
| Multijoueur réel (live, join par intention) | deux instances sur un PC ne tiennent pas (§4.24) | deux PC |
| Choisir un hôte pour le serveur partagé (`docs/HOSTING.md`) | décision de l'utilisateur : VPS, Fly.io, Render, Railway ou PC à la maison ; Netlify ne peut pas le porter (statique, pas de WebSocket). Le serveur (`--public`), `server/Dockerfile`, la recette Caddy et le réglage « Serveur EEM partagé » du lanceur existent ; image jamais construite ni lancée sur un vrai hôte | un hôte, un nom de domaine, un `EEM_ADMIN_TOKEN` ; ensuite coller l'adresse `wss://` dans le lanceur (et, si voulu, la proposer par défaut dans une build) |
| Publication Workshop | aucune paire `.bikey` | une clé de signature, **sur demande explicite** — ne pas en créer |
| push, PR, CI distante | aucun remote configuré | un remote |
| `AT17` (test à deux clients) | le canal mission-attribute ne persiste pas dans une session non sauvegardée | sauvegarder la mission, ou deux PC |
| `AT16b` | même cause, limite du moteur mesurée | rien côté addon |
| Semgrep réel | binaire absent en local | l'image du workflow, ou `pip install semgrep` |
| ZAP / nuclei réels | pas de cible httpbin locale | un réseau isolé |
| BattlEye | refuse l'extension non signée (`Call extension 'EEM' could not be loaded`) | lancer sans BattlEye (Play le fait) ; une extension signée n'est pas prévue |

---

## 6. Ce qu'il ne faut surtout pas faire

- **Ne pas conclure qu'un correctif SQF marche parce qu'il a l'air correct.**
- **Ne pas écrire « ça marche » sans un `DONE` et une capture.**
- **Ne pas afficher un succès sur un accusé de réception** : attendre le serveur
  (§4.21, §4.23).
- **Ne pas relancer deux Arma sur un PC** en espérant que ça tienne (§4.24).
- **Ne pas committer de secret ni signer** sans demande explicite.
- **Ne pas optimiser les chemins chauds avant d'avoir mesuré** (§4).

---

## 3. Audit de synchronisation et de sécurité du 2026-11-11 (preuves dans `docs/SYNC.md` et `docs/SECURITY_TRACKING.md`)

Rien de ce qui suit n'a tourné dans Arma : seuls les tests Node et les linters ont tourné.

### 3a. Écarts de synchronisation, par ordre d'impact

| # | Écart | Preuve | Coût estimé |
|---|---|---|---|
| 1 | ~~Insertion de waypoint au milieu d'un parcours~~ **Code écrit en 0.4.6, jamais exécuté dans Arma** : le serveur pose le rang autoritatif (`wpIndex`) sur chaque création / déplacement, `fn_wpEnsureRank` supprime puis recrée la fin du parcours (uuid, classe, position, `x.`/`a.`, liens conservés), un réordonnancement local part en `entity.transform { wpIndex }`. **Reste à mesurer** : que le second élément de `[groupe, index]` est la position de route, que supprimer / recréer garde l'ordre, qu'un utilisateur peut réordonner (lignes RPT dans `docs/TESTING.md`). L'ordre n'est pas dans le digest (rien ne le relit de façon fiable) | `docs/PROTOCOL.md` addendum 0.4.6, `tests/waypoint_live_order.test.ts`, `AT98` | un run Arma |
| 2 | ~~Annuler la suppression~~ **Fait en 0.4.6 (code, `AT101a/b` en état pur)** : la préimage garde les attributs `a.*` (genBase), le groupe (connBaseline) et, pour un waypoint, son groupe et son rang. Limites : borné comme une création (100 attributs, 8000 caractères JSON) ; une modification locale non envoyée n'y est pas | `fn_makeDeleteOp.sqf`, `fn_invertOp.sqf`, `fn_applyCreate.sqf` | un run Arma pour le chemin moteur |
| 3 | ~~Équipage d'un véhicule~~ **Code écrit en 0.4.6, jamais exécuté dans Arma** : Eden n'a pas de lien d'équipage (`Cfg3DEN >> Connections` : Group, Sync, RandomStart, TriggerOwner, WaypointActivation, lu dans `3den.pbo`), donc la place est l'attribut `x.crew` de l'unité (`fn_crewRead` : `objectParent` + `fullCrew` ; `fn_crewApply` : `moveIn*` / `moveOut`, mis en attente tant que le véhicule n'existe pas). **À mesurer** : que ces commandes agissent sur une unité de l'éditeur ; sinon piste `do3DENAction "ChangeSeat"` | `tests/crew_sync.test.ts`, `AT99`, `AT100` | un run Arma |
| 4 | **Commentaires Eden** : pas de kind capturé | `EEM_kindsList` n'a pas de Comment | 0,5 jour | **Laissé : la forme de l'entité Comment et son index dans `all3DENEntities` ne sont pas mesurés (`fn_resolveAny` la classe en « » ; §4.20 d'AGENTS.md : mesurer avant de coder), donc aucun code n'est écrit.**
| 5 | **Calques** : seuls les objets, au premier niveau ; ni groupes, waypoints, triggers, marqueurs, ni calques imbriqués, ni calque vide, ni renommage | `fn_layerPath.sqf`, `fn_layerApply.sqf` | 1 jour | **Laissé : `add3DENLayer` est déjà non vérifié (AT non mesuré) ; étendre à d'autres types et à l'imbrication sans mesure ajouterait du code mort.**
| 6 | **Liens sans extrémité objet ni waypoint** (module vers module, trigger vers module) : `fn_connRaw` ne liste que les objets et les waypoints. Élargir change le digest, donc à mesurer | `fn_connRaw.sqf` | 0,5 jour + un run Arma | **Laissé : élargir `connRaw` change la ligne de digest des deux côtés, ce qui demande un run Arma pour vérifier que SQF et serveur calculent la même chose.**
| 7 | ~~Annuler / rétablir un changement de type, de type de waypoint ou d'attribut de mission~~ **Fait en 0.4.6 (`AT101c/d`, état pur)** : l'inverse d'un changement de type reprend la classe de la préimage, `captureMission` garde l'ancienne valeur. Pas annulable : un réordonnancement de route | `fn_invertOp.sqf`, `fn_captureMission.sqf` | — |
| 8 | ~~`x.leader`, `baseColor`, `brush` sans test~~ **Fait en 0.4.6** : nommés dans `tests/crew_sync.test.ts` | — | — |
| 9 | Le digest ne couvre ni l'ordre des waypoints, ni `x.*`, ni `a.*`, ni les attributs de mission : une divergence là n'est pas détectée | `docs/SYNC.md` | 1 jour (les deux côtés doivent calculer la même ligne) |

### 3b. Fonctionnalités manquantes (seulement celles dont le dépôt porte la preuve)

Par ordre de priorité :

1. Remesurer l'autotest dans Eden pour 0.4.4 et 0.4.5 (`AT95a` à `AT97`, `AT95c`) : aucune mesure depuis 0.4.1.
2. « Qui a bougé quoi » : historique par auteur et sélection colorée par auteur (déjà en §2 ci-dessus ; `clientId` et `timestamp` sont déjà sur chaque op).
3. Test à deux joueurs réels du fantôme live et de la synchronisation d'inventaire (§4.24 d'`AGENTS.md` : il faut deux PC).
4. Corrélation par identifiant de requête pour les actions du panneau (en cours, §1 ci-dessus).
5. Langues au-delà de EN / FR ; journaux client structurés (`AGENTS.md` §6b, point 6).
6. Plafond sur le nombre de clés d'attribut de mission avant d'ouvrir des sessions publiques (`docs/SECURITY_TRACKING.md`, EEM-S06).
7. Le jeton d'admin n'est plus accepté dans l'URL (`P23`, advisory).

### 3c. À vérifier à la main dans Arma (liste de l'agent, à jouer par l'utilisateur)

Rien de ceci n'a tourné dans Arma 3 ; chaque point est noté « non vérifié » dans `docs/releases/v0.4.4.md` ou `v0.4.5.md` :

- insertion d'un waypoint au milieu d'un parcours, à deux joueurs : A insère, B voit le waypoint à la bonne place ; A et B insèrent au même index en même temps (même ordre des deux côtés) ; suppression d'un waypoint du milieu ; annuler cette suppression. RPT : `[EEM] wpRouteIndex: raw waypoint shape`, `wpEnsureRank uuid=... ok=true`, pas de `READ-BACK MISMATCH` (`docs/TESTING.md`) ;
- équipage : A place une unité dans un véhicule (conducteur, puis cargo), B la voit assise ; A la fait sortir ; un véhicule avec son équipage par défaut. RPT : `crewRead: raw fullCrew entry`, `crewApply unit=... ok=true` ; `AT99d` en SKIP veut dire que le moteur n'assoit pas une unité de l'éditeur ;
- `AT98` à `AT101` ;
- écriture des attributs d'environnement (`IntelDate`, `IntelTime`, `IntelWeatherStart`, `IntelFogStart`, ...) avec `set3DENMissionAttribute` ;
- changement de type de waypoint (`applyWpType` écrit `itemClass` : Eden garde-t-il le handle du waypoint ?) ;
- `AT95a` à `AT97` et `AT95c` (garde de code côté client pour les attributs de mission reçus) ;
- le restylage du dock Eden (identifiants, actions et géométrie inchangés, mais jamais ouvert dans Eden).

### 3d. Non vérifié sur un vrai système (0.4.5)

- La fenêtre « Autoriser l'accès » du pare-feu Windows, et la lecture d'un vrai magasin de règles (`launcher/src/winfw.ts`, `GET /api/firewall/status`). La fenêtre nomme `node.exe`, pas EEM : l'appli le dit avant.
- Un vrai téléchargement de cloudflared (version et SHA-256 épinglés dans `installer/bi/setup/cloudflared.json`) et un vrai tunnel (Réglages > Réseau > Tunnel Internet).
- Une console peut clignoter quand l'option cloudflared de l'installeur démarre.
- Le jeton d'admin est encore accepté dans l'URL (advisory ouvert, `docs/SECURITY_TRACKING.md`).
