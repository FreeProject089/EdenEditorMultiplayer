    // Poll the mission attributes (Environment, Scenario, Multiplayer, mod sections) and send what changed.
    //   call EEM_fnc_missionPoll  ->  number of ops sent
    // Called every frame by the pump, works at most every 2 s. A separate clock because not every
    // edit in the attribute dialogs leaves an Eden history entry for captureDiff to see.
    // Same guards as captureDiff; when one blocks, the clock is not consumed and the next frame
    // retries. A remote write refreshes its own baseline key (applyMissionAttr), so no echo.
    private _sent = 0;
    private _now = diag_tickTime;
    private _due = ((_now - (missionNamespace getVariable ["EEM_missionPollAt", 0])) > 2);
    // A join snapshot that has not been applied yet is not a local edit either.
    private _rsp = missionNamespace getVariable ["EEM_restorePending", nil];
    private _ready = ((isNil "_rsp") && {is3DEN} && {(missionNamespace getVariable ["EEM_joined", false])} && {!((missionNamespace getVariable ["EEM_detached", false]) isEqualTo true)} && {!(missionNamespace getVariable ["EEM_rebaselinePending", false])} && {!(canSuspend)});
    if (_ready && {(call EEM_fnc_missionHold)}) then { _ready = false; };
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
