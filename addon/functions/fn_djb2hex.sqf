    // djb2 hash of a string, reduced mod 2^32, as 8 lowercase hex digits (server: djb2 in server-rs/src/snapshots.rs).
    //   [text] call EEM_fnc_djb2hex  ->  "1a2b3c4d"
    // SQF numbers are 32-bit floats: exact only up to 2^24, and h * 33 passes that after three
    // characters. So h is kept as two 16-bit limbs (hi * 65536 + lo); every intermediate here
    // stays below 2^22 and is exact.
    params ["_s"];
    private _hi = 0;
    private _lo = 5381;
    private _t = 0;
    private _c = 0;
    private _hex = "0123456789abcdef";
    private _out = "";
    {
        _t = (_lo * 33) + _x;
        _c = floor (_t / 65536);
        _lo = _t - (_c * 65536);
        _hi = ((_hi * 33) + _c) mod 65536;
    } forEach (toArray _s);
    for "_i" from 3 to 0 step -1 do {
        _out = _out + (_hex select [((floor (_hi / (16 ^ _i))) mod 16), 1]);
    };
    for "_i" from 3 to 0 step -1 do {
        _out = _out + (_hex select [((floor (_lo / (16 ^ _i))) mod 16), 1]);
    };
    _out
