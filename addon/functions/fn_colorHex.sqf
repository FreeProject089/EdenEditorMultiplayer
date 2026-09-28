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

    // Copy the params into plain locals immediately, and use THOSE everywhere
    // else. A name bound by `params` is not visible inside a nested block: the
    // engine reported "Variable undefined: _value" at every use inside an
    // `exitWith` block and inside the `for` loop, while plain locals declared
    // here work fine in the same places. This is AGENTS 4.7 in its most literal
    // form, and it is why the first version of this function failed on every
    // input while the guards above it looked correct.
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
        // Every component must be a number before the loop below, because the
        // loop deliberately does no checking and a non-number there is a parse
        // level crash rather than a tidy failure.
        private _bad = false;
        {
            if !(_x isEqualType 0) then { _bad = true; };
        } forEach _v;
        if _bad exitWith {
            diag_log text format ["[EEM] colorHex: toHex got a non-number in %1", _v];
            [false, nil]
        };
        // Clamp rather than reject: a colour that arrived from a peer is a
        // floating point number that may have drifted a hair outside 0..1 after
        // a few HSV round trips, and rendering "#FF" is a worse answer than
        // rounding to "#FF".
        // The three components were checked to be numbers above, so the loop does
        // no type testing. The first version folded an if/then/else expression and
        // a clamp into one 200-character line and the preprocessor split it:
        // "Error ; manquant", reported on the SECOND line of a statement that
        // looked like a single expression. Boring lines parse.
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

    // A leading # is optional: people paste "#437A22" and "437A22" equally, and
    // rejecting one of them is a small rudeness for no security gain.
    //
    // find, not select 0. The guard-and-compare form threw a generic expression
    // error at run time, because select 0 on a short string is a runtime failure
    // and the branch that protects it is exactly the thing that breaks. find on
    // an empty string returns -1 and cannot fail, so the question "is there a hash
    // at the front" is asked in a form with no failure mode.
    private _s = toUpper (trim _v);
    if (_s find "#" == 0) then { _s = toString (toArray _s select [1]); };

    if (count _s != 6) exitWith {
        diag_log text format ["[EEM] colorHex: %1 is not 6 digits (got %2)", _v, count _s];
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
        diag_log text format ["[EEM] colorHex: %1 contains a character that is not 0-9 or A-F", _v];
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
        _rgb pushBack (((_digits find (_pair select 0)) * 16 + (_digits find (_pair select 1))) / 255);
    };
    [true, _rgb]
