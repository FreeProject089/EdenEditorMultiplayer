    // A number as JSON text with exactly 3 decimals: the wire form of positions and rotations.
    //   [12345.67] call EEM_fnc_fixed3  ->  "12345.670"
    // float32 is ~2 mm apart at 30 km, so 3 decimals keep all of it there, and `str`
    // (6 significant digits, 1e+006 from a million on) did not. The digest number
    // (EEM_fnc_milliStr) is read from this same text, so sender, server and receivers agree.
    params ["_n"];
    private _s = "null";
    if (!(_n isEqualType 0)) exitWith { "null" };
    if (!(finite _n)) exitWith { "null" };
    _s = _n toFixed 3;
    if (_s == "-0.000") then { _s = "0.000"; };
    _s
