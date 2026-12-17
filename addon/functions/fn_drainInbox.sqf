    // Applies what came in from the server, in this order: a pending restore, the rebaseline
    // (and seed), parked missing content, a resync, then the inbox in arrival order.
    //   call EEM_fnc_drainInbox     (fn_pump each frame, and Eden's history event)
    // Safe to call from anywhere: it does nothing when scheduled, since collect3DENHistory
    // needs an unscheduled context.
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
        // Layers and comments: adopted the same way (their own baseline, fn_lcCapture).
        ["rebase"] call EEM_fnc_lcCapture;
        diag_log "[EEM] baseline ready";
        // Seed (fn_onSessionState, fn_onMissionReplaced): the session has nothing, so this
        // mission is announced instead of adopted. Empty baselines make the next capture send
        // every entity as a create (200 per window), then links and mission attributes.
        if ((missionNamespace getVariable ["EEM_seedPending", false]) isEqualTo true) then {
            missionNamespace setVariable ["EEM_seedPending", false];
            private _seedN = count (missionNamespace getVariable ["EEM_baseline", createHashMap]);
            missionNamespace setVariable ["EEM_baseline", createHashMap];
            missionNamespace setVariable ["EEM_connBaseline", createHashMap];
            missionNamespace setVariable ["EEM_connReady", true];
            missionNamespace setVariable ["EEM_missionBaseline", createHashMap];
            missionNamespace setVariable ["EEM_missionReady", true];
            missionNamespace setVariable ["EEM_lcBase", createHashMap];
            missionNamespace setVariable ["EEM_lcU2K", createHashMap];
            missionNamespace setVariable ["EEM_lcMinted", createHashMap];
            missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
            diag_log text format ["[EEM] seed: the session is empty, sending this mission (%1 entities, links, mission attributes)", _seedN];
            if ((_seedN > 0) && {is3DEN}) then { [(["msg.seedSending", _seedN] call EEM_fnc_tr), 0] call EEM_fnc_menuSay; };
        };
        // Empty session joined by an editor (fn_seedAllowed: host/admin only): the local scene
        // is adopted, not sent. Say so once when there is something local.
        if ((missionNamespace getVariable ["EEM_seedRefused", false]) isEqualTo true) then {
            missionNamespace setVariable ["EEM_seedRefused", false];
            private _locN = count (missionNamespace getVariable ["EEM_baseline", createHashMap]);
            diag_log text format ["[EEM] seed: the session is empty but only the host or an admin fills it; %1 local entities kept here, not sent", _locN];
            if ((_locN > 0) && {is3DEN}) then { [(["msg.seedNotHost", _locN] call EEM_fnc_tr), 1] call EEM_fnc_menuSay; };
        };
    };
    // Mission changed during the session, unanswered (fn_missionHold): nothing is applied to the
    // mission just loaded. The inbox keeps filling (bounded in dispatchMsg); Sync / Keep clear it.
    if (call EEM_fnc_missionHold) exitWith {
        if ((diag_tickTime - (missionNamespace getVariable ["EEM_holdLogAt", -100])) > 10) then { missionNamespace setVariable ["EEM_holdLogAt", diag_tickTime]; diag_log text format ["[EEM] drainInbox: held, the mission changed during the session (%1 op(s) waiting for Sync mission / Keep)", count (missionNamespace getVariable ["EEM_inbox", []])]; };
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
