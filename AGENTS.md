# AGENTS.md — conventions pour les agents qui travaillent sur EEM

Ce fichier s'adresse à un agent (ou un humain) qui reprend le projet sans
contexte. Ce qui suit n'est pas négociable : les pièges listés ici ont tous
coûté du temps réel.

---

## 1. Projet en une phrase

EEM est un mod Arma 3 pour l'éditeur Eden qui synchronise plusieurs
collaborateurs en temps réel : proprietes, objets, attributs de mission, undo/redo,
présence, et un modèle de branches façon Git. Un serveur Node fait autorité.

## 2. Les quatre interdits

1. **Ne pas modifier le protocole `v:1` de façon cassante.** Unknown → ignoré.
   Ajouter est correct, retirer ou renommer ne l'est pas.
2. **Ne pas faire confiance au client pour l'état.** Le serveur est
   autoritatif ; un client ne propose qu'une intention.
3. **Ne pas ajouter de dépendance runtime.** Zéro paquet npm en production.
4. **Ne pas commiter de secret, ni signer quoi que ce soit** sans demande
   explicite. Pas de `.pem`. Pas de `Co-Authored-By`.

## 3. TypeScript : le piège du type stripping

Node >= 22.18 exécute le TypeScript en **retirant les types**, pas en
transpilation. Conséquences non évidentes :

| Interdit | Pourquoi | Alternative |
|---|---|---|
| `export interface` dans un fichier exécuté |oki, erase-only, mais mélange des formes | voir ci-dessous |
| `export const x` / `export class` | **SyntaxError** : rien n'est retiré, et rien ne peut être ré-exporté en valeur depuis un module exécuté directement | `const x = …; export { x }` non — utiliser CJS `exports` |
| `import x = require('y')` | le retrait de types ne gère pas `import =` | `import … from` + `import type` |
| `enum` | transforme en code → rien à retirer proprement | unions de types |
| `namespace` | idem | un fichier par module |

**Le motif du dépôt : CJS à l'exécution, `import type` pour les types.**

```ts
// ✅ ce que fait le dépôt
import type { Session } from './types';
const server = require('node:http').createServer(…);
exports.start = function (opts) { … };
```

C'est inhabituel, et c'est délibéré : c'est la seule forme qui fonctionne à la
fois sous `tsc --noEmit` et sous `node fichier.ts` sans build.

**Ces deux erreurs ont été commises trois fois en une seule session**
(`logging.ts`, `discover.ts`, `armamods.ts`), chacune coûtant un échec
déroutant. `tsc --noEmit` les accepte toutes, donc la règle est vérifiée
mécaniquement :

```bash
node tools/module_shape.cjs    # attrape import de valeur, import =, export runtime
```

## 4. SQF : les cinq erreurs déjà commises

Toutes ont été trouvées en exécution réelle, pas en relecture. Lesmemoire.
Toutes ont ete trouvees en execution reelle, pas en relecture. Les cinq erreurs ci-dessous
sont toutes de la meme famille : un code qui compile, qui se charge, et qui ne fait rien.

```sqf
// ❌ compile, ne fait rien
_array = sort _array;
// ✅ la seule forme
_array = _array sort true;
```

Trouvé 3 fois dans `fn_stateDigest.sqf`. Le digest d'état était donc du code
mort : `verify` ne vérifiait rien.

### 4.2 `get3DENMissionAttribute` renvoie `nil`, pas `""`

```sqf
// ❌ lève une erreur de type si l'attribut n'existe pas
if ((get3DENMissionAttribute _attr) != "") then { … };
// ✅
private _v = get3DENMissionAttribute _attr;
if (!isNil "_v") then { … };
```

`nil` dans un `if` est une erreur, pas un faux.

### 4.3 `\"` n'est pas un échappement en SQF

```sqf
// ❌ la chaîne contient littéralement un antislash
_tip = "Sets a \"quoted\" value";
// ✅ on double, ou on utilise les guillemets simples
_tip = "Sets a ""quoted"" value";
```

Présent dans `addon/config.cpp` et `fn_menuBranchMerge.sqf`.

### 4.4 `if (_this select 3)` n'est pas un test booléen

```sqf
// ❌ 1 == true, mais 0 == false, et 2 == true… et surtout 0 traîne
if (_this select 3) then { _doRemove = true; };
// ✅
_doRemove = ((_this select 3) isEqualTo true);
```

C'est le bug le plus coûteux de la session : **toute** transformation ou
attribut distant était un no-op silencieux, parce que `_doRemove` restait
`false` et que le wrapper ne faisait rien. Un test vert ne l'avait pas vu :
`fn_setAttrSafe.sqf` était correct, l'appelant ne lui passait pas un booléen.

→ Règle générale : ne jamais passer un flag par `select` sans `isEqualTo true`.

### 4.5 `sleep` est interdit hors d'un thread schedulé

```sqf
// ❌ error "sleep not allowed" en contexte non schedulé
sleep 2;
// ✅
[] spawn { sleep 2; … };
```

C'est pour ça qu'AT17 a dû être déplacé dans un `spawn`.

### 4.6 `set3DENMissionAttribute` prend une section, pas un tableau

Le piège est asymétrique et c'est ce qui le rend vicieux :

| Sens de lecture | Ce qu'il faut passer |
|---|---|
| attribut → valeur | **tableau** `[section, value]` |
| valeur → attribut | **chaîne** `"section"` |

Écrire un tableau à l'envers est silencieusement accepté. Résultat : l'écriture
échouait sans erreur, l'attribut restait à sa défaut. Trouvé en
`fn_restoreSnapshot.sqf` et manifesté par AT16b.

> **Etat 0.4.1 : l'UI dans Eden n'est plus ni le dialogue a 95 controles ni le
> panneau HTML.** C'est un **dock natif** (classes derivees des `ctrl*` d'Eden,
> chaque bouton porte son `action` -> `EEM_fnc_dockAct`), **genere** par
> `tools/gen_dock.cjs` entre les marqueurs `EEM-UI-BEGIN` / `EEM-UI-END` de
> `addon/config.cpp`. **On edite le generateur, jamais le bloc** (`node
> tools/gen_dock.cjs`, puis `--check` pour verifier). Gardes : `node
> tools/dock_geometry.cjs` (libelles EN+FR contre la largeur des controles) et
> `node tools/check_dialog.cjs` (cablage : un `case` dans `fn_dockAct.sqf` par
> bouton ; `--selftest` prouve que le checker sait echouer). Les §4.11 a 4.15
> ci-dessous decrivent les anciens ecrans : **leurs lecons restent valables**
> (`findDisplay` dans `onLoad`, `createDialog` rend un booleen, balisage
> `RscStructuredText` refuse, preprocesseur SQF, « affiche » n'est pas « cable »),
> pas leurs numeros d'idc ni leurs controles. Le panneau web du §4.23 et
> `CT_WEBBROWSER` (§4.18) ne sont plus l'interface d'Eden.

### 4.11 Le dialogue ne s'activait pas du tout (cause racine du "rien ne marche")

Trois fautes empilees, chacune invisible sans une capture ou un log RPT. Ce
sont elles, dans l'ordre, que le bouton Close ne faisait rien :

1. **`findDisplay <idd>` ne fonctionne PAS dans le `onLoad` d'un display.**
   Le display n'est pas enregistre au moment ou l'attribut `onLoad` s'execute.
   Le vieux code faisait `if (isNull _d) exitWith {};` : sortie **silencieuse**,
   aucun handler attache, aucun log. Et l'autotest passait parce qu'il appelait
   les fonctions directement au lieu de cliquer.
   -> `EEM_fnc_menuStatus` fait le `createDialog` puis cable dans un
      `[] spawn { waitUntil { !isNull (findDisplay 313831) }; ... }`.

2. **`createDialog` retourne un BOOLEEN, pas le display.** L'ecrire
   `private _d = createDialog ...; if (isNull _d) ...` donne :
   `Error isnull: Type Booléen, Objet, ..., Display (dialog) ... attendu`.
   -> ne jamais passer le retour de `createDialog` a `isNull`.

3. **Un `format` avec plus de `%N` que d'arguments leve**, et l'exception
   remonte la chaine d'appels. Ici : 7 placeholders pour 6 arguments dans
   `fn_menuAbout`, ce qui interrompait `menuTab` **avant** la fin du
   changement d'onglet et laissait les trois panneaux empiles.
   -> compter les `%N` a la main ne suffit pas ; le mettre en test.

Leonk est invisible en relecture. Ce qui l'a revele : le log dit
`menuWire: controls wired` alors que l'ecran montrait encore les trois
panneaux, donc l'echappement etait plus loin. Un `diag_log` de "je suis
arrive ici" vaut mieux qu'un `exitWith {}`.

**Corollaire pour les tests :** un test qui appelle une fonction
directement ne prouve pas que l'interface est cablee. `AT12`/`AT13` le
verifient désormais en passant par `createDialog`, et `AT13` verifie le
CONTRAT (les 17 controles attendus existent) au lieu d'un `lbSize` sur un idc
qui changeait a chaque refonte. Un test couple a une numerotation casse des que
le layout bouge — c'est l'inverse de l'usage d'un test de non-regression.

### 4.10 `config.cpp` : trois pièges du parseur, tous mesurés en jeu

Le parseur de config d'Arma ne dit pas **où** est l'erreur : il dit ce qu'il a
compris, ce qui est souvent trompeur.

| Erreur | Message du moteur | Correctif |
|---|---|---|
| `class RscText;` déclaré deux fois | `.RscText: Member already defined` | une seule déclaration, juste avant `RscDisplayEEM` |
| accolade fermée par `]` au lieu de `}` | `/Controls/EEM_Pass/EEM_HostTopic/…/: Missing '}'` — un chemin de nesting, 20 lignes après la faute | `node tools/config_lint.cjs` |
| `RscCombo` avec `class Items` imbriqué | `Config: 'c' after class Items` | évité : deux boutons **Public / Private** (idc 47 / 78) |

Le deuxième est le pire : **onze occurrences** de la même faute, introduites
d'un coup, et le moteur ne désignait qu'un chemin de nesting.
`tools/config_lint.cjs` compte les accolades du bloc `RscDisplayEEM` en
ignorant commentaires et chaînes, et signale le déséquilibre.

Le choix des deux boutons n'est pas qu'un contournement. Un choix à deux états
en boutons est plus lisible qu'un combo, et surtout l'état devient **explicite**
(`EEM_hostVisibility`, posé par `EEM_fnc_menuSetVisibility`) au lieu d'être
déduit de `lbCurSel`. Un état qu'on lit est vérifiable ; un état qu'on déduit ne
l'est pas.


## 4.12 Le balisage `RscStructuredText` est refuse par le moteur

Mesure en run reel le 2026-09-27, sur l'onglet ABOUT :

```
21:38:04 XML parsing error: empty attribute name in tag 'size',
         code: <size=1.15>ABOUT EEM</size><br/>...
21:38:04 XML parsing error: empty attribute name in tag 'color',
         code: <color='0.545,0.584,0.608'>...
```

Une erreur **par balise**, et le rendu affiche le texte brut. La forme du wiki
n'est pas ce que ce moteur accepte. Le seul tag suruve : `<br/>`.

Corollaire : `<color=...>` etant refuse, **une couleur par ligne est
impossible dans un seul controle**. D'ou la refonte de ABOUT en 14 `RscText`
(50, 100-103, 110-114, 120-124), chacun avec son `colorText[]`. C'est moins
elegant qu'une chaine unique et c'est la seule forme qui rend.

Et surtout : `EEM_lbcdontload` est une **directive de preprocesseur**. Ecrire
son nom dans une chaine ne produit aucun saut de ligne a l'execution. Il n'y a
pas de constante `newline` en SQF ; un retour a la ligne se fait par un
controle, ou par un caractere reel insere dans la chaine.

-> Regle : dans un `.sqf`, une couleur ou une taille passe par les proprietes
du controle, jamais par du balisage. Raison measurable en RPT, pas une
preference.

## 4.13 Chercher `};` dans un bloc de config : le piege du `index()`

```python
k = text.index('};', j) + 2   # ❌ coupe le bloc en plein milieu
```

Chaque valeur d'un bloc de config **se termine par `};`** :
`colorText[] = {0.761, 0.788, 0.804, 1};`. Donc `index('};')` trouve la
**premiere ligne de couleur** de la classe, pas sa fin. Le resultat : la
classe perd son `{`, il reste un `};` orphelin, et `config_lint` accuse
`min depth -1`. C'est exactement le symptome du §4.10, ligne 2, et il revient
parce que la meme idee（「 chercher le `};` de fin de bloc」) est fausse dans
ce contexte.

-> Compter les accolades pour extraire une classe, et mettre des `{}` (ou des
`()`) autour de tout `index()`/`substring()` quand le separateur peut
apparaitre a l'interieur.

## 4.14 Un checker doit distinguer « affiche » de « cable »

`tools/check_dialog.cjs` detecte les boutons qui rendent mais ne font rien
(le bug « Close ne fait rien »). En ajoutant les 8 pastilles de couleur, la
recherche litterale `displayCtrl 90` a signale 8 boutons morts alors qu'ils
etaient cables par une boucle `displayCtrl (90 + _i)`. Deux fautes successives,
 instructive :

1. **`buttons` venait d'une regexp, donc ses entrees etaient des chaines ;
   `expandLoopedIdcs` produisait des nombres.** `Set.has` compare en
   SameValueZero : `has("90")` est `false` contre un `Set` contenant `90`. Les
   deux codes « fonctionnaient » et le resultat etait faux dans les deux sens.
   -> `Number()` des deux cotes, jamais faire confiance a l'appelant.
2. **Compter un `displayCtrl` dans une boucle comme un cablage.** C'etait
   trop laxiste : `fn_menuShowYou` repint les memes pastilles pour montrer
   laquelle est choisie, donc supprimer le vrai handler de fil passait quand
   meme. Une boucle ne compte que si elle contient `ctrlAddEventHandler`.

Le test negatif compte autant que le test positif : `for "_i" from 0 to 6` doit
faire echouer le checker sur l'idc 97. Un checker qu'on n'a jamais vu
echouer est un checker qu'on ne peut pas croire.


## 4.15 Ce que le preprocesseur SQF refuse vraiment, mesure en sept builds

Toutes ces formes ont ete ecrites, empaquetees, et **refusees a la compilation**
avec le meme message : `Error in expression` puis `Error ; manquant`, et le
fichier entier ne charge pas. Le RPT est la seule source de verite ici : aucune
relecture ne les distingue de code correct.

Le contournement, dans tous les cas, est le meme : **calculer sur une ligne, puis
utiliser sur la suivante.**

```sqf
// ❌ refuse, sept fois de suite
private _m = ["  ", "* "] select (_n == _cur);   // litterEAU cible d'un select
lbSetText _lbB _i ("* " + _n);                    // litterEAU cible d'un +
private _t = format ["%1", _n];                   // litterEAU en argument d un private
lbAdd _lbB (format ["%1", if (_x) then {1} else {0}]);  // if comme expression
lbAdd _lbB (format ["%1", (_x select 0)]);        // select parenthese entre virgules
private _i = lbAdd _lbB _t;                       // commande a deux operandes
lbAdd _lbB (format ["%1 %2", _a, _b] );           // sur plusieurs lignes

// ✅ la forme qui passe, et c est celle du depot
_m = format ["%1", _n];            // affectation simple, litterEAU en argument
lbAdd _lbB _m;                     // la commande recoit un operande simple
if (_n == _cur) then { _m = "* " }; // if en INSTRUCTION, pas en expression
```

Trois distinctions qui expliquent pourquoi le code existant marche et le nouveau
non :

1. `private _d = findDisplay 313831;` fonctionne partout. `private _t = format
   [...]` echoue. La difference n est pas la commande, c est **le littereau entre
   crochets comme argument d une affectation `private`**.
2. Une commande a un seul operande (`findDisplay`, `toUpper`) s assigne bien. Une
   commande a deux operandes (`lbAdd _lbB _t`) ne s assigne pas a un `private`.
3. `fn_menuBranches` du depot fait `_line = _line + format [...]` : une
   affectation sans `private`, avec le littereau comme argument. C est exactement
   la forme qui marche, et c est pourquoi le code existant n a jamais bute la.
4. **Une commande a deux operandes, dans un bloc `then`, echoue aussi.**

```sqf
// ❌ deux operandes dans un bloc
if (_at >= 0) then { lbCurSel _lbB _at; };
// ✅ une seule, comme dans fn_menuShowLobbies
if (!isNull _list) then { lbClear _list; };
```

5. **Un `private` ecrit APRES un bloc n est pas fiable.** La meme ligne passe
   en tete de fonction et echoue apres un `forEach`.

```sqf
private _at = -1;                                   // en tete : scope fiable
_at = missionNamespace getVariable ["EEM_gitAt", -1];   // apres un bloc : refuse
```

-> Les seules listes SQF qui ont compile dans ce depot sont celles qui ecrivent
`_list lbAdd format [...];` sur une seule instruction. Reprendre ce gabarit
tel quel plutot que d inventer une variante.

**Le piege qui fait perdre une session entiere :** `sqf_lint` ne voit aucun de
ces cas, `tsc` ne voit pas le SQF, et l autotest ne voit que ce qu il teste. Le
dialogue peut avoir 95 idc distincts, une geometrie verifiee, un DIALOG OK et
une fonction morte. **Rien ne l apprendra tant qu un run reel n aura pas charge
le fichier.** Le RPT, lui, dit `File eem\functions\fn_X.sqf..., line 57` a chaque
essai - c est la seule sortie qui distingue une forme valide d une forme refusee.

-> Ecrire le SQF des controles de liste comme ci-dessus, et **lire le RPT apres
chaque build**. Sept tentatives pour connaitre ces formes, c est trop cher pour
le reproduire.
## 4.16 The SQF `foreach` exposes a parameter named `_x`

```sqf
{ private _cid = _x getOrDefault [...]; ... } forEach _cache;
```

Donc dans le corps, `_x` est le **courant**, pas la variable exterieure. Si
le `forEach` fournit un nom, l'element est `_x` par defaut. Ecrire `forEach
_c` et puis utiliser `_c` dans le corps lit la mauvaise variable — ou, si
`_c` n'existe pas, leve `Variable undefined`.

-> Ne pas nommer un `forEach` et utiliser un autre nom dans le corps. Le
`for "_i" from ... to ...` avec `ctrlAddEventHandler` n'a pas ce probleme :
`_this` y est le controle, ce qui est ce qu'on veut.


Quatre de ces bugs étaient invisibles à la lecture et visibles à l'exécution.
La règle :

```bash
# 1. tests protocolaires — rapide, à faire systématiquement
node tests/run.ts

# 2. typecheck
cd server; ./node_modules/.bin/tsc --noEmit -p tsconfig.json

# 3. les tests de sécurité
node security/gate.test.mjs
node security/semgrep-sqf.test.mjs

# 3b. forme des modules exécutables (CJS + import type, cf §3)
node tools/module_shape.cjs

# 3c. structure SQF (parenthèses, accolades — cf §4.7)
node tools/sqf_lint.cjs

# 4. structure config (accolades du dialogue)
node tools/config_lint.cjs

# 5. packer
python tools/pack_pbo.py

# 6. build de test : SEULE façon de déclencher l'autotest
python tools/pack_pbo.py --force-autotest

# 7. dans Arma : ouvrir Eden (le build @EEM-TEST lance l'autotest tout seul)
#    NE PAS utiliser -exec EEM_test_run : cette fonction n'existe pas.
```

**`EEM_test_run` n'existe pas dans l'addon.** Aucune commande ne peut l'appeler.
Le seul déclencheur est l'ouverture d'Eden avec le build `@EEM-TEST`, qui force
le crochet de `init3DEN.sqf` à `if (true) then`. C'est aussi pour ça qu'Eden
s'ouvre tout seul sur cette machine : le profil de test le mémorise. Sinon il
faut naviguer par l'interface.

Ne pas conclure qu'un correctif SQF marche parce qu'il « a l'air correct ».
`AT18b` a isolé le bug `setAttrSafe` ; sans lui, la cause était introuvable.

### 4.17 Un test qui partage une file ne peut pas juger une operation isolee

`EEM_applyQueue` est une FIFO : un `collect3DENHistory` par op pushed, un
pop par block ouvert. L'invariant suppose que le n-ieme block consomme le
n-ieme op. C'est vrai, et c'est aussi ce qui rend le test **AT15c
(`redo`) injugeable a l'interieur de l'autotest** : le run a deja push des
creates depuis AT6 et AT14, donc le block qui finit par tourner peut consommer
un op anterieur au lieu de celui du redo.

Mesure, deux runs reels du 2026-09-28 :

```
[ EEM] applyCreate ok uuid=ent_2da8424c...     <- l'op applique
[ EEM-AT] uuid sous test = ent_0f7eeb36...     <- le redo
```

`fn_redoMyLast.sqf` ligne 12 fait bien
`_op set ["entityId", _orig get "entityId"]` : le redo **conserve**
l'identite. C'est donc la file qui a servi un autre op, pas le redo qui a
perdu l'id.

Second piege, indépendant : `fn_restoreSnapshot.sqf` ligne 30 remplace
`EEM_uuidToEden` par une map neuve. **AT16 passe entre le redo et la
verification**, donc meme avec un redo parfait et isole, la map serait vide.
Le test aurait echoue dans les deux sens.

-> Consequence : `AT15c` est **SKIP avec la mesure**, pas FAIL et pas PASS.
FAIL affirmerait un defaut produit que je ne sais pas demontrer ; PASS
exigerait de croire quelque chose que le log contredit. Ce qui le tranche : une
reproduction ciblee, une session, une entite, un undo, un redo, sans les cinq
autres tests dans la file.

Corollaire, et c'est le vrai gain : le nettoyage d'AT15c tournait **avant** que
le create differe n'atterrisse. Il ne supprimait donc rien, et la build
@EEM-TEST laissait un soldat dans la scenar de l'operateur a chaque run. Un
test qui corrompt ce qu'il mesure est plus mauvais qu'un test rouge.

### 4.18 `allowedHTMLLoadURIs` : chaque entree est une regex

Mesure le 2026-09-30 en ouvrant le panneau `CT_WEBBROWSER`. Les entrees de
`allowedHTMLLoadURIs` sont **compilees comme des expressions regulieres**. Un
antislash simple (`file:\EEM\...`) leve `regex_error` et rien ne se charge.

-> doubler l'antislash, ou utiliser `/`. Le RPT dit `regex_error`, pas le nom de
l'entree fautive : tester chaque entree seule.

### 4.19 Un `};` en trop dans `config.cpp` fait refuser TOUT l'addon

```
Config : some input after EndOfFile
```

Un `};` orphelin (reste d'un decoupage de bloc, cf. §4.13) ferme le fichier trop
tot. Le moteur ne charge pas l'addon, et ce n'est visible qu'au demarrage du jeu.
`tools/config_lint.cjs` verifie desormais **le fichier entier**, plus seulement
le bloc `RscDisplayEEM`. Un linter qui ne regarde qu'un bloc ne peut pas juger
le fichier.

### 4.20 `all3DENEntities` : l'objet est a l'index 0, pas 6

Mesure dans le RPT du 2026-09-29
(`shape all3DENEntities=[[1,["OBJECT"]],[1,["GROUP"]],...]`).
`EEM_kindsList` supposait 6 : tout soldat portait alors `kind="Group"` et
`create3DENEntity ["Group","B_Soldier_F",...]` ne cree rien, sans une ligne de
log. C'etait la cause de AT15c (§4.17 accusait la file a tort). Corrige le
2026-09-30, AT15c **PASS**.

-> Une constante d'index lue dans un moteur se mesure (`diag_log` de la forme)
avant d'etre codee. Et quand une cause est reputee « non isolable », c'est
souvent que la vraie cause n'est pas encore trouvee.

### 4.21 `connect()` repondait `ok` avant que la socket existe

Mesure le 2026-10-01 : le panneau « Host » attendait onze minutes. La commande
`connect` repondait `ok` des que son thread demarrait ; le serveur etait
injoignable, la trame restait dans l'outbox et etait rejouee a la connexion
suivante. L'extension rapporte maintenant l'etat reel de la socket, abandonne
les trames `create`/`join` perimees, et toute action echoue visiblement si la
socket est tombee.

-> Un `ok` qui signifie « demande acceptee » n'est pas un `ok` qui signifie
« fait ». Ne jamais afficher un succes sur un accuse de reception (cf. §4.23).

### 4.22 `preInit` ne tourne qu'au demarrage d'un monde

Un watcher du menu principal lance depuis `preInit` ne tourne jamais tant que
le jeu reste sur le menu : le RPT n'a alors **aucune** ligne `[EEM]` (mesure
quand `-editor` etait ignore). Le hook du menu principal est une fonction
`preStart` (mesure le 2026-10-06 : `preStart` journalise avant le menu,
AT41a et AT41b PASS).

### 4.23 Panneau web : reponses « perimees » jetees sous rafale de rafraichissements

`show()` incrementait un numero de sequence a chaque appel et jetait toute reponse
qui n'etait plus la derniere. La presence des pairs rafraichit la page plusieurs
fois par seconde : des que l'aller-retour depassait cet intervalle, **toute**
reponse etait perimee et la vue restait sur « Loading ». Regle : **une seule
requete en vol par vue**, un rafraichissement arrive entre-temps est rejoue
apres. Reproduit avec un shim qui repond avec les vraies formes SQF et la vraie
latence : 7 flux sur 7 echouaient, 13 sur 13 passent.

Deux corollaires du meme jour (2026-10-06) :

- Une action n'est « faite » que quand le **serveur** le dit (evenement propre,
  apparie sur nom de branche, libelle ou revision ; fin sur erreur ou apres
  12 s de silence). Un `requested` de SQF n'est qu'un accuse.
- `appendChild` ne prend qu'un noeud. `buildShell` en passait trois : la boite
  de toasts n'a **jamais** ete dans la page, aucun toast n'a jamais ete visible.
  Un JS qui ne leve pas n'est pas un JS qui fait ce qu'il dit.

### 4.24 Deux instances d'Arma sur un PC : ne pas s'acharner

Mesures du 2026-10-06 (`tools/test_duo`) :

- la meme exe en seconde instance meurt juste apres `Initializing stats manager` ;
- `-client` tourne sans interface ;
- une copie renommee de l'exe a demarre une fois a la main, pas de facon fiable
  dans le test complet ;
- une fenetre Arma sans focus **cale pendant le chargement**, meme avec
  `-noPause` (aucune erreur dans le RPT) ;
- un profil neuf affiche un ecran Welcome qui bloque `-editor` : garder deux
  profils persistants ;
- le script de PID decoupait sur la lettre `s` au lieu des espaces et annoncait
  « les deux Arma sont fermes » alors qu'ils tournaient.

-> De vrais tests multijoueur demandent **deux PC**. Ce qu'un seul PC prouve :
serveur + un Arma reel + un pair scripte (`test_live.bat`).

### 4.25 Intention de lancement : un fichier par profil

`%LOCALAPPDATA%\EEM\intents\<profil>.json` (`default.json` pour un lancement
normal), champs **`role`** et **`serverUrl`**. Les noms `action` et `url`
(ebauche) sont gardes un temps a cote. Mesure : avec les anciens noms, A lisait
l'intention mais journalisait `role=join server=(none)`. Un nom de champ ecrit
par un outil et lu par un autre est un contrat : le tester des deux cotes.

### 4.26 Un apercu Eden (« Jouer ») remplace l'espace de mission

Mesure dans le RPT d'un rapport 0.4.8 (2026-11-18, deux joueurs) :

- au lancement de l'apercu, `preInit` imprime sa ligne de premier passage (`language=...`) : la
  mission d'apercu a un `missionNamespace` **neuf** ;
- au retour dans Eden, **aucune** ligne `init3DEN` : l'evenement `init` de `Cfg3DEN` ne se
  redeclenche pas ; la boucle `while {true}` du menu principal s'est arretee a `Starting mission`
  (les `spawn` meurent), et le panneau lisait `EEM_connected = false` ;
- l'extension, elle, restait dans la session (aucune coupure dans `EEM_traffic.log`) ; c'est le clic
  sur Connexion, qui appelait `connect` avec une session vide, qui la fermait.

Le log ne permet pas de dire si l'Eden du retour a un espace neuf ou celui de l'apercu ; le correctif
marche dans les deux cas (`fn_previewResume`). Regles :

- tout ce qui doit survivre a un apercu va dans `uiNamespace` (`fn_previewMirror`, 1 Hz + au
  `OnMissionPreview`), jamais une poignee d'objet : un identifiant numerique Eden, verifie au retour
  contre la classe et la position (`fn_previewRestore`) ;
- ne jamais appeler `connect` sur un retour : lire `"state"` de l'extension et renvoyer le join sur la
  socket (`fn_netConnect` mode reuse) ;
- un gestionnaire qui peut exister en double passe par `EEM_fnc_ehOnce` ;
- un `CONTROL` ou un `DISPLAY` ne va **jamais** dans `missionNamespace` : Eden affiche une fenetre
  modale `Variable 'eem_mapctrl' does not support serialization` a chaque demarrage. `uiNamespace`.

### 4.27 Dans Eden, un `sleep` peut rester immobile pendant que les frames tournent

Rapports RPT des 2026-11-09, 11-10 et 11-18 (intention de lancement `host`/`join`, `-editor -world=...`) :

- 11-09 : Eden ouvert a 14:40:56, `baseline ready` a 14:41:00, puis **plus rien** de scheduled jusqu'a
  la fermeture a 14:45:14 ; `intentApply` n'a jamais envoye la demande ;
- 11-10 : Eden ouvert a 19:07:51, `launch: eden-open` seulement a 19:12:24 ;
- 11-18 : trous de 12 s puis 63 s dans les lignes scheduled, alors que `socket up` et `missionAttrList`
  (pompe EachFrame, non schedulee) s'impriment **au milieu** du trou.

Explication la plus coherente, non mesuree : `sleep` compte en temps de simulation, et ces boucles
(`intentApply`, battement du menu, `dockInit`) attendaient pendant que l'interface vivait. Le
garde-fou de la pompe couvre le cas quelle que soit la cause. Regles :

- dans Eden et dans les ecrans, attendre avec `uiSleep` (temps reel), jamais `sleep` ;
- ce qui ne doit pas attendre un thread schedule passe par la pompe : `fn_launchWatch` (appele par
  `fn_pump`) journalise `[EEM] stall: ...` et affiche `launch.stalled` apres 8 s d'intention en
  attente dans Eden, puis envoie lui-meme la demande (`fn_intentRequest`, sans suspension) apres 15 s
  si la socket est confirmee et le terrain est le bon ;
- l'envoi passe par un seul chemin (`fn_intentRequest`) qui consomme l'intention : la pompe et
  `intentApply` ne peuvent pas l'envoyer deux fois.

Le correctif n'a pas encore tourne dans Arma : un RPT qui montre `intentRequest (apply)` ou
`intentRequest (watchdog)` peu apres l'ouverture d'Eden est la preuve attendue.

## 6. Mesurer avant de conclure

`fn_autotest.sqf` couvre AT1 → AT41. Chaque test écrit son résultat dans le
log et incrémente `pass`/`fail`/`skip`. Le compte final est ce qu'on regarde en
premier.

> Mise a jour 0.4.1 : les comptes ci-dessous sont ceux du **dernier run reel
> consigne** (2026-10-06, avant le dock natif). Ils n'ont pas ete remesures pour
> 0.4.0/0.4.1 : ne pas les citer comme l'etat de 0.4.1. Les controles
> structurels (tests, tsc, linters, i18n, theme, `check_dialog`) sont verts ;
> seul un run Arma (`tools	est_game.bat`) donne un `DONE`.

État au 2026-10-06, **dernier run réel** (Eden, `-editor`, `test_game.bat`) :

```
DONE pass=67 fail=0 skip=3 failed=[]
  AT16b missionRestore SKIP  (voir §4.9, le moteur ne persiste pas)
  AT17  pair           SKIP  (aucun pair attache)
  AT39c localEntityUntouched SKIP  (aucun objet Eden dans la scene pour le verifier)
```

`fail=0` est un résultat réel. Trajectoire, pour ne pas la lire comme une
régression : 27/1/2 (09-27) → 31/0/3 (09-28) → 32/0/3 (09-29) → 51/0/2 (10-01,
AT15c PASS) → 65/0/3 (avec le hook preStart, AT41a/AT41b PASS) → 67/0/3.

**Résolu depuis le 2026-09-28 :**

- `AT15c redone` : cause racine = les objets étaient mappés sur le kind `Group`
  (`all3DENEntities` index 0 = objets, cf. §4.20). **PASS.** L'hypothèse de la
  file partagée (§4.17) était fausse quant à la cause ; la règle d'isolement
  d'un test reste valable.
- `AT15b redone` : plus de FAIL dans les runs.
- Rendu du dialogue : il n'y a plus de dialogue à 95 contrôles ; l'interface est
  un panneau HTML dans un `CT_WEBBROWSER`, qui **fonctionne dans Eden** (mesuré le
  2026-09-29, panneau HELLO ~0,3 s, AT21). « Eden n'a pas de webview » était faux.
- `-editor` ouvre Eden sans clic ni focus (2026-09-29) : les écrans île /
  composition de l'ancien §6c ne bloquent plus les runs automatiques.

**Ce qui n'est toujours PAS vérifié** (ne pas écrire « ça marche » pour eux) :

- le fantôme live (drag + sélection, `live.update`, 10 Hz) entre **deux vrais
  clients** : testé côté serveur et avec un pair scripté, jamais vu entre deux Arma ;
- les étapes du menu principal qui ouvrent Eden seules (Editor → terrain →
  Continue) : le hook `preStart` est mesuré, les étapes elles-mêmes **ne le sont
  pas dans le moteur** ;
- l'ouverture sur le terrain de l'intention (86f0e5e) : un run a calé pendant le
  chargement, fenêtre sans focus, sans erreur RPT ;
- la corrélation par identifiant de requête (en cours) ;
- tout test à deux joueurs réels (cf. §4.24).

## 6b. Ce qui reste, dans l'ordre

Etat a la version **0.4.5** (tag `v0.4.5` publie le 2026-11-11 ; la 0.4.4 n'a jamais ete tagguee, ses notes restent en brouillon et sont incluses dans la 0.4.5). Couts et detail dans `docs/TODO.md`.

1. Remesurer l'autotest dans Eden avec le dock natif (`tools	est_game.bat`) :
   le dernier `DONE pass=67 fail=0 skip=3` date du 2026-10-06 ; les cas `AT95a` a `AT97b`
   (0.4.4 et 0.4.5) n'ont jamais tourne dans Arma.
2. Verifier le fantome live et le multijoueur reel sur **deux PC** (drag,
   selection, join par intention, sync inventaire/groupe/skin sur arsenal vanilla
   et ACE : teste cote serveur et par pair scripte, jamais entre deux Arma).
3. Verifier dans le moteur les etapes menu principal -> Eden et l'ouverture sur le
   terrain de l'intention.
   Verifier aussi sur un vrai Windows la fenetre « Autoriser l'acces » du pare-feu et
   un vrai tunnel cloudflared (0.4.5 : tests avec des faux seulement).
4. Terminer la correlation par id de requete.
5. « Qui a bouge quoi » : historique par auteur, selection coloree par auteur.
6. Langues au-dela de EN/FR ; logs client structures.
7. Bloque de l'exterieur : Workshop (aucune paire `.bikey`, **ne pas en creer**),
   push/PR (aucun remote), `AT16b`/`AT17` (moteur, §4.9). Reconstruire le moteur
   BetterInstaller demande de la memoire : voir `tools/lib/bi_env.cjs`.

### Ce qui a ete fait recemment (pour ne pas le refaire)

- **0.5.0** (publiee le 2026-11-25, premiere Early Access ; rien de l'addon n'a tourne dans Arma) : audit de securite EEM-S14 a S26 ; empreinte d'etat canonique cote client et serveur (`tests/digest_canon.test.ts`, AT123 a AT127) ; 15 bugs SQF corriges (AT117 a AT122) ; `uiSleep` au lieu de `sleep` dans les boucles
  d'Eden et des ecrans, garde-fou de lancement dans la pompe (§4.27) ; ecran EEM du menu principal
  (`RscDisplayEEMMain` : etat, sessions, terrain, heberger / rejoindre / reprendre / ouvrir dans Eden,
  par le meme chemin d'intention que le launcher) ; page Credits ; commentaires du SQF nettoyes,
  fonctions mortes retirees. Cas `AT112` a `AT116`.

- **0.4.8** : fichiers du dossier de mission synchronises (scripts, `description.ext`, `stringtable.xml`, images, sons ; jamais `mission.sqm`, deja synchronise en direct) avec une semantique git : blobs par sha256, diff3 a trois voies, marqueurs de conflit, `mfile.resolve`, fichiers par branche. Serveur `server/src/mfiles.ts`, extension 1.5.0 (guetteur 2 s, ecriture atomique, `.eem-backup`), cas `AT102` a `AT105` jamais tournes dans Arma. Selftest extension : `python extension/mfile_selftest.py`.

- **0.4.9** (brouillon, rien n'a tourne dans Arma) : aller-retour d'apercu Eden (§4.26 : miroir
  `uiNamespace`, reprise par `fn_previewResume` depuis `onMissionPreviewEnd` config + script, le
  `onLoad` du panneau et le haut de `fn_dockAct`), bouton Rejoindre (`fn_rejoinLast`), le serveur
  admet sans mot de passe un membre qui presente son jeton de reprise (`tests/preview_resume.test.ts`),
  `EEM_mapCtrl` en `uiNamespace`. Cas `AT106` a `AT111`.

- **0.4.7** : mode public du serveur (`--public`, jeton admin obligatoire, `PORT`, `server/Dockerfile`, `docs/HOSTING.md`) et reglage « serveur EEM partage » dans l'appli (`publicServerUrl`) ; site restyle (sobre-ui), anglais par defaut, captures en visite guidee. Netlify ne peut pas heberger le serveur (pas de WebSocket) : le choix de l'hebergeur reste a l'utilisateur.

- **0.4.6** (brouillon, rien n'a tourne dans Arma) : ordre de route des waypoints en direct (le serveur pose le rang autoritatif `wpIndex` dans `stampWaypointRank` ; `fn_wpEnsureRank` supprime/recree la fin du parcours ; `fn_wpOrderOps` detecte un reordonnancement local), equipage (`x.crew` d'une unite : `fn_crewRead` / `fn_crewApply`, Eden n'a pas de lien d'equipage), annulation d'une suppression avec `a.*`, groupe et rang, inverses de type / type de waypoint / attribut de mission, restauration de snapshot avec waypoints. Cas `AT98` a `AT101`. Restent : commentaires, calques, liens sans extremite objet/waypoint (raisons dans `docs/TODO.md`). Piege : `fn_atCheck` saute des qu'un 4e argument est une chaine, meme si la condition est vraie.

- **0.4.5** (publiee) : tunnel cloudflared dans l'appli (Reglages > Reseau, binaire
  epingle par SHA-256 dans `installer/bi/setup/cloudflared.json`, jamais telecharge sans
  clic) ; plus aucune commande de pare-feu (ni netsh, ni PowerShell eleve, ni option de
  l'installeur : Windows affiche sa propre fenetre) ; durcissement du serveur (liste
  blanche des champs d'op, `too-deep` a 32 niveaux, admin sans jeton reserve aux requetes
  vraiment locales) ; `wpIndex` sur la creation d'un waypoint ; dock, panneau et appli
  restyles. Suivi des failles : `docs/SECURITY_TRACKING.md`.
- **0.4.4** (jamais tagguee, incluse dans la 0.4.5) : attributs de mission lus dans `Cfg3DEN >> Mission` (environnement :
  date, heure, meteo, brouillard, vent ; tableaux acceptes), releve toutes les 2 s ; type de
  waypoint (`waypointType`) et liens vers un waypoint ; premiere edition apres un join plus
  perdue. Rien n'a tourne dans Arma 3. Table de couverture : `docs/SYNC.md`.
- **0.4.1** : menu EEM reorganise, sauvegardes et auto-save, export/import de
  l'historique, console admin en un clic, correctifs de sync inventaire / groupe /
  skin (arsenal vanilla et ACE). Protocole : tableaux `a.*` jusqu'a 6000 valeurs,
  `MAX_OP_JSON` = 96 Ko, `x.leader` (docs/PROTOCOL.md).
- **0.4.0** : ecran de demarrage avant la fenetre, raccourcis bureau, choix du
  dossier Arma, entrees Linux, changelog ; installeur BetterInstaller
  (`tools/build_installer.cjs`, environnement a faible memoire teste par
  `tools/bi_env.test.cjs`) ; notes de version via `tools/build_release.cjs`
  (`git fetch --tags` d'abord).
- **UI native dans Eden** : dock genere (`tools/gen_dock.cjs`), voir la note du §4.11.
- **i18n / theme dans `check.bat`** : `i18n.test.mjs`, `theme.test.mjs` et
  `bi_env.test.cjs` tournent a chaque `check.bat` ; plus aucun `systemChat` en dur.
- Avant : serveur durci (identite liee a la connexion, ops validees, bornes),
  launcher verrouille sur son origine + jeton CSRF, vocabulaire `session.*`,
  `live.update` relaye sans stockage, hook `preStart`, intention de lancement par
  profil (§4.25), `connect()` qui rapporte l'etat reel (§4.21).

## 6c. Pourquoi un run Arma peut finir avant l'éditeur

Historique : le menu principal, le choix d'île et la composition du monde ne se
pilotent pas par clics (fenêtre sans focus, autre application au premier plan).
Depuis le 2026-09-29, **`-editor` saute ces écrans** et c'est la voie normale.
Restent deux causes de run sans `DONE` : une fenêtre Arma sans focus **cale
pendant le chargement** même avec `-noPause` (mesuré le 2026-10-06, aucune erreur
RPT), et un profil neuf dont l'écran Welcome bloque `-editor` (§4.24). Sans
`DONE`, ne prouver que « l'addon charge sans erreur ».

## 4.7 Le piège le plus cher : un abort SILENCIEUX

`fn_setAttrSafe.sqf` était un **no-op silencieux** : aucune erreur, aucun log,
aucun attribut écrit. Toute transformation et tout attribut distants
disparaissaient. `AT18` (la même commande moteur appelée directement) passait,
`AT18b` (via le wrapper) échouait — c'est ce couple qui a isolé la cause.

Trois corrections ont échoué avant la bonne, chacune avec un symptôme
différent :

| Version | Symptôme observé |
|---|---|
| `if (_this select 3) then` | `if (nil)` lève, l'instruction est abandonnée |
| `private _doRemove = …;` puis `if (_doRemove)` | `Variable undefined: _doremove` |
| `if (isNil "_key") exitWith {}` sur un param | `isNil` ne voit pas le local → le garde part à chaque appel, bloc vide donc **aucune trace** |
| **inlining, sans `if/else`, sans `isNil` sur un param** | **fonctionne** |

Règles, valables pour tout le SQF du dépôt :

1. **Ne lis jamais un local déclaré sur la ligne précédente.** Le
   preprocesseur d'un fichier `CfgFunctions` est traité ligne par ligne et
   cette frontière n'est pas fiable. Écris l'expression entière sur une ligne.
2. **Pas de `isNil` sur un nom lié par `params`.** Teste `(count _this) < N`.
3. **Pas de `if/else` autour d'une écriture.** Utilise des `exitWith` précoces,
   chacun avec un corps qui journalise.
4. **Toute sortie doit laisser une trace.** Un `exitWith {}` vide est interdit :
   c'est un no-op sans preuve.

**Symptôme clé :** si un `step NN` disparaît du log (25 puis 27, sans 26), le
code entre les deux ne s'exécute pas. C'est la signature de cet abort, pas un
problème de synchronisation.

Corollaire : **une seule instruction invalide dans un `.sqf` fait échouer la
compilation du fichier entier.** L'autotest s'arrête complètement, sans aucune
ligne FAIL, et l'erreur n'apparaît qu'au chargement du mod, ~20 s avant
l'ouverture d'Eden. Mesuré le 2026-09-27 avec une forme à trois éléments
involontaire de `set3DENMissionAttribute`, puis avec une parenthèse manquante.
`node tools/sqf_lint.cjs` attrape le cas mécaniquement.

## 4.8 `atCheck` : le 4e argument est une chaîne

```sqf
// ❌ silencieusement ignoré, produit un FAIL qui paraît un vrai bug
["AT16b.x", false, "detail", true] call EEM_fnc_atCheck;

// ✅
["AT16b.x", false, "detail", "raison du skip"] call EEM_fnc_atCheck;
```

Le test interne est `isEqualType ""`. Un booléen passe droit et le skip est
raté — coûteux : `pass=27 fail=1` est devenu `pass=27 fail=2` pendant un cycle.

## 4.9 `set3DENMissionAttribute` ne persiste pas

Mesuré deux fois en run réel : écrire un attribut personnalisé de mission
retourne `null` et la relecture est vide, **aussi bien** avec une section
littérale qu'avec une section variable. Donc la session Eden non sauvegardée ne
conserve pas ces attributs.

Conséquences :

- `AT16b` est reported SKIP avec la raison, pas FAIL. Un FAIL renvoyait vers
  `fn_restoreSnapshot` pendant des heures alors que le moteur est la contrainte.
- **`AT17` (le test pair) utilise ce même canal** via `EEM_pair_cmd`. Il n'a
  encore jamais été validé en conditions réelles : `SKIP` tant qu'aucun pair
  n'est attaché. Si le canal ne persiste pas, AT17 ne pourra jamais passer tant
  que la mission n'est pas sauvegardée. **À traiter avant de croire AT17 vert.**
- `init3DEN` lit `EEM_url` et retombe sur le défaut : la lecture « fonctionnait »
  seulement parce que le défaut la masquait. Ne pas s'en servir comme preuve
  que l'attribut existe.


## 7. Fichiers à ne pas éditer à la main

| Fichier | Pourquoi |
|---|---|
| `build/` | généré par `tools/pack_pbo.py` |
| `security/reports/*` | généré par les workflows, sauf `.gitkeep` |
| `server/node_modules/` | dépendances dev |
| `tests/RESULTS.md` | généré par `node tests/run.ts` ; ne pas commiter les modifications |
| `*.pbo` | binaire |

## 8. Conventions de commit

- Un sujet, un changement. Le style du dépôt est impératif, sans point final.
- Pas de `Co-Authored-By`.
- Pas de `git commit` / `push` / `merge` sans demande explicite.
- Corps du commit : **pourquoi**, pas *quoi*. Le diff montre le quoi.
- **Chaque montee de version exige `docs/releases/vX.Y.Z.md` + `vX.Y.Z.fr.md`** (professionnel, factuel,
  depuis `git log` ; jamais invente). `node tools/new_release_notes.cjs X.Y.Z` prepare les deux fichiers et
  `CHANGELOG.md` (index) ; modele : `docs/releases/_TEMPLATE.md`. `tools/build_release.cjs` s'arrete sans ces
  notes (`--allow-missing-notes` = avertir seulement), `node tools/release_notes.test.cjs` le verifie, et le site
  (`tools/build_site_docs.cjs`) en tire la page Releases.

## 9. Où regarder en premier

| Question | Fichier |
|---|---|
| Comment construire et installer | `docs/BUILD.md` |
| Syntaxe SQF / TypeScript / config, avec sources | `docs/REFERENCE.md` |
| Comment le flux fonctionne | `docs/ARCHITECTURE.md` |
| Format de message | `docs/PROTOCOL.md` |
| Résolution de conflits | `docs/CONFLICTS.md` |
| Branches, merge | `docs/BRANCHES.md` |
| Ce qui est vérifié et comment | `docs/TESTING.md` |
| Journal des runs Arma réels | `docs/3DEN_API_AUDIT.md` |
| Sécurité, pipeline | `docs/ci-cd.md` |
| **Faire tourner le produit** | `docs/GUIDE.md` |
| **Modifier le code sans le casser** | `docs/CONTRIBUTING_GUIDE.md` |
| **Un symptôme, sa cause** | `docs/TROUBLESHOOTING.md` |
| Ce qui reste à faire, dans quel ordre | `docs/TODO.md` |
| Signer et publier | `docs/WORKSHOP.md` |
| Installer le launcher | `docs/LAUNCHER.md` |

## 10. La porte de sécurité se teste elle-même

```bash
node security/gate.test.mjs        # 23 tests
node security/semgrep-sqf.test.mjs # 24 tests
```

`security/gate.mjs` décide seul si une PR passe. Aucun scanner ne décide, et
aucune IA : les règles sont du code lu ligne par ligne, versionné, testé.

Les règles SQF sont un cas particulier à comprendre avant d'y toucher.
Semgrep **n'a pas de langage SQF** (la liste officielle ne contient ni `sqf` ni
aucun dialecte similaire) ; écrire `languages: [sqf]` fait échouer le fichier
entier, donc l'étape SAST entière. D'où `languages: [generic]` +
`pattern-regex`, qui sont des règles **texte** : elles ont des faux positifs et
des angles morts, tous documentés dans `security/semgrep-sqf.yml` et dans
`docs/ci-cd.md` §12.

Conséquence à retenir : un jeu de règles qui ne signale rien est
indiscernable d'un jeu de règles cassé. D'où `semgrep-sqf.test.mjs`, qui
vérifie **les deux sens** — la règle doit tirer sur le bug réellement commité et
rester silencieuse sur la forme corrigée. Il a déjà attrapé deux erreurs
réelles : un lecteur YAML de test qui ne retirait pas les guillemets simples
(donc aucune règle ne matchait), et une règle inversée qui signalait les 9
appels corrects de `set3DENMissionAttribute`.
