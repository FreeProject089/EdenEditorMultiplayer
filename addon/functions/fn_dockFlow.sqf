    // Stacks the visible rows of one dock page from the top, so a hidden control leaves no gap.
    //   [pageIdc, want] call EEM_fnc_dockFlow  ->  number of rows shown (-1: nothing changed)
    // want: the visibility table of fn_dockRefresh (idc -> shown). It is read and completed here;
    // fn_dockRefresh applies it to the screen afterwards. Without it, the screen is read and the
    // table applied at the end.
    // Twin of tools/lib/dock_flow.cjs (geometry check, previews): change both together.
    if ((count _this) < 1) exitWith { diag_log "[EEM] dockFlow: needs [pageIdc]"; 0 };
    private _page = _this select 0;
    private _own = (count _this) < 2;
    private _want = createHashMap;
    if (!_own) then { _want = _this select 1; };
    if (!(_want isEqualType createHashMap)) then { _want = createHashMap; _own = true; };
    private _d = findDisplay 313;
    private _grp = _d displayCtrl _page;
    if (isNull _grp) exitWith { diag_log text format ["[EEM] dockFlow: page %1 is not in display 313", _page]; 0 };
    private _rows = ["rows", _page] call EEM_fnc_dockGeom;
    private _sz = ["size"] call EEM_fnc_dockGeom;
    private _gx = pixelW * pixelGrid * 0.5;
    private _gy = pixelH * pixelGrid * 0.5;
    private _gap = _sz select 5;
    private _lgap = _sz select 6;
    private _gut = _sz select 7;
    private _runW = _sz select 9;
    private _pre = _sz select 10;
    private _ct = _sz select 11;
    private _cs = _sz select 12;
    private _ind = _sz select 13;
    private _cpre = _sz select 14;
    private _wu = uiNamespace getVariable ["EEM_dockWu", _sz select 0];
    if (!(_wu isEqualType 0)) then { _wu = _sz select 0; };
    private _rw = _wu - 2 * _gut;
    private _gh = (ctrlPosition _grp) select 3;
    private _cards = uiNamespace getVariable ["EEM_dockCards", createHashMap];
    if (!(_cards isEqualType createHashMap)) then { _cards = createHashMap; };
    private _open = _cards getOrDefault [_page, ""];
    private _c = controlNull;
    private _kind = "";
    // Shown, as the table says, else as the screen says.
    private _isOn = {
        private _k = _this select 0;
        private _cc = _d displayCtrl _k;
        if (_k in _want) then { _want get _k } else { (!isNull _cc) && {ctrlShown _cc} }
    };
    private _apply = {
        private _cc = controlNull;
        {
            _cc = _d displayCtrl _x;
            if ((!isNull _cc) && {!((ctrlShown _cc) isEqualTo _y)}) then { _cc ctrlShow _y; };
        } forEach (_this select 0);
    };
    // 1. which rows show (labels decided afterwards, from their section)
    private _on = [];
    private _vis = false;
    {
        _kind = _x select 0;
        _vis = false;
        if (_kind != "label") then {
            {
                if ([_x] call _isOn) then { _vis = true; };
            } forEach (_x select 1);
        };
        if (_kind == "card") then {
            _vis = [(_x select 1) select 0] call _isOn;
        };
        if (_kind == "text") then {
            _c = _d displayCtrl ((_x select 1) select 0);
            if ((!isNull _c) && {(ctrlText _c) == ""}) then { _vis = false; _want set [(_x select 1) select 0, false]; };
        };
        if (((_x select 3) != "") && {(_x select 3) != _open}) then { _vis = false; };
        _on pushBack _vis;
    } forEach _rows;
    // a card hidden by its own rule hides its rows
    private _cardOn = true;
    {
        _kind = _x select 0;
        if (_kind == "card") then { _cardOn = _on select _forEachIndex; };
        if (_kind == "label") then { _cardOn = true; };
        if ((_kind != "card") && {_kind != "label"} && {(_x select 3) != ""} && {!_cardOn}) then { _on set [_forEachIndex, false]; };
    } forEach _rows;
    // rows that do not show: their controls are hidden (a closed card's rows, a card's empty state)
    {
        if (!(_on select _forEachIndex) && {(_x select 0) != "label"}) then {
            { _want set [_x, false]; } forEach (_x select 1);
        };
    } forEach _rows;
    private _n = count _rows;
    private _j = 0;
    private _any = false;
    for "_i" from 0 to (_n - 1) do {
        if (((_rows select _i) select 0) == "label") then {
            _any = false;
            _j = _i + 1;
            while { (_j < _n) && {!(((_rows select _j) select 0) in ["label", "card"])} } do {
                if (_on select _j) then { _any = true; };
                _j = _j + 1;
            };
            _on set [_i, _any];
            _want set [((_rows select _i) select 1) select 0, _any];
        };
    };
    // a card's state line shows when it has a text
    private _st = [];
    {
        _vis = false;
        if (((_x select 0) == "card") && {_on select _forEachIndex}) then {
            _c = _d displayCtrl ((_x select 1) select 1);
            _vis = ([(_x select 1) select 1] call _isOn) && {!isNull _c} && {(ctrlText _c) != ""};
            _want set [(_x select 1) select 1, _vis];
        };
        _st pushBack _vis;
    } forEach _rows;
    private _sh = [];
    { { _sh pushBack ([_x] call _isOn); } forEach (_x select 1); } forEach _rows;
    private _sig = str [_page, _on, _sh, _st, _gh, _open, _wu];
    if (_sig isEqualTo (uiNamespace getVariable ["EEM_dockFlowSig", ""])) exitWith {
        if (_own) then { [_want] call _apply; };
        -1
    };
    uiNamespace setVariable ["EEM_dockFlowSig", _sig];
    // 2. height left for the fill rows
    private _used = 1;
    private _fills = 0;
    private _shown = 0;
    {
        _kind = _x select 0;
        if (_on select _forEachIndex) then {
            if ((_kind == "label") && {_shown > 0}) then { _used = _used + _pre; };
            if ((_kind == "card") && {_shown > 0}) then { _used = _used + _cpre; };
            _shown = _shown + 1;
            if (_kind == "fill") then { _fills = _fills + 1; _used = _used + _gap; };
            if (_kind == "label") then { _used = _used + (_x select 2) + _lgap; };
            if (_kind == "card") then { _used = _used + _ct + _lgap; if (_st select _forEachIndex) then { _used = _used + _cs; }; };
            if (!(_kind in ["fill", "label", "card"])) then { _used = _used + (_x select 2) + _gap; };
        };
    } forEach _rows;
    private _fillH = 0;
    if (_fills > 0) then { _fillH = ((_gh / _gy) - _used) / _fills; };
    // 3. place them
    private _y = 1;
    private _h = 0;
    private _ids = [];
    private _placed = 0;
    private _x0 = 0;
    private _w0 = 0;
    private _vs = [];
    private _cw = 0;
    {
        _kind = _x select 0;
        if (_on select _forEachIndex) then {
            if ((_kind == "label") && {_placed > 0}) then { _y = _y + _pre; };
            if ((_kind == "card") && {_placed > 0}) then { _y = _y + _cpre; };
            _placed = _placed + 1;
            _ids = _x select 1;
            _x0 = _gut;
            _w0 = _rw;
            if ((_x select 3) != "") then { _x0 = _gut + _ind; _w0 = _rw - _ind; };
            if (_kind == "card") then {
                _c = _d displayCtrl (_ids select 0);
                _c ctrlSetPosition [_gut * _gx, _y * _gy, _rw * _gx, _ct * _gy];
                _c ctrlCommit 0;
                _h = _ct;
                if (_st select _forEachIndex) then {
                    _c = _d displayCtrl (_ids select 1);
                    _c ctrlSetPosition [(_gut + _ind) * _gx, (_y + _ct) * _gy, (_rw - _ind) * _gx, _cs * _gy];
                    _c ctrlCommit 0;
                    _h = _ct + _cs;
                };
                _y = _y + _h + _lgap;
            } else {
                _h = _x select 2;
                if (_kind == "fill") then { _h = _h max _fillH; };
                _vs = [];
                { _c = _d displayCtrl _x; if ((!isNull _c) && {[_x] call _isOn}) then { _vs pushBack _c; }; } forEach _ids;
                if ((_kind == "sw") && {(count _vs) == 2}) then {
                    (_vs select 0) ctrlSetPosition [_x0 * _gx, _y * _gy, _h * _gx, _h * _gy];
                    (_vs select 1) ctrlSetPosition [(_x0 + _h + _gap) * _gx, _y * _gy, (_w0 - _h - _gap) * _gx, _h * _gy];
                    (_vs select 0) ctrlCommit 0;
                    (_vs select 1) ctrlCommit 0;
                } else {
                    if ((_kind == "cmd") && {(count _vs) == 2}) then {
                        (_vs select 0) ctrlSetPosition [_x0 * _gx, _y * _gy, (_w0 - _runW - _gap) * _gx, _h * _gy];
                        (_vs select 1) ctrlSetPosition [(_x0 + _w0 - _runW) * _gx, _y * _gy, _runW * _gx, _h * _gy];
                        (_vs select 0) ctrlCommit 0;
                        (_vs select 1) ctrlCommit 0;
                    } else {
                        _cw = _w0;
                        if ((count _vs) > 1) then { _cw = (_w0 - ((count _vs) - 1) * _gap) / (count _vs); };
                        {
                            _x ctrlSetPosition [(_x0 + _forEachIndex * (_cw + _gap)) * _gx, _y * _gy, _cw * _gx, _h * _gy];
                            _x ctrlCommit 0;
                        } forEach _vs;
                    };
                };
                if (_kind == "label") then { _y = _y + _h + _lgap; } else { _y = _y + _h + _gap; };
            };
        };
    } forEach _rows;
    if (_own) then { [_want] call _apply; };
    if ((_y * _gy) > _gh) then { diag_log text format ["[EEM] dockFlow: page %1 needs %2 units, %3 available (the page scrolls)", _page, _y, _gh / _gy]; };
    _shown
