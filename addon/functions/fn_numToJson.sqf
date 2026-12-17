    // A number as JSON text, for anything that is not a position (those go through fixed3):
    // integers without decimals, non-finite as null. AT127 checks 2500000, 0.00014, 1234.5.
    //   [2500000] call EEM_fnc_numToJson  ->  "2500000"   (str gave "2.5e+006")
    // toFixed never writes an exponent. Below 1000 a fraction keeps str's 6 significant
    // digits, so a small value such as a fog decay of 0.00014 is not cut to 0.000.
    // Each form is computed on its own line and only picked below (AGENTS.md §4.15).
    params ["_n"];
    private _s = "null";
    private _int = "";
    private _fix = "";
    if (!(finite _n)) exitWith { "null" };
    _int = _n toFixed 0;
    _fix = _n toFixed 3;
    _s = str _n;
    if (_n == (round _n)) then { _s = _int; };
    if ((_n != (round _n)) && {(abs _n) >= 1000}) then { _s = _fix; };
    _s
