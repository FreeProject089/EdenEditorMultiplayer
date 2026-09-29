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
        ["fr.tools.addon", "EEM Addon %1"]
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
