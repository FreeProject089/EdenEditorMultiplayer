    // Poll the mission attributes (Environment: date, time, weather, fog, wind; Scenario;
    // Multiplayer; every mod section) and send what changed.
    //
    //   call EEM_fnc_missionPoll  ->  number of ops sent
    //
    // Called every frame by the pump; it does its work at most every 2 s. The mission
    // attributes used to be captured only as a tail of captureDiff, which runs after an Eden
    // history event. Not every edit of the Environment / Scenario attribute dialogs is guaranteed
    // to leave a history entry, so a change could sit unseen until some unrelated edit happened.
    // This reads the (cheap, see fn_missionAttrSnap) attribute list on its own clock.
    // The same guards as captureDiff apply: not joined, detached, a baseline rebuild pending, a
    // remote apply in progress or its suspend window each mean "not now", and the clock is NOT
    // consumed, so the poll retries next frame. A remote write refreshes its own baseline key
    // (applyMissionAttr), so it is never echoed.
    private _sent = 0;
    private _now = diag_tickTime;
    private _due = ((_now - (missionNamespace getVariable ["EEM_missionPollAt", 0])) > 2);
    // A join snapshot that has not been applied yet is not a local edit either.
    private _rsp = missionNamespace getVariable ["EEM_restorePending", nil];
    private _ready = ((isNil "_rsp") && {is3DEN} && {(missionNamespace getVariable ["EEM_joined", false])} && {!((missionNamespace getVariable ["EEM_detached", false]) isEqualTo true)} && {!(missionNamespace getVariable ["EEM_rebaselinePending", false])} && {!(canSuspend)});
    if (_due && {_ready}) then {
        if ((!(call EEM_fnc_applyBusy)) && {(_now >= (missionNamespace getVariable ["EEM_captureSuspendUntil", 0]))}) then {
            missionNamespace setVariable ["EEM_missionPollAt", _now];
            private _ops = call EEM_fnc_captureMission;
            if ((count _ops) > 0) then {
                private _batch = call EEM_fnc_newOpId;
                {
                    _x set ["batch", _batch];
                    [_x] call EEM_fnc_sendOp;
                } forEach _ops;
                _sent = count _ops;
                diag_log text format ["[EEM] missionPoll: %1 mission attribute op(s) sent", _sent];
            };
        };
    };
    _sent
