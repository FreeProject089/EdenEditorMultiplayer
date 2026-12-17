# Politique de confidentialite d'EEM

> **MODELE, PAS UN AVIS JURIDIQUE.** Ecrit par les developpeurs, non relu par un juriste. Il
> decrit ce que fait le logiciel. Si vous hebergez un serveur pour d'autres personnes, vous
> avez peut-etre des obligations propres (par exemple le RGPD) et devez faire relire ce
> texte. Version 0.3.0, mis a jour le 2026-12-10. La version anglaise (`PRIVACY.md`) fait
> foi en cas de doute.

## 1. En bref

- **Aucune telemetrie. Aucune analyse d'usage. Aucune publicite. Aucun compte chez les developpeurs.** EEM n'envoie jamais rien aux developpeurs.
- EEM ne parle qu'au **serveur que vous choisissez** (l'adresse d'un operateur) et, sur votre PC, a sa propre page de lanceur (`127.0.0.1`).
- Ce que les autres membres et l'hote voient est liste a la section 3.
- Tout ce qu'EEM garde sur votre PC est liste a la section 4, avec la facon de l'effacer.

## 2. Qui est responsable

Il n'y a pas de service EEM central. Deux parties traitent des donnees :

1. **Vous**, sur votre PC (le lanceur, le mod, les fichiers locaux).
2. **L'operateur du serveur** de chaque serveur auquel vous vous connectez. Il fait tourner le serveur sur sa machine et est responsable de ce qui y est stocke. Les developpeurs d'EEM n'ont **aucun acces** aux serveurs, sessions ou journaux.

## 3. Ce qui est envoye quand vous rejoignez une session

Au serveur auquel vous vous connectez (HTTP/WebSocket, non chiffre sauf si l'operateur met
du TLS ou un tunnel devant) :

| Donnee | Pourquoi | Qui peut la voir |
|---|---|---|
| Nom affiche et couleur | savoir qui est qui | tous les membres de la session, l'operateur |
| Votre **adresse IP** (vue par la connexion reseau, pas envoyee comme champ) | toute connexion la revele | l'operateur du serveur et quiconque lit ses journaux ; l'hote voit les membres via les outils de l'operateur |
| Modifications faites dans Eden (objets, positions, attributs, attributs de mission, scripts des champs d'init) | le but d'EEM | tous les membres, l'operateur, et gardees dans l'historique de session |
| Presence : position et vue de la camera, selection, deplacement en cours | « fantomes » des autres editeurs | tous les membres (relayees, non stockees) |
| Nom de session, verification du mot de passe, code d'invitation | controle d'acces | operateur ; nom visible des membres |
| Nom de carte, nom de mission, liste des mods (pour les verifications de compatibilite) | coherence | membres, operateur |

Les operateurs et hotes peuvent donc **voir les noms et les adresses IP des membres**. Ne
rejoignez pas des serveurs auxquels vous ne faites pas confiance, et utilisez un VPN ou un
tunnel si vous ne voulez pas exposer votre IP. Le serveur garde les sessions et leur
historique dans son dossier de donnees (et peut ecrire un journal) ; la duree est le choix
de l'operateur. Demandez-lui d'effacer vos donnees.

## 4. Ce qui est stocke sur votre PC

| Ou | Quoi | Comment l'effacer |
|---|---|---|
| `%LOCALAPPDATA%\EEM\admin.token` | le jeton admin fabrique pour **vous** (si vous avez lance un serveur). **Un secret : ne le partagez pas.** | supprimez le fichier ; un nouveau est cree au prochain demarrage |
| `%LOCALAPPDATA%\EEM\.env` | reglages facultatifs ecrits par vous | supprimez le fichier |
| `%LOCALAPPDATA%\EEM\intents\<profil>.json` | ce que le lanceur a demande a Arma (role, adresse du serveur) | supprimez le dossier |
| `%LOCALAPPDATA%\EEM\app-profile\` | le profil de navigateur de la fenetre d'application (Edge ou Chrome en mode app) | supprimez le dossier |
| `%LOCALAPPDATA%\EEM\` (reglages, journaux, donnees `lan-server\`) | reglages du lanceur, journaux, donnees d'une session que vous hebergez | supprimez le dossier |
| `<Arma 3>\@EEM` | le mod | le desinstallateur, ou supprimez le dossier |
| Journaux `.rpt` d'Arma | EEM y ecrit des lignes `[EEM]` (adresse du serveur et nom possibles) | supprimez a volonte |

EEM ne lit ni votre identifiant Steam, ni vos mots de passe enregistres, ni vos fichiers
personnels. Il lit la liste de mods d'Arma (fichiers du Workshop / export du lanceur Arma),
en local, pour vous aider a gerer vos mods.

## 5. Connexions reseau d'EEM

- Le serveur EEM choisi (TCP 8090 par defaut).
- `127.0.0.1:8181`, la page du lanceur sur votre PC, jamais exposee.
- Si vous le choisissez (Parametres > Reseau > Demarrer le tunnel) : un tunnel rapide Cloudflare via `cloudflared`, qui expose votre serveur sur internet. Le trafic vers votre serveur passe alors par Cloudflare, un service tiers avec sa propre politique ; l'adresse change a chaque demarrage. Il ne fait que des connexions sortantes.
- `github.com` (et les hotes GitHub vers lesquels il redirige), uniquement quand vous cliquez sur *Telecharger cloudflared* dans le lanceur, ou le cochez dans l'installateur : la version officielle est telechargee et verifiee contre un SHA-256 fige dans EEM. Rien n'est telecharge avant votre demande, et le lanceur vous indique d'abord la source et la taille.
- `api.github.com`, uniquement quand vous cliquez sur *Rechercher une mise a jour* dans l'appli EEM (Aide > Mises a jour) : une requete pour la derniere version d'EEM. Elle n'envoie rien d'autre que la requete elle-meme, ni compte ni information sur votre PC ; GitHub voit votre adresse IP, comme pour toute connexion. Si vous cliquez ensuite pour mettre a jour le mod, le zip est telecharge depuis `github.com` (et les hotes GitHub vers lesquels il redirige) et verifie contre son SHA-256 avant de remplacer quoi que ce soit. EEM ne cherche jamais de mise a jour tout seul.

## 6. Enfants

EEM ne s'adresse pas aux enfants et ne collecte rien pour les developpeurs.

## 7. Vos droits

Les developpeurs ne detenant aucune donnee, les demandes (acces, effacement) vont a
**l'operateur du serveur**. Pour les donnees sur votre PC, vous pouvez les effacer vous-meme
(section 4).

## 8. Evolution

Une nouvelle version d'EEM peut modifier cette politique ; l'installateur affiche celle
livree avec la version.
