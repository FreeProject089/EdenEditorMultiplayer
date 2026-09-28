    // Apply the display name AND the marker colour from the YOU tab.
    //
    // The name is what collaborators see on your marker, so it goes out with the
    // next presence frame rather than needing a rejoin. The colour used to be a
    // palette cell index chosen by clicking one of forty buttons; it is now a
    // hex value typed into a field, and this function is where an invalid one is
    // REJECTED and reported.
    private _d = findDisplay 313831;
    if (isNull _d) exitWith { diag_log "[EEM] menuApplyYou: dialog not found" };

    // ---- colour first: an invalid value must not half-apply the name --------
    private _field = _d displayCtrl 87;
    private _swatch = _d displayCtrl 89;
    private _state = _d displayCtrl 86;
    private _typed = "";
    if (!isNull _field) then { _typed = ctrlText _field; };
    if !(_typed isEqualType "") then { _typed = ""; };

    private _parsed = ["toRgb", _typed] call EEM_fnc_colorHex;
    private _ok = _parsed select 0;
    private _rgb = _parsed select 1;

    if !(_ok) exitWith {
        if (!isNull _state) then { _state ctrlSetTextColor [0.945, 0.416, 0.290, 1]; };
        if (!isNull _state) then { _state ctrlSetText (["you.badHex", _typed] call EEM_fnc_tr); };
        diag_log text format ["[EEM] menuApplyYou: rejected colour %1", _typed];
        // The name is left alone. A half-applied Apply is the sort of thing where
        // the user presses it twice and gets two different results.
    };

    missionNamespace setVariable ["EEM_myColor", _rgb];
    missionNamespace setVariable ["EEM_myColorHex", _typed];
    // Kept because presence frames and older peers still carry a cell index; -1
    // means "custom", and nothing treats that as a cell.
    missionNamespace setVariable ["EEM_myColorIndex", -1];

    if (!isNull _swatch) then { _swatch ctrlSetBackgroundColor (_rgb + [1]); };
    if (!isNull _state) then {
        _state ctrlSetTextColor [0.639, 0.749, 0.208, 1];
        _state ctrlSetText (["you.colourSet", _typed] call EEM_fnc_tr);
    };

    // ---- name ---------------------------------------------------------------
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

    diag_log text format ["[EEM] display name %1, colour #%2", _clean, _typed];
    systemChat (["msg.nameSet", _clean] call EEM_fnc_tr);
