    params ["_depth"];
    private _arr = [];
    private _c = call EEM_fnc_jpPeek;
    if (_c == 93) exitWith { call EEM_fnc_jpNext; _arr };
    private _ok = true;
    while { _ok } do {
        // Distinguish JSON null (consumes input, keep a nil hole) from
        // malformed values (consumes nothing -> abort the whole parse).
        private _posBefore = missionNamespace getVariable "EEM_jpPos";
        private _val = [_depth] call EEM_fnc_jpValue;
        private _posAfter = missionNamespace getVariable "EEM_jpPos";
        if (isNil "_val") then {
            if (_posAfter == _posBefore) exitWith { nil };
            _arr pushBack nil;
        } else { _arr pushBack _val; };
        private _sep = call EEM_fnc_jpPeek;
        if (_sep == 44) then { call EEM_fnc_jpNext; };
        // exitWith returns from the FUNCTION: last statement must be the array.
        if (_sep == 93) exitWith { call EEM_fnc_jpNext; _arr };
        if ((_sep != 44) && {_sep != 93}) exitWith { nil };
    };
    if (_ok) then { _arr } else { nil }
