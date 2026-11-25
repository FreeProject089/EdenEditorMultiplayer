    // Encode an SQF value as JSON; anything unsupported becomes null.
    params ["_v"];
    // str on a string does not give valid JSON: quote and escape it here.
    if (_v isEqualType "") exitWith { format ['"%1"', ([_v] call EEM_fnc_jsonEscape)] };
    // Not str: it writes 1e+006 and keeps 6 digits (EEM_fnc_numToJson).
    if (_v isEqualType 0) exitWith { [_v] call EEM_fnc_numToJson };
    if (_v isEqualType true) exitWith { if (_v) then {"true"} else {"false"} };
    if (_v isEqualType []) exitWith {
        private _p = [];
        { _p pushBack ([_x] call EEM_fnc_valToJson); } forEach _v;
        "[" + (_p joinString ",") + "]"
    };
    if (_v isEqualType createHashMap) exitWith { [_v] call EEM_fnc_hashToJson };
    "null"
