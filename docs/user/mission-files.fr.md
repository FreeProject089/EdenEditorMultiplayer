# Fichiers de mission et code

<!-- ui-extra: Enregistrer sous | Scénario | Ouvrir -->

Les objets se synchronisent dès que vous les posez. Les autres fichiers du dossier de mission suivent une fois la mission enregistrée. Le code ne passe que si l'hôte l'autorise.

## Quels fichiers se synchronisent ?

| Se synchronise | Ne se synchronise pas |
|---|---|
| Scripts, `description.ext`, fichiers de config et de texte | `mission.sqm` : son contenu passe déjà objet par objet |
| Images (y compris `.paa`), sons, animations | Les sauvegardes d'Eden, les modèles, les fichiers inhabituels |

Scripts et fichiers de config sont du code : il faut la synchro du code. Limites : 8 Mo par fichier, 512 fichiers et 64 Mo par mission.

## Comment démarrer la synchro des fichiers ?

1. Appuyez sur **Enregistrer ici** en haut de l'onglet **Travail**.
2. Enregistrez dans **Enregistrer sous** d'Eden, avec le nom déjà rempli.
3. La carte **Fichiers de mission** compte alors les fichiers synchronisés.

Tout éditeur peut le faire ; personne n'attend l'hôte. **Suspendre ou reprendre** l'arrête pour vous seul.

## Mon ami ne reçoit pas mon init.sqf. Pourquoi ?

- La carte **Fichiers de mission** demande encore d'enregistrer : appuyez sur **Enregistrer ici**.
- La carte **Champs init et code** dit que le code ne passe pas : un script est du code, l'hôte doit l'activer.

## Deux personnes ont modifié le même fichier. Que se passe-t-il ?

Des lignes différentes fusionnent seules. La même ligne donne un conflit, et ce script ne tourne pas tant qu'il n'est pas réglé. Modifiez le fichier à la main, ou appuyez sur :

| Bouton | Résultat |
|---|---|
| **Les miens** | Vos fichiers gagnent |
| **Session** | Ceux de la session gagnent |
| **Les deux** | Les deux restent ; l'un est renommé |

Un fichier remplacé est d'abord copié dans le dossier `.eem-backup` de la mission.

## Comment amener une autre mission dans la session ?

Ouvrez-la dans Eden (**Scénario**, **Ouvrir**), puis appuyez sur **Utiliser la mission ouverte**. Hôte ou admin seulement. L'ancienne mission est d'abord gardée en version.

## Qu'est-ce que eem_reference ?

Une copie du `mission.sqm` d'un membre, posée dans votre dossier de mission pour comparer ou récupérer à la main. Eden ne la charge jamais.

<a id="code-sync"></a>

## Pourquoi le code ne passe pas, et comment l'activer ?

Champs init, code des déclencheurs et points de passage, scripts des modules et fichiers de script s'exécutent sur chaque PC quand la mission est jouée. La synchro du code est donc la décision de l'hôte.

L'hôte appuie sur **Synchro init et code** dans la carte **Champs init et code**, ou tape `codesync on`. Les autres voient l'état sans pouvoir le changer.

Chaque membre donne quand même son accord sur son propre PC. Quand vous rejoignez une session qui partage des scripts, EEM vous le demande d'abord : **Accepter** laisse les scripts des autres tourner dans votre aperçu, **Laisser désactivé** les garde coupés chez vous. **Exécuter ici les scripts de la session**, dans la même carte, permet de changer d'avis plus tard.

| Session | Par défaut |
|---|---|
| Privée | Activée |
| Publique | Désactivée |

Ne l'activez qu'avec des gens de confiance. Le code des addons de mods a son propre réglage : voir [Addons de mods](addons.fr.md).

En détail : [Modèle de synchro](../dev/sync.fr.md).
