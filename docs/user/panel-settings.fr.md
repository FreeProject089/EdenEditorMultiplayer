# Réglages, menu et raccourcis

**Réglages**, en haut du panneau EEM, regroupe les options, appliquées aussitôt.

## Que contiennent les Réglages ?

| Carte | Ce que vous y réglez |
|---|---|
| **Vous** | **Langue : Auto**, **Mon nom…**, **Configuration de départ…** |
| **Largeur du panneau** | **Étroit**, **Moyen** ou **Large**, et **Côté : gauche** ou droit |
| **Connexion** | **Serveur…** (vide pour ce PC), **Eden direct**, **M'avertir si non partagé** |
| **Affichage** | **Afficher les autres**, **Éditeurs actifs seuls**, **Membres carte**, **Son des pings**, **Notifications** |
| **Sauvegarde** | **Copie PC : 5 min**, et en session **Écrire sur disque**, **Sauvegarder**, **Exporter**, **Ouvrir le dossier** ([détails](versions.fr.md#settings-saving)) |
| **Ligne de commande** | **Écrire les lignes de débogage dans le journal**, une zone de texte et **OK** |

En haut, **Compatibilité des mods…** ouvre la liste des mods Eden ([Addons de mods](addons.fr.md)) et **Raccourcis clavier…** les [raccourcis](#change-a-shortcut).

<a id="first-start-setup"></a>

## Comment retrouver l'écran de premier démarrage ?

Appuyez sur **Configuration de départ…** dans **Réglages** > **Vous**. L'écran **Configurer EEM** reprend la langue, le nom, le panneau, la copie sur ce PC et la synchro du code. **Continuer** garde les valeurs conseillées.

## Comment changer de langue ?

Cliquez sur **Langue : Auto** jusqu'à voir la vôtre. **Auto** suit le jeu. Menu EEM > **Affichage** > **Langue** et `lang fr` (ou `en`, `auto`) en ligne de commande font pareil.

## Comment ouvrir Eden dès le lancement du jeu ?

Activez **Eden direct** dans **Réglages** > **Connexion**, ou depuis le menu principal d'Arma. Au lancement suivant, choix du terrain puis Eden.

## Qu'ajoute EEM au menu principal d'Arma ?

- **App EEM** ouvre l'appli, ou l'écran EEM si l'appli n'est pas installée.
- **EEM en jeu** ouvre l'écran EEM : choisissez un terrain, puis **Rejoindre**, **Rejoindre par code…**, **Revenir à la dernière**, **Héberger sur ce terrain** ou **Ouvrir dans Eden**.
- **Eden au lancement : oui** ou **Eden au lancement : non** bascule le réglage ci-dessus.

<a id="change-a-shortcut"></a>

## Quels raccourcis clavier existent, et puis-je les changer ?

Oui, dans **Réglages** > **Raccourcis clavier…** : cliquez sur une action, puis appuyez sur Ctrl, Maj ou Alt avec une touche. Échap annule, Retour arrière efface, **Rétablir les défauts** les remet tous. Le menu EEM affiche vos touches. EEM refuse les touches dont Eden a besoin (enregistrer, annuler, copier, coller, aperçu) ou d'une autre action EEM, prévient si Eden s'en sert ailleurs, et les ignore pendant la saisie.

Par défaut :

- Ctrl+Maj+E, afficher ou masquer le panneau
- Ctrl+Maj+B, enregistrer une version
- Ctrl+Maj+H, ouvrir les versions
- Ctrl+Maj+C, travailler sur ma copie
- Ctrl+Maj+M, fusionner ma copie
- Ctrl+Maj+X, exporter l'historique
- Alt+Q, ping sous le curseur (ou Maj+clic milieu, fixe)

## Y a-t-il un menu à la place du panneau ?

Oui. Le menu EEM de la barre du haut d'Eden propose les mêmes actions, rangées dans **Session**, **Membres**, **Copies**, **Versions**, **Fichiers de mission**, **Exporter**, **Édition**, **Affichage** et **Aide**.

<a id="command-line"></a>

## Puis-je taper des commandes au lieu de cliquer ?

Oui, la carte **Ligne de commande** des **Réglages**, ou menu EEM > **Affichage** > **Ligne de commande**. Tapez un mot, puis Entrée ou **OK** : la réponse s'affiche dessous. Haut/Bas rappelle vos commandes.

| Tapez | Effet |
|---|---|
| `host Night ops private` | Héberge une session privée nommée « Night ops » |
| `join` et l'invitation | Rejoint cette session |
| `save avant le pont` | Enregistre une version sous ce nom |
| `undo`, `redo` | Agit sur votre dernier changement |
| `help` | Liste les mots, par thème |

En détail : [La ligne de commande du panneau](../dev/architecture.fr.md).
