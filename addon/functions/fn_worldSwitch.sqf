    // Reopen Eden on the session's terrain and join from there (after a refused join, or detached).
    //   [] call EEM_fnc_worldSwitch      ->  true when the switch was started
    //   [true] call EEM_fnc_worldSwitch  ->  same, without the two-press confirmation (fn_worldFollow)
    // Reuses the launch-intent path: a join intent goes to uiNamespace, Eden is left
    // (fn_edenLeave) and fn_intentApply joins on the way back. A non-empty scenario needs two
    // presses within 8 s so it is never discarded silently, and in every case a copy of it goes to
    // the Arma profile first (fn_safetyCopy: its last 5, without groups and waypoints).
    params [["_force", false, [true]]];
    private _r = missionNamespace getVariable ["EEM_worldRefusal", createHashMap];
    private _w = "";
    if (_r isEqualType createHashMap) then { _w = _r getOrDefault ["world", ""]; };
    if (missionNamespace getVariable ["EEM_detached", false]) then { _w = missionNamespace getVariable ["EEM_detachedWorld", ""]; };
    if (!(_w isEqualType "")) then { _w = ""; };
    if (_w == "") exitWith { diag_log "[EEM] worldSwitch: the session terrain is unknown"; false };
    private _inst = [_w] call EEM_fnc_intentWorld;
    if (!((_inst select 0) isEqualTo true)) exitWith {
        private _mm = ["intent.worldMissing", _w] call EEM_fnc_tr;
        [_mm, 2] call EEM_fnc_menuSay;
        diag_log text format ["[EEM] worldSwitch: terrain %1 is not installed", _w];
        false
    };
    private _cnt = 0;
    // isNil runs the count unscheduled, in one go, whatever context the caller is in.
    isNil { { _cnt = _cnt + (count _x); } forEach all3DENEntities; };
    private _go = true;
    if ((_cnt > 0) && {!_force}) then { _go = ["dock.worldSwitch", 8] call EEM_fnc_menuArm; };
    if (!_go) exitWith {
        [(["act.worldSwitchArm", _w] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
        false
    };
    private _lj = missionNamespace getVariable ["EEM_lastJoin", createHashMap];
    private _i = createHashMapFromArray [["role", "join"], ["world", _w], ["autoEden", true]];
    // Detached inside a session (it moved, this Eden did not): that session is the target, not an
    // older join of this game.
    private _in = missionNamespace getVariable ["EEM_sessionId", ""];
    if (!(_in isEqualType "")) then { _in = ""; };
    if (((missionNamespace getVariable ["EEM_detached", false]) isEqualTo true) && {_in != ""} && {_lj isEqualType createHashMap} && {!((_lj getOrDefault ["sid", ""]) isEqualTo _in)}) then { _lj = createHashMapFromArray [["sid", _in]]; };
    if (_lj isEqualType createHashMap) then {
        _i set ["sessionId", _lj getOrDefault ["sid", ""]];
        _i set ["code", _lj getOrDefault ["code", ""]];
        _i set ["password", _lj getOrDefault ["password", ""]];
    };
    // Joined by the launcher or the browser, there is no EEM_lastJoin: the session id is enough
    // (the resume token passes the password, fn_identityAttach).
    if ((_i getOrDefault ["sessionId", ""]) isEqualTo "") then { _i set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]]; };
    private _u = missionNamespace getVariable ["EEM_menuUrl", ""];
    if ((_u isEqualType "") && {_u != ""}) then { _i set ["serverUrl", _u]; };
    if (_cnt > 0) then { ["move"] call EEM_fnc_safetyCopy; };
    // A host slot is refused without its token, and the namespace holding it may go. Kept for the
    // target only: a record of the session being left would bring that one back.
    private _sidT = _i getOrDefault ["sessionId", ""];
    private _tokT = missionNamespace getVariable ["EEM_resumeToken", ""];
    if ((_sidT != "") && {_tokT isEqualType ""} && {_tokT != ""} && {(missionNamespace getVariable ["EEM_resumeSid", ""]) isEqualTo _sidT}) then {
        uiNamespace setVariable ["EEM_activeSession", createHashMapFromArray [["sid", _sidT], ["world", _w], ["at", diag_tickTime], ["tok", _tokT], ["cid", missionNamespace getVariable ["EEM_clientId", ""]]]];
    } else {
        uiNamespace setVariable ["EEM_activeSession", nil];
    };
    uiNamespace setVariable ["EEM_intent", _i];
    uiNamespace setVariable ["EEM_intentPending", true];
    uiNamespace setVariable ["EEM_intentStage", "switch"];
    uiNamespace setVariable ["EEM_worldSwitchTries", 1];
    diag_log text format ["[EEM] worldSwitch: leaving %1 for %2, then joining the session", worldName, _w];
    [] spawn { [] call EEM_fnc_edenLeave; };
    true
