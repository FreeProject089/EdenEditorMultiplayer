# Le panneau Eden

Le panneau EEM se place au bord de la vue Eden. Ctrl+Maj+E l'affiche ou le masque.

![L'onglet Travail du panneau EEM, en session](../images/dock-work-fr.png)

## Comment l'afficher, le masquer ou le replier ?

Ctrl+Maj+E ou le bouton EEM de la barre d'outils d'Eden l'affiche ou le masque. « le replie en languette ; » le ressort. Côté et largeur : **Réglages** > **Largeur du panneau**.

<a id="header"></a>

## Que veut dire le mot en haut ?

| Mot | Sens |
|---|---|
| **Hors ligne** | Pas connecté à un serveur |
| **En ligne** | Connecté, pas encore en session |
| **En session** | Les changements passent dans les deux sens |
| **Serveur injoignable** | Le serveur ne répond pas |
| **En cours** | Une action tourne |
| **Non synchronisé : autre terrain** | Votre Eden est sur un autre terrain que la session |

La ligne en dessous dit quoi faire ensuite. Lisez-la d'abord.

## Pourquoi le panneau me demande-t-il de valider ?

Tout ce qui remplace ou supprime du travail demande d'abord **Valider** ou **Annuler**. Sans réponse en 60 secondes, rien ne change.

Après Fichier > Nouveau ou Ouvrir en session, rien ne part tant que vous n'avez pas choisi :
**Garder celle de la session**, ou **Prendre cette mission pour tous** (ou **Utiliser la mission ouverte** sous
Fichiers de mission), qui remplace la mission de tout le monde par la vôtre. Elle demande d'abord, donne le nombre
d'éléments envoyés, et le dit en capitales quand votre mission est VIDE. L'ancienne mission de la session est gardée
en version dans tous les cas. Le choix vous attend encore après une prévisualisation.

## Que contient l'onglet Session ?

Hors session :

- **Héberger une session** : en lancer une ([Héberger](hosting.fr.md)), ou **Démarrer le serveur** et **Démarrer le tunnel** à la main.
- **Rejoindre une session** : **Coller une invitation…** ou **Rejoindre la dernière session**.
- **Serveur et liste publique** : se connecter à un serveur, rejoindre une session listée.

En session :

- **Invitation** : le code et les adresses, **Copier l'adresse seule**. L'hôte ou un admin a aussi
  **La rendre privée** (ou publique) et **Renommer** : le nouveau nom s'affiche dans la liste des sessions et dans le
  panneau de tous.
- **Champs init et code** : si le [code passe](mission-files.fr.md#code-sync).
- **Synchro** : **Vérifier la synchro** et **Réparer** ([quand s'en servir](editing-problems.fr.md#my-changes-do-not-reach-the-others)).
- **Quitter** : **Quitter la session**, en gardant une sauvegarde locale.

## Que contient l'onglet Travail ?

En haut : **Enregistrer ici**, **Version partagée…**, **Annuler**, **Rétablir** et **Non partagé**. Puis [**Exporter la session** et **Importer une session**](versions.fr.md#session-file) : toute une session dans un fichier et retour, serveur distant compris, et pour l'hôte **Remplacer cette session** par le contenu du fichier (l'ancien contenu part dans la corbeille du serveur). Puis les cartes [**Versions** et **Copies de sécurité**](versions.fr.md), [**Copies et branches** et **Conflits de fusion**](branches.fr.md), et [**Fichiers de mission**](mission-files.fr.md).

## Que veut dire « Non partagé : 3 » ?

Trois de vos changements sont restés sur votre PC, par exemple du code sans synchro du code. Appuyez pour voir chacun avec sa raison et un bouton pour corriger. Voir [Un changement non partagé](editing-problems.fr.md#eem-says-a-change-was-not-shared).

<a id="people-tab"></a>

## Que faire depuis l'onglet Membres ?

Sélectionnez un membre, puis :

- **Aller vers** place votre caméra là où il regarde.
- **Ping ici** marque le centre de votre vue 8 secondes, pour tous ceux sur votre copie. Alt+Q pinge sous le curseur. Un clic droit dans Eden, puis **Ping ici**, pinge le point cliqué.
- **Suivre** garde votre caméra sur lui. Bougez la caméra pour arrêter.
- **Éditeur / lecteur** et **Retirer de la session** : hôte ou admin seulement.

Une personne retirée est tenue dehors 24 heures et le code d'invitation change, donc une ancienne invitation ne marche plus ; ceux qui restent reçoivent le nouveau code, et **Copier l'invitation** le donne. Qui est tenu dehors apparaît en fin de liste, avec l'heure de fin ; sélectionnez la personne et appuyez sur **Laisser revenir** (hôte ou admin) pour lever plus tôt.

Les membres apparaissent aussi dans la vue 3D et sur la carte (**Réglages** > **Affichage**).

<a id="who-is-who"></a>

## Comment savoir qui est vraiment quelqu'un ?

Si vous êtes l'hôte ou un admin, un serveur 0.7.0 vous dit ce qu'il sait de chaque membre, entre parenthèses après son
nom dans la liste :

- **nouveau** : la première fois que ce serveur le voit.
- **connu** : déjà vu. Son jeu ne le prouve pas encore : c'est une bonne supposition, pas une preuve.
- **vérifié** : déjà vu, et son jeu l'a prouvé avec le secret que le serveur lui a donné.
- **nom non confirmé** : quelqu'un utilise l'identifiant d'une personne que le serveur connaît, sans la preuve de
  cette personne. Peut-être quelqu'un d'autre : vérifiez avec lui avant de lui donner un rôle.

Sélectionnez un membre pour voir, sous la liste, les autres noms qu'il a utilisés sur ce serveur, quand il est venu la
première fois et combien de fois il est venu. Les notes sur les personnes s'écrivent et se lisent dans la console web
([Gérer dans la console](#console-pass)). Les autres membres ne voient rien de tout cela, et un serveur plus ancien n'en
envoie rien.

Votre jeu garde le secret que son serveur lui a donné dans votre profil Arma, un par adresse de serveur (16 serveurs
au plus), et le montre à chaque arrivée sur ce serveur : vous restez la même personne après un redémarrage du jeu. Il
ne va à aucun autre serveur et n'est jamais écrit dans un journal ni dans un rapport de problème. La première fois que
vous rejoignez un serveur, votre jeu apprend seulement qu'il peut en demander un ; il le demande à la suivante, et
d'ici là le serveur vous voit au mieux **connu**.

<a id="console-pass"></a>

## Comment laisser un ami gérer ma session ?

**Gérer dans la console**, en bas de l'onglet Membres, pour l'hôte et les admins de la session, quand le serveur le
propose :

- **Ouvrir** demande un passe au serveur et ouvre la console web dans votre navigateur, sur cette session.
- **Copier le lien** demande un passe et copie le lien, pour l'ouvrir sur un autre PC ou l'envoyer à un ami.
- **Fin du passe** arrête votre passe aussitôt.

Qui a le lien peut gérer les membres de cette session (rôles, retrait, retour, notes) et ses réglages (nom,
visibilité, mot de passe, mods requis) et voir ses versions, pendant 12 heures, et rien d'autre sur le serveur. Ne le donnez qu'à une
personne de confiance, ne le publiez jamais. En demander un autre termine le précédent. Il prend fin aussi quand vous
n'êtes plus hôte ni admin, quand la session ferme et quand le serveur redémarre. Si le serveur tourne sur votre PC, le lien copié prend son adresse
internet ou réseau, pour qu'un ami puisse l'ouvrir ; sans l'une ni l'autre, il ne s'ouvre que sur votre PC, et le
panneau le dit. Voir aussi [la page réseau](network.fr.md).

<a id="lock"></a>

## Comment verrouiller ma session ?

**Qui peut entrer**, dans l'onglet Personnes, pour l'hôte et les admins de la session, quand le serveur le propose.
Cliquez **Verrouillée** : personne de nouveau ne peut entrer, quel que soit son code ou son lien. Ceux qui sont déjà
là gardent leur place, et reviennent comme d'habitude après un aperçu ou une coupure. Cliquez encore pour rouvrir la
session. L'interrupteur montre ce que dit le serveur, il change donc un instant après votre clic. Les autres membres
voient une ligne qui dit que la session est verrouillée, et les listes de sessions (Eden et le menu principal) la
marquent `[verrouillée]`, ou `[sur invitation]` quand seule la liste entre.

Quelqu'un qui essaie de rejoindre une session verrouillée en est averti, dans le panneau et dans le menu principal,
et invité à voir l'hôte. Un serveur peut aussi être verrouillé en entier par son propriétaire (dans la console du
serveur ou l'appli, pas depuis le jeu) : une connexion dit alors que le serveur n'accepte personne de nouveau.

<a id="allow-list"></a>

## Comment ne laisser entrer que certaines personnes ?

Dans la même carte, cliquez **Liste seulement**. Dès lors, seules les personnes de la liste entrent ; les autres ont
besoin d'une invitation.

- **Ajouter la sélection** met sur la liste le membre sélectionné dans la liste des personnes, en un clic. Le serveur
  liste une personne, pas un nom : il refuse un membre qui ne lui a jamais prouvé qui il est (un jeu plus ancien, ou
  une première visite). Envoyez-lui plutôt une invitation.
- **Inviter** crée une invitation et la copie : la ligne d'invitation habituelle suivie de `eeml_...`. Elle fait
  entrer une personne, une fois, dans les 7 jours, et n'est montrée qu'une fois dans la carte. Votre ami colle toute
  la ligne dans Coller une invitation... (onglet Session, ou dans la case du code du menu principal) ; une invitation `eeml_...`
  seule rejoint la session sélectionnée dans la liste.
- **Retirer** enlève de la liste la personne sélectionnée, après une question. Si elle est là, elle garde sa place.
- **Retirer les invitations**, après une question, arrête toutes les invitations pas encore utilisées.

Si vous activez la liste alors que d'autres sont là, le panneau le dit d'abord : ils gardent leur place et n'ont
besoin d'une invitation que pour revenir comme quelqu'un de nouveau. Il propose ensuite de mettre tous ceux qui sont
là sur la liste.

Une connexion refusée dit toujours pourquoi : la session est verrouillée, le serveur est verrouillé, la session ne
laisse entrer que sa liste (demandez une invitation à l'hôte), la liste est pleine (500 personnes), le registre des
personnes du serveur est plein (son propriétaire fait de la place dans la console, Personnes), ou trop d'essais sont
venus de cette adresse cette minute, entrées refusées et invitations fausses comprises (réessayez dans une minute).

<a id="editor-preferences"></a>

## Puis-je donner mes réglages de grille et de caméra à quelqu'un ?

Oui, avec **Préférences de l'éditeur** en bas de l'onglet Membres. **Partager mes préférences** propose les vôtres :
les pas de grille pour déplacer, tourner et mettre à l'échelle et si chaque grille est active, le mode vertical,
l'aimantation à la surface, les vitesses et la hauteur de la caméra, le groupement
automatique et les compositions dans un calque. Votre son, vos graphismes, vos commandes, la difficulté et les
réglages client de CBA ne sont jamais envoyés.

Rien ne change seul sur le PC de quelqu'un. Les autres reçoivent un petit avis ; l'offre attend dans la carte avec
chaque changement, ancienne valeur puis nouvelle :

- **Accepter** l'applique. Vos valeurs d'avant sont gardées d'abord.
- **Pas maintenant** l'écarte ; la même offre n'est plus proposée.
- **Jamais** arrête les offres de cette personne.
- **Ignorer les offres** écarte chaque offre sans avis.

**Remettre mes préférences** revient à ce que vous aviez avant la dernière offre acceptée. Les cinq dernières
sauvegardes sont gardées dans votre profil Arma, avec la date et les préférences de qui les ont remplacées, donc elles
tiennent après un redémarrage et un aperçu. Le serveur doit transmettre les offres : sur un serveur qui ne le sait
pas encore, le bouton le dit et n'envoie rien.

## Qui peut faire quoi ?

- Hôte : tout, y compris la synchro du code et les réglages de session.
- Admin : éditer, enregistrer, restaurer, fusionner dans `main`, changer les rôles.
- Éditeur : éditer, annuler, enregistrer des versions, travailler sur des copies.
- Lecteur : regarder seulement.

Le créateur est l'hôte. Sur un serveur partagé, si l'hôte part, le premier admin connecté prend la main, sinon le premier membre.

## Qu'y a-t-il derrière le bouton ? ?

Les étapes d'une première session et la carte **Outils** : **Vérifier la synchro**, **Ouvrir l'app EEM**, **Console web**, **Créer un rapport de problème…** ([Rapports de problème](debugging.fr.md)), **Remettre une copie de sécurité**, **À propos** et **Soutenir EEM (Ko-fi)**.

**À propos** montre la ligne de licence et **Lire la licence**, toute la GNU GPL v3 dans une fenêtre qui défile. La
première fois que vous ouvrez EEM (le panneau ou la fenêtre du menu principal), un court avis dit la même chose en une
phrase, avec **Voir la licence** et **D’accord** ; Entrée ou Échap le ferment aussi, et il ne revient que si la licence
change.

Réglages, menu EEM, raccourcis et ligne de commande : [Réglages, menu et raccourcis](panel-settings.fr.md).

En détail : [Architecture](../dev/architecture.fr.md).
