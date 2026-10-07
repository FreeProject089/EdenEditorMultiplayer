    // Carry out the launcher's intent INSIDE Eden: connect, then host or join.
    //
    //   [] spawn EEM_fnc_intentApply        (scheduled; init3DEN starts it after netConnect)
    //
    // The transport is already started by init3DEN, pointed at the intent's server
    // (EEM_fnc_serverUrl) in listen mode. This waits until the socket is really up
    // (EEM_wsConfirmed, not just EEM_connected), then sends the same request the
    // panel's Host / Join button sends, and waits for the server's answer
    // (EEM_joined). Every outcome is logged and shown; nothing here is silent.
    // The intent is consumed once a decision is final (it stays pending only while Eden
    // is being restarted on the right terrain), so it is never retried by surprise.
    private _i = uiNamespace getVariable ["EEM_intent", createHashMap];
    if (!(_i isEqualType createHashMap)) exitWith { diag_log "[EEM] intentApply: no intent map"; };
    if (!(uiNamespace getVariable ["EEM_intentPending", false])) exitWith { diag_log "[EEM] intentApply: nothing pending"; };
    private _role = _i getOrDefault ["role", "host"];
    private _url = [] call EEM_fnc_serverUrl;
    // Terrain first. The launcher's world is ignored when Eden was already open on the
    // profile's last terrain (measured 2026-10-06), and a join on the wrong terrain is
    // refused by the server. The intent stays PENDING (uiNamespace) across the Eden
    // restart; it is consumed only once a decision is final. Every branch logs.
    private _w0 = diag_tickTime;
    waitUntil { (!isNull (findDisplay 313)) || {(diag_tickTime - _w0) > 40} };
    sleep 1;
    diag_log "[EEM] launch: eden-open";
    private _wantW = _i getOrDefault ["world", ""];
    private _cnt = 0;
    isNil { { _cnt = _cnt + (count _x); } forEach all3DENEntities; };
    private _tries = uiNamespace getVariable ["EEM_worldSwitchTries", 0];
    private _instR = [_wantW] call EEM_fnc_intentWorld;
    private _inst = _instR select 0;
    private _plan = [_wantW, worldName, _cnt, _tries, _inst] call EEM_fnc_intentWorldPlan;
    diag_log text format ["[EEM] intentApply: world plan=%1 want=%2 have=%3 entities=%4 tries=%5 installed=%6", _plan, _wantW, worldName, _cnt, _tries, _inst];
    private _go = true;
    if (_plan == "switch") then {
        _go = false;
        uiNamespace setVariable ["EEM_worldSwitchTries", _tries + 1];
        private _ms = ["intent.worldSwitch", _wantW, worldName] call EEM_fnc_tr;
        [_ms, 0] call EEM_fnc_menuSay;
        sleep 2;
        private _left = [] call EEM_fnc_edenLeave;
        diag_log text format ["[EEM] intentApply: switching terrain %1 -> %2, attempt %3, close issued=%4; intent kept pending", worldName, _wantW, _tries + 1, _left];
        if (!_left) then {
            uiNamespace setVariable ["EEM_intentPending", false];
            private _mg = ["intent.worldGiveup", _wantW] call EEM_fnc_tr;
            [_mg, 2] call EEM_fnc_menuSay;
            diag_log text format ["[EEM] launch: failed world-switch-failed | could not close Eden to open %1", _wantW];
        };
    };
    if (_plan == "ask") then {
        _go = false;
        private _ma = ["intent.worldAsk", _wantW, worldName] call EEM_fnc_tr;
        [_ma, 1] call EEM_fnc_menuSay;
        systemChat _ma;
        diag_log text format ["[EEM] launch: failed world-ask | Eden is on %1, the session needs %2, the scenario holds work", worldName, _wantW];
        diag_log "[EEM] intentApply: the scenario holds entities, NOT discarded; the intent stays PENDING in memory, the launcher offers Retry";
    };
    if ((_plan == "giveup") || {_plan == "missing"}) then {
        private _key = "intent.worldGiveup";
        private _fcode = "world-giveup";
        if (_plan == "missing") then { _key = "intent.worldMissing"; _fcode = "world-missing"; };
        private _mk = [_key, _wantW] call EEM_fnc_tr;
        [_mk, 2] call EEM_fnc_menuSay;
        systemChat _mk;
        diag_log text format ["[EEM] launch: failed %1 | terrain %2, Eden is on %3, role %4", _fcode, _wantW, worldName, _role];
        if (_role != "host") then {
            _go = false;
            uiNamespace setVariable ["EEM_intentPending", false];
            diag_log text format ["[EEM] intentApply: plan=%1 and role=%2: not joining a session on the wrong terrain", _plan, _role];
        } else {
            diag_log text format ["[EEM] intentApply: plan=%1, hosting anyway on %2 (the server records the terrain)", _plan, worldName];
        };
    };
    if (!_go) exitWith { diag_log "[EEM] intentApply: stopped before the session request (see the plan line above)"; };
    if (_role == "solo") exitWith {
        uiNamespace setVariable ["EEM_worldSwitchTries", 0];
        uiNamespace setVariable ["EEM_intentPending", false];
        diag_log "[EEM] intentApply: role=solo, Eden only: no session requested";
    };
    uiNamespace setVariable ["EEM_worldSwitchTries", 0];
    uiNamespace setVariable ["EEM_intentPending", false];
    diag_log text format ["[EEM] intentApply: start role=%1 server=%2", _role, _url];
    private _t0 = diag_tickTime;
    waitUntil { (missionNamespace getVariable ["EEM_wsConfirmed", false]) || {(diag_tickTime - _t0) > 25} };
    if (!(missionNamespace getVariable ["EEM_wsConfirmed", false])) exitWith {
        private _why = missionNamespace getVariable ["EEM_wsErr", ""];
        private _m = ["act.unreachable", _url] call EEM_fnc_tr;
        diag_log text format ["[EEM] intentApply: FAILED, socket never came up (%1) %2", _why, _url];
        diag_log text format ["[EEM] launch: failed server-unreachable | %1 %2", _url, _why];
        systemChat _m;
        [_m, 2] call EEM_fnc_menuSay;
    };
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
        diag_log text format ["[EEM] launch: failed refused | %1", _em];
        systemChat _em;
        [_em, 2] call EEM_fnc_menuSay;
    };
    private _t1 = diag_tickTime;
    waitUntil { (missionNamespace getVariable ["EEM_joined", false]) || {(diag_tickTime - _t1) > 15} };
    if (missionNamespace getVariable ["EEM_joined", false]) then {
        private _sid2 = missionNamespace getVariable ["EEM_sessionId", ""];
        diag_log text format ["[EEM] intentApply: IN SESSION %1 (role=%2)", _sid2, _role];
        diag_log text format ["[EEM] launch: in-session %1", _sid2];
        private _st2 = ["msg.inSession", _sid2] call EEM_fnc_tr;
        [ "session", _st2, _sid2 ] call EEM_fnc_stateNotify;
    } else {
        private _m2 = ["panel.sessions.noReply"] call EEM_fnc_tr;
        diag_log "[EEM] intentApply: no answer from the server within 15 s";
        diag_log "[EEM] launch: failed no-answer | the server did not answer within 15 s";
        systemChat _m2;
        [_m2, 2] call EEM_fnc_menuSay;
    };
    true
