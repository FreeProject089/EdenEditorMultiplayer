    params ["_tab"];
    if (!(_tab isEqualType 0)) then { _tab = 0; };

    private _d = findDisplay 313831;
    if (isNull _d) exitWith {
        diag_log "[EEM] menuTab: dialog not found, nothing to switch";
    };

    // Show one panel, hide the other two. Hidden via ctrlShow rather than
    // deleted, so switching tabs never rebuilds a control the user was typing
    // into: the code and password fields keep their content across a round trip
    // to the About tab and back.
    private _panels = [[30, 31, 32, 33, 34, 35, 36, 37, 38, 79], [40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 60, 61, 62, 63], [50, 51, 52, 53, 80, 81, 82, 83, 84, 85, 86, 90, 91, 92, 93, 94, 95, 96, 97]];
    for "_i" from 0 to (count _panels) - 1 do {
        private _ids = _panels select _i;
        {
            private _c = _d displayCtrl _x;
            if (!isNull _c) then { _c ctrlShow (_i == _tab); };
        } forEach _ids;
    };

    // Tab buttons: the active one is accent-filled, the others stay neutral.
    private _tabs = [20, 21, 22, 23];
    {
        private _c = _d displayCtrl _x;
        if (!isNull _c) exitWith {
            if (_x == (20 + _tab)) then {
                _c ctrlSetTextColor [0.949, 0.957, 0.961, 1];
            } else {
                _c ctrlSetTextColor [0.545, 0.584, 0.612, 1];
            };
        };
    } forEach _tabs;

    missionNamespace setVariable ["EEM_menuTab", _tab];

    // The Join tab is the one that shows live data, so ask for it on entry
    // rather than making the user press Refresh to see an empty list.
    if (_tab == 0) then { [] call EEM_fnc_menuRequestLobbies; };
    if (_tab == 2) then { [] call EEM_fnc_menuAbout; };
    if (_tab == 3) then { [] call EEM_fnc_menuShowYou; };
