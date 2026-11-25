    // JSON parser: move the cursor past whitespace.
    private _a = missionNamespace getVariable "EEM_jp";
    private _p = missionNamespace getVariable "EEM_jpPos";
    private _go = true;
    while { _go } do {
        if (_p >= count _a) exitWith { _go = false; };
        private _c = _a select _p;
        if (_c in [32, 9, 10, 13]) then { _p = _p + 1; } else { _go = false; };
    };
    missionNamespace setVariable ["EEM_jpPos", _p];
