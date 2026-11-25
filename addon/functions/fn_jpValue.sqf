    // JSON parser: read any value at the cursor; nil for null, malformed input or nesting over 16.
    params [["_depth", 0]];
    // A legitimate session.state already nests 7-8 levels
    // (snapshot -> state -> entities -> rec -> attrs -> array), hence 16.
    if (_depth > 16) exitWith { nil };
    private _c = call EEM_fnc_jpPeek;
    if (_c == 123) exitWith { call EEM_fnc_jpNext; [(_depth + 1)] call EEM_fnc_jpObject; };
    if (_c == 91) exitWith { call EEM_fnc_jpNext; [(_depth + 1)] call EEM_fnc_jpArray; };
    if (_c == 34) exitWith { call EEM_fnc_jpNext; call EEM_fnc_jpString; };
    if ((_c == 116) || {(_c == 102)} || {(_c == 110)}) exitWith { call EEM_fnc_jpLiteral; };
    if ((_c == 45) || {(_c >= 48) && {_c <= 57}}) exitWith { call EEM_fnc_jpNumber; };
    nil
