    // Toggles and saves "Open Eden at start", returning the new label.
    //   [] call EEM_fnc_edenStartToggle  ->  text
    // Marks this process as done so the change only applies from the next game start.
    private _v = !((profileNamespace getVariable ["EEM_openEdenAtStart", false]) isEqualTo true);
    profileNamespace setVariable ["EEM_openEdenAtStart", _v];
    saveProfileNamespace;
    uiNamespace setVariable ["EEM_edenStartDone", true];
    diag_log text format ["[EEM] edenStart: Open Eden at start is now %1", _v];
    if (!isNil "EEM_fnc_dockRefresh") then { [] call EEM_fnc_dockRefresh; };
    [] call EEM_fnc_edenStartLabel
