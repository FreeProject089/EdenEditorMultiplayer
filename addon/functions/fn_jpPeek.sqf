    // JSON parser: skip whitespace and return the character code at the cursor, -1 at the end.
    call EEM_fnc_jpSkipWs;
    private _a = missionNamespace getVariable "EEM_jp";
    private _p = missionNamespace getVariable "EEM_jpPos";
    if (_p >= count _a) then { -1 } else { _a select _p }
