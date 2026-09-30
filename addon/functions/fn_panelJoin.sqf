    // Ask the server to place this client in a session, by id or by code.
    //
    //   [sessionId, code, password] call EEM_fnc_panelJoin
    //
    // One of sessionId / code is required. The server checks the password, the
    // player limit, the version and the mods; this only builds the request. The
    // password is sent and never logged.
    //
    // EEM_sessionId is NOT set here. A wrong password or a full room would leave
    // the client believing it was in a session it is not in. The tap
    // (fn_panelTap) records the session when the server's session.state arrives.
    params [["_sid", "", [""]], ["_code", "", [""]], ["_pass", "", [""]]];
    private _on = missionNamespace getVariable ["EEM_connected", false];
    if !(_on isEqualType false) then { _on = false; };
    if (!_on) exitWith {
        [(["panel.msg.needConnection"] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
        createHashMapFromArray [["ok", false], ["error", "offline"], ["msg", (["panel.msg.needConnection"] call EEM_fnc_tr)]]
    };
    if ((_sid == "") && {_code == ""}) exitWith {
        diag_log "[EEM] panelJoin: neither a session id nor a code was given";
        createHashMapFromArray [["ok", false], ["error", "bad-request"]]
    };
    private _name = call EEM_fnc_myName;
    private _cid = missionNamespace getVariable ["EEM_clientId", ""];
    private _ev = missionNamespace getVariable ["EEM_eemVersion", "0.0.0"];
    private _av = missionNamespace getVariable ["EEM_armaVersion", "0.0.0"];
    // Same session as the one already applied: resume from the last revision.
    // A different one starts from nothing, or the server would send only the tail.
    private _since = 0;
    private _cur = missionNamespace getVariable ["EEM_sessionId", ""];
    if ((_sid != "") && {_sid == _cur}) then { _since = missionNamespace getVariable ["EEM_lastApplied", 0]; };
    private _m = createHashMapFromArray [["v", 1], ["kind", "session.join"], ["clientId", _cid], ["name", _name], ["eemVersion", _ev], ["armaVersion", _av], ["caps", ["frag"]], ["since", _since]];
    if (_sid != "") then { _m set ["sessionId", _sid]; };
    // Rejoining the room this client already holds a slot in: present the
    // resume token (a host/admin slot cannot be re-entered without it). A join by
    // code names no session yet, so it carries none - and needs none.
    [_m, _sid] call EEM_fnc_identityAttach;
    if (_code != "") then { _m set ["code", _code]; };
    if (_pass != "") then { _m set ["password", _pass]; };
    ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] panelJoin: join requested (id=%1, by code=%2, password=%3)", _sid, _code != "", _pass != ""];
    [(["panel.msg.joining"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    createHashMapFromArray [["ok", true]]
