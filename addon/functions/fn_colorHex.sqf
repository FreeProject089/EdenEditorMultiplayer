    // Hex <-> RGB, both directions, in one place.
    //
    // A picker has to read what the user typed and write what is currently
    // selected, and those are the same conversion in reverse. Two
    // implementations of a hex parser is two things to keep right, and the bug
    // this replaces was exactly that: the readout and the parser were written
    // separately and disagreed.
    //
    // Two modes, chosen by the first argument:
    //
    //   [ "toRgb", "#437A22" ] call EEM_fnc_colorHex  ->  [ true, [r,g,b] ]
    //   [ "toHex", [r,g,b] ]   call EEM_fnc_colorHex  ->  [ true, "#437A22" ]
    //
    // On failure both return [false, nil] rather than throwing, because the
    // caller wants to REPORT the failure to the user, not crash on it.
    params ["_dir", "_value"];

    private _digits = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "A", "B", "C", "D", "E", "F"];

    if (_dir == "toHex") exitWith {
        if !(_value isEqualType []) exitWith {
            diag_log "[EEM] colorHex: toHex needs an array";
            [false, nil]
        };
        if (count _value < 3) exitWith {
            diag_log text format ["[EEM] colorHex: toHex needs 3 components, got %1", count _value];
            [false, nil]
        };
        // Clamp rather than reject: a colour that arrived from a peer is a
        // floating point number that may have drifted a hair outside 0..1 after
        // a few HSV round trips, and rendering "#FF" is a worse answer than
        // rounding to "#FF".
        private _hex = "#";
        for "_i" from 0 to 2 do {
            private _c = _value select _i;
            if !(_c isEqualType 0) then { _c = 0 };
            _c = _c max 0;
            _c = _c min 1;
            private _n = round (_c * 255);
            private _hi = floor (_n / 16);
            _hex = _hex + (_digits select _hi) + (_digits select (_n - (_hi * 16)));
        };
        [true, _hex]
    };

    if (_dir != "toRgb") exitWith {
        diag_log text format ["[EEM] colorHex: unknown direction %1", _dir];
        [false, nil]
    };

    if !(_value isEqualType "") exitWith {
        diag_log "[EEM] colorHex: toRgb needs a string";
        [false, nil]
    };

    // A leading # is optional: people paste "#437A22" and "437A22" equally, and
    // rejecting one of them is a small rudeness for no security gain.
    private _s = toUpper (trim _value);
    if ((count _s) > 0) then { if ((_s select 0) == "#") then { _s = _s select [1]; }; };

    if (count _s != 6) exitWith {
        diag_log text format ["[EEM] colorHex: %1 is not 6 digits (got %2)", _value, count _s];
        [false, nil]
    };

    // Validate before converting. A hex parser that maps a bad character to 0
    // turns "#GGGGGG" into black and reports success, which is worse than
    // saying no: the user cannot tell the difference between "black" and
    // "I typed nonsense".
    private _bad = false;
    {
        private _code = _x;
        private _ok = ((_code >= 48) && {_code <= 57}) || {(_code >= 65) && {_code <= 70}};
        if !(_ok) then { _bad = true; };
    } forEach (toArray _s);
    if _bad exitWith {
        diag_log text format ["[EEM] colorHex: %1 contains a character that is not 0-9 or A-F", _value];
        [false, nil]
    };

    // Digits come from the table index, not from toNumber.
    //
    // toNumber "A" is 0, not 10: SQF has no notion of hex notation, so
    // parseNumber reads the leading run of decimal digits and finds none. Every
    // colour containing a letter - which is most of them, since they are usually
    // lifted from a tool that prints uppercase - would have parsed as a
    // half-black shade and been reported valid. find on the table is the only
    // form that actually reads A as ten.
    private _rgb = [];
    for "_i" from 0 to 2 do {
        private _pair = (_s select [_i * 2, 2]) splitString "";
        private _hi = _digits find (_pair select 0);
        private _lo = _digits find (_pair select 1);
        _rgb pushBack ((_hi * 16 + _lo) / 255);
    };
    [true, _rgb]
