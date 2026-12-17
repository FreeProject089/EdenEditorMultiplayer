    // Opens the EEM screen of the main menu (sessions, terrain, host / join / open in Eden).
    //   [] call EEM_fnc_mainOpen -> true when the screen opened
    // Created as a CHILD of display 0, like BI's own RscDisplayWelcome: a plain createDialog
    // leaves the screen behind the main menu's late-drawn controls, which made it look broken.
    if (is3DEN) exitWith { diag_log "[EEM] mainOpen: Eden is open, the dock is the EEM window there"; false };
    // Even a child of display 0 can be covered by some native main-menu elements. The display
    // carries its own dim and close button, so covering the menu while it is open is on purpose.
    private _d = findDisplay 313834;
    // Already open: focused, not reopened (closeDisplay is deferred, and the old screen's onUnload
    // would drop the new one's listen socket). Logged, so a click that seems to do nothing shows.
    if (!isNull _d) exitWith { diag_log "[EEM] mainOpen: the EEM screen is already open, focused"; ctrlSetFocus (_d displayCtrl 313992); true };
    // createDisplay always needs a parent display (there is no unary form).
    private _parent = findDisplay 0;
    if (!isNull _parent) then { _d = _parent createDisplay "RscDisplayEEMMain"; };
    if (isNull _d) then {
        // createDialog answers true or false, never the display (AGENTS.md 4.11): fetch it after.
        private _ok = createDialog "RscDisplayEEMMain";
        if (_ok isEqualTo true) then { _d = findDisplay 313834; };
    };
    if (isNull _d) exitWith { diag_log "[EEM] mainOpen: could not open the EEM screen"; false };
    private _lb = _d displayCtrl 313992;
    if (!isNull _lb) then { ctrlSetFocus _lb; };
    diag_log "[EEM] mainOpen: EEM screen opened";
    true
