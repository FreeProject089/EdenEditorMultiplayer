# Addons de mods

Un addon EEM apprend à EEM comment synchroniser les données d'un mod. Quatre addons officiels sont livrés dans EEM et ne s'activent que si leur mod est chargé.

<a id="how-eden-mods-behave-in-a-session"></a>

## Comment mon mod Eden se comporte-t-il en session ?

| Type de mod | Ce qui se passe |
|---|---|
| Range ses réglages en attributs Eden | Se synchronise seul |
| A un addon EEM | Se synchronise ; chaque valeur est d'abord vérifiée par l'addon |
| Garde ses données ailleurs, avec un addon pont | Tout son état passe d'un bloc toutes les quelques secondes ; le dernier enregistrement gagne |
| Garde ses données ailleurs, sans addon | Ne se synchronise pas |

Les valeurs qui contiennent du code suivent la [synchro du code](mission-files.fr.md#code-sync).

## Où voir l'état de chaque mod ?

**Réglages** > **Compatibilité des mods…** dans le panneau EEM liste vos mods Eden chargés, avec une ligne d'état :

| État | Sens |
|---|---|
| Actif | L'addon est utilisé |
| Coupé ici : synchro simple | Vous avez coupé l'addon sur ce PC |
| Actif, code bloqué par la session | L'addon tourne, pas son code |
| Synchro automatique, sans addon | Le mod n'a pas besoin d'addon |
| Non synchronisé : données invisibles | Personne n'a encore écrit d'addon |

L'interrupteur devant un mod coupe ou active son addon sur ce PC seulement. Le panneau montre quatre mods ; la page **Compatibilité** de l'appli les liste tous.

## Qui décide du code des mods qui tourne ?

L'hôte, avec **Code des mods en session** :

- **Aucun** : aucun code de mod ne tourne.
- **Relus** : seulement le code lu par les mainteneurs d'EEM. Par défaut.
- **Tous** : le code de n'importe quel addon. Chaque membre est prévenu ; seulement entre gens de confiance. Le code
  d'un addon non officiel que les mainteneurs d'EEM n'ont pas lu attend en plus le oui de chaque joueur, donné dans la
  fenêtre Addons.

<a id="limits-of-the-official-addons"></a>

## Que synchronisent les addons officiels, et où s'arrêtent-ils ?

| Mod | Synchronise | Attention |
|---|---|---|
| 3den Enhanced | Presque tout | Ses préférences restent sur votre PC (la grille et la caméra d'Eden peuvent être [proposées aux autres](panel.fr.md#editor-preferences)). Actions maintenues, largages, réglages de réapparition et briefings `<execute>` sont du code |
| Multiplayer Object Scaler | L'échelle, gardée quand quelqu'un déplace l'objet | Rien |
| Deformer | Tout le terrain, quelques secondes après un enregistrement | Chacun son tour : à deux en même temps, le dernier enregistrement gagne. Utilisez l'annulation d'EEM, pas celle de Deformer |
| CBA_A3 | Les réglages de mission, un par un | Les réglages texte sont du code. Raccourcis et réglages client restent sur votre PC |

Les changements des autres attendent tant que votre barre Deformer ou votre fenêtre Addon Options de CBA est ouverte.

<a id="how-do-i-add-an-addon"></a>

## Comment ajouter un addon ?

Depuis le jeu : dans Eden, **Réglages**, **Compatibilité des mods…**, **Dossier des addons…** ; depuis le menu
principal, EEM, puis **Addons…**. La même fenêtre s'ouvre.

1. **Ouvrir le dossier des addons** l'ouvre dans l'Explorateur (`%LOCALAPPDATA%\EEM\addons`). Déposez-y le dossier
   de mod de l'addon (`@Quelquechose`) ou son `.zip`.
2. **Revérifier**. Chaque élément a sa ligne : **redémarrer Arma avec** (valide, pas encore chargé), **chargé**,
   **refusé** avec la raison, ou **officiel**. Un zip est décompressé au passage.
3. Ou collez un chemin complet dans la case (un dossier ou un `.zip`) et appuyez sur **Ajouter ce chemin** : il est
   copié.
4. Activez le mod dans l'appli EEM (page **Mods**) ou le lanceur d'Arma et redémarrez Arma. Arma ne lit les mods qu'au
   démarrage ; rien ne peut en charger un dans une partie lancée.

Rien n'est téléchargé : EEM lit seulement ce que vous déposez. Un addon sans auteur est marqué inconnu. S'il appelle du
code que les mainteneurs d'EEM n'ont pas lu, EEM n'en lance rien tant que vous n'avez pas appuyé sur **Autoriser son
code…** et confirmé (la question nomme l'addon et son auteur), et seulement si l'hôte autorise le code non relu. Ses
propres scripts sont une autre affaire : une fois un mod chargé par Arma, le jeu les lance. Ne chargez que des mods de
gens de confiance.

## Puis-je ajouter un addon non officiel ?

Oui, comme ci-dessus, ou dans l'appli EEM : **Réglages**, partie addons, depuis un dossier ou un zip. Il est marqué non officiel et n'est jamais activé tout seul. Voir [L'appli EEM](app.fr.md#unofficial-addon). N'en prenez que de personnes de confiance : c'est leur code qui tourne dans votre jeu.

## Mon mod n'est pas listé. Peut-il se synchroniser ?

S'il utilise des attributs Eden, c'est déjà le cas. Sinon, son auteur peut ajouter une fiche : [Faire synchroniser votre mod](modding.fr.md).

En détail : [Compatibilité des mods](../dev/mod-compat.fr.md).
