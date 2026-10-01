    // Open the EEM window from the MAIN MENU (no Eden): the Tools-menu entry only
    // exists inside Eden, so a person who quits the editor lost every way to
    // reach EEM. Outside Eden the actions that need a 3DEN world are refused with
    // an explanation (fn_panelAct, fn_panelCall); status, sessions, docs, about
    // and the colour/name view work.
    private _ok = createDialog "RscDisplayEEM";
    if (!_ok) then {
        diag_log "[EEM] mainOpen: createDialog returned false, the window was not shown";
    } else {
        diag_log "[EEM] mainOpen: dialog created from the main menu";
    };
    _ok
