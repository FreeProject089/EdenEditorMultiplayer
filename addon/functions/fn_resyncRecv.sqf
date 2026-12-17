    // Store an arriving sync.full.state for drainInbox to apply unscheduled.
    //   [msg] call EEM_fnc_resyncRecv  ->  true if stored
    // A state this client did not request is ignored, so a late duplicate cannot rebuild
    // the mission.
    params [["_m", createHashMap, [createHashMap]]];
    if (!(missionNamespace getVariable ["EEM_resyncWant", false])) exitWith {
        diag_log "[EEM] resync: a state arrived but none was requested, ignored";
        false
    };
    missionNamespace setVariable ["EEM_resyncWant", false];
    missionNamespace setVariable ["EEM_resyncPending", _m];
    diag_log text format ["[EEM] resync: server state received rev=%1", _m getOrDefault ["revision", 0]];
    true
