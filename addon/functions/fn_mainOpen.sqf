    // Opens the EEM screen of the main menu (sessions, terrain, host / join / open in Eden).
    //   [] call EEM_fnc_mainOpen -> true when the dialog opened
    if (is3DEN) exitWith { diag_log "[EEM] mainOpen: Eden is open, the dock is the EEM window there"; false };
    private _ok = createDialog "RscDisplayEEMMain";
    diag_log text format ["[EEM] mainOpen: EEM screen opened=%1", _ok];
    _ok
