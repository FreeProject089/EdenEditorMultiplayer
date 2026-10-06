    // Start the periodic local backup (every 2 minutes), once per Eden session.
    //
    //   [] call EEM_fnc_backupStart  ->  Boolean (true = started now)
    //
    // The loop only stores while in a session and when something moved (backupNow
    // decides). Idempotent: init3DEN calls it once, a second call is a no-op.
    if (!is3DEN) exitWith { false };
    if (missionNamespace getVariable ["EEM_backupRun", false]) exitWith { false };
    missionNamespace setVariable ["EEM_backupRun", true];
    diag_log text "[EEM] backupStart: periodic local backup every 120 s";
    [] spawn {
        while { true } do {
            sleep 120;
            isNil { ["timer"] call EEM_fnc_backupNow; };
        };
    };
    true
