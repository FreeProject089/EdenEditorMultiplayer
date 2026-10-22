    // Install the ping and map-presence hooks (once per Eden session).
    //
    //   [] call EEM_fnc_pingInit  ->  bool
    //
    //   * Draw3D            -> EEM_fnc_drawPings  (pulsing ring + icon3D + name + distance)
    //   * Display 313 keys  -> Alt+Q places a ping at the cursor (KeyDown)
    //   * Display 313 mouse -> Shift+middle click places a ping at the cursor
    //   * the Eden 2D map   -> ctrlAddEventHandler "Draw": EEM_fnc_drawMap
    //
    // The map control is looked up as idc 51 (the one Eden's own scripts use), then by TYPE
    // (101 = CT_MAP_MAIN), so a change of idc does not silently drop the overlay.
    // Everything is installed once: EEM_pingInstalled guards a second call.
    if (!is3DEN) exitWith { false };
    if (missionNamespace getVariable ["EEM_pingInstalled", false]) exitWith { true };
    missionNamespace setVariable ["EEM_pingInstalled", true];
    addMissionEventHandler ["Draw3D", { call EEM_fnc_drawPings; }];
    [] spawn {
        waitUntil { !isNull (findDisplay 313) };
        private _d = findDisplay 313;
        _d displayAddEventHandler ["KeyDown", { call EEM_fnc_pingKey }];
        _d displayAddEventHandler ["MouseButtonDown", { call EEM_fnc_pingMouse }];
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
        missionNamespace setVariable ["EEM_mapCtrl", _map];
        diag_log text format ["[EEM] pingInit: map overlay on control type %1 idc %2", ctrlType _map, ctrlIDC _map];
    };
    diag_log "[EEM] pingInit: installed (Draw3D, Alt+Q, Shift+middle click)";
    true
