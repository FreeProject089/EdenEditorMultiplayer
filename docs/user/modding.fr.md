# Faire synchroniser votre mod

Pour les auteurs de mods. La plupart des mods Eden n'ont rien à faire : les valeurs réglées dans la fenêtre Attributs d'Eden passent déjà.

## Mon mod se synchronise-t-il déjà ?

Ouvrez **Réglages** > **Compatibilité des mods…** dans le panneau EEM et lisez la ligne de votre mod :

| Ligne | Sens |
|---|---|
| Synchro automatique, sans addon | Ses valeurs sont des attributs Eden. Testez (étape suivante) |
| Non synchronisé : données invisibles | Ses données vivent hors des attributs : il faut un pont |
| Actif | Un addon EEM pour lui est utilisé |

## Comment le tester ?

Hébergez une session, un ami rejoint depuis un autre PC, changez une valeur. Un second Arma sur un même PC est trop fragile pour ça.

- Elle arrive et le mod réagit : c'est fini.
- Elle arrive mais le mod ne se redessine pas : ajoutez une ligne `refresh`.
- Elle n'arrive jamais : voir [Quand une valeur de mod n'arrive pas](#when-a-mod-value-does-not-arrive).

## Comment dire à EEM quoi faire de mes valeurs ?

Ajoutez une fiche de compatibilité à la config de votre mod. Elle nomme des choses et ne contient pas de code. La fiche officielle d'Object Scaler :

```cpp
class CfgEEMCompat {
    class PHEN_MP_ObjectScaler {
        role = "content";
        rules[] = {{"Object", "PHEN_MP_ObjectScale", "number"}};
        refresh[] = {{"Object", "PHEN_MP_ObjectScale", "PHEN_MP_ObjectScaler_fnc_ApplyScale", {"entity", "value"}}};
    };
};
```

| Ligne | Dit |
|---|---|
| Nom de classe | Le nom d'addon du mod : la fiche ne compte que s'il est chargé |
| `role` | `"content"` change ce que reçoivent les joueurs ; `"editor"` aide seulement à éditer |
| `rules` | L'échelle doit être un nombre ; un texte venu d'un autre PC est refusé |
| `refresh` | Après un changement distant, appeler la fonction du mod pour remettre l'objet à l'échelle |

Sans EEM, le bloc est de la config que personne ne lit.

## Mes données vivent hors des attributs Eden. Et alors ?

Votre mod donne deux fonctions à EEM : l'une rend son état, l'autre applique un état venu des autres. EEM gère l'envoi, les versions et les arrivées tardives. Deformer marche ainsi. Les règles sont dans la page complète.

## Comment vérifier et partager ma fiche ?

1. Lancez `node tools/compat_lint.cjs path/to/config.cpp` dans une copie du dépôt EEM.
2. Testez à nouveau avec deux PC.
3. Livrez la fiche dans votre mod, ou proposez-la à EEM par une pull request GitHub.

Le réglage **Code des mods en session** de l'hôte décide si vos fonctions tournent : **Relus**, par défaut, ne lance que le code lu par les mainteneurs ; **Tous** lance le vôtre.

<a id="when-a-mod-value-does-not-arrive"></a>

## Quand une valeur de mod n'arrive pas

1. Les deux PC chargent le mod ; une valeur de code demande aussi la synchro du code.
2. Cochez **Journal de diagnostic** dans **Réglages** > **Compatibilité des mods…** sur les deux PC.
3. Changez la valeur, puis cherchez `compatDiag` dans le `.rpt` le plus récent de `%LOCALAPPDATA%\Arma 3`.

| Vous voyez | Ça s'arrête |
|---|---|
| Pas de SEEN+SENT sur le PC qui envoie | EEM n'a pas vu le changement : pas un attribut, ou une fiche le retient |
| SEEN+SENT, puis APPLIED | Il est arrivé ; le mod a besoin d'un `refresh` |
| REFUSED ou HELD sur le PC qui reçoit | Non écrit ; la ligne dit pourquoi |

En détail : [Compatibilité des mods](../dev/mod-compat.fr.md) et [Outils et API locale](../dev/tools.fr.md).
