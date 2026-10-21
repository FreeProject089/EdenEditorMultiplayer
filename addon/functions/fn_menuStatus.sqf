    // Show the EEM dock (the native panel). Kept under its old name for the console and the tests.
    private _ok = [true] call EEM_fnc_dockShow;
    diag_log text format ["[EEM] menuStatus: dock visible=%1", _ok];
    _ok
