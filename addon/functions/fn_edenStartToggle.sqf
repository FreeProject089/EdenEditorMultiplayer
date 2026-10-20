    // Flip "Open Eden at start" and persist it (profileNamespace). Returns the new label.
    //   [] call EEM_fnc_edenStartToggle  ->  text
    // Flipping it never opens Eden by itself in this game session (done is set): it takes effect at
    // the next game start, and flipping it back OFF is the way out.
    private _v = !((profileNamespace getVariable ["EEM_openEdenAtStart", false]) isEqualTo true);
    profileNamespace setVariable ["EEM_openEdenAtStart", _v];
    saveProfileNamespace;
    uiNamespace setVariable ["EEM_edenStartDone", true];
    diag_log text format ["[EEM] edenStart: Open Eden at start is now %1", _v];
    if (!isNil "EEM_fnc_dockRefresh") then { [] call EEM_fnc_dockRefresh; };
    [] call EEM_fnc_edenStartLabel
