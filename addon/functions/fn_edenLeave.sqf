    // Leave the Eden editor for the main menu (used to re-enter on another terrain).
    //
    //   [] call EEM_fnc_edenLeave  ->  true when a close was issued
    //
    // The intent stays in uiNamespace (EEM_intent, EEM_intentPending); the main-menu
    // watcher (fn_mainButton) sees EEM_worldSwitch and runs fn_intentEden, which
    // presses Editor and picks the intent's world. Only called on an EMPTY scenario
    // (fn_intentWorldPlan), so nothing unsaved is lost.
    // UNVERIFIED in the engine: closeDisplay 2 on display 313 returning to the menu.
    private _d = findDisplay 313;
    if (isNull _d) exitWith { diag_log "[EEM] edenLeave: Eden display not found, nothing to close"; false };
    uiNamespace setVariable ["EEM_worldSwitch", true];
    diag_log "[EEM] edenLeave: closing the Eden display (closeDisplay 2) to return to the main menu";
    _d closeDisplay 2;
    true
