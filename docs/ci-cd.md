# CI/CD et sécurité — EEM

Document de référence du pipeline. Il décrit ce qui existe, ce qui est
volontairement absent, et pourquoi.

Dernière vérification locale : 2026-09-27. Statut des contrôles au moment de
l'écriture : voir [État vérifié](#état-vérifié).

---

## 1. Ce que fait réellement ce projet

Avant de parler de pipeline, il faut savoir ce qu'il y a à déployer, parce
que la réponse détermine presque toutes les décisions du pipeline.

| Composant | Nature | Déploiement |
|---|---|---|
| Addon Arma 3 (`addon/`) | Mod PBO + extension DLL, chargé par Eden | Distribué via Steam Workshop |
| `server/` | Serveur Node, HTTP + WebSocket | Tourne **en local** chez l'utilisateur |
| `launcher/` | UI web + API, processus Node | Tourne **en local** chez l'utilisateur |

Il n'y a **ni image de conteneur, ni service managé, ni environnement de
staging**. Le serveur et le launcher sont des processus que l'utilisateur
lance sur sa propre machine. Voir `README.md` et `docs/LAUNCHER.md`.

Conséquence directe : il n'y a **pas de job de déploiement**, et il n'y en aura
pas tant que ces trois éléments resteront vrais. Voir §7.

---

## 2. Vue d'ensemble

```
pull_request / push(main) / schedule(hebdo) / dispatch
        │
        ├── gitleaks        secrets           → gitleaks.json
        ├── semgrep         SAST              → semgrep.json + .sarif
        ├── trivy-fs        CVE + secret      → trivy-fs.json + .sarif
        │                   + misconfig
        ├── trivy-image     CVE d'image       → trivy-image.json (stub documenté)
        ├── dast-reports    nuclei + zap      → nuclei.json, zap.json, zap.html
        │                   (appel réutilisable de dast.yml)
        └── security-gate   décision unique   → gate-summary.md
                            (23 tests d'abord)

  performance.yml : check-windows, tests-linux, slow-tests, bench (§14)
  pentest.yml     : sonde active du protocole WebSocket/HTTP  (§14.2)
```

**Un seul endroit décide.** Chaque scanner a son propre code de sortie et son
propre vocabulaire ; ce n'est pas le scanner qui décide si la PR passe. Le job
`security-gate` exécute d'abord ses propres tests, puis `security/gate.mjs`,
qui lit tous les rapports et produit un seul verdict.

---

## 3. `security/gate.mjs`

Zéro dépendance, Node pur, lisible ligne par ligne. Lisible à dessein : un
verdict de sécurité qu'on ne peut pas comprendre est un verdict qu'on
contournera.

### 3.1 Règles de blocage

| Sévérité | Seuil par défaut `high` | Seuil `medium` | Seuil `none` |
|---|---|---|---|
| LOW | jamais | jamais | jamais |
| INFO | jamais | jamais | jamais |
| MEDIUM | advise | **bloque** | advise |
| HIGH | **bloque** | bloque | advise |
| CRITICAL | **bloque** | bloque | advise |

Point de conception important : **LOW et INFO ne bloquent jamais**, même si un
seuil vaut `low`. Un seuil `low` signifie « MEDIUM et au-dessus », pas « LOW et
au-dessus ». C'est implémenté par un plancher explicite :

```js
const floor = Math.max(MIN_BLOCKABLE_RANK, thr);
const blocks = isSecretTool ? blockSecrets : (thr >= 0 && r >= floor);
```

`gate.test.mjs` verrouille ce comportement par un test dédié
(`LOW stays non-blocking even when a tool threshold is set to low`), parce que
c'est exactement le genre de règle qu'on casse en « un petit correctif ».

### 3.2 Règles spéciales

| Cas | Comportement | Variable |
|---|---|---|
| Secret trouvé (gitleaks) | **Bloque, quelle que soit la sévérité** | `SECURITY_BLOCK_SECRETS` (défaut `true`) |
| CVE sans correctif publié | Advisory | `SECURITY_BLOCK_UNFIXED` (défaut `false`) |
| Rapport absent | **Échec** | — |
| Rapport illisible | **Échec** | — |
| Seuil invalide | **Échec**, pas un silence | — |

Un secret ne passe pas par la table de sévérité : une clé vivante n'est pas un
débat de niveau. Le seuil s'applique aux vulnérabilités, pas aux identifiants.

Un scanner qui n'a rien produit ne peut pas être confondu avec un scanner qui a
trouvé quoi que ce soit. D'où l'échec sur rapport manquant : sans ça, une
version de scanner cassée ou une image mal épinglée transformerait le pipeline
en feu vert permanent.

### 3.3 Variables d'environnement

```bash
SECURITY_BLOCK_LEVEL=high              # critical | high | medium | none
SECURITY_BLOCK_LEVEL_<TOOL>=medium     # par outil, l'outil remplace le global
SECURITY_BLOCK_SECRETS=true
SECURITY_BLOCK_UNFIXED=false
```

Le suffixe d'outil est le nom du rapport en majuscules, `-` → `_` :
`trivy-fs` → `SECURITY_BLOCK_LEVEL_TRIVY_FS`.

### 3.4 Tester la porte avant de lui faire confiance

```bash
node security/gate.test.mjs    # 23 tests
```

Le workflow exécute ces tests **avant** la porte. Une porte de sécurité dont on
n'a pas vérifié la logique est une porte dont on ne sait pas grand-chose.

---

## 4. Images Docker épinglées

Chaque image est épinglée **par tag et par digest**. Le digest est la vérité :
un tag peut être déplacé, un digest non.

| Outil | Référence | Digest |
|---|---|---|
| gitleaks | `zricethezav/gitleaks:v8.28.0` | `sha256:cdbb7c955abce02001a9f6c9f602fb195b7fadc1e812065883f695d1eeaba854` |
| semgrep | `semgrep/semgrep:1.178.0` | `sha256:32e459968daabe7ab86968184a29109b9564aa00392401156f9788452b42786b` |
| trivy | `aquasec/trivy:0.74.0` | `sha256:62b1e65e8869bc4b4c6aa4fa2b21595256c7c2f6018a9d9ad61caf87187c1969` |
| nuclei | `projectdiscovery/nuclei:v3.11.1` | `sha256:582d5546902e67052097cb2d07296c642d50a1afc5e44623cb038845df9a32eb` |
| zap | `zaproxy/zap-stable:2.17.0` | `sha256:781a2bdaea47324e7bab583e2263f21d257b0aee61ed51521a5be45f5f5081ef` |

### 4.1 Revérifier un digest

Les valeurs ci-dessus viennent de l'API du registre, pas d'une supposition :

```bash
curl -sH 'User-Agent: eem' \
  https://hub.docker.com/v2/repositories/zricethezav/gitleaks/tags/v8.28.0 \
  | jq -r .digest
```

### 4.2 Pièges rencontrés

Notés ici parce qu'ils se re-rencontreront :

- `aquasecurity/trivy` renvoie **404**. Le dépôt correct est `aquasec/trivy`.
- Les tags devinés ne sont pas fiables : `semgrep:1.129.0` n'existait pas
  (`1.178.0` est la version réelle au moment de la vérification), `nuclei:3.4.9`
  n'existait pas (`v3.11.1`).
- `zaproxy/zap-stable:latest` n'est pas utilisable : c'est un tag mouvant.
  `2.17.0` est épinglé.
- Les images nuclei/trivy/zap sont des images **root** : `docker run` est
  utilisé, jamais `podman`, et aucun `--privileged`.

### 4.3 Mettre à jour une image

```bash
# 1. nouveau tag
NEW=8.30.0
# 2. lire le digest — jamais l'écrire de mémoire
curl -sH 'User-Agent: eem' \
  https://hub.docker.com/v2/repositories/zricethezav/gitleaks/tags/v$NEW | jq -r .digest
# 3. mettre à jour l'en-tête de security.yml ET la variable d'env du job
# 4. node security/gate.test.mjs
# 5. ouvrir une PR ; un bump d'image se relit comme un bump de dépendance
```

---

## 5. DAST — périmètre

### 5.1 Cible `local` (par défaut, seule cible utilisée)

Les deux serveurs sont **démarrés dans le runner** et scannés sur
`127.0.0.1`. Aucune machine externe n'est contactée. Les rapports de logs sont
conservés en artefact, y compris en cas d'échec.

### 5.2 Cible `staging`

Elle existe dans le code mais n'est **jamais activée** tant qu'il n'y a pas
d'environnement de staging. La garde est un échec dur, dans cet ordre :

1. cible inconnue → échec ;
2. `STAGING_BASE_URL` vide → échec ;
3. hôte == hôte de `PRODUCTION_URL` → **échec, même s'il est dans la liste
   blanche** ;
4. hôte absent de `SECURITY_DAST_ALLOWED_HOSTS` → échec.

Le point 3 est testé avant le point 4 : une liste blanche est une erreur
humaine possible, la production ne doit pas dépendre d'elle.

### 5.3 Surfaces scannées

Versionnées dans `security/dast-paths.txt`, donc visibles dans un diff :

```
/health  /v1/sessions  /admin/  /launcher.css  /launcher.js
```

Toutes sont des GET sans effet de bord. Sont **délibérément absents** :

| Route | Raison |
|---|---|
| `POST /v1/session` | crée une session |
| `POST /v1/send` | soumet une opération |
| `POST /admin/api/close` | détruit une session |
| `POST /admin/api/snapshot` | écrit un snapshot |
| `POST /admin/api/kick` | évince un client |
| `POST /api/install` | **écrit des fichiers** |
| `POST /api/launch` | **lance un processus** |

Les deux dernières sont le vrai risque : un crawler qui les atteint exécuterait
du code sur la machine. Elles restent joignables, donc la protection n'est pas
« elles n'existent pas » mais « le scanner ne peut pas les atteindre » : une
araignée passive ne suit que des liens GET, et les points d'entrée ci-dessus
n'en exposent aucune.

C'est une propriété qu'il faut garder vraie. Si une page du launcher ou de
l'admin devient un lien vers une route mutante, cette propriété casse en
silence. Le fichier de chemins est donc la première chose à revoir quand
l'UI change.

---

## 6. Gestion des exceptions

Tout est versionné, avec une raison écrite à chaque entrée. Le principe est
inverse de l'usage habituel : on n'ajoute une exception que pour un **faux
positif** ou une valeur publique par conception. Un vrai secret ne se
silence pas, il se **fait tourner**.

| Fichier | Contenu actuel | Raison |
|---|---|---|
| `.gitleaksignore` | vide | Le scan de l'historique complet n'a trouvé aucune chaîne en forme de secret sur les commits existants. |
| `.trivyignore` | vide | Zéro dépendance runtime ; les paquets présents sont dev-only. |
| `.semgrepignore` | vide | Rien n'est exclu. Un chemin exclu est un angle mort que personne ne relit. |
| `security/zap.conf` | règles commentées | `zap-baseline` est passif ; les seuils d'alerte n'ont pas besoin d'être relâchés sur une cible loopback. |

`zap.conf` mérite un mot : les lignes sont **commentées** et non supprimées.
C'est volontaire. Le jour où le launcher est exposé publiquement, la réponse
n'est pas « decommenter » mais **supprimer la règle** et accepter les alertes
réellement. Le commentaire dit quoi faire dans ce cas.

---

## 7. Pourquoi il n'y a pas de déploiement

Un pipeline de déploiement pour un projet sans cible de déploiement est un
pipeline qui échoue un jour dans le vide, ou pire, qui réussit à ne rien
faire. Donc il n'y a pas de job `deploy`.

Ce qui le remplacerait le jour où le projet change de forme :

- un `Dockerfile` pour le serveur → le job `trivy-image` scannerait une vraie
  image au lieu d'un stub ;
- un staging → `target: staging` de `dast.yml` s'active et la liste blanche
  doit être remplie ;
- un déploiement → un `deploy.yml` séparé, déclenché **manuellement** depuis
  `main` uniquement, jamais par push direct.

### 7.1 Le stub `trivy-image`

Le job n'a pas de conteneur à scanner. Il n'écrit donc pas « aucun
vulnérabilité » par confort, il écrit un résultat **bien formé et vide**, avec
un champ `ArtifactName` qui explique pourquoi il est vide. Le fichier reste
**exigé** par la porte : si le job casse, le fichier manque, la porte échoue.
C'est le point important : un stub honnête ne peut pas servir de passage
gratuit.

---

## 8. Permissions et forks

| Job | Permissions |
|---|---|
| scanners | `contents: read` |
| `dast` | `contents: read`, `security-events: write` |
| `security-gate` | `contents: read`, `pull-requests: write` |

Trois gardes sur les PR de fork, toutes nécessaires :

1. **Checkout** : `fetch-depth: 1` hors plan hebdomadaire. Un token read-only ne
   peut pas lire l'historique, et tenter le provoquerait par une erreur ;
2. **SARIF upload** : conditionné à `head.repo.full_name == github.repository`.
   Un fork ne peut pas écrire dans le code scanning du dépôt amont ;
3. **Commentaire PR** : `gh api` est appelé seulement si le dépôt d'origine est
   le dépôt courant, sinon `::notice::` et sortie propre.

Le plan hebdomadaire (lundi 04:17 UTC) lance le scan de l'historique complet en
**mode advisory** : il signale, il ne bloque pas. Réécrire un historique est une
décision humaine (rotation vs réécriture), voir `docs/WORKSHOP.md` pour la même
logique côté signature.

---

## 9. Rapports

Tous les rapports sont conservés **30 jours** :

| Artefact | Contenu |
|---|---|
| `gitleaks-report` | JSON, valeurs expurgées (`--redact`) |
| `semgrep-report` | JSON + SARIF |
| `trivy-fs-report` | JSON + SARIF |
| `trivy-image-report` | JSON (stub documenté) |
| `dast-reports` | nuclei JSON, zap JSON + HTML, logs serveur/launcher |
| `security-reports` | tout, plus `gate-summary.md` |

Les rapports sont **publiés avant le verdict** : un gate qui échoue doit
quand même livrer ses preuves.

Le SARIF alimente GitHub Code Scanning pour semgrep et trivy, ce qui donne la
chronologie des alertes sur l'onglet Security de l'onglet du dépôt.

---

## 10. Comment réparer un gate rouge

1. Lire `gate-summary.md` dans le résumé du job.
2. Identifier l'outil et la sévérité. La ligne dit si c'est bloquant ou
   consultatif.
3. **Si c'est un vrai problème** : corriger le code. C'est le cas attendu.
4. **Si c'est un faux positif** : ajouter l'identifiant à l'ignore qui
   correspond, **avec la raison**, dans le même commit que le correctif du
   reste.
5. Rejouer localement quand c'est possible :
   ```bash
   node security/gate.test.mjs
   node security/gate.mjs --out /tmp/summary.md
   ```
6. Ne jamais obtenir un vert en désactivant `SECURITY_BLOCK_SECRETS`.

---

## 11. État vérifié

Contrôles réellement exécutés le **2026-09-27** :

| Contrôle | Résultat |
|---|---|
| `node security/gate.test.mjs` | **23/23** |
| `python -c "yaml.safe_load(...)"` sur les 2 workflows | **parse OK**, 6 jobs + 1 job |
| Scan de l'historique Git (recherche de motifs) | aucune correspondance |
| Secrets codés en dur dans l'arbre de travail | aucun |

Contrôles **non** exécutés, et pourquoi :

| Contrôle | Raison |
|---|---|
| Exécution réelle des workflows | aucun remote Git : le dépôt est local, rien ne déclenche GitHub Actions |
| SARIF / Code Scanning | exige un dépôt sur GitHub |
| Commentaire de PR | exige un remote et des permissions |
| DAST `staging` | aucun environnement de staging |
| Déploiement | aucune cible (§7) |
| `trivy image` réel | aucune image (§7.1) |

Les images n'ont pas été **exécutées**. Leur digest et leur existence ont été
vérifiés via l'API du registre. C'est une vérification réelle, mais ce n'est pas
la même chose qu'un scan qui tourne ; le premier run sur GitHub est le vrai
test.

---

## 12. Lacunes connues

Écrites pour être visibles, pas pour être oubliées.

1. **Les règles SQF sont des règles texte, pas de l'AST.** Semgrep n'a pas de
   langage SQF, donc `security/semgrep-sqf.yml` tourne en `generic` avec des
   `pattern-regex`. Cela limite les deux directions :
   - **faux positifs possibles.** La règle `sleep` a été restreinte à
     `addon/scripts/` et `addon/config.cpp` parce qu'en texte elle ne peut pas
     prouver l'absence d'un `spawn` englobant : appliquée à `addon/functions/`,
     elle signalait les 7 `sleep` légitimes de `fn_autotest.sqf`. Le pire
     défaut d'un jeu de règles, c'est d'apprendre à l'ignorer.
   - **angles morts.** `if (_args select 2) then` n'est pas détecté, parce que
     seul `this` est ciblé : élargir déclencherait sur le motif légitime
     `if (_arr select 0) != ""`, et le mode `generic` ne peut pas exprimer
     « non suivi d'une comparaison ».

   Chaque règle a **24 tests** (`node security/semgrep-sqf.test.mjs`) qui
   vérifient les deux sens : elle doit tirer sur le bug réellement commité **et**
   rester silencieuse sur la forme corrigée. Une règle qui ne tire sur rien est
   indiscernable d'une règle cassée ; c'est exactement ce que le test attrape
   (il a d'ailleurs trouvé un lecteur YAML de test qui ne retirait pas les
   guillemets, donc **aucune** règle ne matchait).

   **Ces règles n'ont jamais été exécutées par semgrep** : il n'est pas
   installé en local et le dépôt n'a pas de remote. Le travail de réglage reste
   à faire au premier vrai run.
2. **Pas de détection de secrets sur le diff de PR** au-delà du balayage du
   working tree. gitleaks `dir` couvre l'arbre, pas le commentaire de revue.
3. **Pas de SBOM** ni de signature des artefacts. Le PBO n'est pas signé par
   un mécanisme vérifiable, donc `docs/WORKSHOP.md` documente la procédure
   manuellement.
4. **Un jeu de règles textuelles ne remplace pas l'autotest moteur.** Les sept
   classes de défauts couvertes par `security/semgrep-sqf.yml` sont celles
   qu'un test Node ne voit pas et qu'une relecture ne voit pas. Un opérateur
   écrit demain peut introduire une huitième. `fn_autotest.sqf` reste la seule
   preuve.
5. **`node server/src/index.ts` en production** n'est pas entouré d'un contrôle
   d'intégrité : le type stripping de Node exécute directement le TypeScript
   (`docs/REFERENCE.md` §1). Pour un déploiement distant, il faudrait compiler
   en JS d'abord.
6. **Le launcher est en HTTP.** Pour une utilisation hors localhost, il faut un
   terminateur TLS devant lui, et il faut alors revoir les exclusions
   `zap.conf` (§6).

---

## 13. Sources

- Registre Docker Hub, API tags :
  `https://hub.docker.com/v2/repositories/<namespace>/<repo>/tags/<tag>`
- Gitleaks — `https://github.com/gitleaks/gitleaks`
- Semgrep — `https://semgrep.dev/docs/`
- Trivy — `https://trivy.dev/latest/docs/`
- Nuclei — `https://docs.projectdiscovery.io/templates/reference/template-structure`
- OWASP ZAP, scan de base en conteneur — `https://www.zaproxy.org/docs/docker/baseline-scan/`
- GitHub Actions, expressions —
  `https://docs.github.com/en/actions/learn-github-actions/expressions`
- `github/codeql-action/upload-sarif` —
  `https://github.com/github/codeql-action`
- `actions/upload-artifact` —
  `https://github.com/actions/upload-artifact`
- Node.js, type stripping — `https://nodejs.org/api/typescript.html`
- SARIF 2.1.0 — `https://sarifweb.azurewebsites.net/`
- Atelier 3DEN, contexte Workshop — `docs/WORKSHOP.md`

Ces adresses ont été revérifiées le 2026-09-27, sauf celles de GitHub et
Docker Hub, qui n'ont pas été contrôlées une à une : elles sont des points
d'entrée stables, et les versions épinglées sont, elles, vérifiées par digest.

---

## 14. Performance, comparaison avec le run précédent, pentest

Trois workflows portent la qualité hors sécurité statique : `performance.yml`,
`pentest.yml`, et `security.yml` (§2). Ils ne déploient rien.

### 14.1 `performance.yml`

| Job | Runner | Rôle | Quand |
|---|---|---|---|
| `check-windows` | `windows-latest` | `tools\check.bat` : tier rapide, typecheck, linters, tests de la porte, budgets | PR, push, nuit |
| `tests-linux` | `ubuntu-latest` | typecheck, `module_shape`, tier rapide sans `install`/`launcher`/`armamods` (arbres Windows factices, joués par `check-windows`), test du lecteur de RPT, budgets | PR, push, nuit |
| `slow-tests` | `ubuntu-latest` | `node tests/run.ts --slow` (stress, quatre scénarios pleine taille) | push `main`, nuit, manuel |
| `bench` | `ubuntu-latest` | scénarios + charge, 5 échantillons, **comparaison au run précédent** | PR, push, nuit |

**Ce qui était cassé** : l'ancienne version exécutait `tools\check.bat` avec
`shell: cmd` sur `ubuntu-latest`, où `cmd.exe` n'existe pas — le seul job censé
bloquer une PR ne pouvait donc jamais passer. Et le job de charge téléversait
`bench/baseline.json` (le fichier **commité**, pris sur une station de travail à
24 cœurs) comme s'il s'agissait de la mesure du run : rien n'était comparé à
rien.

**Comment le « run précédent » est retrouvé** (`bench/compare.mjs`) :

1. `actions/cache` : chaque run sur `main` sauvegarde sa mesure sous
   `bench-<os>-main-<run id>` ; chaque run restaure la clé la plus récente de ce
   préfixe. Une PR restaure (lecture seule) ce que `main` a sauvegardé en dernier.
   Seul `main` écrit la référence : une PR ne devient jamais la base du run
   suivant.
2. Repli si le cache est vide (premier run, éviction après 7 jours) : l'artefact
   `bench-results` du dernier run réussi sur `main`, via `gh run download`
   (permission `actions: read`).
3. Ni l'un ni l'autre : le run le dit, et **devient** la référence. Il n'invente
   pas de base, et ne compare jamais à un fichier commité depuis une autre
   machine.

**La règle de comparaison** (`bench/stats.cjs`) est sensible au bruit : médiane de
5 échantillons (p95 et MAD conservés), un changement ne compte que s'il dépasse
la bande de bruit (3 × MAD d'un côté ou de l'autre, plus un plancher par métrique)
**et** le seuil relatif : +35 % = avertissement (annotation + tableau du résumé de
job), +100 % (2×) = échec. Un run d'une autre classe de machine (plateforme ou
nombre de CPU) est signalé mais non appliqué. La correction n'est pas comparée,
elle est affirmée : un scénario qui ne converge pas, perd une opération ou en
applique une deux fois échoue à n'importe quelle vitesse. La variable de dépôt
`BENCH_STRICT=true` fait aussi échouer les avertissements.

Le tableau de comparaison est écrit dans `$GITHUB_STEP_SUMMARY` ; les mesures
brutes (JSON) sont dans l'artefact `bench-results` (30 jours).

**Limite connue** : les runners GitHub sont partagés et leur bruit dépasse celui
d'un poste local ; les seuils (35 % / 2×, planchers de 50 ms) sont des valeurs de
départ **non réglées sur de vrais runs** — ils le seront au premier historique.
Les jobs Linux et Windows n'ont pas été exécutés sur GitHub (pas de remote
configuré) ; seuls les fichiers YAML ont été parsés.

### 14.2 `pentest.yml`

`security/pentest.mjs` démarre un vrai serveur sur `127.0.0.1` dans le runner et
en abuse le protocole WebSocket et HTTP (trames géantes, JSON malformé, kinds
hostiles, usurpation d'identité, sessions à mot de passe, inondations). C'est ce
qui couvre la surface que ZAP et Nuclei ne voient pas (`security/dast-paths.txt` :
ils ne font que des GET). Code de sortie 1 sur `FAIL` ; une sonde listée dans
`security/pentest.known-open.json` est `KNOWN-OPEN` (rapportée, exit 0, correctif
en attente) ; `PENTEST_STRICT=true` la fait échouer. Détails et statuts :
`docs/TESTING.md` §5c. Le rapport JSON (`security/reports/pentest.json`) est
téléversé en artefact, et un tableau est écrit dans le résumé de job.

### 14.3 Reproduire localement

```powershell
tools\check.bat                  # ce que fait check-windows
tools\check.bat --slow           # + tier lent
tools\check.bat --pentest        # + sondes de protocole
node bench/scenarios.mjs && node bench/load.mjs
node bench/compare.mjs --prev <dossier d'une mesure précédente> --cur bench/results
```
