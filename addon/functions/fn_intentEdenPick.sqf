    // World selection screen: choose the intent's world and press Continue.
    //   [display, worldClass] call EEM_fnc_intentEdenPick  ->  true when Continue was pressed
    // Used for the main-menu island screen (RscDisplaySelectIsland) and for the
    // in-Eden "new scenario" screen (Display3DENNew, idd 316); both have the same
    // controls (game configs, docs/3DEN_API_AUDIT.md "Read from the game configs"):
    //   list      idc 101   (lbData of each row = the CfgWorlds class)
    //   Continue  idc 1     (ctrlButtonOK / RscButtonMenuOK)
    // The text scan below is only the fallback when idc 101 / 1 are missing.
    // Kept apart from fn_intentEden: a problem here must not take the main step down.
    params ["_d", "_w"];
    private _want = toUpper (getText (configFile >> "CfgWorlds" >> _w >> "description"));
    private _wc = toUpper _w;
    private _cont = controlNull;
    private _lb = controlNull;
    private _picked = false;
    private _n = 0;
    private _r = "";
    private _ty = 0;
    _lb = _d displayCtrl 101;
    _cont = _d displayCtrl 1;
    if (isNull _cont) then { diag_log "[EEM] intentEden: pick: Continue idc 1 absent, will look for it by text"; };
    if (!isNull _lb) then {
        _n = lbSize _lb;
        diag_log text format ["[EEM] intentEden: pick: list idc 101 type=%1 rows=%2 want=%3", ctrlType _lb, _n, _wc];
        for "_j" from 0 to (_n - 1) do {
            _r = toUpper (_lb lbData _j);
            if (_r == _wc) then {
                _lb lbSetCurSel _j;
                _picked = true;
                diag_log text format ["[EEM] intentEden: pick: selected row %1 by lbData (%2)", _j, _r];
            };
        };
    };
    if (!_picked) then {
        diag_log "[EEM] intentEden: pick: world not found by lbData on idc 101, scanning every list by text (fallback)";
        {
            private _c = _x;
            private _t = toUpper (ctrlText _c);
            if (isNull _cont) then { if ((_t find "CONTINUE") == 0) then { _cont = _c; }; };
            _ty = ctrlType _c;
            if ((_ty == 5) || {_ty == 4} || {_ty == 42} || {_ty == 102}) then {
                _n = lbSize _c;
                diag_log text format ["[EEM] intentEden: pick: list control idc=%1 type=%2 rows=%3", ctrlIDC _c, _ty, _n];
                for "_j" from 0 to (_n - 1) do {
                    _r = toUpper (_c lbText _j);
                    if ((_r == _want) || {_r == _wc}) then {
                        _c lbSetCurSel _j;
                        _picked = true;
                        diag_log text format ["[EEM] intentEden: pick: selected row %1 (%2)", _j, _r];
                    };
                };
            };
        } forEach (allControls _d);
    };
    diag_log text format ["[EEM] intentEden: pick: picked=%1 continueFound=%2", _picked, !isNull _cont];
    if (isNull _cont) exitWith { diag_log "[EEM] intentEden: pick: no Continue button on this display"; false };
    ctrlActivate _cont;
    diag_log "[EEM] intentEden: pick: Continue activated";
    true
