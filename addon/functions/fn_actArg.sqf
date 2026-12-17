    // One argument of a panel action, type-checked against its default.
    //   [args, key, default, raw?] call EEM_fnc_actArg  ->  the value, or default if absent or mistyped
    // The page is not trusted: a wrongly typed argument becomes the default instead
    // of reaching a command that would throw. Strings are stripped of control
    // characters, trimmed and capped at 128, unless raw (passwords: kept as typed,
    // capped at 256).
    params [["_a", createHashMap, [createHashMap]], ["_key", "", [""]], ["_def", ""], ["_raw", false, [false]]];
    private _v = _a getOrDefault [_key, _def];
    if !(_v isEqualType _def) exitWith { _def };
    if ((_v isEqualType "") && {_raw} && {(count _v) > 256}) then { _v = _v select [0, 256]; };
    if ((_v isEqualType "") && {!_raw}) then {
        private _clean = "";
        {
            if ((_x >= 32) && {_x != 127}) then { _clean = _clean + (toString [_x]); };
        } forEach (toArray _v);
        _v = trim _clean;
        if ((count _v) > 128) then { _v = _v select [0, 128]; };
    };
    _v
