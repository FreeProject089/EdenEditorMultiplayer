    // Strictly: is this '#rrggbb' or '#rrggbbaa'?   [text] call EEM_fnc_colorIsHex
    // colorParse never fails (it falls back to a default), so it cannot tell the
    // caller "you typed nonsense"; this can. The '#' is required, digits are 0-9
    // a-f in either case.
    params [["_s", "", [""]]];
    private _n = count _s;
    if !((_n == 7) || {_n == 9}) exitWith { false };
    private _ok = true;
    private _i = 0;
    {
        if (_i == 0) then {
            if (_x != 35) then { _ok = false; };
        } else {
            private _dig = ((_x >= 48) && {_x <= 57});
            private _lo = ((_x >= 97) && {_x <= 102});
            private _up = ((_x >= 65) && {_x <= 70});
            if (!(_dig || {_lo} || {_up})) then { _ok = false; };
        };
        _i = _i + 1;
    } forEach (toArray _s);
    _ok
