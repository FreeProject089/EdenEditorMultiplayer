    // JSON parser: hex digits of a \u escape  ->  number, or nil on a non-hex digit or "".
    params ["_s"];
    private _acc = 0;
    private _ok = (count _s) > 0;
    {
        private _d = -1;
        if ((_x >= 48) && {_x <= 57}) then { _d = _x - 48; };
        if ((_x >= 65) && {_x <= 70}) then { _d = _x - 55; };
        if ((_x >= 97) && {_x <= 102}) then { _d = _x - 87; };
        if (_d < 0) then { _ok = false; } else { _acc = _acc * 16 + _d; };
    } forEach (toArray _s);
    if (_ok) then { _acc } else { nil }
