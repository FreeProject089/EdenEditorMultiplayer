EEM {{VER}} - Eden Editor Multiplayer (unsigned test build)
=========================================================

FRANCAIS
--------
EEM permet a plusieurs personnes d'editer la meme mission dans l'editeur Eden d'Arma 3, en direct.
Ce dossier contient tout : Windows, Linux, Docker.

Quel fichier pour qui
  Joueur / testeur Windows ........ windows\install.bat (sans droits admin)
                                    ou windows\EEM-{{VER}}-setup.exe / windows\EEM-{{VER}}.msi (droits admin)
  Heberger sur Windows ............ windows\start-server.bat   (ou windows\eem-server.exe --host)
  Heberger sur Linux .............. linux/install.sh --user    (sans sudo)  ou  sudo linux/install.sh
  Heberger avec Docker ............ docker/docker-compose.yml  (voir docs/SERVER.md)
  Commande "eem" (terminal) ....... cli\eem.bat  /  cli/eem.sh  (voir docs/COMMANDS.md)

Demarrage rapide (joueur Windows, 3 etapes)
  1. Decompressez le zip, double-cliquez windows\install.bat. Il trouve Arma 3 seul (sinon il
     demande le dossier) et copie @EEM dans <Arma 3>\@EEM.
  2. Menu Demarrer > EEM > EEM Launcher. Ajoutez l'adresse du serveur que l'hote vous a donnee
     (ex. http://192.168.1.20:8090), choisissez la session, entrez le mot de passe, "Rejoindre".
  3. Arma demarre dans Eden. Lancez Arma SANS BattlEye (le mod n'est pas signe).

Demarrage rapide (hote)
  1. Lancez le serveur (voir tableau ci-dessus). Il ecoute sur le port TCP 8090.
  2. Donnez aux testeurs l'ADRESSE et le MOT DE PASSE DE LA SESSION. Jamais le jeton admin.
  3. Verifiez : http://<adresse>:8090/v1/health repond {"ok":true,...}.

Donner l'adresse aux testeurs
  Reseau local (LAN) ... http://<IP locale de l'hote>:8090 (ipconfig / ip a). Ouvrez le port 8090 au pare-feu.
  Docker ............... http://<IP ou nom de la machine Docker>:8090 (port publie par EEM_PORT).
  Internet sans ouvrir de port : tunnel cloudflared
      cloudflared tunnel --url http://localhost:8090
      Il affiche une adresse https://xxxx.trycloudflare.com : donnez-la telle quelle aux testeurs.
  Ports : TCP 8090 = serveur EEM (HTTP + WebSocket). TCP 8181 = launcher, local a la machine (ne pas ouvrir).

Jeton admin (EEM_ADMIN_TOKEN)
  Obligatoire des que le serveur ecoute sur le reseau. 12 caracteres minimum.
  Windows (cmd) : set EEM_ADMIN_TOKEN=votre_jeton_long & windows\eem-server.exe --host
  Windows (PowerShell) : $env:EEM_ADMIN_TOKEN="votre_jeton_long"; .\windows\eem-server.exe --host
  Linux : EEM_ADMIN_TOKEN=$(openssl rand -hex 24) linux/start.sh  (sinon start.sh cree admin.token)
  Docker : mettez-le dans docker/.env (copie de docker/.env.example).
  Ne le partagez jamais, ne le committez jamais.

Verifier les fichiers : SHA256SUMS (certutil -hashfile <fichier> SHA256, ou sha256sum -c SHA256SUMS).
Rien n'est signe : SmartScreen avertit ("Informations complementaires" puis "Executer quand meme").
Documentation : dossier docs/.  Desinstaller : windows\uninstall.bat / linux/uninstall.sh.


ENGLISH
-------
EEM lets several people edit the same mission in the Arma 3 Eden editor, live. This folder holds
everything: Windows, Linux, Docker.

Which file for whom
  Windows player / tester ......... windows\install.bat (no admin rights)
                                    or windows\EEM-{{VER}}-setup.exe / windows\EEM-{{VER}}.msi (admin rights)
  Host on Windows ................. windows\start-server.bat   (or windows\eem-server.exe --host)
  Host on Linux ................... linux/install.sh --user    (no sudo)  or  sudo linux/install.sh
  Host with Docker ................ docker/docker-compose.yml  (see docs/SERVER.md)
  "eem" command (terminal) ........ cli\eem.bat  /  cli/eem.sh  (see docs/COMMANDS.md)

Quick start (Windows player, 3 steps)
  1. Unzip, double-click windows\install.bat. It finds Arma 3 by itself (or asks for the folder)
     and copies @EEM to <Arma 3>\@EEM.
  2. Start menu > EEM > EEM Launcher. Add the server address the host gave you
     (e.g. http://192.168.1.20:8090), pick the session, enter its password, "Join".
  3. Arma starts in Eden. Start Arma WITHOUT BattlEye (the mod is not signed).

Quick start (host)
  1. Start the server (table above). It listens on TCP 8090.
  2. Give testers the ADDRESS and the SESSION PASSWORD. Never the admin token.
  3. Check: http://<address>:8090/v1/health answers {"ok":true,...}.

Giving testers the server address
  LAN ........ http://<host's local IP>:8090 (ipconfig / ip a). Open port 8090 in the firewall.
  Docker ..... http://<Docker machine IP or name>:8090 (the port published by EEM_PORT).
  Internet without opening a port: cloudflared tunnel
      cloudflared tunnel --url http://localhost:8090
      It prints https://xxxx.trycloudflare.com : give that address to testers as is.
  Ports: TCP 8090 = EEM server (HTTP + WebSocket). TCP 8181 = launcher, local only (do not open).

Admin token (EEM_ADMIN_TOKEN)
  Required as soon as the server listens on the network. At least 12 characters.
  Windows (cmd): set EEM_ADMIN_TOKEN=your_long_token & windows\eem-server.exe --host
  Windows (PowerShell): $env:EEM_ADMIN_TOKEN="your_long_token"; .\windows\eem-server.exe --host
  Linux: EEM_ADMIN_TOKEN=$(openssl rand -hex 24) linux/start.sh  (otherwise start.sh creates admin.token)
  Docker: put it in docker/.env (copy of docker/.env.example).
  Never share it, never commit it.

Check the files: SHA256SUMS (certutil -hashfile <file> SHA256, or sha256sum -c SHA256SUMS).
Nothing is signed: SmartScreen warns ("More info", then "Run anyway").
Docs: the docs/ folder.  Uninstall: windows\uninstall.bat / linux/uninstall.sh.
