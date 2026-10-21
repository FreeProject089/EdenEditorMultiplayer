    // In-game "Open Eden at start": the pure decision. No UI, no engine reads.
    //
    //   [enabled, intentPending, edenOpen, doneThisProcess, mainMenuUp] call EEM_fnc_edenStartPlan
    //       -> "none" | "wait" | "open"
    //
    // It can never loop: "done" is set (uiNamespace, per game process) the moment it says open, so
    // coming back to the main menu from Eden does not reopen it; a launcher intent that already
    // drives the start wins; the option is OFF unless the person switched it on.
    params ["_on", "_pending", "_eden", "_done", "_menu"];
    if (!(_on isEqualTo true)) exitWith { "none" };
    if (_done isEqualTo true) exitWith { "none" };
    if (_eden isEqualTo true) exitWith { "none" };
    if (_pending isEqualTo true) exitWith { "none" };
    if (!(_menu isEqualTo true)) exitWith { "wait" };
    "open"
