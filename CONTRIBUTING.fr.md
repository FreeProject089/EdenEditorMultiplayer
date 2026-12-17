# Contribuer à EEM

[English](CONTRIBUTING.md)

EEM est un mod Arma 3 pour l'éditeur Eden, avec le serveur qui garde tout le monde synchronisé et une appli de
bureau qui lance l'ensemble. Signalements de bugs, corrections, traductions et addons de compatibilité sont les
bienvenus. Cette page dit ce qu'il faut à une pull request pour être fusionnée. Le mode d'emploi au quotidien est
dans [docs/dev/contributing.fr.md](docs/dev/contributing.fr.md), et les pièges du moteur dans lesquels nous
sommes déjà tombés sont dans [AGENTS.md](AGENTS.md). Lisez AGENTS.md avant de toucher au SQF : chacune de ses
règles a coûté une soirée à quelqu'un.

## Signaler un bug

Signalez-le dans cet ordre : sur [Discord](https://discord.gg/9nv24TgwMu), puis dans la
[discussion Steam](https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/), puis
dans une [issue GitHub](https://github.com/FreeProject089/EdenEditorMultiplayer/issues). Dites ce que vous avez fait,
ce que vous attendiez et ce qui s'est passé, la version d'EEM, et si vous utilisez la copie du Workshop. Joignez
un rapport de problème si vous pouvez : dans Eden, il est dans la page d'aide (?) sous
**Créer un rapport de problème…**, et l'appli a la même entrée dans Aide. Il construit un zip avec les journaux,
et masque mots de passe et jetons avant d'écrire quoi que ce soit.

Les problèmes de sécurité ne vont pas dans une issue publique : contactez le mainteneur en privé. Le modèle de
sécurité et les problèmes connus sont dans [docs/dev/security.fr.md](docs/dev/security.fr.md).

## S'installer

| Outil | Version | Pour |
|---|---|---|
| Node | 22.18 ou plus récent | les tests et tous les scripts de `tools/` ; le TypeScript tourne types retirés, sans compilation |
| Python | 3.10 ou plus récent | `tools/pack_pbo.py`, les outils d'images, le site de la doc |
| Rust (cargo) | stable | `server-rs/` (le serveur Rust) et `app-native/` (l'appli native) |
| Outils de compilation MSVC | 2022 ou plus récent | la DLL d'extension, seulement si vous la modifiez |
| Arma 3 | Steam | l'autotest dans le moteur ; rien d'autre ne prouve que le SQF marche |

```bash
cd tests && npm ci && cd ..             # dépendances de dev seulement : typescript, @types/node (vérification des types)
pip install -r requirements-docs.txt     # MkDocs et son thème, versions figées ; seulement pour le site de la doc
```

Rien de npm, crates.io ou PyPI n'est livré aux joueurs, et ça doit rester ainsi. Les paquets Python sont des
outils de construction du site de la doc ; le serveur Rust n'utilise que la bibliothèque standard.

## Lancer les vérifications

La liste complète, et quand chacune compte, est dans la section 5 d'[AGENTS.md](AGENTS.md) et dans
[docs/dev/contributing.fr.md](docs/dev/contributing.fr.md). Les principales :

```bash
node tests/run.ts
node tools/module_shape.cjs
node tools/sqf_lint.cjs
node tools/config_lint.cjs
node tools/docs_check.cjs
python -m mkdocs build --strict
node security/gate.test.mjs
node security/semgrep-sqf.test.mjs
python tools/pack_pbo.py
```

Lancez-les une fois avant de commencer, pour savoir que l'arbre était vert, et de nouveau avant de pousser. Si
l'une était déjà rouge avant vos modifications, dites-le dans la pull request plutôt que de la corriger en douce.

Vous avez touché au panneau Eden ? Ajoutez `node tools/gen_dock.cjs --check`, `node tools/dock_geometry.cjs` et
`node tools/check_dialog.cjs`. Du Rust ? `cargo test` dans la crate concernée.

Vous avez touché à `addon/` ? Essayez dans Arma. Les vérifications statiques ne chargent pas le SQF, et un
fichier qui contient une seule instruction refusée par le moteur ne se charge pas du tout, sans bruit. La marche
à suivre est dans le guide du contributeur. Dites dans la pull request si vous l'avez lancé en jeu et ce que
montrait le RPT.

## Une bonne pull request

Assez petite pour être relue d'une traite. Un sujet, un changement : une correction, un remaniement et un
coup de peinture dans la même pull request reviendront pour être séparés.

Les commits suivent la même idée. Mode impératif, pas de point final (« Keep scale after a remote move »), et un
corps qui dit pourquoi, puisque le diff dit déjà quoi. Ne commitez pas `build/`, les `*.pbo` ni
`tests/RESULTS.md`.

Un changement de comportement vient avec sa doc (dans les deux langues) et un test qui prouve le comportement,
pas un test qui cherche une chaîne dans le source. Un test que vous n'avez jamais vu échouer ne prouve rien :
cassez le code une fois et regardez le test l'attraper.

La description répond à trois questions, avec vos mots :

1. Que change cette pull request, et pourquoi ?
2. Comment l'avez-vous testée ? Quelles vérifications, et a-t-elle tourné dans Arma ?
3. Qu'est-ce qu'elle pourrait casser ?

Et les règles de base, qui ne bougent pas :

- **Le protocole `v:1` ne fait que grandir.** On ajoute des champs et des types de messages ; on n'en retire ni
  n'en renomme aucun. Une entrée inconnue est ignorée, pas rejetée. Les ajouts vont dans
  [docs/dev/protocol.fr.md](docs/dev/protocol.fr.md).
- **Le serveur décide.** Un client envoie une intention, jamais un état.
- **Aucune dépendance à l'exécution.** Si vous pensez en avoir besoin, ouvrez d'abord une issue.
- **Aucun secret dans le dépôt.** Ni clé privée, ni jeton, ni `.pem`. La signature est faite par le mainteneur.
- **Les fichiers générés ne se modifient pas à la main.** La liste est dans le guide du contributeur.

## Contributions assistées par IA

Vous pouvez utiliser des outils d'IA pour écrire du code pour EEM. Deux conditions s'appliquent, et une pull
request qui manque à l'une ou l'autre ne sera pas fusionnée.

1. **Le texte de la pull request est écrit par un humain.** Le titre, la description et chaque réponse pendant
   la relecture sont de vous, tapés par vous. Les résumés générés ne sont pas acceptés, même retouchés. Une
   description courte et simple suffit.
2. **Vous comprenez ce que vous ajoutez.** Vous devez pouvoir expliquer chaque changement de votre pull request
   et répondre aux questions pendant la relecture : ce qu'il fait, pourquoi il est correct, et comment il
   s'insère dans le reste du code. « C'est l'outil qui l'a écrit » n'est pas une réponse.

Indiquez dans la description quelles parties ont été écrites avec un outil d'IA. Vous êtes responsable de toute
la contribution dans tous les cas, licence comprise : tout ce que vous soumettez doit pouvoir l'être par vous
sous la licence du projet.

Les agents automatiques qui ouvrent des pull requests d'eux-mêmes, sans personne derrière pour répondre du
changement, ne sont pas acceptés.

## Ajouter un addon de compatibilité

Votre mod d'Eden préféré stocke des valeurs qu'EEM n'envoie pas ? Un addon officiel règle ça sans toucher au mod.
C'est un dossier `addons/<id>/` avec un `addon.json` et un `sheet.hpp` qui nomme les attributs du mod ; du code
seulement si un pont en a vraiment besoin. En bref :

1. Écrivez `addon.json` et `sheet.hpp`, et dites en commentaire d'où vient chaque information.
2. Lancez `node tools/compat_lint.cjs`, puis `node tools/gen_compat.cjs`, puis `node tools/gen_compat.cjs --check`.
3. Compilez avec `python tools/pack_pbo.py`, lancez `node tools/compat_check.cjs "<dossier du mod>"` et collez
   la sortie dans la pull request.
4. Écrivez le manifeste avec `node tools/compat_manifest.cjs <id>`.

La liste complète, le format des fiches et des exemples commentés sont dans
[docs/dev/mod-compat.fr.md](docs/dev/mod-compat.fr.md). Ne recopiez jamais le code du mod dans la fiche : une
fiche nomme les choses, elle ne les réimplémente pas.

## Ajouter une langue

Un fichier par langue. En bref :

1. Créez-le : `node tools/i18n_new.cjs <code>` écrit `i18n/<code>.json` avec toutes les clés encore en anglais.
2. Traduisez les valeurs, gardez `%1` et `{name}`, et gardez les libellés du panneau à peu près aussi courts que
   l'anglais.
3. Vérifiez : `node tools/i18n_check.cjs <code>`.
4. Générez et testez : `node tools/gen_i18n.cjs`, `node tools/gen_dock.cjs`, `node tools/gen_console.cjs`,
   `node tools/i18n.test.mjs`.

Le détail, le glossaire et ce qui ne se traduit jamais : [docs/dev/translating.fr.md](docs/dev/translating.fr.md).

## Où demander

Sur [Discord](https://discord.gg/9nv24TgwMu) pour les questions et les « c'est un bug ou c'est moi ? », dans la
[discussion Steam](https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/) si vous
n'avez pas Discord, dans les [issues GitHub](https://github.com/FreeProject089/EdenEditorMultiplayer/issues) pour tout ce qui doit être
suivi. Si vous préparez quelque chose de gros, ouvrez d'abord une issue : discuter d'une conception coûte moins
cher que discuter d'une pull request terminée.

## Licence

EEM est publié sous la licence publique générale GNU v3.0 (voir [LICENSE](LICENSE)). En contribuant, vous
acceptez que votre contribution soit publiée sous la même licence.
