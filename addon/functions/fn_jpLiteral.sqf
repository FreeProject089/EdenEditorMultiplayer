    // JSON parser: true, false or null at the cursor  ->  the value, or nil.
    // null and garbage both return nil. Only null moves the cursor, and that is how
    // fn_jpArray tells them apart.
    private _a = missionNamespace getVariable "EEM_jp";
    private _p = missionNamespace getVariable "EEM_jpPos";
    private _rest = "";
    for "_i" from _p to (_p + 4) do {
        if (_i < count _a) then { _rest = _rest + toString [_a select _i]; };
    };
    if ((_rest select [0, 4]) == "true") exitWith {
        missionNamespace setVariable ["EEM_jpPos", _p + 4];
        true
    };
    if ((_rest select [0, 5]) == "false") exitWith {
        missionNamespace setVariable ["EEM_jpPos", _p + 5];
        false
    };
    if ((_rest select [0, 4]) == "null") exitWith {
        missionNamespace setVariable ["EEM_jpPos", _p + 4];
        nil
    };
    nil
