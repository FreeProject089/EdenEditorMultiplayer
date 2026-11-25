    // JSON parser: return the character code at the cursor and advance, nil at the end.
    private _a = missionNamespace getVariable "EEM_jp";
    private _p = missionNamespace getVariable "EEM_jpPos";
    missionNamespace setVariable ["EEM_jpPos", _p + 1];
    if (_p >= count _a) then { nil } else { _a select _p }
