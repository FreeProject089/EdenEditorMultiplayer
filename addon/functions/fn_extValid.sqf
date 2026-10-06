    // Bounded, typed check of an extension attribute value (remote input AND
    // local capture use the same rule, so what is sent is what is accepted).
    //   [value, isCode] call EEM_fnc_extValid  ->  bool
    // string <= 2000 chars (code <= 20000), finite-looking number, boolean, or a
    // flat array of at most 8 such scalars. Never an object, never nested.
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
