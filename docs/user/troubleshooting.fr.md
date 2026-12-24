# Dépannage : connexion

<!-- ui-extra: Autoriser l'accès | Informations complémentaires | Exécuter quand même -->

Trouvez ce que vous voyez, appliquez la solution. Les problèmes une fois en session sont dans [Dépannage : édition](editing-problems.fr.md).

<a id="eem-extension-not-loaded"></a>

## « Extension EEM non chargée »

BattlEye a bloqué EEM. Fermez Arma, coupez BattlEye dans le lanceur Arma 3 (ou lancez depuis l'appli EEM), relancez. Toujours là : vérifiez que `EEM_x64.dll` est dans `@EEM`, et supprimez toute vieille copie à la racine du dossier d'Arma.

<a id="server-unreachable-or-did-not-answer"></a>

## « Serveur injoignable » ou « n'a pas répondu »

- Vous hébergez ici : appuyez à nouveau sur **Lancer la session**, avec **Réglages** > **Connexion** > **Serveur…** vide.
- Vous rejoignez : le serveur de l'hôte doit tourner et être joignable. [Testez l'adresse](network.fr.md#test-an-address) dans un navigateur.
- Serveur partagé : vérifiez l'adresse avec qui le gère.

## Des amis du même réseau ne peuvent pas rejoindre

Le pare-feu Windows bloque le serveur. Cliquez **Autoriser l'accès** dans la fenêtre, ou suivez [J'ai fermé la fenêtre du pare-feu](network.fr.md#i-closed-the-firewall-prompt-how-do-i-allow-the-server).

## Des amis sur un autre réseau ne peuvent pas rejoindre

Une invitation `ws://` demande une redirection de port, impossible sur Starlink et en 4G. Utilisez le tunnel internet ou un VPN : voir [Héberger](hosting.fr.md#my-friends-are-on-another-network-which-fix).

## L'accès à la session est refusé

| Le message dit | Faites ceci |
|---|---|
| Mauvais mot de passe | Demandez-le à l'hôte |
| Aucune session n'a ce code | Demandez une invitation neuve |
| La session est pleine | L'hôte relève la limite |
| Autre terrain | Ouvrez Eden sur ce terrain, rejoignez à nouveau |
| Mods requis manquants | Chargez-les, relancez Arma |
| Version d'EEM incompatible | Relancez Arma pour que Steam mette EEM à jour, ou mettez le serveur à jour |
| Déjà dans la session | Attendez quelques secondes, puis **Rejoindre la dernière session** |
| L'hôte vous a retiré, ou la session vous tient dehors | Vous restez dehors 24 heures et votre ancienne invitation ne marche plus. Demandez à l'hôte de vous laisser revenir, puis prenez la nouvelle invitation |
| Aucune session avec cet identifiant sur ce serveur | La session est privée, ou n'existe plus : rejoignez-la avec son code d'invitation, pas son identifiant |

## L'appli refuse de lancer Arma : trop de mods

Windows accepte au plus 32767 caractères sur une ligne de commande, environ 430 mods. L'appli compte avant de lancer Arma et dit combien de mods sont cochés. Désactivez-en quelques-uns dans **Mods**, puis relancez.

## Le tunnel ne démarre pas

| Message | Solution |
|---|---|
| Non installé | Hébergez une fois depuis l'appli avec **Local + internet** |
| Démarrez d'abord le serveur | Démarrez le serveur, puis le tunnel |
| Échec du contrôle d'intégrité | Hébergez à nouveau depuis l'appli pour récupérer une copie saine |
| Aucune version de tunnel vérifiée | Mettez EEM à jour, ou utilisez un VPN en attendant |
| Pas monté en 45 s | Vérifiez internet ; certains réseaux bloquent Cloudflare |

## Windows a refusé de démarrer le serveur

Le message se termine par un code de Windows.

- Code 1450 : coupez BattlEye dans le Launcher d'Arma 3, ou lancez Arma depuis l'appli EEM, qui ne l'utilise jamais. Si le code revient, Windows manque peut-être de ressources : redémarrez le PC. Vous pouvez aussi démarrer le serveur depuis la page **Serveur** de l'appli, puis le rejoindre depuis Eden.
- Un autre code, ou encore 1450 : regardez l'historique de votre antivirus. S'il a bloqué `eem-server.exe`, autorisez ce fichier. Ne désactivez pas l'antivirus.

## Arrêter le serveur ne fait rien

Le serveur du jeu s'arrête avec le jeu. La page **Serveur** de l'appli dit qui a lancé le serveur (cette appli, le jeu ou un autre programme) et l'arrête après un avertissement : **Arrêter le serveur**, puis **Arrêter maintenant**. Ou fermez le jeu.

## L'appli a ouvert Eden mais la session ne démarre pas

Attendez 15 secondes : EEM réessaie seul. Cliquez dans une fenêtre de jeu bloquée au chargement ; Arma cale sans le focus. Sur un mauvais terrain avec du travail dans la scène, enregistrez, puis ouvrez vous-même le terrain de la session.

## Windows SmartScreen signale EEM

EEM n'est pas signé. Cliquez **Informations complémentaires**, puis **Exécuter quand même**. Téléchargez seulement depuis le Steam Workshop ou les versions GitHub.

## Deux Arma sur un même PC se comportent mal

Un second Arma sur un PC gèle ou n'a pas d'interface. Testez avec deux PC.

<a id="collect-the-logs"></a>

## Rien ici ne correspond

Faites un [rapport de problème](debugging.fr.md) et postez-le sur [Discord](https://discord.gg/9nv24TgwMu), sinon dans la [discussion des bugs sur Steam](https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/), sinon dans une [issue GitHub](https://github.com/FreeProject089/EdenEditorMultiplayer/issues).

En détail : [Diagnostic](../dev/diagnostics.fr.md).
