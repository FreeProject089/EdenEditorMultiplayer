# Installation

<!-- ui-extra: Mods | Jouer | Éditeur | Informations complémentaires | Exécuter quand même -->

Abonnez-vous sur le Steam Workshop, cochez EEM, lancez Arma avec BattlEye coupé. Ce guide correspond à EEM 0.7.0.

<a id="who-needs-eem"></a>

## Qui a besoin d'EEM ?

Tous ceux qui éditent la mission. Ceux qui la joueront ensuite, non : une mission enregistrée est une mission Arma normale.

## Comment l'installer depuis Steam ?

1. Abonnez-vous à EEM sur le [Steam Workshop](https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766).
2. Dans le lanceur Arma 3, ouvrez **Mods** et cochez EEM.
3. Coupez BattlEye dans le lanceur Arma 3.
4. Appuyez sur **Jouer**.

Steam met EEM à jour au lancement suivant d'Arma. Tous les membres d'une session ont besoin de la même version : tout le monde relance.

## Quel autre téléchargement me faut-il ?

| Téléchargement | Contient | À prendre si |
|---|---|---|
| `EEM-<version>-installer.exe` | Appli, mod et serveur, avec réparation et désinstallation | Vous voulez l'appli dans le menu Démarrer |
| `EEM-<version>.zip` | Le dossier `@EEM`, avec l'appli et le serveur dans `@EEM\bin` | Vous installez vos mods à la main : copiez-le dans le dossier d'Arma 3 et ajoutez-le sous **Mods** |
| `eem-app-<version>-linux-x64.tar.gz` | L'appli, le serveur et la commande `eem` pour Linux | Vous hébergez depuis Linux : voir la [FAQ](faq.fr.md#can-i-use-eem-on-linux) |
| `eem-server-<version>-linux.tar.gz` | Le serveur pour Linux | Vous gérez un serveur de groupe : voir [lancer un serveur](network.fr.md#how-do-i-run-a-server-that-stays-on) |
| `EEM-<version>-all.zip` | Tous les paquets de la version, les fichiers Docker et la ligne de commande | Vous voulez tout en un fichier |

Tout est sur la [page des versions](https://github.com/FreeProject089/EdenEditorMultiplayer/releases/latest). Steam met à jour une copie du Workshop. Une copie venue du zip, c'est l'appli qui la met à jour quand vous le demandez, dans **Aide** > **Mises à jour**, après avoir vérifié le téléchargement.

## Quels programmes sont livrés avec EEM ?

Trois, dans le dossier `bin` du mod (ou le dossier d'installation), sans rien d'autre à installer :

| Programme | Ce que c'est |
|---|---|
| `EEM.exe` | L'[appli EEM](app.fr.md), facultative |
| `eem-server.exe` | Le serveur ; le jeu et l'appli le démarrent pour vous |
| `cli\eem.exe` | La commande `eem`, pour qui gère un serveur depuis un terminal |

## Pourquoi couper BattlEye ?

BattlEye bloque `EEM_x64.dll`, la partie qui parle au réseau. Avec lui, le panneau affiche « Extension EEM non chargée » et rien ne se synchronise. Eden n'a jamais besoin de BattlEye. L'appli EEM le coupe pour vous.

## Windows affiche « Windows a protégé votre ordinateur »

EEM n'est pas signé. Cliquez **Informations complémentaires**, puis **Exécuter quand même**. Téléchargez seulement depuis le Steam Workshop ou la page des versions GitHub.

## Que demande le premier démarrage ?

Ouvrez **Éditeur** et choisissez un terrain. **Configurer EEM** s'ouvre une fois, avec les valeurs conseillées : appuyez sur **Continuer**.

| Ligne | Par défaut |
|---|---|
| **Langue** | **Auto**, la langue du jeu |
| **Votre nom** | Le nom de votre profil Arma |
| **Panneau** | **Gauche**, **Moyen** |
| **Copie sur ce PC** | 5 min |
| **Init et code** | Activé pour les **Sessions privées**, coupé pour les **Sessions publiques** |

**Init et code** décide si les scripts des membres s'exécutent sur chaque PC dans les sessions que vous hébergez. Coupez-le avec des inconnus. **Configuration de départ…** dans **Réglages** fait revenir cet écran.

![L'écran Configurer EEM dans Eden, au premier démarrage](../images/eden-setup-fr.png)

Ensuite : [Votre première session](first-session.fr.md).

En détail : [Compilation](../dev/build.fr.md).
