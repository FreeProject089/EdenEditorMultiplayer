# Copies et fusions

Travaillez sur votre copie pour essayer quelque chose sans toucher à la mission que tout le monde voit. Fusionnez-la si l'idée était bonne.

Tout le monde commence sur `main`. Les copies sont dans l'onglet **Travail**, carte **Copies et branches**.

## Comment créer ma copie ?

Appuyez sur **Ma copie**, ou Ctrl+Maj+C. Vous passez sur une copie à votre nom ; les autres restent sur `main`. Rien de ce que vous y faites n'atteint `main`, et vos pings ne touchent que ceux sur votre copie.

## Comment ramener ma copie dans main ?

Appuyez sur **Fusionner**, ou Ctrl+Maj+M. Fusionner dans `main` demande l'hôte ou un admin : un éditeur leur demande.

## Que faire d'autre avec les copies ?

Sélectionnez une copie dans la liste de la carte, puis :

| Bouton | Effet |
|---|---|
| **Passer sur** | Vous place sur cette copie. Une [copie de sécurité](versions.fr.md#safety-copies) de votre scène est gardée avant |
| **Nouvelle…** | Crée une copie de `main` sous le nom tapé |
| **Fusionner…** | Fusionne la copie choisie dans une autre |
| **Supprimer** | La supprime, après confirmation. Sans retour |

L'onglet **Membres** montre sur quelle copie est chacun.

## Qui peut fusionner et supprimer ?

| Action | Qui |
|---|---|
| Fusionner dans `main` | Hôte ou admin |
| Fusionner dans une autre copie | Son auteur, l'hôte ou un admin |
| Supprimer une copie | Son auteur, l'hôte ou un admin |

`main` ne se supprime pas, ni une copie dont d'autres sont issues. Les membres d'une copie supprimée reviennent sur `main`. Une copie ne fusionne qu'une fois.

<a id="merge-conflicts"></a>

## La fusion s'est arrêtée sur des conflits. Et maintenant ?

Un conflit, c'est un élément changé des deux côtés, comme l'héliport déplacé sur votre copie et sur `main`. La fusion n'a encore rien changé. La carte **Conflits de fusion** donne le nombre.

Choisissez le gagnant, puis la fusion repart :

- Ligne par ligne : sélectionnez une ligne, **Copie** ou **Cible**, puis **Appliquer**.
- D'un coup : **Tout : copie** ou **Tout : cible**.

« Copie » est la copie que vous fusionnez, « cible » celle où vous fusionnez. Tout ce qui n'est pas en conflit fusionne de toute façon.

![La carte Conflits de fusion avec trois conflits](../images/dock-merge-fr.png)

En détail : [Branches et fusion](../dev/sync.fr.md).
