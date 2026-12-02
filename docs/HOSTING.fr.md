# Héberger

Chaque session EEM tourne sur un serveur EEM. Le serveur garde la mission, fixe l'ordre des modifications et les
envoie à tout le monde. Cette page explique où ce serveur peut tourner et comment les joueurs le rejoignent.

## Choisir une installation

| Installation | Pour qui | Que faire |
|---|---|---|
| Ce PC | Vous hébergez, des amis rejoignent le temps d'une soirée | Eden > panneau EEM > **Héberger**. Rien à installer. |
| Même réseau | Un LAN, ou des amis sur un même VPN | Comme ci-dessus. L'invitation contient votre adresse locale. |
| Internet depuis ce PC | Des amis ailleurs, sans serveur à vous | Un tunnel depuis l'app EEM, une redirection de port sur la box, ou un VPN. |
| Serveur partagé ou dédié | Une unité ou une communauté qui édite souvent | Le serveur tourne sur un PC toujours allumé ou un VPS. Tout le monde le rejoint. |

## Ce PC

**Héberger** dans le panneau Eden démarre sur ce PC le serveur EEM fourni avec le mod, sur le port TCP 8090, à
l'écoute du réseau local. Il s'arrête à la fermeture du jeu. L'app EEM peut aussi faire tourner un serveur sur ce
PC : **Réglages** > **Réseau** > **Héberger depuis ce PC** > **Démarrer et utiliser**.

La première fois que le serveur EEM tourne, Windows peut demander s'il faut l'autoriser sur le réseau. Cliquez
sur **Autoriser l'accès**. Si la question a été annulée une fois, Windows ne la repose plus : ouvrez les
paramètres du pare-feu Windows, choisissez **Autoriser une application via le pare-feu** et autorisez le serveur
EEM sur les réseaux privés. Quand c'est l'app qui fait tourner le serveur, **Réglages** > **Réseau** affiche l'état
du pare-feu et propose un bouton qui ouvre ces paramètres.

<a id="meme-reseau"></a>

## Même réseau

Les joueurs du même réseau rejoignent avec l'invitation. L'invitation et **Copier adresse** donnent l'adresse de
ce PC sur le réseau local, par exemple `ws://192.168.1.20:8090`.

Un VPN qui met tout le monde sur le même réseau virtuel (Tailscale, ZeroTier, Radmin VPN) marche de la même façon :
donnez l'adresse VPN de l'hôte.

## Internet depuis ce PC

Au choix :

- **Tunnel (app EEM, Windows).** **Réglages** > **Réseau** > **Tunnel internet (cloudflared)**. **Télécharger cloudflared** récupère la version officielle de Cloudflare et vérifie son SHA-256 ; rien n'est téléchargé avant votre clic. **Démarrer le tunnel** affiche une adresse `wss://....trycloudflare.com` : envoyez-la à vos amis. Elle change à chaque démarrage du tunnel. Un tunnel ne fait que des connexions sortantes : rien à régler sur le pare-feu ni sur la box.
- **Redirection de port.** Redirigez le port TCP 8090 de votre box vers ce PC, puis donnez `ws://<votre adresse publique>:8090`.
- **VPN.** Voir [Même réseau](#meme-reseau).

Toute personne qui a l'adresse peut tenter de rejoindre. Mettez un mot de passe à chaque session. L'app prévient
quand le serveur n'en exige pas.

<a id="serveur-partage-ou-dedie"></a>

## Serveur partagé ou dédié

Le serveur partagé est le même serveur EEM, lancé sur une machine qui reste allumée. Il demande Node.js 22.18 ou
plus récent, ou Docker, et rien d'autre. Un seul port TCP transporte le WebSocket et le HTTP.

Pour des joueurs sur internet, lancez-le en mode public derrière un proxy inverse qui sert le TLS, et donnez aux
joueurs une adresse `wss://`. Une offre gratuite qui s'endort au repos coupe les sessions en cours : prenez une
offre toujours active.

### Windows

- Depuis le dossier de la version : lancez `Start EEM Server.bat`. Le premier démarrage crée `eem-server.json` et `admin.token`, et affiche une fois le jeton d'administration.
- Depuis une copie du dépôt : copiez `server\eem-server.example.json` vers `tools\eem-server.json`, réglez le jeton d'administration, puis lancez `tools\server_start.bat`. Il relance le serveur après un plantage et s'arrête sur une configuration refusée ou un arrêt propre.

Un serveur lancé comme service Windows n'a pas de bureau pour afficher la question du pare-feu. Créez la règle une
fois dans le Pare-feu Windows Defender avec fonctions avancées de sécurité : Règles de trafic entrant > Nouvelle
règle > Port > TCP 8090.

### Linux avec Docker

```bash
cp deploy/.env.example deploy/.env          # réglez EEM_ADMIN_TOKEN, ou lancez tools/docker_up.sh
docker compose -f deploy/docker-compose.yml up -d --build
docker compose -f deploy/docker-compose.yml logs -f
curl http://127.0.0.1:8090/v1/info
```

`tools/docker_up.sh` (Linux) et `tools\docker_up.bat` (Windows) créent `deploy/.env` avec un jeton
d'administration aléatoire s'il manque, puis démarrent le conteneur. L'image tourne sans droits root, garde ses
données dans le volume `eem-data` (`/data`) et a un contrôle de santé sur `/v1/health`.

Une image seule, construite à partir de `server/` :

```bash
docker build -t eem-server server
docker run -d --name eem --restart unless-stopped \
  -p 127.0.0.1:8090:8090 -v eem-data:/data \
  -e EEM_PUBLIC=1 -e EEM_ADMIN_TOKEN="$(openssl rand -hex 24)" -e EEM_TRUST_PROXY=1 \
  eem-server
```

Gardez le jeton dans un gestionnaire de mots de passe : le conteneur ne l'affiche pas.

### Linux sans Docker

`deploy/eem-server.service` est une unité systemd ; son en-tête donne les étapes d'installation. Elle lit la
configuration dans `/etc/eem/eem-server.json` (mode 600) et ne peut écrire que sous `/var/lib/eem` : réglez donc
`dataDir` dans la configuration sur un dossier de cet emplacement, par exemple `/var/lib/eem/data`. Lancez ensuite
`systemctl enable --now eem-server`. `deploy/linux/start.sh` démarre le serveur depuis une archive de version.

<a id="plateformes-dhebergement"></a>

### Plateformes d'hébergement

Sur une plateforme qui fournit `PORT` (Fly.io, Render, Railway), définissez `EEM_PUBLIC=1` et `EEM_ADMIN_TOKEN`
comme secrets et montez un volume sur `/data`. La plateforme gère le TLS. Les images Docker fixent
`EEM_PORT=8090`, qui l'emporte sur `PORT` : réglez le port interne de la plateforme sur 8090. Sans Docker, ne
définissez pas `EEM_PORT` et le serveur utilise `PORT`.

### TLS avec un proxy inverse

Le serveur parle HTTP et WebSocket en clair. Les mots de passe et les codes d'invitation passent en clair sur
`ws://` : sur internet, placez devant un proxy qui sert le TLS, et liez le serveur à l'adresse de bouclage.

Caddy obtient et renouvelle le certificat, et transmet le WebSocket tout seul :

```text
eem.example.org {
    reverse_proxy 127.0.0.1:8090
}
```

Faites pointer l'enregistrement DNS vers la machine et ouvrez les ports TCP 80 et 443. Les joueurs utilisent alors
`wss://eem.example.org`. Vérifiez avec `curl https://eem.example.org/v1/info`.

nginx a besoin des en-têtes de mise à niveau. Avec `EEM_TRUST_PROXY=1`, réglez aussi `EEM_PROXY_HEADER=X-Real-IP` :

```nginx
location / {
    proxy_pass http://127.0.0.1:8090;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_read_timeout 3600s;
}
```

<a id="se-connecter-a-un-serveur"></a>

## Se connecter à un serveur

- **Dans Eden :** panneau EEM > **Réglages** > **Serveur...**, saisissez l'adresse (`ws://hote:8090` ou `wss://hote`), puis **Connexion** dans l'onglet Session. Une ligne d'invitation qui nomme le serveur y bascule toute seule.
- **Dans l'app EEM :** **Réglages** > **Réseau** > **Serveur EEM partagé**, collez l'adresse, **Enregistrer**. La carte pour rejoindre de la page **Sessions** propose alors **Utiliser le serveur EEM partagé**. Sur la page **Jouer**, **Changer de serveur** > **Ajouter un serveur** enregistre d'autres adresses.
- **Depuis le menu principal d'Arma :** l'écran EEM liste les sessions du serveur réglé, avec **Rejoindre choix**, **Par code...** et **Héberger ici**.

Seules les adresses `ws://` et `wss://` sont acceptées, sans identifiant ni mot de passe dans l'adresse.

<a id="reglages"></a>

## Réglages

Ordre de priorité, du plus fort au plus faible : option de ligne de commande, variable d'environnement, fichier de
configuration, valeur par défaut.

### Fichier de configuration

Copiez `server/eem-server.example.json` vers `eem-server.json`. Chaque clé est facultative. Les clés inconnues
sont signalées au démarrage ; les clés qui commencent par `_` ou `$` sont des commentaires.

| Clé | Défaut | Rôle |
|---|---|---|
| `port` | 8090 | Port TCP du WebSocket et du HTTP |
| `bind` | `127.0.0.1` (`0.0.0.0` en mode public) | Adresse d'écoute ; `0.0.0.0` pour le réseau |
| `adminToken` / `adminTokenFile` | aucun | Jeton d'administration, 12 caractères ou plus. Chemin relatif au fichier de configuration. |
| `dataDir` | dossier de l'utilisateur | Sessions, versions et journaux. Relatif au fichier de configuration. |
| `maxSessions` | 1000 | Nombre maximal de sessions, de 1 à 100000 |
| `maxClients` | 2048 | Nombre maximal de connexions, de 1 à 100000 |
| `maxPlayersPerSession` | 128 | Membres par session, de 1 à 256 |
| `sessionPasswords` | `optional` | `required` refuse une session sans mot de passe |
| `logLevel` | `info` | `debug`, `info`, `warn`, `error` |
| `retentionDays` | 0 (garder) | Supprime les sessions inactives depuis ce nombre de jours, au démarrage puis chaque jour |

### Variables d'environnement

| Variable | Défaut | Rôle |
|---|---|---|
| `EEM_PUBLIC` | non | `1` active le mode public (comme `--public`) : écoute sur `0.0.0.0` sauf si `bind` est réglé, et exige un jeton d'administration |
| `EEM_ADMIN_TOKEN` | aucun | Jeton d'administration |
| `EEM_PORT` | 8090 | Port d'écoute. Prioritaire sur `PORT` |
| `PORT` | aucun | Port fourni par les plateformes d'hébergement, utilisé si `EEM_PORT` est absent |
| `EEM_CONFIG` | aucun | Chemin du fichier de configuration (comme `--config`) |
| `EEM_DATA` | dossier de l'utilisateur | Dossier des données. À placer sur un volume persistant |
| `EEM_HOME` | `%LOCALAPPDATA%\EEM` ou `~/.config/eem` | Le dossier EEM de l'utilisateur |
| `EEM_MAX_SESSIONS` | 1000 | Nombre maximal de sessions |
| `EEM_MAX_CLIENTS` | 2048 | Nombre maximal de connexions |
| `EEM_MAX_PLAYERS` | 128 | Membres par session, 256 au plus |
| `EEM_MAX_CONN`, `EEM_MAX_CONN_IP` | 2048, 512 | Connexions ouvertes au total et par adresse |
| `EEM_TRUST_PROXY` | non | `1` quand seul votre proxy inverse peut joindre le port : les limites par client utilisent alors l'adresse transmise par le proxy. Jamais si le port est joignable directement |
| `EEM_PROXY_HEADER` | `X-Forwarded-For` | Le seul en-tête où votre proxy met l'adresse du client |
| `EEM_RETENTION_DAYS` | 0 (garder) | Supprime les sessions inactives depuis ce nombre de jours |
| `EEM_LOG_LEVEL`, `EEM_LOG_JSON` | `info`, non | Niveau de journal ; `1` écrit des lignes JSON |

### Options de ligne de commande

`--config FICHIER`, `--port N`, `--bind ADRESSE`, `--data DOSSIER`, `--admin-token T`, `--public`, `--dedicated`,
`--require-password`, `--max-clients N`, `--max-sessions N`, `--max-players N`, `--retention-days N`.

`--dedicated` refuse d'écouter sur une adresse non locale sans jeton d'administration.

Sur une machine partagée, ne passez pas le jeton en ligne de commande : il apparaît dans la liste des processus.
Utilisez `adminTokenFile` ou `EEM_ADMIN_TOKEN`.

## Jeton d'administration

Le jeton d'administration ouvre la console d'administration et l'API d'administration (en-tête `x-eem-admin`).
Avec lui, on peut lire et fermer toutes les sessions. Les joueurs n'en ont jamais besoin.

Où le serveur le cherche, le premier trouvé l'emporte :

1. `--admin-token`, puis la variable `EEM_ADMIN_TOKEN`.
2. Un fichier `.env` à côté du programme du serveur, dans le dossier du serveur, ou dans le dossier EEM.
3. `admin.token` dans le dossier EEM (`%LOCALAPPDATA%\EEM\admin.token`, sous Linux `~/.config/eem/admin.token`). Créé au premier démarrage si rien d'autre n'est défini. Les journaux n'en montrent que les 4 premiers caractères.

Avec un fichier de configuration (`--config`), `--dedicated` ou en mode public, c'est à vous de fournir le jeton :
rien n'est généré. Dans ces modes, le serveur refuse de démarrer (code de sortie 2, une ligne sur stderr) s'il
écouterait sur une adresse non locale, ou en mode public, sans jeton.

Pour créer un jeton : `openssl rand -hex 24`, ou
`node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`. Pour le changer, remplacez-le et
redémarrez le serveur.

Sans jeton, un serveur n'accorde les droits d'administration qu'aux requêtes vraiment locales : socket de
bouclage, `Host` local et aucun en-tête de proxy. Un tunnel ou un proxy sur le même PC ne les obtient jamais.

## Console d'administration

- **App EEM :** page **Serveur** > **Console admin**. Pour le serveur de ce PC, l'app ajoute elle-même le jeton ; il n'atteint jamais la page ni la barre d'adresse. Pour un serveur distant, l'app demande son jeton une fois et le garde sur cet ordinateur.
- **Navigateur :** `http://<serveur>/admin/`. Avec le jeton : toutes les sessions, les clients, le journal et les actions (versions, fermer, expulser). Avec le code d'une session : lecture seule des branches, de l'activité et de la présence de cette session, sauf si elle a un mot de passe.
- **Dans Eden :** **Réglages** > **Console web** ouvre la console de l'app EEM quand elle tourne, sinon celle du serveur auquel vous êtes connecté.

## Ports

| Port | Utilisé par | À ouvrir ? |
|---|---|---|
| TCP 8090 | Serveur EEM (WebSocket et HTTP) | Oui, pour les joueurs des autres PC. Se change avec `--port`, `EEM_PORT` ou `port`. |
| TCP 8181 | La page de l'app EEM | Non. Elle reste locale au PC du joueur. |

`/health`, `/v1/health` et `/v1/info` sont publics et ne contiennent aucun secret. `/v1/info` renvoie la version du
serveur, sa durée de fonctionnement, le nombre de sessions, le mode et les limites de sessions et de connexions.

<a id="capacite"></a>

## Capacité

Le serveur tourne sur un seul fil d'exécution : la vitesse d'un cœur compte plus que leur nombre. Un VPS à 1 vCPU
et 512 Mo suffit pour de petits groupes. Sur un processeur de bureau, une session de 128 éditeurs reste autour de
16 ms de délai de diffusion au 95e centile, et 64 sessions de 6 personnes (384 utilisateurs) autour de 13 ms. La
mémoire tourne autour de 90 Mo au repos, plus environ 0,3 Mo par utilisateur. La limite par défaut est de 128
membres par session, 256 au plus. Le détail des mesures est dans [Testing](TESTING.md#capacity) (en anglais).

<a id="securite"></a>

## Sécurité

- **Mots de passe de session.** Mettez un mot de passe aux sessions sur tout serveur joignable depuis internet. `"sessionPasswords": "required"` ou `--require-password` le rend obligatoire.
- **Sessions publiques et privées.** Une session publique est listée pour tout le monde sur le serveur. Une session privée n'est joignable qu'avec son code.
- **Code dans la mission.** Les champs init, les conditions, les scripts et les scripts du dossier de mission ne sont synchronisés que si la synchro du code est active pour la session. Elle est désactivée par défaut pour les sessions publiques (y compris avec **Héberger**) et active pour les privées. L'hôte la change avec `codesync on` ou `codesync off` dans la ligne de commande du panneau. Laissez-la désactivée si vous ne faites pas confiance à tout le monde : le code envoyé par un membre s'exécute dans le jeu de tous les autres.
- **Création de sessions.** Toute personne qui joint le serveur peut créer des sessions. Limitez-les avec `EEM_MAX_SESSIONS` et `EEM_MAX_CONN_IP`.
- **Versions.** Le serveur et le mod doivent partager la même version du protocole. Mettez le serveur à jour quand vous mettez le mod à jour.

<a id="donnees-arret-et-redemarrage"></a>

## Données, arrêt et redémarrage

- `EEM_DATA` (ou `dataDir`) contient tout l'état : sessions, versions, journaux. Sauvegardez-le.
- Les modifications acceptées sont ajoutées au journal de la session dès leur arrivée, et les versions sont écrites de façon atomique (fichier temporaire, puis renommage).
- SIGINT et SIGTERM arrêtent le serveur proprement.
