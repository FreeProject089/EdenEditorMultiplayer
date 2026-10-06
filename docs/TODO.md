# Ce qui reste à faire, et pourquoi c'est dans cet ordre

État au 2026-10-06. Ce fichier est la suite de `AGENTS.md` §6b, en langage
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
