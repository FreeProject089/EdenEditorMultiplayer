    // Equality of two attribute values with a tolerance on numbers.
    //
    //   [a, b] call EEM_fnc_valEq  ->  bool
    //
    // A value that went through JSON (the server) and back can differ from the engine
    // value in the last digits of a float, so exact isEqualTo would call 0.8 and
    // 0.80000001 different forever. Numbers are equal within 0.0005 (positions are
    // compared elsewhere with their own tolerance), arrays element by element, anything
    // else with isEqualTo.
    params ["_a", "_b"];
    if (isNil {_a}) exitWith { isNil {_b} };
    if (isNil {_b}) exitWith { false };
    if ((_a isEqualType 0) && {(_b isEqualType 0)}) exitWith { ((abs (_a - _b)) <= 0.0005) };
    if ((_a isEqualType []) && {(_b isEqualType [])}) exitWith {
        private _same = ((count _a) == (count _b));
        if (_same) then {
            for "_i" from 0 to ((count _a) - 1) do {
                if (_same && {!([(_a select _i), (_b select _i)] call EEM_fnc_valEq)}) then { _same = false; };
            };
        };
        _same
    };
    (_a isEqualTo _b)
