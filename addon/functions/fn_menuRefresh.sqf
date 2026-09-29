    private _d = findDisplay 313831;
    if (isNull _d) exitWith {
        diag_log "[EEM] menuRefresh: dialog not found, status not updated";
    };

    // ---- connection LED + word ----------------------------------------
    private _on = (missionNamespace getVariable ["EEM_connected", false]);
    if (!(_on isEqualType false)) then { _on = false; };
    private _led = _d displayCtrl 13;
    if (!isNull _led) exitWith {
        if (_on) then {
            _led ctrlSetBackgroundColor [0.639, 0.749, 0.208, 1];
        } else {
            _led ctrlSetBackgroundColor [0.427, 0.424, 0.306, 1];
        };
    };
    private _word = _d displayCtrl 14;
    if (!isNull _word) exitWith {
        _word ctrlSetText (if (_on) then { "ONLINE" } else { "OFFLINE" });
        if (_on) then {
            _word ctrlSetTextColor [0.639, 0.749, 0.208, 1];
        } else {
            _word ctrlSetTextColor [0.545, 0.584, 0.612, 1];
        };
    };
