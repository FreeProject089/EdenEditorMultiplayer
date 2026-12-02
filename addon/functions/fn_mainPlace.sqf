    // Pure placement of the EEM group on the main menu (no UI reads, no logging).
    //   [x0, y0, w, h, rects, yMax, gap] call EEM_fnc_mainPlace  ->  [x, y, ok]
    // Starts at (x0, y0) and moves the group down, under every rectangle [x, y, w, h] it would
    // overlap, until it overlaps none. ok is false when that pushes it past yMax (the caller then
    // keeps it at y0 and logs it). rects are the game's own controls of display 0, read at run
    // time by fn_mainButton, including the hidden drop-down groups (they open on hover).
    if ((count _this) < 7) exitWith { [0, 0, false] };
    private _x0 = _this select 0;
    private _y0 = _this select 1;
    private _w = _this select 2;
    private _h = _this select 3;
    private _rects = _this select 4;
    private _yMax = _this select 5;
    private _gap = _this select 6;
    private _cy = _y0;
    private _hit = true;
    private _n = 0;
    while { _hit && {_n < 40} } do {
        _hit = false;
        _n = _n + 1;
        {
            if ((_x isEqualType []) && {(count _x) >= 4}) then {
                private _ox = (_x0 < ((_x select 0) + (_x select 2))) && {(_x select 0) < (_x0 + _w)};
                private _oy = (_cy < ((_x select 1) + (_x select 3))) && {(_x select 1) < (_cy + _h)};
                if (_ox && _oy) then {
                    _cy = (_x select 1) + (_x select 3) + _gap;
                    _hit = true;
                };
            };
        } forEach _rects;
    };
    if (_hit || {(_cy + _h) > _yMax}) exitWith { [_x0, _y0, false] };
    [_x0, _cy, true]
