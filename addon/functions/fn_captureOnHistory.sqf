    // Called from OnHistoryChange with no args. Debounce via CBA-free poll:
    // record timestamp; the per-frame handler (EEM_fnc_captureTick) does the work.
    missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
    // Show what the engine thinks happened (label only, not trusted for identity)
    private _op = current3DENOperation;
    missionNamespace setVariable ["EEM_lastEngineOp", _op];
