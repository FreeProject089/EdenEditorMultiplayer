    // Two-press confirmation for actions that replace the mission (restore, branch switch):
    // the first press arms, a second one within the window confirms.
    //   [key, seconds] call EEM_fnc_menuArm  ->  true on the confirming press
    // Keys are namespaced by the caller so an unrelated action cannot confirm another.
    params ["_key", "_seconds"];
    if (!(_key isEqualType "")) then { _key = ""; };
    if (!(_seconds isEqualType 0)) then { _seconds = 8; };
    if (_seconds < 1) then { _seconds = 1; };

    private _store = missionNamespace getVariable ["EEM_menuArms", createHashMap];
    private _until = _store getOrDefault [_key, 0];

    if (diag_tickTime < _until) then {
        _store deleteAt _key;
        missionNamespace setVariable ["EEM_menuArms", _store];
        true
    } else {
        _store set [_key, diag_tickTime + _seconds];
        missionNamespace setVariable ["EEM_menuArms", _store];
        false
    };
