    params ["_s"];
    private _h = 5381;
    {
        private _t = (_h * 33) + _x;
        _h = _t - (floor (_t / 4294967296)) * 4294967296;
    } forEach (toArray _s);
    private _hex = "0123456789abcdef";
    private _out = "";
    for "_i" from 7 to 0 step -1 do {
        private _d = (floor (_h / (16 ^ _i))) mod 16;
        _out = _out + (_hex select [_d, 1]);
    };
    _out
