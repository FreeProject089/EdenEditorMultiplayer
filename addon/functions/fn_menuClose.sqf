    // Close the dialog and clear the one-shot initialisation guard.
    //
    // The guard in fn_menuOnLoad is what makes a manual open work at all, and it
    // has to be cleared here or the SECOND open of the dialog in a session does
    // nothing: no localisation, no wiring, no tab. That is a bug that would look
    // exactly like the one it replaces, and only on the second try, which is the
    // worst way to find it.
    if (is3DEN) then {
        closeDialog 0;
    };
    missionNamespace setVariable ["EEM_menuInitialised", false];
    diag_log "[EEM] menuClose: dialog closed, initialisation guard cleared";
