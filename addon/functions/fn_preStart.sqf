    // Runs ONCE at application start (preStart), before any main menu or mission.
    //
    // WHY: fn_preInit only runs when a mission/world starts. Measured 2026-10-06:
    // after a first-run Welcome screen the game stayed on the main menu, preInit
    // never ran, so no [EEM] line existed and neither the main-menu button nor the
    // launch-intent fallback (fn_intentEden) could act. preStart does not depend on
    // a world loading. fn_preInit still spawns the watcher too; the heartbeat in
    // uiNamespace keeps it from running twice.
    diag_log "[EEM] preStart: running, main-menu hook ready";
    if (!hasInterface) exitWith { diag_log "[EEM] preStart: no interface, no main-menu hook"; };
    if ((diag_tickTime - (uiNamespace getVariable ["EEM_mainBeat", -100])) > 3) then {
        [] spawn EEM_fnc_mainButton;
        diag_log "[EEM] preStart: mainButton spawned";
    };
    // Same reason as init3DEN: preInit is not guaranteed to run (see there).
    [] call EEM_fnc_preInit;
    true
