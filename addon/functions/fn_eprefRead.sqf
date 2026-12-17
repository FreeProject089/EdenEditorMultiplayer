    // Read this PC's editor preferences (the list of fn_eprefItems).
    //   call EEM_fnc_eprefRead  ->  HashMap id -> value (number or bool)
    // An item that reads nothing, or something that is not a plain number or bool, is left out:
    // a toggle below 0 is one Eden has not set up yet, and a missing Preferences value is one this
    // game build does not have. Nothing here writes.
    private _out = createHashMap;
    if (!is3DEN) exitWith { _out };
    private _v = nil;
    private _kind = "";
    private _arg = "";
    {
        _kind = _x select 1;
        _arg = _x select 2;
        _v = nil;
        if (_kind == "grid") then { _v = get3DENGrid _arg; };
        if (_kind == "toggle") then {
            _v = get3DENActionState _arg;
            if (!isNil "_v") then { if (!(_v isEqualType 0)) then { _v = nil; } else { if (_v < 0) then { _v = nil; } else { _v = [0, 1] select (_v > 0); }; }; };
        };
        if (_kind == "pref") then { _v = "Preferences" get3DENMissionAttribute _arg; };
        if (!isNil "_v") then {
            if ((_v isEqualType 0) && {(finite _v)}) then { _out set [(_x select 0), _v]; };
            if (_v isEqualType true) then { _out set [(_x select 0), _v]; };
        };
    } forEach (call EEM_fnc_eprefItems);
    _out
