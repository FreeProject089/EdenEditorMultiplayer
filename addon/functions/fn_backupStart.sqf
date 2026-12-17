    // Starts the periodic local backup (every 2 minutes) once per Eden session;
    // fn_backupNow decides whether anything needs storing.
    //   [] call EEM_fnc_backupStart  ->  true when started by this call
    if (!is3DEN) exitWith { false };
    if (missionNamespace getVariable ["EEM_backupRun", false]) exitWith { false };
    missionNamespace setVariable ["EEM_backupRun", true];
    diag_log text "[EEM] backupStart: periodic local backup every 120 s";
    [] spawn {
        while { true } do {
            uiSleep 120;
            // isNil with code: runs the backup unscheduled, in one piece. Not a test.
            isNil { ["timer"] call EEM_fnc_backupNow; };
        };
    };
    true
