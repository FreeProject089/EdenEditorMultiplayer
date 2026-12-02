# Guide d'utilisation

Ce guide décrit ce qu'EEM ajoute à Arma 3 et à l'éditeur Eden. Pour installer EEM et lancer une première
session, lisez [Bien démarrer](GETTING_STARTED.fr.md).

## Le panneau EEM

Le panneau EEM est ancré sur le côté de la vue 3D d'Eden.

- **Ctrl+Maj+E** l'affiche ou le masque. Le bouton EEM de la barre d'outils d'Eden fait de même.
- Le bouton de côté de l'onglet **Réglages** place le panneau à gauche ou à droite.
- Le bouton de repli le réduit à son en-tête.

L'en-tête indique l'état : **HORS LIGNE**, **CONNECTÉ**, **SERVEUR HS** ou **EN SESSION**. En session, la ligne
d'état indique « Dans <session> comme <hôte|membre> - N présents - synchronisé ». En dessous, le panneau dit quoi
faire ensuite.

Les boutons rapides sous l'en-tête :

| Bouton | Rôle |
|---|---|
| **Copie** | Travailler sur votre propre copie de la mission (une branche à votre nom) |
| **Fusion** | Fusionner votre copie dans celle d'où vous venez |
| **Annul.** / **Rétab.** | Annuler ou rétablir votre dernière modification, pour tout le monde |
| **Sauver** | Enregistrer une version de la mission sur le serveur (Ctrl+Maj+B) |

Les cinq onglets :

| Onglet | Contenu |
|---|---|
| **Session** | Héberger, rejoindre, inviter, la liste des sessions, les actions sur la mission |
| **Membres** | Qui est dans la session, sur quelle copie, aller vers eux, ping |
| **Copies** | Branches : votre copie, nouvelles copies, basculer, fusionner, supprimer |
| **Versions** | Versions sur le serveur, enregistrement automatique, enregistrement sur disque, sauvegarde, export de l'historique |
| **Réglages** | Affichage, copie PC, nom, adresse du serveur, langue, aide |

Le panneau a aussi une ligne de commande en bas. Voir [Ligne de commande](#ligne-de-commande).

## Le menu EEM

Le menu **EEM** de la barre du haut d'Eden reprend les mêmes actions, regroupées :

| Menu | Entrées |
|---|---|
| Session | Connexion, Rejoindre la dernière session, Déconnexion, Héberger, Héberger avec un titre..., Rejoindre par invitation..., Liste des sessions, Copier l'invitation, Copier l'adresse du serveur, Partager la mission, Quitter la session |
| Membres | Qui est là, Aller vers la personne choisie, Ping ici, Afficher / masquer les autres, Autres seulement quand ils éditent, Membres sur la carte, Son des pings oui / non |
| Copies | Travailler sur ma copie, Fusionner ma copie, Liste des copies, Nouvelle copie..., Basculer sur la copie choisie, Fusionner la copie choisie dans..., Supprimer la copie choisie |
| Versions | Enregistrer une version, Enregistrer une version nommée..., Liste des versions, Restaurer la version choisie, Aperçu de la version choisie, Enregistrement auto, Enregistrer la mission sur le disque..., Sauvegarde locale maintenant |
| Fichiers de mission | État des fichiers de mission, Sauver la mission (lance la synchro des fichiers), Synchro des fichiers oui / non, les trois choix en cas de conflit, Obtenir les mods manquants |
| Exporter | Exporter l'historique..., Ouvrir le dossier des exports |
| Édition | Annuler ma dernière modification, Rétablir ma dernière modification, Resynchroniser depuis le serveur, Vérifier la synchro |
| Affichage | Afficher / masquer le panneau EEM, Ligne de commande, Onglet Réglages, Notifications oui / non, Mon nom..., Serveur..., Langue |
| Aide | Mode d'emploi, Ouvrir l'app EEM, Console d'administration, Console web, Copier le diagnostic, Signaler un problème..., Signaler un problème avec les dumps..., À propos / Crédits |

## Raccourcis clavier

| Touches | Action |
|---|---|
| Ctrl+Maj+E | Afficher ou masquer le panneau |
| Ctrl+Maj+B | Enregistrer une version |
| Ctrl+Maj+H | Liste des versions |
| Ctrl+Maj+C | Travailler sur ma copie |
| Ctrl+Maj+M | Fusionner ma copie |
| Ctrl+Maj+X | Exporter l'historique |
| Alt+Q, ou Maj+clic milieu | Ping sous le curseur |

## Sessions

<a id="heberger"></a>

### Héberger

**Session** > **Héberger** crée une session publique et copie son invitation.

- Hors connexion : EEM démarre d'abord sur ce PC le serveur fourni avec le mod (port TCP 8090) et s'y connecte. Ce serveur s'arrête à la fermeture du jeu.
- Connecté à un autre serveur : la session est créée sur ce serveur.
- Le titre de la session est « <votre nom> - <terrain> ». Menu EEM > **Session** > **Héberger avec un titre...** en donne un autre.
- Une session créée ainsi accueille jusqu'à 8 membres.
- La scène ouverte dans Eden devient la mission de la session. Dans une session neuve et vide, seule la scène de l'hôte ou d'un admin est envoyée ; la scène locale d'un éditeur reste sur son PC.

L'onglet Session affiche ensuite ce qu'il faut envoyer : le code, les adresses de ce PC sur le réseau local, et
quoi faire pour des amis sur un autre réseau. **Inviter (copier)** copie une ligne avec l'adresse du serveur, le
code et le terrain. **Copier adresse** copie seulement l'adresse. Seul l'hôte a le code ; chez un membre,
**Inviter (copier)** donne l'adresse et la session.

Une session publique est listée pour tout le monde sur le serveur. Une session privée n'est joignable qu'avec son
code : tapez `host <titre> private` dans la ligne de commande.

### Rejoindre

- **Via invitation** : collez la ligne d'invitation ou seulement le code, puis **OK**. EEM passe sur le serveur indiqué dans l'invitation, s'y connecte et rejoint.
- **Rejoindre choix** : une fois connecté à un serveur, sélectionnez une session publique dans la liste.
- **Rejoindre** : vous remet dans votre dernière session, sur son serveur. Pas de mot de passe à saisir tant que ce jeu garde son jeton de reconnexion.

Ouvrez Eden sur le terrain de la session avant de rejoindre. En rejoignant, la mission de la session remplace
votre scène.

### Quitter

**Quitter session** quitte la session et garde une sauvegarde locale. **Déconnexion** quitte le serveur ; vos
objets restent dans Eden et les modifications des autres n'arrivent plus.

Quand l'hôte d'une session lancée avec **Héberger** la quitte ou ferme le jeu, la session s'arrête pour tout le
monde. Le jeu de chaque membre enregistre d'abord la copie locale, affiche un message qui dit où se trouve la
mission, et **Héberger** devient l'étape suivante : une nouvelle session repart de la mission ouverte dans Eden.
Sur un serveur partagé ou dédié, la session reste en place quand l'hôte part.

### Une autre mission pendant une session

Si vous ouvrez ou créez une autre mission pendant une session, le panneau demande :

- **Partager mission** fait de la mission ouverte la mission de la session. Réservé à l'hôte et aux admins.
- **Garder session** garde la mission de la session. Menu EEM > **Édition** > **Resynchroniser depuis le serveur** la ramène.

Partager la mission peut aussi déplacer la session sur un autre terrain. Les membres qui ont ce terrain suivent :
Eden s'y rouvre au bout de 8 secondes. Les autres restent dans la session, détachés, jusqu'à ce qu'ils aient le
terrain.

### Un autre terrain

Si votre Eden est sur un autre terrain que la session, le panneau affiche « Non synchronisé : la session est
sur ... » :

- **Changer carte** ferme Eden et le rouvre sur le terrain de la session.
- **Rester ici** garde votre scène. Vous voyez les membres de la session, mais rien n'est envoyé ni appliqué.

### Depuis le menu principal d'Arma

EEM ajoute des boutons au menu principal d'Arma :

- **Eden Multiplayer** ouvre l'app EEM, ou l'écran EEM du jeu quand l'app n'est pas installée.
- **Sessions EEM (en jeu)** ouvre toujours l'écran EEM.
- Le bouton **Eden direct** ouvre Eden tout seul au prochain lancement du jeu. Le même réglage existe dans l'onglet Réglages.

L'écran EEM affiche l'état du serveur, ses sessions publiques et une liste de terrains, avec **Rejoindre choix**,
**Par code...**, **Rejoindre dernière**, **Héberger ici**, **Ouvrir dans Eden** (sans session), **Connexion**,
**Actualiser**, **Serveur...**, **Commande...**, **Crédits** et le bouton de langue. L'action choisie ouvre Eden
sur le terrain, puis héberge ou rejoint.

<a id="membres-et-roles"></a>

## Membres et rôles

L'onglet **Membres** liste les membres, leur couleur, leur copie et qui édite en ce moment.

- **Aller vers** place votre caméra là où regarde la personne sélectionnée.
- **Ping ici** pose un ping à votre couleur au milieu de la vue. **Alt+Q** ou **Maj+clic milieu** le pose sous le curseur. Tous ceux qui sont sur votre copie le voient pendant 8 secondes.
- Les autres membres sont dessinés dans la vue 3D (nom, caméra, sélection) et sur la carte 2D. L'onglet Réglages active ou coupe chaque affichage.

Rôles :

| Rôle | Peut |
|---|---|
| Hôte | Tout, y compris les réglages de la session, la synchro du code et la fermeture de la session. Le membre qui crée une session en est l'hôte. |
| Admin | Éditer, enregistrer, restaurer, fusionner dans `main`, gérer les éditeurs et les spectateurs |
| Éditeur | Éditer, annuler, enregistrer des versions, travailler sur des copies. Restaurer une version et fusionner dans `main` sont réservés à l'hôte et aux admins. |
| Spectateur | Regarder seulement |

Quand l'hôte quitte un serveur partagé, l'admin connecté depuis le plus longtemps devient hôte, sinon le membre le
plus ancien. La console d'administration peut retirer un membre d'une session.

## Ce qui se synchronise

Chaque modification part au serveur, qui l'ordonne et l'envoie aux autres :

- objets, unités, groupes, véhicules, équipages et sièges ;
- déclencheurs, points de passage et leur ordre, modules, marqueurs, et les liens entre eux (voir [Limites connues](#limites-connues)) ;
- calques de premier niveau et attributs de chaque entité ;
- environnement : date, heure, météo ;
- attributs de la mission ;
- fichiers du dossier de mission (voir [Fichiers de mission](#fichiers-de-mission)).

Les champs init, les conditions, les scripts et les scripts du dossier de mission ne circulent que si la synchro du
code est active pour la session. Elle est désactivée par défaut pour les sessions publiques, y compris avec
**Héberger**. L'hôte l'active ou la coupe avec `codesync on` ou `codesync off`.

Quand quelqu'un déplace un objet, les autres le voient bouger. **Édition** > **Vérifier la synchro** compare votre
mission avec le serveur ; **Resynchroniser depuis le serveur** répare les différences. Une différence détectée est
aussi réparée automatiquement.

<a id="annuler-et-retablir"></a>

## Annuler et rétablir

**Annul.** envoie l'inverse de votre dernière modification ; tout le monde le voit. **Rétab.** la renvoie.
L'annulation ne touche que vos modifications, jamais celles des autres.

## Versions et sauvegardes

L'onglet **Versions** gère les versions de la mission enregistrées sur le serveur.

| Bouton | Rôle |
|---|---|
| **Enregistrer** | Enregistrer une version maintenant (Ctrl+Maj+B) |
| **Nommer...** | Enregistrer une version avec un nom |
| **Aperçu** | Montrer ce que changerait la restauration de la version choisie, sans rien changer |
| **Restaurer** | Remplacer la mission par la version choisie, pour tout le monde. Demande d'abord. Hôte et admins seulement. |
| **Auto** | Non, 5, 10 ou 30 minutes (non par défaut). Seul le jeu de l'hôte enregistre, et seulement si la mission a changé. |
| **Actualiser** | Recharger la liste |
| **Sur le disque** | Ouvrir « Enregistrer sous » d'Eden avec le nom `EEM_<session>_r<version>` dans le presse-papiers : collez, enregistrez. Vous obtenez un dossier de mission normal avec son `.sqm`. |
| **Sauvegarde** | Garder une copie locale de la session dans votre profil Arma. Les 5 dernières sont gardées. |
| **Exporter** | Écrire l'historique (copies, versions, qui a changé quoi) dans `%LOCALAPPDATA%\EEM\exports\` en `.json` et `.md` (Ctrl+Maj+X) |
| **Ouvrir dossier** | Ouvrir le dossier des exports |

La liste affiche le numéro de version, son nom, son auteur et l'heure. Dans l'app EEM, la page **Serveur**
télécharge l'historique de chaque session, et **Importer un historique...** crée une nouvelle session privée à
partir d'un fichier d'historique.

EEM n'enregistre jamais par-dessus votre propre mission. Les versions sont sur le serveur ; une mission sur disque
n'est écrite que quand vous enregistrez dans Eden, ou par la copie PC ci-dessous.

## Copie sur ce PC

Chaque membre garde la mission de la session enregistrée sur son PC, dans un dossier qui porte le même nom chez
tous : le nom de la mission enregistrée par l'hôte, à défaut le titre de la session (lettres, chiffres, `_` et
`-`, 40 caractères au plus). Si l'hôte part, personne ne perd la mission.

- La première fois, « Enregistrer sous » d'Eden s'ouvre avec le nom déjà rempli : appuyez sur **OK**. Si vous annulez, EEM redemande une seule fois, 10 minutes plus tard.
- Ensuite, Eden réenregistre toutes les 5 minutes, à chaque version enregistrée sur le serveur et quand vous quittez la session. **Réglages** > **Copie PC** règle l'intervalle : non, 2, 5 ou 10 minutes.
- Jamais pendant un aperçu, sur un autre terrain, pendant l'application de modifications, ni plus d'une fois par minute.
- Seul un dossier qui porte déjà le nom de la session est réenregistré. Vos propres missions ne sont jamais écrasées.
- La ligne des fichiers de mission indique « copie locale enregistrée il y a N min » ou « pas encore enregistrée sur ce PC ». Tant que des objets d'un mod absent sont mis de côté, elle indique « Copie locale incomplète : N objets de <mods> absents de ce PC » ; ces objets ne sont pas dans votre copie.

À ne pas confondre avec l'enregistrement automatique de l'hôte, qui crée une version sur le serveur.

## Copies et fusion

Une copie est une branche de la mission. Tout le monde commence sur `main`.

- **Travailler sur ma copie** (Ctrl+Maj+C) crée une copie à votre nom et vous y place. Rien de ce que vous y faites ne touche `main`. Vous seul changez de copie ; les autres restent où ils sont.
- **Fusionner ma copie** (Ctrl+Maj+M) fusionne votre copie dans celle d'où vous venez. Les conflits sont listés, et rien n'est écrasé tant que vous n'avez pas choisi : **Garder la cible** ou **Garder ma copie** décide qui l'emporte sur chaque objet en conflit.
- L'onglet **Copies** liste toutes les copies avec leurs membres. **Nouvelle...** crée une copie nommée de `main`, **Basculer** reconstruit votre mission depuis la copie choisie, **Fusionner dans** fusionne la copie choisie dans une autre, **Supprimer** retire une copie (jamais `main`).

Vous voyez toujours tous les membres, avec la copie de chacun. Les pings n'atteignent que les personnes de la même
copie.

Fusionner dans `main` demande d'être hôte ou admin. Fusionner dans une autre copie demande d'en être l'auteur, ou
d'être hôte ou admin.

## Fichiers de mission

Les fichiers du dossier de la mission enregistrée se synchronisent entre tous les membres de la session :

- scripts et configuration : `.sqf`, `.sqs`, `.fsm`, `.ext` (comme `description.ext`), `.hpp`, `.h`, `.inc`, `.cfg` ;
- texte : `.xml` (comme `stringtable.xml`), `.txt`, `.csv`, `.json`, `.html` ;
- images : `.paa`, `.jpg`, `.png` ;
- sons : `.ogg`, `.wss`, `.wav`.

`mission.sqm` n'est jamais synchronisé comme fichier (ni aucun `.sqm`, `.bak` ou `.biedi`). Eden garde la mission
en mémoire et réécrit `mission.sqm` à chaque enregistrement ; son contenu circule déjà objet par objet, et l'Eden
de chaque membre écrit le sien.

Fonctionnement :

1. La mission doit être enregistrée sous le nom de mission de la session. Tout membre qui peut éditer et enregistre sous ce nom démarre la synchro des fichiers ; elle n'attend pas l'hôte. D'ici là, la ligne des fichiers de mission indique « enregistrez la mission en <nom> pour démarrer la synchro ». La copie PC l'enregistre pour vous.
2. Les scripts demandent que la synchro du code soit active.
3. Quand deux personnes modifient la même ligne, le fichier reçoit un conflit à la façon de git (`<<<<<<<`, `=======`, `>>>>>>>`). Corrigez le fichier, ou passez par le menu EEM > **Fichiers de mission** : garder la première version, garder la deuxième, ou garder les deux.
4. Un fichier local remplacé est d'abord copié dans le dossier `.eem-backup` de la mission. Rien n'est perdu.

Menu EEM > **Fichiers de mission** > **Synchro des fichiers oui / non** coupe la synchro des fichiers pour vous
seul.

Un membre qui a toute la mission partage aussi une **copie de référence** de son `mission.sqm` :
`eem_reference\mission_reference.sqm` dans le dossier de mission de chaque membre. Eden ne la charge jamais. La
ligne des fichiers de mission indique « copie de référence de <nom>, il y a N min ».

**Obtenir les mods manquants** (menu Fichiers de mission) ouvre la page Steam Workshop de chaque mod qui vous
manque, 5 au plus, quand la session connaît son identifiant Workshop.

## Langue

L'interface d'EEM existe en anglais et en français. Par défaut (**Auto**), elle suit la langue du jeu. Pour la
changer :

- le bouton de langue de l'onglet **Réglages** : chaque clic passe au choix suivant parmi Auto, English, Français ;
- menu EEM > **Affichage** > **Langue** ;
- le bouton de langue de l'écran EEM du menu principal ;
- `lang auto`, `lang en` ou `lang fr` dans la ligne de commande.

Le changement s'applique tout de suite au panneau, au menu EEM, à l'écran du menu principal et aux crédits, et il
est gardé dans votre profil Arma. Les infobulles du menu EEM restent dans la langue du jeu. Dans l'app EEM,
**Réglages** > **Profil** > **Langue dans Eden** fixe la langue transmise au jeu quand l'app lance Arma.

<a id="onglet-reglages"></a>

## Onglet Réglages

| Réglage | Rôle |
|---|---|
| Afficher les autres | Dessiner les autres dans la vue 3D |
| Autres seulement s'ils éditent | Les autres s'estompent quand ils sont inactifs |
| Notifications | Messages du type « Alice a déplacé 3 objets » |
| Copie PC | Non, 2, 5 ou 10 minutes (voir [Copie sur ce PC](#copie-sur-ce-pc)) |
| Membres carte | Dessiner les autres sur la carte 2D |
| Son des pings | Un son discret à chaque ping |
| Eden direct | Ouvrir Eden tout seul au démarrage du jeu |
| Côté | Panneau à gauche ou à droite |
| Langue | Auto, English, Français |
| **Mon nom...** | Le nom que voient les autres |
| **Serveur...** | L'adresse du serveur EEM. Vide : ce PC. |
| **Console web** | Ouvrir la console web dans un navigateur |
| **Vérif. synchro** | Copier dans le presse-papiers et le journal qui vous voyez et les dernières modifications envoyées et reçues |
| **Ouvrir l'app EEM** | Ouvrir l'app, ou sa page de téléchargement si elle n'est pas installée |
| **Mode d'emploi** | Afficher les quatre étapes dans l'onglet Session |
| **Signaler** | Rassembler les journaux dans un zip (voir [Dépannage](TROUBLESHOOTING.fr.md#rassembler-les-journaux)) |
| **À propos** | Version et crédits |

## Ligne de commande

Chaque bouton a sa commande. La ligne de commande est en bas du panneau (menu EEM > **Affichage** > **Ligne de
commande** y place le curseur). Tapez `help` pour la liste. Tout ce qui suit le mot de commande est l'argument ;
pas besoin de guillemets.

| Commande | Rôle |
|---|---|
| `connect`, `disconnect` | Se connecter au serveur ou le quitter |
| `host [titre] [private]` | Héberger une session |
| `join <code ou ligne d'invitation>` | Rejoindre une session |
| `sessions`, `invite`, `who`, `leave` | Lister les sessions, copier l'invitation, lister les membres, quitter |
| `mine`, `merge [depuis [vers]]` | Ma copie, fusion |
| `branch list`, `branch new <nom>`, `branch switch <nom>`, `branch merge <depuis> [vers]`, `branch delete <nom>` | Copies |
| `save [libellé]`, `versions`, `restore [version]` | Versions |
| `undo`, `redo`, `resync`, `verify` | Édition |
| `backup`, `sqm`, `export` | Sauvegarde locale, enregistrement sur disque, export de l'historique |
| `codesync on`, `codesync off` | Synchro du code pour la session (hôte seulement) |
| `name <texte>`, `server <adresse>`, `lang auto`, `lang en`, `lang fr` | Réglages |
| `peers`, `active`, `toasts` | Options d'affichage |
| `local` | Démarrer ou arrêter le serveur de ce PC |
| `open <onglet>` | Ouvrir un onglet du panneau |
| `app`, `console`, `howto`, `about` | Ouvrir l'app, la console web, les étapes, les crédits |

L'app EEM a le même vocabulaire dans **Console** > **Ligne de commande**. Un terminal peut l'utiliser avec
`eem.bat` (Windows) ou `eem.sh` (Linux), dans le dossier `cli` de la version. Dans l'app et le terminal, une
commande qui remplace du travail (changer de copie, restaurer, supprimer) demande d'abord ; `--yes` passe la
question. `connect`, `disconnect`, `leave`, `undo` et `redo` ne marchent que dans le jeu. Depuis un terminal,
`host` et `join` agissent sur l'Eden déjà ouvert ; ils ne lancent jamais Arma.

Exemples dans un terminal :

```text
eem status
eem sessions
eem host "Opération nuit" --private --max 6
eem join K7Q2MX
eem branch new routes
eem branch merge routes into main --strategy ours
eem restore latest --yes
eem export <session> [fichier] [--format json|md|html]
eem import <fichier>
```

Le terminal passe par l'app (`http://127.0.0.1:8181`). Avec `--server URL`, il parle directement à un serveur et
lit le jeton d'administration uniquement dans `EEM_ADMIN_TOKEN`. Options : `--json`, `--lang en|fr`, `--yes`,
`--timeout MS`. Codes de sortie : 0 fait, 1 refusé, 2 commande invalide, 3 rien à joindre. `export` et `import`
déplacent des fichiers d'historique et demandent le jeton d'administration ; `import` crée une nouvelle session
privée et affiche son code.

## L'app EEM

L'app EEM est une application de bureau facultative. Tout marche aussi depuis le panneau d'Eden.

| Page | Rôle |
|---|---|
| **Jouer** | Choisir un serveur (ce PC, le serveur partagé, un serveur enregistré), puis **Rejoindre**, **Héberger** ou **Eden solo**. Un seul bouton lance Arma sans BattlEye, avec EEM et les mods nécessaires, ouvre Eden sur le terrain de la session et rejoint ou héberge. |
| **Sessions** | Les sessions du serveur, leurs membres et leurs copies, et la carte pour rejoindre |
| **Mods** | Les mods trouvés sur ce PC : dossier du jeu, bibliothèques Steam, Launcher Arma 3 |
| **Réglages** | Profil (nom, couleur, langue), Jeu (dossier d'Arma, versions), Réseau (héberger depuis ce PC, tunnel internet, serveur partagé, état du pare-feu, mode fenêtré), Avancé |
| **Serveur** | Le serveur de ce PC, ses adresses, la console d'administration, téléchargement et import d'historique |
| **Journaux** | Les journaux de l'app, du serveur et d'Arma, et **Signaler un probleme** |
| **Documentation** | Ces guides |
| **À propos** | Version et crédits |
| **Console** | Ligne de commande, activité, clients Eden connectés, qui est là, branches, snapshots |

**Réglages** > **Réseau** > **Ouvrir Eden automatiquement en rejoignant ou en hébergeant** décide si Arma s'ouvre
directement dans Eden. Le sélecteur de langue de la barre du haut de l'app ne change que la fenêtre de l'app.

## Limites connues

- BattlEye doit être désactivé : il bloque l'extension EEM.
- L'app, les installeurs et l'extension ne sont pas signés. SmartScreen et certains antivirus les signalent.
- Tout le monde a besoin du terrain de la session. Un membre sur un autre terrain voit la session mais ne se synchronise pas.
- `mission.sqm` n'est pas synchronisé comme fichier ; chaque Eden écrit le sien à partir du contenu synchronisé.
- Le code (champs init, conditions, scripts) ne circule qu'avec la synchro du code active.
- Seuls les calques de premier niveau se synchronisent. Les commentaires d'Eden ne se synchronisent pas.
- Les liens entre deux déclencheurs, entre un déclencheur et un module, ou entre deux modules ne se synchronisent pas.
- Insérer un point de passage reconstruit les points de passage qui suivent.
- Un réordonnancement de points de passage ne s'annule pas. Annuler un changement de siège pour une unité qui n'en avait pas laisse le siège vide. Les fichiers de mission n'ont pas d'annulation.
- L'ordre des points de passage, les sièges de véhicule, les attributs supplémentaires et les attributs de mission ne font pas partie de la détection automatique de désynchronisation ; **Resynchroniser depuis le serveur** les répare.
- Une mission jamais enregistrée peut ne pas garder les attributs de mission personnalisés. Enregistrez-la d'abord.
- Avec **Héberger**, la session s'arrête quand votre jeu se ferme. Les membres gardent la mission, pas l'historique ni les copies de la session.
- Un membre retiré qui connaît le mot de passe de la session peut revenir. Changez le mot de passe.
- Deux Arma sur le même PC ne sont pas fiables. Testez avec deux PC.
