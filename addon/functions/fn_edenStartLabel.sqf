    // Label of the "Open Eden at start" switch (main-menu button and dock Settings).
    //   [] call EEM_fnc_edenStartLabel  ->  text
    private _t = ["es.off"] call EEM_fnc_tr;
    if ((profileNamespace getVariable ["EEM_openEdenAtStart", false]) isEqualTo true) then { _t = ["es.on"] call EEM_fnc_tr; };
    _t
