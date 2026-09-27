    params ["_arr"];
    if (!(_arr isEqualType [])) exitWith { "" };
    private _parts = [];
    private _ok = true;
    {
        if (!(_x isEqualType 0)) then { _ok = false; } else { _parts pushBack str round (_x * 1000); };
    } forEach _arr;
    if (!_ok) exitWith { "" };
    (_parts joinString ",")
