    // Bounded, typed check of an extension attribute value. Remote input and local
    // capture use the same rule, so what is sent is what is accepted.
    //   [value, isCode] call EEM_fnc_extValid  ->  bool
    // Accepted: a string <= 2000 chars (code <= 20000), a number under 1e9 either way,
    // a boolean, or a flat array of at most 8 scalars (strings there <= 200 chars).
    // Never an object, never nested. A code attribute refuses booleans and arrays.
    params ["_v", "_isCode"];
    private _ok = false;
    if (_v isEqualType "") then {
        _ok = ((count _v) <= 2000);
        if (_isCode) then { _ok = ((count _v) <= 20000); };
    };
    if (_v isEqualType 0) then { _ok = ((abs _v) < 1000000000); };
    if (_v isEqualType true) then { _ok = !_isCode; };
    if (_v isEqualType []) then {
        _ok = (((count _v) <= 8) && {!_isCode});
        if (_ok) then {
            {
                private _el = _x;
                private _elOk = false;
                if (_el isEqualType "") then { _elOk = ((count _el) <= 200); };
                if (_el isEqualType 0) then { _elOk = ((abs _el) < 1000000000); };
                if (_el isEqualType true) then { _elOk = true; };
                if (!_elOk) then { _ok = false; };
            } forEach _v;
        };
    };
    _ok
