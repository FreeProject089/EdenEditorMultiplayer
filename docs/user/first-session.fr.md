# Votre première session

<!-- ui-extra: Autoriser l'accès | OK -->

L'hôte appuie sur **Lancer la session** et envoie l'invitation ; l'ami la colle. Les deux ont besoin d'EEM : voir [Installation](install.fr.md).

<a id="where-is-the-eem-panel"></a>

## Où est le panneau EEM ?

Au bord de la vue Eden. Ctrl+Maj+E l'affiche ou le masque. Le mot en haut dit où vous en êtes, la ligne dessous quoi faire ensuite. Visite : [Le panneau Eden](panel.fr.md).

<a id="how-do-i-host"></a>

## Comment héberger ?

1. Ouvrez votre mission dans Eden, ou commencez-en une.
2. Dans l'onglet **Session**, ouvrez **Héberger une session**.
3. Gardez **Ce PC (réseau local)** pour un premier essai sur un même réseau.
4. Choisissez **Publique** ou **Privée**. Une session privée n'est vue que des personnes que vous invitez.
5. Appuyez sur **Lancer la session**. L'invitation est copiée.
6. Collez l'invitation à votre ami. **Copier l'invitation** la recopie.

La première fois, Windows demande de laisser le serveur accéder au réseau. La fenêtre se cache derrière le jeu : Alt+Tab, cliquez **Autoriser l'accès**. Raté ? Voir [Pare-feu](network.fr.md#windows-firewall).

![Après Lancer la session : le panneau est en session, l'invitation est copiée](../images/dock-invite-fr.png)

## Comment mon ami rejoint-il ?

1. Ouvrez Eden sur le même terrain que l'hôte.
2. Dans l'onglet **Session**, ouvrez **Rejoindre une session**.
3. Appuyez sur **Coller une invitation…**, collez la ligne, appuyez sur **OK**.

La mission de la session remplace sa scène. EEM garde d'abord une [copie de sécurité](versions.fr.md#safety-copies). La fois suivante, **Rejoindre la dernière session** suffit.

## Qu'est-ce qui se synchronise ?

Objets, unités, groupes, véhicules et équipages, déclencheurs, points de passage, modules, marqueurs, l'environnement et les attributs de mission, en une fraction de seconde. Les fichiers du dossier de mission suivent une fois la mission enregistrée. Champs init et scripts ne passent que si l'hôte autorise la [synchro du code](mission-files.fr.md#code-sync).

## Comment montrer quelque chose à mon ami ?

Dans l'onglet **Membres**, sélectionnez-le, puis **Aller vers**, **Ping ici** ou **Suivre**.

## On a attrapé le même char. Qui gagne ?

Le dernier changement reçu par le serveur. L'autre voit « Bob a remplacé votre modification de tank_1 ». Rien ne se verrouille ; remettez-le si vous n'êtes pas d'accord.

## J'ai ouvert une autre mission par erreur

L'onglet **Session** demande. **Garder celle de la session** revient en arrière. **Prendre cette mission pour tous** remplace la mission de la session (hôte ou admin).

## Mon ami est sur un autre réseau

Une invitation **Ce PC (réseau local)** ne marche que sur votre réseau. Utilisez le tunnel : voir [Héberger](hosting.fr.md).

## Ça ne marche pas

| Vous voyez | Faites ceci |
|---|---|
| « Extension EEM non chargée » | Coupez BattlEye, relancez Arma |
| « Serveur injoignable » en rejoignant | Voir [Dépannage](troubleshooting.fr.md#server-unreachable-or-did-not-answer) |
| « Non synchronisé : la session est sur … » | Appuyez sur **Changer de terrain** |
| Des objets manquent chez une personne | Il lui manque un mod : voir [Mods](mods.fr.md) |

En détail : [Architecture](../dev/architecture.fr.md).
