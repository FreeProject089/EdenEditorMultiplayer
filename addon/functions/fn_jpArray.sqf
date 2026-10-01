    // Cursor is just past the opening bracket. Returns the array, or nil when
    // the input is malformed or truncated (see fn_jpObject for why the failure
    // paths clear _ok instead of using exitWith inside the loop).
    params ["_depth"];
    private _arr = [];
    private _c = call EEM_fnc_jpPeek;
    if (_c == 93) exitWith { call EEM_fnc_jpNext; _arr };
    private _ok = true;
    private _done = false;
    while { _ok && !_done } do {
        // Distinguish JSON null (consumes input, keep a nil hole) from
        // malformed values (consumes nothing -> abort the whole parse).
        private _posBefore = missionNamespace getVariable "EEM_jpPos";
        private _val = [_depth] call EEM_fnc_jpValue;
        private _posAfter = missionNamespace getVariable "EEM_jpPos";
        if (isNil "_val") then {
            if (_posAfter == _posBefore) then { _ok = false; } else { _arr pushBack nil; };
        } else { _arr pushBack _val; };
        if (_ok) then {
            private _sep = call EEM_fnc_jpPeek;
            if (_sep == 44) then { call EEM_fnc_jpNext; };
            if (_sep == 93) then { call EEM_fnc_jpNext; _done = true; };
            if ((_sep != 44) && {_sep != 93}) then { _ok = false; };
        };
    };
    if (_ok) then { _arr } else { missionNamespace setVariable ["EEM_jpFail", true]; nil }
