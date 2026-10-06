    // Island selection screen: choose the intent's world and press Continue.
    //   [display, worldClass] call EEM_fnc_intentEdenPick  ->  true when Continue was pressed
    // Kept apart from fn_intentEden: this is the least certain step (engine UI
    // not verified), so a problem here must not take the main step down with it.
    params ["_d", "_w"];
    private _want = toUpper (getText (configFile >> "CfgWorlds" >> _w >> "description"));
    private _wc = toUpper _w;
    private _cont = controlNull;
    private _picked = false;
    {
        private _c = _x;
        private _t = toUpper (ctrlText _c);
        if ((_t find "CONTINUE") == 0) then { if (isNull _cont) then { _cont = _c; }; };
        private _ty = ctrlType _c;
        if ((_ty == 5) || {_ty == 4} || {_ty == 42} || {_ty == 102}) then {
            private _n = lbSize _c;
            diag_log text format ["[EEM] intentEden: pick: list control idc=%1 type=%2 rows=%3", ctrlIDC _c, _ty, _n];
            for "_j" from 0 to (_n - 1) do {
                private _r = toUpper (_c lbText _j);
                if ((_r == _want) || {_r == _wc}) then {
                    _c lbSetCurSel _j;
                    _picked = true;
                    diag_log text format ["[EEM] intentEden: pick: selected row %1 (%2)", _j, _r];
                };
            };
        };
    } forEach (allControls _d);
    diag_log text format ["[EEM] intentEden: pick: picked=%1 continueFound=%2", _picked, !isNull _cont];
    if (isNull _cont) exitWith { diag_log "[EEM] intentEden: pick: no Continue button on this display"; false };
    ctrlActivate _cont;
    true
