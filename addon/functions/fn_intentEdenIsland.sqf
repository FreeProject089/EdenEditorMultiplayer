    // The game's terrain selection display opened by the main menu's Editor tile, or displayNull.
    //   [mainMenuDisplay] call EEM_fnc_intentEdenIsland  ->  display
    // RscDisplaySelectIsland: terrain list idc 101 (a listbox, lbData = CfgWorlds class), title
    // idc 24691, Continue idc 1. A display with a control whose text starts with CONTINUE is the
    // fallback when those idcs change. No logging: fn_intentEden polls it and logs the route.
    params [["_m", displayNull, [displayNull]]];
    private _isl = displayNull;
    private _lb = controlNull;
    {
        if ((isNull _isl) && {!(_x isEqualTo _m)}) then {
            _lb = _x displayCtrl 101;
            if ((!isNull _lb) && {(ctrlType _lb) == 5} && {!isNull (_x displayCtrl 24691)} && {!isNull (_x displayCtrl 1)}) then { _isl = _x; };
        };
    } forEach allDisplays;
    if (isNull _isl) then {
        {
            private _d = _x;
            if ((isNull _isl) && {!(_d isEqualTo _m)} && {!(_d isEqualTo (findDisplay 313))} && {!(_d isEqualTo (findDisplay 999999))}) then {
                {
                    if (((toUpper (ctrlText _x)) find "CONTINUE") == 0) then { _isl = _d; };
                } forEach (allControls _d);
            };
        } forEach allDisplays;
    };
    _isl
