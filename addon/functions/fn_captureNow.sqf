    // An editing tool closed (Arsenal, garage, ACE Arsenal, any dialog): capture NOW.
    //
    //   [reason] call EEM_fnc_captureNow
    //
    // Arms the capture timer and the attribute sweep (like an Eden history entry) without
    // waiting for the slow rotating slice, and once more 1 s later because some tools finish
    // writing a frame after their close event. Only sets variables, so it is safe from any
    // scope (a scripted event handler, a CBA event, the display watcher).
    params [["_reason", "event", [""]]];
    missionNamespace setVariable ["EEM_hookFired", (missionNamespace getVariable ["EEM_hookFired", 0]) + 1];
    missionNamespace setVariable ["EEM_hookLast", _reason];
    diag_log text format ["[EEM] captureNow: %1 -> immediate capture and sweep", _reason];
    call EEM_fnc_captureOnHistory;
    [] spawn { sleep 1; call EEM_fnc_captureOnHistory; };
