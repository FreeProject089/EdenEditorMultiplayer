<!--
GitHub release body for v0.7.0, used as is: gh release create v0.7.0 --notes-file docs/workshop/github-release-0.7.0.md
GitHub hides this comment. Not a docs page: docs/workshop/ is excluded from the MkDocs site (mkdocs.yml exclude_docs).
No placeholder to fill: the sums are the attached .sha256 files and SHA256SUMS, written by the release build.
-->
**English** · [Français](#français)

A new server and a new desktop app, both in Rust and both in the download, official addons for the Eden mods people use, a rebuilt Eden panel, and control over who joins. Your missions and sessions carry over. Update every player and the server together, and start Arma without BattlEye.

## What changed

- **A rebuilt Eden panel.** Session, Work and People tabs, a first-start screen, separate views for saves, merges, mod compatibility, changes that were not shared and the problem report. No more flicker.
- **You decide who comes in.** Host in **Public** or **Private**, lock a session, or let in listed people only, with one-time invites for newcomers. A list names a person, not a name. Removing someone changes the join code and keeps them out for 24 hours.
- **Manage without the admin key.** The server owner gives **Admin** and **Moderator** accounts by one-time invite link, and a host can give a friend a 12-hour pass for one session. No passwords: random keys, stored as hashes. The admin key can be renewed without a restart.
- **A whole session in one file.** **Export session** and **Import session**, in the Eden panel and in the app, carry objects, history, saved versions and branches. The import shows what the file holds first, and the host can replace a session's content with it (the old content goes to the server's trash).
- **Eden mods come along.** Official addons for 3den Enhanced, MP Object Scaler, Deformer and CBA_A3 ship inside `@EEM` and load only when their mod is there. Other addons go in from a folder or a zip, in the game's new Addons window or the app. Nothing is downloaded from a URL.
- **Lighter on the wire.** One soldier placed with script sharing on went from 100 keys plus 77 separate changes to 41 keys and nothing after (measured in game). Big Deformer states now decode in the game, and an unreadable message no longer freezes the session.
- **In the game:** Ping here in the right-click menu, a question before Use this mission for everyone, editor preferences you can offer to the others, rebindable shortcuts, member marks (new, known, verified), and a clear sentence for every refusal.
- **New server, `eem` command and desktop app**, all Rust, nothing else to install. The Workshop `bin` folder went from 110 MB to 11 MB. The app and the game share one local server, and Play starts the newest EEM copy on the PC and says which.
- **For hosts:** live server limits and a reset, server-wide lock and list, a data cap that covers every write, a history budget per session (`EEM_MAX_SESSION_MB`), a byte rate per connection, tunnel headers trusted only when a tunnel is declared (`EEM_TUNNEL`), Caddy and nginx recipes, a rebuilt web console with a trash, people and audit.
- **Security:** a network pentest, two reviews of console rights and one of the locks and lists ran on a live server; every defect they proved is fixed with a test. A locked or listed session cannot be read from outside with its code alone. The game and the server block the same code attributes from one list, zip entry names are checked the same way in the app and the game, and names from the network lose hidden characters.
- **Linux and Docker:** the app runs on Linux (`tar.gz`, no root) and hosts a server; the static Linux server and a Docker image (from scratch, non-root, refuses to start without a token) ship too.
- **Fixes:** waypoint type changes, safety-copy buttons, the "mission changed" warning, scale after a remote move, arsenal loadouts, undo of large units, link repair, history dates, the app crash on CJK mod names, the NSIS uninstaller that could remove another install's `@EEM`.

Full notes: [EEM 0.7.0](https://edeneditor-multiplayer.netlify.app/docs/releases/v0.7.0/) · [CHANGELOG.md](https://github.com/FreeProject089/EdenEditorMultiplayer/blob/main/CHANGELOG.md)

## Downloads

| File | For |
|---|---|
| `EEM-0.7.0-installer.exe` | Windows: the app, the mod and the server in one setup |
| `EEM-0.7.0-setup.exe` / `EEM-0.7.0.msi` | Windows: machine-wide installers, same content |
| `EEM-0.7.0.zip` | Windows: portable `@EEM` with the app in `@EEM\bin`, nothing to install |
| `eem-app-0.7.0-linux-x64.tar.gz` | Linux: the app with the server and the `eem` command, installs without root |
| `eem-server-0.7.0-linux.tar.gz` | Linux: the server and the `eem` command, static, with a systemd unit |
| `eem-server-linux-arm64` | Linux on ARM: the static server (when built for this release) |
| `EEM-0.7.0-all.zip` | Everything above in one documented folder, with the Docker files |

Most players only need the [Steam Workshop item](https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766).

The programs are not code-signed: Windows SmartScreen may say "Windows protected your PC". Click **More info**, then **Run anyway**. Download EEM only from the Workshop or this page.

## Checksums

GitHub shows each file's SHA-256 next to it. `SHA256SUMS` lists every file but the all-in-one zip, which has its own `EEM-0.7.0-all.zip.sha256`; `EEM-0.7.0.zip.sha256` sits next to the portable zip. The app's update checks `EEM-0.7.0.zip` against them before it replaces a local copy.

## Report a problem

Make a problem report from the Help page in Eden or in the app, then send the zip: [Discord](https://discord.gg/9nv24TgwMu) first, then the [Steam bug discussion](https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/), or a [GitHub issue](https://github.com/FreeProject089/EdenEditorMultiplayer/issues) otherwise.

EEM is free and open source under GPL-3.0. Not affiliated with Bohemia Interactive.

---

## Français

Un nouveau serveur et une nouvelle appli de bureau, tous deux en Rust et tous deux dans le téléchargement, des addons officiels pour les mods d'Eden qu'on utilise vraiment, un panneau Eden refait, et la main sur qui entre. Vos missions et vos sessions passent telles quelles. Mettez à jour tous les joueurs et le serveur en même temps, et lancez Arma sans BattlEye.

### Ce qui change

- **Un panneau Eden refait.** Onglets Session, Travail et Membres, un écran de premier démarrage, des vues à part pour les sauvegardes, les fusions, la compatibilité des mods, les changements non partagés et le rapport de problème. Plus de clignotement.
- **Vous choisissez qui entre.** Hébergez en **Publique** ou **Privée**, verrouillez une session, ou n'acceptez que les personnes de la liste, avec des invitations à usage unique pour les nouveaux. La liste désigne une personne, pas un nom. Retirer quelqu'un change le code d'accès et le tient dehors 24 heures.
- **Gérer sans la clé admin.** Le propriétaire du serveur donne des comptes **Admin** et **Modérateur** par lien d'invitation à usage unique, et un hôte peut confier à un ami un passe de 12 heures sur une session. Aucun mot de passe : des clés aléatoires, gardées sous forme d'empreinte. La clé admin se renouvelle sans redémarrage.
- **Une session entière dans un fichier.** **Exporter la session** et **Importer une session**, dans le panneau Eden comme dans l'appli, emportent objets, historique, versions enregistrées et branches. L'import montre d'abord ce que contient le fichier, et l'hôte peut s'en servir pour remplacer le contenu d'une session (l'ancien part dans la corbeille du serveur).
- **Les mods d'Eden suivent.** Les addons officiels pour 3den Enhanced, MP Object Scaler, Deformer et CBA_A3 sont livrés dans `@EEM` et ne se chargent que si leur mod est là. Les autres addons s'ajoutent depuis un dossier ou un zip, dans la nouvelle fenêtre Addons du jeu ou dans l'appli. Rien n'est téléchargé depuis une adresse.
- **Moins de trafic.** Un soldat posé avec le partage des scripts activé passe de 100 clés plus 77 changements séparés à 41 clés et plus rien derrière (mesuré en jeu). Les gros états Deformer se décodent maintenant dans le jeu, et un message illisible ne fige plus la session.
- **Dans le jeu :** Ping ici dans le menu du clic droit, une question avant Prendre cette mission pour tous, des préférences d'éditeur à proposer aux autres, des raccourcis reconfigurables, des marques sur les membres (nouveau, connu, vérifié), et une phrase claire pour chaque refus.
- **Nouveau serveur, commande `eem` et appli de bureau**, tous en Rust, rien d'autre à installer. Le dossier `bin` du Workshop passe de 110 Mo à 11 Mo. L'appli et le jeu partagent un seul serveur local, et Jouer lance la copie d'EEM la plus récente du PC et dit laquelle.
- **Pour les hôtes :** limites du serveur à chaud et réinitialisation, verrou et liste pour tout le serveur, un plafond de données qui couvre chaque écriture, un budget d'historique par session (`EEM_MAX_SESSION_MB`), un débit par connexion, des en-têtes de tunnel crus seulement quand un tunnel est déclaré (`EEM_TUNNEL`), des recettes Caddy et nginx, une console web refaite avec corbeille, personnes et audit.
- **Sécurité :** un pentest réseau, deux relectures des droits de la console et une des verrous et des listes ont visé un serveur en marche ; chaque défaut prouvé est corrigé avec un test. Une session verrouillée ou sur liste ne se lit pas de l'extérieur avec son seul code. Le jeu et le serveur bloquent les mêmes attributs de code depuis une seule liste, les noms d'entrées de zip sont vérifiés de la même façon dans l'appli et le jeu, et les noms venus du réseau perdent leurs caractères invisibles.
- **Linux et Docker :** l'appli tourne sous Linux (`tar.gz`, sans root) et héberge un serveur ; le serveur Linux statique et une image Docker (depuis scratch, sans root, refuse de démarrer sans jeton) sont livrés aussi.
- **Corrections :** changement de type des points de passage, boutons de copie de sécurité, avertissement « mission changée », échelle après un déplacement distant, équipements d'arsenal, annulation des grosses unités, réparation des liens, dates de l'historique, plantage de l'appli sur un nom de mod en CJK, désinstalleur NSIS qui pouvait effacer le `@EEM` d'une autre installation.

Notes complètes : [EEM 0.7.0](https://edeneditor-multiplayer.netlify.app/docs/fr/releases/v0.7.0/)

### Téléchargements

| Fichier | Pour |
|---|---|
| `EEM-0.7.0-installer.exe` | Windows : l'appli, le mod et le serveur en une installation |
| `EEM-0.7.0-setup.exe` / `EEM-0.7.0.msi` | Windows : installeurs pour toute la machine, même contenu |
| `EEM-0.7.0.zip` | Windows : `@EEM` portable avec l'appli dans `@EEM\bin`, rien à installer |
| `eem-app-0.7.0-linux-x64.tar.gz` | Linux : l'appli avec le serveur et la commande `eem`, installation sans root |
| `eem-server-0.7.0-linux.tar.gz` | Linux : le serveur et la commande `eem`, statiques, avec une unité systemd |
| `eem-server-linux-arm64` | Linux sur ARM : le serveur statique (quand il est construit pour cette version) |
| `EEM-0.7.0-all.zip` | Tout ce qui précède dans un dossier documenté, avec les fichiers Docker |

La plupart des joueurs n'ont besoin que de [l'objet Steam Workshop](https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766).

Les programmes ne sont pas signés : Windows SmartScreen peut afficher « Windows a protégé votre ordinateur ». Cliquez sur **Informations complémentaires**, puis **Exécuter quand même**. Ne téléchargez EEM que depuis le Workshop ou cette page.

### Sommes de contrôle

GitHub affiche le SHA-256 de chaque fichier à côté de lui. `SHA256SUMS` liste chaque fichier sauf le zip tout-en-un, qui a son propre `EEM-0.7.0-all.zip.sha256` ; `EEM-0.7.0.zip.sha256` accompagne le zip portable. La mise à jour de l'appli vérifie `EEM-0.7.0.zip` avec eux avant de remplacer une copie locale.

### Signaler un problème

Faites un rapport de problème depuis la page Aide dans Eden ou dans l'appli, puis envoyez le zip : sur [Discord](https://discord.gg/9nv24TgwMu) d'abord, puis dans la [discussion des bugs Steam](https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/), sinon dans une [issue GitHub](https://github.com/FreeProject089/EdenEditorMultiplayer/issues).

EEM est libre et open source, sous licence GPL-3.0. Sans lien avec Bohemia Interactive.
