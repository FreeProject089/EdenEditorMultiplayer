    // Escape a string for a JSON string literal.
    //
    // A quote is written as the six characters backslash-u-0-0-2-2, never as backslash-quote,
    // and a backslash is written doubled EXCEPT as the last character of the string, where it
    // is backslash-u-0-0-5-c.
    // MEASURED 2026-10-20 (user session, server "bad-json" while pasting a vehicle):
    // callExtension marshals a string argument SQF-literal style, every inner quote
    // doubled, so JSON backslash-quote arrives as backslash-quote-quote, and the extension
    // unwrapped that pair wrongly (it ate the backslash). The frame broke; the create op of
    // an APC (its inventory attribute is a string full of quotes) never reached the server.
    // An escape of the form backslash-u-XXXX contains no quote and no backslash before a
    // quote, so the frame survives whatever the extension does. Only those two spots are
    // escaped that way, so the frame stays small (the server refuses an op over 32 KB).
    // Control characters other than tab / newline / return are backslash-u-00XX (a raw one
    // is invalid JSON).
    params ["_s"];
    private _out = [];
    private _hex = toArray "0123456789abcdef";
    private _last = (count _s) - 1;
    {
        private _c = _x;
        private _i = _forEachIndex;
        if (_c == 34) then { _out append [92, 117, 48, 48, 50, 50]; };
        if ((_c == 92) && {(_i == _last)}) then { _out append [92, 117, 48, 48, 53, 99]; };
        if ((_c == 92) && {(_i < _last)}) then { _out append [92, 92]; };
        if (_c == 10) then { _out append [92, 110]; };
        if (_c == 13) then { _out append [92, 114]; };
        if (_c == 9) then { _out append [92, 116]; };
        if ((_c < 32) && {!(_c in [9, 10, 13])}) then {
            private _hi = floor (_c / 16);
            private _lo = _c mod 16;
            _out append [92, 117, 48, 48, (_hex select _hi), (_hex select _lo)];
        };
        if ((_c >= 32) && {!(_c in [34, 92])}) then { _out pushBack _c; };
    } forEach (toArray _s);
    toString _out
