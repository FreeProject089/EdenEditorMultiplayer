    // Returns the lbData of the selected row of a dock list, "" when none.   [idc] call EEM_fnc_dockSel
    params [["_idc", 0, [0]]];
    private _lb = [_idc] call EEM_fnc_dockCtrl;
    private _r = "";
    private _i = -1;
    if (!isNull _lb) then {
        _i = lbCurSel _lb;
        if (_i >= 0) then { _r = _lb lbData _i; };
    };
    _r
