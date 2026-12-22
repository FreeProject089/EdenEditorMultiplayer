# Héberger et rejoindre

<!-- ui-extra: OK -->

**Lancer la session** dans Eden suffit pour vos amis sur votre réseau. Pour les autres, ajoutez le tunnel internet.

## Quelle formule me faut-il ?

| Je veux... | Utiliser | Il faut |
|---|---|---|
| Éditer avec des amis sur mon réseau | **Ce PC (réseau local)** | Rien |
| Éditer ce soir avec des amis ailleurs | **Ce PC + tunnel internet** | Rien sur la box |
| Éditer sur un VPN commun | **Ce PC (réseau local)**, avec l'adresse VPN | Tailscale, ZeroTier ou Radmin VPN sur chaque PC |
| Garder la session quand je pars | **Un autre serveur** | Un PC ou un VPS toujours allumé, Windows, Linux ou Docker : [lancer un serveur](network.fr.md#how-do-i-run-a-server-that-stays-on) |

## Comment héberger depuis ce PC ?

1. Ouvrez votre mission dans Eden. Elle devient la mission de la session.
2. Dans l'onglet **Session**, ouvrez **Héberger une session** et choisissez une formule.
3. Choisissez **Publique** (listée sur ce serveur) ou **Privée** (seulement les personnes qui ont votre invitation, et les admins du serveur). EEM retient ce choix.
4. Appuyez sur **Lancer la session**. L'invitation est copiée.
5. Collez-la à vos amis.

Pendant la session, la carte **Inviter** dit de quel type elle est, et l'hôte peut la changer avec **La rendre privée** ou **La rendre publique**. La carte **Adresses et code** copie une chose à la fois : le code, **Même PC**, **Réseau local**, **Internet** ou **IP:port**.

Dans l'appli EEM : **Jouer**, **Héberger**, choisissez le **Réseau**, puis **Héberger et lancer Arma**.

Jusqu'à 8 membres. Fermer Arma termine la session ; chacun garde la mission sur son PC.

## Comment mes amis rejoignent-ils ?

1. Ouvrez Eden sur le terrain de la session.
2. Dans l'onglet **Session**, ouvrez **Rejoindre une session**.
3. Appuyez sur **Coller une invitation…**, collez la ligne, puis **OK**.

Dans l'appli : **Jouer**, **Rejoindre**, collez dans **Invitation**, puis **Rejoindre et lancer Arma**.

Un joueur sur un autre terrain est refusé, avec le nom du terrain et son mod s'il vient d'un mod.

<a id="my-friends-are-on-another-network-which-fix"></a>

## Mes amis sont sur un autre réseau. Quelle solution ?

| Solution | Comment | Marche sur Starlink ou 4G |
|---|---|---|
| Tunnel internet | **Ce PC + tunnel internet** dans Eden, ou **Local + internet** dans l'appli | Oui |
| VPN | Tout le monde rejoint un même réseau VPN ; partagez l'adresse VPN de l'hôte | Oui |
| Redirection de port | Redirigez le port TCP du serveur vers ce PC. Dans l'appli, remplissez **Adresse publique de ce PC**, puis **Port ouvert** | Non |

Starlink, la plupart des box 4G et 5G et beaucoup de résidences étudiantes ne peuvent pas ouvrir de port.

## Comment marche le tunnel ?

C'est le tunnel rapide gratuit de Cloudflare : une adresse `wss://` qui marche partout et change à chaque démarrage. Envoyez une invitation neuve chaque soir.

L'appli télécharge et vérifie `cloudflared` la première fois ; le panneau Eden ne le peut pas. Si le panneau dit que le tunnel n'est pas installé, hébergez une fois depuis l'appli avec **Local + internet**.

## Comment utiliser un serveur partagé ?

- Dans Eden : **Héberger une session**, **Un autre serveur**, **Adresse du serveur…**, puis **Lancer la session**.
- Dans l'appli : **Réglages**, **Réseau**, **Serveur partagé**, puis choisissez **Serveur partagé** comme **Réseau** dans **Jouer**.

Collez l'adresse comme vous l'avez : `wss://nom`, `https://nom/` et `https://nom/v1/health` sont le même serveur. Dans Eden vous la tapez une seule fois : la carte du serveur, la liste publique, rejoindre et héberger utilisent tous le serveur où vous êtes connecté, et choisir une adresse s'y connecte.

<a id="password"></a>

## Ma session doit-elle avoir un mot de passe ?

Oui, dès que le serveur est joignable depuis internet. Le code de session circule ; ce n'est pas un mot de passe.

| Session | Qui la trouve | Init et code |
|---|---|---|
| Publique (par défaut) | Tout le serveur, dans la liste | Désactivé par défaut |
| Privée (**Privée** dans la carte Héberger, ou `host <titre> private`) | Seulement qui a l'invitation, et les admins du serveur | Activé par défaut |

L'invitation d'une session privée contient son code : un membre entré avec peut la transmettre. Retirer quelqu'un change le code : son ancienne invitation ne marche plus, il reste dehors 24 heures, et ceux qui restent dans la session reçoivent le nouveau code ([onglet Membres](panel.fr.md#people-tab)).

Le code d'un membre s'exécute sur chaque PC : voir [Synchro du code](mission-files.fr.md#code-sync).

En détail : [Le serveur](../dev/server.fr.md).
