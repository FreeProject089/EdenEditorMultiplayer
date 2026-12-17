# Sécurité

!!! abstract "En bref"
    Quiconque atteint le port du serveur peut lui parler, et une mission peut porter du code exécuté chez chaque
    membre. Le serveur décide, la synchro du code est coupée en session publique, et une barrière de CI testée
    bloque secrets et constats graves.

<a id="the-threat-model"></a>
<a id="who-can-reach-what"></a>

## Qui peut atteindre quoi ?

Quiconque atteint le port du serveur. Le PC du joueur n'expose rien au réseau.

```mermaid
flowchart LR
  subgraph PC["PC du joueur"]
    E["Eden et addon"] --> X["Extension"]
    X --> MF[("Dossier de mission lié")]
    APP["Appli EEM"]
  end
  X -- "ws ou wss" --> SRV["Serveur EEM"]
  APP -- "API admin" --> SRV
  T["Tunnel cloudflared"] --> SRV
  P["Proxy inverse, TLS"] --> SRV
  NET(("Quiconque atteint le port")) --> T
  NET --> P
  NET --> SRV
```

| Composant | Où il tourne | Ce qu'il expose |
|---|---|---|
| Addon et extension | l'Arma du joueur | parle à un seul serveur EEM ; n'écrit des fichiers que dans le dossier de mission qu'elle a lié |
| Serveur | le PC de l'hôte, un PC du réseau local ou un VPS | HTTP et WebSocket sur un seul port, 8090 par défaut |
| Appli EEM | le PC du joueur | rien : elle n'écoute aucun port, sauf un port de boucle locale qui sert seulement à ramener sa fenêtre au premier plan |

L'ancienne appli Node servait son interface sur `127.0.0.1:8181` et devait la défendre contre tous les sites que
visitait le joueur. Elle a été retirée en 0.7.0, avec les constats S18 et S19 qui la concernaient
([L'appli EEM](app.fr.md#the-old-app-while-it-still-ships)).

<a id="the-server-decides"></a>
<a id="what-stops-a-client-from-cheating"></a>

### Qu'est-ce qui empêche un client de tricher ?

Le serveur. Un client ne fait que proposer une op ; l'identité vient de la connexion, jamais du corps du message
([Protocole](protocol.fr.md)).

- Chaque op est vérifiée contre une liste blanche de champs, avec des plafonds de taille et d'imbrication.
- Chaque socket a un débit limité.
- Restaurer et fusionner dans `main` demandent l'hôte ou un admin.
- Une branche personnelle n'accepte d'écritures que de son propriétaire, de l'hôte et des admins.
- Seul l'hôte change la synchro du code.

<a id="the-admin-token"></a>
<a id="admin-token"></a>
<a id="why-does-the-admin-token-matter-so-much"></a>

### Pourquoi le jeton admin compte-t-il autant ?

C'est la clé de tout le serveur : qui le détient lit et ferme toutes les sessions. D'où il vient, sa longueur et les
règles du mode strict sont dans [Serveur](server.fr.md#admin-token).

- Sans jeton, les droits admin ne vont qu'à une requête vraiment locale. Un tunnel ou un proxy sur le même PC ne
  compte jamais.
- Le serveur Rust ne lit le jeton que dans l'en-tête `x-eem-admin`, et le refuse dans l'adresse ou dans un corps de
  requête : les adresses finissent dans les journaux et les en-têtes `Referer`.
- Les mauvais identifiants ralentissent l'appelant, avec `429` et `Retry-After`.
- L'appli n'envoie le jeton admin de ce PC qu'à `http://127.0.0.1:<port>`. Ailleurs, elle demande le jeton de ce
  serveur ou un code d'accès, et n'en retient un que si l'utilisateur coche la case.

<a id="code-sync"></a>
<a id="can-a-session-run-my-code-on-your-machine"></a>

### Une session peut-elle exécuter mon code sur votre machine ?

Seulement tant que le réglage de session `allowInit` est actif. Ce code s'exécute sur le PC de chaque membre quand
la mission est prévisualisée ou jouée.

Il couvre les champs d'init, le code des déclencheurs et des points de passage, les scripts de modules et les
fichiers de code du dossier de mission.

| Règle | Détail |
|---|---|
| Défaut du serveur | actif pour une session privée (l'hôte a choisi qui entre), coupé pour une publique (n'importe quel inconnu pourrait pousser du SQF) |
| Défauts de l'hôte | enregistrés par la configuration du premier démarrage dans Eden (privée active, publique coupée), envoyés quand ce joueur héberge |
| Qui le change | l'hôte seulement : le panneau n'affiche l'interrupteur qu'à l'hôte, et le serveur refuse tout autre |
| Quand il est coupé | le code stocké est retenu pour les membres, les lecteurs de l'API admin par code d'accès, les répliques et les exports. Seul le jeton admin le voit |
| Détection | la barrière côté client (`EEM_fnc_isCodeKey`) rend le verdict du serveur (`is_code_key`, `server-rs/src/protocol.rs`) sur chaque nom. Une seule liste de noms et de verdicts, `tests/fixtures/code_keys.json`, passe par les deux : par le test serveur `code_keys_match_fixture`, et par l'autotest `AT395` depuis la table qu'écrit `node tools/gen_codekeys.cjs` (`--check`, dans `tools/check.bat`, échoue quand la table et la liste diffèrent). `fn_attrSpec.sqf` traite aussi comme du code un attribut dont le contrôle est un éditeur de code ou dont l'`expression` de config compile ou exécute `_value` |

Un mod qui exécute un attribut sans nom qui ressemble à du code ni contrôle de code ne peut pas être détecté
(constat S07).

<a id="network-exposure"></a>
<a id="what-does-the-network-see"></a>

### Que voit le réseau ?

HTTP et WebSocket en clair, sauf si vous ajoutez du TLS. En `ws://`, mots de passe et codes d'accès traversent le
réseau en clair : sur internet, passez par le tunnel ou par un
[proxy inverse TLS](server.fr.md#tls-with-a-reverse-proxy).

- EEM n'ajoute aucune règle de pare-feu et ne demande jamais d'élévation. Windows pose la question tout seul la
  première fois qu'un serveur écoute pour d'autres PC.
- Un serveur démarré par l'appli ou par le jeu a toujours un jeton admin.
- Un serveur sans jeton ne donne jamais de droits admin à travers un tunnel : ses requêtes portent des en-têtes de
  proxy (constat S09).

<a id="how-is-the-tunnel-program-trusted"></a>

### Comment le programme du tunnel est-il vérifié ?

Par une seule épingle, `installer/bi/setup/cloudflared.json` (version, adresse GitHub officielle, SHA-256), partagée
par l'appli, l'installeur et l'extension.

- Le fichier est vérifié après le téléchargement et avant chaque démarrage ; une copie qui ne correspond pas ne
  tourne jamais.
- Les téléchargements ne suivent de redirections que vers les hôtes de GitHub.
- L'extension garde des hachages en cache, jamais un verdict.

<a id="files-on-the-players-pc"></a>
<a id="what-can-eem-write-on-a-players-pc"></a>

### Qu'est-ce qu'EEM peut écrire sur le PC d'un joueur ?

Seulement le dossier de mission qu'il a lié, une copie qui appartient à la session, et une copie de sûreté dans le
profil Arma.

| Quoi | Règle |
|---|---|
| Fichiers de mission | écrits seulement dans un dossier que l'extension a lié elle-même : nommé `<mission>.<monde>`, contenant `mission.sqm`, pas un point d'analyse |
| Chaque écriture | chemin vérifié, écriture atomique après vérification du SHA-256, fichier remplacé sauvegardé dans `.eem-backup` |
| Copie sur ce PC | n'écrit que dans un dossier qui appartient à la session ; une mission du même nom qui n'a pas été faite pour elle n'est jamais écrasée |
| Copie de sûreté | gardée dans le profil Arma avant qu'une restauration, une arrivée ou un changement de branche remplace la scène |
| Journal du trafic | `%TEMP%\EEM_traffic.log` masque `password`, `adminToken`, `resumeToken`, `token`, `code` et `ticket` ; trames entières seulement au niveau `trace` ([Extension](extension.fr.md#see-what-it-is-doing)) |

Le serveur et l'extension testent les mêmes vecteurs de chemins (`tests/mfile_paths.json`).

<a id="on-the-servers-disk"></a>
<a id="how-is-data-on-the-servers-disk-protected"></a>

### Comment les données sont-elles protégées sur le disque du serveur ?

Par des écritures atomiques, un journal chaîné par hachage et des secrets hachés.

- Chaque fichier du stockage est écrit dans un fichier temporaire, synchronisé, puis renommé. Un fichier illisible
  est mis de côté sous `<fichier>.bad-<ms>`, jamais remplacé en silence.
- Un serveur qui adopte une copie lors d'un passage d'hôte refuse de démarrer si la chaîne de la copie diffère de
  celle convenue.
- Les jetons de reprise et les mots de passe de session sont stockés hachés. Une réplique volée donne les mêmes
  hachages que les fichiers d'un serveur, et un jeton changé rend une vieille copie inutile.

<a id="other-choices"></a>
<a id="what-else-limits-the-attack-surface"></a>

### Qu'est-ce qui limite encore la surface d'attaque ?

| Choix | Détail |
|---|---|
| Aucune dépendance d'exécution dans le serveur | la bibliothèque standard seulement ; `unsafe` permis dans un seul fichier, `server-rs/src/sys.rs` |
| Les crates de l'appli native | une courte liste, vérifiée par `deps-policy` ([L'appli EEM](app.fr.md#dependencies)) |
| BattlEye | refuse l'extension non signée. L'appli ne passe jamais `-useBE`, et un PBO signé ne rend pas la DLL acceptable pour BattlEye |
| Aucune télémétrie | rien n'est envoyé : le rapport de problème est un zip sur le disque du joueur. Les textes légaux sont dans `docs/legal/` |

<a id="ci"></a>
<a id="ci-which-workflows-check-security"></a>

## CI : quels workflows vérifient la sécurité ?

`security.yml` lance les scanners et la barrière sur chaque pull request, sur les envois vers `main`, chaque semaine
et à la demande.

| Workflow | Tâches |
|---|---|
| `security.yml` | `gitleaks`, `semgrep`, `trivy-fs`, `trivy-image`, `deps-policy`, `dast-reports` (appelle `dast.yml`), `security-gate` |
| `dast.yml` | nuclei et une base ZAP contre le serveur Rust, construit et démarré dans le runner |
| `pentest.yml` | `security/pentest.mjs` contre le serveur Rust, construit et démarré dans le runner |
| `performance.yml` | `check-windows`, `tests-linux`, `slow-tests`, `bench` |
| `e2e.yml` | `ui-e2e` (tests de clics sur les interfaces) et `live-peer` (le pair du test en direct, avec un jeu de substitution) |
| `release.yml` | sur une étiquette `v*` : construit un zip portable non signé, gardé seulement comme artefact du workflow |
| `pages.yml` | publie `site/` sur GitHub Pages |

L'exécution hebdomadaire ajoute une recherche de secrets sur tout l'historique, à titre indicatif. Aucun workflow ne
publie de version : ça se fait à la main ([Publication](release.fr.md)).

Le DAST, le pentest et `tests/run.ts` (avec `tests/admin_auth.test.ts` et `tests/security_server.test.ts`) tournent
contre le serveur Rust livré. `node security/pentest.mjs --server <binaire>` vise une autre version, le contrôle
négatif.

<a id="what-does-deps-policy-enforce"></a>

### Qu'impose `deps-policy` ?

La règle 3 d'AGENTS.md. Il lance `security/deps.mjs` après son autotest, `deps.test.mjs`.

- `server-rs` et `eem-common` ne peuvent verrouiller aucune crate à part eux-mêmes.
- `app-native` ne peut dépendre que des crates que nomme la règle 3.
- La barrière exige son rapport, et une infraction bloque quels que soient les seuils.

<a id="the-gate"></a>
<a id="the-gate-when-does-a-finding-block"></a>

### La barrière : quand un constat bloque-t-il ?

À partir de HIGH et CRITICAL par défaut ; un secret, toujours. Les scanners se contentent d'écrire des rapports :
`security/gate.mjs` les lit tous et rend un seul verdict, après que le workflow a lancé `security/gate.test.mjs`.

| Gravité | seuil `high` (défaut) | seuil `medium` | seuil `none` |
|---|---|---|---|
| LOW, INFO | ne bloque jamais | ne bloque jamais | ne bloque jamais |
| MEDIUM | indicatif | bloque | indicatif |
| HIGH, CRITICAL | bloque | bloque | indicatif |

| Cas | Résultat | Réglage |
|---|---|---|
| secret trouvé (gitleaks) | bloque, quelle que soit la gravité | `SECURITY_BLOCK_SECRETS` (défaut `true`) |
| CVE sans correctif publié | indicatif | `SECURITY_BLOCK_UNFIXED` (défaut `false`) |
| crate hors de la règle 3 d'AGENTS.md (`deps-policy`) | bloque, toujours | |
| rapport absent ou illisible | échec | |
| seuil invalide | échec | |

```bash
SECURITY_BLOCK_LEVEL=high              # critical | high | medium | none
SECURITY_BLOCK_LEVEL_<TOOL>=medium     # par outil ; TRIVY_FS pour trivy-fs
SECURITY_BLOCK_SECRETS=true
SECURITY_BLOCK_UNFIXED=false
```

`trivy-image` écrit un résultat vide mais bien formé, parce que la CI ne construit aucune image. La barrière exige
quand même le fichier : une tâche cassée ne peut pas passer pour propre.

<a id="pinned-images"></a>
<a id="how-do-i-update-a-pinned-scanner-image"></a>

### Comment mettre à jour une image de scanner épinglée ?

Lisez la nouvelle empreinte dans le registre, jamais de mémoire. Chaque image est épinglée par étiquette et empreinte
dans `.github/workflows/security.yml` et `dast.yml`.

1. Lisez la nouvelle empreinte dans le registre.
2. Mettez à jour l'en-tête du workflow et la variable de la tâche.
3. Lancez `node security/gate.test.mjs`.

<a id="dast-scope"></a>
<a id="what-does-the-dast-scan"></a>

### Qu'analyse le DAST ?

Le serveur démarré dans le runner, sur `127.0.0.1` (la cible `local` seulement). Les chemins sont dans
`security/dast-paths.txt` : des routes GET sans effet de bord.

- Une route qui change un état ne doit jamais être atteignable depuis ces pages par un lien GET.
- Relisez le fichier quand une interface change.
- Le protocole WebSocket est l'affaire du pentest.

<a id="exceptions"></a>
<a id="where-do-false-positives-go"></a>

### Où vont les faux positifs ?

Dans `.gitleaksignore`, `.trivyignore` ou `.semgrepignore`, chacun avec sa raison. Un vrai secret se change, il ne
s'ignore jamais.

<a id="fixing-a-red-gate"></a>
<a id="how-do-i-fix-a-red-gate"></a>

### Comment réparer une barrière rouge ?

1. Lisez `gate-summary.md` dans le résumé de la tâche : outil, gravité, bloquant ou indicatif.
2. Un vrai problème : corrigez le code.
3. Un faux positif : ajoutez-le au fichier d'exceptions qui correspond, avec la raison, dans le même commit.
4. Relancez en local : `node security/gate.test.mjs` et `node security/gate.mjs --out summary.md`.
5. Ne coupez jamais `SECURITY_BLOCK_SECRETS` pour obtenir une barrière verte.

<a id="sqf-text-rules"></a>
<a id="sqf-text-rules-how-is-sqf-scanned"></a>

## Règles textuelles SQF : comment le SQF est-il analysé ?

Par des règles sur le texte. Semgrep ne connaît pas le SQF : `security/semgrep-sqf.yml` utilise `generic` avec
`pattern-regex`, avec des faux positifs et des angles morts.

`security/semgrep-sqf.test.mjs` vérifie les deux sens pour chaque règle : elle se déclenche sur la forme fautive et
reste muette sur la forme corrigée. Une nouvelle règle arrive avec ses deux tests.

<a id="pentest"></a>
<a id="how-do-i-run-the-pentest"></a>

## Comment lancer le pentest ?

Avec `security/pentest.mjs`. Il démarre son propre serveur Rust sur `127.0.0.1` avec un dossier de données
temporaire et un jeton admin, et ne parle qu'à ce serveur.

```powershell
node security/pentest.mjs                 # toutes les sondes contre le serveur Rust qu'il démarre lui-même (cargo build --release d'abord)
node security/pentest.mjs --only=P11,P12
node security/pentest.mjs --strict        # les échecs connus sortent aussi en 1
```

Il vérifie que le serveur reste debout et refuse :

- les trames trop grandes, le JSON mal formé, les bombes JSON, les types hostiles, les identifiants en forme de
  prototype ;
- l'usurpation d'identité, le contournement des mots de passe, l'accès admin non autorisé ;
- les requêtes d'une autre origine, la remontée de chemins, les corps trop gros ;
- les inondations et le slowloris.

| Statut | Sens |
|---|---|
| `PASS` | la sonde a tenu |
| `FAIL` | sortie 1 |
| `KNOWN-OPEN` | listé dans `security/pentest.known-open.json`, sortie 0 |
| `ADVISORY` | signalé, ne bloque jamais |
| `FIXED?` | listé comme connu mais qui passe : supprimez l'entrée |

Une sonde n'est jamais affaiblie pour passer.

<a id="running-everything"></a>
<a id="how-do-i-run-every-security-check"></a>

## Comment lancer toutes les vérifications de sécurité ?

```bash
node security/gate.test.mjs && node security/semgrep-sqf.test.mjs && node security/deps.test.mjs
node security/deps.mjs
node security/pentest.mjs
node tests/run.ts --only=security_server
(cd server-rs && cargo test)
python extension/ext_selftest.py
python extension/mfile_selftest.py
```

Audits de dépendances :

- Le serveur Rust n'a aucune dépendance à auditer.
- `npm audit` dans `tests/` couvre les dépendances de développement de la suite de tests (`typescript`, `@types/node`).
- Rien dans la CI n'audite encore les crates de l'appli native ; `cargo audit` dans `app-native/` le fait à la main.

Un scan qui ne trouve rien ne prouve pas qu'il n'y a rien.

<a id="findings"></a>
<a id="which-findings-are-known"></a>

## Quels constats sont connus ?

26, numérotés de S01 à S26 : la plupart corrigés, quelques-uns acceptés avec leur raison. Une CVE n'est listée que si
un outil l'a affichée ; une CWE classe un défaut trouvé dans ce code, avec le test qui prouve la correction.

Les noms de la colonne Composant sont ceux du serveur Node retiré, où la plupart ont été trouvés. Le serveur Rust
porte les mêmes vérifications ; les tests `security_server` tournent contre lui, et les tests unitaires Rust que nomment
leurs commentaires couvrent ce que le réseau n'atteint pas.

??? info "Tous les constats"
    | Id | CWE | Composant | Statut | Résumé | Test |
    |---|---|---|---|---|---|
    | S01 | 770 | `submitOp` | corrigé | des champs d'op inconnus au premier niveau étaient stockés et relayés ; les ops sont estampillées depuis une liste blanche | `security_server.test.ts` |
    | S02 | 674, 770 | charge de `entity.delete` | corrigé | la charge n'était pas vérifiée ; désormais `{}` ou 16 clés au plus, imbrication 4 | `security_server.test.ts` |
    | S03 | 674 | `validateEnvelope` | corrigé | des tableaux profonds faisaient déborder les gestionnaires ; au-delà de 32 niveaux, refus | `json::tests::deep_nesting_is_bounded`, `protocol::tests::deep_wire_messages_answer_like_node` (Rust) |
    | S04 | 1321 | `validateOp` | corrigé | des noms d'`Object.prototype` comme identifiants d'entité ; refusés | pentest P10 |
    | S05 | 94 | `fn_attrAllowed.sqf` | corrigé | la barrière de code côté client utilisait une liste de mots plus courte que le serveur ; désormais `fn_isCodeKey` | autotest `AT95c` |
    | S06 | 770 | carte de mission des instantanés | accepté | les clés distinctes d'attributs de mission ne sont pas plafonnées ; bornées par le rôle, la limite de débit et la taille d'op | |
    | S07 | 94 (résiduel) | `isCodeKey`, `fn_attrSpec` | accepté | un mod qui exécute un attribut sans nom ni contrôle de code, ni `expression` qui compile `_value`, ne peut pas être détecté | autotest `AT395`, `AT397` |
    | S08 | 598 | HTTP admin | corrigé | le serveur Node acceptait `?token=` et le journalisait comme obsolète ; le serveur Rust le refuse | pentest P23 |
    | S09 | 290, 306 | admin, tunnel | corrigé | un tunnel atteint le serveur depuis 127.0.0.1 ; l'admin exige une requête vraiment locale | `tunnel_exposure.test.ts`, pentest P32 |
    | S10 | 770, 20 | rang des points de passage | corrigé | le repliement des rangs de route est borné | `waypoint_live_order.test.ts` |
    | S11 | 306, 290 | config, fichier de jeton, limites | renforcé | le mode public exige un jeton ; `EEM_TRUST_PROXY=1` cale les limiteurs sur l'adresse du proxy | `hosting.test.ts` |
    | S12 | 22, 59, 434, 770 | fichiers de mission | renforcé | chemin, extension, taille, rôle, liaison du dossier, points d'analyse, écritures atomiques, sauvegardes | `mfiles.test.ts`, `mfile_selftest.py` |
    | S13 | 287, 613 | `checkJoin` | voulu | un jeton de reprise valide dispense du mot de passe de session tant que la fiche du membre existe | `preview_resume.test.ts` |
    | S14 | 770, 400 | réassemblage WebSocket | corrigé | des trames de continuation vides faisaient grossir la mémoire ; parties plafonnées à 1024 | `security_server.test.ts` |
    | S15 | 350, 1385 | `originAllowed` | corrigé | rebinding DNS vers 127.0.0.1 | `security_server.test.ts` |
    | S16 | 287, 639 | adoption de place | corrigé | un `clientId` connu sans jeton pouvait prendre la place d'un membre | `security_server.test.ts` |
    | S17 | 348, 307 | `clientKey` | corrigé | en-têtes de transfert falsifiables ; un seul en-tête est lu (`EEM_PROXY_HEADER`) | `hosting.test.ts` |
    | S18 | 79, 829, 346, 73 | proxy admin de l'ancienne appli | corrigé | la console d'un serveur distant tournait sur l'origine de l'appli ; chemins UNC et de périphérique refusés. L'appli native n'a pas de proxy | retiré avec l'ancienne appli |
    | S19 | 522, 201, 319 | `serverToken()` de l'ancienne appli | corrigé | le jeton admin local était envoyé aux serveurs distants. L'appli native ne l'envoie qu'à `127.0.0.1` | retiré avec l'ancienne appli |
    | S20 | 770, 400 | `wsRecvText` de l'extension | corrigé | messages fragmentés sans limite ; plafonnés à 8 Mio | `ext_selftest.py` |
    | S21 | 770, 400 | analyseur JSON de l'extension | corrigé | analyseur plafonné à 200000 valeurs, file des fichiers de mission à 64 Mio | `ext_selftest.py` |
    | S22 | 532, 779 | journal du trafic de l'extension | corrigé | des secrets étaient journalisés ; désormais masqués | `ext_selftest.py` |
    | S23 | 200 | file sortante de l'extension | corrigé | des trames prévues pour un serveur partaient vers le suivant | `ext_selftest.py` |
    | S24 | 367 (apparenté) | `mfBackup` de l'extension | corrigé | des sauvegardes dans la même seconde s'écrasaient | `mfile_selftest.py` |
    | S25 | 284 | exclusion | accepté | un membre exclu qui connaît le mot de passe peut revenir ; changez le mot de passe | |
    | S26 | 200 (résiduel) | `server.token` de l'extension | accepté | le jeton admin local est lisible depuis le SQF | |
