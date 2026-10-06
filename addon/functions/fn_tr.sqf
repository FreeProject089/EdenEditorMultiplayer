// GENERATED FILE - do not edit.
// Source: i18n/strings.json   Regenerate: node tools/gen_i18n.cjs
//
// One map for every language, keyed "<lang>.<key>". The lookup order is
// active language -> English -> the key itself, so a missing translation is
// visible in the UI instead of silently blank.
//
// Usage:
//     private _s = ["tab.join"] call EEM_fnc_tr;
//     private _s = ["msg.joining", _code] call EEM_fnc_tr;
//
// A trailing key argument forces a language, which is what the tests use:
//     ["tab.join", "", "", "", "", "", "", "", "", "", "fr"] call EEM_fnc_tr;

private _a = _this;
if (count _a == 0) exitWith { "" };
private _key = _a param [0, ""];
if !(_key isEqualType "") then { _key = "" };
if (_key == "") exitWith { "" };

private _lang = _a param [10, ""];
if !(_lang isEqualType "") then { _lang = "" };
if (_lang == "") then { _lang = missionNamespace getVariable ["EEM_lang", "en"]; };
if !(_lang isEqualType "") then { _lang = "en" };

// The map is built ONCE and cached.
//
// createHashMapFromArray sat inside the function, so every single lookup
// re-inserted all 200 entries. fn_menuLocalize calls this 46 times, so opening
// the dialog performed 9200 hash insertions, and fn_menuShowYou and
// fn_colorPick each add more. That is invisible in a log and obvious in a
// profile, and it is the difference between a menu that opens and one that
// makes the frame counter skip.
private _t = missionNamespace getVariable ["EEM_trTable", nil];
if (isNil "_t") then {
    _t = createHashMapFromArray [
        ["en.action.close", "Close"],
        ["en.msg.alreadyConnected", "already connected"],
        ["en.msg.connecting", "connecting..."],
        ["en.msg.disconnected", "disconnected (local editing continues offline)"],
        ["en.msg.nothingToUndo", "nothing of mine to undo"],
        ["en.msg.nothingToRedo", "nothing to redo"],
        ["en.msg.cannotInvert", "cannot invert my last op (unsupported type) - kept"],
        ["en.msg.undoSubmitted", "undo submitted (my last change)"],
        ["en.msg.redoSubmitted", "redo submitted"],
        ["en.msg.desync", "DESYNC detected vs server - open EEM menu to restore a snapshot"],
        ["en.msg.snapshotSaved", "snapshot saved rev %1 (%2)"],
        ["en.msg.snapshotsKnown", "%1 snapshots known (see RPT)"],
        ["en.msg.sessionCreated", "session created: %1"],
        ["en.msg.branchSwitched", "branch -> %1"],
        ["en.msg.merged", "merged %1 (%2 op(s)%3)"],
        ["en.msg.mergeRefused", "merge REFUSED - %1 conflict(s); main untouched"],
        ["en.msg.reverted", "reverted to rev %1 (%2 op(s))"],
        ["en.msg.snapshotReceived", "snapshot received - restoring mission..."],
        ["en.msg.restoring", "restoring snapshot rev %1..."],
        ["en.msg.restored", "restored rev %1"],
        ["en.msg.restoreNoState", "restore: snapshot has no state"],
        ["en.msg.verifySent", "sync verification sent - watch for ok/mismatch"],
        ["en.msg.snapshotRequested", "snapshot requested"],
        ["en.msg.snapshotListRequested", "snapshot list requested (see RPT)"],
        ["en.msg.docsOpened", "documentation opened in the launcher (%1)"],
        ["en.ui.title", "Control window"],
        ["en.ui.tooltip", "Open the full web interface in a browser window"],
        ["en.msg.docsUnavailable", "launcher not reachable. Docs: docs\\%1.md in the repository"],
        ["en.msg.copied", "version info copied to the clipboard - paste it in the report"],
        ["en.msg.createNeedsName", "merge needs a branch name, and an optional strategy: ours (default), theirs, fail"],
        ["en.msg.createHowto", "from the console: [] call EEM_fnc_menuBranchMerge with (name) and (ours|theirs|fail)"],
        ["en.msg.switchNeedsName", "switch needs a branch name, otherwise it would rebuild the mission into the branch you are already on"],
        ["en.msg.switchHowtoList", "list them with [] call EEM_fnc_menuBranches, then from the console:"],
        ["en.msg.switchHowto", "[] call EEM_fnc_menuBranchSwitch with (name)"],
        ["en.msg.alreadyOnBranch", "already on %1: nothing to switch, mission left untouched"],
        ["en.msg.switchConfirm", "switch to %1 REBUILDS the mission. Press it again within 8s to confirm"],
        ["en.msg.switching", "switching to %1 (mission will be rebuilt)..."],
        ["en.msg.merging", "merging %1 (strategy %2)..."],
        ["en.msg.creatingBranch", "creating branch %1..."],
        ["en.msg.restoreConfirm", "restore REPLACES this mission with the latest server snapshot. Press it again within 8s to confirm"],
        ["en.msg.branches", "branches: %1"],
        ["en.msg.requestingBranches", "requesting branch list..."],
        ["en.tools.addon", "EEM Addon %1"],
        ["en.panel.state.online", "In session"],
        ["en.panel.state.listening", "Connected"],
        ["en.panel.state.offline", "Offline"],
        ["en.panel.err.unknownMethod", "The game does not know this action."],
        ["en.panel.sessions.noReply", "The server did not answer in 8 s. Check the address and that it is running, then press the button again to retry."],
        ["en.act.unreachable", "The server is unreachable (%1). Nothing was sent. Check that it is running and the address is right."],
        ["en.panel.msg.actMissing", "this action is not available in this build: %1"],
        ["en.panel.msg.actBadResult", "the action %1 returned nothing usable"],
        ["en.panel.msg.extBlocked", "extension not loaded - BattlEye is on or EEM_x64.dll is missing from @EEM"],
        ["en.panel.msg.extHow", "start Arma 3 without BattlEye (no -beservice, launch arma3_x64.exe) and copy EEM_x64.dll into the @EEM folder, then press Connect"],
        ["en.panel.msg.needsEden", "This needs the Eden editor: open Eden on the session's terrain, then use EEM from the Tools menu."],
        ["en.panel.msg.noCamera", "no camera position known for that person"],
        ["en.panel.msg.cameraMoved", "camera moved to %1"],
        ["en.panel.msg.notInEden", "the camera can only be moved inside the Eden editor"],
        ["en.panel.msg.needArg", "missing argument: %1"],
        ["en.panel.fb.hint", "Loading the EEM panel..."],
        ["en.panel.fb.title", "The in-game panel could not start"],
        ["en.panel.fb.body", "The control window in your browser does the same things. Open it from here."],
        ["en.panel.fb.reason", "Reason: %1"],
        ["en.panel.fb.copy", "Copy diagnostics"],
        ["en.panel.fb.noHello", "the web control never answered within 3 s"],
        ["en.panel.fb.noControl", "the web control could not be created"],
        ["en.ui.notConnected", "Not connected to an EEM server. Start the server, then try again."],
        ["en.ui.openedServer", "Server console opened in your browser."],
        ["en.ui.openedLauncher", "EEM launcher opened in your browser."],
        ["en.ui.openFailed", "Could not open the console (%1). Browse to the server address followed by /admin/ instead."],
        ["en.ui.openBusy", "The console is already opening. Wait a moment."],
        ["en.panel.msg.colorSet", "colour set to %1"],
        ["en.panel.msg.colorBad", "not a valid colour: %1"],
        ["en.panel.msg.needConnection", "not connected to a server"],
        ["en.panel.msg.joining", "joining the session..."],
        ["en.panel.msg.hosting", "creating the session..."],
        ["en.act.missing", "%1 object(s) from %2 missing"],
        ["en.act.editing", "editing"],
        ["en.act.created", "%1 created %2 object(s)"],
        ["en.act.moved", "%1 moved %2 object(s)"],
        ["en.act.edited", "%1 edited %2 object(s)"],
        ["en.act.deleted", "%1 deleted %2 object(s)"],
        ["en.act.other", "%1 changed %2 item(s)"],
        ["en.act.worldMismatch", "This session is on the terrain %1 but you have %2 open. Open a mission on %1 in Eden, then join again."],
        ["en.act.worldMismatchMods", "This session is on the terrain %1 but you have %2 open. Open a mission on %1 in Eden (content needed: %3), then join again."],
        ["en.act.offline", "not connected to an EEM server"],
        ["en.act.serverBad", "That is not a server address. Use ws://host:port (or wss://), for example ws://192.168.1.20:8090."],
        ["en.act.serverInSession", "Leave the session first: the server address cannot change while you are in one."],
        ["en.act.notInSession", "you are not in a session"],
        ["en.act.badVisibility", "visibility must be public or private"],
        ["en.act.defaultTitle", "%1's session"],
        ["en.act.needSessionOrCode", "a session id or a join code is required"],
        ["en.act.badBranchName", "a branch name is 1 to 40 characters: letters, digits, dot, dash or underscore, starting with a letter or digit"],
        ["en.act.branchFromUnsupported", "a branch can only be created from main (give a revision number to start from an earlier point)"],
        ["en.act.mergeSelf", "a branch cannot be merged into itself"],
        ["en.act.passwordTooLong", "the password is longer than 128 characters"],
        ["en.act.prefsEmpty", "give showPeers, toasts or both (true or false)"],
        ["en.act.prefsBadValue", "showPeers and toasts must be true or false"],
        ["en.act.badStrategy", "merge strategy must be fail, ours or theirs"],
        ["en.act.deleteMain", "main cannot be deleted"],
        ["en.act.deleteCurrent", "you are on branch %1: switch to another branch before deleting it"],
        ["en.act.badRevision", "not a valid revision number"],
        ["en.act.identityEmpty", "give a name, a color or both"],
        ["en.act.identityBadName", "the name is empty after removing unprintable characters"],
        ["en.act.identityBadColor", "the color must look like #rrggbb or #rrggbbaa"],
        ["en.act.badView", "unknown console view"],
        ["en.act.consoleFailed", "the web console could not be opened"],
        ["fr.action.close", "Fermer"],
        ["fr.msg.alreadyConnected", "deja connecte"],
        ["fr.msg.connecting", "connexion..."],
        ["fr.msg.disconnected", "deconnecte (l'edition locale continue hors ligne)"],
        ["fr.msg.nothingToUndo", "rien de moi a annuler"],
        ["fr.msg.nothingToRedo", "rien a retablir"],
        ["fr.msg.cannotInvert", "impossible d'inverser ma derniere operation (type non supporte) - conserve"],
        ["fr.msg.undoSubmitted", "annulation soumise (ma derniere modification)"],
        ["fr.msg.redoSubmitted", "retablissement soumis"],
        ["fr.msg.desync", "DESYNC detectee avec le serveur - ouvrez le menu EEM pour restaurer un snapshot"],
        ["fr.msg.snapshotSaved", "snapshot enregistre rev %1 (%2)"],
        ["fr.msg.snapshotsKnown", "%1 snapshots connus (voir RPT)"],
        ["fr.msg.sessionCreated", "session creee : %1"],
        ["fr.msg.branchSwitched", "branche -> %1"],
        ["fr.msg.merged", "fusionne %1 (%2 op(s)%3)"],
        ["fr.msg.mergeRefused", "fusion REFUSEE - %1 conflit(s) ; main intact"],
        ["fr.msg.reverted", "retabli a la rev %1 (%2 op(s))"],
        ["fr.msg.snapshotReceived", "snapshot recu - restauration de la mission..."],
        ["fr.msg.restoring", "restauration du snapshot rev %1..."],
        ["fr.msg.restored", "rev %1 restauree"],
        ["fr.msg.restoreNoState", "restauration : le snapshot n'a pas d'etat"],
        ["fr.msg.verifySent", "verification de synchronisation envoyee - attendez ok/mismatch"],
        ["fr.msg.snapshotRequested", "snapshot demande"],
        ["fr.msg.snapshotListRequested", "liste des snapshots demandee (voir RPT)"],
        ["fr.msg.docsOpened", "documentation ouverte dans le launcher (%1)"],
        ["fr.ui.title", "Fenetre de controle"],
        ["fr.ui.tooltip", "Ouvrir l'interface web complete dans une fenetre de navigateur"],
        ["fr.msg.docsUnavailable", "launcher injoignable. Docs : docs\\%1.md dans le depot"],
        ["fr.msg.copied", "infos de version copiees dans le presse-papier - collez-les dans le rapport"],
        ["fr.msg.createNeedsName", "la fusion demande un nom de branche, et une strategie facultative : ours (defaut), theirs, ou fail"],
        ["fr.msg.createHowto", "depuis la console : [] call EEM_fnc_menuBranchMerge with (nom) et (ours|theirs|fail)"],
        ["fr.msg.switchNeedsName", "le changement demande un nom de branche, sinon il reconstruirait la mission dans la branche ou vous etes deja"],
        ["fr.msg.switchHowtoList", "listez-les avec [] call EEM_fnc_menuBranches, puis depuis la console :"],
        ["fr.msg.switchHowto", "[] call EEM_fnc_menuBranchSwitch with (nom)"],
        ["fr.msg.alreadyOnBranch", "deja sur %1 : rien a changer, la mission est intacte"],
        ["fr.msg.switchConfirm", "passer a %1 RECONSTRUIT la mission. Appuyez encore dans les 8s pour confirmer"],
        ["fr.msg.switching", "passage a %1 (la mission sera reconstruite)..."],
        ["fr.msg.merging", "fusion de %1 (strategie %2)..."],
        ["fr.msg.creatingBranch", "creation de la branche %1..."],
        ["fr.msg.restoreConfirm", "la restauration REMPLACE cette mission par le dernier snapshot du serveur. Appuyez encore dans les 8s pour confirmer"],
        ["fr.msg.branches", "branches : %1"],
        ["fr.msg.requestingBranches", "demande de la liste des branches..."],
        ["fr.tools.addon", "EEM Addon %1"],
        ["fr.panel.state.online", "En session"],
        ["fr.panel.state.listening", "Connecté"],
        ["fr.panel.state.offline", "Hors ligne"],
        ["fr.panel.err.unknownMethod", "Le jeu ne connaît pas cette action."],
        ["fr.panel.sessions.noReply", "Le serveur n'a pas répondu en 8 s. Vérifiez l'adresse et qu'il tourne, puis réappuyez sur le bouton pour réessayer."],
        ["fr.act.unreachable", "Le serveur est injoignable (%1). Rien n'a été envoyé. Vérifiez qu'il tourne et que l'adresse est correcte."],
        ["fr.panel.msg.actMissing", "cette action n'existe pas dans cette version : %1"],
        ["fr.panel.msg.actBadResult", "l'action %1 n'a rien renvoyé d'exploitable"],
        ["fr.panel.msg.extBlocked", "extension non chargée - BattlEye est actif ou EEM_x64.dll est absent de @EEM"],
        ["fr.panel.msg.extHow", "lancez Arma 3 sans BattlEye (sans -beservice, via arma3_x64.exe) et copiez EEM_x64.dll dans le dossier @EEM, puis appuyez sur Se connecter"],
        ["fr.panel.msg.needsEden", "Il faut l'éditeur Eden : ouvrez Eden sur le terrain de la session, puis utilisez EEM depuis le menu Outils."],
        ["fr.panel.msg.noCamera", "aucune position de caméra connue pour cette personne"],
        ["fr.panel.msg.cameraMoved", "caméra déplacée vers %1"],
        ["fr.panel.msg.notInEden", "la caméra ne peut être déplacée que dans l'éditeur Eden"],
        ["fr.panel.msg.needArg", "argument manquant : %1"],
        ["fr.panel.fb.hint", "Chargement du panneau EEM..."],
        ["fr.panel.fb.title", "Le panneau en jeu n'a pas pu démarrer"],
        ["fr.panel.fb.body", "La fenêtre de contrôle dans votre navigateur fait la même chose. Ouvrez-la d'ici."],
        ["fr.panel.fb.reason", "Cause : %1"],
        ["fr.panel.fb.copy", "Copier le diagnostic"],
        ["fr.panel.fb.noHello", "le contrôle web n'a pas répondu en 3 s"],
        ["fr.panel.fb.noControl", "le contrôle web n'a pas pu être créé"],
        ["fr.ui.notConnected", "Non connecté à un serveur EEM. Démarrez le serveur puis réessayez."],
        ["fr.ui.openedServer", "Console du serveur ouverte dans votre navigateur."],
        ["fr.ui.openedLauncher", "Launcher EEM ouvert dans votre navigateur."],
        ["fr.ui.openFailed", "Impossible d'ouvrir la console (%1). Ouvrez l'adresse du serveur suivie de /admin/ dans votre navigateur."],
        ["fr.ui.openBusy", "La console est déjà en train de s'ouvrir. Patientez un instant."],
        ["fr.panel.msg.colorSet", "couleur réglée sur %1"],
        ["fr.panel.msg.colorBad", "couleur invalide : %1"],
        ["fr.panel.msg.needConnection", "non connecté à un serveur"],
        ["fr.panel.msg.joining", "connexion à la session..."],
        ["fr.panel.msg.hosting", "création de la session..."],
        ["fr.act.missing", "%1 objet(s) de %2 manquant(s)"],
        ["fr.act.editing", "édite"],
        ["fr.act.created", "%1 a créé %2 objet(s)"],
        ["fr.act.moved", "%1 a déplacé %2 objet(s)"],
        ["fr.act.edited", "%1 a modifié %2 objet(s)"],
        ["fr.act.deleted", "%1 a supprimé %2 objet(s)"],
        ["fr.act.other", "%1 a changé %2 élément(s)"],
        ["fr.act.worldMismatch", "Cette session est sur le terrain %1 mais vous avez %2 ouvert. Ouvrez une mission sur %1 dans Eden, puis rejoignez à nouveau."],
        ["fr.act.worldMismatchMods", "Cette session est sur le terrain %1 mais vous avez %2 ouvert. Ouvrez une mission sur %1 dans Eden (contenu requis : %3), puis rejoignez à nouveau."],
        ["fr.act.offline", "non connecté à un serveur EEM"],
        ["fr.act.serverBad", "Ce n'est pas une adresse de serveur. Utilisez ws://hôte:port (ou wss://), par exemple ws://192.168.1.20:8090."],
        ["fr.act.serverInSession", "Quittez d'abord la session : l'adresse du serveur ne peut pas changer pendant qu'on est dedans."],
        ["fr.act.notInSession", "vous n'êtes pas dans une session"],
        ["fr.act.badVisibility", "la visibilité doit être publique ou privée"],
        ["fr.act.defaultTitle", "Session de %1"],
        ["fr.act.needSessionOrCode", "un identifiant de session ou un code est requis"],
        ["fr.act.badBranchName", "un nom de branche fait de 1 à 40 caractères : lettres, chiffres, point, tiret ou souligné, en commençant par une lettre ou un chiffre"],
        ["fr.act.branchFromUnsupported", "une branche ne peut être créée qu'à partir de main (donnez un numéro de révision pour partir d'un point antérieur)"],
        ["fr.act.mergeSelf", "une branche ne peut pas être fusionnée dans elle-même"],
        ["fr.act.passwordTooLong", "le mot de passe dépasse 128 caractères"],
        ["fr.act.prefsEmpty", "donnez showPeers, toasts ou les deux (true ou false)"],
        ["fr.act.prefsBadValue", "showPeers et toasts doivent valoir true ou false"],
        ["fr.act.badStrategy", "la stratégie de fusion doit être fail, ours ou theirs"],
        ["fr.act.deleteMain", "main ne peut pas être supprimée"],
        ["fr.act.deleteCurrent", "vous êtes sur la branche %1 : passez sur une autre branche avant de la supprimer"],
        ["fr.act.badRevision", "numéro de révision invalide"],
        ["fr.act.identityEmpty", "donnez un nom, une couleur ou les deux"],
        ["fr.act.identityBadName", "le nom est vide une fois les caractères non imprimables retirés"],
        ["fr.act.identityBadColor", "la couleur doit ressembler à #rrggbb ou #rrggbbaa"],
        ["fr.act.badView", "vue de console inconnue"],
        ["fr.act.consoleFailed", "la console web n'a pas pu être ouverte"]
    ];
    missionNamespace setVariable ["EEM_trTable", _t];
    diag_log text format ["[EEM] tr: table built, %1 entries", count _t];
};

private _s = _t getOrDefault [_lang + "." + _key, ""];
if (_s == "") then { _s = _t getOrDefault ["en." + _key, ""] };
if (_s == "") exitWith { _key };

// Substitution happens here rather than at each call site, so a caller cannot
// forget it and cannot pass a different number of arguments than the string
// has placeholders: format[] raises on a mismatch, and that would otherwise
// surface inside a menu handler with no context. Nine slots is more than the
// table uses, and format ignores extras.
private _v = [_a param [1, ""], _a param [2, ""], _a param [3, ""], _a param [4, ""], _a param [5, ""], _a param [6, ""], _a param [7, ""], _a param [8, ""], _a param [9, ""]];
format [_s, _v#0, _v#1, _v#2, _v#3, _v#4, _v#5, _v#6, _v#7, _v#8]
