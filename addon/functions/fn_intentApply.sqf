    // Carry out the launcher's intent INSIDE Eden: connect, then host or join.
    //
    //   [] spawn EEM_fnc_intentApply        (scheduled; init3DEN starts it after netConnect)
    //
    // The transport is already started by init3DEN, pointed at the intent's server
    // (EEM_fnc_serverUrl) in listen mode. This waits until the socket is really up
    // (EEM_wsConfirmed, not just EEM_connected), then sends the same request the
    // panel's Host / Join button sends, and waits for the server's answer
    // (EEM_joined). Every outcome is logged and shown; nothing here is silent.
    // The intent is consumed whatever happens, so it is never retried by surprise.
    private _i = uiNamespace getVariable ["EEM_intent", createHashMap];
    if (!(_i isEqualType createHashMap)) exitWith { diag_log "[EEM] intentApply: no intent map"; };
    if (!(uiNamespace getVariable ["EEM_intentPending", false])) exitWith { diag_log "[EEM] intentApply: nothing pending"; };
    uiNamespace setVariable ["EEM_intentPending", false];
    private _role = _i getOrDefault ["role", "host"];
    private _url = [] call EEM_fnc_serverUrl;
    diag_log text format ["[EEM] intentApply: start role=%1 server=%2", _role, _url];
    private _t0 = diag_tickTime;
    waitUntil { (missionNamespace getVariable ["EEM_wsConfirmed", false]) || {(diag_tickTime - _t0) > 25} };
    if (!(missionNamespace getVariable ["EEM_wsConfirmed", false])) exitWith {
        private _why = missionNamespace getVariable ["EEM_wsErr", ""];
        private _m = ["act.unreachable", _url] call EEM_fnc_tr;
        diag_log text format ["[EEM] intentApply: FAILED, socket never came up (%1) %2", _why, _url];
        systemChat _m;
        [_m, 2] call EEM_fnc_menuSay;
    };
    waitUntil { (!isNull (findDisplay 313)) || {(diag_tickTime - _t0) > 40} };
    private _res = createHashMap;
    if (_role == "join") then {
        private _a = createHashMapFromArray [["password", _i getOrDefault ["password", ""]]];
        private _sid = _i getOrDefault ["sessionId", ""];
        private _code = _i getOrDefault ["code", ""];
        if (_sid != "") then { _a set ["sessionId", _sid]; };
        if ((_sid == "") && {_code != ""}) then { _a set ["code", _code]; };
        _res = [_a] call EEM_fnc_actLobbyJoin;
    } else {
        private _a = createHashMapFromArray [["title", _i getOrDefault ["title", ""]], ["visibility", _i getOrDefault ["visibility", "public"]], ["password", _i getOrDefault ["password", ""]], ["maxPlayers", _i getOrDefault ["maxPlayers", 8]]];
        _res = [_a] call EEM_fnc_actLobbyCreate;
    };
    if (!((_res getOrDefault ["ok", false]) isEqualTo true)) exitWith {
        private _em = _res getOrDefault ["message", "request refused"];
        diag_log text format ["[EEM] intentApply: request refused: %1", _em];
        systemChat _em;
        [_em, 2] call EEM_fnc_menuSay;
    };
    private _t1 = diag_tickTime;
    waitUntil { (missionNamespace getVariable ["EEM_joined", false]) || {(diag_tickTime - _t1) > 15} };
    if (missionNamespace getVariable ["EEM_joined", false]) then {
        private _sid2 = missionNamespace getVariable ["EEM_sessionId", ""];
        diag_log text format ["[EEM] intentApply: IN SESSION %1 (role=%2)", _sid2, _role];
        systemChat (["msg.sessionCreated", _sid2] call EEM_fnc_tr);
    } else {
        private _m2 = ["panel.sessions.noReply"] call EEM_fnc_tr;
        diag_log "[EEM] intentApply: no answer from the server within 15 s";
        systemChat _m2;
        [_m2, 2] call EEM_fnc_menuSay;
    };
    true
