    // Called from OnHistoryChange with no args. Debounce via CBA-free poll:
    // record timestamp; the per-frame handler (EEM_fnc_captureTick) does the work.
    missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
    missionNamespace setVariable ["EEM_genAdoptTries", 0];
    // Arm the attribute sweep (fn_genCapture): a history entry (Attributes dialog OK,
    // Arsenal / garage close, paste, Eden Ctrl+Z / Ctrl+Y) can change ANY entity, not
    // only the selected one, so every entity is re-read over the next few frames. Not
    // armed for the history entry of our own remote apply (its suspend window is up).
    if ((diag_tickTime >= (missionNamespace getVariable ["EEM_captureSuspendUntil", 0])) && {!(call EEM_fnc_applyBusy)}) then {
        private _bn = count (missionNamespace getVariable ["EEM_baseline", createHashMap]);
        missionNamespace setVariable ["EEM_genSweepLeft", _bn min (missionNamespace getVariable ["EEM_genSweepMax", 300])];
    };
    // Show what the engine thinks happened (label only, not trusted for identity)
    private _op = current3DENOperation;
    missionNamespace setVariable ["EEM_lastEngineOp", _op];
