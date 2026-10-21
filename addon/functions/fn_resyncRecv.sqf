    // sync.full.state arrived: queue it for the unscheduled drain (drainInbox).
    //
    //   [msg] call EEM_fnc_resyncRecv
    //
    // Scheduler-safe (stores only). A state nobody asked for is ignored: the server
    // only sends it to the requester, but a late duplicate must not rebuild the mission.
    params [["_m", createHashMap, [createHashMap]]];
    if (!(missionNamespace getVariable ["EEM_resyncWant", false])) exitWith {
        diag_log "[EEM] resync: a state arrived but none was requested, ignored";
        false
    };
    missionNamespace setVariable ["EEM_resyncWant", false];
    missionNamespace setVariable ["EEM_resyncPending", _m];
    diag_log text format ["[EEM] resync: server state received rev=%1", _m getOrDefault ["revision", 0]];
    true
