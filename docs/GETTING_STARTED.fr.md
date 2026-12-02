# Bien démarrer

EEM permet à plusieurs personnes de modifier en même temps la même mission Arma 3 dans l'éditeur Eden. Une
personne héberge une session, les autres la rejoignent avec une invitation, et chaque modification apparaît chez
tout le monde.

Cette page vous mène de l'installation à une première session à deux.

## Ce qu'il faut

- Arma 3 sous Windows.
- EEM sur chaque PC de la session.
- Le terrain de la session sur chaque PC. Les mods utilisés par la mission doivent être chargés par tout le monde.

## 1. Installer

1. Abonnez-vous à EEM sur le [Steam Workshop](https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766).
2. Ouvrez le Launcher Arma 3, allez dans **Mods** et activez **EEM**.
3. Désactivez **BattlEye** dans le Launcher Arma 3, puis appuyez sur **Jouer**.

> **Attention** BattlEye bloque l'extension EEM (`EEM_x64.dll`). BattlEye actif, le panneau EEM affiche
> « Extension EEM non chargée » et rien ne se synchronise. Eden n'a pas besoin de BattlEye.

L'**app EEM**, facultative, peut aussi lancer Arma : elle le démarre sans BattlEye et avec EEM chargé. Elle se
télécharge sur la [page des versions](https://github.com/FreeProject089/EdenEditorMultiplayer/releases/latest).

## 2. Ouvrir Eden et trouver le panneau EEM

1. Dans Arma, ouvrez l'éditeur (**Éditeur** dans le menu principal) et choisissez un terrain.
2. Le **panneau EEM** est ancré sur le côté de la vue 3D. **Ctrl+Maj+E** l'affiche ou le masque.
3. L'en-tête indique l'état : **HORS LIGNE**, **CONNECTÉ**, **SERVEUR HS** ou **EN SESSION**. La ligne en dessous dit quoi faire ensuite.

Le panneau a cinq onglets : **Session**, **Membres**, **Copies**, **Versions** et **Réglages**. Le menu **EEM**
de la barre du haut d'Eden reprend les mêmes actions.

L'interface d'EEM existe en anglais et en français et suit la langue du jeu. Pour la changer, utilisez le bouton
de langue de l'onglet **Réglages** (Auto, English, Français).

<a id="3-heberger-une-session"></a>

## 3. Héberger une session

Sur le PC qui a la mission :

1. Ouvrez la mission dans Eden, ou commencez-en une nouvelle.
2. Appuyez sur **Session** > **Héberger**. EEM démarre sur ce PC le serveur fourni avec le mod, s'y connecte et crée la session.
3. Quand le panneau affiche « Session prête, invitation copiée », l'invitation est dans le presse-papiers. **Inviter (copier)** la recopie.
4. Envoyez l'invitation à vos amis (Discord, chat Steam). C'est une ligne avec l'adresse du serveur et un code.

La première fois que le serveur tourne, Windows peut demander s'il faut autoriser le serveur EEM sur le réseau.
Cliquez sur **Autoriser l'accès**, sinon vos amis du même réseau ne pourront pas se connecter.

## 4. Rejoindre une session

Sur le PC de chaque ami :

1. Ouvrez Eden sur **le même terrain** que l'hôte.
2. Appuyez sur **Session** > **Via invitation**.
3. Collez la ligne d'invitation (ou seulement le code) et appuyez sur **OK**.
4. Le panneau affiche « Vous êtes dans la session. » La mission de l'hôte remplace votre scène.

Déjà connecté au bon serveur ? L'onglet Session liste les sessions publiques : sélectionnez-en une et appuyez sur
**Rejoindre choix**. **Rejoindre** vous remet dans votre dernière session.

## 5. Travailler ensemble

Chaque modification faite dans Eden arrive chez les autres en une fraction de seconde :

- objets, groupes, unités, véhicules et leur équipage ;
- déclencheurs, points de passage et leur ordre, modules, marqueurs ;
- environnement : date, heure, météo ;
- attributs de la mission ;
- fichiers du dossier de mission, une fois la mission enregistrée.

Vous voyez les autres dans la vue 3D et sur la carte, avec leur nom et leur couleur.

Boutons utiles :

- **Annul.** et **Rétab.** annulent ou rétablissent votre dernière modification, pour tout le monde.
- **Sauver** enregistre une version de la mission sur le serveur. L'onglet **Versions** liste les versions.
- **Sauver mission** (onglet Session) enregistre la mission dans Eden. La synchro des fichiers part du dossier de la mission enregistrée.

Si vous ouvrez ou commencez une autre mission pendant une session, le panneau demande : **Partager mission** en
fait la mission de la session (hôte ou admin seulement), **Garder session** garde la mission de la session et ne
partage pas la vôtre.

Chaque membre garde aussi une copie de la mission de la session sur son PC, enregistrée par Eden toutes les
5 minutes par défaut (**Réglages** > **Copie PC**). Si l'hôte part, personne ne perd la mission.

<a id="amis-sur-un-autre-reseau"></a>

## Amis sur un autre réseau

| Où sont vos amis | Que faire |
|---|---|
| Même réseau (maison, LAN) | Rien de plus. L'invitation contient votre adresse locale. |
| Internet, avec l'app EEM | App EEM > **Réglages** > **Réseau** > **Tunnel internet (cloudflared)** : **Télécharger cloudflared** une fois, puis **Démarrer le tunnel**. Envoyez l'adresse `wss://` affichée. Elle change à chaque démarrage du tunnel. |
| Internet, sans l'app | Redirigez le **port TCP 8090** de votre box vers ce PC, puis donnez `ws://<votre adresse publique>:8090`. |
| Internet, dans tous les cas | Un VPN qui met tout le monde sur le même réseau (Tailscale, ZeroTier, Radmin VPN). Donnez l'adresse VPN de l'hôte. |
| Un groupe qui édite souvent | Une personne fait tourner un serveur partagé que tout le monde rejoint. |

Le détail de chaque solution est dans [Héberger](HOSTING.fr.md). Mettez un mot de passe à chaque session quand le
serveur est joignable depuis internet.

<a id="si-ca-ne-marche-pas"></a>

## Si ça ne marche pas

| Ce que vous voyez | Solution |
|---|---|
| « Extension EEM non chargée » | BattlEye est actif. Fermez Arma, désactivez BattlEye dans le Launcher Arma 3, appuyez sur **Jouer**. Ou lancez Arma depuis l'app EEM. |
| « Serveur injoignable » ou « n'a pas répondu » en rejoignant | Votre PC ne joint pas le serveur de l'hôte. Vérifiez que vous êtes sur le même réseau, ou utilisez une des solutions ci-dessus. Chez l'hôte, autorisez le serveur EEM dans le pare-feu Windows. |
| « Non synchronisé : la session est sur ... » | Votre Eden est sur un autre terrain. Appuyez sur **Changer carte** pour rouvrir Eden sur le terrain de la session. |
| Des objets manquent chez une personne | Il lui manque un mod utilisé par la mission. EEM met ces objets de côté au lieu de casser la scène. Chargez le mod et rejoignez de nouveau. |

Plus de détails dans [Dépannage](TROUBLESHOOTING.fr.md) et la [FAQ](FAQ.fr.md). Des questions :
[Discord](https://discord.gg/9nv24TgwMu).

## Ensuite

- [Guide d'utilisation](GUIDE.fr.md) : chaque onglet du panneau, les versions, les copies et la fusion, les fichiers de mission, l'app.
- [Héberger](HOSTING.fr.md) : un serveur pour votre groupe, que tout le monde rejoint.
