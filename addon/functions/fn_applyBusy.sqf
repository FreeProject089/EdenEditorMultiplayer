    // True while a remote apply is in progress.
    // SQF has no try/finally: a script error between the +1 and -1 of EEM_applyDepth
    // strands it above zero and would silently disable capture, inbox and presence.
    // Every apply is one unscheduled slice, so a depth older than 5 s is reset (and logged).
    private _d = missionNamespace getVariable ["EEM_applyDepth", 0];
    if (_d <= 0) exitWith { false };
    private _since = missionNamespace getVariable ["EEM_applyDepthSince", -1];
    if ((_since >= 0) && {(diag_tickTime - _since) > 5}) exitWith {
        diag_log text format ["[EEM] applyBusy: applyDepth=%1 stuck for %2 s (an earlier apply threw), reset", _d, diag_tickTime - _since];
        missionNamespace setVariable ["EEM_applyDepth", 0];
        false
    };
    true
