    params ["_vis"];
    if !(_vis isEqualType "") exitWith {
        diag_log "[EEM] menuSetVisibility: expected a string";
    };

    // Only two values are legal, and anything else falls back to public: a
    // typo must never make a lobby private, because the user would then be
    // unable to find their own session in the list.
    private _v = if (_vis == "private") then { "private" } else { "public" };
    missionNamespace setVariable ["EEM_hostVisibility", _v];

    private _d = findDisplay 313831;
    if (isNull _d) exitWith {
        diag_log text format ["[EEM] visibility set to %1 (dialog closed)", _v];
    };

    // The chosen button is accent-filled; the other stays neutral. Done with
    // text colour rather than background so the two remain legible either way.
    private _pub = _d displayCtrl 47;
    private _priv = _d displayCtrl 78;
    if (_v == "public") then {
        if (!isNull _pub) then { _pub ctrlSetTextColor [0.051, 0.063, 0.020, 1]; };
        if (!isNull _priv) then { _priv ctrlSetTextColor [0.761, 0.788, 0.804, 1]; };
    } else {
        if (!isNull _pub) then { _pub ctrlSetTextColor [0.761, 0.788, 0.804, 1]; };
        if (!isNull _priv) then { _priv ctrlSetTextColor [0.051, 0.063, 0.020, 1]; };
    };
    diag_log text format ["[EEM] visibility set to %1", _v];
