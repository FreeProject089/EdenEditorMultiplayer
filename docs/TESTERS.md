# Guide testeur / Tester guide

FR d'abord, EN plus bas. / French first, English below.

---

## Quel fichier donner / Which file to give

| Vous etes... / You are... | Fichier / File |
|---|---|
| Testeur Windows (le plus simple) / Windows tester (easiest) | `EEM-<version>-setup.exe` (ou / or `EEM-<version>.msi`) |
| Heberge sur Windows, sans Node / Host on Windows, no Node | `eem-server-win-x64.exe` |
| Heberge sur Linux, sans Node / Host on Linux, no Node | `eem-server-linux-x64` |
| Heberge sur Linux avec Node / Host on Linux with Node | `eem-server-<version>-linux.tar.gz` |
| Pas d'installateur (copie manuelle, Node requis) / No installer (manual copy, Node needed) | `EEM-<version>.zip` |

Verifiez avec `SHA256SUMS` (`certutil -hashfile <fichier> SHA256` sous Windows, `sha256sum -c SHA256SUMS`
sous Linux) / Check with `SHA256SUMS`. Rien n'est signe : SmartScreen avertit ("Informations
complementaires" puis "Executer quand meme") / nothing is signed: SmartScreen warns ("More info", then "Run anyway").

---

## Francais

Vous testez une version non signee d'EEM : plusieurs personnes editent la meme mission dans
Eden, en direct. Cela prend environ 15 minutes.

### Installation rapide (installateur, sans Node.js)

1. Lancez `EEM-<version>-setup.exe` (ou double-cliquez le `.msi`). Droits administrateur demandes.
2. L'installateur cherche Arma 3 tout seul (registre Steam et toutes vos bibliotheques Steam). S'il ne
   le trouve pas, choisissez le dossier qui contient `arma3_x64.exe`.
3. Il copie le mod dans `<Arma 3>\@EEM`, et le launcher + le serveur dans `C:\Program Files\EEM`.
4. Menu Demarrer > EEM : **EEM Launcher** (ouvrez http://127.0.0.1:8181 si rien ne s'ouvre) ;
   **EEM Server (host a session)** pour heberger (l'adresse a partager et le jeton admin genere
   s'affichent dans la fenetre ; la premiere fois, cliquez « Autoriser l'acces » dans la fenetre Windows du pare-feu).
5. Lancez Arma sans BattlEye. Desinstaller : Parametres > Applications > EEM (retire aussi `@EEM`).

Silencieux : `EEM-<version>-setup.exe /S /ARMA="D:\Games\Arma 3"` ou
`msiexec /i EEM-<version>.msi /qn ARMADIR="D:\Games\Arma 3" INSTALLMOD=1`.

Serveur seul, sans installateur :

- Windows : `eem-server-win-x64.exe --host` (ecoute sur le reseau, affiche l'adresse ; le jeton admin est
  cree dans `%LOCALAPPDATA%\EEM\admin.token`). Serveur dedie : copiez `eem-server.example.json` en `eem-server.json`, creez `admin.token`,
  puis `eem-server-win-x64.exe --config eem-server.json`.
- Linux (binaire) : `chmod +x eem-server-linux-x64 && ./eem-server-linux-x64 --host`.
- Linux (tar.gz, Node >= 22.18) : `tar xzf eem-server-<version>-linux.tar.gz && cd eem-server-*-linux && ./start.sh`
  (cree `eem-server.json` et `admin.token` au premier lancement). Service systemd : voir l'en-tete de
  `eem-server.service`. Docker : voir ci-dessous.
- Test : `curl http://127.0.0.1:8090/v1/health` repond `{"ok":true,...}`.
- **Jeton admin, ou le mettre** : vous n'avez rien a faire. Au premier lancement le serveur en cree un
  et l'enregistre dans `%LOCALAPPDATA%\EEM\admin.token` (Linux : `~/.config/eem/admin.token`) ; il n'affiche que
  ses 4 premiers caracteres. Le launcher le trouve et le transmet au serveur qu'il lance (Reglages >
  Avance : Generer, Copier, Ouvrir le dossier). Pour choisir le votre : copiez `.env.example` en `.env`
  (ou `tools\setup_env.bat`) et remplissez `EEM_ADMIN_TOKEN=` ; Docker lit `deploy/.env`. Details : `docs/SERVER.md`.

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

**Gardez le launcher ouvert et laissez la fenetre d'Arma au premier plan** jusqu'a ce qu'Eden soit
ouvert (1 a 2 minutes) : une fenetre Arma sans focus peut caler pendant le chargement. Cliquez une
fois dans la fenetre d'Arma, puis ne touchez a rien.

Ce que vous devez voir, dans l'ordre (la carte de progression du launcher suit les memes etapes) :

| Etape | Ce que vous voyez | Delai typique |
|---|---|---|
| 1. Lance | Le launcher affiche "Arma demarre", la fenetre d'Arma apparait | 0 a 20 s |
| 2. Ordre lu | Le launcher passe a "Arma a lu l'ordre" ; Arma charge le menu | 20 a 60 s |
| 3. Eden ouvert | Eden s'ouvre sur le bon terrain, sans clic de votre part | 40 a 120 s |
| 4. En session | Le launcher passe a "En session", le panneau EEM liste les joueurs | 5 a 15 s apres Eden |
| 5. Pret | Vous voyez les autres joueurs et leurs selections | immediat |

Si Eden est ouvert mais que vous n'etes **pas** dans la session : ne relancez pas Arma. Dans le
launcher, cliquez **Reessayer** (il redepose l'ordre pour l'Eden deja ouvert, sans second Arma). Si
le launcher dit qu'Eden est sur un autre terrain et contient du travail, enregistrez ou videz la
scene, puis Reessayer. Au bout de 3 minutes sans session, le launcher affiche "pas encore rejoint,
verifiez Eden" : c'est un avertissement, la jonction peut encore aboutir.

### 4. Heberger vous-meme (optionnel)

Double-cliquez `Start EEM Server.bat` (premier lancement : il cree `eem-server.json` et
`admin.token`). Acceptez la fenetre « Autoriser l'acces » de Windows (ou ouvrez le port TCP 8090 sur un serveur sans bureau), et redirigez-le sur le routeur pour des joueurs distants. Ou avec Docker :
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

Quand quelque chose ne va pas, **cliquez sur "Signaler un probleme" et envoyez le zip**. Un seul fichier suffit :

- **Dans Eden** : panneau EEM > Reglages > **Report problem**, ou menu EEM > Aide > **Report a problem...**.
- **Dans l'app** : Journaux > **Signaler un probleme** > **Collecter les journaux**.

Le zip est ecrit dans `%LOCALAPPDATA%\EEMeports\EEM-report-<date>.zip` et l'Explorateur s'ouvre dessus. Il contient les 3 derniers
RPT d'Arma en entier, les journaux EEM, les versions, la liste des mods et vos reglages. Les jetons admin, les jetons de reconnexion et
les mots de passe sont masques, votre nom d'utilisateur Windows devient `%USER%` (voir `REDACTION.txt` dans le zip). Rien n'est envoye
par le reseau : vous transmettez le zip vous-meme. Cochez "Inclure les dumps de plantage" seulement si on vous le demande (ils ne peuvent
pas etre masques). Si EEM a detecte un plantage au demarrage precedent, il vous propose de collecter les journaux tout seul.

A la main, si l'extension ne charge pas, dans cet ordre :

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

### Quick install (installer, no Node.js)

1. Run `EEM-<version>-setup.exe` (or double-click the `.msi`). Administrator rights are requested.
2. The installer finds Arma 3 by itself (Steam registry and every Steam library). If it cannot, pick
   the folder that contains `arma3_x64.exe`.
3. It copies the mod to `<Arma 3>\@EEM` and the launcher + server to `C:\Program Files\EEM`.
4. Start menu > EEM: **EEM Launcher** (browse to http://127.0.0.1:8181 if nothing opens);
   **EEM Server (host a session)** to host (the address to share is printed in the window and the admin
   token is kept in `%LOCALAPPDATA%\EEM\admin.token`; the first time, click Allow access in the Windows firewall dialog).
5. Start Arma without BattlEye. Uninstall: Settings > Apps > EEM (also removes `@EEM`).

Silent: `EEM-<version>-setup.exe /S /ARMA="D:\Games\Arma 3"` or
`msiexec /i EEM-<version>.msi /qn ARMADIR="D:\Games\Arma 3" INSTALLMOD=1`.

Server only, no installer:

- Windows: `eem-server-win-x64.exe --host` (listens on the network, prints the address; the admin token is
  made in `%LOCALAPPDATA%\EEM\admin.token`). Dedicated server: copy `eem-server.example.json` to `eem-server.json`, create
  `admin.token`, then `eem-server-win-x64.exe --config eem-server.json`.
- Linux (binary): `chmod +x eem-server-linux-x64 && ./eem-server-linux-x64 --host`.
- Linux (tar.gz, Node >= 22.18): `tar xzf eem-server-<version>-linux.tar.gz && cd eem-server-*-linux && ./start.sh`
  (creates `eem-server.json` and `admin.token` on first run). systemd service: see the header of
  `eem-server.service`. Docker: see below.
- Check: `curl http://127.0.0.1:8090/v1/health` answers `{"ok":true,...}`.
- **Admin token, where to put it**: nothing to do. On first start the server makes one and saves it to
  `%LOCALAPPDATA%\EEM\admin.token` (Linux: `~/.config/eem/admin.token`); it prints only the first 4
  characters. The launcher finds it and hands it to the server it starts (Settings > Advanced:
  Generate, Copy, Open folder). To choose your own: copy `.env.example` to `.env` (or run
  `tools\setup_env.bat`) and fill `EEM_ADMIN_TOKEN=`; Docker reads `deploy/.env`. Details: `docs/SERVER.md`.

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

**Keep the launcher open and leave the Arma window in front** until Eden is open (1 to 2 minutes):
an Arma window without focus can stall while loading. Click the Arma window once, then leave it
alone.

What you should see, in order (the launcher's progress card follows the same steps):

| Step | What you see | Typical time |
|---|---|---|
| 1. Launched | The launcher shows "Arma is starting", the Arma window appears | 0 to 20 s |
| 2. Order read | The launcher moves to "Arma read the order"; Arma loads the menu | 20 to 60 s |
| 3. Eden open | Eden opens on the right terrain without you clicking anything | 40 to 120 s |
| 4. In session | The launcher moves to "In the session", the EEM panel lists the players | 5 to 15 s after Eden |
| 5. Ready | You see the other players and their selections | immediate |

If Eden is open but you are **not** in the session: do not start Arma again. In the launcher press
**Retry** (it leaves the order for the Eden that is already open, no second Arma). If the launcher
says Eden is on another terrain and holds work, save or empty the scene, then Retry. After 3
minutes without a session the launcher says "not joined yet, check Eden": it is a warning, the join
can still complete.

### 4. Host yourself (optional)

Double-click `Start EEM Server.bat` (first run creates `eem-server.json` and `admin.token`). Open
TCP port 8090 on the router for remote players, and accept Windows' "Allow access" dialog (on a server with no desktop, open the port in the firewall instead). Or with Docker:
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

When something goes wrong, **click "Report a problem" and send the zip**. One file is enough:

- **In Eden**: EEM panel > Settings > **Report problem**, or EEM menu > Help > **Report a problem...**.
- **In the app**: Logs > **Report a problem** > **Collect logs**.

The zip is written to `%LOCALAPPDATA%\EEMeports\EEM-report-<date>.zip` and Explorer opens on it. It holds the 3 newest Arma RPTs in
full, the EEM logs, the versions, the mod list and your settings. Admin tokens, resume tokens and passwords are masked, your Windows
user name becomes `%USER%` (see `REDACTION.txt` inside). Nothing is uploaded: you send the zip yourself. Tick "Include crash dumps" only
if asked (they cannot be masked). If EEM noticed that the previous game session did not end cleanly, it offers to collect the logs by itself.

By hand, if the extension does not load, in this order:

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


---

## Commandes / Commands (nouveau / new)

**Français.** À tester : (1) dans le panneau, bouton **Commandes** : `help`, `status`, `who`, `branch list`, `branch new essai`,
`branch switch essai` (confirmation), `save test`, `restore latest`, `branch merge essai into main` ; (2) avec **deux** joueurs :
l'un reste sur `main`, l'autre passe sur `essai` : chacun doit voir l'autre dans la liste avec sa copie, mais **pas** ses objets ni ses
fantômes ; après `branch merge essai into main`, celui sur `main` reçoit les objets ; (3) dans un terminal : `eem status`, `eem who`,
`eem branch list` (le jeu doit être connecté, launcher lancé avec `EEM_ADMIN_TOKEN`) ; (4) navigateur : launcher > Console > Ligne de commande.
Non vérifié dans le moteur : l'étiquette `[copie]` et le masquage des sélections des gens d'une autre copie (`fn_presenceBuild.sqf`).

**English.** To test: (1) in the panel, the **Commands** button: `help`, `status`, `who`, `branch list`, `branch new trial`,
`branch switch trial` (asks first), `save test`, `restore latest`, `branch merge trial into main`; (2) with **two** players: one stays on
`main`, the other goes to `trial`: each must see the other in the list with their copy, but **not** their objects or ghosts; after
`branch merge trial into main`, the one on `main` receives the objects; (3) in a terminal: `eem status`, `eem who`, `eem branch list` (game
connected, launcher started with `EEM_ADMIN_TOKEN`); (4) browser: launcher > Console > Command line. Not verified in the engine: the
`[copy]` label and hiding the selections of people on another copy (`fn_presenceBuild.sqf`).

## Open Eden directly: the RPT lines that prove each step

Tick "Open Eden directly in the session, on its terrain" (on by default) in the launcher before Join or Host. Then read the newest `%LOCALAPPDATA%\Arma 3\arma3_x64_*.rpt`. Each step leaves one line; the first missing line is where it broke.

| Step | RPT line | If missing |
|---|---|---|
| Command line | `arma3_x64.exe -noSplash -skipIntro -noPause -editor -world=<Terrain> -mod=@EEM...` (the terrain is spelled as CfgWorlds spells it, e.g. `Altis`, `VR`) | The launcher refused or the box was unticked (menu start). `world-missing` = the map mod is not installed here. |
| Order read | `[EEM] intent: role=join ... world=<Terrain> autoEden=true` | The order file was not found: wrong `-name` profile, older than 15 min, or a new profile stuck on the Welcome screen. |
| Eden open | `[EEM] launch: eden-open` | The window had no focus and the load stalled: click the Arma window. |
| Terrain decision | `[EEM] intentApply: world plan=proceed want=<T> have=<T>` | `plan=switch` then `switching terrain A -> B`: Eden restarts on B by itself and applies the order again. `ask` = the scenario holds work, press Retry. `missing`/`giveup` = a `[EEM] launch: failed world-...` line follows. |
| Request sent | `[EEM] intentApply: start role=join server=ws://...` | After a `switch` this line appears only after the restart (a second `launch: eden-open`). |
| In session | `[EEM] launch: in-session <sessionId>` | `launch: failed server-unreachable / refused / no-answer` names the cause. |

What only a real launch confirms: that `-world=<Terrain> -editor` skips the menus on a modded terrain, and that the switch path (`plan=switch`) restarts Eden and then joins.

## Application EEM (Tauri) / EEM app (Tauri)

**FR.** Depuis 0.4.2, `EEM.exe` est une vraie application a fenetre (Tauri) avec une icone dans la zone de notification
(Ouvrir, Demarrer/Arreter le serveur, Quitter). Elle a besoin de WebView2 (present sur Windows 10/11 a jour ; l'installateur le
telecharge sinon). Elle lance `runtime\node.exe` (le Node.js officiel, signe) en arriere-plan : ne le supprimez pas. SmartScreen
peut encore avertir, l'application n'etant pas signee : "Informations complementaires" puis "Executer quand meme". Si la fenetre
affiche une erreur au demarrage, joignez `%LOCALAPPDATA%\EEM\app-sidecar.log`. Alternative : `EEM-<version>-app-portable.zip`.

**EN.** Since 0.4.2 `EEM.exe` is a real windowed app (Tauri) with a tray icon (Open, Start/Stop server, Quit). It needs WebView2
(on up-to-date Windows 10/11; the installer downloads it otherwise). It runs `runtime\node.exe` (the official, signed Node.js) in the
background: do not delete it. SmartScreen may still warn because the app is unsigned: "More info", then "Run anyway". If the window shows
a start-up error, attach `%LOCALAPPDATA%\EEM\app-sidecar.log`. Alternative: `EEM-<version>-app-portable.zip`.
