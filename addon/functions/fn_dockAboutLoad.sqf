    // onLoad of RscDisplayEEMAbout (credits): the version comes from CfgPatches, never a literal.
    params [["_d", displayNull, [displayNull]]];
    if (isNull _d) exitWith { diag_log "[EEM] dockAboutLoad: no display"; };
    private _v = getText (configFile >> "CfgPatches" >> "EEM" >> "versionStr");
    if (_v == "") then { _v = "?"; };
    private _line = "";
    _line = format ["Version %1 - Early Access", _v];
    private _c = _d displayCtrl 313954;
    if (!isNull _c) then { _c ctrlSetText _line; };
    diag_log text format ["[EEM] dockAboutLoad: %1", _line];
