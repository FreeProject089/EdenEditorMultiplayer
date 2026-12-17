# Outils et API locale

Version simple : [Faire synchroniser votre mod](../user/modding.fr.md).

!!! abstract "En bref"
    Un addon officiel est un dossier de `addons/` compilé en un petit PBO. Un outil sur le même PC lit une session
    en cours par `/v1/local/*`, et y écrit si le serveur le permet. `eem` pilote un serveur depuis un terminal.

<a id="what-is-in-an-official-addon-folder"></a>

## Que contient le dossier d'un addon officiel ?

Un dossier par mod. La compilation en fait un PBO qui ne se charge qu'à côté de ce mod.

```text
addons/<id>/
  addon.json        qui l'a écrit, pour quel mod, ce qui a été lu, quelles fonctions ont été relues
  sheet.hpp         une classe : la fiche (docs/dev/mod-compat.md, « Le format d'une fiche »)
  functions/        facultatif : fn_<nom>.sqf, seulement si un pont ou un rafraîchissement a besoin de son propre code
  manifest.json     ce que le mod définit, écrit par node tools/compat_manifest.cjs <id>
```

Le plus petit vrai exemple est `addons/mp_object_scaler` : deux règles, trois appels de rafraîchissement et une
fonction, `fn_scale.sqf`. Cette fonction pose l'échelle tant que les fonctions du mod n'existent pas encore : elles
arrivent environ 6 s après l'ouverture d'Eden (AGENTS.md 4.30).

Le format des fiches est dans [Compatibilité des mods](mod-compat.fr.md).

<a id="which-fields-of-addonjson-matter"></a>

### Quels champs de `addon.json` comptent ?

`addon.json` porte l'identité de la fiche. La compilation écrit `id`, `version`, `name`, `target`, `workshopId`, `url`
et `role` dans la classe : `sheet.hpp` ne doit pas les fixer.

| Champ | Ce qu'il dit |
|---|---|
| `read` | ce qu'on a lu pour écrire la fiche : quel PBO, quels fichiers, quelle version du mod |
| `reviewed` | chaque fonction appelée par la fiche qu'un mainteneur a lue |

L'union de toutes les listes `reviewed` devient `addon/functions/fn_compatReviewed.sqf` : la liste que lance la
politique de code par défaut (`reviewed`). Tous les champs, ceux qui sont obligatoires et les règles de liens (https,
steamcommunity.com ou github.com seulement) sont dans [`addons/README.md`](../../addons/README.md).

<a id="from-folder-to-pbo"></a>
<a id="how-does-a-folder-become-a-pbo"></a>

## Comment un dossier devient-il un PBO ?

`tools/gen_compat.cjs --stage` écrit un `config.cpp` par addon, et `tools/pack_pbo.py` l'empaquette.

```mermaid
flowchart LR
  A[addons/&lt;id&gt;/addon.json + sheet.hpp] --> L[tools/compat_lint.cjs]
  A --> G[tools/gen_compat.cjs]
  G --> R[fn_compatReviewed.sqf]
  G --> I[site/data/addons.json + build/*-index.json]
  G -- "--stage" --> S[eem_addon_&lt;id&gt;/ config.cpp]
  S --> P[tools/pack_pbo.py]
  P --> PBO["@EEM/addons/eem_addon_&lt;id&gt;.pbo"]
```

| Commande | Ce qu'elle fait |
|---|---|
| `node tools/compat_lint.cjs` | vérifie tous les addons officiels. Donnez-lui un `config.cpp`, un `addon.json` ou un dossier pour n'en vérifier qu'un. Vérifie aussi le `CfgEEMCompat` d'un auteur de mod. Code 1 à la moindre erreur |
| `node tools/gen_compat.cjs` | écrit la liste des fonctions relues et l'index |
| `node tools/gen_compat.cjs --check` | n'écrit rien ; échoue si un addon a une erreur ou si une sortie versionnée est périmée |
| `node tools/gen_compat.cjs --stage <dossier>` | écrit les dossiers qu'empaquette `tools/pack_pbo.py`. La compilation du PBO le lance à chaque fois |

La classe `CfgPatches` du PBO est `EEM_addon_<id>`, avec `requiredAddons[] = {"EEM", "<target>"}` et
`skipWhenMissingDependencies = 1`. Sans le mod, le jeu saute l'addon au lieu de refuser de charger.

<a id="how-a-renamed-attribute-gets-noticed"></a>
<a id="what-happens-when-a-mod-update-renames-an-attribute"></a>

## Que se passe-t-il quand une mise à jour de mod renomme un attribut ?

Deux gardes l'attrapent : un test avant la publication, et une vérification au chargement. Sans elles, l'ancienne
ligne de la fiche ne ferait plus rien, sans rien dire.

```mermaid
sequenceDiagram
  participant Mod as Mise à jour du mod
  participant Man as compat_manifest.cjs
  participant Test as compat_manifest.test.ts
  participant Eden as EEM au chargement
  Mod->>Man: node tools/compat_manifest.cjs --check
  Man-->>Mod: échec : le mod installé ne correspond plus à manifest.json
  Mod->>Man: node tools/compat_manifest.cjs <id>
  Man->>Test: nouveau manifest.json (attributs, fonctions, CfgPatches)
  Test-->>Test: échec si sheet.hpp nomme ce que le manifeste n'a pas
  Eden->>Eden: nom absent de Cfg3DEN -> problème « ... is not an Eden attribute of this game ... »
```

Après une mise à jour du mod :

1. Lancez `node tools/compat_manifest.cjs --check`. Il échoue si le mod installé ne correspond plus à `manifest.json`.
2. Lancez `node tools/compat_manifest.cjs <id>` pour régénérer le manifeste.
3. Lancez `tests/compat_manifest.test.ts`. Il nomme chaque ligne de fiche qui vise ce que le mod n'a plus.

Le test n'a besoin d'aucun mod installé : il compare chaque fiche à son manifeste enregistré. L'outil de manifeste lit
par défaut la copie du mod du Steam Workshop ; `--mod <dossier>` ou `EEM_WORKSHOP` pointe ailleurs.

Au chargement, chaque nom employé par une fiche est comparé au `Cfg3DEN` du jeu. Un nom absent ajoute un problème à
cette fiche, visible dans le dock et le RPT. Le reste de la fiche fonctionne toujours.

<a id="what-does-manifestjson-record"></a>

### Que note `manifest.json` ?

Ce que définissent les PBO du mod installé. Il est lu dans les PBO ; rien n'y est exécuté.

- la version du mod, et l'empreinte de la config de chaque PBO ;
- les classes `CfgPatches` ;
- chaque attribut d'Eden, par type ;
- chaque nom de fonction : `CfgFunctions`, et les globales `TAG_fnc_nom` qu'affecte un init XEH de CBA ;
- `assigns` : les variables locales qu'affectent les scripts du mod.

`assigns` isole les variables locales d'une fonction de mod de celles d'EEM (mod-compat.fr.md, « Le format d'une
fiche »).

<a id="the-local-developer-api"></a>
<a id="how-can-a-tool-read-or-change-a-running-session"></a>

## Comment un outil lit-il ou modifie-t-il une session en cours ?

Par `/v1/local/*` sur le serveur, depuis la même machine seulement. La lecture est ouverte dès que l'appelant passe
les barrières ci-dessous ; l'écriture demande en plus un serveur lancé avec `--local-api-write`.

Usages typiques : un générateur de mission qui pose cent caisses, ou un tableau de bord qui montre qui est sur quelle
copie.

<a id="who-may-call-it"></a>
<a id="who-may-call-the-local-api"></a>

### Qui peut appeler l'API locale ?

Un appelant de la même machine qui passe cinq barrières, dans cet ordre. Chaque échec est un 403 avec son propre code.

| Barrière | Code en cas d'échec |
|---|---|
| Le serveur écoute sur la boucle locale (un serveur lancé avec `--bind 0.0.0.0` ne la sert jamais) | `local-api-off` |
| L'appelant est en boucle locale, avec un `Host` `localhost`, `127.0.0.1` ou `::1`, et sans en-tête de proxy | `local-only` |
| Un `Origin`, s'il y en a un, vaut `localhost`, `127.0.0.1` ou `[::1]` (une page web d'ailleurs ne peut pas s'en servir) | `origin-denied` |
| Le serveur a un jeton d'admin | `token-required` |
| L'appelant envoie ce jeton dans `x-eem-admin` | `admin-denied` |

L'écriture répond ensuite 403 `read-only` sauf si le serveur a été lancé avec `--local-api-write`.

<a id="does-the-admin-token-show-code-in-a-code-off-session"></a>

### Le jeton d'admin montre-t-il le code d'une session sans code ?

Non. Dans une session sans code (champs init et code non synchronisés), cette API donne la vue d'un membre, jeton ou
pas. Les attributs de code et les valeurs de mission sont retirés des entités, des versions et du flux d'événements.

<a id="routes"></a>
<a id="which-routes-are-there"></a>

### Quelles routes existent ?

Des lectures, un flux d'événements et trois routes d'écriture. `<sid>` est un identifiant de session : lettres,
chiffres, `_` et `-`, 64 caractères au plus (sinon 400 `bad-session-id`).

| Route | Réponse |
|---|---|
| `GET /v1/local/sessions` | les sessions chargées : id, titre, visibilité, terrain, révision, membres, connectés, branches, codeOff, projet |
| `GET /v1/local/sessions/<sid>/members` | clientId, nom, rôle, connecté, branche, détaché |
| `GET .../branches`, `GET .../versions` | les mêmes réponses `branch.list` et `snapshot.list` qu'un membre reçoit |
| `GET .../commits?branch=&all=1&limit=&before=` | le journal des commits ; projets seulement, sinon 409 `not-a-project` |
| `GET .../entities?branch=main&offset=0&limit=200` | les entités vivantes triées par id, avec `total` et `next` (null à la dernière page) ; `limit` de 1 à 1000 |
| `GET /v1/local/events[?sessionId=<sid>]` | un `text/event-stream` : `hello`, puis un événement par trame reçue par les membres, et un commentaire après chaque silence de 10 s |
| `POST .../ops` `{tool, op}` ou `{tool, ops: [...], branch}` | écriture : chaque op passe les contrôles normaux de `op.submit` au nom du membre `tool_<tool>` ; `branch` vaut `main` par défaut |
| `POST .../versions` `{label}` | écriture : une version prise au nom de l'hôte |
| `POST .../merge-preview` `{from, into}` | écriture : une fusion d'essai vers `into` (`main` par défaut) ; rien n'est appliqué |

<a id="what-limits-does-a-tool-hit"></a>

### Quelles limites un outil rencontre-t-il ?

| Limite | Valeur |
|---|---|
| Flux d'événements ouverts en même temps | 16 (503 `too-many-streams` au-delà) |
| Retard maximal d'un flux | 1024 événements, puis le flux est coupé |
| Nom d'outil | 1 à 32 caractères parmi lettres, chiffres, `_` et `-` (400 `bad-tool`) |
| Ops par écriture | 1 à 100 (400 `bad-op`) |
| Entités par page | 200 par défaut, de 1 à 1000 |
| Libellé de version | 80 caractères ; `local api` s'il est vide |

<a id="who-does-a-tools-op-belong-to"></a>

### À qui appartient l'op d'un outil ?

À un membre nommé `<tool> (tool)`. Il est créé au premier usage, éditeur qui ne se connecte jamais. Ses ops sont
validées comme celles de n'importe quel membre : une op refusée revient dans un 409 avec une `error` par op.

L'annulation d'un membre ne touche jamais l'op d'un outil : on n'annule que ses propres ops.

<a id="why-can-a-tool-not-merge"></a>

### Pourquoi un outil ne peut-il pas fusionner ?

La route de fusion n'est qu'un aperçu, exprès. La vraie fusion reste aux membres dans Eden et à la console d'admin, là
où une personne voit les conflits.

<a id="a-worked-example"></a>
<a id="what-does-a-call-look-like"></a>

### À quoi ressemble un appel ?

Lire le jeton, lister les sessions, parcourir les entités, suivre les événements, puis poser une caisse.

```sh
H="x-eem-admin: $(cat ~/.config/eem/admin.token)"   # Windows : %LOCALAPPDATA%\EEM\admin.token
curl -s -H "$H" http://127.0.0.1:8090/v1/local/sessions
curl -s -H "$H" "http://127.0.0.1:8090/v1/local/sessions/S/entities?limit=50&offset=50"
curl -sN -H "$H" "http://127.0.0.1:8090/v1/local/events?sessionId=S"
# demande un serveur lancé avec --local-api-write
curl -s -H "$H" -H 'content-type: application/json' \
  -d '{"tool":"gen","op":{"type":"entity.create","entityId":"gen_1","payload":{"class":"Land_CamoBox","position":[0,0,0]}}}' \
  http://127.0.0.1:8090/v1/local/sessions/S/ops
```

La caisse apparaît dans l'Eden de chaque membre, créée par « gen (tool) ».

<a id="the-eem-command"></a>
<a id="how-do-i-drive-a-server-from-a-terminal"></a>

## Comment piloter un serveur depuis un terminal ?

Avec `eem`, la ligne de commande du serveur. Elle est compilée à côté de `eem-server` (`eem-server <mot>` lance le
même code) et fait ce que fait la console d'admin, par l'API d'admin.

```sh
eem health || echo "serveur arrêté"
eem save "avant l'assaut" --session S && eem branch merge feat --dry-run --session S
```

<a id="where-does-eem-get-the-token"></a>

### Où `eem` trouve-t-il le jeton ?

Dans `EEM_ADMIN_TOKEN`. Pour un serveur sur la même machine, il se rabat sur le fichier `admin.token` créé par le
serveur, dans `EEM_HOME`, `%LOCALAPPDATA%\EEM` ou `~/.config/eem`. Le jeton n'est jamais un argument et jamais affiché.

<a id="why-plain-http-only"></a>

### Pourquoi du http simple seulement ?

Le serveur n'utilise que la bibliothèque standard, qui n'a pas de TLS. Lancez `eem` sur la machine du serveur, ou à
travers un tunnel SSH. Le jeton d'admin et son fichier sont décrits dans [Le serveur](server.fr.md).

<a id="what-do-the-exit-codes-mean"></a>

### Que veulent dire les codes de sortie ?

| Code | Sens |
|---|---|
| 0 | fait |
| 1 | refusé ou échoué |
| 2 | ligne de commande fausse |
| 3 | serveur injoignable |

Un refus ne va que sur stderr, si bien que la sortie `--json` sur stdout reste lisible par une machine.

<a id="reference"></a>

## Référence

??? info "Les mots de `eem`"
    | Mot | Ce qu'il fait |
    |---|---|
    | `status` (`server status`) | le serveur : version, temps de marche, sessions, clients |
    | `health` | le serveur répond-il : code 0, ou code 3 |
    | `sessions` | id, titre, joueurs, révision, terrain, et le code d'accès quand le jeton est connu |
    | `host [titre] [--private] [--world NOM] [--id ID]` (`create`) | une session vide ; affiche son id et son code |
    | `members [--session S]` | qui est dans une session : id, nom, rôle, connecté |
    | `branch list`, `branch new <nom> [--from B]`, `branch delete <nom>`, `branch merge <de> [vers] [--dry-run] [--all copy\|target]` | les copies de la mission. `copy` garde le côté fusionné, `target` le côté qui reçoit |
    | `save [libellé]`, `versions`, `restore <id\|latest>` | les versions. Une restauration qui supprime des entités donne les nombres et redemande |
    | `commits` (`log`) `[--branch B] [--all] [--limit N]` | le journal des commits |
    | `export [session] [fichier\|-] [--format json\|md\|html]` | tout l'historique d'une session dans un fichier ; n'écrase jamais sans `--yes` |
    | `help [mot]` | la liste, ou l'usage d'un mot |

??? info "Les options de `eem`"
    Les options se placent avant ou après les mots.

    | Option | Sens |
    |---|---|
    | `--server URL` | le serveur ; sinon `EEM_SERVER`, sinon `http://127.0.0.1:8090`. http simple seulement, et pas d'identifiants dans l'URL |
    | `--session ID` | la session ; sinon `EEM_SESSION`, sinon la seule chargée (deux ou plus : code 2, avec la liste) |
    | `--yes`, `-y` | confirme `branch delete` et `restore` ; sans lui, un terminal demande de taper `yes` |
    | `--json` | un objet `{ok, code, lines, data}` au lieu du texte |
    | `--timeout MS` | par requête, de 100 à 600000, 8000 par défaut |
    | `--help`, `--version` | l'usage, la version |

??? info "Tous les codes d'erreur de l'API locale"
    | Statut | Code | Quand |
    |---|---|---|
    | 400 | `bad-session-id` | l'id de session n'est pas fait de 1 à 64 lettres, chiffres, `_` ou `-` |
    | 400 | `bad-paging` | `offset` ou `limit` n'est pas un nombre, ou `limit` vaut 0 ou dépasse 1000 |
    | 400 | `bad-tool` | le nom d'outil n'est pas fait de 1 à 32 lettres, chiffres, `_` ou `-` |
    | 400 | `bad-op` | le corps n'a ni objet `op` ni liste `ops`, ou `ops` contient 0 op ou plus de 100 |
    | 400 | `bad-branch` | un aperçu de fusion sans branche `from` |
    | 403 | `local-api-off`, `local-only`, `origin-denied`, `token-required`, `admin-denied` | une barrière a échoué (voir [Qui peut appeler l'API locale ?](#who-may-call-it)) |
    | 403 | `read-only` | une route d'écriture sur un serveur sans `--local-api-write` |
    | 404 | `unknown-session`, `unknown-branch`, `not-found` | session, branche ou route inconnue |
    | 405 | `method-not-allowed` | mauvaise méthode sur une route connue |
    | 409 | `not-a-project` | des commits demandés sur une session qui n'est pas un projet |
    | 409 | `tool-id-taken` | l'id de membre `tool_<tool>` appartient déjà à quelqu'un d'autre |
    | 409 | `resync-required` | la branche ne peut pas être reconstruite à sa révision |
    | 409 | `no-actor`, ou le code du refus | le serveur n'a trouvé personne au nom de qui agir, ou a refusé la version ou la fusion |
    | 409 | `error` par op | une op d'une écriture a été refusée (`bad-op` si ce n'est pas un objet) ; les autres sont dans la même réponse |
    | 503 | `too-many-streams` | 16 flux d'événements sont déjà ouverts |
    | 500 | `no-result` | le serveur n'a pas produit la réponse attendue |
