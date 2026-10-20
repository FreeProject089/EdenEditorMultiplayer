    // EEM from the MAIN MENU (no Eden): the dock lives in Eden's display, so here there is a
    // native prompt that runs the same commands as the dock's command line (connect, sessions,
    // host, join <code> ...). Actions that need a 3DEN world answer that they need Eden.
    private _ok = ["EEM command", "connect, sessions, join <code>, help ...", "", "cmd"] call EEM_fnc_dockPrompt;
    diag_log text format ["[EEM] mainOpen: command prompt opened=%1", _ok];
    _ok
