    params ["_depth"];
    private _m = createHashMap;
    private _c = call EEM_fnc_jpPeek;
    if (_c == 125) exitWith { call EEM_fnc_jpNext; _m };
    private _ok = true;
    while { _ok } do {
        if ((call EEM_fnc_jpPeek) != 34) exitWith { nil };
        call EEM_fnc_jpNext;
        private _key = call EEM_fnc_jpString;
        if (isNil "_key") exitWith { nil };
        if ((call EEM_fnc_jpPeek) != 58) exitWith { nil };
        call EEM_fnc_jpNext;
        private _val = [_depth] call EEM_fnc_jpValue;
        // nil values (JSON null): skip the key — readers use getOrDefault.
        // (HashMap set with nil is engine-version-sensitive; never risk it.)
        if (!isNil "_val") then { _m set [_key, _val]; };
        private _sep = call EEM_fnc_jpPeek;
        if (_sep == 44) then { call EEM_fnc_jpNext; };
        // exitWith returns from the FUNCTION: last statement must be the map.
        if (_sep == 125) exitWith { call EEM_fnc_jpNext; _m };
        if ((_sep != 44) && {_sep != 125}) exitWith { nil };
    };
    if (_ok) then { _m } else { nil }
