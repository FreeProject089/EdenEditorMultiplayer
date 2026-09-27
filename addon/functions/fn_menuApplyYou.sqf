    // Apply the display name from the YOU tab. The name is what collaborators
    // see on your marker, so it goes out with the next presence frame rather than
    // needing a rejoin.
    private _d = findDisplay 313831;
    if (isNull _d) exitWith { diag_log "[EEM] menuApplyYou: dialog not found" };
    private _p = ctrlText (_d displayCtrl 83);
    if !(_p isEqualType "") exitWith { diag_log "[EEM] menuApplyYou: name is not text" };

    // Sanitise the name by hand rather than by pattern.
    //
    // The first version tried `_clean splitString toString [char] 1 toString
    // [char] 31`, which is a COMPILE error, not a runtime one: `toString` and
    // `char` are commands, so they read `toString [char] 1` as three commands
    // applied to one. The engine reported "Error ) manquante" and dropped the
    // whole file, so Apply did nothing. A loop over the code points says exactly
    // what it keeps, which is the property that matters: a display name ends up
    // in a one-line status hint and in a log, and a control character in either
    // is unreadable.
    private _keep = [];
    {
        private _code = _x;
        if ((_code >= 32) && {_code <= 126}) then { _keep pushBack (toString _code); };
    } forEach (toArray _p);

    private _clean = _keep joinString "";
    if (_clean == "") then { _clean = profileName; };
    if !(_clean isEqualType "") then { _clean = profileName; };
    if (count _clean > 24) then { _clean = _clean select [0, 24]; };

    missionNamespace setVariable ["EEM_name", _clean];
    [] call EEM_fnc_presenceTick;

    private _state = _d displayCtrl 86;
    if (!isNull _state) then { _state ctrlSetText (["you.colourState", (missionNamespace getVariable ["EEM_myColorIndex", 12]) + 1, 40] call EEM_fnc_tr); };
    diag_log text format ["[EEM] display name set to %1", _clean];
    systemChat (["msg.nameSet", _clean] call EEM_fnc_tr);
