    // Shows, hides or toggles the dock and saves the state in the profile.
    //   [true | false | "toggle"] call EEM_fnc_dockShow  ->  new visibility
    params [["_mode", "toggle"]];
    private _g = [313850] call EEM_fnc_dockCtrl;
    if (isNull _g) exitWith {
        diag_log "[EEM] dockShow: the dock (idc 313850) does not exist in Eden's display";
        false
    };
    private _want = !(ctrlShown _g);
    if (_mode isEqualType true) then { _want = _mode; };
    _g ctrlShow _want;
    missionNamespace setVariable ["EEM_dockOpen", _want];
    profileNamespace setVariable ["EEM_dockOpen", _want];
    if (_want) then {
        [] call EEM_fnc_dockLayout;
        [] call EEM_fnc_dockTab;
    };
    diag_log text format ["[EEM] dockShow: visible=%1", _want];
    _want
