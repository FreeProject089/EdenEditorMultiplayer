    // Puts a text on a one-line control, cut with "..." when it is wider than the control.
    //   [control, text] call EEM_fnc_dockFit  ->  the text shown
    // toArray / toString work on characters, so a cut never splits a UTF-8 character.
    if ((count _this) < 2) exitWith { diag_log "[EEM] dockFit: needs [control, text]"; "" };
    private _c = _this select 0;
    private _t = _this select 1;
    if (isNull _c) exitWith { diag_log "[EEM] dockFit: no control"; "" };
    if (!(_t isEqualType "")) then { _t = str _t; };
    _c ctrlSetText _t;
    private _w = (ctrlPosition _c) select 2;
    if ((ctrlTextWidth _c) <= _w) exitWith { _t };
    private _ch = toArray _t;
    private _n = 0;
    while { ((ctrlTextWidth _c) > _w) && {(count _ch) > 4} && {_n < 200} } do {
        _n = _n + 1;
        _ch resize ((count _ch) - 1);
        _c ctrlSetText ((toString _ch) + "...");
    };
    ctrlText _c
