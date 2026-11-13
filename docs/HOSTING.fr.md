# Héberger un serveur EEM partagé

Un seul serveur EEM, lancé une fois sur un hôte public, que tous les joueurs rejoignent
directement. Plus besoin d'ouvrir un tunnel ni un port de box pour héberger une session : on
colle une adresse `wss://` dans le lanceur.

**Ce que c'est.** Le même `server/` que celui de votre PC (aucune dépendance npm, Node 22.18+),
démarré en *mode public* (`--public` ou `EEM_PUBLIC=1`) derrière un reverse proxy qui sert le TLS.
Il n'existe pas d'« édition cloud » séparée : `docs/DEDICATED.md` décrit le même serveur et ses options.

**Ce que ce n'est pas.** Le site web d'EEM est statique (Netlify). Un hôte statique ne peut ni tenir
des connexions WebSocket ni garder l'état des sessions : le site lui-même ne peut donc pas être le
serveur. Il faut un processus qui reste allumé : un petit VPS, Fly.io, Render, Railway, ou un PC
de la maison. Le choix de l'hôte vous revient ; rien ici ne crée de compte pour vous.

## Prérequis

- Une machine ou une plateforme de conteneurs qui exécute un processus de longue durée (un VPS
  de 1 vCPU / 512 Mo suffit pour de petits groupes ; voir `docs/CAPACITY.md`).
- Node 22.18 ou plus récent, ou Docker.
- Un nom de domaine et un certificat TLS, en général émis automatiquement par le proxy (Caddy le fait).
- Un disque persistant pour `EEM_DATA` (sessions, instantanés, journaux). Sans lui, un redémarrage
  perd les sessions.

## Variables d'environnement

| Variable | Défaut | Rôle |
|---|---|---|
| `EEM_PUBLIC` | désactivé | `1` active le mode public (comme `--public`). Écoute sur `0.0.0.0` sauf bind donné. |
| `EEM_ADMIN_TOKEN` | aucun | **Obligatoire en mode public.** 12 caractères ou plus, par exemple `openssl rand -hex 24`. |
| `EEM_PORT` | - | Port d'écoute. Prioritaire sur `PORT`. |
| `PORT` | - | Le port injecté par Fly.io, Render, Railway et Heroku. Utilisé si `EEM_PORT` est absent ; sinon 8090. |
| `EEM_DATA` | dossier utilisateur | Sessions, instantanés, journaux. À mettre sur un volume. |
| `EEM_TRUST_PROXY` | désactivé | `1` quand SEUL votre reverse proxy peut joindre le port : l'adresse client donnée par `X-Real-IP` / la dernière entrée de `X-Forwarded-For` sert alors aux limites par client. Sans lui, derrière un proxy, tous les joueurs partagent un seul seau de limitation. Ne jamais l'activer si le port est joignable directement (un client choisirait son adresse). Cela ne rend jamais une requête « locale ». |
| `EEM_MAX_CONN`, `EEM_MAX_CONN_IP`, `EEM_MAX_SESSIONS`, `EEM_MAX_PLAYERS` | 2048 / 512 / 1000 / 128 | Plafonds. |
| `EEM_RETENTION_DAYS` | 0 (garder) | Supprime les sessions inactives depuis ce nombre de jours. |
| `EEM_LOG_LEVEL`, `EEM_LOG_JSON` | `info`, désactivé | Journalisation. |

**Le mode public refuse de démarrer sans jeton d'administration** (code de sortie 2, une ligne sur
stderr). Aucun jeton par défaut ou aléatoire n'est généré, volontairement : un serveur public dont
vous n'avez jamais vu le jeton est un serveur que vous ne pouvez pas exploiter. Le jeton est aussi
exigé avec une écoute sur loopback, car un reverse proxy sur la même machine joint le serveur par
loopback, et c'est précisément là que « sans jeton, ouvert à l'opérateur » s'appliquait. En mode
public, aucun fichier `admin.token` par utilisateur n'est créé non plus.

## Docker

L'image se construit depuis `server/` seul (`server/Dockerfile`, node:22-alpine, non-root, données dans `/data`) :

```bash
docker build -t eem-server server
docker run -d --name eem --restart unless-stopped \
  -p 127.0.0.1:8090:8090 -v eem-data:/data \
  -e EEM_ADMIN_TOKEN="$(openssl rand -hex 24)" -e EEM_TRUST_PROXY=1 \
  eem-server
docker logs eem        # cherchez : listening on 0.0.0.0:8090 mode=dedicated, public mode
curl http://127.0.0.1:8090/v1/info
```

Gardez le jeton dans un endroit où vous pourrez le relire (gestionnaire de mots de passe) : le
conteneur ne l'affiche pas. Publier le port sur `127.0.0.1` (ci-dessus) fait que seul le proxy de
la même machine peut l'atteindre.

Sur une plateforme qui injecte `PORT` (Fly.io, Render, Railway), définissez `EEM_ADMIN_TOKEN` comme
secret, attachez un volume sur `/data` et ne définissez pas `EEM_PORT`. La périphérie de la plateforme
termine déjà le TLS.

Sans Docker : `EEM_PUBLIC=1 EEM_ADMIN_TOKEN=... EEM_DATA=/var/lib/eem node server/src/index.ts`
(`deploy/eem-server.service` est une unité systemd pour cela).

## TLS : wss:// sur 443 avec Caddy

Caddy obtient et renouvelle le certificat et transmet la montée en WebSocket sans réglage.
`Caddyfile` :

```
eem.example.org {
    reverse_proxy 127.0.0.1:8090
}
```

Faites pointer le DNS de `eem.example.org` vers la machine et ouvrez les ports TCP 80 et 443. Les
joueurs utilisent alors `wss://eem.example.org`. Vérification : `curl https://eem.example.org/v1/info`.

nginx convient aussi, mais il faut les en-têtes d'upgrade et le vrai Host :

```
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

`/v1/info` est public et ne contient aucun secret (version, durée de fonctionnement, nombre de
sessions, `auth`).

## Comment les joueurs rejoignent

1. Dans le lanceur EEM : Réglages > Réseau > « Serveur EEM partagé », collez `wss://eem.example.org`,
   Enregistrer. (Seules les adresses `ws://` et `wss://` sont acceptées, sans identifiant dans l'adresse.)
2. Sur la page Rejoindre, « Utiliser le serveur EEM partagé » est désormais proposé en premier. Un clic
   le sélectionne ; le lanceur sonde ensuite le serveur et dit s'il a répondu, avec le délai. Il ne dit
   jamais « connecté » avant que le serveur lui-même ait répondu.
3. La liste des sessions, Héberger et Rejoindre utilisent ce serveur. Sans adresse dans les réglages,
   rien ne change : le lanceur continue d'utiliser ce PC ou le tunnel.

Un joueur peut aussi ajouter la même adresse comme serveur enregistré (« Changer de serveur » sur la page Jouer).

## Notes de sécurité

- **Jeton d'administration.** Il ouvre la console et l'API HTTP d'administration. Quiconque l'a peut
  lire et fermer toutes les sessions. Réservez-le à l'opérateur ; les joueurs n'en ont jamais besoin.
  Pour le changer, redémarrez avec un nouveau `EEM_ADMIN_TOKEN`.
- **« Vraiment local » ne s'applique jamais derrière un proxy.** Le serveur ne traite une requête
  comme celle de l'opérateur que si la socket est loopback, que le `Host` désigne loopback, qu'aucun
  en-tête de proxy n'est présent, et seulement quand aucun jeton n'est défini. En mode public un jeton
  est toujours défini : ce chemin est fermé. Si vous faites tourner le serveur sans mode public derrière
  nginx avec son `Host` par défaut ($proxy_host = `127.0.0.1`) et sans jeton, une requête passée par le
  proxy peut paraître locale : utilisez le mode public, ou définissez le jeton.
- **Sessions publiques et privées.** Une session publique est listée pour tous et n'autorise pas les
  scripts d'init par défaut ; une session privée n'est joignable qu'avec son code. Donnez un mot de
  passe aux sessions (l'hôte le fixe ; `sessionPasswords: required` dans un fichier de configuration
  l'impose, voir `docs/DEDICATED.md`). Quiconque atteint le serveur peut créer des sessions : bornez
  avec `EEM_MAX_SESSIONS` et `EEM_MAX_CONN_IP`.
- **`allowInit`.** Les scripts d'init, et le code attaché aux objets ou à la mission, ne s'exécutent
  chez les clients que si le réglage de session `allowInit` est actif. Actif par défaut pour les
  sessions privées, inactif pour les publiques. Sur un serveur partagé, laissez-le inactif sauf si vous
  faites confiance à tous les membres : un membre qui peut envoyer du code d'init exécute du code dans
  l'Arma de tous les autres.
- **TLS.** Utilisez `wss://`. Mots de passe de session et codes circulent en clair en `ws://`.
- **Mises à jour.** Le serveur et l'addon doivent partager la version majeure du protocole
  (`docs/COMPAT.md`). Reconstruisez l'image à chaque nouvelle version.
- **Sauvegardes.** `EEM_DATA` est tout l'état.

## Limites, sans fard

- Netlify (l'hôte du site) ne peut pas faire tourner ceci. Le serveur partagé doit tourner ailleurs.
- Un processus, un disque : pas de grappe. Les capacités sont dans `docs/CAPACITY.md`.
- Les offres gratuites qui s'endorment coupent les sessions en cours et démarrent lentement ; prenez
  une offre toujours allumée pour de vraies sessions.
- Pas encore mesuré avec une vraie session à deux PC sur un hôte public : le protocole et le
  comportement derrière proxy sont couverts par des tests (`tests/hosting.test.ts`), le fantôme live
  entre deux clients Arma reste à vérifier (voir `docs/TODO.md`). L'image Docker et la recette Caddy
  ont été écrites mais ni construites ni lancées dans cette modification.
