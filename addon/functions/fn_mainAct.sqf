    // Buttons of the main-menu EEM screen (RscDisplayEEMMain), reached through fn_dockAct.
    //   [id, promptText] call EEM_fnc_mainAct  ->  true
    params [["_id", "", [""]], ["_arg", "", [""]]];
    private _d = uiNamespace getVariable ["EEM_mmDisplay", displayNull];
    private _w = "";
    private _sid = "";
    private _pw = 0;
    private _url = "";
    private _last = [];
    private _r = createHashMap;
    private _lb = controlNull;
    private _sel = -1;
    private _worlds = uiNamespace getVariable ["EEM_mmWorlds", createHashMap];
    if (!(_worlds isEqualType createHashMap)) then { _worlds = createHashMap; };
    if (!isNull _d) then {
        _lb = _d displayCtrl 313992;
        _sel = lbCurSel _lb;
        if (_sel >= 0) then { _w = _lb lbData _sel; };
        _lb = _d displayCtrl 313991;
        _sel = lbCurSel _lb;
        if (_sel >= 0) then { _sid = _lb lbData _sel; _pw = _lb lbValue _sel; };
    };
    private _connected = (missionNamespace getVariable ["EEM_connected", false]) isEqualTo true;
    switch (_id) do {
        case "mmConnect": {
            if ((count ([uiNamespace getVariable ["EEM_mmExt", ""]] call EEM_fnc_extBlocked)) == 2) exitWith {
                diag_log "[EEM] mainAct: Connect without the extension, nothing tried";
                ["main.noExt"] call EEM_fnc_mainNote;
            };
            if (_connected) then {
                ["main.asking"] call EEM_fnc_mainNote;
                ["sessions"] call EEM_fnc_dockQuery;
            } else {
                [_d] call EEM_fnc_mainStart;
                ["main.connecting", missionNamespace getVariable ["EEM_menuUrl", ""]] call EEM_fnc_mainNote;
            };
        };
        case "mmRefresh": {
            if (_connected) then {
                ["main.asking"] call EEM_fnc_mainNote;
                ["sessions"] call EEM_fnc_dockQuery;
            } else {
                ["main.notConnected"] call EEM_fnc_mainNote;
            };
        };
        case "mmJoin": {
            if (_sid == "") exitWith { ["main.pickSession"] call EEM_fnc_mainNote; };
            uiNamespace setVariable ["EEM_mmJoinSid", _sid];
            if (_pw == 1) then {
                [(["act.pw.title"] call EEM_fnc_tr), (["act.pw.hint"] call EEM_fnc_tr), "", "mmJoinPwGo"] call EEM_fnc_dockPrompt;
            } else {
                ["join", _worlds getOrDefault [_sid, _w], _sid, "", ""] call EEM_fnc_mainIntent;
            };
        };
        case "mmJoinPwGo": {
            _sid = uiNamespace getVariable ["EEM_mmJoinSid", ""];
            ["join", _worlds getOrDefault [_sid, _w], _sid, "", _arg] call EEM_fnc_mainIntent;
        };
        case "mmJoinCode": { [(["main.code.title"] call EEM_fnc_tr), (["main.code.hint"] call EEM_fnc_tr), "", "mmJoinCodeGo"] call EEM_fnc_dockPrompt; };
        case "mmJoinCodeGo": {
            if ((trim _arg) == "") exitWith { ["main.noCode"] call EEM_fnc_mainNote; };
            // The box takes a code, a whole invite line (addresses, code or session, invite) or an
            // invite alone (eeml_...), which then goes with the session picked in the list.
            _r = ["parse", _arg] call EEM_fnc_dockInvite;
            if (!(_r isEqualType createHashMap)) then { _r = createHashMap; };
            private _key = _r getOrDefault ["invite", ""];
            private _code = _r getOrDefault ["code", ""];
            private _psid = _r getOrDefault ["sid", ""];
            _url = "";
            if ((count (_r getOrDefault ["urls", []])) > 0) then { _url = (_r get "urls") select 0; };
            // No invite: a code, or a whole invite line with its address (it used to go out as one
            // long code). Text the parser finds nothing in is sent as the code it was meant to be.
            if (_key == "") exitWith {
                if ((_code == "") && {_psid == ""}) then { _code = trim _arg; };
                if (_psid != "") then { _w = _worlds getOrDefault [_psid, _w]; };
                ["join", _w, _psid, _code, "", _url] call EEM_fnc_mainIntent;
            };
            if ((_code == "") && {_psid == ""}) then { _psid = _sid; };
            if ((_code == "") && {_psid == ""}) exitWith {
                diag_log "[EEM] mainAct: an invite without a code or a session, and none picked in the list";
                ["main.inviteNeedSession"] call EEM_fnc_mainNote;
            };
            ["pend", _key] call EEM_fnc_allow;
            if (_psid != "") then { _w = _worlds getOrDefault [_psid, _w]; };
            diag_log text format ["[EEM] mainAct: join with an invite (session=%1, by code=%2, address given=%3)", _psid, _code != "", _url != ""];
            ["join", _w, _psid, _code, "", _url] call EEM_fnc_mainIntent;
        };
        case "mmRejoin": {
            // The profile keeps [url, sessionId, title, world] of the last session (fn_lastSessionNote).
            _last = profileNamespace getVariable ["EEM_lastSession", []];
            if (!(_last isEqualType []) || {(count _last) < 4}) exitWith { ["main.noLast"] call EEM_fnc_mainNote; };
            _url = _last select 0;
            _sid = _last select 1;
            _w = _last select 3;
            if (!(_url isEqualType "")) then { _url = ""; };
            if (!(_w isEqualType "")) then { _w = ""; };
            if ((!(_sid isEqualType "")) || {_sid == ""}) exitWith { ["main.noLast"] call EEM_fnc_mainNote; };
            ["join", _w, _sid, "", "", _url] call EEM_fnc_mainIntent;
        };
        case "mmHost": { ["host", _w, "", "", ""] call EEM_fnc_mainIntent; };
        case "mmEden": { ["solo", _w, "", "", ""] call EEM_fnc_mainIntent; };
        case "mmServer": { [(["act.server.title"] call EEM_fnc_tr), (["act.server.hint"] call EEM_fnc_tr), (missionNamespace getVariable ["EEM_menuUrl", ""]), "mmServerGo"] call EEM_fnc_dockPrompt; };
        case "mmServerGo": {
            // Drop the listen socket first: actServerSet would otherwise reconnect through the Eden path.
            [] call EEM_fnc_mainStop;
            _r = [createHashMapFromArray [["url", _arg]]] call EEM_fnc_actServerSet;
            if ((_r getOrDefault ["ok", false]) isEqualTo true) then {
                ["mode", _arg] call EEM_fnc_srvPick;
                missionNamespace setVariable ["EEM_mmQueriedAt", -100];
                [_d] call EEM_fnc_mainStart;
                ["main.serverSaved", missionNamespace getVariable ["EEM_menuUrl", ""]] call EEM_fnc_mainNote;
            } else {
                uiNamespace setVariable ["EEM_mmNote", _r getOrDefault ["message", "refused"]];
            };
        };
        case "mmCmd": { [(["main.cmd.title"] call EEM_fnc_tr), "connect, sessions, join <code>, help, lang ...", "", "cmd"] call EEM_fnc_dockPrompt; };
        case "mmClose": {
            if (!isNull _d) then { _d closeDisplay 2; };
        };
        default { diag_log text format ["[EEM] mainAct: unknown id %1, nothing done", _id]; };
    };
    [] call EEM_fnc_mainScreenRefresh;
    true
