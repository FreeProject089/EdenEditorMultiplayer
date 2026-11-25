    // Per-frame capture driver: runs captureDiff once the history has been quiet for
    // the debounce time and nothing blocks it.
    private _t = missionNamespace getVariable ["EEM_captureTimer", -1];
    // Per-frame: the normal skips below (idle, debounce, apply in progress) return false without
    // a log line; only a wrong calling context is logged, once.
    if (_t < 0) exitWith { false };
    private _deb = missionNamespace getVariable ["EEM_debounceSec", 0.25];
    // Adaptive debounce: a diff that costs X seconds runs at most every 4X, capped at 2 s.
    private _lastDiff = missionNamespace getVariable ["EEM_perfDiffLast", 0];
    if ((_lastDiff * 4) > _deb) then { _deb = _lastDiff * 4; };
    if (_deb > 2) then { _deb = 2; };
    if (diag_tickTime - _t < _deb) exitWith { false };
    // Unscheduled only: a scheduled diff is time-sliced and not atomic against a
    // remote apply (see fn_pump).
    if (canSuspend) exitWith {
        if (!(missionNamespace getVariable ["EEM_onceCaptureSched", false])) then { missionNamespace setVariable ["EEM_onceCaptureSched", true]; diag_log "[EEM] captureTick: called from a scheduled context, skipped (logged once)"; };
        false
    };
    // Out of a session, diffing would advance the baseline over edits never sent.
    // The baseline is rebuilt when the join completes.
    if (!(missionNamespace getVariable ["EEM_joined", false])) exitWith {
        missionNamespace setVariable ["EEM_captureTimer", -1];
    };
    // Detached (this Eden is on another terrain than the session): nothing is sent.
    if ((missionNamespace getVariable ["EEM_detached", false]) isEqualTo true) exitWith {
        missionNamespace setVariable ["EEM_captureTimer", -1];
    };
    // A baseline rebuild is queued: diffing now would announce every entity as a
    // create. The trigger stays armed until drainInbox has rebuilt it.
    if (missionNamespace getVariable ["EEM_rebaselinePending", false]) exitWith { false };
    // Checked before the timer is cleared, so an edit made during a remote apply's
    // suspend window is retried instead of lost.
    if (call EEM_fnc_applyBusy) exitWith { false };
    if (diag_tickTime < (missionNamespace getVariable ["EEM_captureSuspendUntil", 0])) exitWith { false };
    missionNamespace setVariable ["EEM_captureTimer", -1];
    private _p0 = diag_tickTime;
    call EEM_fnc_captureDiff;
    ["capture", (diag_tickTime - _p0), (count (missionNamespace getVariable ["EEM_baseline", createHashMap]))] call EEM_fnc_perfNote;
