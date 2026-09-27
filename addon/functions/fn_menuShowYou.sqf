    // Pre-fill the YOU tab: current display name, current colour index, and the
    // swatch borders. Runs on tab entry so it always reflects reality, even if
    // the value was changed in another way.
    private _d = findDisplay 313831;
    if (isNull _d) exitWith {
        diag_log "[EEM] menuShowYou: dialog not found";
    };

    private _name = missionNamespace getVariable ["EEM_name", ""];
    if !(_name isEqualType "") then { _name = "" };
    private _edit = _d displayCtrl 83;
    if (!isNull _edit) then {
        if ((ctrlText _edit) == "") then { _edit ctrlSetText (if (_name == "") then { profileName } else { _name }); };
    };

    private _idx = missionNamespace getVariable ["EEM_myColorIndex", 0];
    if !(_idx isEqualType 0) then { _idx = 0 };
    if (_idx < 0) then { _idx = 0 };
    if (_idx > 7) then { _idx = 7 };

    for "_i" from 0 to 7 do {
        private _c = _d displayCtrl (90 + _i);
        if (!isNull _c) exitWith {
            if (_i == _idx) then {
                _c ctrlSetTextColor [0.949, 0.957, 0.961, 1];
            } else {
                _c ctrlSetTextColor [0.365, 0.4, 0.42, 1];
            };
        };
    };

    private _state = _d displayCtrl 86;
    if (!isNull _state) then { _state ctrlSetText (["you.colourState", _idx + 1] call EEM_fnc_tr); };
    diag_log text format ["[EEM] menuShowYou: colour %1", _idx];
