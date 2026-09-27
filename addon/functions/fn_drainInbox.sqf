    // Applies queued inbound ops in arrival order. Safe to call from anywhere;
    // defers when scheduled (collect3DENHistory requires unscheduled).
    if (canSuspend) exitWith {};
    if ((missionNamespace getVariable ["EEM_applyDepth", 0]) > 0) exitWith {};
    // A pending snapshot restore always goes first (it resets the watermark
    // the queued ops continue from).
    private _rs = missionNamespace getVariable ["EEM_restorePending", nil];
    if (!isNil "_rs") then {
        missionNamespace setVariable ["EEM_restorePending", nil];
        [_rs] call EEM_fnc_restoreSnapshot;
    };
    private _box = missionNamespace getVariable ["EEM_inbox", []];
    if (_box isEqualTo []) exitWith {};
    missionNamespace setVariable ["EEM_inbox", []];
    {
        [_x] call EEM_fnc_applyRemoteOp;
    } forEach _box;
