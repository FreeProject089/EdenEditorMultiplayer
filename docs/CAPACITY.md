# CAPACITY - combien d'utilisateurs sur un serveur

Mesure faite avec `bench/capacity.mjs` (vraies WebSockets, protocole `v:1`, serveur dans son
propre processus, clients dans 8 threads worker). Machine : Intel Core i7-13700F, 24 coeurs
logiques, 32 Go, Windows 11, Node v24.14.0. Le serveur EEM tourne sur **un seul thread** : le
nombre de coeurs ne change pas ses limites, la vitesse d'un coeur oui.

**Mesure bruitee** : un autotest Arma tournait sur la meme machine pendant les runs. Les points
loin du seuil sont stables ; ceux au bord varient d'un facteur 2 a 10 d'un run a l'autre (voir
"Dispersion"). Les limites ci-dessous sont arrondies vers le bas.

## Trafic simule par utilisateur

| Flux | Debit |
|---|---|
| `presence.update` (camera mobile, selection) | 2 Hz |
| `op.submit` (create puis `entity.transform`) | ~3 ops/s (ecarts exponentiels) + une rafale de 10 ops toutes les 15-25 s |
| `live.update` (drag) | 10 Hz pendant 1,5 s, environ toutes les 6 s |

Formes : **A** une session, N editeurs (le protocole plafonne une session a 64 joueurs) ;
**B** sessions de 6 editeurs ; **C** sessions de 32 dont 1 sur 8 edite, les autres n'envoient
que presence + camera.

Un palier echoue (et la rampe s'arrete) quand la latence de diffusion p95 depasse 250 ms, que le
retard de boucle d'evenements du serveur depasse 100 ms au p99 (au-dessus du plancher au repos),
ou a la moindre erreur (trame `error`, join refuse, socket fermee). La saturation des clients
(derive du timer des workers p99 > 60 ms) est detectee et arrete la rampe ; elle ne s'est jamais
produite.

## Resultats (apres correctif, run `--full`)

Latences en ms. `fanout` = op d'un autre editeur, de son horodatage a la reception chez moi.
CPU = % d'un coeur (le serveur est mono-thread).

| Forme | N | sessions | fanout p50/p95/p99 | lag boucle p99 | CPU % | RSS Mo | sortie Ko/s | ops/s | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| A | 32 | 1 | 4/12/16 | 1 ms | 17 | 101 | 2 722 | 108 | ok |
| A | 64 | 1 | 19/205/369 (31 au run rapide) | 81 ms (14) | 64 | 113 | 10 295 | 212 | ok, au bord |
| B | 64 | 11 | 3/8/11 | 0 ms | 13 | 109 | 892 | 221 | ok |
| B | 128 | 22 | 5/19/58 | 10 ms | 27 | 123 | 1 749 | 425 | ok |
| B | 256 | 43 | 9/216/667 (13/72/113 au 2e run) | 55 ms | 44 | 159 | 3 835 | 896 | ok, variable |
| B | 384 | 64 | 15/110/177 (36/570/745 au 2e run) | 67 ms (264) | 68 | 194 | 5 713 | 1 318 | instable |
| B | 512 | 86 | 45/387/638 | 139 ms | 90 | 248 | 7 915 | 1 849 | ECHEC |
| C | 64 | 2 | 3/6/9 | 1 ms | 7 | 97 | 2 145 | 25 | ok |
| C | 256 | 8 | 5/13/22 | 4 ms | 23 | 110 | 8 067 | 106 | ok |
| C | 384 | 12 | 7/24/38 | 13 ms | 34 | 126 | 11 171 | 158 | ok |
| C | 512 | 16 | 8/20/26 au 2e run (un palier a 2 000 ms au 1er) | 12-23 ms | 42-49 | 150 | 14 813 | 214-266 | ok |
| C | 768 | 24 | 33/143/243 | 97 ms | 76 | 171 | 27 328 | 340 | au bord |

Aucune erreur, aucune trame rejetee, aucune socket fermee dans les paliers valides. Donnees
completes : `bench/results/capacity.json` (B, C), `capacity-A.json`, `capacity-quick.json`,
`capacity-rerun.json`.

## Limites par forme

| Forme | Maximum mesure respectant la cible | Limite conseillee |
|---|---|---|
| A. une session | **64** (plafond du protocole) | 48 editeurs actifs restent tres fluides ; 64 passent mais la marge est mince |
| B. sessions de 6 editeurs | **256-384** selon le run | **~250 utilisateurs, ~40 sessions** |
| C. beaucoup de spectateurs | **384-768** | **~500 utilisateurs** (16 sessions de 32) |

## Goulot trouve

1. **Avant correctif : la persistence synchrone, pas le fan-out.** Un profil CPU du serveur a
   192 editeurs en forme B (6 par session, donc fan-out de 5 seulement) montrait la majorite du
   temps dans `mkdirSync` + `appendFileSync` + `writeFileSync`/`rename` : `FileLogStore.append`
   faisait un `mkdir` recursif **et** un `appendFile` ouvert/ferme **par operation**, sur le
   thread unique de la boucle d'evenements. Les trames sortantes etaient deja encodees une seule
   fois par diffusion (`broadcast()` partage le texte) et la presence deja fusionnee a 2 Hz
   (`FANOUT_INTERVAL_MS`). Le JSON n'apparait pas parmi les premiers postes du profil.
2. **Apres correctif, le goulot est le CPU d'un coeur** : ecritures socket (`writeBuffer`),
   ecritures atomiques de meta (`saveMeta` -> `writeAtomic`, a chaque join/role/renommage), puis
   l'append du journal. Croissance ~lineaire du nombre d'ops (forme B : CPU 13 % a 64, 27 % a
   128, 44 % a 256, 68 % a 384).
3. **Forme A : fan-out O(n^2)**, inevitable : 64 editeurs a ~3,3 ops/s font 212 ops/s, soit
   ~13 400 trames `op.broadcast` par seconde, plus `presence.state` (la liste des N clients,
   N x N toutes les 0,5 s) et `live.state`. Sortie : 10 Mo/s pour 64 editeurs. C'est le cout de
   la forme.
4. **Forme C** est limitee par la presence : la sortie est dominee par `presence.state` (14 Mo/s
   a 512 utilisateurs en 16 sessions de 32), car chaque tick de 500 ms envoie a chaque membre
   l'etat complet de la session (O(session^2)). Un delta de presence (additif, `v:1` inchange)
   est la prochaine optimisation ; non faite ici.

## Correctif applique

`server/src/store.ts` : `append()` met la ligne en file et un seul `setImmediate` ecrit une fois
par session et par tour de boucle, avec un descripteur ouvert par session (plus de `mkdir` ni
d'`open/close` par op). `load()`, `remove()`, la fermeture du serveur et la sortie du processus
vident la file d'abord ; `load()` ferme le descripteur avant une reparation (le fichier est
remplace par un rename). Perte possible en cas de crash dur : le reste d'un tour de boucle.
Tests : `tests/store_batch.test.ts` (nouveau) ; `tests/security_server.test.ts` appelle
`flush()` avant d'ecrire a la main dans le journal.

Avant / apres, meme machine, memes parametres (`--quick`, fenetre 5 s) :

| Forme / N | fanout p95 avant | apres | lag boucle p99 avant | apres | CPU % avant | apres |
|---|---|---|---|---|---|---|
| A / 32 | 17 ms | 10 ms | 3,5 ms | 2,6 ms | 26 | 21 |
| A / 64 | **520 ms (ECHEC)** | 31 ms | **641 ms** | 14 ms | 93 | 65 |
| B / 128 | 107 ms | 15 ms | 90 ms | 8 ms | 69 | 55 |
| B / 192 | **645 ms (ECHEC)** | 25 ms | **458 ms** | 19 ms | 93 | 79 |
| B / 384 | echec (p95 213 ms, lag 119 ms, run `--full`) | 13 ms (descripteur persistant, run isole) | 119 ms | 4 ms | 96 | 44 |

Limite B : 128 -> 256-384 ; limite A : 32 -> 64 (le plafond). Les derniers runs `--full`
(tableau plus haut) sont moins bons que ce petit run : la machine etait chargee.

## Ce que ca veut dire

- Une session de **jusqu'a ~48 editeurs** reste fluide ; 64 passe mais sans marge.
- Un serveur peut heberger **~250 editeurs actifs en ~40 sessions de 6**, ou **~500 utilisateurs
  dont 1 sur 8 edite, en 16 sessions de 32**, avec une diffusion p95 sous 250 ms. Sur un
  materiel plus lent (petit VPS monocoeur), diviser par 2 a 4 et relancer le bench sur la
  machine cible.
- Ce sont les chiffres du **serveur seul** (clients simules, aucun rendu Eden). Le temps de
  reponse percu s'y ajoute : reseau et application dans Eden.
- Memoire : ~90 Mo au repos (Node), environ +0,3 Mo par utilisateur.

## Dispersion et limites de la mesure

- Un autotest Arma tournait pendant les runs : les paliers pres du seuil varient fortement
  (A/64 : p95 31 / 115 / 205 ms ; B/384 : 13 / 110 / 570 ms). Un palier a 2 000 ms (bucket de
  debordement) est apparu une fois (C/512) et ne s'est pas reproduit : un arret du processus,
  pas un mur de capacite. Rejouer sur une machine au repos.
- Le lag de boucle est mesure au-dessus du plancher au repos (~15 ms de granularite du timer
  Windows).
- La latence de diffusion utilise `Date.now()` entre threads de la meme machine.
- `live.state` et `presence.state` ne sont pas chronometres (pas d'horodatage dans le
  protocole) ; ils sont comptes en debit (colonne sortie).

## Relancer

```bash
node bench/capacity.mjs --quick            # ~2 min, paliers jusqu'a 192
node bench/capacity.mjs --full             # ~12 min, paliers jusqu'a 1024
node bench/capacity.mjs --shape B,C --steps 128,256,384 --window 10
node bench/capacity.mjs --full --prof DIR  # profil CPU (.cpuprofile) du serveur dans DIR
```

Sortie : un tableau par forme et `bench/results/capacity.json` (`--out` pour le changer). Le
serveur est lance dans un processus separe avec `EEM_MAX_CONN`, `EEM_MAX_CONN_IP` et
`EEM_MAX_SESSIONS` releves, un dossier de donnees temporaire (supprime a la fin) et les
journaux au niveau `warn`.

---

# Passe 2 - au-dela de 64 utilisateurs par session (2026-10-22)

Demande : depasser 64 joueurs par session, optimiser, evaluer Rust. Meme machine et meme bench
(`bench/capacity.mjs`), fenetre 8 s, paliers 64/128/192/256 en forme A, 128/256/384 en forme B.
Machine partagee avec d'autres processus : les chiffres au bord du seuil bougent d'un run a l'autre.

## Mesure d'abord : ou va le temps

Profil CPU du serveur (`--cpu-prof`, forme A, 96 editeurs, avant optimisation) :

| Poste | % du temps du processus |
|---|---|
| repos (idle) | 47 |
| **`writeBuffer` (un write socket par destinataire et par trame)** | **41** |
| ecriture du journal (`writeFileUtf8`, `rename`) | ~2 |
| `broadcastBranch` (boucle) | 1,1 |
| validation d'op (`validateOp`), `updatePresence`, `submitOp`, digest | < 0,3 chacun |
| JSON.stringify | invisible (la trame est deja encodee **une fois** par diffusion, Buffer partage) |

Conclusion : ni le JSON, ni la validation, ni le digest, ni les clones ne comptent. Le cout est le
nombre d'appels systeme d'ecriture : forme A a 96 = ~32 000 trames/s x destinataires.

## Ce qui a change

1. **Plafond de membres configurable** : defaut 128, plafond dur 256 (`maxPlayersPerSession`,
   `--max-players`, `EEM_MAX_PLAYERS`). Voir `docs/PROTOCOL.md`.
2. **Ecritures groupees (`cork`/`uncork`)** : toutes les trames destinees a un socket pendant un
   tour de boucle partent en un seul `writev` (flush en `setImmediate`, ordre conserve, `uncork`
   avant `destroy`). C'est le gain principal. `EEM_WRITE_BATCH=0` le coupe (mesures A/B uniquement).
3. **Presence en delta** (capacite `presence-delta`, negociee au join) : seules les entrees
   changees et les ids partis ; les anciens clients gardent `presence.state` complet. Le serveur
   encode une fois le texte complet et une fois le delta, par diffusion.
4. **Contre-pression** : au-dela de 256 Kio en file, presence/live/ping sont sautes pour ce
   socket (jamais une op) ; le pair repart sur un etat complet. Au-dela de 4 Mio : fermeture (inchange).
5. Non fait, volontairement : `live.update` est deja plafonne a 10 Hz par membre par le serveur et
   les ecritures sont maintenant groupees ; cloner/valider moins ne rapporterait rien (< 0,3 %).

## Avant / apres

Avant = code d'origine avec seulement le plafond releve (`EEM_WRITE_BATCH=0`, clients sans capacite).
Fanout p50/p95/p99 en ms.

| Forme / N | fanout avant | fanout apres | lag p99 avant -> apres | CPU % avant -> apres | verdict avant -> apres |
|---|---|---|---|---|---|
| A / 64 | 12/30/41 | 4/8/11 | 19,5 -> 0,5 ms | 59 -> 19 | ok -> ok |
| A / 96 | 29/379/679 | 5/10/13 | 88 -> 3,6 ms | 84 -> 23 | ECHEC -> ok |
| **A / 128** | **2000+ (effondrement)** | **7/16/20** | 10 595 -> 4 ms | 100 -> 40 | **ECHEC -> ok (cible < 250 ms)** |
| A / 192 | non mesure (effondre) | 18/60/91 | - -> 40 ms | - -> 69 | - -> ok |
| A / 256 | non mesure (effondre) | 77/436/662 (1er run), 13/25/29 (2e run) | 161 / 7 ms | 65 / 62 | au bord, variable |
| B / 128 | 4/8/12 | 4/12/43 | 1,4 -> 1,3 | 22 -> 17 | ok -> ok |
| B / 256 | 7/16/24 | 6/10/12 | 4,5 -> 2,8 | 43 -> 22 | ok -> ok |
| B / 384 | 8/18/25 | 7/13/16 | 9,3 -> 3,2 | 52 -> 33 | ok -> ok |
| C / 256 | 86/933/1164 | 7/14/20 | 521 -> 4,7 | 35 -> 25 | ECHEC -> ok |

Avec `presence-delta` (clients modernes) : A/128 = 7/16/20, A/256 = 17/34/46 ms (lag 16 ms),
C/256 = 5/11/16 ms. Le gain de volume de la presence est faible dans ce bench (~2 % de la sortie)
parce que les clients simules bougent la camera a chaque tick : le delta est alors presque aussi
gros que l'etat complet. Il paie pour des membres immobiles (spectateurs, forme C reelle).
Donnees : `bench/results/capacity-A-before.json`, `-A-after.json`, `-A-after-delta.json`,
`-B-before.json`, `-B-after.json`, `-C-before.json`, `-C-after.json`.

**Limites actualisees (cette machine)** : une session de **128 editeurs** passe largement la
cible (p95 16 ms) ; **192** passe (p95 60 ms) ; **256** est au bord (13-436 ms selon le run).
Le defaut du serveur est 128, le plafond 256 (a n'activer qu'apres un bench sur la machine cible).
Forme B : 384 utilisateurs en 64 sessions passent avec une grande marge (CPU 33 %).

## Rust : decision, "pourquoi pas maintenant"

Le profil dit que le cout etait l'appel systeme d'ecriture, pas du code JavaScript : un serveur
Rust ferait les memes ecritures socket. Apres le groupement des ecritures, A/128 tourne a 40 % d'un
coeur et A/192 a 69 % avec p95 60 ms, donc la cible (A/128 sous 250 ms) est atteinte avec ~15x de
marge sur le p95 sans quitter Node. En face, le cout d'un module ou serveur Rust est reel : un addon
N-API demande une compilation par plateforme et par ABI Node (et casse la regle "zero dependance
runtime, TypeScript execute tel quel") ; un serveur Rust complet dupliquerait la logique du
protocole `v:1` (validation, branches, fusions, resolution de conflits, digest) et ses tests.
**Pas de prototype `server-rs/`.**

Ce qui declencherait Rust : (1) un besoin mesure au-dela de ~192 membres dans UNE session (le mur
restant est le debit de sortie, ~440 Mo/s a 256 : O(n^2) inevitable, a traiter d'abord par un
fan-out filtre par interet, pas par un langage) ; (2) un profil montrant du temps CPU dans notre
JS (plus de 30 % hors `writeBuffer`) ; (3) un hebergement mono-coeur ou chaque ms compte. Dans
ces cas, le premier candidat est un module chaud isole (encodage de trames + fan-out) et non une
reecriture, et le plan B moins cher est de repartir les sessions sur plusieurs processus Node.
