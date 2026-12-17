# Addons EEM

Un addon EEM indique à EEM comment garder un mod d'Eden synchronisé. Il ne contient aucun
code de ce mod. Chaque addon est un petit PBO qui ne se charge que si EEM et son mod cible
sont tous les deux chargés.

Il existe deux sortes d'addons :

- **Les addons officiels** sont dans ce dossier. Les mainteneurs les relisent par pull
  request, et EEM les livre à côté de `eem.pbo`.
- **Les addons non officiels** sont livrés dans le PBO de l'auteur du mod, ou dans un mod
  « passerelle » séparé. L'utilisateur les trouve, les active et les désactive depuis
  l'appli EEM ou depuis les réglages en jeu.

## Organisation du dossier

```text
addons/<id>/
  addon.json        qui, quoi, pour quel mod, ce qui a été lu (voir plus bas)
  sheet.hpp         une classe : ce qu'EEM synchronise pour le mod et comment (docs/dev/mod-compat.fr.md)
  functions/        facultatif : fn_<nom>.sqf, seulement si une passerelle ou un rafraîchissement a besoin de code
  manifest.json     ce que le mod définit, écrit par node tools/compat_manifest.cjs <id>
```

`<id>` est en minuscules : lettres, chiffres et `_`, de 2 à 40 caractères. Le nom du dossier
est l'id.

## addon.json

| Champ | Obligatoire | Contenu |
|---|---|---|
| `id` | oui | le nom du dossier |
| `name` | oui | le nom du mod tel que les joueurs le connaissent (80 caractères au plus, ni guillemet ni barre oblique inverse) |
| `version` | oui | la version de l'addon lui-même, en semver (`1.0.0`) |
| `authors` | oui | liste de noms, sans adresse e-mail |
| `target` | oui | la classe `CfgPatches` du mod (`GF_Deformer`) |
| `workshopId` | oui | l'id Steam Workshop du mod, chiffres seulement |
| `url` | oui | `https://steamcommunity.com/...` ou `https://github.com/...` |
| `source` | oui | `https://github.com/...` : le dossier de cet addon dans le dépôt |
| `modSource` | non | `https://github.com/...` : le code source du mod lui-même, quand il est public (CBA_A3) |
| `role` | oui | `editor` (seul l'éditeur a besoin du mod) ou `content` (les joueurs aussi) |
| `minEem` | oui | la plus ancienne version d'EEM avec laquelle l'addon fonctionne, en semver |
| `read` | oui | ce qui a été lu pour écrire la fiche : `[{ "pbo", "file", "version" }]` |
| `reviewed` | non | les fonctions appelées par la fiche qu'un mainteneur a lues : celles du mod, et les `EEM_addon_<id>_fnc_<nom>` de cet addon |
| `status` | non | `supported` (par défaut), `partial` ou `unsupported` |
| `notes` | non | `{ "en": "...", "fr": "..." }`, affiché dans l'appli et sur le site |

Les liens doivent être en https, et seuls steamcommunity.com et github.com sont acceptés
(`source` et `modSource` : github.com seulement). Tout autre champ est une erreur.
`node tools/compat_lint.cjs addons/<id>` vérifie un dossier seul.

Le build écrit `id`, `version`, `name`, `target`, `workshopId`, `url` et `role` dans la classe
de la fiche à partir d'`addon.json`. `sheet.hpp` ne doit pas les définir, et les directives
du préprocesseur sont refusées.

## Ce que le build en fait

`python tools/pack_pbo.py` (les deux builds) lance `node tools/gen_compat.cjs --stage`. Il
empaquette chaque dossier dans `@EEM/addons/eem_addon_<id>.pbo` et
`@EEM-TEST/addons/eem_addon_<id>.pbo`. Un build de release signe ces PBO avec la même clé
que `eem.pbo`. Chaque PBO contient :

- la classe `CfgPatches` `EEM_addon_<id>`, avec `requiredAddons[] = {"EEM", "<target>"}` et
  `skipWhenMissingDependencies = 1`. Sans le mod cible, le jeu saute l'addon au lieu de
  refuser de se charger. 3den Enhanced utilise la même forme pour son module ACE
  facultatif.
- la classe `CfgFunctions` `EEM_addon_<id>`, pour les fichiers de `functions/`. Une fonction
  s'appelle `EEM_addon_<id>_fnc_<nom>`.
- `CfgEEMCompatOfficial >> <classe de la fiche>`. Le `config.cpp` d'EEM déclare cette racine
  vide.

EEM se charge et fonctionne sans aucun PBO d'addon.

`node tools/gen_compat.cjs` écrit aussi :

- `addon/functions/fn_compatReviewed.sqf` : l'union des listes `reviewed`, utilisée par la
  politique par défaut pour le code des mods ;
- `build/addons-index.json`, `build/compat-index.json` et `site/data/addons.json` : la même
  liste, décrite dans « L'index ». Seul `site/data/addons.json` est dans git ; `build/` ne l'est pas.

`node tools/gen_compat.cjs --check` échoue quand une des sorties versionnées n'est plus à
jour.

Au chargement, `EEM_fnc_compatScan` n'accepte une classe de `CfgEEMCompatOfficial` que si
ces trois conditions sont remplies :

- un seul addon la définit ;
- le nom `CfgPatches` de cet addon commence par `EEM_addon_` ;
- cet addon vient du même dossier de mod qu'EEM.

Si une condition échoue, la fiche est quand même utilisée, mais avec le rang d'une fiche
passerelle (la fiche d'un auteur passe devant) ; la raison est notée dans le RPT et listée dans
ses `problems`.

## Désactiver un addon

Chaque fiche peut être désactivée sur un PC sans rien décharger :

```sqf
["mp_object_scaler", false] call EEM_fnc_compatAddonSet;   // désactivée
["mp_object_scaler", true]  call EEM_fnc_compatAddonSet;   // réactivée
```

Les ids désactivés sont gardés dans `profileNamespace` sous `EEM_compatOff`, donc le choix
survit à un redémarrage. Les fiches sont relues tout de suite. Quand une fiche est
désactivée, le mod passe à la fiche suivante, ou à la synchro automatique.

`EEM_fnc_compatList` (copiée dans `uiNamespace` sous `EEM_compatMods`) renvoie une ligne par
mod d'Eden. En plus des champs existants, chaque ligne a :

| Champ | Sens |
|---|---|
| `id` | l'id de la fiche, c'est ce que prend `EEM_fnc_compatAddonSet` |
| `version` | la version de la fiche |
| `official` | si la fiche vient d'un PBO d'addon EEM |
| `enabled` | si la fiche est activée |
| `loaded` | si la fiche est utilisée en ce moment |
| `targetLoaded` | si le mod lui-même est chargé |

## L'index (pour l'appli et le site)

Les trois fichiers ont le même contenu : `{ "format": 2, "generator", "official": true, "mods": [...] }`.
Chaque entrée de `mods` a ces champs :

| Champ | Contenu |
|---|---|
| `id`, `name`, `version`, `authors` | repris d'`addon.json` |
| `target` | la classe `CfgPatches` du mod |
| `workshopId`, `steamUrl` | le mod sur le Steam Workshop |
| `source` | le dossier de l'addon dans ce dépôt |
| `modSource` | le code source du mod lui-même, seulement quand `addon.json` le donne |
| `role` | `editor` ou `content` |
| `tier` | 1 attributs automatiques, 2 fiche, 3 passerelle |
| `status`, `notes` | comme dans `addon.json` |
| `minEem` | la plus ancienne version d'EEM avec laquelle l'addon fonctionne |
| `carriesCode` | si la fiche appelle des fonctions |
| `pbo` | `eem_addon_<id>.pbo` |

Qui le lit, et où :

- Le build du site (`tools/site_pages/build.cjs`) lit `site/data/addons.json`, ou le chemin
  donné dans `EEM_COMPAT_INDEX`.
- L'appli native (`app-native/src/core/compat.rs`) lit le chemin donné dans `EEM_ADDONS_INDEX`
  ou `EEM_COMPAT_INDEX`, puis `build/addons-index.json` et `build/compat-index.json` quand
  `node tools/gen_compat.cjs` les a écrits, puis `site/data/addons.json`.
- L'appli cherche aussi `compat-index.json` à côté de son exécutable.
- Les deux lisent la liste sous `mods`.

## Ajouter un addon officiel par pull request

1. Récupérez le mod sur le Workshop. Lisez ses PBO avec
   `node tools/compat_check.cjs <dossier du mod>`. Cet outil ne fait que lire les fichiers ;
   il n'exécute jamais rien. Notez les attributs d'Eden qu'EEM synchronise déjà seul
   (niveau 1).
2. N'écrivez une fiche que pour ce que le niveau 1 ne couvre pas : attributs qui ont besoin
   d'un appel de rafraîchissement, données de mission trop grosses pour un attribut (une
   passerelle), valeurs qui ne doivent jamais voyager, ou règles de forme.
3. Créez `addons/<id>/addon.json` et `addons/<id>/sheet.hpp`. N'ajoutez `functions/` que
   pour une passerelle ou un rafraîchissement sans fonction dans le mod. Lancez
   `node tools/compat_manifest.cjs <id>` pour enregistrer ce que le mod définit dans
   `manifest.json` ; `tests/compat_manifest.test.ts` échoue si la fiche nomme un attribut ou une
   fonction absente du mod.
4. EEM appelle seulement les fonctions du mod ; il ne copie jamais leur code. Listez dans
   `reviewed` chaque fonction appelée par la fiche, et seulement après l'avoir lue. Dans
   `read`, indiquez le PBO, les fichiers et la version.
5. Lancez `node tools/gen_compat.cjs`, `node tools/compat_lint.cjs`, `node tools/sqf_lint.cjs`
   et `node tests/run.ts`. Committez `fn_compatReviewed.sqf` et `site/data/addons.json`
   régénérés.
6. Construisez les deux mods avec `python tools/pack_pbo.py` et
   `python tools/pack_pbo.py --force-autotest`. Vérifiez dans le RPT que `eem_addon_<id>` se
   charge avec le mod et qu'il est sauté sans lui.
7. Dans la pull request, mettez le lien de la page Workshop, listez ce que vous avez vérifié
   dans Eden avec deux PC, et dites ce qui ne se synchronise pas.

Le relecteur vérifie :

- `addon.json` et ses liens ;
- que chaque fonction appelée a été lue ;
- que les règles tiennent le code à l'écart de toute valeur que le mod compile ;
- que `role` est juste ;
- qu'aucun code n'a été copié du mod.

## Livrer le vôtre (auteurs de mods et mods passerelles)

Un addon non officiel a la même forme. La seule différence est que la classe va dans votre
propre PBO, sous `CfgEEMCompat`. Ici, c'est un petit PBO qui n'existe que pour EEM :

```cpp
class CfgPatches {
    class MyMod_EEM {
        requiredAddons[] = {"EEM", "MyMod"};
        skipWhenMissingDependencies = 1;
        units[] = {}; weapons[] = {};
        requiredVersion = 2.22;
    };
};
class CfgEEMCompat {
    class MyMod {
        id = "mymod"; version = "1.0.0"; name = "My Mod"; target = "MyMod";
        workshopId = "123456789"; url = "https://steamcommunity.com/sharedfiles/filedetails/?id=123456789";
        role = "content";
        attributes[] = {{"Object", "MyMod_size"}};
        rules[] = {{"Object", "MyMod_size", "number"}};
    };
};
```

- **Un auteur de mod** peut livrer ce petit PBO dans le dossier `addons/` de son mod. Avec
  `skipWhenMissingDependencies = 1` et EEM dans `requiredAddons`, le jeu le saute pour les
  joueurs qui n'utilisent pas EEM. Ou bien mettre seulement la classe `CfgEEMCompat` dans
  l'addon principal du mod, sans `requiredAddons` vers EEM : sans EEM, c'est une config que
  personne ne lit. N'ajoutez jamais EEM aux `requiredAddons` de l'addon principal, car le mod
  lui-même aurait alors besoin d'EEM.
- **Un mod passerelle** est un élément Workshop séparé qui demande à la fois EEM et le mod
  cible.
- Mettez à la racine du dossier du mod un `addon.json` avec les mêmes champs. L'appli s'en
  sert pour afficher l'addon avant le lancement d'Arma. `source` peut être n'importe quel
  dépôt github.com.
- Vérifiez la classe avec `node tools/compat_lint.cjs chemin/vers/config.cpp`, et le dossier
  avec `node tools/compat_lint.cjs chemin/vers/dossier`.

Les règles pour une fiche non officielle :

- Quand plusieurs fiches visent le même mod, une seule l'emporte : celle de l'auteur du
  mod, puis celle d'un mod passerelle, puis l'officielle. Désactiver la gagnante laisse la
  suivante prendre le relais.
- Les fonctions que votre fiche appelle ne s'exécutent que si la politique de code des mods
  de la session le permet. La politique par défaut n'exécute que les fonctions relues par
  les mainteneurs d'EEM.
- Une classe `CfgEEMCompatOfficial` venant de votre PBO n'est pas officielle : elle compte comme
  une fiche passerelle, avec un problème noté. Seuls les PBO d'addons d'EEM peuvent remplir cette
  racine. Utilisez `CfgEEMCompat`.

### Comment l'appli trouve les addons non officiels (contrat pour l'appli native)

L'appli lit ce qui suit. C'est une spécification ; le code de l'appli n'est pas encore
écrit.

1. **Liste officielle :** `compat-index.json` (voir « L'index »).
2. **Éléments Workshop :** chaque dossier sous
   `steamapps/workshop/content/107410/<workshopId>/`. Un dossier est un addon EEM quand un de
   ses `addons/*.pbo` déclare `CfgEEMCompat`. Le plus souvent, le `CfgPatches` de ce PBO
   liste aussi `EEM` dans `requiredAddons`. L'appli lit les PBO avec le même lecteur que
   `tools/compat_check.cjs` et n'exécute jamais rien. Un `addon.json` à la racine du dossier,
   s'il existe, donne les détails. Les dépendances Workshop ne sont pas dans le dossier du
   mod, donc l'appli ne s'appuie pas dessus.
3. **Dossiers locaux :** chaque dossier que l'utilisateur ajoute dans les réglages de
   l'appli. Il a la même organisation qu'un mod Workshop (`addon.json` à la racine,
   `addons/*.pbo`).

Pour chaque addon trouvé, l'appli lit ces champs de son `addon.json` :

- `id`, `name`, `version`, `authors`, `target`, `workshopId`, `url`, `source`, `role`,
  `minEem`, `status`, `notes`.

Sans `addon.json`, l'appli prend les `name`, `target`, `workshopId` et `role` de la classe
elle-même.

L'appli affiche l'addon comme non officiel, avec son lien source. Elle emploie ces termes :

- **Installé :** le dossier existe.
- **Activé :** le mod est dans la liste de lancement.
- **Recherché :** filtré par nom ou par cible dans la liste.

L'interrupteur par addon (`EEM_compatOff`) vit dans le profil du jeu. Il se change en jeu,
par `EEM_fnc_compatAddonSet`. L'appli ne l'écrit pas.
