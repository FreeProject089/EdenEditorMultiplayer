# Prise en charge des mods

Version simple : [Mods et compatibilité](../user/mods.fr.md).

!!! abstract "En bref"
    La plupart des mods Eden se synchronisent seuls (niveau 1). Une fiche ajoute formes et rafraîchissements
    (niveau 2). Deux fonctions font le pont pour un état hors des attributs Eden (niveau 3). Rien de reçu n'est
    compilé.

<a id="the-short-version"></a>
<a id="how-do-i-make-my-mod-work-with-eem"></a>

## Comment faire marcher mon mod avec EEM ?

Regardez ce qu'EEM détecte, puis n'ajoutez que ce que le niveau 1 ne peut pas deviner.

1. Chargez votre mod et lancez `node tools/compat_check.cjs "<dossier du mod>"`.
2. Que des attributs Eden ordinaires, aucun qui compile sa valeur : c'est fini (niveau 1).
3. Des valeurs qui demandent une forme, ne doivent jamais voyager, ou exigent de prévenir le mod après un changement distant : écrivez une fiche (niveau 2).
4. Un état gardé hors des attributs Eden : donnez à EEM une fonction d'export et une d'import (niveau 3, un pont).
5. Vérifiez la fiche avec `node tools/compat_lint.cjs`.
6. Essayez-la avec deux éditeurs Eden et `compatDiag` activé (voir [Diagnostic](#diagnostics)).

Pour savoir si un mod marche déjà, la liste est sur le site et dans la page Compatibilité de l'appli.

<a id="rules-that-never-bend"></a>
<a id="what-does-eem-never-do-with-a-mod"></a>

## Que ne fait jamais EEM avec un mod ?

Il n'en dépend jamais, ne compile jamais de données reçues, et ne supprime jamais une entité parce qu'un mod manque.

| Règle | En pratique |
|---|---|
| Aucune dépendance, dans aucun sens | `eem.pbo` n'a de `requiredAddons` sur aucun mod. Sans EEM, `CfgEEMCompat` est une config que personne ne lit |
| Les fiches officielles sont à part | chacune est son propre PBO (`eem_addon_<id>.pbo`, depuis [`addons/`](../../addons/README.fr.md)) qui ne se charge qu'avec son mod |
| Le serveur décide | les clients proposent ; aucune fiche n'y change rien |
| Rien de ce qui vient du réseau n'est compilé | une fiche nomme des fonctions ; EEM vérifie que le nom existe déjà comme code compilé, puis l'appelle. Les valeurs reçues passent les règles de la fiche avant toute écriture |
| Un membre sans le mod ne perd rien | les valeurs d'attributs inconnus sont mises de côté, intactes, et renvoyées telles quelles si l'entité est supprimée |

<a id="three-tiers"></a>
<a id="which-tier-is-my-mod"></a>

## Quel est le niveau de mon mod ?

Le niveau dépend de l'endroit où le mod range ses données.

| Niveau | Ce que le mod fournit | Exemple |
|---|---|---|
| 1. Automatique | Rien. Ses données sont des attributs Eden (`Cfg3DEN`). | 3den Enhanced, presque entièrement |
| 2. Fiche | Une classe `CfgEEMCompat` : règles, appel de rafraîchissement, attributs à ne jamais envoyer. | Multiplayer Object Scaler |
| 3. Pont | Deux fonctions : l'une exporte l'état du mod, l'autre l'importe. | Deformer, réglages CBA_A3 |

<a id="tier-1-automatic"></a>
<a id="which-mod-data-syncs-with-no-work"></a>

### Quelles données de mod se synchronisent sans rien faire ?

Chaque attribut `Cfg3DEN` du jeu lancé. EEM les lit dans la config, donc sans aide pour :

- les attributs d'objet, de groupe, de déclencheur, de waypoint, de logique et de marqueur (`Cfg3DEN >> <type> >> AttributeCategories >> * >> Attributes >> *`) ;
- les attributs de véhicule et de module de `CfgVehicles` ;
- les attributs de mission de toute section `Cfg3DEN >> Mission` sauf `Preferences` (les réglages d'éditeur propres à l'utilisateur).

Les limites :

| Limite | Valeur |
|---|---|
| Une valeur | 20000 caractères ; au-delà, il faut un pont |
| Attributs lus par classe d'entité | 300 (`EEM_attrSpecCap`, borné de 1 à 500). Ceux du moteur (`unitLoadout`, `ammoBox`, `pylons`...) passent en premier : un mod ne peut pas les repousser. Au-delà, le RPT note combien ne sont pas synchronisés |
| Attributs de code | un contrôle d'éditeur de code, ou un nom avec un mot de code (`init`, `condition`, `statement`, `script`, `expression`, `code` et quelques autres), n'est synchronisé que si l'hôte autorise le code d'init (`allowInit`) |
| Attributs `NUMBER` et `BOOL` | des données même dans un éditeur de code : seul du texte peut porter du code |

<a id="tier-2-a-compatibility-sheet"></a>
<a id="when-do-i-need-a-compatibility-sheet"></a>

### Quand faut-il une fiche de compatibilité ?

Quand le niveau 1 devinerait mal. Une fiche dit à EEM :

- la forme d'une valeur avant écriture, parce que certains mods passent leurs propres chaînes à `compile` ;
- de prévenir le mod après une écriture distante, parce que `set3DENAttribute` n'exécute pas toujours l'`expression` de l'attribut ;
- qu'un attribut ne doit jamais voyager (un cache, une valeur qui n'a de sens que sur un PC) ;
- quelles valeurs de mission surveiller hors de `Cfg3DEN >> Mission`.

<a id="tier-3-a-bridge"></a>
<a id="how-does-a-bridge-carry-a-mods-state"></a>

### Comment un pont transporte-t-il l'état d'un mod ?

En attributs de mission ordinaires d'une section `EEMCompat`. Le mod donne deux fonctions ; EEM gère le transport, les
versions, les copies, les conflits et la taille.

L'en-tête est la clé `<base>|h`, chaque morceau `<base>|<i>`.

| Élément | Valeur |
|---|---|
| Taille d'un morceau | 6000 caractères, 60 morceaux au plus (un état de plus de 360000 caractères prend des morceaux plus gros) |
| En-tête | une empreinte de chaque morceau et de l'ensemble |
| Taille maximale | 400000 caractères par défaut (`bridgeMaxChars`, jusqu'à 1000000) |
| Intervalle entre deux coups d'œil | 5 s par défaut (`bridgeInterval`, de 2 à 60) |
| Au-delà de la limite | rien n'est envoyé, chaque membre garde la dernière version, l'utilisateur voit un message une fois |

Les attributs de mission sont déjà dans chaque instantané, arrivée, copie, fusion et restauration, sans changement
côté serveur. Un état de 400 Ko fait une vingtaine d'opérations.

Le canal des fichiers de mission n'a pas été retenu : l'extension le pilote, une fonction de mod ne peut pas
l'alimenter.

<a id="what-happens-when-two-pcs-change-a-bridged-state"></a>

### Que se passe-t-il quand deux PC changent un état ponté ?

La dernière version complète gagne, puisque l'état entier est une seule valeur.

- Une version distante arrive alors que ce PC a un changement non envoyé : ce PC garde le sien et l'envoie.
- Rejoindre n'écrase jamais la session avec votre état : la version de la session est importée d'abord.
- Seul l'hôte ou un admin amorce une session qui n'a pas d'état.
- Un import échoué (la règle de session, une fonction absente, des données refusées par les règles) : ce PC garde ce qu'il a, et ne le pousse pas par-dessus la version de la session tant qu'il n'est pas modifié ici.
- Un état vide n'est jamais envoyé : effacer les données d'un mod ne se transmet pas.

<a id="tier-3-keyed-one-attribute-per-key"></a>
<a id="how-does-a-keyed-bridge-send-one-key-at-a-time"></a>

### Comment un pont par clé envoie-t-il une clé à la fois ?

Avec `bridgeKeyed = 1`, chaque clé de l'export devient son propre attribut de mission : la fusion se fait par clé.

1. L'export renvoie `[[clé, valeur], ...]`. Une clé fait 1 à 80 caractères parmi `a-z 0-9 _`.
2. Chaque clé devient `EEMCompat` / `<base>|k|<clé>`. `<base>` est la cible en minuscules ; `_` s'écrit `-` dans les deux parties, car le contrôle des mots de code du serveur coupe les noms aux `_`.
3. La valeur est `"a"` suivi de `str [valeur]`, 20000 caractères au plus, relue avec `parseSimpleArray`, jamais compilée.
4. `""` veut dire que la clé a été retirée.

| Sujet | Comportement |
|---|---|
| Fusion | Le serveur garde la dernière écriture de chaque attribut. Deux membres qui changent des clés différentes gardent chacun leur changement ; pour une même clé, le dernier qui écrit gagne. |
| Pas de ping-pong | Chaque PC retient la dernière valeur envoyée ou appliquée par clé, et n'envoie une clé que si l'export diffère. `str` garde 6 chiffres significatifs : chaque membre compare le même texte arrondi. |
| Arrivée | Les clés de la session gagnent : elles sont importées d'abord, et les clés que la session n'a pas sont retirées ici. Seul l'hôte ou un admin amorce une session sans clé. |
| Clés retenues | Une entrée d'export `[clé, valeur, "hold"]` est une clé que ce PC ne peut pas partager (du code alors que la synchro du code est coupée, une valeur refusée par le mod). Elle n'est ni envoyée ni retirée. Quand le code d'init est autorisé, les clés de la session sont de nouveau proposées à l'import. |
| Import | Reçoit `[[[clé, valeur] ou [clé], ...]]` (`[clé]` seule veut dire retirée). Renvoie `"ok"`, `"busy"` (redemandé au coup d'œil suivant) ou une raison (gardée, rien n'est envoyé par-dessus). |
| Débit | Au plus 60 clés par coup d'œil ; les autres partent au suivant. |

<a id="the-sheet-format"></a>
<a id="the-sheet-format-which-fields-can-a-sheet-set"></a>

## Le format d'une fiche : quels champs peut-elle porter ?

Une fiche est une classe dans `CfgEEMCompat` (votre mod, ou un mod passerelle) ou dans `CfgEEMCompatOfficial` (les
addons officiels d'EEM seulement, construits depuis `addons/<id>/`). Renseignez `role` ; tout le reste est facultatif.

| Champ | Type | Sens |
|---|---|---|
| `id` | chaîne | Minuscules, chiffres et `_`, 40 au plus. Sert à l'interrupteur et à la liste des mods. Par défaut : le nom de la classe en minuscules. |
| `version` | chaîne | La version de la fiche elle-même, affichée dans la liste des mods ; coupée à 32 caractères. |
| `target` | chaîne | La classe `CfgPatches` du mod (un identifiant, 64 au plus). Par défaut : le nom de la classe. La fiche est ignorée si cet addon n'est pas chargé. |
| `name` | chaîne | Affiché dans le dock et dans les messages. |
| `role` | `"editor"` ou `"content"` | `editor` : le mod aide seulement à éditer, un membre sans lui n'est pas gêné. `content` : ses valeurs changent ce que reçoivent les joueurs, et une mission qui l'utilise le met dans les mods requis de la session. Toute autre valeur : une erreur du lint, et le jeu prend `editor` avec un problème. |
| `workshopId` | chiffres | Identifiant Steam Workshop, pour le lien « mod manquant ». |
| `url` | chaîne | `http://` ou `https://`, 200 caractères au plus ; sinon ignorée. |
| `attributes[]` | `{{type, propriété}, ...}` | Les attributs qui appartiennent à ce mod. Servent à savoir si une mission « utilise » un mod de contenu. |
| `neverSend[]` | `{{type, propriété}, ...}` | Jamais lus pour l'envoi, jamais écrits à la réception. |
| `rules[]` | `{{type, propriété, forme}, ...}` ou `{type, propriété, forme, préfixe}` | La valeur doit avoir cette forme, dans les deux sens. Préfixe : 8 caractères au plus. |
| `refresh[]` | `{{type, propriété, fonction, {arguments}}, ...}` | Après l'écriture distante de cet attribut, appeler `fonction`. Au plus 8 jetons d'argument : `"entity"`, `"value"`, `"property"`, `"true"`, `"false"`, `"attr:Nom"` (un autre attribut de la même entité), ou un nombre. |
| `missionWatch[]` | `{{section, clé}, ...}` | Valeurs de mission supplémentaires à surveiller. La section `Preferences` est refusée. |
| `bridgeExport`, `bridgeImport` | noms de fonctions | Niveau 3. Les deux ou aucun. |
| `bridgeMaxChars` | nombre | 400000 par défaut, entre 1000 et 1000000. |
| `bridgeInterval` | nombre | Secondes, 5 par défaut, entre 2 et 60. |
| `bridgeKeyed` | 0 ou 1 | 1 : un attribut par clé. Demande `bridgeExport` et `bridgeImport`. |

Chaque tableau garde ses 64 premières entrées. Une entrée mal formée est écartée et listée dans les `problems` de la
fiche.

Le type est `Object`, `Group`, `Trigger`, `Waypoint`, `Logic`, `Marker` ou `Mission`. Pour `Mission`, la propriété
s'écrit `"Section.Clé"`.

<a id="which-shapes-can-a-rule-require"></a>

### Quelles formes une règle peut-elle exiger ?

| Forme | Accepte |
|---|---|
| `number` | un nombre |
| `bool` | un booléen |
| `string` | tout texte, jamais compilé par EEM |
| `numlist` | chiffres, `-+.eE,[]` et espaces, après le préfixe facultatif |
| `idlist` | chiffres et `-` |
| `code` | tout texte, mais écrit ou envoyé seulement quand `allowInit` est activé. Pour une valeur que le mod compile alors que ni son contrôle ni son nom ne le disent. |

<a id="how-are-the-functions-a-sheet-names-called"></a>

### Comment sont appelées les fonctions qu'une fiche nomme ?

Par leur nom, cherché dans `missionNamespace` au moment de l'appel, jamais compilé.

- Un nom ne contient que des caractères d'identifiant (`A-Z a-z 0-9 _`, sans chiffre en tête), 80 au plus.
- Les fonctions `CfgFunctions` comme les globales qu'un mod définit dans son propre init marchent.
- Un nom qui ne désigne pas du code est sauté et noté dans le journal.

Les fonctions des mods s'exécutent une portée sous une liste `private` de toutes les locales qu'affectent les mods
relus (`assigns` dans `addons/<id>/manifest.json`, généré dans `fn_compatReviewed.sqf`).

En SQF, `call` a une portée dynamique : sans cette liste, une locale affectée sans `private` par un mod écraserait
celle de la fonction d'EEM appelante. Oui, vraiment.

<a id="which-sheet-wins"></a>
<a id="which-sheet-wins-when-a-mod-has-several"></a>

### Quelle fiche gagne quand un mod en a plusieurs ?

Une fiche par mod, dans cet ordre : auteur, puis passerelle, puis officielle.

| Rang | D'où vient la fiche |
|---|---|
| auteur | l'addon du mod, ou un addon du même dossier de mod |
| passerelle | tout autre addon (un mod « pont EEM » séparé) |
| officielle | un PBO d'addon EEM (`eem_addon_<id>.pbo`) |

Une classe de `CfgEEMCompatOfficial` n'est officielle que si un seul addon la définit, que son nom `CfgPatches`
commence par `EEM_addon_` et qu'il vient du dossier de mod d'EEM. Sinon elle a le rang d'une fiche passerelle, et la
raison figure dans ses `problems` (dock et RPT).

À rang égal, le nom de classe départage, par ordre alphabétique. Les perdantes sont listées dans le dock sous celle
qui est utilisée (`others`), et le choix est écrit dans le journal :

```text
[EEM] compat sheet used for PHEN_MP_ObjectScaler: PHEN_MP_ObjectScaler (official) code=true reviewed=true refresh=2 neverSend=0 rules=2 bridge=false
```

<a id="what-if-a-sheet-names-an-attribute-the-game-lacks"></a>

### Et si une fiche nomme un attribut que le jeu n'a pas ?

Cette entrée ne fait rien ; le reste de la fiche fonctionne. La fiche reçoit le problème
`... is not an Eden attribute of this game ...`, visible dans le dock et le RPT.

Au chargement, chaque nom de `attributes`, `neverSend`, `rules` et `refresh` est comparé au `Cfg3DEN` du jeu (les clés
de mission aussi à `missionWatch`). Comment une mise à jour de mod qui en renomme un est repérée avant publication :
[Outils](tools.fr.md#what-happens-when-a-mod-update-renames-an-attribute).

<a id="how-do-i-switch-a-sheet-off-on-one-pc"></a>

### Comment désactiver une fiche sur un PC ?

`[id, false] call EEM_fnc_compatAddonSet` ; `true` la réactive. Les ids désactivés vivent dans `profileNamespace`
(`EEM_compatOff`), donc le choix survit à un redémarrage. La fiche suivante gagne alors, ou la synchro automatique
s'il n'y en a pas.

<a id="the-code-gate"></a>
<a id="the-code-gate-which-sheet-functions-run"></a>

## La barrière du code : quelles fonctions de fiche s'exécutent ?

La règle `compatCode` de l'hôte décide. Une fiche porte du code quand elle nomme au moins une fonction. Elle est relue
quand chaque fonction qu'elle nomme est dans les listes `reviewed` des `addon.json` officiels, générées dans
`fn_compatReviewed.sqf`.

| Règle | Fiches dont les fonctions s'exécutent |
|---|---|
| `off` | aucune |
| `reviewed` (par défaut) | seulement les fiches relues |
| `all` | toutes les fiches chargées, et chaque membre reçoit un avertissement ; une fiche aux fonctions non relues demande en plus le oui de chaque PC, donné dans la fenêtre Addons ([Dossier des addons](#addons-folder)) |

- Une fiche sans fonction est toujours permise : elle ne peut que restreindre ce qui est écrit.
- La règle n'assouplit jamais `allowInit` ; une valeur qui ressemble à du code en a toujours besoin.
- En SQF, l'hôte la règle avec `["reviewed"] call EEM_fnc_compatPolicySet` (`"off"`, `"reviewed"` ou `"all"`).

<a id="why-is-a-briefing-link-treated-as-code"></a>

### Pourquoi un lien de briefing compte-t-il comme du code ?

Parce qu'un lien `<execute>` dans un texte exécute du SQF au clic. Dans tout attribut, un texte qui contient
`<execute` (quelle que soit la casse) est du code : ni envoyé, ni écrit à la réception, tant que `allowInit` est coupé.

Le serveur Rust refuse lui aussi une telle valeur tant que le code d'init n'est pas autorisé.

<a id="members-without-the-mod"></a>
<a id="what-happens-to-a-member-who-lacks-the-mod"></a>

## Que devient un membre qui n'a pas le mod ?

Il ne perd rien, et un mod de contenu qui lui manque est listé comme requis.

- Mod d'édition : le membre garde en mémoire les valeurs qu'il ne peut pas écrire et les transmet intactes.
- Si ce membre supprime l'entité, les valeurs gardées partent avec la suppression : une annulation par quelqu'un qui a le mod les retrouve.
- Mod de contenu : dès que la mission l'utilise, il rejoint les `requiredMods` de la session avec le `workshopId` de la fiche. Les membres qui ne l'ont pas voient l'avis habituel de contenu manquant.

« Utilise » veut dire qu'une entité porte une valeur différente du défaut pour l'un de ses `attributes`, ou que l'un
de ses attributs de mission est rempli.

<a id="worked-examples"></a>
<a id="worked-examples-what-do-real-sheets-look-like"></a>

## Exemples commentés : à quoi ressemblent de vraies fiches ?

Chaque exemple montre la classe entière telle que le jeu la voit. Dans un addon officiel, `id`, `version`, `name`,
`target`, `workshopId`, `url` et `role` viennent d'`addon.json`, et `sheet.hpp` contient le reste.

<a id="3den-enhanced-tier-1-with-a-few-rules"></a>
<a id="3den-enhanced-why-does-a-tier-1-mod-need-rules"></a>

### 3den Enhanced : pourquoi un mod de niveau 1 a-t-il besoin de règles ?

Trois de ses attributs compilent leur valeur sans contrôle d'éditeur de code, et un autre ne pose l'échelle que plus
tard.

| Fait (3den Enhanced 8.8.4) | Nombre ou nom |
|---|---|
| Attributs `Cfg3DEN` | 138 d'objet, 21 de groupe, 4 de marqueur ; 94 de mission dans Intel, Scenario et Multiplayer |
| Attributs Preferences | 55, locaux, jamais synchronisés |
| Connexions propres | `ENH_AttachObject`, `ENH_AttachMarker` : synchronisées comme toute connexion |
| Attribut de calque | `ENH_DefaultLayer` : pas synchronisé (EEM ne synchronise aucun attribut de calque) |
| Contrôles d'éditeur de code | 146 : ils suivent donc `allowInit`, même si la plupart des noms n'ont aucun mot de code (`ENH_EventHandlers_*`, `ENH_MissionEventHandlers_*`) |
| Compilés sans un tel contrôle | `ENH_HoldAction` sur les objets, `Scenario.ENH_Airdrop` et `Scenario.ENH_SPR` sur la mission : marqués `code` |

`ENH_objectScaling` ne règle l'échelle dans Eden que depuis un thread lancé qui attend. La fiche appelle donc la
fonction de l'addon, `EEM_addon_3den_enhanced_fnc_scale [entité, valeur]`, après une écriture distante.

```cpp
class ENH_3denEnhanced {
    name = "3den Enhanced";
    target = "3denEnhanced";
    workshopId = "623475643";
    url = "https://steamcommunity.com/sharedfiles/filedetails/?id=623475643";
    role = "editor";
    rules[] = {
        {"Object", "ENH_HoldAction", "code"},
        {"Mission", "Scenario.ENH_Airdrop", "code"},
        {"Mission", "Scenario.ENH_SPR", "code"},
        {"Object", "ENH_objectScaling", "number"}
    };
    refresh[] = {{"Object", "ENH_objectScaling", "EEM_addon_3den_enhanced_fnc_scale", {"entity", "value"}}};
};
```

<a id="multiplayer-object-scaler-rules-and-refresh-calls"></a>
<a id="multiplayer-object-scaler-what-if-the-mods-functions-do-not-exist-yet"></a>

### Multiplayer Object Scaler : et si les fonctions du mod n'existent pas encore ?

La fonction de l'addon officiel pose l'échelle en premier, avec `setObjectScale` : une arrivée ne la rate jamais.

| Élément du mod | Ce que c'est |
|---|---|
| `PHEN_MP_ObjectScale` | un nombre, dans un contrôle d'éditeur de code |
| `PHEN_MP_ObjectScaleSimple` | une case à cocher |
| `PHEN_MP_ObjectScaler_fnc_ApplyScale [objet, échelle]` | met l'objet à l'échelle dans Eden ; ne fait rien à l'échelle 1 |
| `PHEN_MP_ObjectScaler_fnc_Rescale3DEN [objet]` | relit l'attribut ; couvre aussi 1 |

Les deux fonctions sont des globales créées par le preInit CBA XEH du mod, pas des `CfgFunctions`. Ce preInit tourne
environ 6 s après l'ouverture d'Eden (mesuré, AGENTS.md 4.30) et après chaque aperçu, puis met à l'échelle chaque
objet qui n'est pas à 1.

Une écriture distante avant lui, typiquement l'instantané d'une arrivée, trouve les fonctions non définies.

```cpp
class PHEN_MP_ObjectScaler {
    name = "Multiplayer Object Scaler";
    target = "PHEN_MP_ObjectScaler";
    workshopId = "3591015353";
    role = "content";
    attributes[] = {{"Object", "PHEN_MP_ObjectScale"}, {"Object", "PHEN_MP_ObjectScaleSimple"}};
    rules[] = {{"Object", "PHEN_MP_ObjectScale", "number"}, {"Object", "PHEN_MP_ObjectScaleSimple", "bool"}};
    refresh[] = {
        {"Object", "PHEN_MP_ObjectScale", "EEM_addon_mp_object_scaler_fnc_scale", {"entity", "value"}},
        {"Object", "PHEN_MP_ObjectScale", "PHEN_MP_ObjectScaler_fnc_ApplyScale", {"entity", "value"}},
        {"Object", "PHEN_MP_ObjectScale", "PHEN_MP_ObjectScaler_fnc_Rescale3DEN", {"entity"}}
    };
};
```

Quand les fonctions du mod sont absentes (avant son preInit, mod non chargé, ou renommées), EEM :

1. écrit `call skipped, function not defined in this game` au niveau debug ;
2. compte `compat.skip.undefined` ;
3. écrit quand même l'attribut, et sa propre fonction pose quand même l'échelle.

Après un déplacement ou une rotation distante (et la rotation d'une création distante), EEM relance chaque `refresh`
d'objet avec les valeurs actuelles de l'objet : écrire une transformation peut perdre une échelle posée par le mod.
`AT221b` le mesure.

- Sans `refresh` d'objet dans aucune fiche, cela coûte une recherche.
- Ce qu'écrit une fonction de rafraîchissement est reporté dans la base d'EEM, donc pas renvoyé.

Quand les deux mods sont chargés, le second PBO d'Object Scaler retire `ENH_objectScaling` de 3den Enhanced.

<a id="a-bridge-in-your-own-mod"></a>
<a id="how-do-i-write-a-bridge-in-my-own-mod"></a>

### Comment écrire un pont dans mon propre mod ?

Ajoutez deux fonctions et une fiche. Disons que votre mod garde ses données dans `MYMOD_data`, un tableau :

```cpp
class CfgFunctions {
    class MYMOD {
        class EEM {
            file = "\mymod\eem";
            class eemExport {};   // renvoie MYMOD_data
            class eemImport {};   // [data] call : remplace MYMOD_data, redessine, renvoie true
        };
    };
};
class CfgEEMCompat {
    class MYMOD {
        name = "Mon mod";
        role = "content";
        workshopId = "123456789";
        bridgeExport = "MYMOD_fnc_eemExport";
        bridgeImport = "MYMOD_fnc_eemImport";
    };
};
```

Le contrat :

- `export` ne prend pas d'argument et renvoie une chaîne ou un tableau simple (nombres, chaînes, booléens, tableaux). Le reste n'est pas envoyé. Renvoyez `""` quand il n'y a rien.
- `import` reçoit `[data]`. Il renvoie `true` (ou `"ok"`) une fois fini, `"busy"` pour être rappelé plus tard (pendant votre propre sauvegarde), autre chose pour un refus.
- `import` tourne pendant une application d'EEM : n'y appelez pas `collect3DENHistory` et n'y ouvrez pas d'interface.
- Les tableaux sont reconstruits avec `parseSimpleArray` : ils arrivent exactement comme données simples.

Dans l'addon de votre mod, ne mettez aucun `requiredAddons` vers EEM : sans EEM, `CfgEEMCompat` est ignoré.

Un PBO séparé qui n'existe que pour EEM (dans votre dossier de mod ou un mod passerelle) peut demander les deux :
`requiredAddons[] = {"EEM", "<target>"}` avec `skipWhenMissingDependencies = 1`. Le jeu le saute alors quand l'un des
deux manque. Le détail est dans [`addons/README.fr.md`](../../addons/README.fr.md).

<a id="deformer-a-bridge-in-an-official-addon"></a>
<a id="deformer-how-is-a-mod-with-no-export-function-bridged"></a>

### Deformer : comment faire le pont pour un mod sans fonction d'export ?

L'addon officiel (`addons/deformer`) lit et écrit lui-même l'attribut de mission enregistré par Deformer.

| Donnée de Deformer | Ce que c'est |
|---|---|
| `GF_deformMission >> GF_deformString` | `"x"` suivi de la carte des hauteurs compressée, souvent des centaines de milliers de caractères |
| `GF_deformObjects` | les objets de terrain qu'il a cachés (`"id-id-"`) |

Deformer passe ces deux chaînes à `compile` quand il les charge, et n'expose aucune fonction d'export ou d'import. Les
trois fonctions de l'addon ne copient aucun code de Deformer :

| Fonction | Ce qu'elle fait |
|---|---|
| `EEM_addon_deformer_fnc_export` | lit l'attribut enregistré par Deformer |
| `EEM_addon_deformer_fnc_import` | l'écrit, règle les hauteurs et le `GF_gridMap` de Deformer, et fait remettre au sol par EEM ce qui est posé là |
| `EEM_addon_deformer_fnc_objects` | cache les objets de terrain listés |

À l'import, seuls les points de grille qui diffèrent sont réglés ; un point qui n'est plus déformé revient à sa
hauteur de base (d'après `GF_gridMap` : la base reste celle du vrai terrain). Le chargement propre à Deformer n'est plus
utilisé depuis la 0.7.1 : il fixe chaque objet à son ancienne hauteur absolue, ce qui laissait des objets sous le sol
après une restauration. La chaîne est lue avec `parseSimpleArray`, jamais compilée.

Les règles gardent le code hors des deux chaînes : `numlist` avec le préfixe `"x"` pour la carte, `idlist` pour la liste d'objets.

Un changement de copie ou une restauration de version sans état Deformer (antérieure au premier enregistrement)
efface les déformations sur chaque PC qui avait vu un état dans cette session. Le terrain de l'autre copie ne reste
pas.

Ce qui ne peut pas être fidèle, et ce que l'auteur pourrait exposer pour y remédier :

| Aujourd'hui | Ce qui réglerait le problème |
|---|---|
| L'addon répond `"busy"` tant que la barre d'outils est ouverte, qu'un enregistrement est en attente ou qu'un objet est en train d'être déplacé. | Une fonction d'import qui fusionne avec une modification en cours. |
| Un import garde les étapes d'annulation de Deformer (`GF_history`) qui ne partagent aucun point avec le sol qu'il change, ni avec une étape plus récente qu'il retire. | Un import qui complète l'historique. |
| Deformer déplace les objets proches de 0,01 mm à chaque trait (tous les objets de 0,0001 mm après un aperçu) pour les redessiner. EEM n'envoie pas de transformation sous 1 mm : les petits déplacements s'additionnent jusqu'à ce que l'un parte. | Rien à faire. |
| La carte est une seule valeur. Deux personnes qui déforment en même temps : la dernière sauvegarde complète gagne et les autres modifications sont perdues. Quand deux sauvegardes se croisent, la session peut garder des morceaux des deux ; l'auteur de la copie déchirée la renvoie, deux fois au plus. | Un export par cellule (seulement les cellules changées). |
| Deformer accepte environ 10 millions de caractères ; le pont en envoie au plus 1000000. Au-delà, rien n'est envoyé et le dock affiche « trop grand ». | Un export par cellule. |
| L'export lit l'attribut de mission, qui ne change que quand Deformer enregistre (5 s d'inactivité, ou fermeture). | Un événement « enregistré », ou un export de la grille en cours. |
| Deformer lit ces chaînes avec `compile`. Les règles d'EEM rendent cela sûr pour des données distantes, et son import ne le fait pas. | Un lecteur qui ne compile pas (`parseSimpleArray`). |
| `set3DENMissionAttribute` peut ne pas garder sa valeur dans une mission jamais enregistrée (AGENTS.md 4.9). | Enregistrer la mission une fois suffit ; une fonction d'import éviterait l'attribut. |

### CBA_A3 : comment les réglages CBA sont-ils partagés ?

Par un pont par clé dans un addon officiel, une clé par réglage de mission. EEM lui-même n'a jamais besoin de CBA_A3.

- Seul `eem_addon_cba.pbo` demande `cba_settings`, avec `skipWhenMissingDependencies = 1`.
- `tests/compat_tools.test.ts` vérifie que les `CfgPatches` d'EEM ne demandent aucune classe `cba_*`, et que chaque PBO d'addon préparé est sauté quand sa cible manque.
- Une fonction CBA appelée par le SQF d'EEM se lit avec `getVariable` et une valeur par défaut, car elle vaut nil sans CBA.
- Sources lues : les PBO de CBA 3.20.0 et le tag `v3.20.0` de [github.com/CBATeam/CBA_A3](https://github.com/CBATeam/CBA_A3).

Les raccourcis clavier, les réglages client et serveur (profil) et le fichier de réglages `userconfig` sont propres à
chaque PC et restent en dehors.

??? info "Ce qu'EEM fait de chaque contenu CBA"
    | Contenu CBA | Où il vit | Ce qu'EEM en fait |
    |---|---|---|
    | Réglages de mission (Options des addons, onglet Mission) | `Scenario.cba_settings_hash`, un hash CBA `["#CBA_HASH#", [réglage, ...], [[valeur, priorité], ...], nil]` | Pont par clé, une clé par réglage. Le hash lui-même est `neverSend` : son élément `nil` n'est pas une donnée simple, donc le parcours automatique ne l'envoyait déjà pas. |
    | Indicateur « un fichier de réglages existe » | `Scenario.cba_settings_hasSettingsFile`, posé par CBA à chaque sauvegarde | `neverSend` : chaque PC calcule le sien. |
    | Le `cba_settings.sqf` de la mission | un fichier du dossier de mission | Synchro des fichiers de mission, comme `.sqf`, donc il faut la synchro du code. CBA le lit au chargement ou à l'aperçu : le destinataire sauvegarde une fois et le voit dans les Options des addons après l'aperçu ou le chargement suivant. Un réglage qu'il fixe ne peut pas être changé dans les Options des addons, et un changement distant de ce réglage est retenu. |
    | Débogage des cibles (`cba_diagnostic`) | `Scenario.EnableTargetDebug`, une case à cocher | Niveau 1, automatique. |
    | Indicatif de groupe (`cba_common`) | CBA remplace l'expression de l'attribut vanilla `Callsign` | La valeur est le `groupID` vanilla, déjà synchronisé. |
    | Modules Attack, Defend, Patrol (`cba_modules`) | attributs Logic `CBA_Module<Nom>_<argument>` | Niveau 1, avec des règles `code` sur `attackPosition`, `defendPosition`, `patrolPosition` (passés par `call compile` dans `CBA_fnc_getPosFromString`), `timeout` (`BIS_fnc_parseNumber` compile le texte) et `executableCode`. |
    | Lobby Manager (`cba_ui`) | écrit la `description` des unités et le `groupID` des groupes, déplace les unités par couper-coller | Les attributs se synchronisent comme d'habitude. Une unité déplacée devrait arriver comme une suppression et une création avec un nouvel id ; ce n'a pas été mesuré. |

Les fonctions de l'addon, dans `addons/cba/functions` :

- `EEM_addon_cba_fnc_export` lit `cba_settings_hash` et renvoie `[[réglage, [valeur, priorité]], ...]`, ou `false` s'il ne peut pas être lu. Jamais `[]`, qui retirerait tous les réglages.
- À l'export, une valeur texte d'un réglage qui n'est pas une `LIST`, ou toute valeur qui contient `<execute`, est du code : marquée `"hold"` tant que le code d'init n'est pas autorisé.
- `EEM_addon_cba_fnc_import` applique chaque réglage par la fonction de CBA elle-même, `cba_settings_fnc_set [réglage, valeur, priorité, "mission", true]`. CBA vérifie le type, écrit le hash et lance le script de changement, exactement comme les Options des addons.
- `[réglage]` seul remet un réglage à sa valeur par défaut.
- L'import répond `"busy"` tant que les Options des addons (display 151) sont ouvertes : les fermer avec OK réécrit tout l'onglet Mission depuis leur propre copie.
- Un réglage que CBA refuse ici (inconnu sur ce PC, hors limites, fixé par `cba_settings.sqf`), et le code alors que la synchro du code est coupée, sont retenus : ce PC ne renvoie pas sa propre valeur tant qu'elle ne change pas ici.

Qui vérifie le code, et où :

| Où | Vérification |
|---|---|
| Client | l'import et l'export appliquent la règle du code avec `EEM_allowInit` ; `compatCode` décide si les fonctions de l'addon et `cba_settings_fnc_set` tournent (par défaut `reviewed` : elles tournent) |
| Serveur | une valeur qui contient `<execute` est refusée tant que le code d'init est coupé |
| Chaque destinataire | le reste du texte est vérifié selon son propre registre de réglages avant que CBA ne le voie, car le serveur ne peut pas connaître le type d'un réglage |

Les arguments de module ci-dessus ne sont pas dans la liste des clés de code du serveur ; seul `executableCode` y
correspond, par `code`.

| Limite | Pourquoi |
|---|---|
| Un nombre voyage avec 6 chiffres significatifs. | `str` arrondit, et chaque membre compare le même texte arrondi. |
| Un non-hôte qui rejoint une session sans clé CBA garde ses propres réglages et ne les envoie pas. | Seul l'hôte ou un admin amorce la session. |
| Un PC sans un mod ne peut pas appliquer les réglages de ce mod : ils y sont retenus, et une mission sauvegardée sur ce PC ne les a pas. | CBA refuse un réglage qu'il ne connaît pas. |
| Le script de changement d'un autre mod tourne dans `cba_settings_fnc_set`, et ses variables locales ne sont pas dans la liste d'isolation. | Seules les variables des mods relus sont listées. |
| Les arguments de position et de délai des modules ne voyagent pas tant que la synchro du code est coupée. | CBA les compile. |

<a id="diagnostics"></a>
<a id="diagnostics-why-did-a-mod-value-not-sync"></a>

## Diagnostic : pourquoi une valeur de mod ne s'est-elle pas synchronisée ?

Activez `[true] call EEM_fnc_compatDiag` sur les deux PC, modifiez un attribut, et filtrez le RPT sur `compatDiag` :

```text
[EEM] compatDiag SEEN+SENT kind=Object key=a.PHEN_MP_ObjectScale uuid=... size=1   (émetteur)
[EEM] compatDiag APPLIED kind=Object key=a.PHEN_MP_ObjectScale uuid=...            (récepteur)
[EEM] compatDiag REFRESHED kind=Object key=PHEN_MP_ObjectScale calls=2              (récepteur)
```

| Vous voyez | Sens |
|---|---|
| pas de `SEEN+SENT` chez l'émetteur | l'émetteur n'a jamais capté la modification |
| `REFUSED` ou `HELD` chez le récepteur | elle n'a pas été écrite : une règle, la barrière du code, ou un attribut que ce jeu n'a pas |

<a id="data-for-the-dock-and-the-app"></a>
<a id="what-can-the-dock-and-the-app-read-about-mods"></a>

## Que peuvent lire le dock et l'appli sur les mods ?

La liste des mods, l'interrupteur par fiche, la règle, l'interrupteur de diagnostic et l'index officiel.

| Donnée | Où |
|---|---|
| Liste des mods | `call EEM_fnc_compatList`, aussi `uiNamespace getVariable "EEM_compatMods"` : une HashMap par mod Eden |
| Interrupteur par fiche | `[id, enabled] call EEM_fnc_compatAddonSet` (renvoie `true` quand l'interrupteur a changé, puis relit les fiches) ; `profileNamespace getVariable "EEM_compatOff"` |
| Règle | `missionNamespace getVariable "EEM_compatCode"` : `off`, `reviewed`, `all` |
| Interrupteur de diagnostic | `[true] call EEM_fnc_compatDiag` ; `uiNamespace getVariable "EEM_compatDiagOn"` |
| Index officiel | `site/data/addons.json`, versionné, lu par le site |

`unsupported` désigne un addon qui déclare `is3DENMod` mais n'a ni attribut Eden ni fiche : ce qu'il range est
invisible pour EEM.

La façon dont l'appli EEM trouve les addons non officiels (éléments Workshop et dossiers locaux) est spécifiée dans
[`addons/README.fr.md`](../../addons/README.fr.md).

??? info "Champs d'une entrée de la liste des mods et de l'index officiel"
    Une entrée de la liste des mods porte : `addon`, `mod`, `name`, `status` (`auto`, `sheet`, `bridge`,
    `unsupported`), `source` (`author`, `bridge`, `official`), `sheet`, `attributes`, `carriesCode`, `reviewed`,
    `allowed`, `role`, `workshopId`, `url`, `bridge` (état du transfert), `others`, `problems`, `id`, `version`,
    `official`, `enabled`, `loaded`, `targetLoaded`.

    L'index officiel (`site/data/addons.json`) a le même contenu que `build/addons-index.json` (lu par l'appli) et
    `build/compat-index.json` (un ancien nom gardé pour les outils locaux), tous deux générés et hors de git. Sous
    `mods` : id, nom, version, auteurs, cible, identifiant et lien Workshop, lien source, rôle, niveau, statut, notes,
    version minimale d'EEM, nom du PBO.

<a id="addons-folder"></a>

## Le dossier des addons : sur quoi le jeu et l'appli s'accordent-ils ?

Un dossier, un format, lus de la même façon par le jeu (extension `addons.*`, `extension/eem_extension.cpp`) et par
l'appli (`app-native/src/core/addon_import.rs`, `compat.rs`). Aucun des deux ne télécharge : on dépose un dossier ou
un zip, ou on colle un chemin.

| Élément | Valeur |
|---|---|
| Dossier | `%LOCALAPPDATA%\EEM\addons`, créé au premier usage. Le jeu ignore `EEM_HOME` ; l'appli prend `EEM_HOME\addons` quand il est défini, les deux ne s'accordent donc que s'il ne l'est pas |
| Un élément | Un dossier de mod `@Nom\` contenant `addons\*.pbo`, dont un PBO avec un `config.cpp` ou `config.bin` non compressé qui déclare `CfgEEMCompat` comme mot entier (`CfgEEMCompatOfficial` seul ne compte pas) |
| Détails facultatifs | `addon.json` à la racine (moins de 256 Ko, avec `name` ou `title`) : `id`, `version`, `authors` (8 au plus, 60 caractères chacun), `target`, `workshopId`, `url` / `steamUrl` (gardé seulement sur `steamcommunity.com` ou `github.com`), `source` (`github.com` seulement), `role` (`editor` ou `content`), `minEem`. Sans lui, `meta.cpp` (`name`, `publishedid`), puis le nom du dossier |
| Noms de dossier | `@` puis lettres, chiffres, `_ - .` (le reste devient `_`), 60 caractères, `@addon` si vide : sans risque sur une ligne `-mod=`. Un élément déjà dans le dossier dont le chemin ne passe pas sur une ligne `-mod=` (`; " < > \| & \` $`) est refusé en `bad-name` |
| Zips | Un `.zip` déposé dans le dossier est décompressé par **Revérifier** dans `@Nom\`, puis rangé dans `addons\.zips\` ; un zip refusé reste en place. Le dossier de mod d'un zip est le moins profond qui contient `addons\*.pbo` |
| Ignorés | Les noms commençant par `.` (`.zips`, les dossiers de préparation `.import-*` des deux programmes), les liens et jonctions (refusés en `link`), les liens symboliques dans un zip (refusés) |
| Plafonds | Dossier : 20000 fichiers, 2 Go. Zip : 512 Mo, 20000 entrées, 1 Go décompressé, stocké ou deflate seulement, pas de chiffrement, pas de zip64, chaque CRC vérifié. En-tête de PBO lu jusqu'à 4 Mo, config jusqu'à 16 Mo, 400 PBO par élément, 64 éléments par vérification |
| Écritures | Dans un dossier de préparation `addons\.import-<hex>`, vérifié comme addon sur place, puis renommé : un élément refusé ne laisse rien |

Codes de refus, tels que l'extension les envoie dans `reason` (l'`ImportErr` de l'appli s'y ramène) :

| Code | Sens |
|---|---|
| `not-found` | le chemin n'existe pas |
| `not-addon` | aucun `addons\*.pbo` ne déclare `CfgEEMCompat` (ou sa config est compressée), ou un fichier qui n'est ni dossier ni zip |
| `is-eem` | le dossier contient `eem.pbo` : c'est EEM lui-même |
| `too-large` | au-delà d'un des plafonds ci-dessus |
| `bad-zip` | pas un zip, tronqué, chiffré, zip64, autre méthode de compression, somme de contrôle fausse |
| `unsafe-name` | une entrée de zip que Windows n'écrirait pas telle quelle : `\`, `:`, un de `<>"?*` ou une barre verticale, un caractère de contrôle, un `/` en tête, une partie vide, `.` ou `..`, une partie qui finit par un point ou une espace, un nom de périphérique (`NUL`, `CON.txt`, `COM0`-`COM9`, `LPT¹`, `CONIN$`, ...), ou deux entrées qui sont un seul fichier une fois la casse ignorée. Vérifié avant toute écriture, donc rien n'est écrit. Les mêmes noms et verdicts que le lecteur de l'appli : `tests/fixtures/entry_names.json` |
| `exists` | un dossier de ce nom est déjà là ; rien n'est écrasé |
| `link` | l'élément ou son `addons\` est un lien ou une jonction, ou un zip contient un lien symbolique |
| `bad-name` | un élément dont le chemin ne passe pas sur une ligne `-mod=` |
| `io` | une lecture ou une écriture a échoué |

`addons.status` répond `done|{"dir", "hasAdd", "add", "rows", "more"}` ; une ligne porte `folder`, `from` (`folder`
ou `zip`), `ok`, `new`, `reason`, `detail`, `id`, `name`, `version`, `authors`, `target`, `workshopId`, `url`,
`source`, `role`, `minEem`, `code` (un PBO contient des fichiers `.sqf` / `.sqs` / `.fsm` / `.sqfc`, ou sa config
nomme `CfgFunctions`, `EventHandlers` ou les `Extended_PreInit` / `Extended_PostInit` de CBA), `files`, `bytes`,
`onLine` (ce jeu a démarré avec le dossier sur sa ligne `-mod=` ; un fichier `-par` n'est pas lu). Les lignes qui ne
tiennent pas dans le tampon de l'appelant sont comptées dans `more`. `addons.check`, `addons.add` et `addons.open`
sont refusés pendant une prévisualisation Eden.

Ce que le jeu ne peut pas faire : charger un PBO avec lequel il n'a pas démarré. Arma lit les mods de `-mod=` au
démarrage, donc un élément ajouté depuis le jeu finit par « activez le mod dans l'appli EEM (page Mods) ou le lanceur
d'Arma, puis redémarrez ». Et une fois un mod chargé par Arma, ses propres scripts (`preInit`, `CfgFunctions`,
Extended Event Handlers) tournent quoi qu'en décide EEM : `code` est un avertissement, pas une barrière. La barrière
qu'EEM tient, ce sont les fonctions de la fiche : sous la règle de session `all`, une fiche dont des fonctions n'ont pas
été relues par les mainteneurs d'EEM demande aussi le oui de ce PC (`EEM_fnc_addonTrust`, gardé dans
`profileNamespace` `EEM_compatTrusted` sous la forme `id|fonctions`, si bien qu'une mise à jour qui appelle autre chose
redemande). Le oui se donne dans la fenêtre Addons, qui nomme l'addon et ses auteurs, en deux clics.

<a id="adding-an-official-addon"></a>
<a id="adding-an-official-addon-what-are-the-steps"></a>

## Ajouter un addon officiel : quelles étapes ?

Écrivez `addons/<id>/addon.json` et `sheet.hpp`, lancez les générateurs, construisez, et collez la sortie de la
vérification dans la pull request. La structure du dossier et le build sont dans
[Outils](tools.fr.md#what-is-in-an-official-addon-folder) ; chaque champ d'`addon.json` est dans
[`addons/README.fr.md`](../../addons/README.fr.md).

1. Écrivez `addons/<id>/addon.json` : id = nom du dossier, `version` et `minEem` en semver, liens https sur steamcommunity.com ou github.com seulement, les fichiers lus dans `read`.
2. Écrivez `sheet.hpp` avec une seule classe, ouverte par un commentaire qui dit d'où vient chaque fait. Pas de `#include`, pas de `#define`, aucun des champs que porte `addon.json`.
3. Si la fiche nomme des fonctions, lisez-les dans le PBO du mod et listez-les dans `reviewed`. Une fiche officielle ne peut pas nommer une fonction non relue.
4. Lancez `node tools/compat_lint.cjs`.
5. Lancez `node tools/gen_compat.cjs`. Il réécrit `fn_compatReviewed.sqf`, `site/data/addons.json` et les deux copies de l'index sous `build/`. `addon/config.cpp` n'est pas touché ; il garde un `CfgEEMCompatOfficial` vide.
6. Lancez `node tools/gen_compat.cjs --check`.
7. Construisez avec `python tools/pack_pbo.py`. Il empaquette `eem_addon_<id>.pbo` à côté de `eem.pbo`.
8. Lancez `node tools/compat_check.cjs "<chemin du dossier du mod>"` et collez sa sortie dans la PR.
9. Lancez `node tools/compat_manifest.cjs <id>`. Il écrit `addons/<id>/manifest.json` (version du mod, `CfgPatches`, attributs Eden, fonctions), auquel `tests/compat_manifest.test.ts` compare la fiche.
10. Dites dans la PR ce que vous avez vérifié dans Arma et ce que vous n'avez pas vérifié.

Ne copiez jamais le code du mod dans la fiche ni dans EEM. Une fiche nomme ; elle ne réimplémente pas. Après une mise
à jour du mod, `node tools/compat_manifest.cjs --check` dit si le manifeste est périmé.

<a id="testing-a-sheet"></a>
<a id="how-do-i-test-a-sheet"></a>

## Comment tester une fiche ?

D'abord avec trois outils, puis dans Arma avec l'autotest et `compatDiag`.

| Vérification | Ce qu'elle fait |
|---|---|
| `node tools/compat_check.cjs <dossier du mod ou addon.pbo>` | liste ce qu'EEM détecterait : attributs, ceux qui tombent sous la barrière du code, fiches et leurs problèmes, statut qui en résulte |
| `node tools/compat_lint.cjs chemin/vers/config.cpp` | vérifie votre propre `CfgEEMCompat` ; `node tools/compat_lint.cjs chemin/vers/dossier` vérifie un dossier qui contient un `addon.json` |
| `tests/compat_manifest.test.ts` | sans les mods installés, vérifie que chaque fiche officielle ne nomme que des attributs et des fonctions de son `manifest.json` |
| Autotest `AT201` à `AT232` | `AT227` est le pont par clé, `AT228` à `AT232` sont CBA_A3. Un cas qui a besoin d'un mod est sauté avec une raison quand il n'est pas chargé |
| Deux vrais éditeurs Eden | `compatDiag` des deux côtés, modifiez un attribut, cherchez les trois [lignes de diagnostic](#diagnostics) de chaque côté |

`compat_check` lit lui-même un `config.bin` binarisé. Un `config.cpp` texte qui inclut des fichiers hors de l'addon
demande CfgConvert des Arma 3 Tools, utilisé s'il est installé (ou via `EEM_CFGCONVERT`) ; il n'est jamais livré avec
EEM. Les entrées de PBO compressées (LZSS) sont listées comme non lues.

Pour lancer l'autotest avec les mods, donnez à `tools/rpt_wait.cjs` toute la liste `-mod=`, par exemple
`--mod "@EEM-TEST;@CBA_A3"` (voir [Tests](testing.fr.md)).
