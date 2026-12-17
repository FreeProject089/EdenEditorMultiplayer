    // Carries out the launch intent inside Eden: right terrain first, then host or join.
    //   [] spawn EEM_fnc_intentApply   (init3DEN starts it after netConnect)
    // Waits use uiSleep: sim-time sleep stalls in Eden while frames still run (AGENTS.md §4.27).
    // The intent stays pending only while Eden is being reopened on another terrain.
    private _i = uiNamespace getVariable ["EEM_intent", createHashMap];
    if (!(_i isEqualType createHashMap)) exitWith { diag_log "[EEM] intentApply: no intent map"; };
    if (!(uiNamespace getVariable ["EEM_intentPending", false])) exitWith { diag_log "[EEM] intentApply: nothing pending"; };
    uiNamespace setVariable ["EEM_intentStage", "wait-eden"];
    uiNamespace setVariable ["EEM_intentApplyAt", diag_tickTime];
    private _role = _i getOrDefault ["role", "host"];
    private _url = [] call EEM_fnc_serverUrl;
    private _w0 = diag_tickTime;
    waitUntil { uiSleep 0.1; (!isNull (findDisplay 313)) || {(diag_tickTime - _w0) > 40} };
    uiSleep 1;
    diag_log "[EEM] launch: eden-open";
    uiNamespace setVariable ["EEM_intentStage", "plan"];
    private _wantW = _i getOrDefault ["world", ""];
    private _cnt = 0;
    // Counted unscheduled (isNil with code), so the scene cannot change halfway through.
    isNil { { _cnt = _cnt + (count _x); } forEach all3DENEntities; };
    private _tries = uiNamespace getVariable ["EEM_worldSwitchTries", 0];
    private _instR = [_wantW] call EEM_fnc_intentWorld;
    private _inst = _instR select 0;
    private _plan = [_wantW, worldName, _cnt, _tries, _inst] call EEM_fnc_intentWorldPlan;
    diag_log text format ["[EEM] intentApply: world plan=%1 want=%2 have=%3 entities=%4 tries=%5 installed=%6", _plan, _wantW, worldName, _cnt, _tries, _inst];
    private _go = true;
    if (_plan == "switch") then {
        _go = false;
        uiNamespace setVariable ["EEM_intentStage", "switch"];
        uiNamespace setVariable ["EEM_worldSwitchTries", _tries + 1];
        private _ms = ["intent.worldSwitch", _wantW, worldName] call EEM_fnc_tr;
        [_ms, 0] call EEM_fnc_menuSay;
        uiSleep 2;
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
        uiNamespace setVariable ["EEM_intentStage", "ask"];
        private _ma = ["intent.worldAsk", _wantW, worldName] call EEM_fnc_tr;
        [_ma, 1] call EEM_fnc_menuSay;
        systemChat _ma;
        diag_log text format ["[EEM] launch: failed world-ask | Eden is on %1, the session needs %2, the scenario holds work", worldName, _wantW];
        diag_log "[EEM] intentApply: the scenario holds entities, not discarded; the intent stays pending, the launcher offers Retry";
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
    // A saved mission named by the intent is opened first, so the session is made from it.
    uiNamespace setVariable ["EEM_intentStage", "mission"];
    private _mplan = [_i] call EEM_fnc_intentMission;
    diag_log text format ["[EEM] intentApply: mission plan=%1", _mplan];
    if (_role == "solo") exitWith {
        uiNamespace setVariable ["EEM_worldSwitchTries", 0];
        uiNamespace setVariable ["EEM_intentPending", false];
        uiNamespace setVariable ["EEM_intentStage", "done"];
        diag_log "[EEM] intentApply: role=solo, Eden only: no session requested";
    };
    if (_role == "server") exitWith {
        uiNamespace setVariable ["EEM_worldSwitchTries", 0];
        ["apply"] call EEM_fnc_intentRequest;
        uiNamespace setVariable ["EEM_intentStage", "done"];
        diag_log "[EEM] intentApply: role=server, server config applied";
    };
    uiNamespace setVariable ["EEM_intentStage", "wait-socket"];
    diag_log text format ["[EEM] intentApply: start role=%1 server=%2", _role, _url];
    private _t0 = diag_tickTime;
    // A server on this PC (loopback address): the intent's port can be stale (the app wrote 8091 on
    // older machines, the game's server takes the first free port from 8090) and nobody may have
    // started one yet (Host from the main menu). After 6 s without a socket, the server that runs
    // here is found (app or game, fn_localEnsure) and, to host, started. Two-PC run of 2026-12-14:
    // "socket never came up (tcp connect failed to 127.0.0.1:8091)" with nothing running.
    private _lpu = toLower _url;
    if ((_role in ["host", "join"]) && {((_lpu find "://127.0.0.1") >= 0) || {(_lpu find "://localhost") >= 0}}) then {
        waitUntil { uiSleep 0.1; (missionNamespace getVariable ["EEM_wsConfirmed", false]) || {(diag_tickTime - _t0) > 6} || {!(uiNamespace getVariable ["EEM_intentPending", false])} };
        if ((uiNamespace getVariable ["EEM_intentPending", false]) && {!(missionNamespace getVariable ["EEM_wsConfirmed", false])}) then {
            uiNamespace setVariable ["EEM_intentStage", "local-server"];
            private _le = [_role == "host", _url] call EEM_fnc_localEnsure;
            diag_log text format ["[EEM] intentApply: no socket on %1 after 6 s, server of this PC -> %2", _url, _le];
            if ((_le select 0) != "") then { _url = _le select 0; };
            if ((_le select 0) == "") then { [(["main.local.fail", _le select 1] call EEM_fnc_tr), 2] call EEM_fnc_menuSay; };
            uiNamespace setVariable ["EEM_intentStage", "wait-socket"];
            _t0 = diag_tickTime;
        };
    };
    waitUntil { uiSleep 0.1; (missionNamespace getVariable ["EEM_wsConfirmed", false]) || {(diag_tickTime - _t0) > 25} || {!(uiNamespace getVariable ["EEM_intentPending", false])} };
    if (!(uiNamespace getVariable ["EEM_intentPending", false])) then {
        diag_log "[EEM] intentApply: the request was already sent by the frame watchdog (fn_launchWatch)";
    };
    if ((uiNamespace getVariable ["EEM_intentPending", false]) && {!(missionNamespace getVariable ["EEM_wsConfirmed", false])}) exitWith {
        uiNamespace setVariable ["EEM_intentPending", false];
        uiNamespace setVariable ["EEM_intentStage", "failed"];
        private _why = missionNamespace getVariable ["EEM_wsErr", ""];
        private _m = ["act.unreachable", _url] call EEM_fnc_tr;
        diag_log text format ["[EEM] intentApply: FAILED, socket never came up (%1) %2", _why, _url];
        diag_log text format ["[EEM] launch: failed server-unreachable | %1 %2", _url, _why];
        // A failed intent stops choosing the server (fn_serverUrl): the person's address or the default.
        _i set ["serverUrl", ""];
        systemChat _m;
        [_m, 2] call EEM_fnc_menuSay;
    };
    if (uiNamespace getVariable ["EEM_intentPending", false]) then { ["apply"] call EEM_fnc_intentRequest; };
    private _t1 = diag_tickTime;
    waitUntil { uiSleep 0.1; (missionNamespace getVariable ["EEM_joined", false]) || {(diag_tickTime - _t1) > 15} };
    if (missionNamespace getVariable ["EEM_joined", false]) then {
        uiNamespace setVariable ["EEM_intentStage", "done"];
        private _sid2 = missionNamespace getVariable ["EEM_sessionId", ""];
        diag_log text format ["[EEM] intentApply: IN SESSION %1 (role=%2)", _sid2, _role];
        // The server that worked keeps being the one this game dials, until the person picks another.
        uiNamespace setVariable ["EEM_intentUrlLive", missionNamespace getVariable ["EEM_menuUrl", ""]];
        diag_log text format ["[EEM] launch: in-session %1", _sid2];
        private _st2 = ["msg.inSession", _sid2] call EEM_fnc_tr;
        [ "session", _st2, _sid2 ] call EEM_fnc_stateNotify;
    } else {
        uiNamespace setVariable ["EEM_intentStage", "failed"];
        private _m2 = ["panel.sessions.noReply"] call EEM_fnc_tr;
        diag_log "[EEM] intentApply: no answer from the server within 15 s";
        diag_log "[EEM] launch: failed no-answer | the server did not answer within 15 s";
        _i set ["serverUrl", ""];
        systemChat _m2;
        [_m2, 2] call EEM_fnc_menuSay;
    };
    true
