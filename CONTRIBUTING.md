# Contributing — EEM

Ce projet est un mod Arma 3 pour l'éditeur Eden, avec un serveur Node et un
launcher local. Les règles ci-dessous ne sont pas des préférences : chacune
existe parce que son absence a coûté du temps.

Avant de commencer, lisez [`AGENTS.md`](AGENTS.md). Il contient les pièges
concrets, SQF et TypeScript, qui ne se devinent pas.

---

## 1. Prérequis

| Outil | Version | Pourquoi |
|---|---|---|
| Node | >= 22.18 | exécute le TypeScript directement (type stripping) |
| Python | 3.10+ | `tools/pack_pbo.py`, sans dépendance externe |
| Arma 3 | Steam | seule façon de valider l'autotest |

```bash
cd server
npm install          # dev uniquement : typescript, @types/node
```

Aucun paquet npm n'est requis à l'exécution. C'est une contrainte du projet,
pas un oubli : voir `AGENTS.md` §2.

---

## 2. Boucle de vérification

L'ordre compte. Chaque étape est rapide et attrape une classe d'erreur
différente.

```bash
# 1. suite protocolaire (obligatoire avant tout commit)
node tests/run.ts

# 2. types
cd server && ./node_modules/.bin/tsc --noEmit -p tsconfig.json && cd ..

# 3. les tests de sécurité
node security/gate.test.mjs
node security/semgrep-sqf.test.mjs

# 4. empaquetage
python tools/pack_pbo.py

# 5. structure SQF (parentheses, accolades)
node tools/sqf_lint.cjs

# 6. dialogue (si vous avez touche a l'UI)
node tools/check_dialog.cjs

# 7. autotest : build puis execution reelle
python tools/pack_pbo.py --force-autotest
# dans Arma : arma3_x64.exe -mod=@EEM-TEST -debug, puis OUVRIR EDEN
```

Le compte a regarder en premier est le `DONE pass=… fail=… skip=…` de l'autotest.

Il n'existe **pas** de fonction `EEM_test_run` : `-exec "EEM_test_run"` ne peut
pas lancer la suite. Le seul declencheur est l'ouverture d'Eden avec le build
`@EEM-TEST`.

---

## 3. Conventions de code

### TypeScript

CJS à l'exécution, `import type` pour les types. C'est inhabituel et c'est
obligatoire : `export const` dans un fichier exécuté directement donne un
`SyntaxError` sous type stripping, parce que rien n'est retiré du tout. Le
raisonnement complet est dans `AGENTS.md` §3.

```ts
import type { Session } from './types';       // ✅ type seulement
const http = require('node:http');            // ✅ valeur en CJS
exports.start = function (opts) { … };        // ✅ pas de export const
```

Pas de `enum`, pas de `namespace`, pas de `import x = require(…)`. Unions de
types à la place.

### SQF

Relisez `AGENTS.md` §4 avant d'écrire une ligne. En résumé, les pièges déjà
payés : forme Command de `sort`, `nil` renvoyé par
`get3DENMissionAttribute`, `\"` inexistant, flag booléen passé par `select`,
`sleep` hors thread schedulé, et l'asymétrie de `set3DENMissionAttribute`.

Si vous ajoutez une fonction, déclarez-la dans `addon/config.cpp` sous
`CfgFunctions`, sinon elle n'est pas appelable.

---

## 4. Ce qui exige une validation en Arma

Un test vert ne prouve pas qu'un correctif SQF marche. Quatre défauts de cette
session étaient invisibles à la relecture et visibles à l'exécution.

Si votre changement touche `addon/`, le protocole ou l'autotest :

1. `python tools/pack_pbo.py --force-autotest`
2. lancer Arma avec `-debug -exec "EEM_test_run"`
3. lire le log, noter le compte `pass/fail/skip`
4. mettre à jour `docs/3DEN_API_AUDIT.md` avec le résultat

Ne pas conclure qu'un correctif marche parce qu'il « a l'air correct ».
`AT18b` a été écrit spécifiquement pour isoler un bug ; sans lui, la cause
était introuvable.

---

## 5. Portée des changements

- **Protocole `v:1`** : ajouter est correct, retirer ou renommer ne l'est pas.
  Un champ inconnu doit être ignoré, pas rejeter le message. Voir
  `docs/PROTOCOL.md`.
- **Autorité** : le serveur décide. Un client propose une intention, jamais un
  état.
- **Migration de log** : le log est append-only et linéaire. Toute migration
  doit le documenter dans `docs/PROTOCOL.md` avec un `since`.
- **Pas de dépendance runtime.** Si vous en avez besoin, la discussion est
  avant l'implémentation.

---

## 6. Secrets et signature

- Jamais de secret dans le dépôt, pas de `.pem`.
- Ne signez rien sans demande explicite. Voir `docs/WORKSHOP.md` pour la
  procédure, qui exige une action manuelle deliberée.
- Pas de `Co-Authored-By` dans les commits.

---

## 7. Commits

- Un sujet, un changement. Impératif, sans point final.
- Le corps explique **pourquoi**. Le diff montre déjà le quoi.
- Ne commitez pas `tests/RESULTS.md` : il est généré par `node tests/run.ts`.
  Après un run, remettez-le dans son état précédent.
- Ne commitez pas `build/` ni `*.pbo` : artefacts de `tools/pack_pbo.py`.
- Ne poussez, ne fusionnez, ne déployez pas sans demande explicite.

---

## 8. Sécurité

Les finding de sécurité se traitent par le pipeline décrit dans
`docs/ci-cd.md`, pas par un échange de messages. Un gate rouge se répare en
corrigeant le code ; une exception se justifie par écrit dans l'ignore qui
correspond. Voir `docs/ci-cd.md` §10.

---

## 9. Documentation

Toute modification de comportement doit mettre à jour le document concerné.
Le tableau de `AGENTS.md` §9 dit lequel. Les nouveaux pièges découverts
mériment une entrée dans `AGENTS.md` : c'est le seul endroit où l'on lit avant
de casser la même chose deux fois.
