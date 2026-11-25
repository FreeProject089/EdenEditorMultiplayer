    // Apply queued inbound ops in arrival order. Safe to call from anywhere: it does
    // nothing when scheduled, since collect3DENHistory needs an unscheduled context.
    if (canSuspend) exitWith {};
    if (call EEM_fnc_applyBusy) exitWith {};
    // A pending restore goes first: it resets the watermark the queued ops continue from.
    private _rs = missionNamespace getVariable ["EEM_restorePending", nil];
    if (!isNil "_rs") then {
        missionNamespace setVariable ["EEM_restorePending", nil];
        [_rs] call EEM_fnc_restoreSnapshot;
    };
    // Rebaseline once, unscheduled (requested on Eden start, mission change and join),
    // so content that existed before the join is adopted, not announced as creates.
    // After this the baseline is maintained per entity (fn_baselineSet).
    if (missionNamespace getVariable ["EEM_rebaselinePending", false]) then {
        missionNamespace setVariable ["EEM_rebaselinePending", false];
        missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
        call EEM_fnc_connRebase;
        diag_log "[EEM] baseline ready";
    };
    // Parked missing-content entities whose class is now available are created here.
    if (missionNamespace getVariable ["EEM_missingRetry", false]) then {
        missionNamespace setVariable ["EEM_missingRetry", false];
        call EEM_fnc_missingMaterialize;
    };
    // Resync: the diff against the server state is planned once, then applied in slices.
    // The inbox waits for the queue so an older patch never overwrites a live remote op.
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
    // One op at a time within a time budget; at least one always runs. An op leaves
    // the inbox only as it is applied, so a throw cannot lose the ops after it.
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
