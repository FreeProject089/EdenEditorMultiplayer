    // Diagnostic mode for mod compatibility: while on, each edited attribute logs whether it was
    // SEEN+SENT (fn_genCapture, fn_captureMission), APPLIED, HELD or REFUSED (fn_genWrite,
    // fn_applyMissionAttr) and REFRESHED (fn_compatRefresh), and each mod call logs start/done.
    //   [true|false] call EEM_fnc_compatDiag  ->  new state
    //   [] call EEM_fnc_compatDiag            ->  toggles
    // Filter the RPT on "compatDiag" to follow one attribute from one PC to the other.
    private _on = !(missionNamespace getVariable ["EEM_compatDiag", false]);
    if ((!isNil "_this") && {_this isEqualType []} && {(count _this) > 0} && {((_this select 0) isEqualType true)}) then { _on = _this select 0; };
    missionNamespace setVariable ["EEM_compatDiag", _on];
    uiNamespace setVariable ["EEM_compatDiagOn", _on];
    diag_log text format ["[EEM] compatDiag %1", ["off", "on"] select _on];
    _on
