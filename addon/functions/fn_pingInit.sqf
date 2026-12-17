    // Install the ping and map-presence hooks, once per Eden session.
    //   [] call EEM_fnc_pingInit  ->  bool
    // Draw3D -> EEM_fnc_drawPings; display 313 KeyDown / KeyUp -> EEM's shortcuts (fn_keysDock "hook",
    // the ping at the cursor among them, Alt+Q by default); Shift+middle click -> ping at the
    // cursor; the Eden 2D map's Draw -> EEM_fnc_drawMap.
    // The map is found by idc 51, then by type 101 (CT_MAP_MAIN) in case the idc changes.
    if (!is3DEN) exitWith { false };
    if (missionNamespace getVariable ["EEM_pingInstalled", false]) exitWith { true };
    missionNamespace setVariable ["EEM_pingInstalled", true];
    addMissionEventHandler ["Draw3D", { call EEM_fnc_drawPings; }];
    [] spawn {
        waitUntil { !isNull (findDisplay 313) };
        private _d = findDisplay 313;
        // Display 313 can outlive a preview with its first handlers still attached (AGENTS.md §4.26).
        // EEM's shortcuts (fn_keyDown, the keys in fn_keys): once per display, see fn_keysDock "hook".
        ["hook"] call EEM_fnc_keysDock;
        _d displayAddEventHandler ["MouseButtonDown", { if ([format ["EEM_f_pingMouse%1", _this select 1]] call EEM_fnc_ehOnce) then { _this call EEM_fnc_pingMouse } else { false } }];
        private _map = _d displayCtrl 51;
        private _ix = -1;
        if (isNull _map) then {
            _ix = (allControls _d) findIf { (ctrlType _x) == 101 };
            if (_ix >= 0) then { _map = (allControls _d) select _ix; };
        };
        if (isNull _map) exitWith {
            diag_log "[EEM] pingInit: no map control found in display 313, map overlay not installed";
        };
        _map ctrlAddEventHandler ["Draw", { call EEM_fnc_drawMap }];
        // A control cannot go in missionNamespace: Eden shows a serialization error (AGENTS.md §4.26).
        uiNamespace setVariable ["EEM_mapCtrl", _map];
        diag_log text format ["[EEM] pingInit: map overlay on control type %1 idc %2", ctrlType _map, ctrlIDC _map];
    };
    diag_log "[EEM] pingInit: installed (Draw3D, EEM shortcuts, Shift+middle click)";
    true
