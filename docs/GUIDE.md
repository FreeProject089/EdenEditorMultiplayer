# Guide de démarrage

Ce guide suppose que vous n'avez jamais lancé EEM. Il prend dix minutes et
vous laisse dans l'éditeur d'Eden, connecté.

---

## Ce qu'il vous faut

| | |
|---|---|
| Arma 3 | installé, lancé au moins une fois |
| Node.js | 22.18 ou plus récent — `node --version` |
| Python | 3.10 ou plus récent — `python --version` |
| Le dépôt EEM | cloné, et vous êtes dedans |

Si `node --version` affiche moins de 22.18, le serveur ne démarrera pas : le
projet exécute le TypeScript en retirant les types, et c'est un behavior précis de
cette version (voir `AGENTS.md` §3).

---

## Les trois morceaux

EEM est trois choses indépendantes. Vous pouvez lancer l'une sans les autres.

| Morceau | Rôle | Où |
|---|---|---|
| **le serveur** | fait autorité, arbitre les révisions | `server/` |
| **l'addon** | le mod Arma, c'est lui qui modifie l'éditeur | `addon/` |
| **le launcher** | l'interface : sessions, mods, installation | `launcher/` |

Le launcher sert aussi à installer l'addon. Si vous préférez la ligne de
commande, la section « sans launcher » plus bas.

---

## Démarrer

### 1. Le serveur

```bash
npm install
node server/src/index.ts
```

Il doit afficher son port et son adresse. Notez-les, l'addon en aura besoin.

### 2. L'addon

```bash
python tools/pack_pbo.py --install
```

Cette commande écrit le `.pbo` **et** le copie dans le dossier d'Arma. Le
`--install` n'est pas optionnel dans la pratique : sans lui le jeu charge l'ancienne
version, et c'est arrivé une fois dans cette session — un run complet a testé un
build d'une heure plus ancien, et rien ne l'aurait signalé.

### 3. Le launcher

```bash
cd launcher
npm install
npm start
```

Il devrait s'ouvrir sur une fenêtre avec trois panneaux : **Sessions**,
**Mods**, **Installation**.

---

## Se connecter

Dans l'éditeur d'Eden :

1. Ouvrez **Eden** depuis le menu principal.
2. **Outils → Eden Multiplayer**.
3. Onglet **HOST** pour créer une session, ou **JOIN** pour en rejoindre une.

La connexion au serveur se fait dans l'onglet HOST, champ *SERVER*. Si le champ
est vide, l'addon utilise `ws://127.0.0.1:8090` par défaut, ce qui ne marche que
si le serveur est sur la même machine.

**Si l'onglet ABOUT indique `OFFLINE`**, leaddon ne joint pas le serveur. C'est
la première chose à regarder : l'onglet affiche l'adresse qu'il utilise et la
révision qu'il connaît. Si le serveur tourne et que le RPT dit
`Call extension 'EEM' could not be loaded`, BattlEye a bloqué la DLL : lancez
avec **Play** (sans BattlEye), voir docs/TROUBLESHOOTING.md.

---

## Heberger ou rejoindre depuis le launcher

Reglages > **Reseau et lancement** : *Local seulement*, *Heberger (LAN / Internet)*
(le launcher demarre le serveur et affiche l'adresse a donner, plus la regle de
pare-feu), ou *Serveur distant* (une URL, avec un bouton Tester). Quand tu
heberges ou rejoins, Arma s'ouvre directement dans Eden, sur le terrain de la
session, et entre dans la session tout seul (decoche l'option pour garder le menu).

## Deux personnes

Sur la machine A, créez une session **Publique** ou **Privée**.

- **Publique** : elle apparaît dans la liste du premier onglet, sans code. Pratique
  en local, et c'est aussi pourquoi une session privée n'y apparaît pas du tout.
- **Privée** : elle n'apparaît nulle part. Transmettez le **code de session**.

Sur la machine B, onglet **JOIN** : la session est listée, ou collez le code.

Chaque client choisit sa **couleur de marqueur** dans l'onglet **YOU**. C'est ce
qui permet de savoir à qui appartient un marqueur sans chercher dans une liste.

---

## Ce que vous devriez voir

- Deux fenêtres d'Eden, deux caméras, deux noms sur les marqueurs.
- Déplacer un objet chez A → il bouge chez B.
- L'historique dans l'onglet ABOUT, avec une révision par opération.
- Les boutons *Undo / redo* en bas du menu.

Si rien ne bouge chez B, l'onglet **ABOUT** de B doit montrer une révision qui
augmente. S'il ne change pas, le problème est réseau, pas d'édition.

---

## Le bouton de la console dans le jeu

Le bouton ouvre toujours quelque chose quand le jeu est connecte a un serveur EEM, meme
si le launcher ne tourne pas. L'extension (`openConsole`, DLL 1.3.0 ou plus) construit
l'adresse elle-meme, a partir du serveur auquel elle est connectee :

| Situation | Ce qui s'ouvre |
|---|---|
| le launcher repond sur `127.0.0.1:8181` | `http://127.0.0.1:8181/#<vue>` |
| sinon | `http://<serveur>/admin/#<vue>`, la console du serveur |

Les vues sont `git`, `activity`, `sessions`, `clients`. Une notification Eden dit ce qui
s'est ouvert, ou pourquoi rien ne s'est ouvert. Une seconde ouverture dans les 2 s est
refusee (anti-rebond).

La console du serveur (`/admin/`) se lit sans jeton administrateur : saisir le **code de
session** (celui affiche dans la fenetre EEM) donne acces en lecture seule aux branches,
a l'activite et a la presence de cette session, sauf si elle a un mot de passe. La liste
des sessions, les clients, le journal et toute action (snapshot, fermer, expulser)
restent reserves au jeton administrateur.

## Sans launcher

```bash
python tools/pack_pbo.py --install
"C:\Program Files (x86)\Steam\steamapps\common\Arma 3\arma3_x64.exe" -mod=@EEM
```

Lancez `arma3_x64.exe` directement (pas Steam, pas le launcher Arma 3, pas
`arma3battleye.exe`) : sous BattlEye l'extension `@EEM\EEM_x64.dll` ne se charge
pas. `--install` copie la DLL dans `@EEM`, jamais à la racine du jeu.

Puis dans Eden, **Outils → Eden Multiplayer**, onglet HOST, serveur
`127.0.0.1:8090`.

Si vous régénérez souvent le `.pbo`, ajoutez `--install` à chaque fois.

---

## Deux things qui surprises tout le monde

**Le nom d'onglet `HOST` pour démarrer un serveur local, `JOIN` pour s'y
connecter.** Ce sont deux verbes, pas deux emplacements, et c'est un choix que
nous avons fait parce que l'onglet HOST crée aussi la session.

**Si votre Arma est en français, EEM le sera aussi** — sauf si vous avez forcé
`EEM_lang`. La langue suit celle du jeu.

---

## En cas de problème

| Symptôme | Cause probable | Où regarder |
|---|---|---|
| Le menu ne s'ouvre pas | pas de serveur, ou addon périmé | `preInit: defaults ready` dans le RPT |
| `OFFLINE` en permanence | mauvaise adresse, ou BattlEye actif (`could not be loaded` dans le RPT) | champ *SERVER*, onglet HOST ; lancer sans BattlEye |
| Rien ne se synchronise | addon pas à jour | rejouer `pack_pbo.py --install` |
| Erreurs de compilation | fichier SQF cassé | `node tools/sqf_lint.cjs` |
| Le jeu est en français, EEM non | table de traduction | `EEM_lang` dans le RPT |

Le RPT : `%LOCALAPPDATA%\Arma 3\*.rpt`, le plus récent. Cherchez `[EEM]`.

---

## Aller plus loin

- `docs/TODO.md` — ce qui reste à faire, et pourquoi c'est dans cet ordre
- `docs/ARCHITECTURE.md` — comment les morceaux se parlent
- `docs/SYNC.md` — comment fonctionne la synchronisation
- `docs/CONFLICTS.md` — quand deux personnes modifient la même chose
- `docs/BRANCHES.md` — le modèle façon Git
- `docs/PAIR_TEST.md` — tester à deux clients
- `docs/TESTING.md` — ce que chaque test vérifie réellement
- `AGENTS.md` — pour reprendre le projet sans contexte
