    // True while a remote apply is really in progress.
    //
    // SELF-HEALING. EEM_applyDepth is a counter, and SQF has no try/finally: a
    // script error between the +1 and the -1 strands it above zero, which then
    // silently disables capture, drainInbox and presence for the rest of the
    // session. A depth older than 5 s cannot be a real apply (every apply is
    // one unscheduled slice), so it is reset here - loudly, because a reset
    // means an earlier apply threw.
    private _d = missionNamespace getVariable ["EEM_applyDepth", 0];
    if (_d <= 0) exitWith { false };
    private _since = missionNamespace getVariable ["EEM_applyDepthSince", -1];
    if ((_since >= 0) && {(diag_tickTime - _since) > 5}) exitWith {
        diag_log text format ["[EEM] applyBusy: applyDepth=%1 stuck for %2 s (an earlier apply threw), reset", _d, diag_tickTime - _since];
        missionNamespace setVariable ["EEM_applyDepth", 0];
        false
    };
    true
