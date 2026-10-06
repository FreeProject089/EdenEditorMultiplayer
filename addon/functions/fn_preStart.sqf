    // Runs once at game start, before the main menu: starts the main-menu watcher.
    // preInit only runs when a world loads, so it cannot hook the main menu (AGENTS.md §4.22).
    // preInit also spawns the watcher; the uiNamespace heartbeat keeps a single copy running.
    diag_log "[EEM] preStart: running, main-menu hook ready";
    if (!hasInterface) exitWith { diag_log "[EEM] preStart: no interface, no main-menu hook"; };
    if ((diag_tickTime - (uiNamespace getVariable ["EEM_mainBeat", -100])) > 3) then {
        [] spawn EEM_fnc_mainButton;
        diag_log "[EEM] preStart: mainButton spawned";
    };
    // preInit is not guaranteed to have run (same as in init3DEN).
    [] call EEM_fnc_preInit;
    true
