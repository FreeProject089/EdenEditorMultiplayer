    // Applies queued inbound ops in arrival order. Safe to call from anywhere;
    // defers when scheduled (collect3DENHistory requires unscheduled).
    if (canSuspend) exitWith {};
    if (call EEM_fnc_applyBusy) exitWith {};
    // A pending snapshot restore always goes first (it resets the watermark
    // the queued ops continue from).
    private _rs = missionNamespace getVariable ["EEM_restorePending", nil];
    if (!isNil "_rs") then {
        missionNamespace setVariable ["EEM_restorePending", nil];
        [_rs] call EEM_fnc_restoreSnapshot;
    };
    // (Re)baseline ONCE, here, unscheduled. Set on Eden start, on a mission
    // change and when a join completes: from then on the baseline is the state
    // that was already accounted for, so local content that existed before the
    // join is adopted, not announced as a flood of creates. From here on the
    // baseline is maintained per touched entity (fn_baselineSet).
    if (missionNamespace getVariable ["EEM_rebaselinePending", false]) then {
        missionNamespace setVariable ["EEM_rebaselinePending", false];
        missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
        call EEM_fnc_connRebase;
        diag_log "[EEM] baseline ready";
    };
    // K2: parked missing-content entities whose class is available now (a mission
    // load, a session.state) are created through the normal apply path.
    if (missionNamespace getVariable ["EEM_missingRetry", false]) then {
        missionNamespace setVariable ["EEM_missingRetry", false];
        call EEM_fnc_missingMaterialize;
    };
    // RESYNC (sync.full.state, fn_resync): the diff against the server state is planned
    // once, then applied in time-sliced pieces. The inbox waits until the queue is done, so
    // a live remote op can never be overwritten by an older queued patch.
    private _rsy = missionNamespace getVariable ["EEM_resyncPending", nil];
    if (!isNil "_rsy") then {
        missionNamespace setVariable ["EEM_resyncPending", nil];
        [_rsy] call EEM_fnc_resyncApply;
    };
    if ((count (missionNamespace getVariable ["EEM_resyncQueue", []])) > 0) exitWith {
        [] call EEM_fnc_resyncStep;
    };
    private _box = missionNamespace getVariable ["EEM_inbox", []];
    if (_box isEqualTo []) exitWith {};
    // One op at a time, with a time budget: a join replay of hundreds of ops used
    // to be applied inside a single frame, and the whole inbox was cleared BEFORE
    // the first op ran, so one throw lost every op after it. Now an op leaves the
    // inbox only as it is applied, and what does not fit in this frame's budget
    // stays for the next call. At least one op always runs.
    private _t0 = diag_tickTime;
    private _budget = missionNamespace getVariable ["EEM_drainBudgetSec", 0.012];
    private _n = 0;
    while { ((count _box) > 0) && {(_n == 0) || {((diag_tickTime - _t0) < _budget)}} } do {
        private _op = _box deleteAt 0;
        _n = _n + 1;
        [_op] call EEM_fnc_applyRemoteOp;
    };
    missionNamespace setVariable ["EEM_inbox", _box];
    ["apply", (diag_tickTime - _t0), _n] call EEM_fnc_perfNote;
