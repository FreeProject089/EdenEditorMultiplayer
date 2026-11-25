    // Pure decision for "Open Eden at start" (no UI, no engine reads).
    //   [enabled, intentPending, edenOpen, doneThisProcess, mainMenuUp] call EEM_fnc_edenStartPlan
    //       -> "none" | "wait" | "open"
    // "done" is per game process, so returning to the main menu from Eden never reopens it;
    // a pending launcher intent takes precedence.
    params ["_on", "_pending", "_eden", "_done", "_menu"];
    if (!(_on isEqualTo true)) exitWith { "none" };
    if (_done isEqualTo true) exitWith { "none" };
    if (_eden isEqualTo true) exitWith { "none" };
    if (_pending isEqualTo true) exitWith { "none" };
    if (!(_menu isEqualTo true)) exitWith { "wait" };
    "open"
