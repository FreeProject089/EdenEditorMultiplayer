# FAQ

<a id="quest-ce-queem"></a>

## Qu'est-ce qu'EEM ?

EEM (Eden Editor Multiplayer) est un mod Arma 3 qui permet à plusieurs personnes de modifier en même temps la même
mission dans l'éditeur Eden. Les modifications apparaissent chez tout le monde en une fraction de seconde.

## Est-ce gratuit ?

Oui. EEM est gratuit et libre, sous licence GPL-3.0. Code source :
[GitHub](https://github.com/FreeProject089/EdenEditorMultiplayer).

## Tous les joueurs ont-ils besoin d'EEM ?

Tous ceux qui éditent en ont besoin. Les joueurs de la mission terminée, non : EEM ne fonctionne que dans
l'éditeur, et la mission enregistrée est une mission Arma normale.

<a id="ma-mission-terminee-depend-elle-deem"></a>

## Ma mission terminée dépend-elle d'EEM ?

Non. La mission enregistrée par Eden est un dossier de mission normal avec son `mission.sqm`. EEM n'y ajoute
aucune dépendance.

## Faut-il l'app EEM ?

Non. Tout marche depuis le panneau EEM d'Eden. L'app ajoute le lancement en un clic sans BattlEye, la
vérification des mods, un tunnel internet, une page serveur et une console.

<a id="pourquoi-desactiver-battleye"></a>

## Pourquoi désactiver BattlEye ?

BattlEye bloque l'extension EEM (`EEM_x64.dll`), qui porte la connexion réseau. Eden n'utilise pas BattlEye.
Lancez Arma avec BattlEye désactivé dans le Launcher Arma 3, ou depuis l'app EEM.

## Faut-il un serveur ?

Non. **Héberger** démarre sur votre PC le serveur fourni avec le mod. Un serveur dédié sert à un groupe qui édite
souvent ou depuis beaucoup d'endroits. Voir [Héberger](HOSTING.fr.md).

<a id="combien-de-personnes-peuvent-editer-ensemble"></a>

## Combien de personnes peuvent éditer ensemble ?

Une session lancée avec **Héberger** accueille jusqu'à 8 membres. Une session créée avec une limite plus haute (par
exemple `eem host --max N`) reste plafonnée par le serveur : 128 membres par défaut, 256 au plus. Un petit groupe
n'a besoin d'aucun matériel particulier.

## Faut-il tous les mêmes mods ?

Tout le monde a besoin du terrain de la session. Les objets d'un mod qui manque à quelqu'un sont mis de côté sur
son PC jusqu'à ce qu'il le charge ; menu EEM > **Fichiers de mission** > **Obtenir les mods manquants** ouvre les
pages du Workshop. Les DLC officiels de Bohemia ne sont jamais exigés. Les Creator DLC comptent comme des mods.

<a id="des-amis-sur-un-autre-reseau-peuvent-ils-rejoindre"></a>

## Des amis sur un autre réseau peuvent-ils rejoindre ?

Oui : avec le tunnel internet de l'app EEM, en redirigeant le port TCP 8090 de la box de l'hôte, par un VPN, ou sur
un serveur partagé. Voir [Bien démarrer](GETTING_STARTED.fr.md#amis-sur-un-autre-reseau).

<a id="que-se-passe-t-il-quand-lhote-part"></a>

## Que se passe-t-il quand l'hôte part ?

Pour une session lancée avec **Héberger**, la session s'arrête pour tout le monde, et chaque membre garde la
mission enregistrée sur son PC. N'importe qui peut héberger de nouveau à partir d'elle. Sur un serveur partagé, la
session reste.

## Puis-je annuler la modification de quelqu'un d'autre ?

Non. **Annul.** n'annule que vos propres modifications, pour tout le monde. Pour revenir plus loin, l'hôte ou un
admin restaure une version depuis l'onglet **Versions**.

<a id="les-scripts-et-les-champs-init-sont-ils-synchronises"></a>

## Les scripts et les champs init sont-ils synchronisés ?

Seulement si la synchro du code est active pour la session. Elle est désactivée par défaut pour les sessions
publiques, parce que le code envoyé par un membre s'exécute dans le jeu de tous les autres. L'hôte l'active avec
`codesync on`.

<a id="ma-mission-est-elle-a-labri-dun-plantage"></a>

## Ma mission est-elle à l'abri d'un plantage ?

Le serveur écrit chaque modification acceptée sur le disque dès son arrivée. Chaque membre garde aussi une copie de
la mission sur son PC, enregistrée toutes les quelques minutes. Les versions enregistrées dans l'onglet
**Versions** peuvent être restaurées.

## Quelles langues ?

Anglais et français, dans le jeu et dans l'app. Par défaut, l'interface en jeu suit la langue du jeu.

<a id="ou-signaler-un-bug"></a>

## Où signaler un bug ?

Rassemblez les journaux avec **Signaler** (onglet Réglages) et envoyez-les sur le
[Discord](https://discord.gg/9nv24TgwMu) ou dans un
[ticket GitHub](https://github.com/FreeProject089/EdenEditorMultiplayer/issues).
