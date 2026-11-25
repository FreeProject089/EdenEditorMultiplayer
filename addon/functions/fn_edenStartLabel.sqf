    // Label of the "Open Eden at start" switch (main-menu button and dock Settings).
    //   [] call EEM_fnc_edenStartLabel  ->  text
    private _t = "Open Eden at start: OFF";
    if ((profileNamespace getVariable ["EEM_openEdenAtStart", false]) isEqualTo true) then { _t = "Open Eden at start: ON"; };
    _t
