    // Select a page of the dock (0 Session, 1 People, 2 Branch, 3 Saves, 4 Settings).
    //   [n] call EEM_fnc_dockTab      [] re-applies the current page
    // Opening a page also asks the server for the data that page shows.
    params [["_n", -1, [0]]];
    private _g = [313850] call EEM_fnc_dockCtrl;
    if (isNull _g) exitWith { false };
    if (_n < 0) then { _n = missionNamespace getVariable ["EEM_dockTab", 0]; };
    if (_n > 4) then { _n = 0; };
    missionNamespace setVariable ["EEM_dockTab", _n];
    profileNamespace setVariable ["EEM_dockTab", _n];
    if (!(ctrlShown _g)) then { [true] call EEM_fnc_dockShow; };
    private _i = 0;
    private _grp = controlNull;
    private _btn = controlNull;
    for "_i" from 0 to 4 do {
        _grp = [313870 + _i] call EEM_fnc_dockCtrl;
        if (!isNull _grp) then { _grp ctrlShow (_i == _n); };
        _btn = [313865 + _i] call EEM_fnc_dockCtrl;
        if (!isNull _btn) then {
            if (_i == _n) then {
                _btn ctrlSetBackgroundColor [1, 0.69, 0, 1];
                _btn ctrlSetTextColor [0.106, 0.114, 0.09, 1];
            } else {
                _btn ctrlSetBackgroundColor [0, 0, 0, 1];
                _btn ctrlSetTextColor [0.90, 0.886, 0.827, 1];
            };
        };
    };
    if (_n == 0) then { ["sessions"] call EEM_fnc_dockQuery; };
    if (_n == 2) then { ["branch.list", ""] call EEM_fnc_sendCtrl; };
    if (_n == 3) then { [createHashMap] call EEM_fnc_actSnapshotList; };
    [] call EEM_fnc_dockRefresh;
    true
