    // Show the EEM dock. Returns whether it is visible.
    private _ok = [true] call EEM_fnc_dockShow;
    diag_log text format ["[EEM] menuStatus: dock visible=%1", _ok];
    _ok
