    // Hex <-> RGB for the colour picker, both directions in one place so the readout
    // and the parser cannot disagree.
    //   [ "toRgb", "#437A22" ] call EEM_fnc_colorHex  ->  [ true, [r,g,b] ]
    //   [ "toHex", [r,g,b] ]   call EEM_fnc_colorHex  ->  [ true, "#437A22" ]
    // On failure both return [false, nil] so the caller can report it to the user.
    params ["_dir", "_value"];

    // Copy the params into plain locals and use only those: a `params` name read
    // inside exitWith or the for loop gave "Variable undefined". The copies look pointless.
    // Removing them is how you find out they are not.
    private _d = _dir;
    private _v = _value;

    private _digits = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "A", "B", "C", "D", "E", "F"];

    if (_d == "toHex") exitWith {
        if !(_v isEqualType []) exitWith {
            diag_log "[EEM] colorHex: toHex needs an array";
            [false, nil]
        };
        if (count _v < 3) exitWith {
            diag_log text format ["[EEM] colorHex: toHex needs 3 components, got %1", count _v];
            [false, nil]
        };
        // The loop below does no type checks, so reject non-numbers here.
        private _bad = false;
        {
            if !(_x isEqualType 0) then { _bad = true; };
        } forEach _v;
        if _bad exitWith {
            diag_log text format ["[EEM] colorHex: toHex got a non-number in %1", _v];
            [false, nil]
        };
        // Clamp rather than reject: a peer's colour may drift a hair outside 0..1
        // after a few HSV round trips. Keep these lines simple: a long folded
        // if/then/else here failed to compile.
        private _hex = "#";
        for "_i" from 0 to 2 do {
            private _n = round (((((_v select _i) max 0)) min 1) * 255);
            _hex = _hex + (_digits select floor (_n / 16)) + (_digits select (_n - floor (_n / 16) * 16));
        };
        [true, _hex]
    };

    if (_d != "toRgb") exitWith {
        diag_log text format ["[EEM] colorHex: unknown direction %1", _d];
        [false, nil]
    };

    if !(_v isEqualType "") exitWith {
        diag_log "[EEM] colorHex: toRgb needs a string";
        [false, nil]
    };

    // A leading # is optional. Test it with find, not select 0: select on a short
    // string fails at run time, find on an empty string just returns -1.
    private _s = toUpper (trim _v);
    if (_s find "#" == 0) then { _s = toString (toArray _s select [1]); };

    if (count _s != 6) exitWith {
        diag_log text format ["[EEM] colorHex: %1 is not 6 digits (got %2)", _v, count _s];
        [false, nil]
    };

    // Validate before converting, or "#GGGGGG" would parse as black and succeed.
    private _bad = false;
    {
        private _code = _x;
        private _ok = ((_code >= 48) && {_code <= 57}) || {(_code >= 65) && {_code <= 70}};
        if !(_ok) then { _bad = true; };
    } forEach (toArray _s);
    if _bad exitWith {
        diag_log text format ["[EEM] colorHex: %1 contains a character that is not 0-9 or A-F", _v];
        [false, nil]
    };

    // Digits come from the table index: SQF has no hex notation, so toNumber "A"
    // is 0, not 10.
    private _rgb = [];
    for "_i" from 0 to 2 do {
        private _pair = (_s select [_i * 2, 2]) splitString "";
        _rgb pushBack (((_digits find (_pair select 0)) * 16 + (_digits find (_pair select 1))) / 255);
    };
    [true, _rgb]
