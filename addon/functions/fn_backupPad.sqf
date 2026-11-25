    // Two-digit number as text.   [5] call EEM_fnc_backupPad -> "05"
    params [["_n", 0, [0]]];
    private _s = "";
    _s = str (floor _n);
    if ((count _s) < 2) then { _s = "0" + _s; };
    _s
