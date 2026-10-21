    // Start the auto-save loop, once per Eden session (idempotent).
    //
    //   [] call EEM_fnc_autoSaveStart  ->  Boolean (true = started now)
    //
    // The loop wakes every 20 s and asks fn_autoSaveTick; the tick decides. Nothing is sent
    // while the setting is off.
    if (!is3DEN) exitWith { false };
    if (missionNamespace getVariable ["EEM_autoSaveRun", false]) exitWith { false };
    missionNamespace setVariable ["EEM_autoSaveRun", true];
    missionNamespace setVariable ["EEM_autoSaveAt", diag_tickTime];
    missionNamespace setVariable ["EEM_autoSaveRev", -1];
    diag_log "[EEM] autoSaveStart: loop running (acts only when the setting is not off)";
    [] spawn {
        while { missionNamespace getVariable ["EEM_running", false] } do {
            sleep 20;
            isNil { [] call EEM_fnc_autoSaveTick; };
        };
    };
    true
