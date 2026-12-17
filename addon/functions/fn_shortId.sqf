    // First 10 characters of an id, for logs and labels; "?" for a non-string.
    //   [id] call EEM_fnc_shortId  ->  string
    params ["_s"];
    if (!(_s isEqualType "")) exitWith { "?" };
    if ((count _s) <= 10) exitWith { _s };
    _s select [0, 10]
