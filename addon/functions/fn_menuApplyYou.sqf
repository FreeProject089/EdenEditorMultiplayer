    // Apply the display name from the YOU tab. The name is what collaborators
    // see on your marker, so it goes out with the next presence frame rather than
    // needing a rejoin.
    private _d = findDisplay 313831;
    if (isNull _d) exitWith { diag_log "[EEM] menuApplyYou: dialog not found" };
    private _p = ctrlText (_d displayCtrl 83);
    if !(_p isEqualType "") exitWith { diag_log "[EEM] menuApplyYou: name is not text" };
    private _clean = (_p trim [0]);
    // Control characters would break the one-line status hint that shows this
    // name, and the server caps it anyway; strip here so the RPT is readable.
    _clean = (_clean splitString toString [char] 1 toString [char] 31) joinString "";
    if (_clean == "") then { _clean = profileName; };
    if (count _clean > 24) then { _clean = _clean select [0, 24]; };

    missionNamespace setVariable ["EEM_name", _clean];
    [] call EEM_fnc_presenceTick;

    private _state = _d displayCtrl 86;
    if (!isNull _state) then { _state ctrlSetText format ["marker colour %1 of 8", (missionNamespace getVariable ["EEM_myColorIndex", 0]) + 1]; };
    diag_log text format ["[EEM] display name set to %1", _clean];
    systemChat format ["[EEM] collaborators will see you as %1", _clean];
