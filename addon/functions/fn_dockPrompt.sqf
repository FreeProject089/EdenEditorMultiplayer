    // Opens a small text-input dialog; OK runs [actionId, text] call EEM_fnc_dockAct, Cancel does nothing.
    //   [title, hint, default, actionId] call EEM_fnc_dockPrompt  ->  bool (dialog opened)
    // createDialog cannot hand values to the dialog, so the texts wait in uiNamespace for fn_dockPromptLoad,
    // which gets the display from its own onLoad (findDisplay does not work there yet).
    params [["_title", "EEM", [""]], ["_hint", "", [""]], ["_def", "", [""]], ["_act", "", [""]]];
    uiNamespace setVariable ["EEM_promptTitle", _title];
    uiNamespace setVariable ["EEM_promptHint", _hint];
    uiNamespace setVariable ["EEM_promptDefault", _def];
    uiNamespace setVariable ["EEM_promptAction", _act];
    private _ok = createDialog "RscDisplayEEMInput";
    diag_log text format ["[EEM] dockPrompt: %1 opened=%2", _act, _ok];
    _ok
