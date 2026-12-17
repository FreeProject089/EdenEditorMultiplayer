    // Starts the auto-save loop once per Eden session; fn_autoSaveTick decides whether to save.
    //   [] call EEM_fnc_autoSaveStart  ->  true when started by this call
    if (!is3DEN) exitWith { false };
    if (missionNamespace getVariable ["EEM_autoSaveRun", false]) exitWith { false };
    missionNamespace setVariable ["EEM_autoSaveRun", true];
    missionNamespace setVariable ["EEM_autoSaveAt", diag_tickTime];
    missionNamespace setVariable ["EEM_autoSaveRev", -1];
    diag_log "[EEM] autoSaveStart: loop running (acts only when the setting is not off)";
    [] spawn {
        while { missionNamespace getVariable ["EEM_running", false] } do {
            uiSleep 20;
            // isNil with code: runs the tick unscheduled, in one piece. Not a test.
            isNil { [] call EEM_fnc_autoSaveTick; };
        };
    };
    true
