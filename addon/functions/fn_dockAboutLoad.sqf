    // onLoad of RscDisplayEEMAbout: fill the version line (the rest is static text).
    params [["_d", displayNull, [displayNull]]];
    if (isNull _d) exitWith { diag_log "[EEM] dockAboutLoad: no display"; };
    private _v = getText (configFile >> "CfgPatches" >> "EEM" >> "versionStr");
    private _line = "";
    _line = format ["Version %1", _v];
    private _c = _d displayCtrl 313954;
    if (!isNull _c) then { _c ctrlSetText _line; };
    diag_log text format ["[EEM] dockAboutLoad: %1", _line];
