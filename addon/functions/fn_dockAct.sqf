    // Single dispatcher for every native UI action (dock, toolbar, EEM menu, main-menu screen).
    //   [id] / [id, promptText] call EEM_fnc_dockAct     ids come from tools/gen_dock.cjs
    // tools/check_dialog.cjs fails when a control's id has no case here (AGENTS.md §4.14).
    params [["_id", "", [""]], ["_arg", "", [""]]];
    missionNamespace setVariable ["EEM_dockActAt", diag_tickTime];
    diag_log text format ["[EEM] dockAct: %1", _id];
    // After a preview the first click re-arms EEM (AGENTS.md §4.26).
    if (is3DEN && {(["dock"] call EEM_fnc_previewEnsure)} && {(_id in ["connect", "rejoin"])}) exitWith {
        diag_log text format ["[EEM] dockAct: %1 answered by the preview resume (the session is rejoined)", _id];
    };
    private _r = createHashMap;
    private _a = createHashMap;
    private _k = "";
    private _name = "";
    private _t = "";
    private _b = false;
    switch (_id) do {
        // ---- dock
        case "toggle": { ["toggle"] call EEM_fnc_dockShow; };
        case "hide": { [false] call EEM_fnc_dockShow; };
        case "collapse": {
            _b = !(missionNamespace getVariable ["EEM_dockCollapsed", false]);
            missionNamespace setVariable ["EEM_dockCollapsed", _b];
            profileNamespace setVariable ["EEM_dockCollapsed", _b];
            [] call EEM_fnc_dockLayout;
        };
        case "tab0": { [0] call EEM_fnc_dockTab; };
        case "tab1": { [1] call EEM_fnc_dockTab; };
        case "tab2": { [2] call EEM_fnc_dockTab; };
        case "tab3": { [3] call EEM_fnc_dockTab; };
        case "tab4": { [4] call EEM_fnc_dockTab; };
        case "tab0Sessions": {
            [0] call EEM_fnc_dockTab;
            ["sessions"] call EEM_fnc_dockQuery;
        };
        case "cmdFocus": {
            [true] call EEM_fnc_dockShow;
            _r = [313930] call EEM_fnc_dockCtrl;
            if (!isNull _r) then { ctrlSetFocus _r; };
        };
        case "run": {
            _r = [313930] call EEM_fnc_dockCtrl;
            if (!isNull _r) then {
                _t = ctrlText _r;
                _r ctrlSetText "";
                [_t] call EEM_fnc_dockCmd;
            };
        };
        // ---- session
        case "connect": {
            // Rejoin the last session of this game process when there is one; fn_menuConnect
            // stays untouched because server changes use it too.
            _r = [] call EEM_fnc_lastSession;
            _b = ((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true);
            if ((!_b) && {((_r getOrDefault ["from", ""]) in ["eden", "process"])}) then {
                ["connect"] call EEM_fnc_rejoinLast;
            } else {
                // Tries the effective address, then the servers of this PC (fn_dockUrlCandidates).
                [] call EEM_fnc_dockConnect;
            };
        };
        case "rejoin": { ["menu"] call EEM_fnc_rejoinLast; };
        case "disconnect": {
            [] call EEM_fnc_menuDisconnect;
            missionNamespace setVariable ["EEM_sessionId", ""];
        };
        case "host": { [(["act.host.title"] call EEM_fnc_tr), (["act.host.hint"] call EEM_fnc_tr), "", "hostGo"] call EEM_fnc_dockPrompt; };
        // Both host entries run the same flow: local server when needed, connect, create, invite.
        case "hostGo": { [_arg] call EEM_fnc_dockHostLocal; };
        case "hostLocal": { [""] call EEM_fnc_dockHostLocal; };
        // ---- Hosting block (fn_hostingState): mode, shared address, server, tunnel
        case "hostMode": { ["act", "mode"] call EEM_fnc_hostingState; };
        case "hostShared": { ["act", "shared"] call EEM_fnc_hostingState; };
        case "hostSharedGo": { ["act", "sharedGo", _arg] call EEM_fnc_hostingState; };
        case "hostServer": { ["act", "server"] call EEM_fnc_hostingState; };
        case "hostTunnel": { ["act", "tunnel"] call EEM_fnc_hostingState; };
        case "joinCode": { [(["dock.join.title"] call EEM_fnc_tr), (["dock.join.hint"] call EEM_fnc_tr), "", "joinGo"] call EEM_fnc_dockPrompt; };
        case "joinGo": { [_arg] call EEM_fnc_dockJoinInvite; };
        case "joinPw": {
            _k = uiNamespace getVariable ["EEM_dockJoinSid", ""];
            _a = createHashMapFromArray [["sessionId", _k], ["password", _arg]];
            [ "lobby.join", _a, (["act.joining"] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
        };
        case "sessions": {
            [0] call EEM_fnc_dockTab;
            _t = ["act.asking"] call EEM_fnc_tr;
            [_t] call EEM_fnc_dockNote;
            ["sessions"] call EEM_fnc_dockQuery;
        };
        // The whole invite line (addresses + code, or the session id for a member), not just the code.
        case "copyInvite": {
            _name = call EEM_fnc_actSid;
            _k = "";
            if ((_name != "") && {((missionNamespace getVariable ["EEM_joinCodeSid", ""]) isEqualTo _name)}) then { _k = missionNamespace getVariable ["EEM_joinCode", ""]; };
            _t = ["build", _k, _name] call EEM_fnc_dockInvite;
            if (_t == "") then {
                [(["dock.invite.none"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            } else {
                copyToClipboard _t;
                [(["dock.invite.copied"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            };
        };
        case "copyAddr": {
            _t = (["addrs"] call EEM_fnc_dockInvite) joinString " ";
            if (_t == "") then {
                [(["dock.addr.none"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            } else {
                copyToClipboard _t;
                [(["dock.addr.copied", _t] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            };
        };
        case "missionShare": { ["share"] call EEM_fnc_dockMissionShare; };
        case "missionKeep": { ["keep"] call EEM_fnc_dockMissionShare; };
        case "missionSave": { [] call EEM_fnc_dockMissionSave; };
        // The three steps stay on the Session page for 30 s, then the live status comes back.
        case "help": {
            uiNamespace setVariable ["EEM_dockHelpUntil", diag_tickTime + 30];
            [0] call EEM_fnc_dockTab;
        };
        // "Advanced" on the Session page: server address, connect, public sessions (kept per profile).
        // Session page section header: opens that section and folds the others (a click on an open
        // one folds it). Holds until the state (not connected / hosting / member) changes.
        case "secToggle": {
            private _so = uiNamespace getVariable ["EEM_dockSecOpen", ["", []]];
            if (!(_so isEqualType []) || {(count _so) != 2}) then { _so = ["", []]; };
            private _cur = _so select 1;
            private _new = [_arg];
            if (_arg in _cur) then { _new = _cur - [_arg]; };
            uiNamespace setVariable ["EEM_dockSecUser", [(_so select 0), _new]];
            diag_log text format ["[EEM] dockAct: section %1 -> open %2 (state %3)", _arg, _new, _so select 0];
            [] call EEM_fnc_dockRefresh;
        };
        case "advToggle": {
            _b = !((profileNamespace getVariable ["EEM_dockAdv", false]) isEqualTo true);
            profileNamespace setVariable ["EEM_dockAdv", _b];
            diag_log text format ["[EEM] dockAct: advanced section open=%1", _b];
            [] call EEM_fnc_dockRefresh;
        };
        // Credits page: one of the three project links to the clipboard.
        case "copyLink": {
            _t = "";
            if (_arg == "workshop") then { _t = "https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766"; };
            if (_arg == "github") then { _t = "https://github.com/FreeProject089/EdenEditorMultiplayer"; };
            if (_arg == "discord") then { _t = "https://discord.gg/9nv24TgwMu"; };
            if (_t == "") exitWith { diag_log text format ["[EEM] dockAct: copyLink: unknown link %1, nothing copied", _arg]; };
            copyToClipboard _t;
            diag_log text format ["[EEM] dockAct: copyLink %1 copied", _arg];
            [(["dock.link.copied", _t] call EEM_fnc_tr), 0] call EEM_fnc_dockNote;
        };
        case "joinSel": {
            _k = [313887] call EEM_fnc_dockSel;
            _r = [313887] call EEM_fnc_dockCtrl;
            if (_k == "") then {
                [(["act.pickSession"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            } else {
                _b = ((_r lbValue (lbCurSel _r)) == 1);
                if (_b) then {
                    uiNamespace setVariable ["EEM_dockJoinSid", _k];
                    [(["act.pw.title"] call EEM_fnc_tr), (["act.pw.hint"] call EEM_fnc_tr), "", "joinPw"] call EEM_fnc_dockPrompt;
                } else {
                    _a = createHashMapFromArray [["sessionId", _k]];
                    [ "lobby.join", _a, (["act.joining"] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
                };
            };
        };
        case "leave": { [ "lobby.leave", createHashMap, (["act.left"] call EEM_fnc_tr) ] call EEM_fnc_dockCall; };
        // ---- people
        case "gotoSel": {
            _k = [313890] call EEM_fnc_dockSel;
            [_k] call EEM_fnc_dockGoto;
        };
        case "pingHere": { ["center"] call EEM_fnc_pingPlace; };
        // ---- branches: the two one-click flows, then the explicit controls
        case "mine": { [] call EEM_fnc_dockMine; };
        case "mergeMine": { ["fail"] call EEM_fnc_dockMerge; };
        case "resolveMain": { ["ours"] call EEM_fnc_dockMerge; };
        case "resolveMine": { ["theirs"] call EEM_fnc_dockMerge; };
        case "branchSwitch": {
            _k = [313898] call EEM_fnc_dockSel;
            if (_k == "") then {
                [(["act.pickBranch"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            } else {
                if (["dock.switch", 8] call EEM_fnc_menuArm) then {
                    _a = createHashMapFromArray [["name", _k]];
                    _t = ["act.switching", _k] call EEM_fnc_tr;
                    [ "branch.switch", _a, _t ] call EEM_fnc_dockCall;
                } else {
                    _t = ["act.switchConfirm", _k] call EEM_fnc_tr;
                    [_t, 1] call EEM_fnc_dockNote;
                };
            };
        };
        case "branchNew": { [(["act.brNew.title"] call EEM_fnc_tr), (["act.brNew.hint"] call EEM_fnc_tr), "", "branchNewGo"] call EEM_fnc_dockPrompt; };
        case "branchNewGo": {
            _a = createHashMapFromArray [["name", _arg]];
            _t = ["act.creating", _arg] call EEM_fnc_tr;
            [ "branch.create", _a, _t ] call EEM_fnc_dockCall;
        };
        case "branchMergeInto": {
            _k = [313898] call EEM_fnc_dockSel;
            if (_k == "") then {
                [(["act.pickMerge"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            } else {
                uiNamespace setVariable ["EEM_dockMergeFrom", _k];
                _t = ["act.mergeInto", _k] call EEM_fnc_tr;
                [_t, (["act.mergeInto.hint"] call EEM_fnc_tr), "main", "branchMergeGo"] call EEM_fnc_dockPrompt;
            };
        };
        case "branchMergeGo": {
            _k = uiNamespace getVariable ["EEM_dockMergeFrom", ""];
            [_k, _arg, "fail"] call EEM_fnc_dockMerge;
        };
        case "branchDelete": {
            _k = [313898] call EEM_fnc_dockSel;
            if (_k == "") then {
                [(["act.pickBranch"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            } else {
                if (["dock.delete", 8] call EEM_fnc_menuArm) then {
                    _a = createHashMapFromArray [["name", _k]];
                    _t = ["act.deleting", _k] call EEM_fnc_tr;
                    [ "branch.delete", _a, _t ] call EEM_fnc_dockCall;
                } else {
                    _t = ["act.deleteConfirm", _k] call EEM_fnc_tr;
                    [_t, 1] call EEM_fnc_dockNote;
                };
            };
        };
        // ---- my changes
        case "undo": {
            if (is3DEN) then { [] call EEM_fnc_menuUndo; };
        };
        case "redo": {
            if (is3DEN) then { [] call EEM_fnc_menuRedo; };
        };
        case "resync": {
            if (isNil "EEM_fnc_resync") then {
                [] call EEM_fnc_requestSync;
                [(["act.resyncAsked"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            } else {
                [] call EEM_fnc_resync;
                [(["act.resync"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            };
        };
        case "verify": {
            if (is3DEN) then { [] call EEM_fnc_menuVerify; };
        };
        // ---- versions
        case "saveNow": {
            _a = createHashMapFromArray [["label", ""]];
            [ "snapshot.save", _a, (["cmd.saving"] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
        };
        case "saveVersion": { [(["act.saveVer.title"] call EEM_fnc_tr), (["act.saveVer.hint"] call EEM_fnc_tr), "", "saveVerGo"] call EEM_fnc_dockPrompt; };
        case "saveVerGo": {
            _a = createHashMapFromArray [["label", _arg]];
            [ "snapshot.save", _a, (["cmd.saving"] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
        };
        case "restoreSel": {
            _k = [313904] call EEM_fnc_dockSel;
            if (_k == "") then {
                [(["act.pickVersion"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            } else {
                if (["dock.restore", 8] call EEM_fnc_menuArm) then {
                    _a = createHashMapFromArray [["rev", parseNumber _k]];
                    [ "snapshot.restore", _a, (["cmd.restoring"] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
                } else {
                    [(["act.restoreConfirm"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
                };
            };
        };
        case "versionsRefresh": {
            [ "snapshot.list", createHashMap, (["act.versionsAsk"] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
        };
        case "previewSel": {
            _k = [313904] call EEM_fnc_dockSel;
            if (_k == "") then {
                [(["act.pickVersion"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            } else {
                _a = createHashMapFromArray [["revision", parseNumber _k]];
                ["snapshot.diff", _a] call EEM_fnc_actSend;
                [(["act.previewAsk"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            };
        };
        case "autoCycle": {
            _b = profileNamespace getVariable ["EEM_autoSaveMin", 0];
            _k = 0;
            if (_b == 0) then { _k = 5; };
            if (_b == 5) then { _k = 10; };
            if (_b == 10) then { _k = 30; };
            [_k] call EEM_fnc_autoSaveSet;
            _t = ["act.auto.every", _k] call EEM_fnc_tr;
            if (_k == 0) then { _t = ["act.auto.off"] call EEM_fnc_tr; };
            [_t] call EEM_fnc_dockNote;
        };
        case "autoOff": { [0] call EEM_fnc_autoSaveSet; [(["act.auto.off"] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
        case "auto5": { [5] call EEM_fnc_autoSaveSet; [(["act.auto.every", 5] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
        case "auto10": { [10] call EEM_fnc_autoSaveSet; [(["act.auto.every", 10] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
        case "auto30": { [30] call EEM_fnc_autoSaveSet; [(["act.auto.every", 30] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
        case "saveDisk": { [ "save.disk", createHashMap, (["act.saveDisk"] call EEM_fnc_tr) ] call EEM_fnc_dockCall; };
        case "exportHistory": { [ "export.history", createHashMap, (["act.exporting"] call EEM_fnc_tr) ] call EEM_fnc_dockCall; };
        case "exportOpen": {
            if (!([] call EEM_fnc_exportOpen)) then { [(["act.exportFail"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
        };
        case "exportOpenGo": {
            if ((toLower _arg) in ["yes", "y", "open", "ok"]) then { [] call EEM_fnc_exportOpen; };
        };
        case "reportProblem": { [false] call EEM_fnc_reportProblem; };
        case "reportProblemDumps": { [true] call EEM_fnc_reportProblem; };
        case "reportCrashGo": {
            if ((toLower _arg) in ["yes", "y", "ok", "collect"]) then {
                [false] call EEM_fnc_reportProblem;
            } else {
                "EEM" callExtension ["crash.ack", []];
                [(["act.crashDismissed"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            };
        };
        case "backup": { [ "save.backup", createHashMap, (["act.backupDone"] call EEM_fnc_tr) ] call EEM_fnc_dockCall; };
        // ---- settings
        case "prefPeers": { ["peers"] call EEM_fnc_dockPref; };
        case "prefActive": { ["active"] call EEM_fnc_dockPref; };
        case "prefToasts": { ["toasts"] call EEM_fnc_dockPref; };
        case "localCopyCycle": { ["cycle"] call EEM_fnc_localCopySet; [(["act.localCopy", (["setup"] call EEM_fnc_localCopyText)] call EEM_fnc_tr), 0] call EEM_fnc_dockNote; };
        case "prefMapMembers": { ["mapmembers"] call EEM_fnc_dockPref; };
        case "prefPingSound": { ["pingsound"] call EEM_fnc_dockPref; };
        case "prefEdenStart": { [] call EEM_fnc_edenStartToggle; [(["act.edenStart"] call EEM_fnc_tr), 0] call EEM_fnc_dockNote; };
        // A session that moved terrain (EEM_worldWarn) answers through fn_dockWorldWarn; a refused join as before.
        case "worldSwitch": {
            _r = missionNamespace getVariable ["EEM_worldWarn", createHashMap];
            if ((_r isEqualType createHashMap) && {(count _r) > 0}) then { ["switch"] call EEM_fnc_dockWorldWarn; } else { [] call EEM_fnc_worldSwitch; };
        };
        case "worldStay": {
            _r = missionNamespace getVariable ["EEM_worldWarn", createHashMap];
            if ((_r isEqualType createHashMap) && {(count _r) > 0}) then { ["stay"] call EEM_fnc_dockWorldWarn; } else { [] call EEM_fnc_worldStay; };
        };
        case "dockSide": {
            _t = "left";
            if ((missionNamespace getVariable ["EEM_dockSide", "left"]) == "left") then { _t = "right"; };
            missionNamespace setVariable ["EEM_dockSide", _t];
            profileNamespace setVariable ["EEM_dockSide", _t];
            [] call EEM_fnc_dockLayout;
            [] call EEM_fnc_dockRefresh;
        };
        case "setName": { [(["act.name.title"] call EEM_fnc_tr), (["act.name.hint"] call EEM_fnc_tr), (call EEM_fnc_myName), "setNameGo"] call EEM_fnc_dockPrompt; };
        case "setNameGo": {
            _a = createHashMapFromArray [["name", _arg]];
            [ "identity.set", _a, (["act.nameChanged"] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
        };
        case "setServer": { [(["act.server.title"] call EEM_fnc_tr), (["act.server.hint"] call EEM_fnc_tr), (missionNamespace getVariable ["EEM_menuUrl", ""]), "setServerGo"] call EEM_fnc_dockPrompt; };
        case "setServerGo": {
            _r = [createHashMapFromArray [["url", _arg]]] call EEM_fnc_actServerSet;
            if (_r getOrDefault ["ok", false]) then {
                [(["act.serverSaved"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            } else {
                [(_r getOrDefault ["message", (["act.refused"] call EEM_fnc_tr)]), 2] call EEM_fnc_dockNote;
            };
        };
        case "console": { ["git"] call EEM_fnc_openWebUi; };
        case "copyInfo": { [] call EEM_fnc_menuCopyInfo; };
        case "syncCheck": { [] call EEM_fnc_syncCheck; };
        // ---- mission files
        case "mfToggle": { [] call EEM_fnc_mfileToggle; };
        case "mfOurs": { ["ours"] call EEM_fnc_mfileResolve; };
        case "mfTheirs": { ["theirs"] call EEM_fnc_mfileResolve; };
        case "mfBoth": { ["both"] call EEM_fnc_mfileResolve; };
        case "mfMods": { [] call EEM_fnc_missingModsOpen; };
        case "mfStatus": {
            _t = [] call EEM_fnc_mfileDockLine;
            if (_t == "") then { _t = ["mfile.status.off"] call EEM_fnc_tr; };
            diag_log text format ["[EEM] mission files status: %1 (raw %2)", _t, missionNamespace getVariable ["EEM_mfStatus", ""]];
            [_t] call EEM_fnc_dockNote;
        };
        // app.open cannot probe: without the app it opens the download page, so say that the
        // panel works on its own.
        case "openApp": {
            if (isNil "EEM_fnc_openApp") then {
                [(["act.noApp"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            } else {
                _r = [] call EEM_fnc_openApp;
                _a = _r getOrDefault ["data", createHashMap];
                _k = "";
                if (_a isEqualType createHashMap) then { _k = _a getOrDefault ["how", ""]; };
                if (!((_r getOrDefault ["ok", false]) isEqualTo true)) then { [(["dock.app.none"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
                if (_k == "app") then { [(["dock.app.opened"] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
                if (_k == "download") then { [(["dock.app.download"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            };
        };
        case "adminConsole": {
            // Same as "Open EEM app": the extension passes no argument to EEM.exe.
            if (isNil "EEM_fnc_openApp") then {
                [(["act.noApp"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            } else {
                [] call EEM_fnc_openApp;
                [(["act.adminOpened"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            };
        };
        case "localServer": {
            if (isNil "EEM_fnc_localServer") then {
                [(["act.noLocal"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            } else {
                _r = createHashMapFromArray [["op", "status"]];
                _r = [_r] call EEM_fnc_localServer;
                _t = "start";
                _a = _r getOrDefault ["data", createHashMap];
                _k = "stopped";
                if (_a isEqualType createHashMap) then { _k = _a getOrDefault ["state", "stopped"]; };
                if (_k in ["running", "starting"]) then { _t = "stop"; };
                _r = [createHashMapFromArray [["op", _t]]] call EEM_fnc_localServer;
                if (_r getOrDefault ["ok", false]) then {
                    _k = ["act.localReq", _t] call EEM_fnc_tr;
                    [_k] call EEM_fnc_dockNote;
                } else {
                    [(_r getOrDefault ["message", (["act.localRefused"] call EEM_fnc_tr)]), 2] call EEM_fnc_dockNote;
                };
            };
        };
        // ---- main-menu EEM screen (fn_mainAct)
        case "mmJoin": { [_id, _arg] call EEM_fnc_mainAct; };
        case "mmJoinPwGo": { [_id, _arg] call EEM_fnc_mainAct; };
        case "mmJoinCode": { [_id, _arg] call EEM_fnc_mainAct; };
        case "mmJoinCodeGo": { [_id, _arg] call EEM_fnc_mainAct; };
        case "mmRejoin": { [_id, _arg] call EEM_fnc_mainAct; };
        case "mmHost": { [_id, _arg] call EEM_fnc_mainAct; };
        case "mmEden": { [_id, _arg] call EEM_fnc_mainAct; };
        case "mmRefresh": { [_id, _arg] call EEM_fnc_mainAct; };
        case "mmConnect": { [_id, _arg] call EEM_fnc_mainAct; };
        case "mmServer": { [_id, _arg] call EEM_fnc_mainAct; };
        case "mmServerGo": { [_id, _arg] call EEM_fnc_mainAct; };
        case "mmCmd": { [_id, _arg] call EEM_fnc_mainAct; };
        case "mmClose": { [_id, _arg] call EEM_fnc_mainAct; };
        case "cmd": { [_arg] call EEM_fnc_dockCmd; };
        case "about": { createDialog "RscDisplayEEMAbout"; };
        // ---- language of the EEM interface (fn_langSet applies it at once and saves it)
        case "lang": { [_arg] call EEM_fnc_langSet; [(["lang.set", [] call EEM_fnc_langLabel] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
        case "langCycle": {
            _k = profileNamespace getVariable ["EEM_langPref", "auto"];
            _a = ["auto"] + (([] call EEM_fnc_langList) apply { _x select 0 });
            _b = (_a find _k) + 1;
            if (_b >= (count _a)) then { _b = 0; };
            [_a select _b] call EEM_fnc_langSet;
            [(["lang.set", [] call EEM_fnc_langLabel] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        default {
            diag_log text format ["[EEM] dockAct: unknown id %1, nothing done", _id];
        };
    };
    if (is3DEN) then { [] call EEM_fnc_dockRefresh; };
    true
