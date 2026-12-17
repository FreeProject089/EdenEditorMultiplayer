    // OnHistoryChange handler. Only records the time; EEM_fnc_captureTick does the
    // capture once the history settles (debounce without CBA).
    missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
    // The dock's save line (fn_saveState "status"): any change after a load is unsaved. A load or a
    // new mission can itself fire this event, so the 2 s after one do not count.
    if ((diag_tickTime - (uiNamespace getVariable ["EEM_loadAt", -100])) > 2) then { uiNamespace setVariable ["EEM_editAt", diag_tickTime]; };
    missionNamespace setVariable ["EEM_genAdoptTries", 0];
    // Arm the attribute sweep (fn_genCapture): a history entry (Attributes OK, Arsenal,
    // paste, Ctrl+Z) can change any entity, not only the selected one, so every entity
    // is re-read over the next frames. Skipped for the history entry of our own apply.
    if ((diag_tickTime >= (missionNamespace getVariable ["EEM_captureSuspendUntil", 0])) && {!(call EEM_fnc_applyBusy)}) then {
        private _bn = count (missionNamespace getVariable ["EEM_baseline", createHashMap]);
        missionNamespace setVariable ["EEM_genSweepLeft", _bn min (missionNamespace getVariable ["EEM_genSweepMax", 300])];
        // A user's own edit, not a remote apply: the unsynced detector tells it from a value that changes by itself.
        uiNamespace setVariable ["EEM_userEditAt", diag_tickTime];
    };
    // Label only, never trusted for identity.
    private _op = current3DENOperation;
    missionNamespace setVariable ["EEM_lastEngineOp", _op];
