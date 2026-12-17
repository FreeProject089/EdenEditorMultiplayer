    // The join code and the kept-out list a lobby.state carries (0.7.0: lobby.state goes to the
    // session's own sockets only, always with its `code`, and `bans` when someone is kept out).
    //   [lobbyStateMessage] call EEM_fnc_lobbyCode  ->  "changed" | "same" | "first" | "ignored"
    // After a kick the server makes a new code: the host's EEM_joinCode, a member's EEM_joinedCode,
    // and so the panel's code, the Addresses and code card, Copy invite and hosting.json (the next
    // fn_hostingState poll) all move to it. A member is told once per change. EEM_joinCodeSid is
    // left alone: the dock reads it as "this PC created the session" (fn_dockRefresh).
    params [["_m", createHashMap, [createHashMap]]];
    private _sid = _m getOrDefault ["sessionId", ""];
    // The session this PC is in: EEM_sessionId in Eden, EEM_menuSession on the main menu (actSid).
    if (!(_sid isEqualType "") || {_sid == ""} || {!(_sid isEqualTo (call EEM_fnc_actSid))}) exitWith { "ignored" };
    private _bans = _m getOrDefault ["bans", []];
    if (!(_bans isEqualType [])) then { _bans = []; };
    missionNamespace setVariable ["EEM_lobbyBans", _bans select { _x isEqualType createHashMap }];
    missionNamespace setVariable ["EEM_lobbyBansSid", _sid];
    private _code = _m getOrDefault ["code", ""];
    if (!(_code isEqualType "") || {_code == ""} || {(count _code) > 32}) exitWith { "ignored" };
    private _host = (missionNamespace getVariable ["EEM_joinCodeSid", ""]) isEqualTo _sid;
    private _was = "";
    if (_host) then { _was = missionNamespace getVariable ["EEM_joinCode", ""]; } else {
        private _jc = missionNamespace getVariable ["EEM_joinedCode", []];
        if ((_jc isEqualType []) && {(count _jc) == 2} && {(_jc select 0) isEqualTo _sid}) then { _was = _jc select 1; };
    };
    if (!(_was isEqualType "")) then { _was = ""; };
    if (_was isEqualTo _code) exitWith { "same" };
    if (_host) then { missionNamespace setVariable ["EEM_joinCode", _code]; } else { missionNamespace setVariable ["EEM_joinedCode", [_sid, _code]]; };
    // A rejoin after a terrain switch (fn_worldSwitch) uses EEM_lastJoin: the old code is dead.
    private _lj = missionNamespace getVariable ["EEM_lastJoin", createHashMap];
    if ((_lj isEqualType createHashMap) && {(_lj getOrDefault ["sid", ""]) isEqualTo _sid} && {(_lj getOrDefault ["code", ""]) isNotEqualTo ""}) then { _lj set ["code", _code]; };
    if (_was == "") exitWith {
        diag_log text format ["[EEM] lobbyCode: code of %1 learned from lobby.state", _sid];
        "first"
    };
    diag_log text format ["[EEM] lobbyCode: the join code of %1 changed (someone was removed); invite and hosting.json follow", _sid];
    ["info", "session", "join code changed", ["sid", _sid, "host", _host]] call EEM_fnc_log;
    [(["msg.codeChanged"] call EEM_fnc_tr), 1] call EEM_fnc_notify;
    "changed"
