    // A position or rotation as JSON: each number with exactly 3 decimals (EEM_fnc_fixed3).
    //   [[12345.67, 2.5, 0]] call EEM_fnc_vecToJson  ->  "[12345.670,2.500,0.000]"
    params ["_v"];
    private _p = [];
    if (!(_v isEqualType [])) exitWith { [_v] call EEM_fnc_valToJson };
    {
        if (_x isEqualType 0) then { _p pushBack ([_x] call EEM_fnc_fixed3); };
        if (!(_x isEqualType 0)) then { _p pushBack ([_x] call EEM_fnc_valToJson); };
    } forEach _v;
    "[" + (_p joinString ",") + "]"
