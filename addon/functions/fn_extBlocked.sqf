    // What to tell the player when the EEM extension did not load, from fn_extState's verdict.
    //   [state] call EEM_fnc_extBlocked  ->  [] (loaded, or not probed yet) | [lineKey, nextKey]
    // "blocked" (every call answers ["",-1,403]) is BattlEye; "missing" (empty answer, another
    // code) is BattlEye or EEM_x64.dll absent from @EEM. Pure: returns i18n keys only (AT134).
    // fn_dockStatus shows them in the dock status line, fn_mainScreenRefresh on the main menu.
    if ((count _this) < 1) exitWith { diag_log "[EEM] extBlocked: called without a state, treated as loaded"; [] };
    private _s = _this select 0;
    if (!(_s isEqualType "")) exitWith { diag_log text format ["[EEM] extBlocked: state %1 is not a string, treated as loaded", _s]; [] };
    if (_s == "blocked") exitWith { ["dock.st.noExt", "dock.next.noExtBattlEye"] };
    if (_s == "missing") exitWith { ["dock.st.noExt", "dock.next.noExtFile"] };
    []
