    params ["_v"];
    // Strings MUST be quoted+escaped (str "abc" yields bare abc — invalid JSON).
    if (_v isEqualType "") exitWith { format ['"%1"', ([_v] call EEM_fnc_jsonEscape)] };
    if (_v isEqualType 0) exitWith { str _v };
    if (_v isEqualType true) exitWith { if (_v) then {"true"} else {"false"} };
    if (_v isEqualType []) exitWith {
        private _p = [];
        { _p pushBack ([_x] call EEM_fnc_valToJson); } forEach _v;
        "[" + (_p joinString ",") + "]"
    };
    if (_v isEqualType createHashMap) exitWith { [_v] call EEM_fnc_hashToJson };
    "null"
