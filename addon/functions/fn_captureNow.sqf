    // Captures immediately after an editing tool closes (Arsenal, garage, ACE Arsenal, dialogs).
    //   [reason] call EEM_fnc_captureNow
    // Runs again 1 s later: some tools finish writing a frame after their close event.
    params [["_reason", "event", [""]]];
    missionNamespace setVariable ["EEM_hookFired", (missionNamespace getVariable ["EEM_hookFired", 0]) + 1];
    missionNamespace setVariable ["EEM_hookLast", _reason];
    diag_log text format ["[EEM] captureNow: %1 -> immediate capture and sweep", _reason];
    call EEM_fnc_captureOnHistory;
    [] spawn { uiSleep 1; call EEM_fnc_captureOnHistory; };
