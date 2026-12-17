# Eden Editor Multiplayer (EEM)

![Eden Editor Multiplayer](assets/banner/eem-poster-og.png)

EEM est un mod Arma 3 qui met plusieurs personnes dans la même mission Eden, en même temps. Une personne héberge,
les autres rejoignent avec une invitation, et quand quelqu'un déplace un char, le char bouge chez tout le monde.

[English](README.md)

## Ce qu'on en fait

Construire une mission avec son unité, au lieu de se passer un `mission.sqm` sur Discord en demandant qui a la
dernière version. Objets, groupes, points de passage, déclencheurs, modules, marqueurs, météo, attributs de
mission et fichiers du dossier de mission restent synchronisés. Chacun garde la mission sur son PC : un plantage
n'emporte pas le travail avec lui.

En plus de l'édition à plusieurs :

- des versions enregistrées sur le serveur, et une restauration qui redemande confirmation quand elle supprimerait l'essentiel de la mission ;
- des copies personnelles pour travailler seul puis fusionner, avec la liste des conflits quand deux personnes ont touché la même chose ;
- « annuler le mien », qui annule votre dernière modification chez tout le monde sans toucher à celles des autres ;
- une vue « Non partagé » qui liste ce qu'un mod a changé chez vous et qu'EEM n'a pas pu envoyer ;
- le code d'init et les scripts, qui ne circulent que si l'hôte l'autorise, et ne tournent chez un membre qu'avec son accord ;
- des sessions publiques ou privées, et une expulsion qui tient : le code d'accès change et la personne reste dehors un jour ;
- une session entière (objets, historique, versions, branches) exportée dans un fichier et réimportée, sur le même
  serveur ou un autre.

## Installer (joueurs)

1. Abonnez-vous à EEM sur le [Steam Workshop](https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766).
2. Dans le Launcher Arma 3, activez EEM et désactivez BattlEye. BattlEye bloque l'extension par laquelle EEM
   communique, et il n'a rien à faire dans l'éditeur de toute façon.
3. Lancez le jeu et ouvrez Eden sur un terrain. Le panneau EEM est au bord de la vue 3D (Ctrl+Maj+E l'affiche ou
   le masque).

La [page des versions](https://github.com/FreeProject089/EdenEditorMultiplayer/releases/latest) propose aussi un
installeur Windows, le mod en zip, et l'appli et le serveur pour Linux, pour ceux qui n'utilisent pas le Workshop ou
veulent un serveur dédié. Trois programmes accompagnent le mod, dans `@EEM\bin` : l'appli de bureau facultative
(`EEM.exe`), le serveur (`eem-server.exe`, lancé pour vous) et la commande `eem` (`cli\eem.exe`).

## Lancer une session

1. L'hôte ouvre la mission dans Eden, va dans **Session**, ouvre **Héberger une session** et appuie sur
   **Lancer la session**. EEM démarre un serveur sur ce PC et copie l'invitation.
2. L'hôte envoie l'invitation (une ligne) aux autres.
3. Chacun ouvre Eden sur le même terrain, ouvre **Rejoindre une session**, appuie sur **Coller une invitation…**
   et la colle. La mission de la session remplace sa scène, après une copie de sécurité de ce qu'il avait.

Ça marche tel quel sur un même réseau. Pour des amis ailleurs, il faut un tunnel ou un serveur : la
[page Héberger](https://edeneditor-multiplayer.netlify.app/docs/fr/user/hosting/) explique les deux. La première
fois, Windows demande si le serveur peut accéder au réseau, en général derrière la fenêtre du jeu. Alt+Tab, et
autorisez-le.

## Liens

- Site : <https://edeneditor-multiplayer.netlify.app>
- Documentation : <https://edeneditor-multiplayer.netlify.app/docs/fr/> (en anglais : <https://edeneditor-multiplayer.netlify.app/docs/>)
- Discord, pour les questions et la chasse aux bugs : <https://discord.gg/9nv24TgwMu>
- Discussion Steam, pour signaler un problème : <https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/>
- Issues GitHub : <https://github.com/FreeProject089/EdenEditorMultiplayer/issues>
- Ko-fi, si EEM a fait gagner une soirée à votre unité : <https://ko-fi.com/freeproject>

La doc est aussi dans ce dépôt en Markdown, en anglais et en français : [docs/user](docs/user) pour ceux qui font
des missions, [docs/dev](docs/dev) pour ceux qui travaillent sur EEM.

## État du projet

EEM est en développement actif ; la version en cours est sur le Workshop et sur GitHub. Le protocole est en
version 1 et ne fait que grandir : un client plus ancien continue de fonctionner avec un serveur plus récent.

Certains mods d'Eden stockent leurs propres valeurs sur les objets. EEM les synchronise grâce à de petits addons
de compatibilité officiels, chacun dans son PBO (voir [addons/](addons)) :

| Mod | État |
|---|---|
| CBA_A3 | pris en charge |
| Multiplayer Object Scaler | pris en charge |
| 3den Enhanced | partiel : la plupart des attributs, quelques-uns restent locaux |
| Deformer | partiel |

La [page Addons de mods](https://edeneditor-multiplayer.netlify.app/docs/fr/user/addons/) détaille ce que « partiel » veut
dire pour chacun, et le site tient la liste à jour. Un mod sans addon fonctionne quand même : ses valeurs restent
simplement sur votre PC, et la vue « Non partagé » montre lesquelles.

## Compiler

Tout se construit depuis ce dépôt avec les scripts de `tools/`. Les deux compilations que vous lancerez :

```powershell
python tools/pack_pbo.py --install   # le mod, copié à côté d'Arma 3, pour essayer un changement dans Eden
tools\build_release.bat              # tous les livrables d'une version
```

Il faut Node 22.18 ou plus récent, Python 3.10 ou plus récent, et pour les parties natives MSVC et une chaîne
Rust. Le serveur est en Rust (`server-rs/`, bibliothèque standard seulement), l'appli de bureau aussi
(`app-native/`) ; ce sont eux que les scripts de publication empaquettent. Le serveur Node et l'appli 0.6
qu'ils ont remplacés ont été retirés en 0.7.0. [Compilation](docs/dev/build.fr.md) donne le détail,
[CONTRIBUTING.fr.md](CONTRIBUTING.fr.md) les vérifications, et [AGENTS.md](AGENTS.md) les règles apprises à la
dure. Lisez ce dernier avant de toucher au SQF.

## Licence

GPL-3.0, voir [LICENSE](LICENSE). Arma 3 et Eden Editor sont des marques de Bohemia Interactive a.s. ; EEM n'a
aucun lien avec Bohemia Interactive. Conditions d'utilisation et confidentialité : [docs/legal](docs/legal).
