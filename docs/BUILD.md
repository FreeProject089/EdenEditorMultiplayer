# BUILD — EEM

Comment construire et installer les trois morceaux : le mod Arma, le serveur, le
launcher. Tout ce qui est vérifié ici l'a été sur **Arma 3 2.22.154045 /
Windows**, le 2026-09-27.

Pour la référence de syntaxe et d'API, voir [`REFERENCE.md`](REFERENCE.md).
Pour les conventions de code, voir [`../AGENTS.md`](../AGENTS.md).

---

## 1. Prérequis

| Outil | Version | Nécessaire pour |
|---|---|---|
| Node.js | **>= 22.18** | serveur, launcher, tests |
| Python | 3.10+ | packer PBO, outillage |
| Arma 3 | Steam, >= 2.22 | validation moteur uniquement |
| `tsc` | devDependency | typecheck |

### Pourquoi 22.18 exactement

Node exécute le TypeScript en **retirant les types**, pas en transpilation.
Cette bascule a eu lieu en 22.18. En dessous, `node fichier.ts` échoue ou se
comporte autrement. C'est aussi pourquoi le code du dépôt est en CJS pour les
valeurs : voir `REFERENCE.md` §1.

Vérification :

```powershell
node --version
# v22.18.0 ou plus
```

### Installation des dépendances de développement

```powershell
cd server
npm install
```

**Zéro paquet à l'exécution.** `typescript` et `@types/node` ne servent qu'à
`tsc --noEmit`. Le serveur et le launcher n'exigent aucun `node_modules` pour
fonctionner.

---

## 2. Vue d'ensemble

```text
EEM/
├── addon/         source du mod : config.cpp, functions/*.sqf, scripts/
│                  -> packé en un seul PBO
├── server/        serveur de session Node (HTTP + WebSocket)
├── launcher/      UI web + API d'installation
├── extension/     spec C++ du transport callExtension
├── tests/         suite protocolaire (vrais sockets)
├── tools/         packer, vérificateur de dialogue, automation Windows
└── docs/          ce que vous lisez
```

Trois artefacts, trois commandes :

```powershell
python tools/pack_pbo.py                 # -> build/@EEM/addons/eem.pbo
node server/src/index.ts --port 8090     # -> serveur
node launcher/src/index.ts --port 8181 --server http://127.0.0.1:8090
```

---

## 3. Le mod Arma

### 3.1 Construction

```powershell
python tools/pack_pbo.py
```

Sortie :

```text
packed 97 files (+$PBOPREFIX$=eem) -> build\@EEM\addons\eem.pbo (148103 bytes)
```

Le packer :

1. parcourt `addon/`, ignore les fichiers commençant par `.` ;
2. lit `addon/$PBOPREFIX$` s'il existe, sinon utilise le nom de la sortie ;
3. écrit ce préfixe en première entrée du PBO — c'est lui qui fait qu'Arma
   monte le dossier en `@EEM` ;
4. écrit aussi `tools/mod.cpp` dans le dossier de sortie.

Aucune dépendance Python : le format PBO est assez simple pour être écrit en
quelques lignes (`tools/pack_pbo.py`, 97 lignes).

### 3.2 Variante de test

```powershell
python tools/pack_pbo.py --force-autotest
```

Produit `build/@EEM-TEST/addons/eem.pbo`. La différence tient en une ligne :
le packer remplace

```sqf
if (!isNil "_at" && {_at isEqualTo 1}) then {
```

par

```sqf
if (true) then { // FORCED by --force-autotest (test build only)
```

autrement dit, l'autotest s'exécute à **chaque** ouverture d'Eden au lieu
d'attendre l'attribut de mission. C'est la seule façon de déclencher
`EEM_test_run` sans manipuler les attributs à la main.

Le packer **échoue bruyamment** si le crochet attendu n'est pas trouvé
(`assert`), plutôt que de produire silencieusement un build sans autotest.

### 3.3 Installation manuelle

```powershell
Copy-Item -Recurse build\@EEM "C:\Program Files (x86)\Steam\steamapps\common\Arma 3\@EEM"
```

Puis lancer Arma :

```text
"arma3_x64.exe" -mod=@EEM
```

> Steam refuse les dossiers de mods situés hors de la bibliothèque Steam. D'où
> l'emplacement ci-dessus. L'installateur du launcher gère ce chemin tout seul
> (`docs/LAUNCHER.md`).

### 3.4 Attributs de mission

À définir avant de partager une mission, sinon les deux clients ne se voient
pas :

| Attribut | Défaut | Rôle |
|---|---|---|
| `EEM_url` | `ws://127.0.0.1:8090` | adresse du serveur |
| `EEM_session` | *(vide)* | code de session partagé |
| `EEM_autotest` | `0` | à `1` pour lancer l'autotest sans `--force-autotest` |

---

## 4. Le serveur

```powershell
node server/src/index.ts --port 8090
```

### 4.1 Options

| Option | Défaut | Rôle |
|---|---|---|
| `--port` | `8090` | port HTTP + WebSocket |
| `--data` | `<dossier de données par défaut>` | sessions, snapshots, journal |

### 4.2 Variables d'environnement

| Variable | Défaut | Effet |
|---|---|---|
| `EEM_ADMIN_TOKEN` | *(vide)* | **si vide, `/admin/api` est ouvert** |

Cette ligne est Printed au démarrage, volontairement. Une API d'admin ouverte
est un défaut de conception, pas un détail ; le message existe pour que ce ne
soit pas une surprise. Voir `docs/ci-cd.md` §5.2 : c'est exactement pourquoi le
DAST refuse de scanner un hôte qui ne serait pas explicitement listé.

### 4.3 Données

Les sessions, snapshots et le journal sont écrits dans le dossier de données.
Le journal est **append-only et linéaire** ; les branches le labellisent sans le
réécrire (`docs/BRANCHES.md`).

### 4.4 Lancer les deux serveurs pour un test local

```powershell
node server/src/index.ts --port 8090
node launcher/src/index.ts --port 8181 --server http://127.0.0.1:8090
```

---

## 5. Le launcher

```powershell
node launcher/src/index.ts --port 8181 --server http://127.0.0.1:8090
```

Puis ouvrir `http://127.0.0.1:8181`.

### 5.1 Ce que c'est

C'est une **application web servie par Node**, pas un `.exe`. Les deux
décisions qui découlent de là :

- il faut Node installed sur la machine ;
- il n'y a pas d'installateur Windows natif, donc rien à signer.

C'est un choix assumé : zéro dépendance runtime, pas de chaîne de compilation
native, et le même code sur les trois systèmes. Empaqueter un `.exe` (Node SEA,
`pkg`, Electron) est possible mais ajoute une chaîne de build ; le sujet est
ouvert et non implémenté.

### 5.2 Panneau d'installation

L'onglet **Install** :

1. détecte Arma 3 (registre Steam puis dossiers connus) ;
2. installe `@EEM` (PBO + `mod.cpp`) dans la bibliothèque Steam ;
3. signale une installation **outdated** en comparant `versionStr` au PBO posé ;
4. initialise `%USERPROFILE%\EEM\data` ;
5. propose un désinstallation propre.

Les tests de ce panneau tournent sur un vrai chemin : `tests/install.test.ts`
installe réellement dans une racine temporaire et vérifie le désinstallation.

### 5.3 Sécurité

- La route `close` de l'API est protégée par jeton d'admin.
- Le launcher ne sert rien en dehors de `launcher/` — la traversée de chemin
  est bloquée et testée (`tests/launcher.test.ts`).
- L'API `/api/install` **écrit des fichiers** et `/api/launch` **lance un
  processus**. Ces deux routes sont hors du périmètre DAST, délibérément
  (`docs/ci-cd.md` §5.3).

---

## 6. L'extension C++

`extension/eem_extension.cpp` est une **spec** de transport : elle ne fait que
relayer `callExtension` vers le serveur, sans accroche sur le jeu.

| Point | État |
|---|---|
| Transport `callExtension` | **vérifié en jeu** — `%TEMP%\EEM_traffic.log` montre un échange `presence.state` / `presence.update` vivant |
| DLL compilée (`EEM_x64.dll`) | `build/dll/`, **copiée par `pack_pbo.py` à la racine de `build/@EEM/` et `build/@EEM-TEST/`** (là où Arma charge les extensions), puis installée avec le mod ; jamais écrite à la racine du jeu |
| Distribution Workshop | non résolue |

Le dossier du mod embarque donc la DLL à côté de `addons/` (`@EEM\EEM_x64.dll`) :
`python tools/pack_pbo.py` la copie, `--install` / le launcher l'installent,
`tools/build.bat` compare les tailles construites et installées, et le launcher
refuse de déclarer le mod « installé » sans elle. Un `EEM_x64.dll` resté à la
racine d'Arma est signalé (jamais supprimé) : il peut masquer celui du mod.
Elle exige **BattlEye désactivé** (docs/TROUBLESHOOTING.md).

Une DLL ne peut pas être embarquée dans un PBO signé de la façon attendue par
le Workshop ; `docs/WORKSHOP.md` détaille les deux voies possibles et pourquoi
la distribution séparée est aujourd'hui la seule ouverte.

---

## 7. Les tests

```powershell
node tests/run.ts
```

15 tests, sur de **vrais sockets** — pas de mock. Le lanceur démarre un serveur
réel, ouvre de vraies connexions WebSocket, et joue latence, duplication,
réordonnancement et perte (`tests/chaos.test.ts`).

Typecheck :

```powershell
cd server
./node_modules/.bin/tsc --noEmit -p tsconfig.json
```

Porte de sécurité :

```powershell
node security/gate.test.mjs
```

Dialogue :

```powershell
node tools/check_dialog.cjs
```

Détail : `docs/TESTING.md`.

### 7.1 Test moteur (le seul qui compte pour le SQF)

```powershell
python tools/pack_pbo.py --force-autotest
"arma3_x64.exe" -mod=@EEM-TEST -debug
```

Puis **ouvrir Eden**. Lire `DONE pass=… fail=… skip=…` dans le RPT, qui est écrit
dans `%LOCALAPPDATA%\Arma 3\arma3_x64_<date>.rpt`.

> Il n'existe **pas** de fonction `EEM_test_run`. `-exec "EEM_test_run"` ne peut
> donc pas lancer la suite, et une commande `-exec` qui n'existe pas ne produit
> aucun signal. Le seul déclencheur est l'ouverture d'Eden avec le build
> `@EEM-TEST`, qui force le crochet de `init3DEN.sqf` à `if (true) then`.

Un test Node vert **ne dit rien** du SQF : les défauts corrigés cette session
étaient tous invisibles à la relecture (`AGENTS.md` §4).

État du dernier run **réel** :

```text
DONE pass=27 fail=1 skip=2
  AT15b redone        FAIL   seul vrai défaut restant
  AT16b missionRestore SKIP  le moteur ne persiste pas l'attribut de mission
  AT17  pair          SKIP   aucun pair attaché
```

`AT16b` est un SKIP **mesuré**, pas un FAIL déguisé : `AT16c` a prouvé que
`set3DENMissionAttribute` ne persiste pas un attribut personnalisé dans une
session Eden non sauvegardée, avec une section littérale comme avec une section
variable. Le même canal sert à `AT17`, donc AT17 ne pourra pas passer tant que
la mission n'est pas sauvegardée.

### 7.2 Vérifier le SQF sans Arma

```powershell
node tools/sqf_lint.cjs
```

Contrôle l'équilibrage des parenthèses de tous les `.sqf`. C'est important
parce qu'**une seule instruction invalide fait échouer la compilation du
fichier entier** : l'autotest s'arrête sans aucune ligne FAIL, et l'erreur
n'apparaît qu'au chargement du mod, ~20 s avant l'ouverture d'Eden. Le symptôme
ressemble à « la suite de tests est cassée » alors que la cause est une
parenthèse.

---

## 8. Outillage Windows

| Outil | Rôle |
|---|---|
| `tools/wincap.ps1` | capture d'écran DPI-aware pour inspecter l'UI |
| `tools/winclick.ps1` | clic par coordonnées ou par touche nommée |
| `tools/check_dialog.cjs` | vérifie que les `idc` attendus existent dans `config.cpp` |
| `tools/split_functions.py` | utilitaire de découpage du SQF |

Ces scripts ont servi à piloter Arma pour l'autotest. Ils restent **fragiles** :
la disposition des tuiles d'Eden varie selon la résolution et le profil, ce qui
reste la cause principale des runs non concluants (`docs/PAIR_TEST.md`).

---

## 9. Ce qui n'est pas automatisé

Écrit ici pour ne pas être découvert en production :

| Manque | Conséquence |
|---|---|
| Signature Workshop | le mod ne peut pas être publié (`docs/WORKSHOP.md`) |
| Empaquetage `.exe` du launcher | il faut Node sur la machine cible |
| Image de conteneur | `trivy-image` ne scanne qu'un stub (`docs/ci-cd.md` §7.1) |
| Déploiement distant | `node fichier.ts` exécute le TypeScript ; hors local, compiler en JS |
| Règles Semgrep SQF | le SAST ne couvre pas `addon/` (`docs/ci-cd.md` §12) |
| Git distant | les workflows CI existent mais ne peuvent pas s'exécuter |

---

## 10. Dépannage

**L'addon ne se charge pas.** Presque toujours le `config.cpp` : une virgule
manquante, ou un `\"` dans un `text`/`tooltip`. Le parseur de config ne
comprend pas l'échappement antislash, il lit l'antislash comme un fin de
chaîne et **tout l'addon échoue**. Garder les tooltips sans guillemets doubles.

**Le dialogue ne s'ouvre pas.** Vérifier que `idd = 313831` n'est pas en
collision, et que les `idc` attendus par `fn_menuOnLoad` (40–44) existent :
`node tools/check_dialog.cjs`.

**La connexion reste sur OFFLINE.** Vérifier `EEM_url` et `EEM_session` dans les
attributs de mission, puis que le serveur écoute bien sur le port. Le
handshake de version doit apparaître dans le RPT :

```text
[EEM] version handshake eem=0.2.0 arma=0.0.0
```

`arma=0.0.0` est normal : `productVersion` n'est pas exposé dans le contexte
Eden.

**Le launcher ne trouve pas Arma.** L'installation cherche le registre Steam
puis les dossiers connus. Un Steam installé dans un emplacement non standard
peut nécessiter un ajustement ; c'est un défaut connu, pas une surprise.

**L'autotest ne se déclenche pas.** Vous n'avez pas construit la variante de
test : `--force-autotest` manquant, ou attribut `EEM_autotest` à `1` si vous
utilisez le build normal.
