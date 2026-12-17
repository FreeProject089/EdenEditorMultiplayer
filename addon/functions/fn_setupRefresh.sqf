    // Repaints the setup screen: run-time labels and which choice of each row is picked.
    //   [] call EEM_fnc_setupRefresh  ->  false when the screen is not open
    private _d = uiNamespace getVariable ["EEM_suDisplay", displayNull];
    if (isNull _d) exitWith { false };
    private _c = uiNamespace getVariable ["EEM_suChoice", createHashMap];
    (_d displayCtrl 314179) ctrlSetText (["lang.autoShort"] call EEM_fnc_tr);
    // The language button names the chosen language, or the one Auto gives now; a partial
    // translation carries its percentage (fn_langList column 5).
    private _lc = _c getOrDefault ["lang", "auto"];
    private _show = _lc;
    if (_lc == "auto") then { _show = missionNamespace getVariable ["EEM_lang", "en"]; };
    private _nm = _show;
    {
        if ((_x select 0) == _show) then { _nm = _x select 1; };
        if (((_x select 0) == _show) && {(count _x) > 4} && {(_x select 4) < 100}) then { _nm = _nm + " (" + str (_x select 4) + "%)"; };
    } forEach ([] call EEM_fnc_langList);
    (_d displayCtrl 314180) ctrlSetText (_nm + "  »");
    (_d displayCtrl 314191) ctrlSetText (["dock.su.off"] call EEM_fnc_tr);
    (_d displayCtrl 314192) ctrlSetText (["dock.su.min", 2] call EEM_fnc_tr);
    (_d displayCtrl 314193) ctrlSetText (["dock.su.min", 5] call EEM_fnc_tr);
    (_d displayCtrl 314194) ctrlSetText (["dock.su.min", 10] call EEM_fnc_tr);
    [(_d displayCtrl 314195), (["dock.su.copyWhy", profileName] call EEM_fnc_tr)] call EEM_fnc_dockFit;
    private _on = ["color", "segOn"] call EEM_fnc_dockGeom;
    private _off = ["color", "segOff"] call EEM_fnc_dockGeom;
    private _ton = ["color", "footOn"] call EEM_fnc_dockGeom;
    private _toff = ["color", "footOff"] call EEM_fnc_dockGeom;
    private _b = controlNull;
    private _sel = false;
    // The language button has no value of its own (the dash never matches): it lights for any
    // fixed language.
    {
        _b = _d displayCtrl (_x select 0);
        _sel = (_c getOrDefault [(_x select 1), ""]) isEqualTo (_x select 2);
        if (((_x select 0) == 314180) && {_lc != "auto"}) then { _sel = true; };
        if (!isNull _b) then {
            _b ctrlSetBackgroundColor ([_off, _on] select _sel);
            _b ctrlSetTextColor ([_toff, _ton] select _sel);
        };
    } forEach [
        [314179, "lang", "auto"], [314180, "lang", "-"],
        [314185, "side", "left"], [314186, "side", "right"],
        [314187, "width", "compact"], [314188, "width", "normal"], [314189, "width", "wide"],
        [314191, "copy", 0], [314192, "copy", 2], [314193, "copy", 5], [314194, "copy", 10],
        [314197, "codePriv", "on"], [314198, "codePriv", "off"], [314200, "codePub", "on"], [314201, "codePub", "off"]
    ];
    true
