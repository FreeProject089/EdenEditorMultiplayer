    params ["_s"];
    private _out = [];
    {
        if (_x == 34) then { _out append [92, 34]; };
        if (_x == 92) then { _out append [92, 92]; };
        if (_x == 10) then { _out append [92, 110]; };
        if (_x == 13) then { _out append [92, 114]; };
        if (_x == 9) then { _out append [92, 116]; };
        if (!(_x in [34, 92, 10, 13, 9])) then { _out pushBack _x; };
    } forEach (toArray _s);
    toString _out
