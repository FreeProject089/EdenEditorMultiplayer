    // Opens the EEM screen of the main menu (sessions, terrain, host / join / open in Eden).
    //   [] call EEM_fnc_mainOpen -> true when the screen opened
    // Created as a CHILD of display 0, like BI's own RscDisplayWelcome: a plain createDialog
    // leaves the screen behind the main menu's late-drawn controls, which made it look broken.
    if (is3DEN) exitWith { diag_log "[EEM] mainOpen: Eden is open, the dock is the EEM window there"; false };
    // Top-level display so it stays above the main menu's late-drawn controls and tiles.
    // A plain createDialog can end up behind them on the main menu; a child of display 0
    // can also be occluded by native main-menu elements. The display carries its own dim
    // and close button, so covering the menu while it is open is intentional.
    private _d = findDisplay 313834;
    if (!isNull _d) exitWith { ctrlSetFocus (_d displayCtrl 313992); true };
    // createDisplay always needs a parent display (there is no unary form).
    private _parent = findDisplay 0;
    if (!isNull _parent) then { _d = _parent createDisplay "RscDisplayEEMMain"; };
    if (isNull _d) then {
        private _ok = createDialog "RscDisplayEEMMain";
        if (_ok isEqualTo true) then { _d = findDisplay 313834; };
    };
    if (isNull _d) exitWith { diag_log "[EEM] mainOpen: could not open the EEM screen"; false };
    private _lb = _d displayCtrl 313992;
    if (!isNull _lb) then { ctrlSetFocus _lb; };
    diag_log "[EEM] mainOpen: EEM screen opened";
    true
