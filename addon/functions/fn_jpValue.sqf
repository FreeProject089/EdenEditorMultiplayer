    params [["_depth", 0]];
    // 16 levels: session.state -> snapshot -> state -> entities -> rec -> attrs
    // -> array is already 7-8, so the old limit of 8 was one nested array away
    // from failing a legitimate frame.
    if (_depth > 16) exitWith { nil };
    private _c = call EEM_fnc_jpPeek;
    if (_c == 123) exitWith { call EEM_fnc_jpNext; [(_depth + 1)] call EEM_fnc_jpObject; };
    if (_c == 91) exitWith { call EEM_fnc_jpNext; [(_depth + 1)] call EEM_fnc_jpArray; };
    if (_c == 34) exitWith { call EEM_fnc_jpNext; call EEM_fnc_jpString; };
    if ((_c == 116) || {(_c == 102)} || {(_c == 110)}) exitWith { call EEM_fnc_jpLiteral; };
    if ((_c == 45) || {(_c >= 48) && {_c <= 57}}) exitWith { call EEM_fnc_jpNumber; };
    nil
