# Sauvegardes et versions

<!-- ui-extra: Enregistrer sous | OK -->

EEM garde votre mission à trois endroits. L'enregistrement est à vous, les versions à tout le monde, les copies de sécurité sont le filet d'EEM.

| Quoi | Où | Quand | Bouton |
|---|---|---|---|
| Enregistrement | Une mission Eden normale dans votre profil Arma | À la demande, puis toutes les 5 minutes | **Enregistrer ici** |
| Version | Le serveur, pour tous | À la demande, et par le serveur | **Version partagée…** |
| Copie de sécurité | Votre profil Arma | Avant qu'EEM remplace votre scène | Carte **Copies de sécurité** |

<a id="copy-on-this-pc"></a>

## Comment enregistrer la mission sur mon PC ?

1. En haut de l'onglet **Travail**, appuyez sur **Enregistrer ici**.
2. La première fois, **Enregistrer sous** d'Eden s'ouvre avec le nom rempli. Appuyez sur **OK**.
3. Ensuite EEM enregistre seul : toutes les 5 minutes, à chaque version partagée et quand vous partez.

Rien ne se passe ? **Enregistrer sous** attend peut-être derrière le panneau. EEM n'écrase jamais une de vos missions : si le nom est pris, il enregistre en `<nom>_eem`.

## Comment enregistrer une version pour tous ?

Appuyez sur **Version partagée…** dans l'onglet **Travail** et tapez un nom. « avant le pont » se retrouve mieux que « #12 ». Ctrl+Maj+B en enregistre une sans nom.

La carte **Versions** les liste. Une version enregistrée par quelqu'un n'est jamais supprimée.

## Comment revenir à une version ?

1. Sélectionnez-la dans la carte **Versions**.
2. **Comparer** montre ce qui changerait, sans rien changer.
3. **Restaurer…**, puis **Valider**.

L'hôte et les admins de la session peuvent toujours le faire. Les éditeurs aussi, sauf si l'hôte ou un admin décoche **Éditeurs : restauration** dans la carte **Versions** ; le bouton est alors grisé et la carte le dit. Le même réglage est dans l'app et la console web. Le panneau dit quand la restauration est faite, et par qui.

Le terrain fait avec Deformer revient avec la version, et ce qui est posé dessus reste au sol.

La restauration change la mission pour tous. Si la version a moins de la moitié des objets, EEM redemande avec les deux nombres. Pour annuler une restauration, restaurez la version `pre-restore`.

## Le serveur enregistre-t-il des versions seul ?

Oui, pendant l'édition et avant chaque restauration : au plus une toutes les 2 minutes, 10 gardées. **Auto : non** dans la carte **Versions** ajoute des versions minutées du jeu de l'hôte ; elles s'accumulent et restent.

## Que font Annuler et Rétablir ?

**Annuler** reprend votre dernier changement, pour tous. **Rétablir** le remet. Vous n'annulez jamais le changement d'un autre. Le réordonnancement des points de passage et les fichiers de mission n'ont pas d'annulation : utilisez une version.

<a id="safety-copies"></a>

## Ma scène a disparu en rejoignant. Comment la récupérer ?

EEM a gardé une copie de sécurité avant de la remplacer.

1. Quittez la session et ouvrez un nouveau scénario sur le même terrain.
2. Ouvrez la page d'aide (le bouton ?) et appuyez sur **Remettre une copie de sécurité**.

Pour une copie plus ancienne : carte **Copies de sécurité**, sélectionnez-la, **Remettre…**, **Valider**. Ses objets sont ajoutés ; rien n'est retiré. **Copier maintenant** en fait une avant un essai osé. EEM garde les 5 dernières, avec les groupes, les points de passage et les liens.

<a id="session-file"></a>

## Comment mettre toute une session dans un fichier, et la reprendre ?

Dans l'onglet **Travail**, **Exporter la session** enregistre la mission, puis écrit toute la session (objets, historique, versions enregistrées, branches) dans un fichier de `%LOCALAPPDATA%\EEM\exports`. Le chemin est copié, et **Ouvrir le dossier** le montre. C'est le même fichier que l'appli EEM exporte et importe.

**Importer une session** liste ce dossier ; **Coller un chemin** prend un fichier ailleurs. **Voir ce fichier** montre son nom, son terrain, sa taille, ses objets, ses versions et sa date, et ce qu'un import ferait ici, avant tout envoi :

- ceci remplace ce qui est ici, quand Eden a déjà une mission ouverte ou que vous êtes dans une session ;
- le fichier est sur un autre terrain : **Importer, ouvrir** rouvre d'abord Eden sur ce terrain, jamais d'import sur la mauvaise carte ;
- le terrain n'est pas installé : seul **Importer seul** fonctionne ;
- les mods qu'il utilise et que ce PC n'a pas, par leur nom.

**Importer, ouvrir** importe le fichier et l'ouvre ici. **Importer seul** l'ajoute au serveur comme nouvelle session et copie son code d'invitation ; vous restez où vous êtes. Le bouton dessous, **Visibilité : privée** ou **Visibilité : publique**, dit ce que sera cette nouvelle session : il part du choix du fichier, et un appui le change.

**Remplacer cette session** est pour l'hôte ou un admin, dans une session. Il met le contenu du fichier à la place de celui de la session, pour tous ceux qui y sont, après une question qui nomme les deux. L'ancien contenu n'est pas perdu : il part dans la corbeille du serveur, d'où un admin peut le ramener. Un serveur sans dossier de projets n'a pas de corbeille, et refuse.

Quand le fichier est sur un autre terrain, la question le dit : toute la session y passe (serveurs 0.7.1 ; un plus ancien refuse). L'Eden de personne ne change tout seul :

- chacun, sur la mission principale, peut changer de terrain ou rester ;
- quelqu'un dans une branche reçoit une note et continue sur son PC. Ces changements ne sont pas partagés tant qu'il ne change pas de terrain. Si le fichier ne contient pas sa branche, il doit enregistrer sa mission : l'ancien contenu reste 7 jours dans la corbeille du serveur ;
- quelqu'un qui n'a pas le terrain apprend lequel, et reste.

Changer de terrain garde d'abord une [copie de sécurité](#safety-copies) de la scène ouverte (objets, déclencheurs, modules, marqueurs, groupes, points de passage et liens).

Quand un fichier est refusé, le panneau dit quelle entrée est fausse et pourquoi. Les changements faits sur des branches supprimées avant l'export sont laissés de côté, et le panneau dit combien.

Dans une session sur un serveur 0.7, le fichier passe par la connexion du jeu lui-même : un serveur distant le reçoit aussi, par un tunnel compris, sans jeton d'admin. L'export prend le même chemin. Hors session, ou sur un serveur plus ancien, l'import passe par le serveur de ce PC (démarré avec **Héberger** ou le bouton serveur), car il demande les droits d'admin de ce serveur ; **Remplacer cette session** n'y est pas proposé. La ligne de commande a `export` et `import [fichier]`.

<a id="settings-saving"></a>

## Que contient Réglages > Sauvegarde ?

| Bouton | Effet |
|---|---|
| **Copie PC : 5 min** | Fréquence de l'enregistrement : non, 2, 5 ou 10 minutes |
| **Écrire sur disque** | Un dossier de mission séparé à la version actuelle |
| **Sauvegarder** | Une copie de la session dans votre profil ; les 5 dernières restent |
| **Exporter** | L'historique de la session, en deux fichiers. Ctrl+Maj+X |
| **Ouvrir le dossier** | Ouvre le dossier des exports |

En détail : [Modèle de synchro](../dev/sync.fr.md).
