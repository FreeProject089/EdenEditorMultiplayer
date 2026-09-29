# AGENTS.md — EEM

Conventions pour travailler sur EEM sans casser ce qui a déjà coûté du temps à stabiliser.

## 1. Projet

EEM est un mod Arma 3 pour l'éditeur Eden. Il synchronise plusieurs éditeurs en temps réel : propriétés, objets, attributs de mission, undo/redo, présence, et un modèle de branches façon Git. Le serveur Node fait autorité.

## 2. Quatre interdits

1. **Pas de changement cassant du protocole `v:1`.** Les messages inconnus sont ignorés. Ajouter est correct, retirer ou renommer ne l'est pas.
2. **Pas de confiance côté client pour l'état.** Le serveur est autoritatif ; un client ne propose qu'une intention.
3. **Pas de dépendance runtime.** Zéro paquet npm en production.
4. **Pas de secret, pas de signature non demandée.** Pas de `.pem`, pas de clé privée, pas de signature sans demande explicite.

## 3. TypeScript : type stripping, pas transpilation

Node >= 22.18 exécute le TypeScript en retirant les types. Conséquences :

| Interdit | Pourquoi | Alternative |
|---|---|---|
| `export const x` / `export class` dans un module exécuté directement | Pas de transformation runtime ; `SyntaxError` possible selon la forme | CJS `exports.x = ...` |
| `import x = require('y')` | `import =` n'est pas géré par le retrait de types | `import ... from` + `import type` |
| `enum` | Génère du code runtime | Union de types / constantes |
| `namespace` runtime | Génère du code runtime | Un fichier par module |

**Motif du dépôt : CJS à l'exécution, `import type` pour les types.**

```ts
import type { Session } from './types';
const server = require('node:http').createServer(/* ... */);
exports.start = function (opts) { /* ... */ };
```

`tsc --noEmit` n'attrape pas toutes ces erreurs. Vérification mécanique :

```bash
node tools/module_shape.cjs
```

## 4. SQF : pièges déjà rencontrés

Ces bugs ont été vus en exécution réelle. Le code compilait, se chargeait, et ne faisait pas ce qu'on croyait.

### 4.1 `sort` ne trie pas en place

```sqf
// Mauvais : compile, ne fait rien
_array = sort _array;
// Correct
_array = _array sort true;
```

### 4.2 `get3DENMissionAttribute` renvoie `nil`, pas `""`

```sqf
private _v = get3DENMissionAttribute _attr;
if (!isNil "_v") then { /* ... */ };
```

`nil` dans un `if` est une erreur, pas un faux.

### 4.3 `\"` n'est pas un échappement SQF

```sqf
// Mauvais
_tip = "Sets a \"quoted\" value";
// Correct
_tip = "Sets a ""quoted"" value";
```

### 4.4 Un flag passé par `select` doit être testé explicitement

```sqf
// Mauvais
if (_this select 3) then { _doRemove = true; };
// Correct
_doRemove = ((_this select 3) isEqualTo true);
```

Ne jamais passer un flag par `select` sans `isEqualTo true`.

### 4.5 `sleep` est interdit hors thread schedulé

```sqf
[] spawn { sleep 2; /* ... */ };
```

Dans Eden et les écrans, préférer `uiSleep` (temps réel) plutôt que `sleep` (temps simulation) quand un thread schedulé est nécessaire ; voir §4.27.

### 4.6 `set3DENMissionAttribute` : sens de l'argument

| Opération | Argument |
|---|---|
| Lire un attribut | `[section, property]` |
| Écrire un attribut | `"section"` |

L'inversion est silencieusement acceptée. L'écriture échoue sans erreur visible et l'attribut reste à sa valeur par défaut.

### 4.7 Abort silencieux : le piège le plus coûteux

`fn_setAttrSafe.sqf` a déjà été un no-op silencieux : aucune erreur, aucun log, aucun attribut écrit. Toute transformation ou attribut distant disparaissait.

Règles pour le SQF du dépôt :

1. **Ne pas lire un local déclaré sur la ligne précédente** si la forme est fragile au préprocesseur `CfgFunctions`. Préférer l'expression directe sur une ligne.
2. **Pas de `isNil` sur un nom lié par `params`.** Tester `(count _this) < N`.
3. **Pas de `if/else` autour d'une écriture critique** quand une forme plus simple est possible. Utiliser des `exitWith` précoces, chacun avec une trace.
4. **Toute sortie doit laisser une trace.** Un `exitWith {}` vide est interdit.
5. **Une seule instruction invalide peut faire échouer la compilation du fichier entier.** L'autotest s'arrête alors sans ligne FAIL utile ; l'erreur n'apparaît qu'au chargement.

Symptôme typique : un `step NN` disparaît du log (25 puis 27, sans 26). C'est souvent un abort, pas un problème de synchro.

### 4.8 `atCheck` : le 4e argument est une chaîne

```sqf
// Mauvais : booléen ignoré comme raison de skip
["AT16b.x", false, "detail", true] call EEM_fnc_atCheck;
// Correct
["AT16b.x", false, "detail", "raison du skip"] call EEM_fnc_atCheck;
```

Le test interne utilise `isEqualType ""`. Un booléen passe droit.

### 4.9 `set3DENMissionAttribute` ne persiste pas en session Eden non sauvegardée

Mesuré en run réel : écrire un attribut personnalisé de mission retourne `null`, la relecture est vide. Conséquences :

- `AT16b` est SKIP avec raison, pas FAIL.
- `AT17` utilise ce canal via `EEM_pair_cmd`. Tant que la mission n'est pas sauvegardée, ce canal peut rester inutilisable.
- Ne pas utiliser une lecture qui retombe sur un défaut comme preuve que l'attribut existe.

### 4.10 `config.cpp` : pièges du parseur

Le parseur Arma n'indique pas toujours la vraie ligne fautive.

| Erreur | Symptôme | Correctif |
|---|---|---|
| `class RscText;` déclaré deux fois | `Member already defined` | Une seule déclaration |
| `]` au lieu de `}` | Erreur de nesting loin de la faute | `node tools/config_lint.cjs` |
| `RscCombo` avec `class Items` imbriqué | Erreur de config | Éviter cette forme |

`tools/config_lint.cjs` vérifie le fichier entier, pas seulement un bloc.

### 4.11 `createDialog` / `onLoad` / handlers

Pièges mesurés :

1. **`findDisplay <idd>` ne marche pas dans `onLoad` du display.** Le display n'est pas encore enregistré. Câbler après `createDialog` dans un `spawn` qui attend `!isNull (findDisplay ...)`, ou utiliser l'argument du handler.
2. **`createDialog` retourne un booléen, pas un display.** Ne jamais passer son retour à `isNull`.
3. **`format` avec plus de `%N` que d'arguments lève.** L'exception peut interrompre la chaîne d'appels.

Un test qui appelle une fonction directement ne prouve pas que l'UI est câblée.

### 4.12 Balisage `RscStructuredText`

Le moteur refuse des formes de balisage pourtant courantes. `<br/>` est le seul tag fiable dans ce contexte. Couleur/taille : passer par les propriétés du contrôle, pas par du balisage dans la chaîne.

### 4.13 Extraction de blocs config : ne pas chercher `};` par `index()`

Chaque ligne de tableau se termine par `};` (`colorText[] = { ... };`). Chercher le premier `};` coupe la classe trop tôt. Compter les accolades en ignorant commentaires et chaînes.

### 4.14 Un checker doit distinguer « affiché » de « câblé »

Un contrôle présent dans la config n'est pas forcément câblé. Un `displayCtrl` dans une boucle ne compte comme câblage que si la boucle attache un handler. Les checkers doivent avoir un test positif et un test négatif.

### 4.15 Préprocesseur SQF : formes refusées à la compilation

Certaines formes passent en relecture mais sont refusées au chargement. Le contournement fiable : calculer sur une ligne, utiliser sur la suivante.

```sqf
// Fragile ou refusé selon contexte
private _t = format ["%1", _n];
private _i = lbAdd _lbB _t;
if (_at >= 0) then { lbSetCurSel _lbB _at; };

// Forme robuste
_t = format ["%1", _n];
_lbB lbAdd _t;
if (_at >= 0) then { _lbB lbSetCurSel _at; };
```

Règles pratiques :

- Éviter les littéraux complexes comme arguments directs de `private` dans les formes fragiles.
- Une commande à deux opérandes n'est pas assignée comme une commande à un opérande.
- Un `private` écrit après un bloc peut être fragile ; déclarer les variables au bon scope.
- `sqf_lint`, `tsc` et l'autotest ne couvrent pas tout. Le RPT est la source de vérité après un build.

### 4.16 `forEach` : `_x` est l'élément courant

```sqf
{ private _cid = _x getOrDefault ["clientId", ""]; } forEach _cache;
```

Ne pas renommer mentalement `_x` sans utiliser la syntaxe appropriée. Un `for "_i" from ... to ...` évite cette ambiguïté quand on veut un index.

### 4.17 Un test qui partage une file ne peut pas juger une opération isolée

`EEM_applyQueue` est une FIFO. Dans l'autotest, un bloc peut consommer une op antérieure. Si un test dépend d'une file partagée, le verdict peut être impossible à isoler. Dans ce cas : SKIP mesuré, pas FAIL inventé, pas PASS optimiste.

Corollaire : un test ne doit pas laisser traîner des entités ou un état qui corrompt le scénario suivant.

### 4.18 `allowedHTMLLoadURIs` : chaque entrée est une regex

Un antislash simple peut provoquer `regex_error`. Doubler les antislashs ou utiliser `/`. Le RPT ne nomme pas toujours l'entrée fautive.

### 4.19 Un `};` en trop dans `config.cpp` peut invalider tout l'addon

Symptôme moteur : `Config : some input after EndOfFile`. Le linter doit vérifier le fichier entier.

### 4.20 `all3DENEntities` : l'objet est à l'index 0

Mesure RPT : l'objet est à l'index 0, pas 6. Une constante d'index lue dans le moteur se mesure avant d'être codée.

### 4.21 `connect()` ne doit pas répondre `ok` avant l'état réel

Un `ok` de réception n'est pas un `ok` d'exécution. Si la socket n'existe pas, l'action doit échouer visiblement. Ne pas afficher un succès sur un accusé de réception.

### 4.22 `preInit` ne tourne qu'au démarrage d'un monde

Un watcher lancé depuis `preInit` ne vit pas sur le menu principal. Le hook menu principal passe par `preStart`.

### 4.23 Panneau web : une seule requête en vol par vue

Sous rafale de rafraîchissements, jeter toute réponse "périmée" peut bloquer l'UI sur `Loading`. Règle : une requête en vol par vue ; si un rafraîchissement arrive entre-temps, le rejouer après.

Corollaires :
- Une action n'est faite que quand le serveur le confirme.
- `appendChild` ne prend qu'un nœud. Tester le comportement réel, pas seulement l'absence d'exception.

### 4.24 Deux instances d'Arma sur un PC : limité

Mesures réelles : deuxième instance fragile, `-client` sans interface, focus perdu = chargement qui cale, profil neuf = écran Welcome. Les vrais tests multijoueur demandent deux PC. Un seul PC prouve au mieux : serveur + un Arma réel + un pair scripté.

### 4.25 Intention de lancement : contrat de champs

Fichier : `%LOCALAPPDATA%\EEM\intents\<profil>.json` (`default.json` par défaut). Champs attendus : `role`, `serverUrl`. Un nom de champ écrit par un outil et lu par un autre est un contrat ; le tester des deux côtés.

### 4.26 Aperçu Eden (« Jouer ») remplace l'espace de mission

Au retour d'un aperçu Eden, l'état mission peut être neuf ou remplacé, et `init3DEN` ne se redéclenche pas forcément.

Règles :
- Tout ce qui doit survivre à un aperçu va dans `uiNamespace`.
- Ne jamais stocker un `CONTROL` ou `DISPLAY` dans `missionNamespace`.
- Ne pas appeler `connect` au retour si le transport est déjà actif ; réutiliser le socket et renvoyer le join.
- Les handlers qui peuvent exister en double passent par `EEM_fnc_ehOnce`.

### 4.27 `sleep` peut rester immobile dans Eden pendant que les frames tournent

Des boucles schedulées ont été observées immobiles pendant que l'UI continuait à tourner. Règles :

- Dans Eden et les écrans, attendre avec `uiSleep`, pas `sleep`.
- Ce qui ne doit pas dépendre d'un thread schedulé passe par la pompe/frame.
- Le garde-fou de lancement envoie la demande via un chemin unique (`fn_intentRequest`) pour éviter les doublons.

## 5. Vérifier avant de conclure

```bash
# Tests protocolaires
node tests/run.ts

# Typecheck serveur
cd server && ./node_modules/.bin/tsc --noEmit -p tsconfig.json

# Sécurité
node security/gate.test.mjs
node security/semgrep-sqf.test.mjs

# Forme des modules
node tools/module_shape.cjs

# Lint SQF / config
node tools/sqf_lint.cjs
node tools/config_lint.cjs

# PBO
python tools/pack_pbo.py

# Build autotest
python tools/pack_pbo.py --force-autotest
```

Règles importantes :

- **`EEM_test_run` n'existe pas.** Le déclencheur autotest est l'ouverture d'Eden avec le build `@EEM-TEST`.
- Ne pas conclure qu'un correctif SQF marche parce qu'il « a l'air correct ».
- Un `DONE` Arma sans erreur RPT est la preuve minimale côté moteur. Sans `DONE`, on prouve seulement que l'addon charge ou que les checks statiques passent.
- Les scénarios relayés/simulés prouvent la convergence serveur, pas le comportement Eden réel.

## 6. État mesuré et limites connues

Le dernier run réel consigné avant le dock natif 0.4.1 datait du 2026-10-06 :

```text
DONE pass=67 fail=0 skip=3 failed=[]
  AT16b missionRestore SKIP  (moteur ne persiste pas)
  AT17  pair           SKIP  (aucun pair attaché)
  AT39c localEntityUntouched SKIP  (aucun objet Eden dans la scène)
```

Ce résultat n'est pas une preuve pour les versions plus récentes. Les checks structurels peuvent être verts sans run Arma récent.

Non vérifié tant qu'il n'y a pas de run réel dédié :

- Fantôme live (drag/sélection, `live.update`, 10 Hz) entre deux vrais clients Arma.
- Étapes menu principal -> Eden et ouverture sur le terrain de l'intention.
- Corrélation par identifiant de requête.
- Tout test à deux joueurs réels (deux PC).
- Cas autotest ajoutés après le dernier run consigné.

## 7. Fichiers à ne pas éditer à la main

| Fichier / dossier | Pourquoi |
|---|---|
| `build/` | Généré |
| `security/reports/*` | Généré par workflows, sauf `.gitkeep` |
| `server/node_modules/` | Dépendances dev |
| `tests/RESULTS.md` | Généré par `node tests/run.ts` |
| `*.pbo` | Binaire |

## 8. Commits et changements

- Un sujet, un changement.
- Message impératif, sans point final.
- Corps du commit : expliquer le pourquoi, pas le quoi.
- Pas de commit/push/merge sans demande explicite.
- Pas de secret dans le dépôt.
- Ne pas signer sans demande explicite.

Montée de version : préparer les notes `docs/releases/vX.Y.Z.md` et `vX.Y.Z.fr.md` à partir de l'historique réel. `node tools/new_release_notes.cjs X.Y.Z` peut générer le squelette.

## 9. Où regarder

| Question | Fichier |
|---|---|
| Construire / installer | `docs/BUILD.md` |
| Syntaxe SQF / TS / config | `docs/REFERENCE.md` |
| Architecture / flux | `docs/ARCHITECTURE.md` |
| Protocole | `docs/PROTOCOL.md` |
| Conflits | `docs/CONFLICTS.md` |
| Branches / merge | `docs/BRANCHES.md` |
| Tests | `docs/TESTING.md` |
| Runs Arma réels | `docs/3DEN_API_AUDIT.md` |
| CI / sécurité | `docs/ci-cd.md` |
| Guide utilisateur | `docs/GUIDE.md` |
| Contribuer | `docs/CONTRIBUTING_GUIDE.md` |
| Dépannage | `docs/TROUBLESHOOTING.md` |
| Reste à faire | `docs/TODO.md` |
| Workshop | `docs/WORKSHOP.md` |
| Launcher | `docs/LAUNCHER.md` |

## 10. La porte de sécurité se teste elle-même

```bash
node security/gate.test.mjs
node security/semgrep-sqf.test.mjs
```

`security/gate.mjs` décide du passage de la porte. Les scanners fournissent des signaux ; la décision est codée, versionnée et testée.

Les règles SQF sont particulières : Semgrep n'a pas de langage SQF, donc `security/semgrep-sqf.yml` utilise `generic` + `pattern-regex`. Ce sont des règles texte, avec faux positifs et angles morts connus. `semgrep-sqf.test.mjs` doit prouver les deux sens : la règle tire sur le cas fautif et reste silencieuse sur la forme corrigée. Toute règle SQF ajoutée doit venir avec ses tests.
