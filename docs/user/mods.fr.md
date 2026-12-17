# Mods

EEM synchronise ce que vous posez dans Eden, pas les mods. Chaque membre a besoin d'EEM, du terrain de la session et des mods utilisés par la mission. Le serveur n'en a besoin d'aucun.

## Faut-il tous les mêmes mods ?

Tout le monde a besoin du terrain. Un membre sans un mod ne perd rien : ses objets et valeurs attendent sur son PC qu'il le charge. Les DLC officiels de Bohemia ne sont jamais requis ; un Creator DLC compte comme un mod.

## Je suis sur le mauvais terrain. Que faire ?

Appuyez sur **Changer de terrain** : Eden se rouvre sur le terrain de la session. **Rester ici** garde votre scène, mais rien n'est envoyé ni appliqué. Pour un terrain de mod, EEM nomme le mod et sa page Workshop : abonnez-vous, relancez Arma, rejoignez.

<a id="members-without-the-mod"></a>

## Des objets me manquent. Pourquoi ?

Votre jeu n'a pas un mod de la mission. EEM met ces objets de côté au lieu de casser votre scène, et dit combien et de quel mod, par exemple « 12 objet(s) de rhsusf manquants ».

- Chargez le mod, relancez Arma et rejoignez : les objets apparaissent là où les autres les ont laissés.
- D'ici là, votre enregistrement sur ce PC ne les contient pas. La carte **Fichiers de mission** l'indique.

## Comment obtenir les mods manquants ?

Menu EEM > **Fichiers de mission** > **Obtenir les mods manquants** ouvre leurs pages Steam Workshop, 5 au plus. Un mod local est seulement nommé dans le chat : installez-le à la main.

Dans l'appli EEM, la page **Mods** charge les presets et les mods de la session : voir [L'appli EEM](app.fr.md).

<a id="what-syncs-without-an-eem-addon"></a>

## Quelles valeurs de mods passent sans addon ?

Toute valeur qu'un mod règle dans la fenêtre Attributs d'Eden. Les valeurs de code ne passent qu'avec la [synchro du code](mission-files.fr.md#code-sync).

Ce qu'un mod garde ailleurs (ses variables, ses fichiers, le terrain) demande un addon EEM. EEM ne devine jamais. Voir [Addons de mods](addons.fr.md).

<a id="when-a-mod-value-does-not-arrive"></a>

## Une valeur de mod n'arrive pas chez mon ami. Que vérifier ?

1. Les deux PC ont le mod chargé.
2. Si la valeur est du code, l'hôte a activé la synchro du code.
3. Toujours rien : cochez **Journal de diagnostic** dans **Réglages** > **Compatibilité des mods…** sur les deux PC et suivez [Quand une valeur de mod n'arrive pas](modding.fr.md#when-a-mod-value-does-not-arrive).

Bloqué ? Envoyez un [rapport de problème](debugging.fr.md) de chaque PC.

En détail : [Compatibilité des mods](../dev/mod-compat.fr.md).
