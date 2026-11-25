# Guide de démarrage

Ce guide suppose que vous n'avez jamais lancé EEM. Il prend dix minutes et
vous laisse dans l'éditeur d'Eden, connecté.

---

## Vous avez recu un zip de test ?

Si on vous a envoye `EEM-<version>.zip` (voir `docs/RELEASE.md`), vous n'avez ni depot, ni npm, ni
Python a installer : Node.js 22.18+ suffit. Extrayez, lisez `README_FIRST.txt`, puis suivez
`docs/TESTERS.md` (francais puis anglais). `Start EEM Launcher.bat` lance le launcher,
`Start EEM Server.bat` lance un serveur. Le reste de ce guide concerne le depot de developpement.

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

Sur la page **Jouer**, le premier cadre est le **serveur** : *Ce PC* (essai local),
*Heberge sur mon PC* (le launcher demarre le serveur ; Reglages > Reseau affiche
l'adresse a donner et, depuis la 0.4.5, le tunnel Internet cloudflared ; Windows demande lui-meme l'autorisation du pare-feu
la premiere fois), ou un serveur ajoute avec son adresse
(*Changer de serveur* > *Ajouter un serveur*, le launcher le teste avant). Puis choisis
**Rejoindre**, **Heberger** ou **Eden solo** : un seul gros bouton fait le reste. Quand tu
heberges ou rejoins, Arma s'ouvre directement dans Eden, sur le terrain de la
session, et entre dans la session tout seul (decoche l'option dans Reglages > Reseau
pour garder le menu).

## Heberger ou rejoindre depuis le menu principal d'Arma

Sans launcher, le bouton **EEM** du menu principal ouvre l'ecran EEM : etat du serveur, liste
des sessions, choix du terrain, et les boutons *Join selected* (mot de passe demande si la
session en a un), *Join by code...*, *Rejoin last* (la session et le serveur de votre
derniere partie), *Host on terrain*, *Open in Eden* (seul), *Connect*, *Refresh*,
*Server...*, *Command line...* et *Credits*. Le bouton choisi ouvre Eden sur le terrain puis heberge ou rejoint, par le
meme chemin que le launcher. Sans serveur joignable, l'ecran le dit et seul *Open in
Eden* reste utile. Si Eden est ouvert mais que la session ne demarre pas, EEM affiche
apres quelques secondes que le lancement est en attente, puis envoie la demande lui-meme.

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

## Deux choses qui surprennent tout le monde

**Le nom d'onglet `HOST` pour démarrer un serveur local, `JOIN` pour s'y
connecter.** Ce sont deux verbes, pas deux emplacements, et c'est un choix que
nous avons fait parce que l'onglet HOST crée aussi la session.

**Si votre Arma est en français, EEM le sera aussi** — sauf si vous avez forcé
`EEM_lang`. La langue suit celle du jeu.

---

## Sauvegardes

Chaque participant garde sa propre copie de la session. Tout est dans la vue Snapshots du panneau (et la liste des sauvegardes dans la vue Sessions, hors session).

- **Enregistrer en .sqm** : ouvre la fenêtre Enregistrer sous d'Eden, avec le nom `EEM_<session>_<branche>` dans le presse-papiers. Collez-le et validez : vous obtenez un vrai dossier de mission avec son `.sqm` dans `Documents\Arma 3 - Other Profiles\<profil>\missions`. Votre propre scénario n'est jamais écrasé (EEM n'appelle jamais « Enregistrer » sur le fichier courant). Eden n'offre aucune sauvegarde sous un nom imposé par script : le clic final est le vôtre.
- **Sauvegarde locale** : toutes les 2 minutes (si quelque chose a bougé), au départ de la session et sur « Sauvegarder maintenant ». Les 5 dernières sont gardées dans le profil (objets seulement, 1500 au plus : au-delà, la liste affiche `gardés/total`).
- **Restaurer** : hors session seulement. Les objets de la sauvegarde sont recréés dans la scène ; hébergez ensuite une nouvelle session pour continuer depuis cet état.
- **Export du serveur** : `GET /admin/api/export?sessionId=<id>&format=json|sqm[&branch=<nom>]`, avec le jeton admin (en-tête `x-eem-admin`) ou le code de la session (en-tête `x-eem-code`, session sans mot de passe). Le JSON est l'état faisant autorité ; le format `sqm` est un texte de type `.sqm`, lisible et archivable, **non garanti** d'ouvrir tel quel dans Eden. Borné (20 000 entités, 8 Mo, sinon `too-large`) ; ni mot de passe ni jeton dedans. Le panneau copie ce lien dans le presse-papiers.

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

- `docs/HOSTING.fr.md` (EN : `docs/HOSTING.md`) — un serveur partagé, hébergé une fois, que tout le monde rejoint en `wss://` sans tunnel
- `docs/TODO.md` — ce qui reste à faire, et pourquoi c'est dans cet ordre
- `docs/ARCHITECTURE.md` — comment les morceaux se parlent
- `docs/SYNC.md` — comment fonctionne la synchronisation
- `docs/CONFLICTS.md` — quand deux personnes modifient la même chose
- `docs/BRANCHES.md` — le modèle façon Git
- `docs/PAIR_TEST.md` — tester à deux clients
- `docs/TESTING.md` — ce que chaque test vérifie réellement
- `AGENTS.md` — pour reprendre le projet sans contexte


## La ligne de commande (trois endroits, les mêmes commandes)

Tout ce que font les boutons se tape aussi. Une seule liste de commandes, un seul analyseur
(`launcher/src/ui/components/commands.js`) :

| Où | Comment |
|---|---|
| **Dans le jeu** | panneau EEM, bouton **Commandes** (ou la touche `:`). Historique (flèches), Tab complète, `help`. Une commande qui remplace du travail (changer de copie, restaurer, supprimer, quitter) ouvre la même confirmation que le bouton. |
| **Navigateur** | launcher, vue **Console**, carte **Ligne de commande**. Choisissez la session au-dessus ; avec un seul jeu connecté elle est trouvée seule. |
| **Terminal** | `eem.bat` à la racine (ou `node tools/eem.cjs`). Sans argument : un invite interactif. |

```text
status        sessions        who        invite        help [commande]
host "Nuit" --private --max 6        join K7Q2MX [--password P]        leave
branch list | new <nom> [from <copie>] | switch <nom> | merge [<src>] [into <cible>] [--strategy fail|ours|theirs] | delete <nom>
save [libellé]        versions        restore <révision|libellé|latest>        undo        redo
connect [adresse]     disconnect
```

Exemples dans un terminal :

```text
eem status
eem host "Operation nuit" --private --max 6
eem join K7Q2MX
eem branch new routes
eem branch switch routes --yes
eem save avant l'assaut
eem branch merge routes into main --strategy ours
eem restore latest --yes
eem branch list --json
eem --server http://mon-serveur:8090 sessions        (jeton : variable EEM_ADMIN_TOKEN)
```

`connect`, `disconnect`, `leave`, `undo`, `redo` n'existent que **dans le jeu** : elles agissent sur l'état du client
à l'intérieur d'Arma, et le seul canal vers le jeu est le fichier d'ordre (`host`/`join`). `host` et `join` depuis
un terminal ou le navigateur parlent à l'Eden **déjà ouvert** (il lit l'ordre sous 5 s) ; ils ne lancent jamais Arma.
Dans un terminal, une commande destructive demande `yes` (ou `--yes`). Le terminal passe par le launcher
(`127.0.0.1:8181`, jeton CSRF lu dans sa page, jeton admin jamais vu ni affiché) ; `--server` parle directement au
serveur et lit le jeton dans `EEM_ADMIN_TOKEN` seulement. Codes de sortie : 0 fait, 1 refusé, 2 mauvaise commande, 3 injoignable.

## Plusieurs copies en même temps

Chaque membre a **sa** copie (branche). « Travailler sur cette copie » ne déplace que vous ; les autres restent où ils sont
et ne reçoivent pas vos changements. Vous voyez toujours tout le monde, avec la copie de chacun. « Rapporter les changements »
fusionne une copie dans une autre ; ceux qui travaillent sur la cible les reçoivent en direct.

## Fichiers de mission / Mission files

**FR.** Les fichiers du dossier de la mission enregistrée (`init.sqf`, `initServer.sqf`,
`initPlayerLocal.sqf`, `description.ext`, `scripts\*.sqf`, `*.hpp`, `stringtable.xml`, images `.paa`
`.jpg` `.png`, sons `.ogg` `.wss` `.wav`) sont synchronisés entre tous les éditeurs de la session.
Il faut **enregistrer la mission** (Ctrl+S) sous le même nom que l'hôte : la ligne du panneau dit
« Fichiers mission : enregistrer en <nom>.<carte> (N) » tant que ce n'est pas fait.

**`mission.sqm` n'est jamais synchronisé** (ni `*.sqm`, `*.bak`, `*.biedi`). Eden garde la mission en
mémoire et réécrit `mission.sqm` à chaque enregistrement : l'écrire sous un Eden ouvert serait écrasé,
ou se battrait avec Eden. Et son contenu circule déjà en direct, objet par objet.

Les scripts (`.sqf`, `.ext`, `.hpp`...) ne circulent que si l'hôte a activé le **code** de la session
(`allowInit`), comme les champs init. Deux personnes qui modifient la même ligne obtiennent un conflit
façon git (`<<<<<<<` / `=======` / `>>>>>>>`) : corriger le fichier, ou EEM > Fichiers mission. Rien
n'est perdu : toute version locale remplacée est copiée dans `.eem-backup` dans le dossier de la mission.
EEM > Mission files > « Sync mission files on / off » coupe la synchro pour vous seul.

**EN.** The files of the saved mission folder (scripts, `description.ext`, `*.hpp`, `stringtable.xml`,
images, sounds) are synced between every editor of the session. **Save the mission** (Ctrl+S) under the
host's name: until then the dock line says `Mission files: save as <name>.<world> (N files)`.
**`mission.sqm` is never synced** (nor `*.sqm`, `*.bak`, `*.biedi`): Eden holds the mission in memory and
rewrites `mission.sqm` on every save, so writing it under an open Eden would be overwritten or fight Eden,
and its content already syncs live, object by object. Script files travel only while the host has code
sync (`allowInit`) on. The same line edited twice gives a git-style conflict: fix the file, or use EEM >
Mission files. Nothing is lost: any local version that is replaced is copied to `.eem-backup` inside the
mission folder. EEM > Mission files > "Sync mission files on / off" turns it off for you only.

## Menu, saves and history export

**The EEM menu** (Eden menu bar): Session, People, Copies, Saves, Mission files, Export, Edit, View, Help.

```
EEM
+- Session  Connect / Rejoin last session / Disconnect | Host session... / Join by code... / Sessions list / Copy invite code | Leave session / Host on this PC
+- People   Who is here / Go to selected person / Ping here | Show-hide others / Others only while they edit / Members on map / Ping sound
+- Copies   Work on my own copy (Ctrl+Shift+C) / Merge my copy back (Ctrl+Shift+M) | Copies list / New copy... / Switch / Merge selected into... / Delete
+- Saves    Save a version now (Ctrl+Shift+B) / Save a version with a name... / Versions list (Ctrl+Shift+H) / Restore / Preview
|           | Auto-save > Off, 5, 10, 30 min | Save mission to disk... / Local backup now
+- Mission files  Status / Sync mission files on-off | Conflict: keep the first version / keep the second version / keep both
+- Export   Export history... (Ctrl+Shift+X) / Open exports folder
+- Edit     Undo / Redo | Resync from server / Verify sync
+- View     Show-hide panel (Ctrl+Shift+E) / Command line | Settings page / Notifications / My name... / Server...
+- Help     Open EEM app / Admin console / Web console / Copy diagnostics / Report a problem... | About / Credits
```

**Saves.** *Save now* stores a version on the server (list shows number, name, author, UTC time). *Preview* asks the server what Restore would change and prints the counts; *Restore* asks twice. *Auto-save* (off, 5, 10, 30 min, kept in your profile) is done by the HOST game only, and only when the mission changed. *Save to disk* puts `EEM_<session>_r<revision>` on the clipboard, keeps a local backup and opens Eden Save As: paste and press Save.

**Export history.** Writes `%LOCALAPPDATA%\EEM\exports\<session>-<date>.json` and `.md` (who changed what), shows the path and offers to open the folder. The launcher's Server page has Download buttons per session and "Import a history..."; the terminal has `eem export` / `eem import` (docs/COMMANDS.md).

**Manual test steps (Eden, not run by the autotest).** 1. Host a session, add objects. 2. Saves > Save a version now: a row with your name and the time appears. 3. Make a change, select the row, Preview: the footer gives the counts; Restore twice: the mission goes back. 4. Auto-save > 5 min, edit, wait 5 min: a row named auto-save. 5. Save mission to disk: Eden Save As opens, paste the clipboard name. 6. Export history: path in the footer, answer yes to open the folder; check the .json and .md. 7. Launcher > Server > Import a history...: a new private session appears with a join code. 8. Check the shortcuts do not clash with Eden.
