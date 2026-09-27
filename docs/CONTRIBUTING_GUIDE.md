# Guide du contributeur

Ce guide s'adresse à quelqu'un qui va modifier EEM. Il ne dit pas *quoi* faire,
mais *ce qui casse*, parce que presque tout ce qui casse ici est mechanique :
le code est valide, il compile, et il ne fait rien.

---

## Avant de toucher quoi que ce soit

```bash
node tests/run.ts                                        # 16 suites
cd server && ./node_modules/.bin/tsc --noEmit -p tsconfig.json
cd .. && node tools/module_shape.cjs
node tools/sqf_lint.cjs
node tools/config_lint.cjs
node tools/check_dialog.cjs
node tools/theme.test.mjs
node tools/i18n.test.mjs
node security/gate.test.mjs
node security/semgrep-sqf.test.mjs
```

Neuf commandes, quelques secondes. Un défaut trouvé ici a coûté, dans cette
session, entre un run Arma de deux minutes et une session de débogage entière.

---

## Les cinq pièges qui reviennent

### 1. `params` ne traverse pas une frontière de ligne

Dans un fichier `CfgFunctions`, le préprocesseur est traité ligne par ligne. Un
local déclaré sur une ligne n'est pas visible sur la suivante, à l'intérieur d'un
bloc imbriqué.

```sqf
// ❌ compile ou pire : _idc invisible deux lignes plus bas
private _set = {
    params ["_idc", "_text"];
    private _c = _d displayCtrl _idc;
};

// ✅ tout sur une ligne
private _set = { private _c = ($this select 0) displayCtrl ($this select 1); };
```

Le message d'erreur accuse `displayCtrl` et pas `params`, et donne une ligne qui
ne correspond pas au fichier, parce que les commentaires sont consommés au
compilation. **Ne pas croire la ligne indiquée.**

### 2. Une commande SQF n'est pas un suffixe

```sqf
_this ctrlId            // ❌ erreur de compilation, et tout le fichier avec
_this call ctrlId       // ✅ ctrlId est une commande
toString [char] 1       // ❌
[char] 1 toString ""    // ✅
```

`displayCtrl` prend le display **en premier** : `control = _display displayctrl _id`.

### 3. `exitWith` dans un `forEach` quitte toute la fonction

Pas l'itération. La fonction. C'était dans le coloriage des onglets, et tout ce
qui suivait —dont le rafraîchissement par onglet— ne s'exécutait jamais. Un
`if / then` fait toute la différence.

### 4. Un `config.cpp` n'a pas de variable de boucle

```cpp
idc = 90 + i;   // ❌ i n'existe pas en config ; toutes les cellules = même idc
idc = 90;       // ✅ un littéral par classe
```

`node tools/config_lint.cjs` refuse maintenant cette forme, parce que
l'accrochage passait : accolades équilibrées, crochets équilibrés, tous les
littéraux numériques. Il a fallu une **règle**, pas un meilleur comptage.

### 5. Pas de balisage dans un `RscStructuredText`

```sqf
_body ctrlSetStructuredText (parseText "<size=1.15>ABOUT</size>");   // ❌ refusé
```

Le moteur répond `XML parsing error: empty attribute name in tag 'size'`, une
erreur par balise. `<br/>` est le seul tag accepté. Pour une couleur par ligne,
il faut un `RscText` par ligne-groupe : l'onglet ABOUT en compte 14 pour cette
raison.

---

## Modifier un bouton

Tous les boutons partagent une police, une taille et une couleur de texte. C'est
imposé par `tools/theme.test.mjs`, qui échoue si l'un diverge.

```
  ok  every button in the dialog has the same font, size and text colour
```

La couleur de texte est la seule exception : les cellules du sélecteur
l'utilisent comme indicateur de sélection.

Si vous ajoutez un bouton, laissez le générateur faire sa passe plutôt que de
copier un voisin — c'est la règle qui a rattrapé les 24 boutons restés en arrière
la première fois.

---

## Modifier un texte

Rien n'est en dur. Tout passe par `i18n/strings.json` :

1. Ajoutez la clé dans `en` **et** `fr`.
2. `node tools/gen_i18n.cjs`
3. Dans le SQF : `systemChat (["msg.maCle", _arg] call EEM_fnc_tr)`

`tools/i18n.test.mjs` refuse une clé absente d'une langue, un placeholder
perdu ou ajouté, une clé que rien ne référence, et un `systemChat` encore en dur.
Les quatre ont deja ete vus echouer.

Les libellés du dialogue sont posés par `fn_menuLocalize`, parce qu'un
`config.cpp` ne peut pas appeler SQF. Le texte anglais reste dans la config
comme valeur par défaut : si la localisation échoue, l'utilisateur voit de
l'anglais plutôt qu'un contrôle vide.

---

## Modifier une couleur

`theme/tokens.json` est la seule source. Puis :

```bash
node tools/gen_theme.cjs
```

Ça régénère `fn_themeColor.sqf`, `theme.css` et `server/src/palette.ts`.
`theme.test.mjs` échoue si les trois divergent, **y compris les valeurs inlinées
dans `config.cpp`** — un fichier de config ne peut pas appeler SQF, donc le
nombre est littéralement dedans.

Le sélecteur de couleur n'est pas une liste : ses 40 cellules sont **dérivées**
de `picker.hues`, `picker.tones` et `picker.saturation`. Ajouter un ton est une
ligne, et rien ne peut se désynchroniser.

---

## Valider dans Arma

C'est l'étape qui manque le plus souvent, et elle n'est pas optionnelle. Cinq
défauts de la session dernière n'étaient visibles qu'en exécution.

```bash
python tools/pack_pbo.py --force-autotest --install
```

Puis ouvrez Eden. L'autotest démarre tout seul et écrit son résumé :

```
DONE pass=28 fail=2 skip=2
```

**Un `DONE` sans ligne d'erreur, ou pas de conclusion.** Si le run s'arrête sur
l'écran de composition du monde, rien n'a été testé : c'est un piège de
l'automatisation, pas un test vert (`AGENTS.md` §6c).

---

## Écrire un test

La règle du dépôt : **un test qu'on n'a jamais vu échouer est un test qu'on ne
peut pas croire.** Avant de le commiter, cassez-le volontairement et regardez
`theme.test.mjs` / `i18n.test.mjs` le prendre.

Cinq tests de cette session ont attrapé des bugs réels, dont un test de thème
qui laissait passer exactement le bug qu'il était censé attraper : il demandait
« la valeur finit-elle par `px` ? », ce qui accepte `0.042rem`, qui était le
problème. La vérification qui marche résout la valeur en pixels et exige un
plancher.

Et `theme.test.mjs` se restaure lui-même : le générateur écrit les fichiers, donc
sans snapshot une retouche manuelle serait **réécrite** au lieu d'être signalée.
C'est arrivé, et ça rendait tout test négatif sur ces fichiers impossible.

---

## Commiter

- Un sujet, un changement. Impératif, sans point final.
- Le corps explique **pourquoi**, pas quoi — le diff montre déjà le quoi.
- Pas de `Co-Authored-By`, pas de secret, et **ne signez pas** sans demande
  explicite.
- `git config commit.gpgsign` est à `true` sur cette machine : utilisez
  `git -c commit.gpgsign=false commit` tant que personne n'a demandé de signer.

Si un commit échoue, corrigez et faites un **nouveau** commit. Ne réécrivez pas
l'historique.

---

## Les fichiers qu'on n'édite pas à la main

| Fichier | Pourquoi |
|---|---|
| `addon/functions/fn_themeColor.sqf` | généré par `tools/gen_theme.cjs` |
| `addon/functions/fn_tr.sqf` | généré par `tools/gen_i18n.cjs` |
| `launcher/src/ui/theme.css` | idem |
| `launcher/src/i18n.js` | idem |
| `server/src/palette.ts` | idem |
| `build/` | `tools/pack_pbo.py` |
| `tests/RESULTS.md` | `node tests/run.ts` |
| `security/reports/*` | les workflows |
| `*.pbo` | binaire |

Éditer un fichier généré puis lancer son test ne donne pas une erreur : ça donne
« stale, régénérez », ce qui est le comportement voulu. Mais l'édition est perdue.

---

## La suite

- `docs/TODO.md` — ce qui reste, par rapport valeur/travail
- `docs/GUIDE.md` — faire tourner le produit
- `docs/REFERENCE.md` — SQF, TypeScript, config, avec les sources
- `AGENTS.md` — l'état réel du projet et ses pièges
