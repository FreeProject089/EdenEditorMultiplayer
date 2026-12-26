    // A session that will not have this PC: removed by its host (`kicked`), kept out after that
    // (`banned` on a join), or an id the server does not show to strangers (`unknown-session` on a
    // join: a private session's id and an id that does not exist get the same answer, 0.7.0).
    //   [why, message] call EEM_fnc_sessionRefused  ->  true when handled, false when not a join answer
    // kicked / banned: the socket is closed on purpose (extension "disconnect"), else the extension
    // replays the join at each reconnect and the server answers "banned" in a loop. The last-session
    // record is forgotten when it names that session, so Rejoin is not offered for it. One plain
    // message, no retry. unknown-session is only a join answer while a join is pending (fn_actLobbyJoin,
    // fn_netConnect set EEM_joinAsk): a dock query on a session this PC is not in answers the same.
    params [["_why", "", [""]], ["_m", createHashMap, [createHashMap]]];
    private _ask = missionNamespace getVariable ["EEM_joinAsk", []];
    if (!(_ask isEqualType []) || {(count _ask) < 2}) then { _ask = ["", -1000]; };
    private _sid = _m getOrDefault ["sessionId", ""];
    if (!(_sid isEqualType "") || {_sid == ""}) then { _sid = _ask select 0; };
    if (!(_sid isEqualType "")) then { _sid = ""; };
    private _pending = ((diag_tickTime - (_ask select 1)) < 30) && {!((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true)};
    if ((_why == "unknown-session") && {!_pending}) exitWith {
        diag_log text format ["[EEM] sessionRefused: unknown-session outside a join (a query or a replayed join of %1), left to the error handlers", _sid];
        false
    };
    // banned is always final, pending join or not: a join the extension replays after a lost
    // `kicked` frame gets it too, and must stop the replay as well.
    missionNamespace setVariable ["EEM_joinAsk", []];
    // The Rejoin record of that session goes: it would only get the same answer.
    private _last = profileNamespace getVariable ["EEM_lastSession", []];
    if ((_last isEqualType []) && {(count _last) >= 2} && {(_sid != "")} && {(_last select 1) isEqualTo _sid}) then {
        profileNamespace setVariable ["EEM_lastSession", []];
        saveProfileNamespace;
        diag_log text format ["[EEM] sessionRefused: rejoin record of %1 forgotten", _sid];
    };
    private _txt = "";
    if (_why == "kicked") then { _txt = ["msg.kicked"] call EEM_fnc_tr; };
    if (_why == "banned") then {
        private _d = _m getOrDefault ["detail", ""];
        if (!(_d isEqualType "")) then { _d = ""; };
        if ((count _d) > 160) then { _d = _d select [0, 160]; };
        _txt = ["msg.banned", _d] call EEM_fnc_tr;
        // A 0.7.1 server says how long is left (leftMs, so no clock has to agree): said in the
        // player's language, in hours, then in minutes for the last one.
        private _left = _m getOrDefault ["leftMs", 0];
        if ((_left isEqualType 0) && {finite _left} && {_left > 0}) then {
            private _min = (ceil (_left / 60000)) max 1;
            private _wait = ["msg.left.min", _min] call EEM_fnc_tr;
            if (_min >= 60) then { _wait = ["msg.left.h", ceil (_min / 60)] call EEM_fnc_tr; };
            _txt = ["msg.bannedLeft", _wait] call EEM_fnc_tr;
        };
    };
    if (_why == "unknown-session") then { _txt = ["msg.unknownSession"] call EEM_fnc_tr; };
    if (_txt == "") exitWith { diag_log text format ["[EEM] sessionRefused: unknown reason %1, nothing done", _why]; false };
    // Autotest only (the dry-send window of fn_extCall): the socket and the session state of the
    // run are kept, the steps that would close them are recorded instead (AT333).
    private _dryAt = missionNamespace getVariable ["EEM_atDrySendAt", -1];
    private _dry = (_dryAt isEqualType 0) && {_dryAt >= 0} && {(diag_tickTime - _dryAt) < 600};
    if (_dry && {_why in ["kicked", "banned"]}) then {
        missionNamespace setVariable ["EEM_atRefusedDry", _why];
        missionNamespace setVariable ["EEM_atRefusedText", _txt];
        diag_log text format ["[EEM] sessionRefused: %1 (autotest: disconnect and session reset not run)", _why];
    };
    if ((!_dry) && {_why in ["kicked", "banned"]}) then {
        uiNamespace setVariable ["EEM_leftSid", _sid];
        ["drop", _why] call EEM_fnc_seatProof;
        ["EEM", "disconnect", []] call EEM_fnc_extCall;
        missionNamespace setVariable ["EEM_connected", false];
        if ((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true) then {
            isNil { ["leave"] call EEM_fnc_backupNow; };
            ["session"] call EEM_fnc_resetSessionState;
        };
        ["clear", _why] call EEM_fnc_hostingState;
    };
    missionNamespace setVariable ["EEM_joined", false];
    missionNamespace setVariable ["EEM_sessionId", ""];
    missionNamespace setVariable ["EEM_menuSession", ""];
    missionNamespace setVariable ["EEM_listening", true];
    ["warn", "session", "refused", ["why", _why, "sid", _sid]] call EEM_fnc_log;
    [_txt, 2] call EEM_fnc_notify;
    true
