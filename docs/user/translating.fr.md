# Traduire EEM

Vous remplissez un fichier texte, le vérifiez avec une commande, et l'envoyez. Aucune programmation.

## De quoi ai-je besoin ?

- Les sources d'EEM depuis [GitHub](https://github.com/FreeProject089/EdenEditorMultiplayer) (Code > Download ZIP suffit).
- Node.js 22.18 ou plus récent, sur nodejs.org.
- Un éditeur de texte qui enregistre en UTF-8.

Tapez chaque commande dans un terminal ouvert dans le dossier EEM.

## Puis-je traduire dans un tableur à la place ?

Oui. Téléchargez [EEM-translations.xlsx](https://edeneditor-multiplayer.netlify.app/docs/downloads/EEM-translations.xlsx) : il contient toujours les derniers textes.

- Remplissez la colonne jaune, ne touchez pas à la colonne des clés, et lisez d'abord la feuille « Read me ».
- Renvoyez le fichier sur Discord ou GitHub (voir [Comment l'envoyer ?](#comment-lenvoyer-)). Le mainteneur l'intègre à EEM.
- Rien d'autre à installer : ni les sources, ni Node.js. La suite de cette page décrit la méthode par fichier texte.

## Comment créer mon fichier de langue ?

Tapez `node tools/i18n_new.cjs de`, avec le code de votre langue à la place de `de`. Un fichier au nom du code apparaît dans le dossier `i18n`, avec tous les textes en anglais :

```text
"eden.EEM_SessConnect": ["Connect"],
```

## Comment traduire une ligne ?

Remplacez les crochets et l'anglais par votre texte entre guillemets droits :

```text
"eden.EEM_SessConnect": "Verbinden",
```

- Ne touchez jamais au nom de gauche.
- Gardez `%1`, `%2` et `{name}` ; vous pouvez les déplacer.
- Gardez les textes `eden.` et `dock.` à peu près aussi courts que l'anglais : le panneau est étroit.
- Pas sûr ? Laissez les crochets : le texte s'affiche en anglais.
- Utilisez les mots du [glossaire](../dev/translating.fr.md#glossary).

## Comment vérifier mon travail ?

Tapez `node tools/i18n_check.cjs de`. Il donne le pourcentage fait, liste les textes restants (`--all` pour tous), et signale les `%1` manquants, les noms inconnus et les libellés trop longs. Corrigez jusqu'à 0 erreur.

## Quand ma langue est-elle livrée ?

À 80 % traduite. Ensuite, les menus de langue affichent le pourcentage, par exemple « Deutsch (85%) ».

## Comment la voir dans le jeu ?

Facultatif ; il faut aussi Python.

1. Tapez `node tools/gen_i18n.cjs`, puis `node tools/gen_dock.cjs`.
2. Tapez `python tools/pack_pbo.py --unsigned`. Un mod de test apparaît dans `build/@EEM`.
3. Lancez Arma avec ce dossier en mod local.
4. Dans les **Réglages** du panneau, cliquez sur le bouton de langue jusqu'à voir la vôtre.

Sous 80 %, définissez `EEM_I18N_DRAFT=1` dans le terminal avant l'étape 1 (PowerShell : `$env:EEM_I18N_DRAFT=1`). N'envoyez que votre fichier de langue, jamais ce que cela construit.

## Comment l'envoyer ?

Une pull request GitHub avec votre fichier, ou joignez-le à une [issue GitHub](https://github.com/FreeProject089/EdenEditorMultiplayer/issues), ou demandez sur [Discord](https://discord.gg/9nv24TgwMu).

Quand EEM gagne des textes, relancez `node tools/i18n_new.cjs de` : votre travail reste, les nouveaux textes arrivent entre crochets.

En détail : [Traduire EEM](../dev/translating.fr.md).
