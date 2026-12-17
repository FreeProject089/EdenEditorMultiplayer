    // Where the dock goes: flush to a screen edge, between Eden's toolbar and its status bar.
    //   [side, folded, safe, toolbar, panelL, tabL, panelR, tabR, statusBar, gx, gy, play, widthU] call EEM_fnc_dockEdge
    //     -> [x, y, w, h]
    // Pure (no engine read), so the autotest can check the maths with made-up rects.
    //   side      "left" | "right"
    //   safe      [safezoneX, safezoneY, safezoneW, safezoneH]
    //   toolbar.. each [x, y, w, h] of a display 313 control as measured, or [] when it is hidden
    //   gx, gy    one Eden grid unit (pixelW * pixelGrid * 0.5, pixelH * pixelGrid * 0.5)
    // Left: right of Eden's left panel (or of its fold tab when the panel is folded).
    // Right: left of Eden's right panel and its fold tab. Top: the toolbar's bottom edge. Bottom:
    // the status bar's top edge. A missing control falls back to Eden's own grid (toolbar 5 + 7,
    // status bar 4 high). Folded, the dock is the rail (7 x 18) on the same edge. play (optional):
    // Eden's Play button; when the dock's column crosses it (right side, right panel folded), the
    // dock stops above it. widthU (optional): the unfolded width in grid units (Compact / Normal /
    // Wide, fn_dockLayout); 60 when absent, so the autotest's 11- and 12-argument calls keep their maths.
    if ((count _this) < 11) exitWith { diag_log text format ["[EEM] dockEdge: needs 11 arguments, got %1", count _this]; [0, 0, 0, 0] };
    private _side = _this select 0;
    private _fold = (_this select 1) isEqualTo true;
    private _sa = _this select 2;
    private _gx = _this select 9;
    private _gy = _this select 10;
    private _sx = _sa select 0;
    private _sy = _sa select 1;
    private _sw = _sa select 2;
    private _sh = _sa select 3;
    private _ok = { (_this isEqualType []) && {(count _this) == 4} };
    private _top = _sy + 12 * _gy;
    private _tb = _this select 3;
    if (_tb call _ok) then { _top = (_tb select 1) + (_tb select 3); };
    private _bot = _sy + _sh - 4 * _gy;
    private _sb = _this select 8;
    if (_sb call _ok) then { _bot = _sb select 1; };
    // Only a control that is inside the screen counts (a folded panel may be moved off it).
    private _in = { ((_this select 0) < (_sx + _sw)) && {((_this select 0) + (_this select 2)) > _sx} };
    private _l = _sx;
    {
        if ((_x call _ok) && {_x call _in}) then { _l = _l max ((_x select 0) + (_x select 2)); };
    } forEach [_this select 4, _this select 5];
    private _r = _sx + _sw;
    {
        if ((_x call _ok) && {_x call _in}) then { _r = _r min (_x select 0); };
    } forEach [_this select 6, _this select 7];
    private _wu = _this param [12, 60];
    if (!(_wu isEqualType 0)) then { _wu = 60; };
    if (_wu < 40) then { _wu = 60; };
    // Never wider than half the free width between Eden's panels, but that cap never goes
    // below 60 units: on a narrow screen the dock overlaps rather than shrinks to nothing.
    _wu = _wu min ((((_r - _l) / _gx) * 0.5) max 60);
    private _w = _wu * _gx;
    private _h = (_bot - _top) max (40 * _gy);
    if (_fold) then { _w = 7 * _gx; _h = 18 * _gy; };
    private _px = _l;
    if (_side isEqualTo "right") then { _px = _r - _w; };
    private _pl = _this param [11, []];
    if ((_pl call _ok) && {_px < ((_pl select 0) + (_pl select 2))} && {(_pl select 0) < (_px + _w)} && {(_top + _h) > (_pl select 1)}) then {
        _h = ((_pl select 1) - _top) max (18 * _gy);
    };
    [_px, _top, _w, _h]
