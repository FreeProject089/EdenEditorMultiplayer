# Dépannage : édition

Les problèmes une fois en session. Ceux de connexion sont dans [Dépannage : connexion](troubleshooting.fr.md).

<a id="my-changes-do-not-reach-the-others"></a>

## Mes changements n'arrivent pas chez les autres

1. Le haut du panneau doit dire **En session** ; « synchro (N) » veut dire patienter un instant.
2. Onglet **Session** > **Synchro** > **Vérifier la synchro** vous compare au serveur.
3. **Réparer**, dans la même carte, corrige les écarts, liens entre objets compris.
4. Seuls les champs init et scripts manquent ? L'hôte doit activer la synchro du code : voir [Synchro du code](mission-files.fr.md#code-sync).

<a id="eem-says-a-change-was-not-shared"></a>

## EEM signale qu'une modification n'est pas partagée

Certains changements restent sur votre PC exprès. **Non partagé : 3** dans l'onglet **Travail** les liste ; sélectionnez une ligne pour la raison et la solution.

| Raison | Solution |
|---|---|
| Du code alors que la synchro du code est coupée | **Activer la synchro du code** (hôte) |
| Un mod que les autres n'ont pas | **Obtenir les mods manquants** |
| Un addon coupé | **Activer l'addon** |
| Une modification sur le mauvais terrain | **Aller sur le terrain de la session** |
| Un objet verrouillé, ou vous êtes lecteur | Demandez à l'hôte |

**Masquer** retire une ligne, **Tout effacer** vide la liste. Les lignes sous **En permanence** ne passent jamais dans cette session, comme un mod sans addon. **M'avertir si non partagé** dans **Réglages** > **Connexion** coupe l'alerte.

![La liste Non partagé, une ligne choisie](../images/dock-unsynced-fr.png)

## « Non synchronisé : la session est sur ... »

Votre Eden est sur un autre terrain. Appuyez sur **Changer de terrain**. **Rester ici** garde votre scène, mais rien ne passe.

## Des objets manquent chez une personne

Il lui manque un mod. Voir [Mods](mods.fr.md#members-without-the-mod).

## Ma scène a été remplacée

EEM a gardé une copie de sécurité. Voir [la récupérer](versions.fr.md#safety-copies).

## Quelqu'un a modifié l'objet que je déplaçais

Toucher un objet qu'un autre édite vous avertit d'abord. Le dernier changement reçu par le serveur gagne, et l'autre personne est prévenue. Remettez-le si vous n'êtes pas d'accord. Quand l'hôte active les verrous stricts, un changement sur un objet tenu par un autre est refusé.

## Après un aperçu, la session a disparu

EEM rejoint seul. Sinon, appuyez sur **Rejoindre la dernière session** ; pas besoin de mot de passe.

## Les fichiers de mission ne se synchronisent pas

Enregistrez d'abord la mission avec **Enregistrer ici**. Les scripts demandent aussi la synchro du code. Vérifiez que **Suspendre ou reprendre** ne vous a pas mis en pause. Voir [Fichiers de mission](mission-files.fr.md).

## Un attribut de mission ne tient pas

Une mission jamais enregistrée peut perdre ses attributs personnalisés. C'est le moteur. Enregistrez, puis réglez-le à nouveau.

## L'appli ne liste pas tous mes mods

Un mod doit avoir un dossier `addons`, dans une bibliothèque que Steam liste encore. Ouvrez Steam une fois, puis **Analyser à nouveau** sur la page **Mods** de l'appli.

En détail : [Diagnostic](../dev/diagnostics.fr.md).
