    params ["_s"];
    if (!(_s isEqualType "")) exitWith { "?" };
    if ((count _s) <= 10) exitWith { _s };
    _s select [0, 10]
