# Rapports de problème et journaux

<!-- ui-extra: OK -->

Un rapport de problème est un zip avec ce qu'il faut à qui vous aide. Rien n'est envoyé : vous l'envoyez vous-même.

## Comment faire un rapport dans Eden ?

1. Cliquez sur le bouton ? en haut du panneau EEM.
2. Sous **Outils**, appuyez sur **Créer un rapport de problème…**.
3. Cochez les extras voulus.
4. Appuyez sur **Créer le rapport**.
5. Appuyez sur **Ouvrir le dossier**, ou **Copier le chemin** pour coller son emplacement.

Après un plantage, Eden propose un rapport au démarrage suivant. Appuyez sur **OK** : les fichiers de vidage sont déjà cochés.

![La vue du rapport de problème](../images/dock-report-fr.png)

## Arma ne démarre pas. Puis-je quand même en faire un ?

Oui, depuis l'appli EEM : **Aide** > **Créer un rapport de problème…**, cochez les extras, vérifiez la liste des fichiers, **Créer le rapport**.

## Quels extras cocher ?

| Extra | À cocher quand |
|---|---|
| **Inclure les fichiers de vidage** | Arma a planté. Gros, et non masqué |
| **Inclure le dossier de la mission** | Le problème touche cette mission. Fichiers texte seulement, masqués comme les journaux |
| **Mesurer 30 s de performances** | Eden rame. Continuez à éditer pendant la mesure |

## Que contient le zip, et qu'est-ce qui est masqué ?

Vos versions, les mods chargés, les journaux Arma réduits, les journaux et erreurs récentes d'EEM, et vos réglages d'hébergement.

Mots de passe, jetons, codes d'invitation, votre nom d'utilisateur Windows, adresses IP et identifiants Steam sont masqués. Un rapport fait dans Eden masque aussi les noms des joueurs. `REDACTION.txt` dans le zip liste ce qui a été masqué.

## Où l'envoyer ?

1. [Discord](https://discord.gg/9nv24TgwMu), le plus rapide. **Copier le lien Discord** copie l'invitation.
2. La [discussion des bugs sur Steam](https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/).
3. Une [issue GitHub](https://github.com/FreeProject089/EdenEditorMultiplayer/issues) sinon.

Ajoutez deux phrases : ce que vous faisiez, et ce que vous attendiez. « J'ai collé 40 arbres et mon ami en a reçu 39 » vaut mieux que tous les journaux.

## J'ai juste une question rapide

Appuyez sur **Copier le diagnostic** en haut de la vue du rapport. Il copie vos versions, le serveur et la session sur une ligne.

## Le panneau dit qu'aucun rapport n'est possible

L'extension n'est pas chargée : voir [« Extension EEM non chargée »](troubleshooting.fr.md#eem-extension-not-loaded). Envoyez plutôt le dernier journal d'Arma.

## Où sont les journaux ?

| Quoi | Où |
|---|---|
| Journaux d'Arma (lignes EEM en `[EEM]`) | `%LOCALAPPDATA%\Arma 3`, le `.rpt` le plus récent |
| Rapports de problème, les 10 derniers | `%LOCALAPPDATA%\EEM\reports` |
| Journal réseau d'EEM | `%TEMP%\EEM_traffic.log` |
| L'appli | **Aide** > **Ouvrir le dossier des données** |

Collez un chemin dans la barre d'adresse de l'Explorateur Windows et appuyez sur Entrée.

En détail : [Diagnostic](../dev/diagnostics.fr.md).
