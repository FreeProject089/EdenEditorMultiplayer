# L'appli EEM (fonctionnement interne)

Version simple : [L'appli EEM](../user/app.fr.md).

!!! abstract "En bref"
    `EEM.exe` est un programme Rust natif (`app-native/`, egui) : ni webview, ni service web local, ni Node. Elle
    trouve Arma, choisit les mods, démarre le serveur de ce PC ou s'y rattache, ouvre un tunnel, écrit l'ordre de
    lancement et démarre Arma dans Eden.

<a id="build-it-and-run-it"></a>
<a id="how-do-i-build-run-and-test-the-app"></a>

## Comment compiler, lancer et tester l'appli ?

Depuis `app-native/`, avec cargo. Compilez d'abord `server-rs/` en mode release : `cargo test` démarre un vrai
`eem-server`.

```bash
cd app-native
cargo run                      # compilation de débogage, ouvre la fenêtre
cargo build --release          # target/release/eem-app.exe
cargo test                     # tests unitaires, tests des vues, et un test avec un vrai serveur
cargo check --target x86_64-unknown-linux-gnu
```

| Test plus lourd | Ce qu'il fait |
|---|---|
| `cargo test --test layout` | dessine chaque page sur des tailles de fenêtre, des états de la barre latérale, des langues et des thèmes |
| `cargo test --test shots -- --ignored` | écrit des captures dans `build/app-native-shots/` |

Leurs réglages par variables d'environnement sont dans `app-native/README.md`. La compilation complète est dans
[Compilation](build.fr.md#the-eem-app).

Cargo nomme le programme `eem-app`. L'extension du jeu cherche `EEM.exe` : dans le `bin\` du mod, dans les copies
Workshop du mod, puis là où l'installeur le pose. Une version que le jeu doit trouver doit porter ce nom.

<a id="what-talks-to-what"></a>
<a id="how-do-the-app-and-the-game-talk"></a>

## Comment l'appli et le jeu communiquent-ils ?

Jamais directement. Ils partagent deux sortes de fichiers : `hosting.json` (qui fait tourner le serveur et le tunnel
de ce PC) et l'intention de lancement (ce que fait l'addon une fois Eden ouvert).

```mermaid
flowchart LR
  A["Appli EEM"] -- "démarre, possède" --> S["eem-server"]
  A -- "lit et écrit" --> H[("hosting.json")]
  X["Extension dans Arma"] -- "lit et écrit" --> H
  A -- "écrit" --> I[("intents, un fichier par profil")]
  X -- "lit, puis supprime" --> I
  A -- "API admin en HTTP" --> S
  A -- "démarre" --> G["Arma 3 par Steam"]
  A -- "démarre" --> T["cloudflared"]
  T -- "sortant" --> CF["Réseau de Cloudflare"]
```

<a id="the-process"></a>
<a id="what-happens-when-the-app-starts"></a>

## Que se passe-t-il au démarrage de l'appli ?

Une seule appli tourne par utilisateur. Dans cet ordre :

1. `EEM.exe --eem-server <args>` n'ouvre pas de fenêtre. Il lance `eem-server` comme enfant dans un job
   kill-on-close, avec les mêmes arguments et le même environnement, et sort avec son code. L'extension s'en sert
   quand le mod n'a pas de `bin\eem-server.exe`.
2. Vient ensuite la vérification d'instance unique. La première instance écoute sur un port de la boucle locale et
   l'écrit dans `app-native.instance`, dans le dossier EEM de l'utilisateur. Un second démarrage demande à la
   première de passer au premier plan, puis se termine.
3. La fenêtre s'ouvre.

L'étape 1 doit passer avant l'étape 2. Sinon une appli déjà ouverte répondrait à sa place, et le jeu attendrait un
serveur qui ne démarre jamais.

Le binaire du serveur est `EEM_SERVER_BIN` s'il est défini, sinon à côté de l'appli, dans son dossier `bin\`, puis
(en développement) `server-rs/target/release`. Introuvable : erreur `no-server-binary`.

En quittant, l'appli enregistre la position de la fenêtre, la langue et le thème. Son fil de travail a 3 secondes
pour arrêter ce qu'il a démarré.

<a id="pages-and-shortcuts"></a>
<a id="which-pages-shortcuts-and-settings-does-the-app-have"></a>

### Quelles pages, quels raccourcis et quels réglages l'appli a-t-elle ?

Huit pages dans la barre latérale, dans cet ordre (`Page::ALL` dans `src/ui/mod.rs`), chacune avec un raccourci par
défaut (`src/ui/keys.rs`). L'utilisateur peut tous les changer sous **Clavier** dans **Réglages**.

| Raccourci | Effet |
|---|---|
| Ctrl+1 à Ctrl+8 | **Jouer**, **Sessions**, **Mods**, **Serveur**, **Compatibilité**, **Docs**, **Réglages**, **Aide** |
| F5 | relit ce PC |
| Ctrl+O | ouvre un préréglage du lanceur Arma 3 |
| Ctrl+Maj+C | copie l'invitation |

- Le bas de la barre latérale est d'abord l'état, un fait par ligne et chaque état en mots (`ui::rail_status`) : la session (son nom sur sa propre ligne, sur deux lignes puis coupé au milieu, Publique ou Privée en étiquette ; « Aucune session » quand `model::session_line` n'en a pas), Arma 3 (lancé, pas lancé, introuvable : la surveillance du processus) et le serveur (en marche sur ce PC ou lancé par le jeu, d'après le `owner` de `hosting.json`, son port en étiquette ; arrêté, démarrage, erreur). Chaque ligne ouvre la page qui la gère. Sous un trait discret viennent la langue et le bouton unique du thème, puis la version et Soutenir en petit texte atténué. Tout est posé de haut en bas, donc Tab va dans le même sens ; ce qui ne tient pas dans une fenêtre basse passe derrière une case Plus. `cargo test --test layout rail` vérifie chaque état (`Model::RAIL_STATES`), et `rail_captures` dans `app-native/tests/shots.rs` les dessine.
- Sur une fenêtre étroite, la barre se réduit aux icônes. Échap ferme d'abord une boîte de dialogue, puis ramène un détail ouvert à sa liste.
- Le nom d'un mod ouvre son détail : à côté de la liste sur une fenêtre large, sur sa propre page avec **Retour à la liste des mods** sur une étroite.

| Section des réglages | Contient |
|---|---|
| **Apparence** | **Langue**, **Thème** |
| **Eden** | **Langue dans Eden**, puis **Au lancement d’Arma** : **Ouvrir Eden directement au lancement d’Arma**, **Lancer Arma en fenêtre**, **Réafficher cette fenêtre quand Arma se ferme** |
| **Arma 3** | **Dossier du jeu** avec **Détecter**, **Lancer le jeu via**, **Copie d’EEM à charger** |
| **Réseau** | **Port du serveur** (8090), **Serveur partagé**, **Adresse publique de ce PC** |
| **Vous** | **Nom montré aux autres**, 32 caractères au plus |
| **Clavier** | les raccourcis ci-dessus |
| **Dossiers d’addons** | dossiers d'addons que l'utilisateur écrit ou a copiés à la main |

<a id="files"></a>
<a id="where-does-the-app-keep-its-files"></a>

## Où l'appli range-t-elle ses fichiers ?

Dans deux dossiers : le dossier EEM de l'utilisateur et `<data>`.

| Dossier | Emplacement |
|---|---|
| dossier EEM de l'utilisateur | `%LOCALAPPDATA%\EEM` sous Windows, ailleurs `$XDG_CONFIG_HOME/eem` ou `~/.config/eem` ; `EEM_HOME` le remplace |
| `<data>` | `EEM_DATA`, sinon `EEM\data` dans le dossier personnel de l'utilisateur sous Windows, `$XDG_DATA_HOME/EEM/data` (`~/.local/share/EEM/data`) sous Linux |
| intentions | toujours `<%LOCALAPPDATA% du jeu>\EEM\intents`, même avec `EEM_HOME` : l'extension lit ce dossier précis. Sous Linux, il est dans le préfixe Proton ([Linux](#linux)) |

| Chemin | Contenu |
|---|---|
| `%LOCALAPPDATA%\EEM\hosting.json` | le serveur et le tunnel uniques de ce PC, partagés avec le jeu ([Extension](extension.fr.md#hosting)) |
| `%LOCALAPPDATA%\EEM\intents\<profil>.json` | l'ordre de lancement d'un profil Arma |
| `%LOCALAPPDATA%\EEM\admin.token` | le jeton admin, propre à l'utilisateur, du serveur que démarre l'appli |
| `%LOCALAPPDATA%\EEM\tools\cloudflared.exe` | le programme du tunnel, téléchargé seulement sur demande |
| `%LOCALAPPDATA%\EEM\tools\cloudflared.sha256.json` | le cache des hachages de cloudflared de l'appli |
| `<data>\launcher-settings.json` | dossier d'Arma, serveurs enregistrés, réglages réseau |
| `<data>\launcher-identity.json`, `launcher-mods.json` | le nom et la couleur du joueur, la sélection de mods |
| `<data>\app-native.json` | fenêtre, langue, thème, raccourcis, derniers choix de la page Jouer |
| `<data>\admin-remote.json` | une adresse de serveur distant et son jeton, seulement si l'utilisateur coche la case pour s'en souvenir |
| `<data>\lan-server\` | le dossier de données du serveur que démarre l'appli |
| `<data>\launches.log`, `launch-intents.log` | chaque démarrage du jeu et chaque intention écrite (sans secret : le journal des intentions retire `code` et `ticket`) |

Les fichiers `launcher-*` portent les noms de l'appli 0.6, gardés pour que changer d'appli ne fasse perdre aucun
réglage.

<a id="one-server-per-pc"></a>
<a id="how-does-the-app-start-this-pcs-server"></a>

## Comment l'appli démarre-t-elle le serveur de ce PC ?

Elle réutilise un serveur qui tourne quand elle le peut, sinon elle démarre le sien sur le port 8090. L'appli et le
jeu suivent les mêmes règles pour `hosting.json` (format dans [Extension](extension.fr.md#hosting)).

| Situation | Ce que fait l'appli |
|---|---|
| Le jeu ou une autre appli fait tourner un serveur | s'y rattache avec son vrai port et son fichier de jeton ; ne l'arrête jamais |
| Un serveur EEM répond sur le port sans être enregistré | s'y rattache |
| Un autre programme occupe le port | essaie les ports suivants jusqu'à +10 et le signale ; tous pris : `lan-no-free-port` |
| Un enregistrement périmé (propriétaire disparu, serveur muet) | l'efface |

Un port est libre quand `127.0.0.1` et `0.0.0.0` peuvent tous deux être ouverts. Le port affiché, partagé, vérifié et
écrit dans l'intention est celui réellement ouvert.

L'enfant tourne avec `--lan --port N --data <data>/lan-server`. Son jeton admin passe par `EEM_ADMIN_TOKEN`, jamais
par la ligne de commande. Quand il est lancé pour le tunnel de l'appli (héberger par le tunnel internet, ou ouvrir le
tunnel depuis la page Serveur), il reçoit aussi `EEM_TUNNEL=cloudflared`, et ne croit qu'alors les en-têtes `cf-*` de cloudflared. Le
serveur le lit une fois : un tunnel ouvert sur un serveur déjà lancé sans lui marche, mais tous ses clients partagent
une clé de limite de débit jusqu'au redémarrage du serveur.

<a id="which-admin-token-does-the-local-server-get"></a>

### Quel jeton admin reçoit le serveur local ?

`admin.token`, dans le dossier EEM de l'utilisateur, créé avec 48 caractères hexadécimaux à la première utilisation.
Un serveur démarré par l'appli en a donc toujours un.

Si ce fichier ne peut pas être écrit, le serveur reçoit un jeton
que seul ce processus connaît, et personne d'autre ne peut le reprendre.

Le jeton local n'est envoyé qu'à `http://127.0.0.1:<port>`. Pour administrer un autre serveur, la page des sessions
demande le jeton propre à ce serveur ou un code d'accès.

Un serveur lancé par le jeu est repris avec le jeton du jeu : le fichier que `hosting.json` nomme `tokenFile`
(`local-server.token`), jamais le `admin.token` de l'appli (`server::pick_token`). Arrêter un tel serveur termine le
processus `eem-server` qui écoute sur son port, après confirmation ; le nom du processus est vérifié d'abord, et sous
Linux l'appli ne sait pas trouver ce processus et le dit.

### Que se passe-t-il quand la clé d'administration change ?

Le serveur crée une nouvelle clé sur `POST /admin/api/admin-key` (propriétaire seulement, une par minute) et réécrit
chaque fichier de clé qui contenait l'ancienne. Chaque `admin::Conn` du processus demande à `admin::key_now` la clé
qu'il envoie : une nouvelle clé atteint d'un coup la page Serveur, la page Sessions et l'actualisation du worker
(`admin::key_replaced`).

Une clé créée ailleurs (une autre console, le jeu) se voit comme un `403 admin-denied` sur un serveur en boucle locale.
Seule cette réponse déclenche une relecture : l'appli relit les fichiers de clé une fois (`admin::local_key_files` : le
`tokenFile` de `hosting.json` pour ce port, puis `admin.token`), réessaie avec une clé différente, et la retient. Quand
aucun fichier n'a de clé plus récente, la clé est marquée périmée et n'est plus envoyée (chaque refus coûte un cran
du délai du serveur, puis un `429` même pour la bonne clé) ; l'appel échoue avec `admin::KEY_STALE` et la page dit quoi
faire. Une nouvelle connexion efface la marque. Les clés de compte et de laissez-passer (`eema_`, `eemp_`) et les
serveurs distants ne sont jamais remplacés par la clé de ce PC.

<a id="firewall"></a>
<a id="why-does-windows-ask-about-the-firewall"></a>

### Pourquoi Windows pose-t-il une question sur le pare-feu ?

Parce que le serveur écoute le réseau. EEM n'ajoute aucune règle de pare-feu et ne demande jamais d'élévation.

- La première fois, Windows affiche sa propre fenêtre, qui nomme `eem-server.exe`.
- Pas de fenêtre : un Annuler précédent a sans doute écrit une règle de blocage.
- L'appli lit la politique du pare-feu avec `reg.exe` (en lecture seule) pour savoir dans quel cas on est.
- Son texte d'aide explique comment autoriser `eem-server` sur les réseaux privés depuis les réglages de Windows.

<a id="internet-tunnel"></a>
<a id="how-does-the-internet-tunnel-work"></a>

### Comment marche le tunnel internet ?

`core/tunnel.rs` fait tourner un tunnel rapide de cloudflared vers le port du serveur local. cloudflared se connecte
vers l'extérieur : personne n'ouvre de port.

1. L'épingle (version, adresse officielle, SHA-256) est lue dans `setup\cloudflared.json` à côté d'`EEM.exe`, sinon,
   dans une copie de développement, dans `installer/bi/setup/cloudflared.json`. Changez ses trois champs ensemble.
2. cloudflared n'est téléchargé que sur un clic explicite, et seulement depuis les hôtes de GitHub.
3. Le SHA-256 est vérifié après le téléchargement et avant chaque démarrage. Une copie qui ne correspond pas ne tourne
   jamais.
4. L'appli lance `cloudflared tunnel --no-autoupdate --url http://127.0.0.1:<port>`.
5. La ligne `trycloudflare.com` de sa sortie donne l'adresse `wss://`. Rien au bout de 45 secondes : échec.

L'extension lit l'épingle dans le même dossier `setup\` ([Extension](extension.fr.md#cloudflared)) : une seule copie
sert aux deux. L'appli n'arrête qu'un tunnel qu'elle a démarré. Un tunnel démarré par le jeu est affiché et laissé
tranquille.

<a id="launching-the-game"></a>
<a id="how-does-the-app-start-the-game"></a>

## Comment l'appli démarre-t-elle le jeu ?

Elle écrit un ordre de lancement, puis démarre Arma par Steam avec `-applaunch 107410 -noLauncher`. Steam garde
l'overlay et les mises à jour du Workshop ; sans Steam, le jeu démarre directement.

L'ordre de lancement est un fichier par profil Arma, `%LOCALAPPDATA%\EEM\intents\<profil>.json` (`default.json` quand
aucun profil n'est nommé).

- Il est écrit de façon atomique et expire au bout de 15 minutes.
- L'addon lit son propre fichier, puis `default.json`, et supprime ce qu'il a ouvert.
- Une mission que la liste blanche de l'addon rejetterait (`fn_intentParse.sqf`) n'est pas écrite.
- C'est le contrat d'AGENTS.md 4.25 : un champ écrit par un côté et lu par l'autre se teste des deux côtés.

Avant d'écrire l'ordre :

- les mods dont les mods choisis ont besoin sont ajoutés parmi ceux installés, et un lancement auquel il en manque un
  est refusé avec son nom et sa page Workshop, sauf si l'utilisateur choisit **Démarrer quand même** (`core/deps.rs`,
  plus bas) ;
- un ordre d'hébergement doit nommer un serveur qui répond sur son port local (`intent::server_up`). Un vieux réglage a
  déjà donné au jeu `ws://127.0.0.1:8091` sans rien derrière.

Si Arma tourne déjà et que cette appli l'a lancé avec la même valeur `-mod=` (`last-launch.json` dans le dossier de
données), l'ordre est écrit et rien n'est lancé : l'Eden ouvert le prend en moins de 5 s (`fn_intentPoll.sqf`). Un Arma
lancé à la main, ou avec d'autres mods, n'est pas deviné ; l'utilisateur est invité à le fermer.

Pendant que le jeu démarre, Jouer montre les étapes du lancement sous son bouton (`core/progress.rs`). Chacune vient
d'un signal que ce PC a, jamais d'une minuterie :

| Étape | Faite quand |
|---|---|
| Arma est lancé | le processus du jeu est vu (vérifié toutes les 4,5 s) |
| Le jeu a lu l'ordre de lancement | le fichier d'ordre a disparu : l'extension le supprime en le lisant |
| Vous êtes dans la session | le serveur de ce PC liste le joueur connecté dans la session que l'ordre nomme |

La dernière étape est montrée comme invisible d'ici quand la session est sur un autre serveur, et jouer seul n'a que
les deux premières. Une étape qui traîne (90 s pour Arma, 3 minutes pour l'ordre) ajoute une ligne qui dit où
regarder.

Le choix Publique ou Privée du formulaire d'hébergement est gardé avec les autres choix de Jouer
(`play.visibility` dans `app-native.json`, publique par défaut comme dans le jeu) et écrit dans l'ordre comme
`visibility`, le champ que lit l'addon (`fn_intentParse.sqf`). Le choix du jeu reste dans son profil
(`EEM_hostVisibility`) : l'appli n'y écrit pas.

Les options de jeu en plus viennent d'une liste fermée de `core/launch.rs`. Tout le reste, `-useBE` et `-beservice`
compris, est retiré et signalé.

La copie d'EEM placée en tête de `-mod=` vient de `game::choose_eem` : `find_copies` liste chaque copie une fois (l'objet
Workshop de chaque bibliothèque Steam et derrière les liens `!Workshop`, le `@EEM` de chaque dossier Arma trouvé, et la
copie où se trouve l'exe, à sa racine ou sous `bin\`), puis `pick_copy` prend le `versionStr` le plus haut lu dans chaque
`eem.pbo` (jamais la date des dossiers ; une version illisible passe en dernier, une égalité va à la copie du Workshop,
une copie sans `EEM_x64.dll` ne gagne que si aucune n'en a). Le réglage `eemCopy: "local"` prend une copie locale à la
place : `eemLocal` (un dossier, choisi depuis Jouer quand il y en a deux) tant qu'il existe, sinon la locale la plus
récente. `EemNote` porte ce qu'il faut dire : une copie plus récente trouvée, une version illisible à côté d'une lisible,
un dossier choisi disparu, aucune copie locale. Jouer l'affiche à côté du bouton dès qu'il y a un choix, et
`start_arma` le met dans le message de lancement et le journal de l'appli, d'après son propre examen au moment du
lancement. Les autres copies n'arrivent jamais sur la ligne : `mods::mod_arg`, `add_required` et `add_dependencies`
sautent tout dossier qui contient `eem.pbo` (`launch::tests::the_launch_line_carries_the_chosen_copy_only`).

??? info "Champs de l'ordre de lancement"
    | Champ | Quand |
    |---|---|
    | `v` (1), `role`, `name`, `color`, `autoEden`, `world`, `instance` (`main` ou `second`), `lang`, `createdAt`, `expiresAt` | toujours |
    | `serverUrl`, puis `sessionId` et `code` s'ils sont renseignés | hôte et invité |
    | `edenOnly: true` | solo |
    | `title`, `visibility`, `maxPlayers` | hôte |
    | `mission`, `missionProfile` | hôte ou solo, quand la liste blanche de l'addon les accepte |
    | `ticket` | s'il est renseigné |
    | `allowInit`, `enforceMods`, `requiredMods` (`[{name, workshopId}]`, les noms et ids que garde la liste blanche de l'addon) | hôte |
    | `creatorToken`, `seat` (`{clientId, resumeToken}`) | invité, seulement vers la session que l'appli a importée avec une place d'hôte gardée pour elle (même `sessionId`) |
    | `invite` | invité, quand l'invitation collée contient une invitation de liste (`eeml_` et 64 hex, trouvée par `access::invite_in`) ; le jeu l'envoie dans son `session.join` |

    L'ordre des champs fait partie du contrat : un test le fige octet par octet face à l'écrivain Node.
    `launch-intents.log` garde chaque champ sauf `code`, `ticket`, `seat`, `invite` et tout jeton.

Avant toute écriture, la ligne de commande entière est mesurée comme Windows la verra (`launch::command_line_len`, avec les guillemets de std, forme Steam `-applaunch` comprise). Au-delà de 32766 caractères, environ 430 mods Workshop, le lancement est refusé avec le compte (`app.launch.tooLong`) : `CreateProcess` échouerait ou couperait la liste `-mod=`.

??? info "Options de jeu autorisées"
    `-noSplash`, `-skipIntro`, `-noPause`, `-noPauseAudio`, `-window`, `-showScriptErrors`, `-noLogs`, `-editor`,
    `-enableHT`, `-hugePages`. Arma charge du code par `-mod=`, `-init=`, `-par=` et `-config=` : d'où la liste
    fermée.

<a id="mods-terrains-and-missions"></a>
<a id="how-does-the-app-find-mods-terrains-and-missions"></a>

## Comment l'appli trouve-t-elle mods, terrains et missions ?

Elle lit toutes les sources qu'utilise Arma. Une vue choisit un mod par sa clé et une mission par son identifiant,
jamais par chemin.

| Quoi | Où elle lit |
|---|---|
| Mods | les dossiers `@` du dossier du jeu, les liens `!Workshop`, chaque bibliothèque Steam, les fichiers du launcher d'Arma 3 |
| Préréglages | les préréglages du launcher d'Arma 3, lus et écrits (`core/preset.rs`) |
| Terrains | les officiels, les dossiers des DLC Creator, les dossiers `@`, puis chaque mod découvert : une ligne par monde, avec la clé du mod qui le fournit |
| Missions | `missions`, `mpmissions` et le `MPMissions` du jeu, `.pbo` compris (`core/missions.rs`) ; le terrain vient du suffixe du dossier |
| Compatibilité | l'index des addons (`core/compat.rs`) ; liens `https` seulement, le lien Steam sur `steamcommunity.com` ou `github.com`, les liens vers la source sur `github.com` seulement |

<a id="what-does-a-mods-details-panel-read"></a>

### Que lit le panneau de détail d'un mod ?

`core/moddetail.rs` lit :

- `mod.cpp` et `meta.cpp` ;
- les en-têtes et configs racines des PBO, binarisées ou texte (`core/pbo.rs`) ;
- les fichiers `.bisign` et le dossier des clés ;
- le `appworkshop_107410.acf` de Steam, pour l'état de mise à jour.

**Nécessite** vient de `core/deps.rs`. La source est le `CfgPatches` de chaque config de chaque PBO, racine et
sous-dossiers, car Arma lit un `config.bin` ou `config.cpp` à toute profondeur :

- un patch requis par un mod et déclaré par un mod installé donne ce mod ;
- un patch requis que personne ici ne déclare est nommé par une petite table de préfixes (`cba_` est CBA_A3,
  `cup_terrains_` et `castructures` sont CUP Terrains - Core...), sinon montré par son nom de patch avec une recherche
  Workshop ;
- les patchs du jeu (`A3_*`, dossiers des Creator DLC) ne « manquent » jamais ;
- une classe de `CfgPatches` avec `skipWhenMissingDependencies` ne compte pas, puisque Arma la saute.

Limites : une config compressée n'est pas lue, et la table de préfixes ne connaît que les packs courants.

L'image est le `.paa` ou le `.png` que nomme `mod.cpp`, décodé par `core/paa.rs` : DXT1 et DXT5 (LZO compris), et
les formats 16 bits ARGB1555, ARGB4444 et AI88 (LZSS compris). L'aperçu propre à Steam n'est pas dans le dossier du
mod, il n'est donc pas utilisé.

<a id="sessions"></a>
<a id="how-does-the-sessions-page-talk-to-a-server"></a>

## Comment la page des sessions parle-t-elle à un serveur ?

Par l'API admin du serveur, la même que la console web de `console/` (`core/admin.rs`, dessinée par
`ui/admin_view.rs`).

- Elle se connecte avec `x-eem-admin`, ou un code d'accès dans `x-eem-code`. Avec un code, la place que l'appli a
  réservée dans cette session à son import l'accompagne (`x-eem-client`, `x-eem-token` ; `Auth::Member`, exports
  compris) : depuis une autre machine, une session verrouillée ou sur liste ne se lit qu'avec une place, et le code seul
  reçoit 403 `session-locked`, `not-listed` ou `server-locked`, dit comme tel (`access::read_err_key`).
- Elle lit les branches, les commits, l'activité et les membres.
- Elle fusionne avec des choix par entité ou par type.
- Une restauration qui réduirait la scène demande une confirmation explicite.

Chaque vue garde une seule requête en cours. Une actualisation demandée entre-temps passe après, et une action
n'apparaît comme faite que quand le serveur la confirme (AGENTS.md 4.23).

La liste des sessions se rafraîchit toute seule toutes les 5 s tant qu'elle est affichée. Chaque ligne porte l'hôte, la
visibilité, les joueurs, le terrain, l'âge et les mods requis de la session comparés à ce PC. **Rejoindre** envoie
l'adresse ws du serveur et le code comme une invitation au chemin de jonction de la page Jouer.

Les **Copies** (dans **Versions**) sont de simples téléchargements écrits là où l'utilisateur choisit :

| Copie | Route |
|---|---|
| Mission (.sqm) | `GET /admin/api/export?sessionId=&format=sqm` |
| Historique (page) | `GET /v1/session/<id>/export?format=html` (jeton admin) |
| Sauvegarde (.json) | `GET /v1/session/<id>/export?format=json` (jeton admin ; `POST /v1/session/import` la reprend) |

Importer une session (`core/session_file.rs`, `ui/admin_view.rs`) lit d'abord le fichier sur place (genre, taille, mods), puis demande la lecture du serveur (`POST /v1/session/import/inspect`) pour l'aperçu quand `/v1/health` annonce `sessionImport`. L'envoi va à `POST /v1/session/import`, la route ouverte à tous, avec le jeton admin quand l'appli l'a (le jeton seul peut garder l'identifiant du fichier). Une nouvelle session part avec un `clientId` neuf et le nom du joueur : le serveur garde la place d'hôte pour cet id et répond son `resumeToken`, que l'appli passe au jeu dans l'ordre de jonction suivant (`seat`, avec le `creatorToken`). Remplacer envoie `replace: true` et l'identifiant, avec le jeton admin ou cette place gardée ; le `previous` de la réponse nomme le dossier de corbeille. Quand le fichier est sur un autre terrain, le bouton de confirmation le nomme et le corps ajoute `changeWorld: true` ; il reste désactivé quand `/v1/health` n'annonce pas `importWorld`. Les places ne sont gardées qu'en mémoire : après un redémarrage de l'appli, Rejoindre cette session est une jonction simple. Un serveur plus ancien sans `sessionImport` reçoit `POST /admin/api/import` (jeton admin seul, jamais de remplacement). Chaque code d'erreur des routes d'import a sa phrase (`import_err_text`).

Le partage des scripts et les mods requis d'un hôte ne sont pas dans le `session.create` du jeu. L'appli les envoie avec
`POST /admin/api/session/settings` dès que la nouvelle session apparaît dans `hosting.json` et sur le serveur (dix
minutes au plus).

Le jeton de créateur que renvoie
`POST /v1/session` est jeté dès la lecture. Les réponses contre lesquelles elle est testée sont dans
`tests/fixtures/console_api.json`.

### Qu'appellent les blocs de console des pages Serveur et Sessions ?

`core/console.rs` lit les réponses et construit les corps ; `ui/srv_admin.rs` dessine les blocs de la page Serveur avec
le `Conn` du serveur local (transmis par le worker, `Msg::LocalConn`). Chaque bloc montre la réponse du serveur, jamais
ce qui a été tapé.

| Bloc | Route |
|---|---|
| Qui est la clé | `GET /admin/api/me` (un 404 : un serveur plus ancien, les blocs restent cachés) |
| Limites | `GET`, puis `POST /admin/api/server/settings` avec les seules clés changées |
| Réinitialiser les réglages du serveur | `POST /admin/api/server/reset` `{confirm:true}` (propriétaire) |
| Nouvelle clé d'administration | `POST /admin/api/admin-key` `{confirm:true}` (propriétaire) |
| Personnes qui peuvent administrer | `GET`, `POST /admin/api/accounts` (create, disable, enable, role, reissue, delete ; propriétaire) |
| Renommer une session | `POST /admin/api/session/settings` `{sessionId, settings:{title}}` |
| La marque d'un membre, Oublier | `GET /admin/api/people?sessionId=`, `POST /admin/api/people` `{action:"forget"}` (clé d'administration) |
| Qui entre (serveur) | `GET /admin/api/server/allow` ; les interrupteurs par `POST /admin/api/server/settings` `{locked}` ou `{allowList}` ; `POST /admin/api/server/allow` `{action: add, remove, invite, revoke, personId}` (admin) |
| Qui entre (une session) | `GET`, `POST /admin/api/session/allow?sessionId=` ; les interrupteurs par `POST /admin/api/session/settings` |
| Personnes à ajouter | `GET /admin/api/people` (clé d'administration), celles dont le jeu a prouvé l'identité |

Un lien d'invitation est `<base>/admin/#invite=<code>` : l'adresse du tunnel quand il y en a un, sinon la première
adresse réseau de ce PC, jamais `127.0.0.1` sauf s'il n'y a rien d'autre (la page dit laquelle). **Gérer dans la
console** ouvre `<serveur>/admin/#sessions/<id>/members` sans clé dans l'adresse. Une nouvelle clé et une invitation ne
vivent que dans leurs propres champs (`console::Secret` les cache à `Debug`), jamais dans une note, un message, le
journal ou les réglages ; le test de rapport `console_keys_and_links_never_reach_a_report` prouve que le rapport les
efface quand même. `app-native/tests/console_real.rs` passe tout cela contre le vrai serveur.

Les blocs du verrou et de la liste ne s'affichent que si le serveur annonce les fonctions `lock` et `allowList`
(`access::supported`). `core/access.rs` lit les réponses et construit les corps ; `ui/access_view.rs` est le seul bloc que
les deux pages dessinent, avec les questions qui disent qui entre toujours, et celle de plus avant d'activer une liste
vide. Ce qu'un rôle se voit proposer vient de `/admin/api/me` (`access::offers`) : propriétaire et admin tout ; un
modérateur active un interrupteur, retire des gens et retire les invitations, rien de plus (le serveur répond 403
`not-allowed`, dit par `app.access.err.notAllowed`) ; l'hôte d'une session ouvre et ferme sa propre session, par
invitation seulement. Une invitation de liste vit dans `allow_invite` (montrée une fois, un `Secret`), jamais dans une
note, le journal ou les réglages. Chaque code de refus a ses mots (`access::err_key`, `list_err_key`,
`create_err_key`) : `not-listed`, `server-locked`, `session-locked`, `allow-full`, `not-verified`, `unknown-client`,
`unknown-person`, `people-full`, `rate-limited`.

Avant le lancement d'Arma, rejoindre lit les drapeaux de `POST /v1/join` (`locked`, `allowList`, `serverLocked`,
`serverAllowList`) et demande d'abord quand ils refuseraient le joueur (`access::join_warning`) :
**Rejoindre quand même** continue, car seul le serveur connaît la place d'un membre. Une place réservée par l'appli saute la question
et part avec la vérification (`clientId`, `resumeToken`), comme une invitation de liste collée avec l'adresse : une
session fermée répond son `code` vide à tout autre, et l'appli garde le code qu'on lui a donné.
La marque de la liste vient des champs `locked` et `allowList` des lignes (vue d'ensemble, sinon lobby), ou de la liste
propre à la session une fois chargée. `console_real.rs` vérifie contre le vrai serveur qu'un inconnu venu
d'une autre machine (par les en-têtes du tunnel) est refusé par chaque interrupteur avec le code dont l'appli a les
mots, qu'une invitation s'affiche une fois et fait entrer une personne une fois, qu'Ajouter n'est pas proposé à un
modérateur, et que le code d'une session verrouillée ne se lit qu'avec la place de l'appli.

<a id="problem-report"></a>
<a id="what-goes-in-the-problem-report"></a>

## Que contient le rapport de problème ?

Ce que `core/report.rs` planifie avant toute écriture : ce que contiendra le zip, ce qu'il ne contient jamais, la
taille de chaque fichier. Le travail est fait par `eem_common::report`, avec les règles de l'extension (schéma dans
[Diagnostic](diagnostics.fr.md)). La liste montrée avant **Créer le rapport** est `eem_common::report::plan`, qui parcourt les
mêmes entrées que la construction, jusqu'aux fichiers que le rapport écrit lui-même (`README.txt`, `REDACTION.txt`,
`manifest.json`) : les deux ne peuvent pas diverger, un test construit un vrai rapport dans un dossier temporaire et
compare les lignes aux entrées du zip.

- Il contient le journal de l'appli, `eem-app.log` dans le dossier de données (`core/applog.rs` : démarrages,
  lancements, erreurs montrées à l'utilisateur ; 1 Mo, puis `eem-app.log.1`), sous `logs/app.log`. Le
  `eem-launcher.log` du lanceur 0.6, s'il est encore là, y va sous `logs/launcher-0.6.log`.
- Le `tz` du manifeste est le décalage horaire de ce PC (`sys::utc_offset_min`).
- Il s'ouvre depuis l'Aide et depuis le lien sous chaque erreur.
- Les fichiers de jeton et `admin-remote.json` ne sont jamais candidats.
- Rien n'est envoyé en ligne, et Arma n'a pas besoin de tourner.

`eem-common` (à la racine du dépôt) compile une seconde fois les `json.rs` et `crypto.rs` du serveur pour l'appli.
Les deux côtés lisent le JSON et calculent les SHA-256 avec le même code.

<a id="updates"></a>
<a id="how-does-the-app-check-for-updates"></a>

## Comment l'appli cherche-t-elle une mise à jour ?

Seulement quand l'utilisateur clique sur **Rechercher une mise à jour** dans **Aide**. `core/update.rs` envoie une
requête à `api.github.com` pour la dernière version, puis décide ce qu'il peut faire.

| Ce PC a | L'appli |
|---|---|
| une copie du Workshop, plus ancienne | dit que Steam la met à jour ; n'y touche jamais |
| un dossier `@EEM` local, plus ancien, sous Windows | propose **Mettre à jour le mod**, si les conditions ci-dessous sont remplies |
| seulement une appli plus ancienne | ouvre la page de la version : l'installeur y est |
| rien de plus récent | le dit |

**Mettre à jour le mod** n'est proposé que si la version contient `EEM-<v>.zip` et un SHA-256 pour lui, pris, du
meilleur au moins bon :

1. l'empreinte `sha256:` que GitHub donne lui-même pour le fichier ;
2. `EEM-<v>.zip.sha256` ;
3. `SHA256SUMS`, une ligne `<hex>  <nom>` ou `<hex> *<nom>` par fichier.

Les outils de publication écrivent et vérifient ces fichiers : [Publication](release.fr.md#which-hash-does-the-apps-update-need).

<a id="what-does-the-mod-update-verify-before-it-replaces-anything"></a>

### Que vérifie la mise à jour du mod avant de remplacer quoi que ce soit ?

L'empreinte, le zip et la version, puis elle échange les dossiers pour qu'un `@EEM` complet soit toujours en place.

- Le zip doit correspondre au SHA-256, sinon il est supprimé et rien ne change.
- Chaque entrée est vérifiée (CRC, tailles, nombre, et les règles de nom de `eem_common::names` : pas de `..`, pas de
  chemin absolu, pas de nom de périphérique Windows comme `NUL`, pas de point ni d'espace final, pas deux noms qui sont
  un seul fichier une fois la casse ignorée) avant d'écrire un seul fichier.
- Le nouvel `@EEM` doit contenir `eem.pbo` sous `addons`, de la version annoncée : une version illisible est refusée
  aussi.
- Arma doit être fermé, et la question est reposée juste avant l'échange. L'ancien dossier est mis de côté et revient si le nouveau ne peut pas prendre sa place.
- Les téléchargements ne viennent que de `github.com` et des serveurs de fichiers de GitHub, 256 Mo au plus.

<a id="what-does-the-updater-never-do"></a>

### Que ne fait jamais la mise à jour ?

- Elle ne vérifie jamais d'elle-même, ni au démarrage ni à intervalles.
- Elle ne lance jamais un fichier téléchargé, et ne remplace jamais `EEM.exe` lui-même.
- Elle ne met jamais à jour une copie du Workshop, ni un dossier depuis lequel l'appli tourne.
- Elle n'installe jamais une version qui ne publie pas de SHA-256 pour le zip. L'empreinte prouve que le fichier est
  arrivé entier et que c'est celui publié avec la version, pas qui l'a publié.
- Hors Windows, elle ouvre seulement la page de la version.

<a id="language-look-and-layout"></a>
<a id="where-do-labels-colours-fonts-and-layout-come-from"></a>

## D'où viennent libellés, couleurs, polices et disposition ?

De fichiers générés et de constantes. Ne modifiez pas `src/gen/` à la main.

| Quoi | Source |
|---|---|
| Libellés | `i18n/strings.json`, par `app-native/src/gen/i18n.rs` (`node tools/gen_i18n.cjs`) ; une clé absente retombe sur l'anglais |
| Couleurs | `theme/tokens.json`, par `app-native/src/gen/theme.rs` (`node tools/gen_theme.cjs`) |
| Seuils de disposition | constantes de `src/ui/layout.rs` ; leur tableau, la carte de navigation et les règles du test de disposition sont dans `app-native/README.md` |
| Fenêtre minimale | 720 par 600 |
| Guides hors ligne | `app-native/src/gen/docs.rs`, écrit par `node tools/gen_app_docs.cjs` ([plus bas](#embedded-guides)) |
| Icône Windows | `build.rs` intègre `assets/icon/eem.ico` |
| Polices | lues sur le système, jamais fournies : Segoe UI sous Windows, Noto Sans puis DejaVu Sans sous Linux ; sans aucune, la police intégrée d'egui (`src/ui/style.rs`) |

`src/core/markdown.rs` lit le sous-ensemble de Markdown qu'utilisent les guides, et un test les analyse tous.

<a id="embedded-guides"></a>
<a id="how-do-the-sites-guides-get-into-the-app"></a>

### Comment les guides du site arrivent-ils dans l'appli ?

`node tools/gen_app_docs.cjs` écrit `app-native/src/gen/docs.rs` depuis le `nav` de `mkdocs.yml`. La page **Docs**
montre alors les pages `docs/user` du site elles-mêmes, compilées avec `include_str!`.

- Pages, ordre et titres de section suivent le nav du site ; les titres français viennent de ses `nav_translations`.
- Une page sans `.fr.md` montre le texte anglais en français. Une page absente du nav n'est pas intégrée.
- `--check` échoue quand le fichier est périmé ; `tools\check.bat` le lance. Relancez le générateur après un changement du nav.

<a id="why-do-chinese-japanese-or-korean-show-boxes"></a>

### Pourquoi le chinois, le japonais ou le coréen s'affichent-ils en carrés ?

Aucune police CJK du système n'a été trouvée. L'appli n'en fournit aucune : elle en charge une sur un fil après la
première image, et écrit une ligne de journal quand il n'y en a pas.

| Écriture | Polices essayées, dans l'ordre |
|---|---|
| Japonais | `YuGothM.ttc`, `meiryo.ttc`, `msgothic.ttc`, `NotoSansCJK-Regular.ttc` |
| Coréen | `malgun.ttf`, `NotoSansCJK-Regular.ttc` |
| Chinois (simplifié) | `msyh.ttc`, `simsun.ttc`, `NotoSansCJK-Regular.ttc` |

<a id="linux"></a>
<a id="what-does-the-app-do-differently-on-linux"></a>

## Que fait l'appli autrement sous Linux ?

Elle héberge et gère un serveur, mais ne lance pas encore Arma : **Jouer** affiche `app.play.noArmaPlatform` et son
lancement est bloqué (`platform_arma`, `src/ui/model.rs`). Le tunnel internet est réservé à Windows.

| Fonction | Linux |
|---|---|
| Dossiers Steam | `~/.steam/steam`, `~/.local/share/Steam`, Flatpak (`~/.var/app/com.valvesoftware.Steam/...`), Snap |
| Lancer Arma (code gardé pour plus tard) | seulement par Steam (`steam -applaunch 107410 ...`, l'export Flatpak, ou `steam.sh`), jamais l'exe |
| Chemins `-mod=` hors du dossier du jeu | écrits `Z:\home\...` (Proton relie Z: à `/`) |
| « Arma est lancé » | un processus dont la ligne de commande nomme `arma3_x64.exe` (Wine et l'enveloppe de Proton) |
| Tunnel internet | indisponible : l'épingle de cloudflared désigne la version Windows |
| Boîtes de dialogue de fichiers | zenity, sinon kdialog ; sans l'un ni l'autre, la boîte agit comme une annulation |
| Vérification du pare-feu | aucune |
| Polices | Noto Sans, sinon DejaVu Sans ; sans l'une ni l'autre, la police intégrée d'egui. Le test de disposition mesure cette police, puis la même plus large que DejaVu Sans Bold : la disposition tient avec chacune |
| Instance unique | le même fichier de port local que sous Windows |

<a id="where-does-the-linux-app-keep-its-files"></a>

### Où l'appli Linux range-t-elle ses fichiers ?

| Quoi | Chemin Linux |
|---|---|
| Réglages, liste des mods, journaux (`<data>`) | `$XDG_DATA_HOME/EEM/data` (`~/.local/share/EEM/data`) ; `EEM_DATA` l'emporte |
| `hosting.json`, rapports de problème | `~/.local/share/EEM` |
| `admin.token`, `app-native.instance` | `$XDG_CONFIG_HOME/eem` (`~/.config/eem`) ; `EEM_HOME` l'emporte |
| Ordres de lancement, fichiers RPT du jeu | le préfixe Proton (ci-dessous) |

<a id="why-does-the-launch-order-go-into-the-proton-prefix"></a>

### Pourquoi l'ordre de lancement va-t-il dans le préfixe Proton ?

L'extension est une DLL Windows qui tourne dans Proton : elle lit donc le `%LOCALAPPDATA%` du préfixe,
`<bibliothèque Steam>/steamapps/compatdata/107410/pfx/drive_c/users/steamuser/AppData/Local`.

- L'appli y écrit `EEM/intents/<profil>.json` (`paths::game_local_app_data`, `game::proton_local_app_data`). La bibliothèque qui contient Arma passe en premier.
- Tant que Proton n'a pas créé le préfixe (Arma jamais lancé depuis Steam), un lancement est refusé avec « start Arma 3 once from Steam first ».

<a id="why-is-hostingjson-not-shared-with-the-game-on-linux"></a>

### Pourquoi `hosting.json` n'est-il pas partagé avec le jeu sous Linux ?

Parce que l'extension jugerait le serveur de l'appli mort. Elle efface un propriétaire dont le pid est mort, et
depuis Wine elle ne voit pas un pid Linux. Le `tokenFile` du fichier serait aussi un chemin Linux pour une DLL Windows.

Le jeu ne voit donc pas l'appli comme propriétaire. Son `server.start` trouve un EEM qui répond sur le port et s'y
rattache comme `other`, sans le fichier de jeton de l'appli.

<a id="how-is-the-linux-app-built"></a>

### Comment l'appli Linux est-elle construite ?

`node tools/linux_app.cjs build`, dans Docker sur `rust:1.96-bullseye` (Debian 11, glibc 2.31) : elle tourne donc sur
toute distribution plus récente.

- `tools/build_rust.cjs` l'appelle et affiche « NOT BUILT » quand Docker ne tourne pas ; `--skip-linux-app` la laisse de côté.
- La CI la construit aussi : `.github/workflows/linux.yml`.
- Elle est livrée en `eem-app-<version>-linux-x64.tar.gz` : appli, serveur, ligne de commande, `install-app.sh`.
- Aucune crate ajoutée. Le binaire charge OpenGL, X11 ou Wayland et libxkbcommon au lancement.

<a id="dependencies"></a>
<a id="which-crates-does-the-app-use"></a>

## Quelles crates l'appli utilise-t-elle ?

Une liste courte, parce que chaque crate finit dans le téléchargement de chaque joueur. `node security/deps.mjs` fait
échouer la barrière de sécurité sur toute autre crate (règle 3 d'AGENTS.md).

| Crate | Pourquoi |
|---|---|
| `eframe` (egui, glow, winit, accesskit) | la fenêtre et l'interface, avec la prise en charge des lecteurs d'écran, sans webview |
| `miniz_oxide` | deflate pour le zip du rapport, inflate pour le logo PNG |
| `windows-sys` (Windows seulement) | jobs, WinHTTP, registre, boîtes de dialogue de fichiers, vérification des processus, presse-papiers et fuseau horaire |
| `eem-common` (dans ce dépôt) | JSON, SHA-256 et rapport de problème, partagés avec le code du serveur |
| `egui_kittest`, `image` (tests seulement) | rendu hors écran et sortie PNG pour les captures |

### Comment marche le copier-coller sans le presse-papiers d'eframe ?

eframe est compilé sans sa fonction `clipboard` (elle tirerait d'autres crates). `ui/clip.rs` se branche sur
`App::raw_input_hook` et `App::output_hook` : les copies vont au presse-papiers du système (`core/clip.rs` : Win32 sous
Windows ; `wl-copy`, `xclip` ou `xsel` sous Linux), et Ctrl+V le lit. Sur un PC Linux sans aucun de ces outils, le
texte n'est copié que dans l'appli.

### Que fait « Importer un addon » ?

`core/addon_import.rs` copie un dossier local, ou le dossier de mod trouvé dans un zip, dans `EEM_HOME\addons`, après
avoir vérifié qu'un PBO de son `addons` déclare `CfgEEMCompat` et qu'aucun nom du zip ne sort de son dossier. Les addons
importés sont listés comme non officiels et jamais mis sur la ligne `-mod=` par l'import. Télécharger un addon depuis
une URL n'est pas prévu.

Le dossier est un contrat avec le panneau Eden, qui ajoute les addons de la même façon :

| Quoi | Règle |
|---|---|
| Où | `EEM_HOME\addons\@<Nom>` (`EEM_HOME` vaut `%LOCALAPPDATA%\EEM` par défaut). Le jeu utilise toujours `%LOCALAPPDATA%\EEM\addons` : quand `EEM_HOME` déplace le dossier de l'appli, les deux sont listés (`addon_import::addon_roots`). Chaque dossier directement dedans est listé, quel que soit qui l'y a mis ; les noms qui commencent par `.` (`.zips`, `.import-<hex>`), les liens et les jonctions sont ignorés |
| Nom | `@` et le nom du dossier source (ou du dossier de mod du zip), lettres, chiffres, `_ - .` gardés, le reste `_`, 60 caractères au plus, `@addon` quand il ne reste rien |
| Un addon EEM | `addons\*.pbo` avec un PBO dont la config racine (`config.cpp` ou `config.bin`, non compressée) déclare `CfgEEMCompat` ; un dossier qui contient `eem.pbo` est EEM lui-même et refusé |
| Manifeste | `addon.json` à la racine, facultatif : `name` (80), `version` (20), `id` (40), `authors` (8 x 60), `target` (80), `workshopId` (chiffres), `url` ou `steamUrl` (steamcommunity.com, github.com), `source`, `modSource` (github.com), `role` (`editor`, `content`), `tier` (1-3), `status`, `notes` (`{ en, fr }`), `minEem`, `carriesCode`. Sans lui : `name` et `publishedid` de `meta.cpp`, sinon le nom du dossier |
| Limites | un dossier : 20 000 fichiers, 2 Go ; un zip : 512 Mo, 20 000 entrées, 1 Go décompressé ; les liens dans un dossier sont ignorés |
| Refus | `ImportErr::code()` donne les mots du jeu : `not-found`, `not-addon`, `is-eem`, `too-large`, `bad-zip` (illisible), `unsafe-name` (un nom de zip avec `..`, `\`, `:`, un `/` en tête, un nom de périphérique Windows comme `NUL`, un point ou un espace final, ou deux noms qui sont un seul fichier une fois la casse ignorée : `eem_common::names`, partagé avec la mise à jour et vérifié contre `tests/fixtures/entry_names.json`), `exists` (ce `@Nom` est déjà là), `link` (l'élément ou son `addons\` est un lien ou une jonction), `io` ; le journal de l'appli porte le code, la page Mods la phrase (clés `app.addons.err.*`). Le `bad-name` du jeu ne s'applique jamais à un import, dont les noms sont réécrits. Un dépôt qui n'est ni un dossier, ni un zip, ni un preset : `kind` |
| Activé ou non | la ligne du mod de l'addon dans la liste de mods de l'appli (`launcher-mods.json` dans le dossier de données), comme tout mod : jamais activé par l'import |

`ui/mod.rs` `route_drops` trie les fichiers déposés sur la fenêtre (dossiers et zips importés, le premier preset ouvert
pour relecture, le reste refusé avec sa raison) ; la page Mods liste le résultat de chacun.

<a id="source-map"></a>
<a id="where-is-each-part-in-the-source"></a>

## Où est chaque partie dans les sources ?

Les chemins partent de `app-native/`.

| Chemin | Rôle |
|---|---|
| `src/main.rs` | point d'entrée, passage vers le serveur, instance unique, fenêtre |
| `src/core/server.rs`, `hosting.rs`, `tunnel.rs`, `net.rs` | le serveur local, `hosting.json`, cloudflared, HTTP et ports |
| `src/core/session_file.rs` | Exporter / Importer une session : lire l'archive d'historique du serveur, les avertissements avant un import, la requête et sa réponse |
| `src/core/intent.rs`, `launch.rs`, `game.rs`, `progress.rs` | l'ordre de lancement, la ligne de commande, trouver et démarrer Arma, les étapes du lancement |
| `src/core/mods.rs`, `moddetail.rs`, `preset.rs`, `pbo.rs`, `paa.rs`, `deps.rs` | les mods, les préréglages, ce qu'ils contiennent et ce dont ils ont besoin |
| `src/core/addon_import.rs`, `applog.rs`, `clip.rs` | les addons importés, le journal de l'appli, le presse-papiers |
| `src/core/missions.rs`, `compat.rs`, `docs.rs`, `markdown.rs` | missions, compatibilité, guides intégrés |
| `src/core/admin.rs`, `report.rs`, `settings.rs`, `paths.rs`, `update.rs` | API admin, rapport de problème, réglages, emplacement des fichiers, recherche de mise à jour |
| `src/core/access.rs`, `src/ui/access_view.rs` | qui entre : le verrou et les listes du serveur et d'une session, la question avant de rejoindre |
| `src/ui/` | les pages, la disposition et le fil de travail (`jobs.rs`) |
| `app-native/tests/layout.rs`, `app-native/tests/shots.rs`, `app-native/tests/lan_real.rs` | grille de disposition, captures, un vrai serveur démarré puis arrêté |

<a id="the-old-app-while-it-still-ships"></a>
<a id="the-old-app-06"></a>
<a id="what-is-the-old-app-06-in-launcher-and-app"></a>
<a id="what-happened-to-the-old-app-06"></a>

## Qu'est devenue l'ancienne appli (0.6) ?

Elle a été retirée du dépôt en 0.7.0, une fois remplacée par l'appli native. C'était un service Node avec une interface
web dans une fenêtre Tauri (`launcher/` et `app/`), et il lui fallait WebView2. Son historique reste dans git.

Ses tests sont partis avec elle. Ce que fait l'appli native est testé par `cargo test` dans `app-native` ; les défenses
web de l'ancien service (Host, Origin, jeton CSRF) n'ont pas d'équivalent, car l'appli native ne sert rien.
