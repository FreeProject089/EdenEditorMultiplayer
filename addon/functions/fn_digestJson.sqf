    // A value as the server's JSON.stringify writes it, for digest lines only.
    //   [value] call EEM_fnc_digestJson  ->  a JSON literal, quotes included
    // The wire escape (EEM_fnc_jsonEscape) writes a quote as " for callExtension's
    // sake; JSON.stringify writes backslash-quote, so a name with a quote never matched.
    // A value that is not a string goes through EEM_fnc_valToJson.
    params ["_v"];
    private _out = [34];
    private _hex = toArray "0123456789abcdef";
    if (!(_v isEqualType "")) exitWith { [_v] call EEM_fnc_valToJson };
    {
        if (_x == 34) then { _out append [92, 34]; };
        if (_x == 92) then { _out append [92, 92]; };
        if (_x == 8) then { _out append [92, 98]; };
        if (_x == 12) then { _out append [92, 102]; };
        if (_x == 10) then { _out append [92, 110]; };
        if (_x == 13) then { _out append [92, 114]; };
        if (_x == 9) then { _out append [92, 116]; };
        if ((_x < 32) && {!(_x in [8, 9, 10, 12, 13])}) then { _out append [92, 117, 48, 48, (_hex select (floor (_x / 16))), (_hex select (_x mod 16))]; };
        if ((_x >= 32) && {!(_x in [34, 92])}) then { _out pushBack _x; };
    } forEach (toArray _v);
    _out pushBack 34;
    toString _out
