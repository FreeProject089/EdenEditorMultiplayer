    // A native text prompt (RscEdit in a small dialog).
    //
    //   [title, hint, default, actionId] call EEM_fnc_dockPrompt
    //
    // OK (or Enter) closes the dialog and calls   [actionId, text] call EEM_fnc_dockAct.
    // Cancel / Esc does nothing. The dialog is modal but short; the dock itself never is.
    params [["_title", "EEM", [""]], ["_hint", "", [""]], ["_def", "", [""]], ["_act", "", [""]]];
    uiNamespace setVariable ["EEM_promptTitle", _title];
    uiNamespace setVariable ["EEM_promptHint", _hint];
    uiNamespace setVariable ["EEM_promptDefault", _def];
    uiNamespace setVariable ["EEM_promptAction", _act];
    private _ok = createDialog "RscDisplayEEMInput";
    diag_log text format ["[EEM] dockPrompt: %1 opened=%2", _act, _ok];
    _ok
