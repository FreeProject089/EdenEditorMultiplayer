# L'appli EEM

<!-- ui-extra: Informations complémentaires | Exécuter quand même -->

L'appli lance Arma avec vos mods et BattlEye coupé, ouvre Eden sur le bon terrain, et héberge ou rejoint au passage. Elle est facultative : le panneau Eden fait pareil en plus d'étapes.

Lancez `EEM.exe` depuis le dossier `bin` du mod Workshop, ou depuis le menu Démarrer après un installeur.

## Comment m'y retrouver ?

La barre latérale a **Jouer**, **Sessions**, **Mods**, **Serveur**, **Compatibilité**, **Docs**, **Réglages** et **Aide**. Ctrl+1 à Ctrl+8 y mènent ; F5 relit ce PC.

## Que disent les lignes en bas de la barre latérale ?

Une ligne chacun pour **Session**, **Arma 3** et **Serveur**, avec l'état en toutes lettres :

- **Session** : la session où vous êtes, avec **Publique** ou **Privée**, ou **Aucune session** ;
- **Arma 3** : **Lancé**, **Pas lancé**, ou **Introuvable** (indiquez le dossier du jeu dans **Réglages**) ;
- **Serveur** : **En marche sur ce PC** ou **Lancé par le jeu**, avec son port, ou arrêté.

Cliquez sur une ligne pour ouvrir la page qui s'en occupe.

## Comment lancer une session depuis l'appli ?

![La page Jouer : la liste de vérification, la phrase qui dit ce que fait le lancement, et Héberger](../images/app-play-fr.png)

Sur **Jouer**, corrigez ce qui est orange ou rouge dans la liste en haut. Une phrase dit alors ce que le lancement va faire : héberger ou rejoindre, où, quelle mission ou quel terrain, combien de mods et de places. Vous la changez avec :

1. **Mods** : les mods à charger. **Choisir les mods** les change.
2. **Comment** : **Héberger**, **Rejoindre** ou **Seul**.
3. **Où** : **Nouvelle sur un terrain**, ou **Une mission existante**.

Appuyez ensuite sur **Héberger et lancer Arma**, **Rejoindre et lancer Arma** ou **Ouvrir Eden**.

Pour héberger, réglez **Réseau**, **Titre de la session**, **Visibilité** et **Joueurs maximum**. **Plus de réglages** contient le partage des scripts et les **Mods requis**, choisis parmi les mods avec lesquels vous jouez, avec **Refuser les joueurs qui ne les ont pas** s'ils sont indispensables. Pour rejoindre, collez toute l'invitation dans **Invitation**. Le bouton reste en bas de la fenêtre ; la ligne à côté dit ce qui manque.

Après le clic, les étapes s'affichent sous le bouton au fur et à mesure : **Arma est lancé**, **Le jeu a lu l’ordre de lancement**, puis **Vous êtes dans la session**. La dernière ne s'affiche que pour une session sur le serveur de ce PC ; sur un autre serveur, le panneau EEM dans Eden vous le dit. **Publique** ou **Privée** est retenu pour la prochaine fois.

Si l'hôte vous a donné une invitation de liste (elle commence par `eeml_`), collez-la aussi dans **Invitation**, après l'adresse. Quand la session ou le serveur est verrouillé, ou ne laisse entrer que les personnes listées, l'appli le dit avant le lancement d'Arma : **Rejoindre quand même** continue si vous êtes déjà membre ou sur la liste, et le serveur décide.

### Quelle copie d'EEM Jouer lance-t-il ?

La plus récente de ce PC. L'appli regarde la copie du Workshop, le `@EEM` de chaque dossier du jeu et la copie fournie avec elle, et compare la version écrite dans le `eem.pbo` de chaque copie, jamais la date des dossiers. Une copie sans son `EEM_x64.dll` ne peut pas joindre le serveur : elle ne démarre que s'il n'y a rien d'autre.

Dans **Réglages** > **Arma 3** > **Copie d’EEM à charger**, **La plus récente** est le choix par défaut. **Copie locale** lance une copie hors Workshop, une version que vous avez construite par exemple.

Dès qu'il y a un choix, une ligne sous le bouton de lancement dit quelle copie démarre, avec sa version et la fin de son dossier : « Lance EEM 0.7.1 depuis ...\Arma 3\@EEM. » Quand une autre copie du PC est plus récente, une ligne orange dit laquelle, là et dans le message après le lancement ; le journal de l'appli garde la même ligne. Avec **Copie locale** et deux copies locales, **Copie locale à lancer** en choisit une, et l'appli s'en souvient. Si ce dossier a disparu, la copie locale la plus récente démarre et l'appli le dit.

## Pourquoi l'appli a refusé de lancer Arma ?

Un mod choisi a besoin d'un autre qui n'est pas installé (Ivanivka a besoin de CUP Terrains - Core, par exemple). Arma s'arrêterait au démarrage avec « Addon ... requires addon ... ». L'appli nomme les mods manquants ; chacun ouvre sa page Workshop. **Démarrer quand même** lance Arma malgré tout. Un mod nécessaire déjà installé est ajouté au lancement pour vous.

L'appli lit ce dont chaque mod a besoin dans ses PBO. Un mod qu'elle ne sait pas nommer est montré par son nom d'addon, avec une recherche Workshop.

Elle refuse aussi un lancement dont la ligne de commande dépasserait la limite de Windows, 32767 caractères (environ 430 mods), et dit combien de mods sont cochés : Windows couperait la ligne et Arma chargerait une autre liste. Désactivez-en quelques-uns dans **Mods**.

## Puis-je rejoindre avec Arma déjà ouvert ?

Oui, si l'appli a lancé cet Arma avec les mêmes mods : l'ordre va à l'Eden ouvert, sans redémarrage. Avec d'autres mods, fermez Arma et cliquez à nouveau.

## Pourquoi ma mission n'est pas dans la liste ?

Eden n'ouvre que les missions du profil avec lequel Arma démarre, et pas une mission `.pbo` compressée avant qu'elle soit décompressée. La liste signale les deux. **Parcourir…** choisit un autre dossier.

## Comment gérer les sessions ?

![La page Sessions : chaque session avec son hôte, ses joueurs, son terrain et ce qui manque à ce PC](../images/app-sessions-fr.png)

Sur **Sessions**, appuyez sur **Se connecter** pour le serveur de ce PC, ou donnez une **Adresse du serveur** avec son jeton admin ou un code de session. Chaque session dit qui l'héberge, qui est dedans, son terrain, et lesquels de ses mods requis vous manquent. **Rejoindre** lance Arma avec vos mods et la rejoint. Ouvrez une session pour **Membres**, **Branches**, **Versions**, **Activité** et **Réglages** (mot de passe, visibilité, limite de joueurs, verrous stricts, code).

Avec la clé d'administration, chaque membre porte la marque du serveur : **Nouveau ici**, **Déjà vu**, ou **Nom non confirmé** (un identifiant de joueur connu arrivé sans sa preuve) ; survolez-la pour la note que garde le serveur. **Oublier…** efface ce que le serveur sait de ce joueur, après une question. Sous les membres, **Tenus dehors** montre qui a été retiré, le temps restant et par qui, avec **Laisser revenir**. **Gérer dans la console** ouvre la console web sur cette session ; elle y demande la clé d'administration. Un hôte sans la clé obtient un laissez-passer de console par le jeu, pas par l'appli.

### Comment renommer une session ?

Ouvrez la session, puis **Renommer…** à côté de son nom (avec la clé d'administration). Le nouveau nom, 64 caractères au plus, apparaît dans la liste dès que le serveur l'a pris. Dans le jeu, l'hôte la renomme depuis Eden.

Chaque session dit aussi si son terrain est sur ce PC et quand elle a servi pour la dernière fois. **Rejoindre** dit, avant le clic, ce qui va se passer : « Arma démarre sur Altis et rejoint Operation Harbor ». Vous ne choisissez jamais la carte : l'appli démarre Arma sur le terrain de la session. Un terrain absent de ce PC est nommé, avec le mod à installer.

<a id="new-session"></a>

## Comment créer une session ?

![Nouvelle session, à partir d'un terrain : la phrase dit ce que fera la connexion](../images/app-new-session-fr.png)

Avec le jeton admin, **Nouvelle session** demande de quoi **Partir de** :

| Choix | Ce qui se passe |
|---|---|
| **Vide** | Pas de terrain : la première personne qui la rejoint l'héberge, sur le terrain qu'elle ouvre. |
| **Un terrain** | Une mission vide sur ce terrain. Qui la rejoint depuis l'appli démarre Arma dessus ; le premier l'héberge. Un terrain venu d'un mod dit quel mod il faut aux joueurs. |
| **Une mission** | Une des missions enregistrées sur ce PC. Vous l'hébergez : **Continuer dans Jouer** remplit la page Jouer, qui démarre Arma sur le terrain de la mission, l'ouvre, et en fait la session. |
| **Un fichier de session** | **Choisir le fichier…** ouvre l'import ci-dessous. |

Le nom, **Publique** ou **Privée**, la limite de joueurs et le mot de passe se règlent comme avant. La fenêtre dit en une phrase ce qui va se passer.

## Comment garder une copie d'une session ?

Ouvrez la session, puis **Versions**. Sous **Copies** : **Mission (.sqm)** est la carte telle qu'Eden l'ouvre, **Historique (page)** dit qui a changé quoi. Vous choisissez où va le fichier ; la fenêtre s'ouvre dans `Documents\EEM\Exports`. **Ouvrir le dossier** le montre. L'historique demande le jeton admin.

<a id="session-file"></a>

## Comment exporter une session entière, ou en importer une ?

**Exporter la session**, à côté du nom de la session, enregistre toute la session dans un fichier : objets, historique, versions et branches. Il faut le jeton admin.

**Importer une session**, en haut de la page, lit un tel fichier et montre ce qu'il contient (nom, terrain, objets, versions, taille, date) avant tout envoi. Il prévient quand :

- une session du même nom ou du même identifiant est déjà sur le serveur ;
- le terrain n'est pas celui choisi sur Jouer (un bouton y passe Jouer) ;
- le fichier nomme des mods absents de ce PC (chacun avec sa page Workshop).

Vous choisissez si la session importée est **Privée** ou **Publique** ; le choix du fichier est proposé d'abord. Elle arrive avec son propre code, et l'appli vous garde sa place d'hôte : **Rejoindre**, dans le message qui suit, l'ouvre dans Eden en tant qu'hôte.

Quand la session du fichier est déjà sur le serveur et que vous pouvez la changer (avec le jeton admin, ou comme hôte pour qui cette appli l'a importée), **Remplacer cette session** échange plutôt son contenu contre celui du fichier. Ses membres, son code et ses règles restent ; l'ancien contenu part 7 jours dans la corbeille du serveur, d'où la console peut le restaurer. Quand le fichier est sur un autre terrain, le bouton nomme ce terrain : chacun dans la session peut alors suivre ou rester (serveurs 0.7.1). La fenêtre dit ce qui est perdu avant de confirmer, et le résultat dit où l'ancien contenu est parti.

Importer marche sur tout serveur qui le propose (EEM 0.7 ou plus), avec ou sans le jeton admin. Le panneau Eden fait de même depuis le jeu : voir [Sauvegardes et versions](versions.fr.md#session-file).

<a id="unofficial-addon"></a>

## Puis-je ajouter un addon non officiel ?

![Le bloc Addons EEM sur Mods : la liste, Ajouter un addon, et ce que sont devenus les derniers](../images/app-mods-fr.png)

Sur **Mods**, et de même sur **Compatibilité**, le bloc **Addons EEM** liste les addons de ce PC : les officiels (quand leur mod est installé) et ceux que vous avez ajoutés, chacun avec sa provenance et s'il marche. Sa case active ou désactive son mod.

Pour en ajouter un, appuyez sur **Ajouter un addon…** et choisissez **Un dossier…** ou **Un zip…**, ou déposez le dossier ou le `.zip` n'importe où sur la fenêtre : un cadre dit où il arrive pendant que vous le glissez. L'appli vérifie que c'est un addon EEM avant de le copier dans son dossier d'addons (**Ouvrir le dossier des addons** le montre). Chacun est listé **Ajouté** ou **Refusé**, avec la raison : introuvable, pas un addon EEM, trop gros, un zip illisible ou qui pointe hors de son dossier, un addon du même nom déjà là, ou une copie qui a échoué.

Un addon ajouté est montré comme non officiel et n'est jamais activé tout seul. **Supprimer la copie** ne retire que la copie de l'appli. Un addon est du code de quelqu'un d'autre qui tourne dans votre jeu : n'en prenez que de personnes de confiance. **Réglages** garde la liste brute des dossiers, pour un addon sur lequel vous travaillez sur place.

## Comment charger la liste de mods d'un ami ?

Sur **Mods**, appuyez sur **Ouvrir un preset** ou déposez le fichier `.html` du lanceur Arma 3 sur la fenêtre. Vous le relisez avant qu'il remplace votre sélection. **Exporter la sélection** écrit la vôtre. **Analyser à nouveau** après un téléchargement Steam.

Quand vous rejoignez une session, l'appli ajoute au lancement les mods qu'elle demande et qui sont sur ce PC, et nomme ceux qui manquent. **Ouvrir sur le Workshop** sur un mod ouvre sa page.

## À quoi sert la page Serveur ?

![La page Serveur : ce qui tourne et où, l'adresse à donner, la clé d'administration et le dossier de données](../images/app-server-fr.png)

À faire tourner un serveur EEM pour vos amis. Le bloc du haut dit en une phrase ce qui tourne et où (lancé par cette appli, par le jeu ou par un autre programme, sur quel port, depuis quand), avec les actions qui vont avec : **Démarrer le serveur**, ou **Redémarrer** et **Arrêter le serveur** (Arrêter demande d'abord, et prévient quand quelqu'un d'autre l'a lancé). Les **Derniers problèmes** du serveur y sont listés en clair.

- **L’adresse à donner** : le réseau (local, tunnel, public), l'adresse et le code de session à copier, **Copier l’invitation**, et s'il répond.
- **Clé d’administration** : cachée jusqu'à **Afficher** ; **Copier** la copie sans la montrer, et **Ouvrir la console d’administration** ouvre la console web qui la demande.
- **Test de l’adresse** et **Vérifier la connexion** testent le port et le pare-feu ([Pare-feu](network.fr.md)).
- **Ce que le serveur garde** : son **Dossier de données** (avec **Ouvrir le dossier**) et la **Place occupée**, rapportée à la limite quand il y en a une : à la limite, plus rien n’est enregistré, ni dans les nouvelles sessions ni dans celles déjà ouvertes (on peut encore les lire et les rejoindre). Une session a aussi une limite d’historique : quand il est plein, enregistrez une version et continuez dans une nouvelle session. Il dit aussi ce que **Publique** et **Privée** veulent dire pour les nouvelles sessions.
- **Détails techniques**, repliés : le port (**Changer dans Réglages**), le programme, sa version et le journal du serveur.
- **Limites**, dans les détails techniques quand le serveur tourne : **Mot de passe obligatoire**, **Sessions au plus**, **Joueurs par session au plus** et le **Plafond de données**. **Enregistrer les limites** les applique tout de suite, sans redémarrage ; la page montre ce que le serveur a répondu, jamais ce que vous avez tapé. **Réinitialiser les réglages du serveur…** dit d'abord ce qui revient aux valeurs de démarrage et ce qui n'est pas touché (sessions, données, comptes, clé d'administration).

## Comment changer la clé d'administration ?

Sur **Serveur**, sous **Clé d’administration**, appuyez sur **Nouvelle clé d'administration…**. La question dit ce qui se passe : l'ancienne clé cesse de marcher tout de suite, et tout autre onglet de console ou toute autre appli qui l'utilisait est déconnecté. Cette appli continue de marcher : le serveur écrit la nouvelle clé dans le fichier de clé de ce PC, et la nouvelle clé s'affiche une fois, avec **Copier la nouvelle clé**, pour un autre PC ou une autre console qui en a besoin.

Si quelqu'un crée une nouvelle clé depuis la console web, l'appli s'en aperçoit au premier refus, relit le fichier de clé de ce PC et continue avec la nouvelle clé. Quand le fichier ne l'a pas non plus, l'appli le dit et n'essaie plus l'ancienne clé : redémarrez le serveur depuis la page Serveur, ou connectez-vous avec la nouvelle clé sous **Un autre serveur**.

Seule la clé d'administration elle-même (le propriétaire) peut en créer une nouvelle. Une appli connectée avec la clé d'un compte voit pourquoi le bouton n'est pas là.

## Comment donner un compte d'administration à quelqu'un ?

Sur **Serveur**, **Personnes qui peuvent administrer** liste les comptes : nom, rôle, état (actif, invité, invitation expirée, coupé) et dernière utilisation. **Ajouter quelqu'un…** demande un nom et un rôle :

- **Admin** : tout sauf les comptes, une nouvelle clé d'administration et la réinitialisation des réglages.
- **Modérateur** : les sessions et leurs membres sur tout le serveur ; ni réglages du serveur, ni journal.

Vous obtenez un lien à usage unique, valable 48 heures, affiché seulement à ce moment, avec **Copier le lien** ; il porte l'adresse du tunnel de ce serveur quand il y en a un, sinon l'adresse de ce PC sur votre réseau, et la page dit laquelle. L'ouvrir donne à cette personne sa propre clé. Chaque compte a **Couper** (ou **Rétablir**), un changement de rôle, **Nouvelle invitation** (sa clé actuelle s'arrête) et **Supprimer**, chacun après une question. L'appli n'écrit jamais une clé ni un lien d'invitation dans son journal, ses réglages ou un rapport de problème.

Seule la clé d'administration elle-même (le propriétaire) voit ce bloc.

## Comment verrouiller mon serveur ?

Sur **Serveur**, **Qui entre** a deux interrupteurs :

- **Verrou** : personne de nouveau n'entre depuis une autre machine, ni nouveau membre ni nouvelle session.
- **Personnes listées seulement** : depuis une autre machine, seules les personnes de la liste du serveur entrent.

Chaque interrupteur demande d'abord et dit qui entre toujours : ce PC, qui a la clé d'administration, et les membres déjà dans une session, qui retrouvent leur place. Activer **Personnes listées seulement** alors que personne n'est sur la liste demande une fois de plus : tout nouveau venu serait refusé, peut-être vous aussi depuis un autre PC.

**Sur la liste** montre chaque personne, quand et par qui elle a été ajoutée, avec **Retirer de la liste** (après une question ; quelqu'un qui joue en ce moment reste). Pour y mettre des gens :

- **Faire une invitation** : une invitation pour une personne, valable 7 jours, à usage unique. Elle ne s'affiche qu'à ce moment, avec **Copier l’invitation** : donnez-la en privé. La personne la colle dans **Invitation** avec l'adresse en rejoignant, et elle est sur la liste à partir de là. L'appli n'écrit jamais une invitation dans son journal, ses réglages ou un rapport de problème.
- **Ajouter une personne connue du serveur** : quelqu'un déjà venu dont le jeu a prouvé l'identité.
- **Retirer les invitations** arrête toutes les invitations pas encore utilisées.

Une session a la même chose, pour elle seule, dans son onglet **Qui entre** sur **Sessions** : **Verrou**, **Personnes listées seulement**, sa liste, ses invitations, et ses membres absents de la liste, chacun avec un bouton pour l'ajouter. Ses membres retrouvent toujours leur place.

Une fois une session verrouillée ou sur liste, son code seul ne l'ouvre plus sur **Sessions** depuis un autre PC : l'appli le dit. Elle s'y ouvre encore avec la clé d'administration, ou avec le code d'une session que cette appli a importée, car l'appli y garde sa place jusqu'à sa fermeture.

Qui peut quoi : le propriétaire et les administrateurs font tout. Un modérateur peut fermer, pas ouvrir : activer un interrupteur, retirer quelqu'un, retirer les invitations, mais jamais désactiver, ajouter ou inviter. L'hôte d'une session peut ouvrir et fermer sa propre session, par invitation.

Tant que le serveur est verrouillé ou ne laisse entrer que les personnes listées, **Nouvelle session** et **Importer une session** sont refusés depuis une autre machine : créez la session depuis le PC du serveur, ou avec la clé d'administration. Dans la liste des sessions, **Verrouillée** ou **Personnes listées seulement** s'affiche à côté de chaque session concernée.

## Que sont Compatibilité, Docs et Aide ?

- **Compatibilité** : quels mods Eden marchent en session, avec le même bloc **Addons EEM** que **Mods** (ouvrir le dossier des addons, en ajouter un depuis un dossier ou un zip, voir ce qui est installé).
- **Docs** : ce guide, hors ligne.
- **Aide** : **Créer un rapport de problème…** ([Rapports de problème](debugging.fr.md)), les dossiers de données et de rapports d'Arma, les liens de la communauté, et **Mises à jour** : **Rechercher une mise à jour** cherche une nouvelle version d'EEM sur GitHub, seulement quand vous cliquez. Steam met à jour une copie du Workshop ; une copie venue du zip est remplacée par l'appli après vérification du téléchargement. Sous **À propos**, **Lire la licence** montre la GNU GPL v3 sous laquelle EEM est livré. Au premier démarrage, une courte note le dit une fois ; **OK** ou Échap la ferme, **Voir la licence** ouvre le texte.

## Que contiennent les Réglages ?

| Section | Ce que vous réglez |
|---|---|
| **Apparence** | **Langue** et **Thème** de l'appli |
| **Eden** | **Langue dans Eden**, **Ouvrir Eden directement au lancement d’Arma**, **Lancer Arma en fenêtre** |
| **Arma 3** | **Dossier du jeu**, **Lancer le jeu via** Steam ou l'exe, **Copie d’EEM à charger** (**La plus récente** ou **Copie locale**) |
| **Réseau** | **Port du serveur**, **Serveur partagé**, **Adresse publique de ce PC** |
| **Vous** | **Nom montré aux autres** |
| **Clavier** | Les raccourcis de l'appli |

Appuyez sur **Enregistrer**, ou **Annuler les modifications**.

## « Arma 3 introuvable ». Que faire ?

Indiquez le dossier qui contient `arma3_x64.exe` dans **Réglages** > **Arma 3** > **Dossier du jeu**. Si le mod EEM est introuvable : abonnez-vous sur le Workshop, puis **Analyser à nouveau** sur **Mods**.

En détail : [L'appli, en interne](../dev/app.fr.md).
