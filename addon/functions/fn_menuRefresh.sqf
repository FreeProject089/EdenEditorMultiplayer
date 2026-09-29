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

    // ---- addon version, from CfgPatches, not a hardcoded string --------
    // A second copy of the version in the dialog is a second thing to forget
    // to bump, and the About tab is exactly where a wrong version is reported.
    private _ver = "";
    private _cfg = configFile >> "CfgPatches" >> "EEM";
    if (isText _cfg) then { if ((getText (_cfg >> "versionStr")) != "") then { _ver = getText (_cfg >> "versionStr"); }; };
    if (_ver == "") then { _ver = "0.2.0"; };
    private _verCtrl = _d displayCtrl 72;
    if (!isNull _verCtrl) exitWith { _verCtrl ctrlSetText format ["addon v%1", _ver]; };

    // ---- collaborators, one compact line in the footer ------------------
    // A dedicated list was removed: with three tabs the list pushed the actions
    // off the panel, and the same information is one line here.
    private _names = [];
    {
        private _c = _x;
        if ((_c getVariable ["EEM_connected", missionNamespace getVariable ["EEM_connected", false]]) && {(_c getVariable ["EEM_name", ""]) != ""}) then {
            _names pushBack (_c getVariable ["EEM_name", "?"]);
        };
    } forEach allPlayers;
    private _collab = _d displayCtrl 73;
    if (!isNull _collab) exitWith {
        if ((count _names) == 0) then {
            _collab ctrlSetText "alone in this session";
        } else {
            _collab ctrlSetText format ["in session: %1", (_names joinString ", ")];
        };
    };
