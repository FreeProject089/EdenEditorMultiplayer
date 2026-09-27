    // Two-press confirmation, with no new UI: the first press arms, the second
    // one within the window confirms. Used by the actions that REPLACE the
    // mission (restore, branch switch), where a single misclick costs work.
    //
    // params: [_key (string), _seconds (number)]
    // returns: true on the confirming press, false on the arming one.
    //
    // The key is namespaced by the caller, so arming "restore" cannot be
    // confirmed by a later unrelated action.
    params ["_key", "_seconds"];
    if (!(_key isEqualType "")) then { _key = ""; };
    if (!(_seconds isEqualType 0)) then { _seconds = 8; };
    if (_seconds < 1) then { _seconds = 1; };

    private _store = missionNamespace getVariable ["EEM_menuArms", createHashMap];
    private _until = _store getOrDefault [_key, 0];

    if (diag_tickTime < _until) then {
        // Second press inside the window: disarm and confirm.
        _store deleteAt _key;
        missionNamespace setVariable ["EEM_menuArms", _store];
        true
    } else {
        _store set [_key, diag_tickTime + _seconds];
        missionNamespace setVariable ["EEM_menuArms", _store];
        false
    };
