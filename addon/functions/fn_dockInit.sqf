    // Start the native EEM UI. Called once from init3DEN (Eden only).
    //
    // The dock controls are in config.cpp (display3DEN >> Controls >> EEM_Dock), so they
    // exist as soon as the Eden display does; this restores the saved preferences, applies
    // the layout and starts a light refresh loop (twice a second, and it returns at once
    // while the dock is hidden). The presence preference lives here too:
    // EEM_presenceActiveOnly (profileNamespace), default OFF = everybody visible all the time.
    if (!is3DEN) exitWith { false };
    private _a = profileNamespace getVariable ["EEM_presenceActiveOnly", false];
    if !(_a isEqualType true) then { _a = false; };
    missionNamespace setVariable ["EEM_presenceActiveOnly", _a];
    private _side = profileNamespace getVariable ["EEM_dockSide", "left"];
    if !(_side in ["left", "right"]) then { _side = "left"; };
    missionNamespace setVariable ["EEM_dockSide", _side];
    private _fold = (profileNamespace getVariable ["EEM_dockCollapsed", false]) isEqualTo true;
    missionNamespace setVariable ["EEM_dockCollapsed", _fold];
    private _tab = profileNamespace getVariable ["EEM_dockTab", 0];
    if !(_tab isEqualType 0) then { _tab = 0; };
    missionNamespace setVariable ["EEM_dockTab", _tab];
    diag_log text format ["[EEM] dockInit: activeOnly=%1 side=%2 tab=%3", _a, _side, _tab];
    [] call EEM_fnc_autoSaveStart;
    [] spawn {
        waitUntil { !isNull (findDisplay 313) };
        sleep 0.5;
        private _open = (profileNamespace getVariable ["EEM_dockOpen", true]) isEqualTo true;
        private _g = [313850] call EEM_fnc_dockCtrl;
        if (isNull _g) exitWith {
            diag_log "[EEM] dockInit: the dock control (idc 313850) is missing from display 313, check the RPT for a config load error";
        };
        [] call EEM_fnc_dockLayout;
        [_open] call EEM_fnc_dockShow;
        diag_log text format ["[EEM] dockInit: dock ready, open=%1", _open];
        // The last game session did not end cleanly (extension marker): offer to collect the logs.
        sleep 3;
        [] call EEM_fnc_reportCrashOffer;
        while { missionNamespace getVariable ["EEM_running", false] } do {
            [] call EEM_fnc_dockRefresh;
            sleep 0.5;
        };
    };
    true
