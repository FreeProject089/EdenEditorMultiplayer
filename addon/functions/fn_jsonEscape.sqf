    // Escape a string for a JSON string literal.
    //   [string] call EEM_fnc_jsonEscape  ->  escaped text, without the surrounding quotes
    // A quote becomes ", never backslash-quote, and a trailing backslash becomes \.
    // callExtension doubles every inner quote of a string argument, and the extension
    // mangled the resulting backslash-quote-quote (a vehicle with a quoted inventory
    // attribute never reached the server). \uXXXX has no quote to double. Only those two
    // spots use it, to keep ops small. Other control characters become \u00XX.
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
