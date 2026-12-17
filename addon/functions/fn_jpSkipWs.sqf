    // JSON parser: move the cursor past whitespace.
    // A for loop: an unscheduled while stops after 10000 rounds (fn_jpString).
    private _a = missionNamespace getVariable "EEM_jp";
    private _p = missionNamespace getVariable "EEM_jpPos";
    private _n = count _a;
    for "_k" from _p to _n do {
        if (_p >= _n) exitWith { _p = _n; };
        if (!((_a select _p) in [32, 9, 10, 13])) exitWith { _p };
        _p = _p + 1;
    };
    missionNamespace setVariable ["EEM_jpPos", _p];
