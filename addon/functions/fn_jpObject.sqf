    // Cursor is just past the opening brace. Returns the map, or nil when the
    // input is malformed or truncated.
    //
    // exitWith only leaves the innermost scope (here: the while loop), NOT the
    // function. The old version wrote `exitWith { nil }` inside the loop under a
    // comment saying it returned from the function; it did not, control fell
    // through to `if (_ok) then {_m}` with _ok still true, and a payload cut off
    // by the transport decoded as a shorter, apparently valid map. Failures now
    // clear _ok, and the last statement decides.
    params ["_depth"];
    private _m = createHashMap;
    private _c = call EEM_fnc_jpPeek;
    if (_c == 125) exitWith { call EEM_fnc_jpNext; _m };
    private _ok = true;
    private _done = false;
    while { _ok && !_done } do {
        if ((call EEM_fnc_jpPeek) != 34) then { _ok = false; };
        if (_ok) then {
            call EEM_fnc_jpNext;
            private _key = call EEM_fnc_jpString;
            if (isNil "_key") then { _ok = false; };
            if (_ok) then {
                if ((call EEM_fnc_jpPeek) != 58) then { _ok = false; };
            };
            if (_ok) then {
                call EEM_fnc_jpNext;
                private _val = [_depth] call EEM_fnc_jpValue;
                // nil values (JSON null): skip the key - readers use getOrDefault.
                // (HashMap set with nil is engine-version-sensitive; never risk it.)
                if (!isNil "_val") then { _m set [_key, _val]; };
                private _sep = call EEM_fnc_jpPeek;
                if (_sep == 44) then { call EEM_fnc_jpNext; };
                if (_sep == 125) then { call EEM_fnc_jpNext; _done = true; };
                if ((_sep != 44) && {_sep != 125}) then { _ok = false; };
            };
        };
    };
    if (_ok) then { _m } else { missionNamespace setVariable ["EEM_jpFail", true]; nil }
