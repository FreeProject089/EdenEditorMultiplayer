    // D1: "Switch to <terrain>": reopen Eden on the session's terrain and join from there.
    // Offered after a refused join AND while detached ("a way to switch later").
    //
    //   [] call EEM_fnc_worldSwitch  ->  true when the switch was started
    //
    // The existing launch-intent path does the work: the intent (role join, the session, the
    // terrain) is put in uiNamespace and Eden is left (fn_edenLeave: File > New on that terrain,
    // or the main menu fallback); on the way back fn_intentApply joins. A scenario that holds
    // entities is NEVER discarded silently: the button must be pressed twice within 8 s.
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
    isNil { { _cnt = _cnt + (count _x); } forEach all3DENEntities; };
    private _go = true;
    if (_cnt > 0) then { _go = ["dock.worldSwitch", 8] call EEM_fnc_menuArm; };
    if (!_go) exitWith {
        [(["act.worldSwitchArm", _w] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
        false
    };
    private _lj = missionNamespace getVariable ["EEM_lastJoin", createHashMap];
    private _i = createHashMapFromArray [["role", "join"], ["world", _w], ["autoEden", true]];
    if (_lj isEqualType createHashMap) then {
        _i set ["sessionId", _lj getOrDefault ["sid", ""]];
        _i set ["code", _lj getOrDefault ["code", ""]];
        _i set ["password", _lj getOrDefault ["password", ""]];
    };
    private _u = missionNamespace getVariable ["EEM_menuUrl", ""];
    if ((_u isEqualType "") && {_u != ""}) then { _i set ["serverUrl", _u]; };
    uiNamespace setVariable ["EEM_intent", _i];
    uiNamespace setVariable ["EEM_intentPending", true];
    uiNamespace setVariable ["EEM_worldSwitchTries", 1];
    diag_log text format ["[EEM] worldSwitch: leaving %1 for %2, then joining the session", worldName, _w];
    [] spawn { [] call EEM_fnc_edenLeave; };
    true
