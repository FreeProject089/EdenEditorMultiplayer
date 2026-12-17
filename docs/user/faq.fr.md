# FAQ

<a id="what-is-eem"></a>

## Qu'est-ce qu'EEM ?

Un mod Arma 3 qui permet à plusieurs personnes d'éditer une mission dans Eden en même temps. Vous déplacez un char, votre ami le voit bouger.

## Est-ce gratuit ?

Oui, gratuit et libre sous GPL-3.0. Le code est sur [GitHub](https://github.com/FreeProject089/EdenEditorMultiplayer).

## Les joueurs de la mission finie ont-ils besoin d'EEM ?

Non. Seuls les éditeurs en ont besoin. Une mission enregistrée est une mission Arma normale, sans dépendance à EEM.

## Faut-il l'appli EEM ?

Non. Tout marche depuis le panneau dans Eden. L'appli fait gagner des clics : voir [L'appli EEM](app.fr.md).

<a id="can-i-use-eem-on-linux"></a>

## Puis-je utiliser EEM sous Linux ?

Oui pour héberger : l'appli lance et gère votre serveur EEM. Lancez Arma 3 vous-même depuis Steam.

1. Téléchargez `eem-app-<version>-linux-x64.tar.gz` et décompressez-le.
2. Lancez `./install-app.sh`. EEM apparaît dans le menu des applications.
3. Pour le retirer : `~/.local/share/eem-app/uninstall-app.sh`. Vos réglages restent.

L'appli ne lance pas encore le jeu sous Linux, et le tunnel internet est réservé à Windows. Il faut un système de 2020 ou plus récent (Ubuntu 20.04, Debian 11, Fedora 32).

## Pourquoi couper BattlEye ?

BattlEye bloque `EEM_x64.dll`, qui porte la connexion. Eden n'utilise jamais BattlEye, vous ne perdez rien.

## Faut-il un serveur ?

Non. **Lancer la session** en fait tourner un sur votre PC. Un serveur partagé convient aux groupes qui éditent chaque semaine : voir [Héberger](hosting.fr.md).

## L'appli et le jeu peuvent-ils lancer chacun un serveur ?

Inutile : un PC fait tourner un seul serveur EEM, et le premier qui le démarre le partage avec l'autre.

## Le serveur a-t-il besoin de mes mods ?

Non. Il relaie les changements ; il ne fait tourner ni Arma ni mods.

## Combien peut-on être à éditer ?

Jusqu'à 8 avec **Lancer la session**. Une session créée avec plus de **Joueurs maximum** est plafonnée par le serveur : 128 par défaut, 256 au plus.

## Que se passe-t-il quand l'hôte part ?

Sur le PC de l'hôte, la session se termine ; chacun garde la mission sur son PC. Sur un serveur partagé, elle continue.

## Qui peut voir ma session ?

Une session publique est listée pour tous sur le serveur. Une session privée n'est vue que des personnes que vous invitez et des admins du serveur : voir [Héberger](hosting.fr.md#password).

## Puis-je déplacer une session sur un autre serveur, ou la garder pour plus tard ?

Oui : **Exporter la session** écrit toute la session (objets, historique, versions, branches) dans un fichier, et **Importer une session** la ramène sur n'importe quel serveur EEM 0.7. Les deux sont dans le panneau Eden et dans l'appli : voir [Sauvegardes et versions](versions.fr.md#session-file).

## Puis-je annuler le changement d'un autre ?

Non. **Annuler** n'annule que les vôtres. Pour remonter plus loin, restaurez une [version](versions.fr.md).

## Les champs init et les scripts passent-ils ?

Seulement si l'hôte l'autorise. Voir [Synchro du code](mission-files.fr.md#code-sync).

## Ma mission est-elle à l'abri d'un plantage ?

Oui. Le serveur écrit chaque changement sur disque, chaque membre enregistre toutes les 5 minutes, et les versions se restaurent.

## Quelles langues existent ?

Anglais et français, dans Eden et dans l'appli. Choisissez dans **Réglages** : voir [Réglages, menu et raccourcis](panel-settings.fr.md). Une autre ? [Traduire EEM](translating.fr.md).

## Où signaler un bug ?

Faites un [rapport de problème](debugging.fr.md), puis postez-le sur [Discord](https://discord.gg/9nv24TgwMu), puis dans la [discussion Steam](https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/), ou dans une [issue GitHub](https://github.com/FreeProject089/EdenEditorMultiplayer/issues).

En détail : [Architecture](../dev/architecture.fr.md).
