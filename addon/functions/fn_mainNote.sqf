    // Footer line of the main-menu EEM screen (translated), also logged.
    //   [key, args...] call EEM_fnc_mainNote  ->  true
    private _t = _this call EEM_fnc_tr;
    uiNamespace setVariable ["EEM_mmNote", _t];
    diag_log text format ["[EEM] main screen: %1", _t];
    private _d = uiNamespace getVariable ["EEM_mmDisplay", displayNull];
    if (!isNull _d) then { (_d displayCtrl 314005) ctrlSetText _t; };
    true
