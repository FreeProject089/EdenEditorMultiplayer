# Guide testeur / Tester guide

FR d'abord, EN plus bas. / French first, English below.

---

## Francais

Vous testez une version non signee d'EEM : plusieurs personnes editent la meme mission dans
Eden, en direct. Cela prend environ 15 minutes.

### Avant de commencer

- Arma 3 installe et lance au moins une fois.
- Node.js 22.18 ou plus recent (`node --version`).
- Le dossier recu `EEM-<version>` (ou le zip : extrayez-le d'abord).
- **Lancez Arma sans BattlEye** (cette version n'est pas signee). Une seule instance d'Arma par PC.

### 1. Installer l'addon

Copiez le dossier `@EEM` dans le dossier d'Arma 3, a cote de `Arma3_x64.exe`. Ou laissez le
launcher le faire (etape 2).

### 2. Lancer le launcher

1. Double-cliquez `Start EEM Launcher.bat`.
2. Ouvrez http://127.0.0.1:8181 dans votre navigateur si rien ne s'ouvre.
3. Verifiez le dossier d'Arma dans les reglages, puis installez l'addon si besoin.

### 3. Se connecter au serveur de l'hote

L'hote vous donne une **adresse** (par exemple `http://203.0.113.5:8090`) et le **mot de passe de
la session**. Dans le launcher, ajoutez le serveur dans "Serveurs enregistres", choisissez la
session, entrez le mot de passe, puis cliquez Rejoindre. Arma demarre dans Eden sur le bon terrain.
Vous n'avez jamais besoin du fichier `admin.token` : ne le demandez pas et ne l'envoyez pas.

### 4. Heberger vous-meme (optionnel)

Double-cliquez `Start EEM Server.bat` (premier lancement : il cree `eem-server.json` et
`admin.token`). Ouvrez le port TCP 8090 sur le pare-feu et le routeur. Ou avec Docker :
`docker compose -f deploy/docker-compose.yml up -d` (voir `docs/DEDICATED.md`). Creez ensuite une
session depuis le launcher avec un mot de passe, et communiquez adresse + mot de passe.

### 5. Quoi tester

Faites-le a deux ou plus, et regardez l'ecran de l'autre :

- creer, deplacer, tourner, supprimer des objets ; annuler / refaire (Ctrl+Z / Ctrl+Y) ;
- groupes, points de passage (waypoints), marqueurs, declencheurs (triggers) ;
- liens (synchronisations) entre entites, attributs de mission ;
- branches (creer, fusionner) et sauvegardes (snapshots) : creer, restaurer ;
- voir les autres en direct : curseur, selection coloree, objet deplace pendant le glisser ;
- couper la connexion une minute puis la retablir : la scene doit se resynchroniser ;
- noter tout ce qui est lent, faux, ou qui diverge entre deux ecrans.

### 6. Renvoyer les logs

Quand quelque chose ne va pas, envoyez dans cet ordre :

1. Le diagnostic : dans le panneau EEM en jeu, bouton **Copier le diagnostic**, collez-le dans votre message.
2. Le **RPT d'Arma** : `%LOCALAPPDATA%\Arma 3\*.rpt` (le plus recent). C'est le plus important.
3. Le **log du launcher** : `eem-launcher.log`. La page Diagnostics du launcher donne le chemin exact et permet de le telecharger.
4. Le **log du serveur** (si vous hebergez) : `eem-server.log` dans le dossier de donnees du serveur.
5. Ce que vous faisiez, l'heure, et les noms des deux joueurs. Ne joignez jamais `admin.token` ni un mot de passe.

### Limites connues

- Version non signee : BattlEye doit etre desactive. Pas de Workshop.
- Une seule instance d'Arma par PC : un vrai test a deux demande deux PC.
- Plusieurs comportements du moteur ne sont toujours pas verifies en conditions reelles : le
  fantome en direct entre deux vrais clients, l'ouverture automatique de l'editeur depuis le menu
  principal, la persistance des attributs de mission, et le test de pair (AT17). Signalez ce que
  vous voyez, meme si cela semble marcher.
- Langues : francais et anglais seulement.

---

## English

You are testing an unsigned build of EEM: several people edit the same mission in Eden, live. It
takes about 15 minutes.

### Before you start

- Arma 3 installed and started at least once.
- Node.js 22.18 or newer (`node --version`).
- The `EEM-<version>` folder you received (or the zip: extract it first).
- **Start Arma without BattlEye** (this build is unsigned). One Arma instance per PC.

### 1. Install the addon

Copy the `@EEM` folder into your Arma 3 folder, next to `Arma3_x64.exe`. Or let the launcher do
it (step 2).

### 2. Start the launcher

1. Double-click `Start EEM Launcher.bat`.
2. Open http://127.0.0.1:8181 in your browser if nothing opens.
3. Check the Arma folder in the settings, then install the addon if needed.

### 3. Connect to the host's server

The host gives you an **address** (for example `http://203.0.113.5:8090`) and the **session
password**. In the launcher, add the server under "Saved servers", pick the session, enter the
password, then Join. Arma starts in Eden on the right terrain. You never need the `admin.token`
file: do not ask for it and do not send it.

### 4. Host yourself (optional)

Double-click `Start EEM Server.bat` (first run creates `eem-server.json` and `admin.token`). Open
TCP port 8090 on the firewall and the router. Or with Docker:
`docker compose -f deploy/docker-compose.yml up -d` (see `docs/DEDICATED.md`). Then create a
session from the launcher with a password and share address + password.

### 5. What to test

Do it with two or more people and watch the other person's screen:

- create, move, rotate, delete objects; undo / redo (Ctrl+Z / Ctrl+Y);
- groups, waypoints, markers, triggers;
- links (synchronisations) between entities, mission attributes;
- branches (create, merge) and snapshots: create, restore;
- see others live: cursor, coloured selection, an object moving while it is dragged;
- cut the connection for a minute then restore it: the scene must resynchronise;
- note anything slow, wrong, or that differs between two screens.

### 6. Send the logs back

When something goes wrong, send, in this order:

1. The diagnostics: in the in-game EEM panel, the **Copy diagnostics** button, paste it in your message.
2. The **Arma RPT**: `%LOCALAPPDATA%\Arma 3\*.rpt` (the newest). This is the most important one.
3. The **launcher log**: `eem-launcher.log`. The launcher's Diagnostics page shows the exact path and lets you download it.
4. The **server log** (if you host): `eem-server.log` in the server's data folder.
5. What you were doing, the time, and the names of the two players. Never attach `admin.token` or a password.

### Known limitations

- Unsigned build: BattlEye must be off. No Workshop.
- One Arma instance per PC: a real two-player test needs two PCs.
- Several engine behaviours are still unverified in real conditions: the live ghost between two
  real clients, the automatic opening of the editor from the main menu, mission-attribute
  persistence, and the peer test (AT17). Report what you see, even if it seems to work.
- Languages: French and English only.
