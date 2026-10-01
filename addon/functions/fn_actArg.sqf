    // Read one argument of a K5 action, type-checked against its default.
    //
    //   [args, key, default, raw?] call EEM_fnc_actArg
    //
    // The page is not a trust boundary: an argument of the wrong type (a number
    // where a name goes, an array for a flag) is REPLACED BY THE DEFAULT rather
    // than allowed to reach a command that would throw. Strings are trimmed and
    // stripped of control characters, then capped at 128 characters, unless
    // raw = true (passwords: no trim, no control-character strip, spaces kept,
    // capped at 256 characters).
    params [["_a", createHashMap, [createHashMap]], ["_key", "", [""]], ["_def", ""], ["_raw", false, [false]]];
    private _v = _a getOrDefault [_key, _def];
    if !(_v isEqualType _def) exitWith { _def };
    // raw: untouched (a space is part of a password), but bounded to 256.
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
