# Dépannage

Trouvez le symptôme, vérifiez la cause, appliquez la solution. Si rien ici ne règle le problème, rassemblez les
journaux ([Rassembler les journaux](#rassembler-les-journaux)) et demandez sur le
[Discord](https://discord.gg/9nv24TgwMu).

<a id="extension-eem-non-chargee"></a>

## Le panneau EEM affiche « Extension EEM non chargée »

**Cause.** Arma n'a pas chargé `EEM_x64.dll`. C'est presque toujours BattlEye : il bloque l'extension EEM. Le
journal d'Arma (RPT) contient alors `Call extension 'EEM' could not be loaded`.

**Solution.**

1. Fermez Arma.
2. Dans le Launcher Arma 3, désactivez BattlEye, puis appuyez sur **Jouer**. Ou lancez Arma depuis l'app EEM, qui le démarre sans BattlEye.
3. Si ça échoue encore, vérifiez que `EEM_x64.dll` est bien dans le dossier `@EEM` (pour une installation Workshop, faites vérifier les fichiers par Steam). Un ancien `EEM_x64.dll` à la racine du dossier d'Arma peut être chargé à la place de celui du mod : supprimez-le.

Eden n'a pas besoin de BattlEye.

<a id="serveur-injoignable"></a>

## « Serveur injoignable » ou « Le serveur ... n'a pas répondu »

**Cause.** Votre jeu ne joint pas le serveur EEM à l'adresse qu'il utilise.

**Solution.**

- **Vous hébergez sur ce PC :** appuyez de nouveau sur **Héberger** ; cela démarre le serveur de ce PC. Vérifiez l'adresse dans **Réglages** > **Serveur...** : laissez-la vide pour ce PC.
- **Vous rejoignez quelqu'un :** le serveur de l'hôte doit tourner et être joignable depuis votre réseau. Sur le même réseau, l'hôte doit avoir autorisé le serveur EEM dans le pare-feu Windows (section suivante). Sur un autre réseau, l'hôte a besoin d'un tunnel, d'une redirection de port ou d'un VPN : voir [Héberger](HOSTING.fr.md).
- **Un serveur partagé :** vérifiez l'adresse avec la personne qui le gère. Une adresse `wss://` demande que le proxy tourne.

<a id="pare-feu"></a>

## Des amis du même réseau ne peuvent pas rejoindre (pare-feu)

**Cause.** Le pare-feu Windows bloque le serveur EEM. EEM n'ajoute jamais de règle de pare-feu lui-même.

**Solution.**

- La première fois que le serveur EEM tourne, Windows demande s'il faut l'autoriser. La fenêtre peut se cacher derrière le jeu. Cliquez sur **Autoriser l'accès**.
- Un clic sur **Annuler** crée une règle de blocage, et Windows ne redemande plus. Ouvrez Sécurité Windows > Pare-feu > **Autoriser une application via le pare-feu**, cliquez sur **Modifier les paramètres**, trouvez le serveur EEM, cochez **Privé**, puis **OK**.
- Sur un compte Windows standard, autoriser l'accès demande le mot de passe d'un administrateur.
- Si votre réseau est en profil **Public**, passez-le en **Privé** dans les paramètres réseau de Windows, ou cochez **Public** pour le serveur EEM.
- Le pare-feu d'un antivirus tiers n'affiche rien : autorisez le programme dans cet antivirus.

Un tunnel cloudflared n'a besoin d'aucune autorisation du pare-feu : il ne fait que se connecter vers l'extérieur.

<a id="non-synchronise"></a>

## « Non synchronisé : la session est sur ... »

**Cause.** Votre Eden est ouvert sur un autre terrain que celui de la session.

**Solution.** Appuyez sur **Changer carte** : Eden se ferme et se rouvre sur le terrain de la session.
**Rester ici** garde votre travail en cours : vous voyez les membres de la session, mais rien n'est envoyé ni
appliqué. Si le terrain n'est pas installé, procurez-le-vous (pour un terrain du Workshop, abonnez-vous) et
rejoignez de nouveau.

## Des objets manquent chez une personne

**Cause.** Il manque à cette personne un mod utilisé par la mission. EEM met ces objets de côté au lieu de créer
des objets cassés.

**Solution.** Chargez les mêmes mods que l'hôte (menu EEM > **Fichiers de mission** > **Obtenir les mods
manquants** ouvre leurs pages Workshop), puis rejoignez de nouveau. Les DLC officiels de Bohemia ne sont jamais
exigés. Les Creator DLC comptent comme des mods.

<a id="le-joueur-est-refuse"></a>

## Le joueur est refusé

| Message ou code | Cause | Solution |
|---|---|---|
| `wrong-password`, `password-required` | La session a un mot de passe | Demandez-le à l'hôte |
| `bad-code` | Le code est faux ou la session n'existe plus | Demandez une nouvelle invitation à l'hôte |
| `session-full` | La session a atteint son nombre maximal de membres | L'hôte l'augmente, ou quelqu'un part |
| `world-mismatch` | Autre terrain | Ouvrez Eden sur le terrain de la session |
| `missing-mods` | La session exige des mods que vous n'avez pas chargés | Chargez-les, puis rejoignez de nouveau |
| `version-mismatch`, `incompatible-eem` | Le mod et le serveur n'ont pas des versions compatibles | Mettez à jour le mod (Steam met à jour les objets du Workshop au redémarrage d'Arma) ou le serveur |
| `clientid-in-use`, `resume-token-required` | Ce jeu est déjà dans la session, ou a perdu son jeton de reconnexion | Attendez quelques secondes et utilisez **Rejoindre** ; quittez d'abord l'autre jeu |

## Les modifications n'arrivent pas chez les autres

1. Regardez la ligne d'état : elle doit indiquer **EN SESSION** et « synchronisé ». « synchro (N) » signifie que des modifications sont encore en cours d'application.
2. Menu EEM > **Édition** > **Vérifier la synchro** compare votre mission avec le serveur.
3. Menu EEM > **Édition** > **Resynchroniser depuis le serveur** répare ce qui diffère. EEM répare aussi seul une différence détectée.
4. Si seuls les scripts ou les champs init n'arrivent pas, la synchro du code est désactivée pour cette session. L'hôte l'active avec `codesync on` dans la ligne de commande du panneau.

<a id="apres-un-apercu"></a>

## Après Jouer (aperçu), la session a disparu

Eden remplace la mission pendant un aperçu. De retour dans Eden, EEM rejoint la session tout seul. Si le panneau
indique toujours que vous êtes hors session, appuyez sur **Rejoindre** : vous revenez dans votre dernière session,
sans mot de passe tant que ce jeu garde son jeton de reconnexion. Menu EEM > **Session** > **Rejoindre la
dernière session** fait la même chose.

<a id="la-session-ne-demarre-pas"></a>

## L'app a ouvert Eden mais la session ne démarre pas

- Si le jeu n'envoie pas la demande, EEM l'envoie tout seul environ 15 secondes après l'ouverture d'Eden.
- Si Eden s'est ouvert sur le mauvais terrain avec du travail dans la scène, EEM ne le rouvre pas. Enregistrez votre travail, puis ouvrez vous-même un scénario vide sur le terrain de la session. Rien n'est supprimé.
- Si la fenêtre du jeu charge sans avancer, cliquez dedans : Arma se fige pendant le chargement quand il n'a pas le focus.
- Un refus (mot de passe, session pleine ou fermée) affiche son message dans Eden.

## Les fichiers de mission ne se synchronisent pas

- Enregistrez d'abord la mission (**Sauver mission**). Les fichiers ne se synchronisent qu'à partir d'un dossier de mission enregistré.
- `mission.sqm` lui-même n'est jamais synchronisé comme fichier ; son contenu se synchronise en direct.
- Les scripts (`.sqf`, `.ext`, `.hpp` et autres fichiers de code) demandent que la synchro du code soit active pour la session.
- Vous avez peut-être coupé la synchro des fichiers : menu EEM > **Fichiers de mission** > **Synchro des fichiers oui / non**.

## Un attribut de mission ne tient pas

Une mission jamais enregistrée peut ne pas garder les attributs de mission personnalisés. Enregistrez la mission,
puis réglez de nouveau l'attribut.

## L'interface EEM n'est pas dans la bonne langue

Par défaut, l'interface EEM suit la langue du jeu. Pour la changer : le bouton de langue de l'onglet
**Réglages**, menu EEM > **Affichage** > **Langue**, ou `lang en`, `lang fr`, `lang auto` dans la ligne de
commande du panneau. Voir [Langue](GUIDE.fr.md#langue).

## L'app ne liste pas tous mes mods

L'app lit les dossiers `@` du jeu, `!Workshop`, le contenu Workshop de toutes les bibliothèques Steam, et les mods
connus du Launcher Arma 3. Un mod manque quand il n'a pas de dossier `addons`, ou quand sa bibliothèque Steam
n'est pas listée dans `steamapps\libraryfolders.vdf`.

## Windows SmartScreen ou un antivirus signale EEM

L'app EEM, les installeurs et `EEM_x64.dll` ne sont pas signés. SmartScreen affiche « Windows a protégé votre
ordinateur » : cliquez sur **Informations complémentaires**, puis **Exécuter quand même**. Téléchargez uniquement
depuis le Steam Workshop ou la page des versions GitHub.

<a id="deux-arma-sur-le-meme-pc"></a>

## Deux Arma sur le même PC

Une seconde instance d'Arma sur le même PC n'est pas fiable : elle peut s'arrêter pendant le chargement ou
s'afficher sans interface. Testez avec deux PC.

## Rassembler les journaux

Un clic crée un zip avec les journaux d'Arma, ceux d'EEM et vos versions. Les mots de passe, les jetons et votre
nom d'utilisateur Windows sont masqués.

| Où | Comment |
|---|---|
| Eden | Panneau > **Réglages** > **Signaler**, ou menu EEM > **Aide** > **Signaler un problème...**. **Signaler un problème avec les dumps...** ajoute les dumps de plantage des dernières 24 heures, qui ne peuvent pas être masqués. |
| App EEM | **Journaux** > **Signaler un probleme** > **Collecter les journaux**, puis **Ouvrir le dossier** ou **Copier le chemin** |

Le zip est placé dans `%LOCALAPPDATA%\EEM\reports\`. Envoyez-le sur le Discord ou joignez-le à un ticket GitHub.

Après un plantage, Eden propose de rassembler les journaux à sa prochaine ouverture, et l'app affiche la même
proposition sur sa page **Journaux**.

<a id="ou-sont-les-journaux"></a>

## Où sont les journaux

| Journal | Emplacement |
|---|---|
| Arma (RPT) | `%LOCALAPPDATA%\Arma 3\*.rpt`, le plus récent. Les lignes d'EEM commencent par `[EEM]`. |
| Trafic de l'extension EEM | `%TEMP%\EEM_traffic.log` |
| Autres fichiers d'EEM | `%LOCALAPPDATA%\EEM\` |
| App EEM et serveur | la page **Journaux** de l'app |
| Rapports | `%LOCALAPPDATA%\EEM\reports\` |
