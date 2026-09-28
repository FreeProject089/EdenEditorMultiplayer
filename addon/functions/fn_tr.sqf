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
        ["en.tab.join", "JOIN"],
        ["en.tab.host", "HOST"],
        ["en.tab.about", "ABOUT"],
        ["en.tab.you", "YOU"],
        ["en.join.code", "CODE"],
        ["en.join.password", "PASSWORD"],
        ["en.host.name", "NAME"],
        ["en.host.topic", "TOPIC"],
        ["en.host.visibility", "VISIBILITY"],
        ["en.host.public", "Public"],
        ["en.host.private", "Private"],
        ["en.host.create", "Create the session"],
        ["en.about.title", "ABOUT EEM"],
        ["en.about.tagline", "Real-time collaborative Eden Editor for Arma 3."],
        ["en.about.authority", "The server is authoritative. Clients propose changes, the server orders them, and every change lands at a revision. Nothing is applied on trust."],
        ["en.about.api", "Public 3DEN API only. No reverse engineering, no memory hooks, no DLL injection."],
        ["en.about.legal", "EEM is not affiliated with Bohemia Interactive. Arma 3 is a trademark of Bohemia Interactive."],
        ["en.about.addon", "ADDON"],
        ["en.about.server", "SERVER"],
        ["en.about.session", "SESSION"],
        ["en.about.branch", "BRANCH"],
        ["en.about.state", "STATE"],
        ["en.about.docs", "Open the documentation"],
        ["en.about.copy", "Copy info for a bug report"],
        ["en.about.online", "ONLINE"],
        ["en.about.offline", "OFFLINE"],
        ["en.you.title", "HOW OTHERS SEE YOU"],
        ["en.you.hint", "Pick the colour of your marker. Everyone in the session sees your name and marker in it. Type a hex code, or click a default."],
        ["en.you.name", "DISPLAY NAME"],
        ["en.you.colour", "MARKER COLOUR"],
        ["en.action.close", "Close"],
        ["en.action.apply", "Apply"],
        ["en.action.refresh", "Refresh"],
        ["en.action.reconnect", "Reconnect"],
        ["en.action.undoRedo", "Undo / redo"],
        ["en.tools.title", "EEM: Tools > Eden Multiplayer"],
        ["en.tools.addon", "EEM Addon %1"],
        ["en.tools.solo", "alone in this session"],
        ["en.join.title", "JOIN A SESSION"],
        ["en.join.pickHint", "Pick a public lobby, or enter the code a host gave you."],
        ["en.join.empty", "No public lobby right now."],
        ["en.join.joinSelected", "Join the selected lobby"],
        ["en.join.joinByCode", "Join with the code"],
        ["en.host.title", "HOST A SESSION"],
        ["en.host.privacy", "Public lobbies are listed for anyone on this server. Private ones need the code."],
        ["en.host.maxPlayers", "MAX PLAYERS"],
        ["en.host.passwordOptional", "PASSWORD (OPTIONAL)"],
        ["en.dlg.title", "Eden Editor Multiplayer"],
        ["en.dlg.subtitle", "EEM"],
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
        ["en.msg.joined", "joined %1 (session %2)"],
        ["en.msg.joinedMissingMods", "joined %1 - missing mods: %2"],
        ["en.msg.joinRefused", "join refused: %1"],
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
        ["en.msg.docsUnavailable", "launcher not reachable. Docs: docs\\%1.md in the repository"],
        ["en.msg.copied", "version info copied to the clipboard - paste it in the report"],
        ["en.msg.nameSet", "collaborators will see you as %1"],
        ["en.msg.typeCode", "type a session code first"],
        ["en.msg.joining", "joining %1..."],
        ["en.msg.pickLobby", "pick a lobby first"],
        ["en.msg.lobbyLocked", "that lobby is locked: enter its code and password in the JOIN tab"],
        ["en.msg.creatingSession", "creating a %1 session..."],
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
        ["en.you.colourHint", "type a hex code, for example #437A22"],
        ["en.you.badHex", "not a hex colour: %1"],
        ["en.you.colourLooks", "%1 looks like this - press APPLY to keep it"],
        ["en.you.colourSet", "marker colour set to %1"],
        ["en.you.colourPicked", "%1 loaded - press APPLY to keep it"],
        ["en.you.presets", "DEFAULTS"],
        ["fr.tab.join", "REJOINDRE"],
        ["fr.tab.host", "HEBERGER"],
        ["fr.tab.about", "A PROPOS"],
        ["fr.tab.you", "VOUS"],
        ["fr.join.code", "CODE DE SESSION"],
        ["fr.join.password", "MOT DE PASSE"],
        ["fr.host.name", "NOM DE LA SESSION"],
        ["fr.host.topic", "SUJET"],
        ["fr.host.visibility", "VISIBILITE"],
        ["fr.host.public", "Publique"],
        ["fr.host.private", "Privee"],
        ["fr.host.create", "Creer la session"],
        ["fr.about.title", "A PROPOS D'EEM"],
        ["fr.about.tagline", " Eden Editor collaboratif en temps reel pour Arma 3."],
        ["fr.about.authority", "Le serveur fait autorite. Les clients proposent, le serveur ordonne, et chaque changement arrive a une revision. Rien n'est applique sur la confiance."],
        ["fr.about.api", "API 3DEN publique uniquement. Pas de retro-ingenierie, pas de hooks memoire, pas d'injection de DLL."],
        ["fr.about.legal", "EEM n'est pas affilie a Bohemia Interactive. Arma 3 est une marque de Bohemia Interactive."],
        ["fr.about.addon", "ADDON"],
        ["fr.about.server", "SERVEUR"],
        ["fr.about.session", "SESSION"],
        ["fr.about.branch", "BRANCHE"],
        ["fr.about.state", "ETAT"],
        ["fr.about.docs", "Ouvrir la documentation"],
        ["fr.about.copy", "Copier les infos pour un rapport de bug"],
        ["fr.about.online", "EN LIGNE"],
        ["fr.about.offline", "HORS LIGNE"],
        ["fr.you.title", "CE QUE LES AUTRES VOIENT"],
        ["fr.you.hint", "Choisissez la couleur de votre marqueur. Toute la session voit votre nom et votre marqueur dans cette couleur. Tapez un code hex, ou cliquez un defaut."],
        ["fr.you.name", "NOM AFFICHE"],
        ["fr.you.colour", "COULEUR DU MARQUEUR"],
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
        ["fr.msg.joined", "rejoint %1 (session %2)"],
        ["fr.msg.joinedMissingMods", "rejoint %1 - mods manquants : %2"],
        ["fr.msg.joinRefused", "rejoint refuse : %1"],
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
        ["fr.msg.docsUnavailable", "launcher injoignable. Docs : docs\\%1.md dans le depot"],
        ["fr.msg.copied", "infos de version copiees dans le presse-papier - collez-les dans le rapport"],
        ["fr.msg.nameSet", "les collaborateurs vous verront comme %1"],
        ["fr.msg.typeCode", "entrez d'abord un code de session"],
        ["fr.msg.joining", "rejoint de %1..."],
        ["fr.msg.pickLobby", "choisissez d'abord une salle"],
        ["fr.msg.lobbyLocked", "cette salle est verrouillee : entrez son code et son mot de passe dans l'onglet REJOINDRE"],
        ["fr.msg.creatingSession", "creation d'une session %1..."],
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
        ["fr.action.apply", "Appliquer"],
        ["fr.action.refresh", "Actualiser"],
        ["fr.action.reconnect", "Se reconnecter"],
        ["fr.action.undoRedo", "Annuler / retablir"],
        ["fr.tools.title", "EEM : Tools > Eden Multiplayer"],
        ["fr.tools.addon", "EEM Addon %1"],
        ["fr.tools.solo", "seul dans cette session"],
        ["fr.join.title", "REJOINDRE UNE SESSION"],
        ["fr.join.pickHint", "Choisissez une salle publique, ou entrez le code que l'hote vous a donne."],
        ["fr.join.empty", "Aucune salle publique pour l'instant."],
        ["fr.join.joinSelected", "Rejoindre la salle selectionnee"],
        ["fr.join.joinByCode", "Rejoindre avec le code"],
        ["fr.host.title", "HEBERGER UNE SESSION"],
        ["fr.host.privacy", "Les salles publiques sont listees pour tout le monde sur ce serveur. Les privees demandent le code."],
        ["fr.host.maxPlayers", "JOUEURS MAX"],
        ["fr.host.passwordOptional", "MOT DE PASSE (FACULTATIF)"],
        ["fr.dlg.title", "Eden Editor Multiplayer"],
        ["fr.dlg.subtitle", "EEM"],
        ["fr.you.colourHint", "tapez un code hex, par exemple #437A22"],
        ["fr.you.badHex", "pas une couleur hex : %1"],
        ["fr.you.colourLooks", "%1 rend ainsi - appuyez sur APPLIQUER"],
        ["fr.you.colourSet", "couleur du marqueur reglee sur %1"],
        ["fr.you.colourPicked", "%1 charge - appuyez sur APPLIQUER"],
        ["fr.you.presets", "DEFAUTS"]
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
