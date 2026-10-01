    // Puts an EEM button on the main menu (display 0) and keeps it there.
    //
    // No CBA and no config patch of RscDisplayMain: a wrong base class in a patched
    // display breaks the whole mod at load, while a script that fails only loses
    // the button. The main menu is rebuilt each time the player comes back to it,
    // so this is a loop that decorates the display it finds, once per instance.
    // It never stops: while Eden (display 313) is up it idles, and it decorates
    // the next main menu after Eden exits. It writes a heartbeat in uiNamespace;
    // preInit (which reruns on every mission start) respawns it only if the
    // heartbeat is stale, i.e. the engine killed the script with the mission.
    //
    // Spawned from preInit (fn_preInit). Scheduled, UI only.
    if (!hasInterface) exitWith {
        diag_log "[EEM] mainButton: no interface, nothing to decorate";
    };
    private _last = displayNull;
    private _nullLogged = false;
    while { true } do {
        uiNamespace setVariable ["EEM_mainBeat", diag_tickTime];
        if (isNull (findDisplay 313)) then {
            private _m = findDisplay 0;
            if (isNull _m) then {
                if (!_nullLogged) then {
                    _nullLogged = true;
                    diag_log "[EEM] mainButton: findDisplay 0 is null (no main menu yet)";
                };
            };
            if (!isNull _m && {!(_m isEqualTo _last)}) then {
                _last = _m;
                _nullLogged = false;
                private _b = _m ctrlCreate ["RscButtonMenu", -1];
                _b ctrlSetPosition [safeZoneX + safeZoneW - 0.33, safeZoneY + 0.02, 0.31, 0.055];
                _b ctrlSetText "EEM - Eden Multiplayer";
                _b ctrlSetBackgroundColor [0.063, 0.075, 0.082, 0.92];
                _b ctrlSetTextColor [0.639, 0.749, 0.208, 1];
                _b ctrlSetTooltip "Open the Eden Multiplayer window (status, sessions, docs)";
                _b ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_mainOpen; }];
                _b ctrlCommit 0;
                diag_log "[EEM] mainButton: EEM button added to the main menu";
            };
        };
        sleep 0.5;
    };
