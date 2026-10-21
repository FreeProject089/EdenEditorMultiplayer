    // Hide the EEM dock (and any EEM prompt that is open). The old HTML window is gone.
    [false] call EEM_fnc_dockShow;
    if (!isNull (findDisplay 313832)) then { closeDialog 2; };
    diag_log "[EEM] menuClose: dock hidden";
    true
