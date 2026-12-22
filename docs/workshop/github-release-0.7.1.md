<!--
GitHub release body for v0.7.1, used as is: gh release create v0.7.1 --notes-file docs/workshop/github-release-0.7.1.md
GitHub hides this comment. Not a docs page: docs/workshop/ is excluded from the MkDocs site (mkdocs.yml exclude_docs).
No placeholder to fill: the sums are the attached .sha256 files and SHA256SUMS, written by the release build.
-->
**English** · [Français](#français)

A repair release, from the first evenings played on 0.7.0: one server address everywhere, session imports that open the right session, restores that put objects back on the ground, and bans that can be lifted. It also closes security holes in 0.7.0, so update everyone.

## What changed

- **One server address.** The panel uses the server you are on for the public list, joining, creating and invites. An address with `/v1/health`, `https://` or a space in it works the same as a clean one.
- **Imports open what you imported.** Importing a session on the terrain already open no longer brings the old session back, and a file on another terrain can replace a session: each member then chooses to follow or to stay.
- **Restore works, with your addons.** Editors can restore a version unless the host switches it off, Deformer terrain comes back first, and objects are set down on it.
- **Bans can be lifted** from the console, the app and the panel, and a protected player can no longer be locked out by someone else.
- **Security fixes** in the game extension, the server and the console.

Full notes: [EEM 0.7.1](https://edeneditor-multiplayer.netlify.app/docs/releases/v0.7.1/) · [CHANGELOG.md](https://github.com/FreeProject089/EdenEditorMultiplayer/blob/main/CHANGELOG.md)

## Downloads

| File | For |
|---|---|
| `EEM-0.7.1-installer.exe` | Windows: the app, the mod and the server in one setup |
| `EEM-0.7.1-setup.exe` / `EEM-0.7.1.msi` | Windows: machine-wide installers, same content |
| `EEM-0.7.1.zip` | Windows: portable `@EEM` with the app in `@EEM\bin`, nothing to install |
| `eem-app-0.7.1-linux-x64.tar.gz` | Linux: the app with the server and the `eem` command, installs without root |
| `eem-server-0.7.1-linux.tar.gz` | Linux: the server and the `eem` command, static, with a systemd unit |
| `eem-server-linux-arm64` | Linux on ARM: the static server (when built for this release) |
| `EEM-0.7.1-all.zip` | Everything above in one documented folder, with the Docker files |

Most players only need the [Steam Workshop item](https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766).

The programs are not code-signed: Windows SmartScreen may say "Windows protected your PC". Click **More info**, then **Run anyway**. Download EEM only from the Workshop or this page.

## Checksums

GitHub shows each file's SHA-256 next to it. `SHA256SUMS` lists every file but the all-in-one zip, which has its own `EEM-0.7.1-all.zip.sha256`; `EEM-0.7.1.zip.sha256` sits next to the portable zip. The app's update checks `EEM-0.7.1.zip` against them before it replaces a local copy.

## Report a problem

Make a problem report from the Help page in Eden or in the app, then send the zip: [Discord](https://discord.gg/9nv24TgwMu) first, then the [Steam bug discussion](https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/), or a [GitHub issue](https://github.com/FreeProject089/EdenEditorMultiplayer/issues) otherwise.

EEM is free and open source under GPL-3.0. Not affiliated with Bohemia Interactive.

---

## Français

Une version de réparations, tirée des premières soirées jouées en 0.7.0 : une seule adresse de serveur partout, des imports qui ouvrent la bonne session, des restaurations qui reposent les objets sur le sol, et des bannissements qu'on peut lever. Elle ferme aussi des failles de sécurité de la 0.7.0 : mettez tout le monde à jour.

### Ce qui change

- **Une seule adresse de serveur.** Le panneau utilise le serveur où vous êtes pour la liste publique, rejoindre, créer et inviter. Une adresse avec `/v1/health`, `https://` ou une espace marche comme une adresse propre.
- **L'import ouvre ce que vous importez.** Importer une session sur le terrain déjà ouvert ne ramène plus l'ancienne session, et un fichier sur un autre terrain peut remplacer une session : chaque membre choisit alors de suivre ou de rester.
- **La restauration marche, avec vos addons.** Les éditeurs peuvent restaurer une version sauf si l'hôte le coupe, le terrain de Deformer revient en premier, et les objets sont reposés dessus.
- **Les bannissements se lèvent** depuis la console, l'appli et le panneau, et un joueur protégé ne peut plus être bloqué par quelqu'un d'autre.
- **Des corrections de sécurité** dans l'extension du jeu, le serveur et la console.

Notes complètes : [EEM 0.7.1](https://edeneditor-multiplayer.netlify.app/docs/fr/releases/v0.7.1/)

### Téléchargements

| Fichier | Pour |
|---|---|
| `EEM-0.7.1-installer.exe` | Windows : l'appli, le mod et le serveur en une installation |
| `EEM-0.7.1-setup.exe` / `EEM-0.7.1.msi` | Windows : installeurs pour toute la machine, même contenu |
| `EEM-0.7.1.zip` | Windows : `@EEM` portable avec l'appli dans `@EEM\bin`, rien à installer |
| `eem-app-0.7.1-linux-x64.tar.gz` | Linux : l'appli avec le serveur et la commande `eem`, installation sans root |
| `eem-server-0.7.1-linux.tar.gz` | Linux : le serveur et la commande `eem`, statiques, avec une unité systemd |
| `eem-server-linux-arm64` | Linux sur ARM : le serveur statique (quand il est construit pour cette version) |
| `EEM-0.7.1-all.zip` | Tout ce qui précède dans un dossier documenté, avec les fichiers Docker |

La plupart des joueurs n'ont besoin que de [l'objet Steam Workshop](https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766).

Les programmes ne sont pas signés : Windows SmartScreen peut afficher « Windows a protégé votre ordinateur ». Cliquez sur **Informations complémentaires**, puis **Exécuter quand même**. Ne téléchargez EEM que depuis le Workshop ou cette page.

### Sommes de contrôle

GitHub affiche le SHA-256 de chaque fichier à côté de lui. `SHA256SUMS` liste chaque fichier sauf le zip tout-en-un, qui a son propre `EEM-0.7.1-all.zip.sha256` ; `EEM-0.7.1.zip.sha256` accompagne le zip portable. La mise à jour de l'appli vérifie `EEM-0.7.1.zip` avec eux avant de remplacer une copie locale.

### Signaler un problème

Faites un rapport de problème depuis la page Aide dans Eden ou dans l'appli, puis envoyez le zip : sur [Discord](https://discord.gg/9nv24TgwMu) d'abord, puis dans la [discussion des bugs Steam](https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/), sinon dans une [issue GitHub](https://github.com/FreeProject089/EdenEditorMultiplayer/issues).

EEM est libre et open source, sous licence GPL-3.0. Sans lien avec Bohemia Interactive.
