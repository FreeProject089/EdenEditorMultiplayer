    // Single dispatcher for every native UI action (dock, toolbar, EEM menu, main-menu screen).
    //   [id] / [id, promptText] call EEM_fnc_dockAct  ->  true     ids come from tools/gen_dock.cjs
    // tools/check_dialog.cjs fails when a control's id has no case here (AGENTS.md §4.14).
    // Yes, it is one 700-line switch. It is also the only place that check has to look, and the
    // only place you have to grep for an id. Splitting it means teaching check_dialog first.
    params [["_id", "", [""]], ["_arg", "", [""]]];
    missionNamespace setVariable ["EEM_dockActAt", diag_tickTime];
    diag_log text format ["[EEM] dockAct: %1", _id];
    // Any other click ends a wait for shortcut keys, so a later Delete or Esc goes to Eden again.
    if ((!(_id in ["keyCapture", "keysReset"])) && {(count (uiNamespace getVariable ["EEM_keysCapture", []])) > 0}) then {
        uiNamespace setVariable ["EEM_keysCapture", []];
        diag_log text format ["[EEM] dockAct: %1 ends the wait for shortcut keys", _id];
    };
    // After a preview the first click re-arms EEM (AGENTS.md §4.26).
    if (is3DEN && {(["dock"] call EEM_fnc_previewEnsure)} && {(_id in ["connect", "rejoin"])}) exitWith {
        diag_log text format ["[EEM] dockAct: %1 answered by the preview resume (the session is rejoined)", _id];
    };
    // Scratch locals shared by the cases below and reused freely: _k is an index in one case and
    // a branch name in the next. Read each case on its own.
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
        case "tab5": { [5] call EEM_fnc_dockTab; };
        case "tab6": { [6] call EEM_fnc_dockTab; };
        case "tab8": { [8] call EEM_fnc_dockTab; };
        case "tab0Sessions": {
            ["public", 313870] call EEM_fnc_dockCardOpen;
            [0] call EEM_fnc_dockTab;
            ["sessions"] call EEM_fnc_dockQuery;
        };
        case "cardToggle": { [_arg, -1] call EEM_fnc_dockCardOpen; };
        // Settings > Keyboard shortcuts: a row waits for its new keys, or every key goes back.
        case "keyCapture": { ["capture", _arg] call EEM_fnc_keysDock; };
        case "keysReset": { ["reset"] call EEM_fnc_keysDock; };
        case "dockWidth": {
            _k = ["compact", "normal", "wide"] find _arg;
            if (_k < 0) exitWith { ["warn", "dock", "dockWidth refused", ["arg", _arg, "why", "not a width"]] call EEM_fnc_log; };
            profileNamespace setVariable ["EEM_dockWidth", _arg];
            saveProfileNamespace;
            [] call EEM_fnc_dockLayout;
            [(["dock.width.set", [(["eden.EEM_SetW0", "eden.EEM_SetW1", "eden.EEM_SetW2"] select _k)] call EEM_fnc_tr] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        case "confirmYes": {
            _r = uiNamespace getVariable ["EEM_dockConfirm", []];
            uiNamespace setVariable ["EEM_dockConfirm", []];
            if (!(_r isEqualType []) || {(count _r) < 3}) exitWith { [(["dock.confirm.expired"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            if ((diag_tickTime - (_r select 2)) > 60) exitWith { [(["dock.confirm.expired"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            _k = _r select 1;
            switch (_r select 0) do {
                case "branchSwitchGo": { ["branchSwitchGo", _k] call EEM_fnc_dockAct; };
                case "branchDeleteGo": { ["branchDeleteGo", _k] call EEM_fnc_dockAct; };
                case "restoreGo": { ["restoreGo", _k] call EEM_fnc_dockAct; };
                case "kickGo": { ["kickGo", _k] call EEM_fnc_dockAct; };
                case "unbanGo": { ["unbanGo", _k] call EEM_fnc_dockAct; };
                case "roleGo": { ["roleGo", _k] call EEM_fnc_dockAct; };
                case "restoreShrinkGo": { ["restoreShrinkGo", _k] call EEM_fnc_dockAct; };
                case "safetyBackGo": { ["safetyBackGo", _k] call EEM_fnc_dockAct; };
                case "impSwapGo": { ["impSwapGo", _k] call EEM_fnc_dockAct; };
                case "missionShareGo": { ["missionShareGo", _k] call EEM_fnc_dockAct; };
                case "allowListGo": { ["allowListGo", _k] call EEM_fnc_dockAct; };
                case "allowAddAllGo": { ["allowAddAllGo", _k] call EEM_fnc_dockAct; };
                case "allowRemoveGo": { ["allowRemoveGo", _k] call EEM_fnc_dockAct; };
                case "allowRevokeGo": { ["allowRevokeGo", _k] call EEM_fnc_dockAct; };
                case "codeAcceptGo": {
                    if (!(_k isEqualTo (["key"] call EEM_fnc_codeConsent))) exitWith { ["warn", "dock", "codeAccept refused", ["why", "another session now"]] call EEM_fnc_log; };
                    ["set", true] call EEM_fnc_codeConsent;
                    [(["dock.code.acceptedNote"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
                };
                default { ["warn", "dock", "confirmYes refused", ["what", _r select 0, "why", "unknown"]] call EEM_fnc_log; };
            };
        };
        case "safetySel": {
            _k = [314072] call EEM_fnc_dockSel;
            if (_k == "") exitWith { [(["dock.safety.pick"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            _r = ["EEM_fnc_safetyRestore", [], "dock.hook.safety"] call EEM_fnc_dockHook;
            if (!(_r isEqualType [])) exitWith { ["warn", "dock", "safetySel refused", ["why", "no list"]] call EEM_fnc_log; };
            _b = (_r findIf { (_x select 0) isEqualTo _k }) >= 0;
            if (!_b) exitWith { [(["panel.msg.safetyGone", _k] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            _a = _r select (_r findIf { (_x select 0) isEqualTo _k });
            if (!([_a select 3] call EEM_fnc_safetyHere)) exitWith { [(["dock.safety.otherWorld", _a select 3] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            [(["dock.confirm.safety", _a select 5, _a select 1, _a select 4] call EEM_fnc_tr), "safetyBackGo", _k] call EEM_fnc_dockConfirm;
        };
        case "safetyKeep": {
            if (!is3DEN) exitWith { ["warn", "dock", "safetyKeep refused", ["why", "not in Eden"]] call EEM_fnc_log; };
            _t = ["manual"] call EEM_fnc_safetyCopy;
            if (_t == "") exitWith { [(["dock.safety.empty"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            _r = uiNamespace getVariable ["EEM_safetyLast", []];
            _k = "?";
            if ((_r isEqualType []) && {(count _r) >= 2}) then { _k = _r select 1; };
            [(["dock.safety.kept", _t, _k] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        case "confirmNo": {
            _r = uiNamespace getVariable ["EEM_dockConfirm", []];
            uiNamespace setVariable ["EEM_dockConfirm", []];
            if ((_r isEqualType []) && {(count _r) > 0} && {(_r select 0) == "restoreShrinkGo"} && {!isNil "EEM_fnc_restoreConfirm"}) then { ["no"] call EEM_fnc_restoreConfirm; };
            // "Keep off" is an answer too: remembered, not asked again for this server and session.
            if ((_r isEqualType []) && {(count _r) > 1} && {(_r select 0) == "codeAcceptGo"} && {(_r select 1) isEqualTo (["key"] call EEM_fnc_codeConsent)}) exitWith {
                ["set", false] call EEM_fnc_codeConsent;
                [(["dock.code.keptOffNote"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            };
            [(["dock.confirm.cancelled"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        case "cmdFocus": {
            [true] call EEM_fnc_dockShow;
            ["cmd", 313874] call EEM_fnc_dockCardOpen;
            [4] call EEM_fnc_dockTab;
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
        case "hostModeSet": {
            if ((call EEM_fnc_actSid) != "") exitWith { [(["dock.hs.modeLocked"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            ["act", "modeSet", _arg] call EEM_fnc_hostingState;
        };
        // Public or private for the next session hosted from this panel, kept in the profile.
        case "hostVisSet": {
            if (!(_arg in ["public", "private"])) exitWith { diag_log text format ["[EEM] dockAct: hostVisSet %1 is not public or private, nothing kept", _arg]; };
            profileNamespace setVariable ["EEM_hostVisibility", _arg];
            saveProfileNamespace;
            diag_log text format ["[EEM] dockAct: next hosted session will be %1", _arg];
            [([(["dock.vis.pickedPub", "dock.vis.pickedPriv"] select (_arg == "private"))] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        // The running session: public <-> private (lobby.settings; the server obeys the host and
        // a session admin only, and answers with lobby.state, which repaints the card).
        case "sessVisFlip": {
            _name = call EEM_fnc_actSid;
            if (_name == "") exitWith { diag_log "[EEM] dockAct: sessVisFlip outside a session, nothing sent"; [(["dock.invite.none"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            _k = ["private", "public"] select ((["vis", _name] call EEM_fnc_dockInvite) isEqualTo "private");
            _r = [_name, _k] call EEM_fnc_sessVisSet;
            if (!(_r isEqualTo true)) exitWith { diag_log "[EEM] dockAct: sessVisFlip refused here (not the host)"; [(["dock.vis.notHost"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            [([(["dock.vis.askPub", "dock.vis.askPriv"] select (_k == "private"))] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        // The running session's name (lobby.settings title, fn_sessTitleSet): asked in the prompt,
        // starting from the current name; the server's lobby.state then renames it for everyone.
        case "sessRename": {
            if ((call EEM_fnc_actSid) == "") exitWith { diag_log "[EEM] dockAct: sessRename outside a session, nothing asked"; [(["dock.invite.none"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            [(["act.rename.title"] call EEM_fnc_tr), (["act.rename.hint"] call EEM_fnc_tr), (missionNamespace getVariable ["EEM_sessionTitle", ""]), "sessRenameGo"] call EEM_fnc_dockPrompt;
        };
        case "sessRenameGo": {
            _r = [call EEM_fnc_actSid, _arg] call EEM_fnc_sessTitleSet;
            if (!(_r isEqualTo true)) exitWith { diag_log "[EEM] dockAct: sessRenameGo not sent (not host or admin, or an empty name)"; [(["dock.title.notHost"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            [(["dock.title.sent"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        // Manage in the console (People): a host pass, opened here or copied (fn_consolePass).
        case "consolePass": { ["ask", _arg] call EEM_fnc_consolePass; };
        case "consolePassEnd": { ["end"] call EEM_fnc_consolePass; };
        // Who may come in (People > Who may come in, fn_allow): host and session admins. The two
        // switches send what the server shows flipped; the screen follows lobby.state, not the click.
        case "allowLock": {
            _b = !(((["gates"] call EEM_fnc_allow) select 0) isEqualTo true);
            if (!(["set", "locked", _b] call EEM_fnc_allow)) exitWith { [(["dock.allow.notHost"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            [([(["dock.allow.askUnlock", "dock.allow.askLock"] select _b)] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        case "allowList": {
            if (!(["feat", "allowList"] call EEM_fnc_allow)) exitWith { [(["dock.allow.notHost"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            // Off: one click. On: said first when others are here, since they are not on the list
            // until someone adds them (they keep their place either way).
            if (((["gates"] call EEM_fnc_allow) select 1) isEqualTo true) exitWith { ["allowListGo", "off"] call EEM_fnc_dockAct; };
            _k = { (_x isEqualType createHashMap) && {!((_x getOrDefault ["clientId", ""]) isEqualTo (missionNamespace getVariable ["EEM_clientId", ""]))} } count (missionNamespace getVariable ["EEM_presenceCache", []]);
            if (_k == 0) exitWith { ["allowListGo", "on"] call EEM_fnc_dockAct; };
            [(["dock.confirm.listOn", _k] call EEM_fnc_tr), "allowListGo", "onAsk"] call EEM_fnc_dockConfirm;
        };
        case "allowListGo": {
            _b = _arg in ["on", "onAsk"];
            if (!(["set", "allowList", _b] call EEM_fnc_allow)) exitWith { [(["dock.allow.notHost"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            [([(["dock.allow.askListOff", "dock.allow.askListOn"] select _b)] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            // Then the offer to put everyone here on the list, a question of its own.
            if (_arg == "onAsk") then { [(["dock.confirm.addAll"] call EEM_fnc_tr), "allowAddAllGo", ""] call EEM_fnc_dockConfirm; };
        };
        case "allowAddAllGo": {
            _k = ["addAll"] call EEM_fnc_allow;
            if (_k == 0) exitWith { [(["dock.allow.addAllNone"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            [(["dock.allow.addAllSent", _k] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        // Add: the member selected in the People list, in one click (the server refuses a member
        // who proved no identity, and fn_allow says to send them an invite instead).
        case "allowAdd": {
            _k = [313890] call EEM_fnc_dockSel;
            if ((_k == "") || {(_k find "ban:") == 0}) exitWith { [(["dock.people.pick"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            if (_k == (missionNamespace getVariable ["EEM_clientId", ""])) exitWith { [(["dock.people.self"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            if (!(["send", "allow.add", _k] call EEM_fnc_allow)) exitWith { [(["dock.allow.notHost"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            [(["dock.allow.addSent", [_k] call EEM_fnc_dockPeerName] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        case "allowRemove": {
            _k = [314334] call EEM_fnc_dockSel;
            if (_k == "") exitWith { [(["dock.allow.pick"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            _name = "?";
            _a = uiNamespace getVariable ["EEM_allowState", []];
            if ((_a isEqualType []) && {(count _a) == 6}) then { { if ((_x select 0) isEqualTo _k) then { _name = _x select 1; }; } forEach (_a select 3); };
            [(["dock.confirm.allowRemove", _name] call EEM_fnc_tr), "allowRemoveGo", _k] call EEM_fnc_dockConfirm;
        };
        case "allowRemoveGo": {
            if (!(["send", "allow.remove", _arg] call EEM_fnc_allow)) exitWith { [(["dock.allow.notHost"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            [(["dock.allow.removeSent"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        case "allowInvite": {
            if (!(["send", "allow.invite"] call EEM_fnc_allow)) exitWith { [(["dock.allow.notHost"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            [(["dock.allow.inviting"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        case "allowRevoke": {
            _a = uiNamespace getVariable ["EEM_allowState", []];
            _k = 0;
            if ((_a isEqualType []) && {(count _a) == 6} && {(_a select 0) isEqualTo (call EEM_fnc_actSid)}) then { _k = _a select 4; };
            [(["dock.confirm.allowRevoke", _k] call EEM_fnc_tr), "allowRevokeGo", ""] call EEM_fnc_dockConfirm;
        };
        case "allowRevokeGo": {
            if (!(["send", "allow.revoke"] call EEM_fnc_allow)) exitWith { [(["dock.allow.notHost"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            uiNamespace setVariable ["EEM_allowShown", []];
            [(["dock.allow.revokeSent"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        // One thing to give a friend, copied alone: the code or one form of the address.
        case "copyForm": {
            _t = ["form", _arg] call EEM_fnc_dockInvite;
            if (_t == "") then {
                _k = "8090";
                _name = (missionNamespace getVariable ["EEM_menuUrl", ""]) splitString ":/";
                if ((count _name) > 2) then { _k = _name select 2; };
                _name = ["dock.copy.none.code", "dock.copy.none.ip", "dock.copy.none.local", "dock.copy.none.lan", "dock.copy.none.net"] select ((["code", "ip", "local", "lan", "net"] find _arg) max 0);
                [([_name, _k] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            } else {
                copyToClipboard _t;
                _name = ["dock.copy.what.code", "dock.copy.what.ip", "dock.copy.what.local", "dock.copy.what.lan", "dock.copy.what.net"] select ((["code", "ip", "local", "lan", "net"] find _arg) max 0);
                [(["dock.copy.done", [_name] call EEM_fnc_tr, _t] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            };
            diag_log text format ["[EEM] dockAct: copyForm %1 -> %2", _arg, ["nothing", "copied"] select (_t != "")];
        };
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
            // The host's code, or the one this member joined with: a private session needs it.
            if (_name != "") then { _k = ["code", _name] call EEM_fnc_dockInvite; };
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
        // Sync mission replaces everyone's mission with this one: asked first, in words, saying
        // when this scene is empty (fn_missionShareAsk). The server keeps the old content as a version.
        case "missionShare": {
            _r = all3DENEntities;
            _k = 0;
            { _k = _k + (count (_r param [_x, []])); } forEach [0, 2, 4, 5];
            [([_k, missionName] call EEM_fnc_missionShareAsk), "missionShareGo", missionName] call EEM_fnc_dockConfirm;
        };
        case "missionShareGo": { ["share"] call EEM_fnc_dockMissionShare; };
        case "missionKeep": { ["keep"] call EEM_fnc_dockMissionShare; };
        case "missionSave": { [] call EEM_fnc_dockMissionSave; };
        case "help": { [3] call EEM_fnc_dockTab; };
        case "codeSync": {
            _r = [false, false, false];
            if (!isNil "EEM_fnc_codeSyncInfo") then { _r = call EEM_fnc_codeSyncInfo; };
            // A member flips this PC's consent: whether the scripts the session shares run here.
            if (!((_r select 2) isEqualTo true)) exitWith {
                _b = !((["get"] call EEM_fnc_codeConsent) isEqualTo true);
                ["set", _b] call EEM_fnc_codeConsent;
                [([(["dock.code.keptOffNote"] call EEM_fnc_tr), (["dock.code.acceptedNote"] call EEM_fnc_tr)] select _b)] call EEM_fnc_dockNote;
            };
            _b = !((missionNamespace getVariable ["EEM_allowInitServer", false]) isEqualTo true);
            _r = ["EEM_fnc_codeSyncSet", [_b], "dock.hook.codeSync"] call EEM_fnc_dockHook;
            if (_r isEqualTo true) then {
                [(["dock.code.sent", [(["dock.code.wordOff"] call EEM_fnc_tr), (["dock.code.wordOn"] call EEM_fnc_tr)] select _b] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            };
        };
        // Credits page and the Help support line: a project link to the clipboard.
        case "copyLink": {
            _t = "";
            if (_arg == "website") then { _t = "https://edeneditor-multiplayer.netlify.app"; };
            if (_arg == "modcompat") then { _t = "https://edeneditor-multiplayer.netlify.app/docs/dev-mod-compat.html"; };
            if (_arg == "kofi") then { _t = "https://ko-fi.com/freeproject"; };
            if (_arg == "workshop") then { _t = "https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766"; };
            if (_arg == "github") then { _t = "https://github.com/FreeProject089/EdenEditorMultiplayer"; };
            if (_arg == "discord") then { _t = "https://discord.gg/9nv24TgwMu"; };
            // Where a problem goes after Discord: the Workshop's bug discussion, then GitHub issues.
            if (_arg == "steamBugs") then { _t = "https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/"; };
            if (_arg == "issues") then { _t = "https://github.com/FreeProject089/EdenEditorMultiplayer/issues"; };
            if (_t == "") exitWith { ["warn", "dock", "copyLink refused", ["arg", _arg, "why", "unknown link"]] call EEM_fnc_log; };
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
            // A kept-out row (ban:<id>) is not someone here.
            if ((_k find "ban:") == 0) then { _k = ""; };
            [_k] call EEM_fnc_dockGoto;
        };
        case "pingHere": { ["center"] call EEM_fnc_pingPlace; };
        case "pingMenu": { ["menu"] call EEM_fnc_pingPlace; };
        case "followSel": {
            _k = [313890] call EEM_fnc_dockSel;
            // A kept-out row (ban:<id>) is not someone here.
            if ((_k find "ban:") == 0) then { _k = ""; };
            if (_k == "") exitWith { [(["dock.people.pick"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            if (_k == (missionNamespace getVariable ["EEM_clientId", ""])) exitWith { [(["dock.people.self"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            if (_k isEqualTo (uiNamespace getVariable ["EEM_followCid", ""])) exitWith {
                [""] call EEM_fnc_memberFollow;
                [(["dock.follow.off"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            };
            _r = ["EEM_fnc_memberFollow", [_k], "dock.hook.follow"] call EEM_fnc_dockHook;
            if (_r isEqualTo true) then { [(["dock.follow.on", [_k] call EEM_fnc_dockPeerName] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
        };
        case "roleSel": {
            _k = [313890] call EEM_fnc_dockSel;
            // A kept-out row (ban:<id>) is not someone here.
            if ((_k find "ban:") == 0) then { _k = ""; };
            if (_k == "") exitWith { [(["dock.people.pick"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            if (_k == (missionNamespace getVariable ["EEM_clientId", ""])) exitWith { [(["dock.people.self"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            _t = "editor";
            { if ((_x isEqualType createHashMap) && {(_x getOrDefault ["clientId", ""]) isEqualTo _k}) then { _t = _x getOrDefault ["role", "editor"]; }; } forEach (missionNamespace getVariable ["EEM_presenceCache", []]);
            if (_t in ["host", "admin"]) exitWith { [(["dock.role.locked", [_k] call EEM_fnc_dockPeerName] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            _t = ["viewer", "editor"] select (_t == "viewer");
            uiNamespace setVariable ["EEM_dockRoleCid", _k];
            [(["dock.confirm.role", [_k] call EEM_fnc_dockPeerName, ([(["dock.role.viewer"] call EEM_fnc_tr), (["dock.role.editor"] call EEM_fnc_tr)] select (_t == "editor"))] call EEM_fnc_tr), "roleGo", _t] call EEM_fnc_dockConfirm;
        };
        case "roleGo": {
            _k = uiNamespace getVariable ["EEM_dockRoleCid", ""];
            _t = toLower _arg;
            if (!(_t in ["editor", "viewer"])) exitWith { ["warn", "dock", "roleGo refused", ["role", _t, "why", "not editor or viewer"]] call EEM_fnc_log; };
            _r = ["EEM_fnc_memberRole", [_k, _t], "dock.hook.role"] call EEM_fnc_dockHook;
            if (_r isEqualTo true) then { [(["dock.role.sent", [_k] call EEM_fnc_dockPeerName, ([(["dock.role.viewer"] call EEM_fnc_tr), (["dock.role.editor"] call EEM_fnc_tr)] select (_t == "editor"))] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
        };
        // A row of someone kept out after a kick carries "ban:" + client id (fn_dockRefresh, lobby.state bans).
        case "unbanSel": {
            _k = [313890] call EEM_fnc_dockSel;
            if ((_k find "ban:") != 0) exitWith { [(["dock.unban.pick"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            _k = _k select [4];
            [(["dock.confirm.unban", [_k] call EEM_fnc_banName] call EEM_fnc_tr), "unbanGo", _k] call EEM_fnc_dockConfirm;
        };
        case "unbanGo": {
            _r = ["EEM_fnc_memberUnban", [_arg], "dock.hook.kick"] call EEM_fnc_dockHook;
            if (_r isEqualTo true) then { [(["dock.unban.sent", [_arg] call EEM_fnc_banName] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
        };
        case "kickSel": {
            _k = [313890] call EEM_fnc_dockSel;
            if ((_k find "ban:") == 0) exitWith { ["unbanSel"] call EEM_fnc_dockAct; };
            if (_k == "") exitWith { [(["dock.people.pick"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            if (_k == (missionNamespace getVariable ["EEM_clientId", ""])) exitWith { [(["dock.people.self"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            [(["dock.confirm.kick", [_k] call EEM_fnc_dockPeerName] call EEM_fnc_tr), "kickGo", _k] call EEM_fnc_dockConfirm;
        };
        case "kickGo": {
            _r = ["EEM_fnc_memberKick", [_arg], "dock.hook.kick"] call EEM_fnc_dockHook;
            if (_r isEqualTo true) then { [(["dock.kick.sent", [_arg] call EEM_fnc_dockPeerName] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
        };
        // ---- branches: the two one-click flows, then the explicit controls
        case "mine": { [] call EEM_fnc_dockMine; };
        case "mergeMine": { ["fail"] call EEM_fnc_dockMerge; };
        case "resolveMain": { ["ours"] call EEM_fnc_dockMerge; };
        case "resolveMine": { ["theirs"] call EEM_fnc_dockMerge; };
        case "mergeRowMine": {
            _k = [314075] call EEM_fnc_dockSel;
            if (_k == "") exitWith { [(["dock.merge.rowPick"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            [_k, "theirs"] call EEM_fnc_dockMergeKinds;
            [(["dock.merge.rowSet", ["dock.merge.mine"] call EEM_fnc_tr] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        case "mergeRowMain": {
            _k = [314075] call EEM_fnc_dockSel;
            if (_k == "") exitWith { [(["dock.merge.rowPick"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            [_k, "ours"] call EEM_fnc_dockMergeKinds;
            [(["dock.merge.rowSet", ["dock.merge.theirs"] call EEM_fnc_tr] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        case "mergeApply": { [-1] call EEM_fnc_dockMergeKinds; };
        case "branchSwitch": {
            _k = [313898] call EEM_fnc_dockSel;
            if (_k == "") then {
                [(["act.pickBranch"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            } else {
                [(["dock.confirm.switch", _k] call EEM_fnc_tr), "branchSwitchGo", _k] call EEM_fnc_dockConfirm;
            };
        };
        case "branchSwitchGo": {
            _a = createHashMapFromArray [["name", _arg]];
            [ "branch.switch", _a, (["act.switching", _arg] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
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
                _t = missionNamespace getVariable ["EEM_branch", "main"];
                if (_k == "main") exitWith { [(["dock.delete.main"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
                if (_k == _t) exitWith { [(["dock.delete.current", _k] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
                [(["dock.confirm.delete", _k] call EEM_fnc_tr), "branchDeleteGo", _k] call EEM_fnc_dockConfirm;
            };
        };
        case "branchDeleteGo": {
            _a = createHashMapFromArray [["name", _arg]];
            [ "branch.delete", _a, (["act.deleting", _arg] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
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
                [(["dock.confirm.restore", _k] call EEM_fnc_tr), "restoreGo", _k] call EEM_fnc_dockConfirm;
            };
        };
        case "safetyBack": {
            _r = ["EEM_fnc_safetyRestore", [], "dock.hook.safety"] call EEM_fnc_dockHook;
            if (!(_r isEqualType [])) exitWith { ["warn", "dock", "safetyBack refused", ["why", "no list"]] call EEM_fnc_log; };
            if ((count _r) == 0) exitWith { [(["dock.safety.none"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            _a = _r select ((count _r) - 1);
            [(["dock.confirm.safety", _a select 5, _a select 1, _a select 4] call EEM_fnc_tr), "safetyBackGo", _a select 0] call EEM_fnc_dockConfirm;
        };
        case "safetyBackGo": {
            _r = ["EEM_fnc_safetyRestore", [_arg], "dock.hook.safety"] call EEM_fnc_dockHook;
            if (_r isEqualType 0) then { [(["dock.safety.done", _r] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
        };
        case "restoreShrinkGo": {
            if (isNil "EEM_fnc_restoreConfirm") exitWith { ["warn", "dock", "restoreShrinkGo refused", ["why", "EEM_fnc_restoreConfirm missing"]] call EEM_fnc_log; };
            ["yes"] call EEM_fnc_restoreConfirm;
            [(["cmd.restoring"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        case "restoreGo": {
            _a = createHashMapFromArray [["rev", parseNumber _arg]];
            [ "snapshot.restore", _a, (["cmd.restoring"] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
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
        // ---- a whole session in one file and back (fn_sessImport; the same file as the EEM app's).
        // Export: the mission is saved first (the dock's Save), then the server's archive is written
        // to the exports folder; the path is copied and Open folder is offered when it is there.
        case "sessExport": {
            if ((call EEM_fnc_actSid) == "") exitWith { [(["act.notInSession"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; diag_log "[EEM] dockAct: sessExport outside a session"; };
            [] call EEM_fnc_dockMissionSave;
            [(["exp.saving"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            ["exportHistory"] call EEM_fnc_dockAct;
        };
        case "sessImport": { ["begin"] call EEM_fnc_sessImport; };
        case "impOpen": {
            _k = [314283] call EEM_fnc_dockSel;
            if (_k == "") exitWith { [(["imp.pick"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            ["open", _k] call EEM_fnc_sessImport;
        };
        case "impPath": { [(["imp.pathTitle"] call EEM_fnc_tr), (["imp.pathHint"] call EEM_fnc_tr), "", "impPathGo"] call EEM_fnc_dockPrompt; };
        case "impPathGo": {
            if (isNil {uiNamespace getVariable "EEM_imp"}) then { ["begin"] call EEM_fnc_sessImport; };
            ["open", _arg] call EEM_fnc_sessImport;
        };
        case "impReplace": { ["go", "open"] call EEM_fnc_sessImport; };
        case "impNew": { ["go", "new"] call EEM_fnc_sessImport; };
        case "impCancel": { ["cancel"] call EEM_fnc_sessImport; };
        case "impVis": { ["vis"] call EEM_fnc_sessImport; };
        case "impSwap": { ["swapAsk"] call EEM_fnc_sessImport; };
        case "impSwapGo": {
            if (!(_arg isEqualTo (call EEM_fnc_actSid))) exitWith { [(["dock.confirm.expired"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; diag_log "[EEM] dockAct: impSwapGo for a session left meanwhile, dropped"; };
            ["go", "replace"] call EEM_fnc_sessImport;
        };
        case "exportOpenGo": {
            if ((toLower _arg) in ["yes", "y", "open", "ok"]) then { [] call EEM_fnc_exportOpen; };
        };
        // ---- problem report (page 7): the options live in uiNamespace EEM_reportOpts; fn_report is
        // the only way to the backend.
        case "reportView": { [7] call EEM_fnc_dockTab; };
        case "reportOpt": {
            _k = ["dumps", "mission", "perf"] find _arg;
            if (_k < 0) exitWith { ["warn", "dock", "reportOpt refused", ["arg", _arg, "why", "unknown"]] call EEM_fnc_log; };
            private _c = [[314228, 314230, 314232] select _k] call EEM_fnc_dockCtrl;
            if (isNull _c) exitWith { ["warn", "dock", "reportOpt refused", ["why", "box not found"]] call EEM_fnc_log; };
            private _o = uiNamespace getVariable ["EEM_reportOpts", createHashMap];
            _o set [_arg, cbChecked _c];
            uiNamespace setVariable ["EEM_reportOpts", _o];
        };
        case "reportOptFlip": {
            private _o = uiNamespace getVariable ["EEM_reportOpts", createHashMap];
            _o set [_arg, !((_o getOrDefault [_arg, false]) isEqualTo true)];
            uiNamespace setVariable ["EEM_reportOpts", _o];
        };
        case "reportCreate": {
            // false: one is already running (a second click, or the command line).
            if (!((["create", uiNamespace getVariable ["EEM_reportOpts", createHashMap]] call EEM_fnc_report) isEqualTo true)) then {
                [(["dock.rep.already"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            };
        };
        case "reportOpenFolder": { ["open"] call EEM_fnc_report; };
        case "reportCopyPath": {
            _t = (["state"] call EEM_fnc_report) select 1;
            if (_t == "") exitWith { ["warn", "dock", "reportCopyPath refused", ["why", "no report yet"]] call EEM_fnc_log; };
            copyToClipboard _t;
            [(["dock.rep.copied"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        case "reportCrashGo": {
            if ((toLower _arg) in ["yes", "y", "ok", "oui", "o"]) then {
                private _o = uiNamespace getVariable ["EEM_reportOpts", createHashMap];
                _o set ["dumps", true];
                uiNamespace setVariable ["EEM_reportOpts", _o];
                [7] call EEM_fnc_dockTab;
            } else {
                "EEM" callExtension ["crash.ack", []];
                [(["act.crashDismissed"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            };
        };
        case "backup": { [ "save.backup", createHashMap, (["act.backupDone"] call EEM_fnc_tr) ] call EEM_fnc_dockCall; };
        // ---- settings
        // Mod compatibility page (tab 5): one row per mod of uiNamespace EEM_dockAddonRows (fn_dockRefresh).
        case "addonToggle": {
            _r = uiNamespace getVariable ["EEM_dockAddonRows", []];
            _k = parseNumber _arg;
            if (!(_r isEqualType []) || {_k < 0} || {_k >= (count _r)}) exitWith { ["warn", "dock", "addonToggle refused", ["row", _arg, "why", "no row"]] call EEM_fnc_log; };
            _a = _r select _k;
            _t = _a getOrDefault ["id", ""];
            if (!(_t isEqualType "") || {_t == ""}) exitWith { [(["dock.ad.noSwitch"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            _b = !((_a getOrDefault ["enabled", true]) isEqualTo true);
            _r = ["EEM_fnc_compatAddonSet", [_t, _b], "dock.hook.compat"] call EEM_fnc_dockHook;
            if (!(_r isEqualTo true)) exitWith { ["warn", "dock", "addonToggle refused", ["addon", _t, "why", "not switched"]] call EEM_fnc_log; };
            _name = _a getOrDefault ["name", _t];
            [(["dock.ad.switched", _name, [(["dock.ad.off"] call EEM_fnc_tr), (["dock.ad.on"] call EEM_fnc_tr)] select _b] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        // The slot's checkbox: switch only when the box differs from the addon's state, so the
        // cbSetChecked of fn_dockRefresh never switches anything.
        case "addonCheck": {
            _r = uiNamespace getVariable ["EEM_dockAddonRows", []];
            _k = parseNumber _arg;
            if (!(_r isEqualType []) || {_k < 0} || {_k >= (count _r)}) exitWith { ["warn", "dock", "addonCheck refused", ["row", _arg, "why", "no row"]] call EEM_fnc_log; };
            private _c = [314208 + _k] call EEM_fnc_dockCtrl;
            if (isNull _c) exitWith { ["warn", "dock", "addonCheck refused", ["row", _arg, "why", "no box"]] call EEM_fnc_log; };
            _b = cbChecked _c;
            if (_b isEqualTo (((_r select _k) getOrDefault ["enabled", true]) isEqualTo true)) exitWith { diag_log text format ["[EEM] dockAct: addonCheck: row %1 already %2", _arg, _b]; };
            ["addonToggle", _arg] call EEM_fnc_dockAct;
        };
        // Settings > Command line: debug lines in the log (the same call as "log debug on|off").
        case "debugLogCheck": {
            private _c = [314245] call EEM_fnc_dockCtrl;
            if (isNull _c) exitWith { ["warn", "dock", "debugLogCheck refused", ["why", "no box"]] call EEM_fnc_log; };
            _b = cbChecked _c;
            if (_b isEqualTo ((uiNamespace getVariable ["EEM_logDebug", false]) isEqualTo true)) exitWith { diag_log text format ["[EEM] dockAct: debugLogCheck: already %1", _b]; };
            [["log", "debug", ["off", "on"] select _b]] call EEM_fnc_diagCmd;
            _t = ["dock.set.debugOff", "dock.set.debugOn"] select _b;
            [([_t] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        case "debugLogFlip": {
            _b = !((uiNamespace getVariable ["EEM_logDebug", false]) isEqualTo true);
            [["log", "debug", ["off", "on"] select _b]] call EEM_fnc_diagCmd;
            _t = ["dock.set.debugOff", "dock.set.debugOn"] select _b;
            [([_t] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        case "addonDiagCheck": {
            private _c = [314212] call EEM_fnc_dockCtrl;
            if (isNull _c) exitWith { ["warn", "dock", "addonDiagCheck refused", ["why", "no box"]] call EEM_fnc_log; };
            _b = cbChecked _c;
            if (_b isEqualTo ((missionNamespace getVariable ["EEM_compatDiag", false]) isEqualTo true)) exitWith { diag_log text format ["[EEM] dockAct: addonDiagCheck: already %1", _b]; };
            ["addonDiag"] call EEM_fnc_dockAct;
        };
        // ---- Not shared (page 6). A selection is also made by fn_dockLists when it refills the
        // list (lbSetCurSel fires onLBSelChanged), so the camera moves only for a new key.
        case "unsyncedSel": {
            _k = [314218] call EEM_fnc_dockSel;
            if (_k == "") exitWith { ["info", "dock", "unsyncedSel refused", ["why", "no row selected"]] call EEM_fnc_log; };
            if (_k isEqualTo (uiNamespace getVariable ["EEM_dockUnFocus", ""])) exitWith { diag_log text format ["[EEM] dockAct: unsyncedSel: %1 already shown", _k]; };
            uiNamespace setVariable ["EEM_dockUnFocus", _k];
            _a = createHashMap;
            { if ((_x getOrDefault ["key", ""]) isEqualTo _k) then { _a = _x; }; } forEach (uiNamespace getVariable ["EEM_dockUnRows", []]);
            if ((_a getOrDefault ["canFocus", false]) isEqualTo true) then { [_k] call EEM_fnc_unsyncedFocus; };
        };
        case "unsyncedAct": {
            _k = [314218] call EEM_fnc_dockSel;
            _a = createHashMap;
            { if ((_x getOrDefault ["key", ""]) isEqualTo _k) then { _a = _x; }; } forEach (uiNamespace getVariable ["EEM_dockUnRows", []]);
            _t = _a getOrDefault ["action", ""];
            diag_log text format ["[EEM] dockAct: unsyncedAct %1 for %2", _t, _k];
            if ((_t == "codeOn") && {!((missionNamespace getVariable ["EEM_myRole", ""]) isEqualTo "host")}) then {
                ["set", true] call EEM_fnc_codeConsent;
                _t = "";
            };
            if (_t == "codeOn") then {
                _b = [true] call EEM_fnc_codeSyncSet;
                if (_b isEqualTo true) then { [(["dock.un.done", (["dock.un.act.codeOn"] call EEM_fnc_tr)] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
            };
            if (_t == "installMod") then { [] call EEM_fnc_missingModsOpen; };
            if (_t == "addonOn") then {
                _name = _a getOrDefault ["addonId", ""];
                if (_name == "") then { [(["dock.ad.noSwitch"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
                if (_name != "") then {
                    _b = ["EEM_fnc_compatAddonSet", [_name, true], "dock.hook.compat"] call EEM_fnc_dockHook;
                    if (_b isEqualTo true) then { [(["dock.un.done", (["dock.un.act.addonOn"] call EEM_fnc_tr)] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
                };
            };
            if (_t == "authorDocs") then { ["copyLink", "modcompat"] call EEM_fnc_dockAct; };
            if ((_t == "follow") && {!isNil "EEM_fnc_worldFollow"}) then { [createHashMap] call EEM_fnc_worldFollow; };
        };
        case "unsyncedDismiss": {
            _k = [314218] call EEM_fnc_dockSel;
            _a = _k splitString "|";
            if ((count _a) < 2) exitWith { ["warn", "dock", "unsyncedDismiss refused", ["row", _k, "why", "not a scope|prop key"]] call EEM_fnc_log; };
            _b = [_a select 0, (_a select [1]) joinString "|"] call EEM_fnc_unsyncedClear;
            [(["dock.un.cleared", _b] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        case "unsyncedClearAll": {
            _b = [] call EEM_fnc_unsyncedClear;
            [(["dock.un.cleared", _b] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        case "prefUnsynced": { ["unsynced"] call EEM_fnc_dockPref; };
        // Editor preferences card: share mine, answer an offer, put mine back, mute offers.
        case "eprefShare": { call EEM_fnc_eprefShare; };
        case "eprefDo": { [_arg] call EEM_fnc_eprefAnswer; };
        case "addonPolicy": {
            if (!(_arg in ["off", "reviewed", "all"])) exitWith { ["warn", "dock", "addonPolicy refused", ["arg", _arg, "why", "not off, reviewed or all"]] call EEM_fnc_log; };
            _b = ((call EEM_fnc_actSid) != "") && {((missionNamespace getVariable ["EEM_joinCodeSid", ""]) isEqualTo (call EEM_fnc_actSid))};
            if (!_b) exitWith { [(["dock.ad.polHost"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            _r = ["EEM_fnc_compatPolicySet", [_arg], "dock.hook.compat"] call EEM_fnc_dockHook;
            _t = [(["eden.EEM_AdPolOff"] call EEM_fnc_tr), (["eden.EEM_AdPolRev"] call EEM_fnc_tr), (["eden.EEM_AdPolAll"] call EEM_fnc_tr)] select (["off", "reviewed", "all"] find _arg);
            if (_r isEqualTo true) then { [(["dock.ad.polSent", _t] call EEM_fnc_tr)] call EEM_fnc_dockNote; } else { [(["dock.ad.polHost"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
        };
        case "addonDiag": {
            _b = ["EEM_fnc_compatDiag", [], "dock.hook.compat"] call EEM_fnc_dockHook;
            if (_b isEqualType true) then { [(["dock.ad.diag", _b] call EEM_fnc_dockToggle)] call EEM_fnc_dockNote; };
        };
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
            _arg = trim _arg;
            if ((_arg != "") && {!([_arg] call EEM_fnc_urlValid)}) exitWith { [(["dock.addr.bad", _arg] call EEM_fnc_tr), 2] call EEM_fnc_dockNote; };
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
        // The licence, whole and scrollable, over the credits (main menu or Eden alike).
        case "licence": {
            _b = createDialog "RscDisplayEEMLicence";
            diag_log text format ["[EEM] dockAct: licence window opened=%1", _b];
        };
        case "licenceClose": { (findDisplay 313836) closeDisplay 2; };
        // The licence notice: OK records it as read (onUnload, fn_licenceNotice "seen").
        case "noticeOk": { (findDisplay 313837) closeDisplay 1; };
        // The Addons window, from the Eden panel or the main menu (fn_addonsLoad, fn_addonsAct).
        case "addonsDialog": {
            _b = createDialog "RscDisplayEEMAddons";
            diag_log text format ["[EEM] dockAct: Addons window opened=%1", _b];
        };
        case "addonsClose": { (findDisplay 313838) closeDisplay 2; };
        case "addons": { [_arg] call EEM_fnc_addonsAct; };
        case "addonsSel": { ["select"] call EEM_fnc_addonsAct; };
        case "setupAgain": { [] call EEM_fnc_setupOpen; };
        // First-start setup: "key-value" (fn_setupAct), "continue" to store and close.
        case "setup": {
            _k = _arg;
            _t = "";
            _b = _arg find "-";
            if (_b >= 0) then { _k = _arg select [0, _b]; _t = _arg select [_b + 1]; };
            if (_k == "copy") then { [_k, parseNumber _t] call EEM_fnc_setupAct; } else { [_k, _t] call EEM_fnc_setupAct; };
        };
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
            ["warn", "dock", "unknown action", ["act", _id]] call EEM_fnc_log;
        };
    };
    if (is3DEN) then { [] call EEM_fnc_dockRefresh; };
    true
