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
    if (!(uiNamespace getVariable ["EEM_appAutoOpened", false])) then {
        uiNamespace setVariable ["EEM_appAutoOpened", true];
        [] spawn {
            uiSleep 3;
            // Only an app that is really there: app.open falls back to the browser download page,
            // which must never open by itself on every game start. app.find launches nothing.
            private _fr = "EEM" callExtension ["app.find", []];
            private _found = "";
            if ((_fr isEqualType []) && {(count _fr) > 0}) then { _found = _fr select 0; };
            if (!(_found isEqualType "")) then { _found = ""; };
            if (_found != "app") exitWith { diag_log text format ["[EEM] preStart: EEM app not installed (app.find=%1), not opened", _found]; };
            if (isNil "EEM_fnc_openApp") exitWith { diag_log "[EEM] preStart: EEM_fnc_openApp missing, app not opened"; };
            diag_log "[EEM] preStart: auto-opening EEM app (found, once per game process)";
            [] call EEM_fnc_openApp;
        };
    };
    true
