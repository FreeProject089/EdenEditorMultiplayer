    // Join bulk state: snapshot (logged; full restore onto a dirty Eden is
    // Phase-6 scope) + queued incremental ops for the normal empty-join case.
    // Scheduler-safe (queues only); the unscheduled drains apply.
    params ["_m"];
    private _rev = _m getOrDefault ["revision", 0];
    private _snap = _m getOrDefault ["snapshot", nil];
    private _snapRev = -1;
    if (!isNil "_snap") then { _snapRev = _snap getOrDefault ["revision", -1]; };
    private _ops = _m getOrDefault ["ops", []];
    diag_log text format ["[EEM] session.state rev=%1 snapRev=%2 ops=%3", _rev, _snapRev, count _ops];
    if (_ops isEqualType []) then {
        private _box = missionNamespace getVariable ["EEM_inbox", []];
        _box append _ops;
        missionNamespace setVariable ["EEM_inbox", _box];
    };
    // Explicit restore (menu "Restore latest snapshot" / snapshot.restore):
    // wipe + rebuild. NEVER automatic — only this flag triggers it.
    if ((_m getOrDefault ["restore", false]) && {!isNil "_snap"}) then {
        systemChat ("[EEM] " + (["msg.snapshotReceived"] call EEM_fnc_tr));
        missionNamespace setVariable ["EEM_restorePending", _snap];
    };
