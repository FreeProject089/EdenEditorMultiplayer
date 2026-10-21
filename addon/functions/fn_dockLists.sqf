    // Fill one list of the dock, only when its content changed (no flicker, the highlighted
    // row is kept by its key).
    //
    //   [idc, rows] call EEM_fnc_dockLists        rows = [[text, colour, key, value], ...]
    //   colour  [r,g,b,a] or [] (default text colour);  key  lbData;  value  lbValue
    params [["_idc", 0, [0]], ["_rows", [], [[]]]];
    private _lb = [_idc] call EEM_fnc_dockCtrl;
    if (isNull _lb) exitWith { false };
    private _sigName = "";
    _sigName = format ["EEM_dockSig_%1", _idc];
    private _sig = str _rows;
    if (_sig isEqualTo (uiNamespace getVariable [_sigName, ""])) exitWith { false };
    uiNamespace setVariable [_sigName, _sig];
    private _old = [_idc] call EEM_fnc_dockSel;
    private _pick = -1;
    private _k = 0;
    lbClear _lb;
    {
        _lb lbAdd (_x select 0);
        _k = (lbSize _lb) - 1;
        _lb lbSetData [_k, (_x select 2)];
        _lb lbSetValue [_k, (_x select 3)];
        if ((count (_x select 1)) == 4) then { _lb lbSetColor [_k, (_x select 1)]; };
        if ((_x select 2) isEqualTo _old) then { _pick = _k; };
    } forEach _rows;
    if (_pick >= 0) then { _lb lbSetCurSel _pick; };
    true
