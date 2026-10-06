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
    // The launcher's launch intent is read here, once per process, as early as
    // the first script slice (the extension deletes the file on read).
    diag_log "[EEM] main: hook ready";
    private _intent = [] call EEM_fnc_intentRead;
    if (uiNamespace getVariable ["EEM_intentPending", false]) then {
        // The game is on the main menu with a session to open: try to press Editor.
        [] spawn EEM_fnc_intentEden;
    };
    // Z-ORDER. Controls of a display draw in creation order, so a button created
    // once at start sat UNDER everything the main menu added afterwards (spotlight
    // tiles, news, the BI buttons it rebuilds). Measured by the person: the entry
    // was hidden behind other buttons. So it is created last and RE-created
    // (delete, create) whenever the display's control count changed after ours,
    // at most once every 2 s, which puts it back on top of whatever was added.
    private _last = displayNull;
    private _btn = controlNull;
    private _cnt = -1;
    private _lastMade = -100;
    private _nullLogged = false;
    private _btn2 = controlNull;
    private _hintShown = "";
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
            if (!isNull _m) then {
                if (uiNamespace getVariable ["EEM_worldSwitch", false]) then {
                    uiNamespace setVariable ["EEM_worldSwitch", false];
                    diag_log "[EEM] mainButton: back on the main menu after a world switch, reopening Eden on the intent's world";
                    [] spawn EEM_fnc_intentEden;
                };
                private _now = count (allControls _m);
                private _need = false;
                if (!(_m isEqualTo _last)) then { _need = true; };
                if ((_now != _cnt) && {(diag_tickTime - _lastMade) > 2}) then { _need = true; };
                private _hint = uiNamespace getVariable ["EEM_edenHint", ""];
                if (!(_hint isEqualTo _hintShown)) then { _need = true; };
                if (_need) then {
                    if (!isNull _btn) then { ctrlDelete _btn; };
                    if (!isNull _btn2) then { ctrlDelete _btn2; };
                    _hintShown = _hint;
                    _last = _m;
                    _nullLogged = false;
                    _btn = _m ctrlCreate ["RscButtonMenu", -1];
                    _btn ctrlSetPosition [safeZoneX + safeZoneW - 0.33, safeZoneY + 0.02, 0.31, 0.055];
                    _btn ctrlSetText "EEM - Eden Multiplayer";
                    _btn ctrlSetBackgroundColor [0.063, 0.075, 0.082, 0.92];
                    _btn ctrlSetTextColor [0.639, 0.749, 0.208, 1];
                    _btn ctrlSetTooltip "Open the Eden Multiplayer window (status, sessions, docs)";
                    _btn ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_mainOpen; }];
                    _btn ctrlEnable true;
                    _btn ctrlShow true;
                    _btn ctrlCommit 0;
                    if (_hint != "") then {
                        _btn2 = _m ctrlCreate ["RscButtonMenu", -1];
                        _btn2 ctrlSetPosition [safeZoneX + safeZoneW - 0.83, safeZoneY + 0.085, 0.81, 0.055];
                        _btn2 ctrlSetText _hint;
                        _btn2 ctrlSetBackgroundColor [0.063, 0.075, 0.082, 0.92];
                        _btn2 ctrlSetTextColor [0.95, 0.75, 0.2, 1];
                        _btn2 ctrlSetTooltip "Try to open the editor again (click Editor yourself if it fails)";
                        _btn2 ctrlAddEventHandler ["ButtonClick", { [] spawn EEM_fnc_intentEden; }];
                        _btn2 ctrlCommit 0;
                    };
                    _cnt = count (allControls _m);
                    _lastMade = diag_tickTime;
                    diag_log text format ["[EEM] mainButton: EEM button on top of the main menu (%1 controls)", _cnt];
                };
            };
        };
        sleep 0.5;
    };
