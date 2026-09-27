# REFERENCE — EEM

Explications de syntaxe et d'API, avec les raisons derrière chaque règle. Ce
document ne remplace pas la documentation d'un outil : il explique **pourquoi ce
projet est écrit comme il l'est**, et où aller chercher l'information
officielle.

Pour construire : [`BUILD.md`](BUILD.md). Pour les conventions :
[`../AGENTS.md`](../AGENTS.md).

---

## 1. TypeScript exécuté sans build

### Le mécanisme

Depuis Node 22.18, `node fichier.ts` fonctionne : Node **retire les annotations
de type** et exécute le reste. Ce n'est **pas** une transpilation.

Source : <https://nodejs.org/api/typescript.html>

La distinction n'est pas cosmétique. En transpilation, un type disparaît et le
reste du module est réécrit. En retrait pur, seuls les artefacts de type sont
supprimés, et **rien d'autre n'est touché**.

### Ce que ça interdit

```ts
// ❌ SyntaxError à l'exécution
export const PORT = 8090;
export class Session { }

// ❌ non géré par le retrait de types
import fs = require('node:fs');

// ❌ transformés en code, donc rien à retirer proprement
enum OpType { Create, Update }
namespace EEM { }
```

`export const` échoue pour une raison précise : dans un module ESM exécuté
directement, `export` est une déclaration de niveau module que le retrait de
types ne touche pas, alors qu'elle est interdite dans ce contexte. Le module
n'est donc pas exécutable.

### Le motif du dépôt

```ts
import type { Session } from './types';   // type : Retention pure, sûre
const fs = require('node:fs');            // valeur : CJS
exports.start = function (opts) { … };    // pas de export const
```

Ça fonctionne **à la fois** sous `tsc --noEmit` et sous `node fichier.ts`, ce
qui est exactement ce qu'il faut puisque les deux sont exécutés.

### Pourquoi pas `import` ESM pour les valeurs

Un `import` de valeur serait réécrit par TypeScript, donc invisible au retrait
de types, et le module deviendrait ESM — donc plus de `exports`, donc
`security/gate.mjs` et les tests ne pourraient pas l'importer sans ceremony.
D'où le CJS en exécution.

### `interface` exportée

`export interface` est sans danger : l'interface est un pur type, entièrement
effacée. C'est le seul `export` sûr. Le dépôt l'utilise pour les types partagés
dans `server/src/types.ts`.

---

## 2. SQF — six pièges, six explications

Arma 3 Command Scripting Language. Manuel : page `SQF Syntax` de la wiki
B.I. (§11 pour les liens).

### 2.1 `sort` n'a pas de forme Command

```sqf
// ❌ compile, ne fait rien du tout
_array = sort _array;

// ✅ la seule forme
_array = _array sort true;
```

`sort` est un **opérateur unaire**, pas une commande. En Command Script, il
s'applique au membre de gauche. Écrire `sort _array` est analysé comme un appel
de fonction nommé `sort` avec `_array` en argument — un nom inconnu, qui ne
fait rien sans erreur.

Trouvé trois fois dans `fn_stateDigest.sqf`. Conséquence : le digest d'état
était du code mort, et `menuVerify` ne vérifiait rien.

**Règle :** une liste d'opérateurs unaires SQF est courte et vaut la peine
d'être apprise par cœur. `sort`, `count`, `apply`, `select`, `params`.

### 2.2 `get3DENMissionAttribute` renvoie `nil`, pas `""`

```sqf
// ❌ lève une erreur de type si l'attribut n'existe pas
if ((get3DENMissionAttribute _attr) != "") then { … };

// ✅
private _v = get3DENMissionAttribute _attr;
if (!isNil "_v") then { … };
```

Un attribut absent n'est pas une chaîne vide, c'est `nil`. Et **`nil` dans une
condition est une erreur**, pas un faux. L'opérateur `if` exige un booléen ;
fournir `nil` échoue.

D'où la double étape : extraire dans une variable, tester avec `isNil`. C'est
une exigence du langage, pas une précaution de style.

### 2.3 `\"` n'existe pas en SQF

```sqf
// ❌ la chaîne contient littéralement un antislash
_tip = "Sets a \"quoted\" value";

// ✅ on double les guillemets
_tip = "Sets a ""quoted"" value";

// ✅ ou apostrophes simples, quand il n'y a pas d'apostrophe à gérer
_tip = 'Sets a "quoted" value';
```

Le SQF n'a pas d'échappement antislash. Un `"` à l'intérieur d'une chaîne se
double. Le même piège existe dans `config.cpp` (§3), avec des conséquences
bien plus graves.

### 2.4 `if (_this select 3)` ne teste pas un booléen

```sqf
// ❌ compare 0, pas false
if (_this select 3) then { _doRemove = true; };

// ✅
_doRemove = ((_this select 3) isEqualTo true);
```

`if` convertit en booléen avec la **comparaison à zéro**. Donc `1` est vrai,
`2` est vrai, et surtout `false` vaut `0` et donc… faux, ce qui a l'air de
marcher. Le piège n'apparaît donc qu'avec les autres types de drapeaux.

C'est le bug le plus coûteux de la session : **toute** transformation et tout
attribut distant étaient un no-op silencieux. `fn_setAttrSafe.sqf` était
correct ; l'appelant ne lui passait pas un booléen. Un test vert ne l'a pas vu,
parce que le test appelait la fonction correctement.

**Règle :** ne jamais faire transiter un drapeau par `select` sans
`isEqualTo true`. Drapeaux : `params` nommés, ou `createHashMap`.

### 2.5 `sleep` hors d'un thread schedulé

```sqf
// ❌ error "sleep not allowed" in non-scheduled context
sleep 2;

// ✅
[] spawn { sleep 2; … };
```

`sleep` suspend la thread courant. En contexte non schedulé — un handler
d'événement, un callback d'UI — le moteur refuse, parce que le thread n'a pas
d'renvironnement d'exécution pour reprendre.

`[] spawn` crée un thread schedulé, qui a le droit de dormir.

C'est pour ça qu'AT17 a dû être déplacé dans un `spawn`.

### 2.6 `set3DENMissionAttribute` : une section, pas un tableau

Le piège le plus vicieux du lot, parce qu'il est **asymétrique** :

| Sens de lecture | Ce qu'il faut passer |
|---|---|
| attribut → valeur | **tableau** `[section, value]` |
| valeur → attribut | **chaîne** `"section"` |

Écrire un tableau là où une chaîne est attendue est **silencieusement accepté**.
L'écriture échoue, sans erreur, et l'attribut reste à sa valeur par défaut. Un
test « ne montre » rien.

Trouvé dans `fn_restoreSnapshot.sqf`, manifesté par AT16b.

**Règle :** en cas d'ambiguïté d'API 3DEN, lire la page de la wiki avant
d'écrire. `docs/3DEN_API_AUDIT.md` §9 tient la liste des API corrigées de cette
façon.

### 2.7 Ce que SQF n'a pas, en un coup d'œil

| Cherché | Disponible | Équivalent |
|---|---|---|
| échappement `\"` | non | doubler `""`, ou `'` |
| `isNil` sur une valeur | oui | mais il faut passer le **nom** : `isNil "_v"` |
| `Object.keys` | non | `allVariables`, `keys` sur HashMap |
| méthode de tableau `push` | oui | `pushBack`, `deleteAt`, `append` |
| `switch` à expressions | non | chaîne de `if`/`elseif` |
| `null` | non | `nil` |

---

## 3. `config.cpp` — le langage de configuration

Arma lit ce fichier avant tout le reste. Une erreur ici empêche le chargement
de **tout l'addon** : pas de SQF, pas de dialogue, pas d'autotest.

### 3.1 Pas d'échappement antislash

```cpp
// ❌ fait échouer le chargement de l'addon
tooltip = "Sets a \"quoted\" value";
```

Le parseur lit l'antislash comme un fin de chaîne. Le reste de la ligne est
interprété comme du code, et l'addon ne se charge pas. Déjà présent dans
`config.cpp` et `fn_menuBranchMerge.sqf`.

### 3.2 Les tableaux s'étendent, ils ne se remplacent pas

```cpp
class Tools {
    items[] += { "EEM_Folder" };   // ✅ ajoute à l'hérité
};
```

`+=` étend le tableau hérité. `=` le remplacerait et casserait le menu natif.

### 3.3 Une référence non résolue casse tout

Dans `ctrlMenuStrip`, `items[]` référence d'autres `class` **par nom**. Si un
nom ne correspond à aucune classe déclarée, la config ne se charge pas.

C'est exactement le piège que le projet a franchi : quatre entrées de branche
étaient **déclarées** mais absentes de `items[]`. Résultat : toute la Phase 12
était injoignable depuis l'interface, sans la moindre erreur.

La parade est mechanicale, pas visuelle :

```powershell
# chaque nom de items[] doit exister comme class
node tools/check_dialog.cjs
```

`tools/check_dialog.cjs` vérifie les `idc`. Un script rapide sur le même
principe vérifie les `items[]` et les appels `EEM_fnc_*`.

### 3.4 Les `idc` sont un contrat

`fn_menuOnLoad` câble 40–44. `fn_menuRefresh` remplit 12, 13, 14, 20, 30, 17.
Un `idc` renommé casse silencieusement un bouton, parce que `displayCtrl`
renvoie `null` et que le handler n'est jamais attaché.

### 3.5 Sous-menus de `ctrlMenuStrip`

`ctrlMenuStrip` supporte **un niveau** d'imbrication, ce dont le jeu de base
dépend. C'est ce qui permet de ramener 13 entrées à 6.

Il n'existe pas de séparateur natif. Ajouter une entrée « ——— » sans `action`
produirait exactement le bouton mort que le projet cherche à supprimer.

---

## 4. JSON — le sous-ensemble du protocole

Protocole complet : [`PROTOCOL.md`](PROTOCOL.md).

### 4.1 Écrit à la main des deux côtés

Le SQF n'a pas de bibliothèque JSON : `fn_jsonParse` en implémente une. Le
serveur a l'objet natif, mais écrit aussi à la main pour rester symétrique.

Conséquence : `fn_jsonEscape` existe et **doit** être utilisé pour toute
donnée utilisateur. Le comparer au natif :

| SQF | JSON |
|---|---|
| `jsonEscape` | `JSON.stringify` sur une chaîne |
| `jsonParse` | `JSON.parse` |

### 4.2 Un bug d'échappement trouvé cette session

Dans `fn_menuBranchMerge.sqf`, le nom de branche était inséré **cru** :

```sqf
// ❌
private _body = format [',"name":"%1"', _name];

// ✅
private _body = format [',"name":"%1"', ([_name] call EEM_fnc_jsonEscape)];
```

Un nom contenant `"` produisait du JSON malformé, et la trame était **jetée en
silence**. Les fonctions sœurs `menuBranchCreate` et `menuBranchSwitch`
faisaient déjà l'échappement ; celle-ci avait été oubliée.

### 4.3 Règle de compatibilité

Le protocole est `v:1` et **additif**. Un champ inconnu est ignoré, jamais
refusé. Retirer ou renommer un champ casse la compatibilité ; en ajouter un ne
la casse pas. C'est une contrainte de conception, pas une préférence
(`AGENTS.md` §2).

---

## 5. Le format PBO

Écrit par `tools/pack_pbo.py`, 97 lignes, sans dépendance.

### 5.1 Structure

Un PBO est une suite d'entrées : un chemin, une taille, les octets. L'ordre
n'importe pas, **sauf** pour le préfixe.

### 5.2 `$PBOPREFIX$`

C'est la première entrée, et c'est elle qui fait qu'Arma monte le dossier en
`@EEM`. Valeurs autorisées : `e`, `v`, `z` suivi du nom court. Ici `eem`.

```text
packed 97 files (+$PBOPREFIX$=eem) -> build\@EEM\addons\eem.pbo
```

### 5.3 `mod.cpp`

```cpp
#include "pbo\core\functions.hpp"
```
C'est le descripteur standard. Généré par le packer.

### 5.4 Pourquoi ne pas utiliser un outil de PBO existant

Un outil de la communauté fait la même chose et serait plus battle-tested. Deux
raisons de ne pas l'ajouter : le projet n'a pas de dépendance runtime, et le
format tient en quelques dizaines de lignes. Si un jour la génération du
`mod.cpp` ou la gestion du chiffrement d'un PBO signé devient nécessaire, il
faudra prendre un outil — pas réécrire.

---

## 6. Le transport `callExtension`

Point d'entrée : `extension/eem_extension.cpp`, spécifié dans
`extension/EEM_EXTENSION_SPEC.md`.

Arma expose une extension sous forme de DLL ; le SQF appelle
`"nom" callExtension ["args"]`, et la DLL reçoit une chaîne. C'est le canal.

Le transport a été **vérifié en jeu** : `%TEMP%\EEM_traffic.log` montre un
échange `presence.state` / `presence.update` vivant entre Eden et le serveur.
C'est un fait mesuré, pas une intention.

Limite : une DLL ne s'embarque pas dans un PBO comme un `.sqf`, ce qui est le
bloqueur de distribution du Workshop (`WORKSHOP.md`).

---

## 7. API 3DEN utilisée

Journal complet, avec dates et preuves :
[`3DEN_API_AUDIT.md`](3DEN_API_AUDIT.md).

### 7.1 Page vérifiée pendant ce projet

- `Eden Editor: Setting Attributes` —
  <https://community.bistudio.com/wiki/Eden_Editor:_Setting_Attributes>
  Utilisé pour confirmer que `set3DENEntityAttributes` accepte une position
  brute. C'est ce qui a permis de conclure que le wrapper d'attributs, et non
  l'API, était fautif.

### 7.2 Commandes utilisées

| Commande | Rôle dans EEM |
|---|---|
| `current3DENOperation` | début d'une transaction de capture |
| `OnHistoryChange` | déclenche la capture (notificationsgrossières) |
| `all3DENEntities` | diff des entités |
| `set3DENEntityAttributes` | appliquer une transformation |
| `get3DENEntityAttributes` | lire l'état courant |
| `get3DENMissionAttribute` | attributs de mission |
| `set3DENMissionAttribute` | idem, avec la forme asymétrique (§2.6) |
| `get3DENLayerEntities` | entités d'un calque |
| `deleteEntity` | suppression |
| `createEntity` | création |
| `productVersion` | **indisponible** → `armaVersion` reste `0.0.0` |

### 7.3 Ce qui n'est pas fait

Aucun reverse engineering, aucune injection de DLL dans le jeu, aucun hook
mémoire. Uniquement l'API publique 3DEN. C'est une contrainte assumée : elle
limite ce qui est possible, et elle garantit que le mod ne casse pas quand
BIS change l'API.

---

## 8. Références de syntaxe

Index de la wiki B.I. : <https://community.bistudio.com/wiki/Main_Page>

Les pages utiles, par titre :

| Sujet | Page dans la wiki |
|---|---|
| Syntaxe SQF | `SQF Syntax` |
| Commandes | `Arma 3: Commands` |
| Variables | `PreProcessor` |
| HashMap | `HashMap` |
| PBO | `PBO File Format` |
| `mod.cpp` | `Arma 3: mod.cpp` |
| `CfgPatches` | `CfgPatches` |
| Config | `Config Syntax` |
| Contrôles | `RscDisplay` |
| Menu strip | `ctrlMenuStrip` |
| 3DEN | `Eden Editor` |

> Les liens profonds de la wiki bougent. Les titres ci-dessus sont stables ;
> la recherche de la wiki les trouve. Seuls les liens vérifiés pendant ce
> projet sont donnés en URL complète (§7.1, et les liens ci-dessous vérifiés
> par lecture).

Autres sources vérifiées :

- Type stripping Node — <https://nodejs.org/api/typescript.html>
- Registre Docker Hub, API tags —
  `https://hub.docker.com/v2/repositories/<namespace>/<repo>/tags/<tag>`
- SARIF 2.1.0 — <https://sarifweb.azurewebsites.net/>
- OWASP ZAP, scan de base en conteneur —
  <https://www.zaproxy.org/docs/docker/baseline-scan/> (vérifié 200 ; la page
  `.../desktop/addons/baseline-scan/` n'existe pas, ne pas la citer)
- Expressions GitHub Actions —
  <https://docs.github.com/en/actions/learn-github-actions/expressions>

> La wiki B.I. renvoie **403** aux requêtes automatisées. Les URL de la §7.1
> ont été lues dans un navigateur ; un script ne peut pas les revérifier.

---

## 9. Raccourcis SQF du dépôt

Les formes utilisées partout, pour les relire sans deviner :

```sqf
// Extraction typée
private _v = _hash getOrDefault ["key", default];
private _n = _arr param [0, 0, [0]];

// Test de nil : par NOM, jamais par valeur
if (!isNil "_v") then { … };

// Test de type
if (!(_x isEqualType "")) then { _x = ""; };
if (_x isEqualType "") then { … };

// Booléen strict
_b = ((_this select 3) isEqualTo true);

// HashMap
private _h = createHashMap;
_h set ["a", 1];
_h deleteAt "a";

// Thread
[] spawn { sleep 1; … };

// Diagnostic
diag_log text format ["[EEM] %1", _x];
systemChat format ["[EEM] %1", _x];
```

`diag_log text` est important : sans le modificateur `text`, les nombres
sérialisés en hexadécimal dans le RPT rendent les logs illisibles.
