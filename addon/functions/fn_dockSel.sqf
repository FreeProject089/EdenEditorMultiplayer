    // The key (lbData) of the highlighted row of a dock list.   [idc] call EEM_fnc_dockSel  ->  string ("" when none)
    params [["_idc", 0, [0]]];
    private _lb = [_idc] call EEM_fnc_dockCtrl;
    private _r = "";
    private _i = -1;
    if (!isNull _lb) then {
        _i = lbCurSel _lb;
        if (_i >= 0) then { _r = _lb lbData _i; };
    };
    _r
