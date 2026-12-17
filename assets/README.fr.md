# Ressources graphiques d'EEM

[English](README.md)

Ce dossier est la source unique de tous les fichiers de l'identité d'EEM : la marque, le logotype, les
affiches, les polices, les textures, les icônes et les images qu'affiche le mod Arma. Les outils lisent ces
fichiers ici. Quand un programme a besoin d'un fichier à un endroit fixe (dans le PBO, dans le site), cet endroit contient une copie faite par une commande listée
plus bas. Modifiez le fichier ici, puis lancez la commande ; ne modifiez jamais la copie.

## Quoi utiliser pour quoi

| Il me faut | Utiliser |
|---|---|
| la marque dans une page ou une appli, toute couleur | `logo/eem-mark.svg` (remplissage `currentColor`) |
| la marque sur fond clair | `logo/eem-mark-black.svg` ou `.png` |
| la marque sur fond sombre | `logo/eem-mark-white.svg` ou `.png` |
| un avatar ou une tuile carrée | `logo/eem-mark-white-on-black.png`, `logo/eem-mark-black-on-white.png` |
| la marque et le nom « EEM » | `wordmark/eem-wordmark-black.png`, `wordmark/eem-wordmark-topo.png` |
| une image Workshop ou Steam | `banner/eem-poster-square.png`, `banner/eem-poster-steam.png`, `banner/eem-poster-wide.png` |
| une image de la version 0.7 (Workshop, Steam, site, Discord) | `banner/eem-0.7-*.png`, ou `banner/eem-0.7-xmas-*.png` pour la version d'hiver |
| un aperçu de lien (Open Graph) | `banner/eem-poster-og.png` |
| une icône d'appli ou d'exe | `icon/eem.ico`, `icon/eem-32.png`, `icon/eem-128.png`, `icon/eem-256.png` |
| un fond | `texture/` |

## Fichiers

### `logo/` : la marque

| Fichier | Taille | Quoi |
|---|---|---|
| `eem-mark.svg` | vectoriel, view box 408 x 358 | la marque seule, recadrée, `fill="currentColor"`. Lue par les générateurs du panneau Eden et de la console serveur |
| `eem-mark-square.svg` | vectoriel, 512 x 512 | la même marque dans un carré de 512, `currentColor` |
| `eem-mark-site.svg` | vectoriel | la marque à la couleur d'accent Arma `#a3bf35` : l'icône d'onglet du site et la source de ses favicons |
| `eem-mark-black.svg` `.png` `.webp` | 512 x 512 | marque noire, fond transparent |
| `eem-mark-white.svg` `.png` `.webp` | 512 x 512 | marque blanche (gris clair), fond transparent. Source des logos en jeu |
| `eem-mark-white-on-black.svg` `.png` `.webp` | 512 x 512 | marque blanche sur un carré noir |
| `eem-mark-black-on-white.svg` `.png` `.webp` | 512 x 512 | marque noire sur un carré blanc. Icône du bureau Linux (et favicon du lanceur 0.6, retiré) |
| `eem-mark-halftone-white-on-black.svg` `.png` | 1000 x 1000 | marque blanche à bord tramé sur noir. Source de `icon/eem.ico` |
| `eem-mark-halftone-black.svg` `.png` | 1000 x 1000 | marque noire à bord tramé, fond transparent |

### `wordmark/` : la marque et « EEM »

| Fichier | Taille | Quoi |
|---|---|---|
| `eem-wordmark-black.png` | 1024 x 512 | la marque et « EEM » (Saira Stencil One), couleur `text.fg1`, sur noir |
| `eem-wordmark-topo.png` | 1024 x 512 | la même sur de légères courbes de niveau. C'est l'image du mod (`arma/picture.paa`) |

### `banner/` : affiches

| Fichier | Taille | Quoi |
|---|---|---|
| `eem-poster-square.png` | 1024 x 1024 | affiche du Workshop |
| `eem-poster-steam.png` | 1024 x 1024 | vignette Steam : grande marque et nom, lisibles en tout petit |
| `eem-poster-wide.png` | 1280 x 720 | affiche large |
| `eem-poster-og.png` | 1200 x 630 | aperçu de lien du site et du README |
| `poster.html` | | la source des quatre affiches (polices depuis `../font`, courbes depuis `../texture`) |
| `eem-0.7-square.png` | 1024 x 1024 | version 0.7, affiche du Workshop : l'affiche avec un « 0.7 » ambre en contour, sans texte dessous |
| `eem-0.7-steam.png` | 1024 x 1024 | version 0.7, vignette Steam : grande marque et nom, puis « 0.7 » |
| `eem-0.7-wide.png` | 1280 x 720 | version 0.7, large |
| `eem-0.7-og.png` | 1200 x 630 | version 0.7, au format aperçu de lien |
| `release.html` | | la source de la bannière de version, pour n'importe quelle version : le numéro vient de l'adresse (`release.html?v=0.8#wide`), donc les quatre `eem-0.7-*.png` et celles de la version suivante sortent de la même page. Un numéro de plus de trois caractères est dessiné plus petit pour tenir. Sa ligne meta `eem-layers` nomme les calques du PSD |
| `eem-0.7-xmas-square.png` | 1024 x 1024 | version 0.7 d'hiver : même mise en page, un fond plus froid, des flocons, de la neige qui tombe, un « 0.7 » bleu glace et « Happy holidays from EEM » |
| `eem-0.7-xmas-steam.png` | 1024 x 1024 | version 0.7 d'hiver, vignette Steam |
| `eem-0.7-xmas-wide.png` | 1280 x 720 | version 0.7 d'hiver, large |
| `eem-0.7-xmas-og.png` | 1200 x 630 | version 0.7 d'hiver, au format aperçu de lien |
| `release-xmas.html` | | la version d'hiver de `release.html`, même règle d'adresse : la source des quatre `eem-0.7-xmas-*.png`. Chaque forme de saison est dessinée sur la page en CSS et SVG, et la neige a une graine fixe : un nouveau rendu donne la même image. Sa ligne meta `eem-layers` nomme les calques du PSD |

Les fichiers `.psd` à calques à côté des affiches ne sont pas dans git (`*.psd` est ignoré). Chaque image 0.7 a le sien
(`eem-0.7-<taille>.psd`, `eem-0.7-xmas-<taille>.psd`), avec un calque par élément, de bas en haut : Background, Contour
lines, Glow (Winter glow), Snowflakes et Falling snow (hiver seulement), Logo mark, Wordmark EEM, Version outline, Caption
Happy holidays (hiver seulement, absent du format steam), Chip Early Access, Chip Version 0.7, Title Eden Editor, Title
Multiplayer, Tagline. Les calques sont des pixels, pas du texte modifiable : pour changer un mot, modifiez le HTML et
refaites le rendu.

Les images 0.7 sont en plus : rien ne les lit. L'aperçu du Workshop reste `eem-poster-steam.png` (`tools/workshop.cjs`) et
l'aperçu de lien du site reste `eem-poster-og.png` (`tools/sync_assets.cjs`), tant que personne ne les fait pointer ailleurs.

### `font/` : polices

WOFF2 hébergées localement, sous-ensembles latin et latin étendu des versions d'origine (distribution
Google Fonts). Les trois familles sont sous SIL Open Font License 1.1 ; le texte complet de la licence est à
côté des fichiers.

| Famille | Fichiers | Rôle | Licence |
|---|---|---|---|
| Saira Stencil One 400 | `saira-stencil-400-latin.woff2`, `-latin-ext.woff2` | titrage : le nom, les titres, les tampons | `OFL-sairastencilone.txt`, The Saira Stencil Project Authors |
| IBM Plex Sans Condensed 400, 500, 700 | `plex-cond-*.woff2` | texte | `OFL-ibmplexsanscondensed.txt`, IBM Corp. |
| IBM Plex Mono 400, 500 | `plex-mono-*.woff2` | codes, révisions, lignes de commande | `OFL-ibmplexmono.txt`, IBM Corp. |

`theme/tokens.json` (`acetateFonts`) liste chaque fichier avec sa plage Unicode.

### `texture/` : fonds

| Fichier | Taille | Quoi |
|---|---|---|
| `contours-table.svg` | tuile de 576 px, raccord invisible | courbes de niveau sombres (fond `#12140f`). Le panneau Eden et l'appli |
| `contours-paper.svg` | tuile de 576 px, raccord invisible | courbes de niveau claires (fond `#ece5d2`), feuilles imprimées |
| `topo-neutral.svg` | tuile | courbes de niveau neutres des affiches et du site |

### `icon/` : icônes

| Fichier | Taille | Quoi |
|---|---|---|
| `eem.ico` | 16, 24, 32, 48, 64, 128, 256 | l'icône d'EEM : exe de l'appli native, installeurs |
| `eem-32.png` `eem-128.png` `eem-256.png` | 32, 128, 256 | la même icône en PNG. L'appli native embarque `eem-128.png` |
| `eem-tile.svg` | vectoriel, 512 | marque ambre sur une tuile sombre arrondie : l'icône d'onglet du lanceur 0.6 (retiré) |
| `tb_eem.png` `tb_copy.png` `tb_merge.png` `tb_app.png` | 64 x 64 | boutons de la barre d'outils d'Eden (blanc sur transparent) |

### `arma/` : images du mod

| Fichier | Taille | Quoi |
|---|---|---|
| `logo.paa` `.png` | 256 | bande des mods du menu principal (`text.fg1`) |
| `logo_over.paa` `.png` | 256 | la même sous la souris (`accent.strong`) |
| `logo_small.paa` `.png` | 64 | petit logo dans les listes (`text.fg0`) |
| `picture.paa` | 1024 x 512 | image de la fenêtre Extensions. Son PNG est `wordmark/eem-wordmark-topo.png` |

Chaque PAA est en DXT5, côtés en puissance de deux. `tools/pack_pbo.py` les copie à côté de `mod.cpp`.

## Couleurs

Depuis `theme/tokens.json` :

| Jeton | Valeur | Où |
|---|---|---|
| `accent.base` | `#a3bf35` | accent Arma (olive), la marque du site |
| `accent.strong` | `#c3e04a` | logo de la bande des mods sous la souris |
| `text.fg0` / `text.fg1` | `#f2f4f5` / `#c2c9cd` | logos en jeu, logotype |
| `app.dark.accent` | `#ffb000` | ambre : affiches, appli et console en mode sombre |
| `app.dark.bg` | `#171717` | fond des affiches, fond sombre de l'appli |
| `app.light.accent` | `#bf4f00` | appli en mode clair |
| `texture.contours.table.bg` | `#12140f` | tuile de courbes sombre, icône tuile sombre |

## Copies et fichiers générés

| Copie ou sortie | Depuis | Commande |
|---|---|---|
| `site/img/eem-mark.svg`, `site/img/og-eem.png` | `logo/eem-mark-site.svg`, `banner/eem-poster-og.png` | `node tools/sync_assets.cjs` |
| `arma/*.paa`, `arma/*.png`, `wordmark/*.png`, `addon/data/logo_ca.paa`, `addon/data/mod_*.paa` | `logo/eem-mark-white.png`, `font/saira-stencil-400-latin.woff2`, couleurs de `theme/tokens.json` | `python tools/gen_logo.py` |
| `icon/tb_*.png`, `addon/data/tb_*_ca.paa` | dessinés par le script, `tb_eem` depuis la marque | `python tools/gen_icons.py` |
| `icon/eem.ico` | `logo/eem-mark-halftone-white-on-black.svg` | `python tools/gen_ico.py` (il faut Edge) |
| `icon/eem-32.png`, `eem-128.png`, `eem-256.png` | `icon/eem.ico` | `python tools/gen_app_icons.py` |
| `installer/art/*` | `icon/eem.ico` | `python tools/gen_installer_art.py` |
| `texture/contours-*.svg` | graine et couleurs de `theme/tokens.json` | `node tools/gen_texture.cjs` |
| `banner/eem-poster-*.png` | `banner/poster.html` | `python tools/gen_poster.py` (il faut Edge), écrit dans `build/poster/` ; copiez ici ce que vous gardez |
| `banner/eem-<X.Y>-*.png`, `banner/eem-<X.Y>-xmas-*.png` | `banner/release.html`, `banner/release-xmas.html` | `python tools/gen_poster.py release X.Y` et la même avec `--xmas` (il faut Edge), écrivent le PNG et le PSD dans `build/poster/` ; copiez ici ce que vous gardez. `node tools/release_images.cjs` lance les deux et rassemble toutes les images d'une version, PSD compris, dans `dist/images-<version>/` |
| `site/img/og-image.png`, `favicon-32.png`, `apple-touch-icon.png`, `site/favicon.ico` | `logo/eem-mark-site.svg` | `node tools/gen_site_assets.mjs` (il faut Edge ou Chrome) |
| `site/css/saira-stencil.<hash>.woff2`, `site/css/OFL-saira-stencil.txt`, `site/img/topo.<hash>.svg` | `font/`, `texture/topo-neutral.svg` | `node tools/build_site_docs.cjs` |

Après un changement de l'icône : `python tools/gen_ico.py`, `python tools/gen_app_icons.py`,
`python tools/gen_installer_art.py`, `node tools/sync_assets.cjs`. Après un changement de la marque :
`python tools/gen_logo.py`, `python tools/gen_icons.py`, `node tools/sync_assets.cjs`.

`node tools/sync_assets.cjs --check` échoue quand une copie diffère de sa source.

Pour rendre les bannières d'une version : `python tools/gen_poster.py release 0.8`, et la même avec `--xmas` pour la
version d'hiver. Sans numéro, le script prend la version de l'addon dans `version.json` ; `--no-early-access` retire
cette pastille. Pour
chaque taille, le script prend une capture d'Edge sans fenêtre par calque, sur fond transparent (le fragment d'URL
`#wide,ver` montre seul le contour du numéro au format large), les empile dans le PNG et écrit les mêmes calques dans le
PSD. Copiez ici `build/poster/eem-<X.Y>*-<taille>.png` et `.psd`. Regardez chaque image avant de la garder : une police
absente est remplacée par une police du système sans un mot.

Les photos de fond du site (`site/img/bg/`) et les captures d'écran (`site/img/shots/`, `docs/img/`) sont du
contenu, pas des fichiers de l'identité : elles restent là où le site et la documentation les utilisent.
