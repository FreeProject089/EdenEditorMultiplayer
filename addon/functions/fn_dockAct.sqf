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
                [] call EEM_fnc_menuConnect;
            };
        };
        case "rejoin": { ["menu"] call EEM_fnc_rejoinLast; };
        case "disconnect": {
            [] call EEM_fnc_menuDisconnect;
            missionNamespace setVariable ["EEM_sessionId", ""];
        };
        case "host": { ["Host a session", "Title (optional, shown in the sessions list)", "", "hostGo"] call EEM_fnc_dockPrompt; };
        case "hostGo": {
            _a = createHashMapFromArray [["title", _arg], ["visibility", "public"]];
            [ "lobby.create", _a, "Creating the session..." ] call EEM_fnc_dockCall;
        };
        case "joinCode": { ["Join by code", "Invite code from the host", "", "joinGo"] call EEM_fnc_dockPrompt; };
        case "joinGo": {
            _a = createHashMapFromArray [["code", _arg]];
            [ "lobby.join", _a, "Joining..." ] call EEM_fnc_dockCall;
        };
        case "joinPw": {
            _k = uiNamespace getVariable ["EEM_dockJoinSid", ""];
            _a = createHashMapFromArray [["sessionId", _k], ["password", _arg]];
            [ "lobby.join", _a, "Joining..." ] call EEM_fnc_dockCall;
        };
        case "sessions": {
            [0] call EEM_fnc_dockTab;
            _t = "Asking the server for the sessions...";
            [_t] call EEM_fnc_dockNote;
            ["sessions"] call EEM_fnc_dockQuery;
        };
        case "copyInvite": {
            _k = missionNamespace getVariable ["EEM_joinCode", ""];
            if (_k == "") then {
                ["No invite code: only the host of a session created from this game has one. Host a session first.", 1] call EEM_fnc_dockNote;
            } else {
                copyToClipboard _k;
                _t = format ["Invite code %1 copied to the clipboard", _k];
                [_t] call EEM_fnc_dockNote;
            };
        };
        case "joinSel": {
            _k = [313887] call EEM_fnc_dockSel;
            _r = [313887] call EEM_fnc_dockCtrl;
            if (_k == "") then {
                ["Select a session in the list first", 1] call EEM_fnc_dockNote;
            } else {
                _b = ((_r lbValue (lbCurSel _r)) == 1);
                if (_b) then {
                    uiNamespace setVariable ["EEM_dockJoinSid", _k];
                    ["Session password", "This session is protected", "", "joinPw"] call EEM_fnc_dockPrompt;
                } else {
                    _a = createHashMapFromArray [["sessionId", _k]];
                    [ "lobby.join", _a, "Joining..." ] call EEM_fnc_dockCall;
                };
            };
        };
        case "leave": { [ "lobby.leave", createHashMap, "Left the session" ] call EEM_fnc_dockCall; };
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
                ["Select a branch in the list first", 1] call EEM_fnc_dockNote;
            } else {
                if (["dock.switch", 8] call EEM_fnc_menuArm) then {
                    _a = createHashMapFromArray [["name", _k]];
                    _t = format ["Switching to %1: the mission is rebuilt from that branch", _k];
                    [ "branch.switch", _a, _t ] call EEM_fnc_dockCall;
                } else {
                    _t = format ["Switching to %1 REBUILDS the mission. Press Switch again within 8 s to confirm", _k];
                    [_t, 1] call EEM_fnc_dockNote;
                };
            };
        };
        case "branchNew": { ["New branch", "Name (letters, digits, . _ -)", "", "branchNewGo"] call EEM_fnc_dockPrompt; };
        case "branchNewGo": {
            _a = createHashMapFromArray [["name", _arg]];
            _t = format ["Creating branch %1...", _arg];
            [ "branch.create", _a, _t ] call EEM_fnc_dockCall;
        };
        case "branchMergeInto": {
            _k = [313898] call EEM_fnc_dockSel;
            if (_k == "") then {
                ["Select the branch to merge in the list first", 1] call EEM_fnc_dockNote;
            } else {
                uiNamespace setVariable ["EEM_dockMergeFrom", _k];
                _t = format ["Merge %1 into which branch?", _k];
                [_t, "Target branch name", "main", "branchMergeGo"] call EEM_fnc_dockPrompt;
            };
        };
        case "branchMergeGo": {
            _k = uiNamespace getVariable ["EEM_dockMergeFrom", ""];
            [_k, _arg, "fail"] call EEM_fnc_dockMerge;
        };
        case "branchDelete": {
            _k = [313898] call EEM_fnc_dockSel;
            if (_k == "") then {
                ["Select a branch in the list first", 1] call EEM_fnc_dockNote;
            } else {
                if (["dock.delete", 8] call EEM_fnc_menuArm) then {
                    _a = createHashMapFromArray [["name", _k]];
                    _t = format ["Deleting branch %1...", _k];
                    [ "branch.delete", _a, _t ] call EEM_fnc_dockCall;
                } else {
                    _t = format ["Press Delete again within 8 s to delete branch %1", _k];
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
                ["Asked the server for the missing changes (EEM_fnc_resync is not installed yet)", 1] call EEM_fnc_dockNote;
            } else {
                [] call EEM_fnc_resync;
                ["Resync requested"] call EEM_fnc_dockNote;
            };
        };
        case "verify": {
            if (is3DEN) then { [] call EEM_fnc_menuVerify; };
        };
        // ---- versions
        case "saveNow": {
            _a = createHashMapFromArray [["label", ""]];
            [ "snapshot.save", _a, "Saving the version..." ] call EEM_fnc_dockCall;
        };
        case "saveVersion": { ["Save a version", "Name (optional)", "", "saveVerGo"] call EEM_fnc_dockPrompt; };
        case "saveVerGo": {
            _a = createHashMapFromArray [["label", _arg]];
            [ "snapshot.save", _a, "Saving the version..." ] call EEM_fnc_dockCall;
        };
        case "restoreSel": {
            _k = [313904] call EEM_fnc_dockSel;
            if (_k == "") then {
                ["Select a version in the list first", 1] call EEM_fnc_dockNote;
            } else {
                if (["dock.restore", 8] call EEM_fnc_menuArm) then {
                    _a = createHashMapFromArray [["rev", parseNumber _k]];
                    [ "snapshot.restore", _a, "Restoring: the mission is rebuilt from that version" ] call EEM_fnc_dockCall;
                } else {
                    ["Restore REPLACES this mission. Press Restore again within 8 s to confirm", 1] call EEM_fnc_dockNote;
                };
            };
        };
        case "versionsRefresh": {
            [ "snapshot.list", createHashMap, "Asking the server for the versions..." ] call EEM_fnc_dockCall;
        };
        case "previewSel": {
            _k = [313904] call EEM_fnc_dockSel;
            if (_k == "") then {
                ["Select a version in the list first", 1] call EEM_fnc_dockNote;
            } else {
                _a = createHashMapFromArray [["revision", parseNumber _k]];
                ["snapshot.diff", _a] call EEM_fnc_actSend;
                ["Asking the server what restoring that version would change..."] call EEM_fnc_dockNote;
            };
        };
        case "autoCycle": {
            _b = profileNamespace getVariable ["EEM_autoSaveMin", 0];
            _k = 0;
            if (_b == 0) then { _k = 5; };
            if (_b == 5) then { _k = 10; };
            if (_b == 10) then { _k = 30; };
            [_k] call EEM_fnc_autoSaveSet;
            _t = format ["Auto-save: every %1 minutes (while you host)", _k];
            if (_k == 0) then { _t = "Auto-save: off"; };
            [_t] call EEM_fnc_dockNote;
        };
        case "autoOff": { [0] call EEM_fnc_autoSaveSet; ["Auto-save: off"] call EEM_fnc_dockNote; };
        case "auto5": { [5] call EEM_fnc_autoSaveSet; ["Auto-save: every 5 minutes (while you host)"] call EEM_fnc_dockNote; };
        case "auto10": { [10] call EEM_fnc_autoSaveSet; ["Auto-save: every 10 minutes (while you host)"] call EEM_fnc_dockNote; };
        case "auto30": { [30] call EEM_fnc_autoSaveSet; ["Auto-save: every 30 minutes (while you host)"] call EEM_fnc_dockNote; };
        case "saveDisk": { [ "save.disk", createHashMap, "Eden Save As opened: paste the name (on the clipboard) and press Save" ] call EEM_fnc_dockCall; };
        case "exportHistory": { [ "export.history", createHashMap, "Exporting the history..." ] call EEM_fnc_dockCall; };
        case "exportOpen": {
            if (!([] call EEM_fnc_exportOpen)) then { ["Could not open the exports folder (is the EEM extension loaded?)", 1] call EEM_fnc_dockNote; };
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
                ["Crash note dismissed. Settings > Report a problem collects the logs any time."] call EEM_fnc_dockNote;
            };
        };
        case "backup": { [ "save.backup", createHashMap, "Local backup done" ] call EEM_fnc_dockCall; };
        // ---- settings
        case "prefPeers": { ["peers"] call EEM_fnc_dockPref; };
        case "prefActive": { ["active"] call EEM_fnc_dockPref; };
        case "prefToasts": { ["toasts"] call EEM_fnc_dockPref; };
        case "prefMapMembers": { ["mapmembers"] call EEM_fnc_dockPref; };
        case "prefPingSound": { ["pingsound"] call EEM_fnc_dockPref; };
        case "prefEdenStart": { [] call EEM_fnc_edenStartToggle; ["Open Eden at start: takes effect at the next game start", 0] call EEM_fnc_dockNote; };
        case "worldSwitch": { [] call EEM_fnc_worldSwitch; };
        case "worldStay": { [] call EEM_fnc_worldStay; };
        case "dockSide": {
            _t = "left";
            if ((missionNamespace getVariable ["EEM_dockSide", "left"]) == "left") then { _t = "right"; };
            missionNamespace setVariable ["EEM_dockSide", _t];
            profileNamespace setVariable ["EEM_dockSide", _t];
            [] call EEM_fnc_dockLayout;
            [] call EEM_fnc_dockRefresh;
        };
        case "setName": { ["My name", "The name other people see (max 32)", (call EEM_fnc_myName), "setNameGo"] call EEM_fnc_dockPrompt; };
        case "setNameGo": {
            _a = createHashMapFromArray [["name", _arg]];
            [ "identity.set", _a, "Name changed" ] call EEM_fnc_dockCall;
        };
        case "setServer": { ["Server address", "ws://host:8090 (empty = this PC)", (missionNamespace getVariable ["EEM_menuUrl", ""]), "setServerGo"] call EEM_fnc_dockPrompt; };
        case "setServerGo": {
            _r = [createHashMapFromArray [["url", _arg]]] call EEM_fnc_actServerSet;
            if (_r getOrDefault ["ok", false]) then {
                ["Server address saved. Disconnect and connect again to use it"] call EEM_fnc_dockNote;
            } else {
                [(_r getOrDefault ["message", "refused"]), 2] call EEM_fnc_dockNote;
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
        case "mfStatus": {
            _t = [] call EEM_fnc_mfileDockLine;
            if (_t == "") then { _t = ["mfile.status.off"] call EEM_fnc_tr; };
            diag_log text format ["[EEM] mission files status: %1 (raw %2)", _t, missionNamespace getVariable ["EEM_mfStatus", ""]];
            [_t] call EEM_fnc_dockNote;
        };
        case "openApp": {
            if (isNil "EEM_fnc_openApp") then {
                ["The EEM app opener is not installed in this build", 1] call EEM_fnc_dockNote;
            } else {
                [] call EEM_fnc_openApp;
            };
        };
        case "adminConsole": {
            // Same as "Open EEM app": the extension passes no argument to EEM.exe.
            if (isNil "EEM_fnc_openApp") then {
                ["The EEM app opener is not installed in this build", 1] call EEM_fnc_dockNote;
            } else {
                [] call EEM_fnc_openApp;
                ["EEM app opened: its Admin console page is in the app menu"] call EEM_fnc_dockNote;
            };
        };
        case "localServer": {
            if (isNil "EEM_fnc_localServer") then {
                ["The local server is not installed in this build", 1] call EEM_fnc_dockNote;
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
                    _k = format ["Local server: %1 requested", _t];
                    [_k] call EEM_fnc_dockNote;
                } else {
                    [(_r getOrDefault ["message", "local server refused"]), 2] call EEM_fnc_dockNote;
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
        default {
            diag_log text format ["[EEM] dockAct: unknown id %1, nothing done", _id];
        };
    };
    if (is3DEN) then { [] call EEM_fnc_dockRefresh; };
    true
