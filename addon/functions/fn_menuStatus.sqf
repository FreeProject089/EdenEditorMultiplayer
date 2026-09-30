    // Open the EEM window. That is all this does.
    //
    // It used to also localise, wire and pick a tab from a deferred spawn, in
    // competition with the display's own onLoad, and "whichever path lost the
    // race won". There is ONE initialisation path now: the config onLoad calls
    // fn_menuOnLoad with the display it is handed. createDialog fires that
    // onLoad for every route in (Tools menu, autotest, console).
    //
    // createDialog returns a BOOLEAN, not the display (ENGINE-VERIFIED
    // 2026-09-27: treating it as a display gave "Error isnull: Type Booleen").
    if (!is3DEN) exitWith {};
    private _ok = createDialog "RscDisplayEEM";
    if (!_ok) then {
        diag_log "[EEM] menuStatus: createDialog returned false, the window was not shown";
    } else {
        diag_log "[EEM] menuStatus: dialog created, initialisation runs from its onLoad";
    };
    _ok
