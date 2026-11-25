# Dépannage

Un symptôme, sa cause probable, et où le vérifier. Tout ce qui suit a été
observé dans un vrai Arma 3, pas déduit.

---

## Le menu ne s'ouvre pas du tout

**Cause la plus fréquente : l'addon n'est pas à jour.**

```bash
python tools/pack_pbo.py --install
```

Sans `--install`, le packer écrit dans `build/` et **rien n'est copié dans le
dossier du jeu**. C'est arrivé pendant le développement : un run complet de
l'autotest a validé un `.pbo` d'une heure plus ancienne, et le seul indice était
une erreur `XML parsing error` pour du balisage supprimé deux commits plus tôt.

Si ça persiste, dans le RPT :

- `preInit: defaults ready` absent → l'addon n'est pas chargé du tout.
- une erreur de compilation SQF → `node tools/sqf_lint.cjs`.
- `.RscText: Member already defined` → une classe déclarée deux fois dans la
  config ; `config_lint` le voit.

---

## Le dialogue s'ouvre, mais tout est empilé

**Cause : `fn_menuStatus` n'a pas sélectionné d'onglet.**

C'est ce qui affiche un seul panneau à la fois. Si l'onglet JOIN s'affiche avec
les champs HOST et ABOUT par-dessus, il n'a pas été appelé à l'ouverture.

Vérification : `[EEM] menuTab` doit apparaître dans le RPT après
`menuWire: controls wired`.

---

## L'interface est en anglais alors qu'Arma est en français

Regarder cette ligne dans le RPT :

```
[EEM] preInit: language=French -> EEM_lang=fr
```

`language` d'Arma renvoie **un nom**, pas un code ISO : `"French"`, pas `"FR"`, ni
`"fr-FR"`. Une détection qui découpe sur `-` et cherche un préfixe `fr` ne
trouvera jamais, et toute l'interface restera en anglais **sans la moindre
erreur**. C'est exactement ce qui est arrivé.

Forcer une langue : `missionNamespace setVariable ["EEM_lang", "en"]` avant
l'ouverture du menu.

---

## `OFFLINE` alors que le serveur tourne : BattlEye a bloqué l'extension

Symptôme : l'onglet HOST (ou le bandeau « server OFFLINE ») dit hors ligne, le
serveur répond pourtant. Le RPT contient, à chaque appel :

```
Call extension 'EEM' could not be loaded: Ressources système insuffisantes pour terminer le service demandé.
```

(en anglais : `... Insufficient system resources exist to complete the requested service.`)
et le résultat de l'appel est `["",-1,403]`. Vérifiez aussi la ligne de commande
au début du RPT : `-beservice` signifie que le jeu a été lancé **avec BattlEye**.

Cause : BattlEye refuse de charger une DLL non signée (`EEM_x64.dll`). Le message
« ressources insuffisantes » est celui de ce blocage, pas un manque de mémoire.
Cela arrive quand le jeu est lancé par Steam (`-applaunch`), par le lanceur Arma 3
(BI launcher) ou par `arma3battleye.exe`. Steam ne permet pas de couper BattlEye.

Correctif :

1. Lancer avec **Play** dans le launcher EEM : il démarre `arma3_x64.exe`
   directement, sans BattlEye et sans `-beservice`. L'édition collaborative d'Eden
   n'a pas besoin de BattlEye.
2. Si vous lancez à la main : depuis le BI launcher, onglet **Paramètres**,
   décochez BattlEye ; ou lancez `arma3_x64.exe` directement (raccourci). Les
   options de lancement Steam ne suffisent pas à couper BattlEye : passez par
   l'exécutable.
3. Vérifiez que `@EEM\EEM_x64.dll` existe (le launcher le montre dans son
   pre-flight « Extension dans @EEM »). Un `EEM_x64.dll` oublié à la racine d'Arma
   est signalé par le launcher et `pack_pbo.py --install` : supprimez-le à la main.

---

## La liste des mods du launcher est incomplète

Le launcher lit quatre sources (dossiers `@` du jeu, `!Workshop`, le contenu
Workshop de **toutes** les bibliothèques Steam, et ce que connaît le launcher
Arma 3 dans `%LOCALAPPDATA%\Arma 3 Launcher`). Si un mod manque : il n'a pas de
dossier `addons`, ou sa bibliothèque Steam n'est pas dans
`steamapps\libraryfolders.vdf`. Voir docs/LAUNCHER.md, « Where mods come from ».

---

## L'onglet HOST affiche `OFFLINE`

Si le serveur tourne et que le RPT contient `could not be loaded`, c'est la
section précédente (BattlEye).

L'addon ne joint pas le serveur. Dans l'ordre :

1. Le serveur tourne-t-il ? `node server/src/index.ts` doit afficher son port.
2. L'adresse est-elle juste ? `ws://127.0.0.1:8090` ne marche que si le serveur
   est sur la même machine.
3. Le pare-feu Windows bloque-t-il le port ?

`transport connect rc=` dans le RPT donne la réponse brute.

---

## Rien ne se synchronise entre deux clients

1. **La révision avance-t-elle chez les deux ?** Onglet ABOUT. Si elle reste
   figée chez B, le problème est réseau.
2. **Le canal des snapshots est-il ouvert ?** L'onglet ABOUT l'affiche.
3. **Les deux clients ont-ils les mêmes mods ?** L'addon refuse la connexion si
   les listes divergent, et le dit.

Un `DESYNC detected` dans le RPT signifie que l'état local et le serveur ont
divergé : ouvrir le menu et restaurer un snapshot.

---

## Un bouton n'ajoute aucun journal

Soit il n'est câblé, soit il est câblé dans un fichier qui ne compile pas.

```bash
node tools/check_dialog.cjs
```

Il détecte un bouton déclaré dans la config que rien ne câble. **Attention** : il
ne compte une boucle comme un câblage que si elle contient `ctrlAddEventHandler`.
`fn_menuShowYou` parcourt les mêmes cellules pour les repeindre, et compter ça
comme un câblage laissait passer la suppression du vrai handler.

Si le fichier ne compile pas, **tout** le fichier est mort, silencieusement.
Chercher dans le RPT :

```
Error in expression <...>
File eem\functions\fn_xxx.sqf..., line NN
```

La ligne indiquée ne correspond pas au fichier sur le disque : le préprocesseur
consomme les commentaires. Chercher le `if` et le `params` juste au-dessus.

---

## Le sélecteur de couleur ne change rien chez les autres

Trois vérifications :

1. **La couleur est-elle dans la palette ?** Le serveur rejette ce qu'il n'a pas
   proposé, et remplace par la cellule 0. Sans message : c'est par conception.
2. **L'idc est-il un littéral ?** `idc = 90 + i;` dans une config donne le même
   idc à toutes les cellules, et il n'y en a qu'une. `config_lint` le refuse
   maintenant.
3. **Le serveur tourne-t-il avec la bonne palette ?** `server/src/palette.ts` est
   généré ; s'il est périmé, il rejette les cellules récentes.

---

## Le bouton Undo ne fait rien, ou le redo non plus

`AT15b.redone` est un défaut connu : le redo est soumis au serveur et l'état ne
revient pas. Les pistes sont dans `docs/TODO.md` §1.

En attendant, l'annulation simple fonctionne. Ne pas Rebuild les branches en
espérant réinitialiser l'état.

---

## L'autotest affiche `DONE pass=... fail=...` mais `AT12`/`AT13` ne sont pas dedans

Ils y sont maintenant : avant, ils faisaient un `diag_log` « standalone après
DONE » et n'étaient comptés nulle part, si bien qu'un `FAIL missing ["idc 51"]`
pouvait apparaître à chaque run pendant que le résumé annonçait `fail=1`.

Si un `AT12` ou `AT13` apparaît dans le `DONE` et ne devrait pas, son contrat cite
un `idc` qui n'existe plus. La liste est dans `fn_autotest.sqf` ; elle suit la
config, donc la reconstruire est plus sûr que la deviner.

---

## L'autotest ne démarre pas du tout

Il se déclenche à l'`init3DEN`, c'est-à-dire dans l'éditeur 3D. Trois écrans le
précèdent : menu principal → choix d'île → **composition du monde** → éditeur 3D.

Si le run s'arrête sur l'écran de composition, rien n'a été testé. C'est un piège
de l'automatisation : le bouton de validation n'a pas de position stable, et une
autre application peut prendre le premier plan entre deux clics.

---

## `Error ] manquante` ou `Error ) manquante`

Pres toujours un `params` mal placé ou une commande utilisée comme suffixe. Voir
`docs/CONTRIBUTING_GUIDE.md` §1 et §2. Le message nomme un symbole qui n'est pas
la cause.

---

## Quelque chose a plante : tout recuperer en un clic

Cliquer sur **Signaler un probleme** puis envoyer le zip, au lieu de chercher les fichiers un par un.

| Ou | Comment |
|---|---|
| Eden | panneau EEM > Reglages > **Report problem**, ou menu EEM > Aide > **Report a problem...** (la seconde entree ajoute les dumps de plantage) |
| App | Journaux > **Signaler un probleme** > **Collecter les journaux** ; boutons **Copier le chemin**, **Ouvrir le dossier**, **Ticket GitHub** (titre et environnement seulement, jamais de journal dans l'URL) |

Resultat : `%LOCALAPPDATA%\EEM
eports\EEM-report-<date>.zip` (les 10 derniers sont gardes).

```
README.txt  REDACTION.txt  summary.txt  version.json  mods.txt  settings.json
startup-checks.json  launch-intents.log  crash-marker.txt
logs/arma/<3 derniers>.rpt          en entier
logs/arma/crash-dumps.txt           .mdmp/.bidmp des 24 h, par nom
logs/eem-extension.log  logs/eem-launcher.log  logs/eem-server.log.tail
dumps/                              seulement si "inclure les dumps"
```

Toujours masques : jetons admin, jetons de reconnexion, mots de passe (`token`, `password`, `secret`,
`ticket`, `Authorization`/`Bearer`, `user:pass@` dans une URL, toute suite de 32 chiffres hexadecimaux). Le nom
d'utilisateur Windows dans `Users\<nom>` devient `%USER%`. Les URL de serveur sont gardees. `REDACTION.txt` donne le compte.

**Marqueur de plantage.** L'extension ecrit `%LOCALAPPDATA%\EEM\sessions\<pid>.run` au demarrage et le supprime a la
sortie propre. S'il reste au demarrage suivant, `crash-pending.txt` est cree et le dock (et l'app) proposent "EEM a detecte un
plantage la derniere fois, collecter les journaux ?". Un arret force par le Gestionnaire des taches produit la meme proposition.
Si la proposition revient a chaque fois : supprimer `%LOCALAPPDATA%\EEM\crash-pending.txt` et `...\sessions\*.run`.

**Le bouton dit que l'extension n'est pas chargee** : voir "BattlEye a bloque l'extension" plus haut ; envoyer alors le `.rpt` le
plus recent de `%LOCALAPPDATA%\Arma 3`. **`error:no-tar`** : le zip est fait par `tar.exe` de Windows (Windows 10 1803 ou plus).

---

## Où est le journal

| Journal | Chemin |
|---|---|
| RPT d'Arma | `%LOCALAPPDATA%\Arma 3\*.rpt`, le plus récent |
| Serveur | `server-8090.log` (ignoré par git) |
| Serveur, structuré | le dossier du serveur, un `.json` par rotation |
| Trafic extension | `EEM_traffic.log` à côté de l'exécutable |

Dans le RPT, filtrer sur `[EEM]` ou `[EEM-AT]`.

---

## Le build est vert mais le jeu ne se lance pas

`node tests/run.ts` ne couvre que le protocole serveur. Il ne compile pas le SQF.

```bash
node tools/sqf_lint.cjs        # parenthèses, accolades
node tools/config_lint.cjs     # structure de la config
node tools/module_shape.cjs    # forme CJS des modules exécutés
```

Et ensuite un run Arma. Un build vert et un addon mort ont coexisté plusieurs fois
ici, précisément parce qu'un fichier SQF invalide est *silencieux* : il ne
compile pas, et tout ce qu'il contient ne s'exécute jamais.

---

## Une reconnexion est refusee (`clientid-in-use`, `resume-token-required`)

Le serveur delivre un `resumeToken` a la premiere jonction d'un clientId ; sans lui,
un clientId deja connu est refuse (et un slot hote/admin ne peut pas etre repris).

1. Le RPT contient-il `[EEM] resume token kept for session ...` apres la jonction ? Sinon la
   trame `session.state` / `session.created` n'a pas porte de jeton (serveur trop ancien).
2. Le jeton n'est envoye qu'a la paire (session, clientId) pour laquelle il a ete emis. Changer
   de session, ou de clientId, repart de zero : c'est voulu.
3. L'extension rejoue elle-meme la derniere jonction apres une coupure ; elle y ajoute le jeton
   recu par `callExtension ["resume", [jeton]]`. Une DLL anterieure a la version 1.2.0 ne
   connait pas `resume` : reconstruire (`extension/`, voir docs/BUILD.md).
4. Le jeton n'est jamais journalise. Ne pas chercher sa valeur dans le RPT.

## Apres « Jouer » dans Eden, la session est perdue (`dockQuery: not connected`)

Mesure dans un rapport 0.4.8 (2026-11-18) : l'apercu demarre une autre mission. Le RPT montre
`Starting mission: tempMissionSP`, puis `preInit: language=...` (un espace de mission neuf), puis,
de retour dans Eden, plus aucune ligne `init3DEN`, plus de boucle EEM, et `dockQuery: not connected`.
L'extension, elle, etait toujours dans la session ; c'est le clic sur Connexion qui la fermait
(`connect argv` puis `disconnected, retry` dans `EEM_traffic.log`) et repartait en mode ecoute.

Depuis 0.4.9 :

1. Le RPT doit contenir `[EEM] preview: start ...` au lancement de l'apercu et `[EEM] preview: back in
   Eden ...` au retour. Si la seconde manque, un clic sur n'importe quel bouton du panneau relance
   EEM (`(dock)` dans la ligne).
2. `[EEM] preview: restore: identities kept=... dropped: ...` dit combien d'objets ont garde leur lien ;
   les autres sont repares depuis le serveur (`heal: N entities repaired`).
3. Toujours hors session ? Le bouton Connexion affiche `Rejoindre` : un clic remet dans la derniere
   session, sans mot de passe tant que ce jeu garde son jeton de reprise. Menu EEM > Session > Rejoin
   last session fait de meme.
4. `Variable 'eem_mapctrl' does not support serialization` au demarrage : addon anterieur a 0.4.9.

## Le bouton de la console ne fait rien, ou affiche une erreur

Lire la notification Eden, puis `[EEM] openConsole: ... result=<x>` dans le RPT.

| Resultat | Cause | Correctif |
|---|---|---|
| `launcher` / `server` | la page s'est ouverte ; si aucune fenetre n'apparait, le navigateur par defaut est en cause | ouvrir a la main `http://<serveur>/admin/` |
| `error:not-connected` | pas connecte a un serveur | se connecter d'abord |
| `error:rate-limited` | deux clics en moins de 2 s | attendre |
| `error:bad-view` | vue inconnue (attendu : `[a-z0-9_-]{1,24}`) | bug de l'appelant |
| `extension too old` | DLL anterieure a 1.3.0, `openConsole` inconnu | reconstruire et recopier `EEM_x64.dll` (docs/BUILD.md) |
| page ouverte mais `denied` / rien dans Sessions | le serveur a un jeton administrateur | saisir le code de session, ou le jeton, dans la console |


---

## `Config : some input after EndOfFile`, l'addon n'est pas charge

Le RPT refuse tout l'addon au demarrage et aucun `[EEM]` n'apparait. Cause : un
`};` en trop dans `addon/config.cpp` ferme le fichier trop tot. Lancer
`node tools/config_lint.cjs` (il lit le fichier entier) et corriger la ligne
signalee. Voir AGENTS.md §4.19.

---

## Le panneau reste sur `Loading`, ou ne charge rien (`regex_error`)

1. Le RPT contient `regex_error` : une entree de `allowedHTMLLoadURIs` a un
   antislash simple. Les entrees sont des regex : doubler l'antislash ou utiliser
   `/` (AGENTS.md §4.18).
2. Le panneau s'ouvre mais une vue reste sur `Loading` apres quelques secondes
   avec des pairs connectes : reponse jetee comme « perimee » sous les
   rafraichissements de presence. Corrige le 2026-10-06 (une seule requete en vol
   par vue) ; si ca revient, le panneau est plus ancien que cba8a4d. Reconstruire.
3. Aucun toast ne s'affiche jamais : meme date, `appendChild` recevait trois
   noeuds, la boite de toasts n'etait pas dans la page.
4. Une action affiche un succes puis une erreur : l'ancien code prenait
   `requested` pour un succes ; le panneau attend maintenant l'evenement du
   serveur (12 s de silence = echec).

---

## Windows ne demande pas l'acces, ou les autres PC ne peuvent pas rejoindre (pare-feu)

EEM n'ajoute **aucune** regle de pare-feu et ne demande jamais les droits administrateur : pas de `netsh`, pas de
PowerShell. La premiere fois que le serveur heberge pour d'autres PC (Parametres > Reseau > Demarrer), **Windows affiche
lui-meme** sa fenetre « Autoriser l'acces » pour le programme qui ecoute (`runtime\node.exe` dans l'application, nomme
« Node.js JavaScript Runtime » ; `EEM.exe` ou `eem-server.exe` pour les autres formes). Cliquer **Autoriser l'acces** :
Windows s'en souvient. Elle peut s'ouvrir derriere d'autres fenetres. Un **tunnel cloudflared** n'a besoin d'aucune
autorisation : il ne fait que se connecter vers l'exterieur.

Pas de fenetre, ou elle est partie trop vite :

- **Un clic sur Annuler une fois** cree une regle *bloquante* ; Windows ne redemande plus jamais. EEM le detecte (lecture
  seule du registre des regles) et le dit. Correction par l'interface Windows : Parametres > Reseau > **Ouvrir les parametres
  du pare-feu Windows** (ou Panneau de configuration > Pare-feu Windows Defender > « Autoriser une application ou une
  fonctionnalite a travers le Pare-feu »), **Modifier les parametres**, trouver `node.exe` (ou le programme nomme dans EEM),
  cocher **Prive** (et Public seulement si vous savez pourquoi), OK. S'il y a plusieurs lignes `node.exe` bloquees,
  les supprimer ou les cocher.
- **Autoriser l'acces demande les droits administrateur** : sur un compte standard, Windows demande le mot de passe d'un
  administrateur ; sans lui, la regle n'est pas creee.
- **Les notifications du pare-feu sont desactivees** (Securite Windows > Pare-feu > Parametres de notification), ou une
  strategie d'entreprise les masque : Windows bloque en silence. Les reactiver, puis fermer/relancer le serveur.
- **Reseau en profil « Public »** : la regle creee par la fenetre ne vaut que pour le profil choisi. Passer le reseau en
  Prive (Parametres Windows > Reseau et Internet), ou cocher Public dans la liste des applications autorisees.
- **Pare-feu tiers** (antivirus) : Windows ne montre rien ; autoriser le programme dans cet antivirus.
- Verifier que le serveur ecoute bien pour le reseau : le launcher doit afficher des adresses `http://192.168...` a donner.
  Un serveur lance sans `--lan` n'ecoute que sur 127.0.0.1 et ne declenche jamais la fenetre.

---

## Host / Join attend indefiniment (plusieurs minutes)

Cause historique (corrigee le 2026-10-01) : `connect()` repondait `ok` avant que
la socket existe ; la trame restait dans l'outbox et partait a la connexion
suivante. Si ca se reproduit : le serveur est-il joignable depuis cette machine ?
L'extension doit maintenant repondre une erreur visible. Verifier la version de
`EEM_x64.dll` dans `@EEM` (un `EEM_x64.dll` oublie a la racine d'Arma est ignore).
En mode LAN, lancer le serveur avec le mode LAN activé.

---

## Eden est ouvert mais la session ne demarre pas (lancement Host / Join)

Dans le RPT, `[EEM] stall: launch intent still pending N s after Eden opened (stage=..., socket=...,
world ok=...)`. Les scripts schedules peuvent rester immobiles dans Eden alors que les frames
tournent (AGENTS.md §4.27). Apres 15 s, si `socket=true` et `world ok=true`, EEM envoie la demande
depuis la pompe : `[EEM] intentRequest (watchdog): ...`. Sinon :

- `socket=false` : le serveur n'est pas joignable (voir la section precedente) ;
- `world ok=false` : Eden est sur un autre terrain que la session ; laisser EEM rouvrir Eden ou
  utiliser *Switch map* dans le dock ;
- `intentRequest (...): refused: ...` : le serveur a refuse (mot de passe, session pleine ou
  fermee) ; le message s'affiche aussi dans Eden.

---

## Le lancement automatique n'ouvre pas Eden / mauvais terrain

1. Aucune ligne `[EEM]` dans le RPT et le jeu reste au menu : le hook du menu doit
   etre un `preStart` ; `preInit` ne tourne qu'au demarrage d'un monde (§4.22).
2. `intent: none` ou `role=join server=(none)` : l'intention est lue dans
   `%LOCALAPPDATA%\EEM\intents\<profil>.json` (`default.json` par defaut), champs
   `role` et `serverUrl`. Les noms `action` et `url` sont de l'ancienne ebauche
   (§4.25).
3. Eden s'ouvre sur le dernier terrain du profil, pas sur celui de l'intention :
   avec une scene vide, EEM quitte Eden et rouvre sur le bon terrain ; avec des
   entites, il demande au lieu de tout jeter. Un joueur sur le mauvais terrain est
   refuse par le serveur.
4. Le jeu ne bouge plus pendant le chargement, sans erreur : la fenetre n'a pas le
   focus (meme avec `-noPause`). La mettre au premier plan.
5. `-editor` est ignore et un ecran Welcome s'affiche : profil neuf. Le passer une
   fois a la main ; garder des profils persistants.

---

## Deux Arma sur le meme PC : le second meurt ou n'a pas d'interface

Mesure le 2026-10-06 : meme exe en seconde instance = arret apres
`Initializing stats manager` ; `-client` = pas d'interface ; une exe renommee a
marche une fois, pas de facon fiable. Ce n'est pas un bug d'EEM : un vrai test
multijoueur demande **deux PC** (AGENTS.md §4.24).

---

## `AT15c` echoue ou le redo ne cree rien

Cause historique : un objet cree depuis une entite vivante portait `kind="Group"`
(`all3DENEntities` met les objets a l'index 0, pas 6) et `create3DENEntity` ne
cree rien sans erreur. Si ca revient, chercher dans le RPT `applyCreate creating
... kind=` : il doit dire `Object`. Voir AGENTS.md §4.20.
