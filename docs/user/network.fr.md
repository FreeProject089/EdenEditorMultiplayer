# Pare-feu, adresses et serveurs

<!-- ui-extra: Autoriser l'accès | Modifier les paramètres | Autoriser une autre application... | Parcourir... | Types de réseaux... | Privé | Public | Ajouter | OK -->

La plupart des échecs viennent du pare-feu Windows ou d'une mauvaise adresse. Testez d'abord l'adresse.

<a id="test-an-address"></a>

## Comment tester une adresse ?

Sur le PC qui n'arrive pas à se connecter, ouvrez dans un navigateur l'adresse web finissant par `/v1/health` :

| Adresse de l'invitation | À ouvrir dans le navigateur |
|---|---|
| `ws://192.168.1.20:8090` | `http://192.168.1.20:8090/v1/health` |
| `wss://words.trycloudflare.com` | `https://words.trycloudflare.com/v1/health` |

Un texte commençant par `{"ok":true` : le réseau va bien, vérifiez l'invitation ou le mot de passe. Rien ne charge : pare-feu, redirection ou fournisseur bloque. **Test de l’adresse** dans l'appli fait le même test.

<a id="ws-or-wss"></a>

## ws:// ou wss:// ?

- `ws://` vient de ce PC, du réseau local, d'un VPN ou d'une redirection, et porte toujours un port, comme `:8090`.
- `wss://` vient du tunnel ou d'un serveur derrière un proxy TLS, et n'a pas de port.

`localhost` et `127.0.0.1` ne marchent que sur le PC de l'hôte.

<a id="windows-firewall"></a>

## Windows demande d'autoriser le serveur. Que cliquer ?

**Autoriser l'accès**. Elle se cache souvent derrière le jeu : Alt+Tab. EEM n'ajoute aucune règle de pare-feu. Le tunnel n'en a pas besoin.

<a id="i-closed-the-firewall-prompt-how-do-i-allow-the-server"></a>

## J'ai fermé la fenêtre du pare-feu. Comment autoriser le serveur ?

Windows ne redemande jamais : seul votre PC peut se connecter.

1. Fermez Arma et l'appli EEM.
2. Touche Windows, tapez `wf.msc`, Entrée. Dans Règles de trafic entrant, supprimez les règles bloquées nommées eem-server ou EEM.
3. Ouvrez « Autoriser une application via le Pare-feu Windows » depuis le menu Démarrer.
4. Cliquez **Modifier les paramètres**, puis **Autoriser une autre application...** et **Parcourir...**.
5. Choisissez `eem-server.exe`, à côté de `EEM.exe` ou dans son dossier `bin`.
6. Cliquez **Types de réseaux...**, cochez **Privé**, puis **Ajouter** et **OK**.

Sur la page **Serveur** de l'appli, **Vérifier la connexion** contrôle la règle et **Ouvrir les réglages du pare-feu** ouvre la page Windows.

## Toujours bloqué ?

- Avec un compte Windows standard, un administrateur doit l'autoriser.
- Windows dit que votre réseau est public : passez-le en privé, ou cochez **Public** à l'étape 6.
- Un antivirus avec son propre pare-feu : autorisez `eem-server.exe` dans l'antivirus.

## Pourquoi mon port n'est pas 8090 ?

Un autre programme tenait 8090, le serveur a pris le suivant libre, jusqu'à 8100. L'invitation porte le vrai port : redirigez celui-là.

<a id="dedicated-or-linux-server"></a>
<a id="how-do-i-run-a-server-that-stays-on"></a>

## Comment faire tourner un serveur toujours allumé ?

Lancez `eem-server` sur un PC ou un VPS toujours allumé, Windows ou Linux, rien d'autre à installer.

- Linux : `./install.sh --user` dans le dossier `linux` de la version, puis `eem-server`, sans sudo.
- Docker : un jeton dans `docker/.env` (copiez `docker/.env.example`), puis `docker compose -f docker/docker-compose.yml up -d --build` dans le dossier de version.
- Ouvert au réseau, il refuse de démarrer sans jeton admin dans `EEM_ADMIN_TOKEN`.
- Pour internet, placez-le derrière un proxy inverse TLS et partagez une adresse `wss://`.

## Comment gérer les sessions depuis un navigateur ?

Ouvrez la console web : **Console web** sur la page d'aide dans Eden, ou **Ouvrir la console d’administration** sur la page **Serveur** de l'appli.

1. Connectez-vous avec le **Jeton admin**, ou avec un **Code de session** pour regarder une session en lecture.
2. Ouvrez une session : **Membres**, **Versions**, **Branches**, **Activité**, **Fichiers** et **Réglages**, où sont les verrous stricts.

Avec le jeton admin, vous avez en plus :

- dans la **Vue d'ensemble**, la **Santé** du serveur (connexions, refus) et le **Dossier de données** face au **Plafond de données** ;
- la **Corbeille** : une session fermée, ou l'ancien contenu d'une session remplacée par un import, y attend 7 jours. **Restaurer** la fait revenir avec tout son historique ;
- sous les **Membres** d'une session, **Tenus dehors** : qui a été retiré, jusqu'à quand et par qui. **Laisser revenir** lève la mise à l'écart plus tôt, et donne le nouveau code à lui envoyer. **Personnes** le montre aussi, pour toutes les sessions ;
- dans **Réglages**, les limites du serveur (mot de passe exigé, sessions, membres par session, plafond de données), changées tout de suite sans redémarrage, **Réinitialiser** pour revenir aux valeurs de démarrage, et **Nouvelle clé admin** ;
- **Personnes** : tous ceux que le serveur a vus, avec les noms utilisés, une note, et la marque **protégé** quand personne d'autre ne peut se faire passer pour la personne. La marque **pas encore protégé** prend fin à la prochaine venue de son jeu, s'il est à jour.

En terminal sur la machine du serveur : `eem status`, `eem sessions`, `eem save`, `eem help`.

## Comment laisser un ami gérer ma session ?

Donnez-lui un passe d'hôte, pas la clé admin. Dans votre session (vous devez en être l'hôte ou un admin), demandez un
passe de console dans le jeu ou l'appli : vous recevez un lien. Envoyez-le à votre ami. Il ouvre la console web sur
votre session seulement : il peut changer les rôles, retirer quelqu'un et le laisser revenir, renommer la session,
changer sa visibilité, son mot de passe et ses mods requis, et voir ses versions. Rien d'autre sur le serveur.

Le passe prend fin tout seul au bout de 12 heures, quand la session ferme, quand vous partez, ou dès que votre rôle
change (y compris en passant l'hôte à quelqu'un d'autre). Il ne revient pas si vous retrouvez le rôle : demandez-en un
nouveau. En demander un nouveau arrête l'ancien. Si le navigateur était déjà connecté à la console avec une clé, il
demande avant de passer au passe, et la clé reste enregistrée.

## Comment donner un compte admin à quelqu'un ?

Sur la console web du serveur, connecté avec la clé admin, ouvrez **Comptes**, puis **Nouveau compte**. Donnez un nom
et un rôle :

- **Modérateur** : les membres et les noms de tout le serveur, comme un admin de session dans le jeu. Ni données de
  mission, ni réglages du serveur.
- **Admin** : tout sauf les comptes, une nouvelle clé admin et la réinitialisation des réglages.

Vous recevez un lien d'invitation, montré une fois et valable 48 heures : envoyez-le à cette personne seulement. Quand
elle l'ouvre, la console la connecte et lui montre sa propre clé, une fois ; elle la garde. **Désactiver**, **Nouvelle invitation** et **Supprimer**
arrêtent sa clé aussitôt. **Audit**, sur la même page, montre ce que chacun a fait.

## Qui peut faire quoi dans la console ?

| | Passe d'hôte | Modérateur | Admin | Clé admin (propriétaire) |
|---|---|---|---|---|
| Retirer, bannir et laisser revenir des membres | une session, comme dans le jeu | oui, sauf l'hôte et les admins de session ; ne laisse revenir que ceux qu'il a retirés | oui, l'hôte aussi | oui, l'hôte aussi |
| Changer les rôles | une session, comme dans le jeu | jusqu'à éditeur | oui | oui |
| Nom, visibilité, mot de passe, mods requis | une session | oui | oui | oui |
| Scripts permis, code partagé, verrous stricts, taille | non | non | oui | oui |
| Voir les membres et la liste des versions | une session | oui | oui | oui |
| Voir toutes les sessions, l'historique, l'activité | non | oui | oui | oui |
| Notes sur les personnes | la sienne, pour sa session | oui | oui | oui |
| Export, versions enregistrées ou restaurées, branches, import, fermeture, corbeille | non | non | oui | oui |
| Limites du serveur | non | les voir | les changer | et les réinitialiser |
| Comptes et nouvelle clé admin | non | non | non | oui |

Dans le jeu, l'hôte et les admins de la session la renomment depuis le panneau EEM, comme avant. Un code d'accès ouvre
toujours sa session en lecture, comme avant. En détail :
[Le serveur](../dev/server.fr.md#who-can-do-what).

## Puis-je empêcher le serveur de remplir le disque ?

Oui, avec un plafond de données, coupé par défaut : `maxDataMb` dans le fichier de réglages, `--max-data-mb` ou `EEM_MAX_DATA_MB`. Quand les sessions prennent cette place, les nouvelles sessions et les nouvelles modifications sont refusées ; celles déjà ouvertes se rejoignent, se lisent et s'exportent toujours, et faire de la place (fermer une session) lève le refus. La corbeille ne compte pas ; elle se vide seule au bout de 7 jours.

En détail : [Le serveur](../dev/server.fr.md).
