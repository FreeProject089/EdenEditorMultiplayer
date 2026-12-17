    // JSON parser: an array, the cursor just past the opening bracket.
    //   [depth] call EEM_fnc_jpArray  ->  array, or nil when malformed or truncated
    // Failures clear _ok instead of exitWith: see fn_jpObject.
    params ["_depth"];
    private _arr = [];
    private _c = call EEM_fnc_jpPeek;
    if (_c == 93) exitWith { call EEM_fnc_jpNext; _arr };
    private _ok = true;
    private _done = false;
    // A for loop with a far bound, not while: an unscheduled while stops after 10000 rounds
    // (fn_jpString), and an array of more than 10000 values would come back cut.
    for "_round" from 0 to 16777215 do {
        if ((!_ok) || {_done}) exitWith { _ok };
        // A nil that consumed input is JSON null (keep the hole); one that
        // consumed nothing is a malformed value.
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
