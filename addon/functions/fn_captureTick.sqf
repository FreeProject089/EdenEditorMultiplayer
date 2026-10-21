    private _t = missionNamespace getVariable ["EEM_captureTimer", -1];
    if (_t < 0) exitWith {};
    private _deb = missionNamespace getVariable ["EEM_debounceSec", 0.25];
    // Adaptive debounce: a diff that costs X seconds is not run more often than
    // every 4X (the scan never takes more than ~20 % of the time), capped at 2 s.
    // On a small mission X is a few ms and this changes nothing.
    private _lastDiff = missionNamespace getVariable ["EEM_perfDiffLast", 0];
    if ((_lastDiff * 4) > _deb) then { _deb = _lastDiff * 4; };
    if (_deb > 2) then { _deb = 2; };
    if (diag_tickTime - _t < _deb) exitWith {};
    // Unscheduled only: a scheduled diff is time-sliced and not atomic against
    // a remote apply (see fn_pump).
    if (canSuspend) exitWith {};
    // Not in a session: there is nothing to send to, and diffing now would
    // advance the baseline over edits that were never announced. The baseline
    // is rebuilt when the join completes (drainInbox, EEM_rebaselinePending).
    if (!(missionNamespace getVariable ["EEM_joined", false])) exitWith {
        missionNamespace setVariable ["EEM_captureTimer", -1];
    };
    // D1: detached (this Eden is on another terrain than the session): nothing is diffed or sent.
    if ((missionNamespace getVariable ["EEM_detached", false]) isEqualTo true) exitWith {
        missionNamespace setVariable ["EEM_captureTimer", -1];
    };
    // A baseline rebuild is queued (mission change / first join): diffing now
    // would run against an emptied baseline and announce every entity as a
    // create. Keep the trigger armed; drainInbox rebuilds the baseline first.
    if (missionNamespace getVariable ["EEM_rebaselinePending", false]) exitWith {};
    // The guards captureDiff would reject on are checked HERE, before the
    // trigger is consumed. The timer used to be cleared first, so an edit made
    // inside the suspend window after a remote apply was never retried and was
    // only sent if the user happened to edit again.
    if (call EEM_fnc_applyBusy) exitWith {};
    if (diag_tickTime < (missionNamespace getVariable ["EEM_captureSuspendUntil", 0])) exitWith {};
    missionNamespace setVariable ["EEM_captureTimer", -1];
    private _p0 = diag_tickTime;
    call EEM_fnc_captureDiff;
    ["capture", (diag_tickTime - _p0), (count (missionNamespace getVariable ["EEM_baseline", createHashMap]))] call EEM_fnc_perfNote;
